/* Inhaltsskript auf den Portalseiten: erfasst Formularfelder, füllt sie aus, liest Zugangsdaten ab. Sendet nie selbst etwas ab. */
'use strict';
(function () {
  const F = self.HVFelder;
  function mark(doc, map) { Object.keys(map || {}).forEach(k => { const el = doc.querySelector((map[k] || '').split('@')[0]); if (el) { el.style.outline = '2px solid #2f8f46'; el.style.outlineOffset = '1px'; } }); }
  chrome.runtime.onMessage.addListener((m, s, reply) => {
    try {
      if (m.t === 'scan') return reply({ ok: true, felder: F.scan(document), url: location.href, host: location.host, title: document.title });
      if (m.t === 'fill') { const r = F.fill(document, m.map, m.data, m.force); mark(document, m.map); return reply({ ok: true, res: r }); }
      if (m.t === 'lesen') return reply({ ok: true, werte: F.lesen(document, m.map) });
      if (m.t === 'mark') { mark(document, m.map); return reply({ ok: true }); }
      reply({ ok: false, error: 'Unbekannte Nachricht' });
    } catch (e) { reply({ ok: false, error: e.message || String(e) }); }
    return true;
  });
})();
