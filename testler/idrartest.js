// Kan lökositi (WBC) ile idrar tetkikindeki lökositin ayrılması — SENTETİK PDF düzenleriyle (gerçek rapor değil).
const L=require(require('path').join(__dirname,'tmharness.js'))(process.argv[2]);
function page(rows){ const items=[]; for(const [y,cells] of rows) for(const [x,s] of cells) items.push({s,x,y}); items.sort((a,b)=>b.y-a.y||a.x-b.x);
  const sat=[]; for(const it of items){const son=sat.at(-1); if(son&&Math.abs(son.y-it.y)<=3) son.items.push(it); else sat.push({y:it.y,items:[it]});} sat.forEach(s=>s.items.sort((a,b)=>a.x-b.x)); return sat; }
const H=y=>[y,[[40,'Tetkik Adı'],[250,'Sonuç'],[330,'Birim'],[420,'Referans Aralığı']]];
const res=[]; const ok=(ad,c,det='')=>res.push({ad,ok:!!c,det});
const bugun=Date.now();
function wbc(raporlar){ const h={raporlar:{}}; raporlar.forEach((r,i)=>h.raporlar['r'+i]={tur:r.tur||'LAB',baslik:r.baslik,zaman:bugun-(raporlar.length-i)*60000,no:String(i+1),testler:r.testler}); const tab=L.gozlemler(h); return {seri:L.anahtarSeri(tab,'WBC'), tab}; }
const idrarSatirlari=(tab)=>[...tab.values()].filter(e=>e.grup==='İdrar').map(e=>e.ad);
const sonWbc=s=>s.at(-1)?.v;

// A: tek PDF, Hemogram + "TAM İDRAR TETKİKİ" bölümü (büyük harf), idrar lökositi "5-10 /HPF"
let t=L.labAyristir([page([[800,[[40,'HEMOGRAM']]],H(780),[760,[[40,'Lökosit'],[250,'11.2'],[330,'10^3/µL'],[420,'4 - 10']]],[745,[[40,'Hemoglobin'],[250,'10.1'],[330,'g/dL'],[420,'12 - 16']]],
  [720,[[40,'TAM İDRAR TETKİKİ']]],[700,[[40,'pH'],[250,'6.0'],[420,'5 - 8']]],[685,[[40,'Lökosit'],[250,'5-10'],[330,'/HPF'],[420,'0 - 5']]],[670,[[40,'Eritrosit'],[250,'2'],[330,'/HPF'],[420,'0 - 3']]]])]);
let {seri,tab}=wbc([{baslik:'Laboratuvar Sonuçları',testler:t}]);
ok('A Aynı PDF: WBC kandaki 11,2 kalır (idrardaki 5-10 karışmaz)', sonWbc(seri)===11.2 && seri.length===1, JSON.stringify(seri.map(x=>x.v)));
ok('A İdrar lökositi ayrı satır (İdrar grubu)', idrarSatirlari(tab).includes('Lökosit'), idrarSatirlari(tab).join(','));
ok('A İdrar pH kan gazına düşmez', ![...tab.values()].some(e=>e.grup==='Kan gazı'), [...tab.values()].map(e=>e.grup+':'+e.ad).join(','));

// B: ayrı rapor "Tam İdrar Tetkiki", bölüm başlığı yok, birim yok, sonuç "+"
t=L.labAyristir([page([H(780),[760,[[40,'Dansite'],[250,'1015']]],[745,[[40,'Lökosit'],[250,'++']]],[730,[[40,'Nitrit'],[250,'Negatif']]]])]);
({seri,tab}=wbc([{baslik:'Hemogram',testler:[{ad:'Lökosit',v:8.4,ham:'8.4',birim:'10^3/uL',ref:'4 - 10',onceki:[]}]},{baslik:'TAM İDRAR TETKİKİ',testler:t}]));
ok('B Ayrı idrar raporu sonra gelse de WBC 8,4 kalır', sonWbc(seri)===8.4, JSON.stringify(seri.map(x=>x.v)));
ok('B İdrar lökositi (++) İdrar grubunda', idrarSatirlari(tab).includes('Lökosit'), idrarSatirlari(tab).join(','));

// C: idrar raporunda lökosit sayısal ve birimsiz ("12") — rapor başlığından idrar
({seri,tab}=wbc([{baslik:'Hemogram',testler:[{ad:'WBC',v:7,ham:'7',birim:'10^3/µL',ref:'',onceki:[]}]},{baslik:'İdrar Mikroskopisi',testler:[{ad:'LÖKOSİT',v:12,ham:'12',birim:'',ref:'0 - 5',onceki:[]}]}]));
ok('C Sayısal idrar lökositi (12) WBC olmaz', sonWbc(seri)===7, JSON.stringify(seri.map(x=>x.v)));

// D: "Biyokimya" başlıklı raporda kan lökositi (kullanıcının "biyokimyadaki lökosit"i) WBC olarak okunur
({seri}=wbc([{baslik:'Acil Biyokimya',testler:[{ad:'Lökosit',v:14.2,ham:'14.2',birim:'10^3/µL',ref:'4 - 10',onceki:[]}]}]));
ok('D Biyokimya raporundaki kan lökositi WBC sayılır', sonWbc(seri)===14.2, JSON.stringify(seri.map(x=>x.v)));

// E: idrar bölümünün hemen ardından başlıksız hemogram satırları (birimli) — kan lökositi WBC
t=L.labAyristir([page([[800,[[40,'İdrar Mikroskopisi']]],H(780),[760,[[40,'Lökosit'],[250,'3'],[330,'/HPF']]],[720,[[40,'Lökosit'],[250,'9.6'],[330,'10^3/uL'],[420,'4 - 10']]],[705,[[40,'Trombosit'],[250,'250'],[330,'10^3/uL']]]])]);
({seri,tab}=wbc([{baslik:'Laboratuvar',testler:t}]));
ok('E İdrardan sonra başlıksız hemogram: WBC 9,6, trombosit hemogramda', sonWbc(seri)===9.6 && [...tab.values()].some(e=>e.grup==='Hemogram'&&e.ad==='Trombosit'), [...tab.values()].map(e=>e.grup+':'+e.ad).join(','));

// F: Lökosit esteraz (strip) hemograma düşmez
ok('F "Lökosit esteraz" İdrar grubunda', L.testGrubu({ad:'Lökosit Esteraz',ham:'Pozitif',birim:''},{baslik:'Laboratuvar'})==='İdrar');
// G: tek başına hemogram raporu bozulmaz
ok('G Düz hemogram raporu Hemogram kalır', L.testGrubu({ad:'Lökosit',ham:'6.1',birim:''},{baslik:'Hemogram'})==='Hemogram');
// H: periferik yayma (kan) idrar sayılmaz
ok('H Periferik yayma mikroskopi bölümü idrar sayılmaz', L.testGrubu({ad:'Lökosit',ham:'7.2',birim:'',bolum:'Periferik Yayma Mikroskopisi'},{baslik:'Hematoloji'})!=='İdrar');

// I: özet kutusundaki WBC yalnız Hemogram grubundan gelir
({seri}=wbc([{baslik:'Hemogram',testler:[{ad:'Lökosit',v:6.5,ham:'6.5',birim:'10^3/µL',ref:'',onceki:[]}]},{baslik:'Tam İdrar Tetkiki',testler:[{ad:'Lökosit',v:25,ham:'25',birim:'Leu/µL',ref:'',onceki:[]}]}]));
ok('I Özet WBC yalnız hemogramdan (6,5), grubu Hemogram', sonWbc(seri)===6.5 && seri.every(x=>x.grup==='Hemogram'), JSON.stringify(seri.map(x=>[x.v,x.grup])));
ok('I WBC tanımı yalnız Hemogram grubunu kabul eder', L.ANAHTAR.find(a=>a.k==='WBC').yalniz==='Hemogram');
let bad=0; for(const r of res){ if(!r.ok) bad++; console.log(r.ok?'PASS':'FAIL', r.ad, r.ok?'':'→ '+r.det); }
console.log(`idrar ${res.length-bad}/${res.length}`); process.exitCode=bad?1:0;
