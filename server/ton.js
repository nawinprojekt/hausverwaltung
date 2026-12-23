'use strict';
/* Tonaufnahme der Eigentümerversammlung (Schritt 2, 23.12.2026) – server/LIESMICH.md, Abschnitt 29
   - Der Browser schickt WAV-Teile (16 kHz, mono, 16 Bit, je etwa 30 Sekunden) an /api/ton/teil.
   - Dieses Modul lässt sie von whisper.cpp (whisper-server auf demselben Rechner) oder einer OpenAI-kompatiblen
     Schnittstelle auf dem eigenen Server in Text umwandeln. Solange die Adresse auf den eigenen Server zeigt, geht nichts an Dritte.
   - Aufbewahrt wird ein Teil nur, wenn die App es sagt (alle Anwesenden haben in die Tonaufnahme eingewilligt):
     verschlüsselt mit AES-256-GCM, Schlüssel aus data/secret.json (tonKey), Ablage data/ton/<Versammlung>/NNNNN.wav.enc + info.json.
   - Löschung: auf Anforderung der App (DELETE /api/ton), im Nachtlauf nach der Löschliste der App; verwaiste Ordner
     (Versammlung ohne Tonvermerk in den Daten, älter als ein Tag) ebenfalls im Nachtlauf.
   - whisper-server kann vom Server als Kindprozess gestartet und bei Absturz neu gestartet werden (config.json › ton.start). */
const fs = require('fs'), path = require('path'), http = require('http'), https = require('https'), crypto = require('crypto'), { spawn } = require('child_process');

const DEF = { typ: 'aus', url: 'http://127.0.0.1:8178', pfad: '/inference', stilleDb: -50, modell: '', sprache: 'de', exe: '', modellDatei: '', start: false, threads: 0, zeitMs: 300000, key: '' };
const idOk = s => /^[A-Za-z0-9_.:-]{1,80}$/.test(String(s || ''));
const iso = () => new Date().toISOString();
const wavOk = b => Buffer.isBuffer(b) && b.length > 44 && b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WAVE';
/* Kopfdaten einer WAV-Datei (PCM): Kanäle, Abtastrate, Bits, Dauer in Sekunden */
function wavInfo(b) {
  if (!wavOk(b)) return null;
  let p = 12, fmt = null, data = 0;
  while (p + 8 <= b.length) {
    const id = b.slice(p, p + 4).toString('latin1'), n = b.readUInt32LE(p + 4);
    if (id === 'fmt ' && p + 24 <= b.length) fmt = { kanaele: b.readUInt16LE(p + 10), rate: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') { data = Math.min(n, b.length - p - 8); break; }
    p += 8 + n + (n % 2);
  }
  if (!fmt) return null;
  const bps = fmt.rate * fmt.kanaele * (fmt.bits / 8);
  return Object.assign(fmt, { bytes: data, dauer: bps ? data / bps : 0 });
}
/* Pegel der PCM-Daten (16 Bit) als Effektivwert in dBFS; -Infinity bei völliger Stille */
function pegel(b) {
  const i = wavInfo(b); if (!i || i.bits !== 16 || !i.bytes) return -Infinity;
  let p = 12, start = -1;
  while (p + 8 <= b.length) { const id = b.slice(p, p + 4).toString('latin1'), n = b.readUInt32LE(p + 4); if (id === 'data') { start = p + 8; break; } p += 8 + n + (n % 2); }
  if (start < 0) return -Infinity;
  const n = Math.floor(Math.min(i.bytes, b.length - start) / 2); if (!n) return -Infinity;
  let s = 0; for (let k = 0; k < n; k++) { const v = b.readInt16LE(start + k * 2) / 32768; s += v * v; }
  const rms = Math.sqrt(s / n); return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}
/* Stille (unter stilleDb) geht nicht an die Spracherkennung: whisper erfindet dort Floskeln wie „Vielen Dank.“; bei sehr leisem Ton wird eine solche Floskel verworfen */
const STILLE_DB = -50, LEISE_DB = -35;
const FLOSKEL = /^(vielen dank|danke( sch[öo]n)?|dankesch[öo]n|untertitel.*|amara\.org.*|www\..*|copyright.*|tsch[üu]ss|bis zum n[äa]chsten mal|das war'?s)[\s.,!]*$/i;
/* multipart/form-data von Hand: Felder und eine Datei */
function multipart(fields, file) {
  const b = '----HVTon' + crypto.randomBytes(12).toString('hex'), parts = [];
  for (const k in fields) parts.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + k + '"\r\n\r\n' + fields[k] + '\r\n'));
  parts.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + file.feld + '"; filename="' + file.name + '"\r\nContent-Type: ' + file.type + '\r\n\r\n'), file.data, Buffer.from('\r\n--' + b + '--\r\n'));
  return { body: Buffer.concat(parts), type: 'multipart/form-data; boundary=' + b };
}
function anfrage(url, method, body, type, timeoutMs, headers) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(new Error('Adresse ungültig: ' + url)); }
    const h = Object.assign({}, headers || {}); if (body) { h['Content-Type'] = type; h['Content-Length'] = body.length; }
    const q = (u.protocol === 'https:' ? https : http).request(u, { method, headers: h }, r => { const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => resolve({ st: r.statusCode, text: Buffer.concat(ch).toString('utf8') })); });
    q.on('error', e => reject(new Error(e.code === 'ECONNREFUSED' ? 'Spracherkennung nicht erreichbar (' + u.host + ')' : e.message)));
    q.setTimeout(timeoutMs || 300000, () => q.destroy(new Error('Zeitüberschreitung bei der Spracherkennung')));
    q.end(body || undefined);
  });
}
/* Antwort aufräumen: whisper markiert Stille mit [BLANK_AUDIO], Musik mit (Musik) o. ä. */
const saeubern = t => String(t || '').replace(/\[[A-Z_ ]+\]/g, ' ').replace(/\((?:Musik|Music|Applaus|Gelächter|Lachen|unverständlich)\)/gi, ' ').replace(/\s+/g, ' ').trim();

function create(o) {
  const DATA = o.dataDir, log = o.log || console.log, audit = o.audit || (() => {});
  const cfg = () => Object.assign({}, DEF, (typeof o.cfg === 'function' ? o.cfg() : o.cfg) || {});
  const DIR = path.join(DATA, 'ton'), KEY = crypto.createHash('sha256').update('hv-ton|' + String(o.key || '')).digest();
  const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  const writeJ = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); };
  const dirOf = etv => path.join(DIR, String(etv));
  const datei = (etv, nr) => path.join(dirOf(etv), String(Math.max(1, Math.min(99999, +nr || 1))).padStart(5, '0') + '.wav.enc');

  /* ---- Verschlüsselung (AES-256-GCM): 'HVT1' + IV (12) + Tag (16) + Daten ---- */
  function verschluesseln(buf) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv); const ct = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([Buffer.from('HVT1'), iv, c.getAuthTag(), ct]); }
  function entschluesseln(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 32 || buf.slice(0, 4).toString('latin1') !== 'HVT1') throw new Error('Kein verschlüsselter Tonteil');
    const d = crypto.createDecipheriv('aes-256-gcm', KEY, buf.slice(4, 16)); d.setAuthTag(buf.slice(16, 32)); return Buffer.concat([d.update(buf.slice(32)), d.final()]);
  }

  /* ---- Spracherkennung ---- */
  async function transkribieren(wav, c) {
    c = c || cfg();
    if (c.typ === 'aus') throw Object.assign(new Error('Die Spracherkennung ist nicht eingerichtet.'), { code: 'unavailable' });
    if (!wavOk(wav)) throw new Error('Kein WAV-Teil');
    const db = pegel(wav);
    if (db < (c.stilleDb == null ? STILLE_DB : +c.stilleDb)) return '';
    const basis = String(c.url || DEF.url).replace(/\/+$/, ''); let url, fields; const headers = {};
    if (c.typ === 'openai') { url = basis + '/v1/audio/transcriptions'; fields = { model: c.modell || 'whisper-1', language: c.sprache || 'de', response_format: 'json', temperature: '0' }; if (c.key) headers.Authorization = 'Bearer ' + c.key; }
    else { url = basis + (c.pfad || '/inference'); fields = { temperature: '0.0', temperature_inc: '0.2', response_format: 'json', language: c.sprache || 'de' }; }
    const m = multipart(fields, { feld: 'file', name: 'teil.wav', type: 'audio/wav', data: wav });
    const r = await anfrage(url, 'POST', m.body, m.type, c.zeitMs || DEF.zeitMs, headers);
    if (r.st >= 400) throw new Error('Spracherkennung antwortet mit HTTP ' + r.st + (r.text ? ': ' + r.text.slice(0, 200) : ''));
    let j = null; try { j = JSON.parse(r.text); } catch (e) { /* kein JSON */ }
    if (j && j.error) throw new Error('Spracherkennung: ' + String(j.error.message || j.error).slice(0, 200));
    const text = j && typeof j.text === 'string' ? j.text : (j && Array.isArray(j.segments) ? j.segments.map(s => s.text || '').join(' ') : (j ? '' : r.text));
    const sauber = saeubern(text);
    return (db < LEISE_DB && FLOSKEL.test(sauber)) ? '' : sauber;
  }

  /* ---- Ablage je Versammlung ---- */
  const info = etv => readJ(path.join(dirOf(etv), 'info.json'), null);
  function speichern(etv, nr, wav, meta) {
    if (!idOk(etv)) throw new Error('Kennung der Versammlung ungültig');
    if (!wavOk(wav)) throw new Error('Kein WAV-Teil');
    meta = meta || {}; nr = Math.max(1, Math.min(99999, +nr || 1));
    const d = dirOf(etv); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(datei(etv, nr), verschluesseln(wav));
    const i = info(etv) || { etv, am: iso(), teile: [] };
    if (meta.obj) i.obj = meta.obj; if (meta.datum) i.datum = meta.datum;
    i.teile = (i.teile || []).filter(t => t.nr !== nr).concat([{ nr, ab: +meta.ab || 0, dauer: +meta.dauer || 0, bytes: wav.length, am: iso(), von: String(meta.von || '') }]).sort((a, b) => a.nr - b.nr);
    i.geaendert = iso(); writeJ(path.join(d, 'info.json'), i);
    return i;
  }
  const liste = etv => (idOk(etv) ? info(etv) : null);
  function lesen(etv, nr) { if (!idOk(etv)) return null; const f = datei(etv, nr); if (!fs.existsSync(f)) return null; return entschluesseln(fs.readFileSync(f)); }
  function loeschen(etv) { if (!idOk(etv)) return false; const d = dirOf(etv); if (!fs.existsSync(d)) return false; fs.rmSync(d, { recursive: true, force: true }); return true; }
  function alle() {
    if (!fs.existsSync(DIR)) return [];
    return fs.readdirSync(DIR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => { const i = info(e.name) || {}; const T = i.teile || []; return { etv: e.name, teile: T.length, bytes: T.reduce((s, t) => s + (t.bytes || 0), 0), am: i.am || '', geaendert: i.geaendert || i.am || '', datum: i.datum || '' }; });
  }
  /* Nachtlauf: Löschliste der App abarbeiten; Ordner ohne Vermerk in den Daten (verwaist) nach einem Tag entfernen */
  function aufraeumen(l) {
    const r = { geloescht: [], verwaist: [], behalten: 0 };
    if (!l || typeof l !== 'object') return r;
    const weg = Array.isArray(l.loeschen) ? l.loeschen : [], keep = new Set(Array.isArray(l.behalten) ? l.behalten : []);
    weg.forEach(id => { if (loeschen(id)) { r.geloescht.push(id); audit('Server', 'ton gelöscht', id + ' (Löschfrist der App)'); } });
    alle().forEach(x => {
      if (keep.has(x.etv)) { r.behalten++; return; }
      if (weg.includes(x.etv)) return;
      const alter = Date.now() - new Date(x.geaendert || x.am || 0).getTime();
      if (alter > 86400000 && loeschen(x.etv)) { r.verwaist.push(x.etv); audit('Server', 'ton gelöscht', x.etv + ' (ohne Vermerk in den Daten)'); }
    });
    if (r.geloescht.length || r.verwaist.length) log('Tonaufnahmen: ' + r.geloescht.length + ' nach Frist gelöscht, ' + r.verwaist.length + ' verwaiste Ordner entfernt, ' + r.behalten + ' aufbewahrt.');
    return r;
  }

  /* ---- whisper-server als Kindprozess ---- */
  let KIND = null, NEUSTARTS = 0, STOPPED = false, SEIT = '', SEIT_MS = 0, TIMER = null; const LETZTE = [];
  function spawnKind(exe, args) {
    try { KIND = spawn(exe, args, { cwd: path.dirname(exe), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { log('Spracherkennung: Start fehlgeschlagen: ' + e.message); KIND = null; planeNeustart(exe, args); return; }
    SEIT = iso(); SEIT_MS = Date.now();
    const pid = KIND.pid; log('Spracherkennung: whisper-server gestartet (PID ' + pid + ', ' + args.join(' ') + ')'); audit('Server', 'spracherkennung gestartet', 'PID ' + pid);
    const zeile = d => String(d).split(/\r?\n/).forEach(l => { l = l.trim(); if (l) { LETZTE.push(l.slice(0, 300)); if (LETZTE.length > 40) LETZTE.shift(); } });
    KIND.stdout.on('data', zeile); KIND.stderr.on('data', zeile);
    KIND.on('error', e => { log('Spracherkennung: ' + e.message); });
    KIND.on('exit', (code, sig) => {
      log('Spracherkennung: whisper-server beendet (Code ' + code + (sig ? ', Signal ' + sig : '') + ')'); KIND = null;
      if (Date.now() - SEIT_MS > 120000) NEUSTARTS = 0;
      if (!STOPPED) planeNeustart(exe, args);
    });
  }
  function planeNeustart(exe, args) {
    NEUSTARTS++; const ms = Math.min(300000, 5000 * Math.pow(2, Math.min(6, NEUSTARTS - 1)));
    log('Spracherkennung: Neustart in ' + Math.round(ms / 1000) + ' s (Versuch ' + NEUSTARTS + ')');
    clearTimeout(TIMER); TIMER = setTimeout(() => { if (!STOPPED) spawnKind(exe, args); }, ms); if (TIMER.unref) TIMER.unref();
  }
  function start() {
    const c = cfg(); if (c.typ !== 'whisper' || !c.start) return false;
    if (!c.exe || !fs.existsSync(c.exe)) { log('Spracherkennung: whisper-server nicht gefunden' + (c.exe ? ': ' + c.exe : ' (config.json › ton.exe fehlt)') + ' – Tonaufnahme bleibt aus, bis das Programm da ist.'); return false; }
    if (!c.modellDatei || !fs.existsSync(c.modellDatei)) { log('Spracherkennung: Sprachmodell nicht gefunden' + (c.modellDatei ? ': ' + c.modellDatei : ' (config.json › ton.modellDatei fehlt)')); return false; }
    let u; try { u = new URL(c.url || DEF.url); } catch (e) { u = { hostname: '127.0.0.1', port: '8178' }; }
    const args = ['-m', c.modellDatei, '--host', u.hostname || '127.0.0.1', '--port', String(u.port || 8178), '-l', c.sprache || 'de', '--inference-path', c.pfad || DEF.pfad];
    if (+c.threads > 0) args.push('-t', String(+c.threads));
    STOPPED = false; NEUSTARTS = 0; spawnKind(c.exe, args); return true;
  }
  function stop() { STOPPED = true; clearTimeout(TIMER); if (KIND) { try { KIND.kill(); } catch (e) { /* schon weg */ } KIND = null; } }

  /* ---- Erreichbarkeit und Stand ---- */
  let PR = { at: 0, ok: false, fehler: '' };
  function pruefen(force) {
    const c = cfg(); if (c.typ === 'aus') return Promise.resolve({ at: Date.now(), ok: false, fehler: 'nicht eingerichtet' });
    if (!force && Date.now() - PR.at < 30000) return Promise.resolve(PR);
    const basis = String(c.url || DEF.url).replace(/\/+$/, ''), url = c.typ === 'openai' ? basis + '/v1/models' : basis + '/';
    return new Promise(res => {
      let u; try { u = new URL(url); } catch (e) { return res(PR = { at: Date.now(), ok: false, fehler: 'Adresse ungültig' }); }
      const q = (u.protocol === 'https:' ? https : http).request(u, { method: 'GET', headers: c.typ === 'openai' && c.key ? { Authorization: 'Bearer ' + c.key } : {} }, r => { r.resume(); r.on('end', () => res(PR = { at: Date.now(), ok: true, fehler: '' })); });
      q.on('error', e => res(PR = { at: Date.now(), ok: false, fehler: e.code === 'ECONNREFUSED' ? 'nicht erreichbar (' + u.host + ')' : e.message }));
      q.setTimeout(3000, () => q.destroy(new Error('Zeitüberschreitung'))); q.end();
    });
  }
  function status() {
    const c = cfg(), a = alle();
    return { aktiv: c.typ !== 'aus', typ: c.typ, url: c.typ === 'aus' ? '' : c.url, modell: c.typ === 'openai' ? (c.modell || 'whisper-1') : (c.modellDatei ? path.basename(c.modellDatei) : (c.modell || '')), sprache: c.sprache,
      erreichbar: PR.ok, fehler: PR.fehler, geprueft: PR.at ? new Date(PR.at).toISOString() : '', prozess: !!KIND, pid: KIND ? KIND.pid : 0, seit: KIND ? SEIT : '', neustarts: NEUSTARTS,
      versammlungen: a.length, teile: a.reduce((s, x) => s + x.teile, 0), bytes: a.reduce((s, x) => s + x.bytes, 0), letzte: LETZTE.slice(-5) };
  }
  return { aktiv: () => cfg().typ !== 'aus', typ: () => cfg().typ, transkribieren, speichern, liste, lesen, loeschen, alle, aufraeumen, start, stop, pruefen, status, verschluesseln, entschluesseln };
}
module.exports = { create, DEF, idOk, wavOk, wavInfo, pegel, multipart, saeubern, STILLE_DB, LEISE_DB, FLOSKEL };
