// ==UserScript==
// @name         Farabi Servis Takip (kişisel)
// @namespace    hasta-takip-kisisel
// @version      1.8.0
// @updateURL    https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/farabi-servis-takip.user.js
// @downloadURL  https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/farabi-servis-takip.user.js
// @description  Hasta listesinde seçtiğiniz hastaların laboratuvar, mikrobiyoloji, BT ve MR raporlarını okur, bu bilgisayarda saklar; sabah özeti, uyarılar ve seyir tablosu gösterir. Servisinize gelen konsültasyon isteklerini listeler. Hiçbir veriyi dışarı göndermez.
// @match        https://farabidoktor.ktu.edu.tr/*
// @require      https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/kutuphane/pdf.min.js#sha256=1fc294eefda602e591a06c1d5af361cae23756b5a334fc2421d5f9accce038e5
// @require      https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/kutuphane/pdf.worker.min.js#sha256=99732130603cd4980f009a29a38a86373b43ffb9ae22c35ec85440f311ceddfc
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_notification
// @grant        GM_xmlhttpRequest
// @connect      ntfy.sh
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * GÜVENLİK
 * - Yalnızca farabidoktor.ktu.edu.tr'ye, sizin açık oturumunuzla istek atar.
 * - Okunan veriler sadece bu Chrome profilindeki Tampermonkey deposunda durur.
 * - pdf.js kütüphanesi bu betiğin kendi deposundan (kutuphane/) yüklenir ve parmak iziyle (sha256) doğrulanır;
 *   dosya değiştirilmişse Tampermonkey yüklemeyi reddeder. PDF içindeki gömülü kod çalıştırılmaz (isEvalSupported: false).
 * - Bildirimlerde hasta adı yer almaz, yalnızca oda numarası ve değer.
 * - 7 gün güncellenmeyen ya da taburcu olalı 7 gün geçen hastanın verisi silinir.
 *
 * ZİNCİR
 *   hasta listesi (.hasta-karti) → resmiRaporModalAc("<anahtar>")
 *   → /doktor_rapor_goruntule_modal/<anahtar>   (hastanın rapor kartları, [data-tur])
 *   → /view_report/<rapor anahtarı>             (pdf.js görüntüleyici)
 *   → /api/stream_pdf_proxy/<...>?t=<...>        (PDF)
 *
 * ARAŞTIRMA TABLOSU (Fournier veri toplama Excel'i; dosya bu bilgisayarda açılır ve kaydedilir, dışarı gönderilmez)
 *   POST /api/hasta_ara {dosya_no}  → encrypted_hkno → /doktor_rapor_goruntule_modal/<encrypted_hkno>
 *   (yatışın raporları, anahtardaki protokol numarasıyla ya da epikrizdeki Dosyano-Protokol satırıyla seçilir)
 *
 * GELEN KONSÜLTASYONLAR (yalnız okunur; "Kabul Et" gibi hiçbir işlem yapılmaz)
 *   /doktor_konsultasyon_bolum_sec            (servis kartları → a[href^="/dr_konsultasyon_listesi/"])
 *   → /dr_konsultasyon_listesi/<anahtar>       (#aktif: bekleyen istekler, #arsiv: son 5 gün; .konsultasyon-card)
 */
(function () {
  'use strict';

  /* =================== uyumluluk (iPhone · Safari · Userscripts) =================== */
  // Tampermonkey'deki GM_* depolama komutları yoksa veriler bu cihazdaki tarayıcının site deposunda tutulur.
  const ON_EK = 'htk:';
  const yerelDepo = (() => { try { const t = '__htk'; localStorage.setItem(t, '1'); localStorage.removeItem(t); return localStorage; } catch (e) { return null; } })();
  const bellek = {};
  // Tampermonkey varsa onun deposu, yoksa (iPhone) bu cihazdaki site deposu. İsimler GM_* ile çakışmasın diye farklı.
  const TM = typeof GM_getValue === 'function';
  const gmGet = TM ? GM_getValue : (k, d) => { try { const v = yerelDepo ? yerelDepo.getItem(ON_EK + k) : bellek[k]; return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const gmSet = TM ? GM_setValue : (k, v) => { const j = JSON.stringify(v); if (yerelDepo) { try { yerelDepo.setItem(ON_EK + k, j); } catch (e) { bellek[k] = j; } } else bellek[k] = j; };
  const gmDel = TM ? GM_deleteValue : k => { if (yerelDepo) yerelDepo.removeItem(ON_EK + k); delete bellek[k]; };
  const gmList = TM ? GM_listValues : () => { const out = Object.keys(bellek); if (yerelDepo) for (let i = 0; i < yerelDepo.length; i++) { const k = yerelDepo.key(i); if (k && k.startsWith(ON_EK)) out.push(k.slice(ON_EK.length)); } return [...new Set(out)]; };
  const gmNotify = typeof GM_notification === 'function' ? GM_notification : () => { throw new Error('bildirim yok'); };
  const DOKUNMATIK = matchMedia('(pointer: coarse)').matches;
  const dar = () => window.innerWidth < 760;

  /* =================== ayarlar =================== */
  const SAKLAMA_GUN = 7;
  const TARAMA_GUN = 3;          // her güncellemede son kaç günün raporları okunur
  const TABLO_GUN = 7;           // seyir tablosunda en fazla kaç gün
  const BEKLEME_MS = 400;
  const K = { tema: 'tema', ozetTablo: 'ozetTablo', ozetGorunum: 'ozetGorunum', hasta: 'hasta:', takip: 'takipListesi', dr: 'doktorFiltre', tur: 'raporTurleri', oto: 'otoDakika', bildirilen: 'bildirilen', sonGun: 'sonGuncelleme', otoAc: 'otoAcilis', font: 'yaziTipi', boyut: 'yaziBoyutu', otoAcGun: 'otoAcilisGunu', acGunc: 'acilistaGuncelle', bildirimDuzey: 'bildirimDuzeyi', sonOto: 'sonOtoKontrol', ntfyAcik: 'ntfyAcik', ntfyKanal: 'ntfyKanal', sorun: 'sonSorunlar', kilit: 'guncellemeKilidi', gelenKons: 'gelenKons', gorulenKons: 'gorulenKons', bilinenKons: 'bilinenKons', konsIzle: 'gelenKonsIzle' };
  // Varsayılan olarak okunmayacak rapor türleri (Ayarlar'dan değiştirilebilir)
  const VARSAYILAN_KAPALI = /EP[İI]KR[İI]Z|ONAM|ANAMNEZ|REÇETE|RECETE/i;
  // İlaç/diyet okunan raporlar: ilaç raporu, ilaç gözlem, hemşire gözlem kağıdı, bakım planı… (büyük/küçük harf fark etmez)
  const ILAC_RAPORU_K = /ilaç|ilac|gözlem|gozlem|hemşire|hemsire|hasta analiz|analiz rapor|kafa ka[gğ]|tedavi plan|tedavi uygula|uygulama form|bakim plan|bakim form|günlük bakim|gunluk bakim/;
  const GOZLEM_FORMU_K = /gözlem|gozlem|hemşire|hemsire|bakim plan|bakim form|günlük bakim|gunluk bakim|tedavi uygula|uygulama form/;
  const trKucuk = s => String(s || '').toLocaleLowerCase('tr').replace(/ı/g, 'i');
  const ilacRaporuMu = (tur, baslik) => ILAC_RAPORU_K.test(trKucuk(`${tur} ${baslik}`));
  const gozlemFormuMu = (tur, baslik) => GOZLEM_FORMU_K.test(trKucuk(`${tur} ${baslik}`)) && !/ilaç gözlem|ilac gözlem|ilac gozlem/.test(trKucuk(`${tur} ${baslik}`)) || /hemşire|hemsire/.test(trKucuk(`${tur} ${baslik}`));
  const ILAC_GUN = 3;           // ilaç/diyet raporları son kaç günden okunur
  const LAB_BENZERI = /HEMOGRAM|HEMATOLOJ|TAM KAN|KAN SAY|B[İI]YOK[İI]M|KOAG|KAN GAZ|LAB_|LABORATUVAR|[İI]DRAR|HORMON|TÜMÖR|TUMOR|SED[İI]M|PROKALS|CRP/i;
  const KONS_GUN = 7;
  const METIN_RAPORU = /KAN BANK|Kan Bank|KAN GRUB|Kan Grub|CROSS|Cross|SEROLOJ|Seroloj|PATOLOJ|Patoloj|S[İI]TOLOJ|Sitoloj/;   // tablo beklenmeyen laboratuvar raporları            // konsültasyonlar son kaç günden okunur

  // Özet tablosunda ve uyarılarda kullanılan anahtar testler. krit: [alt, üst] kritik sınır
  const ANAHTAR = [
    { k: 'WBC', re: /^(Lökosit|Lokosit|WBC)$/i, haric: ['Kan gazı', 'İdrar'], yalniz: 'Hemogram', krit: [2, 30] },   // yalnız hemogramdaki WBC
    { k: 'Hb', re: /^(Hemoglobin|HGB|Hb)$/i, haric: ['Kan gazı', 'İdrar'], krit: [7, null] },
    { k: 'PLT', re: /^(Trombosit|PLT)$/i, haric: ['Kan gazı', 'İdrar'], krit: [50, null] },
    { k: 'CRP', re: /CRP|^c[- ]?reaktif/i, krit: [null, null] },
    { k: 'PCT', re: /Prokalsitonin/i, krit: [null, null] },
    { k: 'Kre', re: /^Kreatinin$/i, haric: ['İdrar'], krit: [null, 4] },
    { k: 'Na', re: /^(Sodyum|Na\+?)$/i, haric: ['İdrar'], krit: [125, 155] },
    { k: 'K', re: /^(Potasyum|K\+?)$/i, haric: ['İdrar'], krit: [3.0, 6.0] },
    { k: 'Alb', re: /^Alb[uü]min$/i, krit: [null, null] },
    { k: 'T.bil', re: /^(Total Bilirubin|tBil|T\.?\s?Bil(irubin)?)$/i, krit: [null, 15] },
    { k: 'Laktat', re: /^(Laktat|cLac|Lac|Laktik)/i, krit: [null, 4] },
    { k: 'INR', re: /INR/i, krit: [null, 5] },
  ];
  const OZET_SUTUN = ['WBC', 'Hb', 'PLT', 'CRP', 'Kre', 'Na', 'K', 'Alb', 'Laktat'];
  const TREND_KART = ['CRP', 'WBC', 'Hb', 'Kre', 'PCT', 'Laktat', 'T.bil', 'Alb'];
  // Hemogramda varsayılan gizlenen ayrıntı parametreler
  const AYRINTI = /%|#|RDW|MPV|PDW|Platelekrit|MCHC?|MCV|Eritrosit|Hematokrit|NRBC|IG\b|P-LCR/i;
  const GRUP_SIRA = ['Hemogram', 'Biyokimya', 'Koagülasyon', 'Kan gazı', 'İdrar', 'Diğer'];

  // PDF'ler ayrı bir worker indirilmeden, betikle birlikte yüklenen pdf.worker koduyla bu sayfada okunur.
  // (Dışarıdan worker indirilmez; hasta PDF'i hiçbir dış adrese ait koda verilmez.)
  if (typeof pdfjsWorker !== 'undefined' && !globalThis.pdfjsWorker) globalThis.pdfjsWorker = pdfjsWorker;
  if (typeof pdfjsLib !== 'undefined') pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/kutuphane/pdf.worker.min.js';

  /* =================== yardımcılar =================== */
  const trDuzelt = s => String(s ?? '').replace(/Ý/g, 'İ').replace(/ý/g, 'ı').replace(/Þ/g, 'Ş').replace(/þ/g, 'ş').replace(/Ð/g, 'Ğ').replace(/ð/g, 'ğ');
  // Test adları raporda BÜYÜK harfle gelebiliyor ("KREATİNİN"). JavaScript'in /i bayrağı "İ" ile "i"yi eşleştirmez,
  // bu yüzden adlar Türkçe küçük harfe çevrilip öyle karşılaştırılır. Parantezli kısa kısaltmalar ("Sodyum (Na)")
  // ve virgüllü sıralar ("Bilirubin, Total") da aday olarak denenir.
  const adKucuk = s => trDuzelt(s).replace(/^\*\s*/, '').trim().toLocaleLowerCase('tr');
  function adAdaylari(ad) {
    const k = adKucuk(ad), out = [k, trDuzelt(ad).replace(/^\*\s*/, '').trim()];
    const yalin = k.replace(/\s*[([][^)\]]*[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    if (yalin) out.push(yalin);
    for (const m of k.matchAll(/\(([^)]{1,5})\)/g)) out.push(m[1].trim());
    const v = yalin.match(/^([^,]+),\s*(.+)$/); if (v) out.push(`${v[2]} ${v[1]}`, v[1].trim());
    return [...new Set(out.filter(Boolean))];
  }
  // Kan dışı numuneler (idrar, dren, plevra...) anahtar serum testleriyle karıştırılmaz
  const KAN_DISI = /idrar|spot|ürin|urin|24\s*saat|dren|plevra|asit|periton|bos\b|beyin omurilik|safra|perikard|sinovyal/;
  const anahtarEslesir = (def, ad) => !KAN_DISI.test(adKucuk(ad)) && adAdaylari(ad).some(a => def.re.test(a));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const unHtml = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\\u0026/g, '&').replace(/\\\//g, '/');
  const num = s => { const m = String(s).replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
  const trTarih = s => { const m = String(s).match(/(\d{2})\.(\d{2})\.(\d{2,4})/); if (!m) return null; const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; return new Date(y, +m[2] - 1, +m[1]); };
  const gunAnahtar = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const gunEtiket = g => { const [y, m, d] = g.split('-'); return g === gunAnahtar(Date.now()) ? 'Bugün' : g === gunAnahtar(Date.now() - 864e5) ? 'Dün' : `${d}.${m}`; };
  const fmt = v => v == null ? '' : String(Math.abs(v) >= 100 ? Math.round(v * 10) / 10 : Math.abs(v) >= 10 ? Math.round(v * 100) / 100 : Math.round(v * 1000) / 1000).replace('.', ',');
  const saat = t => new Date(t).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const gunFarki = (a, b) => Math.round((new Date(gunAnahtar(a)) - new Date(gunAnahtar(b))) / 864e5);

  function anahtarCoz(token) {
    try {
      const b64 = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      const s = JSON.parse(decodeURIComponent(escape(atob(b64 + '==='.slice((b64.length + 3) % 4)))));
      const p = String(s).split('/');
      // belge: anahtarın çözülmüş hali; yeni raporlarda ve ameliyat notlarında yatışın protokol numarasını (Y…) içerir
      return { raporNo: p[0] || '', sablon: p.find(x => /\.rep$/i.test(x)) || '', belge: String(s) };
    } catch (e) { return {}; }
  }
  const tazeUrl = url => url + (url.includes('?') ? '&' : '?') + '_ht=' + Date.now();
  function oturumHatasi() { const e = new Error('portal oturumu kapanmış'); e.sorun = 'oturum'; return e; }
  async function getText(url) {
    const r = await fetch(tazeUrl(url), { credentials: 'include', cache: 'no-store' });
    if (r.status === 401 || r.status === 403 || (r.redirected && /login|giris|oturum|auth/i.test(r.url))) throw oturumHatasi();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const t = await r.text();
    if (/<input[^>]+type=["']password["']/i.test(t) && !/data-tur|hasta-karti|stream_pdf_proxy|pdf\.js/i.test(t)) throw oturumHatasi();
    return t;
  }
  async function getBytes(url) { const r = await fetch(url, { credentials: 'include', cache: 'no-store' }); if (!r.ok) { const e = new Error(`PDF indirilemedi, HTTP ${r.status}`); e.sorun = 'pdf'; throw e; } return new Uint8Array(await r.arrayBuffer()); }

  // "70 - 100", "<5", ">60", "0.67-1.17" → [alt, üst]
  function refAralik(ref) {
    const s = String(ref || '').replace(/,/g, '.');
    let m = s.match(/(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)/); if (m) return [+m[1], +m[2]];
    m = s.match(/[<≤]\s*=?\s*(\d+(?:\.\d+)?)/); if (m) return [null, +m[1]];
    m = s.match(/[>≥]\s*=?\s*(\d+(?:\.\d+)?)/); if (m) return [+m[1], null];
    return null;
  }
  function bayrakHesapla(v, ref) { const r = refAralik(ref); if (!r || v == null) return ''; if (r[0] != null && v < r[0]) return 'L'; if (r[1] != null && v > r[1]) return 'H'; return ''; }
  const kritikMi = (def, v) => def && v != null && ((def.krit[0] != null && v < def.krit[0]) || (def.krit[1] != null && v > def.krit[1]));

  /* =================== rapor türleri =================== */
  const AMEL_RE = /AMEL[İI]YAT|OPERASYON|CERRAH[İI]\s*(NOT|RAPOR|[İI]ŞLEM)|Ameliyat|Operasyon/;
  const AMEL_DEGIL = /ÖNCES[İI]|Öncesi|PREOP|Preop|ANESTEZ|Anestez|ONAM|Onam|R[İI]SK|Risk|KONSÜLT|Konsült/;
  const konsMu = (tur, baslik) => /KONSÜLT|KONSULT|Konsült|konsült|Konsult/.test(`${tur} ${baslik}`);
  const ameliyatNotuMu = (tur, baslik) => AMEL_RE.test(`${tur} ${baslik}`) && !AMEL_DEGIL.test(`${tur} ${baslik}`);
  function raporSinifi(r) {
    const s = `${r.tur} ${r.baslik}`;
    if (ameliyatNotuMu(r.tur, r.baslik)) return 'ameliyat';
    if (ilacRaporuMu(r.tur, r.baslik)) return 'ilac';
    if (konsMu(r.tur, r.baslik)) return 'kons';
    if (/M[İI]KRO|KÜLTÜR|KULTUR|kültür|Kültür/i.test(s)) return 'mikro';
    if (/\bBT\b|\bMR\b|MRG|TOMOGRAF|REZONANS|RADYO|USG|ULTRASON|GRAF[İI]|DOPPLER|MAMOGRAF|SKOP[İI]/i.test(s)) return 'rad';
    return r.testler ? 'lab' : 'diger';
  }
  // Raporun grubu önce içindeki testlerden, sonra başlığından belirlenir (başlıklar hastaneye göre değişir)
  function labGrup(r) {
    const adlar = (r.testler || []).map(t => t.ad);
    const var_ = re => adlar.some(a => re.test(a) || re.test(adKucuk(a)));
    const s = adKucuk(`${r.baslik} ${r.tur}`);
    if (var_(/^(pH|pCO2|pO2|HCO3)/i) || /gaz/i.test(s)) return 'Kan gazı';
    if (/idrar/i.test(s)) return 'İdrar';
    if (var_(/^(Lökosit|Lokosit|WBC|Hemoglobin|HGB|Trombosit|PLT|Eritrosit|RBC|Hematokrit|HCT)$/i) || /hemogram|tam kan|CBC|hematoloj|kan say/i.test(s)) return 'Hemogram';
    if (var_(/INR|aPTT|Protrombin/i) || /koag/i.test(s)) return 'Koagülasyon';
    if (/biyok|kimya/i.test(s) || adlar.length) return 'Biyokimya';
    return 'Diğer';
  }
  // Bir PDF birden fazla bölüm içerebilir (Biyokimya + Hemogram + Kan Gazı). Grup her test için ayrı belirlenir.
  const GAZ_TEST = /^(pH|pCO2|pO2|HCO3|BE\b|BE\(|ctHb|cHb|sO2|FO2Hb|FHHb|FMetHb|FCOHb|ctO2|cLac|K\+|Na\+|Ca\+\+|Cl-|cGlu|tBil|mOsm|Anyon|Anion|p50|Hctc|Hct\(c\))/i;
  const HEMOGRAM_TEST = /^(Lökosit|Lokosit|WBC|Eritrosit|RBC|Hemoglobin|HGB|Hematokrit|HCT|MCV|MCHC?|RDW|Trombosit|PLT|MPV|PDW|Platelekrit|PCT\b|Nötrofil|Notrofil|Lenfosit|Monosit|Eozinofil|Bazofil|NRBC|IG\b|P-LCR)/i;
  const KOAG_TEST = /^(INR|PT\b|aPTT|APTT|Protrombin|Fibrinojen|D-?Dimer)/i;
  function baslikGrubu(metin) {
    metin = adKucuk(metin);   // "İDRAR", "KAN GAZI" gibi büyük harfli başlıklar için
    if (/gaz/i.test(metin)) return 'Kan gazı';
    if (IDRAR_BASLIK.test(metin) && !/yayma|periferik/.test(metin)) return 'İdrar';
    if (/hemogram|tam kan|CBC|hematoloj|kan say/i.test(metin)) return 'Hemogram';
    if (/koag/i.test(metin)) return 'Koagülasyon';
    if (/biyok|kimya/i.test(metin)) return 'Biyokimya';
    return '';
  }
  // İdrar tetkiki (TİT, strip, mikroskopi) testleri: "Lökosit", "Eritrosit", "pH" gibi adlar kandakilerle aynı
  // olduğundan bölüm başlığı, rapor başlığı, birim ve sonuç biçimine bakılır. Kan birimi (10^3/µL…) kesin olarak kandır.
  const IDRAR_BASLIK = /idrar|[iü]rin|urin|\btit\b|mikrosko|sediment|strip|dipstik/;
  const IDRAR_ADI = /esteraz|nitrit|dansite|densite|özgül ağırlık|[üu]robilinojen|silendir|kristal|epitel|maya|bakteri|mukus|idrar|spot|\btit\b/;
  const IDRAR_BIRIM = /hpf|lpf|büyük büyütme|küçük büyütme|\bbb[as]?\b|\bkb[as]?\b|\/\s*alan|her alanda|leu\s*\/|ery\s*\/|hücre\s*\/\s*[µu]l/;
  const IDRAR_SONUC = /^\d+\s*-\s*\d+$|^\++$|^\(?\s*[+-]\s*\)?$|^(negatif|pozitif|eser|bol|seyrek|nadir|dolu|yok|var)\b/;
  const KAN_BIRIM = /10\s*\^?\s*[39]|10[³⁹]|x\s*10|\bk\s*\/\s*[µu]l|\/\s*nl\b|g\s*\/\s*dl|\bfl\b|\bpg\b|mmhg/;
  const KAN_OZEL = /^(trombosit|plt|mcv|mch|rdw|mpv|pdw|platelekrit|hematokrit|hct|nötrofil|notrofil|lenfosit|monosit|eozinofil|bazofil|nrbc|p-lcr|pco2|po2|hco3|so2|be\b|ctco2|laktat|clac)/;
  const IKIZ_TEST = /^(lökosit|lokosit|wbc|eritrosit|rbc|hemoglobin|hgb|kan|ph|protein|glukoz|bilirubin|kreatinin|sodyum|potasyum|klor)/;
  function idrarTestiMi(t, r) {
    const adK = adKucuk(t.ad), birim = adKucuk(t.birim), ham = adKucuk(t.ham);
    if (KAN_OZEL.test(adK) || KAN_BIRIM.test(birim)) return false;
    if (IDRAR_ADI.test(adK) || IDRAR_BIRIM.test(birim)) return true;
    const bolumK = adKucuk(t.bolum);
    if (bolumK && IDRAR_BASLIK.test(bolumK) && !/yayma|periferik/.test(bolumK)) return true;
    // Lökosit/eritrosit "5-10", "++", "Negatif" biçiminde yazılmışsa idrardır (kanda sayı gelir)
    if (/^(lökosit|lokosit|wbc|eritrosit|rbc|hemoglobin|kan)\b/.test(adK) && IDRAR_SONUC.test(ham)) return true;
    // Bölüm başlığı kan bölümü diyorsa ya da rapor idrar raporu değilse idrar sayılmaz
    if (bolumK && baslikGrubu(t.bolum) && baslikGrubu(t.bolum) !== 'İdrar') return false;
    return IDRAR_BASLIK.test(adKucuk(`${r?.baslik || ''} ${r?.tur || ''}`)) && !/hemogram|tam kan|kan say|biyok|kimya|gaz|koag/.test(adKucuk(`${r?.baslik || ''} ${r?.tur || ''}`)) && IKIZ_TEST.test(adK);
  }
  function testGrubu(t, r) {
    const ad = trDuzelt(t.ad), adK = adKucuk(t.ad);
    if (idrarTestiMi(t, r)) return 'İdrar';
    const bg = t.bolum ? baslikGrubu(trDuzelt(t.bolum)) : '';
    // Adı kesin olan testler bölüm başlığından önce gelir: aynı PDF'te kan gazı bölümünden sonra
    // başlıksız bir hemogram bölümü gelebiliyor (gerçek raporda görüldü).
    if (GAZ_TEST.test(ad) || GAZ_TEST.test(adK)) return 'Kan gazı';
    if (HEMOGRAM_TEST.test(ad) || HEMOGRAM_TEST.test(adK)) return 'Hemogram';
    if (KOAG_TEST.test(ad) || KOAG_TEST.test(adK)) return 'Koagülasyon';
    if (bg && bg !== 'Biyokimya') return bg;
    const g = baslikGrubu(`${r.baslik} ${r.tur}`);
    return g && g !== 'Hemogram' ? g : 'Biyokimya';
  }
  const turAyarlari = () => gmGet(K.tur, {});
  function turAcikMi(tur, baslik) {
    const a = turAyarlari()[tur];
    if (a && typeof a.acik === 'boolean') return a.acik;
    if (LAB_BENZERI.test(`${tur} ${baslik}`)) return true;
    return !VARSAYILAN_KAPALI.test(`${tur} ${baslik}`);
  }
  function turGor(tur, baslik) { const a = turAyarlari(); if (!a[tur]) { a[tur] = { ad: baslik }; gmSet(K.tur, a); } }

  /* =================== depolama =================== */
  const takipListesi = () => new Set(gmGet(K.takip, []));
  const takipKaydet = set => gmSet(K.takip, [...set]);
  const hastaAl = id => gmGet(K.hasta + id) || null;
  const hastaYaz = h => gmSet(K.hasta + h.id, h);
  function hastalar() {
    const out = [];
    for (const k of gmList()) if (k.startsWith(K.hasta)) { const v = gmGet(k); if (v) out.push(v); }
    return out.sort((a, b) => (parseInt(a.oda) || 999) - (parseInt(b.oda) || 999) || (a.ad || '').localeCompare(b.ad || '', 'tr'));
  }
  function eskileriSil() {
    const simdi = Date.now();
    for (const h of hastalar()) {
      if ((h.taburcu && simdi - h.taburcu > SAKLAMA_GUN * 864e5) || simdi - (h.guncelleme || 0) > SAKLAMA_GUN * 864e5) gmDel(K.hasta + h.id);
    }
  }
  function hepsiniSil() { for (const k of gmList()) gmDel(k); }

  /* =================== hasta listesi sayfası =================== */
  function listedekiHastalar() {
    return [...document.querySelectorAll('.hasta-karti')].map(el => {
      const btn = [...el.querySelectorAll('[onclick]')].find(b => /resmiRaporModalAc/.test(b.getAttribute('onclick')));
      const m = btn && unHtml(btn.getAttribute('onclick')).match(/resmiRaporModalAc\(\s*["']([^"']+)["']/);
      const pill = (el.querySelector('.mn-pill')?.textContent || '').trim();
      const id = (pill.match(/L\d+/) || [])[0];
      const oda = (el.dataset.oda || '').trim();
      return m && id ? { id, anahtar: m[1], ad: el.dataset.name || '', oda: oda === '—' ? '' : oda, dr: el.dataset.dr || '' } : null;
    }).filter(Boolean);
  }
  const listeSayfasiMi = () => !!document.querySelector('.hasta-karti');

  // Listede artık görünmeyen takip hastalarını taburcu say (liste tam yüklüyse)
  function taburcuKontrol(liste) {
    if (liste.length < 3) return;
    const idler = new Set(liste.map(h => h.id));
    for (const h of hastalar()) {
      if (!idler.has(h.id) && !h.taburcu) { h.taburcu = Date.now(); hastaYaz(h); }
      if (idler.has(h.id) && h.taburcu) { delete h.taburcu; hastaYaz(h); }
    }
  }

  /* =================== sorun takibi (portal yapısı değişirse) =================== */
  // Her güncellemede okunamayan şeyleri türüne göre sayar; sonuç ekranın üstünde uyarı olarak gösterilir
  const SORUN_METNI = {
    liste: 'Hasta listesi sayfasında hasta kartları bulunamadı',
    kartYok: 'Hastaların rapor listesinde hiç rapor kartı bulunamadı',
    pdfAdres: 'Raporlarda PDF adresi bulunamadı',
    pdf: 'PDF indirilemedi ya da açılamadı',
    tablo: 'Laboratuvar raporu açıldı ama sonuç tablosu ayrıştırılamadı',
    rapListe: 'Hastanın rapor listesi açılamadı',
    pdfjs: 'PDF okuma kütüphanesi (pdf.js) yüklenemedi',
    oturum: 'Portal oturumu kapanmış; yeniden giriş yapılmalı',
    kons: 'Gelen konsültasyon listesi okunamadı',
  };
  let sorunlar = {};

  const sorunEkle = (tur, ayrinti) => { const x = sorunlar[tur] = sorunlar[tur] || { n: 0, ornek: [] }; x.n++; if (ayrinti && x.ornek.length < 3 && !x.ornek.includes(ayrinti)) x.ornek.push(ayrinti); };
  function sorunKaydet(toplamHasta) { gmSet(K.sorun, { t: Date.now(), toplamHasta, labOkunan: S.labOkunan || 0, liste: sorunlar }); S.labOkunan = 0; }

  /* =================== rapor okuma =================== */
  function kartlariBul(doc) {
    return [...doc.querySelectorAll('[data-tur]')].map(el => {
      const oc = unHtml(el.getAttribute('onclick') || '');
      const m = oc.match(/\/view_report\/([^?'"]+)/);
      if (!m) return null;
      const baslik = (el.querySelector('.card-title, h4')?.textContent || '').trim();
      const tm = oc.match(/title=([^'"&]+)/);
      return {
        tur: (el.getAttribute('data-tur') || '').toUpperCase(), pacs: el.getAttribute('data-is-pacs') === 'True', baslik,
        tarih: trTarih(el.querySelector('.mn-mono')?.textContent || ''),
        url: `/view_report/${m[1]}?v=${Date.now()}&title=${tm ? tm[1] : encodeURIComponent(baslik)}`,
        yol: `/view_report/${m[1]}`,
        ...anahtarCoz(m[1]),
      };
    }).filter(Boolean);
  }
  const PDF_RE = /\/api\/stream_pdf_proxy\/[A-Za-z0-9_\-.]+\?t=[A-Za-z0-9]+/;
  async function pdfAdresiBul(viewUrl) {
    const m = unHtml(await getText(viewUrl)).match(PDF_RE);
    return m ? m[0] : pdfAdresiGizliIframe(viewUrl);
  }
  function pdfAdresiGizliIframe(viewUrl) {
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:700px;visibility:hidden';
      f.src = viewUrl;
      const t0 = Date.now();
      const iv = setInterval(() => {
        let u = null;
        try { u = f.contentWindow.performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/api/stream_pdf_proxy/')); } catch (e) { /* yükleniyor */ }
        if (u) { clearInterval(iv); setTimeout(() => f.remove(), 3000); resolve(u); }
        else if (Date.now() - t0 > 20000) { clearInterval(iv); f.remove(); const e = new Error('görüntüleyici PDF istemedi'); e.sorun = 'pdfAdres'; reject(e); }
      }, 300);
      document.body.appendChild(f);
    });
  }
  async function pdfSatirlar(bytes) {
    // isEvalSupported: false → pdf.js'in yazı tipi kodunu eval ile çalıştırması kapalı (CVE-2024-4367: hazırlanmış bir PDF'in kod çalıştırması)
    const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    const sayfalar = [];
    try {
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: trDuzelt(i.str.trim()), x: i.transform[4], y: i.transform[5] }));
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const satirlar = [];
      for (const it of items) { const son = satirlar.at(-1); if (son && Math.abs(son.y - it.y) <= 3) son.items.push(it); else satirlar.push({ y: it.y, items: [it] }); }
      satirlar.forEach(s => s.items.sort((a, b) => a.x - b.x));
      sayfalar.push(satirlar);
    }
    } finally { try { doc.destroy(); } catch (e) { /* bellek temizliği */ } }
    return sayfalar;
  }
  const satirMetin = s => s.items.map(i => i.s).join(' ');
  // Laboratuvar tablosu. Başlık hücreleri ayrı ayrı aranır (aynı satırda olmayabilir), başlıksız devam sayfalarında
  // önceki sayfanın sütunları kullanılır, "Negatif" gibi metin sonuçlar da alınır.
  const BASLIK_AD = /^(Tetkik|Test|Parametre|İnceleme|Analiz)(\s*Ad[ıi])?$|^Tetkik Ad|^Test Ad/i;
  const BASLIK_SONUC = /^(Sonu[çc]|Değer|Deger)$|^Sonu[çc]/i;
  function sutunlariBul(satirlar, i) {
    const s = satirlar[i];
    const adHucre = s.items.find(it => BASLIK_AD.test(it.s));
    if (!adHucre) return null;
    // Sonuç başlığı aynı satırda ya da 8 birim yakınındaki satırlarda olabilir
    const yakin = satirlar.filter(x => Math.abs(x.y - s.y) <= 8).flatMap(x => x.items);
    const bul = re => yakin.find(it => re.test(it.s))?.x;
    const sonuc = bul(BASLIK_SONUC);
    if (sonuc == null) return null;
    return { ad: adHucre.x, sonuc, birim: bul(/^Birim/i), ref: bul(/Referans|Aral[ıi]k|Normal/i), altY: Math.min(...satirlar.filter(x => Math.abs(x.y - s.y) <= 8).map(x => x.y)) };
  }
  const BOLUM_RE = /^(Tam [İI]drar|[İI]drar|T[İI]T\b|Mikroskob|Mikroskop|Sediment|Strip|[ÜU]rinaliz|Biyokimya|Klinik Biyokimya|Hemogram|Hematoloji|Tam Kan|Kan Gaz|Koag|İdrar|Hormon|Seroloji|Tümör|İmmünoloji|Immunoloji|Vitamin|Kardiyak|Elektrolit|Acil Biyokimya)/i;
  function labAyristir(sayfalar) {
    const testler = [];
    let bolum = '';
    const ONCE_RE = /([<>]?\d+(?:[.,]\d+)?)\s*\((\d{2}\.\d{2}\.\d{2,4})\)/g;
    let kol = null, bekleyen = null;
    for (const satirlar of sayfalar) {
      let sayfadaBaslik = false;
      for (let i = 0; i < satirlar.length; i++) {
        const s = satirlar[i];
        const t = satirMetin(s);
        const ilk = s.items[0]?.s || '';
        if (BOLUM_RE.test(ilk) && ilk.length < 40 && !/Sorumlu/i.test(ilk)) { bolum = ilk; bekleyen = null; if (kol && kol.bitti) kol = { ...kol, bitti: false }; }   // "Onaylayan"dan sonra başlıksız gelen yeni bölüm
        const yeni = sutunlariBul(satirlar, i);
        if (yeni) { kol = yeni; sayfadaBaslik = true; continue; }
        if (!kol) continue;
        if (sayfadaBaslik && s.y >= kol.altY - 1) continue;   // çok satırlı başlığın kalanı
        if (/Sorumlu|Diploma|Tescil|Onaylayan|Uzman Onay/i.test(t)) { kol = { ...kol, bitti: true }; continue; }
        if (kol.bitti) continue;
        let ad = [], sonuc = [], birim = [], kuyruk = [];
        let bayrak = '';
        const adOgeler = [];
        for (const it of s.items) {
          if (it.x < kol.sonuc - 8) { if (/^[HL]$|^[↑↓]$|^\*[HL]$/.test(it.s)) bayrak = it.s.replace(/[*↑]/, 'H').replace('↓', 'L').slice(-1); else { ad.push(it.s); adOgeler.push(it); } }
          else if (kol.birim != null && it.x < kol.birim - 5) sonuc.push(it.s);
          else if (kol.ref != null && it.x < kol.ref - 25) birim.push(it.s);
          else kuyruk.push(it.s);
        }
        // Sağa yaslı uzun değer ("2840") sonuç başlığının solundan başlayabiliyor: adın sonundaki, sonuç sütununa
        // yakın sayısal parça aslında sonuçtur.
        if (!sonuc.length && adOgeler.length > 1) {
          const son = adOgeler.at(-1);
          if (son.x >= kol.sonuc - 60 && son.x > kol.ad + 20 && /^[<>]?\s*-?\d+([.,]\d+)?$/.test(son.s)) { sonuc.push(son.s); ad = ad.slice(0, -1); }
        }
        let adStr = ad.join(' ').replace(/^\*\s*/, '').trim();
        let ham = sonuc.join(' ').trim();
        // Ad ile değer farklı yazı tipinde basılınca 3 birimden fazla kayıp iki ayrı satıra düşebiliyor:
        // yalnız adı olan satır ile yalnız değeri olan komşu satır (8 birim içinde) birleştirilir.
        const yakin = bekleyen && Math.abs(bekleyen.y - s.y) <= 8;
        if (adStr && !ham) {
          if (yakin && bekleyen.ham) { ham = bekleyen.ham; birim = bekleyen.birim; kuyruk = bekleyen.kuyruk; bayrak = bayrak || bekleyen.bayrak; bekleyen = null; }
          else { bekleyen = { y: s.y, adStr, bayrak }; continue; }
        } else if (!adStr && ham) {
          if (yakin && bekleyen.adStr) { adStr = bekleyen.adStr; bayrak = bayrak || bekleyen.bayrak; bekleyen = null; }
          else { bekleyen = { y: s.y, ham, birim, kuyruk, bayrak }; continue; }
        } else bekleyen = null;
        if (!adStr || !ham || adStr.length > 60) continue;
        const deger = /^[<>]?\s*-?\d/.test(ham) ? num(ham) : null;
        if (deger == null && !/^(negatif|pozitif|normal|yok|var|eser|\+|-|[A-ZÇĞİÖŞÜa-zçğıöşü]{2,25})/i.test(ham)) continue;
        const k = kuyruk.join(' ');
        testler.push({ ad: adStr, bolum, v: deger, ham, bayrak, birim: birim.join(' '), ref: k.replace(ONCE_RE, '').replace(/\s+/g, ' ').trim(), onceki: [...k.matchAll(ONCE_RE)].map(m => ({ v: num(m[1]), t: m[2] })) });
      }
      if (kol) kol = { ...kol, bitti: false };   // sonraki sayfada tablo sürebilir
    }
    // en az bir sayısal sonuç ya da birkaç metin sonuç yoksa tablo sayma
    return testler.some(t => t.v != null) || testler.length >= 2 ? testler : [];
  }
  async function raporOku(kart, metinDe) {
    if (typeof pdfjsLib === 'undefined') { const e = new Error('pdf.js yok'); e.sorun = 'pdfjs'; throw e; }
    const bytes = await getBytes(await pdfAdresiBul(kart.url));
    let sayfalar;
    try { sayfalar = await pdfSatirlar(bytes); } catch (err) { const e = new Error('PDF açılamadı'); e.sorun = 'pdf'; throw e; }
    const metin = sayfalar.map(ss => ss.map(satirMetin).join('\n')).join('\n\n');
    const zm = metin.match(/Numune Alma Zaman\S*\s*:?\s*(\d{2}\.\d{2}\.\d{4})\s*(\d{2}):(\d{2})/i) || metin.match(/Numune Kabul Zaman\S*\s*:?\s*(\d{2}\.\d{2}\.\d{4})\s*(\d{2}):(\d{2})/i) || metin.match(/(?:Rapor|Onay)\s*Zaman\S*\s*:?\s*(\d{2}\.\d{2}\.\d{4})\s*(\d{2}):(\d{2})/i);
    let zaman = kart.tarih?.getTime() || null;
    if (zm) { const d = trTarih(zm[1]); d.setHours(+zm[2], +zm[3]); zaman = d.getTime(); }
    const r = { surum: 3, url: kart.yol, saatVar: !!zm, no: kart.raporNo, tur: kart.tur, baslik: kart.baslik, sablon: kart.sablon, tarih: kart.tarih?.getTime() || null, zaman, pacs: kart.pacs, okunma: Date.now() };
    const testler = ilacRaporuMu(kart.tur, kart.baslik) ? [] : labAyristir(sayfalar);
    if (testler.length) r.testler = testler; else r.metin = metin;
    if (metinDe) r.metin = metin;   // araştırma tablosu: tablo bulunsa da metin gerekir (epikriz)
    return r;
  }

  // Ameliyat notu metninden tarih ve yapılan işlemi çıkar
  function ameliyatCoz(metin, kartTarih) {
    const t = metin.replace(/[ \t]+/g, ' ');
    const tm = t.match(/(?:Ameliyat|Operasyon|Girişim|İşlem|AMEL[İI]YAT|OPERASYON)\s*(?:Tarihi|Başlama[^:\n]*|Başlangıç[^:\n]*|Zamanı|TAR[İI]H[İI])\s*:?\s*(\d{2}[.\/]\d{2}[.\/]\d{4})/i);
    const d = tm ? trTarih(tm[1].replace(/\//g, '.')) : kartTarih;
    const am = t.match(/(?:Yapılan\s*(?:Ameliyat|Operasyon|İşlem|Girişim)(?:\s*Adı)?|Ameliyat(?:ın)?\s*Adı|Operasyon(?:un)?\s*Adı|İşlem\s*Adı|AMEL[İI]YAT ADI|YAPILAN (?:AMEL[İI]YAT|İŞLEM))\s*:?\s*([^\n]{3,120})/i);
    return { tarih: d ? gunAnahtar(d) : null, ad: am ? am[1].trim().replace(/\s{2,}.*$/, '') : '', kaynakTarih: !!tm };
  }
  async function ameliyatGuncelle(h, kartlar, log, oda) {
    const sinir = Date.now() - 90 * 864e5;
    const notlar = kartlar.filter(k => ameliyatNotuMu(k.tur, k.baslik) && k.tarih && k.tarih.getTime() >= sinir);
    if (!notlar.length) { log(`${oda}: ameliyat notu kartı bulunamadı`); return; }
    h.ameliyatlar = h.ameliyatlar || [];
    for (const k of notlar) {
      if (h.ameliyatlar.some(a => a.no === k.raporNo)) continue;
      try {
        const r = await raporOku(k);
        const a = ameliyatCoz(r.metin || '', k.tarih);
        h.ameliyatlar.push({ no: k.raporNo, baslik: k.baslik, url: k.yol, ...a, metin: r.metin || '' });
        log(`${oda}: ameliyat notu okundu (${a.tarih || 'tarih yok'}${a.kaynakTarih ? '' : ', kart tarihi kullanıldı'})`);
      } catch (e) { sorunEkle(e.sorun || 'pdfAdres', k.baslik); log(`${oda}: ameliyat notu okunamadı (${e.message})`); }
      await sleep(BEKLEME_MS);
    }
    h.ameliyatlar.sort((a, b) => (a.tarih || '') < (b.tarih || '') ? -1 : 1);
    const son = h.ameliyatlar.filter(a => a.tarih).at(-1);
    if (son && !h.opElle) h.op = son.tarih;
  }
  async function hastaninKartlari(hasta) {
    const html = await getText(`/doktor_rapor_goruntule_modal/${hasta.anahtar}`);
    return kartlariBul(new DOMParser().parseFromString(html, 'text/html'));
  }
  const kartAnahtar = k => `${k.raporNo}|${k.tur}|${k.baslik}`;
  const YENIDEN_OKU_DK = 60;   // bugün/dün tarihli raporlar bu süreden eski okunduysa yeniden okunur (sonuçlar sonradan eklenebilir)
  function okunacakMi(h, k) {
    const eski = h.raporlar[kartAnahtar(k)] || (k.raporNo && h.raporlar[k.raporNo] && h.raporlar[k.raporNo].tur === k.tur && h.raporlar[k.raporNo].baslik === k.baslik ? h.raporlar[k.raporNo] : null);
    if (!eski) return true;
    if (eski.testler && !eski.surum) return true;   // 0.7.0 ve öncesi: numune saati okunamamış olabilir
    if (eski.testler && eski.surum < 3 && eski.testler.some(t => /^(lökosit|lokosit|eritrosit)/.test(adKucuk(t.ad)))) return true;   // 1.6.0 ve öncesi: "Tam İdrar" bölüm başlığı tanınmıyordu
    if (eski.testler && !eski.metin && ilacRaporuMu(k.tur, k.baslik)) return true;   // 1.4.1 ve öncesi: gözlem formu yanlışlıkla tablo diye okunmuş
    const gecen = Date.now() - (eski.okunma || 0);
    if (k.tarih && gunFarki(Date.now(), k.tarih.getTime()) <= 1) return gecen > YENIDEN_OKU_DK * 60000;
    const lab = LAB_BENZERI.test(`${k.tur} ${k.baslik}`) || /LAB/i.test(k.sablon || '');
    return lab && gecen > 3 * 3600000;
  }
  async function hastaGuncelle(hasta, log) {
    const h = hastaAl(hasta.id) || { id: hasta.id, raporlar: {}, yapilacak: [] };
    Object.assign(h, { ad: hasta.ad, oda: hasta.oda, dr: hasta.dr });
    delete h.taburcu;
    if (h.op && h.opElle === undefined && !h.ameliyatlar) h.opElle = true;   // 0.3'te elle girilen tarihi koru
    let kartlar;
    try { kartlar = await hastaninKartlari(hasta); }
    catch (e) { if (e.sorun !== 'oturum') sorunEkle('rapListe', e.message); throw e; }
    if (!kartlar.length) sorunEkle('kartYok', `oda ${hasta.oda || '—'}`);
    kartlar.forEach(k => turGor(k.tur, k.baslik));
    for (const k of kartlar) {
      const r = h.raporlar[kartAnahtar(k)] || (k.raporNo && h.raporlar[k.raporNo] && h.raporlar[k.raporNo].baslik === k.baslik ? h.raporlar[k.raporNo] : null);
      if (r && !r.url) r.url = k.yol;
      for (const a of h.ameliyatlar || []) if (a.no === k.raporNo && !a.url) a.url = k.yol;
    }
    const sinir = new Date(); sinir.setHours(0, 0, 0, 0); sinir.setDate(sinir.getDate() - (TARAMA_GUN - 1));
    await ameliyatGuncelle(h, kartlar, log, hasta.oda || '—');
    const konsSinir = new Date(sinir); konsSinir.setDate(konsSinir.getDate() - (KONS_GUN - TARAMA_GUN));
    const ilacSinir = new Date(sinir); ilacSinir.setDate(ilacSinir.getDate() - (ILAC_GUN - TARAMA_GUN));
    const ilacMi = k => ilacRaporuMu(k.tur, k.baslik);
    // Gözlem formları vardiya vardiya doldurulur: aynı gün aynı başlıklı en son 3 form okunur
    const vardiya = new Map();
    kartlar.filter(k => ilacMi(k) && gozlemFormuMu(k.tur, k.baslik)).sort((a, b) => String(b.raporNo).localeCompare(String(a.raporNo), 'tr', { numeric: true }))
      .forEach(k => { const a = `${k.baslik}|${k.tarih ? gunAnahtar(k.tarih) : ''}`; const n = (vardiya.get(a) || 0); vardiya.set(a, n + 1); k._vardiya = Math.min(n, 2); });
    const vardiyaSirasi = k => k._vardiya ?? 0;
    const gunSonIlac = new Map();   // aynı gün aynı başlıklı ilaç raporlarından yalnızca biri
    kartlar.filter(ilacMi).forEach(k => { const a = `${k.baslik}|${k.tarih ? gunAnahtar(k.tarih) : ''}${gozlemFormuMu(k.tur, k.baslik) ? '|' + vardiyaSirasi(k) : ''}`; if (!gunSonIlac.has(a) || String(k.raporNo) > String(gunSonIlac.get(a).raporNo)) gunSonIlac.set(a, k); });
    const aralikta = kartlar.filter(k => !(k.pacs && /PACS|GÖRÜNTÜ|GORUNTU/i.test(k.baslik)) && k.tarih && k.tarih >= (konsMu(k.tur, k.baslik) ? konsSinir : ilacMi(k) ? ilacSinir : sinir) && !ameliyatNotuMu(k.tur, k.baslik) && (!ilacMi(k) || [...gunSonIlac.values()].includes(k)));
    const atlanan = [...new Set(aralikta.filter(k => !turAcikMi(k.tur, k.baslik)).map(k => k.baslik))];
    if (atlanan.length) log(`${hasta.oda || '—'}: kapalı tür, okunmadı: ${atlanan.join(', ')}`);
    const yeni = aralikta.filter(k => turAcikMi(k.tur, k.baslik) && okunacakMi(h, k));
    const turSay = {}; aralikta.forEach(k => { turSay[k.baslik] = (turSay[k.baslik] || 0) + 1; });
    log(`${hasta.oda || '—'}: son ${TARAMA_GUN} günde ${aralikta.length} rapor (${Object.entries(turSay).map(([b, n]) => `${b} ${n}`).join(', ') || 'yok'}), ${yeni.length} okunacak`);
    let okunan = 0;
    for (const k of yeni) {
      try {
        const r = await raporOku(k);
        if (k.raporNo && h.raporlar[k.raporNo] && h.raporlar[k.raporNo].tur === k.tur && h.raporlar[k.raporNo].baslik === k.baslik) delete h.raporlar[k.raporNo];   // eski anahtar biçimi
        h.raporlar[kartAnahtar(k)] = r; okunan++;
        const metinRaporu = METIN_RAPORU.test(`${k.tur} ${k.baslik}`);
        const labBekleniyor = !metinRaporu && (/LAB/i.test(k.sablon || '') || /biyok|hemogram|hematoloj|kan say|koag|gaz|idrar|kimya/i.test(`${k.tur} ${k.baslik}`));
        if (r.testler) S.labOkunan = (S.labOkunan || 0) + 1;
        if (labBekleniyor && !r.testler && !['mikro', 'rad', 'ameliyat', 'kons'].includes(raporSinifi(r))) { sorunEkle('tablo', k.baslik); log(`${hasta.oda || '—'}: ${k.baslik} tablo ayrıştırılamadı, ham metin saklandı`); }
      }
      catch (e) { sorunEkle(e.sorun || 'pdfAdres', k.baslik); log(`${hasta.oda || '—'}: ${k.baslik} okunamadı (${e.message})`); }
      await sleep(BEKLEME_MS);
    }
    h.guncelleme = Date.now();
    hastaYaz(h);
    return okunan;
  }

  /* =================== veri modeli: test × gün =================== */
  function gozlemler(h) {
    // anahtar: grup|test → { grup, ad, birim, ref, gunler: Map(gün → {v, t, n, kaynak, hepsi}) }
    const tablo = new Map();
    const raporlar = Object.values(h.raporlar || {}).filter(r => r.testler?.length && turAcikMi(r.tur, r.baslik));
    for (const r of raporlar) {
      const t = r.zaman || r.tarih || r.okunma;
      const no = Number(String(r.no || '').replace(/\D/g, '')) || 0;
      for (const x0 of r.testler) {
        const x = { ...x0, ad: trDuzelt(x0.ad) };
        const grup = testGrubu(x, r);
        const key = `${grup}|${x.ad}`;
        if (!tablo.has(key)) tablo.set(key, { grup, ad: x.ad, birim: x.birim, ref: x.ref, gunler: new Map(), onceki: new Map() });
        const e = tablo.get(key);
        if (x.ref) e.ref = x.ref; if (x.birim) e.birim = x.birim;
        const g = gunAnahtar(t);
        const mev = e.gunler.get(g);
        const kayit = { v: x.v, ham: x.ham, t, no, url: r.url, rb: r.baslik, saatVar: r.saatVar !== false && !!r.zaman && r.zaman !== r.tarih, bayrak: x.bayrak };
        if (!mev) e.gunler.set(g, { ...kayit, hepsi: [kayit] });
        else { mev.hepsi.push(kayit); if (t > mev.t || (t === mev.t && no >= (mev.no || 0))) Object.assign(mev, kayit); }
        for (const o of x.onceki) { const d = trTarih(o.t); if (d) e.onceki.set(gunAnahtar(d), { v: o.v, t: d.getTime() + 432e5, onceki: true, url: r.url, rb: r.baslik }); }
      }
    }
    for (const e of tablo.values()) {
      for (const [g, o] of e.onceki) if (!e.gunler.has(g)) e.gunler.set(g, { ...o, hepsi: [o] });
      for (const o of e.gunler.values()) { o.bayrak = o.bayrak || bayrakHesapla(o.v, e.ref); o.hepsi.sort((a, b) => a.t - b.t || (a.no || 0) - (b.no || 0)); }
      delete e.onceki;
    }
    return tablo;
  }
  // Anahtar test için gün → değer dizisi (grup önceliği ile)
  function anahtarSeri(tablo, k) {
    const def = ANAHTAR.find(a => a.k === k);
    const adaylar = [...tablo.values()].filter(e => anahtarEslesir(def, e.ad) && !(def.haric || []).includes(e.grup) && (!def.yalniz || e.grup === def.yalniz));
    adaylar.sort((a, b) => (b.grup === 'Hemogram') - (a.grup === 'Hemogram'));
    adaylar.sort((a, b) => (a.grup === 'Kan gazı') - (b.grup === 'Kan gazı'));
    const gazsiz = adaylar.filter(e => e.grup !== 'Kan gazı');
    const kullan = gazsiz.length ? gazsiz : adaylar;
    const gunler = new Map();
    for (const e of kullan) for (const [g, o] of e.gunler) {
      if (o.v == null) continue;
      const mev = gunler.get(g);
      const daha = !mev || (mev.onceki && !o.onceki) || (!o.onceki && (o.t > mev.t || (o.t === mev.t && (o.no || 0) > (mev.no || 0))));
      if (mev && !mev.onceki && !o.onceki && mev !== o) { const hepsi = [...(mev.hepsi || []), ...(o.hepsi || [])]; if (daha) { gunler.set(g, { ...o, hepsi, ref: e.ref, birim: e.birim, grup: e.grup }); } else mev.hepsi = hepsi; continue; }
      if (daha) gunler.set(g, { ...o, ref: e.ref, birim: e.birim, grup: e.grup });
    }
    return [...gunler.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([g, o]) => ({ g, ...o }));
  }

  // Anahtar test için zaman sıralı tüm ölçümler (aynı gün birden fazla ölçüm dahil)
  function anahtarOlcumler(tablo, k) {
    const def = ANAHTAR.find(a => a.k === k);
    let adaylar = [...tablo.values()].filter(e => anahtarEslesir(def, e.ad) && !(def.haric || []).includes(e.grup));
    const gazsiz = adaylar.filter(e => e.grup !== 'Kan gazı');
    if (gazsiz.length) adaylar = gazsiz;
    const liste = [];
    for (const e of adaylar) for (const [g, o] of e.gunler) for (const m of o.hepsi) if (m.v != null) liste.push({ ...m, g, ref: e.ref, bayrak: m.bayrak || bayrakHesapla(m.v, e.ref) });
    liste.sort((a, b) => a.t - b.t || (a.no || 0) - (b.no || 0));
    return liste.filter((m, i) => !i || m.t !== liste[i - 1].t || m.v !== liste[i - 1].v);
  }

  /* =================== uyarı kuralları =================== */
  function uyarilar(h) {
    const tablo = gozlemler(h), out = [];
    const seri = {}; for (const a of ANAHTAR) seri[a.k] = anahtarSeri(tablo, a.k);
    const son = k => seri[k].at(-1), once = k => seri[k].at(-2);
    const tazeMi = o => o && !o.onceki && gunFarki(Date.now(), o.t) <= 1;
    for (const a of ANAHTAR) {
      const s = son(a.k);
      if (tazeMi(s) && kritikMi(a, s.v)) out.push({ lvl: 'k', txt: `${a.k} ${fmt(s.v)}`, et: 'Kritik' });
    }
    const olcum = {}; for (const a of ANAHTAR) olcum[a.k] = anahtarOlcumler(tablo, a.k);
    const ne = (s, p) => s.g === p.g ? ' (aynı gün)' : '';
    const degisim = (k, kosul, et, metin) => { const o = olcum[k], s = o.at(-1), p = o.at(-2); if (tazeMi(s) && p && kosul(s.v, p.v, s)) out.push({ lvl: 'w', et, txt: metin(s.v, p.v) + ne(s, p) }); };
    degisim('CRP', (a, b, s) => b > 0 && a >= b * 1.3 && s.bayrak === 'H', 'Artış', (a, b) => `CRP ${fmt(b)} → ${fmt(a)}`);
    degisim('PCT', (a, b, s) => b > 0 && a >= b * 1.5 && s.bayrak === 'H', 'Artış', (a, b) => `PCT ${fmt(b)} → ${fmt(a)}`);
    degisim('WBC', (a, b) => a >= b * 1.3 && a > 12, 'Artış', (a, b) => `WBC ${fmt(b)} → ${fmt(a)}`);
    degisim('Hb', (a, b) => b - a >= 2, 'Düşüş', (a, b) => `Hb ${fmt(b)} → ${fmt(a)}`);
    degisim('T.bil', (a, b, s) => a >= b * 1.5 && s.bayrak === 'H', 'Artış', (a, b) => `T.bil ${fmt(b)} → ${fmt(a)}`);
    const kre = seri.Kre, sk = kre.at(-1);
    if (tazeMi(sk) && kre.length >= 2) {
      const taban = Math.min(...kre.map(x => x.v));
      const pk = kre.at(-2);
      if (sk.v >= taban * 1.5 || sk.v - pk.v >= 0.3) out.push({ lvl: 'w', et: 'Böbrek', txt: `Kre ${fmt(taban)} → ${fmt(sk.v)}` });
    }
    const lak = son('Laktat');
    if (tazeMi(lak) && lak.v > 2 && !kritikMi(ANAHTAR.find(a => a.k === 'Laktat'), lak.v)) out.push({ lvl: 'w', et: 'Laktat', txt: `${fmt(lak.v)}` });
    for (const r of Object.values(h.raporlar || {})) {
      if (!turAcikMi(r.tur, r.baslik) || !r.tarih || gunFarki(Date.now(), r.tarih) > 1) continue;
      const sinif = raporSinifi(r);
      if (sinif === 'mikro') { const mk = mikroCoz(r.metin || ''); if (mk.durum === 'pos') out.push({ lvl: 'w', et: 'Üreme', txt: `${r.baslik}${mk.etken ? ': ' + mk.etken : ''}` }); }
      if (sinif === 'rad') out.push({ lvl: 'i', et: 'Yeni rapor', txt: r.baslik });
    }
    // Kültürde dirençli bulunan antibiyotik hâlâ veriliyorsa
    const id = ilacDiyet(h);
    if (id.ab.length) {
      for (const r of Object.values(h.raporlar || {}).filter(r => raporSinifi(r) === 'mikro' && r.metin)) {
        const m = mikroCoz(r.metin);
        for (const a of id.ab) {
          const eslesen = m.abg.find(([ad, sir]) => sir === 'R' && abNorm(ad).startsWith(abNorm(a.ad).slice(0, 6)));
          if (eslesen) out.push({ lvl: 'w', et: 'Direnç', txt: `${a.ad} veriliyor, ${m.etken || 'etken'} dirençli` });
        }
      }
    }
    for (const k of konsHepsi(h)) {
      const zaman = k.cevapZamani || k.istem;
      if (k.cevaplandi && zaman && gunFarki(Date.now(), zaman) <= 1) out.push({ lvl: 'i', et: 'Konsültasyon', txt: `${k.bolum} cevapladı` });
      if (!k.cevaplandi && k.istem && gunFarki(Date.now(), k.istem) <= KONS_GUN) out.push({ lvl: 'i', et: 'Bekleyen kons.', txt: `${k.bolum} (${new Date(k.istem).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })})` });
    }
    return { liste: out, seri, tablo };
  }

  /* =================== antibiyotik ve diyet =================== */
  // Jenerik ve Türkiye'de yaygın ticari adlar. Metin Türkçe küçük harfe çevrilip aranır.
  const ANTIBIYOTIK = [
    ['Seftriakson', /seftriakson|ceftriax|rocephin|desefin|novosef|iesef|unasef|seftriaks/],
    ['Sefazolin', /sefazolin|cefazolin|cefozin|maksiporin|sefazol/],
    ['Sefuroksim', /sefuroksim|cefuroxim|zinnat|cefaks|aksef/],
    ['Sefoperazon-sulbaktam', /sefoperazon|cefoperazon|sulperazon/],
    ['Seftazidim', /seftazidim|ceftazidim|fortum/],
    ['Sefepim', /sefepim|cefepim|maxipime/],
    ['Piperasilin-tazobaktam', /piperasilin|piperacil|tazocin|tazoper|tazobaktam/],
    ['Ampisilin-sulbaktam', /ampisilin|ampicil|duocid|sulcid|alfasilin|ampisid/],
    ['Amoksisilin-klavulanat', /amoksisilin|amoxicil|augmentin|klamoks|croxilex|klavulan/],
    ['Meropenem', /meropenem|meronem/],
    ['İmipenem', /imipenem|tienam/],
    ['Ertapenem', /ertapenem|invanz/],
    ['Vankomisin', /vankomisin|vancomycin|vancotek|edicin/],
    ['Teikoplanin', /teikoplanin|teicoplanin|targocid/],
    ['Linezolid', /linezolid|zyvoxid/],
    ['Daptomisin', /daptomisin|daptomycin|cubicin/],
    ['Tigesiklin', /tigesiklin|tigecyclin|tygacil/],
    ['Metronidazol', /metronidazol|metronidazole|flagyl|nidazol/],
    ['Siprofloksasin', /siprofloksasin|ciprofloxacin|siproksin|cipro\b/],
    ['Levofloksasin', /levofloksasin|levofloxacin|tavanic/],
    ['Moksifloksasin', /moksifloksasin|moxifloxacin|avelox/],
    ['Gentamisin', /gentamisin|gentamicin/],
    ['Amikasin', /amikasin|amikacin|amikozit/],
    ['Kolistin', /kolistin|colistin|colimycin|kolimisin/],
    ['Klindamisin', /klindamisin|clindamycin|klindan|cleocin/],
    ['TMP-SMX', /trimetoprim|sulfametoksazol|bactrim|septra|tmp-?smx/],
    ['Azitromisin', /azitromisin|azithromycin|zitromax/],
    ['Klaritromisin', /klaritromisin|clarithromycin|klacid/],
    ['Doksisiklin', /doksisiklin|doxycyclin|monodoks/],
    ['Flukonazol', /flukonazol|fluconazol|triflucan|candifix/],
    ['Kaspofungin', /kaspofungin|caspofungin|cancidas/],
    ['Anidulafungin', /anidulafungin|ecalta/],
    ['Mikafungin', /mikafungin|micafungin|mycamine/],
  ];
  // Diyet yalnızca "Rejim" ifadesinden ve "Oral yok / Oral kapalı"dan alınır: Rejim-1, Rejim-1 + çorba, Oral yok
  const REJIM_RE = /rejim\s*[-–:.]?\s*\d{1,2}[a-zçğıöşü]?(?:\s*\+\s*[a-zçğıöşü0-9.]+(?:\s[a-zçğıöşü][a-zçğıöşü0-9.]*)?){0,3}/g;
  const ORAL_RE = /oral\s*[-:]?\s*(yok|kapali)/g;
  function rejimleriBul(satir) {
    const k = kucuk(satir);   // Türkçe küçük harf, uzunluk aynı kalır
    const oral = [...k.matchAll(ORAL_RE)].map(m => 'Oral ' + (m[1] === 'yok' ? 'yok' : 'kapalı'));
    return [...k.matchAll(REJIM_RE)].map(m => {
      const r = satir.slice(m.index, m.index + m[0].length).toLocaleLowerCase('tr').replace(/\s+/g, ' ').replace(/\s*\+\s*/g, ' + ').replace(/rejim\s*[-–:.]?\s*/, 'Rejim-').trim();
      return r.charAt(0).toLocaleUpperCase('tr') + r.slice(1);
    }).concat(oral);
  }
  const ANTIKOAGULAN = [
    ['Enoksaparin', /enoksaparin|enoxaparin|(^|[^a-zçğöşü])enoks?|(^|[^a-zçğöşü])enox|clexan|kleksan|klexan|lovenox|inhixa|oksapar|oxapar/],
    ['DMAH', /(^|[^a-zçğöşü])(dmah|lmwh)([^a-zçğöşü]|$)|düşük molekül/],
    ['Tinzaparin', /tinzaparin|innohep/],
    ['Bemiparin', /bemiparin|hibor/],
    ['Dalteparin', /dalteparin|fragmin/],
    ['Nadroparin', /nadroparin|fraxiparin/],
    ['Heparin', /(^|[^a-zçğıöşü])heparin(?!(ize|li|lize|ize edilmiş|\s*lock|\s*kilit|li sf|li serum))/],
    ['Fondaparinuks', /fondaparin|arixtra/],
    ['Rivaroksaban', /rivaroksaban|rivaroxaban|xarelto/],
    ['Apiksaban', /apiksaban|apixaban|eliquis/],
    ['Dabigatran', /dabigatran|pradaxa/],
    ['Edoksaban', /edoksaban|edoxaban|lixiana/],
    ['Varfarin', /varfarin|warfarin|coumadin/],
  ];
  // Boşlukları silinmiş satırda aranan uzun, karışmayacak adlar
  const BITISIK_DVT = [
    ['Enoksaparin', /enoksaparin|enoxaparin|clexane|inhixa|kleksan|oksapar|oxapar/],
    ['Asetilsalisilik asit', /asetilsalisilik|aspirin|coraspin|ecopirin/], ['Klopidogrel', /klopidogrel|clopidogrel|plavix/], ['Tikagrelor', /tikagrelor|ticagrelor|brilinta/],
    ['Tinzaparin', /tinzaparin|innohep/], ['Bemiparin', /bemiparin/], ['Dalteparin', /dalteparin|fragmin/],
    ['Nadroparin', /nadroparin|fraxiparin/], ['Fondaparinuks', /fondaparin|arixtra/],
    ['Rivaroksaban', /rivaroksaban|rivaroxaban|xarelto/], ['Apiksaban', /apiksaban|apixaban|eliquis/],
    ['Antiembolik çorap', /antiembolik|kompresyonçorab|varisçorab|elastikçorap/],
  ];
  const MEKANIK_DVT = [
    ['Antiembolik çorap', /antiembolik|anti-embolik|anti embolik|tromboembolik çorap|kompresyon çorab|varis çorab|elastik çorap|elastik bandaj|dvt çorab|\bteds?\b/],
    ['Pnömatik kompresyon', /pnömatik|pnomatik|(^|[^a-zçğöşü])ipc([^a-zçğöşü]|$)|aralıklı kompresyon|aralikli kompresyon/],
  ];
  // Satırda bu ifadeler varsa ilaç kesilmiş/verilmiyor sayılır
  // (Doz bazındaki "verilmedi" bilerek yok: formda her dozun yanında yazabiliyor, ilacın kesildiği anlamına gelmiyor)
  const KESILDI_RE = /kesildi|durduruldu|iptal edildi|(^|[^a-zçğöşü])iptal([^a-zçğöşü]|$)/;
  const MIDE_KORUYUCU = [
    ['Pantoprazol', /pantoprazol|pantoloc|(^|[^a-zçğıöşü])panto([^a-zçğıöşü]|$)|pulcet|zurcal|protonix/],
    ['Esomeprazol', /esomeprazol|nexium/],
    ['Lansoprazol', /lansoprazol|lansor/],
    ['Omeprazol', /(^|[^a-zçğıöşüs])omeprazol|losec/],
    ['Rabeprazol', /rabeprazol|pariet/],
    ['Famotidin', /famotidin|famodin|nevofam/],
    ['Ranitidin', /ranitidin|ulcuran/],
  ];
  const ANTIPLATELET = [
    ['Asetilsalisilik asit', /asetilsalisilik|aspirin|coraspin|ecopirin|(^|[^a-zçğıöşü])asa\s*(?:100|300|81)\b/],   // "ASA II" (anestezi sınıfı) sayılmaz
    ['Klopidogrel', /klopidogrel|clopidogrel|plavix|karum|pingel/],
    ['Tikagrelor', /tikagrelor|ticagrelor|brilinta/],
    ['Prasugrel', /prasugrel|effient/],
  ];
  const kucuk = trKucuk;   // eşleştirme için: ı ile i aynı sayılır
  // Hemşire gözlem formundaki "DVT profilaksisi: Var / Yok", "[X] Evet [ ] Hayır" gibi alanlar.
  // true = uygulanıyor, false = yok işaretlenmiş, null = alan yok/anlaşılamadı
  const DVT_ALAN_RE = /(?:dvt|derin ven trombozu|tromboemboli|vte)\s*(?:profilaksi\S*|proflaksi\S*|önlem\S*|onlem\S*|koruma\S*)/;
  const EVET_RE = /^(?:evet|var|mevcut|uygulandi|uygulaniyor|yapildi|yapiliyor|alıyor|aliyor|başlandi|baslandi|\+)(?![a-zçğöşü])/;
  const HAYIR_RE = /^(?:hayir|yok|uygulanmadi|yapilmadi|almiyor|gerek yok|endike değil|endike degil|-)(?![a-zçğöşü])/;
  function dvtAlani(k) {
    const m = k.match(DVT_ALAN_RE);
    if (!m) return null;
    const geri = k.slice(m.index + m[0].length).replace(/^[\s:.\-–=]+/, '').slice(0, 40);
    const isaret = /^(?:\[\s*[x✓✔■●]\s*\]|\(\s*[x✓✔■●]\s*\)|[☒☑✓✔■●x])\s*/;
    const bos = /^(?:\[\s*\]|\(\s*\)|[☐□○])\s*/;
    // Onay kutulu biçim: işaretli kutudan hemen sonraki kelime geçerli
    if (/[☒☑☐□■●○✓✔\[\(]/.test(geri.slice(0, 3)) || /^x\s/.test(geri)) {
      let t = geri;
      for (let i = 0; i < 4 && t; i++) {
        const im = t.match(isaret), bm = !im && t.match(bos);
        const sonra = (im || bm) ? t.slice((im || bm)[0].length) : t;
        const kelime = sonra.match(/^\S+/);
        if (im && kelime) { if (EVET_RE.test(sonra)) return true; if (HAYIR_RE.test(sonra)) return false; }
        t = sonra.slice(kelime ? kelime[0].length : 1).trim();
      }
      return null;
    }
    if (HAYIR_RE.test(geri)) return false;
    if (EVET_RE.test(geri)) return true;
    return null;
  }
  function ilacRaporuCoz(r) {
    const satirlar = trDuzelt(r.metin || '').split('\n').map(l => l.trim()).filter(Boolean);
    const ab = new Map(), diyet = [], dvt = new Map(), ppi = new Map(), ap = new Map();
    for (let i = 0; i < satirlar.length; i++) {
      const l = satirlar[i];
      const k = kucuk(l);
      const kes = l.length > 110 ? l.slice(0, 110) + '…' : l;
      // PDF'te kelimeler parça parça gelebilir ("Clexa ne", "E N O K S A P A R İ N"): boşluksuz hâlinde de ara
      const bitisik = k.replace(/[\s.\-]+/g, '');
      for (const d of rejimleriBul(l)) if (!diyet.includes(d)) diyet.push(d);
      if (KESILDI_RE.test(k)) continue;   // kesilmiş / verilmeyen ilaç
      let alan = dvtAlani(k);
      // "DVT profilaksisi" etiketi tek başına bir satırdaysa cevap bir sonraki satırdadır
      if (alan === null && DVT_ALAN_RE.test(k) && i + 1 < satirlar.length && kucuk(k).replace(DVT_ALAN_RE, '').replace(/[\s:.\-–]/g, '') === '') alan = dvtAlani(k + ' ' + kucuk(satirlar[i + 1]));
      if (alan === true && !dvt.has('DVT profilaksisi (formda işaretli)')) dvt.set('DVT profilaksisi (formda işaretli)', kes);
      for (const [ad, re] of ANTIBIYOTIK) if (re.test(k) && !ab.has(ad)) ab.set(ad, kes);
      for (const [ad, re] of ANTIKOAGULAN) if (re.test(k) && !dvt.has(ad)) dvt.set(ad, kes);
      if (!KESILDI_RE.test(bitisik)) for (const [ad, re] of BITISIK_DVT) if (re.test(bitisik) && !dvt.has(ad)) dvt.set(ad, kes);
      for (const [ad, re] of MEKANIK_DVT) if (re.test(k) && !dvt.has(ad)) dvt.set(ad, kes);
      for (const [ad, re] of MIDE_KORUYUCU) if (re.test(k) && !ppi.has(ad)) ppi.set(ad, kes);
      for (const [ad, re] of ANTIPLATELET) if (re.test(k) && !ap.has(ad)) ap.set(ad, kes);
    }
    return { ab, diyet, dvt, ppi, ap };
  }
  // Kan sulandırıcı / antiplatelet ilaçlar: hastanın son 2 gündeki bütün metin raporlarında (ilaç raporu, gözlem formu,
  // order, diğer) ilaç adı aranır; bulunan her ilaç bir kez, bulunduğu belgeyle yazılır.
  const KAN_ILACLARI = () => ANTIKOAGULAN.concat(ANTIPLATELET);
  function kanIlaclari(h) {
    const raporlar = Object.values(h.raporlar || {}).filter(r => r.metin && !['mikro', 'rad', 'kons', 'ameliyat'].includes(raporSinifi(r)));
    if (!raporlar.length) return [];
    const g = r => gunAnahtar(r.zaman || r.tarih || r.okunma);
    const son = raporlar.map(g).sort().at(-1);
    const bul = new Map();
    for (const r of raporlar.filter(r => gunFarki(new Date(son).getTime(), new Date(g(r)).getTime()) <= 1).sort((a, b) => (b.zaman || b.tarih || 0) - (a.zaman || a.tarih || 0))) {
      for (const l of trDuzelt(r.metin).split('\n').map(x => x.trim()).filter(Boolean)) {
        const k = kucuk(l), bitisik = k.replace(/[\s.\-]+/g, '');
        if (KESILDI_RE.test(k)) continue;
        const kes = l.length > 110 ? l.slice(0, 110) + '…' : l;
        for (const [ad, re] of KAN_ILACLARI()) {
          if (bul.has(ad)) continue;
          const m = k.match(re);
          if (m) { const bas = m.index + m[0].search(/[a-zçğıöşü]/); const yazilan = (k.slice(bas).match(/^[a-zçğıöşü]+/) || [''])[0]; const ok = yazilan.length >= 4 && !ad.toLocaleLowerCase('tr').startsWith(yazilan) ? ' (' + yazilan.charAt(0).toLocaleUpperCase('tr') + yazilan.slice(1) + ')' : ''; bul.set(ad, { ad: ad + ok, satir: kes, kaynak: r.baslik }); }
        }
        for (const [ad, re] of BITISIK_DVT) if (!bul.has(ad) && !/çorap/.test(ad) && re.test(bitisik)) bul.set(ad, { ad, satir: kes, kaynak: r.baslik });
      }
    }
    return [...bul.values()];
  }
  // Hastanın ilaç raporlarından: güncel antibiyotikler (kaçıncı gün) ve son diyet bilgisi
  function ilacDiyet(h) {
    const raporlar = Object.values(h.raporlar || {}).filter(r => raporSinifi(r) === 'ilac' && r.metin && turAcikMi(r.tur, r.baslik))
      .map(r => ({ r, g: gunAnahtar(r.zaman || r.tarih || r.okunma), ...ilacRaporuCoz(r) }))
      .sort((a, b) => a.g < b.g ? -1 : a.g > b.g ? 1 : (a.r.okunma || 0) - (b.r.okunma || 0));
    if (!raporlar.length) { const kan = kanIlaclari(h); return { var: kan.length > 0, ab: [], diyet: [], dvt: kan, sonGun: null, ilkGun: null, okunanlar: [] }; }
    const gunler = [...new Set(raporlar.map(x => x.g))];
    const sonGun = gunler.at(-1), ilkGun = gunler[0];
    const gunde = g => raporlar.filter(x => x.g === g);
    // Her rapor başlığının (YB İlaç Gözlem, Hasta Analiz Raporu…) en son raporu birlikte değerlendirilir;
    // biri ilaç içermeyen daha yeni bir rapor olsa bile diğerindeki ilaçlar kaybolmaz.
    const basligaGore = new Map();
    for (const x of raporlar) basligaGore.set(x.r.baslik, x);   // sıralı olduğu için en son kalan en yenisi
    // + son günün bütün raporları (aynı gün birden çok vardiya gözlem formu olabilir)
    const sonRap = [...new Set([...basligaGore.values()].filter(x => gunFarki(new Date(sonGun).getTime(), new Date(x.g).getTime()) <= 1).concat(raporlar.filter(x => x.g === sonGun)))];
    const abSon = new Map(); sonRap.forEach(x => x.ab.forEach((satir, ad) => abSon.set(ad, satir)));
    const ab = [...abSon.entries()].map(([ad, satir]) => {
      // geriye doğru kesintisiz kaç gün raporlarda geçiyor
      let i = gunler.length - 1, bas = sonGun;
      while (i >= 0 && gunde(gunler[i]).some(x => x.ab.has(ad))) { bas = gunler[i]; i--; }
      const gun = gunFarki(new Date(sonGun).getTime(), new Date(bas).getTime()) + 1;
      return { ad, satir, gun, enAz: bas === ilkGun && gunler.length > 1 };
    }).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
    let diyet = [...new Set(sonRap.flatMap(x => x.diyet))].slice(0, 3), diyetGun = sonGun;
    if (!diyet.length) { const onceki = [...raporlar].reverse().find(x => x.diyet.length); if (onceki) { diyet = onceki.diyet.slice(0, 3); diyetGun = onceki.g; } }
    const topla = alan => { const m = new Map(); sonRap.forEach(x => x[alan].forEach((satir, ad) => { if (!m.has(ad)) m.set(ad, { satir, kaynak: x.r.baslik }); })); return [...m.entries()].map(([ad, v]) => ({ ad, satir: v.satir, kaynak: v.kaynak })); };
    let dvt = topla('dvt');
    // Formda işaretli alan yalnızca başka kanıt yoksa gösterilir (ilaç adı daha bilgilendirici)
    if (dvt.length > 1) dvt = dvt.filter(a => !/formda işaretli/.test(a.ad));
    const sonUrl = (sonRap.at(-1) || {}).r;
    const okunanlar = [...new Set(sonRap.map(x => x.r.baslik))];
    const gozlemOkundu = sonRap.some(x => gozlemFormuMu(x.r.tur, x.r.baslik));
    return { var: true, ab, diyet, diyetGun, sonGun, ilkGun, dvt: kanIlaclari(h), okunanlar, gozlemOkundu, kaynak: sonUrl ? { url: sonUrl.url, baslik: sonUrl.baslik } : null };
  }
  const abNorm = s => kucuk(s).replace(/[^a-zçğıöşü]/g, '');
  function abEtiket(a) { return a.ad; }

  /* =================== mikrobiyoloji ve radyoloji metni =================== */
  function mikroCoz(metin) {
    const t = metin.replace(/\s+/g, ' ');
    let durum = 'bilinmiyor';
    if (/üreme (olmadı|yok|saptanmadı|gözlenmedi)|ÜREME (OLMADI|YOK|SAPTANMADI)|steril/i.test(t)) durum = 'neg';
    if (/üreme (var|oldu|saptandı)|ÜREME (VAR|OLDU|SAPTANDI)|üredi|ÜREDİ|izole edil|İZOLE EDİL|koloni/i.test(t)) durum = 'pos';
    if (/çalışılıyor|ÇALIŞILIYOR|devam ediyor|DEVAM EDİYOR|ön rapor|ÖN RAPOR/i.test(t) && durum === 'bilinmiyor') durum = 'bekliyor';
    const em = t.match(/(?:Etken|Üreyen|Izole|İzole edilen)[^:]*:\s*([A-ZÇĞİÖŞÜ][a-zçğıöşü]+(?:\s+[a-zçğıöşü]+){0,2})/) || t.match(/\b(Escherichia coli|Klebsiella \w+|Pseudomonas \w+|Enterococcus \w+|Staphylococcus \w+|Acinetobacter \w+|Enterobacter \w+|Proteus \w+|Candida \w+|Streptococcus \w+|Serratia \w+|Citrobacter \w+)/);
    const abg = [];
    for (const satir of metin.split('\n')) {
      const m = satir.trim().match(/^([A-ZÇĞİÖŞÜa-zçğıöşü][\wÇĞİÖŞÜçğıöşü\-\/ ().]{2,40}?)\s+(?:[<>≤≥]?\s*[\d.,\/]+\s+)?(S|I|R|Duyarlı|Dirençli|Orta duyarlı|DUYARLI|DİRENÇLİ)$/);
      if (m) abg.push([m[1].trim(), /^D[İIi]R|^R$/i.test(m[2]) ? 'R' : /^O|^I$/i.test(m[2]) ? 'I' : 'S']);
    }
    return { durum, etken: em ? em[1] : '', abg };
  }
  // Portalın konsültasyon raporu, hastanın tüm konsültasyonlarını alt alta listeler. Her kayıt:
  //   <sıra> <gg/aa/yyyy ss:dd:ss> ... (kayıt satırı)
  //   İstek Yapan Birim : ... / Konsültasyon isteyen Hekim ve Açıklaması : ...
  //   <istem metni>
  //   İsteği Karşılayan Birim : KOD / Bölüm
  //   Konsülte Eden Hekim ve Açıklaması : ... Konsültasyon Sonlandırma Durumu : <Bitti | boş>
  //   Sorumlu Dr. : ...
  //   <cevap metni>
  const KAYIT_SATIRI = /^\s*(\d{1,3})\s+(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::\d{2})?\b/;
  const dt = (g, a, y, s, d) => new Date(+y, +a - 1, +g, +s, +d).getTime();
  function konsKayitlari(metin) {
    const satirlar = trDuzelt(metin || '').split('\n').map(l => l.trim()).filter(l => l && !/^Sayfa\s*\d+/i.test(l));
    const kayitlar = [];
    let k = null, alan = null;
    for (const l of satirlar) {
      const m = l.match(KAYIT_SATIRI);
      if (m) {
        k = { sira: +m[1], istem: dt(m[2], m[3], m[4], m[5], m[6]), istemMetni: [], cevapMetni: [], bolum: '', durum: '', istekBirim: '' };
        // kayıt satırındaki diğer tarih-saatler (görülme / cevap zamanı olabilir)
        const tum = [...l.matchAll(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/g)].map(x => dt(x[1], x[2], x[3], x[4], x[5]));
        if (tum.length > 1) k.cevapZamani = Math.max(...tum);
        kayitlar.push(k); alan = 'baslik'; continue;
      }
      if (!k) continue;
      let mm;
      if ((mm = l.match(/İstek Yapan Birim\s*:\s*(.*)/i))) { k.istekBirim = mm[1].split('/').pop().trim(); alan = 'istekBas'; continue; }
      if (/Konsültasyon\s*isteyen\s*Hekim/i.test(l)) { alan = 'istem'; continue; }
      if ((mm = l.match(/İste[ğg]i Karşılayan Birim\s*:\s*(.*)/i))) { k.bolum = mm[1].split('/').pop().replace(/\s*Servisi?\s*$/i, '').trim() || mm[1].trim(); alan = 'karsilayan'; continue; }
      if (/Konsülte Eden Hekim/i.test(l)) { const d = l.match(/Sonlandırma Durumu\s*:\s*(.*)$/i); k.durum = d ? d[1].trim() : ''; alan = 'hekim'; continue; }
      if (/^Sorumlu Dr/i.test(l)) { alan = 'cevap'; continue; }
      if (alan === 'istem') k.istemMetni.push(l);
      else if (alan === 'cevap') k.cevapMetni.push(l);
    }
    return kayitlar.filter(x => x.bolum || x.cevapMetni.length).map(x => ({
      ...x, istemMetni: x.istemMetni.join('\n'), cevapMetni: x.cevapMetni.join('\n'),
      cevaplandi: /bitti|sonland|tamam/i.test(x.durum) || x.cevapMetni.length > 0,
    }));
  }
  // Hastanın bütün konsültasyon raporlarındaki kayıtlar, tekrarsız, yeniden eskiye
  function konsHepsi(h) {
    const harita = new Map();
    const raporlar = Object.values(h.raporlar || {}).filter(r => raporSinifi(r) === 'kons' && turAcikMi(r.tur, r.baslik)).sort((a, b) => (a.okunma || 0) - (b.okunma || 0));
    for (const r of raporlar) {
      const ks = konsKayitlari(r.metin);
      if (ks.length) ks.forEach(k => harita.set(`${k.istem}|${k.bolum}`, { ...k, rapor: r }));
      else { const e = konsCoz(r); harita.set(`eski|${r.no}|${r.baslik}`, { bolum: e.bolum, istem: r.zaman || r.tarih, istemMetni: '', cevapMetni: e.oneri, cevaplandi: e.cevaplandi, durum: '', rapor: r }); }
    }
    return [...harita.values()].sort((a, b) => (b.istem || 0) - (a.istem || 0));
  }
  function konsCoz(r) {
    const t = (r.metin || '').replace(/[ \t]+/g, ' ');
    const bm = t.match(/(?:Konsülte Edilen|İstenen|Konsültan|Cevaplayan)\s*(?:Bölüm|Birim|Klinik|Servis)?\s*:\s*([^\n]{3,60})/i);
    let bolum = bm ? bm[1].trim() : r.baslik.replace(/\s*(Konsültasyon(u|ları)?|KONSÜLTASYON(U)?)\s*/g, ' ').trim();
    if (!bolum || /^konsült/i.test(bolum)) bolum = r.baslik;
    // Öncelik: öneri > sonuç/kanaat/plan > değerlendirme/cevap
    const BITIS = /\n\s*\n|\n(?=(?:Uzm\.|Dr\.|Doç\.|Prof\.|Ar\.Gör|Konsültan|Tarih\s*:|[A-ZÇĞİÖŞÜ][a-zçğıöşü]+(?: [a-zçğıöşü]+)?\s*:))/;
    const bolumAl = re => { const m = t.match(re); return m ? m[1].split(BITIS)[0].trim() : ''; };
    const oneri = bolumAl(/(?:ÖNER[İI]LER?|Öneriler?)\s*:?\s*([\s\S]{5,})/) || bolumAl(/(?:SONUÇ|Sonuç|KANAAT|Kanaat|PLAN|Plan)\s*:?\s*([\s\S]{5,})/) || bolumAl(/(?:DEĞERLEND[İI]RME|Değerlendirme|CEVAP|Cevap)\s*:?\s*([\s\S]{5,})/);
    const cevaplandi = /cevap|yanıt|öneri|değerlendir|kanaat|görüldü|muayene/i.test(t);
    return { bolum, oneri, cevaplandi };
  }

  /* =================== gelen konsültasyonlar (servisimize istenenler) =================== */
  // Portalın Konsültasyon modülü. Betik yalnızca okur; isteği kabul etmez, hekim atamaz.
  const KONS_SERVIS_SAYFASI = '/doktor_konsultasyon_bolum_sec';
  const KONS_LISTE_RE = /^\/dr_konsultasyon_listesi\/[A-Za-z0-9_\-.]+$/;
  const RAPOR_ANAHTAR_RE = /^[A-Za-z0-9_\-.]+$/;
  const metinAl = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
  function konsServisleri(doc) {
    const out = [];
    for (const a of doc.querySelectorAll('a[href*="/dr_konsultasyon_listesi/"]')) {
      const url = a.getAttribute('href').replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0];
      if (KONS_LISTE_RE.test(url) && !out.some(x => x.url === url)) out.push({ ad: metinAl(a.querySelector('.mn-liste-karti__baslik') || a), url });
    }
    return out;
  }
  // Bir servisin konsültasyon listesi sayfası → kayıtlar. Aynı istek hem #aktif hem #arsiv altında olabilir; birleştirilir.
  function gelenKonsAyristir(doc, servis) {
    const harita = new Map();
    for (const [bolme, aktif] of [['#aktif', true], ['#arsiv', false]]) {
      for (const c of doc.querySelectorAll(`${bolme} .konsultasyon-card`)) {
        const id = (c.id || '').replace(/^card-(arsiv-)?/, '');
        if (!id) continue;
        const alan = {};
        for (const hucre of c.querySelectorAll('.kons-card__grid > div')) { const [e, d] = hucre.children; if (e && d) alan[trKucuk(metinAl(e))] = d; }
        const al = (...adlar) => { for (const a of adlar) if (alan[trKucuk(a)]) return metinAl(alan[trKucuk(a)]); return ''; };
        const tm = al('Tarih', 'İstem Tarihi').match(/(\d{2})\.(\d{2})\.(\d{4})(?:\D*(\d{1,2}):(\d{2}))?/);
        const istem = tm ? new Date(+tm[3], +tm[2] - 1, +tm[1], tm[4] ? +tm[4] : 0, tm[5] ? +tm[5] : 0).getTime() : null;
        // Başlık altı: "<isteyen birim> • <isteyen hekim>"
        const [isteyen = '', hekim = ''] = metinAl(c.querySelector('.kons-card__head p')).split('•').map(x => x.trim());
        let not = '';
        for (const d of c.querySelectorAll('.card-details > div:not(.kons-card__grid)')) {
          const [e, m] = d.children;
          if (e && m && /not/i.test(metinAl(e))) { not = (m.innerText || m.textContent || '').trim(); break; }
        }
        if (!not) not = metinAl(c.querySelector(`[id^="note-"]`));
        const ehkno = metinAl(c.querySelector('[id^="encrypted-hkno-"]'));
        const k = {
          id, servis: servis ? servis.ad : '', servisUrl: servis ? servis.url : '',
          ad: metinAl(c.querySelector('.kons-card__title h3')),
          rozet: metinAl(c.querySelector('.kons-card__title .badge')),
          isteyen, hekim, istem, saatli: !!(tm && tm[4]), protokol: al('Protokol', 'Hasta No'), yer: al('Hastanın Yeri', 'Kat/Yer').replace(/^-$/, ''),
          not, raporAnahtari: RAPOR_ANAHTAR_RE.test(ehkno) ? ehkno : '', aktif,
        };
        const once = harita.get(id);
        if (!once) harita.set(id, k);
        else { for (const [a, v] of Object.entries(k)) if (!once[a] && v) once[a] = v; once.aktif = once.aktif || aktif; }
      }
    }
    // "Toplam N kayıt" yazıp hiç kart bulunamıyorsa sayfanın yapısı değişmiş demektir
    const toplam = num(metinAl(doc.querySelector('#aktif .mn-hero p')) || '');
    const yapiBozuk = !!toplam && !doc.querySelectorAll('#aktif .konsultasyon-card').length;
    return { kayitlar: [...harita.values()], yapiBozuk };
  }
  // Bekleyenler önce (en eski istem en üstte), sonra son 5 günün arşivi (yeniden eskiye)
  const gelenKonsSirala = l => l.slice().sort((a, b) => (b.aktif - a.aktif) || (a.aktif ? (a.istem || 0) - (b.istem || 0) : (b.istem || 0) - (a.istem || 0)));
  const bekleyenKons = () => (gmGet(K.gelenKons, null)?.kayitlar || []).filter(k => k.aktif);
  const gorulmemisKons = () => { const g = new Set(gmGet(K.gorulenKons, [])); return bekleyenKons().filter(k => !g.has(k.id)); };
  async function gelenKonsGuncelle(log) {
    if (!gmGet(K.konsIzle, true)) return null;
    const onceki = gmGet(K.gelenKons, null);
    const kayit = { t: Date.now(), servisler: [], kayitlar: [], hata: '' };
    try {
      const sdoc = new DOMParser().parseFromString(await getText(KONS_SERVIS_SAYFASI), 'text/html');
      kayit.servisler = konsServisleri(sdoc);
      for (const s of kayit.servisler) {
        const { kayitlar, yapiBozuk } = gelenKonsAyristir(new DOMParser().parseFromString(await getText(s.url), 'text/html'), s);
        if (yapiBozuk) { kayit.hata = 'Konsültasyon listesinin yapısı değişmiş olabilir'; sorunEkle('kons', s.ad); }
        kayit.kayitlar.push(...kayitlar);
        await sleep(BEKLEME_MS);
      }
      if (!kayit.servisler.length) kayit.hata = 'Konsültasyon modülünde servis bulunamadı';
    } catch (e) {
      kayit.hata = e.sorun === 'oturum' ? 'Portal oturumu kapanmış' : `Konsültasyon listesi alınamadı (${e.message})`;
      if (e.sorun === 'oturum') sorunEkle('oturum'); else sorunEkle('kons', e.message);
      if (onceki) { kayit.kayitlar = onceki.kayitlar; kayit.servisler = onceki.servisler; kayit.t = onceki.t; }
    }
    gmSet(K.gelenKons, kayit);
    // Listeden düşen isteklerin "görüldü" işaretleri silinir
    const idler = new Set(kayit.kayitlar.map(k => k.id));
    gmSet(K.gorulenKons, gmGet(K.gorulenKons, []).filter(id => idler.has(id)));
    const bek = kayit.kayitlar.filter(k => k.aktif).length;
    if (log) log(kayit.hata ? `Gelen konsültasyonlar: ${kayit.hata}` : `Gelen konsültasyonlar: ${bek} bekleyen istek`);
    return kayit;
  }
  // Bildirim için: daha önce hiç görülmemiş bekleyen istekler. İlk okumada hepsi "bilinen" sayılır, bildirim gitmez.
  function yeniGelenKons() {
    const bek = bekleyenKons();
    const bilinen = gmGet(K.bilinenKons, null);
    gmSet(K.bilinenKons, bek.map(k => k.id).concat((bilinen || []).filter(id => !bek.some(k => k.id === id))).slice(-300));
    if (!bilinen) return [];
    const b = new Set(bilinen);
    return bek.filter(k => !b.has(k.id));
  }
  function radSonuc(metin) {
    const m = metin.match(/(SONUÇ|Sonuç|KANAAT|Kanaat|YORUM|Yorum|İZLENİM|İzlenim)\s*:?\s*([\s\S]+)/);
    if (!m) return { govde: metin, sonuc: '' };
    return { govde: metin.slice(0, m.index).trim(), sonuc: m[2].split(/\n\s*\n|Uzm\.|Dr\.|Doç\.|Prof\./)[0].trim() };
  }

  /* =================== stil =================== */
  // Okunaklı yazı tipi: Atkinson Hyperlegible (1-l-I, 0-O ayrımı belirgin). Yüklenemezse sistem yazı tipi kullanılır.
  const fontLink = document.createElement('link');
  fontLink.rel = 'stylesheet';
  fontLink.href = 'https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;600;700&family=Atkinson+Hyperlegible:wght@400;700&display=swap';
  document.head.appendChild(fontLink);
  const style = document.createElement('style');
  style.textContent = `
#ht-fab{position:fixed;right:18px;bottom:76px;z-index:2147483000;background:#0e6b6b;color:#fff;border:0;border-radius:22px;padding:10px 16px;font:600 14px system-ui;box-shadow:0 4px 14px rgba(0,0,0,.2);cursor:pointer}
#ht-fab b{background:#b91c1c;border-radius:9px;padding:0 6px;margin-left:6px;font-size:12px}
#ht-app{--bg:#f3f5f7;--pn:#fff;--ink:#111827;--mu:#4a5563;--fa:#6b7684;--ln:#e2e6eb;--l2:#eef1f4;--ac:#0e6b6b;--acb:#e6f2f2;--hi:#b45309;--lo:#1d4ed8;--kr:#b91c1c;--krb:#fdeeee;--wa:#8a4b00;--wab:#fff4e0;--in:#1e40af;--inb:#eaf0fd;
 position:fixed;inset:0;z-index:2147483001;background:var(--bg);color:var(--ink);font-size:15px;line-height:1.45;font-family:var(--ht-font);display:flex;flex-direction:column;-webkit-font-smoothing:antialiased}
#ht-app[data-font=okunakli]{--ht-font:'Atkinson Hyperlegible Next','Atkinson Hyperlegible',system-ui,-apple-system,sans-serif}
#ht-app[data-font=sistem]{--ht-font:system-ui,-apple-system,'Segoe UI',sans-serif}
#ht-app *{box-sizing:border-box;min-width:0}
#ht-app button,#ht-app select,#ht-app input{font:inherit;color:inherit}
#ht-app .btn{border:1px solid var(--ln);background:var(--pn);border-radius:8px;padding:6px 11px;cursor:pointer}
#ht-app .btn:hover{border-color:#c5ccd5}
#ht-app .btn.p{background:var(--ac);border-color:var(--ac);color:#fff}
#ht-app .btn:disabled{opacity:.5;cursor:default}
#ht-app .top{display:flex;align-items:center;gap:14px;padding:10px 18px;background:var(--pn);border-bottom:1px solid var(--ln)}
#ht-app .brand{font-weight:700;font-size:15px}
#ht-app .tabs{display:flex;gap:2px;margin-left:8px}
#ht-app .tabs button{border:0;background:none;padding:8px 12px;border-radius:8px;color:var(--mu);cursor:pointer}
#ht-app .tabs button.on{background:var(--acb);color:var(--ac);font-weight:600}
#ht-app .durum{margin-left:auto;color:var(--mu);font-size:12.5px;text-align:right}
#ht-app .main{flex:1;display:grid;grid-template-columns:270px 1fr;overflow:hidden}
#ht-app aside{background:var(--pn);border-right:1px solid var(--ln);display:flex;flex-direction:column;overflow:hidden}
#ht-app aside input{margin:10px;padding:8px 10px;border:1px solid var(--ln);border-radius:8px}
#ht-app .plist{overflow:auto;flex:1}
#ht-app .pi{display:grid;grid-template-columns:40px 1fr auto;gap:8px;align-items:center;padding:9px 12px;border-bottom:1px solid var(--l2);cursor:pointer}
#ht-app .pi:hover{background:#f7f9fa}
#ht-app .pi.on{background:var(--acb);box-shadow:inset 3px 0 0 var(--ac)}
#ht-app .pi .ad{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
#ht-app .pi .alt{color:var(--mu);font-size:12px}
#ht-app .oda{font-variant-numeric:tabular-nums;font-weight:700;color:var(--ac)}
#ht-app .sec-h{padding:10px 12px 4px;font-size:11.5px;font-weight:700;color:var(--fa);text-transform:uppercase;letter-spacing:.4px}
#ht-app .bdg{font-size:11px;font-weight:700;border-radius:9px;padding:1px 7px;line-height:16px}
#ht-app .bdg.k{background:var(--krb);color:var(--kr)} #ht-app .bdg.w{background:var(--wab);color:var(--wa)} #ht-app .bdg.i{background:var(--inb);color:var(--in)}
#ht-app .view{overflow:auto;padding:18px 22px 40px}
#ht-app h1{font-size:20px;margin:0 0 2px} #ht-app .sub{color:var(--mu);margin:0 0 14px;font-size:13px}
#ht-app .card{background:var(--pn);border:1px solid var(--ln);border-radius:10px;margin-bottom:14px}
#ht-app .card>h2{font-size:14px;margin:0;padding:11px 14px;border-bottom:1px solid var(--ln);display:flex;gap:8px;align-items:center}
#ht-app .card>h2 .r{margin-left:auto;font-weight:400;font-size:12.5px;color:var(--mu)}
#ht-app table{border-collapse:collapse;width:100%}
#ht-app th,#ht-app td{padding:7px 9px;border-bottom:1px solid var(--l2);text-align:left;vertical-align:top}
#ht-app td{font-size:14.5px}
#ht-app th{font-size:12.5px;font-weight:700;color:var(--mu);background:#fafbfc;white-space:nowrap;position:sticky;top:0;z-index:1}
#ht-app .n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
#ht-app tr.cl{cursor:pointer} #ht-app tr.cl:hover td{background:#fafcfc}
#ht-app .vH{color:var(--hi);font-weight:600} #ht-app .vL{color:var(--lo);font-weight:600}
#ht-app .vK{color:#fff;background:var(--kr);border-radius:4px;padding:0 4px;font-weight:700}
#ht-app .ok{font-size:11px;margin-left:2px} #ht-app .up{color:var(--hi)} #ht-app .dn{color:var(--lo)}
#ht-app .q{color:var(--fa)} #ht-app .mu{color:var(--mu);font-size:12.5px}
#ht-app .al{display:inline-flex;gap:5px;align-items:baseline;font-size:12.5px;border-radius:6px;padding:2px 7px;margin:0 4px 4px 0;white-space:nowrap}
#ht-app .al b{font-size:10.5px;text-transform:uppercase;letter-spacing:.3px}
#ht-app .al.k{background:var(--krb);color:var(--kr)} #ht-app .al.w{background:var(--wab);color:var(--wa)} #ht-app .al.i{background:var(--inb);color:var(--in)}
#ht-app .today{background:#f1f8f7} #ht-app th.today{background:#e2f1ef;color:var(--ac)}
#ht-app .grp td{background:#fafbfc;font-weight:700;font-size:11.5px;color:var(--mu);text-transform:uppercase;letter-spacing:.4px}
#ht-app .trends{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-bottom:14px}
#ht-app .tc{background:var(--pn);border:1px solid var(--ln);border-radius:10px;padding:10px 12px}
#ht-app .tc .lb{font-size:12px;color:var(--mu);display:flex;justify-content:space-between}
#ht-app .tc .vl{font-size:24px;font-weight:600;font-variant-numeric:tabular-nums;margin:2px 0}
#ht-app .ptabs{display:flex;gap:2px;border-bottom:1px solid var(--ln);padding:0 8px}
#ht-app .ptabs button{border:0;background:none;padding:10px 12px;border-bottom:2px solid transparent;color:var(--mu);cursor:pointer;margin-bottom:-1px}
#ht-app .ptabs button.on{color:var(--ac);border-bottom-color:var(--ac);font-weight:600}
#ht-app .cnt{font-size:11px;background:var(--l2);border-radius:8px;padding:0 6px;margin-left:4px}
#ht-app .item{padding:13px 15px;border-bottom:1px solid var(--l2)} #ht-app .item:last-child{border-bottom:0}
#ht-app .ih{display:flex;gap:8px;align-items:center;flex-wrap:wrap} #ht-app .ih .d{margin-left:auto;color:var(--mu);font-size:12.5px}
#ht-app .conc{margin:8px 0 0;padding:9px 12px;background:#f2f7f7;border-left:3px solid var(--ac);font-size:14.5px;line-height:1.5;white-space:pre-wrap}
#ht-app .raw{white-space:pre-wrap;font-size:13.5px;line-height:1.5;color:#26303d;margin-top:8px;max-height:260px;overflow:auto}
#ht-app details summary{cursor:pointer;color:var(--mu);font-size:12.5px;margin-top:8px}
#ht-app .abg{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:3px 14px;margin-top:9px;font-size:13px}
#ht-app .abg i{font-style:normal;font-weight:700;display:inline-block;width:18px;text-align:center;border-radius:4px;margin-right:6px}
#ht-app .abg .S{color:#15803d;background:#e8f6ec} #ht-app .abg .R{color:var(--kr);background:var(--krb)} #ht-app .abg .I{color:var(--wa);background:var(--wab)}
#ht-app .pill{font-size:11.5px;font-weight:600;border-radius:10px;padding:1px 8px}
#ht-app .pill.pos{background:var(--krb);color:var(--kr)} #ht-app .pill.neg{background:#e8f6ec;color:#15803d} #ht-app .pill.bekliyor,#ht-app .pill.bilinmiyor{background:var(--l2);color:var(--mu)}
#ht-app .todo{display:flex;gap:8px;align-items:center;padding:7px 14px;border-bottom:1px solid var(--l2)}
#ht-app .todo.done span{text-decoration:line-through;color:var(--fa)}
#ht-app .todo .x{margin-left:auto;border:0;background:none;color:var(--fa);cursor:pointer}
#ht-app .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
#ht-app input[type=text],#ht-app input[type=date],#ht-app select,#ht-app textarea{border:1px solid var(--ln);border-radius:8px;padding:6px 9px;background:#fff}
#ht-app textarea{width:100%;min-height:90px;font:inherit;resize:vertical}
#ht-app .sel{display:grid;grid-template-columns:28px 48px 1fr auto;gap:8px;align-items:center;padding:7px 12px;border-bottom:1px solid var(--l2)}
#ht-app .log{font:12px ui-monospace,monospace;background:#f6f7f9;border-radius:6px;padding:8px;white-space:pre-wrap;max-height:240px;overflow:auto}
#ht-app .empty{padding:28px;color:var(--mu);text-align:center}
#ht-app .sorun{display:flex;gap:12px;align-items:flex-start;background:var(--wab);border:1px solid #f0d9a8;color:#5c3b00;border-radius:10px;padding:10px 14px;margin-bottom:14px}
#ht-app .sorun.agir{background:var(--krb);border-color:#f3c4c4;color:#7a1414}
#ht-app .sorun ul{margin:4px 0 4px 18px;padding:0} #ht-app .sorun .btn{margin-left:auto;flex:none}
#ht-app .mob{display:none}
@media (max-width:760px){
  #ht-app{font-size:15px}
  #ht-app input,#ht-app select,#ht-app textarea{font-size:16px}
  #ht-app .top{flex-wrap:wrap;gap:8px;padding:8px 10px;padding-top:max(8px,env(safe-area-inset-top))}
  #ht-app .brand{display:none}
  #ht-app .mob{display:inline-block}
  #ht-app .masa{display:none}
  #ht-app .tabs{order:3;width:100%;margin:0;overflow-x:auto;flex-wrap:nowrap}
  #ht-app .tabs button{white-space:nowrap}
  #ht-app .durum{order:4;width:100%;margin:0;text-align:left;font-size:12px}
  #ht-app #ht-gunc{margin-left:auto}
  #ht-app .main{grid-template-columns:1fr;position:relative}
  #ht-app aside{position:absolute;inset:0;z-index:5;display:none}
  #ht-app.menu-acik aside{display:flex}
  #ht-app .view{padding:12px 12px 60px}
  #ht-app h1{font-size:18px}
  #ht-app .trends{grid-template-columns:repeat(2,minmax(0,1fr))}
  #ht-app .tc .vl{font-size:20px}
  #ht-app .ptabs{overflow-x:auto;flex-wrap:nowrap} #ht-app .ptabs button{white-space:nowrap}
  #ht-app td,#ht-app th{padding:6px 7px}
  #ht-app #ht-pbody table td:first-child,#ht-app #ht-pbody table th:first-child{position:sticky;left:0;background:var(--pn);z-index:1;max-width:140px}
  #ht-app .sorun{flex-direction:column}
}
#ht-app .kaynak{font-size:12.5px;color:var(--ac);text-decoration:none;white-space:nowrap}
#ht-app .kaynak:hover{text-decoration:underline}
#ht-app td[data-url]{cursor:pointer}
#ht-app td[data-url]:hover{background:#eaf4f3;box-shadow:inset 0 -2px 0 var(--ac)}
#ht-app .tc[data-url]{cursor:pointer}
#ht-app .tc[data-url]:hover{border-color:var(--ac)}
#ht-app .ek{display:block;font-size:11px;color:var(--fa);font-weight:400;white-space:nowrap}
#ht-app .mk{background:var(--pn);border:1px solid var(--ln);border-radius:10px;padding:10px 12px;margin-bottom:10px}
#ht-app .mk .ust{display:flex;gap:8px;align-items:baseline}
#ht-app .mk .deg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 10px;margin-top:8px;font-size:14px}
#ht-app .mk .deg span.k{color:var(--mu);font-size:12px;display:block}
#ht-fab{bottom:max(76px,calc(env(safe-area-inset-bottom) + 76px))}
#ht-app .kbd{font:11px ui-monospace,monospace;border:1px solid var(--ln);border-bottom-width:2px;border-radius:4px;padding:0 4px;color:var(--mu)}
/* ===== 1.4 arayüz: pano, özet kutucukları, gece teması ===== */
#ht-app{--sh:0 1px 2px rgba(16,24,40,.06);--okc:#15803d;--okb:#e6f5ea;--hov:#f7f9fa;--th:#fafbfc;--tdy:#f1f8f7;--tdyh:#e2f1ef}
#ht-app.gece{--bg:#0f1418;--pn:#172027;--ink:#e7edf2;--mu:#a3afbb;--fa:#7a8794;--ln:#26313a;--l2:#1e2830;--ac:#4fb7ae;--acb:#173332;--hi:#f0a65a;--lo:#8fb0ff;--kr:#ff8a8a;--krb:#3a1a1c;--wa:#f3c46e;--wab:#33280f;--in:#8fb0ff;--inb:#1a2440;--sh:none;--okc:#6fd39a;--okb:#14301f;--hov:#1d2830;--th:#1a242c;--tdy:#16302e;--tdyh:#1b3a37;color-scheme:dark}
#ht-app.gece .btn.p{color:#0f1418} #ht-app.gece .vK,#ht-app.gece td.cK{color:#0f1418}
#ht-app.gece input,#ht-app.gece select,#ht-app.gece textarea{background:var(--bg);border-color:var(--ln)}
#ht-app.gece .sorun{color:var(--wa);border-color:var(--ln)} #ht-app.gece .sorun.agir{color:var(--kr)}
#ht-app .pi:hover,#ht-app tr.cl:hover td{background:var(--hov)}
#ht-app.gece{--band:#1b3530}
#ht-app.gece .grp td{background:var(--th)} #ht-app.gece .conc{background:var(--l2)} #ht-app.gece .raw{color:var(--ink)} #ht-app.gece .log{background:var(--l2)}
#ht-app.gece input[type=text],#ht-app.gece input[type=date],#ht-app.gece select,#ht-app.gece textarea{background:var(--bg);color:var(--ink)}
#ht-app.gece .abg .S,#ht-app.gece .pill.neg{background:var(--okb);color:var(--okc)} #ht-app.gece .btn:hover{border-color:var(--fa)}
#ht-app th{background:var(--th)} #ht-app .today{background:var(--tdy)} #ht-app th.today{background:var(--tdyh)}
#ht-app td[data-url]:hover{background:var(--acb)}
#ht-app .card,#ht-app .tc{box-shadow:var(--sh);border-radius:12px}
#ht-app .prog{height:3px;background:var(--l2);flex:none}#ht-app .prog i{display:block;height:100%;width:0;background:var(--ac);transition:width .3s}
#ht-app .tema{border:1px solid var(--ln);background:var(--pn);border-radius:8px;padding:6px 10px;cursor:pointer}
#ht-app .kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}
#ht-app .kpi .tik{cursor:pointer}#ht-app .kpi .tik:hover{border-color:var(--ac)}
#ht-app .kpi div{background:var(--pn);border:1px solid var(--ln);border-radius:12px;padding:9px 14px;box-shadow:var(--sh)}
#ht-app .kpi b{display:block;font-size:26px;line-height:1.15;font-variant-numeric:tabular-nums}
#ht-app .kpi span{color:var(--mu);font-size:13px}
#ht-app .kpi .k b{color:var(--kr)}#ht-app .kpi .w b{color:var(--wa)}#ht-app .kpi .i b{color:var(--in)}#ht-app .kpi .o b{color:var(--ac)}
#ht-app .seg{display:inline-flex;border:1px solid var(--ln);border-radius:9px;overflow:hidden;background:var(--pn)}
#ht-app .seg button{border:0;background:none;color:var(--mu);font:inherit;font-size:13.5px;padding:6px 14px;cursor:pointer;min-height:34px}
#ht-app .seg button+button{border-left:1px solid var(--ln)} #ht-app .seg button.on{background:var(--acb);color:var(--ac);font-weight:600}
#ht-app .boxes{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:10px;margin-bottom:14px}
#ht-app .bx{background:var(--pn);border:1px solid var(--ln);border-top:5px solid var(--ln);border-radius:12px;box-shadow:var(--sh);padding:9px 11px 10px;cursor:pointer;display:flex;flex-direction:column;gap:5px;min-height:190px}
#ht-app .bx:hover,#ht-app .bx:focus-visible{border-color:var(--ac);outline:none}
#ht-app .bx.k{border-top-color:var(--kr);background:color-mix(in srgb,var(--krb) 45%,var(--pn))} #ht-app .bx.w{border-top-color:var(--wa)} #ht-app .bx.i{border-top-color:var(--in)}
#ht-app .bx .bh{display:flex;align-items:baseline;gap:6px}
#ht-app .bx .no{font-size:24px;font-weight:700;line-height:1;color:var(--ac);font-variant-numeric:tabular-nums}
#ht-app .bx.k .no{color:var(--kr)}
#ht-app .bx .r{margin-left:auto;font-size:12px;color:var(--mu);display:flex;gap:6px;align-items:center}
#ht-app .bx .is{background:var(--wab);color:var(--wa);border-radius:6px;padding:0 6px;font-weight:600}
#ht-app .bx .ad{font-weight:700;font-size:14px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#ht-app .bx .bl{min-height:24px} #ht-app .bx .bl .al{white-space:normal;margin:0 3px 3px 0;font-size:12px}
#ht-app .bx .bv{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px 6px;border-top:1px solid var(--l2);padding-top:6px;margin-top:auto;font-size:13.5px;font-variant-numeric:tabular-nums}
#ht-app .bx .bv .k{display:block;font-size:11px;color:var(--fa)}
#ht-app .board{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px;margin-bottom:14px}
#ht-app .pc{background:var(--pn);border:1px solid var(--ln);border-left:5px solid var(--ln);border-radius:12px;box-shadow:var(--sh);padding:11px 14px;cursor:pointer;display:flex;flex-direction:column;gap:7px}
#ht-app .pc:hover{border-color:var(--ac)} #ht-app .pc.k{border-left-color:var(--kr)} #ht-app .pc.w{border-left-color:var(--wa)} #ht-app .pc.i{border-left-color:var(--in)}
#ht-app .pc .h{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#ht-app .pc .h .r{margin-left:auto;color:var(--mu);font-size:13px}
#ht-app .oda{background:var(--acb);border-radius:6px;padding:1px 7px}
#ht-app .tags{display:flex;flex-wrap:wrap;gap:5px}
#ht-app .tg{font-size:12.5px;border-radius:7px;padding:2px 8px;background:var(--l2);color:var(--mu)} #ht-app .tg.kr{background:var(--krb);color:var(--kr);font-weight:700}
#ht-app .pc .al{white-space:normal}
#ht-app .labs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px 8px;border-top:1px solid var(--l2);padding-top:7px;font-size:14.5px}
#ht-app .labs .k{display:block;font-size:12px;color:var(--fa)}
#ht-app .pc .foot{display:flex;gap:12px;font-size:12.5px;color:var(--mu)}
#ht-app .facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 14px}
#ht-app .fact{background:var(--pn);border:1px solid var(--ln);border-radius:10px;padding:7px 11px;box-shadow:var(--sh)}
#ht-app .fact span{display:block;font-size:12px;color:var(--mu)} #ht-app .fact b{font-size:14.5px}
#ht-app .fact.kr{background:var(--krb);border-color:transparent} #ht-app .fact.kr b{color:var(--kr)}
#ht-app td.cH{background:color-mix(in srgb,var(--hi) 13%,transparent)} #ht-app td.cL{background:color-mix(in srgb,var(--lo) 11%,transparent)} #ht-app td.cK{background:color-mix(in srgb,var(--kr) 16%,transparent)}
@media (max-width:760px){
  #ht-app .kpi{grid-template-columns:repeat(2,minmax(0,1fr))} #ht-app .kpi b{font-size:22px}
  #ht-app .boxes{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px} #ht-app .bx{min-height:0;padding:8px 9px} #ht-app .bx .no{font-size:21px} #ht-app .bx .bv{font-size:12.5px;gap:3px 4px} #ht-app .bx .bv .k{font-size:10.5px}
  #ht-app .board{grid-template-columns:minmax(0,1fr)} #ht-app .labs{grid-template-columns:repeat(3,minmax(0,1fr))}
  #ht-app .pc .h .r{margin-left:0;flex-basis:100%}
  #ht-app .facts{grid-template-columns:repeat(2,minmax(0,1fr))}
  #ht-app th.old,#ht-app td.old{display:none}
  #ht-app .ptabs button,#ht-app .tabs button{flex:none}
  #ht-app .tema .masa{display:none}
}
`;
  document.head.appendChild(style);

  /* =================== küçük çizimler =================== */
  function spark(noktalar, ref, w = 70, hgt = 20) {
    const p = noktalar.filter(x => x && x.v != null);
    if (p.length < 2) return '';
    const r = refAralik(ref) || [null, null];
    const vals = p.map(x => x.v).concat(r.filter(x => x != null));
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1;
    const X = i => 3 + i * (w - 6) / (p.length - 1), Y = v => hgt - 3 - (v - lo) / (hi - lo) * (hgt - 6);
    const band = r[0] != null || r[1] != null ? `<rect x="0" width="${w}" y="${Y(r[1] ?? hi)}" height="${Math.max(0, Y(r[0] ?? lo) - Y(r[1] ?? hi))}" style="fill:var(--band,#e3f1ec)"/>` : '';
    const sonB = p.at(-1).bayrak;
    return `<svg width="${w}" height="${hgt}" style="vertical-align:middle">${band}<polyline fill="none" stroke="#8a95a3" stroke-width="1.4" points="${p.map((x, i) => X(i) + ',' + Y(x.v)).join(' ')}"/><circle cx="${X(p.length - 1)}" cy="${Y(p.at(-1).v)}" r="2.8" fill="${sonB === 'H' ? '#b45309' : sonB === 'L' ? '#1d4ed8' : '#0e6b6b'}"/></svg>`;
  }
  function deger(o, def) {
    if (!o) return '<span class="q">—</span>';
    if (o.v == null) return `<span>${esc(o.ham || '')}</span>`;
    const kr = def && kritikMi(def, o.v);
    const s = fmt(o.v);
    const coklu = o.hepsi && o.hepsi.length > 1 ? `<span class="q ok">×${o.hepsi.length}</span>` : '';
    if (kr) return `<span class="vK">${s}</span>${coklu}`;
    if (o.bayrak === 'H') return `<span class="vH">${s}<span class="ok">↑</span></span>${coklu}`;
    if (o.bayrak === 'L') return `<span class="vL">${s}<span class="ok">↓</span></span>${coklu}`;
    return s + coklu;
  }
  function ok(seri) {
    const a = seri.at(-1), b = seri.at(-2);
    if (!a || !b || !b.v) return '';
    if (a.v > b.v * 1.05) return '<span class="ok up">▲</span>';
    if (a.v < b.v * 0.95) return '<span class="ok dn">▼</span>';
    return '';
  }
  // Portaldaki asıl raporu yeni sekmede açan adres
  const raporAdresi = (url, baslik) => url ? `${url}?v=${Date.now()}&title=${encodeURIComponent(baslik || 'Rapor')}` : '';
  const kaynakLink = (url, baslik) => url ? `<a class="kaynak" href="${esc(raporAdresi(url, baslik))}" target="_blank" rel="noopener">Orijinal raporu aç ↗</a>` : '<span class="q" style="font-size:12px">bağlantı bir sonraki güncellemede eklenecek</span>';
  const alHTML = l => l.map(a => `<span class="al ${a.lvl}"><b>${esc(a.et)}</b>${esc(a.txt)}</span>`).join('');
  const sayac = l => ({ k: l.filter(a => a.lvl === 'k').length, w: l.filter(a => a.lvl === 'w').length, i: l.filter(a => a.lvl === 'i').length });
  const bdgHTML = c => (c.k ? `<span class="bdg k">${c.k}</span>` : '') + (c.w ? `<span class="bdg w">${c.w}</span>` : '') + (c.i ? `<span class="bdg i">${c.i}</span>` : '');
  const pod = h => h.op ? gunFarki(Date.now(), new Date(h.op).getTime()) : null;

  /* =================== uygulama =================== */
  const fab = document.createElement('button'); fab.id = 'ht-fab'; fab.textContent = 'Takip';
  document.body.appendChild(fab);
  function fabGuncelle() {
    const k = hastalar().filter(h => !h.taburcu).reduce((s, h) => s + sayac(uyarilar(h).liste).k, 0);
    const s = gmGet(K.sorun, null);
    const sorunVar = s && s.liste && Object.keys(s.liste).length;
    const ky = gmGet(K.konsIzle, true) ? gorulmemisKons().length : 0;
    fab.innerHTML = 'Takip' + (k ? `<b>${k}</b>` : '') + (ky ? `<b style="background:#2563eb" title="${ky} yeni konsültasyon isteği">K${ky}</b>` : '') + (sorunVar ? '<b style="background:#a15c00" title="Son güncellemede okunamayan veriler var">!</b>' : '');
  }

  const S = { gorunum: 'ozet', secili: null, psekme: 'lab', tumParam: false, ara: '', calisiyor: false, log: [], ilerleme: '', oran: 0, oncelik: true };
  let app = null;
  fab.onclick = () => app ? kapat() : ac();
  const aktifSira = () => { const q = S.ara.toLocaleLowerCase('tr'); return hastalar().filter(h => !h.taburcu && (!q || `${h.ad} ${h.oda} ${h.id}`.toLocaleLowerCase('tr').includes(q))); };
  document.addEventListener('keydown', e => {
    if (!app) return;
    if (e.key === 'Escape') { kapat(); return; }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const sira = aktifSira(); if (!sira.length) return;
    let i = S.gorunum === 'hasta' ? sira.findIndex(h => h.id === S.secili) : -1;
    i = e.key === 'ArrowDown' ? (i + 1) % sira.length : (i <= 0 ? sira.length - 1 : i - 1);
    S.gorunum = 'hasta'; S.secili = sira[i].id; ciz();
    app.querySelector('.pi.on')?.scrollIntoView({ block: 'nearest' });
    app.querySelector('#ht-view').scrollTop = 0;
    e.preventDefault();
  });
  const temaEtiket = gece => gece ? '☀<span class="masa"> Gündüz</span>' : '☾<span class="masa"> Gece</span>';
  function kapat() { app.remove(); app = null; fabGuncelle(); }
  function ac() {
    eskileriSil();
    if (listeSayfasiMi()) taburcuKontrol(listedekiHastalar());
    if (!takipListesi().size && listeSayfasiMi()) S.gorunum = 'sec';
    app = document.createElement('div'); app.id = 'ht-app'; app.lang = 'tr';
    app.dataset.font = gmGet(K.font, 'okunakli');
    if (gmGet(K.tema, 'gun') === 'gece') app.classList.add('gece');
    app.style.zoom = gmGet(K.boyut, 1);
    app.innerHTML = `<div class="top"><span class="brand">Servis Takip</span>
      <button class="btn mob" id="ht-menu">☰ Hastalar</button>
      <div class="tabs"><button data-g="ozet">Sabah özeti</button><button data-g="kons">Konsültasyon</button><button data-g="sec">Hasta seçimi</button><button data-g="ayar">Ayarlar</button></div>
      <div class="durum" id="ht-durum"></div>
      <button class="tema" id="ht-tema" title="Gündüz / gece nöbeti teması">${temaEtiket(gmGet(K.tema, 'gun') === 'gece')}</button><button class="btn masa" id="ht-excel">Excel'e aktar</button><button class="btn p" id="ht-gunc">Güncelle</button><button class="btn" id="ht-kapat">Kapat</button></div>
      <div class="prog"><i id="ht-prog"></i></div>
      <div class="main"><aside><input id="ht-ara" placeholder="Hasta ara" value="${esc(S.ara)}"><div class="plist" id="ht-plist"></div></aside><div class="view" id="ht-view"></div></div>`;
    document.body.appendChild(app);
    app.querySelector('#ht-kapat').onclick = kapat;
    app.querySelector('#ht-tema').onclick = e => { const g = !app.classList.contains('gece'); app.classList.toggle('gece', g); gmSet(K.tema, g ? 'gece' : 'gun'); e.currentTarget.innerHTML = temaEtiket(g); };
    app.querySelector('.tabs').onclick = e => { const b = e.target.closest('button'); if (b) { S.gorunum = b.dataset.g; S.secili = null; ciz(); } };
    app.querySelector('#ht-ara').oninput = e => { S.ara = e.target.value; cizListe(); };
    app.querySelector('#ht-plist').onclick = e => { const p = e.target.closest('.pi'); if (p) { S.gorunum = 'hasta'; S.secili = p.dataset.id; app.classList.remove('menu-acik'); ciz(); app.querySelector('#ht-view').scrollTop = 0; } };
    app.querySelector('#ht-menu').onclick = () => app.classList.toggle('menu-acik');
    app.querySelector('#ht-gunc').onclick = () => guncelle(false);
    app.querySelector('#ht-excel').onclick = () => { S.gorunum = 'excel'; S.secili = null; ciz(); };
    ciz();
  }
  function ciz() {
    if (!app) return;
    app.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.g === S.gorunum));
    cizDurum(); cizListe();
    const v = app.querySelector('#ht-view');
    ({ ozet: cizOzet, hasta: cizHasta, sec: cizSecim, ayar: cizAyar, excel: excelPenceresi, kons: cizGelenKons, fournier: fournierPenceresi })[S.gorunum](v);
    sekmeRozeti();
    const bant = sorunBandi();
    if (bant) { v.insertAdjacentHTML('afterbegin', bant); v.querySelector('#ht-sorun-kapat').onclick = () => { S.sorunGizle = gmGet(K.sorun).t; ciz(); }; }
  }
  function sorunBandi() {
    const s = gmGet(K.sorun, null);
    if (!s || !s.liste || !Object.keys(s.liste).length || S.sorunGizle === s.t) return '';
    const satir = Object.entries(s.liste).map(([k, x]) => `<li>${esc(SORUN_METNI[k] || k)}${x.n > 1 ? ` (${x.n} kez)` : ''}${x.ornek.length ? ` <span class="q">· ${x.ornek.map(esc).join(', ')}</span>` : ''}</li>`).join('');
    const hepsiKart = s.liste.kartYok && s.toplamHasta && s.liste.kartYok.n >= s.toplamHasta;
    const agir = s.liste.oturum || s.liste.liste || hepsiKart || s.liste.pdfjs || (s.liste.pdfAdres && s.liste.pdfAdres.n >= 3) || (s.liste.tablo && s.liste.tablo.n >= 3 && s.liste.tablo.n >= (s.labOkunan || 0) / 2);
    return `<div class="sorun ${agir ? 'agir' : ''}"><div><b>${agir ? 'Portalın yapısı değişmiş olabilir, veriler eksik gösteriliyor.' : 'Son güncellemede bazı veriler okunamadı.'}</b>
      <ul>${satir}</ul><span class="mu">${new Date(s.t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · Ayrıntılar Ayarlar › Son güncelleme kaydı'nda. ${agir ? 'Bu durum sürerse betiğin güncellenmesi gerekir.' : ''}</span></div>
      <button class="btn" id="ht-sorun-kapat">Gizle</button></div>`;
  }
  function cizDurum() {
    const son = gmGet(K.sonGun, 0);
    const b = app.querySelector('#ht-gunc');
    b.disabled = S.calisiyor || !listeSayfasiMi();
    b.title = listeSayfasiMi() ? '' : 'Güncelleme hasta listesi sayfasında çalışır';
    b.textContent = S.calisiyor ? 'Güncelleniyor…' : 'Güncelle';
    const pr = app.querySelector('#ht-prog'); if (pr) pr.style.width = S.calisiyor ? Math.max(4, Math.round((S.oran || 0) * 100)) + '%' : '0';
    const dk = gmGet(K.oto, 0);
    const otoBilgi = dk > 0 && listeSayfasiMi() ? ` · otomatik takip açık, sonraki kontrol ${new Date(gmGet(K.sonOto, Date.now()) + dk * 60000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : '';
    app.querySelector('#ht-durum').innerHTML = S.calisiyor ? esc(S.ilerleme) : (son ? `Son güncelleme ${new Date(son).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Henüz güncellenmedi') + otoBilgi;
  }
  function cizListe() {
    const q = S.ara.toLocaleLowerCase('tr');
    const hs = hastalar().filter(h => !q || `${h.ad} ${h.oda} ${h.id}`.toLocaleLowerCase('tr').includes(q));
    const satir = h => { const c = sayac(uyarilar(h).liste); const p = pod(h); return `<div class="pi ${S.secili === h.id ? 'on' : ''}" data-id="${esc(h.id)}"><span class="oda">${esc(h.oda || '—')}</span><div><div class="ad">${esc(h.ad)}</div><div class="alt">${p != null ? 'POD ' + p : esc(h.id)}${(h.yapilacak || []).filter(t => !t.ok).length ? ' · ' + h.yapilacak.filter(t => !t.ok).length + ' iş' : ''}</div></div><span>${bdgHTML(c)}</span></div>`; };
    const aktif = hs.filter(h => !h.taburcu), tab = hs.filter(h => h.taburcu);
    app.querySelector('#ht-plist').innerHTML = (aktif.map(satir).join('') || '<div class="empty">Takipte hasta yok</div>') + (tab.length ? `<div class="sec-h">Taburcu</div>${tab.map(satir).join('')}` : '');
  }

  /* ---------- sabah özeti ---------- */
  function cizOzet(v) {
    const hs = hastalar().filter(h => !h.taburcu);
    const konsKutu = () => { const kk = v.querySelector('#ht-kpi-kons'); if (kk) kk.onclick = kk.onkeydown = e => { if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return; e.preventDefault(); S.gorunum = 'kons'; S.secili = null; ciz(); }; };
    const konsKpi = () => gmGet(K.konsIzle, true) ? `<div class="${gorulmemisKons().length ? 'k' : 'i'} tik" id="ht-kpi-kons" role="button" tabindex="0" title="Gelen konsültasyonları aç"><b>${bekleyenKons().length}</b><span>bekleyen konsültasyon${gorulmemisKons().length ? ` · ${gorulmemisKons().length} yeni` : ''}</span></div>` : '';
    if (!hs.length) { v.innerHTML = (konsKpi() ? `<div class="kpi">${konsKpi()}</div>` : '') + `<div class="empty">Takipte hasta yok. <b>Hasta seçimi</b> sekmesinden takip edeceğiniz hastaları seçip <b>Güncelle</b>'ye basın.</div>`; konsKutu(); return; }
    const satirlar = hs.map(h => {
      const { liste, seri } = uyarilar(h);
      const p = pod(h);
      return { h, liste, seri, sira: sayac(liste).k * 100 + sayac(liste).w * 10 + sayac(liste).i, html: `<tr class="cl" data-id="${esc(h.id)}">
        <td><span class="oda">${esc(h.oda || '—')}</span></td>
        <td><b>${esc(h.ad)}</b>${(() => { const id = ilacDiyet(h); return id.var ? `<div class="mu" style="font-size:12px">${id.dvt.length ? '<b>Kan sul.:</b> ' + esc(id.dvt.map(a => a.ad).join(', ')) + (id.ab.length || id.diyet.length ? ' · ' : '') : ''}${id.ab.length ? '<b>AB:</b> ' + esc(id.ab.map(abEtiket).join(', ')) : ''}${id.ab.length && id.diyet.length ? ' · ' : ''}${id.diyet.length ? '<b>Diyet:</b> ' + esc(id.diyet[0].slice(0, 40)) : ''}</div>` : ''; })()}<div class="mu">${p != null ? 'POD ' + p + ' · ' : ''}${esc((h.dr || '').replace(/^(PROF\.|DOÇ\.|DR\.ÖĞR\.ÜYE\.|DR\.)\s*(DR\.)?\s*/i, ''))}</div></td>
        <td style="min-width:240px">${alHTML(liste) || '<span class="q">—</span>'}</td>
        ${OZET_SUTUN.map(k => { const s = seri[k]; const son = s.at(-1); const eski = son && gunFarki(Date.now(), son.t) > 1; return `<td class="n" ${son ? `title="${esc(gunEtiket(son.g))} ${son.onceki ? '' : saat(son.t)}"` : ''}>${son ? (eski ? '<span class="q">' + fmt(son.v) + '</span>' : deger(son, ANAHTAR.find(a => a.k === k)) + ok(s)) : '<span class="q">—</span>'}</td>`; }).join('')}
        <td class="n">${(h.yapilacak || []).filter(t => !t.ok).length || ''}</td></tr>` };
    });
    const kac = satirlar.filter(s => s.liste.length).length;
    const duzey = l => l.some(a => a.lvl === 'k') ? 'k' : l.some(a => a.lvl === 'w') ? 'w' : l.length ? 'i' : '';
    const say = l => hs.filter(h => duzey(satirlar.find(x => x.h === h).liste) === l).length;
    const yeniRapor = satirlar.reduce((t, x) => t + x.liste.filter(a => a.lvl === 'i' && /rapor/i.test(a.et)).length, 0);
    const acikIs = hs.reduce((t, h) => t + (h.yapilacak || []).filter(x => !x.ok).length, 0);
    const kpi = `<div class="kpi"><div class="k"><b>${say('k')}</b><span>kritik değerli hasta</span></div><div class="w"><b>${say('w')}</b><span>dikkat gerektiren</span></div><div class="i"><b>${yeniRapor}</b><span>yeni radyoloji raporu</span></div><div class="o"><b>${acikIs}</b><span>açık iş</span></div>${konsKpi()}</div>`;
    // Görünüm: kutu (varsayılan, tüm servis tek ekranda), kart (ayrıntılı) ya da tablo. Eski "tablo görünümü" ayarı korunur.
    let gorunum = gmGet(K.ozetGorunum, gmGet(K.ozetTablo, false) ? 'tablo' : 'kutu');
    if (!['kutu', 'kart', 'tablo'].includes(gorunum) || (dar() && gorunum === 'tablo')) gorunum = 'kutu';
    const tabloMu = gorunum === 'tablo';
    const secenek = [['kutu', 'Kutular'], ['kart', 'Kartlar'], ...(dar() ? [] : [['tablo', 'Tablo']])];
    const secim = `<div class="row" style="margin-bottom:10px"><div class="seg" id="ht-gor" role="group" aria-label="Görünüm">${secenek.map(([d, ad]) => `<button data-g="${d}" class="${gorunum === d ? 'on' : ''}" aria-pressed="${gorunum === d}">${ad}</button>`).join('')}</div><label class="mu"><input type="checkbox" id="ht-sirala" ${S.oncelik ? 'checked' : ''}> Önem sırasına göre diz</label></div>`;
    const sirali = S.oncelik ? satirlar.slice().sort((a, b) => b.sira - a.sira) : satirlar;
    const kart = ({ h, liste, seri }) => {
      const p = pod(h), id = ilacDiyet(h), is = (h.yapilacak || []).filter(t => !t.ok).length;
      const etiket = id.var ? `${id.dvt.length ? `<span class="tg">${esc(id.dvt.map(a => a.ad).join(', '))}</span>` : ''}${id.ab.length ? `<span class="tg">AB: ${esc(id.ab.map(abEtiket).join(', '))}</span>` : ''}${id.diyet.length ? `<span class="tg">${esc(id.diyet[0].slice(0, 40))}</span>` : ''}` : '';
      const lablar = OZET_SUTUN.filter(k => seri[k].length).slice(0, dar() ? 6 : 10).map(k => { const son = seri[k].at(-1); const eski = gunFarki(Date.now(), son.t) > 1; return `<div><span class="k">${k}</span>${eski ? '<span class="q">' + fmt(son.v) + '</span>' : deger(son, ANAHTAR.find(a => a.k === k)) + ok(seri[k])}</div>`; }).join('');
      return `<div class="pc ${duzey(liste)}" data-id="${esc(h.id)}"><div class="h"><span class="oda">${esc(h.oda || '—')}</span><b>${esc(h.ad)}</b><span class="r">${p != null ? 'POD ' + p + ' · ' : ''}${esc((h.dr || '').replace(/^(PROF\.|DOÇ\.|DR\.ÖĞR\.ÜYE\.|DR\.)\s*(DR\.)?\s*/i, ''))}</span></div>
        ${etiket ? `<div class="tags">${etiket}</div>` : ''}
        ${liste.length ? `<div>${alHTML(liste)}</div>` : '<div class="mu">Yeni bulgu yok</div>'}
        <div class="labs">${lablar || '<span class="q" style="grid-column:1/-1">Henüz laboratuvar sonucu okunmadı</span>'}</div>
        ${is ? `<div class="foot"><span>☐ ${is} açık iş</span></div>` : ''}</div>`;
    };
    // Kutu: oda numarası büyük, en ciddi iki bulgu, 8 temel değer, açık iş. Rengi en ciddi bulguya göre.
    const KUTU_LAB = ['WBC', 'Hb', 'PLT', 'CRP', 'Kre', 'Na', 'K', 'Alb'];
    const kutu = ({ h, liste, seri }) => {
      const p = pod(h), is = (h.yapilacak || []).filter(t => !t.ok).length;
      const onem = { k: 0, w: 1, i: 2 };
      const bulgu = liste.slice().sort((a, b) => onem[a.lvl] - onem[b.lvl]);
      const lablar = KUTU_LAB.map(k => { const son = (seri[k] || []).at(-1); if (!son) return `<div><span class="k">${k}</span><span class="q">—</span></div>`; const eski = gunFarki(Date.now(), son.t) > 1; return `<div><span class="k">${k}</span>${eski ? '<span class="q">' + fmt(son.v) + '</span>' : deger(son, ANAHTAR.find(a => a.k === k))}</div>`; }).join('');
      return `<div class="bx ${duzey(liste)}" data-id="${esc(h.id)}" tabindex="0" role="button" aria-label="${esc((h.oda || '') + ' ' + h.ad)}">
        <div class="bh"><span class="no">${esc(h.oda || '—')}</span><span class="r">${p != null ? 'POD ' + p : ''}${is ? `<span class="is" title="${is} açık iş">☐ ${is}</span>` : ''}</span></div>
        <div class="ad">${esc(h.ad)}</div>
        <div class="bl">${bulgu.length ? alHTML(bulgu.slice(0, 2)) + (bulgu.length > 2 ? `<span class="q">+${bulgu.length - 2}</span>` : '') : '<span class="q">Yeni bulgu yok</span>'}</div>
        <div class="bv">${lablar}</div></div>`;
    };
    const ust = `<h1>Sabah özeti</h1><p class="sub">${hs.length} hasta · ${kac} hastada dikkat gerektiren bulgu · ${gorunum === 'kutu' ? 'kutunun üst şeridi' : 'kartın sol şeridi'} en ciddi bulguyu gösterir. Gri değerler 2 günden eski.</p>${kpi}${secim}`;
    const alt = `<p class="mu"><span class="kbd">↓</span> <span class="kbd">↑</span> ile hastalar arasında gezinin, <span class="kbd">Esc</span> ile kapatın.</p><p class="mu">Kritik: K &lt;3 / &gt;6, Na &lt;125 / &gt;155, Hb &lt;7, PLT &lt;50, WBC &lt;2 / &gt;30, laktat &gt;4, INR &gt;5, kreatinin &gt;4. Uyarı: CRP %30, PCT %50, WBC %30 (&gt;12) artış; Hb 2 g/dL düşüş; kreatinin bazalin 1,5 katı ya da 0,3 artış; laktat &gt;2.</p>`;
    if (tabloMu) {
      v.innerHTML = ust + `<div class="card" style="overflow:auto"><table><thead><tr><th>Oda</th><th>Hasta</th><th>Son 24 saat</th>${OZET_SUTUN.map(k => `<th class="n">${k}</th>`).join('')}<th class="n">İş</th></tr></thead>
      <tbody>${sirali.map(s => s.html).join('')}</tbody></table></div>` + alt;
      v.querySelector('tbody').onclick = e => { const tr = e.target.closest('tr.cl'); if (tr) { S.gorunum = 'hasta'; S.secili = tr.dataset.id; ciz(); } };
    } else if (gorunum === 'kutu') {
      v.innerHTML = ust + `<div class="boxes">${sirali.map(kutu).join('')}</div>` + alt;
      const ac = c => { S.gorunum = 'hasta'; S.secili = c.dataset.id; ciz(); v.scrollTop = 0; };
      const bx = v.querySelector('.boxes');
      bx.onclick = e => { const c = e.target.closest('.bx'); if (c) ac(c); };
      bx.onkeydown = e => { const c = e.target.closest('.bx'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); ac(c); } };
    } else {
      v.innerHTML = ust + `<div class="board">${sirali.map(kart).join('')}</div>` + alt;
      v.querySelector('.board').onclick = e => { const c = e.target.closest('.pc'); if (c) { S.gorunum = 'hasta'; S.secili = c.dataset.id; ciz(); v.scrollTop = 0; } };
    }
    v.querySelector('#ht-sirala').onchange = e => { S.oncelik = e.target.checked; ciz(); };
    konsKutu();
    v.querySelector('#ht-gor').onclick = e => { const b = e.target.closest('button'); if (b) { gmSet(K.ozetGorunum, b.dataset.g); ciz(); } };
  }

  /* ---------- hasta detayı ---------- */
  // Başlık altındaki özet kutucukları: POD, antibiyotik, DVT, diyet, son kültür, açık iş
  function ozetKutucuklari(h, mikro) {
    const p = pod(h), id = ilacDiyet(h), is = (h.yapilacak || []).filter(t => !t.ok).length;
    const k = (et, deg, kr) => `<div class="fact ${kr ? 'kr' : ''}"><span>${et}</span><b>${deg}</b></div>`;
    const out = [];
    if (p != null) out.push(k('Ameliyat sonrası', 'POD ' + p));
    if (id.var) {
      out.push(k('Antibiyotik', id.ab.length ? esc(id.ab.map(abEtiket).join(', ')) : 'raporda yok'));
      out.push(k('Antikoagülan / antiplatelet', id.dvt.length ? esc(id.dvt.map(a => a.ad).join(', ')) : 'ilaçlarda yok'));
      out.push(k('Diyet', id.diyet.length ? esc(id.diyet[0].slice(0, 40)) : '—'));
    }
    const m = mikro && mikro[0];
    if (m) { const c = mikroCoz(m.metin || ''); out.push(k('Son kültür · ' + esc(gunEtiket(gunAnahtar(m.zaman || m.tarih || Date.now()))), esc(c.durum === 'pos' ? (c.etken || 'üreme var') : c.durum === 'neg' ? 'üreme yok' : c.durum === 'bekliyor' ? 'çalışılıyor' : (m.baslik || '').slice(0, 30)), c.durum === 'pos')); }
    out.push(k('Açık iş', is ? is + ' iş' : 'yok'));
    return `<div class="facts">${out.join('')}</div>`;
  }
  function cizHasta(v) {
    const h = hastaAl(S.secili);
    if (!h) { S.gorunum = 'ozet'; return ciz(); }
    const { liste, seri, tablo } = uyarilar(h);
    const raporlar = Object.values(h.raporlar || {}).filter(r => turAcikMi(r.tur, r.baslik));
    const mikro = raporlar.filter(r => raporSinifi(r) === 'mikro').sort((a, b) => (b.zaman || 0) - (a.zaman || 0));
    const rad = raporlar.filter(r => raporSinifi(r) === 'rad').sort((a, b) => (b.zaman || 0) - (a.zaman || 0));
    const diger = raporlar.filter(r => raporSinifi(r) === 'diger');
    const kons = konsHepsi(h);
    const acikIs = (h.yapilacak || []).filter(t => !t.ok).length;
    const p = pod(h);
    const sekmeler = [['lab', 'Laboratuvar', ''], ['mikro', 'Mikrobiyoloji', mikro.length], ['rad', 'Radyoloji', rad.length], ['kons', 'Konsültasyonlar', kons.length], ['is', 'Yapılacaklar', acikIs || '']].concat(diger.length ? [['diger', 'Diğer', diger.length]] : []);
    v.innerHTML = `<div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h1><span class="oda">${esc(h.oda || '')}</span> ${esc(h.ad)}</h1>
      <p class="sub">${esc(h.id)} · ${esc(h.dr || '')}${h.taburcu ? ' · <b>taburcu</b> (listede yok)' : ''}</p>
      <button class="btn p" id="ht-ortak2">Ortak görev listesi${odaKodu(h.oda) ? ' · Oda ' + esc(odaKodu(h.oda)) : ''}</button>
      <button class="btn" id="ht-tani" ${listeSayfasiMi() ? '' : 'disabled'}>Tanılama</button>
      <button class="btn" id="ht-yeniden" ${listeSayfasiMi() && !S.calisiyor ? '' : 'disabled'} title="${listeSayfasiMi() ? 'Son ' + TARAMA_GUN + ' günün raporlarını baştan okur' : 'Hasta listesi sayfasında çalışır'}">Bu hastayı yeniden oku</button></div>
      <div style="text-align:right"><div class="row" style="justify-content:flex-end"><label class="mu">Ameliyat tarihi <input type="date" id="ht-op" value="${esc(h.op || '')}"></label>${p != null ? `<span class="bdg i" style="font-size:13px">POD ${p}</span>` : ''}</div>
      <div class="mu" style="margin-top:4px">${h.opElle ? `elle girildi${(h.ameliyatlar || []).length ? ' · <a href="#" id="ht-oto-op">ameliyat notundan al</a>' : ''}` : (h.ameliyatlar || []).length ? 'ameliyat notundan otomatik' : 'ameliyat notu bulunamadı, elle girebilirsiniz'}</div></div></div>
      ${(h.ameliyatlar || []).length ? `<div class="card" style="padding:9px 14px">${h.ameliyatlar.slice().reverse().map(a => `<div class="row" style="padding:3px 0"><b style="white-space:nowrap">${a.tarih ? a.tarih.split('-').reverse().join('.') : '?'}</b><span>${esc(a.ad || a.baslik)}</span>${a.tarih ? `<span class="mu">POD ${gunFarki(Date.now(), new Date(a.tarih).getTime())}</span>` : ''}${kaynakLink(a.url, a.baslik)}<details style="flex-basis:100%"><summary>Ameliyat notu</summary><div class="raw">${esc(a.metin || '')}</div></details></div>`).join('')}</div>` : ''}
      ${ozetKutucuklari(h, mikro)}
      ${liste.length ? `<div class="card" style="padding:10px 12px 6px">${alHTML(liste)}</div>` : ''}
      ${(() => { const id = ilacDiyet(h); if (!id.var) return ''; const satir = (et, l, yokNot) => `<div style="margin-bottom:6px"><b>${et}:</b> ${l.length ? l.map(a => `<span class="al i" title="${esc((a.kaynak ? a.kaynak + ': ' : '') + a.satir)}">${esc(a.ad)}</span>`).join('') + (yokNot ? ` <span class="mu">(${esc([...new Set(l.map(a => a.kaynak).filter(Boolean))].join(', '))})</span>` : '') : `<span class="mu">ilaçlarda bulunamadı</span>`}</div>`;
        return `<div class="card"><h2>İlaç ve diyet<span class="r">${id.sonGun ? "ilaç raporu " + gunEtiket(id.sonGun) + " · " : ""}${id.kaynak ? kaynakLink(id.kaynak.url, id.kaynak.baslik) : ''}</span></h2><div style="padding:10px 14px">
        ${satir('Antikoagülan / antiplatelet', id.dvt, true)}
        <div style="margin-bottom:6px"><b>Antibiyotik:</b> ${id.ab.length ? id.ab.map(a => `<span class="al i" title="${esc(a.satir)}">${esc(a.ad)}</span>`).join('') : '<span class="mu">raporda antibiyotik bulunamadı</span>'}</div>
        <div><b>Diyet:</b> ${id.diyet.length ? id.diyet.map(esc).join(' · ') + (id.diyetGun !== id.sonGun ? ` <span class="mu">(${gunEtiket(id.diyetGun)} tarihli rapordan)</span>` : '') : '<span class="mu">raporlarda "Rejim" ifadesi bulunamadı</span>'}</div>
        ${id.ab.length ? `<details><summary>Antibiyotiklerin geçtiği satırlar</summary><div class="raw">${esc(id.ab.map(a => a.satir).join('\n'))}</div></details>` : ''}
        <details><summary>Son ilaç raporunun tamamı</summary><div class="raw">${esc((Object.values(h.raporlar || {}).filter(r => raporSinifi(r) === 'ilac' && r.metin).sort((a, b) => (b.zaman || b.tarih || 0) - (a.zaman || a.tarih || 0))[0] || {}).metin || '')}</div></details>
</div></div>`; })()}
      <div id="ht-tani-kutu"></div>
      <div class="card"><div class="ptabs">${sekmeler.map(([k, l, c]) => `<button data-p="${k}" class="${S.psekme === k ? 'on' : ''}">${l}${c ? `<span class="cnt">${c}</span>` : ''}</button>`).join('')}</div><div id="ht-pbody"></div></div>`;
    v.querySelector('#ht-tani').onclick = () => taniGoster(h, v.querySelector('#ht-tani-kutu'));
    v.querySelector('#ht-ortak2').onclick = () => window.open(ORTAK_LISTE + (odaKodu(h.oda) ? '#oda-' + odaKodu(h.oda) : ''), '_blank', 'noopener');
    v.querySelector('#ht-yeniden').onclick = async e => {
      const lh = listedekiHastalar().find(x => x.id === h.id);
      if (!lh) { e.target.textContent = 'Hasta listede yok'; return; }
      if (S.calisiyor || !(await kilitAl())) { e.target.textContent = 'Başka sekmede güncelleme sürüyor'; return; }
      const x = hastaAl(h.id);
      const sinir = Date.now() - TARAMA_GUN * 864e5;
      for (const [k, r] of Object.entries(x.raporlar || {})) if ((r.tarih || 0) >= sinir - 864e5) delete x.raporlar[k];
      hastaYaz(x);
      S.calisiyor = true; e.target.disabled = true; e.target.textContent = 'Okunuyor…'; cizDurum();
      sorunlar = {}; S.log = [`${new Date().toLocaleString('tr-TR')} · tek hasta yeniden okundu`];
      try { await hastaGuncelle(lh, m => S.log.push(m)); } catch (err) { S.log.push(`${lh.oda || '—'}: ${err.message}`); }
      finally { sorunKaydet(1); S.calisiyor = false; kilitBirak(); fabGuncelle(); ciz(); }
    };
    v.querySelector('#ht-op').onchange = e => { const x = hastaAl(h.id); x.op = e.target.value || null; x.opElle = !!e.target.value; if (!x.op) { const son = (x.ameliyatlar || []).filter(a => a.tarih).at(-1); x.op = son ? son.tarih : null; } hastaYaz(x); ciz(); };
    const oto = v.querySelector('#ht-oto-op'); if (oto) oto.onclick = e => { e.preventDefault(); const x = hastaAl(h.id); x.opElle = false; const son = (x.ameliyatlar || []).filter(a => a.tarih).at(-1); x.op = son ? son.tarih : null; hastaYaz(x); ciz(); };
    v.querySelector('.ptabs').onclick = e => { const b = e.target.closest('button'); if (b) { S.psekme = b.dataset.p; ciz(); } };
    const pb = v.querySelector('#ht-pbody');
    if (S.psekme === 'lab') cizLab(pb, tablo, seri);
    else if (S.psekme === 'mikro') cizMikro(pb, mikro);
    else if (S.psekme === 'rad') cizRad(pb, rad);
    else if (S.psekme === 'diger') cizMetinler(pb, diger);
    else if (S.psekme === 'kons') cizKons(pb, kons);
    else cizIs(pb, h);
  }
  function cizLab(pb, tablo, seri) {
    if (!tablo.size) { pb.innerHTML = '<div class="empty">Okunmuş laboratuvar raporu yok.</div>'; return; }
    const tumGunler = [...new Set([...tablo.values()].flatMap(e => [...e.gunler.keys()]))].sort().slice(-TABLO_GUN);
    const bugun = gunAnahtar(Date.now());
    const trend = TREND_KART.filter(k => seri[k].length).map(k => {
      const s = seri[k], son = s.at(-1), def = ANAHTAR.find(a => a.k === k), on = s.at(-2);
      const pc = on && on.v ? Math.round((son.v / on.v - 1) * 100) : null;
      return `<div class="tc" ${son.url ? `data-url="${esc(raporAdresi(son.url, son.rb))}" title="Tıklayın: orijinal raporu aç"` : ''}><div class="lb"><span>${k} <span class="q">${esc(son.birim || '')}</span></span><span>${esc(gunEtiket(son.g))}</span></div>
        <div class="vl">${deger(son, def)}</div><div class="row" style="justify-content:space-between">${spark(s.slice(-TABLO_GUN), son.ref, 110, 28)}<span class="mu ${pc > 0 ? 'up' : pc < 0 ? 'dn' : ''}">${pc ? (pc > 0 ? '+' : '') + pc + '%' : ''}</span></div></div>`;
    }).join('');
    let html = `<div style="padding:12px 14px 0">${trend ? `<div class="trends">${trend}</div>` : ''}
      <label class="mu"><input type="checkbox" id="ht-tum" ${S.tumParam ? 'checked' : ''}> Hemogram ve kan gazının tüm parametrelerini göster</label></div>
      <div style="overflow:auto"><table><thead><tr><th>Test</th>${tumGunler.map((g, gi) => `<th class="n ${g === bugun ? 'today' : ''} ${gi < tumGunler.length - 3 ? 'old' : ''}">${gunEtiket(g)}</th>`).join('')}<th>Seyir</th><th class="n">Değişim</th><th>Referans</th></tr></thead><tbody>`;
    const gruplar = [...new Set([...tablo.values()].map(e => e.grup))].sort((a, b) => (GRUP_SIRA.indexOf(a) + 99) % 99 - (GRUP_SIRA.indexOf(b) + 99) % 99);
    for (const g of gruplar) {
      const satirlar = [...tablo.values()].filter(e => e.grup === g && (S.tumParam || !((g === 'Hemogram' || g === 'Kan gazı') && AYRINTI.test(e.ad))));
      if (!satirlar.length) continue;
      html += `<tr class="grp"><td colspan="${tumGunler.length + 4}">${esc(g)}</td></tr>`;
      for (const e of satirlar) {
        const def = ANAHTAR.find(a => anahtarEslesir(a, e.ad) && !(a.haric || []).includes(e.grup));
        const noktalar = tumGunler.map(gg => e.gunler.get(gg)).filter(Boolean);
        const dolu = tumGunler.map(gg => e.gunler.get(gg)).filter(Boolean);
        let deg = '';
        if (dolu.length >= 2 && dolu.at(-2).v && dolu.at(-1).v != null) { const pc = Math.round((dolu.at(-1).v / dolu.at(-2).v - 1) * 100); if (pc) deg = `<span class="${pc > 0 ? 'up' : 'dn'}">${pc > 0 ? '+' : ''}${pc}%</span>`; }
        html += `<tr><td>${esc(e.ad)} <span class="q">${esc(e.birim || '')}</span></td>${tumGunler.map((gg, gi) => {
          const o = e.gunler.get(gg);
          const t = o ? (o.hepsi || [o]).map(x => (x.onceki ? 'önceki sonuç' : saat(x.t)) + ': ' + fmt(x.v)).join('\n') : '';
          const ekler = DOKUNMATIK && o && o.hepsi && o.hepsi.length > 1 ? o.hepsi.slice(0, -1).map(x => `<span class="ek">${x.onceki ? '' : saat(x.t) + ' '}${fmt(x.v ?? x.ham)}</span>`).join('') : '';
          const u = o && o.url ? raporAdresi(o.url, o.rb) : '';
          const renk = o && o.v != null ? (def && kritikMi(def, o.v) ? 'cK' : o.bayrak === 'H' ? 'cH' : o.bayrak === 'L' ? 'cL' : '') : '';
          return `<td class="n ${renk || (gg === bugun ? 'today' : '')} ${gi < tumGunler.length - 3 ? 'old' : ''}" title="${esc(t + (u ? '\nTıklayın: orijinal raporu aç' : ''))}" ${u ? `data-url="${esc(u)}"` : ''}>${o ? deger(o, def) : '<span class="q">·</span>'}${ekler}</td>`;
        }).join('')}<td>${spark(noktalar, e.ref)}</td><td class="n">${deg}</td><td class="q">${esc(e.ref || '')}</td></tr>`;
      }
    }
    pb.innerHTML = html + '</tbody></table></div><p class="mu" style="padding:0 14px">Aynı gün birden fazla sonuç varsa en son numunenin değeri gösterilir (×2, ×3 işareti). Üzerine gelince hepsi görünür.</p>';
    pb.querySelector('#ht-tum').onchange = e => { S.tumParam = e.target.checked; ciz(); };
    pb.addEventListener('click', e => { const el = e.target.closest('[data-url]'); if (el) window.open(el.dataset.url, '_blank', 'noopener'); });
  }
  function cizMikro(pb, mikro) {
    if (!mikro.length) { pb.innerHTML = '<div class="empty">Son günlerde okunmuş mikrobiyoloji raporu yok.</div>'; return; }
    const ad = { pos: 'Üreme var', neg: 'Üreme yok', bekliyor: 'Çalışılıyor', bilinmiyor: 'Durum okunamadı' };
    pb.innerHTML = mikro.map(r => {
      const m = mikroCoz(r.metin || '');
      return `<div class="item"><div class="ih"><b>${esc(r.baslik)}</b><span class="pill ${m.durum}">${ad[m.durum]}</span><span class="d">${r.zaman ? new Date(r.zaman).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}</span></div>
        ${m.etken ? `<div style="margin-top:6px"><b>${esc(m.etken)}</b></div>` : ''}
        ${m.abg.length >= 3 ? `<div class="abg">${m.abg.map(([a, s]) => `<div><i class="${s}">${s}</i>${esc(a)}</div>`).join('')}</div>` : ''}
        <div style="margin-top:6px">${kaynakLink(r.url, r.baslik)}</div>
        <details ${m.durum === 'bilinmiyor' ? 'open' : ''}><summary>Rapor metni</summary><div class="raw">${esc(r.metin || '')}</div></details></div>`;
    }).join('');
  }
  function cizRad(pb, rad) {
    if (!rad.length) { pb.innerHTML = '<div class="empty">Son günlerde okunmuş BT, MR veya diğer radyoloji raporu yok.</div>'; return; }
    pb.innerHTML = rad.map(r => {
      const x = radSonuc(r.metin || '');
      return `<div class="item"><div class="ih"><b>${esc(r.baslik)}</b>${r.tarih && gunFarki(Date.now(), r.tarih) <= 1 ? '<span class="bdg i">yeni</span>' : ''}<span class="d">${r.tarih ? new Date(r.tarih).toLocaleDateString('tr-TR') : ''}</span></div>
        ${x.sonuc ? `<div class="conc"><b>Sonuç:</b> ${esc(x.sonuc)}</div>` : ''}
        <div style="margin-top:6px">${kaynakLink(r.url, r.baslik)}</div>
        <details ${x.sonuc ? '' : 'open'}><summary>Raporun tamamı</summary><div class="raw">${esc(r.metin || '')}</div></details></div>`;
    }).join('');
  }
  // Portaldaki rapor kartlarını tek tek listeler: okundu mu, kaç test, numune saati, okunmadıysa neden (hasta adı yok)
  // Kişisel bilgi satırlarını atar, uzun numaraları gizler: yapı görünür, kimlik görünmez
  function anonimMetin(metin, hastaAdi) {
    const adParca = String(hastaAdi || '').split(/\s+/).filter(p => p.length >= 2).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const adRe = adParca.length ? new RegExp(adParca.join('|'), 'gi') : null;
    return trDuzelt(metin || '').split('\n')
      .filter(l => !KAYIT_SATIRI.test(l) && !/\b[LY]\d{6,}\b/.test(l))
      .map(l => adRe ? l.replace(adRe, '***') : l)
      .filter(l => !/Ad[ıi]|Soyad|T\.?\s?C\.?|Kimlik|Hasta|Protokol|Dosya|Doğum|Baba|Anne|Telefon|Tel\b|Adres|İsteyen|İstem Yapan|Doktor|Dr\.|Uzm\.|Prof\.|Doç\.|Hekim|Sorumlu|Diploma|Tescil/i.test(l))
      .map(l => l.replace(/\d{6,}/g, '######'))
      .slice(0, 60).join('\n');
  }
  async function taniGoster(h, kutu) {
    const lh = listedekiHastalar().find(x => x.id === h.id);
    if (!lh) { kutu.innerHTML = '<div class="sorun"><div>Hasta bu sayfadaki listede yok.</div></div>'; return; }
    kutu.innerHTML = '<div class="card" style="padding:12px 14px">Portaldaki rapor listesi alınıyor…</div>';
    let kartlar;
    try { kartlar = await hastaninKartlari(lh); } catch (e) { kutu.innerHTML = `<div class="sorun agir"><div>Rapor listesi alınamadı: ${esc(e.message)}</div></div>`; return; }
    const x = hastaAl(h.id) || { raporlar: {} };
    const sinir = new Date(); sinir.setHours(0, 0, 0, 0); sinir.setDate(sinir.getDate() - (TARAMA_GUN - 1));
    const satirlar = kartlar.sort((a, b) => (b.tarih || 0) - (a.tarih || 0)).map(k => {
      const r = x.raporlar[kartAnahtar(k)] || (k.raporNo && x.raporlar[k.raporNo]);
      let durum;
      const onizleme = metin => `<details><summary>İsimleri silinmiş önizleme</summary><div class="raw" style="user-select:text">${esc(anonimMetin(metin, x.ad))}</div><button class="btn" data-kopya style="margin-top:6px">Kopyala</button></details>`;
      if (ameliyatNotuMu(k.tur, k.baslik)) durum = (x.ameliyatlar || []).some(a => a.no === k.raporNo) ? 'ameliyat notu, okundu' : 'ameliyat notu';
      else if (!turAcikMi(k.tur, k.baslik)) durum = 'kapalı tür (Ayarlar)';
      else if (!k.tarih) durum = 'kart tarihi okunamadı';
      else if (k.tarih < sinir && !konsMu(k.tur, k.baslik) && !ilacRaporuMu(k.tur, k.baslik)) durum = `${TARAMA_GUN} günden eski, okunmaz`;
      else if (!r) durum = '<b style="color:var(--kr)">henüz okunmadı</b>';
      else if (r.testler) {
        // Bu rapordan okunan anahtar değerler (Hb, WBC, PLT, CRP, Kre, K)
        const gsay = {}; r.testler.forEach(t => { const g = testGrubu(t, r); gsay[g] = (gsay[g] || 0) + 1; });
        const grup = Object.entries(gsay).map(([g, n]) => `${g} ${n}`).join(', ');
        const anahtar = ['Hb', 'WBC', 'PLT', 'CRP', 'Kre', 'K'].map(kk => { const d = ANAHTAR.find(a => a.k === kk); const t = r.testler.find(t => { const g = testGrubu(t, r); return d.re.test(t.ad) && !(d.haric || []).includes(g) && (!d.yalniz || g === d.yalniz); }); return t ? `${kk} ${fmt(t.v)}` : null; }).filter(Boolean);
        durum = `okundu · ${r.testler.length} test · <span class="q">grup: ${esc(grup)}</span>${anahtar.length ? `<br><b>${esc(anahtar.join(' · '))}</b>` : ''}${onizleme(r.testler.map(t => `${t.ad} | ${t.v ?? t.ham} ${t.bayrak} | ${t.birim} | ${t.ref}`).join('\n'))}`;
      }
      else if (raporSinifi(r) === 'ilac') { const c = ilacRaporuCoz(r); durum = `okundu · ${gozlemFormuMu(r.tur, r.baslik) ? 'gözlem formu' : 'ilaç/diyet'} · <span class="q">${c.ab.size} antibiyotik${(r.metin || '').replace(/\s/g, '').length < 80 ? ' · <b>metin neredeyse boş, taranmış (resim) belge olabilir</b>' : ''}${c.diyet.length ? ', ' + esc(c.diyet.join(' / ')) : ', rejim yok'}</span>${onizleme(r.metin)}`; }
      else if (['mikro', 'rad', 'kons'].includes(raporSinifi(r)) || METIN_RAPORU.test(`${k.tur} ${k.baslik}`)) durum = `okundu · metin · <span class="q">sınıf: ${esc(raporSinifi(r))}</span>${onizleme(r.metin)}`;
      else durum = `<b style="color:var(--wa)">okundu ama tablo yok</b>${onizleme(r.metin)}`;
      return `<tr><td>${k.tarih ? k.tarih.toLocaleDateString('tr-TR') : '?'}</td><td>${esc(k.baslik)}</td><td class="q">${esc(k.tur)}</td><td class="q">${esc(k.raporNo || '')}</td>
        <td>${r && r.zaman ? new Date(r.zaman).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}</td><td>${r ? new Date(r.okunma).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : ''}</td><td>${durum}</td></tr>`;
    }).join('');
    setTimeout(() => kutu.querySelectorAll('[data-kopya]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(b.previousElementSibling.textContent).then(() => { b.textContent = 'Kopyalandı ✓'; }); }), 0);
    kutu.innerHTML = `<div class="card"><h2>Tanılama · portaldaki rapor kartları<span class="r">${kartlar.length} kart · tablo hasta adı içermez; ekran görüntüsünde üstteki adı kırpın</span></h2>
      <div style="overflow:auto;max-height:360px"><table><thead><tr><th>Kart tarihi</th><th>Başlık</th><th>Tür</th><th>No</th><th>Numune zamanı</th><th>Okunma</th><th>Durum</th></tr></thead><tbody>${satirlar || '<tr><td colspan="7">Kart bulunamadı</td></tr>'}</tbody></table></div></div>`;
  }
  function cizKons(pb, kons) {
    if (!kons.length) { pb.innerHTML = `<div class="empty">Okunmuş konsültasyon yok.</div>`; return; }
    const tz = t => t ? new Date(t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    pb.innerHTML = kons.map((k, i) => {
      const yeni = (k.cevapZamani || k.istem) && gunFarki(Date.now(), k.cevapZamani || k.istem) <= 1;
      return `<div class="item"><div class="ih"><b>${esc(k.bolum || 'Bölüm okunamadı')}</b>${yeni ? '<span class="bdg i">yeni</span>' : ''}<span class="pill ${k.cevaplandi ? 'neg' : 'bekliyor'}">${k.cevaplandi ? 'Cevaplandı' : 'Cevap bekleniyor'}</span><span class="d">istem ${tz(k.istem)}${k.cevapZamani ? ' · son işlem ' + tz(k.cevapZamani) : ''}</span></div>
        ${k.istemMetni ? `<div class="mu" style="margin-top:6px;white-space:pre-wrap"><b>İstem:</b> ${esc(k.istemMetni)}</div>` : ''}
        ${k.cevapMetni ? `<div class="conc" style="max-height:260px;overflow:auto"><b>Cevap:</b> ${esc(k.cevapMetni)}</div>` : '<div class="mu" style="margin-top:6px">Cevap metni yok.</div>'}
        <div class="row" style="margin-top:8px"><button class="btn" data-is="${i}">Yapılacaklara ekle</button>${kaynakLink(k.rapor && k.rapor.url, k.rapor && k.rapor.baslik)}</div></div>`;
    }).join('');
    pb.querySelectorAll('[data-is]').forEach(b => b.onclick = () => {
      const k = kons[+b.dataset.is];
      const x = hastaAl(S.secili); x.yapilacak = x.yapilacak || [];
      x.yapilacak.push({ m: k.cevaplandi ? `${k.bolum} konsültasyon önerilerini uygula` : `${k.bolum} konsültasyon cevabını takip et`, ok: false, t: Date.now() });
      hastaYaz(x); b.textContent = 'Eklendi ✓'; b.disabled = true; cizListe();
    });
  }

  /* ---------- gelen konsültasyonlar ---------- */
  function bekleme(t) {
    if (!t) return '';
    const dk = Math.max(0, Math.round((Date.now() - t) / 60000));
    return dk < 60 ? `${dk} dk` : dk < 1440 ? `${Math.floor(dk / 60)} sa ${dk % 60 ? (dk % 60) + ' dk' : ''}`.trim() : `${Math.floor(dk / 1440)} gün ${Math.floor((dk % 1440) / 60)} sa`;
  }
  function cizGelenKons(v) {
    const veri = gmGet(K.gelenKons, null);
    const izle = gmGet(K.konsIzle, true);
    const gorulen = new Set(gmGet(K.gorulenKons, []));
    const liste = gelenKonsSirala(veri?.kayitlar || []);
    const bek = liste.filter(k => k.aktif), ars = liste.filter(k => !k.aktif);
    const tz = t => t ? new Date(t).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const kart = k => {
      const yeni = k.aktif && !gorulen.has(k.id);
      const uzun = k.aktif && k.istem && Date.now() - k.istem > 24 * 36e5;
      const rapor = k.raporAnahtari ? `<a class="kaynak" href="/doktor_rapor_goruntule_modal/${encodeURIComponent(k.raporAnahtari)}" target="_blank" rel="noopener">Hastanın raporları ↗</a>` : '';
      const portal = k.servisUrl && KONS_LISTE_RE.test(k.servisUrl) ? `<a class="kaynak" href="${esc(k.servisUrl)}" target="_blank" rel="noopener">Portalda aç ↗</a>` : '';
      return `<div class="item"><div class="ih"><b>${esc(k.ad || 'Ad okunamadı')}</b>${yeni ? '<span class="bdg i">yeni</span>' : ''}<span class="pill ${k.aktif && uzun ? 'pos' : 'bekliyor'}">${k.aktif ? 'Bekliyor' + (k.istem ? ' · ' + bekleme(k.istem) : '') : esc(k.rozet || 'Arşiv')}</span><span class="d">istem ${k.saatli === false && k.istem ? new Date(k.istem).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' }) : tz(k.istem)}</span></div>
        <div class="mu" style="margin-top:4px"><b>${esc(k.isteyen || 'İsteyen birim okunamadı')}</b>${k.hekim ? ' · ' + esc(k.hekim) : ''}${k.yer ? ' · Yer: ' + esc(k.yer) : ''}${k.protokol ? ' · ' + esc(k.protokol) : ''}${liste.some(x => x.servis !== k.servis) ? ' · ' + esc(k.servis) : ''}</div>
        ${k.not ? `<div class="conc" style="max-height:220px;overflow:auto;white-space:pre-wrap"><b>Not:</b> ${esc(k.not)}</div>` : ''}
        <div class="row" style="margin-top:8px">${portal}${rapor}</div></div>`;
    };
    const ust = `<h1>Gelen konsültasyonlar</h1><p class="sub">Servisinize başka birimlerin istediği konsültasyonlar. ${veri ? 'Son okuma ' + tz(veri.t) + '.' : 'Henüz okunmadı.'} Kabul işlemi portalda yapılır; betik yalnızca okur.</p>
      <div class="row" style="margin-bottom:10px"><button class="btn p" id="ht-kons-yenile" ${izle ? '' : 'disabled'}>Şimdi yenile</button>${veri?.hata ? `<span class="pill pos">${esc(veri.hata)}</span>` : ''}${izle ? '' : '<span class="mu">Gelen konsültasyon takibi Ayarlar\'dan kapatılmış.</span>'}</div>`;
    v.innerHTML = ust
      + `<div class="card"><h2>Bekleyen istekler<span class="r">${bek.length}</span></h2>${bek.map(kart).join('') || '<div class="empty">Bekleyen konsültasyon isteği yok.</div>'}</div>`
      + (ars.length ? `<div class="card"><h2>Son 5 gün<span class="r">bekleyen listesinde olmayanlar</span></h2>${ars.map(kart).join('')}</div>` : '')
      + `<p class="mu">24 saati geçen bekleyen istekler kırmızı gösterilir. Bu sayfayı açtığınızda "yeni" işaretleri görüldü sayılır.</p>`;
    v.querySelector('#ht-kons-yenile').onclick = async e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Okunuyor…';
      await gelenKonsGuncelle(m => S.log.push(m));
      fabGuncelle(); if (app && S.gorunum === 'kons') ciz();
    };
    // Açılan sayfadaki bekleyen istekler görüldü sayılır (rozet bir sonraki çizimde kalkar)
    gmSet(K.gorulenKons, [...new Set([...gorulen, ...bek.map(k => k.id)])]);
    sekmeRozeti();
  }
  function sekmeRozeti() {
    const b = app && app.querySelector('.tabs button[data-g="kons"]'); if (!b) return;
    const n = bekleyenKons().length, y = gorulmemisKons().length;
    b.innerHTML = `Konsültasyon${n ? ` <span class="bdg ${y ? 'k' : 'i'}" title="${n} bekleyen${y ? ', ' + y + ' yeni' : ''}">${n}</span>` : ''}`;
  }
  function cizMetinler(pb, list) {
    pb.innerHTML = list.map(r => `<div class="item"><div class="ih"><b>${esc(r.baslik)}</b><span class="d">${r.tarih ? new Date(r.tarih).toLocaleDateString('tr-TR') : ''}</span></div><div class="raw">${esc(r.metin || '')}</div></div>`).join('');
  }
  // Ortak vizit görev listesi (Claude'da, ekiple paylaşılır). Bağlantıda yalnızca oda numarası gider; hasta adı ve protokol gitmez.
  const ORTAK_LISTE = 'https://claude.ai/artifact/Ljs1KQGL6eXsyFdFz5bQw5';
  const odaKodu = o => String(o || '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  function cizIs(pb, h) {
    const isler = h.yapilacak || [];
    const oda = odaKodu(h.oda);
    pb.innerHTML = `<div style="padding:12px 14px 0" class="row"><button class="btn p" id="ht-ortak">Ortak görev listesini aç${oda ? ' · Oda ' + esc(oda) : ''}</button><span class="mu">Ekiple paylaşılır. Oraya hasta adı yazmayın. Aşağıdaki liste yalnızca bu bilgisayardadır.</span></div>
      <div style="padding:12px 14px" class="row"><input type="text" id="ht-yeni" placeholder="Ör. dren amilazı gönder" style="flex:1"><button class="btn p" id="ht-ekle">Ekle</button></div>
      ${isler.map((t, i) => `<div class="todo ${t.ok ? 'done' : ''}"><input type="checkbox" data-i="${i}" ${t.ok ? 'checked' : ''}><span>${esc(t.m)}</span><span class="q" style="font-size:12px">${new Date(t.t).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })}</span><button class="x" data-sil="${i}" title="Sil">✕</button></div>`).join('') || '<div class="empty" style="padding:14px">Yapılacak iş yok.</div>'}
      <div style="padding:12px 14px"><div class="mu" style="margin-bottom:6px">Not</div><textarea id="ht-not" placeholder="Plan, konsültasyonlar, aileyle görüşme…">${esc(h.not || '')}</textarea></div>`;
    const kaydet = f => { const x = hastaAl(h.id); x.yapilacak = x.yapilacak || []; f(x); hastaYaz(x); };
    const ekle = () => { const i = pb.querySelector('#ht-yeni'); const m = i.value.trim(); if (!m) return; kaydet(x => x.yapilacak.push({ m, ok: false, t: Date.now() })); ciz(); };
    pb.querySelector('#ht-ortak').onclick = () => window.open(ORTAK_LISTE + (oda ? '#oda-' + oda : ''), '_blank', 'noopener');
    pb.querySelector('#ht-ekle').onclick = ekle;
    pb.querySelector('#ht-yeni').onkeydown = e => { if (e.key === 'Enter') ekle(); };
    pb.querySelectorAll('input[data-i]').forEach(c => c.onchange = () => { kaydet(x => { x.yapilacak[+c.dataset.i].ok = c.checked; }); ciz(); });
    pb.querySelectorAll('[data-sil]').forEach(b => b.onclick = () => { kaydet(x => x.yapilacak.splice(+b.dataset.sil, 1)); ciz(); });
    pb.querySelector('#ht-not').oninput = e => kaydet(x => { x.not = e.target.value; });
  }

  /* ---------- hasta seçimi ---------- */
  function cizSecim(v) {
    const liste = listedekiHastalar();
    if (!liste.length) { v.innerHTML = `<div class="empty">Hasta seçimi servisinizin <b>hasta listesi</b> sayfasında yapılır. O sayfayı açıp tekrar deneyin.</div>`; return; }
    const takip = takipListesi();
    const doktorlar = [...new Set(liste.map(h => h.dr))].sort((a, b) => a.localeCompare(b, 'tr'));
    const dr = gmGet(K.dr, '');
    const gorunen = liste.filter(h => !dr || h.dr === dr).sort((a, b) => (parseInt(a.oda) || 999) - (parseInt(b.oda) || 999));
    v.innerHTML = `<h1>Hasta seçimi</h1><p class="sub">Takip edeceğiniz hastaları işaretleyin; seçim hatırlanır. Güncelle her seçili hasta için son ${TARAMA_GUN} günün raporlarını okur, daha önce okunanları atlar.</p>
      <div class="row" style="margin-bottom:10px"><select id="ht-dr"><option value="">Tüm doktorlar (${liste.length})</option>${doktorlar.map(d => `<option ${d === dr ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
      <button class="btn" id="ht-hepsi">Görünenlerin hepsini seç</button><button class="btn" id="ht-hic">Seçimi temizle</button><span class="mu" id="ht-say">${takip.size} hasta seçili</span></div>
      <div class="card">${gorunen.map(h => `<label class="sel"><input type="checkbox" data-id="${esc(h.id)}" ${takip.has(h.id) ? 'checked' : ''}><span class="oda">${esc(h.oda || '—')}</span><span><b>${esc(h.ad)}</b><br><span class="mu">${esc(h.dr)}</span></span><span class="mu">${hastaAl(h.id) ? 'okundu' : ''}</span></label>`).join('')}</div>`;
    v.querySelector('#ht-dr').onchange = e => { gmSet(K.dr, e.target.value); ciz(); };
    v.querySelectorAll('input[data-id]').forEach(c => c.onchange = () => {
      const t = takipListesi();
      if (c.checked) t.add(c.dataset.id); else { t.delete(c.dataset.id); gmDel(K.hasta + c.dataset.id); }
      takipKaydet(t); v.querySelector('#ht-say').textContent = `${t.size} hasta seçili`; cizListe();
    });
    v.querySelector('#ht-hepsi').onclick = () => { const t = takipListesi(); gorunen.forEach(h => t.add(h.id)); takipKaydet(t); ciz(); };
    v.querySelector('#ht-hic').onclick = () => { for (const id of takipListesi()) gmDel(K.hasta + id); takipKaydet(new Set()); ciz(); };
  }

  /* ---------- ayarlar ---------- */
  function cizAyar(v) {
    const turler = turAyarlari();
    const oto = gmGet(K.oto, 0);
    v.innerHTML = `<h1>Ayarlar</h1><p class="sub">Okunan raporlar yalnızca bu Chrome profilindeki Tampermonkey deposunda tutulur, hiçbir sunucuya gönderilmez.</p>
      <div class="card"><h2>Okunacak rapor türleri<span class="r">sistemde görülen türler</span></h2><div style="padding:10px 14px">
      ${Object.keys(turler).length ? Object.entries(turler).sort().map(([t, a]) => `<label class="row" style="padding:3px 0"><input type="checkbox" data-tur="${esc(t)}" ${turAcikMi(t, a.ad) ? 'checked' : ''}> ${esc(a.ad || t)} <span class="q">${esc(t)}</span></label>`).join('') : '<span class="mu">İlk güncellemeden sonra burada sistemdeki rapor türleri listelenir.</span>'}
      </div></div>
      <div class="card"><h2>Görünüm</h2><div style="padding:10px 14px" class="row">
        <label class="row">Yazı tipi <select id="ht-font"><option value="okunakli" ${gmGet(K.font, 'okunakli') === 'okunakli' ? 'selected' : ''}>Okunaklı (Atkinson Hyperlegible)</option><option value="sistem" ${gmGet(K.font, 'okunakli') === 'sistem' ? 'selected' : ''}>Sistem yazı tipi</option></select></label>
        <label class="row">Boyut <select id="ht-boyut">${[[1, 'Normal'], [1.1, 'Büyük'], [1.2, 'Çok büyük']].map(([v, l]) => `<option value="${v}" ${gmGet(K.boyut, 1) == v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <span class="mu" style="font-family:'Atkinson Hyperlegible Next','Atkinson Hyperlegible',system-ui">Örnek: Kreatinin 1,17 · Il1 0O · ğüşiöç İĞÜŞÖÇ</span></div></div>
      <div class="card"><h2>Sabah özetinin kendiliğinden açılması</h2><div style="padding:10px 14px">
        <div class="row"><select id="ht-otoac"><option value="gun" ${gmGet(K.otoAc, 'gun') === 'gun' ? 'selected' : ''}>Günde bir kez (o günün ilk açılışında)</option><option value="her" ${gmGet(K.otoAc, 'gun') === 'her' ? 'selected' : ''}>Hasta listesi her açıldığında</option><option value="kapali" ${gmGet(K.otoAc, 'gun') === 'kapali' ? 'selected' : ''}>Kapalı</option></select></div>
        <label class="row mu" style="margin-top:8px"><input type="checkbox" id="ht-acgunc" ${gmGet(K.acGunc, true) ? 'checked' : ''}> Açılırken son güncelleme 30 dakikadan eskiyse verileri yenile</label></div></div>
      <div class="card"><h2>Otomatik takip ve bildirim</h2><div style="padding:10px 14px">
        <div class="row" style="margin-bottom:8px"><label class="row">Kontrol sıklığı <select id="ht-oto"><option value="0" ${oto == 0 ? 'selected' : ''}>Kapalı</option><option value="30" ${oto == 30 ? 'selected' : ''}>30 dakikada bir</option><option value="60" ${oto == 60 ? 'selected' : ''}>Saat başı</option></select></label>
        <label class="row">Bildirim <select id="ht-bdz">${[['kritik', 'Sadece kritik değerler'], ['onemli', 'Kritik + belirgin değişim + üreme + konsültasyon'], ['hepsi', 'Yukarıdakiler + yeni tüm referans dışı değerler']].map(([v2, l]) => `<option value="${v2}" ${gmGet(K.bildirimDuzey, 'onemli') === v2 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <button class="btn" id="ht-deneme">Deneme bildirimi gönder</button></div>
        <label class="row" style="margin-bottom:8px"><input type="checkbox" id="ht-konsizle" ${gmGet(K.konsIzle, true) ? 'checked' : ''}> Servisime gelen konsültasyon isteklerini izle (her güncellemede okunur, yeni istek bildirilir)</label>
        <p class="mu" style="margin:0">Yalnızca yeni bulgular bildirilir; aynı bulgu aynı gün tekrar bildirilmez. Bildirimde hasta adı yoktur, yalnızca oda ve değer. Portal oturumu kapanırsa ayrıca bildirim gelir.</p>
        <div class="row" style="margin:10px 0 4px;padding-top:10px;border-top:1px solid var(--l2)"><label class="row"><input type="checkbox" id="ht-ntfy" ${gmGet(K.ntfyAcik, false) ? 'checked' : ''} ${typeof GM_xmlhttpRequest === 'function' ? '' : 'disabled'}> Telefona içeriksiz uyarı gönder (ntfy)</label><button class="btn" id="ht-ntfy-dene" ${gmGet(K.ntfyAcik, false) ? '' : 'disabled'}>Telefona deneme gönder</button></div>
        <p class="mu" style="margin:0">Uyarıda hasta, oda ya da değer olmaz; yalnızca "3 yeni bulgu, kritik değer var" gibi bir cümle. iPhone'a ntfy uygulamasını kurup şu kanala abone olun: <b style="user-select:all">${esc(gmGet(K.ntfyAcik, false) ? ntfyKanal() : '(açınca oluşturulur)')}</b>. Kanal adını kimseyle paylaşmayın.</p>
        <p class="mu" style="margin:6px 0 0"><b>Çalışması için:</b> hasta listesi sekmesi açık kalmalı, Mac uykuya geçmemeli, Chrome'da bildirim izni açık olmalı.</p></div></div>
      <div class="card"><h2>Son güncelleme kaydı</h2><div style="padding:10px 14px"><div class="log">${esc(S.log.join('\n') || 'Kayıt yok.')}</div><p class="mu">Kayıtta hasta adı yer almaz.</p></div></div>
      <div class="card"><h2>Veriler</h2><div style="padding:10px 14px" class="row"><button class="btn" id="ht-tumu">Tüm verileri ve takip listesini sil</button><span class="mu" id="ht-msg">${SAKLAMA_GUN} gün güncellenmeyen ya da taburcu olalı ${SAKLAMA_GUN} gün geçen hastanın verisi kendiliğinden silinir.</span></div></div>
      <p class="q">Sürüm ${esc(typeof GM_info !== 'undefined' && GM_info.script ? GM_info.script.version : '1.5.3')}</p>`;
    v.querySelectorAll('input[data-tur]').forEach(c => c.onchange = () => { const a = turAyarlari(); a[c.dataset.tur] = { ...(a[c.dataset.tur] || {}), acik: c.checked }; gmSet(K.tur, a); });
    v.querySelector('#ht-oto').onchange = e => { gmSet(K.oto, +e.target.value); otoKur(); cizDurum(); };
    v.querySelector('#ht-bdz').onchange = e => gmSet(K.bildirimDuzey, e.target.value);
    v.querySelector('#ht-konsizle').onchange = e => { gmSet(K.konsIzle, e.target.checked); if (!e.target.checked) { gmDel(K.gelenKons); gmDel(K.bilinenKons); gmDel(K.gorulenKons); } fabGuncelle(); };
    v.querySelector('#ht-ntfy').onchange = e => { gmSet(K.ntfyAcik, e.target.checked); if (e.target.checked) ntfyKanal(); ciz(); };
    v.querySelector('#ht-ntfy-dene').onclick = e => { e.target.textContent = telefonaUyar('Deneme: Servis Takip telefon uyarısı çalışıyor.') ? 'Gönderildi' : 'Gönderilemedi'; };
    v.querySelector('#ht-deneme').onclick = e => { e.target.textContent = bildir('Servis Takip · deneme', ['Oda 000: bu bir deneme bildirimidir']) ? 'Gönderildi, ekranın sağ üstüne bakın' : 'Bildirim gönderilemedi'; };
    v.querySelector('#ht-otoac').onchange = e => gmSet(K.otoAc, e.target.value);
    v.querySelector('#ht-font').onchange = e => { gmSet(K.font, e.target.value); app.dataset.font = e.target.value; };
    v.querySelector('#ht-boyut').onchange = e => { gmSet(K.boyut, +e.target.value); app.style.zoom = +e.target.value; };
    v.querySelector('#ht-acgunc').onchange = e => gmSet(K.acGunc, e.target.checked);
    v.querySelector('#ht-tumu').onclick = () => { if (!app.querySelector('#ht-tumu').dataset.onay) { app.querySelector('#ht-tumu').dataset.onay = 1; app.querySelector('#ht-tumu').textContent = 'Emin misiniz? Tekrar basın'; return; } hepsiniSil(); S.gorunum = 'ozet'; ciz(); };
  }


  /* =================== Excel (.xlsx) yazıcı — dış kütüphane yok =================== */
  // En küçük geçerli XLSX: sıkıştırmasız ZIP içinde Office Open XML. Hücreler sayı ya da satır içi metin.
  const XLSX_MINI = (() => {
    const enc = new TextEncoder();
    const crcTablo = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
    const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = crcTablo[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    function zip(dosyalar) {
      const parcalar = [], merkez = []; let ofs = 0;
      for (const [ad, icerik] of dosyalar) {
        const adB = enc.encode(ad), veri = typeof icerik === 'string' ? enc.encode(icerik) : icerik, crc = crc32(veri);
        const yerel = new DataView(new ArrayBuffer(30));
        yerel.setUint32(0, 0x04034b50, true); yerel.setUint16(4, 20, true); yerel.setUint16(6, 0x0800, true); yerel.setUint16(8, 0, true); yerel.setUint16(12, 33, true);
        yerel.setUint32(14, crc, true); yerel.setUint32(18, veri.length, true); yerel.setUint32(22, veri.length, true); yerel.setUint16(26, adB.length, true);
        parcalar.push(new Uint8Array(yerel.buffer), adB, veri);
        const m = new DataView(new ArrayBuffer(46));
        m.setUint32(0, 0x02014b50, true); m.setUint16(4, 20, true); m.setUint16(6, 20, true); m.setUint16(8, 0x0800, true); m.setUint16(14, 33, true);
        m.setUint32(16, crc, true); m.setUint32(20, veri.length, true); m.setUint32(24, veri.length, true); m.setUint16(28, adB.length, true); m.setUint32(42, ofs, true);
        merkez.push(new Uint8Array(m.buffer), adB);
        ofs += 30 + adB.length + veri.length;
      }
      const mBoy = merkez.reduce((s, p) => s + p.length, 0);
      const son = new DataView(new ArrayBuffer(22));
      son.setUint32(0, 0x06054b50, true); son.setUint16(8, dosyalar.length, true); son.setUint16(10, dosyalar.length, true); son.setUint32(12, mBoy, true); son.setUint32(16, ofs, true);
      return new Blob([...parcalar, ...merkez, new Uint8Array(son.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    const sutun = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    // stil: 0 normal, 1 kalın başlık, 2 yüksek (turuncu), 3 düşük (mavi), 4 kritik (kırmızı kalın), 5 kaydırmalı metin
    function sayfa(satirlar, genislik) {
      const cols = genislik.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
      const rows = satirlar.map((r, ri) => `<row r="${ri + 1}">${r.map((h, ci) => {
        if (h == null || h === '') return '';
        const hc = typeof h === 'object' ? h : { v: h };
        const ref = sutun(ci) + (ri + 1), st = ri === 0 ? 1 : (hc.s || 0);
        return typeof hc.v === 'number' && isFinite(hc.v) ? `<c r="${ref}" s="${st}"><v>${hc.v}</v></c>` : `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${x(hc.v)}</t></is></c>`;
      }).join('')}</row>`).join('');
      const son = sutun(Math.max(0, genislik.length - 1)) + Math.max(1, satirlar.length);
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows}</sheetData><autoFilter ref="A1:${son}"/></worksheet>`;
    }
    function kitap(sayfalar) {
      const d = [];
      d.push(['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sayfalar.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`]);
      d.push(['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`]);
      d.push(['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sayfalar.map((s, i) => `<sheet name="${x(s.ad).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`]);
      d.push(['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sayfalar.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sayfalar.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`]);
      d.push(['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFB45309"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF1D4ED8"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFB91C1C"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F2F2"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]);
      sayfalar.forEach((s, i) => d.push([`xl/worksheets/sheet${i + 1}.xml`, sayfa(s.satirlar, s.genislik)]));
      return zip(d);
    }
    return { kitap, zip, sayfa };
  })();

  /* =================== Excel'e aktarma =================== */
  const basHarf = ad => String(ad || '').split(/\s+/).filter(Boolean).map(p => p[0].toLocaleUpperCase('tr') + '.').join('');
  function excelVerisi(hs, ayar) {
    const adi = h => ayar.tamAd ? h.ad : basHarf(h.ad);
    const odaH = h => /^\d+$/.test(h.oda || '') ? +h.oda : (h.oda || '');
    const sinir = gunAnahtar(Date.now() - (ayar.gun - 1) * 864e5);
    const tarihStr = t => new Date(t).toLocaleDateString('tr-TR');
    const hucre = (v, ham, bayrak, kritik) => ({ v: v != null ? v : (ham || ''), s: kritik ? 4 : bayrak === 'H' ? 2 : bayrak === 'L' ? 3 : 0 });
    const ozet = [['Oda', 'Hasta', ...(ayar.tamAd ? ['Protokol'] : []), 'Doktor', 'POD', 'Ameliyat', 'Antibiyotik', 'Diyet', 'Antikoagülan / antiplatelet', 'Uyarılar', ...OZET_SUTUN, 'Son lab', 'Açık işler', 'Not']];
    const lab = [['Oda', 'Hasta', 'Grup', 'Test', 'Tarih', 'Saat', 'Değer', 'Birim', 'Referans', 'H/L', 'Kaynak']];
    const tumGunler = []; for (let i = ayar.gun - 1; i >= 0; i--) tumGunler.push(gunAnahtar(Date.now() - i * 864e5));
    const seyir = [['Oda', 'Hasta', 'Grup', 'Test', 'Birim', ...tumGunler.map(g => g.split('-').reverse().slice(0, 2).join('.')), 'Referans']];
    const mikro = [['Oda', 'Hasta', 'Tarih', 'Numune', 'Durum', 'Etken', 'Dirençli', 'Duyarlı']];
    const rad = [['Oda', 'Hasta', 'Tarih', 'Tetkik', 'Sonuç']];
    const kons = [['Oda', 'Hasta', 'İstem', 'Bölüm', 'Durum', 'İstem metni', 'Cevap']];
    for (const h of hs) {
      const { liste, seri, tablo } = uyarilar(h);
      const p = pod(h), am = (h.ameliyatlar || []).filter(a => a.tarih).at(-1);
      const sonLabT = Math.max(0, ...OZET_SUTUN.map(k => seri[k].at(-1)?.t || 0));
      ozet.push([odaH(h), adi(h), ...(ayar.tamAd ? [h.id] : []), h.dr || '', p != null ? p : '', am ? `${am.tarih.split('-').reverse().join('.')} ${am.ad || am.baslik}` : '',
        ...(() => { const id = ilacDiyet(h); const ad = l => l.map(a => a.ad).join(', '); return [ad(id.ab), id.diyet.join(' · '), id.var ? (ad(id.dvt) || 'yok') : '']; })(),
        liste.map(a => `${a.et}: ${a.txt}`).join('; '),
        ...OZET_SUTUN.map(k => { const s = seri[k].at(-1); const def = ANAHTAR.find(a => a.k === k); return s ? hucre(s.v, null, s.bayrak, kritikMi(def, s.v)) : ''; }),
        sonLabT ? new Date(sonLabT).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '',
        (h.yapilacak || []).filter(t => !t.ok).map(t => t.m).join('; '), { v: h.not || '', s: 5 }]);
      for (const e of tablo.values()) {
        if (!ayar.ayrinti && (e.grup === 'Hemogram' || e.grup === 'Kan gazı') && AYRINTI.test(e.ad)) continue;
        const def = ANAHTAR.find(a => anahtarEslesir(a, e.ad) && !(a.haric || []).includes(e.grup));
        for (const [g, o] of [...e.gunler.entries()].sort()) {
          if (g < sinir) continue;
          for (const m of o.hepsi) lab.push([odaH(h), adi(h), e.grup, e.ad, g.split('-').reverse().join('.'), m.onceki ? '' : (m.saatVar === false ? '' : saat(m.t)), hucre(m.v, m.ham, m.bayrak || bayrakHesapla(m.v, e.ref), def && kritikMi(def, m.v)), e.birim || '', e.ref || '', m.bayrak || bayrakHesapla(m.v, e.ref), m.onceki ? 'önceki sonuç' : 'rapor']);
        }
        if (tumGunler.some(g => e.gunler.has(g)))
          seyir.push([odaH(h), adi(h), e.grup, e.ad, e.birim || '', ...tumGunler.map(g => { const o = e.gunler.get(g); return o ? hucre(o.v, o.ham, o.bayrak, def && kritikMi(def, o.v)) : ''; }), e.ref || '']);
      }
      for (const r of Object.values(h.raporlar || {})) {
        if (!turAcikMi(r.tur, r.baslik) || !r.tarih || gunAnahtar(r.tarih) < sinir) continue;
        const sn = raporSinifi(r), tt = tarihStr(r.zaman || r.tarih);
        if (sn === 'mikro') { const m = mikroCoz(r.metin || ''); mikro.push([odaH(h), adi(h), tt, r.baslik, { pos: 'Üreme var', neg: 'Üreme yok', bekliyor: 'Çalışılıyor', bilinmiyor: '?' }[m.durum], m.etken, m.abg.filter(a => a[1] === 'R').map(a => a[0]).join(', '), m.abg.filter(a => a[1] === 'S').map(a => a[0]).join(', ')]); }
        if (sn === 'rad') { const x = radSonuc(r.metin || ''); rad.push([odaH(h), adi(h), tt, r.baslik, { v: x.sonuc || '(sonuç bölümü bulunamadı, portaldan bakın)', s: 5 }]); }

      }
    }
    for (const h of hs) for (const k of konsHepsi(h)) {
      if (k.istem && gunAnahtar(k.istem) < gunAnahtar(Date.now() - (KONS_GUN - 1) * 864e5)) continue;
      kons.push([odaH(h), adi(h), k.istem ? new Date(k.istem).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '', k.bolum, k.cevaplandi ? 'Cevaplandı' : 'Bekleniyor', { v: k.istemMetni, s: 5 }, { v: k.cevapMetni, s: 5 }]);
    }
    const sayfalar = [
      { ad: 'Özet', satirlar: ozet, genislik: [6, 22, ...(ayar.tamAd ? [12] : []), 24, 6, 34, 34, 18, 22, 16, 18, 46, ...OZET_SUTUN.map(() => 8), 12, 30, 40] },
      { ad: 'Laboratuvar', satirlar: lab, genislik: [6, 22, 12, 24, 11, 7, 10, 12, 16, 5, 13] },
      { ad: 'Seyir', satirlar: seyir, genislik: [6, 22, 12, 24, 12, ...tumGunler.map(() => 9), 16] },
    ];
    if (mikro.length > 1) sayfalar.push({ ad: 'Mikrobiyoloji', satirlar: mikro, genislik: [6, 22, 11, 22, 12, 26, 30, 30] });
    if (rad.length > 1) sayfalar.push({ ad: 'Radyoloji', satirlar: rad, genislik: [6, 22, 11, 30, 80] });
    if (kons.length > 1) sayfalar.push({ ad: 'Konsültasyon', satirlar: kons, genislik: [6, 22, 17, 20, 12, 50, 90] });
    return sayfalar;
  }
  function excelIndir(hs, ayar) {
    const blob = XLSX_MINI.kitap(excelVerisi(hs, ayar));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `servis-takip-${gunAnahtar(Date.now())}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function excelPenceresi() {
    const hs = hastalar().filter(h => !h.taburcu);
    const v = app.querySelector('#ht-view');
    v.innerHTML = `<h1>Excel'e aktar</h1><p class="sub">Seçtiğiniz hastaların verileri bir Excel dosyası olarak İndirilenler klasörüne kaydedilir.</p>
      <div class="sorun" style="margin-bottom:14px"><div><b>Bu dosya hasta verisi içerir.</b><ul>
        <li>Dosyayı WhatsApp, e-posta ya da bulut (iCloud, Google Drive) üzerinden paylaşmayın.</li>
        <li>Masaüstü veya Belgeler'e taşımayın; Mac'inizde bu klasörler iCloud'a senkronize ediliyor olabilir.</li>
        <li>İşiniz bitince silin. Ad soyad yerine baş harf kullanmak riski azaltır.</li></ul></div></div>
      <div class="card"><h2>Hastalar<span class="r"><a href="#" id="ht-x-hepsi">hepsi</a> · <a href="#" id="ht-x-hic">hiçbiri</a></span></h2>
      ${hs.map(h => `<label class="sel"><input type="checkbox" data-x="${esc(h.id)}" checked><span class="oda">${esc(h.oda || '—')}</span><span><b>${esc(h.ad)}</b><br><span class="mu">${esc(h.dr || '')}</span></span><span></span></label>`).join('') || '<div class="empty">Takipte hasta yok.</div>'}</div>
      <div class="card"><h2>Seçenekler</h2><div style="padding:10px 14px">
        <label class="row" style="padding:3px 0"><input type="checkbox" id="ht-x-ad"> Ad soyadın tamamını ve protokol numarasını yaz <span class="q">(kapalıyken baş harfler: ${esc(basHarf(hs[0]?.ad || 'Ali Veli'))})</span></label>
        <label class="row" style="padding:3px 0">Son <select id="ht-x-gun"><option value="3">3 gün</option><option value="7" selected>7 gün</option></select> içindeki sonuçlar</label>
        <label class="row" style="padding:3px 0"><input type="checkbox" id="ht-x-ayr"> Hemogram ve kan gazının tüm ayrıntı parametreleri</label>
        <p class="mu" style="margin:8px 0 0">Sayfalar: Özet (hasta başına bir satır), Laboratuvar (her ölçüm bir satır, filtrelenebilir), Seyir (test × gün), varsa Mikrobiyoloji, Radyoloji ve Konsültasyon. Referans dışı değerler turuncu ve mavi, kritik değerler kırmızı.</p></div></div>
      <p class="row"><button class="btn p" id="ht-x-indir">Excel dosyasını indir</button><button class="btn" id="ht-x-iptal">Vazgeç</button><span class="mu" id="ht-x-msg"></span></p>
      <div class="card"><h2>Araştırma tablosu</h2><div style="padding:10px 14px"><p class="mu" style="margin:0 0 8px">Fournier veri toplama Excel'ini dosya ve protokol numaralarıyla Farabi'den doldurur.</p><button class="btn" id="ht-x-fg">Araştırma tablosu doldur (Fournier)</button></div></div>`;
    v.querySelector('#ht-x-fg').onclick = () => { S.gorunum = 'fournier'; S.secili = null; ciz(); };
    const sec = v2 => v.querySelectorAll('input[data-x]').forEach(c => c.checked = v2);
    v.querySelector('#ht-x-hepsi').onclick = e => { e.preventDefault(); sec(true); };
    v.querySelector('#ht-x-hic').onclick = e => { e.preventDefault(); sec(false); };
    v.querySelector('#ht-x-iptal').onclick = () => { S.gorunum = 'ozet'; ciz(); };
    v.querySelector('#ht-x-indir').onclick = () => {
      const idler = new Set([...v.querySelectorAll('input[data-x]:checked')].map(c => c.dataset.x));
      const secili = hs.filter(h => idler.has(h.id));
      if (!secili.length) { v.querySelector('#ht-x-msg').textContent = 'En az bir hasta seçin.'; return; }
      try {
        excelIndir(secili, { tamAd: v.querySelector('#ht-x-ad').checked, gun: +v.querySelector('#ht-x-gun').value, ayrinti: v.querySelector('#ht-x-ayr').checked });
        v.querySelector('#ht-x-msg').textContent = `${secili.length} hasta aktarıldı · İndirilenler klasörüne bakın.`;
      } catch (err) { v.querySelector('#ht-x-msg').textContent = 'Dosya oluşturulamadı: ' + err.message; }
    };
  }

  /* =================== Fournier veri toplama tablosu (araştırma Excel'ini doldurma) =================== */
  // Seçilen veri toplama Excel'i bu bilgisayarda açılır. Her satırın dosya ve indeks protokol numarasıyla Farabi'deki
  // epikriz, ameliyat notları, laboratuvar ve gözlem kağıdı okunur; yalnız BOŞ hücreler doldurulur, doldurulmuş kopya
  // İndirilenler'e kaydedilir. Hiçbir veri dışarı gönderilmez, ek adres yok. Okunamayan ya da emin olunamayan değer boş
  // bırakılır ve "Betik notları" sayfasında nedeni yazılır; tahmin yazılmaz.
  //   hasta: POST /api/hasta_ara {dosya_no} → encrypted_hkno → /doktor_rapor_goruntule_modal/<encrypted_hkno>
  //   yatış: rapor anahtarındaki protokol numarası (Y…) ya da epikrizdeki "Dosyano-Protokol" satırı
  const FG_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const FG_R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const FG_NOT_SAYFA = 'Betik notları';
  // Excel'deki 2. satır başlığı → alan. Sütunlar harfle değil başlıkla bulunur (sütun eklense de kaymaz).
  const FG_GIRDI = { 'Çalışma no': 'no', 'Karar (Dahil/Dışla)': 'karar', 'Dosya no': 'dosya', 'İndeks protokol no': 'protokol', 'İndeks tarihi (ilk debridman)': 'indeks' };
  const FG_ALAN = {
    'Yaş (yıl)': 'yas', 'Cinsiyet': 'cins', 'Hastane içi ölüm': 'olum', 'Kaynak': 'kaynak', 'Dış merkezden sevk': 'sevk', 'Başvuru–ilk debridman (saat)': 'basvuru',
    'Yatış süresi (gün)': 'yatisGun', 'YBÜ yatışı': 'ybu', 'YBÜ süresi (gün)': 'ybuGun', '30 günde ölüm': 'olum30', 'Yayılım (klinik)': 'yayilim', 'Debridman sayısı': 'debSay',
    'Fekal diversiyon': 'div', 'Diversiyon günü (ilk debridmana göre)': 'divGun', 'Radyolojik yayılım (BT/MR)': 'radyo', 'Ateş (°C)': 'ates', 'Nabız (/dk)': 'nabiz',
    'Solunum sayısı (/dk)': 'ss', 'Sistolik KB (mmHg)': 'skb', 'Ortalama arter basıncı (mmHg)': 'oab', 'GKS (3–15)': 'gks', 'Vazopressör': 'vazo', 'Mekanik ventilasyon': 'mv',
    'İdrar (mL/gün)': 'idrar', 'Boy (cm)': 'boy', 'Kilo (kg)': 'kilo', 'PaO₂/FiO₂': 'pf', 'Laktat (mmol/L)': 'laktat', 'Na (mmol/L)': 'na', 'K (mmol/L)': 'k',
    'Kreatinin (mg/dL)': 'kre', 'Akut böbrek yetmezliği': 'aby', 'HCO₃ (mmol/L)': 'hco3', 'Hct (%)': 'hct', 'Lökosit (×10³/µL)': 'wbc', 'Hb (g/dL)': 'hb',
    'Nötrofil (×10³/µL)': 'neu', 'Lenfosit (×10³/µL)': 'lym', 'Lenfosit (%)': 'lymp', 'Trombosit (×10³/µL)': 'plt', 'Albümin (g/dL)': 'alb',
    'Total kolesterol (mg/dL)': 'kol', 'Total bilirubin (mg/dL)': 'tbil', 'Ek hastalıklara bakıldı': 'ehBakildi', 'Not': 'not',
  };
  // Sözlük'teki 1. öncelik alanları (bildiri bunlarsız yazılamaz); notlarda ayrıca sayılır
  const FG_BIRINCI = ['yas', 'cins', 'olum', 'kaynak', 'yayilim', 'div', 'ates', 'nabiz', 'ss', 'na', 'k', 'kre', 'aby', 'hco3', 'hct', 'wbc', 'ehBakildi'];
  // Ek hastalıklar (ACCI). [başlık, anahtar sözcük, ICD-10 kodu]. Yalnız "Evet" yazılır; olumsuzlanmış ("DM yok", "KOAH (-)") sayılmaz.
  const FG_EK = [
    ['Miyokard enfarktüsü', /miyokard enfarkt|myokard enfarkt|geçirilmiş enfarkt/, /^I2[12]|^I25\.2/],
    ['Kalp yetmezliği', /kalp yetmezli|\bkky\b|konjestif kalp/, /^I50/],
    ['Periferik damar hastalığı', /periferik (arter|damar)|klodikasyon|aort anevrizma|\baaa\b|periferik by-?pass/, /^I7[0-3]/],
    ['Serebrovasküler hastalık', /serebrovask|\bsvo\b|\bsvh\b|\binme\b|\bt[iı]a\b|geçici iskemik atak|serebral infarkt/, /^I6\d|^G45/],
    ['Demans', /demans|alzheimer/, /^F0[0-3]|^G30/],
    ['KOAH', /\bkoah\b|\bcopd\b|kronik obstrüktif|amfizem|kronik bronşit|\bastım/, /^J4[0-7]/],
    ['Bağ dokusu hastalığı', /\bsle\b|lupus|romatoid artrit|polimiyozit|skleroderma|bağ dokusu hastal/, /^M0[56]|^M3[2-5]/],
    ['Peptik ülser', /peptik ülser|mide ülser|duoden(al|um) ülser/, /^K2[5-8]/],
    ['Hafif karaciğer hastalığı', /kronik hepatit|hepatit [bc]\b|\bsiroz/, /^K7[034]|^B18/],
    ['DM (komplikasyonsuz)', /\bdm\b|diabet|diyabet|şeker hastal/, /^E1[0-4]/],
    ['DM (organ hasarlı)', /diyabetik (nefropati|retinopati|nöropati|ayak)|diabetik (nefropati|retinopati|nöropati|ayak)/, /^E1[0-4]\.[2-5]/],
    ['Hemipleji', /hemipleji|parapleji|hemiparezi/, /^G8[12]/],
    ['Orta-ağır böbrek hastalığı', /kronik böbrek|\bkby\b|\bkbh\b|diyaliz|böbrek nakli|renal transplant/, /^N18|^Z99\.2|^Z94\.0/],
    ['Solid tümör (metastazsız)', /kanser|karsinom|malign/, /^C[0-6]\d|^C7[0-6]/],
    ['Lösemi', /lösemi|\bkll\b|\bkml\b|\baml\b/, /^C9[1-5]/],
    ['Lenfoma', /lenfoma|hodgkin|miyelom|myelom/, /^C8[1-5]|^C88|^C90/],
    ['Orta-ağır karaciğer hastalığı', /portal hipertansiyon|özofagus varis|hepatik ensefalopati|dekompanse siroz/, /^I85|^K72|^K76\.6/],
    ['Metastatik solid tümör', /metasta/, /^C7[7-9]|^C80/],
    ['AIDS', /\baids\b|\bh[iı]v\b/, /^B2[0-4]/],
  ];
  const FG_OLUMSUZ = /\(\s*-\s*\)|(?:^|\s)(yok|yoktu|saptanmad|saptanmam|tariflemiyor|tanımlamıyor|bulunmuyor|negatif|reddediyor)/;

  /* ---- xlsx açma / yazma ---- */
  async function fgInflate(u8) { const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return new Uint8Array(await new Response(s).arrayBuffer()); }
  async function fgZipAc(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let e = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Bu bir Excel (.xlsx) dosyası değil');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const dosyalar = new Map(), dec = new TextDecoder();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Excel dosyası bozuk');
      const yontem = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), ofs = dv.getUint32(p + 42, true);
      const ad = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      const bas = ofs + 30 + dv.getUint16(ofs + 26, true) + dv.getUint16(ofs + 28, true);
      const ham = u8.subarray(bas, bas + csz);
      if (!ad.endsWith('/')) dosyalar.set(ad, yontem === 0 ? ham.slice() : yontem === 8 ? await fgInflate(ham) : (() => { throw new Error('desteklenmeyen sıkıştırma'); })());
      p += 46 + nl + xl + cl;
    }
    return dosyalar;
  }
  const fgXml = u8 => new DOMParser().parseFromString(new TextDecoder().decode(u8), 'application/xml');
  const fgYaz = doc => { const x = new XMLSerializer().serializeToString(doc); return new TextEncoder().encode(x.startsWith('<?xml') ? x : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + x); };
  const fgSutunNo = h => [...h].reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0);
  const fgSutunHarf = n => { let s = ''; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const fgHucreRef = r => { const m = String(r).match(/^([A-Z]+)(\d+)$/); return m ? { s: fgSutunNo(m[1]), r: +m[2] } : null; };
  const fgEl = (el, ad) => [...el.getElementsByTagNameNS(FG_NS, ad)];
  function fgSayfaYolu(dosyalar, ad) {
    const wb = fgXml(dosyalar.get('xl/workbook.xml')), rels = fgXml(dosyalar.get('xl/_rels/workbook.xml.rels'));
    const sayfalar = fgEl(wb, 'sheet'); const s = ad ? sayfalar.find(x => x.getAttribute('name') === ad) : null;
    if (!s) return null;
    const rid = s.getAttributeNS(FG_R_NS, 'id') || s.getAttribute('r:id');
    const rel = [...rels.getElementsByTagName('Relationship')].find(r => r.getAttribute('Id') === rid);
    if (!rel) return null;
    const t = rel.getAttribute('Target');
    return t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
  }
  function fgPaylasilan(dosyalar) {
    const b = dosyalar.get('xl/sharedStrings.xml'); if (!b) return [];
    return fgEl(fgXml(b), 'si').map(si => fgEl(si, 't').map(t => t.textContent).join(''));
  }
  const fgDolu = c => !!c && (fgEl(c, 'f').length > 0 || fgEl(c, 'v').some(v => v.textContent !== '') || fgEl(c, 't').some(t => t.textContent !== ''));
  function fgDeger(c, ss) {
    if (!c) return '';
    const t = c.getAttribute('t'), v = fgEl(c, 'v')[0]?.textContent ?? '';
    if (t === 's') return ss[+v] ?? '';
    if (t === 'inlineStr') return fgEl(c, 't').map(x => x.textContent).join('');
    if (t === 'str' || t === 'e' || t === 'b') return v;
    return v === '' ? '' : (isFinite(+v) ? +v : v);
  }
  // Excel tarih seri numarası ya da "gg.aa.yyyy" → yerel gece yarısı
  function fgTarih(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 864e5)); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
    const m = String(v || '').match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }
  // Veri sayfasını okur: başlık satırı (alan adlarının bulunduğu satır), sütun haritası, hasta satırları
  function fgTabloOku(dosyalar) {
    const yol = fgSayfaYolu(dosyalar, 'Veri') || fgSayfaYolu(dosyalar, (fgEl(fgXml(dosyalar.get('xl/workbook.xml')), 'sheet')[0] || {}).getAttribute?.('name'));
    if (!yol || !dosyalar.has(yol)) throw new Error('"Veri" sayfası bulunamadı');
    const doc = fgXml(dosyalar.get(yol)), ss = fgPaylasilan(dosyalar);
    const satirlar = new Map();
    for (const r of fgEl(doc, 'row')) { const m = new Map(); for (const c of fgEl(r, 'c')) { const h = fgHucreRef(c.getAttribute('r')); if (h) m.set(h.s, c); } satirlar.set(+r.getAttribute('r'), { el: r, hucre: m }); }
    const norm = s => String(s).replace(/\s+/g, ' ').trim();
    let baslikSatir = 0, sutun = {};
    for (const [rn, s] of [...satirlar.entries()].sort((a, b) => a[0] - b[0]).slice(0, 6)) {
      const harita = {}; for (const [cn, c] of s.hucre) { const d = norm(fgDeger(c, ss)); if (FG_GIRDI[d]) harita[FG_GIRDI[d]] = cn; else if (FG_ALAN[d]) harita[FG_ALAN[d]] = cn; else if (FG_EK.some(e => e[0] === d)) harita['eh:' + d] = cn; }
      if (harita.dosya && harita.protokol) { baslikSatir = rn; sutun = harita; break; }
    }
    if (!baslikSatir) throw new Error('Başlık satırında "Dosya no" ve "İndeks protokol no" sütunları bulunamadı');
    const hastalar = [];
    for (const [rn, s] of [...satirlar.entries()].sort((a, b) => a[0] - b[0])) {
      if (rn <= baslikSatir) continue;
      const al = k => sutun[k] ? fgDeger(s.hucre.get(sutun[k]), ss) : '';
      const dosya = String(al('dosya')).trim(), protokol = String(al('protokol')).trim();
      if (!dosya && !protokol) continue;
      hastalar.push({ satir: rn, no: String(al('no')).trim(), karar: String(al('karar')).trim(), dosya, protokol, indeks: fgTarih(al('indeks')) });
    }
    return { yol, doc, satirlar, sutun, baslikSatir, hastalar };
  }
  // Boş hücreye yazar; dolu hücreye (kullanıcının girdiği değer ya da formül) dokunmaz. Hücrenin biçimi (s) korunur.
  function fgHucreYaz(tablo, satirNo, sutunNo, deger) {
    if (deger == null || deger === '' || (typeof deger === 'number' && !isFinite(deger))) return false;
    const doc = tablo.doc; let s = tablo.satirlar.get(satirNo);
    if (!s) {
      const el = doc.createElementNS(FG_NS, 'row'); el.setAttribute('r', String(satirNo));
      const sd = fgEl(doc, 'sheetData')[0]; const sonra = fgEl(sd, 'row').find(r => +r.getAttribute('r') > satirNo);
      sd.insertBefore(el, sonra || null); s = { el, hucre: new Map() }; tablo.satirlar.set(satirNo, s);
    }
    let c = s.hucre.get(sutunNo);
    if (fgDolu(c)) return false;
    if (!c) {
      c = doc.createElementNS(FG_NS, 'c'); c.setAttribute('r', fgSutunHarf(sutunNo) + satirNo);
      const sonra = [...s.hucre.entries()].filter(([n]) => n > sutunNo).sort((a, b) => a[0] - b[0])[0];
      s.el.insertBefore(c, sonra ? sonra[1] : null); s.hucre.set(sutunNo, c);
    }
    while (c.firstChild) c.removeChild(c.firstChild);
    c.removeAttribute('t');
    if (typeof deger === 'number') { const v = doc.createElementNS(FG_NS, 'v'); v.textContent = String(Math.round(deger * 1000) / 1000); c.appendChild(v); }
    else { c.setAttribute('t', 'inlineStr'); const is = doc.createElementNS(FG_NS, 'is'), t = doc.createElementNS(FG_NS, 't'); t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = String(deger); is.appendChild(t); c.appendChild(is); }
    return true;
  }
  // Notlar sayfasını ekler (varsa üzerine yazar), Excel açılırken formülleri yeniden hesaplatır, ZIP'i yeniden kurar
  function fgKitapYaz(dosyalar, tablo, notSatirlari) {
    const cikti = new Map(dosyalar);
    cikti.set(tablo.yol, fgYaz(tablo.doc));
    const wb = fgXml(cikti.get('xl/workbook.xml'));
    const calc = fgEl(wb, 'calcPr')[0]; if (calc) calc.setAttribute('fullCalcOnLoad', '1');
    const genislik = [8, 12, 30, 30, 34, 60, 40, 34, 80, 80, 60];
    const xml = XLSX_MINI.sayfa(notSatirlari, genislik);
    let yol = fgSayfaYolu(cikti, FG_NOT_SAYFA);
    if (!yol) {
      let i = 1; while (cikti.has(`xl/worksheets/sheet${i}.xml`)) i++;
      yol = `xl/worksheets/sheet${i}.xml`;
      const sheets = fgEl(wb, 'sheets')[0], id = Math.max(0, ...fgEl(wb, 'sheet').map(x => +x.getAttribute('sheetId') || 0)) + 1;
      const el = wb.createElementNS(FG_NS, 'sheet'); el.setAttribute('name', FG_NOT_SAYFA); el.setAttribute('sheetId', String(id)); el.setAttributeNS(FG_R_NS, 'r:id', 'rIdBetikNot'); sheets.appendChild(el);
      const rels = fgXml(cikti.get('xl/_rels/workbook.xml.rels'));
      const rel = rels.createElementNS(rels.documentElement.namespaceURI, 'Relationship');
      rel.setAttribute('Id', 'rIdBetikNot'); rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet'); rel.setAttribute('Target', `worksheets/sheet${i}.xml`);
      rels.documentElement.appendChild(rel); cikti.set('xl/_rels/workbook.xml.rels', fgYaz(rels));
      const ct = fgXml(cikti.get('[Content_Types].xml'));
      const o = ct.createElementNS(ct.documentElement.namespaceURI, 'Override'); o.setAttribute('PartName', '/' + yol); o.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');
      ct.documentElement.appendChild(o); cikti.set('[Content_Types].xml', fgYaz(ct));
    }
    cikti.set('xl/workbook.xml', fgYaz(wb));
    // Not sayfasında biçim yok: XLSX_MINI'nin stil numaraları bu kitabın stilleriyle aynı değil, s="0" dışı kaldırılır
    cikti.set(yol, new TextEncoder().encode(xml.replace(/ s="\d+"/g, '')));
    cikti.delete('xl/calcChain.xml');
    if (cikti.has('[Content_Types].xml')) { const ct = new TextDecoder().decode(cikti.get('[Content_Types].xml')); cikti.set('[Content_Types].xml', new TextEncoder().encode(ct.replace(/<Override[^>]*calcChain[^>]*\/>/, ''))); }
    if (cikti.has('xl/_rels/workbook.xml.rels')) { const r = new TextDecoder().decode(cikti.get('xl/_rels/workbook.xml.rels')); cikti.set('xl/_rels/workbook.xml.rels', new TextEncoder().encode(r.replace(/<Relationship[^>]*calcChain[^>]*\/>/, ''))); }
    return XLSX_MINI.zip([...cikti.entries()]);
  }

  /* ---- rapor metinlerinden değer çıkarma (saf işlevler, testler/fourniertest.js) ---- */
  const fgT = s => { const d = trTarih(String(s || '').replace(/\//g, '.')); return d && !isNaN(d) ? d : null; };
  const fgTek = s => String(s || '').replace(/[ \t]+/g, ' ');
  // Epikriz bölümleri: etiketten bir sonraki bilinen etikete kadar
  const FG_EP_ETIKET = ['Yakınması', 'Öyküsü', 'Özgeçmiş', 'Soygeçmiş', 'Tanı', 'Fizik Muayene', 'Klinik Seyir', 'Labaratuvar', 'Laboratuvar', 'Radyoloji ve Diğer Tetkikler', 'ÖNERİLER', 'Öneriler', 'ICD Tanılar', 'Adres', 'Telefon'];
  function fgBolum(metin, etiket) {
    const t = fgTek(metin); const re = new RegExp(`(?:^|\\n|\\s)${etiket}\\s*:`, 'g'); let m, parca = [];
    while ((m = re.exec(t))) {
      const bas = m.index + m[0].length; let son = t.length;
      for (const e of FG_EP_ETIKET) { if (e === etiket) continue; const r2 = new RegExp(`(?:^|\\n|\\s)${e}\\s*:`, 'g'); r2.lastIndex = bas; const x = r2.exec(t); if (x && x.index < son) son = x.index; }
      parca.push(t.slice(bas, son).trim());
    }
    return parca.join('\n').trim();
  }
  function fgEpikrizCoz(metin) {
    const t = fgTek(metin);
    const dt = re => { const m = t.match(re); return m ? fgT(m[1]) : null; };
    const dc = t.match(/Doğum Tar\S*\s*\/?\s*Cins\S*\s*:?\s*(\d{2}[./]\d{2}[./]\d{4})\s*-\s*([EK])\b/i);
    const cs = t.match(/Çıkış\s*Şekli\s*:?\s*([^\n:]{0,40})/i);
    const pr = t.match(/Dosyano\s*-?\s*Protokol\s*:?\s*([A-Z]?\d{5,})?\s*([A-Z]\d{6,})?/i);
    return {
      yatis: dt(/(?:Yatış|Giriş|Kabul)\s*Tarihi\s*:?\s*(\d{2}[./]\d{2}[./]\d{4})/i), cikis: dt(/Çıkış\s*Tarihi\s*:?\s*(\d{2}[./]\d{2}[./]\d{4})/i),
      dogum: dc ? fgT(dc[1]) : null, cins: dc ? (dc[2].toUpperCase() === 'K' ? 'Kadın' : 'Erkek') : '',
      cikisSekli: cs ? cs[1].trim() : '', dosya: pr?.[1] || '', protokol: pr?.[2] || '',
      oyku: [fgBolum(t, 'Yakınması'), fgBolum(t, 'Öyküsü'), fgBolum(t, 'Özgeçmiş')].filter(Boolean).join('\n'),
      tani: [fgBolum(t, 'ICD Tanılar'), fgBolum(t, 'Tanı')].filter(Boolean).join('\n'),
      fizik: fgBolum(t, 'Fizik Muayene'), seyir: fgBolum(t, 'Klinik Seyir'),
    };
  }
  function fgYas(dogum, gun) { if (!dogum || !gun) return null; let y = gun.getFullYear() - dogum.getFullYear(); if (gun.getMonth() < dogum.getMonth() || (gun.getMonth() === dogum.getMonth() && gun.getDate() < dogum.getDate())) y--; return y >= 0 && y < 120 ? y : null; }
  function fgCikisOlum(s) { const k = trKucuk(s); if (/\bex\b|exitus|ölüm|vefat|öldü/.test(k)) return 'Evet'; if (/taburcu|şifa|sifa|iyileş|sevk|kendi isteğ|tedaviyi ret|tedavi red|nakil|devir/.test(k)) return 'Hayır'; return ''; }
  function fgAmeliyatCoz(metin) {
    const t = fgTek(metin);
    const ta = t.match(/Ameliyat\s*Tarihi\s*:?\s*(\d{2}[./]\d{2}[./]\d{4})(?:\s+(\d{2}[./]\d{2}[./]\d{4})\s+(\d{2}):(\d{2}))?/i);
    let tarih = ta ? fgT(ta[1]) : null, baslama = null;
    // 00:00 başlama saati çoğu zaman girilmemiş saattir: bilinmiyor sayılır
    if (ta && ta[2] && !(+ta[3] === 0 && +ta[4] === 0)) { baslama = fgT(ta[2]); if (baslama) baslama.setHours(+ta[3], +ta[4]); }
    const ya = t.match(/Yapılan\s*Ameliyat\s*:?\s*([\s\S]{3,300}?)\s*(?:Başlama|Ameliyat\s*Tarihi|Cerrah|Asistan|Anestezi)/i);
    const yapilan = ya ? ya[1].replace(/\s+/g, ' ').replace(/^\d{5,}\s*/, '').trim() : '';
    const yas = (t.match(/Yaşı\s*:?\s*(\d{1,3})\b/i) || [])[1];
    const cm = t.match(/Cinsiyeti\s*:?\s*(Erkek|Kadın|E|K)\b/i);
    const k = trKucuk(`${yapilan}\n${t}`), ky = trKucuk(yapilan);
    const DEB = /debrid|nekrozektomi|fasi?y?otomi|fournier|nekrotik doku|nekroz|insizyon|drenaj|apse/;
    const KAPAMA = /kapama|kapatil|kapatma|kapaniş|devamlilik|restorasyon/;
    const kolostomi = /kolostomi|sigmoidostomi|transversostomi|hartmann/.test(ky) ? !KAPAMA.test(ky) : /(kolostomi|sigmoidostomi|transversostomi)\s*(açildi|yapildi|oluşturuldu|ağzi)|loop kolostomi|uç kolostomi/.test(k) && !KAPAMA.test(k);
    const ileostomi = /ileostomi/.test(ky) ? !KAPAMA.test(ky) : /ileostomi\s*(açildi|yapildi|oluşturuldu)/.test(k);
    return { tarih, baslama, yapilan, yas: yas ? +yas : null, cins: cm ? (/^k/i.test(cm[1]) ? 'Kadın' : 'Erkek') : '', debridman: DEB.test(ky || k), kolostomi, ileostomi, fmk: /flexi-?seal|fekal yönetim|fekal kateter|rektal tüp|rektal kateter/.test(k) };
  }
  // Fizik muayenedeki vital bulgular (zaman noktası kullanıcıca doğrulanmalı)
  function fgVitalCoz(metin) {
    const t = fgTek(metin).toLocaleLowerCase('tr'), o = {};
    const al = (re, f, alt, ust) => { const m = t.match(re); if (!m) return null; const v = f(m); return v != null && v >= alt && v <= ust ? v : null; };
    o.ates = al(/(?:ateş|vücut ısısı|(?:^|\s)ısı)\s*:?\s*(3[3-9](?:[.,]\d)?|4[0-2](?:[.,]\d)?)/, m => num(m[1]), 33, 43);
    o.nabiz = al(/(?:nabız|\bnb\b|\bnab\b|kalp hızı|\bkta\b|\bhr\b)\s*:?\s*(\d{2,3})/, m => +m[1], 20, 250);
    const kb = t.match(/(?:\bta\b|\bkb\b|tansiyon|arter(?:iyel)? basınç\S*|kan basıncı)\s*:?\s*(\d{2,3})\s*\/\s*(\d{2,3})/);
    if (kb && +kb[1] >= 40 && +kb[1] <= 260 && +kb[2] >= 20 && +kb[2] < +kb[1]) { o.skb = +kb[1]; o.oab = Math.round((+kb[1] + 2 * +kb[2]) / 3); }
    o.ss = al(/(?:solunum sayısı|solunum hızı|\bss\b|\brr\b)\s*:?\s*(\d{1,2})/, m => +m[1], 4, 70);
    o.gks = al(/(?:\bgks\b|\bgcs\b|glasgow(?:\s*koma\s*skoru)?)\s*:?\s*(\d{1,2})/, m => +m[1], 3, 15);
    return o;
  }
  function fgBoyKilo(metin) {
    const m = fgTek(metin).match(/By\s*\/\s*Kl\s*\/\s*VK[İI]\s*:?\s*(\d{2,3})\s*-\s*(\d{2,3}(?:[.,]\d+)?)/i);
    if (!m) return {};
    const boy = +m[1], kilo = num(m[2]);
    return { boy: boy >= 100 && boy <= 230 ? boy : null, kilo: kilo >= 25 && kilo <= 300 ? kilo : null };
  }
  function fgEkHastalik(metin) {
    const ham = fgTek(metin), t = ham.toLocaleLowerCase('tr'), out = new Set();
    const kodlar = [...ham.matchAll(/\b([A-Z]\d{2}(?:\.\d{1,2})?)/g)].map(m => m[1]);
    for (const [ad, re, icd] of FG_EK) {
      if (kodlar.some(k => icd.test(k))) { out.add(ad); continue; }
      const g = new RegExp(re.source, 'g'); let m;
      // olumsuzlama aynı yan cümlede aranır: "DM yok", "KOAH (-)", "kronik böbrek yetmezliği saptanmadı"
      while ((m = g.exec(t))) { if (!FG_OLUMSUZ.test(t.slice(m.index + m[0].length, m.index + m[0].length + 45).split(/[.,;:\n]/)[0])) { out.add(ad); break; } }
    }
    if (out.has('DM (organ hasarlı)')) out.delete('DM (komplikasyonsuz)');
    if (out.has('Orta-ağır karaciğer hastalığı')) out.delete('Hafif karaciğer hastalığı');
    if (out.has('Metastatik solid tümör')) out.delete('Solid tümör (metastazsız)');
    return [...out];
  }
  function fgKaynakOnerisi(metin) {
    const k = trKucuk(metin), b = [];
    if (/perianal|perirektal|anorektal|iskiorektal|rektum|rektal|anal apse|anal fistül|hemoroid|pilonidal/.test(k)) b.push('Anorektal');
    if (/üretra|uretra|skrotal|skrotum|testis|epididim|prostat|sonda|üriner|penil|penis|vulva|bartholin/.test(k)) b.push('Ürogenital');
    if (/fronkül|deri enfeks|deri apse|selülit|travma|yanik|basi yarasi|dekübit|enjeksiyon/.test(k)) b.push('Deri');
    return b;
  }
  // Laboratuvar: alan → [ad deseni, izinli gruplar]
  const FG_LAB = [
    ['na', /^(sodyum|na\+?)$/, ['Biyokimya']], ['k', /^(potasyum|k\+?)$/, ['Biyokimya']], ['kre', /^kreatinin$/, ['Biyokimya']],
    ['hco3', /^(bikarbonat|hco3-?|total co2|std\.? ?hco3|hco3\s*std|shco3)$/, ['Biyokimya', 'Kan gazı']],
    ['hct', /^(hematokrit|hct)$/, ['Hemogram']], ['wbc', /^(lökosit|lokosit|wbc)$/, ['Hemogram']], ['hb', /^(hemoglobin|hgb|hb)$/, ['Hemogram']],
    ['neu', /^(nötrofil|notrofil|neu|neut)\s*(#|sayısı|abs\.?)$|^(neu|neut)#$/, ['Hemogram']], ['lym', /^(lenfosit|lym|lymph)\s*(#|sayısı|abs\.?)$|^(lym|lymph)#$/, ['Hemogram']],
    ['lymp', /^(lenfosit|lym|lymph)\s*(%|yüzdesi)$|^(lym|lymph)%$/, ['Hemogram']], ['plt', /^(trombosit|plt)$/, ['Hemogram']],
    ['alb', /^alb[uü]min$/, ['Biyokimya']], ['kol', /^(total kolesterol|kolesterol|kolesterol,? total|kolesterol \(total\))$/, ['Biyokimya']],
    ['tbil', /^(total bilirubin|bilirubin,? total|bilirubin \(total\)|t\.? ?bil|tbil)$/, ['Biyokimya', 'Kan gazı']],
    ['laktat', /^(laktat|lac|clac|laktik asit)/, ['Kan gazı', 'Biyokimya']],
  ];
  function fgLabDonustur(alan, v, birim) {
    const b = String(birim || '');
    if (['wbc', 'neu', 'lym'].includes(alan) && v >= 300) return v / 1000;
    if (alan === 'plt' && v >= 5000) return v / 1000;
    if (alan === 'kre' && /mol/i.test(b)) return v / 88.4;
    if (alan === 'alb' && (v > 10 || /g\/l/i.test(b) && !/dl/i.test(b))) return v / 10;
    if (alan === 'hct' && v < 1) return v * 100;
    if (alan === 'hb' && v > 30) return v / 10;
    if (alan === 'kol' && /mol/i.test(b)) return v * 38.67;
    if (alan === 'tbil' && /mol/i.test(b)) return v / 17.1;
    return v;
  }
  // raporlar: raporOku çıktıları. Her alan için penceredeki ilk (en erken numune) değer; HCO3'te önce serum.
  function fgLabSec(raporlar, bas, son, kolSon) {
    const aday = {};
    for (const r of raporlar) {
      if (!r.testler || !r.zaman) continue;
      for (const t of r.testler) {
        if (t.v == null) continue;
        const g = testGrubu(t, r);
        for (const [alan, re, gruplar] of FG_LAB) {
          if (!gruplar.includes(g) || !adAdaylari(t.ad).some(a => re.test(adKucuk(a)))) continue;
          const ust = alan === 'kol' ? kolSon : son;
          if (r.zaman < bas || r.zaman > ust) continue;
          const v = fgLabDonustur(alan, t.v, t.birim), sira = gruplar.indexOf(g);
          const o = aday[alan];
          if (!o || sira < o.sira || (sira === o.sira && r.zaman < o.t)) aday[alan] = { v: Math.round(v * 100) / 100, t: r.zaman, sira, kaynak: `${r.baslik || r.tur} ${new Date(r.zaman).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` };
          break;
        }
      }
    }
    return aday;
  }
  const FG_LAB_KART = k => !/M[İI]KRO|KÜLTÜR|KULTUR|KAN BANK|PATOLOJ|SEROLOJ/i.test(`${k.tur} ${k.baslik}`) && (/LAB_SONUC|LAB/i.test(k.sablon || k.belge || '') || LAB_BENZERI.test(`${k.tur} ${k.baslik}`));
  const FG_RAD_KART = k => /TOMOGRAF|\bBT\b|MR RAPOR|MANYET|REZONANS|TOMRAP|EMRRAP/i.test(`${k.tur} ${k.baslik} ${k.belge || ''}`) && !k.pacs;
  const fgGunEkle = (d, g) => { const x = new Date(d); x.setDate(x.getDate() + g); return x; };
  const fgGunFark = (a, b) => Math.round((new Date(a.getFullYear(), a.getMonth(), a.getDate()) - new Date(b.getFullYear(), b.getMonth(), b.getDate())) / 864e5);
  const fgTarihStr = d => d ? d.toLocaleDateString('tr-TR') : '';

  // Okunan raporlardan satır değerleri. Girdi: { indeks, epikriz (fgEpikrizCoz), ameliyatlar [fgAmeliyatCoz + {metin}], lab [raporOku], gozlem (metin), radKartlari, radlar [{tarih, sonuc}] }
  function fgDegerler(g) {
    const d = {}, not = [], bos = [];
    const ep = g.epikriz;
    const indeks = g.indeks;
    const yatis = ep?.yatis || null;
    // Ameliyatlar: indeks yatıştakiler, tarihe göre
    const am = (g.ameliyatlar || []).filter(a => a.tarih).sort((a, b) => (a.baslama || a.tarih) - (b.baslama || b.tarih));
    const deb = am.filter(a => a.debridman);
    const ilk = deb[0] || null;
    const ilkGun = ilk ? ilk.tarih : indeks;
    if (ilk && indeks && fgGunFark(ilk.tarih, indeks) !== 0) not.push(`İlk debridman notu ${fgTarihStr(ilk.tarih)}, tablodaki indeks tarihi ${fgTarihStr(indeks)}; kontrol edin`);
    // Hasta ve sonuç
    if (ep) {
      const yas = fgYas(ep.dogum, yatis || indeks); if (yas != null) d.yas = yas;
      if (ep.cins) d.cins = ep.cins;
      const o = fgCikisOlum(ep.cikisSekli); if (o) d.olum = o; else bos.push(`Hastane içi ölüm: çıkış şekli "${ep.cikisSekli || 'okunamadı'}"`);
      if (yatis && ep.cikis && ep.cikis >= yatis) d.yatisGun = fgGunFark(ep.cikis, yatis);
      if (o && ilkGun && ep.cikis) {
        const g30 = fgGunFark(ep.cikis, ilkGun);
        if (o === 'Evet') d.olum30 = g30 <= 30 ? 'Evet' : 'Hayır';
        else if (g30 >= 30) d.olum30 = 'Hayır';
        else bos.push('30 günde ölüm: taburculuk 30. günden önce, sonrası bilinmiyor');
      }
      const s = trKucuk(`${ep.seyir}\n${ep.oyku}`);
      if (/yoğun bakim|reanimasyon|(?:^|[\s(])yb[üu](?=[\s.,;:)'’]|$)/.test(s)) { d.ybu = 'Evet'; bos.push('YBÜ süresi: epikrizden gün sayısı okunmadı'); }
      if (/(diş merkez|başka merkez|başka bir merkez|devlet hastanesi|eğitim ve araştirma|özel hastane|dişarida)[^.]{0,120}(debrid|opere|ameliyat)|(debrid|opere|ameliyat)[^.]{0,80}(sevk|yönlendiril)/.test(trKucuk(ep.oyku))) d.sevk = 'Evet';
      if (/akut böbrek|\baby\b|\baki\b|\bn17/.test(trKucuk(`${ep.tani}\n${ep.seyir}`))) d.aby = 'Evet';
      const v = fgVitalCoz(ep.fizik);
      const vk = Object.keys(v).filter(k => v[k] != null);
      vk.forEach(k => { d[k] = v[k]; });
      const etiket = k => Object.keys(FG_ALAN).find(b => FG_ALAN[b] === k) || k;
      if (vk.length) not.push(`Vital bulgular (${vk.map(etiket).join(', ')}) epikriz fizik muayenesinden; ilk 24 saat / debridman öncesi olduğunu doğrulayın`);
      const ek = fgEkHastalik(`${ep.oyku}\n${ep.tani}`);
      ek.forEach(e => { d['eh:' + e] = 'Evet'; });
      not.push(ek.length ? `Ek hastalık önerisi: ${ek.join(', ')}. Epikrizi okuyunca "Ek hastalıklara bakıldı"ya Evet yazın` : 'Ek hastalık bulunamadı; epikrizi okuyup "Ek hastalıklara bakıldı"yı siz doldurun');
    } else bos.push('İndeks yatışın epikrizi bulunamadı: yaş, cinsiyet, ölüm, yatış süresi ve ek hastalıklar boş');
    // Yaş/cinsiyet epikrizde yoksa ameliyat notundan
    const a0 = am[0];
    if (d.yas == null && a0?.yas != null) d.yas = a0.yas;
    if (!d.cins && a0?.cins) d.cins = a0.cins;
    // Ameliyat notları
    if (am.length) {
      // Aynı seansın birden çok notu (ör. debridman + kolostomi, iki cerrahın notu) tek seans sayılır: 3 saatten yakın başlama ya da saatsiz aynı gün
      const seans = [];
      for (const a of deb) { const t = (a.baslama || a.tarih).getTime(); const s0 = seans.find(x => (a.baslama && x.baslama ? Math.abs(x.t - t) < 3 * 36e5 : fgGunFark(x.tarih, a.tarih) === 0)); if (!s0) seans.push({ t, baslama: !!a.baslama, tarih: a.tarih }); }
      d.debSay = seans.length;
      if (seans.length < deb.length) not.push(`Debridman sayısı: ${deb.length} ameliyat notu ${seans.length} seans sayıldı (yakın saatli notlar birleştirildi); doğrulayın`);
      if (!deb.length) bos.push('Debridman sayısı: ameliyat notlarında debridman sözcüğü bulunamadı');
      const kol = am.find(a => a.kolostomi), ile = am.find(a => a.ileostomi), fmk = am.find(a => a.fmk) || (ep && /flexi-?seal|fekal yönetim|fekal kateter|rektal tüp/.test(trKucuk(ep.seyir)));
      if (kol) { d.div = 'Kolostomi'; if (ilkGun) d.divGun = Math.max(0, fgGunFark(kol.tarih, ilkGun)); }
      else if (ile) bos.push(`Fekal diversiyon: ${fgTarihStr(ile.tarih)} notunda ileostomi var, listede karşılığı yok`);
      else if (fmk) { d.div = 'Fekal yönetim kateteri'; bos.push('Diversiyon günü: kateterin takıldığı gün notlardan okunamadı'); }
      else if (ep && !/kolostomi|ileostomi|stoma/.test(trKucuk(`${ep.seyir}\n${ep.tani}`))) { d.div = 'Yok'; not.push('Fekal diversiyon "Yok": ameliyat notlarında ve epikrizde stoma/kateter geçmiyor; doğrulayın'); }
      else bos.push('Fekal diversiyon: epikrizde stoma geçiyor ama ameliyat notunda bulunamadı');
    } else bos.push('İndeks yatışa ait ameliyat notu bulunamadı');
    // Radyoloji
    if (g.radKartlari) {
      if (!g.radKartlari.length) { d.radyo = 'Görüntüleme yok'; not.push('Radyoloji: yatış ile ilk debridman arasında BT/MR raporu bulunamadı ("Görüntüleme yok" yazıldı), doğrulayın'); }
      else bos.push(`Radyolojik yayılım: ${g.radKartlari.length} BT/MR raporu var, sonucu notta; KFGSI'yı siz verin`);
    }
    // Boy/kilo
    const bk = fgBoyKilo(g.gozlem || '');
    if (bk.boy) d.boy = bk.boy; if (bk.kilo) d.kilo = bk.kilo;
    // Laboratuvar
    if (g.lab) {
      // Başlangıç: yatış günü ya da (acilde, yatıştan önce opere edilenlerde) ilk debridmandan bir gün öncesi, hangisi erkense.
      // Bitiş: ilk debridmanın başlama saati; saat yoksa o günün sonu.
      const ilkGun0 = new Date(ilkGun || indeks); ilkGun0.setHours(0, 0, 0, 0);
      const gun0 = new Date(Math.min(yatis ? new Date(yatis).setHours(0, 0, 0, 0) : Infinity, fgGunEkle(ilkGun0, -1).getTime()));
      let son = ilk?.baslama ? new Date(ilk.baslama) : new Date(ilkGun0.getTime() + 864e5 - 1);
      if (son - gun0 > 3 * 864e5) son = new Date(gun0.getTime() + 3 * 864e5 - 1);
      const kolSon = new Date(Math.max(son.getTime(), gun0.getTime() + 4 * 864e5 - 1));
      const lab = fgLabSec(g.lab, gun0.getTime(), son.getTime(), kolSon.getTime());
      for (const [k, o] of Object.entries(lab)) d[k] = o.v;
      g._labKaynak = lab;
      if (Object.keys(lab).length) not.push(`Lab penceresi ${gun0.toLocaleDateString('tr-TR')} 00:00 – ${son.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${ilk?.baslama ? ' (ilk debridmanın başlama saati)' : ' (ilk debridmanın saati okunamadı, gün sonu alındı)'}; her test için pencerenin ilk değeri`);
      const eksikLab = ['na', 'k', 'kre', 'hco3', 'hct', 'wbc'].filter(k => d[k] == null);
      if (eksikLab.length) bos.push(`Lab (1. öncelik) bulunamadı: ${eksikLab.map(k => Object.keys(FG_ALAN).find(b => FG_ALAN[b] === k)).join(', ')}`);
    }
    bos.push('Okunmayan alanlar (rapor düzeninde yok, elle): başvuru–debridman saati, YBÜ süresi, vazopressör, mekanik ventilasyon, idrar, PaO₂/FiO₂, klinik yayılım (UFGSI), kaynak');
    if (!d.ates || !d.nabiz || !d.ss) bos.push('Vital bulgular: gözlem kağıdında yazı olarak değer yok (çizelge), epikrizde de bulunamadı');
    return { d, not, bos };
  }

  /* ---- portaldan okuma ---- */
  async function fgHastaBul(dosya) {
    const r = await fetch('/api/hasta_ara', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ adi: '', soyadi: '', ana_adi: '', baba_adi: '', kimlik_no: '', dosya_no: dosya, telefon: '' }) });
    if (r.status === 401 || r.status === 403 || (r.redirected && /login|giris|oturum|auth/i.test(r.url))) throw oturumHatasi();
    if (!r.ok) throw new Error(`hasta arama HTTP ${r.status}`);
    let j; try { j = await r.json(); } catch (e) { throw oturumHatasi(); }
    const l = (j.hastalar || []).filter(h => String(h.hkno || '').toUpperCase() === dosya.toUpperCase());
    if (l.length !== 1) throw new Error(l.length ? 'dosya numarasıyla birden çok hasta' : 'dosya numarasıyla hasta bulunamadı');
    return { anahtar: l[0].encrypted_hkno, ad: `${l[0].adi || ''} ${l[0].soyadi || ''}`.trim() };
  }
  async function fgMetinOku(k) { const r = await raporOku(k, true); await sleep(BEKLEME_MS); return r; }
  async function fgHastaOku(h, log) {
    const hasta = await fgHastaBul(h.dosya);
    const kartlar = kartlariBul(new DOMParser().parseFromString(await getText(`/doktor_rapor_goruntule_modal/${hasta.anahtar}`), 'text/html'));
    const prot = h.protokol.toUpperCase();
    const protMu = k => String(k.belge || '').toUpperCase().includes(prot);
    const indeks = h.indeks;
    const yakin = (k, once, sonra) => k.tarih && indeks && k.tarih >= fgGunEkle(indeks, -once) && k.tarih <= fgGunEkle(indeks, sonra);
    const okumaHata = [];
    const guvenli = async (k, ne) => { try { return await fgMetinOku(k); } catch (e) { if (e.sorun === 'oturum') throw e; okumaHata.push(`${ne} ${k.tarih ? fgTarihStr(k.tarih) : ''} okunamadı (${e.message})`); return null; } };
    // Epikriz: önce anahtarında protokol olan; yoksa indeks tarihine yakın epikrizlerden metninde protokol geçen
    const epKart = kartlar.filter(k => /EP[İI]KR[İI]Z/i.test(`${k.tur} ${k.baslik}`));
    let epikriz = null, epMetin = '';
    const epAday = epKart.filter(protMu).length ? epKart.filter(protMu) : epKart.filter(k => yakin(k, 10, 200));
    for (const k of epAday) { const r = await guvenli(k, 'Epikriz'); const m = r?.metin || ''; if (m && (protMu(k) || m.toUpperCase().includes(prot))) { epMetin = m; epikriz = fgEpikrizCoz(m); break; } }
    const yatis = epikriz?.yatis || fgGunEkle(indeks, -1), cikis = epikriz?.cikis || fgGunEkle(indeks, 90);
    log(`${h.no}: epikriz ${epikriz ? 'bulundu' : 'bulunamadı'}`);
    // Ameliyat notları
    const amKart = kartlar.filter(k => ameliyatNotuMu(k.tur, k.baslik));
    const amSec = amKart.filter(protMu).length ? amKart.filter(protMu) : amKart.filter(k => k.tarih && k.tarih >= fgGunEkle(yatis, -1) && k.tarih <= fgGunEkle(cikis, 1));
    const ameliyatlar = [];
    for (const k of amSec) { const r = await guvenli(k, 'Ameliyat notu'); if (r) { const a = fgAmeliyatCoz(r.metin || ''); if (!a.tarih && k.tarih) a.tarih = k.tarih; ameliyatlar.push({ ...a, metin: anonimMetin(r.metin || '', hasta.ad) }); } }
    log(`${h.no}: ${ameliyatlar.length} ameliyat notu`);
    const ilkDeb = ameliyatlar.filter(a => a.debridman && a.tarih).sort((a, b) => a.tarih - b.tarih)[0];
    const ilkGun = ilkDeb?.tarih || indeks || yatis;
    // Laboratuvar: yatıştan ilk debridmana (kolesterol için +3 gün) kadar
    const labBas = fgGunEkle(new Date(Math.min(yatis, ilkGun)), -2);
    // Protokole göre süzülmez: acilde (yatıştan önce, başka protokolle) alınan ilk kan çoğu zaman debridman öncesi tek değerdir
    const labKart = kartlar.filter(FG_LAB_KART).filter(k => k.tarih && k.tarih >= labBas && k.tarih <= fgGunEkle(labBas, 6));
    const lab = [];
    for (const k of labKart) { const r = await guvenli(k, 'Lab'); if (r) lab.push(r); }
    log(`${h.no}: ${lab.length} laboratuvar raporu`);
    // Gözlem kağıdı (boy/kilo)
    const gzKart = kartlar.filter(k => /G[ÖO]ZLEM KA[ĞG]IDI/i.test(`${k.tur} ${k.baslik}`)).filter(k => protMu(k) || (k.tarih && k.tarih >= fgGunEkle(yatis, -1) && k.tarih <= fgGunEkle(ilkGun, 1))).sort((a, b) => (a.tarih || 0) - (b.tarih || 0));
    let gozlem = '';
    for (const k of gzKart.slice(0, 2)) { const r = await guvenli(k, 'Gözlem kağıdı'); if (r?.metin && fgBoyKilo(r.metin).boy) { gozlem = r.metin; break; } gozlem = gozlem || r?.metin || ''; }
    // BT/MR: yatıştan bir gün önce ile ilk debridman günü arası
    const radKartlari = kartlar.filter(FG_RAD_KART).filter(k => k.tarih && k.tarih >= fgGunEkle(yatis, -1) && k.tarih <= ilkGun);
    const radlar = [];
    for (const k of radKartlari.slice(0, 3)) { const r = await guvenli(k, 'BT/MR'); if (r) radlar.push(`${fgTarihStr(k.tarih)} ${k.baslik}: ${radSonuc(r.metin || '').sonuc || '(sonuç bölümü bulunamadı)'}`); }
    const g = { indeks, epikriz, ameliyatlar, lab, gozlem, radKartlari, radlar };
    const sonuc = fgDegerler(g);
    sonuc.bos.push(...okumaHata);
    // Not sayfası için kısa metinler (ad soyad ve kimlik satırları çıkarılmış)
    sonuc.metin = {
      oyku: epikriz ? anonimMetin(epikriz.oyku, hasta.ad).slice(0, 700) : '',
      ameliyat: ameliyatlar.map(a => `${fgTarihStr(a.tarih)} ${a.yapilan}`).join(' · '),
      ilkNot: ilkDeb ? ilkDeb.metin.slice(0, 900) : '',
      rad: radlar.join(' | ').slice(0, 900),
      kaynak: fgKaynakOnerisi(`${epikriz?.oyku || ''}\n${epikriz?.tani || ''}\n${ilkDeb?.metin || ''}`),
      labKaynak: Object.entries(g._labKaynak || {}).map(([k, o]) => `${Object.keys(FG_ALAN).find(b => FG_ALAN[b] === k) || k}: ${o.kaynak}`).join('; '),
    };
    return sonuc;
  }

  /* ---- ekran ---- */
  const FG = { dosyalar: null, tablo: null, ad: '', calisiyor: false, dur: false, sonuc: new Map(), log: [] };
  function fournierPenceresi(v) {
    const t = FG.tablo;
    const hs = t ? t.hastalar : [];
    const islenecek = hs.filter(h => h.karar !== 'Dışla');
    const biten = [...FG.sonuc.values()].filter(s => !s.hata).length, hatali = [...FG.sonuc.values()].filter(s => s.hata).length;
    v.innerHTML = `<h1>Araştırma tablosu doldur (Fournier)</h1><p class="sub">Veri toplama Excel'inizi seçin. Her satırın dosya ve indeks protokol numarasıyla Farabi'deki epikriz, ameliyat notları, laboratuvar ve gözlem kağıdı okunur; yalnız <b>boş</b> hücreler doldurulur ve doldurulmuş kopya İndirilenler klasörüne kaydedilir.</p>
      <div class="sorun" style="margin-bottom:14px"><div><b>Dosya bu bilgisayarda açılır, hiçbir yere gönderilmez.</b><ul>
        <li>Okunamayan ya da emin olunamayan değer boş bırakılır, nedeni yeni "${FG_NOT_SAYFA}" sayfasında yazar. Hiçbir değer tahmin edilmez.</li>
        <li>Ek hastalıklar, vital bulgular ve "Yok" yazılan alanlar öneridir: epikrizi okuyarak doğrulayın.</li>
        <li>Dosyayı buluta eşitlenen klasöre koymayın, e-postayla göndermeyin.</li></ul></div></div>
      <div class="card"><h2>1. Excel dosyası</h2><div style="padding:10px 14px">
        <input type="file" id="ht-fg-dosya" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
        <p class="mu" id="ht-fg-bilgi" style="margin:8px 0 0">${t ? `${esc(FG.ad)} · ${hs.length} hasta satırı · ${hs.length - islenecek.length} "Dışla" atlanacak` : 'Henüz dosya seçilmedi.'}</p></div></div>
      ${t ? `<div class="card"><h2>2. Farabi'den oku</h2><div style="padding:10px 14px">
        <label class="row" style="padding:3px 0">Satırlar: <select id="ht-fg-kapsam"><option value="hepsi">"Dışla" dışındaki tüm hastalar (${islenecek.length})</option><option value="dahil">yalnız "Dahil" yazılanlar (${hs.filter(h => h.karar === 'Dahil').length})</option><option value="ilk5">ilk 5 hasta (deneme)</option></select></label>
        <p class="row" style="margin-top:8px"><button class="btn p" id="ht-fg-basla" ${FG.calisiyor ? 'disabled' : ''}>Okumayı başlat</button><button class="btn" id="ht-fg-dur" ${FG.calisiyor ? '' : 'disabled'}>Durdur</button>
        <span class="mu">${FG.calisiyor ? 'Okunuyor… ' : ''}${biten} hasta okundu${hatali ? `, ${hatali} hastada sorun` : ''}. Hasta başına 20–60 sn sürebilir.</span></p>
        <pre class="mu" id="ht-fg-log" style="max-height:180px;overflow:auto;white-space:pre-wrap;font-size:12px;margin:6px 0 0">${esc(FG.log.slice(-40).join('\n'))}</pre></div></div>
      <div class="card"><h2>3. Doldurulmuş Excel</h2><div style="padding:10px 14px"><p class="row"><button class="btn p" id="ht-fg-indir" ${biten && !FG.calisiyor ? '' : 'disabled'}>Doldurulmuş kopyayı indir</button><span class="mu" id="ht-fg-msg"></span></p></div></div>` : ''}`;
    v.querySelector('#ht-fg-dosya').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        if (typeof DecompressionStream === 'undefined') throw new Error('Bu tarayıcı Excel dosyasını açamıyor (Chrome ya da Edge kullanın)');
        FG.dosyalar = await fgZipAc(await f.arrayBuffer()); FG.tablo = fgTabloOku(FG.dosyalar); FG.ad = f.name; FG.sonuc = new Map(); FG.log = [];
      } catch (err) { FG.tablo = null; v.querySelector('#ht-fg-bilgi').textContent = 'Dosya açılamadı: ' + err.message; return; }
      fournierPenceresi(v);
    };
    if (!t) return;
    v.querySelector('#ht-fg-dur').onclick = () => { FG.dur = true; };
    v.querySelector('#ht-fg-basla').onclick = async () => {
      const kapsam = v.querySelector('#ht-fg-kapsam').value;
      let liste = kapsam === 'dahil' ? hs.filter(h => h.karar === 'Dahil') : islenecek;
      if (kapsam === 'ilk5') liste = liste.slice(0, 5);
      FG.calisiyor = true; FG.dur = false; fournierPenceresi(v);
      const log = m => { FG.log.push(m); const p = app && app.querySelector('#ht-fg-log'); if (p) { p.textContent = FG.log.slice(-40).join('\n'); p.scrollTop = p.scrollHeight; } };
      for (const h of liste) {
        if (FG.dur || !app) break;
        if (FG.sonuc.has(h.satir) && !FG.sonuc.get(h.satir).hata) continue;
        if (!h.dosya || !h.protokol) { FG.sonuc.set(h.satir, { hata: 'dosya ya da protokol numarası yok' }); continue; }
        try { FG.sonuc.set(h.satir, await fgHastaOku(h, log)); log(`${h.no}: tamam`); }
        catch (e) { FG.sonuc.set(h.satir, { hata: e.message }); log(`${h.no}: ${e.message}`); if (e.sorun === 'oturum') { log('Portal oturumu kapanmış: giriş yapıp yeniden başlatın.'); break; } }
      }
      FG.calisiyor = false; if (app && S.gorunum === 'fournier') fournierPenceresi(app.querySelector('#ht-view'));
    };
    v.querySelector('#ht-fg-indir').onclick = () => {
      try {
        const blob = fgDoldur(FG.dosyalar, FG.sonuc);
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href = url; a.download = FG.ad.replace(/\.xlsx$/i, '') + ' (betikle dolduruldu).xlsx';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
        v.querySelector('#ht-fg-msg').textContent = 'İndirilenler klasörüne kaydedildi.';
      } catch (err) { v.querySelector('#ht-fg-msg').textContent = 'Dosya oluşturulamadı: ' + err.message; }
    };
  }
  // Sonuçları tablonun yeni bir kopyasına yazar (özgün dosya değişmez)
  function fgDoldur(dosyalar, sonuclar) {
    const tablo = fgTabloOku(dosyalar);
    const notlar = [['Satır', 'Çalışma no', 'Durum', 'Yazılan sütunlar', 'Dolu olduğu için yazılmayan', 'Boş kalan / sorun', 'Doğrulanacaklar', 'Kaynak önerisi', 'Ameliyatlar', 'İlk debridman notu (ad ve kimlik satırları çıkarıldı)', 'Epikriz öykü', 'BT/MR sonucu', 'Lab kaynağı']];
    for (const h of tablo.hastalar) {
      const s = sonuclar.get(h.satir); if (!s) continue;
      if (s.hata) { notlar.push([h.satir, h.no, 'okunamadı: ' + s.hata]); continue; }
      const yazilan = [], dolu = [];
      for (const [k, v] of Object.entries(s.d)) {
        const sn = tablo.sutun[k]; if (!sn) continue;
        if (fgHucreYaz(tablo, h.satir, sn, v)) yazilan.push(fgSutunHarf(sn)); else dolu.push(fgSutunHarf(sn));
      }
      notlar.push([h.satir, h.no, 'okundu', yazilan.join(' '), dolu.join(' '), { v: s.bos.join('\n'), s: 5 }, { v: s.not.join('\n'), s: 5 }, s.metin.kaynak.join(' / '), { v: s.metin.ameliyat, s: 5 }, { v: s.metin.ilkNot, s: 5 }, { v: s.metin.oyku, s: 5 }, { v: s.metin.rad, s: 5 }, { v: s.metin.labKaynak, s: 5 }]);
    }
    return fgKitapYaz(dosyalar, tablo, notlar);
  }

  // Testler için (testler/fourniertest.js): yalnız veri içermeyen saf işlevler sayfaya açılır
  if (window.__htFgTest && typeof window.__htFgTest === 'object') Object.assign(window.__htFgTest, { fgEpikrizCoz, fgAmeliyatCoz, fgVitalCoz, fgBoyKilo, fgEkHastalik, fgKaynakOnerisi, fgLabSec, fgDegerler, fgCikisOlum, fgYas, fgZipAc, fgTabloOku, fgDoldur, fgHastaOku, raporOku, kartlariBul });

  /* =================== güncelleme =================== */
  /* =================== sekmeler arası kilit =================== */
  // Hasta listesi birden çok sekmede açıkken yalnızca bir sekme güncelleme yapar. Kilit depoda tutulur;
  // sahibi her hastada tazeler. 3 dakika tazelenmeyen kilit (sekme kapanmış/çökmüş) geçersiz sayılır.
  const SEKME = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const KILIT_MS = 3 * 60000;
  const kilitSahibi = () => { const k = gmGet(K.kilit, null); return k && k.id !== SEKME && Date.now() - (k.t || 0) < KILIT_MS ? k : null; };
  async function kilitAl() {
    if (kilitSahibi()) return false;
    gmSet(K.kilit, { id: SEKME, t: Date.now() });
    await sleep(250 + Math.random() * 250);   // aynı anda başlayan iki sekmeden yalnızca biri kazansın
    const k = gmGet(K.kilit, null);
    return !!k && k.id === SEKME;
  }
  const kilitTazele = () => { const k = gmGet(K.kilit, null); if (!k || k.id === SEKME) gmSet(K.kilit, { id: SEKME, t: Date.now() }); };
  const kilitBirak = () => { const k = gmGet(K.kilit, null); if (k && k.id === SEKME) gmDel(K.kilit); };
  window.addEventListener('pagehide', kilitBirak);
  async function guncelle(sessiz) {
    if (S.calisiyor) return;
    if (!listeSayfasiMi()) { if (/dr_hasta_listesi/.test(location.pathname)) { sorunlar = {}; sorunEkle('liste'); sorunKaydet(0); if (app) ciz(); } return; }
    const liste = listedekiHastalar();
    sorunlar = {};
    taburcuKontrol(liste);
    const takip = takipListesi();
    const secili = liste.filter(h => takip.has(h.id));
    if (!secili.length) {
      await gelenKonsGuncelle(m => S.log.push(m)); konsBildir(sessiz); fabGuncelle();
      if (!sessiz) { S.gorunum = 'sec'; ciz(); } return;
    }
    S.calisiyor = true; if (app) cizDurum();
    if (!(await kilitAl())) {
      S.calisiyor = false;
      S.log = [`${new Date().toLocaleString('tr-TR')} · başka bir sekme şu anda güncelliyor; bu sekme beklemede. Bitince sonuçlar burada da görünür.`];
      if (app) ciz();
      return;
    }
    const onceKritik = new Set(gmGet(K.bildirilen, []));
    S.log = [`${new Date().toLocaleString('tr-TR')} · ${secili.length} hasta`];
    let i = 0, toplam = 0;
    try {
      S.ilerleme = 'Gelen konsültasyonlar okunuyor'; if (app) cizDurum();
      await gelenKonsGuncelle(m => S.log.push(m));
      for (const h of secili) {
        i++; S.ilerleme = `${i}/${secili.length} hasta okunuyor`; S.oran = (i - 1) / secili.length; if (app) cizDurum();
        kilitTazele();
        try { const n = await hastaGuncelle(h, m => S.log.push(m)); toplam += n; }
        catch (e) { S.log.push(`${h.oda || '—'}: rapor listesi alınamadı (${e.message})`); if (e.sorun === 'oturum') { sorunEkle('oturum'); break; } }
        await sleep(BEKLEME_MS);
      }
      S.log.push(`Bitti · ${toplam} yeni rapor okundu`);
      sorunKaydet(secili.length);
      gmSet(K.sonGun, Date.now());
      bildirimGonder(onceKritik, sessiz);
      konsBildir(sessiz);
    } finally {
      S.calisiyor = false; kilitBirak();
      fabGuncelle();
      if (app) ciz();
    }
  }
  // Bildirim: yalnızca bir önceki kontrolde olmayan bulgular, hasta adı olmadan (oda + değer)
  function bulgular(h, duzey) {
    const { liste, seri } = uyarilar(h);
    const out = [];
    for (const a of liste) {
      if (a.lvl === 'k') out.push(`${a.et}: ${a.txt}`);
      else if (duzey !== 'kritik' && (a.lvl === 'w' || /Konsültasyon/.test(a.et))) out.push(`${a.et}: ${a.txt}`);
    }
    if (duzey === 'hepsi') for (const k of OZET_SUTUN) {
      const s = seri[k].at(-1);
      if (s && !s.onceki && s.bayrak && gunFarki(Date.now(), s.t) <= 1) out.push(`${k} ${fmt(s.v)}${s.bayrak === 'H' ? '↑' : '↓'} (${saat(s.t)})`);
    }
    return out;
  }
  function bildir(baslik, satirlar) {
    try { gmNotify({ title: baslik, text: satirlar.slice(0, 5).join('\n') + (satirlar.length > 5 ? `\n+${satirlar.length - 5} bulgu daha` : ''), timeout: 0, onclick: () => { window.focus(); if (!app) ac(); } }); return true; }
    catch (e) { return false; }
  }
  // Telefona uyarı: İÇERİKSİZ. Hasta, oda, değer yok; sadece bulgu sayısı. ntfy.sh üzerinden, gizli kanal adıyla.
  function ntfyKanal() {
    let k = gmGet(K.ntfyKanal, '');
    if (!k) { const a = new Uint8Array(12); crypto.getRandomValues(a); k = 'servis-' + [...a].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 20); gmSet(K.ntfyKanal, k); }
    return k;
  }
  function telefonaUyar(metin, oncelik) {
    if (!gmGet(K.ntfyAcik, false) || typeof GM_xmlhttpRequest !== 'function') return false;
    GM_xmlhttpRequest({ method: 'POST', url: `https://ntfy.sh/${ntfyKanal()}`, data: metin, headers: { Title: 'Servis Takip', Priority: oncelik || 'default', Tags: 'hospital' } });
    return true;
  }
  // Yeni gelen konsültasyon isteği: masaüstü bildiriminde yalnız isteyen birim (hasta adı yok); telefona yalnız sayı
  function konsBildir(sessiz) {
    if (!gmGet(K.konsIzle, true)) return;
    const yeni = yeniGelenKons();
    if (!yeni.length || !sessiz || gmGet(K.bildirimDuzey, 'onemli') === 'kritik') return;
    bildir(`Servis Takip · ${yeni.length} yeni konsültasyon isteği`, yeni.map(k => `${k.isteyen || 'Bir birim'} konsültasyon istedi`));
    telefonaUyar(`${yeni.length} yeni konsültasyon isteği. Ayrıntı için portala bakın.`);
  }
  function bildirimGonder(onceki, sessiz) {
    const duzey = gmGet(K.bildirimDuzey, 'onemli');
    const s = gmGet(K.sorun, null);
    if (sessiz && s && s.liste && s.liste.oturum) { bildir('Servis Takip · oturum kapandı', ['Portal oturumunuz kapanmış. Takip çalışmıyor; farabidoktor\'a yeniden giriş yapın.']); telefonaUyar('Portal oturumu kapandı, takip durdu.', 'high'); return; }
    const simdi = [], yeniSatir = [];
    for (const h of hastalar().filter(x => !x.taburcu)) for (const b of bulgular(h, duzey)) {
      const anahtar = `${h.id}|${b}|${gunAnahtar(Date.now())}`;
      simdi.push(anahtar);
      if (!onceki.has(anahtar)) yeniSatir.push(`Oda ${h.oda || '?'}: ${b}`);
    }
    gmSet(K.bildirilen, simdi);
    if (yeniSatir.length && sessiz) {
      bildir(`Servis Takip · ${yeniSatir.length} yeni bulgu`, yeniSatir);
      const kritikVar = yeniSatir.some(x => /Kritik:/.test(x));
      telefonaUyar(`${yeniSatir.length} yeni bulgu${kritikVar ? ', kritik değer var' : ''}. Ayrıntı için portala bakın.`, kritikVar ? 'high' : 'default');
    }
  }
  let otoZamanlayici = null;
  function otoKur() {
    clearInterval(otoZamanlayici);
    const dk = gmGet(K.oto, 0);
    if (dk > 0 && listeSayfasiMi()) { gmSet(K.sonOto, Date.now()); otoZamanlayici = setInterval(() => { gmSet(K.sonOto, Date.now()); guncelle(true); }, dk * 60000); }
  }

  function otomatikAc() {
    if (!listeSayfasiMi() || !takipListesi().size) return;
    const mod = gmGet(K.otoAc, 'gun');
    if (mod === 'kapali') return;
    const bugun = gunAnahtar(Date.now());
    if (mod === 'gun' && gmGet(K.otoAcGun, '') === bugun) return;
    gmSet(K.otoAcGun, bugun);
    S.gorunum = 'ozet'; S.secili = null;
    if (!app) ac();
    if (gmGet(K.acGunc, true) && Date.now() - gmGet(K.sonGun, 0) > 30 * 60000) guncelle(false);
  }

  eskileriSil(); otoKur(); fabGuncelle();
  // Hasta listesi kartları sayfa açıldıktan biraz sonra gelebilir; kısa bir süre bekleyip kontrol et
  let deneme = 0;
  const bekle = setInterval(() => {
    deneme++;
    if (listeSayfasiMi()) { clearInterval(bekle); otomatikAc(); }
    else if (deneme > 20) {
      clearInterval(bekle);
      if (/dr_hasta_listesi/.test(location.pathname) && takipListesi().size) { sorunlar = {}; sorunEkle('liste'); sorunKaydet(0); fabGuncelle(); }
    }
  }, 500);
})();