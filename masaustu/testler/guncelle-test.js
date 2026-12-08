// Betik güncellemesi: yeni sürüm kurulur; parmak izi tutmayan kütüphane ya da başka depo reddedilir.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { yeniSurumuIndir, klasordenOku, BETIK_ADRESI } = require('../guncelle');

const paket = path.join(__dirname, '..', 'betik');
const asil = fs.readFileSync(path.join(paket, 'farabi-servis-takip.user.js'), 'utf8');
const asilSurum = asil.match(/@version\s+(\S+)/)[1];
const kutuphane = ad => fs.readFileSync(path.join(paket, ad));
const yanit = b => ({ ok: true, status: 200, text: async () => b.toString(), arrayBuffer: async () => Buffer.from(b) });

function sahteGetir(betik, degistir = {}) {
  return async u => {
    if (u === BETIK_ADRESI) return yanit(betik);
    const ad = path.basename(new URL(u).pathname);
    return yanit(degistir[ad] || kutuphane(ad));
  };
}

(async () => {
  const yeni = asil.replace(/@version\s+\S+/, '@version 9.9.9');
  const klasor = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gunc-')), 'betik');

  let s = await yeniSurumuIndir({ getir: sahteGetir(asil), klasor, mevcutSurum: asilSurum });
  assert.deepStrictEqual(s, { yeni: false, surum: asilSurum });
  assert.ok(!fs.existsSync(klasor));

  s = await yeniSurumuIndir({ getir: sahteGetir(yeni), klasor, mevcutSurum: asilSurum });
  assert.strictEqual(s.yeni, true);
  assert.strictEqual(klasordenOku(klasor).bilgi.version, '9.9.9');

  const dahaYeni = asil.replace(/@version\s+\S+/, '@version 10.0.0');
  await assert.rejects(yeniSurumuIndir({ getir: sahteGetir(dahaYeni, { 'pdf.min.js': Buffer.from('kotu kod') }), klasor, mevcutSurum: '9.9.9' }), /parmak izi/);
  assert.strictEqual(klasordenOku(klasor).bilgi.version, '9.9.9', 'başarısız güncelleme eskisini bozmamalı');

  const baskaDepo = dahaYeni.replace(/raw\.githubusercontent\.com\/tekcankubilay-dotcom\/farabi-servis-takip\/main\/kutuphane\/pdf\.min\.js/, 'raw.githubusercontent.com/baskasi/x/main/pdf.min.js');
  await assert.rejects(yeniSurumuIndir({ getir: sahteGetir(baskaDepo), klasor, mevcutSurum: '9.9.9' }), /bu depodan değil/);

  const baskaSite = dahaYeni.replace('@match        https://farabidoktor.ktu.edu.tr/*', '@match        https://kotu.example/*');
  await assert.rejects(yeniSurumuIndir({ getir: sahteGetir(baskaSite), klasor, mevcutSurum: '9.9.9' }), /@match/);
  console.log('guncelle-test: tamam');
})().catch(e => { console.error(e); process.exit(1); });
