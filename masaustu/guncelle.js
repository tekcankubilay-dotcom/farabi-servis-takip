// Betiğin yeni sürümünü depodan indirir (Tampermonkey'in otomatik güncellemesiyle aynı kaynak).
// pdf.js gibi kütüphaneler yalnız betikte yazan parmak iziyle (sha256) tutuşursa kabul edilir.
'use strict';
const fs = require('fs');
const path = require('path');
const { betikBilgisi, surumBuyukMu, sha256 } = require('./betik-bilgi');

const BETIK_ADRESI = 'https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/main/farabi-servis-takip.user.js';
const IZINLI_ON_EK = 'https://raw.githubusercontent.com/tekcankubilay-dotcom/farabi-servis-takip/';
const BETIK_DOSYA = 'farabi-servis-takip.user.js';

// Bir klasördeki betiği ve kütüphanelerini okur; eksik ya da bozuksa null.
function klasordenOku(klasor) {
  try {
    const kod = fs.readFileSync(path.join(klasor, BETIK_DOSYA), 'utf8');
    const bilgi = betikBilgisi(kod);
    const kutuphaneler = bilgi.requires.map(r => {
      const ad = path.basename(new URL(r.url).pathname);
      const icerik = fs.readFileSync(path.join(klasor, ad));
      if (!r.sha256 || sha256(icerik) !== r.sha256) throw new Error(ad + ' parmak izi tutmuyor');
      return { ad, kod: icerik.toString('utf8') };
    });
    return { bilgi, kod, kutuphaneler };
  } catch (e) { return null; }
}

async function yeniSurumuIndir({ getir, klasor, mevcutSurum }) {
  const yanit = await getir(BETIK_ADRESI);
  if (!yanit.ok) throw new Error('Betik indirilemedi: HTTP ' + yanit.status);
  const kod = await yanit.text();
  const bilgi = betikBilgisi(kod);
  if (!surumBuyukMu(bilgi.version, mevcutSurum)) return { yeni: false, surum: bilgi.version };
  if (!bilgi.match.some(m => m.startsWith('https://farabidoktor.ktu.edu.tr/'))) throw new Error('Beklenmeyen betik (@match)');

  const gecici = klasor + '.indiriliyor';
  fs.rmSync(gecici, { recursive: true, force: true });
  fs.mkdirSync(gecici, { recursive: true });
  for (const r of bilgi.requires) {
    if (!r.url.startsWith(IZINLI_ON_EK)) throw new Error('Kütüphane bu depodan değil: ' + r.url);
    if (!r.sha256) throw new Error('Kütüphanenin parmak izi yok: ' + r.url);
    const y = await getir(r.url);
    if (!y.ok) throw new Error('Kütüphane indirilemedi: ' + r.url);
    const icerik = Buffer.from(await y.arrayBuffer());
    if (sha256(icerik) !== r.sha256) throw new Error('Kütüphane parmak izi tutmuyor: ' + r.url);
    fs.writeFileSync(path.join(gecici, path.basename(new URL(r.url).pathname)), icerik);
  }
  fs.writeFileSync(path.join(gecici, BETIK_DOSYA), kod);
  if (!klasordenOku(gecici)) throw new Error('İndirilen betik okunamadı');
  fs.rmSync(klasor, { recursive: true, force: true });
  fs.renameSync(gecici, klasor);
  return { yeni: true, surum: bilgi.version };
}

module.exports = { klasordenOku, yeniSurumuIndir, BETIK_ADRESI };
