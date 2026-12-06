// DVT profilaksisi / ilaç raporu + hemşire gözlem formu birleşimi testleri. Kullanım: node testler/dvttest.js farabi-servis-takip.user.js
const fs = require('fs');
const src = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const idx = re => { const i = src.findIndex(l => re.test(l)); if (i < 0) throw new Error('yok ' + re); return i; };
const code = [
  "const gmGet=(k,d)=>d, gmSet=()=>{}, gmDel=()=>{}, gmList=()=>[]; const S={}; const document=undefined;",
  src.slice(idx(/const SAKLAMA_GUN/), idx(/if \(typeof pdfjsLib !== 'undefined'\)/)).join('\n'),
  src.slice(idx(/const trDuzelt/), idx(/=+ veri modeli: test × gün/)).join('\n'),
  src.slice(idx(/=+ antibiyotik ve diyet/), idx(/const abNorm/)).join('\n'),
  "return {raporSinifi, ilacRaporuCoz, ilacDiyet, kanIlaclari, dvtAlani: typeof dvtAlani!=='undefined'?dvtAlani:()=>null, kucuk};"
].join('\n');
const L = new Function(code)();
const res = []; const ok = (ad, c, det = '') => res.push({ ad, ok: !!c, det });
const bugun = new Date(); bugun.setHours(9, 0, 0, 0);
const rap = (baslik, metin, gunOnce = 0, tur = 'RAPOR') => ({ tur, baslik, metin, zaman: bugun.getTime() - gunOnce * 864e5, okunma: Date.now() });
const hasta = (...rr) => ({ raporlar: Object.fromEntries(rr.map((r, i) => ['k' + i, r])) });
const kan = (...rr) => L.kanIlaclari(hasta(...rr)).map(a => a.ad);
const tek = (metin, baslik = 'Hemşire Gözlem Formu') => kan(rap(baslik, metin));
const var_ = (l, ad) => l.some(x => x.startsWith(ad));
ok('1 "Hemşire Gözlem Formu" (karışık harf) ilaç raporu sayılır', L.raporSinifi(rap('Hemşire Gözlem Formu', 'x')) === 'ilac');
ok('2 Hemogram raporu ilaç sayılmaz', L.raporSinifi({ ...rap('Hemogram', 'x'), testler: [1] }) === 'lab');
ok('3 "Clexane 0,4 ml SC 1x1" → Enoksaparin (Clexane)', tek('Clexane 0,4 ml SC 1x1').includes('Enoksaparin (Clexane)'), tek('Clexane 0,4 ml SC 1x1'));
ok('4 "Enox 0.6" → Enoksaparin', var_(tek('Enox 0.6 sc'), 'Enoksaparin'), tek('Enox 0.6 sc'));
ok('5 "OKSAPAR 4000 IU" → Enoksaparin (Oksapar)', tek('OKSAPAR 4000 IU SC').includes('Enoksaparin (Oksapar)'), tek('OKSAPAR 4000 IU SC'));
ok('6 "Ecopirin 100 mg" → Asetilsalisilik asit (Ecopirin)', tek('Ecopirin 100 mg tb 1x1').includes('Asetilsalisilik asit (Ecopirin)'), tek('Ecopirin 100 mg tb 1x1'));
ok('7 "PLAVIX 75 mg" → Klopidogrel (Plavix)', tek('PLAVIX 75 mg 1x1').includes('Klopidogrel (Plavix)'), tek('PLAVIX 75 mg 1x1'));
ok('8 "Inhixa 6000 IU" → Enoksaparin', var_(tek('Inhixa 6000 IU SC'), 'Enoksaparin'), tek('Inhixa 6000 IU SC'));
ok('9 Parçalı "Clexa ne" → Enoksaparin', var_(tek('Clexa ne 0,4 ml'), 'Enoksaparin'), tek('Clexa ne 0,4 ml'));
ok('10 "Clexane kesildi" → yok', tek('Clexane 0,4 kesildi').length === 0, tek('Clexane 0,4 kesildi'));
ok('11 "Heparinli serum" ve "ATS 1500 IU" → yok', tek('Heparinli serum ile yıkandı\nATS 1500 IU IM').length === 0, tek('Heparinli serum ile yıkandı\nATS 1500 IU IM'));
ok('12 Xarelto ve Coumadin bulunur', var_(tek('Xarelto 20 mg\nCoumadin 5 mg'), 'Rivaroksaban') && var_(tek('Xarelto 20 mg\nCoumadin 5 mg'), 'Varfarin'));
ok('13 İlaç raporunda yok, gözlem formunda var → bulunur', var_(kan(rap('İlaç Raporu', 'Pantoprazol 40 mg'), rap('Hemşire Gözlem Formu', 'Clexane 0,4')), 'Enoksaparin'));
ok('14 Başlığı tanınmayan bir belgede de (ör. "Hekim Order") aranır', var_(kan(rap('Hekim Order', 'Enoksaparin 40 mg SC')), 'Enoksaparin'));
ok('15 Mikrobiyoloji raporundaki kelime sayılmaz', kan(rap('Kültür Antibiyogram', 'Clexane')).length === 0);
ok('16 4 gün önceki rapor bugüne karışmaz', !var_(kan(rap('İlaç Raporu', 'Pantoprazol'), rap('Hemşire Gözlem Formu', 'Clexane 0,4', 4)), 'Enoksaparin'));
ok('17 Aynı gün sonraki formda yazmasa da sabahki kaybolmaz', var_(kan(rap('Hemşire Gözlem Formu', 'Clexane 0,4 SC 08:00'), { ...rap('Hemşire Gözlem Formu', 'Ateş 36.5'), zaman: bugun.getTime() + 3600e3 }), 'Enoksaparin'));
ok('18 Pantoprazol/mide koruyucu listede gösterilmez', kan(rap('İlaç Raporu', 'Pantoprazol 40 mg')).length === 0);
ok('19 ilacDiyet de aynı listeyi verir', var_(L.ilacDiyet(hasta(rap('İlaç Raporu', 'Plavix 75 mg'))).dvt.map(a => a.ad), 'Klopidogrel'));
ok('20 "Hiperbilirubinemi", "ASA II" yanlış eşleşmez', tek('Hiperbilirubinemi takibi, ASA II').length === 0, tek('Hiperbilirubinemi takibi, ASA II'));
ok('21 "ASA 100 mg" → Asetilsalisilik asit', var_(tek('ASA 100 mg 1x1'), 'Asetilsalisilik'));


const gec = res.filter(r => r.ok).length;
res.forEach(r => console.log((r.ok ? 'GEÇTİ ' : 'KALDI ') + r.ad + (r.ok ? '' : '  → ' + JSON.stringify(r.det))));
console.log(`\n${gec}/${res.length}`);
process.exitCode = gec === res.length ? 0 : 1;
