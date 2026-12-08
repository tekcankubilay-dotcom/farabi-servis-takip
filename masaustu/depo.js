// Betiğin GM_* deposu. Değerler bellekte tutulur, diske şifreli yazılır.
// Şifreleme işlevleri (Promise döndürür) dışarıdan verilir: uygulamada Electron safeStorage (Windows'ta DPAPI, Windows hesabınıza bağlı).
'use strict';
const fs = require('fs');
const path = require('path');

class Depo {
  constructor(dosya, { sifrele, coz, gecikme = 800 }) {
    this.dosya = dosya;
    this.sifrele = sifrele;
    this.coz = coz;
    this.gecikme = gecikme;
    this.veri = new Map();
    this.zamanlayici = null;
    this.yazim = Promise.resolve(); // yazmalar sırayla yapılır
  }

  async yukle() {
    if (!fs.existsSync(this.dosya)) return this;
    const duz = await this.coz(fs.readFileSync(this.dosya));
    const nesne = JSON.parse(duz);
    this.veri = new Map(Object.entries(nesne));
    return this;
  }

  // Değerler JSON metni olarak gelir ve öyle döner.
  get(k) { return this.veri.has(k) ? this.veri.get(k) : null; }
  set(k, json) {
    if (typeof k !== 'string' || typeof json !== 'string') throw new TypeError('anahtar ve değer metin olmalı');
    this.veri.set(k, json); this.planla();
  }
  del(k) { if (this.veri.delete(k)) this.planla(); }
  list() { return [...this.veri.keys()]; }
  temizle() { this.veri.clear(); return this.kaydet(); }

  planla() {
    if (this.zamanlayici) return;
    this.zamanlayici = setTimeout(() => { this.zamanlayici = null; this.kaydet(); }, this.gecikme);
  }

  kaydet() {
    if (this.zamanlayici) { clearTimeout(this.zamanlayici); this.zamanlayici = null; }
    const metin = JSON.stringify(Object.fromEntries(this.veri));
    this.yazim = this.yazim.then(async () => {
      const sifreli = await this.sifrele(metin);
      fs.mkdirSync(path.dirname(this.dosya), { recursive: true });
      const gecici = this.dosya + '.yaziliyor';
      fs.writeFileSync(gecici, sifreli);
      fs.renameSync(gecici, this.dosya); // yarım yazılmış dosya kalmasın
    }).catch(e => { console.error('[depo] kaydedilemedi:', e); });
    return this.yazim;
  }
}

module.exports = { Depo };
