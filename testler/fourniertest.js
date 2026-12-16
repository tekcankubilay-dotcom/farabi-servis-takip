// Fournier araştırma tablosunu doldurma (1.8.0) testi: SAHTE portal + SENTETİK rapor PDF'leri (testler/ornek/fournier,
// gerçek hasta yok). Gerçek betik tarayıcıda çalışır, Excel seçilir, okunur, doldurulmuş kopya indirilip denetlenir.
// Kullanım: node testler/fourniertest.js farabi-servis-takip.user.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const betik = fs.readFileSync(process.argv[2] || 'farabi-servis-takip.user.js', 'utf8');
const DEPO = path.join(__dirname, '..'), ORNEK = path.join(__dirname, 'ornek', 'fournier');
const KOK = 'https://farabidoktor.ktu.edu.tr';
const jeton = belge => Buffer.from(JSON.stringify(belge)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') + '.imza';
// [tür, tarih, belge (anahtarın çözülmüş hali), pdf]
const RAPORLAR = [
  ['EPİKRİZ', '25.03.2024', 'B.30/ 2024 / 123456/SERVIS_PROGRESS.rep/X', 'epikriz.pdf'],
  ['EPİKRİZ', '05.01.2023', 'B.30/ 2023 / 111111/SERVIS_PROGRESS.rep/X', 'epikriz-eski.pdf'],
  ['AMELIYAT NOTU', '11.03.2024', '12345/AMELIYAT_NOTU.rep/XRAPOR_NO/X_PKNO/Y00000001/L0000001', 'ameliyat1.pdf'],
  ['AMELIYAT NOTU', '13.03.2024', '12346/AMELIYAT_NOTU.rep/XRAPOR_NO/X_PKNO/Y00000001/L0000001', 'ameliyat2.pdf'],
  ['AMELIYAT NOTU', '15.03.2024', '12347/AMELIYAT_NOTU.rep/XRAPOR_NO/X_PKNO/Y00000001/L0000001', 'ameliyat3.pdf'],
  ['AMELIYAT NOTU', '02.01.2023', '11111/AMELIYAT_NOTU.rep/XRAPOR_NO/X_PKNO/Y00000777/L0000001', 'ameliyat3.pdf'],
  ['BIYOKIMYA', '10.03.2024', '9000001/LAB_SONUC.rep/Y00000001', 'lab1.pdf'],
  ['BIYOKIMYA', '11.03.2024', '9000002/LAB_SONUC.rep/Y00000001', 'lab2.pdf'],
  ['BIYOKIMYA', '01.03.2024', '9000003/LAB_SONUC.rep/Y00000555', 'lab-eski.pdf'],
  ['HASTA GÖZLEM KAĞIDI', '10.03.2024', 'Y00000001/Y_ILAC_ORDER_GERCEK.rep', 'gozlem.pdf'],
];
const kartlar = RAPORLAR.map(([tur, tarih, belge], i) => `<div class="col" data-tur="${tur}" data-is-pacs="False" onclick="raporAc('/view_report/${jeton(belge)}?v=1&amp;title=${encodeURIComponent(tur)}')"><h4 class="card-title">${tur}</h4><span class="mn-mono">${tarih}</span></div>`).join('');

(async () => {
  const res = []; const ok = (ad, c, det = '') => res.push({ ad, ok: !!c, det });
  const tarayici = await chromium.launch();
  const ctx = await tarayici.newContext({ acceptDownloads: true, viewport: { width: 1300, height: 900 } });
  const page = await ctx.newPage();
  const istekler = [], disari = [];
  await page.route('**/*', r => {
    const u = new URL(r.request().url());
    // Yazı tipi (fonts.googleapis/gstatic) betiğin eskiden beri yüklediği tek dış kaynak; hasta verisi taşımaz
    if (u.origin !== KOK) { if (!/^fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) disari.push(u.href); return r.fulfill({ status: 404, body: '' }); }
    istekler.push(r.request().method() + ' ' + u.pathname);
    if (u.pathname.startsWith('/dr_hasta_listesi')) return r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body><div class="hasta-karti" data-name="SAHTE 1" data-oda="101"><span class="mn-pill">L001</span></div></body></html>' });
    if (u.pathname === '/api/hasta_ara') {
      const b = JSON.parse(r.request().postData() || '{}');
      const h = b.dosya_no === 'L0000001' ? [{ adi: 'SAHTE', soyadi: 'HASTA', hkno: 'L0000001', encrypted_hkno: 'ENC1', kimlik_no: '111', telefon: '', dogum_tarihi: '' }] : [];
      return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ status: 'success', toplam: h.length, hastalar: h }) });
    }
    if (u.pathname === '/doktor_rapor_goruntule_modal/ENC1') return r.fulfill({ contentType: 'text/html', body: `<div class="row">${kartlar}</div>` });
    if (u.pathname.startsWith('/view_report/')) {
      const i = RAPORLAR.findIndex(x => jeton(x[2]) === u.pathname.slice(13));
      return r.fulfill({ contentType: 'text/html', body: `<html><script>var u="/api/stream_pdf_proxy/P${i}.pdf?t=abc${i}";</script></html>` });
    }
    const m = u.pathname.match(/^\/api\/stream_pdf_proxy\/P(\d+)\.pdf$/);
    if (m) return r.fulfill({ contentType: 'application/pdf', body: fs.readFileSync(path.join(ORNEK, RAPORLAR[+m[1]][3])) });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.addInitScript(() => { window.__htFgTest = {}; localStorage.setItem('htk:otoAcilis', '"kapali"'); });
  await page.goto(KOK + '/dr_hasta_listesi/x');
  await page.addScriptTag({ path: path.join(DEPO, 'kutuphane', 'pdf.min.js') });
  await page.addScriptTag({ path: path.join(DEPO, 'kutuphane', 'pdf.worker.min.js') });
  await page.addScriptTag({ content: betik });

  // --- saf işlevler ---
  const s = await page.evaluate(() => {
    const T = window.__htFgTest;
    return {
      ek: T.fgEkHastalik('Öykü: Bilinen DM, HT. KOAH yok. KKY (-). Diyabetik nefropati var. Rektum kanseri nedeniyle opere. ICD: N49.2, I50.9'),
      ek2: T.fgEkHastalik('DİYABET öyküsü yok. Kronik böbrek yetmezliği saptanmadı.'),
      v: T.fgVitalCoz('Genel durum orta. Ateş: 38,6 TA: 100/60 mmHg Nabız: 118/dk SS: 24 GKS: 15'),
      v2: T.fgVitalCoz('NABIZ 96, KB 130/80, vücut ısısı 37.2'),
      bk: T.fgBoyKilo('By/Kl/VKI : 175-82,0-26,8'),
      olum: [T.fgCikisOlum('Exitus'), T.fgCikisOlum('Taburcu'), T.fgCikisOlum('ŞİFA İLE TABURCU'), T.fgCikisOlum('Diğer')],
      am: T.fgAmeliyatCoz('Yapılan Ameliyat 61234500 KOLOSTOMİ KAPAMA Başlama Tarih Saati Ameliyat Tarihi 01/05/2024 01/05/2024 09:00:00'),
      kaynak: T.fgKaynakOnerisi('Perianal apse drenajı sonrası skrotal yayılım'),
    };
  });
  ok('Ek hastalık: DM organ hasarlı (nefropati), KY (ICD I50), solid tümör; KOAH "yok" sayılmaz', s.ek.includes('DM (organ hasarlı)') && !s.ek.includes('DM (komplikasyonsuz)') && s.ek.includes('Kalp yetmezliği') && s.ek.includes('Solid tümör (metastazsız)') && !s.ek.includes('KOAH'), s.ek.join(', '));
  ok('Ek hastalık: büyük harf "DİYABET ... yok" ve "saptanmadı" olumsuz sayılır', s.ek2.length === 0, s.ek2.join(', '));
  ok('Vital: ateş 38,6, nabız 118, sistolik 100, OAB 73, SS 24, GKS 15', s.v.ates === 38.6 && s.v.nabiz === 118 && s.v.skb === 100 && s.v.oab === 73 && s.v.ss === 24 && s.v.gks === 15, JSON.stringify(s.v));
  ok('Vital: büyük harf NABIZ, KB, vücut ısısı', s.v2.nabiz === 96 && s.v2.skb === 130 && s.v2.ates === 37.2, JSON.stringify(s.v2));
  ok('Boy/kilo gözlem kağıdından', s.bk.boy === 175 && s.bk.kilo === 82, JSON.stringify(s.bk));
  ok('Çıkış şekli → ölüm', JSON.stringify(s.olum) === '["Evet","Hayır","Hayır",""]', JSON.stringify(s.olum));
  ok('Kolostomi KAPAMA ameliyatı diversiyon sayılmaz', !s.am.kolostomi && !s.am.debridman, JSON.stringify(s.am));
  ok('Kaynak önerisi iki odak görünce ikisini de söyler (kullanıcı seçer)', s.kaynak.includes('Anorektal') && s.kaynak.includes('Ürogenital'), s.kaynak.join(','));

  // --- uçtan uca: ekran → Excel seç → oku → indir ---
  await page.click('#ht-fab');
  await page.click('#ht-excel');
  await page.click('#ht-x-fg');
  await page.setInputFiles('#ht-fg-dosya', path.join(ORNEK, 'ornek-tablo.xlsx'));
  await page.waitForSelector('#ht-fg-basla');
  const bilgi = await page.textContent('#ht-fg-bilgi');
  ok('Excel açıldı: 3 hasta satırı, 1 "Dışla"', /3 hasta satırı · 1 "Dışla"/.test(bilgi), bilgi);
  await page.click('#ht-fg-basla');
  await page.waitForFunction(() => { const b = document.querySelector('#ht-fg-indir'); return b && !b.disabled; }, null, { timeout: 120000 });
  const log = await page.textContent('#ht-fg-log');
  ok('Bulunamayan dosya numarası hata olarak yazılır, okuma sürer', /FX-002: dosya numarasıyla hasta bulunamadı/.test(log) && /FX-001: tamam/.test(log), log.split('\n').slice(-6).join(' | '));
  ok('"Dışla" satırı için portala gidilmez', !istekler.some(x => /L0000003/.test(x)) && !/FX-003/.test(log));
  const [indirme] = await Promise.all([page.waitForEvent('download'), page.click('#ht-fg-indir')]);
  const cikti = path.join(require('os').tmpdir(), 'fournier-cikti.xlsx');
  await indirme.saveAs(cikti);
  ok('İndirilen ad özgün adla', /ornek-tablo \(betikle dolduruldu\)\.xlsx$/.test(indirme.suggestedFilename()), indirme.suggestedFilename());
  // Çıktıyı betiğin kendi okuyucusuyla aç ve hücreleri denetle
  const b64 = fs.readFileSync(cikti).toString('base64');
  const c = await page.evaluate(async b64 => {
    const T = window.__htFgTest; const u8 = Uint8Array.from(atob(b64), ch => ch.charCodeAt(0));
    const d = await T.fgZipAc(u8.buffer); const t = T.fgTabloOku(d);
    const hucre = (satir, ad) => { const sn = t.sutun[ad]; const c = t.satirlar.get(satir)?.hucre.get(sn); if (!c) return null; const v = c.getElementsByTagName('v')[0]?.textContent; const s = c.getElementsByTagName('t')[0]?.textContent; return c.getAttribute('t') === 'inlineStr' ? s : (v == null ? null : +v); };
    const alanlar = ['yas', 'cins', 'olum', 'sevk', 'yatisGun', 'ybu', 'olum30', 'debSay', 'div', 'divGun', 'radyo', 'ates', 'nabiz', 'ss', 'skb', 'oab', 'gks', 'boy', 'kilo', 'na', 'k', 'kre', 'hco3', 'hct', 'wbc', 'hb', 'neu', 'lym', 'lymp', 'plt', 'alb', 'kol', 'tbil', 'kaynak', 'yayilim', 'ehBakildi', 'eh:DM (komplikasyonsuz)', 'eh:KOAH'];
    const r3 = Object.fromEntries(alanlar.map(a => [a, hucre(3, a)]));
    const r4 = Object.fromEntries(alanlar.map(a => [a, hucre(4, a)]));
    const sayfa = [...new DOMParser().parseFromString(new TextDecoder().decode(d.get('xl/workbook.xml')), 'application/xml').getElementsByTagName('sheet')].map(x => x.getAttribute('name'));
    const formul = t.satirlar.get(3).hucre.get(4)?.getElementsByTagName('f')[0]?.textContent || '';
    const dv = new TextDecoder().decode(d.get(t.yol)).includes('dataValidation');
    const notYol = T.fgTabloOku; // yalnız var mı
    return { r3, r4, sayfa, formul, dv, dosyalar: [...d.keys()] };
  }, b64);
  const r = c.r3;
  ok('Yaş 63 (doğum 15.06.1960, yatış 10.03.2024), cinsiyet Erkek (indeks yatışın epikrizi; eski yatışın "Exitus/K"si karışmaz)', r.yas === 63 && r.cins === 'Erkek' && r.olum === 'Hayır', `${r.yas} ${r.cins} ${r.olum}`);
  ok('Yatış süresi 15 gün, YBÜ Evet, sevk Evet, 30 günde ölüm boş (taburculuk 14. gün)', r.yatisGun === 15 && r.ybu === 'Evet' && r.sevk === 'Evet' && r.olum30 == null, `${r.yatisGun} ${r.ybu} ${r.sevk} ${r.olum30}`);
  ok('Debridman sayısı 2 (kolostomi notu sayılmaz, başka yatışın notu sayılmaz)', r.debSay === 2, r.debSay);
  ok('Fekal diversiyon Kolostomi, 2. gün', r.div === 'Kolostomi' && r.divGun === 2, `${r.div} ${r.divGun}`);
  ok('Radyoloji: BT/MR raporu yok → "Görüntüleme yok"', r.radyo === 'Görüntüleme yok', r.radyo);
  ok('Kullanıcının girdiği ateş (37) ezilmez; nabız/SS/KB/GKS epikrizden', r.ates === 37 && r.nabiz === 118 && r.ss === 24 && r.skb === 100 && r.oab === 73 && r.gks === 15, JSON.stringify([r.ates, r.nabiz, r.ss, r.skb, r.oab, r.gks]));
  ok('Boy 175, kilo 82', r.boy === 175 && r.kilo === 82, `${r.boy} ${r.kilo}`);
  ok('Lab: debridman öncesi ilk değerler (Na 131 — debridman sonrası 135 ve yatış öncesi 140 alınmaz)', r.na === 131 && r.k === 4.8 && r.kre === 1.9 && r.hco3 === 18, JSON.stringify([r.na, r.k, r.kre, r.hco3]));
  ok('Lab: hemogram (WBC 24,5, Hb 12,1, Hct 36,2, PLT 310, Nötrofil# 21, Lenfosit# 1,2, Lenfosit% 4,9)', r.wbc === 24.5 && r.hb === 12.1 && r.hct === 36.2 && r.plt === 310 && r.neu === 21 && r.lym === 1.2 && r.lymp === 4.9, JSON.stringify([r.wbc, r.hb, r.hct, r.plt, r.neu, r.lym, r.lymp]));
  ok('Albümin g/L → g/dL (26 → 2,6); kolesterol ilk 72 saatten (132); T.bil 0,9', r.alb === 2.6 && r.kol === 132 && r.tbil === 0.9, JSON.stringify([r.alb, r.kol, r.tbil]));
  ok('Karar gerektirenler boş: kaynak, klinik yayılım, "Ek hastalıklara bakıldı"', r.kaynak == null && r.yayilim == null && r.ehBakildi == null);
  ok('Ek hastalık önerisi: DM Evet, KOAH ("yok") boş', r['eh:DM (komplikasyonsuz)'] === 'Evet' && r['eh:KOAH'] == null, JSON.stringify([r['eh:DM (komplikasyonsuz)'], r['eh:KOAH']]));
  ok('Bulunamayan ve "Dışla" satırlarına yazılmaz', Object.values(c.r4).every(v => v == null), JSON.stringify(c.r4));
  ok('Formül ve veri doğrulama korunur, "Betik notları" sayfası eklenir', /\(L3=""\)/.test(c.formul) && c.dv && c.sayfa.includes('Betik notları') && c.sayfa[0] === 'Veri', `${c.formul} ${c.dv} ${c.sayfa}`);
  ok('Yazı tipi dışında hiçbir istek portal dışına gitmez (Excel ve raporlar dışarı çıkmaz)', disari.length === 0, disari.join(', '));
  await tarayici.close();
  fs.writeFileSync(path.join(require('os').tmpdir(), 'fournier-cikti-yol.txt'), cikti);
  for (const x of res) console.log(`${x.ok ? 'GEÇTİ ' : 'KALDI '} ${x.ad}${x.ok ? '' : '  → ' + x.det}`);
  const k = res.filter(x => !x.ok).length;
  console.log(`${res.length - k}/${res.length} geçti`);
  process.exit(k ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
