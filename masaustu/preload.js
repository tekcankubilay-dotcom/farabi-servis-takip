// Portal sayfasına betiği, sayfanın kendi kodundan ayrı bir "dünyada" (Tampermonkey gibi) yükler.
// Portalın kendi JavaScript'i betiğin değişkenlerine ve depoya erişemez.
'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

const DUNYA = 1001;

if (window === window.top && ipcRenderer.sendSync('htk:portal-mi', location.href)) {
  contextBridge.exposeInIsolatedWorld(DUNYA, '__htkGM', {
    get: k => ipcRenderer.sendSync('htk:get', k),
    set: (k, v) => ipcRenderer.sendSync('htk:set', k, v),
    del: k => ipcRenderer.sendSync('htk:del', k),
    list: () => ipcRenderer.sendSync('htk:list'),
    istek: o => ipcRenderer.invoke('htk:istek', o),
    odakla: () => ipcRenderer.send('htk:odakla'),
  });

  const yukle = () => {
    const parcalar = ipcRenderer.sendSync('htk:betik');
    if (!parcalar) return;
    webFrame.executeJavaScriptInIsolatedWorld(DUNYA, parcalar)
      .catch(e => console.error('[Servis Takip] betik çalışmadı:', e));
  };
  // @run-at document-idle
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', yukle, { once: true });
  else yukle();
}
