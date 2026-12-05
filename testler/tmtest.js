const L=require(require('path').join(__dirname,'tmharness.js'))(process.argv[2]);
// Build a page: rows of [y, [[x, text],...]] -> satirlar structure like pdfSatirlar output
function page(rows){ const items=[]; for(const [y,cells] of rows) for(const [x,s] of cells) items.push({s,x,y}); items.sort((a,b)=>b.y-a.y||a.x-b.x);
  const sat=[]; for(const it of items){const son=sat.at(-1); if(son&&Math.abs(son.y-it.y)<=3) son.items.push(it); else sat.push({y:it.y,items:[it]});} sat.forEach(s=>s.items.sort((a,b)=>a.x-b.x)); return sat; }
const H=y=>[y,[[40,'Tetkik Adı'],[250,'Sonuç'],[330,'Birim'],[420,'Referans Aralığı']]];
const res=[]; const ok=(ad,c,det='')=>res.push({ad,ok:!!c,det});
const names=t=>t.map(x=>x.ad+'='+(x.v??x.ham));
// 1 basic
let t=L.labAyristir([page([[800,[[40,'Biyokimya']]],H(780),[760,[[40,'Glukoz'],[250,'96'],[330,'mg/dL'],[420,'70 - 110']]],[745,[[40,'Kreatinin'],[250,'0.84'],[330,'mg/dL'],[420,'0.67 - 1.17']]]])]);
ok('1 Temel tablo: 2 test okunur', t.length===2, names(t));
// 2 long right-aligned value starting left of header
t=L.labAyristir([page([H(780),[760,[[40,'Amilaz'],[236,'2840'],[330,'U/L'],[420,'28 - 100']]],[745,[[40,'Lipaz'],[250,'910'],[330,'U/L'],[420,'13 - 60']]]])]);
ok('2 Sağa yaslı uzun değer (Amilaz 2840) kaybolmaz', t.some(x=>x.ad==='Amilaz'&&x.v===2840), names(t));
// 3 result baseline shifted 4 units (bold/flag font)
t=L.labAyristir([page([H(780),[760,[[40,'Potasyum']]],[756,[[250,'5.8'],[330,'mmol/L'],[420,'3.5 - 5.1']]],[740,[[40,'Sodyum'],[250,'127'],[330,'mmol/L'],[420,'136 - 145']]]])]);
ok('3 Değer satırı 4 birim kaymış (Potasyum 5.8) kaybolmaz', t.some(x=>x.ad==='Potasyum'&&x.v===5.8), names(t));
// 4 section after Onaylayan without header on same page
t=L.labAyristir([page([[800,[[40,'Kan Gazı']]],H(780),[760,[[40,'pH'],[250,'7.31'],[420,'7.35 - 7.45']]],[740,[[40,'Onaylayan: Uzm. Dr. X']]],[720,[[40,'Hemogram']]],[700,[[40,'Lökosit'],[250,'16.3'],[330,'10^3/uL'],[420,'4 - 10']]],[685,[[40,'Hemoglobin'],[250,'9.9'],[330,'g/dL'],[420,'12 - 17']]]])]);
ok('4 "Onaylayan" satırından sonra başlıksız gelen Hemogram bölümü okunur', t.some(x=>x.ad==='Lökosit')&&t.some(x=>x.ad==='Hemoglobin'), names(t));
// 5 text result & limit value
t=L.labAyristir([page([H(780),[760,[[40,'Potasyum'],[250,'Hemolizli'],[420,'3.5 - 5.1']]],[745,[[40,'CRP'],[250,'<5'],[330,'mg/L'],[420,'0 - 5']]],[730,[[40,'Glukoz'],[250,'96'],[330,'mg/dL']]]])]);
ok('5 Metin sonuç (Hemolizli) ve "<5" alınır', t.some(x=>x.ad==='Potasyum'&&x.ham==='Hemolizli')&&t.some(x=>x.ad==='CRP'&&x.v===5), names(t));
// 6 continuation page without header
t=L.labAyristir([page([H(780),[760,[[40,'Glukoz'],[250,'96'],[330,'mg/dL']]]]), page([[790,[[40,'ALT'],[250,'47'],[330,'U/L'],[420,'0 - 41']]]])]);
ok('6 Başlıksız devam sayfası okunur', t.some(x=>x.ad==='ALT'), names(t));
// 7 Turkish uppercase names -> key tests
function seri(ad,grupAd){ const h={raporlar:{a:{tur:'LAB',baslik:grupAd||'Biyokimya',zaman:Date.now(),no:'1',testler:[{ad,v:1.5,ham:'1.5',birim:'',ref:'',onceki:[]}]}}}; const tab=L.gozlemler(h); return tab; }
const keyFor=(ad,g)=>{ const tab=seri(ad,g); return L.ANAHTAR.filter(a=>L.anahtarSeri(tab,a.k).length).map(a=>a.k); };
for (const [ad,exp,g] of [['KREATİNİN','Kre'],['Kreatinin (Serum)','Kre'],['LÖKOSİT','WBC','Hemogram'],['HEMOGLOBİN','Hb','Hemogram'],['TROMBOSİT','PLT','Hemogram'],['ALBÜMİN','Alb'],['TOTAL BİLİRUBİN','T.bil'],['Bilirubin, Total','T.bil'],['Sodyum (Na)','Na'],['POTASYUM (K)','K'],['C-Reaktif Protein','CRP'],['PROKALSİTONİN','PCT'],['LAKTAT','Laktat']])
  { const k=keyFor(ad,g); ok(`7 "${ad}" → ${exp} olarak tanınır`, k.includes(exp), k.join(',')||'tanınmadı'); }
let bad=0; for(const r of res){ if(!r.ok) bad++; console.log(r.ok?'PASS':'FAIL', r.ad, r.ok?'':'→ '+r.det); }
console.log(`${res.length-bad}/${res.length} geçti`); process.exitCode=bad?1:0;
// --- regresyon: yanlış eşleşme / yanlış birleştirme olmamalı
const res2=[]; const ok2=(ad,c,det='')=>res2.push({ad,ok:!!c,det});
for (const [ad,g,notK] of [['eGFR (Kreatinin)',null,'Kre'],['Kreatinin Klirensi',null,'Kre'],['Kreatinin (İdrar)','İdrar','Kre'],['Hemoglobin A1c',null,'Hb'],['Potasyum (İdrar)','İdrar','K']])
  { const k=keyFor(ad,g); ok2(`8 "${ad}" yanlışlıkla ${notK} sayılmaz`, !k.includes(notK), k.join(',')); }
t=L.labAyristir([page([H(780),[760,[[40,'Glomerüler Filtrasyon']]],[750,[[40,'Hızı (eGFR)'],[250,'78'],[330,'mL/dk']]],[735,[[40,'Glukoz'],[250,'96'],[330,'mg/dL']]],[700,[[40,'Onaylayan: Dr. X']]],[690,[[40,'KTÜ Farabi Hastanesi'],[250,'0462 377']]]])]);
ok2('9 Satır kaydırmalı ad ve sonraki test bozulmaz, imza altı okunmaz', t.length===2 && t.some(x=>x.ad==='Hızı (eGFR)'&&x.v===78) && t.some(x=>x.ad==='Glukoz'&&x.v===96), names(t));
t=L.labAyristir([page([H(780),[760,[[40,'Not: hemoliz']]],[745,[[40,'Sodyum'],[250,'138']]],[738,[[250,'4.1'],[330,'mmol/L']]]])]);
ok2('10 Değeri olmayan not satırı sonraki testi çalmaz', t.some(x=>x.ad==='Sodyum'&&x.v===138) && !t.some(x=>x.ad==='Not: hemoliz'), names(t));
let bad2=0; for(const r of res2){ if(!r.ok) bad2++; console.log(r.ok?'PASS':'FAIL', r.ad, r.ok?'':'→ '+r.det); }
console.log(`regresyon ${res2.length-bad2}/${res2.length}`); if(bad2) process.exitCode=1;
