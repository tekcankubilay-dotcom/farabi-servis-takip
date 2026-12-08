const fs=require('fs'); const s=fs.readFileSync(process.argv[2]||'farabi-servis-takip.user.js','utf8');
// İki sekmenin aynı anda güncelleme başlatmasını taklit eder: yalnızca biri kilidi almalı.
const blok=s.slice(s.indexOf('  const SEKME ='), s.indexOf("  window.addEventListener('pagehide'"));
const store={};
const sekme=()=>new Function('gmGet','gmSet','gmDel','sleep','K', blok+'; return {kilitAl,kilitTazele,kilitBirak,kilitSahibi};')(
  (k,d)=>k in store?JSON.parse(store[k]):d,(k,v)=>{store[k]=JSON.stringify(v)},k=>{delete store[k]},ms=>new Promise(r=>setTimeout(r,ms)),{kilit:'guncellemeKilidi'});
(async()=>{
  let ok=0,n=0; const as=(c,m)=>{n++; if(c) ok++; else console.log('FAIL',m)};
  for(let i=0;i<20;i++){ const a=sekme(),b=sekme(); const [x,y]=await Promise.all([a.kilitAl(),b.kilitAl()]); as(x!==y,'aynı anda yalnız biri kazanır'); (x?a:b).kilitBirak(); }
  const a=sekme(),b=sekme(); as(await a.kilitAl(),'a alır'); as(!(await b.kilitAl()),'b bekler');
  a.kilitBirak(); as(await b.kilitAl(),'bırakınca b alır'); b.kilitBirak();
  store.guncellemeKilidi=JSON.stringify({id:'eski',t:Date.now()-4*60000}); as(await a.kilitAl(),'bayat kilit geçersiz'); a.kilitBirak();
  console.log(`kilit ${ok}/${n}`);
})();
