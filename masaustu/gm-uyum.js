// Betiğin beklediği GM_* işlevleri. Betikle aynı ayrık dünyada çalışır; __htkGM köprüsünü kullanır.
'use strict';
module.exports = function gmUyumKodu({ ad, surum, uygulamaSurumu }) {
  return `
var GM_info = { script: { name: ${JSON.stringify(ad)}, version: ${JSON.stringify(surum)} }, scriptHandler: 'Farabi Servis Takip (masaüstü)', version: ${JSON.stringify(uygulamaSurumu)} };
function GM_getValue(k, d) { var v = __htkGM.get(String(k)); if (v == null) return d; try { return JSON.parse(v); } catch (e) { return d; } }
function GM_setValue(k, v) { __htkGM.set(String(k), JSON.stringify(v === undefined ? null : v)); }
function GM_deleteValue(k) { __htkGM.del(String(k)); }
function GM_listValues() { return __htkGM.list(); }
function GM_notification(o) {
  o = typeof o === 'string' ? { text: o } : (o || {});
  var n = new Notification(o.title || 'Servis Takip', { body: o.text || '', requireInteraction: o.timeout === 0 });
  n.onclick = function () { __htkGM.odakla(); if (typeof o.onclick === 'function') o.onclick(); };
}
function GM_xmlhttpRequest(o) {
  __htkGM.istek({ method: o.method || 'GET', url: String(o.url), data: o.data == null ? null : String(o.data), headers: o.headers || {} })
    .then(function (r) { if (o.onload) o.onload(r); }, function (e) { if (o.onerror) o.onerror({ error: String(e) }); });
}
`;
};
