/* Hintergrund: spricht mit dem Server der Verwaltung. Server-Adresse und Erweiterungsschlüssel liegen nur im Speicher der Erweiterung. */
'use strict';
const ST = () => new Promise(r => chrome.storage.local.get(['url', 'key'], r));
async function api(method, pfad, body) {
  const s = await ST(); if (!s.url || !s.key) throw new Error('Erst Server-Adresse und Erweiterungsschlüssel eintragen (Reiter „Server“).');
  const r = await fetch(s.url.replace(/\/$/, '') + pfad, { method, headers: { 'Content-Type': 'application/json', 'X-HV-Ext': s.key, 'X-HV': '1' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || ('Server antwortet mit ' + r.status));
  return j;
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    try {
      if (m.t === 'api') return reply({ ok: true, data: await api(m.method || 'GET', m.pfad, m.body) });
      if (m.t === 'setup') { await new Promise(r => chrome.storage.local.set({ url: String(m.url || '').trim(), key: String(m.key || '').trim() }, r)); return reply({ ok: true }); }
      if (m.t === 'get') return reply({ ok: true, data: await ST() });
      reply({ ok: false, error: 'Unbekannte Nachricht' });
    } catch (e) { reply({ ok: false, error: e.message || String(e) }); }
  })();
  return true;
});
