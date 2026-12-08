// Uygulamayı sahte bir portal sayfasıyla açar: betik yükleniyor mu, portalın kendi kodundan ayrı mı,
// veriler şifreli saklanıp yeniden açılışta geri geliyor mu, dış adresler pencerede açılmıyor mu.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const http = require('http');
const path = require('path');
const { _electron: electron } = require('playwright');

const SAYFA = `<!doctype html><html><head><meta charset="utf-8"><title>Hasta Listesi</title></head><body>
<h1>Dr Hasta Listesi</h1>
<div class="hasta-karti" data-name="TEST HASTA BIR" data-oda="512" data-dr="Dr. A"><span class="mn-pill">L1001</span><button onclick="resmiRaporModalAc('anahtar1')">Raporlar</button></div>
<div class="hasta-karti" data-name="TEST HASTA IKI" data-oda="514" data-dr="Dr. A"><span class="mn-pill">L1002</span><button onclick="resmiRaporModalAc('anahtar2')">Raporlar</button></div>
<a id="dis" href="https://example.com/">dış bağlantı</a>
<script>window.portalDegiskeni = 1; function resmiRaporModalAc(){}</script>
</body></html>`;

(async () => {
  const sunucu = http.createServer((req, res) => {
    if (req.url === '/kontrol') { res.end(req.headers.cookie || 'cerez-yok'); return; }
    res.setHeader('Set-Cookie', 'oturum=abc123; Path=/; HttpOnly');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(SAYFA);
  });
  await new Promise(r => sunucu.listen(0, '127.0.0.1', r));
  const adres = `http://127.0.0.1:${sunucu.address().port}/dr_hasta_listesi`;
  const veri = fs.mkdtempSync(path.join(os.tmpdir(), 'htk-uyg-'));
  const ac = () => electron.launch({ executablePath: require('electron'), args: [path.join(__dirname, '..'), '--no-sandbox', '--password-store=basic'], env: { ...process.env, FARABI_TEST_URL: adres, FARABI_VERI_KLASORU: veri } });

  let uyg = await ac();
  let p = await uyg.firstWindow();
  const hatalar = [];
  p.on('console', m => { if (m.type() === 'error') hatalar.push(m.text()); });
  await p.waitForSelector('#ht-fab', { timeout: 20000 });
  console.log('✓ betik yüklendi, Takip düğmesi görünüyor');

  const anaDunya = await p.evaluate(() => [typeof GM_getValue, typeof __htkGM, typeof pdfjsLib, typeof window.portalDegiskeni].join(','));
  assert.strictEqual(anaDunya, 'undefined,undefined,undefined,number');
  console.log('✓ portalın kendi kodu betiği ve depoyu göremiyor');

  const ayrik = await uyg.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScriptInIsolatedWorld(1001, [{ code:
    `Promise.all([typeof pdfjsLib, typeof pdfjsWorker, typeof GM_info, fetch('/kontrol').then(r => r.text())]).then(a => a.join(','))` }]));
  assert.strictEqual(ayrik, 'object,object,object,oturum=abc123');
  console.log('✓ pdf.js yüklü, betik portal oturumuyla (çerezle) istek atabiliyor');

  await p.click('#ht-fab');
  await p.waitForSelector('#ht-tema');
  await p.click('#ht-tema');
  await p.screenshot({ path: path.join(veri, 'ekran-1.png') });
  await p.evaluate(() => { document.getElementById('dis').click(); window.open('https://example.org/', '_blank'); });
  await p.waitForTimeout(500);
  assert.ok(p.url().startsWith('http://127.0.0.1'), 'dış bağlantı pencerede açılmamalı: ' + p.url());
  assert.strictEqual(uyg.windows().length, 1, 'dış adres yeni pencerede açılmamalı');
  console.log('✓ dış bağlantı uygulama penceresinde açılmadı');
  await uyg.close();

  const dosya = path.join(veri, 'veri.sifreli');
  assert.ok(fs.existsSync(dosya), 'veri dosyası yazılmalı');
  assert.ok(!fs.readFileSync(dosya, 'latin1').includes('gece'), 'veri dosyası düz metin olmamalı');
  console.log('✓ veri dosyası şifreli');

  uyg = await ac();
  p = await uyg.firstWindow();
  await p.waitForSelector('#ht-fab', { timeout: 20000 });
  await p.click('#ht-fab');
  await p.waitForSelector('#ht-tema');
  assert.ok(await p.evaluate(() => !!document.querySelector('.gece')), 'gece teması yeniden açılışta korunmalı');
  console.log('✓ ayar yeniden açılışta geri geldi');
  await p.screenshot({ path: path.join(__dirname, '..', 'ekran-test.png') });
  await uyg.close();
  sunucu.close();
  if (hatalar.length) console.log('Konsol hataları:\n' + hatalar.join('\n'));
  console.log('uygulama-test: tamam');
})().catch(e => { console.error(e); process.exit(1); });
