// Depodaki güncel betiği ve pdf.js dosyalarını uygulamaya kopyalar; pdf.js parmak izlerini betikteki @require satırlarıyla karşılaştırır.
'use strict';
const fs = require('fs');
const path = require('path');
const { betikBilgisi, sha256 } = require('../betik-bilgi');

const kok = path.join(__dirname, '..', '..');
const hedef = path.join(__dirname, '..', 'betik');
fs.mkdirSync(hedef, { recursive: true });

const betik = fs.readFileSync(path.join(kok, 'farabi-servis-takip.user.js'), 'utf8');
const bilgi = betikBilgisi(betik);
for (const r of bilgi.requires) {
  const dosya = path.basename(new URL(r.url).pathname);
  const icerik = fs.readFileSync(path.join(kok, 'kutuphane', dosya));
  if (r.sha256 && sha256(icerik) !== r.sha256) throw new Error(`${dosya} parmak izi tutmuyor`);
  fs.writeFileSync(path.join(hedef, dosya), icerik);
}
fs.writeFileSync(path.join(hedef, 'farabi-servis-takip.user.js'), betik);
console.log(`Betik ${bilgi.version} kopyalandı (${bilgi.requires.length} kütüphane doğrulandı).`);
