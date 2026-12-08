// Depo: şifreli yazma, yeniden açma, düz metin sızmaması.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Depo } = require('../depo');
const { betikBilgisi, surumBuyukMu } = require('../betik-bilgi');
const { klasordenOku } = require('../guncelle');

const anahtar = 0x5a;
const sifrele = async s => Buffer.from(Buffer.from(s, 'utf8').map(b => b ^ anahtar));
const coz = async b => Buffer.from(b.map(x => x ^ anahtar)).toString('utf8');

(async () => {
const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'depo-'));
const dosya = path.join(klasor, 'veri.sifreli');
const d = new Depo(dosya, { sifrele, coz });
d.set('hasta:L123', JSON.stringify({ ad: 'DENEME HASTA', oda: '512' }));
d.set('tema', '"gece"');
d.del('yok');
await d.kaydet();
assert.ok(!fs.readFileSync(dosya, 'utf8').includes('DENEME'), 'dosyada düz metin olmamalı');
assert.ok(!fs.existsSync(dosya + '.yaziliyor'));
const d2 = (await new Depo(dosya, { sifrele, coz }).yukle());
assert.deepStrictEqual(d2.list().sort(), ['hasta:L123', 'tema']);
assert.strictEqual(JSON.parse(d2.get('hasta:L123')).oda, '512');
assert.strictEqual(d2.get('yok'), null);
d2.del('tema'); await d2.kaydet();
assert.deepStrictEqual((await new Depo(dosya, { sifrele, coz }).yukle()).list(), ['hasta:L123']);
assert.throws(() => d2.set('x', { nesne: 1 }), TypeError);
await d2.temizle();
assert.deepStrictEqual((await new Depo(dosya, { sifrele, coz }).yukle()).list(), []);

assert.ok(surumBuyukMu('1.5.10', '1.5.4'));
assert.ok(!surumBuyukMu('1.5.4', '1.5.4'));
assert.ok(!surumBuyukMu('1.4.9', '1.5.0'));

const paketteki = klasordenOku(path.join(__dirname, '..', 'betik'));
assert.ok(paketteki, 'paketteki betik okunmalı');
assert.strictEqual(paketteki.kutuphaneler.length, 2);
// Kütüphane değiştirilmişse reddedilmeli
const bozuk = fs.mkdtempSync(path.join(os.tmpdir(), 'betik-'));
for (const f of fs.readdirSync(path.join(__dirname, '..', 'betik'))) fs.copyFileSync(path.join(__dirname, '..', 'betik', f), path.join(bozuk, f));
fs.appendFileSync(path.join(bozuk, 'pdf.min.js'), '\n;window.kotu=1;');
assert.strictEqual(klasordenOku(bozuk), null, 'parmak izi tutmayan kütüphane reddedilmeli');
assert.strictEqual(betikBilgisi(paketteki.kod).match[0], 'https://farabidoktor.ktu.edu.tr/*');

console.log('depo-test: tamam');
})().catch(e => { console.error(e); process.exit(1); });
