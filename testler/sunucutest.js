// 1.7.1: hastane rapor sunucusu hata sayfası ve PDF'siz raporlar yanlış "portal yapısı değişmiş" alarmı vermemeli.
// Kullanım: node testler/sunucutest.js farabi-servis-takip.user.js  (sentetik veri, gerçek hasta yok)
const fs = require('fs');
const src = fs.readFileSync(process.argv[2] || 'farabi-servis-takip.user.js', 'utf8');
const sat = src.split('\n');
const al = (bas, bit) => { const i = sat.findIndex(l => bas.test(l)); const j = sat.findIndex((l, k) => k >= i && bit.test(l)); if (i < 0 || j < 0) throw new Error('yok ' + bas); return sat.slice(i, j + 1).join('\n'); };
const kod = [
  sat.find(l => /const METIN_RAPORU =/.test(l)),
  al(/function pdfImzasiVar/, /function pdfImzasiVar/),
  al(/async function getBytes/, /^  }$/),
  al(/const labKartiMi =/, /const sorunTuru =/),
  al(/const SORUN_METNI = \{/, /^  \};$/),
  'return {pdfImzasiVar, getBytes, labKartiMi, sorunTuru, SORUN_METNI};'
].join('\n');
const L = new Function('fetch', kod);
const sonuc = []; const ok = (ad, c) => sonuc.push({ ad, ok: !!c });
const yanit = (govde, durum = 200) => async () => ({ ok: durum < 400, status: durum, arrayBuffer: async () => new TextEncoder().encode(govde).buffer });
(async () => {
  const pdfBas = '%PDF-1.4\n...';
  ok('PDF imzası tanınır', L(yanit(pdfBas)).pdfImzasiVar(new TextEncoder().encode(pdfBas)));
  ok('Başta boşluklu PDF tanınır', L(yanit('')).pdfImzasiVar(new TextEncoder().encode('\r\n  %PDF-1.7')));
  ok('HTML imza sayılmaz', !L(yanit('')).pdfImzasiVar(new TextEncoder().encode('<HTML><HEAD><TITLE>Oracle Reports Services - Servlet</TITLE>')));
  ok('Boş içerik imza sayılmaz', !L(yanit('')).pdfImzasiVar(new Uint8Array(0)));
  const b = await L(yanit(pdfBas)).getBytes('/x'); ok('getBytes PDF döndürür', b.length === pdfBas.length);
  let e1; try { await L(yanit('<HTML>Oracle Reports hata</HTML>')).getBytes('/x'); } catch (e) { e1 = e; }
  ok('Hata sayfası → sorun "sunucu"', e1 && e1.sorun === 'sunucu');
  let e2; try { await L(yanit('', 500)).getBytes('/x'); } catch (e) { e2 = e; }
  ok('HTTP 500 → sorun "pdf" (değişmedi)', e2 && e2.sorun === 'pdf');
  const T = L(yanit(''));
  const hata = s => Object.assign(new Error('x'), s ? { sorun: s } : {});
  ok('Kolonoskopi PDF adresi yok → pdfYok', T.sorunTuru(hata('pdfAdres'), { tur: 'GASTROENTEROLOJİ RAPORU', baslik: 'GENEL CERRAHİ KOLONOSKOPİ RAPORU' }) === 'pdfYok');
  ok('Holter, sorun alanı boş → pdfYok', T.sorunTuru(hata(), { tur: 'KARDİYOLOJİ', baslik: 'KARDİYOLOJİ - HOLTER ECG RAPORU' }) === 'pdfYok');
  ok('Biyokimya PDF adresi yok → pdfAdres (yapı alarmı korunur)', T.sorunTuru(hata('pdfAdres'), { tur: 'BIYOKIMYA', baslik: 'Biyokimya' }) === 'pdfAdres');
  ok('LAB şablonlu kart → pdfAdres', T.sorunTuru(hata('pdfAdres'), { tur: 'X', baslik: 'Y', sablon: 'LAB01' }) === 'pdfAdres');
  ok('Sunucu hatası türü korunur', T.sorunTuru(hata('sunucu'), { tur: 'HEMŞIRELIK HIZMETLERI DEĞERLENDIRME FORMU', baslik: 'Hemşirelik Hizmetleri Değerlendirme Formu' }) === 'sunucu');
  ok('Yeni sorun metinleri var', T.SORUN_METNI.sunucu && T.SORUN_METNI.pdfYok);
  // "ağır" uyarı koşulu: yalnız pdfAdres sayar, sunucu/pdfYok saymaz
  const agirSatir = sat.find(l => /const agir = /.test(l));
  ok('Ağır koşulda sunucu ve pdfYok yok', agirSatir && !/sunucu|pdfYok/.test(agirSatir));
  const fabSatir = sat.find(l => /const sorunVar = /.test(l));
  ok('Rozet yalnız hastane kaynaklı sorunda "!" göstermez', /BILGI_SORUN/.test(fabSatir) && /BILGI_SORUN = new Set\(\['sunucu', 'pdfYok'\]\)/.test(src));
  for (const r of sonuc) console.log((r.ok ? 'PASS ' : 'FAIL ') + r.ad);
  const g = sonuc.filter(r => r.ok).length; console.log(`sunucu ${g}/${sonuc.length}`);
  process.exit(g === sonuc.length ? 0 : 1);
})();
