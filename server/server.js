#!/usr/bin/env node
'use strict';
/* Hausverwaltung – eigener Server. Node 20 oder neuer, keine weiteren Pakete nötig.
   Start:            node server.js
   Benutzer anlegen: node server.js benutzer-anlegen <login> "<Name>" <admin|mitarbeiter|lesen>
   Passwort neu:     node server.js passwort-neu <login>
   Benutzerliste:    node server.js benutzer-liste
   Prüfung einmal:   node server.js pruefen
   Datenexport:      node server.js export [Zielordner oder Datei.zip]   (LIESMICH Abschnitt 27)
   Sicherung:        node server.js sicherung | wiederherstellen <Datei> [--ja] [--alles] | ueberwachung | sicherungsschluessel | entschluesseln <Datei.enc> [Ziel]   (Abschnitt 28)
   Siehe LIESMICH.md. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');
const vm = require('vm');
const zlib = require('zlib');
const os = require('os');
const Core = require('./core.js');
const Bank = require('./bank.js');
const Portale = require('./portale.js');
const PWA = require('./pwa.js');
const Zugang = require('./zugang.js');
const Meldung = require('./meldung.js');
const Ki = require('./ki.js');
const Fern = require('./fernwartung.js');
const Protokoll = require('./protokoll.js');
const Mime = require('./mime.js');
const Export = require('./export.js');
const Sicherung = require('./sicherung.js');
const Ton = require('./ton.js');
const Ocr = require('./ocr.js');

const VERSION = '1.0';
const DIR = __dirname;

/* ---------------- Einstellungen ---------------- */
const CFG_FILE = process.env.HV_CONFIG || path.join(DIR, 'config.json');
const DEF = {
  port: 8080, host: '127.0.0.1', dataDir: './data', appFile: '../index.html', name: 'Hausverwaltung',
  publicUrl: '', maxUploadMB: 500, nightly: '03:00', backupsKeep: 30, trustProxy: true, sessionDays: 14,
  mail: { type: 'aus' }, calendar: { graph: false }, inbox: { type: 'aus' }, totpAdmin: false, totpAussen: true, innenNetze: [], filesBackupDir: '', backupKey: '', bankDir: '', fintsProduct: '', bankEveryHours: 6,
  push: { subject: '' }, vpi: { user: '', pass: '' }, themeColor: '#1f5fbf', ki: { key: '', model: 'claude-sonnet-5-5' }, ton: { typ: 'aus' }
};
let CFG = Object.assign({}, DEF);
try { if (fs.existsSync(CFG_FILE)) CFG = Object.assign({}, DEF, JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'))); }
catch (e) { console.error('config.json ist kein gültiges JSON: ' + e.message); process.exit(1); }
CFG.mail = Object.assign({ type: 'aus' }, CFG.mail || {});
CFG.calendar = Object.assign({ graph: false }, CFG.calendar || {});
CFG.inbox = Object.assign({ type: 'aus', folder: 'INBOX', everyMin: 5 }, CFG.inbox || {});
const DATA = path.resolve(DIR, CFG.dataDir);
const APP = path.resolve(DIR, CFG.appFile);
const P = {
  docs: path.join(DATA, 'docs'), files: path.join(DATA, 'files'), backups: path.join(DATA, 'backups'),
  users: path.join(DATA, 'users.json'), sessions: path.join(DATA, 'sessions.json'), events: path.join(DATA, 'events.json'), nummern: path.join(DATA, 'nummern.json'),
  secret: path.join(DATA, 'secret.json'), status: path.join(DATA, 'status.json'), audit: path.join(DATA, 'audit.log'),
  eingang: path.join(DATA, 'eingang.json'), bank: CFG.bankDir ? path.resolve(DIR, CFG.bankDir) : path.join(DATA, 'kontoauszuege'),
  push: path.join(DATA, 'push.json'), journal: path.join(DATA, 'journal')
};
for (const d of [DATA, P.docs, P.files, P.backups, P.bank, path.join(P.bank, 'erledigt'), P.journal]) fs.mkdirSync(d, { recursive: true });

/* ---------------- Hilfen ---------------- */
const now = () => new Date();
const today = () => { const d = now(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const hhmm = () => { const d = now(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const rnd = n => crypto.randomBytes(n || 24).toString('hex');
const sha = (s, a) => crypto.createHash(a || 'sha256').update(s).digest('hex');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function readJson(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return def; } }
function writeAtomic(f, data) { const t = f + '.' + rnd(4) + '.tmp'; fs.writeFileSync(t, data); fs.renameSync(t, f); }
const writeJson = (f, v) => writeAtomic(f, JSON.stringify(v, null, 1));
const LOGBUF = []; // letzte Zeilen für die Ferndiagnose, falls es kein Dienstprotokoll gibt
function log(msg) { const z = new Date().toISOString() + ' ' + msg; console.log(z); LOGBUF.push(z); if (LOGBUF.length > 400) LOGBUF.shift(); }
/* Änderungsprotokoll mit Hash-Kette (server/protokoll.js). Bis die Dokumente geladen sind, warten Einträge im Speicher. */
const PROT = Protokoll.create({ dataDir: DATA, log, altDatei: P.audit });
let PROT_OFFEN = false; const PROT_VORHER = [];
let AUDIT_UMLEITEN = false; // Befehlszeile bei laufendem Server: nur er darf in die Kette schreiben
function audit(who, act, detail, h) {
  const e = { who: who || '', act, d: detail || '', h };
  if (AUDIT_UMLEITEN) { console.log('(nicht im Änderungsprotokoll, der Server läuft) ' + act + (detail ? ': ' + String(detail).slice(0, 200) : '')); return; }
  if (!PROT_OFFEN) { PROT_VORHER.push(e); return; }
  try { PROT.schreiben(e); } catch (x) { log('Änderungsprotokoll nicht schreibbar: ' + x.message); } // Protokoll darf den Betrieb nicht stören
}
/* Prüft Kette und Dokumentdateien; bei einem Bruch einmal je neuem Befund ein Hinweis im Posteingang */
function protokollPruefen(anlass) {
  let r; try { r = PROT.pruefen(P.docs); } catch (e) { r = { ok: false, fehler: ['Prüfung abgebrochen: ' + e.message], eintraege: PROT.kopf().n, abweichend: 0 }; }
  const st = readJson(P.status, {}), sig = r.ok ? '' : sha(r.fehler.join('|')).slice(0, 16);
  if (!r.ok) {
    log('Änderungsprotokoll (' + anlass + '): ' + r.fehler.length + ' Befund(e), zuerst: ' + r.fehler[0]);
    if (st.protokollSig !== sig) inboxAdd([{ id: 'pk' + sig, quelle: 'hinweis', datum: today(), von: '', name: 'Änderungsprotokoll', betr: 'Änderungsprotokoll: Daten außerhalb der Software verändert?', text: 'Die Prüfung der Hash-Kette hat ' + r.fehler.length + ' Befund(e) ergeben:\n- ' + r.fehler.slice(0, 15).join('\n- ') + '\n\nDas kann ein Eingriff in die Dateien auf dem Server sein (Editor, Kopieren, Wiederherstellen einer alten Sicherung) oder ein Fehler. Bitte prüfen, wer Zugriff auf den Datenordner hatte, und den Hersteller informieren. Die Befunde bleiben im Protokoll stehen.' }]);
  }
  st.protokoll = { ok: r.ok, zeit: r.zeit, eintraege: r.eintraege, dokumente: r.dokumente, abweichend: r.abweichend, fehler: (r.fehler || []).slice(0, 15), anlass }; st.protokollSig = sig; writeJson(P.status, st);
  return r;
}

const SECRET = (() => {
  const s = readJson(P.secret, null) || {};
  let ch = false;
  if (!s.calToken) { s.calToken = rnd(20); ch = true; }
  if (!s.setupCode) { s.setupCode = rnd(4); ch = true; }
  if (!s.bankKey) { s.bankKey = rnd(32); ch = true; }
  if (!s.portalKey) { s.portalKey = rnd(32); ch = true; }
  if (!s.tonKey) { s.tonKey = rnd(32); ch = true; } // Schlüssel für die verschlüsselten Tonaufnahmen (Abschnitt 29)
  if (!s.vapid || !s.vapid.pub || !s.vapid.priv) { try { s.vapid = PWA.vapidKeys(); ch = true; } catch (e) { /* ohne Push weiter */ } }
  if (ch) writeJson(P.secret, s);
  return s;
})();
const CAL_TOKEN = CFG.calendarToken || SECRET.calToken;

/* ---------------- Dokumente (gemeinsame Datenbank) ---------------- */
const docFile = p => path.join(P.docs, sha(p, 'sha1') + '.json');
const store = new Core.Store({
  onWrite(p, b, who) {
    try { if (b == null) { try { fs.unlinkSync(docFile(p)); } catch (e) { /* schon weg */ } } else writeAtomic(docFile(p), JSON.stringify({ p, b })); }
    catch (e) { log('Speichern fehlgeschlagen für ' + p + ': ' + e.message); }
    audit(who, b == null ? 'löschen' : 'speichern', p, b == null ? '' : Protokoll.inhaltHash(b));
  }
});
(function loadDocs() {
  const ent = [];
  for (const f of fs.readdirSync(P.docs)) {
    if (!f.endsWith('.json')) continue;
    const v = readJson(path.join(P.docs, f), null);
    if (v && Core.validPath(v.p)) ent.push([v.p, v.b]);
  }
  store.load(ent);
  log(ent.length + ' Datensätze geladen.');
  PROT.oeffnen(ent); PROT_OFFEN = true;
  PROT_VORHER.splice(0).forEach(e => audit(e.who, e.act, e.d, e.h));
})();
/* Ereignis-Nummern gelten nur innerhalb eines Serverlaufs; nach einem Neustart laden die Browser neu */
const EPOCH = Date.now().toString(36);

/* ---------------- Transaktionsjournal: mehrere Dokumente als ein Vorgang ----------------
   Zusammengehörige Änderungen der App (Buchung, Bankimport, Zahlungslauf, Rechnungslauf) kommen mit POST /api/docs als ein Paket.
   Das Paket wird zuerst als Datei in data/journal abgelegt, dann angewendet, dann gelöscht. Stirbt der Dienst dazwischen, zieht
   der nächste Start die Datei nach – sie enthält den vollständigen neuen Inhalt jedes Dokuments, das Nachziehen ist deshalb
   beliebig oft möglich. Jedes Paket trägt eine Kennung der App: kommt dasselbe Paket nach einem Verbindungsabbruch noch einmal,
   antwortet der Server mit dem alten Ergebnis, ohne erneut zu schreiben. */
const TXF = path.join(P.journal, 'erledigt.json');
const TX = readJson(TXF, null) || {}; if (!Array.isArray(TX.liste)) TX.liste = [];
const txErledigt = id => TX.liste.find(x => x.tx === id);
function txMerken(id, ergebnis) { TX.liste.push({ tx: id, at: new Date().toISOString(), ergebnis }); if (TX.liste.length > 500) TX.liste.splice(0, TX.liste.length - 500); writeJson(TXF, TX); }
function journalAnwenden(e) { let seq = store.seq; for (const op of e.ops) seq = op.b == null ? store.del(op.p, e.who) : store.set(op.p, op.b, e.who); return seq; }
function journalPaket(e) {
  const jf = path.join(P.journal, 'tx-' + Date.now() + '-' + rnd(4) + '.json');
  writeAtomic(jf, JSON.stringify({ tx: e.tx || '', who: e.who || '', at: new Date().toISOString(), ops: e.ops }));
  const erg = { seq: EPOCH + ':' + journalAnwenden(e), n: e.ops.length };
  if (e.tx) txMerken(e.tx, erg);
  try { fs.unlinkSync(jf); } catch (x) { log('Journaldatei nicht löschbar: ' + x.message); }
  return erg;
}
function journalWiederanlauf() {
  let n = 0;
  for (const f of fs.readdirSync(P.journal).sort()) {
    if (!/^tx-.*\.json$/.test(f)) continue;
    const fp = path.join(P.journal, f), e = readJson(fp, null);
    if (e && Array.isArray(e.ops) && e.ops.length && e.ops.every(op => op && Core.validPath(op.p) && (op.b == null || typeof op.b === 'object'))) {
      const erg = { seq: EPOCH + ':' + journalAnwenden(e), n: e.ops.length, nachgezogen: true };
      if (e.tx && !txErledigt(e.tx)) txMerken(e.tx, erg);
      audit(e.who || '', 'wiederanlauf', (e.tx || f) + ' (' + e.ops.length + ' Dokumente)', sha(JSON.stringify(e.ops)));
      log('Wiederanlauf: Vorgang ' + (e.tx || f) + ' mit ' + e.ops.length + ' Dokument(en) nachgezogen.');
      try { fs.unlinkSync(fp); } catch (x) { /* beim nächsten Start noch einmal – unschädlich, der Inhalt ist derselbe */ }
      n++;
    } else { log('Journal: ' + f + ' ist unbrauchbar und wird beiseitegelegt.'); try { fs.renameSync(fp, fp + '.unbrauchbar'); } catch (x) { /* bleibt liegen */ } }
  }
  return n;
}
journalWiederanlauf();

/* ---------------- Benutzer und Sitzungen ---------------- */
const ROLES = ['admin', 'mitarbeiter', 'lesen'];
let USERS = readJson(P.users, []);
const saveUsers = () => { writeJson(P.users, USERS); setImmediate(rechteGeaendert); }; // Rolle geändert: offene Browser laden mit den neuen Leserechten neu
function hashPw(pw, salt) { return crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function checkPw(u, pw) {
  if (!u || !u.hash) return false;
  const a = Buffer.from(hashPw(pw, u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function setPw(u, pw) { u.salt = rnd(16); u.hash = hashPw(pw, u.salt); u.pwAt = new Date().toISOString(); }
const pwOk = pw => typeof pw === 'string' && pw.length >= 10;
function addUser(login, name, role, pw, extra) {
  login = String(login || '').trim().toLowerCase();
  if (!/^[a-z0-9._@+-]{2,80}$/.test(login)) throw new Error('Anmeldename: 2–80 Zeichen, nur Buchstaben, Ziffern und . _ @ + -');
  if (USERS.some(u => u.login === login)) throw new Error('Diesen Anmeldenamen gibt es schon.');
  if (!ROLES.includes(role) && !(role === 'portal' && extra && extra.zid)) throw new Error('Rolle muss admin, mitarbeiter oder lesen sein.');
  if (!pwOk(pw)) throw new Error('Das Passwort braucht mindestens 10 Zeichen.');
  const u = Object.assign({ id: 'u' + rnd(8), login, name: String(name || login).trim().slice(0, 80), role, created: new Date().toISOString() }, extra || {});
  setPw(u, pw); USERS.push(u); saveUsers();
  return u;
}
const genPw = () => crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 14);

/* Zwei-Faktor-Anmeldung (TOTP, RFC 6238) – funktioniert mit jeder Authenticator-App */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = 0, val = 0, out = ''; for (const b of buf) { val = ((val << 8) | b) & 0xffff; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(val << (5 - bits)) & 31]; return out; }
function b32dec(s) { let bits = 0, val = 0; const out = []; for (const c of String(s).replace(/[\s=]/g, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; val = ((val << 5) | i) & 0xffff; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
function totpAt(secret, step) {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(c).digest(), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1000000).padStart(6, '0');
}
function totpCheck(u, code, secret) {
  code = String(code || '').replace(/\s/g, ''); secret = secret || u.totp;
  if (!secret || !/^\d{6}$/.test(code)) return false;
  const now = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) {
    const st = now + d;
    if (totpAt(secret, st) === code) { if (u.totpLast && st <= u.totpLast) return false; u.totpLast = st; saveUsers(); return true; }
  }
  return false;
}
const PEND = new Map(); // Anmeldung wartet auf den Code aus der App
const RESETS = new Map(); // Links zum Zurücksetzen des Passworts

const SESS = new Map(Object.entries(readJson(P.sessions, {})));
let sessT = null;
const saveSess = () => { clearTimeout(sessT); sessT = setTimeout(() => writeJson(P.sessions, Object.fromEntries(SESS)), 500); };
function newSession(u, tf) {
  const tok = rnd(32);
  SESS.set(sha(tok), { uid: u.id, exp: Date.now() + CFG.sessionDays * 864e5, tf: tf ? 1 : 0 });
  saveSess();
  return tok;
}
function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return o;
}
function userOf(req) {
  const t = cookies(req).hv_s; if (!t) return null;
  const k = sha(t), s = SESS.get(k);
  if (!s || s.exp < Date.now()) { if (s) { SESS.delete(k); saveSess(); } return null; }
  const u = USERS.find(x => x.id === s.uid && !x.disabled);
  if (!u) return null;
  if (u.support) { if (!(Date.parse(u.support.bis) > Date.now())) return null; req.hvSess = s; return u; }
  if (s.exp - Date.now() < (CFG.sessionDays - 1) * 864e5) { s.exp = Date.now() + CFG.sessionDays * 864e5; saveSess(); }
  req.hvSess = s;
  return u;
}
const isHttps = req => !!req.socket.encrypted || (CFG.trustProxy && /https/i.test(req.headers['x-forwarded-proto'] || ''));
function setCookie(req, res, v, maxAge) {
  res.setHeader('Set-Cookie', 'hv_s=' + encodeURIComponent(v) + '; Path=/; HttpOnly; SameSite=Strict' + (isHttps(req) ? '; Secure' : '') + '; Max-Age=' + maxAge);
}
/* Über den Tunnel der Zentrale kommt jede Verbindung von außen; meldet das Relay eine private Adresse, gilt sie trotzdem als außen */
const ipOf = req => {
  if (req.hvTunnel) { const ip = String(req.hvIp || '').replace(/^::ffff:/i, ''); return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd]|fe[89ab])/i.test(ip) || !ip ? 'tunnel:' + ip : ip; }
  return (CFG.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
};
/* Innen oder außen? Privat- und Loopback-Adressen gelten als Büronetz, dazu die Netze aus innenNetze (IP, Präfix "203.0.113." oder CIDR "203.0.113.0/24").
   Von außen braucht jeder Mitarbeiter die zweite Anmeldestufe (totpAussen): Code aus der Authenticator-App oder, ohne App, Code per E-Mail. */
const ip4 = s => { const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s); return m && m.slice(1).every(x => +x < 256) ? (((+m[1]) << 24) | ((+m[2]) << 16) | ((+m[3]) << 8) | (+m[4])) >>> 0 : null; };
function isInnen(ip) {
  ip = String(ip || '').replace(/^::ffff:/i, '').toLowerCase(); if (!ip || ip === '::1' || ip === '127.0.0.1') return true;
  const n = ip4(ip);
  if (n != null) { if (/^(127|10)\./.test(ip) || /^192\.168\./.test(ip) || /^169\.254\./.test(ip) || (n >>> 20) === (ip4('172.16.0.0') >>> 20)) return true; }
  else if (/^(fc|fd|fe[89ab])/.test(ip)) return true;
  return (CFG.innenNetze || []).some(r => { r = String(r || '').trim().toLowerCase(); if (!r) return false; const c = /^(.+)\/(\d+)$/.exec(r);
    if (c) { const b = ip4(c[1]), l = +c[2]; if (b == null || n == null || l < 0 || l > 32) return false; const m = l === 0 ? 0 : (~0 << (32 - l)) >>> 0; return (n & m) === (b & m); }
    return ip === r || ((r.endsWith('.') || r.endsWith(':')) && ip.startsWith(r)); });
}
const aussenTf = (u, ip) => !!(CFG.totpAussen && u && u.role !== 'portal' && !isInnen(ip));
const mailCodeOk = () => CFG.mail && (CFG.mail.type === 'smtp' || CFG.mail.type === 'graph');
const TRIES = new Map();
function tooMany(ip) {
  const t = TRIES.get(ip); if (!t) return false;
  if (Date.now() - t.first > 15 * 60e3) { TRIES.delete(ip); return false; }
  return t.n >= 10;
}
function failTry(ip) { const t = TRIES.get(ip) || { n: 0, first: Date.now() }; t.n++; TRIES.set(ip, t); }

/* ---------------- HTTP-Grundlagen ---------------- */
const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };
function send(res, code, body, type, extra) {
  const h = Object.assign({ 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, SEC_HEADERS, extra || {});
  const b = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body));
  h['Content-Length'] = b.length;
  res.writeHead(code, h); res.end(b);
}
const json = (res, code, v) => send(res, code, JSON.stringify(v), 'application/json; charset=utf-8');
const fail = (res, code, c, msg) => json(res, code, { error: { code: c, message: msg || c } });
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', d => { n += d.length; if (n > max) { reject(Object.assign(new Error('zu groß'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}
async function bodyJson(req, max) { const b = await readBody(req, max || 8 * 1048576); try { return JSON.parse(b.toString('utf8') || '{}'); } catch (e) { throw Object.assign(new Error('Ungültiges JSON'), { status: 400 }); } }
async function bodyForm(req) { const b = await readBody(req, 65536); return Object.fromEntries(new URLSearchParams(b.toString('utf8'))); }
/* Schutz gegen fremde Seiten: Änderungen nur mit eigenem Kopf-Feld (Formulare: gleiche Herkunft) */
const apiOk = req => req.headers['x-hv'] === '1';
function sameOrigin(req) {
  const o = req.headers.origin || req.headers.referer || ''; if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch (e) { return false; }
}

/* ---------------- Seiten: Anmeldung, Einrichtung, Benutzer ---------------- */
function page(title, body) {
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:#f4f5f7;color:#1d2433;margin:0;display:flex;justify-content:center}
.c{background:#fff;margin:48px 16px;padding:28px 32px;border-radius:12px;box-shadow:0 2px 14px #0001;max-width:760px;width:100%}h1{font-size:21px;margin:0 0 16px}
label{display:block;margin:10px 0 4px;font-weight:600}input,select{font:inherit;padding:8px 10px;border:1px solid #c9ced8;border-radius:7px;width:100%;box-sizing:border-box}
button{font:inherit;padding:9px 16px;border-radius:7px;border:1px solid #2f5bd3;background:#2f5bd3;color:#fff;cursor:pointer;margin-top:14px}button.s{background:#fff;color:#2f5bd3;padding:4px 10px;margin:0 4px 0 0}
.w{color:#b3261e}.ok{color:#1e7d34}.mu{color:#667085;font-size:13px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #eceff3;font-size:14px}code{background:#f1f3f7;padding:1px 5px;border-radius:4px}</style></head>
<body><div class="c">${body}</div></body></html>`;
}
const loginPage = (msg, l) => page('Anmelden – ' + CFG.name, `<h1>${esc(CFG.name)}</h1><form method="post" action="/login">
<label>Anmeldename oder E-Mail-Adresse<input name="login" autocomplete="username" value="${esc(l || '')}" autofocus></label><label>Passwort<input name="pw" type="password" autocomplete="current-password"></label>
${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Anmelden</button></form>
<p class="mu" style="margin-top:22px"><a href="/passwort-vergessen">Passwort vergessen?</a> · Mieter und Eigentümer: <a href="/portal/registrieren">Mit Zugangscode registrieren</a></p>`);
const codePage = (pt, msg, art) => page('Bestätigung – ' + CFG.name, `<h1>Bestätigungscode</h1><p>${art === 'mail' ? 'Du meldest dich von außerhalb des Büronetzes an. Ein 6-stelliger Code ist an deine E-Mail-Adresse unterwegs (gültig 10 Minuten) – bitte hier eingeben. Dauerhaft bequemer: unter Benutzer die Authenticator-App einrichten.' : 'Bitte den 6-stelligen Code aus deiner Authenticator-App eingeben.'}</p><form method="post" action="/login"><input type="hidden" name="pt" value="${esc(pt)}">
<label>Code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" autofocus></label>${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Bestätigen</button></form>`);
const regPage = (msg, v) => { v = v || {}; return page('Portal – Registrieren', `<h1>Zugang zum Portal</h1><p>Den Zugangscode hast du von deiner Hausverwaltung per E-Mail oder Brief erhalten.</p><form method="post" action="/portal/registrieren">
<label>Zugangscode<input name="code" value="${esc(v.code || '')}" autocomplete="off" style="text-transform:uppercase"></label><label>E-Mail-Adresse (dein Anmeldename)<input name="mail" type="email" value="${esc(v.mail || '')}" autocomplete="email"></label>
<label>Passwort (mindestens 10 Zeichen)<input name="pw" type="password" autocomplete="new-password"></label><label>Passwort wiederholen<input name="pw2" type="password" autocomplete="new-password"></label>
${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Registrieren</button></form><p class="mu" style="margin-top:18px"><a href="/login">Schon registriert? Anmelden</a></p>`); };
const forgotPage = (msg, ok) => page('Passwort vergessen', `<h1>Passwort vergessen</h1>${ok ? `<p class="ok">${esc(ok)}</p>` : `<p>Gib deine E-Mail-Adresse oder deinen Anmeldenamen ein. Ist eine E-Mail-Adresse hinterlegt, bekommst du einen Link zum Zurücksetzen (gültig 1 Stunde).</p>
<form method="post" action="/passwort-vergessen"><label>E-Mail-Adresse oder Anmeldename<input name="login" autocomplete="username"></label>${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Link anfordern</button></form>`}<p class="mu" style="margin-top:18px"><a href="/login">Zur Anmeldung</a></p>`);
const newPwPage = (t, msg) => page('Neues Passwort', `<h1>Neues Passwort</h1><form method="post" action="/passwort-neu"><input type="hidden" name="t" value="${esc(t)}"><label>Neues Passwort (mindestens 10 Zeichen)<input name="pw" type="password" autocomplete="new-password"></label><label>Wiederholen<input name="pw2" type="password" autocomplete="new-password"></label>${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Speichern</button></form>`);
const setupPage = msg => page('Einrichtung', `<h1>Ersteinrichtung</h1><p>Lege das erste Admin-Konto an. Den Einrichtungscode findest du in der Datei <code>data/secret.json</code> (Feld <code>setupCode</code>) oder in der Server-Ausgabe beim Start.</p>
<form method="post" action="/setup"><label>Einrichtungscode<input name="code" autocomplete="off"></label><label>Dein Name<input name="name"></label><label>Anmeldename<input name="login" autocomplete="username"></label>
<label>Passwort (mindestens 10 Zeichen)<input name="pw" type="password" autocomplete="new-password"></label><label>Passwort wiederholen<input name="pw2" type="password" autocomplete="new-password"></label>
${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Konto anlegen</button></form>`);
function usersPage(u) {
  const adm = u.role === 'admin', base = (CFG.publicUrl || '').replace(/\/$/, '');
  return page('Benutzer – ' + CFG.name, `<h1>Benutzer und Server</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/logout">Abmelden</a></p>
${needTotp(u) ? '<p class="w"><b>Bitte zuerst die Zwei-Faktor-Anmeldung einrichten</b> – für Admins ist sie auf diesem Server Pflicht.</p>' : ''}
<h3>Mein Passwort</h3><div><label>Bisheriges Passwort<input id="o" type="password"></label><label>Neues Passwort (mindestens 10 Zeichen)<input id="n" type="password"></label><button onclick="pw()">Ändern</button> <span id="pr"></span></div>
<h3 style="margin-top:28px">Zwei-Faktor-Anmeldung</h3><div id="tf">…</div>
<h3 style="margin-top:28px">Browser-Erweiterung</h3><div id="ek">…</div>
${adm ? `<h3 style="margin-top:28px">Benutzer</h3><div id="ul">…</div>
<h4>Neuer Benutzer</h4><label>Name<input id="nn"></label><label>Anmeldename<input id="nl"></label><label>Rolle<select id="nr"><option value="mitarbeiter">Mitarbeiter (lesen und schreiben)</option><option value="lesen">Nur lesen</option><option value="admin">Admin (alles, auch Einstellungen)</option></select></label>
<button onclick="add()">Anlegen</button> <span id="ar"></span><p class="mu">Das Startpasswort wird einmal angezeigt. Gib es persönlich weiter; die Person ändert es danach hier selbst.<br>In der Software ordnet der Admin neue Personen anschließend unter Einstellungen › Mitarbeiter und Zugänge zu.</p>
<h3 style="margin-top:28px">Zugang von außen</h3><p>Für Mitarbeiter unterwegs und das Portal der Mieter und Eigentümer: Adresse mit Zertifikat, per Portfreigabe oder Tunnel über die Zentrale. <a href="/zugang">Zugang von außen einrichten</a></p><h3 style="margin-top:28px">Zentrale und Lizenz</h3><p>Nächtliche Technik-Meldung an den Hersteller (ohne Kundendaten), Lizenz und gebuchte Stufen: <a href="/zentrale">Zentrale und Lizenz</a></p><h3 style="margin-top:28px">Fernwartung</h3><p>Diagnose, Wartungsbefehle und Support-Sitzung des Herstellers, Fälle mit Ursache: <a href="/fernwartung">Fernwartung</a></p><h3 style="margin-top:28px">KI</h3><p>Tag- und Nachtmodell auf diesem Server, nach Hardware gewählt, oder Cloud-Anbindung: <a href="/ki">KI einrichten</a></p><h3 style="margin-top:28px">Bankzugänge</h3><p>Kontoumsätze automatisch per EBICS, FinTS oder finAPI abholen: <a href="/bank">Bankzugänge verwalten</a></p><h3 style="margin-top:28px">Immobilienportale</h3><p>Inserate mit einem Klick auf ImmoScout24, Immowelt und Kleinanzeigen veröffentlichen: <a href="/portale">Portalzugänge verwalten</a></p>
<h3 style="margin-top:28px">Server</h3><div id="st">…</div><button onclick="run()">Fristen jetzt prüfen</button> <span id="rr"></span>
<h3 style="margin-top:28px">Sicherung und Überwachung</h3><div id="uw">…</div><button onclick="sichern()">Sicherung jetzt schreiben</button> <span id="sr"></span><p class="mu">Jede Nacht schreibt der Server eine Sicherung nach <code>data/backups</code> und, wenn eingerichtet, eine verschlüsselte Zweitkopie in einen zweiten Ordner. Die Überwachung prüft stündlich Alter, freien Platz und Fehler; neue Warnungen stehen im Änderungsprotokoll und im Eingang. Wiederherstellen auf dem Server bei gestopptem Dienst: <code>node server.js wiederherstellen &lt;Datei&gt;</code> (LIESMICH Abschnitt 28).</p>
<h3 style="margin-top:28px">Datenexport</h3><p><a href="/api/export">⬇ Vollständiger Datenexport (ZIP)</a> – alle Listen als CSV und JSON, Schreiben und Protokolle als Text, alle Dateien unter ihrem Namen, Inhaltsverzeichnis mit Prüfsummen. Für Prüfer oder einen Nachfolger; jeder Export steht im Änderungsprotokoll. Auf dem Server auch als Befehl: <code>node server.js export [Ordner]</code>.</p>
<h3 style="margin-top:28px">Kalender abonnieren</h3><p>Diese Adresse in Outlook, Apple Kalender, Google Kalender oder Thunderbird als <b>Internetkalender abonnieren</b>. Sie enthält alle offenen Fristen, Termine und Eigentümerversammlungen und aktualisiert sich selbst.</p>
<p><code id="ics">${esc((base || '') + '/kalender/' + CAL_TOKEN + '.ics')}</code></p><p class="mu">Wer diese Adresse kennt, sieht die Termine. Nicht weitergeben.</p>` : ''}
<script>
const H={'Content-Type':'application/json','X-HV':'1'};const $=i=>document.getElementById(i);const E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
if(!/^https?:/.test($('ics')?$('ics').textContent:'x'))$('ics')&&($('ics').textContent=location.origin+$('ics').textContent);
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
async function pw(){try{await api('POST','/api/password',{old:$('o').value,pw:$('n').value});$('pr').textContent='✓ geändert';$('o').value=$('n').value=''}catch(e){$('pr').textContent=e.message}}
async function tf(){const m=await api('GET','/api/me');$('tf').innerHTML='<p class="mu">Diese Verbindung gilt als <b>'+(m.innen?'Büronetz (innen)':'außen')+'</b>. '+(m.aussenTf?'Von außen ist für alle Mitarbeiter die zweite Stufe Pflicht: Code aus der Authenticator-App'+(m.mailCode?' oder, solange keine App eingerichtet ist, ein Code per E-Mail.':'. Ohne App'+(m.totpOn?'':' und ohne E-Mail-Versand')+' ist die Anmeldung von außen nicht möglich.'):'Die zweite Stufe von außen ist auf diesem Server ausgeschaltet (totpAussen).')+'</p>'+(m.totpOn?'<p class="ok">Eingeschaltet. Bei jeder Anmeldung wird der Code aus der App abgefragt.</p><label>Passwort zum Ausschalten<input id="tfp" type="password"></label><button onclick="tfOff()">Ausschalten</button>':'<p>Bei der Anmeldung wird zusätzlich ein 6-stelliger Code aus einer Authenticator-App abgefragt (zum Beispiel Microsoft Authenticator, Google Authenticator oder 2FAS). Dringend empfohlen für Admins.</p><button onclick="tfStart()">Einrichten</button>')}
async function tfStart(){const r=await api('POST','/api/totp/start');$('tf').innerHTML='<p>1. In der Authenticator-App „Konto hinzufügen“ und „Schlüssel manuell eingeben“ wählen, dann diesen Schlüssel eintragen:</p><p><code style="font-size:16px">'+E(r.secret.replace(/(.{4})/g,'$1 '))+'</code></p><p class="mu">Am Handy geht es auch direkt: <a href="'+E(r.uri)+'">in der App öffnen</a></p><label>2. Den angezeigten 6-stelligen Code eingeben<input id="tfc" inputmode="numeric"></label><button onclick="tfOk()">Bestätigen</button> <span id="tfr" class="w"></span>'}
async function tfOk(){try{await api('POST','/api/totp/confirm',{code:$('tfc').value});tf()}catch(e){$('tfr').textContent=e.message}}
async function tfOff(){try{await api('POST','/api/totp/off',{pw:$('tfp').value});tf()}catch(e){alert(e.message)}}
async function ek(){const m=await api('GET','/api/me');$('ek').innerHTML='<p>Die Erweiterung „Hausverwaltung mit Wissen – Portale“ (Ordner extension, in Chrome oder Edge als entpackte Erweiterung laden) füllt Inserate auf ImmoScout24, Immowelt und Kleinanzeigen aus und meldet sie zurück. Sie meldet sich mit einem Schlüssel an, der zu deinem Konto gehört.</p>'+(m.extKey?'<p class="ok">Schlüssel vorhanden (erzeugt '+E(m.extKeyAt)+').</p><button onclick="ekNew()">Neuen Schlüssel erzeugen</button> <button onclick="ekDel()">Schlüssel löschen</button>':'<button onclick="ekNew()">Schlüssel erzeugen</button>')+'<div id="ekr"></div>'}
async function ekNew(){try{const r=await api('POST','/api/extkey');$('ekr').innerHTML='<p class="w">Diesen Schlüssel jetzt in die Erweiterung eintragen (Reiter „Server“) – er wird nur einmal angezeigt:</p><p><code style="font-size:15px">'+E(r.key)+'</code></p>'}catch(e){$('ekr').textContent=e.message}}
async function ekDel(){try{await api('DELETE','/api/extkey');ek()}catch(e){alert(e.message)}}
tf();ek();
${adm ? `async function load(){const l=await api('GET','/api/users');$('ul').innerHTML='<table><tr><th>Name</th><th>Anmeldename</th><th>Rolle</th><th></th></tr>'+l.map(u=>'<tr><td>'+E(u.name)+(u.totpOn?' 🔐':'')+'</td><td>'+E(u.login)+'</td><td>'+(u.role=='portal'?'Portal (Mieter/Eigentümer)':'<select onchange="upd(\\''+u.id+'\\',{role:this.value})">'+['admin','mitarbeiter','lesen'].map(r=>'<option'+(r==u.role?' selected':'')+'>'+r+'</option>').join('')+'</select>')+'</td><td><button class="s" onclick="reset(\\''+u.id+'\\')">Neues Passwort</button><button class="s" onclick="upd(\\''+u.id+'\\',{disabled:'+(!u.disabled)+'})">'+(u.disabled?'Freigeben':'Sperren')+'</button></td></tr>').join('')+'</table>';
const s=await api('GET','/api/status');$('st').innerHTML='<p>Version '+E(s.version)+' · '+s.docs+' Datensätze · '+E(s.files)+' Dateien · E-Mail: '+E(s.mail)+'<br>Postfach: '+E(s.inbox)+(s.queue?' · '+s.queue+' Einträge warten':'')+'<br>Letzte nächtliche Prüfung: '+E(s.last?s.last.at+' – '+(s.last.ok?s.last.neu+' neue Fristen, '+s.last.fristenOffen+' offen':'Fehler: '+s.last.fehler):'noch keine')+' · nächste: täglich '+E(s.nightly)+' Uhr<br>Letzte Sicherung: '+E(s.backup||'noch keine')+'<br>Änderungsprotokoll: '+(s.protokoll?s.protokoll.eintraege+' Einträge, geprüft '+E(String(s.protokoll.zeit||'').replace('T',' ').slice(0,16))+' – '+(s.protokoll.ok?'Kette lückenlos, '+s.protokoll.dokumente+' Dokumente unverändert':'<b style="color:#b42318">'+s.protokoll.fehler.length+' Befund(e): '+s.protokoll.fehler.slice(0,5).map(E).join(' · ')+'</b>'):'noch nicht geprüft')+'</p>';uw(s.ueberwachung)}
function uw(u){if(!u||u.fehler){$('uw').textContent='Überwachung nicht verfügbar'+(u&&u.fehler?': '+u.fehler:'');return}const z=t=>E(String(t||'').replace('T',' ').slice(0,16)),rot='<b style="color:#b42318">',gb=p=>p&&!p.fehler?p.freiGB+' GB frei von '+p.gesamtGB+' GB ('+p.prozent+' %)':'nicht messbar';const sk=u.sicherung,zk=u.zweitkopie;let h='<table><tr><th>Letzte Sicherung</th><td>'+(sk.letzte?E(sk.letzte)+(sk.zeit?' – '+z(sk.zeit):'')+(sk.alterStunden!=null?' ('+Math.round(sk.alterStunden)+' h alt)':'')+(sk.ok===false?' '+rot+'fehlgeschlagen: '+E(sk.fehler)+'</b>':'')+'<br>'+sk.anzahl+' Stände vorhanden, behalten werden '+sk.behalten:rot+'noch keine</b>')+'</td></tr><tr><th>Zweitkopie</th><td>'+(zk.eingerichtet?E(zk.ziel)+(zk.verschluesselt?' (verschlüsselt)':' <b style="color:#b45309">(unverschlüsselt)</b>')+(zk.erreichbar===false?' – '+rot+'nicht erreichbar</b>':'')+'<br>'+(zk.zeit?'zuletzt '+z(zk.zeit)+', '+zk.dateien+' Dateien kopiert'+(zk.ok===false?' – '+rot+'fehlgeschlagen: '+E(zk.fehler)+'</b>':''):'noch nicht gelaufen'):'nicht eingerichtet (filesBackupDir in config.json)')+'</td></tr><tr><th>Freier Platz</th><td>Datenordner: '+gb(u.platz.daten)+(u.platz.zweitkopie?'<br>Zweitkopie: '+gb(u.platz.zweitkopie):'')+'</td></tr><tr><th>Nächtliche Prüfung</th><td>'+(u.nacht?z(u.nacht.zeit)+' – '+(u.nacht.ok?'ohne Fehler':rot+'Fehler: '+E(u.nacht.fehler)+'</b>'):'noch keine')+'</td></tr></table>';h+=u.warnungen.length?'<p style="color:#b42318"><b>'+u.warnungen.length+' Warnung(en):</b><br>'+u.warnungen.map(E).join('<br>')+'</p>':'<p style="color:#067647">✓ Keine Warnungen (Stand '+z(u.zeit)+')</p>';if(u.hinweise.length)h+='<p class="mu">'+u.hinweise.map(E).join('<br>')+'</p>';$('uw').innerHTML=h}
async function sichern(){$('sr').textContent='läuft …';try{const r=await api('POST','/api/sicherung');$('sr').textContent=r.ok?'✓ '+r.sicherung.name+' geschrieben'+(r.zweitkopie?(r.zweitkopie.ok?', Zweitkopie: '+r.zweitkopie.dateien+' Dateien':', Zweitkopie fehlgeschlagen: '+r.zweitkopie.fehler):''):'Fehler: '+r.fehler;load()}catch(e){$('sr').textContent=e.message}}
async function add(){try{const r=await api('POST','/api/users',{name:$('nn').value,login:$('nl').value,role:$('nr').value});$('ar').innerHTML='✓ Startpasswort: <code>'+E(r.pw)+'</code>';load()}catch(e){$('ar').textContent=e.message}}
async function upd(id,b){try{await api('PATCH','/api/users/'+id,b);load()}catch(e){alert(e.message);load()}}
async function reset(id){if(!confirm('Neues Passwort erzeugen? Das alte gilt dann nicht mehr.'))return;try{const r=await api('PATCH','/api/users/'+id,{reset:true});alert('Neues Passwort: '+r.pw)}catch(e){alert(e.message)}}
async function run(){$('rr').textContent='läuft …';try{const r=await api('POST','/api/pruefen');$('rr').textContent=r.ok?'✓ '+r.neu+' neue Fristen, '+r.fristenOffen+' offen':'Fehler: '+r.fehler;load()}catch(e){$('rr').textContent=e.message}}
load();` : ''}
</script>`);
}

/* ---------------- App ausliefern ---------------- */
let APPC = { m: 0, html: '' };
function appHtml() {
  const st = fs.statSync(APP);
  if (st.mtimeMs !== APPC.m) APPC = { m: st.mtimeMs, html: fs.readFileSync(APP, 'utf8') };
  return APPC.html;
}
function mailName() { return CFG.mail.type === 'graph' ? 'Outlook (Microsoft 365)' : CFG.mail.type === 'smtp' ? 'E-Mail-Server' : ''; }
function serveApp(req, res, u) {
  let html;
  try { html = appHtml(); } catch (e) { return send(res, 500, 'Die App-Datei wurde nicht gefunden: ' + APP); }
  const info = { v: VERSION, name: CFG.name, user: { id: u.id, name: u.name, role: u.role }, mail: mailName(), drafts: CFG.mail.type === 'graph', kal: '/kalender/' + CAL_TOKEN + '.ics', kalGraph: !!(CFG.calendar.graph && CFG.mail.type === 'graph'), maxUploadMB: CFG.maxUploadMB, epoch: EPOCH, ton: !!(TON && TON.aktiv()), ocr: !!(OCR && OCR.aktiv()), tonTyp: TON ? TON.typ() : 'aus', module: modulLizenz() };
  const inj = '<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="' + esc(CFG.themeColor || '#1f5fbf') + '"><meta name="apple-mobile-web-app-capable" content="yes"><link rel="apple-touch-icon" href="/icon-192.png"><script>window.HV_SERVER=' + JSON.stringify(info).replace(/</g, '\\u003c') + '</script>';
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + inj) : inj + html;
  send(res, 200, html, 'text/html; charset=utf-8');
}

/* ---------------- Rechte auf Dokumente ---------------- */
function canRead(u, p) {
  const m = /^data\/users\/([^/]+)\//.exec(p);
  if (m) return m[1] === u.id;
  return /^[cdb]\//.test(p) && !verborgen(u, p);
}
function canWrite(u, p) {
  if (u.role === 'lesen') return false;
  const m = /^data\/users\/([^/]+)\/hv$/.exec(p);
  if (m) return m[1] === u.id;
  if (/^c\//.test(p)) return u.role === 'admin';
  if (verborgen(u, p)) return false; // gesperrte Liste: weder lesen noch überschreiben
  return /^[db]\//.test(p);
}

/* ---------------- Leserechte je Bereich ----------------
   Bewerber- und Interessentendaten gibt der Server nur an Konten heraus, die in den Mitarbeiter-Rechten der App
   (Einrichtung › Mitarbeiter, Liste c/ma, Feld r) den Bereich „Vermarktung“ (Vermietung) haben, die Bonusverteilung nur an Admins.
   Ein Konto ohne verknüpften Mitarbeiter sieht diese Listen nicht. Was ein Konto nicht lesen darf, darf es auch nicht schreiben. */
const BEREICH_LISTEN = { selbst: 'Vermarktung', anfragen: 'Vermarktung', suchprofile: 'Vermarktung', besicht: 'Vermarktung', gwg: 'Vermarktung', maklervertr: 'Vermarktung', provisionen: 'Vermarktung', bonus: '' }; // '' = nur Admin
let MA_RECHTE = null;
function maRechte() {
  if (MA_RECHTE) return MA_RECHTE;
  const m = new Map();
  for (const { id, data } of store.list('c')) {
    if (!/^ma\.a~\d+$/.test(id) || !data || typeof data.j !== 'string') continue;
    let a; try { a = JSON.parse(data.j); } catch (e) { continue; }
    for (const k in a) { const x = Array.isArray(a[k]) ? a[k][1] : null; if (x && typeof x === 'object' && x.uid) m.set(String(x.uid), x.r && typeof x.r === 'object' ? x.r : {}); }
  }
  return (MA_RECHTE = m);
}
function verborgeneListen(u) {
  if (!u) return Object.keys(BEREICH_LISTEN);
  if (u.role === 'admin') return [];
  const r = maRechte().get(u.id) || {};
  return Object.keys(BEREICH_LISTEN).filter(k => !BEREICH_LISTEN[k] || !r[BEREICH_LISTEN[k]]);
}
const listeVon = p => { const m = /^[cd]\/([A-Za-z0-9_]+)\.[a-z]~\d+$/.exec(p); return m ? m[1] : ''; };
function verborgen(u, p) { const k = listeVon(p); return !!k && Object.prototype.hasOwnProperty.call(BEREICH_LISTEN, k) && verborgeneListen(u).includes(k); }
/* ---------------- Leserecht je Datensatz (Zeiterfassung, Entscheidung 9 vom 23.12.2026, LIESMICH Abschnitt 22) ----------------
   zeit, stempel, uebst, ztabw: nur die Person selbst, ihre Vorgesetzten (Kette über ma.vorg) und Admins sehen und schreiben die Einträge.
   urlaub, krank: andere sehen nur „abwesend von–bis“ (id, ma, von, bis, Status) ohne Grund und Notiz. Das Gehalt (ma.gehalt) sehen nur Admin, Person und Vorgesetzte.
   Beim Schreiben verschmilzt der Server die Liste: fremde Einträge bleiben erhalten; fremde Neueinträge, Selbstgenehmigung von Urlaub und Änderungen in abgeschlossenen Monaten werden abgelehnt. */
const REKORD = { zeit: 1, stempel: 1, uebst: 1, ztabw: 1, urlaub: 2, krank: 2 };
let MA_ALLE = null, CFG_SRV = null;
function maAlle() {
  if (MA_ALLE) return MA_ALLE;
  const out = [];
  for (const { id, data } of store.list('c')) {
    if (!/^ma\.a~\d+$/.test(id) || !data || typeof data.j !== 'string') continue;
    let a; try { a = JSON.parse(data.j); } catch (e) { continue; }
    for (const k in a) { const x = Array.isArray(a[k]) ? a[k][1] : null; if (x && typeof x === 'object') out.push(x); }
  }
  return (MA_ALLE = out);
}
function cfgServer() {
  if (CFG_SRV) return CFG_SRV;
  const o = {};
  for (const { id, data } of store.list('c')) {
    if (!/^cfg\.m~\d+$/.test(id) || !data || typeof data.j !== 'string') continue;
    let a; try { a = JSON.parse(data.j); } catch (e) { continue; }
    for (const k in a) o[k] = Array.isArray(a[k]) ? a[k][1] : a[k];
  }
  return (CFG_SRV = o);
}
const maVon = u => u ? (maAlle().find(x => x.uid && String(x.uid) === String(u.id)) || maAlle().find(x => x.name === u.name) || null) : null;
function maChef(m, name) { const l = maAlle(); let p = l.find(x => x.name === name), n = 0; while (m && p && p.vorg && n++ < 12) { if (p.vorg === m.name) return true; p = l.find(x => x.name === p.vorg); } return false; }
function sichtbar(u, rec, m) { if (!u || u.role === 'admin') return true; if (!rec || typeof rec !== 'object') return false; const name = m ? m.name : u.name; return rec.ma === name || (!!m && maChef(m, rec.ma)); }
const rekordListe = (u, p) => !!(u && u.role !== 'admin' && REKORD[listeVon(p)]);
const parseJ = j => { if (typeof j !== 'string') return {}; try { const a = JSON.parse(j); return a && typeof a === 'object' && !Array.isArray(a) ? a : {}; } catch (e) { return {}; } };
const recOf = e => Array.isArray(e) ? e[1] : null;
function rechteLesen(u, p, b) {
  if (!u || u.role === 'admin' || !b || typeof b.j !== 'string') return b;
  const k = listeVon(p); if (!k) return b;
  const m = maVon(u);
  if (/^c\//.test(p) && k === 'ma') {
    const a = parseJ(b.j); let ge = false;
    for (const id in a) { const r = recOf(a[id]); if (r && r.gehalt != null && !(r.name === (m ? m.name : u.name) || (m && maChef(m, r.name)))) { const c = Object.assign({}, r); delete c.gehalt; a[id] = [a[id][0], c]; ge = true; } }
    return ge ? Object.assign({}, b, { j: JSON.stringify(a) }) : b;
  }
  if (!REKORD[k]) return b;
  const a = parseJ(b.j), out = {}; let ge = false;
  for (const id in a) { const r = recOf(a[id]); if (!r) continue; if (sichtbar(u, r, m)) { out[id] = a[id]; continue; } ge = true; if (REKORD[k] === 2) out[id] = [a[id][0], { id: r.id, ma: r.ma, von: r.von, bis: r.bis, st: r.st, halb: r.halb, abwesend: 1 }]; }
  return ge ? Object.assign({}, b, { j: JSON.stringify(out) }) : b;
}
function rechteSchreiben(u, p, b) {
  const k = listeVon(p);
  if (!u || u.role === 'admin' || !REKORD[k] || !b || typeof b.j !== 'string') return b;
  const m = maVon(u), name = m ? m.name : u.name, alt = store.get(p), a0 = parseJ(alt && alt.j), a1 = parseJ(b.j), out = {};
  const abschluss = ((cfgServer().zeit || {}).abschluss) || {}, zu = r => (k === 'zeit' || k === 'stempel') && r && r.datum && abschluss[String(r.datum).slice(0, 7)];
  const e403 = msg => Object.assign(new Error(msg), { status: 403 });
  if (!m) throw e403('Du bist nicht als Mitarbeiter eingetragen – der Admin verknüpft dein Konto unter Firma › Organigramm.');
  for (const id in a0) { const r0 = recOf(a0[id]); if (!sichtbar(u, r0, m)) { out[id] = a0[id]; continue; } if (a1[id] === undefined && zu(r0)) throw e403('Der Monat ' + String(r0.datum).slice(0, 7) + ' ist abgeschlossen – Löschen nur durch den Admin.'); }
  for (const id in a1) {
    if (out[id] !== undefined) continue; // fremder Eintrag: bleibt, wie er gespeichert ist
    const r1 = recOf(a1[id]); if (!r1) continue; const r0 = a0[id] ? recOf(a0[id]) : null;
    if (!sichtbar(u, r1, m)) throw e403('Einträge für ' + (r1.ma || '?') + ' legen nur die Person selbst, ihre Vorgesetzten oder der Admin an.');
    const neu = !a0[id] || JSON.stringify(recOf(a0[id])) !== JSON.stringify(r1);
    if (neu && (zu(r1) || zu(r0))) throw e403('Der Monat ' + String((r1.datum || (r0 && r0.datum) || '')).slice(0, 7) + ' ist abgeschlossen – Änderungen nur durch den Admin.');
    if (k === 'urlaub' && neu && r1.ma === name && (r1.st === 'genehmigt' || r1.st === 'abgelehnt') && (!r0 || r0.st !== r1.st)) throw e403('Den eigenen Urlaubsantrag genehmigt oder lehnt die vorgesetzte Person oder der Admin ab.');
    out[id] = a1[id];
  }
  return Object.assign({}, b, { j: JSON.stringify(out) });
}
/* Microsoft 365 (Entscheidung 11, LIESMICH Abschnitt 31): Kalender und Abwesenheitsnotiz im Postfach der Person; ohne Freigabe Verwaltungskalender und Text zum Einfügen */
const tagDanach = d => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
async function m365Abwesenheit(j) {
  const TZ = 'W. Europe Standard Time', text = String(j.text || '').slice(0, 4000), von = j.von, bis = j.bis || j.von, mail = String(j.mail || '').trim(), betreff = String(j.betreff || 'Abwesend').slice(0, 120), wer = String(j.ma || '').slice(0, 80);
  if (!CFG.mail || CFG.mail.type !== 'graph') return { weg: 'text', text, hinweis: 'Kein Microsoft 365 eingerichtet (config.json › mail.type „graph“) – Abwesenheitstext zum Einfügen.' };
  const ev = { subject: betreff, isAllDay: true, showAs: 'oof', start: { dateTime: von + 'T00:00:00', timeZone: TZ }, end: { dateTime: tagDanach(bis) + 'T00:00:00', timeZone: TZ }, body: { contentType: 'Text', content: text } };
  let fehler = '';
  if (mail && addrOk(mail)) {
    try {
      await graph('POST', '/events', ev, mail);
      try { await graph('PATCH', '/mailboxSettings', { automaticRepliesSetting: { status: 'scheduled', scheduledStartDateTime: { dateTime: von + 'T00:00:00', timeZone: TZ }, scheduledEndDateTime: { dateTime: tagDanach(bis) + 'T00:00:00', timeZone: TZ }, internalReplyMessage: text, externalReplyMessage: text, externalAudience: 'all' } }, mail); return { weg: 'person', kalender: true, notiz: true }; }
      catch (e) { return { weg: 'person', kalender: true, notiz: false, text, hinweis: 'Kalender eingetragen, Abwesenheitsnotiz nicht (' + e.message + ') – Text zum Einfügen.' }; }
    } catch (e) { fehler = e.message; }
  }
  try { await graph('POST', '/events', Object.assign({}, ev, { subject: (wer ? wer + ': ' : '') + betreff, showAs: 'free' }), CFG.mail.from); return { weg: 'verwaltung', kalender: true, text, hinweis: (mail ? 'Postfach der Person nicht freigegeben' + (fehler ? ' (' + fehler + ')' : '') : 'Keine Mailadresse der Person hinterlegt') + ' – Eintrag im Verwaltungskalender, Abwesenheitstext zum Einfügen.' }; }
  catch (e) { return { weg: 'text', text, hinweis: 'Microsoft 365 nicht erreichbar: ' + e.message + ' – Abwesenheitstext zum Einfügen.' }; }
}
store.subscribe(e => { if (e.col === 'c' && /^ma\./.test(e.id)) { MA_RECHTE = null; MA_ALLE = null; setImmediate(rechteGeaendert); } if (e.col === 'c' && /^cfg\./.test(e.id)) CFG_SRV = null; });
/* Rechte geändert: Browser, deren sichtbare Listen sich ändern, laden neu (der Adapter in index.html holt dann alles neu) */
function rechteGeaendert() {
  for (const [c, k] of CLIENTS) {
    const s = verborgeneListen(USERS.find(x => x.id === k.uid)).join(',');
    if (s === k.sig) continue;
    k.sig = s; try { c.write('event: reset\ndata: {}\n\n'); } catch (x) { CLIENTS.delete(c); }
  }
}

/* ---------------- Live-Änderungen (Server-Sent Events) ---------------- */
const CLIENTS = new Map(); // Antwort-Stream → { uid, sig }
store.subscribe(e => {
  if (e.col !== 'c' && e.col !== 'd') return;
  const msgFor = b => 'id: ' + EPOCH + ':' + e.seq + '\ndata: ' + JSON.stringify({ c: e.col, id: e.id, b }) + '\n\n', msg = msgFor(e.data);
  for (const [c, k] of CLIENTS) { const uu = USERS.find(x => x.id === k.uid); if (verborgen(uu, e.col + '/' + e.id)) continue; const b = rechteLesen(uu, e.col + '/' + e.id, e.data); try { c.write(b === e.data ? msg : msgFor(b)); } catch (x) { CLIENTS.delete(c); } }
});
setInterval(() => { for (const c of CLIENTS.keys()) { try { c.write(': ping\n\n'); } catch (x) { CLIENTS.delete(c); } } }, 25000).unref();
function events(req, res, u) {
  req.socket.setTimeout(0);
  res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' }, SEC_HEADERS));
  const last = String(req.headers['last-event-id'] || new URL(req.url, 'http://x').searchParams.get('since') || '');
  const m = /^([a-z0-9]+):(\d+)$/.exec(last);
  let reset = true;
  if (m && m[1] === EPOCH) {
    const a = store.since('c', +m[2]), b = store.since('d', +m[2]);
    if (a && b) {
      reset = false;
      a.concat(b).sort((x, y) => x.seq - y.seq).filter(e => !verborgen(u, e.col + '/' + e.id)).forEach(e => res.write('id: ' + EPOCH + ':' + e.seq + '\ndata: ' + JSON.stringify({ c: e.col, id: e.id, b: rechteLesen(u, e.col + '/' + e.id, e.data) }) + '\n\n'));
    }
  }
  if (reset && last) res.write('event: reset\ndata: {}\n\n');
  res.write('retry: 3000\n: verbunden\n\n');
  CLIENTS.set(res, { uid: u.id, sig: verborgeneListen(u).join(',') });
  req.on('close', () => CLIENTS.delete(res));
}

/* ---------------- Dateien (Fotos, Videos, Belege) ---------------- */
const FILE_ID = /^[a-f0-9]{32}$/;
const INLINE = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime|ogg)|audio\/(mpeg|mp4|ogg|webm)|application\/pdf)$/;
async function upload(req, res, u, opt) {
  opt = opt || {};
  if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
  const mb = opt.maxMB || CFG.maxUploadMB, max = mb * 1048576, len = +req.headers['content-length'] || 0;
  if (len > max) return fail(res, 413, 'too_large', 'Die Datei ist größer als ' + mb + ' MB.');
  if (opt.only && !opt.only.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'invalid_argument', opt.msg || 'Nur Fotos und Videos.');
  const id = rnd(16), tmp = path.join(P.files, id + '.part'), h = crypto.createHash('sha256');
  let n = 0, aborted = false;
  const out = fs.createWriteStream(tmp);
  await new Promise((resolve, reject) => {
    req.on('data', d => { n += d.length; if (n > max) { aborted = true; req.destroy(); out.destroy(); reject(Object.assign(new Error('zu groß'), { status: 413 })); return; } h.update(d); if (!out.write(d)) { req.pause(); out.once('drain', () => req.resume()); } });
    req.on('end', () => out.end(resolve));
    req.on('error', reject); out.on('error', reject);
  }).catch(e => { try { fs.unlinkSync(tmp); } catch (x) { /* nichts */ } throw e; });
  if (aborted) return;
  let name = 'datei';
  try { name = decodeURIComponent(String(req.headers['x-filename'] || 'datei')); } catch (e) { /* Name bleibt Standard */ }
  name = name.replace(/[\u0000-\u001f"\\/]/g, '_').slice(0, 160) || 'datei';
  const type = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 100);
  fs.renameSync(tmp, path.join(P.files, id));
  const meta = { id, name, type, size: n, sha256: h.digest('hex'), by: u.id, byName: u.name, at: new Date().toISOString() };
  writeJson(path.join(P.files, id + '.json'), meta);
  audit(u.name, 'datei hochgeladen', id + ' ' + name + ' ' + n);
  json(res, 200, { id, url: '/api/files/' + id, size: n, type });
}
function storeFile(buf, name, type, by, byName) {
  const id = rnd(16);
  fs.writeFileSync(path.join(P.files, id), buf);
  const meta = { id, name: String(name || 'datei').replace(/[\u0000-\u001f"\\/]/g, '_').slice(0, 160), type: String(type || 'application/octet-stream').toLowerCase().slice(0, 100), size: buf.length, sha256: sha(buf), by, byName, at: new Date().toISOString() };
  writeJson(path.join(P.files, id + '.json'), meta);
  return meta;
}
function download(req, res, id, u) {
  if (!FILE_ID.test(id)) return fail(res, 404, 'not_found');
  const meta = readJson(path.join(P.files, id + '.json'), null), f = path.join(P.files, id);
  if (!meta || !fs.existsSync(f)) return fail(res, 404, 'not_found', 'Datei nicht gefunden');
  if (u && u.role !== 'portal' && !ablDarf(u, id)) return fail(res, 403, 'permission_denied', 'Diese Unterlage ist für dich nicht freigegeben (Vertraulichkeit – der Admin stellt das unter Firma › Mitarbeiter ein).');
  if (u && u.role === 'portal' && meta.by !== u.id) {
    const pd = Core.portalData(Core.docsToD(store), u.zid);
    if (!pd || !pd.files.includes(id)) return fail(res, 404, 'not_found', 'Datei nicht gefunden');
  }
  const size = fs.statSync(f).size, inl = INLINE.test(meta.type);
  const h = Object.assign({
    'Content-Type': inl ? meta.type : 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable',
    'Content-Disposition': (inl ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(meta.name),
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
  }, SEC_HEADERS);
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (r && (r[1] || r[2])) {
    let a = r[1] ? +r[1] : size - +r[2], b = r[1] && r[2] ? Math.min(+r[2], size - 1) : size - 1;
    if (a < 0) a = 0;
    if (a > b || a >= size) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
    h['Content-Range'] = 'bytes ' + a + '-' + b + '/' + size; h['Content-Length'] = b - a + 1;
    res.writeHead(206, h);
    return req.method === 'HEAD' ? res.end() : fs.createReadStream(f, { start: a, end: b }).pipe(res);
  }
  h['Content-Length'] = size;
  res.writeHead(200, h);
  return req.method === 'HEAD' ? res.end() : fs.createReadStream(f).pipe(res);
}
function removeFile(res, u, id) {
  if (!FILE_ID.test(id)) return fail(res, 404, 'not_found');
  const meta = readJson(path.join(P.files, id + '.json'), null);
  if (!meta) return fail(res, 404, 'not_found');
  if (u.role !== 'admin' && meta.by !== u.id) return fail(res, 403, 'permission_denied', 'Nur die hochladende Person oder ein Admin darf löschen.');
  const sp = meta.sperre; // Löschsperre für Belege (Abschnitt 34): bis zum Ende der Aufbewahrungsfrist löscht niemand, auch kein Admin
  if (sp && sp.bis && sp.bis >= today()) { audit(u.name, 'datei löschen verweigert', id + ' ' + meta.name + ' gesperrt bis ' + sp.bis); return fail(res, 423, 'gesperrt', 'Die Datei ist als Beleg bis ' + sp.bis.split('-').reverse().join('.') + ' gegen Löschen gesperrt' + (sp.grund ? ' (' + sp.grund + ')' : '') + '.'); }
  for (const f of [id, id + '.json']) { try { fs.unlinkSync(path.join(P.files, f)); } catch (e) { /* schon weg */ } }
  audit(u.name, 'datei gelöscht', id + ' ' + meta.name);
  json(res, 200, { ok: true });
}
/* Löschsperre (Abschnitt 34): die App setzt sie beim Festschreiben eines Belegs und beim Ablegen in einen Ordner mit Aufbewahrungsfrist;
   sie lässt sich nur verlängern, nie verkürzen oder aufheben. Ablauf = 31.12. des letzten Aufbewahrungsjahres. */
function sperreFile(res, u, id, j) {
  if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur mit Schreibrecht.');
  if (!FILE_ID.test(id)) return fail(res, 404, 'not_found');
  const f = path.join(P.files, id + '.json'), meta = readJson(f, null);
  if (!meta) return fail(res, 404, 'not_found');
  const bis = String(j && j.bis || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bis)) return fail(res, 400, 'invalid_argument', 'bis: Datum als JJJJ-MM-TT');
  const alt = meta.sperre || null;
  if (alt && alt.bis >= bis) return json(res, 200, { ok: true, sperre: alt, unveraendert: true });
  meta.sperre = { bis, grund: String(j && j.grund || '').slice(0, 200), von: u.name, am: today() };
  writeJson(f, meta);
  audit(u.name, 'datei gesperrt', id + ' ' + meta.name + ' bis ' + bis + (meta.sperre.grund ? ' (' + meta.sperre.grund + ')' : ''));
  json(res, 200, { ok: true, sperre: meta.sperre });
}
const shaDatei = f => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
/* Dateiprüfung (Abschnitt 34): rechnet die SHA-256 aller Dateien im Dateiordner nach. Fehlende oder veränderte Dateien kommen ins
   Änderungsprotokoll, nach status.json (dateien, für die Überwachung) und einmal je neuem Befund als Hinweis in den Posteingang.
   opt.nurLesen: nur rechnen und melden (Befehlszeile bei laufendem Server). */
async function dateienPruefen(anlass, opt) {
  const t0 = Date.now(), fehler = []; let geprueft = 0, gesperrt = 0, ohneHash = 0, namen = [];
  try { namen = fs.readdirSync(P.files).filter(f => /^[a-f0-9]{32}\.json$/.test(f)); } catch (e) { fehler.push('Dateiordner nicht lesbar: ' + e.message); }
  for (const f of namen) {
    const meta = readJson(path.join(P.files, f), null); if (!meta || !meta.id) continue;
    if (meta.sperre && meta.sperre.bis >= today()) gesperrt++;
    if (!meta.sha256) { ohneHash++; continue; }
    const df = path.join(P.files, meta.id);
    if (!fs.existsSync(df)) { fehler.push('fehlt: ' + meta.name + ' (' + meta.id + ')'); continue; }
    let h; try { h = await shaDatei(df); } catch (e) { fehler.push('nicht lesbar: ' + meta.name + ' (' + meta.id + '): ' + e.message); continue; }
    geprueft++;
    if (h !== meta.sha256) fehler.push('verändert: ' + meta.name + ' (' + meta.id + '), Prüfsumme ' + h.slice(0, 12) + '… statt ' + meta.sha256.slice(0, 12) + '…');
  }
  const r = { ok: !fehler.length, zeit: new Date().toISOString(), anlass, dateien: namen.length, geprueft, gesperrt, ohneHash, befunde: fehler.length, fehler: fehler.slice(0, 50), dauer: Math.round((Date.now() - t0) / 1000) + ' s' };
  if (!r.ok) log('Dateiprüfung (' + anlass + '): ' + fehler.length + ' Befund(e), zuerst: ' + fehler[0]);
  if (opt && opt.nurLesen) return r;
  const st = readJson(P.status, {}), sig = r.ok ? '' : sha(fehler.join('|')).slice(0, 16);
  if (!r.ok && st.dateienSig !== sig) inboxAdd([{ id: 'df' + sig, quelle: 'hinweis', datum: today(), von: '', name: 'Dateiprüfung', betr: 'Dateiprüfung: ' + fehler.length + ' Datei(en) fehlen oder wurden verändert', text: 'Die Prüfung der Prüfsummen (SHA-256) aller Dateien auf dem Server hat ' + fehler.length + ' Befund(e) ergeben:\n- ' + fehler.slice(0, 15).join('\n- ') + '\n\nBelege und Unterlagen dürfen nach dem Speichern nicht mehr verändert werden (GoBD). Eine Abweichung heißt: Jemand hat die Datei im Datenordner verändert oder gelöscht, oder die Platte hat Fehler. Bitte prüfen, wer Zugriff auf den Datenordner hatte, die Datei aus der Sicherung zurückholen und den Hersteller informieren. Die Befunde bleiben im Änderungsprotokoll stehen.' }]);
  st.dateien = r; st.dateienSig = sig; writeJson(P.status, st);
  audit('Server', 'dateiprüfung', JSON.stringify({ ok: r.ok, dateien: r.dateien, geprueft, gesperrt, befunde: fehler.length, fehler: fehler.slice(0, 15), anlass }));
  return r;
}
function filesInfo() {
  let n = 0, b = 0;
  for (const f of fs.readdirSync(P.files)) if (FILE_ID.test(f)) { n++; try { b += fs.statSync(path.join(P.files, f)).size; } catch (e) { /* weiter */ } }
  return n + ' (' + (b / 1048576).toFixed(1) + ' MB)';
}

/* ---------------- E-Mail: SMTP (jeder Anbieter) ---------------- */
const addrOk = s => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(String(s || '').trim());
const { buildMime } = Mime; // E-Mail-Aufbau (Text und Anhänge): mime.js
function smtpSend(c, m) {
  return new Promise((resolve, reject) => {
    let sock, buf = '', cur = [], waiters = [], done = false;
    const host = c.host, port = +c.port || (c.secure ? 465 : 587);
    const timer = setTimeout(() => end(new Error('Der Mailserver antwortet nicht (Zeitüberschreitung).')), 45000);
    function end(err, v) { if (done) return; done = true; clearTimeout(timer); try { sock && sock.end(); } catch (e) { /* zu */ } err ? reject(err) : resolve(v); }
    function onData(d) { buf += d.toString('latin1'); pump(); }
    function pump() {
      let i;
      while (waiters.length && (i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        cur.push(line);
        if (/^\d{3}(?: |$)/.test(line)) { const r = { code: +line.slice(0, 3), text: cur.join('\n') }; cur = []; waiters.shift()(r); }
      }
    }
    const read = () => new Promise(r => { waiters.push(r); pump(); });
    function attach(s) { sock = s; s.on('data', onData); s.on('error', e => end(new Error('Mailserver: ' + e.message))); }
    async function cmd(line, ok) {
      if (line != null) sock.write(line + '\r\n');
      const r = await read();
      if (!ok.includes(r.code)) throw new Error('Mailserver lehnt ab (' + r.code + '): ' + r.text.slice(0, 300));
      return r;
    }
    async function run() {
      await cmd(null, [220]);
      const me = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'hausverwaltung';
      let ehlo = await cmd('EHLO ' + me, [250]);
      if (!c.secure) {
        if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Der Mailserver bietet keine Verschlüsselung (STARTTLS) an – Versand abgebrochen.');
        await cmd('STARTTLS', [220]);
        sock.removeListener('data', onData);
        await new Promise((res2, rej2) => { const t = tls.connect({ socket: sock, servername: host }, res2); t.on('error', rej2); attach(t); });
        ehlo = await cmd('EHLO ' + me, [250]);
      }
      if (c.user) {
        if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await cmd('AUTH PLAIN ' + Buffer.from('\0' + c.user + '\0' + c.pass).toString('base64'), [235]);
        else { await cmd('AUTH LOGIN', [334]); await cmd(Buffer.from(c.user).toString('base64'), [334]); await cmd(Buffer.from(String(c.pass)).toString('base64'), [235]); }
      }
      await cmd('MAIL FROM:<' + m.from + '>', [250]);
      for (const r of m.to.concat(m.cc, m.bcc)) await cmd('RCPT TO:<' + r + '>', [250, 251]);
      await cmd('DATA', [354]);
      const data = buildMime(m).replace(/(^|\r\n)\./g, '$1..');
      await cmd(data + '\r\n.', [250]);
      try { sock.write('QUIT\r\n'); } catch (e) { /* egal */ }
      end(null, { ok: true });
    }
    try {
      const s = c.secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
      attach(s);
      s.once(c.secure ? 'secureConnect' : 'connect', () => run().catch(end));
    } catch (e) { end(e); }
  });
}

/* ---------------- E-Mail und Kalender: Microsoft 365 / Outlook (Graph) ---------------- */
let GTOK = { t: '', exp: 0 };
async function graphToken() {
  const g = CFG.mail;
  if (GTOK.t && GTOK.exp > Date.now() + 60e3) return GTOK.t;
  const r = await fetch((g.loginBase || 'https://login.microsoftonline.com') + '/' + encodeURIComponent(g.tenant) + '/oauth2/v2.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Microsoft-Anmeldung fehlgeschlagen: ' + (j.error_description || j.error || r.status));
  GTOK = { t: j.access_token, exp: Date.now() + (+j.expires_in || 3000) * 1000 };
  return GTOK.t;
}
async function graph(method, p, body, user, extraHeaders) {
  const r = await fetch((CFG.mail.graphBase || 'https://graph.microsoft.com/v1.0') + '/users/' + encodeURIComponent(user || CFG.mail.from) + p, {
    method, headers: Object.assign({ Authorization: 'Bearer ' + await graphToken(), 'Content-Type': 'application/json' }, extraHeaders || {}), body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error('Microsoft 365: ' + ((j.error && j.error.message) || r.status)); }
  return r.status === 202 || r.status === 204 ? {} : r.json().catch(() => ({}));
}
const gAddr = l => l.map(a => ({ emailAddress: { address: a } }));
const gMsg = m => ({ subject: m.subject, body: { contentType: 'Text', content: m.body }, toRecipients: gAddr(m.to), ccRecipients: gAddr(m.cc), bccRecipients: gAddr(m.bcc), replyTo: m.replyTo ? gAddr([m.replyTo]) : [], attachments: (m.att || []).map(a => ({ '@odata.type': '#microsoft.graph.fileAttachment', name: a.name, contentType: a.type, contentBytes: a.b64 })) });

/* ---------------- Anbindungen für die App (gleiche Schnittstelle wie die Konnektoren) ---------------- */
const MAILLOG = []; // Begrenzung gegen versehentliche Massenmails
function mailBudget(n) {
  const h = Date.now() - 3600e3;
  while (MAILLOG.length && MAILLOG[0] < h) MAILLOG.shift();
  const lim = +CFG.mail.maxPerHour || 300;
  if (MAILLOG.length + n > lim) throw Object.assign(new Error('Mehr als ' + lim + ' E-Mails pro Stunde – bitte später weiter.'), { code: 'tool_error' });
  for (let i = 0; i < n; i++) MAILLOG.push(Date.now());
}
function toolList() {
  const servers = [];
  if (CFG.mail.type === 'smtp' || CFG.mail.type === 'graph') servers.push({ server: 'Gmail', authStatus: 'ok', tools: [{ name: 'send_message' }].concat(CFG.mail.type === 'graph' ? [{ name: 'create_draft' }] : []) });
  servers.push({ server: 'Google Calendar', authStatus: 'ok', tools: [{ name: 'create_event' }] });
  return { servers };
}
function loadEvents() { return readJson(P.events, []); }
async function mcpCall(server, tool, inp, who) {
  inp = inp || {};
  const err = (code, msg) => Object.assign(new Error(msg), { code, server });
  if (server === 'Gmail') {
    if (tool === 'search_threads') return { payload: { threads: [] } };
    if (tool === 'get_thread') return { payload: { thread: { messages: [] } } };
    if (tool !== 'send_message' && tool !== 'create_draft') throw err('tool_error', 'Unbekannte Funktion');
    if (CFG.mail.type !== 'smtp' && CFG.mail.type !== 'graph') throw err('server_not_connected', 'Auf dem Server ist kein Mailversand eingerichtet.');
    const L = v => (Array.isArray(v) ? v : v ? [v] : []).map(x => String(x).trim()).filter(Boolean);
    const m = { from: CFG.mail.from, fromName: CFG.mail.fromName || CFG.name, replyTo: CFG.mail.replyTo || '', to: L(inp.to), cc: L(inp.cc), bcc: L(inp.bcc), subject: String(inp.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 300), body: String(inp.body || '') };
    try { m.att = Mime.anhaenge(inp.attachments); } catch (e) { throw err('tool_error', e.message); }
    const all = m.to.concat(m.cc, m.bcc);
    if (!all.length || !all.every(addrOk)) throw err('tool_error', 'Ungültige Empfängeradresse.');
    if (all.length > 100) throw err('tool_error', 'Höchstens 100 Empfänger pro E-Mail.');
    if (!addrOk(m.from)) throw err('tool_error', 'Absenderadresse in config.json fehlt.');
    if (tool === 'create_draft') {
      if (CFG.mail.type !== 'graph') throw err('tool_error', 'Entwürfe gibt es nur mit Microsoft 365. Bitte „Jetzt senden“ verwenden (Einstellungen: E-Mail-Modus „Senden“).');
      const r = await graph('POST', '/messages', gMsg(m));
      audit(who, 'entwurf', all.join(', ') + ' | ' + m.subject + (m.att.length ? ' | Anhänge: ' + m.att.map(a => a.name).join(', ') : ''));
      return { payload: { id: r.id || '' } };
    }
    mailBudget(1);
    if (CFG.mail.type === 'graph') await graph('POST', '/sendMail', { message: gMsg(m), saveToSentItems: true });
    else await smtpSend(CFG.mail, m);
    audit(who, 'mail gesendet', all.join(', ') + ' | ' + m.subject + (m.att.length ? ' | Anhänge: ' + m.att.map(a => a.name).join(', ') : ''));
    return { payload: { ok: true } };
  }
  if (server === 'Google Calendar') {
    if (tool !== 'create_event') throw err('tool_error', 'Unbekannte Funktion');
    const rx = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
    if (!rx.test(inp.startTime || '')) throw err('tool_error', 'Ungültige Startzeit.');
    const ev = { id: rnd(8), start: String(inp.startTime).slice(0, 19), end: rx.test(inp.endTime || '') ? String(inp.endTime).slice(0, 19) : String(inp.startTime).slice(0, 19), summary: String(inp.summary || 'Termin').slice(0, 300), location: String(inp.location || '').slice(0, 300), description: String(inp.description || '').slice(0, 4000), by: who, at: new Date().toISOString() };
    const l = loadEvents(); l.push(ev);
    const cut = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
    writeJson(P.events, l.filter(x => x.start.slice(0, 10) >= cut));
    if (CFG.calendar.graph && CFG.mail.type === 'graph') {
      const att = (inp.attendees || []).map(a => a && a.email).filter(addrOk).map(a => ({ emailAddress: { address: a }, type: 'required' }));
      await graph('POST', '/events', { subject: ev.summary, body: { contentType: 'Text', content: ev.description }, start: { dateTime: ev.start, timeZone: 'Europe/Berlin' }, end: { dateTime: ev.end, timeZone: 'Europe/Berlin' }, location: { displayName: ev.location }, attendees: att });
    }
    audit(who, 'termin', ev.start + ' ' + ev.summary);
    return { payload: { id: ev.id } };
  }
  throw err('server_not_found', 'Diese Anbindung gibt es auf dem Server nicht.');
}

/* ---------------- Kalender-Feed ---------------- */
let ICSC = { t: 0, s: '' };
function icsFeed() {
  if (Date.now() - ICSC.t < 60e3) return ICSC.s;
  const D = Core.docsToD(store);
  ICSC = { t: Date.now(), s: Core.icsFromD(D, loadEvents(), { name: CFG.name }) };
  return ICSC.s;
}

/* ---------------- Posteingang: E-Mails, Portal-Meldungen, Kontoauszüge ---------------- */
/* Alles, was hereinkommt, landet zuerst in data/eingang.json. Die App verarbeitet die Einträge (Funktion eingang):
   E-Rechnungen werden Rechnungen, Kontoauszüge Bankbuchungen, Mails bekannter Absender Tickets. */
const needTotp = u => !!(CFG.totpAdmin && u.role === 'admin' && !u.totpOn);
let INBOX = readJson(P.eingang, []);
const inboxSave = () => writeJson(P.eingang, INBOX);
function inboxAdd(items) { const have = new Set(INBOX.map(x => x.id)); items.forEach(x => { if (!have.has(x.id)) { INBOX.push(x); have.add(x.id); } }); inboxSave(); }
function inboxTake() { return INBOX.slice(0, 40).map(x => { x.tries = (x.tries || 0) + 1; return x; }); }
function inboxDone(items, done) {
  const ok = new Set(Array.isArray(done) ? done : []);
  INBOX = INBOX.filter(x => { if (ok.has(x.id)) return false; if ((x.tries || 0) >= 5) { log('Eingang nach 5 Versuchen verworfen: ' + x.id + ' ' + (x.betr || '')); audit('Server', 'eingang verworfen', x.id); return false; } return true; });
  inboxSave();
}
/* ---- Web Push: Geräte der Mitarbeiter (data/push.json) ---- */
let PUSH = readJson(P.push, []);
const pushSave = () => writeJson(P.push, PUSH);
const pushSubject = () => (CFG.push && CFG.push.subject) || (/^https:/.test(CFG.publicUrl || '') ? CFG.publicUrl : 'mailto:hausverwaltung@example.com');
/* An alle Geräte der Verwaltung (nicht Portal); uids = nur diese Benutzer */
async function pushStaff(payload, uids) {
  if (!SECRET.vapid || !PUSH.length) return 0;
  const l = PUSH.filter(s => !uids || uids.includes(s.uid));
  let n = 0, drop = [];
  for (const s of l) {
    const r = await PWA.send(s.sub, payload, SECRET.vapid, pushSubject());
    if (r.ok) n++; else if (r.gone) drop.push(s.id); else log('Push an ' + (s.ua || s.id) + ': ' + (r.error || r.status));
  }
  if (drop.length) { PUSH = PUSH.filter(s => !drop.includes(s.id)); pushSave(); }
  return n;
}
let INBT = null;
function scheduleInbox(ms) { clearTimeout(INBT); INBT = setTimeout(() => processInbox().catch(e => log('Eingang: ' + e.message)), ms || 0); }
async function processInbox() {
  if (!INBOX.length) return { n: 0 };
  const items = inboxTake();
  const r = await runApp({ tasks: [{ fn: 'eingang', arg: items }], fristen: false });
  inboxDone(items, r.tasks && r.tasks.eingang);
  const n = Array.isArray(r.tasks && r.tasks.eingang) ? r.tasks.eingang.length : 0;
  if (n) log('Eingang: ' + n + ' Einträge verarbeitet');
  if (INBOX.length && n) scheduleInbox(2000);
  return { n };
}

/* ---- E-Mail lesen (MIME) ---- */
function decodeCharset(buf, cs) {
  cs = String(cs || 'utf-8').toLowerCase().replace(/^(us-)?ascii$/, 'utf-8').replace(/^latin-?1$/, 'iso-8859-1');
  try { return new TextDecoder(cs).decode(buf); } catch (e) { return buf.toString('latin1'); }
}
function decodeWords(s) {
  return String(s || '').replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (m, cs, enc, t) => {
    const b = /b/i.test(enc) ? Buffer.from(t, 'base64') : Buffer.from(t.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (x, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    return decodeCharset(b, cs.split('*')[0]);
  });
}
function hParams(v) {
  const o = { value: '' }, parts = []; let cur = '', q = false;
  for (const ch of String(v || '')) { if (ch === '"') q = !q; if (ch === ';' && !q) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur); o.value = parts[0].trim().toLowerCase();
  parts.slice(1).forEach(p => { const k = p.indexOf('='); if (k > 0) { let val = p.slice(k + 1).trim(); if (val[0] === '"') val = val.slice(1, -1); o[p.slice(0, k).trim().toLowerCase()] = val; } });
  if (o['filename*']) { const m = /^([^']*)'[^']*'(.*)$/.exec(o['filename*']); try { o.filename = m ? decodeCharset(Buffer.from(decodeURIComponent(m[2]).split('').map(c => c.charCodeAt(0) & 255)), m[1]) : o['filename*']; } catch (e) { o.filename = o['filename*']; } }
  return o;
}
function splitPart(buf) {
  const s = buf.toString('latin1'); let i = s.indexOf('\r\n\r\n'), sep = 4;
  if (i < 0) { i = s.indexOf('\n\n'); sep = 2; }
  if (i < 0) { i = s.length; sep = 0; }
  const H = {};
  s.slice(0, i).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(l => { const k = l.indexOf(':'); if (k > 0) { const n = l.slice(0, k).trim().toLowerCase(); if (!(n in H)) H[n] = l.slice(k + 1).trim(); } });
  return { H, body: buf.subarray(Math.min(buf.length, i + sep)) };
}
function cte(body, enc) {
  enc = String(enc || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return Buffer.from(body.toString('latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  return body;
}
function parseMail(raw) {
  const out = { text: '', html: '', att: [] };
  (function walk(buf, depth) {
    const { H, body } = splitPart(buf), ct = hParams(H['content-type'] || 'text/plain'), cd = hParams(H['content-disposition'] || '');
    if (depth === 0) out.H = H;
    if (/^multipart\//.test(ct.value) && ct.boundary && depth < 8) {
      const s = body.toString('latin1'), b = '--' + ct.boundary, segs = s.split(b);
      segs.slice(1).forEach(seg => { if (seg.startsWith('--')) return; walk(Buffer.from(seg.replace(/^\r?\n/, ''), 'latin1'), depth + 1); });
      return;
    }
    const name = decodeWords(cd.filename || ct.name || ''), data = cte(body, H['content-transfer-encoding']);
    if (name || cd.value === 'attachment' || /^(application|image|video|audio)\//.test(ct.value) || ct.value === 'message/rfc822') {
      out.att.push({ n: name || ('anhang.' + (ct.value.split('/')[1] || 'bin')), typ: ct.value, data });
    } else if (ct.value === 'text/html') out.html += decodeCharset(data, ct.charset);
    else out.text += decodeCharset(data, ct.charset);
  })(raw, 0);
  if (!out.text.trim() && out.html) out.text = out.html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n');
  const H = out.H || {}, from = decodeWords(H.from || ''), m = /<([^>]+)>/.exec(from);
  out.von = (m ? m[1] : (from.match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0]).trim().toLowerCase();
  out.name = (m ? from.slice(0, m.index) : '').replace(/["']/g, '').trim();
  out.betr = decodeWords(H.subject || '');
  out.mid = H['message-id'] || '';
  const d = new Date(H.date || Date.now()); out.datum = isNaN(d) ? today() : d.toISOString().slice(0, 10);
  return out;
}
/* ZUGFeRD / Factur-X: eingebettetes XML aus dem PDF holen */
function pdfXml(buf) {
  const s = buf.toString('latin1'), rx = /stream\r?\n/g; let m;
  while ((m = rx.exec(s))) {
    if (s.slice(m.index - 3, m.index) === 'end') continue;
    const a = m.index + m[0].length; let e = s.indexOf('endstream', a); if (e < 0) break;
    const dict = s.slice(Math.max(0, s.lastIndexOf('<<', m.index)), m.index); let z = e;
    while (z > a && (buf[z - 1] === 10 || buf[z - 1] === 13)) z--;
    const raw = buf.subarray(a, z); let t = '';
    try { t = /FlateDecode/.test(dict) ? zlib.inflateSync(raw, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('utf8') : raw.toString('utf8'); } catch (x) { t = ''; }
    if (/CrossIndustryInvoice|<(\w+:)?Invoice[\s>]/.test(t)) return t.slice(t.indexOf('<'), t.lastIndexOf('>') + 1);
    rx.lastIndex = e + 9;
  }
  return '';
}
/* Anhänge speichern und lesbare Inhalte (E-Rechnung, Kontoauszug) mitgeben */
function attItems(list, by) {
  return list.filter(a => a.data && a.data.length && a.data.length <= 40 * 1048576).slice(0, 15).map(a => {
    const meta = storeFile(a.data, a.n, a.typ, by, by), it = { n: meta.name, typ: meta.type, url: '/api/files/' + meta.id };
    const low = a.n.toLowerCase();
    if ((/xml/.test(a.typ) || low.endsWith('.xml')) && a.data.length < 5 * 1048576) it.text = decodeCharset(a.data, 'utf-8');
    else if ((/csv|text\/plain/.test(a.typ) || /\.(csv|txt)$/.test(low)) && a.data.length < 5 * 1048576) { let t = decodeCharset(a.data, 'utf-8'); if (t.indexOf('\uFFFD') >= 0) t = decodeCharset(a.data, 'windows-1252'); if (/\.csv$/.test(low)) it.text = t; }
    else if ((/pdf/.test(a.typ) || low.endsWith('.pdf')) && a.data.length < 20 * 1048576) { const x = pdfXml(a.data); if (x) it.text = x; }
    return it;
  });
}
function mailItem(raw) {
  const m = parseMail(raw);
  return { id: 'm' + sha(m.mid || sha(raw)).slice(0, 24), quelle: 'mail', datum: m.datum, von: m.von, name: m.name, betr: m.betr, text: m.text.trim().slice(0, 8000), att: attItems(m.att, 'E-Mail') };
}

/* ---- Postfach per IMAP (IONOS, Strato, GMX, web.de, T-Online, Gmail, eigener Server) ---- */
class Imap {
  constructor(sock) {
    this.sock = sock; this.buf = Buffer.alloc(0); this.n = 0; this.pend = null;
    sock.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.pump(); });
    sock.on('error', e => { if (this.pend) { const p = this.pend; this.pend = null; p.rej(e); } });
    sock.on('close', () => { if (this.pend) { const p = this.pend; this.pend = null; p.rej(new Error('Verbindung zum Postfach getrennt')); } });
  }
  pump() {
    const p = this.pend; if (!p) return;
    for (;;) {
      if (p.need > 0) { if (this.buf.length < p.need) return; p.lits.push(Buffer.from(this.buf.subarray(0, p.need))); this.buf = this.buf.subarray(p.need); p.need = 0; continue; }
      const i = this.buf.indexOf('\r\n'); if (i < 0) return;
      const line = this.buf.subarray(0, i).toString('utf8'); this.buf = this.buf.subarray(i + 2);
      p.cur += line;
      const m = /\{(\d+)\}$/.exec(line);
      if (m) { p.need = +m[1]; p.cur += ' '; if (p.need === 0) p.need = -1; if (p.need < 0) p.need = 0; continue; }
      const full = p.cur; p.cur = '';
      if (!p.tag) { this.pend = null; return p.res({ lines: [full], lits: [] }); }
      if (full.startsWith(p.tag + ' ')) { this.pend = null; return /^\S+ OK/i.test(full) ? p.res({ lines: p.lines, lits: p.lits, text: full }) : p.rej(new Error('Postfach: ' + full.slice(p.tag.length + 1, 220))); }
      p.lines.push(full);
    }
  }
  wait(tag) { return new Promise((res, rej) => { this.pend = { tag, res, rej, lines: [], lits: [], cur: '', need: 0 }; this.pump(); }); }
  cmd(c) { const tag = 'A' + (++this.n), w = this.wait(tag); this.sock.write(tag + ' ' + c + '\r\n'); return w; }
}
const iq = s => '"' + String(s).replace(/(["\\])/g, '\\$1') + '"';
async function imapFetch(c, handle) {
  const sock = tls.connect({ host: c.host, port: +c.port || 993, servername: c.host });
  sock.setTimeout(60000, () => sock.destroy(new Error('Zeitüberschreitung beim Postfach')));
  await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
  const im = new Imap(sock); let n = 0;
  try {
    await im.wait(null);
    await im.cmd('LOGIN ' + iq(c.user) + ' ' + iq(c.pass));
    await im.cmd('SELECT ' + iq(c.folder || 'INBOX'));
    const s = await im.cmd('UID SEARCH UNSEEN'), ids = [];
    s.lines.forEach(l => { const m = /^\* SEARCH(.*)$/i.exec(l); if (m) m[1].trim().split(/\s+/).filter(Boolean).forEach(x => ids.push(+x)); });
    for (const uid of ids.slice(0, 25)) {
      const sz = await im.cmd('UID FETCH ' + uid + ' (RFC822.SIZE)'), size = +((/RFC822\.SIZE (\d+)/i.exec(sz.lines.join(' ')) || [])[1] || 0);
      if (size > 60 * 1048576) { log('Mail ' + uid + ' zu groß (' + Math.round(size / 1048576) + ' MB) – übersprungen'); continue; }
      const f = await im.cmd('UID FETCH ' + uid + ' BODY.PEEK[]');
      if (!f.lits.length) continue;
      await handle(f.lits[0]);
      await im.cmd('UID STORE ' + uid + ' +FLAGS (\\Seen)');
      n++;
    }
    try { await im.cmd('LOGOUT'); } catch (e) { /* egal */ }
  } finally { sock.destroy(); }
  return n;
}
/* ---- Postfach über Microsoft 365 / Outlook (Graph) ---- */
async function graphFetch(handle) {
  const mb = CFG.inbox.mailbox || CFG.mail.from;
  const l = await graph('GET', '/mailFolders/inbox/messages?$filter=isRead%20eq%20false&$top=25&$select=id', null, mb);
  let n = 0;
  for (const m of l.value || []) {
    const r = await fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(mb) + '/messages/' + encodeURIComponent(m.id) + '/$value', { headers: { Authorization: 'Bearer ' + await graphToken() } });
    if (!r.ok) continue;
    await handle(Buffer.from(await r.arrayBuffer()));
    await graph('PATCH', '/messages/' + encodeURIComponent(m.id), { isRead: true }, mb);
    n++;
  }
  return n;
}
let POLLING = false;
async function pollMail() {
  if (POLLING || CFG.inbox.type === 'aus') return 0;
  POLLING = true;
  try {
    const items = [], handle = async raw => { try { items.push(mailItem(raw)); inboxAdd([items[items.length - 1]]); } catch (e) { log('Mail nicht lesbar: ' + e.message); } };
    const n = CFG.inbox.type === 'graph' ? await graphFetch(handle) : await imapFetch(CFG.inbox, handle);
    const st = readJson(P.status, {}); st.inbox = { at: new Date().toISOString().replace('T', ' ').slice(0, 16), n, ok: true }; writeJson(P.status, st);
    if (n) { log('Postfach: ' + n + ' neue E-Mail(s)'); audit('Server', 'postfach', n + ' Mails'); scheduleInbox(500); }
    return n;
  } catch (e) {
    log('Postfach: ' + e.message);
    const st = readJson(P.status, {}); st.inbox = { at: new Date().toISOString().replace('T', ' ').slice(0, 16), ok: false, fehler: e.message }; writeJson(P.status, st);
    return 0;
  } finally { POLLING = false; }
}
/* ---- Kontoauszüge aus einem Ordner (z. B. vom Banking-Programm oder per Freigabe abgelegt) ---- */
function scanBankDir() {
  let n = 0;
  for (const f of fs.readdirSync(P.bank)) {
    const p = path.join(P.bank, f);
    if (!/\.(xml|csv|txt|sta)$/i.test(f) || !fs.statSync(p).isFile()) continue;
    const data = fs.readFileSync(p), a = attItems([{ n: f, typ: /\.xml$/i.test(f) ? 'application/xml' : 'text/csv', data }], 'Kontoauszug-Ordner')[0];
    if (a && !a.text) a.text = decodeCharset(data, 'utf-8');
    /* MT940 (.sta, .txt) in CAMT umwandeln, damit die App es lesen kann */
    if (a && /:61:/.test(a.text || '') && !/<Ntry/.test(a.text)) { const cx = Bank.mt940ToCamt(decodeCharset(data, 'windows-1252')); if (cx.length) a.text = cx.join('').replace(/<\/Document><\?xml[^>]*><Document[^>]*>/g, ''); }
    inboxAdd([{ id: 'k' + sha(data).slice(0, 24), quelle: 'datei', datum: today(), von: '', name: 'Kontoauszug-Ordner', betr: 'Kontoauszug ' + f, text: '', att: a ? [a] : [] }]);
    fs.renameSync(p, path.join(P.bank, 'erledigt', today() + '-' + f)); n++;
  }
  if (n) scheduleInbox(500);
  return n;
}
/* ---- Bankzugänge: EBICS, FinTS, finAPI (nur Umsätze abrufen) ---- */
const BANK = Bank.create({
  file: path.join(DATA, 'bank.json'), secret: SECRET.bankKey, product: CFG.fintsProduct, log,
  deliver(c, label, xml) {
    const a = attItems([{ n: 'kontoauszug-' + label.replace(/[^\w.-]+/g, '_') + '.xml', typ: 'application/xml', data: Buffer.from(xml, 'utf8') }], 'Bankabruf')[0];
    inboxAdd([{ id: 'b' + sha(xml).slice(0, 24), quelle: 'bank', datum: today(), von: '', name: c.name, betr: 'Kontoauszug ' + label, text: '', att: a ? [a] : [] }]);
    audit('Server', 'bankabruf', c.name + ' ' + label);
    scheduleInbox(500);
  },
  notify(c, msg) {
    inboxAdd([{ id: 'bn' + c.id + today(), quelle: 'hinweis', datum: today(), von: '', name: 'Bankzugang ' + c.name, betr: 'Bankzugang „' + c.name + '“: Freigabe nötig', text: msg + '\n\n' + ((CFG.publicUrl || '').replace(/\/$/, '') + '/bank') }]);
    scheduleInbox(500);
  }
});
const PORTALE = Portale.create({ file: path.join(DATA, 'portale.json'), secret: SECRET.portalKey, log, files: P.files });
/* Recht „Inserate veröffentlichen“ (Entscheidung 23.12.2026): Admins immer, Mitarbeiter nur mit Häkchen in der Mitarbeiterliste der App (Feld inspub); Deaktivieren darf jede Person mit Schreibrecht */
function insDarf(u) { if (!u || u.role === 'lesen') return false; if (u.role === 'admin') return true; const D = Core.docsToD(store) || {}; const m = (D.ma || []).find(x => x && x.name === u.name); return !!(m && m.inspub); }
/* Objektablage (Abschnitt 30): Leserecht je Datei – dieselbe Regel wie in der App (oaLesen). Standard: jeder liest alles; der Admin begrenzt je Person die Stufe (vertMax),
   nimmt Objekte oder Ordner aus (ablAus) und vergibt die Personalrolle. Personalakten lesen Admin, die Person selbst, ihre Vorgesetzten und Personalrollen. */
function ablDarf(u, id) {
  if (!u || u.role === 'admin') return true;
  const D = Core.docsToD(store) || {}, d = (D.dokumente || []).find(x => x && !x.geloescht && (x.url === '/api/files/' + id || x.fid === id));
  if (!d) return true;
  const ma = D.ma || [], m = ma.find(x => x && String(x.uid || '') === String(u.id)) || ma.find(x => x && x.name === u.name) || null;
  const unter = pid => { let p = ma.find(x => x && x.id === pid), n = 0; while (m && p && p.vorg && n++ < 12) { if (p.vorg === m.name) return true; p = ma.find(x => x && x.name === p.vorg); } return false; };
  if (d.personal) return !!(m && (m.id === d.personal || unter(d.personal) || m.personal === 'alle' || (m.personal === 'bereich' && unter(d.personal))));
  const abl = (D.cfg && D.cfg.ablage) || {}, o = d.obj ? (D.objekte || []).find(x => x && x.name === d.obj) : null, g = /^WEG/.test(String((o && o.art) || '')) ? 'WEG' : 'MV';
  const f = ((abl.baum || {})[g] || []).find(x => x && x.nr === d.ordner);
  const stufe = d.vert != null && d.vert !== '' ? +d.vert : (f && f.vert ? +f.vert : 0), max = m && m.vertMax != null && m.vertMax !== '' ? +m.vertMax : 2;
  if (stufe > max) return false;
  const aus = String((m && m.ablAus) || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return !aus.some(a => a === String(d.obj || '').toLowerCase() || a === String(d.ordner || '').toLowerCase());
}
function bodyRaw(req, max) {
  return new Promise((res, rej) => { const ch = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { req.destroy(); rej(Object.assign(new Error('Die Datei ist größer als ' + Math.round(max / 1048576) + ' MB.'), { status: 413 })); return; } ch.push(d); }); req.on('end', () => res(Buffer.concat(ch))); req.on('error', rej); });
}
/* Zugang von außen (direkt mit Portfreigabe oder Tunnel über die Zentrale), Zertifikat von Let's Encrypt – siehe zugang.js */
let ZUGANG = null;
function zugangPage() {
  return page('Zugang von außen – ' + CFG.name, `<h1>Zugang von außen</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a></p>
<p class="mu">Damit Mitarbeiter unterwegs und Mieter und Eigentümer im Portal die Software erreichen, braucht der Server eine Adresse im Internet mit Zertifikat (https). Im Büro bleibt alles wie bisher. Von außen gilt die zweite Anmeldestufe für alle Mitarbeiter.</p>
<div id="st">Lädt …</div>
<h3 style="margin-top:26px">Einstellungen</h3>
<label>Betriebsart<select id="modus" onchange="zeig()"><option value="aus">Aus – nur im Büronetz</option><option value="direkt">Direkt – Portfreigabe im Router (eigene Adresse)</option><option value="tunnel">Tunnel über die Zentrale (ohne Portfreigabe)</option></select></label>
<div id="f_dom"><label>Adresse (Domain)<input id="domain" placeholder="verwaltung.meinefirma.de"></label><p class="mu" id="h_dom"></p>
<label>E-Mail für Hinweise von Let's Encrypt (freiwillig)<input id="mail" type="email"></label>
<label>Zertifizierungsstelle<select id="ca"><option value="live">Let's Encrypt</option><option value="test">Let's Encrypt Test (zum Ausprobieren, Browser warnt)</option></select></label></div>
<div id="f_dir"><label>Port für https<input id="httpsPort" inputmode="numeric"></label><label>Port für http (Prüfung des Zertifikats, Umleitung)<input id="httpPort" inputmode="numeric"></label>
<label>Port von außen (nur wenn der Router umsetzt, z. B. außen 443 auf diesen Rechner 8443; sonst leer)<input id="aussenPort" inputmode="numeric"></label>
<label>DynDNS-Adresse (freiwillig, wenn der Router das nicht selbst macht; &lt;ipaddr&gt; wird ersetzt)<input id="dyndns" placeholder="https://benutzer:passwort@dyndns.anbieter.de/update?hostname=…&amp;myip=&lt;ipaddr&gt;"></label></div>
<div id="f_tun"><label>Relay der Zentrale<input id="relay" placeholder="relay.zentrale.de:7443"></label><label>Zugangsschlüssel (von der Zentrale; leer lassen, um den gespeicherten zu behalten)<input id="token" type="password" autocomplete="off"></label></div>
<button onclick="sp()">Speichern und anwenden</button> <span id="sr"></span>
<div id="anl" style="margin-top:26px"></div>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
let Z=null;const LAN=${JSON.stringify(lanAdressen())};
function zeig(){const m=$('modus').value;$('f_dom').style.display=m=='aus'?'none':'';$('f_dir').style.display=m=='direkt'?'':'none';$('f_tun').style.display=m=='tunnel'?'':'none';
 $('h_dom').textContent=m=='direkt'?'Beim Domain-Anbieter einen A-Eintrag auf die öffentliche Adresse des Büros setzen (oder einen DynDNS-Namen verwenden, z. B. von MyFRITZ!).':m=='tunnel'?'Die Adresse bekommst du von der Zentrale (z. B. musterverwaltung.hv-zentrale.de) oder du setzt bei deiner eigenen Domain einen CNAME auf das Relay.':'';anl()}
function anl(){const m=$('modus').value;if(m!='direkt'){$('anl').innerHTML=m=='tunnel'?'<h3>So funktioniert der Tunnel</h3><p>Dieser Server baut selbst eine Verbindung zur Zentrale auf; im Router ist nichts freizugeben. Die Zentrale reicht nur verschlüsselte Verbindungen durch und sieht keine Inhalte – der Schlüssel des Zertifikats liegt nur auf diesem Server.</p>':'';return}
 const ip=LAN[0]||'(Adresse dieses Rechners)',hp=$('httpsPort').value||443,pp=$('httpPort').value||80;
 $('anl').innerHTML='<h3>Einrichtung im Router</h3><p>Zwei Portfreigaben auf diesen Rechner (<b>'+E(ip)+'</b>):</p><table><tr><th>von außen</th><th>an</th><th>Protokoll</th></tr><tr><td>'+E(+$('aussenPort').value||443)+'</td><td>'+E(ip)+' Port '+E(hp)+'</td><td>TCP</td></tr><tr><td>80</td><td>'+E(ip)+' Port '+E(pp)+'</td><td>TCP</td></tr></table>'+
 '<p><b>FRITZ!Box:</b> Internet › Freigaben › Portfreigaben › Gerät für Freigaben hinzufügen › diesen Rechner wählen › Neue Freigabe › Portfreigabe › Andere Anwendung, Protokoll TCP, Port 443 (und ebenso 80). Unter „Internet › MyFRITZ!-Konto“ gibt es einen kostenlosen Namen, der der wechselnden Adresse folgt.</p>'+
 '<p><b>Speedport und andere:</b> unter „Portfreigabe“ oder „Port-Weiterleitung“ dieselben zwei Einträge.</p><p class="mu">Die Windows-Firewall lässt 80 und 443 bereits zu (Setup). Der Rechner sollte im Router eine feste Adresse haben („immer dieselbe IPv4-Adresse zuweisen“).</p>'}
function st(){const s=Z,c=s.cert,t=s.tunnel;let h='';
 h+=s.modus=='aus'?'<p>Zugang von außen ist <b>aus</b>.</p>':'<p>Betriebsart <b>'+(s.modus=='direkt'?'direkt':'Tunnel')+'</b> für <b>'+E(s.domain)+'</b>'+(s.url?' – erreichbar unter <a href="'+E(s.url)+'" target="_blank">'+E(s.url)+'</a>':'')+'</p>';
 if(c)h+='<p class="'+(s.certPasst&&c.tage>14?'ok':'w')+'">Zertifikat für '+E(c.namen.join(', '))+' von '+E(c.aussteller)+', gültig bis '+new Date(c.bis).toLocaleDateString('de-DE')+' ('+c.tage+' Tage). Erneuerung automatisch 30 Tage vorher.</p>';else if(s.modus!='aus')h+='<p class="w">Noch kein Zertifikat.</p>';
 if(s.laeuft)h+='<p>Zertifikat wird gerade bestellt …</p>';if(s.fehler)h+='<p class="w">Letzter Fehler: '+E(s.fehler)+'</p>';
 if(s.modus=='direkt')h+='<p class="mu">Lauscht: '+E(s.lauscht.join(', ')||'nichts')+(s.dyndns?' · DynDNS: '+E(s.dyndnsStand.ip||'–')+(s.dyndnsStand.fehler?' <span class="w">'+E(s.dyndnsStand.fehler)+'</span>':''):'')+'</p>';
 if(s.modus=='tunnel')h+='<p class="'+(t.st=='verbunden'?'ok':'w')+'">Tunnel: '+E(t.st)+(t.seit?' seit '+new Date(t.seit).toLocaleString('de-DE'):'')+(t.fehler?' – '+E(t.fehler):'')+'</p>';
 if(s.modus!='aus')h+='<button class="s" onclick="best()">Zertifikat jetzt holen</button> <span id="br"></span>';$('st').innerHTML=h}
async function load(){try{Z=await api('GET','/api/zugang');['modus','domain','mail','ca','httpsPort','aussenPort','httpPort','relay','dyndns'].forEach(k=>{if($(k))$(k).value=Z[k]==null||Z[k]===0?'':Z[k]});$('token').placeholder=Z.tokenGesetzt?'gespeichert':'';st();zeig()}catch(e){$('st').innerHTML='<p class="w">'+E(e.message)+'</p>'}}
async function sp(){const j={};['modus','domain','mail','ca','httpsPort','aussenPort','httpPort','relay','token','dyndns'].forEach(k=>j[k]=$(k).value);if(Z&&Z.dyndns&&j.dyndns==Z.dyndns)delete j.dyndns;$('sr').textContent='…';try{Z=await api('PUT','/api/zugang',j);$('sr').innerHTML='<span class="ok">✓ gespeichert</span>';$('token').value='';st();setTimeout(load,4000)}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}}
async function best(){$('br').textContent='bestellt … (bis zu einer Minute)';try{await api('POST','/api/zugang/zertifikat');$('br').innerHTML='<span class="ok">✓ ausgestellt</span>'}catch(e){$('br').innerHTML='<span class="w">'+E(e.message)+'</span>'}load()}
['httpsPort','aussenPort','httpPort'].forEach(k=>$(k).addEventListener('input',anl));load();
</script>`);
}
/* Zentrale des Herstellers: nächtliche Technik-Meldung (ohne Kundendaten) und Lizenz – siehe meldung.js */
let ZENTRALE = null;
/* ---------------- Bausteine (Abschnitt 33): Lizenz der Zentrale als Obergrenze, darunter der Admin-Schalter (Einstellung „module“ der App) ----------------
   Ohne Lizenz oder ohne Bausteinangabe in der Lizenz gilt alles als gebucht; eine ungültige Lizenz bucht und sperrt nichts. Eine abgelaufene Lizenz behält ihre Bausteinangabe. */
const MODULE = { fristen: 'Fristenübersicht', protokoll: 'Versammlungsprotokoll', inserate: 'Inserieren', ablage: 'Objektablage', zeit: 'Zeiterfassung' };
function modulLizenz() {
  const l = ZENTRALE ? ZENTRALE.lizenz() : null, d = l && (l.zustand === 'gueltig' || l.zustand === 'abgelaufen') ? l.daten : null, o = {};
  for (const k in MODULE) o[k] = !(d && d.module && d.module[k] === false);
  return o;
}
function modulAktiv(k) { if (!modulLizenz()[k]) return false; const m = cfgServer().module; return !(m && m[k] === false); }
const MODUL_ROUTE = [[/^\/api\/ton(\/|$)/, 'protokoll'], [/^\/api\/ocr(\/|$)/, 'ablage'], [/^\/api\/m365(\/|$)/, 'zeit'], [/^\/api\/portale(\/|$)/, 'inserate'], [/^\/mieten(\/|$)/, 'inserate']];
function modulGesperrt(p) { const r = MODUL_ROUTE.find(x => x[0].test(p)); return r && !modulAktiv(r[1]) ? r[1] : null; }
/* ---------------- KI-Stufen (server/ki.js): Modelle auf diesem Server, sonst Cloud ----------------
   Einstellungen: config.json "ki" (Schlüssel für die Cloud nur dort) und data/ki.json (Seite /ki, ohne Schlüssel). */
let KI = null;
let TON = null; // Tonaufnahme der Versammlung und Spracherkennung (ton.js, Abschnitt 29)
let OCR = null; // Texterkennung für Scans in der Objektablage (ocr.js, Abschnitt 30)
let FERN = null;
const KI_FELDER = ['modus', 'art', 'laufzeit', 'tagModell', 'nachtModell', 'vramGB', 'nachtVon', 'nachtBis', 'nachtMax'];
const kiCfg = () => Object.assign({}, CFG.ki || {}, readJson(path.join(DATA, 'ki.json'), {}), { key: (CFG.ki && CFG.ki.key) || '' });
function kiSetzen(j, wer) {
  const alt = readJson(path.join(DATA, 'ki.json'), {}), n = Object.assign({}, alt);
  KI_FELDER.forEach(k => { if (j[k] !== undefined) n[k] = typeof j[k] === 'string' ? j[k].trim() : j[k]; });
  if (n.modus && !['auto', 'lokal', 'cloud', 'aus'].includes(n.modus)) throw new Error('Unbekannte Betriebsart.');
  if (n.art && !['ollama', 'openai'].includes(n.art)) throw new Error('Laufzeit: ollama oder openai.');
  if (n.laufzeit && !/^https?:\/\/[^\s/]+(:\d+)?\/?$/.test(n.laufzeit)) throw new Error('Adresse der Laufzeit wie http://127.0.0.1:11434 angeben.');
  ['nachtVon', 'nachtBis'].forEach(k => { if (n[k] && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(n[k])) throw new Error('Zeit als HH:MM angeben.'); });
  ['tagModell', 'nachtModell'].forEach(k => { if (n[k] && !/^[\w.:\/-]{1,80}$/.test(n[k])) throw new Error('Modellname ungültig.'); });
  n.vramGB = Math.max(0, Math.min(512, +n.vramGB || 0)); n.nachtMax = Math.max(1, Math.min(2000, +n.nachtMax || 200));
  writeJson(path.join(DATA, 'ki.json'), n); audit(wer, 'ki geändert', KI_FELDER.filter(k => JSON.stringify(alt[k]) !== JSON.stringify(n[k])).join(', ') || '–');
}
const KI_RATE = new Map();
function kiZuViel(id) { const t = Date.now(), l = (KI_RATE.get(id) || []).filter(x => t - x < 60e3); l.push(t); KI_RATE.set(id, l); return l.length > 40; }
/* Werkzeuge und Nachrichten aus der App auf das Nötige kürzen */
function kiReq(j) {
  const msgs = (Array.isArray(j.messages) ? j.messages : []).slice(-60).map(m => ({ role: ['system', 'user', 'assistant', 'tool'].includes(m && m.role) ? m.role : 'user', content: String(m && typeof m.content === 'string' ? m.content : Array.isArray(m && m.content) ? m.content.map(x => (x && x.text) || '').join('') : '').slice(0, 40000),
    tool_calls: Array.isArray(m && m.tool_calls) ? m.tool_calls.slice(0, 10).map(c => ({ id: String(c.id || '').slice(0, 80), name: String(c.name || '').slice(0, 80), input: c.input && typeof c.input === 'object' ? c.input : {} })) : undefined,
    tool_call_id: m && m.tool_call_id ? String(m.tool_call_id).slice(0, 80) : undefined, name: m && m.name ? String(m.name).slice(0, 80) : undefined }));
  const tools = (Array.isArray(j.tools) ? j.tools : []).slice(0, 40).filter(t => t && /^[\w-]{1,64}$/.test(t.name || '')).map(t => ({ name: t.name, description: String(t.description || '').slice(0, 2000), parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} } }));
  return { messages: msgs, tools, json: !!j.json, rolle: j.rolle === 'nacht' ? 'nacht' : 'tag' };
}
function kiPage() {
  return page('KI – ' + CFG.name, `<h1>KI auf diesem Server</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a></p>
<p class="mu">Die KI läuft auf diesem Server: Ein kleines <b>Tagmodell</b> hilft beim Vorsortieren und Kontieren von Rechnungen, beim Auslesen von Anfragen und im KI-Assistenten. Nachts prüft ein größeres <b>Nachtmodell</b> die Kontierungen des Tages gegen, wenn Speicher und Zeitfenster reichen; es ändert nichts, Auffälligkeiten stehen im Posteingang. Es ist immer nur ein Modell geladen. Welche Modelle passen, ergibt sich aus der Hardware und der Modellliste der Zentrale. Ist der Server zu schwach, bleibt die Cloud-Anbindung (Schlüssel nur in config.json unter ki.key; dann gehen die Anfragen an den Anbieter, dafür braucht es einen Vertrag zur Auftragsverarbeitung).</p>
<div id="st">Lädt …</div>
<h3 style="margin-top:26px">Einstellungen</h3>
<label>Betriebsart<select id="modus"><option value="auto">automatisch: lokal, wenn ein Modell passt, sonst Cloud</option><option value="lokal">nur lokal</option><option value="cloud">nur Cloud</option><option value="aus">aus</option></select></label>
<label>Laufzeit<select id="art"><option value="ollama">Ollama</option><option value="openai">OpenAI-kompatibel (llama.cpp-Server, LM Studio)</option></select></label>
<label>Adresse der Laufzeit<input id="laufzeit" placeholder="http://127.0.0.1:11434"></label>
<label>Tagmodell (leer = automatisch)<input id="tagModell"></label>
<label>Nachtmodell (leer = automatisch)<input id="nachtModell"></label>
<label>Grafikspeicher in GB (0 = selbst messen)<input id="vramGB" type="number" min="0"></label>
<label>Nachtfenster von<input id="nachtVon" placeholder="01:00"></label><label>bis<input id="nachtBis" placeholder="03:15"></label>
<button onclick="sp()">Speichern</button> <button class="s" onclick="post('/api/ki/messen','misst …')">Hardware messen und Liste holen</button> <button class="s" onclick="tst()">KI testen</button> <button class="s" onclick="post('/api/ki/nacht','prüft …')">Nachtprüfung jetzt</button> <span id="sr"></span>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
let K=null;const Q={lokal:'lokal auf diesem Server',cloud:'Cloud-Anbindung',aus:'aus'};
function st(){const k=K,hw=k.hw||{},w=k.wahl||{},n=k.nacht;let h='';
 h+='<p class="'+(k.quelle=='aus'?'w':'ok')+'"><b>KI: '+E(Q[k.quelle])+'</b>'+(k.grund?' – '+E(k.grund):'')+'</p>';
 if(k.lizenz)h+='<p class="mu">Laut Lizenz: '+E({auto:'KI nach Hardware',cloud:'Cloud-Anbindung',aus:'keine KI'}[k.lizenz]||k.lizenz)+'</p>';
 h+='<h3>Hardware und Modellwahl</h3><p>'+E(hw.ramGB)+' GB Arbeitsspeicher · '+E(hw.kerne)+' Kerne · '+(hw.vramGB?E(hw.vramGB)+' GB Grafikspeicher':'keine Grafikkarte erkannt')+(hw.am?' <span class="mu">(gemessen '+E(new Date(hw.am).toLocaleString('de-DE'))+')</span>':'')+'<br>'+E(w.text||'')+'</p>';
 h+='<p>Tagmodell: <b>'+E(k.tagModell||'–')+'</b> · Nachtmodell: <b>'+E(k.nachtModell||'–')+'</b>'+(k.aktiv?' · geladen: '+E(k.aktiv):' · gerade keins geladen')+(k.nachtLaeuft?' · <b>Nachtlauf läuft</b>':'')+'</p>';
 if(k.quelle!='cloud'){h+=k.laufzeitFehler?'<p class="w">Laufzeit ('+E(k.laufzeit)+'): '+E(k.laufzeitFehler)+'. Ollama auf diesem Server installieren und starten (siehe LIESMICH, Abschnitt KI-Stufen).</p>':'<p class="ok">Laufzeit erreichbar ('+E(k.laufzeit)+'). Installiert: '+E((k.installiert||[]).join(', ')||'noch keine Modelle')+'</p>';
  (k.fehlt||[]).forEach(m=>{h+='<p class="w">Modell '+E(m)+' fehlt auf der Laufzeit. '+(k.art=='ollama'?'<button class="s" onclick="lad(\\''+E(m)+'\\')">Jetzt laden</button> (lädt aus dem Netz, mehrere GB) oder auf dem Server: <code>ollama pull '+E(m)+'</code>':'Bitte in der Laufzeit einrichten.')+'</p>'})}
 if(k.laden)h+='<p class="mu">Laden '+E(k.laden.id)+': '+(k.laden.laeuft?'läuft seit '+E(new Date(k.laden.start).toLocaleTimeString('de-DE')):k.laden.fehler?'<span class="w">'+E(k.laden.fehler)+'</span>':'fertig')+'</p>';
 h+='<p class="mu">Cloud: '+(k.cloudSchluessel?'Schlüssel in config.json hinterlegt, Modell '+E(k.cloudModell):'kein Schlüssel hinterlegt')+'</p>';
 const L=k.liste||{modelle:[]},pa=(m,r)=>(m.rolle==r||m.rolle=='beide')&&((hw.vramGB&&m.vramGB&&m.vramGB<=hw.vramGB)||(m.ramGB<=hw.ramGB-(r=='tag'?8:4)&&hw.kerne>=(m.kerne||4)));
 h+='<h3>Modellliste</h3><p class="mu">Stand '+E(L.stand)+' · Quelle '+E(L.quelle)+'</p><table><tr><th>Modell</th><th>Rolle</th><th>RAM</th><th>Grafik</th><th>passt tags</th><th>passt nachts</th><th>gemessen</th></tr>'+L.modelle.map(m=>{const s=(k.modelleStat||{})[m.id];return '<tr><td>'+E(m.name||m.id)+'<br><span class="mu">'+E(m.id)+'</span></td><td>'+E(m.rolle)+'</td><td>'+E(m.ramGB)+' GB</td><td>'+E(m.vramGB||'–')+' GB</td><td>'+(pa(m,'tag')?'✓':'–')+'</td><td>'+(pa(m,'nacht')?'✓':'–')+'</td><td>'+(s?E(s.tokS)+' Token/s · '+E(s.n)+' Aufrufe':'–')+'</td></tr>'}).join('')+'</table>';
 const kp=k.kapazitaet||{stunden:[]};h+='<h3>Kapazität tagsüber</h3><p>'+(kp.tagCpuFrei!=null?'8–18 Uhr im Mittel <b>'+E(kp.tagCpuFrei)+' %</b> Rechenzeit frei, <b>'+E(kp.tagRamFrei)+' GB</b> Speicher frei.':'Noch keine Messwerte (jede Minute eine Messung).')+'</p>'+(kp.stunden.length?'<table><tr><th>Stunde</th>'+kp.stunden.map(x=>'<th>'+x.h+'</th>').join('')+'</tr><tr><td>Last %</td>'+kp.stunden.map(x=>'<td>'+E(Math.round(x.cpu))+'</td>').join('')+'</tr><tr><td>frei GB</td>'+kp.stunden.map(x=>'<td>'+E(Math.round(x.ramFrei))+'</td>').join('')+'</tr></table>':'');
 h+='<h3>Nachtprüfung</h3><p class="mu">Täglich '+E(k.nachtVon)+'–'+E(k.nachtBis)+' Uhr (vor dem Update um 03:30).</p>'+(n?'<p>'+E(new Date(n.start).toLocaleString('de-DE'))+' · '+E(n.modell||'')+' · '+E(n.text)+'</p>'+(n.auffaellig&&n.auffaellig.length?'<ul>'+n.auffaellig.map(x=>'<li>'+E(x.lief)+' Nr. '+E(x.nr)+' ('+E(x.obj)+'): '+E(x.konto)+' – '+E(x.grund)+(x.vorschlag?' <b>Vorschlag:</b> '+E(x.vorschlag):'')+'</li>').join('')+'</ul>':''):'<p>Noch kein Nachtlauf.</p>');
 $('st').innerHTML=h}
async function load(){try{K=await api('GET','/api/ki');['modus','art','laufzeit','nachtVon','nachtBis','vramGB'].forEach(f=>$(f).value=K[f]==null?'':K[f]);$('tagModell').value=K.cfgTag||'';$('nachtModell').value=K.cfgNacht||'';st()}catch(e){$('st').innerHTML='<p class="w">'+E(e.message)+'</p>'}}
async function sp(){$('sr').textContent='…';try{await api('PUT','/api/ki',{modus:$('modus').value,art:$('art').value,laufzeit:$('laufzeit').value,tagModell:$('tagModell').value,nachtModell:$('nachtModell').value,vramGB:$('vramGB').value,nachtVon:$('nachtVon').value,nachtBis:$('nachtBis').value});$('sr').innerHTML='<span class="ok">✓ gespeichert</span>';load()}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}}
async function post(u,t){$('sr').textContent=t;try{const r=await api('POST',u);$('sr').innerHTML='<span class="ok">✓ '+E(r.text||'erledigt')+'</span>'}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}load()}
async function tst(){$('sr').textContent='fragt die KI …';const t=Date.now();try{const r=await api('POST','/api/ki/test');$('sr').innerHTML='<span class="ok">✓ '+E(r.modell)+' ('+((Date.now()-t)/1000).toFixed(1)+' s): '+E(r.text)+'</span>'}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}load()}
async function lad(m){$('sr').textContent='startet …';try{await api('POST','/api/ki/laden',{modell:m});$('sr').innerHTML='<span class="ok">✓ Laden gestartet</span>'}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}load()}
load();
</script>`);
}
function zentraleBericht() {
  const st = readJson(P.status, {}), z = ZUGANG ? ZUGANG.status() : null, aktiv = USERS.filter(x => !x.disabled);
  let upd = null; try { upd = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'protokoll', 'update-status.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { /* ohne Setup kein Update-Stand */ }
  return {
    sicherung: { letzte: st.backup || '', zeit: st.sicherung ? st.sicherung.zeit || '' : '', ok: st.sicherung ? st.sicherung.ok !== false : null, zweitkopie: !!CFG.filesBackupDir, zweitkopieOk: st.zweitkopie ? st.zweitkopie.ok !== false : null, verschluesselt: !!CFG.backupKey, warnungen: st.ueberwachung ? st.ueberwachung.warnungen || [] : [] },
    nacht: st.last ? { zeit: st.last.at, ok: !!st.last.ok, dauer: st.last.dauer } : null,
    protokoll: (() => { const r = protokollPruefen('meldung'); return { ok: r.ok, eintraege: r.eintraege, kopf: r.kopf || '', abweichend: r.abweichend || 0, befunde: (r.fehler || []).length, bei: r.anker && r.anker.h ? { n: r.anker.n, h: r.anker.h } : null }; })(),
    update: upd ? { datum: upd.datum, ergebnis: upd.ergebnis, von: upd.von, nach: upd.nach, meldung: String(upd.meldung || '').slice(0, 200) } : null,
    zugang: z ? { modus: z.modus, zertTage: z.cert ? z.cert.tage : null, tunnel: z.tunnel.st } : null,
    benutzer: { mitarbeiter: aktiv.filter(x => x.role !== 'portal').length, portal: aktiv.filter(x => x.role === 'portal').length },
    programm: VERSION, datensaetze: store.docs.size,
    dienste: { mail: !!mailName(), postfach: !!(CFG.inbox && CFG.inbox.type && CFG.inbox.type !== 'aus'), ki: KI ? KI.bericht() : 'aus' }
  };
}
/* ---------------- Fernwartung (server/fernwartung.js): Diagnose, Wartungsbefehle, Support-Sitzung ---------------- */
function supportAnlegen(o) {
  return addUser('support-' + String(o.sid).toLowerCase(), o.name, o.rolle, genPw() + genPw(), { support: { sid: o.sid, bis: o.bis } });
}
function supportEntfernen(id) {
  const i = USERS.findIndex(x => x.id === id && x.support);
  if (i >= 0) { USERS.splice(i, 1); saveUsers(); }
  let n = 0; for (const [k, s] of SESS) if (s.uid === id) { SESS.delete(k); n++; }
  if (n) saveSess();
}
/* Technikwerte für die Ferndiagnose: keine Namen, keine Inhalte */
/* WBS-Regelwerk für die App: von der Zentrale (`<Zentrale>/wbs-regeln.json`), ohne Zentrale von der Adresse des Herstellers
   oder aus config.json (wbsQuelle). Höchstens alle 6 Stunden neu geholt, sonst die Kopie in data/wbs-regeln.json. */
const WBS_QUELLE = 'https://nawinprojekt.github.io/hausverwaltung/wbs-regeln.json';
let WBS_HOLT = null;
function wbsQuelle() { const z = (ZENTRALE && ZENTRALE.status().url) || CFG.zentrale || ''; return CFG.wbsQuelle || (z ? z.replace(/\/+$/, '') + '/wbs-regeln.json' : WBS_QUELLE); }
function wbsRegeln() {
  const f = path.join(DATA, 'wbs-regeln.json'), alt = readJson(f, null);
  if (alt && Date.now() - (Date.parse(alt._geholt) || 0) < 6 * 3600e3) return Promise.resolve(alt);
  if (!WBS_HOLT) WBS_HOLT = (async () => {
    const q = wbsQuelle();
    try {
      const r = await fetch(q, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); if (!j || !j.laender || typeof j.laender !== 'object') throw new Error('Datei ist kein Regelwerk');
      j._geholt = new Date().toISOString(); j._quelle = q; writeJson(f, j); return j;
    } catch (e) { log('WBS-Regelwerk von ' + q + ': ' + e.message); return alt; } finally { WBS_HOLT = null; }
  })();
  return WBS_HOLT;
}
function tonEtv(id) { try { return ((Core.docsToD(store) || {}).etv || []).find(e => e && e.id === id) || null; } catch (e) { return null; } }
function fernDiagnose() {
  const c = CFG, vs = ZENTRALE ? ZENTRALE.vorschau() : {};
  let dateien = []; try { dateien = fs.readdirSync(DATA).slice(0, 80).map(n => { const st = fs.statSync(path.join(DATA, n)); return st.isDirectory() ? { n, ordner: true, eintraege: (() => { try { return fs.readdirSync(path.join(DATA, n)).length; } catch (e) { return null; } })() } : { n, kb: Math.round(st.size / 1024), geaendert: st.mtime.toISOString().slice(0, 16) }; }); } catch (e) { dateien = [{ fehler: e.message }]; }
  return {
    version: VERSION, rechner: vs.rechner || null, bericht: zentraleBericht(),
    konfiguration: { port: c.port, host: c.host, publicUrl: c.publicUrl ? (/^https:/.test(c.publicUrl) ? 'https' : 'http') : 'leer', trustProxy: !!c.trustProxy, sessionDays: c.sessionDays, nightly: c.nightly, backupsKeep: c.backupsKeep, totpAdmin: !!c.totpAdmin, totpAussen: !!c.totpAussen, innenNetze: (c.innenNetze || []).length, mail: (c.mail && c.mail.type) || 'aus', postfach: (c.inbox && c.inbox.type) || 'aus', kiSchluessel: !!(c.ki && c.ki.key), zweitkopie: !!c.filesBackupDir, bankOrdner: !!c.bankDir, maxUploadMB: c.maxUploadMB },
    prozess: { laufzeitMin: Math.round(process.uptime() / 60), speicherMB: Math.round(process.memoryUsage().rss / 2 ** 20), node: process.version, sitzungen: SESS.size, wartendePosteingang: INBOX.length },
    dateien
  };
}
function supportPage(msg, form) {
  return page('Support-Sitzung – ' + CFG.name, `<h1>Support-Sitzung</h1><p class="mu">Anmeldung für den Support des Herstellers bei ${esc(CFG.name)}. Die PIN nennt die Verwaltung am Telefon. Die Sitzung ist befristet; jede Änderung steht im Änderungsprotokoll.</p>
${msg ? '<p class="w">' + esc(msg) + '</p>' : ''}${form ? '<form method="post"><label>PIN<input name="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="6" autofocus></label><button>Anmelden</button></form>' : ''}`);
}
function fernwartungPage() {
  return page('Fernwartung – ' + CFG.name, `<h1>Fernwartung</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a> · <a href="/zentrale">Zentrale und Lizenz</a></p>
<p class="mu">Der Hersteller hilft auf drei Wegen, immer über die Zentrale und nur so weit, wie Sie es hier erlauben. Dieser Server fragt die Zentrale alle zwei Minuten selbst; von außen wird nichts hereingeschoben. Gebuchte Stufen stehen in der Lizenz, nicht gebuchte sind ausgegraut.</p>
<div id="kopf">Lädt …</div>
<div class="blk" id="b_diag"><h3>1 · Ferndiagnose <span class="tag">im Grundpreis</span></h3>
<p class="mu">Auf Anforderung schickt der Server Technikwerte (Version, Rechner, Konfiguration ohne Passwörter, Dateigrößen) und technische Protokollzeilen. E-Mail-Adressen, Kontonummern, Telefonnummern und Texte in Anführungszeichen werden vorher unkenntlich gemacht. Kundendaten werden nicht gesendet.</p>
<div id="diag"></div>
<label class="ck"><input type="checkbox" id="diagnoseAuto"> Diagnose automatisch senden, wenn die Zentrale darum bittet</label>
<button class="s" id="b_vor">Was gesendet würde</button> <button class="s" id="b_send">Diagnose jetzt senden</button><pre id="vor" style="display:none"></pre></div>
<div class="blk" id="b_wart"><h3>2 · Wartungsbefehle <span class="tag" id="t_wart"></span></h3>
<p class="mu">Dienst neu starten, Update holen, auf die vorige Version zurück, Daten prüfen, Sicherung. Jeder Befehl ist von der Zentrale signiert, gilt 24 Stunden und läuft nur einmal. Sie sehen hier jeden Befehl mit Ergebnis.</p>
<label>Befehle der Zentrale<select id="befehle"><option value="auto">automatisch ausführen (Sie sehen jeden Befehl hier)</option><option value="freigabe">erst nach Freigabe durch einen Admin</option><option value="aus">nicht annehmen</option></select></label>
<div id="bef"></div></div>
<div class="blk" id="b_sup"><h3>3 · Support-Sitzung <span class="tag" id="t_sup"></span></h3>
<p class="mu">Der Support arbeitet in dieser Oberfläche mit, nur nach Ihrer Freigabe je Fall und zeitlich begrenzt. Angemeldet ist ein eigener Benutzer „Support Hersteller“; jede Änderung steht im Änderungsprotokoll. Benutzer, Zugänge, Zentrale und Fernwartung bleiben für ihn gesperrt. Nach Ablauf oder „Beenden“ wird er gelöscht. Bildschirmfernsteuerung gibt es nicht.</p>
<div id="sup"></div></div>
<div class="blk"><h3>Fälle</h3><p class="mu">Jeder Fall bekommt vom Hersteller eine Ursache: Softwarefehler sind kostenlos; Bedienfehler, Hardware oder Netz des Kunden und Kundenwünsche werden nach Aufwand berechnet.</p><div id="fae"></div>
<h4>Hilfe anfordern</h4><label>Worum geht es?<textarea id="a_text" rows="3"></textarea></label><label>Rückruf an (Name, Telefon)<input id="a_kontakt"></label><button class="s" id="b_anf">An den Hersteller senden</button><div id="anf"></div></div>
<button id="b_sp">Einstellungen speichern</button> <button class="s" id="b_ab">Zentrale jetzt fragen</button> <span id="sr"></span>
<style>.blk{border:1px solid #e3e6ea;border-radius:10px;padding:4px 16px 12px;margin:16px 0}.blk.aus{opacity:.55}.tag{font-size:12px;font-weight:400;background:#eef2f7;border-radius:10px;padding:2px 8px}.ck{display:flex;gap:8px;align-items:center}.ck input{width:auto}.pin{font-size:30px;letter-spacing:6px;font-weight:700}.st_ok{color:#1e7d34}.st_fehler,.st_abgelehnt{color:#b3261e}.st_freigabe,.st_laeuft,.st_wartet{color:#b26a00}pre{background:#f6f7f9;padding:8px;font-size:12px;max-height:380px;overflow:auto}</style>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
const dt=s=>s?new Date(s).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'–',ST={wartet:'wartet',freigabe:'wartet auf Freigabe',laeuft:'läuft',ok:'erledigt',fehler:'Fehler',abgelehnt:'abgelehnt'};
let F=null;const sr=(t,w)=>$('sr').innerHTML='<span class="'+(w?'w':'ok')+'">'+E(t)+'</span>';
function zeig(){const f=F,g=f.stufen;
 $('kopf').innerHTML=(f.zentrale?'<p class="ok">Verbunden mit der Zentrale'+(f.letzte?' · zuletzt gefragt '+dt(f.letzte):'')+'</p>':'<p class="w">Keine Verbindung zur Zentrale eingerichtet (<a href="/zentrale">Zentrale und Lizenz</a>). Ohne sie ruht die Fernwartung.</p>')+(f.fehler?'<p class="w">Letzter Fehler: '+E(f.fehler)+'</p>':'')+(!f.schluessel?'<p class="w">Öffentlicher Schlüssel der Zentrale fehlt (server/lizenz-oeffentlich.pem): Wartungsbefehle werden abgelehnt.</p>':'');
 $('diagnoseAuto').checked=!!f.einstellungen.diagnoseAuto;$('befehle').value=f.einstellungen.befehle;
 $('diag').innerHTML=(f.wunsch?'<p class="w">Die Zentrale bittet um eine Diagnose (seit '+dt(f.wunsch.zeit)+'). „Diagnose jetzt senden“ schickt sie.</p>':'')+(f.diagnosen.length?'<p class="mu">Zuletzt gesendet: '+f.diagnosen.slice(0,5).map(d=>dt(d.zeit)+' ('+E(d.anlass)+')').join(' · ')+'</p>':'<p class="mu">Noch keine Diagnose gesendet.</p>');
 $('b_wart').classList.toggle('aus',!g.wartung);$('t_wart').textContent=g.wartung?'gebucht':'nicht gebucht';
 $('bef').innerHTML=(!f.setup?'<p class="mu">Ohne Setup (Dienst und Wartungsaufgabe) gehen Update und Rückfall nicht'+(f.dienst?'':', ohne Dienst-Wächter auch kein Neustart')+'.</p>':'')+(f.befehle.length?'<table><tr><th>Eingang</th><th>Befehl</th><th>Fall</th><th>Stand</th><th>Ergebnis</th><th></th></tr>'+f.befehle.map(b=>'<tr><td>'+dt(b.eingang)+'</td><td>'+E(b.name)+'</td><td>'+E(b.fall||'–')+'</td><td class="st_'+E(b.status)+'">'+E(ST[b.status]||b.status)+'</td><td class="mu">'+E(b.text)+(b.ende?'<br>'+dt(b.ende):'')+'</td><td>'+(b.status=='freigabe'?'<button class="s" data-fr="'+E(b.id)+'">Freigeben</button><button class="s" data-ab="'+E(b.id)+'">Ablehnen</button>':'')+'</td></tr>').join('')+'</table>':'<p class="mu">Noch keine Befehle.</p>');
 $('b_sup').classList.toggle('aus',!g.support);$('t_sup').textContent=g.support?'gebucht':'nicht gebucht';
 const o=f.sitzungen.find(s=>s.status=='offen'),off=f.faelle.filter(x=>x.status=='offen');let h='';
 if(o)h+='<div class="blk" style="background:#fff8e6"><p><b>Support-Sitzung läuft</b> bis '+dt(o.bis)+' · Rechte: '+E(o.rolleText)+(o.fall?' · Fall '+E(o.fall):'')+' · '+(o.angemeldet?'Support angemeldet seit '+dt(o.angemeldet):'Support noch nicht angemeldet')+'</p><p>PIN für den Support (am Telefon nennen):<br><span class="pin">'+E(o.pin)+'</span></p>'+(o.ohneAdresse?'<p class="w">Dieser Server hat keine Adresse von außen (Zugang von außen). Der Support erreicht ihn so nicht.</p>':'')+(o.gemeldet?'<p class="mu">Link ist bei der Zentrale angekommen.</p>':'<p class="mu">Link geht mit der nächsten Abfrage an die Zentrale.</p>')+'<button data-end="'+E(o.id)+'">Sitzung beenden</button></div>';
 else h+='<label>Fall<select id="s_fall"><option value="">ohne Fallnummer</option>'+off.map(x=>'<option value="'+E(x.nr)+'">'+E(x.nr+' · '+x.titel)+'</option>').join('')+'</select></label><label>Dauer<select id="s_min">'+f.dauer.map(m=>'<option value="'+m+'"'+(m==60?' selected':'')+'>'+(m<60?m+' Minuten':m/60+' Stunde'+(m>60?'n':''))+'</option>').join('')+'</select></label><label>Rechte<select id="s_rolle">'+Object.entries(f.rollen).map(r=>'<option value="'+r[0]+'">'+E(r[1])+'</option>').join('')+'</select></label>'+(/^https:/.test(f.basisUrl)?'':'<p class="w">Keine https-Adresse von außen'+(f.basisUrl?' ('+E(f.basisUrl)+')':'')+': Der Support erreicht den Server nur, wenn er unter „Zugang von außen“ erreichbar ist.</p>')+'<button id="b_frei"'+(g.support?'':' disabled')+'>Support-Sitzung freigeben</button>';
 const alt=f.sitzungen.filter(s=>s.status!='offen');if(alt.length)h+='<p class="mu">Frühere Sitzungen: '+alt.slice(0,6).map(s=>dt(s.start)+' '+E(s.minuten)+' Min.'+(s.fall?' Fall '+E(s.fall):'')+' – '+E(s.status)+(s.angemeldet?', genutzt':', nicht genutzt')).join(' · ')+'</p>';
 $('sup').innerHTML=h;if($('b_frei'))$('b_frei').onclick=frei;
 const k=f.kosten;$('fae').innerHTML=f.faelle.length?'<table><tr><th>Fall</th><th>Thema</th><th>Stand</th><th>Ursache</th><th>Aufwand</th></tr>'+f.faelle.map(x=>{const fr=x.ursache=='software'||x.ursache=='offen';return '<tr><td>'+E(x.nr)+'<br><span class="mu">'+E((x.eroeffnet||'').slice(0,10))+'</span></td><td>'+E(x.titel)+(x.text?'<br><span class="mu">'+E(x.text)+'</span>':'')+'</td><td>'+E(x.status)+'</td><td>'+E(f.ursachen[x.ursache])+'<br><span class="'+(fr?'ok':'w')+'">'+(x.ursache=='offen'?'noch nicht eingestuft':fr?'kostenlos':'kostenpflichtig')+'</span></td><td>'+E(x.minuten)+' Min.</td></tr>'}).join('')+'</table><p class="mu">'+k.frei+' kostenlos, '+k.pflichtig+' kostenpflichtig ('+k.minutenPflichtig+' Minuten).</p>':'<p class="mu">Keine Fälle.</p>';
 $('anf').innerHTML=f.anfragen.length?'<p class="mu">Ihre Anfragen: '+f.anfragen.slice(0,5).map(a=>dt(a.zeit)+' – '+(a.gemeldet?'beim Hersteller angekommen':'wird gesendet')).join(' · ')+'</p>':''}
async function load(){try{F=await api('GET','/api/fernwartung');zeig()}catch(e){$('kopf').innerHTML='<p class="w">'+E(e.message)+'</p>'}}
async function tu(f,t){sr(t||'…');try{const r=await f();sr((r&&r.text)||'erledigt')}catch(e){sr(e.message,1)}load()}
async function frei(){await tu(async()=>{const r=await api('POST','/api/fernwartung/support',{fall:$('s_fall').value,minuten:+$('s_min').value,rolle:$('s_rolle').value});return{text:'Freigegeben bis '+dt(r.bis)+'. PIN: '+r.pin}})}
document.addEventListener('click',e=>{const t=e.target.closest('[data-fr],[data-ab],[data-end]');if(!t)return;
 if(t.dataset.fr)tu(()=>api('POST','/api/fernwartung/befehl/'+t.dataset.fr,{freigeben:true}).then(b=>({text:b.name+': '+(ST[b.status]||b.status)})),'führt aus …');
 if(t.dataset.ab)tu(()=>api('POST','/api/fernwartung/befehl/'+t.dataset.ab,{freigeben:false}).then(()=>({text:'abgelehnt'})));
 if(t.dataset.end&&confirm('Support-Sitzung jetzt beenden? Der Support wird sofort abgemeldet.'))tu(()=>api('DELETE','/api/fernwartung/support/'+t.dataset.end).then(()=>({text:'Sitzung beendet'})))});
$('b_sp').onclick=()=>tu(()=>api('PUT','/api/fernwartung',{befehle:$('befehle').value,diagnoseAuto:$('diagnoseAuto').checked}).then(()=>({text:'gespeichert'})));
$('b_ab').onclick=()=>tu(()=>api('POST','/api/fernwartung/abfrage'),'fragt …');
$('b_send').onclick=()=>tu(()=>api('POST','/api/fernwartung/diagnose'),'sendet …');
$('b_vor').onclick=async()=>{const p=$('vor');if(p.style.display=='block'){p.style.display='none';return}try{p.textContent=JSON.stringify(await api('GET','/api/fernwartung/vorschau'),null,1);p.style.display='block'}catch(e){sr(e.message,1)}};
$('b_anf').onclick=()=>tu(()=>api('POST','/api/fernwartung/anfrage',{text:$('a_text').value,kontakt:$('a_kontakt').value}).then(()=>{$('a_text').value='';return{text:'Anfrage gesendet – der Hersteller legt einen Fall an.'}}));
load();setInterval(()=>{if(!document.hidden)load()},30000);
</script>`);
}

function zentralePage() {
  return page('Zentrale und Lizenz – ' + CFG.name, `<h1>Zentrale und Lizenz</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a> · <a href="/fernwartung">Fernwartung</a></p>
<p class="mu">Einmal je Nacht meldet dieser Server der Zentrale des Herstellers seinen technischen Zustand (Ferndiagnose, im Grundpreis enthalten). Gemeldet werden nur Technikwerte – keine Namen, keine Adressen, keine Dokumente. Unten steht genau, was gesendet wird. Zurück kommt die Lizenz: Sie zeigt die gebuchten Zusatzstufen und sperrt nie den Zugriff auf die eigenen Daten.</p>
<div id="st">Lädt …</div>
<h3 style="margin-top:26px">Verbindung</h3>
<label>Adresse der Zentrale<input id="url" placeholder="https://zentrale.beispiel.de"></label>
<label>Kundennummer<input id="kunde" placeholder="K1001"></label>
<label>Schlüssel (von der Zentrale; leer lassen, um den gespeicherten zu behalten)<input id="schluessel" type="password" autocomplete="off"></label>
<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="an" style="width:auto;margin:0"> Nächtliche Meldung an</label>
<button onclick="sp()">Speichern</button> <button class="s" onclick="mel()">Jetzt melden</button> <span id="sr"></span>
<h3 style="margin-top:26px">Was gemeldet wird</h3><p class="mu">Genau dieser Inhalt geht an die Zentrale (Beispiel von jetzt):</p><pre id="vs" style="background:#f6f6f6;padding:10px;font-size:12px;overflow:auto;max-height:420px"></pre>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
let Z=null;const dt=s=>s?new Date(s).toLocaleString('de-DE'):'noch nie';
function st(){const s=Z.status,L=s.lizenz;let h='';
 h+='<p>'+(s.url&&s.kunde?'Verbunden mit <b>'+E(s.url)+'</b> als <b>'+E(s.kunde)+'</b>.':'<span class="w">Noch nicht eingerichtet.</span>')+' Letzte Meldung: '+E(dt(s.letzte))+(s.an?' · nächste täglich ab '+E(s.naechste)+' Uhr':' · nächtliche Meldung ist aus')+'</p>';
 if(s.fehler)h+='<p class="w">Letzter Fehler: '+E(s.fehler)+'</p>';
 if(s.nachricht)h+='<div style="background:#f0f7ff;border:1px solid #bcd;border-radius:8px;padding:10px 14px;margin:8px 0"><b>Nachricht der Zentrale:</b> '+E(s.nachricht)+'</div>';
 (s.hinweise||[]).forEach(x=>{h+='<p class="mu">'+E(x)+'</p>'});
 h+='<h3>Lizenz</h3><p class="'+(L.zustand=='gueltig'?'ok':'w')+'">'+E(L.text)+(L.daten?' Gültig bis '+E(new Date(L.daten.bis).toLocaleDateString('de-DE'))+' · Update-Kanal '+E(L.daten.kanal):'')+'</p>';
 h+='<table><tr><th>Stufe</th><th></th></tr><tr><td>Grundpaket mit Ferndiagnose</td><td class="ok">enthalten</td></tr>'+(L.stufen||[['Tunnel über die Zentrale'],['Wartungsbefehle aus der Zentrale'],['Support-Sitzung nach Freigabe']].map(x=>({name:x[0]}))).map(x=>'<tr style="'+(x.gebucht?'':'color:#9ca3af')+'"><td>'+E(x.name)+'</td><td>'+(x.gebucht?'<span class="ok">gebucht</span>':'nicht gebucht')+'</td></tr>').join('')+'</table>';
 h+='<h3>Bausteine</h3><p class="mu">Gebuchte Bausteine laut Lizenz (Obergrenze); der Admin kann darunter in der App unter Einstellungen › Bausteine abschalten. Ohne Lizenz gelten alle als gebucht.</p><table><tr><th>Baustein</th><th></th></tr>'+(L.module||[]).map(x=>'<tr style="'+(x.gebucht?'':'color:#9ca3af')+'"><td>'+E(x.name)+'</td><td>'+(x.gebucht?'<span class="ok">gebucht</span>':'nicht gebucht')+'</td></tr>').join('')+'</table>';
 $('st').innerHTML=h;$('vs').textContent=JSON.stringify(Z.vorschau,null,1)}
async function load(){try{Z=await api('GET','/api/zentrale');const s=Z.status;$('url').value=s.url||'';$('kunde').value=s.kunde||'';$('an').checked=!!s.an;$('schluessel').placeholder=s.schluesselGesetzt?'gespeichert':'';st()}catch(e){$('st').innerHTML='<p class="w">'+E(e.message)+'</p>'}}
async function sp(){$('sr').textContent='…';try{await api('PUT','/api/zentrale',{url:$('url').value,kunde:$('kunde').value,schluessel:$('schluessel').value,an:$('an').checked});$('schluessel').value='';$('sr').innerHTML='<span class="ok">✓ gespeichert</span>';load()}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}}
async function mel(){$('sr').textContent='meldet …';try{await api('POST','/api/zentrale/melden');$('sr').innerHTML='<span class="ok">✓ angenommen</span>'}catch(e){$('sr').innerHTML='<span class="w">'+E(e.message)+'</span>'}load()}
load();
</script>`);
}
const lanAdressen = () => Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal && !/^169\.254\./.test(a.address)).map(a => a.address);

/* ---------------- Browser-Erweiterung (extension/): Ausfüllhilfe für die Portale ----------------
   Angemeldet mit einem Erweiterungsschlüssel je Benutzer (Kopf X-HV-Ext), freigegeben für chrome-extension:// und moz-extension://.
   Zuordnungen „Exposé-Feld → Formularfeld“ liegen je Portal-Host mit Versionen in data/ext-zuordnung.json. */
const EXTF = (() => { try { return require(path.join(DIR, '..', 'extension', 'felder.js')); } catch (e) { return null; } })();
const P_EXT = path.join(DATA, 'ext-zuordnung.json'), EXTZ = readJson(P_EXT, {});
const EX_KEYS = ['titel', 'typ', 'oart', 'obj', 'einh', 'verf', 'str', 'hnr', 'plz', 'ort', 'etage', 'adrfrei', 'flaeche', 'zimmer', 'preis', 'nk', 'hk', 'kaution', 'prov', 'txt', 'lage', 'ausst', 'ea_art', 'ea_dat', 'ea_bis', 'ea_wert', 'ea_strom', 'ea_prim', 'ea_kl', 'ea_bj', 'ea_tr', 'heiz', 'ea_ww', 'sonst', 'grund'];
const extHost = h => String(h || '').trim().toLowerCase().replace(/^www\./, '').slice(0, 80);
const extZuGet = host => { const l = EXTZ[extHost(host)] || []; return l.length ? l[l.length - 1] : null; };
function extZuPut(host, j, who) {
  host = extHost(host); if (!host || !/^[a-z0-9.-]+$/.test(host)) throw new Error('Ungültiger Host.');
  const map = {}; Object.keys(j.map || {}).forEach(k => { if (EX_KEYS.includes(k) && typeof j.map[k] === 'string' && j.map[k].length < 300) map[k] = j.map[k]; });
  if (!Object.keys(map).length) throw new Error('Die Zuordnung ist leer.');
  const l = EXTZ[host] = EXTZ[host] || [], v = { v: l.length + 1, datum: today(), wer: who, grund: String(j.grund || '').slice(0, 200), portal: String(j.portal || '').slice(0, 10), map, felder: (Array.isArray(j.felder) ? j.felder : []).slice(0, 200).map(x => ({ sel: String(x.sel || '').slice(0, 300), label: String(x.label || '').slice(0, 160), name: String(x.name || '').slice(0, 120), type: String(x.type || '').slice(0, 20), req: !!x.req })) };
  l.push(v); if (l.length > 50) l.splice(0, l.length - 50); writeJson(P_EXT, EXTZ); audit(who, 'ext-zuordnung', host + ' v' + v.v + (v.grund ? ': ' + v.grund : '')); return v;
}
/* Vorschlag: Heuristik aus felder.js; mit KI-Schlüssel (config.json: ki.key) fragt der Server die KI nach der Zuordnung – nur Struktur der Seite, keine Inhalte */
async function extVorschlag(host, felder, bisher) {
  felder = (Array.isArray(felder) ? felder : []).slice(0, 200);
  const heur = EXTF ? EXTF.vorschlag(felder) : {};
  if (!KI || KI.quelle().q === 'aus') return { map: heur, quelle: 'heuristik', hinweis: 'Für den KI-Vorschlag auf dem Server die KI einrichten (Seite /ki).' };
  const ziel = (EXTF ? EXTF.ZIEL : []).map(z => z[0] + ': ' + z[1]).join('\n');
  const prompt = 'Du ordnest Felder eines deutschen Immobilien-Exposés den Formularfeldern einer Portalseite (' + host + ') zu.\nZielfelder (Schlüssel: Bedeutung):\n' + ziel + '\n\nFormularfelder der Seite als JSON (sel = Selektor, label = Beschriftung, name, type, req = Pflicht, opts = Auswahl):\n' + JSON.stringify(felder) + '\n\nBisherige Zuordnung (kann veraltet sein): ' + JSON.stringify(bisher || {}) + '\n\nAntworte nur mit einem JSON-Objekt { "zielschlüssel": "sel" } für jedes Zielfeld, das es auf der Seite gibt. Kein Feld doppelt, keine Erklärung.';
  try {
    const r = await KI.chat({ messages: [{ role: 'user', content: prompt }], json: true });
    const txt = r.text || '', m = /\{[\s\S]*\}/.exec(txt); const j = m ? JSON.parse(m[0]) : {};
    const sels = new Set(felder.map(x => x.sel)), map = {};
    Object.keys(j).forEach(k => { if (EX_KEYS.includes(k) && typeof j[k] === 'string' && sels.has(j[k]) && !Object.values(map).includes(j[k])) map[k] = j[k]; });
    Object.keys(heur).forEach(k => { if (!map[k] && !Object.values(map).includes(heur[k])) map[k] = heur[k]; });
    return { map, quelle: 'ki' };
  } catch (e) { log('KI-Vorschlag: ' + e.message); return { map: heur, quelle: 'heuristik', hinweis: 'KI nicht erreichbar: ' + e.message }; }
}
async function extApi(req, res, p, M) {
  const o = String(req.headers.origin || '');
  if (/^(chrome|moz|safari-web)-extension:\/\//.test(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-HV-Ext, X-HV'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS'); res.setHeader('Access-Control-Max-Age', '600'); }
  if (M === 'OPTIONS') return send(res, 204, '');
  const tok = String(req.headers['x-hv-ext'] || ''), ip = ipOf(req);
  if (!tok || tooMany(ip)) return fail(res, 401, 'unauthenticated', 'Erweiterungsschlüssel fehlt oder zu viele Fehlversuche.');
  const h = sha(tok), u = USERS.find(x => x.extKey && x.extKey === h && !x.disabled && x.role !== 'portal');
  if (!u) { failTry(ip); return fail(res, 401, 'unauthenticated', 'Der Erweiterungsschlüssel ist nicht gültig. Unter Benutzer und Server einen neuen erzeugen.'); }
  const admin = u.role === 'admin';
  if (p === '/api/ext/ping' && M === 'GET') return json(res, 200, { ok: true, name: CFG.name, user: u.name, admin, ki: !!(KI && KI.quelle().q !== 'aus'), portale: PORTALE.list().konten.map(k => ({ portal: k.portal, name: k.name, modus: k.modus, aktiv: k.aktiv })) });
  if (p === '/api/ext/inserate' && M === 'GET') {
    const D = Core.docsToD(store), l = (D.expose || []).filter(x => x && x.id).slice(-100).reverse().map(x => { const r = { id: x.id, pt: {} }; EX_KEYS.forEach(k => { if (x[k] != null && x[k] !== '') r[k] = x[k]; }); Object.keys(x.pt || {}).forEach(k => { const s = x.pt[k] || {}; r.pt[k] = { st: s.st || '', pid: s.pid || '', url: s.url || '' }; }); return r; });
    return json(res, 200, { inserate: l });
  }
  if (p === '/api/ext/zuordnung' && M === 'GET') { const z = extZuGet(new URL(req.url, 'http://x').searchParams.get('host')); return json(res, 200, z || { v: 0, map: {} }); }
  if (p === '/api/ext/zuordnung' && M === 'PUT') { const j = await bodyJson(req, 262144); try { return json(res, 200, extZuPut(j.host, j, u.name)); } catch (e) { return fail(res, 400, 'invalid_argument', e.message); } }
  if (p === '/api/ext/vorschlag' && M === 'POST') { const j = await bodyJson(req, 262144); return json(res, 200, await extVorschlag(extHost(j.host), j.felder, j.bisher)); }
  if (p === '/api/ext/status' && M === 'POST') {
    const j = await bodyJson(req, 8192), portal = String(j.portal || ''), st = String(j.st || ''), exid = String(j.exid || '').slice(0, 40);
    if (!Portale.TYPES[portal] || !['online', 'deaktiviert'].includes(st) || !exid) return fail(res, 400, 'invalid_argument', 'Portal, Status oder Exposé fehlt.');
    const D = Core.docsToD(store); if (!(D.expose || []).some(x => x && x.id === exid)) return fail(res, 404, 'not_found', 'Dieses Exposé gibt es auf dem Server nicht mehr.');
    const url = String(j.url || '').slice(0, 300), pid = String(j.pid || '').slice(0, 60);
    inboxAdd([{ id: 'x' + rnd(10), quelle: 'system', typ: 'extstatus', exid, portal, st, pid, url: /^https:\/\//.test(url) ? url : '', wer: u.name, datum: today() }]);
    audit(u.name, 'ext-inserat', Portale.TYPES[portal] + ' ' + st + (pid ? ' ' + pid : '')); scheduleInbox(3000);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/ext/zugang' && M === 'POST') {
    if (!admin) return fail(res, 403, 'permission_denied', 'Zugänge legt nur ein Admin an.');
    const j = await bodyJson(req, 16384), portal = String(j.portal || ''); if (!Portale.TYPES[portal]) return fail(res, 400, 'invalid_argument', 'Unbekanntes Portal.');
    const k = Object.assign({ portal, name: String(j.name || '').slice(0, 80) || (Portale.TYPES[portal] + ' (Erweiterung)'), modus: 'test' }, j.felder || {});
    try { const c = PORTALE.add(k); audit(u.name, 'portal-zugang (erweiterung)', Portale.TYPES[portal] + ' ' + c.name); return json(res, 200, { ok: true, id: c.id, name: c.name }); } catch (e) { return fail(res, 400, 'invalid_argument', e.message); }
  }
  return fail(res, 404, 'not_found', 'Unbekannte Funktion');
}
function bankPage() {
  return page('Bankzugänge – ' + CFG.name, `<h1>Bankzugänge</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a></p>
<p class="mu">Der Server holt die Kontoumsätze selbst ab (alle ${esc(String(CFG.bankEveryHours || 6))} Stunden) und gibt nur neue Buchungen an die Software weiter. Dort werden sie wie ein eingelesener Kontoauszug den Sollstellungen zugeordnet. Überweisungen und Lastschriften reicht der Server nur ein, wenn ein Admin sie in der Software unter Zahlungsverkehr mit seinem Passwort freigibt; bei FinTS und finAPI fragt die Bank zusätzlich die TAN ab.</p>
<p class="mu">Schritt-für-Schritt-Anleitungen für jeden Weg, zum Abhaken und Herunterladen, findest du in der Software unter <b>Finanzen › Mieten &amp; Bank › Bankanbindung</b>.</p>
<div id="bl">Lädt …</div><div id="job"></div>
<h3 style="margin-top:28px">Neuen Bankzugang anlegen</h3>
<label>Art<select id="ty" onchange="form()"><option value="ebics">EBICS – Firmenkunden-Zugang (empfohlen, Vertrag mit der Bank)</option><option value="fints">FinTS – Online-Banking mit PIN und TAN</option><option value="finapi">finAPI – Kontodienst (Vertrag mit finAPI)</option></select></label>
<div id="ff"></div><button onclick="add()">Anlegen</button> <span id="ar" class="w"></span>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
const F={ebics:[['name','Bezeichnung','z. B. Sparkasse – alle Objektkonten'],['url','EBICS-Adresse der Bank','https://…'],['host','Host-ID'],['partner','Kunden-ID (Partner-ID)'],['user','Teilnehmer-ID (User-ID)'],['userName','Name des Teilnehmers (für den Brief)'],['firma','Firma (für das Zertifikat)'],['ver','Version','H005 = EBICS 3.0, H004 = EBICS 2.5','sel:H005,H004']],
 fints:[['name','Bezeichnung'],['blz','Bankleitzahl','8 Ziffern'],['url','FinTS-Adresse (PIN/TAN)','steht auf der Website der Bank, z. B. https://…/fints30'],['user','Anmeldename / Legitimations-ID'],['kunde','Kunden-ID','nur falls abweichend, sonst leer'],['pin','PIN','wird verschlüsselt auf dem Server gespeichert','pw'],['ibans','Nur diese IBANs abrufen','leer = alle Konten; mehrere mit Komma']],
 finapi:[['name','Bezeichnung'],['env','Umgebung','','sel:sandbox,live'],['clientId','Client-ID von finAPI'],['clientSecret','Client-Secret von finAPI','','pw'],['redirect','Rücksprung-Adresse','nur falls finAPI eine verlangt']]};
function form(){$('ff').innerHTML=F[$('ty').value].map(f=>'<label>'+E(f[1])+(f[3]&&f[3].startsWith('sel:')?'<select id="f_'+f[0]+'">'+f[3].slice(4).split(',').map(o=>'<option>'+o+'</option>').join('')+'</select>':'<input id="f_'+f[0]+'"'+(f[3]=='pw'?' type="password" autocomplete="new-password"':'')+' placeholder="'+E(f[2]||'')+'">')+'</label>').join('')}
async function add(){const j={typ:$('ty').value};F[j.typ].forEach(f=>j[f[0]]=$('f_'+f[0]).value);try{await api('POST','/api/bank',j);$('ar').textContent='';form();load()}catch(e){$('ar').textContent=e.message}}
const ST={neu:'Neu – noch nicht verbunden',bereit:'Verbunden – erster Abruf steht aus',brief:'Wartet auf Freischaltung durch die Bank',pruefen:'Bankschlüssel bitte prüfen',formular:'Wartet auf das finAPI-Formular',aktiv:'Aktiv'};
const dt=s=>s?new Date(s).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'–';
const b=(t,f,cl)=>'<button class="s'+(cl?' '+cl:'')+'" onclick="'+f+'">'+t+'</button>';
function card(c){let h='<div style="border:1px solid #e3e6ec;border-radius:10px;padding:14px 16px;margin:12px 0"><b>'+E(c.name)+'</b> <span class="mu">'+E(c.typName)+'</span><br>Status: <b>'+E(ST[c.st]||c.st)+'</b> · letzter Abruf: '+dt(c.lastOk)+(c.lastOk?' ('+c.neu+' neu)':'');
 if(c.need)h+='<p class="w">'+E(c.need)+'</p>';if(c.err)h+='<p class="w">Fehler: '+E(c.err)+'</p>';h+='<p>';const q="'"+c.id+"'";
 if(c.typ=='fints'){if(c.st=='neu'||!c.methods)h+=b('Mit der Bank verbinden','act('+q+',\\'verbinden\\')');
  else{h+='TAN-Verfahren: <select id="sf_'+c.id+'">'+c.methods.map(m=>'<option value="'+E(m.sf)+'"'+(m.sf==c.sf?' selected':'')+'>'+E(m.name)+(m.decoupled?' (Freigabe in der App)':'')+'</option>').join('')+'</select> TAN-Medium: <input id="md_'+c.id+'" value="'+E(c.medium||'')+'" style="width:160px" placeholder="nur falls verlangt"> '+b('Speichern','act('+q+',\\'verfahren\\',{sf:$(\\'sf_'+c.id+'\\').value,medium:$(\\'md_'+c.id+'\\').value})')+'<br>';
   h+=b('Jetzt abrufen','go('+q+')');}
  h+=b('PIN ändern','pin('+q+')');}
 if(c.typ=='ebics'){if(c.st=='neu')h+=b('Schlüssel erzeugen und an die Bank senden','act('+q+',\\'senden\\')');
  if(c.iniOk)h+='<a href="/bank/brief/'+c.id+'" target="_blank">Initialisierungsbrief öffnen</a> ';
  if(c.st=='brief')h+='<br><span class="mu">Brief ausdrucken, unterschreiben, an die Bank schicken. Sobald die Bank den Zugang freigeschaltet hat:</span><br>'+b('Bankschlüssel holen','act('+q+',\\'bankschluessel\\')');
  if(c.st=='pruefen')h+='<br>Bitte mit den Angaben der Bank vergleichen (Brief oder Online-Banking):<br>Authentifikation X002: <code>'+E(c.bankXhex)+'</code><br>Verschlüsselung E002: <code>'+E(c.bankEhex)+'</code><br>'+b('Stimmt überein – freischalten','act('+q+',\\'bestaetigen\\')')+b('Neu holen','act('+q+',\\'bankschluessel\\')');
  if(c.st=='aktiv')h+=b('Jetzt abrufen','go('+q+')')+'<br><label style="font-weight:400;display:inline"><input type="checkbox" style="width:auto"'+(c.veu?' checked':'')+' onchange="upd('+q+',{veu:this.checked})"> Zahlungen zusätzlich in der VEU der Bank freigeben (verteilte Unterschrift)</label><br>';
  if(c.iniOk)h+=b('Neue Schlüssel (alles neu einrichten)','if(confirm(\\'Die bisherigen Schlüssel werden gelöscht. Danach ist ein neuer Initialisierungsbrief nötig.\\'))act('+q+',\\'neu\\',{sicher:1})');}
 if(c.typ=='finapi'){if(c.st!='aktiv')h+=b('Konto verbinden','fa('+q+',\\'verbinden\\')');
  if(c.formUrl)h+='<a href="'+E(c.formUrl)+'" target="_blank">Formular öffnen</a> '+b('Fertig – Status prüfen','act('+q+',\\'formstatus\\')');
  if(c.st=='aktiv')h+=b('Jetzt abrufen','go('+q+')')+b('Zugang erneuern','fa('+q+',\\'erneuern\\')');}
 if(c.paid&&c.paid.length)h+='</p><p class="mu">Zuletzt eingereicht: '+c.paid.map(x=>dt(x.at)+' '+E(x.art)+' '+x.n+' Posten '+Number(x.sum).toFixed(2).replace('.',',')+' € von '+E(x.own)+(x.ref?' (Nr. '+E(x.ref)+')':'')).join(' · ');h+='</p><label style="font-weight:400;display:inline"><input type="checkbox" style="width:auto"'+(c.auto?' checked':'')+' onchange="upd('+q+',{auto:this.checked})"> automatisch abrufen</label> '+b('Löschen','del('+q+')')+'</div>';return h}
async function load(){const r=await api('GET','/api/bank');$('bl').innerHTML=(r.product?'':'<p class="w">Für FinTS fehlt noch die Produkt-Registrierungsnummer (<code>fintsProduct</code> in config.json), siehe LIESMICH. EBICS und finAPI gehen ohne.</p>')+(r.conns.length?r.conns.map(card).join(''):'<p>Noch kein Bankzugang angelegt.</p>')}
async function act(id,a,j){try{const r=await api('POST','/api/bank/'+id+'/'+a,j||{});if(r.url)window.open(r.url,'_blank');load()}catch(e){alert(e.message);load()}}
const fa=(id,a)=>act(id,a);
async function upd(id,j){try{await api('PATCH','/api/bank/'+id,j);load()}catch(e){alert(e.message)}}
async function del(id){if(!confirm('Bankzugang löschen? Bereits übernommene Buchungen bleiben erhalten.'))return;await api('DELETE','/api/bank/'+id);load()}
async function pin(id){const p=prompt('Neue PIN');if(p)upd(id,{pin:p})}
let JT=null;
async function go(id){try{const r=await api('POST','/api/bank/'+id+'/abruf');poll(r.job)}catch(e){alert(e.message)}}
async function poll(jid){clearTimeout(JT);let r;try{r=await api('GET','/api/bank/job/'+jid)}catch(e){$('job').innerHTML='';return}
 let h='<div style="border:2px solid #2f5bd3;border-radius:10px;padding:14px 16px;margin:12px 0">';
 if(r.state=='läuft')h+='Verbindung zur Bank läuft …';
 if(r.state=='app')h+='<b>Bitte jetzt in der Banking-App freigeben.</b>'+(r.ch&&r.ch.challenge?'<br>'+E(r.ch.challenge):'')+'<br>'+b('Abbrechen','stop(\\''+jid+'\\')');
 if(r.state=='tan')h+='<b>TAN eingeben</b><br>'+E(r.ch&&r.ch.challenge||'')+(r.ch&&r.ch.img?'<br><img src="'+E(r.ch.img)+'" style="max-width:240px">':'')+'<label>TAN<input id="tan" autocomplete="one-time-code"></label><button onclick="tan(\\''+jid+'\\')">Senden</button> '+b('Abbrechen','stop(\\''+jid+'\\')');
 if(r.state=='fertig')h+='<span class="ok">✓ '+E(r.msg)+'</span>';
 if(r.state=='fehler')h+='<span class="w">'+E(r.msg)+'</span>';
 $('job').innerHTML=h+'</div>';if(r.state=='fertig'||r.state=='fehler'){load();return}
 if(r.state!='tan')JT=setTimeout(()=>poll(jid),2000)}
async function tan(jid){try{await api('POST','/api/bank/job/'+jid+'/tan',{tan:$('tan').value});poll(jid)}catch(e){alert(e.message)}}
async function stop(jid){await api('POST','/api/bank/job/'+jid+'/abbrechen').catch(()=>{});poll(jid)}
form();load();
</script>`);
}
function portalePage() {
  return page('Immobilienportale – ' + CFG.name, `<h1>Immobilienportale</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/benutzer">Benutzer und Server</a> · <a href="/bank">Bankzugänge</a></p>
<p class="mu">Mit einem Zugang je Portal überträgt die Software Inserate mit einem Klick (Vermietung › Portale, am Exposé „Überall veröffentlichen“ und „Überall deaktivieren“). Die Zugangsdaten liegen verschlüsselt auf dem Server, nicht in der Datenbank der Software. Ein Zugang im <b>Testmodus</b> überträgt nichts und meldet ein erfundenes Inserat zurück – so lässt sich der Ablauf ohne Vertrag üben. Für den Livebetrieb braucht die Verwaltung ihren eigenen Vertrag mit dem Portal: ImmoScout24 (Import/Export-API: Consumer Key und Secret aus dem Entwicklerportal, danach einmalige Freigabe hier), Immowelt (OpenImmo-Import per FTP, Zugangsdaten vom Portal) und Kleinanzeigen (OpenImmo per FTP, nur mit gewerblichem Anzeigenpaket; der ältere REST-Weg mit Partnerzugang bleibt als Übertragungsweg „api“). Veröffentlichen dürfen nur Admins und Mitarbeiter mit dem Recht „Inserate veröffentlichen“ (Firma › Mitarbeiter); jede Übertragung fragt die Kosten ab. Vor dem ersten Live-Einsatz mit einem Testinserat prüfen.</p>
<div id="pl">Lädt …</div>
<h3 style="margin-top:28px">Neuen Zugang anlegen</h3>
<label>Portal<select id="ty" onchange="form()"><option value="is24">ImmoScout24 – Import/Export-API</option><option value="iw">Immowelt – OpenImmo per FTP</option><option value="ka">Kleinanzeigen – OpenImmo per FTP (Paketkunden) oder ältere REST-Schnittstelle</option></select></label>
<div id="ff"></div><button onclick="add()">Anlegen</button> <span id="ar" class="w"></span>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
const F={is24:[['name','Bezeichnung','z. B. ImmoScout24 Musterverwaltung'],['anbieternr','Kundennummer bei ImmoScout24','optional'],['consumerKey','Consumer Key','aus dem ImmoScout24-Entwicklerportal','pw'],['consumerSecret','Consumer Secret','','pw'],['sandbox','Sandbox (Testsystem von ImmoScout24)','','sel:nein,ja']],
 iw:[['name','Bezeichnung'],['anbieternr','Anbieternummer (OpenImmo)','vom Portal'],['host','FTP-Host','z. B. import.immowelt.de'],['port','Port','21'],['user','Benutzer'],['pass','Passwort','wird verschlüsselt gespeichert','pw'],['pfad','Ordner auf dem FTP','leer = Hauptordner'],['tlsmode','Verschlüsselung (FTPS)','','sel:aus,explizit']],
 ka:[['name','Bezeichnung'],['weg','Übertragungsweg','openimmo = OpenImmo-Datei per FTP (Paketkunden, Standard); api = älterer REST-Weg mit Partnerzugang','sel:openimmo,api'],['anbieternr','Anbieternummer (OpenImmo)','vom Portal, kommt mit dem Paket'],['host','FTP-Host','vom Portal'],['port','Port','21'],['user','FTP-Benutzer (bei api: E-Mail des Kontos)'],['pass','Passwort','wird verschlüsselt gespeichert','pw'],['pfad','Ordner auf dem FTP','leer = Hauptordner'],['tlsmode','Verschlüsselung (FTPS)','','sel:aus,explizit'],['partnerUser','Partner-Benutzer (nur api)','','pw'],['partnerPass','Partner-Passwort (nur api)','','pw']]};
const MOD=[['modus','Modus','test = nichts wird übertragen','sel:test,live']];
function form(){const t=$('ty').value;$('ff').innerHTML=F[t].concat(MOD).map(f=>'<label>'+E(f[1])+(f[2]?' <span class="mu">– '+E(f[2])+'</span>':'')+'</label>'+(f[3]&&f[3].startsWith('sel:')?'<select id="f_'+f[0]+'">'+f[3].slice(4).split(',').map(o=>'<option>'+o+'</option>').join('')+'</select>':'<input id="f_'+f[0]+'" type="'+(f[3]=='pw'?'password':'text')+'" autocomplete="off">')).join('')}
async function add(){const t=$('ty').value,j={portal:t};F[t].concat(MOD).forEach(f=>j[f[0]]=$('f_'+f[0]).value);if(j.sandbox!=null)j.sandbox=j.sandbox=='ja';try{await api('POST','/api/portale',j);$('ar').textContent='';form();load()}catch(e){$('ar').textContent=e.message}}
function card(c){const q="'"+c.id+"'",st=c.portal=='is24'?(c.hasToken?'<span class="ok">freigegeben</span>':'<span class="w">noch nicht freigegeben</span>'):(c.hasSec?'<span class="ok">Zugangsdaten hinterlegt</span>':'<span class="w">Zugangsdaten fehlen</span>');
 return '<div style="border:1px solid #e3e6ec;border-radius:10px;padding:14px 16px;margin:12px 0"><b>'+E(c.portalName)+'</b> – '+E(c.name)+' <span class="mu">('+(c.modus=='test'?'Testmodus':'Live')+(c.aktiv?'':', ausgeschaltet')+')</span><br>'+st+(c.last?' · zuletzt '+E(c.last.slice(0,16).replace('T',' ')):'')+(c.err?'<br><span class="w">Letzter Fehler: '+E(c.err)+'</span>':'')+
 '<p><button onclick="pruef('+q+')">Verbindung prüfen</button> <button onclick="modus('+q+',\\''+(c.modus=='test'?'live':'test')+'\\')">'+(c.modus=='test'?'Auf Live schalten':'Auf Test schalten')+'</button> <button onclick="aktiv('+q+','+(c.aktiv?'false':'true')+')">'+(c.aktiv?'Ausschalten':'Einschalten')+'</button>'+(c.portal=='is24'?' <button onclick="is24a('+q+')">Freigabe starten</button> <input id="v_'+c.id+'" placeholder="Code von ImmoScout24" style="width:200px;display:inline-block"> <button onclick="is24b('+q+')">Freigabe abschließen</button>':'')+' <button onclick="del('+q+')">Löschen</button></p><p id="m_'+c.id+'" class="mu"></p></div>'}
async function load(){try{const r=await api('GET','/api/portale');$('pl').innerHTML=(r.konten.length?r.konten.map(card).join(''):'<p>Noch kein Portalzugang angelegt.</p>')+(r.log.length?'<h3>Letzte Übertragungen</h3><table style="width:100%;border-collapse:collapse;font-size:14px"><tr><th align="left">Zeit</th><th align="left">Wer</th><th align="left">Exposé</th><th align="left">Portal</th><th align="left">Aktion</th><th align="left">Meldung</th></tr>'+r.log.slice(0,20).map(l=>'<tr><td>'+E(l.at.slice(0,16).replace('T',' '))+'</td><td>'+E(l.who)+'</td><td>'+E(l.titel||l.exid)+'</td><td>'+E(l.portal)+'</td><td>'+E(l.aktion)+(l.test?' (Test)':'')+'</td><td>'+(l.ok?E(l.msg):'<span class="w">'+E(l.msg)+'</span>')+'</td></tr>').join('')+'</table>':'')}catch(e){$('pl').textContent=e.message}}
const say=(id,t)=>{$('m_'+id).textContent=t};
async function pruef(id){say(id,'prüfe …');try{const r=await api('POST','/api/portale/'+id+'/pruefen');say(id,(r.ok?'✓ ':'✗ ')+r.msg)}catch(e){say(id,e.message)}}
async function modus(id,m){try{await api('PATCH','/api/portale/'+id,{modus:m});load()}catch(e){say(id,e.message)}}
async function aktiv(id,a){try{await api('PATCH','/api/portale/'+id,{aktiv:a});load()}catch(e){say(id,e.message)}}
async function del(id){if(!confirm('Zugang löschen?'))return;try{await api('DELETE','/api/portale/'+id);load()}catch(e){say(id,e.message)}}
async function is24a(id){try{const r=await api('POST','/api/portale/'+id+'/is24start');if(r.test){say(id,'Testmodus: Freigabe simuliert.');load();return}window.open(r.url,'_blank');say(id,'Bei ImmoScout24 anmelden, den Zugriff erlauben, den angezeigten Code hier eintragen und „Freigabe abschließen“ klicken.')}catch(e){say(id,e.message)}}
async function is24b(id){try{await api('POST','/api/portale/'+id+'/is24finish',{verifier:$('v_'+id).value.trim()});say(id,'Freigegeben.');load()}catch(e){say(id,e.message)}}
form();load();
</script>`);
}

/* ---- Fotos, Videos und Sicherungen an einen zweiten Ort kopieren ---- */
/* Zweitkopie (Abschnitt 28): hochgeladene Dateien, Sicherungen und Änderungsprotokoll in den zweiten Ordner "filesBackupDir";
   mit "backupKey" in config.json verschlüsselt (AES-256-GCM, je Datei <name>.enc). Nur neue und veränderte Dateien werden kopiert. */
const BACKUP_KEY = () => { try { return Sicherung.schluessel(CFG.backupKey); } catch (e) { return null; } };
let ZWEITKOPIE_LAEUFT = null;
function filesBackup() {
  if (!CFG.filesBackupDir) return Promise.resolve(null);
  if (ZWEITKOPIE_LAEUFT) return ZWEITKOPIE_LAEUFT;
  ZWEITKOPIE_LAEUFT = (async () => {
    const dst = path.resolve(DIR, CFG.filesBackupDir), key = BACKUP_KEY(), t0 = Date.now(), z = { zeit: new Date().toISOString(), ziel: dst, verschluesselt: !!key, ok: false, dateien: 0, fehler: '' };
    try {
      if (CFG.backupKey && !key) throw new Error('"backupKey" in config.json ist unbrauchbar');
      const r = await Sicherung.zweitkopie({ quellen: [[P.files, 'files'], [P.backups, 'backups'], [PROT.dir, 'protokoll']], ziel: dst, key, log });
      Object.assign(z, { ok: !r.fehler.length, dateien: r.n, bytes: r.bytes, dauer: Math.round((Date.now() - t0) / 1000) + ' s', fehler: r.fehler.length ? r.fehler.length + ' Datei(en) nicht kopiert, zuerst: ' + r.fehler[0] : '' });
      if (r.n) log('Zweitkopie: ' + r.n + ' Dateien nach ' + dst + (key ? ' (verschlüsselt)' : ''));
      if (r.fehler.length) { log('Zweitkopie fehlgeschlagen: ' + z.fehler); audit('Server', 'zweitkopie fehlgeschlagen', z.fehler); }
      else if (r.n) audit('Server', 'zweitkopie', r.n + ' Dateien (' + Math.round(r.bytes / 1048576) + ' MB) nach ' + dst + (key ? ', verschlüsselt' : ', unverschlüsselt'));
    } catch (e) {
      Object.assign(z, { ok: false, fehler: e.message }); log('Zweitkopie fehlgeschlagen: ' + e.message); audit('Server', 'zweitkopie fehlgeschlagen', e.message);
    } finally { ZWEITKOPIE_LAEUFT = null; }
    const st = readJson(P.status, {}); st.zweitkopie = z; writeJson(P.status, st);
    return z;
  })();
  return ZWEITKOPIE_LAEUFT;
}

/* ---------------- Mieter- und Eigentümerportal ---------------- */
function portalPage(u) {
  return page('Portal – ' + CFG.name, `<h1 id="t">${esc(CFG.name)}</h1><p class="mu">Angemeldet als ${esc(u.name)} · <a href="/logout">Abmelden</a></p><div id="c">Lädt …</div>
<h3 style="margin-top:28px">Schaden oder Anliegen melden</h3>
<label>Worum geht es?<select id="mb"><option>Schaden / Reparatur</option><option>Frage</option><option>Lärm / Hausordnung</option><option>Sonstiges</option></select></label>
<label>Wo? (z. B. Bad, Treppenhaus)<input id="mo2" maxlength="120"></label><label>Beschreibung<textarea id="mt" rows="5" style="font:inherit;width:100%;box-sizing:border-box;padding:8px;border:1px solid #c9ced8;border-radius:7px"></textarea></label>
<label>Fotos oder Video (optional)<input id="mf" type="file" accept="image/*,video/*" multiple></label><button onclick="send()">Absenden</button> <span id="mr"></span>
<h3 style="margin-top:28px">Passwort ändern</h3><label>Bisheriges Passwort<input id="o" type="password"></label><label>Neues Passwort (mindestens 10 Zeichen)<input id="n" type="password"></label><button onclick="pw()">Ändern</button> <span id="pr"></span>
<script>
const $=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),H={'Content-Type':'application/json','X-HV':'1'};
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});if(r.status==401){location.href='/login';throw new Error('Bitte neu anmelden')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
const nf=v=>v==null||v===''?'–':String(v).replace('.',','),mn=m=>{try{return new Date(m+'-15').toLocaleDateString('de-DE',{month:'long',year:'numeric'})}catch(e){return m}},dd=d=>d?String(d).slice(8,10)+'.'+String(d).slice(5,7)+'.'+String(d).slice(0,4):'';
async function load(){const d=await api('GET','/api/portal/daten');$('t').textContent=d.obj+(d.einh?' · '+d.einh:'');let h='';
 if(d.stamm.length)h+='<p>'+d.stamm.map(s=>'<span class="mu">'+E(s[0])+':</span> '+E(s[1])).join('<br>')+'</p>';
 h+='<p class="mu">Ihre Hausverwaltung: '+E(d.verwaltung.name)+(d.verwaltung.mail?' · <a href="mailto:'+E(d.verwaltung.mail)+'">'+E(d.verwaltung.mail)+'</a>':'')+(d.verwaltung.tel?' · '+E(d.verwaltung.tel):'')+'</p>';
 h+='<h3>Meine Anliegen</h3>'+(d.anliegen.length?'<table>'+d.anliegen.map(a=>'<tr><td>'+E(dd(a.datum))+'</td><td>'+E(a.titel)+'</td><td><b>'+E(a.st=='Offen'?'eingegangen':a.st=='In Arbeit'?'in Bearbeitung':a.st=='Erledigt'?'erledigt':a.st)+'</b></td></tr>').join('')+'</table>':'<p class="mu">Keine Anliegen.</p>');
 if(d.verbrauch.length){const l=d.verbrauch.slice().reverse(),mx=Math.max(1,...l.map(v=>+v.heiz||0));h+='<h3>Mein Verbrauch</h3><table><tr><th>Monat</th><th>Heizung (kWh)</th><th></th><th>Warmwasser (m³)</th><th>Kaltwasser (m³)</th></tr>'+l.map(v=>'<tr><td>'+E(mn(v.monat))+'</td><td>'+nf(v.heiz)+'</td><td style="width:30%"><div style="background:#2f5bd3;height:8px;border-radius:4px;width:'+Math.round((+v.heiz||0)/mx*100)+'%"></div></td><td>'+nf(v.ww)+'</td><td>'+nf(v.kw)+'</td></tr>').join('')+'</table>'}
 if(d.versammlungen&&d.versammlungen.length){h+='<h3>Eigentümerversammlung</h3>'+d.versammlungen.map(v=>'<div style="border:1px solid #eceff3;border-radius:8px;padding:8px 12px;margin:6px 0"><b>'+E(dd(v.datum))+(v.zeit?', '+E(v.zeit)+' Uhr':'')+'</b> <span class="mu">'+E(v.form=='Online'?'virtuelle Versammlung':'hybride Versammlung – vor Ort: '+(v.ort||'siehe Einladung'))+'</span>'+(v.tops.length?'<br><span class="mu">Tagesordnung:</span><ol style="margin:4px 0 4px 20px">'+v.tops.map(t=>'<li>'+E(t)+'</li>').join('')+'</ol>':'')+(v.link?'<a class="s" href="'+E(v.link)+'" target="_blank" rel="noopener">Zur Videokonferenz</a> ':'<span class="mu">Der Zugangslink folgt mit der Einladung. </span>')+(v.hin?'<span class="mu">'+E(v.hin)+'</span>':'')+'<br>'+(v.meine?'<span class="ok">Ihre Rückmeldung: '+(v.meine=='ja'?'Ich nehme online teil':'Ich nehme nicht online teil')+'</span><br>':'')+'<button class="s" onclick="teil(\\''+E(v.id)+'\\',\\'ja\\')">Ich nehme online teil</button><button class="s" onclick="teil(\\''+E(v.id)+'\\',\\'nein\\')">Nicht online</button> <span id="tr_'+E(v.id)+'"></span><br><span class="mu">Abstimmungen während der Versammlung erscheinen unten unter „Abstimmungen“ – Seite neu laden.</span></div>').join('')}
 if(d.abstimmungen&&d.abstimmungen.length){h+='<h3>Abstimmungen</h3>'+d.abstimmungen.map(a=>'<div style="border:1px solid #eceff3;border-radius:8px;padding:8px 12px;margin:6px 0"><b>'+E(a.titel)+'</b> <span class="mu">'+E(a.art)+' · bis '+E(dd(a.bis))+'</span>'+(a.text?'<br>'+E(a.text).replace(/\\n/g,'<br>'):'')+'<br>'+(a.meine?'<span class="ok">Ihre Stimme: '+E({ja:'Ja',nein:'Nein',enth:'Enthaltung'}[a.meine]||a.meine)+'</span> <span class="mu">(bis zum Ende änderbar)</span><br>':'')+'<button class="s" onclick="vote(\\''+E(a.id)+'\\',\\'ja\\')">Ja</button><button class="s" onclick="vote(\\''+E(a.id)+'\\',\\'nein\\')">Nein</button><button class="s" onclick="vote(\\''+E(a.id)+'\\',\\'enth\\')">Enthaltung</button> <span id="vr_'+E(a.id)+'"></span></div>').join('')}
 if(d.zaehler&&d.zaehler.length){h+='<h3>Zählerstand melden</h3><p class="mu">Bitte den aktuellen Stand ohne Nachkommastellen eingeben, gern mit Foto. Die Verwaltung prüft den Wert.</p><table><tr><th>Zähler</th><th>letzter Stand</th><th>neuer Stand</th><th></th></tr>'+d.zaehler.map((z,i)=>'<tr><td>'+E(z.nr)+(z.art?'<br><span class="mu">'+E(z.art)+(z.standort?' · '+E(z.standort):'')+'</span>':'')+'</td><td>'+E(z.stand)+'<br><span class="mu">'+E(dd(z.datum))+'</span></td><td><input id="zs_'+i+'" inputmode="decimal" style="width:110px"></td><td><input id="zf_'+i+'" type="file" accept="image/*" capture="environment" style="width:150px"><button class="s" onclick="zs('+i+',\\''+E(z.nr)+'\\')">Senden</button><span id="zr_'+i+'"></span></td></tr>').join('')+'</table>'}
 h+='<h3>Schwarzes Brett</h3>'+(d.brett.map(b=>'<div style="border:1px solid #eceff3;border-radius:8px;padding:8px 12px;margin:6px 0"><b>'+(b.pin?'📌 ':'')+E(b.titel)+'</b><br>'+E(b.text).replace(/\\n/g,'<br>')+'<br><span class="mu">'+E(dd(b.datum))+'</span></div>').join('')||'<p class="mu">Keine Aushänge.</p>');
 h+='<h3>Unterlagen</h3>'+(d.unterlagen.map(u=>'<div>'+E(u.kat)+': '+(u.url?'<a href="'+E(u.url)+'" target="_blank" rel="noopener">'+E(u.titel)+'</a>':E(u.titel))+'</div>').join('')||'<p class="mu">Keine Unterlagen freigegeben.</p>');
 $('c').innerHTML=h}
function up(f){return new Promise((res,rej)=>{const x=new XMLHttpRequest();x.open('POST','/api/portal/files');x.setRequestHeader('X-HV','1');x.setRequestHeader('X-Filename',encodeURIComponent(f.name));x.setRequestHeader('Content-Type',f.type||'application/octet-stream');x.upload.onprogress=e=>{if(e.lengthComputable)$('mr').textContent=f.name+': '+Math.round(e.loaded/e.total*100)+' %'};x.onload=()=>{let j={};try{j=JSON.parse(x.responseText)}catch(e){}x.status<300?res(j.id):rej(new Error((j.error&&j.error.message)||x.status))};x.onerror=()=>rej(new Error('Keine Verbindung'));x.send(f)})}
async function send(){const t=$('mt').value.trim();if(!t){$('mr').textContent='Bitte beschreiben Sie Ihr Anliegen.';return}try{const ids=[];for(const f of $('mf').files)ids.push(await up(f));await api('POST','/api/portal/meldung',{betr:$('mb').value,ort:$('mo2').value,text:t,fotos:ids});$('mr').textContent='✓ Danke, Ihre Meldung ist eingegangen.';$('mt').value=$('mo2').value='';$('mf').value='';setTimeout(load,15000)}catch(e){$('mr').textContent=e.message}}
async function pw(){try{await api('POST','/api/password',{old:$('o').value,pw:$('n').value});$('pr').textContent='✓ geändert';$('o').value=$('n').value=''}catch(e){$('pr').textContent=e.message}}
async function zs(i,nr){const v=$('zs_'+i).value.trim().replace(',','.'),r=$('zr_'+i);if(!/^\\d+(\\.\\d+)?$/.test(v)){r.textContent='Bitte eine Zahl eingeben.';return}try{let foto='';const f=$('zf_'+i).files[0];if(f){r.textContent='Foto lädt …';foto=await up(f)}await api('POST','/api/portal/zaehler',{nr,stand:v,foto});r.textContent='✓ gemeldet';$('zs_'+i).value='';$('zf_'+i).value=''}catch(e){r.textContent=e.message}}
async function vote(aid,v){const r=$('vr_'+aid);try{await api('POST','/api/portal/stimme',{aid,v});r.textContent='✓ Stimme übermittelt';setTimeout(load,6000)}catch(e){r.textContent=e.message}}
async function teil(eid,v){const r=$('tr_'+eid);try{await api('POST','/api/portal/teilnahme',{eid,v});r.textContent='✓ Rückmeldung übermittelt';setTimeout(load,6000)}catch(e){r.textContent=e.message}}
load().catch(e=>{$('c').innerHTML='<p class="w">'+E(e.message)+'</p>'});
</script>`);
}
const PMELD = new Map(); // Meldungen pro Tag begrenzen

/* ---------------- Nächtliche Prüfung und Sicherung ---------------- */
let RUNNING = false;
function hostGlobals() {
  const g = globalThis;
  return {
    URL: g.URL, URLSearchParams: g.URLSearchParams, TextEncoder: g.TextEncoder, TextDecoder: g.TextDecoder, Blob: g.Blob, atob: g.atob, btoa: g.btoa,
    crypto: g.crypto, structuredClone: g.structuredClone, queueMicrotask: g.queueMicrotask, performance: g.performance, AbortController: g.AbortController,
    fetch: undefined
  };
}
/* Die App ohne Bildschirm ausführen; Läufe kommen nacheinander dran */
let CHAIN = Promise.resolve();
function runApp(opt) {
  const job = CHAIN.then(async () => {
    RUNNING = true;
    try {
      return await Core.runHeadless(Object.assign({
        html: appHtml(), store, host: CFG.publicUrl || 'http://localhost', timeoutMs: 120000, hostGlobals: hostGlobals(), hv: { module: modulLizenz() },
        evalFn: (code, sb) => { const ctx = vm.createContext(sb, { name: 'Hausverwaltung (Server)' }); return vm.runInContext(code, ctx, { filename: 'index.html' }); },
        mcp: mcpCall, log: m => log('[App] ' + m)
      }, opt || {}));
    } finally { RUNNING = false; }
  });
  CHAIN = job.catch(() => {});
  return job;
}
let NIGHT = null;
/* Tagesmail je Person (Reiter Fristen): die App stellt die Mails im Kopflos-Betrieb zusammen, der Server versendet sie über den eingerichteten Mailweg.
   Ohne Mailversand werden die Mails nur gezählt und nicht als gesendet vermerkt, damit sie nachgeholt werden, sobald Mail eingerichtet ist. */
async function tagesmails(l, mailOn) {
  if (!Array.isArray(l) || !l.length) return 0;
  if (!mailOn) { log('Tagesmail: ' + l.length + ' Mail(s) warten – kein Mailversand eingerichtet (config.json › mail).'); return 0; }
  let n = 0;
  for (const x of l) {
    if (!x || !addrOk(String(x.to || ''))) continue;
    try { await mcpCall('Gmail', 'send_message', { to: [x.to], subject: x.subject, body: x.body }, 'Server'); n++; } catch (e) { log('Tagesmail an ' + x.to + ': ' + (e && e.message)); }
  }
  if (n) log('Tagesmail: ' + n + ' von ' + l.length + ' Mail(s) versendet.');
  return n;
}
async function nightlyCheck(trigger) {
  if (NIGHT) return NIGHT;
  NIGHT = (async () => {
    const t0 = Date.now(); let r;
    try {
      const items = inboxTake();
      const mailOn = CFG.mail && (CFG.mail.type === 'smtp' || CFG.mail.type === 'graph');
      r = await runApp({ tasks: (items.length ? [{ fn: 'eingang', arg: items }] : []).concat([{ fn: 'vsTonNacht', arg: 0 }], modulAktiv('fristen') ? [{ fn: 'fzMailAlle', arg: mailOn ? 1 : 0 }] : [], modulAktiv('ablage') ? [{ fn: 'oaNacht', arg: 0 }] : [], modulAktiv('zeit') ? [{ fn: 'ztNacht', arg: 0 }] : []) });
      inboxDone(items, r.tasks && r.tasks.eingang);
      try { r.tagesmails = await tagesmails(r.tasks && r.tasks.fzMailAlle, mailOn); } catch (e) { log('Tagesmail: ' + e.message); }
      try { bwFilesTidy(); } catch (e) { log('Bewerber-Dateien: ' + e.message); }
      if (r.tasks && r.tasks.oaNacht) r.ablage = r.tasks.oaNacht; // Löschliste der Objektablage (Abschnitt 30)
      if (r.tasks && r.tasks.ztNacht) r.zeit = r.tasks.ztNacht; // Zeiterfassung: Vortag geprüft, vergessene Stempeluhren (Abschnitt 31)
      r.bausteine = Object.keys(MODULE).filter(modulAktiv); // Bausteine (Abschnitt 33): nur deren Aufgaben liefen; die Löschung alter Tonaufnahmen läuft immer
      try { const tn = TON ? TON.aufraeumen(r.tasks && r.tasks.vsTonNacht) : null; if (tn) r.ton = { geloescht: tn.geloescht.length, verwaist: tn.verwaist.length, behalten: tn.behalten }; } catch (e) { log('Tonaufnahmen: ' + e.message); }
    } catch (e) { r = { ok: false, fehler: e.message }; }
    r.at = new Date().toISOString().replace('T', ' ').slice(0, 16); r.dauer = Math.round((Date.now() - t0) / 1000) + ' s'; r.anlass = trigger;
    const st = readJson(P.status, {}); st.last = r; if (trigger === 'nacht') st.nightDate = today(); writeJson(P.status, st);
    ICSC.t = 0;
    log('Prüfung (' + trigger + '): ' + (r.ok ? r.neu + ' neue Fristen, ' + r.fristenOffen + ' offen' : 'Fehler: ' + r.fehler));
    if (trigger === 'nacht' && r.ok && r.neu > 0) pushStaff({ title: 'Nächtliche Prüfung', body: r.neu + ' neue Fristen oder Vorgänge, ' + r.fristenOffen + ' offen. Tickets › Heute.', url: '/', tag: 'nacht' }).catch(() => {});
    delete r.tasks;
    const pk = protokollPruefen(trigger); r.protokoll = { ok: pk.ok, eintraege: pk.eintraege, befunde: (pk.fehler || []).length };
    try { const df = await dateienPruefen(trigger); r.dateien = { ok: df.ok, dateien: df.dateien, geprueft: df.geprueft, gesperrt: df.gesperrt, befunde: df.befunde }; } catch (e) { log('Dateiprüfung: ' + e.message); } // Belegdateien (Abschnitt 34)
    audit('Server', 'prüfung', JSON.stringify(r));
    return r;
  })();
  try { return await NIGHT; } finally { NIGHT = null; }
}
/* Sicherung (Abschnitt 28): alle Dokumente, Ereignisse und die Einstellungsdateien des Datenordners (users.json, secret.json, bank.json, …,
   nicht sessions.json und status.json) als eine gzip-Datei; Ergebnis in status.json und im Änderungsprotokoll. */
const SICHERUNG_DATEIEN = () => fs.readdirSync(DATA).filter(f => /^[\w.-]+\.json$/.test(f) && !/^(sessions|status)\.json$/.test(f)).sort();
function sicherungInhalt(extra) {
  const all = {}; for (const [p, b] of store.docs) all[p] = b;
  const dateien = {}; for (const f of SICHERUNG_DATEIEN()) { try { dateien[f] = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch (e) { /* nicht lesbar, bleibt draußen */ } }
  return { inhalt: zlib.gzipSync(JSON.stringify(Object.assign({ v: 2, at: new Date().toISOString(), name: CFG.name || '', version: VERSION, docs: all, events: loadEvents(), dateien }, extra || {}))), dokumente: store.docs.size, dateien: Object.keys(dateien).length };
}
function backup() {
  const t0 = Date.now(), name = 'sicherung-' + today() + '.json.gz';
  try {
    const s = sicherungInhalt();
    writeAtomic(path.join(P.backups, name), s.inhalt);
    const l = fs.readdirSync(P.backups).filter(f => /^sicherung-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort();
    l.slice(0, Math.max(0, l.length - (+CFG.backupsKeep || 30))).forEach(f => { try { fs.unlinkSync(path.join(P.backups, f)); } catch (e) { /* weiter */ } });
    const r = { name, zeit: new Date().toISOString(), bytes: s.inhalt.length, dauer: Math.round((Date.now() - t0) / 1000) + ' s', dokumente: s.dokumente, dateien: s.dateien, ok: true, fehler: '' };
    const st = readJson(P.status, {}); st.backup = name; st.sicherung = r; writeJson(P.status, st);
    log('Sicherung geschrieben: ' + name);
    audit('Server', 'sicherung', name + ': ' + r.dokumente + ' Dokumente, ' + r.dateien + ' Einstellungsdateien, ' + Math.round(r.bytes / 1024) + ' KB');
    return r;
  } catch (e) {
    const st = readJson(P.status, {}); st.sicherung = { name, zeit: new Date().toISOString(), ok: false, fehler: e.message }; writeJson(P.status, st);
    audit('Server', 'sicherung fehlgeschlagen', e.message);
    throw e;
  }
}
/* Überwachung (Abschnitt 28): Sicherungsalter, Zweitkopie, freier Platz, Nachtprüfung, Protokoll, liegengebliebene Vorgänge.
   Läuft kurz nach dem Start, stündlich und nach dem Nachtlauf; neue Warnungen stehen im Änderungsprotokoll und als Hinweis im Eingang. */
function ueberwachung() {
  return Sicherung.ueberwachung({ status: readJson(P.status, {}), backupsDir: P.backups, dataDir: DATA, zweitDir: CFG.filesBackupDir ? path.resolve(DIR, CFG.filesBackupDir) : '', key: CFG.backupKey ? 'gesetzt' : '', dokumente: store.docs.size, behalten: +CFG.backupsKeep || 30, schwellen: CFG.ueberwachung || {} });
}
function statusUeberwachung(admin) {
  try { const w = ueberwachung(); if (!admin) { w.zweitkopie.ziel = ''; w.platz.daten.pfad = ''; if (w.platz.zweitkopie) w.platz.zweitkopie.pfad = ''; } return w; }
  catch (e) { return { fehler: e.message, warnungen: [], hinweise: [] }; }
}
function ueberwachungLauf(anlass) {
  let u; try { u = ueberwachung(); } catch (e) { log('Überwachung: ' + e.message); return null; }
  const st = readJson(P.status, {}), sig = sha(u.warnungen.join('\n')).slice(0, 16), vorher = st.ueberwachung && st.ueberwachung.sig;
  st.ueberwachung = { zeit: u.zeit, anlass, warnungen: u.warnungen, sig: u.warnungen.length ? sig : '' }; writeJson(P.status, st);
  if (u.warnungen.length && vorher !== sig) {
    log('Überwachung: ' + u.warnungen.length + ' Warnung(en), zuerst: ' + u.warnungen[0]);
    audit('Server', 'überwachung', u.warnungen.length + ' Warnung(en): ' + u.warnungen.join(' · ').slice(0, 900));
    inboxAdd([{ id: 'uw' + sig, quelle: 'hinweis', datum: today(), von: '', name: 'Datensicherung', betr: 'Datensicherung: ' + u.warnungen.length + ' Warnung(en)', text: 'Die Überwachung der Datensicherung meldet:\n- ' + u.warnungen.join('\n- ') + '\n\nEinzelheiten unter „Benutzer und Server › Sicherung und Überwachung“ (LIESMICH Abschnitt 28).' }]);
    if (anlass !== 'befehl') scheduleInbox(2000);
  } else if (!u.warnungen.length && vorher) { log('Überwachung: keine Warnungen mehr'); audit('Server', 'überwachung ok', 'Alle Warnungen der Datensicherung sind behoben'); }
  return u;
}
function scheduler() {
  setInterval(async () => {
    const st = readJson(P.status, {});
    if (hhmm() >= String(CFG.nightly || '03:00') && st.nightDate !== today() && !RUNNING) {
      st.nightDate = today(); writeJson(P.status, st);
      try { backup(); } catch (e) { log('Sicherung fehlgeschlagen: ' + e.message); }
      try { scanBankDir(); } catch (e) { log('Kontoauszug-Ordner: ' + e.message); }
      await nightlyCheck('nacht');
      try { await filesBackup(); } catch (e) { log('Zweitkopie: ' + e.message); }
      ueberwachungLauf('nacht');
    }
  }, 60e3).unref();
  /* Überwachung der Datensicherung: kurz nach dem Start und dann stündlich (Abschnitt 28) */
  setTimeout(() => ueberwachungLauf('start'), 30e3).unref();
  setInterval(() => ueberwachungLauf('stunde'), 3600e3).unref();
  /* Postfach und Kontoauszug-Ordner regelmäßig ansehen */
  const every = Math.max(1, +CFG.inbox.everyMin || 5) * 60e3;
  setInterval(() => { pollMail().catch(() => {}); try { scanBankDir(); } catch (e) { log('Kontoauszug-Ordner: ' + e.message); } }, every).unref();
  setTimeout(() => { pollMail().catch(() => {}); try { scanBankDir(); } catch (e) { /* weiter */ } if (INBOX.length) scheduleInbox(1000); }, 15000).unref();
  /* Bankzugänge: stündlich nachsehen, ob ein Abruf fällig ist */
  const bankRun = () => BANK.runAll(Math.max(1, +CFG.bankEveryHours || 6) - 0.1).catch(e => log('Bankabruf: ' + e.message));
  setInterval(bankRun, 3600e3).unref();
  setTimeout(bankRun, 60e3).unref();
  setInterval(() => { const n = Date.now(); for (const [k, v] of PEND) if (v.exp < n) PEND.delete(k); for (const [k, v] of RESETS) if (v.exp < n) RESETS.delete(k); if (PMELD.size > 5000) PMELD.clear(); }, 10 * 60e3).unref();
  /* Verbraucherpreisindex: einmal im Monat (ab dem 15.) beim Statistischen Bundesamt holen, wenn Zugangsdaten eingetragen sind */
  setInterval(() => { vpiFetch().catch(e => log('VPI: ' + e.message)); }, 6 * 3600e3).unref();
  setTimeout(() => { vpiFetch().catch(e => log('VPI: ' + e.message)); }, 90e3).unref();
}

/* ---------------- Verbraucherpreisindex (Destatis GENESIS-Online, Tabelle 61111-0002, Basis 2020 = 100) ----------------
   Kostenloses Konto unter www-genesis.destatis.de anlegen und in config.json unter "vpi": {"user": "...", "pass": "..."} eintragen.
   Die Werte landen als Eingang {typ:'vpi'} in der App (Vermietung › Erhöhungs-Radar) und steuern die Indexmieten-Prüfung. */
async function vpiFetch(force) {
  if (!CFG.vpi || !CFG.vpi.user || !CFG.vpi.pass) return null;
  const st = readJson(P.status, {}), ym = today().slice(0, 7);
  if (!force && (st.vpiMonth === ym || +today().slice(8, 10) < 15)) return null;
  const year = +today().slice(0, 4);
  const q = new URLSearchParams({ username: CFG.vpi.user, password: CFG.vpi.pass, name: '61111-0002', area: 'all', compress: 'false', transpose: 'false', startyear: String(year - 2), endyear: String(year), format: 'ffcsv', language: 'de' });
  const txt = await new Promise((resolve, reject) => {
    const req = require('https').request('https://www-genesis.destatis.de/genesisWS/rest/2020/data/tablefile', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, res => { const b = []; res.on('data', d => b.push(d)); res.on('end', () => resolve(Buffer.concat(b).toString('utf8'))); });
    req.on('error', reject); req.setTimeout(30000, () => { req.destroy(); reject(new Error('Zeitüberschreitung')); }); req.end(q.toString());
  });
  if (/^\s*\{/.test(txt)) { let j = {}; try { j = JSON.parse(txt); } catch (e) { /* kein JSON */ } throw new Error((j.Status && j.Status.Content) || 'Antwort ohne Tabelle (Zugangsdaten prüfen)'); }
  const lines = txt.split(/\r?\n/).filter(Boolean); if (lines.length < 2) throw new Error('leere Tabelle');
  const head = lines[0].split(';').map(s => s.replace(/"/g, '').trim()), iT = head.findIndex(h => /^Zeit$|time/i.test(h)), iM = head.findIndex(h => /Auspraegung_Code|Monat|MONAT/i.test(h) && /1_|Code/i.test(h)), iV = head.findIndex(h => /Verbraucherpreisindex|PREIS1/i.test(h));
  if (iT < 0 || iM < 0 || iV < 0) throw new Error('Spalten nicht erkannt: ' + head.join(' | '));
  const werte = {};
  lines.slice(1).forEach(l => { const c = l.split(';').map(s => s.replace(/"/g, '').trim()), m = /MONAT(\d\d)/.exec(c[iM] || ''), v = parseFloat(String(c[iV] || '').replace(',', '.')); if (m && c[iT] && !isNaN(v)) werte[c[iT] + '-' + m[1]] = v; });
  const n = Object.keys(werte).length; if (!n) throw new Error('keine Monatswerte');
  inboxAdd([{ id: 'vpi' + ym, quelle: 'system', typ: 'vpi', werte, datum: today() }]); scheduleInbox(2000);
  st.vpiMonth = ym; st.vpiN = n; writeJson(P.status, st);
  log('VPI: ' + n + ' Monatswerte übernommen');
  return werte;
}

/* ---------------- Öffentliche Bewerbungsseite /mieten ---------------- */
/* Die Seite baut die App (bwSeite) aus den Exposés mit Status „online“ bei „Eigene Website“; hier nur Auslieferung, Annahme und Ablage im Eingang. */
let MIET = { html: '', info: null, at: 0 };
async function mietLaden() {
  if (MIET.html && Date.now() - MIET.at < 5 * 60e3) return MIET;
  const r = await runApp({ tasks: [{ fn: 'bwSeite', arg: { modus: 'server' } }, { fn: 'bwInfo' }], fristen: false });
  const h = r.tasks && r.tasks.bwSeite, i = r.tasks && r.tasks.bwInfo;
  if (typeof h === 'string' && h && i) MIET = { html: h, info: i, at: Date.now() };
  return MIET;
}
/* Bilder für /mieten: ohne Anmeldung nur Dateien, die ein Exposé mit Stand „online“ bei „Eigene Website“ als Bild führt (kurz zwischengespeichert) */
let BILD_OK = { at: 0, ids: new Set() };
function mietBildOk(id) {
  const alter = Date.now() - BILD_OK.at;
  if ((!BILD_OK.ids.has(id) && alter > 2000) || alter > 60e3) {
    const D = Core.docsToD(store) || {}, s = new Set();
    (D.expose || []).forEach(r => { if (!r || r.typ === 'Kauf' || !r.pt || !r.pt.web || r.pt.web.st !== 'online') return; (Array.isArray(r.bilder) ? r.bilder : []).forEach(m => { const x = /^\/api\/files\/([a-f0-9]{32})$/.exec(String(m && m.url || '')); if (x && m.art !== 'Dokument' && /^image\//.test(m.typ || '')) s.add(x[1]); }); });
    BILD_OK = { at: Date.now(), ids: s };
  }
  return BILD_OK.ids.has(id);
}
const BWIP = new Map(); // Bewerbungen und Uploads je Adresse und Tag
function bwZuViel(ip, art, max) { const k = ip + '|' + art + '|' + today(), c = BWIP.get(k) || 0; if (c >= max) return true; BWIP.set(k, c + 1); return false; }
const BW_MAX = { vor: 80, nach: 80, mail: 120, tel: 40, strasse: 120, plz: 10, ort: 80, termine: 300, barriere: 4, spanne: 1, netto: 10, einzug: 20, erw: 2, kinder: 2, beruf: 80, insolv: 4, raeum: 4, tiere: 20, wbs: 12, wbsSt: 40, wbsBis: 10, wbsPers: 2, wbsZi: 3, wbsQm: 6, wbsVon: 80, datei: 32, nachricht: 2000, suche: 4, best: 4, ds: 4 };
function bwFelder(b) { const o = {}; Object.keys(BW_MAX).forEach(k => { if (b[k] != null && b[k] !== '') o[k] = String(b[k]).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, BW_MAX[k]); }); return o; }
function bwFehlt(typ, b, ins) {
  const f = [], B = typ === 'mieten';
  if (!b.vor) f.push('Vorname'); if (!b.nach) f.push('Nachname'); if (!addrOk(b.mail)) f.push('E-Mail'); if (!b.tel) f.push('Telefon');
  if (B) { if (!b.strasse || !b.plz || !b.ort) f.push('Anschrift'); if (!b.einzug) f.push('Einzug'); if (!(+b.erw >= 1)) f.push('Erwachsene'); if (b.kinder == null) f.push('Kinder'); if (!/^(ja|nein)$/.test(b.insolv || '')) f.push('Insolvenzverfahren'); if (!/^(ja|nein)$/.test(b.raeum || '')) f.push('Räumungstitel'); if (b.best !== 'ja') f.push('Bestätigung'); }
  if (ins && ins.wbs) { if (!/^(ja|beantragt|nein)$/.test(b.wbs || '')) f.push('Wohnberechtigungsschein'); if (B && b.wbs === 'ja') { if (!b.wbsBis) f.push('Gültigkeit des Scheins'); if (!(+b.wbsPers >= 1)) f.push('Personen laut Schein'); if (!b.datei) f.push('Schein hochladen'); } }
  if (b.ds !== 'ja') f.push('Datenschutzhinweis');
  return f;
}
function bwMailText(typ, b, ins, info) {
  const B = typ === 'mieten', L = info.felder || {}, sp = info.spannen || [];
  const z = Object.keys(L).filter(k => b[k] != null && b[k] !== '' && k !== 'ds' && k !== 'best' && k !== 'datei').map(k => '- ' + L[k] + ': ' + (k === 'spanne' ? (sp[+b[k]] || b[k]) : b[k]));
  if (b.datei) z.push('- Wohnberechtigungsschein: hochgeladen');
  return 'Guten Tag ' + b.vor + ' ' + b.nach + ',\n\n' + (B ? 'vielen Dank für Ihre Bewerbung für „' + ins.titel + '“. Wir prüfen Ihre Angaben und melden uns zur Besichtigung oder mit einer Rückmeldung.' : 'vielen Dank für Ihre Anfrage zu „' + ins.titel + '“. Wir melden uns mit einem Terminvorschlag für die Besichtigung.') +
    (B ? ' Einkommensnachweise und eine Mietbonitätsauskunft bitten wir erst von der Person, mit der wir den Mietvertrag schließen wollen.' : '') +
    '\n\nIhre Angaben:\n' + z.join('\n') +
    '\n\nDatenschutz: Verantwortlich ist ' + (info.name || CFG.name) + (info.adr ? ', ' + info.adr : '') + '. Wir verarbeiten Ihre Angaben zur Vermittlung der Wohnung (Art. 6 Abs. 1 Buchst. b und f DSGVO). Sobald die Wohnung vermietet ist, löschen wir die Daten aller anderen Bewerber' + (b.suche === 'ja' ? '; mit Ihrer Einwilligung behalten wir Name, Kontakt, Haushaltsgröße und Wohnungswunsch drei Monate, um Ihnen passende Wohnungen vorzuschlagen. Diese Einwilligung können Sie jederzeit widerrufen' : '') + '. Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Widerspruch und Beschwerde bei einer Aufsichtsbehörde. Antworten Sie auf diese E-Mail, wenn Sie Ihre Daten löschen lassen möchten.' +
    '\n\nMit freundlichen Grüßen\n' + (info.name || CFG.name) + (info.tel ? '\nTelefon ' + info.tel : '');
}
/* Hochgeladene Scheine, die zu keiner Bewerbung mehr gehören, nach zwei Tagen löschen */
function bwFilesTidy() {
  const D = Core.docsToD(store), used = new Set();
  const nimm = r => { if (r && r.bw && r.bw.datei && r.bw.datei.url) used.add(String(r.bw.datei.url).replace('/api/files/', '')); };
  (D.anfragen || []).forEach(nimm); (D.selbst || []).forEach(nimm);
  let n = 0;
  for (const f of fs.readdirSync(P.files)) {
    if (!/\.json$/.test(f)) continue;
    const m = readJson(path.join(P.files, f), null); if (!m || m.by !== 'bewerber' || used.has(m.id)) continue;
    if (Date.now() - new Date(m.at).getTime() < 2 * 864e5) continue;
    try { fs.unlinkSync(path.join(P.files, m.id)); } catch (e) { /* weg */ }
    try { fs.unlinkSync(path.join(P.files, f)); } catch (e) { /* weg */ }
    n++;
  }
  if (n) { log('Bewerber-Dateien gelöscht: ' + n); audit('Server', 'bewerber-dateien gelöscht', String(n)); }
  return n;
}

/* ---------------- Anfragen verteilen ---------------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, M = req.method;
  if (p === '/health') return send(res, 200, 'ok');

  if (p.startsWith('/kalender/')) {
    const m = /^\/kalender\/([A-Za-z0-9_-]{16,})\.ics$/.exec(p);
    if (!m || m[1].length !== CAL_TOKEN.length || !crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(CAL_TOKEN))) return send(res, 404, 'Nicht gefunden');
    return send(res, 200, icsFeed(), 'text/calendar; charset=utf-8', { 'Cache-Control': 'private, max-age=300' });
  }

  /* App-Dateien für „Zum Startbildschirm hinzufügen“ – ohne Anmeldung abrufbar, enthalten nichts Vertrauliches */
  if (M === 'GET') {
    const cache = { 'Cache-Control': 'public, max-age=86400' };
    if (p === '/manifest.webmanifest') return send(res, 200, PWA.manifest(CFG.name, CFG.themeColor), 'application/manifest+json; charset=utf-8', cache);
    if (p === '/sw.js') return send(res, 200, PWA.sw(), 'application/javascript; charset=utf-8', { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
    const ic = /^\/icon-(192|512)\.png$/.exec(p);
    if (ic) return send(res, 200, PWA.icon(+ic[1], CFG.themeColor), 'image/png', cache);
  }

  if (p === '/setup') {
    if (USERS.length) return send(res, 302, '', 'text/plain', { Location: '/login' });
    if (M === 'GET') return send(res, 200, setupPage(), 'text/html; charset=utf-8');
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const ip = ipOf(req); if (tooMany(ip)) return send(res, 429, setupPage('Zu viele Versuche. Bitte 15 Minuten warten.'), 'text/html; charset=utf-8');
      const f = await bodyForm(req);
      if (f.code !== SECRET.setupCode) { failTry(ip); return send(res, 400, setupPage('Der Einrichtungscode stimmt nicht.'), 'text/html; charset=utf-8'); }
      if (f.pw !== f.pw2) return send(res, 400, setupPage('Die Passwörter stimmen nicht überein.'), 'text/html; charset=utf-8');
      let u; try { u = addUser(f.login, f.name, 'admin', f.pw); } catch (e) { return send(res, 400, setupPage(e.message), 'text/html; charset=utf-8'); }
      audit(u.name, 'einrichtung', u.login);
      setCookie(req, res, newSession(u), CFG.sessionDays * 86400);
      return send(res, 302, '', 'text/plain', { Location: '/' });
    }
  }
  { const m = /^\/support\/([A-Za-z0-9_-]{20,80})$/.exec(p);
    if (m && FERN) {
      const H8 = 'text/html; charset=utf-8', ip = ipOf(req);
      if (M === 'GET') { const r = FERN.supportAnmelden(m[1]); return send(res, r.fehler ? 410 : 200, supportPage(r.fehler || '', !r.fehler), H8); }
      if (M === 'POST') {
        if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
        if (tooMany(ip)) return send(res, 429, supportPage('Zu viele Fehlversuche. Bitte 15 Minuten warten.', false), H8);
        const f = await bodyForm(req), r = FERN.supportAnmelden(m[1], String(f.pin || ''));
        if (!r.benutzer) { failTry(ip); return send(res, 401, supportPage(r.fehler, !!(r.sitzung && r.sitzung.status === 'offen')), H8); }
        TRIES.delete(ip);
        const tok = newSession(r.benutzer, true), s = SESS.get(sha(tok)); s.exp = Date.parse(r.sitzung.bis); saveSess();
        setCookie(req, res, tok, Math.max(60, Math.floor((s.exp - Date.now()) / 1000)));
        return send(res, 302, '', 'text/plain', { Location: '/' });
      }
    }
  }
  if (p === '/login') {
    if (!USERS.length) return send(res, 302, '', 'text/plain', { Location: '/setup' });
    if (M === 'GET') return send(res, 200, loginPage(/[?&]aussen=1/.test(req.url) ? 'Zugriff von außerhalb des Büronetzes: Bitte neu anmelden, dann wird die zweite Stufe abgefragt.' : ''), 'text/html; charset=utf-8');
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const ip = ipOf(req);
      if (tooMany(ip)) return send(res, 429, loginPage('Zu viele Fehlversuche. Bitte 15 Minuten warten.'), 'text/html; charset=utf-8');
      const f = await bodyForm(req), H8 = 'text/html; charset=utf-8';
      if (f.pt) {
        const pe = PEND.get(f.pt), u2 = pe && pe.exp > Date.now() && USERS.find(x => x.id === pe.uid && !x.disabled);
        if (!u2) { PEND.delete(f.pt); return send(res, 401, loginPage('Die Anmeldung ist abgelaufen. Bitte erneut anmelden.'), H8); }
        const okc = pe.mc ? String(f.code || '').replace(/\s/g, '') === pe.mc : totpCheck(u2, f.code);
        if (!okc) { failTry(ip); if (++pe.n >= 5) PEND.delete(f.pt); return send(res, 401, pe.n >= 5 ? loginPage('Zu viele falsche Codes. Bitte erneut anmelden.') : codePage(f.pt, 'Der Code stimmt nicht. Bitte den aktuellen Code eingeben.', pe.mc ? 'mail' : ''), H8); }
        PEND.delete(f.pt); TRIES.delete(ip); audit(u2.name, pe.mc ? 'anmeldung (E-Mail-Code, außen)' : 'anmeldung (2FA' + (isInnen(ip) ? '' : ', außen') + ')', ip);
        setCookie(req, res, newSession(u2, true), CFG.sessionDays * 86400);
        return send(res, 302, '', 'text/plain', { Location: u2.role === 'portal' ? '/portal' : '/' });
      }
      const l0 = String(f.login || '').trim().toLowerCase(), u = USERS.find(x => (x.login === l0 || (x.mail && x.mail === l0)) && !x.disabled && !x.support);
      if (!u || !checkPw(u, f.pw || '')) { failTry(ip); audit(l0.slice(0, 60), 'anmeldung fehlgeschlagen', ip); return send(res, 401, loginPage('Anmeldename oder Passwort falsch.', f.login), H8); }
      if (u.totpOn) { const pt = rnd(24); PEND.set(pt, { uid: u.id, exp: Date.now() + 5 * 60e3, n: 0 }); return send(res, 200, codePage(pt), H8); }
      if (aussenTf(u, ip)) {
        /* Von außen ohne Authenticator-App: Code per E-Mail – oder gar nicht */
        const to = u.mail || (addrOk(u.login) ? u.login : '');
        if (!to || !mailCodeOk()) { audit(u.name, 'anmeldung von außen abgelehnt (keine zweite Stufe)', ip); return send(res, 401, loginPage('Von außerhalb des Büronetzes ist die Anmeldung nur mit zweiter Stufe möglich. Bitte im Büro unter „Benutzer“ die Authenticator-App einrichten' + (to ? '.' : ' oder vom Admin eine E-Mail-Adresse hinterlegen lassen.'), f.login), H8); }
        const pt = rnd(24), mc = String(crypto.randomInt(0, 1000000)).padStart(6, '0'); PEND.set(pt, { uid: u.id, exp: Date.now() + 10 * 60e3, n: 0, mc });
        try { await mcpCall('Gmail', 'send_message', { to: [to], subject: 'Anmeldecode ' + mc + ' – ' + CFG.name, body: 'Guten Tag,\n\nIhr Code für die Anmeldung von außerhalb des Büronetzes lautet: ' + mc + '\nEr gilt 10 Minuten. Wenn Sie sich nicht gerade anmelden, melden Sie das bitte Ihrem Admin.\n\n' + CFG.name }); }
        catch (e) { log('Anmeldecode-Mail: ' + e.message); PEND.delete(pt); return send(res, 401, loginPage('Der Anmeldecode konnte nicht per E-Mail gesendet werden. Bitte im Büro anmelden oder den Admin fragen.', f.login), H8); }
        audit(u.name, 'anmeldecode per e-mail', ip);
        return send(res, 200, codePage(pt, '', 'mail'), H8);
      }
      TRIES.delete(ip); audit(u.name, 'anmeldung' + (isInnen(ip) ? '' : ' (außen, totpAussen aus)'), ip);
      setCookie(req, res, newSession(u), CFG.sessionDays * 86400);
      return send(res, 302, '', 'text/plain', { Location: u.role === 'portal' ? '/portal' : '/' });
    }
  }
  if (p === '/portal/registrieren') {
    const H8 = 'text/html; charset=utf-8';
    if (M === 'GET') return send(res, 200, regPage(), H8);
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const ip = ipOf(req); if (tooMany(ip)) return send(res, 429, regPage('Zu viele Versuche. Bitte 15 Minuten warten.'), H8);
      const f = await bodyForm(req), code = String(f.code || '').trim().toUpperCase(), mail = String(f.mail || '').trim().toLowerCase();
      const D = Core.docsToD(store), z = code.length >= 6 ? (D.zugaenge || []).find(x => x && x.code && String(x.code).toUpperCase() === code) : null;
      if (!z) { failTry(ip); return send(res, 400, regPage('Dieser Zugangscode ist nicht gültig. Bitte prüfen oder bei der Hausverwaltung einen neuen anfordern.', f), H8); }
      if (z.cd && (Date.now() - new Date(z.cd + 'T12:00:00').getTime()) > 90 * 864e5) return send(res, 400, regPage('Dieser Zugangscode ist abgelaufen (90 Tage). Bitte bei der Hausverwaltung einen neuen anfordern.', f), H8);
      if (USERS.some(x => x.zid === z.id && !x.disabled)) return send(res, 400, regPage('Für diesen Zugang gibt es bereits ein Konto. Bitte anmelden oder „Passwort vergessen“ nutzen.', f), H8);
      if (!addrOk(mail)) return send(res, 400, regPage('Bitte eine gültige E-Mail-Adresse angeben.', f), H8);
      if (f.pw !== f.pw2) return send(res, 400, regPage('Die Passwörter stimmen nicht überein.', f), H8);
      let u; try { u = addUser(mail, z.name, 'portal', f.pw, { zid: z.id, mail }); } catch (e) { return send(res, 400, regPage(e.message, f), H8); }
      audit(u.name, 'portal registriert', z.obj + ' ' + (z.einh || ''));
      inboxAdd([{ id: 's' + rnd(8), quelle: 'system', typ: 'portalAktiv', zid: z.id }]); scheduleInbox(3000);
      setCookie(req, res, newSession(u), CFG.sessionDays * 86400);
      return send(res, 302, '', 'text/plain', { Location: '/portal' });
    }
  }
  if (p === '/passwort-vergessen') {
    const H8 = 'text/html; charset=utf-8';
    if (M === 'GET') return send(res, 200, forgotPage(), H8);
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const ip = ipOf(req); if (tooMany(ip)) return send(res, 429, forgotPage('Zu viele Versuche. Bitte 15 Minuten warten.'), H8);
      failTry(ip);
      const f = await bodyForm(req), l0 = String(f.login || '').trim().toLowerCase(), u = USERS.find(x => (x.login === l0 || x.mail === l0) && !x.disabled), to = u && (u.mail || (addrOk(u.login) ? u.login : ''));
      if (u && to && (CFG.mail.type === 'smtp' || CFG.mail.type === 'graph')) {
        const t = rnd(24); RESETS.set(sha(t), { uid: u.id, exp: Date.now() + 3600e3 });
        const base = (CFG.publicUrl || ('http://' + req.headers.host)).replace(/\/$/, '');
        try { await mcpCall('Gmail', 'send_message', { to: [to], subject: 'Passwort zurücksetzen – ' + CFG.name, body: 'Guten Tag,\n\nüber diesen Link vergeben Sie ein neues Passwort (gültig 1 Stunde):\n' + base + '/passwort-neu?t=' + t + '\n\nHaben Sie das nicht angefordert, ignorieren Sie diese E-Mail einfach.\n\n' + CFG.name }, 'Server'); }
        catch (e) { log('Passwort-Mail: ' + e.message); }
      }
      return send(res, 200, forgotPage('', 'Wenn zu dieser Angabe ein Konto mit E-Mail-Adresse besteht, ist der Link unterwegs. Bitte auch im Spam-Ordner nachsehen. Ohne E-Mail-Adresse setzt der Admin das Passwort zurück.'), H8);
    }
  }
  if (p === '/passwort-neu') {
    const H8 = 'text/html; charset=utf-8';
    if (M === 'GET') return send(res, 200, newPwPage(url.searchParams.get('t') || ''), H8);
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const f = await bodyForm(req), k = sha(String(f.t || '')), r = RESETS.get(k), u = r && r.exp > Date.now() && USERS.find(x => x.id === r.uid && !x.disabled);
      if (!u) return send(res, 400, forgotPage('Der Link ist ungültig oder abgelaufen. Bitte einen neuen anfordern.'), H8);
      if (f.pw !== f.pw2) return send(res, 400, newPwPage(f.t, 'Die Passwörter stimmen nicht überein.'), H8);
      if (!pwOk(f.pw)) return send(res, 400, newPwPage(f.t, 'Das Passwort braucht mindestens 10 Zeichen.'), H8);
      setPw(u, f.pw); saveUsers(); RESETS.delete(k); for (const [kk, s] of SESS) if (s.uid === u.id) SESS.delete(kk); saveSess(); audit(u.name, 'passwort zurückgesetzt');
      return send(res, 302, '', 'text/plain', { Location: '/login' });
    }
  }
  /* Öffentliche Bewerbungsseite: ohne Anmeldung – nur mit eingeschaltetem Baustein Inserieren (Abschnitt 33) */
  if (/^\/mieten(\/|$)/.test(p) && !modulAktiv('inserate')) return send(res, 404, 'Nicht gefunden');
  if (p === '/mieten' || p === '/mieten/') {
    if (M !== 'GET' && M !== 'HEAD') return send(res, 405, 'Nicht erlaubt');
    let m; try { m = await mietLaden(); } catch (e) { log('Bewerbungsseite: ' + e.message); }
    if (!m || !m.html) return send(res, 503, page('Wohnungen', '<h1>Wohnungen</h1><p>Die Seite ist gerade nicht verfügbar. Bitte versuchen Sie es in wenigen Minuten noch einmal.</p>'), 'text/html; charset=utf-8');
    return send(res, 200, m.html, 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  if (p.startsWith('/mieten/bild/') && (M === 'GET' || M === 'HEAD')) {
    const id = p.slice('/mieten/bild/'.length);
    if (!FILE_ID.test(id) || !mietBildOk(id)) return fail(res, 404, 'not_found', 'Bild nicht gefunden');
    return download(req, res, id, null);
  }
  if (p === '/mieten/datei' && M === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'csrf', 'Herkunft ungültig');
    if (bwZuViel(ipOf(req), 'datei', 5)) return fail(res, 429, 'too_many', 'Heute wurden von dieser Adresse schon mehrere Dateien hochgeladen. Bitte morgen erneut versuchen oder den Schein zur Besichtigung mitbringen.');
    return upload(req, res, { id: 'bewerber', name: 'Bewerber', role: 'bewerber' }, { maxMB: 10, only: /^(application\/pdf|image\/(jpeg|png|webp|heic|heif))/, msg: 'Bitte den Schein als PDF oder Foto (JPG, PNG) hochladen.' });
  }
  if (p === '/mieten/bewerbung' && M === 'POST') {
    if (!sameOrigin(req)) return fail(res, 403, 'csrf', 'Herkunft ungültig');
    const ip = ipOf(req), j = await bodyJson(req, 65536), b = bwFelder(j.b || {}), typ = j.typ === 'mieten' ? 'mieten' : 'besichtigung';
    if (String((j.b || {}).web || '').trim()) return json(res, 200, { ok: true }); // Spam-Falle: stillschweigend verwerfen
    if (!(+j.t0 > 0) || Date.now() - (+j.t0) < 4000) return fail(res, 400, 'invalid_argument', 'Bitte das Formular in Ruhe ausfüllen und dann erneut senden.');
    const m = await mietLaden().catch(() => null), ins = m && m.info && (m.info.inserate || []).find(x => x.id === String(j.exid || ''));
    if (!ins) return fail(res, 404, 'not_found', 'Dieses Inserat ist nicht mehr online. Bitte die Seite neu laden.');
    const f = bwFehlt(typ, b, ins); if (f.length) return fail(res, 400, 'invalid_argument', 'Bitte ergänzen: ' + f.join(', '));
    let datei = null;
    if (b.datei) { const meta = FILE_ID.test(b.datei) ? readJson(path.join(P.files, b.datei + '.json'), null) : null; if (!meta || meta.by !== 'bewerber') return fail(res, 400, 'invalid_argument', 'Die hochgeladene Datei wurde nicht gefunden. Bitte erneut hochladen.'); datei = { n: meta.name, typ: meta.type, url: '/api/files/' + meta.id }; }
    if (bwZuViel(ip, 'bewerbung', 10)) return fail(res, 429, 'too_many', 'Von dieser Adresse sind heute schon viele Anfragen eingegangen. Bitte morgen erneut versuchen oder uns anrufen.');
    const id = 'bw' + rnd(10);
    inboxAdd([{ id, quelle: 'bewerbung', typ, exid: ins.id, datum: today(), b, datei }]); scheduleInbox(3000);
    audit('Bewerber', typ === 'mieten' ? 'anmietwunsch' : 'besichtigungsanfrage', ins.titel + ' | ' + b.vor + ' ' + b.nach);
    let mailOk = false;
    if (CFG.mail.type === 'smtp' || CFG.mail.type === 'graph') {
      try { await mcpCall('Gmail', 'send_message', { to: [b.mail], subject: (typ === 'mieten' ? 'Ihre Bewerbung: ' : 'Ihre Anfrage: ') + ins.titel, body: bwMailText(typ, b, ins, m.info) }, 'Bewerbungsseite'); mailOk = true; }
      catch (e) { log('Bestätigungsmail: ' + e.message); }
    }
    pushStaff({ title: typ === 'mieten' ? 'Neuer Anmietwunsch' : 'Neue Besichtigungsanfrage', body: b.vor + ' ' + b.nach + ': ' + ins.titel, url: '/', tag: 'bewerbung' }).catch(() => {});
    return json(res, 200, { ok: true, mail: mailOk });
  }
  if (p === '/logout') {
    const t = cookies(req).hv_s; if (t) { SESS.delete(sha(t)); saveSess(); }
    setCookie(req, res, '', 0);
    return send(res, 302, '', 'text/plain', { Location: '/login' });
  }

  if (p.startsWith('/api/ext/')) return extApi(req, res, p, M);
  const u = userOf(req);
  if (!u) {
    if (p.startsWith('/api/')) return fail(res, 401, 'unauthenticated', 'Bitte neu anmelden.');
    return send(res, 302, '', 'text/plain', { Location: USERS.length ? '/login' : '/setup' });
  }
  if (M !== 'GET' && M !== 'HEAD' && p.startsWith('/api/') && !apiOk(req)) return fail(res, 403, 'csrf', 'Anfrage ohne Kennung abgelehnt.');
  /* Sitzung ohne zweite Stufe (im Büro angemeldet) darf von außen nicht weiterarbeiten: neu anmelden, dann wird der Code abgefragt */
  if (aussenTf(u, ipOf(req)) && !(req.hvSess && req.hvSess.tf)) {
    if (p.startsWith('/api/')) return fail(res, 401, 'unauthenticated', 'Zugriff von außerhalb des Büronetzes: Bitte neu anmelden, dann wird die zweite Stufe abgefragt.');
    return send(res, 302, '', 'text/plain', { Location: '/login?aussen=1' });
  }

  /* Bausteine (Abschnitt 33): die Routen eines ausgeschalteten Bausteins gibt es nicht */
  { const g = modulGesperrt(p); if (g) return p.startsWith('/api/') ? fail(res, 404, 'modul_aus', 'Der Baustein „' + MODULE[g] + '“ ist ausgeschaltet (Einstellungen › Bausteine).') : send(res, 404, 'Nicht gefunden'); }
  /* Support-Sitzung: keine Benutzer, Zugänge, Fernwartung, Zentrale und keine dauerhaften Schlüssel */
  if (u.support && /^\/(api\/)?(fernwartung|users|zentrale|zugang|password|extkey|totp|push|benutzer)(\/|$)/.test(p)) return p.startsWith('/api/') ? fail(res, 403, 'permission_denied', 'In der Support-Sitzung gesperrt.') : send(res, 403, 'In der Support-Sitzung gesperrt.');
  /* Mieter und Eigentümer: nur das Portal, nie die Verwaltungsdaten */
  if (u.role === 'portal') {
    if (p === '/portal' && M === 'GET') return send(res, 200, portalPage(u), 'text/html; charset=utf-8');
    if (p === '/api/portal/daten' && M === 'GET') { const d = Core.portalData(Core.docsToD(store), u.zid); if (!d) return fail(res, 404, 'not_found', 'Ihr Zugang wurde von der Hausverwaltung beendet.'); delete d.files; return json(res, 200, d); }
    if (p === '/api/portal/files' && M === 'POST') return upload(req, res, u, { maxMB: Math.min(100, CFG.maxUploadMB), only: /^(image|video)\// });
    if (p === '/api/portal/meldung' && M === 'POST') {
      const k = u.id + '|' + today(), c = PMELD.get(k) || 0;
      if (c >= 15) return fail(res, 429, 'too_many', 'Heute wurden schon viele Meldungen gesendet. Bitte rufen Sie bei dringenden Fällen die Hausverwaltung an.');
      const j = await bodyJson(req, 65536), text = String(j.text || '').trim();
      if (!text) return fail(res, 400, 'invalid_argument', 'Bitte beschreiben Sie Ihr Anliegen.');
      const D = Core.docsToD(store), z = (D.zugaenge || []).find(x => x && x.id === u.zid);
      if (!z) return fail(res, 404, 'not_found', 'Ihr Zugang wurde von der Hausverwaltung beendet.');
      const att = (Array.isArray(j.fotos) ? j.fotos : []).slice(0, 10).map(id => FILE_ID.test(String(id)) ? readJson(path.join(P.files, id + '.json'), null) : null).filter(m => m && m.by === u.id).map(m => ({ n: m.name, typ: m.type, url: '/api/files/' + m.id }));
      PMELD.set(k, c + 1);
      inboxAdd([{ id: 'p' + rnd(10), quelle: 'portal', datum: today(), zid: z.id, von: u.mail || u.login, name: z.name, betr: String(j.betr || 'Anliegen').slice(0, 120), ort: String(j.ort || '').slice(0, 120), text: text.slice(0, 5000), att }]);
      audit(u.name, 'portal-meldung', String(j.betr || ''));
      scheduleInbox(5000);
      pushStaff({ title: 'Neue Portal-Meldung', body: z.name + ' (' + z.obj + (z.einh ? ' ' + z.einh : '') + '): ' + String(j.betr || 'Anliegen').slice(0, 80), url: '/', tag: 'portal' }).catch(() => {});
      return json(res, 200, { ok: true });
    }
    /* Zählerstand aus dem Portal: die App prüft die Plausibilität und übernimmt oder legt ein Ticket an */
    if (p === '/api/portal/zaehler' && M === 'POST') {
      const k = u.id + '|z|' + today(), c = PMELD.get(k) || 0;
      if (c >= 30) return fail(res, 429, 'too_many', 'Heute wurden schon viele Zählerstände gemeldet.');
      const j = await bodyJson(req, 16384), nr = String(j.nr || '').trim().slice(0, 40), stand = String(j.stand || '').trim().replace(',', '.');
      if (!nr || !/^\d+(\.\d+)?$/.test(stand)) return fail(res, 400, 'invalid_argument', 'Bitte Zählernummer wählen und den Stand als Zahl eingeben.');
      const D = Core.docsToD(store), z = (D.zugaenge || []).find(x => x && x.id === u.zid);
      if (!z) return fail(res, 404, 'not_found', 'Ihr Zugang wurde von der Hausverwaltung beendet.');
      let foto = ''; if (j.foto && FILE_ID.test(String(j.foto))) { const m = readJson(path.join(P.files, j.foto + '.json'), null); if (m && m.by === u.id) foto = '/api/files/' + m.id; }
      PMELD.set(k, c + 1);
      inboxAdd([{ id: 'z' + rnd(10), quelle: 'portal', typ: 'zaehler', datum: today(), zid: z.id, von: u.mail || u.login, nr, stand, foto }]);
      audit(u.name, 'portal-zaehler', nr + ' ' + stand);
      scheduleInbox(5000);
      return json(res, 200, { ok: true });
    }
    /* Anmeldung zur Online-Teilnahme an einer hybriden oder virtuellen Versammlung (§ 23 WEG) */
    if (p === '/api/portal/teilnahme' && M === 'POST') {
      const j = await bodyJson(req, 4096), eid = String(j.eid || '').slice(0, 40), v = String(j.v || '');
      if (!eid || !['ja', 'nein'].includes(v)) return fail(res, 400, 'invalid_argument', 'Ungültige Angabe.');
      const D = Core.docsToD(store), z = (D.zugaenge || []).find(x => x && x.id === u.zid);
      if (!z) return fail(res, 404, 'not_found', 'Ihr Zugang wurde von der Hausverwaltung beendet.');
      if (z.rolle !== 'Eigentümer') return fail(res, 403, 'forbidden', 'Anmelden können nur Eigentümer.');
      const e = (D.etv || []).find(x => x && x.id === eid && x.obj === z.obj && (x.form === 'Hybrid' || x.form === 'Online') && x.st !== 'durchgeführt');
      if (!e) return fail(res, 404, 'not_found', 'Diese Versammlung ist nicht mehr offen.');
      inboxAdd([{ id: 't' + rnd(10), quelle: 'system', typ: 'teilnahme', eid, zid: z.id, v, datum: today() }]);
      audit(u.name, 'portal-teilnahme', e.obj + ' ' + e.datum + ': ' + v);
      scheduleInbox(3000);
      return json(res, 200, { ok: true });
    }
    /* Stimme zu einer Abstimmung (Umlaufbeschluss / Online-Abstimmung) */
    if (p === '/api/portal/stimme' && M === 'POST') {
      const j = await bodyJson(req, 4096), aid = String(j.aid || '').slice(0, 40), v = String(j.v || '');
      if (!aid || !['ja', 'nein', 'enth'].includes(v)) return fail(res, 400, 'invalid_argument', 'Ungültige Stimme.');
      const D = Core.docsToD(store), z = (D.zugaenge || []).find(x => x && x.id === u.zid);
      if (!z) return fail(res, 404, 'not_found', 'Ihr Zugang wurde von der Hausverwaltung beendet.');
      if (z.rolle !== 'Eigentümer') return fail(res, 403, 'forbidden', 'Abstimmen können nur Eigentümer.');
      const a = (D.abstimm || []).find(x => x && x.id === aid && x.obj === z.obj && x.st === 'offen' && (!x.bis || x.bis >= today()));
      if (!a) return fail(res, 404, 'not_found', 'Diese Abstimmung ist nicht mehr offen.');
      inboxAdd([{ id: 'v' + rnd(10), quelle: 'system', typ: 'stimme', aid, zid: z.id, v, datum: today() }]);
      audit(u.name, 'portal-stimme', a.titel + ': ' + v);
      scheduleInbox(3000);
      return json(res, 200, { ok: true });
    }
    const pf = /^\/api\/files\/([a-f0-9]+)$/.exec(p);
    if (pf && (M === 'GET' || M === 'HEAD')) return download(req, res, pf[1], u);
    if (p === '/api/password' && M === 'POST') {
      const j = await bodyJson(req, 4096);
      if (!checkPw(u, j.old || '')) return fail(res, 400, 'invalid_argument', 'Das bisherige Passwort stimmt nicht.');
      if (!pwOk(j.pw)) return fail(res, 400, 'invalid_argument', 'Das neue Passwort braucht mindestens 10 Zeichen.');
      setPw(u, j.pw); saveUsers(); audit(u.name, 'passwort geändert'); return json(res, 200, { ok: true });
    }
    if (p.startsWith('/api/')) return fail(res, 403, 'permission_denied', 'Kein Zugriff');
    return send(res, 302, '', 'text/plain', { Location: '/portal' });
  }
  if (p === '/portal') return send(res, 302, '', 'text/plain', { Location: '/' });
  if (needTotp(u) && !/^\/(benutzer|api\/(me|totp\/\w+|password))$/.test(p)) {
    if (p.startsWith('/api/')) return fail(res, 403, 'totp_required', 'Bitte zuerst die Zwei-Faktor-Anmeldung einrichten (Benutzer und Server).');
    return send(res, 302, '', 'text/plain', { Location: '/benutzer' });
  }
  if ((p === '/' || p === '/index.html') && M === 'GET') return serveApp(req, res, u);
  if (p === '/benutzer' && M === 'GET') return send(res, 200, usersPage(u), 'text/html; charset=utf-8');
  if (p === '/bank' && M === 'GET') return u.role === 'admin' ? send(res, 200, bankPage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  if (p === '/portale' && M === 'GET') return u.role === 'admin' ? send(res, 200, portalePage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  if (p === '/zugang' && M === 'GET') return u.role === 'admin' ? send(res, 200, zugangPage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  if (p === '/fernwartung' && M === 'GET') return u.role === 'admin' ? send(res, 200, fernwartungPage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  if (p === '/ki' && M === 'GET') return u.role === 'admin' ? send(res, 200, kiPage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  if (p === '/zentrale' && M === 'GET') return u.role === 'admin' ? send(res, 200, zentralePage(), 'text/html; charset=utf-8') : send(res, 403, 'Nur für Admins.');
  const bbm = /^\/bank\/brief\/([a-f0-9]{12})$/.exec(p);
  if (bbm && M === 'GET') {
    if (u.role !== 'admin') return send(res, 403, 'Nur für Admins.');
    const h = BANK.letter(bbm[1], CFG.name);
    return h ? send(res, 200, h, 'text/html; charset=utf-8') : send(res, 404, 'Nicht gefunden');
  }
  if (!p.startsWith('/api/')) return send(res, 404, 'Nicht gefunden');

  /* ab hier: Programmschnittstelle */
  const admin = u.role === 'admin';

  if (p === '/api/me') return json(res, 200, { id: u.id, name: u.name, role: u.role, isOwner: admin, canEdit: admin, canWrite: u.role !== 'lesen', totpOn: !!u.totpOn, innen: isInnen(ipOf(req)), aussenTf: !!CFG.totpAussen, extKey: !!u.extKey, extKeyAt: u.extKeyAt || '', mailCode: mailCodeOk() && !!(u.mail || addrOk(u.login)) });
  if (p === '/api/wbs-regeln' && M === 'GET') { const j = await wbsRegeln(); return j ? json(res, 200, j) : fail(res, 502, 'wbs', 'Regelwerk nicht abrufbar (' + wbsQuelle() + ').'); }
  /* Web Push: Schlüssel holen, Gerät anmelden oder abmelden */
  if (p === '/api/push/key') return json(res, 200, { key: SECRET.vapid ? SECRET.vapid.pub : '', n: PUSH.filter(s => s.uid === u.id).length });
  if (p === '/api/push/subscribe' && M === 'POST') {
    const j = await bodyJson(req, 16384), s = j.sub || {};
    if (!s.endpoint || !/^https:\/\//.test(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth) return fail(res, 400, 'invalid_argument', 'Push-Abo unvollständig.');
    PUSH = PUSH.filter(x => x.sub.endpoint !== s.endpoint);
    PUSH.push({ id: rnd(6), uid: u.id, sub: { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, ua: String(j.ua || '').slice(0, 120), at: today() });
    pushSave(); audit(u.name, 'push an', String(j.ua || '').slice(0, 60));
    PWA.send(PUSH[PUSH.length - 1].sub, { title: CFG.name, body: 'Push ist eingeschaltet. So sehen Benachrichtigungen aus.', url: '/' }, SECRET.vapid, pushSubject()).catch(() => {});
    return json(res, 200, { ok: true });
  }
  if (p === '/api/push/unsubscribe' && M === 'POST') {
    const j = await bodyJson(req, 4096); const before = PUSH.length;
    PUSH = PUSH.filter(x => !(x.uid === u.id && (!j.endpoint || x.sub.endpoint === j.endpoint)));
    if (PUSH.length !== before) pushSave();
    return json(res, 200, { ok: true });
  }
  if (p === '/api/totp/start' && M === 'POST') {
    u.totpNew = b32enc(crypto.randomBytes(20)); saveUsers();
    const label = encodeURIComponent(CFG.name + ':' + u.login);
    return json(res, 200, { secret: u.totpNew, uri: 'otpauth://totp/' + label + '?secret=' + u.totpNew + '&issuer=' + encodeURIComponent(CFG.name) + '&algorithm=SHA1&digits=6&period=30' });
  }
  if (p === '/api/totp/confirm' && M === 'POST') {
    const j = await bodyJson(req, 4096);
    if (!u.totpNew || !totpCheck(u, j.code, u.totpNew)) return fail(res, 400, 'invalid_argument', 'Der Code stimmt nicht. Uhrzeit am Handy prüfen und den aktuellen Code eingeben.');
    u.totp = u.totpNew; delete u.totpNew; u.totpOn = true; saveUsers(); audit(u.name, '2fa eingeschaltet');
    return json(res, 200, { ok: true });
  }
  if (p === '/api/totp/off' && M === 'POST') {
    const j = await bodyJson(req, 4096);
    if (!checkPw(u, j.pw || '')) return fail(res, 400, 'invalid_argument', 'Das Passwort stimmt nicht.');
    if (CFG.totpAdmin && admin) return fail(res, 400, 'invalid_argument', 'Für Admins ist die Zwei-Faktor-Anmeldung auf diesem Server Pflicht.');
    u.totpOn = false; delete u.totp; saveUsers(); audit(u.name, '2fa ausgeschaltet');
    return json(res, 200, { ok: true });
  }
  /* Erweiterungsschlüssel: wird einmal angezeigt, der Server speichert nur den Hash */
  if (p === '/api/extkey' && M === 'POST') { const t = rnd(32); u.extKey = sha(t); u.extKeyAt = today(); saveUsers(); audit(u.name, 'erweiterungsschlüssel erzeugt'); return json(res, 200, { key: t }); }
  if (p === '/api/extkey' && M === 'DELETE') { delete u.extKey; delete u.extKeyAt; saveUsers(); audit(u.name, 'erweiterungsschlüssel gelöscht'); return json(res, 200, { ok: true }); }
  if (p === '/api/profiles') {
    const ids = String(url.searchParams.get('ids') || '').split(',').filter(Boolean), o = {};
    USERS.forEach(x => { if (!ids.length || ids.includes(x.id)) o[x.id] = { name: x.name }; });
    return json(res, 200, o);
  }
  if (p === '/api/doc') {
    const dp = url.searchParams.get('p') || '';
    if (!Core.validPath(dp)) return fail(res, 400, 'invalid_argument', 'Ungültiger Pfad');
    if (M === 'GET') { if (!canRead(u, dp)) return fail(res, 403, 'permission_denied'); const b = rechteLesen(u, dp, store.get(dp)); return json(res, 200, { exists: b != null, b }); }
    if (!canWrite(u, dp)) return fail(res, 403, 'permission_denied', 'Keine Schreibberechtigung.');
    MIET.at = 0; BILD_OK.at = 0; // Bewerbungsseite beim nächsten Aufruf neu bauen
    if (M === 'PUT') {
      const j = await bodyJson(req, (/^b\//.test(dp) ? 24 : 4) * 1048576);
      if (!j || typeof j.b !== 'object' || j.b === null) return fail(res, 400, 'invalid_argument', 'Inhalt fehlt');
      let bb; try { bb = rechteSchreiben(u, dp, j.b); } catch (e) { return fail(res, e.status || 403, 'permission_denied', e.message); }
      return json(res, 200, { seq: EPOCH + ':' + store.set(dp, bb, u.name) });
    }
    if (M === 'DELETE') { if (rekordListe(u, dp)) return fail(res, 403, 'permission_denied', 'Diese Liste löscht nur der Admin.'); return json(res, 200, { seq: EPOCH + ':' + store.del(dp, u.name) }); }
  }
  /* Mehrere Dokumente als ein Vorgang – ganz oder gar nicht (Transaktionsjournal, LIESMICH Abschnitt 24) */
  if (p === '/api/docs' && M === 'POST') {
    const j = await bodyJson(req, 32 * 1048576);
    const ops = Array.isArray(j.ops) ? j.ops : null, tx = typeof j.tx === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(j.tx) ? j.tx : '';
    if (!ops || !ops.length || ops.length > 200) return fail(res, 400, 'invalid_argument', 'Paket fehlt oder hat zu viele Dokumente');
    for (const op of ops) {
      if (!op || !Core.validPath(op.p)) return fail(res, 400, 'invalid_argument', 'Ungültiger Pfad');
      if (op.b != null && (typeof op.b !== 'object' || JSON.stringify(op.b).length > (/^b\//.test(op.p) ? 24 : 4) * 1048576)) return fail(res, 400, 'invalid_argument', 'Inhalt fehlt oder ist zu groß: ' + op.p);
      if (!canWrite(u, op.p)) return fail(res, 403, 'permission_denied', 'Keine Schreibberechtigung: ' + op.p);
    }
    for (const op of ops) { if (op.b == null) { if (rekordListe(u, op.p)) return fail(res, 403, 'permission_denied', 'Diese Liste löscht nur der Admin: ' + op.p); continue; } try { op.b = rechteSchreiben(u, op.p, op.b); } catch (e) { return fail(res, e.status || 403, 'permission_denied', e.message); } }
    const alt = tx ? txErledigt(tx) : null;
    if (alt) return json(res, 200, Object.assign({ wiederholt: true }, alt.ergebnis));
    MIET.at = 0; BILD_OK.at = 0;
    return json(res, 200, journalPaket({ tx, who: u.name, ops: ops.map(op => ({ p: op.p, b: op.b == null ? null : op.b })) }));
  }
  if (p === '/api/lease' && M === 'POST') {
    const j = await bodyJson(req, 4096);
    if (!Core.validPath(j.p || '') || !canWrite(u, j.p)) return fail(res, 403, 'permission_denied');
    return json(res, 200, store.acquire(j.p, u.id + ':' + String(j.holder || '').slice(0, 60), j.ttlMs));
  }
  if (p === '/api/col' && M === 'GET') {
    const c = url.searchParams.get('c');
    if (c !== 'c' && c !== 'd') return fail(res, 400, 'invalid_argument');
    const vb = verborgeneListen(u);
    const docs = (vb.length ? store.list(c).filter(x => !vb.includes(listeVon(c + '/' + x.id))) : store.list(c)).map(x => { const d = rechteLesen(u, c + '/' + x.id, x.data); return d === x.data ? x : Object.assign({}, x, { data: d }); });
    return json(res, 200, { seq: EPOCH + ':' + store.seq, docs, verborgen: vb });
  }
  if (p === '/api/events' && M === 'GET') return events(req, res, u);

  /* Objektablage (Abschnitt 30): Texterkennung für Scans mit Tesseract auf diesem Server – Bild oder Scan-PDF als Rohdaten, Antwort { text, seiten, dauer } */
  /* Microsoft 365 (Abschnitt 31): Abwesenheit je Person in Kalender und Abwesenheitsnotiz, Rückfall Verwaltungskalender und Text */
  if (p === '/api/m365/status' && M === 'GET') return json(res, 200, { graph: !!(CFG.mail && CFG.mail.type === 'graph'), from: (CFG.mail && CFG.mail.from) || '' });
  if (p === '/api/m365/abwesenheit' && M === 'POST') {
    if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur mit Schreibrecht.');
    const j = await bodyJson(req, 65536);
    if (!j || !/^\d{4}-\d{2}-\d{2}$/.test(String(j.von || '')) || (j.bis && !/^\d{4}-\d{2}-\d{2}$/.test(String(j.bis)))) return fail(res, 400, 'invalid_argument', 'Datum fehlt (JJJJ-MM-TT).');
    const r = await m365Abwesenheit(j);
    audit(u.name, 'm365_abwesenheit', (j.ma || '') + ' ' + j.von + '–' + (j.bis || j.von) + ' → ' + r.weg);
    return json(res, 200, r);
  }
  if (p === '/api/ocr' && M === 'GET') return json(res, 200, OCR ? OCR.info() : { aktiv: false });
  if (p === '/api/ocr' && M === 'POST') {
    if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur mit Schreibrecht.');
    if (!OCR || !OCR.aktiv()) return fail(res, 503, 'ocr_aus', 'Keine Texterkennung eingerichtet – Tesseract mit deutscher Sprachdatei in config.json › ocr eintragen oder Setup mit -Texterkennung ausführen (LIESMICH Abschnitt 30).');
    let buf; try { buf = await bodyRaw(req, 48 * 1048576); } catch (e) { return fail(res, e.status || 400, 'invalid_argument', e.message); }
    if (!buf.length) return fail(res, 400, 'invalid_argument', 'Keine Daten.');
    try { const r = await OCR.erkennen(buf, String(req.headers['content-type'] || '')); audit(u.name, 'texterkennung', r.seiten + ' Seite(n), ' + buf.length + ' Bytes, ' + r.dauer + ' ms'); return json(res, 200, r); }
    catch (e) { return fail(res, e.code === 'ocr_pdf' ? 422 : e.code === 'ocr_aus' ? 503 : 500, e.code || 'ocr_fehler', e.message); }
  }
  if (p === '/api/files' && M === 'POST') return upload(req, res, u);
  const fm = /^\/api\/files\/([a-f0-9]+)$/.exec(p);
  if (fm && (M === 'GET' || M === 'HEAD')) return download(req, res, fm[1], u); // u: Leserecht je Datei (Objektablage, Abschnitt 30)
  if (fm && M === 'DELETE') return removeFile(res, u, fm[1]);
  const fsp = /^\/api\/files\/([a-f0-9]+)\/sperre$/.exec(p);
  if (fsp && M === 'POST') { let j; try { j = await bodyJson(req, 65536); } catch (e) { return fail(res, e.status || 400, 'invalid_argument', e.message); } return sperreFile(res, u, fsp[1], j); }

  /* Tonaufnahme der Versammlung (Abschnitt 29): Teile in Text umwandeln und – nur mit Einwilligung aller Anwesenden – verschlüsselt aufbewahren.
     Anhören und Löschen dürfen Admin, Versammlungsleitung und Protokollführung der jeweiligen Versammlung. */
  if (p === '/api/ton/status' && M === 'GET') return json(res, 200, TON ? Object.assign(TON.status(), { pruefung: await TON.pruefen() }) : { aktiv: false });
  if (p === '/api/ton' || p === '/api/ton/teil') {
    if (u.role === 'portal') return fail(res, 403, 'permission_denied', 'Nur für Mitarbeiter.');
    if (!TON || !TON.aktiv()) return fail(res, 503, 'unavailable', 'Die Spracherkennung ist auf diesem Server nicht eingerichtet (server/LIESMICH.md, Abschnitt 29).');
    const etv = String(url.searchParams.get('etv') || '');
    if (!Ton.idOk(etv)) return fail(res, 400, 'invalid_argument', 'Versammlung fehlt.');
    const darf = () => { if (admin) return true; const e = tonEtv(etv); return !!(e && u.name && (e.eprot === u.name || e.eleit === u.name)); };
    if (p === '/api/ton/teil' && M === 'POST') {
      if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
      let wav; try { wav = await readBody(req, 64 * 1048576); } catch (e) { return fail(res, e.status || 400, 'too_large', 'Der Tonteil ist zu groß.'); }
      if (!Ton.wavOk(wav)) return fail(res, 415, 'invalid_argument', 'Bitte eine WAV-Datei senden (16 kHz, mono, 16 Bit).');
      const nr = +url.searchParams.get('nr') || 1, keep = url.searchParams.get('keep') === '1', wi = Ton.wavInfo(wav) || {}, dauer = Math.round(wi.dauer || +url.searchParams.get('dauer') || 0);
      let text; try { text = await TON.transkribieren(wav); } catch (e) { return fail(res, e.code === 'unavailable' ? 503 : 502, 'ton_error', e.message); }
      let gespeichert = false;
      if (keep) { try { TON.speichern(etv, nr, wav, { ab: +url.searchParams.get('ab') || 0, dauer, von: u.name }); gespeichert = true; } catch (e) { log('Tonteil speichern: ' + e.message); } }
      audit(u.name, 'tonteil', etv + ' #' + nr + ' ' + dauer + ' s' + (gespeichert ? ' aufbewahrt' : ' nur umgewandelt'));
      return json(res, 200, { text, nr, gespeichert, dauer });
    }
    if (!darf()) return fail(res, 403, 'permission_denied', 'Anhören und Löschen dürfen Admin, Versammlungsleitung und Protokollführung dieser Versammlung.');
    if (p === '/api/ton' && M === 'GET') return json(res, 200, TON.liste(etv) || { etv, teile: [] });
    if (p === '/api/ton/teil' && M === 'GET') {
      const nr = +url.searchParams.get('nr') || 0; let b;
      try { b = TON.lesen(etv, nr); } catch (e) { return fail(res, 500, 'ton_error', e.message); }
      if (!b) return fail(res, 404, 'not_found', 'Dieser Teil ist nicht (mehr) vorhanden.');
      audit(u.name, 'ton angehört', etv + ' #' + nr);
      return send(res, 200, b, 'audio/wav', { 'Content-Disposition': 'inline; filename="teil-' + nr + '.wav"' });
    }
    if (p === '/api/ton' && M === 'DELETE') { const ok = TON.loeschen(etv); audit(u.name, 'ton gelöscht', etv + (ok ? '' : ' (nichts vorhanden)')); return json(res, 200, { ok: true, geloescht: ok }); }
    return fail(res, 405, 'invalid_argument', 'Nicht vorgesehen.');
  }

  /* KI für die App: Stand und Anfragen (alle Mitarbeiter; Werkzeuge führt die App selbst aus) */
  if (p === '/api/ki/status' && M === 'GET') return json(res, 200, KI ? await KI.status(false) : { quelle: 'aus', grund: 'Die KI ist in diesem Modus nicht aktiv.' });
  if (p === '/api/ki/chat' && M === 'POST') {
    if (!KI) return fail(res, 503, 'unavailable', 'Die KI ist in diesem Modus nicht aktiv.');
    if (kiZuViel(u.id)) return fail(res, 429, 'rate_limited', 'Zu viele KI-Anfragen in kurzer Zeit. Bitte kurz warten.');
    const j = kiReq(await bodyJson(req, 2 * 1048576));
    try { return json(res, 200, await KI.chat(j)); }
    catch (e) { return fail(res, e.code === 'not_granted' ? 403 : e.code === 'rate_limited' ? 429 : 502, e.code || 'ki_error', e.message); }
  }
  if (p === '/api/mcp/tools' && M === 'GET') return json(res, 200, toolList());
  if (p === '/api/mcp' && M === 'POST') {
    if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
    const j = await bodyJson(req, 24 * 1048576); // E-Mail mit Anhängen (E-Rechnung als XML und PDF)
    try { return json(res, 200, await mcpCall(String(j.server || ''), String(j.tool || ''), j.input, u.name)); }
    catch (e) { return fail(res, 502, e.code || 'tool_error', e.message); }
  }

  if (p === '/api/password' && M === 'POST') {
    const j = await bodyJson(req, 4096);
    if (!checkPw(u, j.old || '')) return fail(res, 400, 'invalid_argument', 'Das bisherige Passwort stimmt nicht.');
    if (!pwOk(j.pw)) return fail(res, 400, 'invalid_argument', 'Das neue Passwort braucht mindestens 10 Zeichen.');
    setPw(u, j.pw); saveUsers(); audit(u.name, 'passwort geändert');
    return json(res, 200, { ok: true });
  }
  /* Rechnungsnummern: fortlaufend je Reihe und Jahr, nur hier vergeben, damit auch bei mehreren Browsern keine Nummer doppelt entsteht.
     min = höchste Nummer, die die App schon kennt (ältere Rechnungen aus der Zeit vor der Serververgabe). Lesen und Schreiben passieren
     ohne Unterbrechung (kein await dazwischen), deshalb können zwei gleichzeitige Anfragen nie dieselbe Nummer bekommen. */
  if (p === '/api/nummer' && M === 'POST') {
    if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
    const j = await bodyJson(req, 1024), reihe = String(j.reihe || 'RE').toUpperCase(), jahr = String(j.jahr || new Date().getFullYear());
    if (!/^[A-Z]{1,6}(-[A-Z0-9]{1,12})?$/.test(reihe) || !/^\d{4}$/.test(jahr)) return fail(res, 400, 'invalid_argument', 'Reihe oder Jahr ungültig.');
    const k = reihe + '-' + jahr, min = Math.max(0, Math.min(999999, Math.floor(+j.min || 0)));
    const n = readJson(P.nummern, {}); n[k] = Math.max(+n[k] || 0, min) + 1; writeJson(P.nummern, n);
    audit(u.name, 'rechnungsnummer', k + '-' + String(n[k]).padStart(4, '0'));
    return json(res, 200, { nr: n[k], text: k + '-' + String(n[k]).padStart(4, '0') });
  }
  if (p === '/api/status' && M === 'GET') {
    const st = readJson(P.status, {});
    return json(res, 200, { version: VERSION, docs: store.docs.size, files: filesInfo(), mail: mailName() || 'nicht eingerichtet', nightly: CFG.nightly, last: st.last || null, backup: st.backup || '', sicherung: st.sicherung || null, ueberwachung: statusUeberwachung(admin), protokoll: st.protokoll || null, ton: TON ? TON.status() : null, inbox: CFG.inbox.type === 'aus' ? 'nicht eingerichtet' : (st.inbox ? (st.inbox.ok ? 'zuletzt ' + st.inbox.at + ' (' + st.inbox.n + ' neu)' : 'Fehler ' + st.inbox.at + ': ' + st.inbox.fehler) : 'noch nicht abgerufen'), queue: INBOX.length });
  }
  /* Portal-Liste und Veröffentlichen dürfen auch Mitarbeiter (die Rechte prüft die Route selbst), alles Weitere ab hier ist Admin-Sache */
  if (!admin && !(p === '/api/portale' && M === 'GET') && !(p === '/api/portale/publish' && M === 'POST')) return fail(res, 403, 'permission_denied', 'Nur für Admins.');
  if (p === '/api/pruefen' && M === 'POST') return json(res, 200, await nightlyCheck('manuell'));
  /* Sicherung und Zweitkopie jetzt schreiben (Abschnitt 28) */
  if (p === '/api/sicherung' && M === 'POST') {
    let s; try { s = backup(); } catch (e) { return json(res, 200, { ok: false, fehler: e.message, ueberwachung: ueberwachungLauf('hand') }); }
    const z = await filesBackup();
    audit(u.name, 'sicherung von hand', s.name + (z ? (z.ok ? ', Zweitkopie: ' + z.dateien + ' Dateien' : ', Zweitkopie fehlgeschlagen: ' + z.fehler) : ''));
    return json(res, 200, { ok: true, sicherung: s, zweitkopie: z, ueberwachung: ueberwachungLauf('hand') });
  }
  /* Vollständiger Datenexport als ZIP (Exit-Garantie, LIESMICH Abschnitt 27): Ordnerstruktur mit CSV, JSON, Texten, Dateien und Inhaltsverzeichnis */
  if (p === '/api/export' && M === 'GET') {
    if (EXPORT_LAEUFT) return fail(res, 429, 'busy', 'Ein Export läuft gerade. Bitte kurz warten.');
    EXPORT_LAEUFT = true;
    const oben = 'Export-' + Export.stempel(), name = Export.sicher(CFG.name || 'Hausverwaltung', 60).replace(/\s+/g, '-') + '-' + oben + '.zip';
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/zip', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name), 'Cache-Control': 'no-store' }, SEC_HEADERS));
    try {
      const r = await Export.exportieren(exportOptionen(u.name, { strom: res, oben }));
      audit(u.name, 'export', 'Datenexport als ZIP: ' + r.listen + ' Listen, ' + r.datensaetze + ' Datensätze, ' + r.dokumente + ' Dateien, ' + r.dateien + ' Dateien im Archiv (' + (r.zipBytes / 1048576).toFixed(1) + ' MB)');
    } catch (e) { log('Export abgebrochen: ' + e.message); audit(u.name, 'export abgebrochen', e.message); try { res.destroy(); } catch (x) { /* schon zu */ } }
    finally { EXPORT_LAEUFT = false; }
    return;
  }
  /* Bankzugänge */
  /* Immobilienportale: Zugänge (nur Admin) und Veröffentlichen (alle, die schreiben dürfen) */
  if (p === '/api/fernwartung' || p.startsWith('/api/fernwartung/')) {
    if (!FERN) return fail(res, 503, 'unavailable', 'Die Fernwartung ist in diesem Modus nicht aktiv.');
    let m;
    try {
      if (p === '/api/fernwartung' && M === 'GET') return json(res, 200, FERN.status());
      if (p === '/api/fernwartung' && M === 'PUT') return json(res, 200, FERN.setzen(await bodyJson(req, 4096), u.name));
      if (p === '/api/fernwartung/vorschau' && M === 'GET') return json(res, 200, FERN.diagnose('Vorschau'));
      if (p === '/api/fernwartung/diagnose' && M === 'POST') { await FERN.diagnoseSenden(u.name); return json(res, 200, { text: 'Diagnose an die Zentrale gesendet.' }); }
      if (p === '/api/fernwartung/abfrage' && M === 'POST') { const r = await FERN.abfrage(); return json(res, 200, { text: 'Zentrale gefragt' + (r && r.neueBefehle ? ', ' + r.neueBefehle + ' neue Befehle' : '') + '.' }); }
      if ((m = /^\/api\/fernwartung\/befehl\/([\w-]+)$/.exec(p)) && M === 'POST') { const j = await bodyJson(req, 1024); return json(res, 200, await FERN.entscheiden(m[1], !!j.freigeben, u.name)); }
      if (p === '/api/fernwartung/support' && M === 'POST') return json(res, 200, FERN.supportFreigeben(await bodyJson(req, 2048), u.name));
      if ((m = /^\/api\/fernwartung\/support\/([\w-]+)$/.exec(p)) && M === 'DELETE') return json(res, 200, FERN.beenden(m[1], u.name, 'beendet', 'vom Kunden beendet'));
      if (p === '/api/fernwartung/anfrage' && M === 'POST') return json(res, 200, FERN.anfrage(await bodyJson(req, 8192), u.name));
    } catch (e) { return fail(res, 400, 'fernwartung', e.message); }
    return fail(res, 405, 'method', 'Methode nicht erlaubt.');
  }
  if (p === '/api/ki' || p.startsWith('/api/ki/')) {
    if (!KI) return fail(res, 503, 'unavailable', 'Die KI ist in diesem Modus nicht aktiv.');
    try {
      if (p === '/api/ki' && M === 'GET') { const c = readJson(path.join(DATA, 'ki.json'), {}); return json(res, 200, Object.assign(await KI.status(true), { cfgTag: c.tagModell || '', cfgNacht: c.nachtModell || '' })); }
      if (p === '/api/ki' && M === 'PUT') { kiSetzen(await bodyJson(req, 8192), u.name); await KI.messen(); return json(res, 200, await KI.status(true)); }
      if (p === '/api/ki/messen' && M === 'POST') { const z = await KI.modelleHolen(); await KI.messen(); return json(res, 200, { text: 'gemessen' + (z ? ', Modellliste der Zentrale geholt' : '') }); }
      if (p === '/api/ki/nacht' && M === 'POST') { const r = await KI.nachtlauf({ jetzt: true }); return json(res, 200, r); }
      if (p === '/api/ki/laden' && M === 'POST') { const j = await bodyJson(req, 4096); return json(res, 200, KI.laden(String(j.modell || ''), u.name)); }
      if (p === '/api/ki/test' && M === 'POST') { const r = await KI.chat({ messages: [{ role: 'user', content: 'Antworte mit einem kurzen deutschen Satz: Bist du bereit?' }] }); return json(res, 200, { text: String(r.text || '').slice(0, 300), modell: r.modell, quelle: r.quelle }); }
    } catch (e) { return fail(res, 400, e.code || 'ki', e.message); }
    return fail(res, 405, 'method', 'Methode nicht erlaubt.');
  }
  if (p === '/api/zentrale' || p === '/api/zentrale/melden') {
    if (!admin) return fail(res, 403, 'forbidden', 'Nur für Admins.');
    if (!ZENTRALE) return fail(res, 503, 'unavailable', 'Die Verbindung zur Zentrale ist in diesem Modus nicht aktiv.');
    try {
      if (p === '/api/zentrale' && M === 'GET') return json(res, 200, { status: ZENTRALE.status(), vorschau: ZENTRALE.vorschau() });
      if (p === '/api/zentrale' && M === 'PUT') return json(res, 200, ZENTRALE.setzen(await bodyJson(req, 8192), u.name));
      if (p === '/api/zentrale/melden' && M === 'POST') return json(res, 200, await ZENTRALE.melden(u.name));
    } catch (e) { return fail(res, 400, 'zentrale', e.message); }
    return fail(res, 405, 'method', 'Methode nicht erlaubt.');
  }
  if (p === '/api/zugang' || p === '/api/zugang/zertifikat') {
    if (!admin) return fail(res, 403, 'forbidden', 'Nur für Admins.');
    if (!ZUGANG) return fail(res, 503, 'unavailable', 'Zugang von außen ist in diesem Modus nicht aktiv.');
    if (p === '/api/zugang' && M === 'GET') return json(res, 200, ZUGANG.status());
    try {
      if (p === '/api/zugang' && M === 'PUT') return json(res, 200, await ZUGANG.setzen(await bodyJson(req, 16384), u.name));
      if (p === '/api/zugang/zertifikat' && M === 'POST') { await ZUGANG.bestellen(u.name); return json(res, 200, ZUGANG.status()); }
    } catch (e) { return fail(res, 400, 'zugang', e.message); }
    return fail(res, 405, 'method', 'Methode nicht erlaubt.');
  }
  if (p.startsWith('/api/portale')) {
    try {
      if (p === '/api/portale' && M === 'GET') { const l = PORTALE.list(); return json(res, 200, admin ? l : { konten: l.konten, inserate: l.inserate, log: [] }); }
      if (p === '/api/portale/publish' && M === 'POST') {
        if (u.role === 'lesen') return fail(res, 403, 'forbidden', 'Nur mit Schreibrecht.');
        const j = await bodyJson(req, 48 * 1048576);
        if (j.aktion !== 'offline' && !insDarf(u)) return fail(res, 403, 'forbidden', 'Veröffentlichen dürfen nur Admins und Mitarbeiter mit dem Recht „Inserate veröffentlichen“ (Firma › Mitarbeiter). Lege das Inserat zur Veröffentlichung vor.');
        const r = await PORTALE.publish(Object.assign({}, j, { who: u.name }));
        const t = Object.keys(r.ergebnis).map(k => k + ': ' + (r.ergebnis[k].ok ? r.ergebnis[k].st : 'Fehler')).join(', ');
        audit(u.name, 'portale ' + (j.aktion === 'offline' ? 'deaktiviert' : 'veröffentlicht'), String(j.exid || '') + ' ' + t);
        return json(res, 200, r);
      }
      if (!admin) return fail(res, 403, 'forbidden', 'Nur für Admins.');
      if (p === '/api/portale' && M === 'POST') { const r = PORTALE.add(await bodyJson(req, 16384)); audit(u.name, 'portalzugang angelegt', r.portalName + ' ' + r.name); return json(res, 200, r); }
      const pm = /^\/api\/portale\/([a-f0-9]{12})(?:\/(pruefen|is24start|is24finish))?$/.exec(p);
      if (pm && pm[2] === 'pruefen' && M === 'POST') return json(res, 200, await PORTALE.pruefen(pm[1]));
      if (pm && pm[2] === 'is24start' && M === 'POST') return json(res, 200, await PORTALE.is24Start(pm[1]));
      if (pm && pm[2] === 'is24finish' && M === 'POST') { const j = await bodyJson(req, 4096); const r = await PORTALE.is24Finish(pm[1], j.verifier); audit(u.name, 'portalzugang freigegeben', pm[1]); return json(res, 200, r); }
      if (pm && !pm[2] && M === 'PATCH') { const r = PORTALE.update(pm[1], await bodyJson(req, 16384)); audit(u.name, 'portalzugang geändert', r.portalName + ' ' + r.name); return json(res, 200, r); }
      if (pm && !pm[2] && M === 'DELETE') { PORTALE.remove(pm[1]); audit(u.name, 'portalzugang gelöscht', pm[1]); return json(res, 200, { ok: true }); }
      return fail(res, 404, 'not_found');
    } catch (e) { return fail(res, e.status || 400, 'portal_error', e.message); }
  }
  if (p.startsWith('/api/bank')) {
    try {
      if (p === '/api/bank' && M === 'GET') return json(res, 200, { conns: BANK.list(), product: !!CFG.fintsProduct, every: CFG.bankEveryHours });
      if (p === '/api/bank' && M === 'POST') { const r = BANK.add(await bodyJson(req, 16384)); audit(u.name, 'bankzugang angelegt', r.name + ' (' + r.typ + ')'); return json(res, 200, r); }
      const jm = /^\/api\/bank\/job\/([a-f0-9]{16})(?:\/(tan|abbrechen|antwort))?$/.exec(p);
      if (jm && M === 'GET' && !jm[2]) { const s = BANK.jobState(jm[1]); return s ? json(res, 200, s) : fail(res, 404, 'not_found'); }
      if (jm && M === 'POST' && jm[2] === 'tan') { BANK.jobTan(jm[1], (await bodyJson(req, 4096)).tan); return json(res, 200, { ok: true }); }
      if (jm && M === 'POST' && jm[2] === 'antwort') { const a = (await bodyJson(req, 4096)).ok; BANK.jobAnswer(jm[1], a); if (a) audit(u.name, 'empfängerprüfung bestätigt', jm[1]); return json(res, 200, { ok: true }); }
      /* Zahlung einreichen: nur Admins, mit erneuter Eingabe des Passworts (und des Codes, wenn Zwei-Faktor eingerichtet ist) */
      const zm = /^\/api\/bank\/([a-f0-9]{12})\/zahlung$/.exec(p);
      if (zm && M === 'POST') {
        const j = await bodyJson(req, 4 * 1048576), ip = ipOf(req);
        if (tooMany(ip)) return fail(res, 429, 'resource_exhausted', 'Zu viele Versuche. Bitte 15 Minuten warten.');
        if (!checkPw(u, j.pw)) { failTry(ip); return fail(res, 403, 'permission_denied', 'Das Passwort stimmt nicht.'); }
        if (u.totpOn && !totpCheck(u, j.code)) { failTry(ip); return fail(res, 403, 'permission_denied', 'Der Code der Authenticator-App stimmt nicht.'); }
        const r = BANK.pay(zm[1], j.xml, u.name);
        audit(u.name, 'zahlung eingereicht', r.art + ', ' + r.n + ' Posten, ' + r.sum.toFixed(2) + ' EUR von ' + r.own + ' über ' + zm[1]);
        return json(res, 200, r);
      }
      if (jm && M === 'POST' && jm[2] === 'abbrechen') { BANK.jobCancel(jm[1]); return json(res, 200, { ok: true }); }
      const bm = /^\/api\/bank\/([a-f0-9]{12})(?:\/([a-z]+))?$/.exec(p);
      if (bm && !bm[2] && M === 'PATCH') { const r = BANK.update(bm[1], await bodyJson(req, 16384)); audit(u.name, 'bankzugang geändert', r.name); return json(res, 200, r); }
      if (bm && !bm[2] && M === 'DELETE') { BANK.remove(bm[1]); audit(u.name, 'bankzugang gelöscht', bm[1]); return json(res, 200, { ok: true }); }
      if (bm && bm[2] && M === 'POST') { const r = await BANK.action(bm[1], bm[2], await bodyJson(req, 16384)); audit(u.name, 'bank ' + bm[2], bm[1]); return json(res, 200, r); }
    } catch (e) { return fail(res, 400, 'bank_error', e.message); }
    return fail(res, 404, 'not_found');
  }
  if (p === '/api/users' && M === 'GET') return json(res, 200, USERS.map(x => ({ id: x.id, name: x.name, login: x.login, role: x.role, disabled: !!x.disabled, totpOn: !!x.totpOn })));
  if (p === '/api/users' && M === 'POST') {
    const j = await bodyJson(req, 4096), pw = genPw();
    try { const n = addUser(j.login, j.name, j.role, pw); audit(u.name, 'benutzer angelegt', n.login + ' ' + n.role); return json(res, 200, { id: n.id, pw }); }
    catch (e) { return fail(res, 400, 'invalid_argument', e.message); }
  }
  const um = /^\/api\/users\/([a-z0-9]+)$/.exec(p);
  if (um && M === 'PATCH') {
    const x = USERS.find(y => y.id === um[1]), j = await bodyJson(req, 4096);
    if (!x) return fail(res, 404, 'not_found');
    const admins = USERS.filter(y => y.role === 'admin' && !y.disabled);
    if (x.role === 'admin' && admins.length === 1 && ((j.role && j.role !== 'admin') || j.disabled)) return fail(res, 400, 'invalid_argument', 'Der letzte Admin kann nicht herabgestuft oder gesperrt werden.');
    let out = { ok: true };
    if (j.role) { if (!ROLES.includes(j.role) || x.role === 'portal') return fail(res, 400, 'invalid_argument', 'Die Rolle eines Portal-Zugangs lässt sich nicht ändern.'); x.role = j.role; }
    if (j.disabled != null) { x.disabled = !!j.disabled; if (x.disabled) for (const [k, s] of SESS) if (s.uid === x.id) SESS.delete(k); saveSess(); }
    if (j.reset) { const pw = genPw(); setPw(x, pw); out = { ok: true, pw }; for (const [k, s] of SESS) if (s.uid === x.id) SESS.delete(k); saveSess(); }
    saveUsers(); audit(u.name, 'benutzer geändert', x.login + ' ' + JSON.stringify({ role: j.role, disabled: j.disabled, reset: !!j.reset }));
    return json(res, 200, out);
  }
  return fail(res, 404, 'not_found');
}

/* ---------------- Befehlszeile ---------------- */
let EXPORT_LAEUFT = false;
const exportOptionen = (von, ziel) => ({ D: Core.docsToD(store), dateienOrdner: P.files, protokollOrdner: PROT.dir, benutzer: USERS, name: CFG.name, version: VERSION, von, log, ziel });
/* Läuft auf dem eingestellten Port schon ein Server? (Befehle, die Daten ändern, dürfen dann nicht laufen) */
/* Wiederherstellung aus einer Sicherungsdatei (Abschnitt 28): nur bei gestopptem Server, mit Rückfrage, vorher wird der Ist-Stand gesichert.
   Jede Änderung läuft über den Dokumentenspeicher und damit über die Hash-Kette; der alte Stand bleibt als vor-wiederherstellung-….json.gz erhalten. */
async function wiederherstellen(args) {
  const datei = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--dateien'), ja = args.includes('--ja'), alles = args.includes('--alles'), di = args.indexOf('--dateien');
  const dateienVon = di >= 0 && args[di + 1] ? path.resolve(args[di + 1]) : '';
  const stopp = m => { console.error(m); process.exitCode = 1; };
  if (!datei) return stopp('Aufruf: node server.js wiederherstellen <Sicherungsdatei> [--ja] [--alles] [--dateien <Ordner>]\n  Sicherungsdatei  data/backups/sicherung-JJJJ-MM-TT.json.gz oder die verschlüsselte Kopie (.enc; "backupKey" muss in config.json stehen)\n  --ja             ohne Rückfrage\n  --alles          auch Benutzer, Schlüssel und Einstellungsdateien (users.json, secret.json, bank.json, …) überschreiben\n  --dateien        hochgeladene Dateien aus diesem Ordner zurückholen (ohne Angabe: der Ordner files neben der Sicherung)');
  if (AUDIT_UMLEITEN) return stopp('Der Server läuft gerade. Bitte zuerst den Dienst stoppen (Windows: Dienste › Hausverwaltung › Beenden, Linux: systemctl stop hausverwaltung), dann wiederherstellen.');
  const q = path.resolve(datei); if (!fs.existsSync(q)) return stopp('Datei nicht gefunden: ' + q);
  let s; try { s = Sicherung.sicherungLesen(q, BACKUP_KEY()); } catch (e) { return stopp(e.message); }
  const frisch = !USERS.length && !store.docs.size, hash = b => Protokoll.inhaltHash(b);
  const docsNeu = Object.keys(s.docs).filter(p => Core.validPath(p)), vorhanden = new Set(store.docs.keys());
  let gleich = 0, geaendert = 0, neu = 0; for (const p of docsNeu) { if (!vorhanden.has(p)) neu++; else if (hash(store.docs.get(p)) === hash(s.docs[p])) gleich++; else geaendert++; }
  const weg = [...vorhanden].filter(p => !Object.prototype.hasOwnProperty.call(s.docs, p));
  const extra = s.dateien && typeof s.dateien === 'object' ? Object.keys(s.dateien).filter(f => /^[\w.-]+\.json$/.test(f) && !/^(sessions|status)\.json$/.test(f)) : [];
  const extraSchreiben = alles || frisch ? extra : extra.filter(f => !fs.existsSync(path.join(DATA, f)));
  const daneben = path.resolve(path.dirname(q), '..', 'files'), filesVon = dateienVon || (fs.existsSync(daneben) && daneben !== P.files ? daneben : '');
  console.log('Sicherung: ' + q + '\n  erstellt ' + String(s.at || '?').replace('T', ' ').slice(0, 19) + (s.name ? ' von „' + s.name + '“' : '') + (s.version ? ' (Version ' + s.version + ')' : '') + ', Format ' + (s.v || 1) + (s.anlass ? ', ' + s.anlass : '')
    + '\n  Dokumente: ' + docsNeu.length + ' in der Sicherung, ' + store.docs.size + ' im Datenordner → ' + neu + ' kommen hinzu, ' + geaendert + ' werden ersetzt, ' + gleich + ' sind gleich, ' + weg.length + ' werden gelöscht'
    + '\n  Ereignisse: ' + (Array.isArray(s.events) ? s.events.length : 0)
    + (extra.length ? '\n  Einstellungsdateien: ' + extra.join(', ') + '\n    → ' + (alles ? 'alle werden überschrieben (--alles)' : frisch ? 'leerer Datenordner, alle werden übernommen' : extraSchreiben.length ? 'nur fehlende werden angelegt: ' + extraSchreiben.join(', ') + ' (alle mit --alles)' : 'bleiben unverändert (alle mit --alles)') : '')
    + '\n  Hochgeladene Dateien: ' + (filesVon ? 'fehlende werden aus ' + filesVon + ' zurückgeholt' : 'kein Ordner angegeben, bleiben wie sie sind')
    + '\nDer jetzige Stand wird vorher nach data/backups/vor-wiederherstellung-….json.gz gesichert.');
  if (!ja) {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    const antwort = await new Promise(r => { rl.on('close', () => r('')); rl.question('Wiederherstellen? (ja/nein) ', a => { rl.close(); r(String(a || '').trim().toLowerCase()); }); });
    if (antwort !== 'ja' && antwort !== 'j') { console.log('Abgebrochen, nichts geändert.'); return; }
  }
  /* 1. Ist-Stand sichern */
  const t0 = Date.now(), vorName = 'vor-wiederherstellung-' + Export.stempel() + '.json.gz';
  writeAtomic(path.join(P.backups, vorName), sicherungInhalt({ anlass: 'Ist-Stand vor der Wiederherstellung aus ' + path.basename(q) }).inhalt);
  console.log('Ist-Stand gesichert: data/backups/' + vorName);
  /* 2. Dokumente über den Speicher: Dateien und Hash-Kette bleiben stimmig */
  audit('Befehlszeile', 'wiederherstellung begonnen', path.basename(q) + ' vom ' + String(s.at || '').replace('T', ' ').slice(0, 19) + '; Ist-Stand in ' + vorName);
  for (const p of weg) store.del(p, 'Wiederherstellung');
  for (const p of docsNeu) { if (vorhanden.has(p) && hash(store.docs.get(p)) === hash(s.docs[p])) continue; store.set(p, s.docs[p], 'Wiederherstellung'); }
  /* 3. Ereignisse, Nummernkreise, Einstellungsdateien */
  if (Array.isArray(s.events)) writeJson(P.events, s.events);
  for (const f of extraSchreiben) {
    if (f === 'nummern.json' && !alles && fs.existsSync(P.nummern)) { const ist = readJson(P.nummern, {}), soll = s.dateien[f] || {}; for (const k of Object.keys(soll)) if (typeof soll[k] === 'number' && (typeof ist[k] !== 'number' || soll[k] > ist[k])) ist[k] = soll[k]; writeJson(P.nummern, ist); continue; }
    writeJson(path.join(DATA, f), s.dateien[f]);
  }
  /* 4. Hochgeladene Dateien (fehlende) */
  let fz = null; if (filesVon) { fz = await Sicherung.dateienZurueck(filesVon, P.files, BACKUP_KEY()); fz.fehler.forEach(m => console.log('  Datei nicht zurückgeholt: ' + m)); }
  const r = { datei: path.basename(q), stand: s.at || '', zeit: new Date().toISOString(), dokumente: docsNeu.length, neu, geaendert, geloescht: weg.length, einstellungsdateien: extraSchreiben, dateien: fz ? fz.n : 0, vorher: vorName, dauer: Math.round((Date.now() - t0) / 1000) + ' s' };
  audit('Befehlszeile', 'wiederherstellung', JSON.stringify(r));
  const st = readJson(P.status, {}); st.wiederherstellung = r; writeJson(P.status, st);
  console.log('Wiederhergestellt: ' + docsNeu.length + ' Dokumente (' + neu + ' neu, ' + geaendert + ' ersetzt, ' + weg.length + ' gelöscht), ' + extraSchreiben.length + ' Einstellungsdateien' + (fz ? ', ' + fz.n + ' Dateien zurückgeholt (' + fz.uebersprungen + ' waren schon da)' : '') + ' in ' + r.dauer + '.\nJetzt den Server wieder starten; die Browser laden den Stand beim nächsten Öffnen.');
}
function serverLaeuft() {
  return new Promise(r => {
    const host = CFG.host === '0.0.0.0' || CFG.host === '::' ? '127.0.0.1' : CFG.host, s = net.connect({ host, port: CFG.port });
    const t = setTimeout(() => { s.destroy(); r(false); }, 1500);
    s.on('connect', () => { clearTimeout(t); s.destroy(); r(true); });
    s.on('error', () => { clearTimeout(t); r(false); });
  });
}
async function cli(a) {
  const [c, x, y, z] = a;
  if (c && await serverLaeuft()) { AUDIT_UMLEITEN = true; if (c !== 'benutzer-liste') console.log('Hinweis: Der Server läuft gerade. Einträge ins Änderungsprotokoll schreibt nur er; dieser Befehl wird dort nicht vermerkt.'); }
  if (c === 'export') {
    const ziel = path.resolve(x || path.join(DATA, 'export')), zip = /\.zip$/i.test(ziel), oben = 'Export-' + Export.stempel();
    let r;
    if (zip) { fs.mkdirSync(path.dirname(ziel), { recursive: true }); r = await Export.exportieren(exportOptionen('Befehlszeile', { strom: fs.createWriteStream(ziel), oben })); r.pfad = ziel; }
    else r = await Export.exportieren(exportOptionen('Befehlszeile', { ordner: path.join(ziel, oben) }));
    audit('Befehlszeile', 'export', 'Datenexport nach ' + r.pfad + ': ' + r.listen + ' Listen, ' + r.datensaetze + ' Datensätze, ' + r.dokumente + ' Dateien');
    console.log('Export geschrieben: ' + r.pfad + '\n' + r.listen + ' Listen mit ' + r.datensaetze + ' Datensätzen, ' + r.dokumente + ' hochgeladene Dateien, ' + r.dateien + ' Dateien insgesamt (' + (r.bytes / 1048576).toFixed(1) + ' MB). Inhaltsverzeichnis: INHALT.md');
    return true;
  }
  if (c === 'benutzer-anlegen') {
    const pw = genPw();
    try { const u = addUser(x, y, z || 'mitarbeiter', pw); console.log('Angelegt: ' + u.login + ' (' + u.role + ')\nStartpasswort: ' + pw); }
    catch (e) { console.error(e.message); process.exitCode = 1; }
    return true;
  }
  if (c === 'passwort-neu') {
    const u = USERS.find(v => v.login === String(x || '').toLowerCase());
    if (!u) { console.error('Unbekannter Anmeldename.'); process.exitCode = 1; return true; }
    const pw = genPw(); setPw(u, pw); saveUsers(); console.log('Neues Passwort für ' + u.login + ': ' + pw + '\n(Läuft der Server gerade, bitte neu starten.)');
    return true;
  }
  if (c === '2fa-aus') {
    const u = USERS.find(v => v.login === String(x || '').toLowerCase());
    if (!u) { console.error('Unbekannter Anmeldename.'); process.exitCode = 1; return true; }
    u.totpOn = false; delete u.totp; delete u.totpNew; saveUsers(); audit('Befehlszeile', '2fa ausgeschaltet', u.login); console.log('Zwei-Faktor-Anmeldung für ' + u.login + ' ausgeschaltet. (Läuft der Server gerade, bitte neu starten.)');
    return true;
  }
  if (c === 'benutzer-liste') { USERS.forEach(u => console.log(u.login.padEnd(24) + u.role.padEnd(13) + (u.disabled ? 'gesperrt  ' : '') + u.name)); return true; }
  if (c === 'pruefen') { const r = await nightlyCheck('befehl'); console.log(JSON.stringify(r, null, 1)); return true; }
  if (c === 'dateien-pruefen') { const r = await dateienPruefen('befehl', { nurLesen: AUDIT_UMLEITEN }); console.log(JSON.stringify(r, null, 1)); if (!r.ok) process.exitCode = 2; return true; }
  if (c === 'sicherung') {
    const r = backup(), z = await filesBackup();
    console.log('Sicherung geschrieben: data/backups/' + r.name + ' (' + r.dokumente + ' Dokumente, ' + r.dateien + ' Einstellungsdateien, ' + Math.round(r.bytes / 1024) + ' KB)' + (z ? '\nZweitkopie: ' + (z.ok ? z.dateien + ' neue oder veränderte Dateien nach ' + z.ziel + (z.verschluesselt ? ' (verschlüsselt)' : ' (unverschlüsselt)') : 'fehlgeschlagen – ' + z.fehler) : '\nKeine Zweitkopie eingerichtet ("filesBackupDir" in config.json).'));
    return true;
  }
  if (c === 'sicherungsschluessel') { console.log('Neuer Schlüssel für die verschlüsselte Zweitkopie. In config.json als "backupKey" eintragen und getrennt vom Server aufbewahren (Passwortverwalter, Tresor):\n\n' + Sicherung.neuerSchluessel() + '\n\nOhne diesen Schlüssel lässt sich die Zweitkopie nicht lesen. Ein Wechsel des Schlüssels verschlüsselt neue Dateien neu; alte Kopien bleiben mit dem alten Schlüssel lesbar.'); return true; }
  if (c === 'ueberwachung') { const u = AUDIT_UMLEITEN ? ueberwachung() : ueberwachungLauf('befehl'); console.log(JSON.stringify(u, null, 1)); if (u && u.warnungen.length) process.exitCode = 2; return true; }
  if (c === 'entschluesseln') {
    if (!x) { console.error('Aufruf: node server.js entschluesseln <Datei.enc> [Ziel]'); process.exitCode = 1; return true; }
    const q = path.resolve(x), ziel = path.resolve(y || (/\.enc$/i.test(q) ? q.slice(0, -4) : q + '.entschluesselt'));
    try { await Sicherung.entschluesseln(BACKUP_KEY(), q, ziel); console.log('Entschlüsselt nach ' + ziel); } catch (e) { console.error(e.message); process.exitCode = 1; }
    return true;
  }
  if (c === 'wiederherstellen') { await wiederherstellen(a.slice(1)); return true; }
  if (c === 'bank') { const n = await BANK.runAll(0); console.log(n + ' neue Buchungen abgerufen.'); if (n) { const r = await processInbox(); console.log(r.n + ' Einträge verarbeitet.'); } return true; }
  if (c === 'postfach') { const n = await pollMail(); scanBankDir(); console.log(n + ' neue E-Mail(s) abgeholt, ' + INBOX.length + ' Einträge warten.'); const r = await processInbox(); console.log(r.n + ' verarbeitet.'); return true; }
  if (c) { console.error('Unbekannter Befehl: ' + c); process.exitCode = 1; return true; }
  return false;
}

(async () => {
  if (await cli(process.argv.slice(2))) { clearTimeout(sessT); writeJson(P.sessions, Object.fromEntries(SESS)); return; }
  const serve = (req, res) => {
    handle(req, res).catch(e => {
      if (!res.headersSent) fail(res, e.status || 500, e.status === 413 ? 'too_large' : 'internal', e.status ? e.message : 'Interner Fehler');
      if (!e.status) log('Fehler bei ' + req.method + ' ' + req.url.split('?')[0] + ': ' + (e.stack || e.message));
    });
  };
  const server = http.createServer(serve);
  /* Zugang von außen: eigene https-Verbindungen (Portfreigabe oder Tunnel), gleiche Verarbeitung; publicUrl folgt der Adresse, wenn sie in config.json leer ist */
  ZUGANG = Zugang.create({ dataDir: DATA, log, audit, handler: serve });
  { let pub = CFG.publicUrl || ''; Object.defineProperty(CFG, 'publicUrl', { get: () => pub || ZUGANG.url(), set: v => { pub = v; }, enumerable: true, configurable: true }); }
  ZUGANG.start();
  /* gemeldet wird die installierte Paketversion (app\version.json aus Release.ps1, dieselbe Zählung wie beim Update), sonst die Programmversion */
  const paketVersion = (() => { try { return String(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'version.json'), 'utf8').replace(/^\uFEFF/, '')).version || ''); } catch (e) { return ''; } })();
  ZENTRALE = Meldung.create({ dataDir: DATA, vorgabeUrl: CFG.zentrale || '', schluesselDatei: CFG.lizenzSchluessel || undefined, version: paketVersion || VERSION, log, anker: a => PROT.ankerSetzen(a), audit, bericht: zentraleBericht });
  ZENTRALE.start();
  KI = Ki.create({ dataDir: DATA, log, audit, cfg: kiCfg, zentraleUrl: () => (ZENTRALE && ZENTRALE.status().url) || CFG.zentrale || '',
    lizenzKi: () => { const l = ZENTRALE && ZENTRALE.lizenz(); return l && l.zustand === 'gueltig' && l.daten ? (l.daten.ki || null) : null; },
    daten: () => Core.docsToD(store),
    hinweis: x => { inboxAdd([Object.assign({ quelle: 'hinweis', datum: today(), von: '', name: 'KI-Nachtprüfung' }, x)]); scheduleInbox(1000); } });
  KI.start();
  TON = Ton.create({ dataDir: DATA, log, audit, cfg: () => CFG.ton || {}, key: SECRET.tonKey });
  OCR = Ocr.create({ cfg: () => CFG.ocr || {}, log });
  if (TON.start()) log('Spracherkennung: whisper-server wird vom Server gestartet (config.json › ton).'); else if (TON.aktiv()) log('Spracherkennung: ' + TON.typ() + ' unter ' + (CFG.ton.url || Ton.DEF.url) + ' (wird nicht vom Server gestartet).');
  FERN = Fern.create({ dataDir: DATA, log, audit, version: VERSION, root: path.join(__dirname, '..', '..'), schluesselDatei: ZENTRALE.schluesselDatei,
    zentrale: { bereit: () => ZENTRALE.bereit(), kunde: () => ZENTRALE.kunde(), gebucht: k => ZENTRALE.gebucht(k), anfrage: (pf, b) => ZENTRALE.anfrage(pf, b) },
    diagnose: fernDiagnose, protokoll: () => LOGBUF.slice(),
    aktionen: {
      pruefen: async () => { const r = await nightlyCheck('fernwartung'); return { ok: !!r.ok, text: r.ok ? 'Prüfung ohne Fehler (' + r.dauer + '), ' + (r.neu || 0) + ' neue Fristen.' : 'Fehler: ' + r.fehler }; },
      sicherung: async () => { let r; try { r = backup(); } catch (e) { return 'Sicherung fehlgeschlagen: ' + e.message; } const z = await filesBackup(); ueberwachungLauf('fernwartung'); return 'Sicherung ' + r.name + ' geschrieben' + (z ? (z.ok ? ', Zweitkopie aktualisiert (' + z.dateien + ' Dateien' + (z.verschluesselt ? ', verschlüsselt).' : ', unverschlüsselt).') : ', Zweitkopie fehlgeschlagen: ' + z.fehler) : '.'); }
    },
    support: { basisUrl: () => String(CFG.publicUrl || '').replace(/\/+$/, ''), benutzer: id => USERS.find(x => x.id === id && x.support), anlegen: supportAnlegen, entfernen: supportEntfernen,
      reste: aktiv => USERS.filter(x => x.support && !aktiv.includes(x.id)).map(x => x.id).forEach(supportEntfernen) },
    hinweis: x => { inboxAdd([Object.assign({ quelle: 'hinweis', datum: today(), von: '', name: 'Fernwartung' }, x)]); scheduleInbox(1000); } });
  FERN.start();
  setTimeout(() => { const r = protokollPruefen('start'); log('Änderungsprotokoll geprüft: ' + r.eintraege + ' Einträge, ' + (r.ok ? 'lückenlos' : r.fehler.length + ' Befund(e)') + ' (' + r.dauerMs + ' ms).'); }, 10000).unref();
  server.requestTimeout = 0; // große Videos und Live-Verbindungen
  server.headersTimeout = 60000;
  server.listen(CFG.port, CFG.host, () => {
    log('Hausverwaltung-Server ' + VERSION + ' läuft auf http://' + CFG.host + ':' + CFG.port + ' · App: ' + APP + ' · Daten: ' + DATA);
    log('E-Mail: ' + (mailName() || 'nicht eingerichtet') + ' · nächtliche Prüfung täglich ' + CFG.nightly + ' Uhr (Zeitzone ' + (process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone) + ')');
    if (!USERS.length) log('Noch kein Benutzer. Ersteinrichtung unter /setup mit dem Einrichtungscode: ' + SECRET.setupCode);
  });
  scheduler();
  const stop = () => { clearTimeout(sessT); try { if (TON) TON.stop(); } catch (e) { /* egal */ } try { writeJson(P.sessions, Object.fromEntries(SESS)); } catch (e) { /* egal */ } process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})();
