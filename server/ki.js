'use strict';
/* KI-Stufen: alles auf dem Server der Verwaltung.
   - Modellliste (mit Hardware-Bedarf) kommt von der Zentrale (/api/modelle), sonst gelten die Startwerte unten.
   - Der Server misst seine Hardware (Arbeitsspeicher, Kerne, Grafikspeicher) und wählt das größte passende
     Tagmodell (läuft neben der Verwaltung, Reserve 8 GB) und Nachtmodell (Reserve 4 GB, nur wenn größer).
   - Laufzeit: ein lokales Programm mit HTTP-Schnittstelle, Standard Ollama (http://127.0.0.1:11434),
     alternativ OpenAI-kompatibel (llama.cpp-Server, LM Studio). Es ist immer nur ein Modell geladen:
     vor jedem Wechsel wird das andere entladen, alle Anfragen laufen nacheinander.
   - Zu schwache Server (unter etwa 12 GB) bekommen kein lokales Modell; dann die Cloud-Anbindung, wenn
     in config.json unter ki.key ein Schlüssel steht (nur auf dem Server, nie in den Daten der App).
   - Tagsüber: Anfragen der App (Vorsortierung und Kontierung von Rechnungen, Auslesen, Assistent);
     nebenbei wird je Stunde gemessen, wie viel Rechenzeit und Speicher frei ist.
   - Nachts (Fenster nachtVon–nachtBis, vor dem Update um 03:30): das größere Modell prüft die
     Kontierungen des Tages gegen; nur wenn es in Speicher und Zeitfenster passt. Auffälligkeiten
     kommen als Hinweis in den Posteingang. Die KI ändert dabei nichts.
   Einstellungen in config.json unter "ki" (siehe LIESMICH, Abschnitt KI-Stufen); Stand in data/ki-stand.json. */
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), https = require('https');
const { execFile } = require('child_process');

const VORGABE_MODELLE = { stand: '2026-12-19', quelle: 'Startwerte', modelle: [
  { id: 'qwen2.5:3b', name: 'Qwen 2.5 (3 Mrd.)', rolle: 'tag', ramGB: 4, vramGB: 3, kerne: 4, tools: true },
  { id: 'qwen2.5:7b', name: 'Qwen 2.5 (7 Mrd.)', rolle: 'tag', ramGB: 8, vramGB: 6, kerne: 6, tools: true },
  { id: 'qwen2.5:14b', name: 'Qwen 2.5 (14 Mrd.)', rolle: 'beide', ramGB: 16, vramGB: 11, kerne: 8, tools: true },
  { id: 'qwen2.5:32b', name: 'Qwen 2.5 (32 Mrd.)', rolle: 'nacht', ramGB: 32, vramGB: 22, kerne: 8, tools: true },
  { id: 'llama3.3:70b', name: 'Llama 3.3 (70 Mrd.)', rolle: 'nacht', ramGB: 64, vramGB: 48, kerne: 12, tools: true }
] };
const DEF = { modus: 'auto', art: 'ollama', laufzeit: 'http://127.0.0.1:11434', tagModell: '', nachtModell: '', vramGB: 0, nachtVon: '01:00', nachtBis: '03:15', nachtMax: 200, model: 'claude-sonnet-5-5' };
const RESERVE = { tag: 8, nacht: 4 };

/* ---------- reine Logik (auch für Tests) ---------- */
function passt(m, hw, rolle) {
  if (!m || !(m.rolle === rolle || m.rolle === 'beide')) return false;
  if (hw.vramGB && m.vramGB && m.vramGB <= hw.vramGB) return true;                 // passt auf die Grafikkarte
  return (+m.ramGB || 99) <= hw.ramGB - RESERVE[rolle] && hw.kerne >= (+m.kerne || 4); // sonst Prozessor und Arbeitsspeicher
}
function waehle(liste, hw) {
  const l = (liste || []).filter(m => m && m.id).slice().sort((a, b) => (+b.ramGB || 0) - (+a.ramGB || 0));
  const tag = l.find(m => passt(m, hw, 'tag')) || null;
  let nacht = l.find(m => passt(m, hw, 'nacht')) || null;
  if (nacht && tag && (+nacht.ramGB || 0) <= (+tag.ramGB || 0)) nacht = null;     // nur wenn größer als das Tagmodell
  const stufe = !tag ? 0 : nacht ? 2 : 1;
  return { tag, nacht, stufe, text: ['Kein lokales Modell passt (zu wenig Arbeitsspeicher oder Kerne) – Cloud-Anbindung empfohlen.', 'Stufe 1: Tagmodell; der Nachtlauf nutzt dasselbe Modell.', 'Stufe 2: Tagmodell und größeres Nachtmodell.'][stufe] };
}
const imFenster = (d, von, bis) => { const m = d.getHours() * 60 + d.getMinutes(), hm = s => { const x = /^(\d\d?):(\d\d)$/.exec(s || ''); return x ? +x[1] * 60 + +x[2] : null; }, a = hm(von), b = hm(bis); if (a == null || b == null) return false; return a <= b ? m >= a && m < b : m >= a || m < b; };
const minBis = (d, bis) => { const x = /^(\d\d?):(\d\d)$/.exec(bis || ''); if (!x) return 0; const e = new Date(d); e.setHours(+x[1], +x[2], 0, 0); if (e <= d) e.setDate(e.getDate() + 1); return (e - d) / 60e3; };

/* Nachrichten: einheitliches Format {role, content, tool_calls:[{id,name,input}], tool_call_id, name} → Format der Laufzeit */
const txt = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => typeof x === 'string' ? x : (x && (x.text || (x.type === 'text' && x.text))) || '').join('') : c == null ? '' : String(c);
function zuOllama(msgs) {
  return msgs.map(m => m.role === 'tool' ? { role: 'tool', content: txt(m.content), tool_name: m.name || '' }
    : m.role === 'assistant' && m.tool_calls && m.tool_calls.length ? { role: 'assistant', content: txt(m.content), tool_calls: m.tool_calls.map(c => ({ function: { name: c.name, arguments: c.input || {} } })) }
    : { role: m.role === 'system' ? 'system' : m.role === 'assistant' ? 'assistant' : 'user', content: txt(m.content) });
}
function zuOpenAI(msgs) {
  return msgs.map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id || '', content: txt(m.content) }
    : m.role === 'assistant' && m.tool_calls && m.tool_calls.length ? { role: 'assistant', content: txt(m.content) || null, tool_calls: m.tool_calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input || {}) } })) }
    : { role: m.role === 'system' ? 'system' : m.role === 'assistant' ? 'assistant' : 'user', content: txt(m.content) });
}
function zuAnthropic(msgs) {
  const sys = msgs.filter(m => m.role === 'system').map(m => txt(m.content)).join('\n\n'), out = [];
  msgs.filter(m => m.role !== 'system').forEach(m => {
    if (m.role === 'tool') { const b = { type: 'tool_result', tool_use_id: m.tool_call_id || '', content: txt(m.content) }, l = out[out.length - 1];
      if (l && l.role === 'user' && Array.isArray(l.content) && l.content.every(x => x.type === 'tool_result')) l.content.push(b); else out.push({ role: 'user', content: [b] }); return; }
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) { const c = []; if (txt(m.content)) c.push({ type: 'text', text: txt(m.content) }); m.tool_calls.forEach(t => c.push({ type: 'tool_use', id: t.id, name: t.name, input: t.input || {} })); out.push({ role: 'assistant', content: c }); return; }
    out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: txt(m.content) || ' ' });
  });
  return { system: sys, messages: out };
}
/* JSON aus einer Modellantwort holen (Modelle umrahmen gern mit Text oder ```json) */
function jsonAus(s) { s = String(s || ''); try { return JSON.parse(s); } catch (e) { /* weiter */ } const m = /\{[\s\S]*\}|\[[\s\S]*\]/.exec(s); if (m) { try { return JSON.parse(m[0]); } catch (e) { /* nichts */ } } return null; }

function anfrage(url, method, body, timeoutMs, headers) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(new Error('Adresse ungültig: ' + url)); }
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const q = (u.protocol === 'https:' ? https : http).request(u, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, data ? { 'Content-Length': data.length } : {}, headers || {}) }, r => {
      const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => { const s = Buffer.concat(ch).toString('utf8'); let j = null; try { j = JSON.parse(s); } catch (e) { /* kein JSON */ }
        if (r.statusCode >= 400) return reject(new Error('HTTP ' + r.statusCode + (j && (j.error && (j.error.message || j.error)) ? ': ' + String(j.error.message || j.error).slice(0, 200) : ''))); resolve(j == null ? {} : j); });
    });
    q.on('error', e => reject(new Error(e.code === 'ECONNREFUSED' ? 'Laufzeit nicht erreichbar (' + u.host + ')' : e.message)));
    q.setTimeout(timeoutMs || 120000, () => q.destroy(new Error('Zeitüberschreitung')));
    q.end(data || undefined);
  });
}

function create(o) {
  const DATA = o.dataDir, log = o.log || console.log, audit = o.audit || (() => {});
  const F = path.join(DATA, 'ki-stand.json'), FM = path.join(DATA, 'ki-modelle.json');
  const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  const writeJ = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); };
  const cfg = () => Object.assign({}, DEF, (o.cfg && o.cfg()) || {});
  let ST = Object.assign({ hw: null, wahl: null, stunden: {}, modelle: {}, nacht: null, geprueft: [], fehler: '', laden: null }, readJ(F, {}));
  const save = () => { try { writeJ(F, ST); } catch (e) { log('KI-Stand nicht gespeichert: ' + e.message); } };
  let AKTIV = '', NACHT = false, KETTE = Promise.resolve(), WARTEND = 0, LZ_OK = null, LZ_T = 0; // LZ_OK: Laufzeit zuletzt erreichbar (null = unbekannt)

  /* --- Hardware und Modellwahl --- */
  const liste = () => { const z = readJ(FM, null); return z && Array.isArray(z.modelle) && z.modelle.length ? z : VORGABE_MODELLE; };
  function vram() {
    const c = cfg(); if (+c.vramGB > 0) return Promise.resolve(+c.vramGB);
    return new Promise(res => { try { execFile('nvidia-smi', ['--query-gpu=memory.total', '--format=csv,noheader,nounits'], { timeout: 5000, windowsHide: true }, (e, out) => { if (e) return res(0); const mb = Math.max(0, ...String(out).split(/\r?\n/).map(x => +x.trim() || 0)); res(Math.round(mb / 1024)); }); } catch (e) { res(0); } });
  }
  async function messen() {
    const hw = { ramGB: Math.round(os.totalmem() / 2 ** 30), kerne: os.cpus().length, vramGB: await vram(), prozessor: (os.cpus()[0] || {}).model || '', am: new Date().toISOString() };
    ST.hw = hw; ST.wahl = waehle(liste().modelle, hw); save();
    try { await installiert(); LZ_OK = true; } catch (e) { LZ_OK = false; }
    return hw;
  }
  async function modelleHolen() {
    const url = o.zentraleUrl && o.zentraleUrl(); if (!url) return false;
    try { const j = await anfrage(url.replace(/\/+$/, '') + '/api/modelle', 'GET', undefined, 20000);
      if (j && Array.isArray(j.modelle) && j.modelle.length) { j.quelle = 'Zentrale'; j.geholt = new Date().toISOString(); writeJ(FM, j); return true; } } catch (e) { log('Modellliste der Zentrale: ' + e.message); }
    return false;
  }
  /* Lizenz: 'aus' schaltet ab, 'cloud' erlaubt nur die Cloud; ohne Lizenz gilt die Einstellung */
  function quelle() {
    const c = cfg(), lz = o.lizenzKi ? o.lizenzKi() : null, wahl = ST.wahl || waehle(liste().modelle, ST.hw || { ramGB: Math.round(os.totalmem() / 2 ** 30), kerne: os.cpus().length, vramGB: +c.vramGB || 0 });
    const cloud = !!c.key, lokal = !!(c.tagModell || wahl.tag);
    if (c.modus === 'aus' || lz === 'aus') return { q: 'aus', grund: lz === 'aus' ? 'Laut Lizenz ist keine KI gebucht.' : 'In der Einstellung ausgeschaltet.' };
    if (lz === 'cloud' || c.modus === 'cloud') return cloud ? { q: 'cloud' } : { q: 'aus', grund: 'Cloud-Anbindung gewählt, aber kein Schlüssel in config.json (ki.key).' };
    if (c.modus === 'lokal') return lokal ? { q: 'lokal' } : { q: 'aus', grund: wahl.text };
    if (lokal && LZ_OK === false && Date.now() - LZ_T > 60e3) { LZ_T = Date.now(); installiert().then(() => { LZ_OK = true; }, () => {}); } // jede Minute neu versuchen
    if (lokal && LZ_OK === false && !cloud) return { q: 'aus', grund: 'Die lokale Laufzeit (' + c.laufzeit + ') ist nicht erreichbar.' };
    if (lokal && LZ_OK === false && cloud) return { q: 'cloud', grund: 'Die lokale Laufzeit (' + c.laufzeit + ') ist nicht erreichbar – bis dahin die Cloud-Anbindung.' };
    return lokal ? { q: 'lokal' } : cloud ? { q: 'cloud', grund: wahl.text } : { q: 'aus', grund: wahl.text };
  }
  const tagM = () => cfg().tagModell || (ST.wahl && ST.wahl.tag && ST.wahl.tag.id) || '';
  const nachtM = () => cfg().nachtModell || (ST.wahl && ST.wahl.nacht && ST.wahl.nacht.id) || tagM();
  const modellInfo = id => liste().modelle.find(m => m.id === id) || null;

  /* --- Laufzeit --- */
  const lz = () => cfg().laufzeit.replace(/\/+$/, '');
  async function entladen(id) { if (!id || cfg().art !== 'ollama') return; try { await anfrage(lz() + '/api/generate', 'POST', { model: id, keep_alive: 0 }, 60000); } catch (e) { log('KI entladen ' + id + ': ' + e.message); } if (AKTIV === id) AKTIV = ''; }
  async function geladen() { if (cfg().art !== 'ollama') return []; try { const j = await anfrage(lz() + '/api/ps', 'GET', undefined, 10000); return (j.models || []).map(m => m.name || m.model); } catch (e) { return []; } }
  async function installiert() {
    const c = cfg();
    if (c.art === 'openai') { const j = await anfrage(lz() + '/v1/models', 'GET', undefined, 10000); return (j.data || []).map(m => m.id); }
    const j = await anfrage(lz() + '/api/tags', 'GET', undefined, 10000); return (j.models || []).map(m => m.name || m.model);
  }
  /* Nur ein Modell im Speicher: vor dem Laden alles andere entladen */
  async function sicherNur(id) {
    if (cfg().art !== 'ollama') return;
    if (AKTIV && AKTIV !== id) await entladen(AKTIV);
    if (AKTIV !== id) { for (const m of await geladen()) if (m !== id) await entladen(m); }
    AKTIV = id;
  }
  function messeAufruf(id, ms, tokens) {
    const s = ST.modelle[id] = ST.modelle[id] || { n: 0, ms: 0, tokS: 0 };
    s.n++; s.ms = Math.round(s.ms + (ms - s.ms) / Math.min(s.n, 50));
    if (tokens > 0 && ms > 0) { const t = tokens / (ms / 1000); s.tokS = +(s.tokS ? s.tokS + (t - s.tokS) / Math.min(s.n, 50) : t).toFixed(1); }
  }
  async function lokalChat(id, msgs, tools, json, keep) {
    const c = cfg(), t0 = Date.now(); await sicherNur(id);
    if (c.art === 'openai') {
      const b = { model: id, messages: zuOpenAI(msgs) }; if (tools && tools.length) b.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } }));
      if (json) b.response_format = { type: 'json_object' };
      const r = await anfrage(lz() + '/v1/chat/completions', 'POST', b, 300000), m = (r.choices && r.choices[0] && r.choices[0].message) || {};
      messeAufruf(id, Date.now() - t0, (r.usage && r.usage.completion_tokens) || 0);
      return { text: m.content || '', tool_calls: (m.tool_calls || []).map((x, i) => ({ id: x.id || 'c' + i, name: x.function && x.function.name, input: (() => { try { return JSON.parse(x.function.arguments || '{}'); } catch (e) { return {}; } })() })) };
    }
    const b = { model: id, messages: zuOllama(msgs), stream: false, keep_alive: keep, options: { num_ctx: 8192 } };
    if (tools && tools.length) b.tools = tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } }));
    if (json) b.format = 'json';
    const r = await anfrage(lz() + '/api/chat', 'POST', b, 300000), m = r.message || {};
    messeAufruf(id, r.eval_duration ? r.eval_duration / 1e6 : Date.now() - t0, r.eval_count || 0);
    return { text: m.content || '', tool_calls: (m.tool_calls || []).map((x, i) => ({ id: 'c' + Date.now().toString(36) + i, name: x.function && x.function.name, input: (x.function && (typeof x.function.arguments === 'string' ? jsonAus(x.function.arguments) : x.function.arguments)) || {} })) };
  }
  async function cloudChat(msgs, tools, json) {
    const c = cfg(), a = zuAnthropic(msgs), t0 = Date.now();
    const b = { model: c.model || DEF.model, max_tokens: 4000, messages: a.messages }; if (a.system) b.system = a.system;
    if (json) b.system = (b.system ? b.system + '\n\n' : '') + 'Antworte nur mit gültigem JSON, ohne Text davor oder danach.';
    if (tools && tools.length) b.tools = tools.map(t => ({ name: t.name, description: t.description || '', input_schema: t.parameters || { type: 'object', properties: {} } }));
    const r = await anfrage(c.cloudUrl || 'https://api.anthropic.com/v1/messages', 'POST', b, 300000, { 'x-api-key': c.key, 'anthropic-version': '2023-06-01' });
    messeAufruf('cloud', Date.now() - t0, (r.usage && r.usage.output_tokens) || 0);
    const cont = r.content || [];
    return { text: cont.filter(x => x.type === 'text').map(x => x.text).join(''), tool_calls: cont.filter(x => x.type === 'tool_use').map(x => ({ id: x.id, name: x.name, input: x.input || {} })) };
  }
  /* Eine Anfrage: nacheinander (Warteschlange), Modell nach Rolle; während des Nachtlaufs nimmt alles das Nachtmodell */
  function chat(req) {
    const q = quelle(); if (q.q === 'aus') return Promise.reject(Object.assign(new Error(q.grund || 'Die KI ist ausgeschaltet.'), { code: 'not_granted' }));
    if (WARTEND >= 20) return Promise.reject(Object.assign(new Error('Die KI ist gerade ausgelastet. Bitte später noch einmal versuchen.'), { code: 'rate_limited' }));
    const msgs = (Array.isArray(req.messages) ? req.messages : []).slice(-60), tools = Array.isArray(req.tools) ? req.tools.slice(0, 40) : [], json = !!req.json;
    if (!msgs.length) return Promise.reject(new Error('Keine Nachricht.'));
    WARTEND++;
    const job = KETTE.then(async () => {
      WARTEND--;
      if (q.q === 'cloud') return Object.assign(await cloudChat(msgs, tools, json), { modell: cfg().model || DEF.model, quelle: 'cloud' });
      const id = NACHT || req.rolle === 'nacht' ? nachtM() : tagM();
      try { const r = await lokalChat(id, msgs, tools, json, NACHT ? '5m' : '15m'); LZ_OK = true; return Object.assign(r, { modell: id, quelle: 'lokal' }); }
      catch (e) { if (/nicht erreichbar/.test(e.message)) LZ_OK = false; throw e; }
    });
    KETTE = job.catch(() => {});
    return job;
  }

  /* --- Kapazität tagsüber: jede Minute Rechenlast und freier Speicher, gemittelt je Stunde --- */
  let cpuAlt = null;
  const cpuNow = () => os.cpus().reduce((a, c) => { const t = c.times; a.busy += t.user + t.nice + t.sys + t.irq; a.all += t.user + t.nice + t.sys + t.irq + t.idle; return a; }, { busy: 0, all: 0 });
  function probe() {
    const n = cpuNow(); if (cpuAlt && n.all > cpuAlt.all) {
      const last = (n.busy - cpuAlt.busy) / (n.all - cpuAlt.all) * 100, h = String(new Date().getHours()), s = ST.stunden[h] = ST.stunden[h] || { n: 0, cpu: 0, ramFrei: 0 };
      s.n++; const k = Math.min(s.n, 600); s.cpu = +(s.cpu + (last - s.cpu) / k).toFixed(1); s.ramFrei = +(s.ramFrei + (os.freemem() / 2 ** 30 - s.ramFrei) / k).toFixed(1);
    }
    cpuAlt = n;
  }
  function kapazitaet() {
    const h = Array.from({ length: 24 }, (_, i) => ST.stunden[i] ? Object.assign({ h: i }, ST.stunden[i]) : null).filter(Boolean), tag = h.filter(x => x.h >= 8 && x.h < 18);
    const mittel = (l, k) => l.length ? +(l.reduce((a, x) => a + x[k], 0) / l.length).toFixed(1) : null;
    return { stunden: h, tagCpuFrei: tag.length ? +(100 - mittel(tag, 'cpu')).toFixed(1) : null, tagRamFrei: mittel(tag, 'ramFrei') };
  }

  /* --- Nachtlauf: Kontierungen des Tages gegenprüfen --- */
  async function nachtlauf(opt) {
    opt = opt || {};
    if (NACHT) return { ok: false, text: 'Der Nachtlauf läuft schon.' };
    const q = quelle(), c = cfg(), d0 = new Date(), heute = d0.toISOString().slice(0, 10);
    const R = { datum: heute, start: d0.toISOString(), quelle: q.q, modell: '', geprueft: 0, auffaellig: [], offen: 0, text: '' };
    const ende = () => { R.dauerMin = +((Date.now() - d0) / 60e3).toFixed(1); ST.nacht = R; save(); return R; };
    if (q.q === 'aus') { R.text = 'Übersprungen: ' + (q.grund || 'KI aus.'); return ende(); }
    await modelleHolen(); await messen();
    const D = o.daten ? o.daten() : {}, konten = (D.konten || []).filter(k => k && k.nr && !k.obj).map(k => k.nr + ' ' + (k.bez || '')), geprueft = new Set(ST.geprueft || []);
    const l = (D.rechnungen || []).filter(r => r && r.id && (r.konto || r.vk) && (r.zst === 'ok' || r.zst === 'auto') && !geprueft.has(r.id)).slice(-(+c.nachtMax || 200));
    R.offen = l.length;
    if (!l.length) { R.text = 'Keine neuen Kontierungen zu prüfen.'; return ende(); }
    const id = q.q === 'cloud' ? 'cloud' : nachtM(), mi = modellInfo(id); R.modell = q.q === 'cloud' ? (c.model || DEF.model) : id;
    if (q.q === 'lokal' && mi && !opt.jetzt) {
      const frei = os.freemem() / 2 ** 30 + (AKTIV && AKTIV !== id ? ((modellInfo(AKTIV) || {}).ramGB || 0) : 0), aufGpu = ST.hw && ST.hw.vramGB && mi.vramGB && mi.vramGB <= ST.hw.vramGB;
      if (!aufGpu && frei < (+mi.ramGB || 0) + 1) { R.text = 'Übersprungen: zu wenig freier Arbeitsspeicher für ' + id + ' (' + frei.toFixed(1) + ' GB frei, ' + mi.ramGB + ' GB nötig).'; return ende(); }
    }
    const s = ST.modelle[id], sekJe = s && s.n >= 3 ? s.ms / 1000 + 2 : 60, rest = opt.jetzt ? 30 : minBis(d0, c.nachtBis);
    const n = Math.min(l.length, Math.max(1, Math.floor(rest * 60 / sekJe)));
    if (n < l.length) R.text = 'Zeitfenster reicht für ' + n + ' von ' + l.length + ' Rechnungen (je etwa ' + Math.round(sekJe) + ' s); der Rest folgt in der nächsten Nacht. ';
    NACHT = true;
    try {
      for (const r of l.slice(0, n)) {
        if (!opt.jetzt && !imFenster(new Date(), c.nachtVon, c.nachtBis)) { R.text += 'Zeitfenster zu Ende. '; break; }
        const p = 'Du prüfst für eine deutsche Hausverwaltung, ob eine Eingangsrechnung auf das richtige Konto gebucht wurde.\n' +
          'Lieferant: ' + (r.lief || '–') + '\nBetrag: ' + (r.betrag || '–') + '\nObjekt: ' + (r.obj || r.vo || '–') + '\nGebuchtes Konto: ' + (r.konto || r.vk) + (r.zst === 'auto' ? ' (automatisch zugeordnet, noch nicht bestätigt)' : '') +
          '\nRechnungstext (Auszug):\n' + String(r.rtx || '').slice(0, 1500) + '\n\nKonten:\n' + konten.slice(0, 120).join('\n') +
          '\n\nAntworte als JSON: {"passt": true|false, "grund": "kurzer Satz", "konto": "besseres Konto aus der Liste oder leer"}';
        try {
          const a = await chat({ messages: [{ role: 'user', content: p }], json: true, rolle: 'nacht' }), j = jsonAus(a.text) || {};
          R.geprueft++; geprueft.add(r.id);
          if (j.passt === false) R.auffaellig.push({ id: r.id, lief: r.lief || '', nr: r.nr || '', betrag: r.betrag || '', obj: r.obj || r.vo || '', konto: r.konto || r.vk, auto: r.zst === 'auto', grund: String(j.grund || '').slice(0, 300), vorschlag: konten.includes(String(j.konto || '')) ? j.konto : '' });
        } catch (e) { R.fehler = e.message; break; }
      }
    } finally {
      NACHT = false;
      if (q.q === 'lokal') await entladen(id);                   // Nachtmodell raus, der Tag beginnt ohne geladenes Modell
      ST.geprueft = Array.from(geprueft).slice(-5000);
    }
    R.text += R.geprueft + ' Kontierungen geprüft, ' + R.auffaellig.length + ' auffällig' + (R.fehler ? ' – abgebrochen: ' + R.fehler : '') + '.';
    if (R.auffaellig.length && o.hinweis) o.hinweis({ id: 'kin' + heute + '-' + R.geprueft, betr: 'KI-Nachtprüfung: ' + R.auffaellig.length + ' Kontierung(en) auffällig',
      text: 'Das Nachtmodell (' + R.modell + ') hat die Kontierungen geprüft. Bitte diese Rechnungen ansehen (Dienstleister › Rechnungen); geändert wurde nichts.\n\n' +
        R.auffaellig.map(x => '• ' + x.lief + ' Nr. ' + x.nr + ' (' + x.betrag + ' €, ' + x.obj + '): gebucht auf ' + x.konto + ' – ' + x.grund + (x.vorschlag ? ' Vorschlag: ' + x.vorschlag : '')).join('\n') });
    audit('KI', 'nachtlauf', R.text);
    return ende();
  }
  function start() {
    probe(); setInterval(probe, 60e3).unref();
    setInterval(save, 10 * 60e3).unref();
    setTimeout(() => messen().catch(() => {}), 5000).unref();
    setInterval(() => {
      const c = cfg(), d = new Date();
      if (imFenster(d, c.nachtVon, c.nachtBis) && (!ST.nacht || ST.nacht.datum !== d.toISOString().slice(0, 10)) && !NACHT) nachtlauf().catch(e => log('KI-Nachtlauf: ' + e.message));
    }, 60e3).unref();
  }
  /* Modell auf die Laufzeit holen (nur Ollama; lädt aus dem Netz, dauert je nach Größe Minuten bis Stunden) */
  function laden(id, wer) {
    if (cfg().art !== 'ollama') throw new Error('Laden geht nur mit Ollama; bei anderen Laufzeiten das Modell dort einrichten.');
    if (!modellInfo(id) && id !== cfg().tagModell && id !== cfg().nachtModell) throw new Error('Das Modell steht nicht in der Modellliste.');
    if (ST.laden && ST.laden.laeuft) throw new Error('Es wird schon ein Modell geladen.');
    ST.laden = { id, laeuft: true, start: new Date().toISOString(), fehler: '' }; save(); audit(wer || 'System', 'ki-modell laden', id);
    anfrage(lz() + '/api/pull', 'POST', { model: id, stream: false }, 6 * 3600e3)
      .then(() => { ST.laden = Object.assign(ST.laden, { laeuft: false, fertig: new Date().toISOString() }); save(); log('KI-Modell geladen: ' + id); })
      .catch(e => { ST.laden = Object.assign(ST.laden, { laeuft: false, fehler: e.message }); save(); log('KI-Modell laden ' + id + ': ' + e.message); });
    return ST.laden;
  }
  async function status(voll) {
    const c = cfg(), q = quelle(), r = { quelle: q.q, grund: q.grund || '', modus: c.modus, art: c.art, laufzeit: c.laufzeit, tagModell: tagM(), nachtModell: nachtM(), aktiv: AKTIV, nachtLaeuft: NACHT, cloudSchluessel: !!c.key, cloudModell: c.model || DEF.model, lizenz: o.lizenzKi ? o.lizenzKi() : null };
    if (!voll) return r;
    let inst = null, lfehler = '';
    if (cfg().modus !== 'cloud') { try { inst = await installiert(); LZ_OK = true; } catch (e) { lfehler = e.message; LZ_OK = false; } }
    const ls = liste();
    return Object.assign(r, { hw: ST.hw, wahl: ST.wahl, liste: { stand: ls.stand, quelle: ls.quelle || 'Zentrale', geholt: ls.geholt || '', modelle: ls.modelle }, installiert: inst, laufzeitFehler: lfehler,
      fehlt: inst ? [tagM(), nachtM()].filter((x, i, a) => x && a.indexOf(x) === i && !inst.includes(x)) : [], modelleStat: ST.modelle, kapazitaet: kapazitaet(), nacht: ST.nacht, laden: ST.laden, nachtVon: c.nachtVon, nachtBis: c.nachtBis, vramGB: c.vramGB });
  }
  /* für die nächtliche Meldung an die Zentrale: keine Kundendaten */
  function bericht() {
    const q = quelle(), k = kapazitaet();
    return { quelle: q.q, stufe: ST.wahl ? ST.wahl.stufe : null, tag: q.q === 'lokal' ? tagM() : '', nacht: q.q === 'lokal' ? nachtM() : '', tagCpuFrei: k.tagCpuFrei, tagRamFrei: k.tagRamFrei, nachtlauf: ST.nacht ? { datum: ST.nacht.datum, geprueft: ST.nacht.geprueft, auffaellig: ST.nacht.auffaellig.length, dauerMin: ST.nacht.dauerMin } : null, tokS: Object.fromEntries(Object.entries(ST.modelle).map(([k2, v]) => [k2, v.tokS])) };
  }
  return { start, chat, status, bericht, messen, nachtlauf, laden, modelleHolen, quelle, _intern: { probe, kapazitaet, ST: () => ST, aktiv: () => AKTIV } };
}

module.exports = { create, waehle, passt, imFenster, minBis, zuOllama, zuOpenAI, zuAnthropic, jsonAus, VORGABE_MODELLE, DEF };
