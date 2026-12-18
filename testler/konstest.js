// Gelen konsültasyonlar (1.7.0) için uçtan uca test: sahte portal sayfaları (sentetik, gerçek hasta yok),
// gerçek betik tarayıcıda çalışır. Kullanım: node testler/konstest.js farabi-servis-takip.user.js
const { chromium } = require('playwright');
const fs = require('fs');
const betik = fs.readFileSync(process.argv[2] || 'farabi-servis-takip.user.js', 'utf8');
const KOK = 'https://farabidoktor.ktu.edu.tr';
const TOKEN = 'IlRFU1QiIg.ABCdef_123-x';

const kart = (id, { ad, rozet, birim, hekim, tarih, saat, prot, yer, not, arsiv }) => arsiv ? `
  <div class="module-card konsultasyon-card" id="card-arsiv-${id}"><div id="note-arsiv-${id}">${not}</div>
   <div class="kons-card__head"><div class="card-content"><div class="kons-card__title"><h3>${ad}</h3><span class="badge bg-secondary">${rozet}</span></div>
   <p><i class="fas fa-clinic-medical"></i>${birim} •<i class="fas fa-user-md"></i>${hekim}</p></div></div>
   <div class="card-details"><div class="kons-card__grid"><div><div>İstem Tarihi</div><div>${tarih}</div></div><div><div>Hasta No</div><div>${prot}</div></div><div><div>Kat/Yer</div><div>${yer}</div></div></div>
   <div><div><i class="fas fa-file-medical-alt"></i>İsteme Notu</div><div>${not}</div></div></div></div>` : `
  <div class="module-card konsultasyon-card" id="card-${id}" onclick="toggleKonsultasyon(this)"><div id="note-${id}">${not}</div><div id="kons-rapor-${id}"></div>
   <div class="kons-card__head"><div class="card-content"><div class="kons-card__title"><h3>${ad}</h3><span class="badge bg-primary">${rozet}</span></div>
   <p><i class="fas fa-clinic-medical me-1"></i>${birim} •<i class="fas fa-user-md ms-1 me-1"></i>${hekim}</p></div></div>
   <div class="card-details"><div class="kons-card__grid">
     <div><div>TARİH</div><div><span><i class="far fa-calendar-alt"></i>${tarih}</span><span><i class="far fa-clock"></i>${saat}</span></div></div>
     <div><div>PROTOKOL</div><div>${prot}</div></div><div><div>HASTANIN YERİ</div><div>${yer}</div></div></div>
     <div><div>KONSÜLTASYON NOTU</div><div>${not}</div></div>
     <div><button onclick="event.stopPropagation(); openAcceptModal('x','PTEST','y')">Kabul Et</button></div></div>
   <div id="hkno-${id}">X0000001</div><div id="encrypted-hkno-${id}">eyJTEST.abc_DEF-1</div></div>`;

const bugun = new Date(); const gg = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}.${d.getFullYear()}`;
const dun = new Date(Date.now() - 30 * 36e5);
let aktifKartlar = [
  ['A1', { ad: 'TEST HASTA BİR', rozet: 'Yeni İstek', birim: 'Endokrinoloji Polikliniği', hekim: 'UZM. DR. SAHTE BİR', tarih: gg(dun), saat: `${String(dun.getHours()).padStart(2,'0')}:${String(dun.getMinutes()).padStart(2,'0')}`, prot: 'P0001', yer: '-', not: 'Batın ağrısı, değerlendirme rica olunur' }],
  ['A2', { ad: 'TEST &lt;img src=x onerror=window.__xss=1&gt;', rozet: 'Yeni İstek', birim: 'Dahiliye Servisi', hekim: 'DR. SAHTE İKİ', tarih: gg(bugun), saat: '08:15', prot: 'P0002', yer: '3. kat 12', not: 'Akut batın?' }],
];
const arsivKartlar = [
  ['A1', { arsiv: true, ad: 'TEST HASTA BİR', rozet: 'Arşiv Kaydı', birim: 'Endokrinoloji Polikliniği', hekim: 'UZM. DR. SAHTE BİR', tarih: gg(dun), prot: 'P0001', yer: '-', not: 'Batın ağrısı, değerlendirme rica olunur' }],
  ['A0', { arsiv: true, ad: 'TEST HASTA SIFIR', rozet: 'Arşiv Kaydı', birim: 'Kardiyoloji', hekim: 'DR. SAHTE ÜÇ', tarih: gg(new Date(Date.now() - 3 * 864e5)), prot: 'P0000', yer: '-', not: 'Kolesistit?' }],
];
let bozuk = false;
const listeSayfasi = () => `<!doctype html><html><body><div class="konsultasyon-page-wrapper"><div class="tab-content">
  <div class="tab-pane fade show active" id="aktif"><div class="mn-hero"><div class="card-content"><h3>Bekleyen İstekler</h3><p>Toplam ${aktifKartlar.length} kayıt bulunmaktadır.</p></div></div>
  <div>${bozuk ? '' : aktifKartlar.map(([i, k]) => kart(i, k)).join('')}</div></div>
  <div class="tab-pane fade" id="arsiv"><div>${arsivKartlar.map(([i, k]) => kart(i, k)).join('')}</div></div></div></div></body></html>`;
const servisSayfasi = `<!doctype html><html><body><div class="mn-liste mn-liste--servis"><a href="/dr_konsultasyon_listesi/${TOKEN}" class="mn-liste-karti"><span class="mn-liste-karti__govde"><span class="mn-liste-karti__baslik">Test Cerrahi Polikliniği</span></span></a></div></body></html>`;
const hastaListesi = `<!doctype html><html><body>${[1,2,3].map(i => `<div class="hasta-karti" data-name="SAHTE ${i}" data-oda="10${i}" data-dr="DR. X"><span class="mn-pill">L00${i}</span><button onclick="resmiRaporModalAc('k${i}')">R</button></div>`).join('')}</body></html>`;

(async () => {
  const res = []; const ok = (ad, c, det = '') => res.push({ ad, ok: !!c, det });
  const tarayici = await chromium.launch();
  const page = await tarayici.newPage({ viewport: { width: 1300, height: 900 } });
  const istekler = [];
  await page.route(KOK + '/**', r => {
    const u = new URL(r.request().url()); istekler.push(u.pathname);
    if (u.pathname.startsWith('/dr_hasta_listesi')) return r.fulfill({ contentType: 'text/html', body: hastaListesi });
    if (u.pathname === '/doktor_konsultasyon_bolum_sec') return r.fulfill({ contentType: 'text/html', body: servisSayfasi });
    if (u.pathname === '/dr_konsultasyon_listesi/' + TOKEN) return r.fulfill({ contentType: 'text/html', body: listeSayfasi() });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.addInitScript(() => { window.__bildirim = []; window.GM_notification = o => window.__bildirim.push(o); localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:secimModu', '"elle"'); });
  await page.goto(KOK + '/dr_hasta_listesi/x');
  await page.addScriptTag({ content: betik });
  await page.click('#ht-fab');
  await page.click('#ht-gunc');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('htk:gelenKons') || 'null'));
  const veri = await page.evaluate(() => JSON.parse(localStorage.getItem('htk:gelenKons')));
  const k = Object.fromEntries(veri.kayitlar.map(x => [x.id, x]));
  ok('1 Üç tekil kayıt okunur (A1 hem aktif hem arşivde, tek kayıt)', veri.kayitlar.length === 3, veri.kayitlar.map(x => x.id).join(','));
  ok('2 İki bekleyen istek', veri.kayitlar.filter(x => x.aktif).length === 2);
  ok('3 İsteyen birim ve hekim ayrılır', k.A1.isteyen === 'Endokrinoloji Polikliniği' && k.A1.hekim === 'UZM. DR. SAHTE BİR', `${k.A1.isteyen} | ${k.A1.hekim}`);
  ok('4 İstem tarihi + saati okunur', k.A2.istem && new Date(k.A2.istem).getHours() === 8 && new Date(k.A2.istem).getMinutes() === 15, new Date(k.A2.istem).toString());
  ok('5 Yer "-" boş sayılır, dolu yer okunur', k.A1.yer === '' && k.A2.yer === '3. kat 12', `${k.A1.yer}|${k.A2.yer}`);
  ok('6 Konsültasyon notu ve rapor anahtarı okunur', /Batın ağrısı/.test(k.A1.not) && k.A1.raporAnahtari === 'eyJTEST.abc_DEF-1');
  ok('7 Yalnız arşivdeki kayıt bekleyen sayılmaz, rozet alınır', k.A0 && !k.A0.aktif && k.A0.rozet === 'Arşiv Kaydı' && k.A0.protokol === 'P0000');
  ok('8 Hiçbir yazma/kabul isteği atılmaz, konsültasyon modülüne girilmez', !istekler.some(p => /accept|kabul|enter_module|loadDoctors/i.test(p)), istekler.join(' '));
  ok('9 İlk okumada bildirim gitmez', (await page.evaluate(() => window.__bildirim.length)) === 0);
  let rozet = await page.$eval('.tabs button[data-g="kons"]', b => b.innerHTML);
  ok('10 Sekmede 2 bekleyen, görülmemiş (kırmızı rozet)', /bdg k[^>]*>2</.test(rozet), rozet);
  await page.click('.tabs button[data-g="ozet"]');
  ok('11 Sabah özetinde "bekleyen konsültasyon" kutusu', /2<\/b><span>bekleyen konsültasyon · 2 yeni/.test(await page.$eval('#ht-kpi-kons', e => e.innerHTML)));
  await page.click('#ht-kpi-kons');
  const metin = await page.$eval('#ht-view', e => e.innerText);
  ok('12 Kutuya tıklayınca konsültasyon sayfası açılır, bekleyenler listelenir', /Gelen konsültasyonlar/.test(metin) && /Endokrinoloji Polikliniği/.test(metin) && /Dahiliye Servisi/.test(metin), metin.slice(0, 200));
  ok('13 24 saati geçen bekleyen istek kırmızı (pill pos)', await page.$$eval('#ht-view .pill.pos', l => l.some(e => /Bekliyor · 1 gün/.test(e.textContent))));
  ok('14 Hasta adındaki HTML çalışmaz (kaçışlı)', !(await page.evaluate(() => window.__xss)) && /<img src=x/.test(metin));
  ok('15 Rapor bağlantısı portalın rapor sayfasına gider', await page.$$eval('#ht-view a.kaynak', l => l.some(a => a.getAttribute('href') === '/doktor_rapor_goruntule_modal/eyJTEST.abc_DEF-1')));
  rozet = await page.$eval('.tabs button[data-g="kons"]', b => b.innerHTML);
  ok('16 Sayfa açılınca istekler görüldü sayılır (rozet maviye döner)', /bdg i[^>]*>2</.test(rozet), rozet);
  await page.screenshot({ path: '/tmp/kons-masaustu.png', fullPage: false });

  // Yeni istek gelir, otomatik kontrol (sessiz) bildirir
  aktifKartlar.push(['A3', { ad: 'TEST HASTA ÜÇ', rozet: 'Yeni İstek', birim: 'Göğüs Hastalıkları', hekim: 'DR. SAHTE DÖRT', tarih: gg(bugun), saat: '09:40', prot: 'P0003', yer: '-', not: 'Pnömotoraks?' }]);
  await page.evaluate(() => document.querySelector('#ht-kapat').click());
  await page.evaluate(() => localStorage.setItem('htk:bildirimDuzeyi', '"onemli"'));
  // Otomatik kontrol yolunu taklit: Güncelle'ye sessiz basmanın karşılığı olarak 1 dakikalık zamanlayıcı yerine doğrudan
  await page.click('#ht-fab'); await page.click('#ht-gunc');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('htk:gelenKons')).kayitlar.filter(x => x.aktif).length === 3);
  rozet = await page.$eval('.tabs button[data-g="kons"]', b => b.innerHTML);
  ok('17 Yeni gelen istek sekmede kırmızı rozetle görünür', /bdg k[^>]*>3</.test(rozet), rozet);
  ok('18 Elle güncellemede masaüstü bildirimi gitmez (yalnız otomatik kontrolde)', (await page.evaluate(() => window.__bildirim.length)) === 0);
  ok('19 Takip düğmesinde yeni konsültasyon sayısı', /K1/.test(await page.$eval('#ht-fab', e => e.textContent)));

  // Bozuk yapı: "Toplam N kayıt" var ama kart yok
  bozuk = true;
  await page.click('.tabs button[data-g="kons"]'); await page.click('#ht-kons-yenile');
  await page.waitForFunction(() => /yapısı değişmiş/.test(JSON.parse(localStorage.getItem('htk:gelenKons')).hata));
  ok('20 Sayfa yapısı değişirse uyarı yazılır', /yapısı değişmiş/.test(await page.$eval('#ht-view', e => e.innerText)));
  bozuk = false;

  // Otomatik kontrol (sessiz): yeni istek masaüstü bildirimi verir, hasta adı içermez
  const oto = await tarayici.newPage({ viewport: { width: 1300, height: 900 } });
  await oto.route(KOK + '/**', r => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith('/dr_hasta_listesi')) return r.fulfill({ contentType: 'text/html', body: hastaListesi });
    if (u.pathname === '/doktor_konsultasyon_bolum_sec') return r.fulfill({ contentType: 'text/html', body: servisSayfasi });
    if (u.pathname === '/dr_konsultasyon_listesi/' + TOKEN) return r.fulfill({ contentType: 'text/html', body: listeSayfasi() });
    return r.fulfill({ status: 404, body: '' });
  });
  await oto.clock.install();
  await oto.addInitScript(() => { window.__bildirim = []; window.GM_notification = o => window.__bildirim.push(o); localStorage.setItem('htk:otoAcilis', '"kapali"'); localStorage.setItem('htk:secimModu', '"elle"'); localStorage.setItem('htk:otoDakika', '30'); localStorage.setItem('htk:bilinenKons', '["A1","A2"]'); });
  await oto.goto(KOK + '/dr_hasta_listesi/x');
  await oto.addScriptTag({ content: betik });
  await oto.clock.runFor(31 * 60000);
  for (let i = 0; i < 20 && !(await oto.evaluate(() => window.__bildirim.length)); i++) await oto.clock.runFor(2000);
  const b = await oto.evaluate(() => window.__bildirim.map(x => x.title + ' | ' + x.text));
  ok('21 Otomatik kontrolde yeni istek bildirilir (yalnız A3)', b.length === 1 && /1 yeni konsültasyon/.test(b[0]) && /Göğüs Hastalıkları/.test(b[0]), b.join(' / '));
  ok('22 Bildirimde hasta adı yok', b.every(x => !/TEST HASTA/.test(x)), b.join(' / '));
  await tarayici.close();
  let bad = 0; for (const r of res) { if (!r.ok) bad++; console.log(r.ok ? 'PASS' : 'FAIL', r.ad, r.ok ? '' : '→ ' + r.det); }
  console.log(`${res.length - bad}/${res.length} geçti`); process.exitCode = bad ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
