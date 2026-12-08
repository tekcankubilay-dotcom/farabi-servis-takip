// Betiğin başlığını (==UserScript==) okur. Elektron'a bağımlı değildir, testlerde de kullanılır.
'use strict';
const crypto = require('crypto');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

function betikBilgisi(kod) {
  const bas = kod.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  if (!bas) throw new Error('Betik başlığı bulunamadı');
  const satir = ad => [...bas[1].matchAll(new RegExp(`^//\\s*@${ad}\\s+(.+)$`, 'gm'))].map(m => m[1].trim());
  const version = satir('version')[0];
  if (!version) throw new Error('Betik sürümü yok');
  const requires = satir('require').map(r => {
    const [url, frag] = r.split('#');
    const m = frag && frag.match(/^sha256=([0-9a-f]{64})$/);
    return { url, sha256: m ? m[1] : null };
  });
  return { version, name: satir('name')[0] || '', requires, match: satir('match') };
}

// "1.5.10" > "1.5.4" gibi sürüm karşılaştırması
function surumBuyukMu(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

module.exports = { betikBilgisi, surumBuyukMu, sha256 };
