'use strict';
const F = self.HVFelder, $ = i => document.getElementById(i), E = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const bg = m => new Promise(r => chrome.runtime.sendMessage(m, r));
const api = (method, pfad, body) => bg({ t: 'api', method, pfad, body }).then(r => { if (!r || !r.ok) throw new Error(r ? r.error : 'Keine Antwort'); return r.data; });
const S = { tab: null, portal: null, felder: [], url: '', map: {}, zu: null, ex: [], smap: {} };
async function tabMsg(m) { if (!S.tab) throw new Error('Kein Tab'); return new Promise(r => chrome.tabs.sendMessage(S.tab.id, m, x => r(chrome.runtime.lastError ? { ok: false, error: 'Auf dieser Seite läuft die Erweiterung nicht (kein Portal oder Seite neu laden).' } : x))); }
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { document.querySelectorAll('nav button,section').forEach(x => x.classList.remove('on')); b.classList.add('on'); $(b.dataset.s).classList.add('on'); });
const FS = (id, t, cls) => { const el = $(id); el.className = cls || 'mu'; el.textContent = t; };
async function scan() { const r = await tabMsg({ t: 'scan' }); if (!r.ok) throw new Error(r.error); S.felder = r.felder; S.url = r.url; return r; }
function feldOpt(sel) { return '<option value="">–</option>' + S.felder.map(f => `<option value="${E(f.sel)}" ${f.sel === sel ? 'selected' : ''}>${E((f.label || f.name || f.type).slice(0, 60))}${f.req ? ' *' : ''}</option>`).join(''); }
function mapTable() {
  $('m_tbl').innerHTML = F.ZIEL.map(z => `<tr><td>${E(z[1])}</td><td><select data-k="${z[0]}">${feldOpt(S.map[z[0]])}</select></td></tr>`).join('');
  const p = F.pruefen(S.map, S.felder);
  FS('m_chk', S.felder.length ? (p.fehlt.length ? 'Nicht mehr auf der Seite: ' + p.fehlt.join(', ') + '. ' : '') + (p.pflicht.length ? 'Pflichtfelder der Seite ohne Zuordnung: ' + p.pflicht.map(f => f.label || f.name).join(', ') : (p.fehlt.length ? '' : 'Zuordnung passt zur Seite.')) : 'Erst die Felder der Seite erfassen.', p.fehlt.length || p.pflicht.length ? 'w' : 'ok');
}
function readMap() { const m = {}; $('m_tbl').querySelectorAll('select').forEach(s => { if (s.value) m[s.dataset.k] = s.value; }); return m; }
async function loadZu() { if (!S.portal) return; try { S.zu = await api('GET', '/api/ext/zuordnung?host=' + encodeURIComponent(S.tab ? new URL(S.tab.url).host : '')); S.map = (S.zu && S.zu.map) || {}; FS('m_info', S.zu && S.zu.v ? `Zuordnung Version ${S.zu.v} vom ${S.zu.datum} (${S.zu.wer || ''})${S.zu.grund ? ': ' + S.zu.grund : ''}` : 'Für dieses Portal gibt es noch keine gespeicherte Zuordnung – Felder erfassen, Vorschlag holen, prüfen, speichern.'); } catch (e) { FS('m_info', e.message, 'w'); } }
async function loadEx() { try { S.ex = (await api('GET', '/api/ext/inserate')).inserate || []; const k = S.portal ? S.portal.k : ''; $('f_ex').innerHTML = S.ex.map(x => { const st = x.pt && x.pt[k] ? x.pt[k].st : ''; return `<option value="${E(x.id)}">${E(x.titel || '(ohne Titel)')} – ${E(x.obj || '')} ${E(x.einh || '')}${st ? ' [' + E(st) + ']' : ''}</option>`; }).join('') || '<option value="">Keine Exposés auf dem Server</option>'; } catch (e) { $('f_ex').innerHTML = '<option value="">' + E(e.message) + '</option>'; } }
function exSel() { return S.ex.find(x => x.id === $('f_ex').value); }
async function fuellen(force) {
  const x = exSel(); if (!x) return FS('f_st', 'Kein Exposé gewählt.', 'w');
  if (!Object.keys(S.map).length) { $('f_res').style.display = ''; $('f_res').innerHTML = '<span class="w">Für dieses Portal gibt es noch keine Feldzuordnung. Reiter „Zuordnung“: Felder erfassen, Vorschlag, speichern.</span>'; return; }
  const r = await tabMsg({ t: 'fill', map: S.map, data: x, force }); if (!r.ok) throw new Error(r.error);
  const q = r.res, L = a => a.map(k => (F.ZIEL.find(z => z[0] === k) || [k, k])[1]).join(', ');
  $('f_res').style.display = ''; $('f_res').innerHTML = `<span class="ok">${q.ok.length} Felder ausgefüllt</span>${q.ueber.length ? `<br>Schon gefüllt, nicht überschrieben: ${E(L(q.ueber))}` : ''}${q.leer.length ? `<br><span class="mu">Im Exposé leer: ${E(L(q.leer))}</span>` : ''}${q.fehlt.length ? `<br><span class="w">Auf der Seite nicht gefunden: ${E(L(q.fehlt))} – Reiter „Zuordnung“ prüfen (KI-Vorschlag).</span>` : ''}<br><span class="mu">Bitte alles prüfen, Fotos hochladen und dann auf dem Portal selbst veröffentlichen.</span>`;
  const pid = F.inseratId(S.portal.k, S.url); if (pid) $('f_pid').value = pid; $('f_url').value = S.url;
}
async function melden(st) { const x = exSel(); if (!x) return FS('f_st', 'Kein Exposé gewählt.', 'w'); try { await api('POST', '/api/ext/status', { exid: x.id, portal: S.portal.k, st, pid: $('f_pid').value.trim(), url: $('f_url').value.trim() }); FS('f_st', st === 'online' ? '✓ Als veröffentlicht gemeldet – die Software zeigt das Inserat jetzt als online.' : '✓ Als deaktiviert gemeldet.', 'ok'); loadEx(); } catch (e) { FS('f_st', e.message, 'w'); } }
$('f_go').onclick = () => fuellen(false).catch(e => FS('f_st', e.message, 'w')); $('f_force').onclick = () => fuellen(true).catch(e => FS('f_st', e.message, 'w'));
$('f_on').onclick = () => melden('online'); $('f_off').onclick = () => melden('deaktiviert');
$('m_scan').onclick = () => scan().then(() => { mapTable(); FS('m_st', S.felder.length + ' Formularfelder erfasst.'); }).catch(e => FS('m_st', e.message, 'w'));
$('m_heur').onclick = async () => { try { if (!S.felder.length) await scan(); S.map = Object.assign({}, S.map, F.vorschlag(S.felder)); mapTable(); FS('m_st', 'Vorschlag nach Beschriftungen eingetragen – bitte prüfen.'); } catch (e) { FS('m_st', e.message, 'w'); } };
$('m_ki').onclick = async () => { try { if (!S.felder.length) await scan(); FS('m_st', 'Frage den Server …'); const r = await api('POST', '/api/ext/vorschlag', { host: new URL(S.tab.url).host, felder: S.felder, bisher: S.map }); S.map = Object.assign({}, S.map, r.map || {}); mapTable(); FS('m_st', r.quelle === 'ki' ? 'KI-Vorschlag eingetragen – bitte prüfen und speichern.' : 'Server ohne KI: Vorschlag nach Beschriftungen. ' + (r.hinweis || '')); } catch (e) { FS('m_st', e.message, 'w'); } };
$('m_save').onclick = async () => { try { const map = readMap(); if (!Object.keys(map).length) return FS('m_st', 'Nichts zugeordnet.', 'w'); const r = await api('PUT', '/api/ext/zuordnung', { host: new URL(S.tab.url).host, portal: S.portal.k, map, grund: $('m_grund').value.trim(), felder: S.felder.map(f => ({ sel: f.sel, label: f.label, name: f.name, type: f.type, req: f.req })) }); S.map = map; S.zu = r; FS('m_st', '✓ Gespeichert als Version ' + r.v + '. Alle künftigen Vorgänge nutzen sie.', 'ok'); loadZu(); } catch (e) { FS('m_st', e.message, 'w'); } };
function setupTable() { const Z = F.ZUGANG[S.portal ? S.portal.k : ''] || []; $('s_tbl').innerHTML = Z.map(z => `<tr><td>${E(z[1])}</td><td><select data-k="${z[0]}">${feldOpt(S.smap[z[0]])}</select></td></tr>`).join('') || '<tr><td colspan="2" class="mu">Kein unterstütztes Portal auf dieser Seite.</td></tr>'; }
$('s_scan').onclick = () => scan().then(() => { S.smap = F.zugangVorschlag(S.portal.k, S.felder); setupTable(); FS('s_st', S.felder.length + ' Felder erfasst, Vorschlag eingetragen – prüfen.'); }).catch(e => FS('s_st', e.message, 'w'));
$('s_go').onclick = async () => { try { const m = {}; $('s_tbl').querySelectorAll('select').forEach(s => { if (s.value) m[s.dataset.k] = s.value; }); if (!Object.keys(m).length) return FS('s_st', 'Erst Felder erfassen und zuordnen.', 'w'); const r = await tabMsg({ t: 'lesen', map: m }); if (!r.ok) throw new Error(r.error); const w = r.werte; if (!Object.values(w).some(Boolean)) return FS('s_st', 'Die Felder sind leer – bist du auf der richtigen Seite?', 'w'); const a = await api('POST', '/api/ext/zugang', { portal: S.portal.k, name: $('s_name').value.trim() || (S.portal.n + ' (Erweiterung)'), felder: w }); FS('s_st', '✓ Zugang „' + a.name + '“ angelegt (Testmodus). Auf der Serverseite „Portale“ prüfen und auf Live stellen.', 'ok'); } catch (e) { FS('s_st', e.message, 'w'); } };
$('r_save').onclick = async () => { try { await bg({ t: 'setup', url: $('r_url').value, key: $('r_key').value }); const p = await api('GET', '/api/ext/ping'); FS('r_st', '✓ Verbunden: ' + p.name + ' · ' + p.user + (p.admin ? ' (Admin)' : ''), 'ok'); $('hd').textContent = p.name; init(); } catch (e) { FS('r_st', e.message, 'w'); } };
async function init() {
  const st = (await bg({ t: 'get' })).data || {}; $('r_url').value = st.url || ''; $('r_key').value = st.key || '';
  const tabs = await new Promise(r => chrome.tabs.query({ active: true, currentWindow: true }, r)); S.tab = tabs[0] || null;
  S.portal = S.tab ? F.portalOf(new URL(S.tab.url).host) : null;
  FS('f_port', S.portal ? 'Portal: ' + S.portal.n : 'Diese Seite ist kein unterstütztes Portal (ImmoScout24, Immowelt, Kleinanzeigen). Öffne dort die Seite „Inserat anlegen“.', S.portal ? 'mu' : 'w');
  if (!st.url || !st.key) { $('hd').textContent = 'nicht verbunden'; document.querySelector('nav button[data-s="srv"]').click(); return; }
  try { const p = await api('GET', '/api/ext/ping'); $('hd').textContent = p.name + ' · ' + p.user; } catch (e) { $('hd').textContent = 'nicht verbunden'; FS('r_st', e.message, 'w'); }
  await loadZu(); await loadEx(); if (S.portal) { try { await scan(); mapTable(); setupTable(); } catch (e) { FS('m_st', e.message, 'w'); } }
}
init();
