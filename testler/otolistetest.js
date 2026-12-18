// Otomatik hasta listesi (1.7.2) için uçtan uca test: sahte portal sayfaları (sentetik, gerçek hasta yok),
// gerçek betik tarayıcıda çalışır. Kullanım: node testler/otolistetest.js farabi-servis-takip.user.js
const { chromium } = require('playwright');
const fs = require('fs');
const betik = fs.readFileSync(process.argv[2] || 'farabi-servis-takip.user.js', 'utf8');
const KOK = 'https://farabidoktor.ktu.edu.tr';
let hastalar = [[1, 'DR. X'], [2, 'DR. X'], [3, 'DR. Y']];
let bosListe = false;   // sunucudan gelen liste sayfasında kart yok (ör. liste sonradan JS ile çiziliyor)
const listeHTML = () => `<!doctype html><html><body>${bosListe ? '' : hastalar.map(([i, dr]) => `<div class="hasta-karti" data-name="SAHTE ${i}" data-oda="10${i}" data-dr="${dr}"><span class="mn-pill">L00${i}</span><button onclick="resmiRaporModalAc('k${i}')">R</button></div>`).join('')}</body></html>`;
const ilkListe = listeHTML();

async function sayfa(tarayici, ilk) {
  const p = await tarayici.newPage({ viewport: { width: 1300, height: 900 } });
  p.istekler = [];
  await p.route(KOK + '/**', r => {
    const u = new URL(r.request().url()); p.istekler.push(u.pathname);
    if (u.pathname.startsWith('/dr_hasta_listesi')) return r.fulfill({ contentType: 'text/html', body: p.istekler.length === 1 ? ilkListe : listeHTML() });
    if (u.pathname.startsWith('/doktor_rapor_goruntule_modal/')) return r.fulfill({ contentType: 'text/html', body: '<html><body><div class="rapor-listesi"></div></body></html>' });
    if (u.pathname === '/doktor_konsultasyon_bolum_sec') return r.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' });
    return r.fulfill({ status: 404, body: '' });
  });
  await p.addInitScript(ilk);
  return p;
}
const takip = p => p.evaluate(() => JSON.parse(localStorage.getItem('htk:takipListesi') || '[]').sort());
const hasta = (p, id) => p.evaluate(id => JSON.parse(localStorage.getItem('htk:hasta:' + id) || 'null'), id);
const bitti = p => p.waitForFunction(() => !document.querySelector('#ht-gunc') || !/Güncelleniyor/.test(document.querySelector('#ht-gunc').textContent), null, { timeout: 30000 });

(async () => {
  const res = []; const ok = (ad, c, det = '') => res.push({ ad, ok: !!c, det });
  const tarayici = await chromium.launch();

  // A) Yeni kullanıcı: seçim yapmadan Güncelle → listedeki herkes takipte
  let p = await sayfa(tarayici, () => { localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:gelenKonsIzle', 'false'); });
  await p.goto(KOK + '/dr_hasta_listesi/x');
  await p.addScriptTag({ content: betik });
  await p.click('#ht-fab'); await p.click('#ht-gunc');
  await p.waitForFunction(() => localStorage.getItem('htk:hasta:L003')); await bitti(p);
  ok('1 Seçim yapılmadan listedeki 3 hasta takibe alınır', JSON.stringify(await takip(p)) === '["L001","L002","L003"]', JSON.stringify(await takip(p)));
  ok('2 Liste sayfası güncellemede yeniden okunur', p.istekler.filter(x => x.startsWith('/dr_hasta_listesi')).length >= 2, p.istekler.join(' '));

  // B) Yeni yatan (L004) eklenir, çıkan (L002) taburcu sayılır — sayfa yenilenmeden
  hastalar = [[1, 'DR. X'], [3, 'DR. Y'], [4, 'DR. X']];
  await p.click('#ht-gunc');
  await p.waitForFunction(() => localStorage.getItem('htk:hasta:L004')); await bitti(p);
  ok('3 Yeni yatan hasta kendiliğinden eklenir', (await takip(p)).includes('L004'), JSON.stringify(await takip(p)));
  ok('4 Listeden çıkan hasta taburcu sayılır', !!(await hasta(p, 'L002')).taburcu);
  ok('5 Sayfa yenilenmediği halde yeni hasta taburcu sayılmaz', !(await hasta(p, 'L004')).taburcu);

  // C) Doktor süzgeci ve dışarıda bırakma
  await p.click('.tabs button[data-g="sec"]');
  ok('6 Hasta seçimi ekranında "tüm hastaları otomatik takip et" seçili', await p.$eval('input[name="ht-mod"][value="oto"]', e => e.checked));
  await p.selectOption('#ht-dr', 'DR. X');
  ok('7 Doktor süzgeci: yalnız DR. X hastaları takipte, diğerinin verisi silinir', JSON.stringify(await takip(p)) === '["L001","L004"]' && !(await hasta(p, 'L003')), JSON.stringify(await takip(p)));
  await p.click('input[data-id="L004"]');
  ok('8 İşareti kaldırılan hasta dışarıda kalır, verisi silinir', JSON.stringify(await takip(p)) === '["L001"]' && !(await hasta(p, 'L004')), JSON.stringify(await takip(p)));
  await p.click('#ht-gunc'); await p.waitForTimeout(300); await bitti(p);
  ok('9 Güncellemeden sonra dışarıda bırakılan geri gelmez', JSON.stringify(await takip(p)) === '["L001"]', JSON.stringify(await takip(p)));
  await p.click('.tabs button[data-g="sec"]'); await p.click('#ht-haric-sil');
  ok('10 "Dışarıda bırakılanları geri al" çalışır', JSON.stringify(await takip(p)) === '["L001","L004"]', JSON.stringify(await takip(p)));
  await p.close();

  // D) Eskiden elle seçim yapmış kullanıcı elle modunda kalır
  hastalar = [[1, 'DR. X'], [2, 'DR. X'], [3, 'DR. Y']];
  p = await sayfa(tarayici, () => { localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:gelenKonsIzle', 'false'); localStorage.setItem('htk:takipListesi', '["L002"]'); });
  await p.goto(KOK + '/dr_hasta_listesi/x');
  await p.addScriptTag({ content: betik });
  await p.click('#ht-fab'); await p.click('#ht-gunc');
  await p.waitForFunction(() => localStorage.getItem('htk:hasta:L002')); await bitti(p);
  ok('12 Elle seçmiş kullanıcının listesi değişmez', JSON.stringify(await takip(p)) === '["L002"]', JSON.stringify(await takip(p)));
  await p.click('.tabs button[data-g="sec"]');
  await p.click('input[name="ht-mod"][value="oto"]');
  ok('13 Elle → otomatik geçişte herkes takibe alınır', JSON.stringify(await takip(p)) === '["L001","L002","L003"]', JSON.stringify(await takip(p)));
  ok('14 Otomatik moda geçince kontrol kapalıysa saat başına açılır', (await p.evaluate(() => localStorage.getItem('htk:otoDakika'))) === '60');
  await p.close();

  // E) Saat başı zamanlayıcı: 09:59:40'ta açık sayfa, 10:00'da kendiliğinden günceller; 10:30'da güncellemez
  hastalar = [[1, 'DR. X'], [2, 'DR. X']];
  p = await sayfa(tarayici, () => { localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:gelenKonsIzle', 'false'); localStorage.setItem('htk:otoDakika', '60'); localStorage.setItem('htk:secimModu', '"oto"'); });
  const t0 = new Date(); t0.setHours(9, 59, 40, 0);
  await p.clock.install({ time: t0 });
  await p.goto(KOK + '/dr_hasta_listesi/x');
  await p.addScriptTag({ content: betik });
  await p.clock.runFor(5000);
  ok('15 10:00\'dan önce güncelleme yok', !(await hasta(p, 'L001')));
  await p.clock.runFor(30000);
  for (let i = 0; i < 40 && !(await hasta(p, 'L002')); i++) await p.clock.runFor(1000);
  ok('16 10:00\'da kendiliğinden güncellenir, iki hasta okunur', !!(await hasta(p, 'L001')) && !!(await hasta(p, 'L002')));
  const ilk = (await hasta(p, 'L001')).guncelleme;
  await p.clock.runFor(30 * 60000);
  ok('17 10:30\'da (saat başı ayarında) yeniden güncellemez', (await hasta(p, 'L001')).guncelleme === ilk);
  hastalar.push([5, 'DR. Y']);
  await p.clock.runFor(30 * 60000);
  for (let i = 0; i < 40 && !(await hasta(p, 'L005')); i++) await p.clock.runFor(1000);
  ok('18 11:00\'da yeni yatan hasta da okunur', !!(await hasta(p, 'L005')));
  await p.close();

  // F) Sunucudan gelen sayfada kart yoksa (öne açık sekmede) sayfadaki liste kullanılır, takip boşalmaz
  hastalar = [[1, 'DR. X'], [2, 'DR. X']]; bosListe = false;
  p = await sayfa(tarayici, () => { localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:gelenKonsIzle', 'false'); });
  await p.goto(KOK + '/dr_hasta_listesi/x');
  bosListe = true;
  await p.addScriptTag({ content: betik });
  await p.click('#ht-fab'); await p.click('#ht-gunc');
  await p.waitForFunction(() => localStorage.getItem('htk:hasta:L003')); await bitti(p);
  ok('19 Liste yeniden okunamazsa sayfadaki 3 hasta kullanılır, kimse taburcu sayılmaz', JSON.stringify(await takip(p)) === '["L001","L002","L003"]' && !(await hasta(p, 'L003')).taburcu, JSON.stringify(await takip(p)));
  bosListe = false;
  await tarayici.close();
  let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log(r.ok ? 'PASS' : 'FAIL', r.ad, r.ok ? '' : '→ ' + r.det); }
  console.log(`otoliste ${res.length - bad}/${res.length} geçti`); process.exitCode = bad ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
