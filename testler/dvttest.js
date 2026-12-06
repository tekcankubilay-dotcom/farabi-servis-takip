// DVT profilaksisi / ilaç raporu + hemşire gözlem formu birleşimi testleri. Kullanım: node testler/dvttest.js farabi-servis-takip.user.js
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const idx = re => { const i = src.findIndex(l => re.test(l)); if (i < 0) throw new Error('yok ' + re); return i; };
const code = [
  "const gmGet=(k,d)=>d, gmSet=()=>{}, gmDel=()=>{}, gmList=()=>[]; const S={}; const document=undefined;",
  src.slice(idx(/const SAKLAMA_GUN/), idx(/if \(typeof pdfjsLib !== 'undefined'\)/)).join('\n'),
  src.slice(idx(/const trDuzelt/), idx(/=+ veri modeli: test × gün/)).join('\n'),
  src.slice(idx(/=+ antibiyotik ve diyet/), idx(/const abNorm/)).join('\n'),
  "return {raporSinifi, ilacRaporuCoz, ilacDiyet, dvtAlani: typeof dvtAlani!=='undefined'?dvtAlani:()=>null, kucuk};"
].join('\n');
const L = new Function(code)();
const res = []; const ok = (ad, c, det = '') => res.push({ ad, ok: !!c, det });
const bugun = new Date(); bugun.setHours(9, 0, 0, 0);
const rap = (baslik, metin, gunOnce = 0, tur = 'RAPOR') => ({ tur, baslik, metin, zaman: bugun.getTime() - gunOnce * 864e5, okunma: Date.now() });
const hasta = (...rr) => ({ raporlar: Object.fromEntries(rr.map((r, i) => ['k' + i, r])) });
const dvtAd = h => L.ilacDiyet(h).dvt.map(a => a.ad);
const tekDvt = (metin, baslik = 'Hemşire Gözlem Formu') => [...L.ilacRaporuCoz(rap(baslik, metin)).dvt.keys()];

ok('1 "Hemşire Gözlem Formu" (karışık harf) ilaç/gözlem raporu sayılır', L.raporSinifi(rap('Hemşire Gözlem Formu', 'x')) === 'ilac', L.raporSinifi(rap('Hemşire Gözlem Formu', 'x')));
ok('2 "HEMŞİRE GÖZLEM KAĞIDI" ve "Hemşirelik Bakım Planı" de sayılır', L.raporSinifi(rap('HEMŞİRE GÖZLEM KAĞIDI', 'x')) === 'ilac' && L.raporSinifi(rap('Hemşirelik Bakım Planı', 'x')) === 'ilac');
ok('3 Hemogram raporu ilaç sayılmaz', L.raporSinifi({ ...rap('Hemogram', 'x'), testler: [1] }) === 'lab');
{ const h = hasta(rap('İlaç Raporu', 'Pantoprazol 40 mg IV 1x1\nSeftriakson 1 g IV 2x1\nRejim-1'), rap('Hemşire Gözlem Formu', 'Clexane 0,4 ml SC 1x1 uygulandı'));
  ok('4 İlaç raporunda yok, aynı gün gözlem formunda Clexane var → Enoksaparin', dvtAd(h).includes('Enoksaparin'), dvtAd(h)); }
{ const h = hasta(rap('İlaç Raporu', 'Pantoprazol 40 mg IV 1x1'), rap('Hemşire Gözlem Formu', 'Antiembolik çorap giydirildi'));
  ok('5 Gözlem formunda antiembolik çorap → mekanik profilaksi', dvtAd(h).includes('Antiembolik çorap'), dvtAd(h)); }
ok('6 "DVT profilaksisi: Evet" → var', tekDvt('DVT profilaksisi: Evet').length === 1, tekDvt('DVT profilaksisi: Evet'));
ok('7 "DVT Profilaksisi: Hayır" → yok', tekDvt('DVT Profilaksisi: Hayır').length === 0, tekDvt('DVT Profilaksisi: Hayır'));
ok('8 "DVT profilaksisi [X] Var [ ] Yok" → var', tekDvt('DVT profilaksisi [X] Var [ ] Yok').length === 1, tekDvt('DVT profilaksisi [X] Var [ ] Yok'));
ok('9 "DVT profilaksisi [ ] Var [X] Yok" → yok', tekDvt('DVT profilaksisi [ ] Var [X] Yok').length === 0, tekDvt('DVT profilaksisi [ ] Var [X] Yok'));
ok('10 "Inhixa 6000 IU SC" → Enoksaparin', tekDvt('Inhixa 6000 IU SC 1x1').includes('Enoksaparin'), tekDvt('Inhixa 6000 IU SC 1x1'));
ok('11 "INHIXA" büyük harf → Enoksaparin', tekDvt('INHIXA 4000 IU').includes('Enoksaparin'), tekDvt('INHIXA 4000 IU'));
ok('12 "Clexan 0.6" → Enoksaparin', tekDvt('Clexan 0.6 sc').includes('Enoksaparin'));
ok('13 "Clexane kesildi" → yok', tekDvt('Clexane 0,4 kesildi').length === 0);
ok('14 "Heparinli serum" → DVT değil', tekDvt('Heparinli serum ile yıkandı').length === 0, tekDvt('Heparinli serum ile yıkandı'));
ok('15 "ATS 1500 IU" → DVT değil', tekDvt('ATS 1500 IU IM').length === 0, tekDvt('ATS 1500 IU IM'));
ok('16 "Elastik bandaj uygulandı" → mekanik', tekDvt('Bacaklara elastik bandaj uygulandı').length === 1);
{ const h = hasta(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Clexane 0,4 SC\nDVT profilaksisi: Var'));
  ok('17 İlaç adı varken "formda işaretli" ayrıca gösterilmez', JSON.stringify(dvtAd(h)) === '["Enoksaparin"]', dvtAd(h)); }
{ const id = L.ilacDiyet(hasta(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Ateş 36.8')));
  ok('18 İkisinde de yoksa: gözlem formunun okunduğu bilinir', id.dvt.length === 0 && id.gozlemOkundu === true, JSON.stringify({ d: id.dvt, g: id.gozlemOkundu })); }
{ const id = L.ilacDiyet(hasta(rap('İlaç Raporu', 'Pantoprazol')));
  ok('19 Gözlem formu yoksa bu belirtilir', id.dvt.length === 0 && id.gozlemOkundu === false, id.gozlemOkundu); }
{ const id = L.ilacDiyet(hasta(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Clexane 0,4')));
  ok('20 Bulunan ilacın kaynağı (gözlem formu) saklanır', (id.dvt[0] || {}).kaynak === 'Hemşire Gözlem Formu', id.dvt); }
{ const h = hasta(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Clexane 0,4', 4));
  ok('21 4 gün önceki gözlem formu bugünkü değerlendirmeye karışmaz', !dvtAd(h).includes('Enoksaparin'), dvtAd(h)); }

ok('22 PDF parçalı kelime "Clexa ne 0,4" → Enoksaparin', tekDvt('Clexa ne 0,4 ml SC').includes('Enoksaparin'), tekDvt('Clexa ne 0,4 ml SC'));
ok('23 Harf harf "E N O K S A P A R İ N" → Enoksaparin', tekDvt('E N O K S A P A R İ N 40 mg').includes('Enoksaparin'), tekDvt('E N O K S A P A R İ N 40 mg'));
ok('24 Etiket bir satırda, cevap alt satırda ("DVT Profilaksisi:" / "Var")', tekDvt('DVT Profilaksisi:\nVar').length === 1, tekDvt('DVT Profilaksisi:\nVar'));
ok('25 Etiket bir satırda, alt satır "Yok" → yok', tekDvt('DVT Profilaksisi:\nYok').length === 0);
{ const h = hasta(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Clexane 0,4 SC 08:00'), { ...rap('Hemşire Gözlem Formu', 'Ateş 36.5 Nabız 80'), okunma: Date.now() + 1000 });
  ok('26 Aynı gün sonraki vardiya formunda ilaç yazmasa da sabah formundaki Clexane kaybolmaz', dvtAd(h).includes('Enoksaparin'), dvtAd(h)); }
ok('27 "Günlük Bakım Formu" ve "Tedavi Uygulama Formu" okunur', L.raporSinifi(rap('Günlük Bakım Formu', 'x')) === 'ilac' && L.raporSinifi(rap('TEDAVİ UYGULAMA FORMU', 'x')) === 'ilac');
ok('28 "Hiperbilirubinemi" vb. kelime içinde "hibor" sanılmaz', tekDvt('Hiperbilirubinemi takibi').length === 0, tekDvt('Hiperbilirubinemi takibi'));

const gec = res.filter(r => r.ok).length;
res.forEach(r => console.log((r.ok ? 'GEÇTİ ' : 'KALDI ') + r.ad + (r.ok ? '' : '  → ' + JSON.stringify(r.det))));
console.log(`\n${gec}/${res.length}`);
process.exitCode = gec === res.length ? 0 : 1;
