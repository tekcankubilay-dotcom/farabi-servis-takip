// Farabi Servis Takip — kişisel masaüstü uygulaması (Windows).
// Portalı kendi penceresinde açar, Servis Takip betiğini içine yükler.
// Hasta verileri yalnız bu bilgisayarda, Windows hesabınıza bağlı şifreyle (DPAPI) saklanır.
'use strict';
const { app, BrowserWindow, ipcMain, session, shell, Menu, safeStorage, net, dialog, Notification } = require('electron');
const fs = require('fs');
const path = require('path');
const { Depo } = require('./depo');
const { klasordenOku, yeniSurumuIndir } = require('./guncelle');
const { surumBuyukMu } = require('./betik-bilgi');
const gmUyumKodu = require('./gm-uyum');

const BOLUM = 'persist:farabi';
// Test için yalnız paketlenmemiş sürümde başka adres verilebilir.
const TEST_ADRESI = !app.isPackaged && process.env.FARABI_TEST_URL;
const PORTAL = TEST_ADRESI || 'https://farabidoktor.ktu.edu.tr/';
const PORTAL_HOST = new URL(PORTAL).host;

if (process.env.FARABI_VERI_KLASORU && !app.isPackaged) app.setPath('userData', process.env.FARABI_VERI_KLASORU);
app.setAppUserModelId('tr.edu.ktu.farabi.servistakip');

if (!app.requestSingleInstanceLock()) app.quit();

let pencere = null;
let depo = null;
let ayarlar = { otoGuncelleme: true };
let betikOnbellek = null;

const veriYolu = ad => path.join(app.getPath('userData'), ad);

/* ---------- adres denetimi ---------- */
function adres(u) { try { return new URL(u); } catch (e) { return null; } }
function portalMi(u) {
  const a = adres(u);
  return !!a && a.host === PORTAL_HOST && (a.protocol === 'https:' || (TEST_ADRESI && a.protocol === 'http:'));
}
// Pencere içinde yalnız portal ve KTÜ adresleri açılır (giriş sayfası başka bir KTÜ adresinde olabilir).
function iceridenAcilir(u) {
  if (portalMi(u)) return true;
  const a = adres(u);
  return !!a && a.protocol === 'https:' && (a.hostname === 'ktu.edu.tr' || a.hostname.endsWith('.ktu.edu.tr'));
}
function disaridaAc(u) {
  const a = adres(u);
  if (a && a.protocol === 'https:') shell.openExternal(a.href);
}

/* ---------- ayarlar ---------- */
function ayarlariYukle() {
  try { ayarlar = { ...ayarlar, ...JSON.parse(fs.readFileSync(veriYolu('ayarlar.json'), 'utf8')) }; } catch (e) { /* ilk açılış */ }
}
function ayarlariKaydet() { fs.writeFileSync(veriYolu('ayarlar.json'), JSON.stringify(ayarlar, null, 2)); }

/* ---------- depo ---------- */
async function depoyuAc() {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    dialog.showErrorBox('Şifreleme kullanılamıyor', 'Windows şifreleme hizmetine ulaşılamadı. Hasta verileri şifresiz saklanmayacağı için uygulama kapanıyor.');
    app.exit(1);
    return;
  }
  depo = new Depo(veriYolu('veri.sifreli'), {
    sifrele: s => safeStorage.encryptStringAsync(s),
    coz: async b => (await safeStorage.decryptStringAsync(b)).result,
  });
  try { await depo.yukle(); } catch (e) {
    const bozuk = veriYolu(`veri.okunamadi-${Date.now()}`);
    try { fs.renameSync(veriYolu('veri.sifreli'), bozuk); } catch (_) { /* yok */ }
    depo.veri.clear();
    dialog.showErrorBox('Kayıtlı veri okunamadı', 'Önceki veriler açılamadı (başka bir Windows hesabında oluşturulmuş olabilir). Boş bir depoyla başlanıyor; eski dosya silinmedi:\n' + bozuk);
  }
}

/* ---------- betik ---------- */
function betigiHazirla() {
  const paketteki = klasordenOku(path.join(__dirname, 'betik'));
  const indirilen = klasordenOku(veriYolu('betik'));
  const secilen = indirilen && (!paketteki || surumBuyukMu(indirilen.bilgi.version, paketteki.bilgi.version)) ? indirilen : paketteki;
  if (!secilen) { betikOnbellek = null; return; }
  betikOnbellek = {
    surum: secilen.bilgi.version,
    parcalar: [
      { code: gmUyumKodu({ ad: secilen.bilgi.name, surum: secilen.bilgi.version, uygulamaSurumu: app.getVersion() }), url: 'servis-takip://gm-uyum.js' },
      ...secilen.kutuphaneler.map(k => ({ code: k.kod, url: 'servis-takip://' + k.ad })),
      { code: secilen.kod, url: 'servis-takip://farabi-servis-takip.user.js' },
    ],
  };
}

async function guncellemeDenetle(elle) {
  try {
    const s = await yeniSurumuIndir({ getir: u => net.fetch(u, { cache: 'no-store' }), klasor: veriYolu('betik'), mevcutSurum: betikOnbellek ? betikOnbellek.surum : '0' });
    if (s.yeni) {
      betigiHazirla();
      const n = new Notification({ title: 'Servis Takip güncellendi', body: `Betik ${s.surum} indirildi. Sayfa yenilenince geçerli olur.` });
      n.on('click', () => pencere && pencere.webContents.reload());
      n.show();
    } else if (elle) {
      dialog.showMessageBox(pencere, { message: `Betik güncel (${betikOnbellek ? betikOnbellek.surum : '?'}).` });
    }
  } catch (e) {
    if (elle) dialog.showMessageBox(pencere, { type: 'warning', message: 'Güncelleme denetlenemedi', detail: String(e.message || e) });
  }
}

/* ---------- köprü (preload ↔ ana süreç) ---------- */
function portalGondericisi(e) {
  const u = e.senderFrame && e.senderFrame.url;
  return portalMi(u);
}
ipcMain.on('htk:portal-mi', (e, u) => { e.returnValue = portalMi(u) && portalGondericisi(e); });
ipcMain.on('htk:betik', e => { e.returnValue = portalGondericisi(e) && betikOnbellek ? betikOnbellek.parcalar : null; });
ipcMain.on('htk:get', (e, k) => { e.returnValue = portalGondericisi(e) ? depo.get(String(k)) : null; });
ipcMain.on('htk:set', (e, k, v) => { if (portalGondericisi(e) && typeof v === 'string') depo.set(String(k), v); e.returnValue = true; });
ipcMain.on('htk:del', (e, k) => { if (portalGondericisi(e)) depo.del(String(k)); e.returnValue = true; });
ipcMain.on('htk:list', e => { e.returnValue = portalGondericisi(e) ? depo.list() : []; });
ipcMain.on('htk:odakla', () => { if (pencere) { if (pencere.isMinimized()) pencere.restore(); pencere.show(); pencere.focus(); } });
// Betiğin dışarıya tek isteği: isteğe bağlı ntfy bildirimi (hasta adı içermez). Başka adrese izin yok.
ipcMain.handle('htk:istek', async (e, o) => {
  if (!portalGondericisi(e)) throw new Error('izin yok');
  const a = adres(o && o.url);
  if (!a || a.protocol !== 'https:' || a.host !== 'ntfy.sh' || o.method !== 'POST') throw new Error('Bu adrese istek yapılamaz');
  const r = await net.fetch(a.href, { method: 'POST', body: o.data || '', headers: o.headers || {} });
  return { status: r.status, responseText: await r.text() };
});

/* ---------- pencere ---------- */
function webAyarlari() {
  return {
    partition: BOLUM,
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    webviewTag: false,
    spellcheck: false,
  };
}

function guvenlikKur() {
  const ses = session.fromPartition(BOLUM);
  // Yalnız bildirim izni verilir (kamera, mikrofon, konum vb. hayır).
  ses.setPermissionRequestHandler((wc, izin, cb) => cb(izin === 'notifications' || izin === 'clipboard-sanitized-write'));
  ses.setPermissionCheckHandler((wc, izin) => izin === 'notifications' || izin === 'clipboard-sanitized-write');

  app.on('web-contents-created', (_, wc) => {
    wc.on('will-navigate', (e, u) => { if (!iceridenAcilir(u)) { e.preventDefault(); disaridaAc(u); } });
    wc.on('will-redirect', (e, u) => { if (!iceridenAcilir(u)) { e.preventDefault(); disaridaAc(u); } });
    wc.on('will-attach-webview', e => e.preventDefault());
    wc.setWindowOpenHandler(({ url }) => {
      if (iceridenAcilir(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: webAyarlari() } };
      disaridaAc(url);
      return { action: 'deny' };
    });
  });
}

function menuKur() {
  const wc = () => BrowserWindow.getFocusedWindow() && BrowserWindow.getFocusedWindow().webContents;
  const sablon = [
    { label: 'Dosya', submenu: [
      { label: 'Ana sayfa', accelerator: 'Alt+Home', click: () => pencere && pencere.loadURL(PORTAL) },
      { label: 'Yenile', accelerator: 'F5', click: () => wc() && wc().reload() },
      { type: 'separator' },
      { label: 'Çıkış', role: 'quit' },
    ] },
    { label: 'Düzen', submenu: [
      { role: 'undo', label: 'Geri al' }, { role: 'redo', label: 'Yinele' }, { type: 'separator' },
      { role: 'cut', label: 'Kes' }, { role: 'copy', label: 'Kopyala' }, { role: 'paste', label: 'Yapıştır' }, { role: 'selectAll', label: 'Tümünü seç' },
    ] },
    { label: 'Görünüm', submenu: [
      { label: 'Geri', accelerator: 'Alt+Left', click: () => wc() && wc().navigationHistory.canGoBack() && wc().navigationHistory.goBack() },
      { label: 'İleri', accelerator: 'Alt+Right', click: () => wc() && wc().navigationHistory.canGoForward() && wc().navigationHistory.goForward() },
      { type: 'separator' },
      { role: 'zoomIn', label: 'Büyüt' }, { role: 'zoomOut', label: 'Küçült' }, { role: 'resetZoom', label: 'Gerçek boyut' },
      { role: 'togglefullscreen', label: 'Tam ekran' },
      ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: 'Geliştirici araçları' }]),
    ] },
    { label: 'Yardım', submenu: [
      { label: 'Betik güncellemesini denetle', click: () => guncellemeDenetle(true) },
      { label: 'Betiği kendiliğinden güncelle', type: 'checkbox', checked: ayarlar.otoGuncelleme, click: m => { ayarlar.otoGuncelleme = m.checked; ayarlariKaydet(); } },
      { type: 'separator' },
      { label: 'Tüm hasta verilerini sil…', click: async () => {
        const { response } = await dialog.showMessageBox(pencere, { type: 'warning', buttons: ['Vazgeç', 'Sil'], defaultId: 0, cancelId: 0, message: 'Bu bilgisayardaki tüm Servis Takip verileri silinsin mi?', detail: 'Takip listesi, okunan raporlar ve ayarlar silinir. Portal oturumu da kapatılır. Geri alınamaz.' });
        if (response !== 1) return;
        await depo.temizle();
        await session.fromPartition(BOLUM).clearStorageData();
        await session.fromPartition(BOLUM).clearCache();
        pencere.loadURL(PORTAL);
      } },
      { type: 'separator' },
      { label: 'Hakkında', click: () => dialog.showMessageBox(pencere, {
        message: 'Farabi Servis Takip (masaüstü)',
        detail: `Uygulama ${app.getVersion()} · Betik ${betikOnbellek ? betikOnbellek.surum : '?'}\n\nVeriler yalnız bu bilgisayarda, Windows hesabınıza bağlı şifreyle saklanır:\n${veriYolu('veri.sifreli')}`,
      }) },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(sablon));
}

function pencereAc() {
  pencere = new BrowserWindow({ width: 1400, height: 900, show: false, title: 'Farabi Servis Takip', icon: path.join(__dirname, 'simge.png'), backgroundColor: '#ffffff', webPreferences: webAyarlari() });
  pencere.once('ready-to-show', () => { pencere.maximize(); pencere.show(); });
  pencere.on('closed', () => { pencere = null; });
  pencere.loadURL(PORTAL);
}

app.on('second-instance', () => { if (pencere) { if (pencere.isMinimized()) pencere.restore(); pencere.focus(); } });

app.whenReady().then(async () => {
  ayarlariYukle();
  await depoyuAc();
  if (!depo) return;
  betigiHazirla();
  guvenlikKur();
  menuKur();
  pencereAc();
  if (ayarlar.otoGuncelleme && !TEST_ADRESI) setTimeout(() => guncellemeDenetle(false), 5000);
});

let kapaniyor = false;
app.on('window-all-closed', () => app.quit());
app.on('before-quit', async e => {
  if (kapaniyor) return;
  e.preventDefault();
  kapaniyor = true;
  try { if (depo) await depo.kaydet(); } catch (err) { console.error(err); }
  // Açılan raporların (PDF) tarayıcı önbelleğinde kalmaması için.
  try { await session.fromPartition(BOLUM).clearCache(); } catch (err) { /* önemli değil */ }
  app.quit();
});
