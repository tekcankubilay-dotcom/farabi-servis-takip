// Loads pure parsing functions from the userscript and exposes them.
const fs=require('fs');
module.exports=function load(path){
  const src=fs.readFileSync(path,'utf8').split('\n');
  const idx=(re,from=0)=>{for(let i=from;i<src.length;i++) if(re.test(src[i])) return i; throw new Error('no '+re)};
  const a=idx(/const SAKLAMA_GUN/), b=idx(/if \(typeof pdfjsLib !== 'undefined'\)/);
  const c=idx(/const trDuzelt/), d=idx(/=+ veri modeli: test × gün/);
  const e=d, f=idx(/=+ uyarı kuralları/);
  const code=[
    "const gmGet=(k,d)=>d, gmSet=()=>{}, gmDel=()=>{}, gmList=()=>[]; const S={}; const document=undefined;",
    src.slice(a,b).join('\n'), src.slice(c,d).join('\n'), src.slice(e,f).join('\n'),
    "return {labAyristir,sutunlariBul,num,refAralik,testGrubu,gozlemler,anahtarSeri,ANAHTAR,trDuzelt,typeof_anahtarEslesir: typeof anahtarEslesir!=='undefined'?anahtarEslesir:null};"
  ].join('\n');
  return new Function(code)();
};
