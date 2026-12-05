#!/usr/bin/env node
'use strict';
/* Hausverwaltung – eigener Server. Node 20 oder neuer, keine weiteren Pakete nötig.
   Start:            node server.js
   Benutzer anlegen: node server.js benutzer-anlegen <login> "<Name>" <admin|mitarbeiter|lesen>
   Passwort neu:     node server.js passwort-neu <login>
   Benutzerliste:    node server.js benutzer-liste
   Prüfung einmal:   node server.js pruefen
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

const VERSION = '1.0';
const DIR = __dirname;

/* ---------------- Einstellungen ---------------- */
const CFG_FILE = process.env.HV_CONFIG || path.join(DIR, 'config.json');
const DEF = {
  port: 8080, host: '127.0.0.1', dataDir: './data', appFile: '../index.html', name: 'Hausverwaltung',
  publicUrl: '', maxUploadMB: 500, nightly: '03:00', backupsKeep: 30, trustProxy: true, sessionDays: 14,
  mail: { type: 'aus' }, calendar: { graph: false }
};
let CFG = Object.assign({}, DEF);
try { if (fs.existsSync(CFG_FILE)) CFG = Object.assign({}, DEF, JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'))); }
catch (e) { console.error('config.json ist kein gültiges JSON: ' + e.message); process.exit(1); }
CFG.mail = Object.assign({ type: 'aus' }, CFG.mail || {});
CFG.calendar = Object.assign({ graph: false }, CFG.calendar || {});
const DATA = path.resolve(DIR, CFG.dataDir);
const APP = path.resolve(DIR, CFG.appFile);
const P = {
  docs: path.join(DATA, 'docs'), files: path.join(DATA, 'files'), backups: path.join(DATA, 'backups'),
  users: path.join(DATA, 'users.json'), sessions: path.join(DATA, 'sessions.json'), events: path.join(DATA, 'events.json'),
  secret: path.join(DATA, 'secret.json'), status: path.join(DATA, 'status.json'), audit: path.join(DATA, 'audit.log')
};
for (const d of [DATA, P.docs, P.files, P.backups]) fs.mkdirSync(d, { recursive: true });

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
function log(msg) { console.log(new Date().toISOString() + ' ' + msg); }
function audit(who, act, detail) {
  try { fs.appendFileSync(P.audit, JSON.stringify({ t: new Date().toISOString(), who: who || '', act, d: detail || '' }) + '\n'); } catch (e) { /* Protokoll darf den Betrieb nicht stören */ }
}

const SECRET = (() => {
  const s = readJson(P.secret, null) || {};
  let ch = false;
  if (!s.calToken) { s.calToken = rnd(20); ch = true; }
  if (!s.setupCode) { s.setupCode = rnd(4); ch = true; }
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
    if (!/^b\//.test(p)) audit(who, b == null ? 'löschen' : 'speichern', p);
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
})();
/* Ereignis-Nummern gelten nur innerhalb eines Serverlaufs; nach einem Neustart laden die Browser neu */
const EPOCH = Date.now().toString(36);

/* ---------------- Benutzer und Sitzungen ---------------- */
const ROLES = ['admin', 'mitarbeiter', 'lesen'];
let USERS = readJson(P.users, []);
const saveUsers = () => writeJson(P.users, USERS);
function hashPw(pw, salt) { return crypto.scryptSync(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function checkPw(u, pw) {
  if (!u || !u.hash) return false;
  const a = Buffer.from(hashPw(pw, u.salt), 'hex'), b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function setPw(u, pw) { u.salt = rnd(16); u.hash = hashPw(pw, u.salt); u.pwAt = new Date().toISOString(); }
const pwOk = pw => typeof pw === 'string' && pw.length >= 10;
function addUser(login, name, role, pw) {
  login = String(login || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{2,60}$/.test(login)) throw new Error('Anmeldename: 2–60 Zeichen, nur Buchstaben, Ziffern und . _ @ -');
  if (USERS.some(u => u.login === login)) throw new Error('Diesen Anmeldenamen gibt es schon.');
  if (!ROLES.includes(role)) throw new Error('Rolle muss admin, mitarbeiter oder lesen sein.');
  if (!pwOk(pw)) throw new Error('Das Passwort braucht mindestens 10 Zeichen.');
  const u = { id: 'u' + rnd(8), login, name: String(name || login).trim().slice(0, 80), role, created: new Date().toISOString() };
  setPw(u, pw); USERS.push(u); saveUsers();
  return u;
}
const genPw = () => crypto.randomBytes(12).toString('base64').replace(/[+/=]/g, '').slice(0, 14);

const SESS = new Map(Object.entries(readJson(P.sessions, {})));
let sessT = null;
const saveSess = () => { clearTimeout(sessT); sessT = setTimeout(() => writeJson(P.sessions, Object.fromEntries(SESS)), 500); };
function newSession(u) {
  const tok = rnd(32);
  SESS.set(sha(tok), { uid: u.id, exp: Date.now() + CFG.sessionDays * 864e5 });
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
  if (s.exp - Date.now() < (CFG.sessionDays - 1) * 864e5) { s.exp = Date.now() + CFG.sessionDays * 864e5; saveSess(); }
  return u;
}
const isHttps = req => !!req.socket.encrypted || (CFG.trustProxy && /https/i.test(req.headers['x-forwarded-proto'] || ''));
function setCookie(req, res, v, maxAge) {
  res.setHeader('Set-Cookie', 'hv_s=' + encodeURIComponent(v) + '; Path=/; HttpOnly; SameSite=Strict' + (isHttps(req) ? '; Secure' : '') + '; Max-Age=' + maxAge);
}
const ipOf = req => (CFG.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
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
.w{color:#b3261e}.mu{color:#667085;font-size:13px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid #eceff3;font-size:14px}code{background:#f1f3f7;padding:1px 5px;border-radius:4px}</style></head>
<body><div class="c">${body}</div></body></html>`;
}
const loginPage = (msg, l) => page('Anmelden – ' + CFG.name, `<h1>${esc(CFG.name)}</h1><form method="post" action="/login">
<label>Anmeldename<input name="login" autocomplete="username" value="${esc(l || '')}" autofocus></label><label>Passwort<input name="pw" type="password" autocomplete="current-password"></label>
${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Anmelden</button></form>`);
const setupPage = msg => page('Einrichtung', `<h1>Ersteinrichtung</h1><p>Lege das erste Admin-Konto an. Den Einrichtungscode findest du in der Datei <code>data/secret.json</code> (Feld <code>setupCode</code>) oder in der Server-Ausgabe beim Start.</p>
<form method="post" action="/setup"><label>Einrichtungscode<input name="code" autocomplete="off"></label><label>Dein Name<input name="name"></label><label>Anmeldename<input name="login" autocomplete="username"></label>
<label>Passwort (mindestens 10 Zeichen)<input name="pw" type="password" autocomplete="new-password"></label><label>Passwort wiederholen<input name="pw2" type="password" autocomplete="new-password"></label>
${msg ? `<p class="w">${esc(msg)}</p>` : ''}<button>Konto anlegen</button></form>`);
function usersPage(u) {
  const adm = u.role === 'admin', base = (CFG.publicUrl || '').replace(/\/$/, '');
  return page('Benutzer – ' + CFG.name, `<h1>Benutzer und Server</h1><p><a href="/">← zur Hausverwaltung</a> · <a href="/logout">Abmelden</a></p>
<h3>Mein Passwort</h3><div><label>Bisheriges Passwort<input id="o" type="password"></label><label>Neues Passwort (mindestens 10 Zeichen)<input id="n" type="password"></label><button onclick="pw()">Ändern</button> <span id="pr"></span></div>
${adm ? `<h3 style="margin-top:28px">Benutzer</h3><div id="ul">…</div>
<h4>Neuer Benutzer</h4><label>Name<input id="nn"></label><label>Anmeldename<input id="nl"></label><label>Rolle<select id="nr"><option value="mitarbeiter">Mitarbeiter (lesen und schreiben)</option><option value="lesen">Nur lesen</option><option value="admin">Admin (alles, auch Einstellungen)</option></select></label>
<button onclick="add()">Anlegen</button> <span id="ar"></span><p class="mu">Das Startpasswort wird einmal angezeigt. Gib es persönlich weiter; die Person ändert es danach hier selbst.<br>In der Software ordnet der Admin neue Personen anschließend unter Einstellungen › Mitarbeiter und Zugänge zu.</p>
<h3 style="margin-top:28px">Server</h3><div id="st">…</div><button onclick="run()">Fristen jetzt prüfen</button> <span id="rr"></span>
<h3 style="margin-top:28px">Kalender abonnieren</h3><p>Diese Adresse in Outlook, Apple Kalender, Google Kalender oder Thunderbird als <b>Internetkalender abonnieren</b>. Sie enthält alle offenen Fristen, Termine und Eigentümerversammlungen und aktualisiert sich selbst.</p>
<p><code id="ics">${esc((base || '') + '/kalender/' + CAL_TOKEN + '.ics')}</code></p><p class="mu">Wer diese Adresse kennt, sieht die Termine. Nicht weitergeben.</p>` : ''}
<script>
const H={'Content-Type':'application/json','X-HV':'1'};const $=i=>document.getElementById(i);const E=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
if(!/^https?:/.test($('ics')?$('ics').textContent:'x'))$('ics')&&($('ics').textContent=location.origin+$('ics').textContent);
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
async function pw(){try{await api('POST','/api/password',{old:$('o').value,pw:$('n').value});$('pr').textContent='✓ geändert';$('o').value=$('n').value=''}catch(e){$('pr').textContent=e.message}}
${adm ? `async function load(){const l=await api('GET','/api/users');$('ul').innerHTML='<table><tr><th>Name</th><th>Anmeldename</th><th>Rolle</th><th></th></tr>'+l.map(u=>'<tr><td>'+E(u.name)+'</td><td>'+E(u.login)+'</td><td><select onchange="upd(\\''+u.id+'\\',{role:this.value})">'+['admin','mitarbeiter','lesen'].map(r=>'<option'+(r==u.role?' selected':'')+'>'+r+'</option>').join('')+'</select></td><td><button class="s" onclick="reset(\\''+u.id+'\\')">Neues Passwort</button><button class="s" onclick="upd(\\''+u.id+'\\',{disabled:'+(!u.disabled)+'})">'+(u.disabled?'Freigeben':'Sperren')+'</button></td></tr>').join('')+'</table>';
const s=await api('GET','/api/status');$('st').innerHTML='<p>Version '+E(s.version)+' · '+s.docs+' Datensätze · '+E(s.files)+' Dateien · E-Mail: '+E(s.mail)+'<br>Letzte nächtliche Prüfung: '+E(s.last?s.last.at+' – '+(s.last.ok?s.last.neu+' neue Fristen, '+s.last.fristenOffen+' offen':'Fehler: '+s.last.fehler):'noch keine')+' · nächste: täglich '+E(s.nightly)+' Uhr<br>Letzte Sicherung: '+E(s.backup||'noch keine')+'</p>'}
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
  const info = { v: VERSION, name: CFG.name, user: { id: u.id, name: u.name, role: u.role }, mail: mailName(), drafts: CFG.mail.type === 'graph', kal: '/kalender/' + CAL_TOKEN + '.ics', kalGraph: !!(CFG.calendar.graph && CFG.mail.type === 'graph'), maxUploadMB: CFG.maxUploadMB, epoch: EPOCH };
  const inj = '<script>window.HV_SERVER=' + JSON.stringify(info).replace(/</g, '\\u003c') + '</script>';
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + inj) : inj + html;
  send(res, 200, html, 'text/html; charset=utf-8');
}

/* ---------------- Rechte auf Dokumente ---------------- */
function canRead(u, p) {
  const m = /^data\/users\/([^/]+)\//.exec(p);
  if (m) return m[1] === u.id;
  return /^[cdb]\//.test(p);
}
function canWrite(u, p) {
  if (u.role === 'lesen') return false;
  const m = /^data\/users\/([^/]+)\/hv$/.exec(p);
  if (m) return m[1] === u.id;
  if (/^c\//.test(p)) return u.role === 'admin';
  return /^[db]\//.test(p);
}

/* ---------------- Live-Änderungen (Server-Sent Events) ---------------- */
const CLIENTS = new Set();
store.subscribe(e => {
  if (e.col !== 'c' && e.col !== 'd') return;
  const msg = 'id: ' + EPOCH + ':' + e.seq + '\ndata: ' + JSON.stringify({ c: e.col, id: e.id, b: e.data }) + '\n\n';
  for (const c of CLIENTS) { try { c.write(msg); } catch (x) { CLIENTS.delete(c); } }
});
setInterval(() => { for (const c of CLIENTS) { try { c.write(': ping\n\n'); } catch (x) { CLIENTS.delete(c); } } }, 25000).unref();
function events(req, res) {
  req.socket.setTimeout(0);
  res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' }, SEC_HEADERS));
  const last = String(req.headers['last-event-id'] || new URL(req.url, 'http://x').searchParams.get('since') || '');
  const m = /^([a-z0-9]+):(\d+)$/.exec(last);
  let reset = true;
  if (m && m[1] === EPOCH) {
    const a = store.since('c', +m[2]), b = store.since('d', +m[2]);
    if (a && b) {
      reset = false;
      a.concat(b).sort((x, y) => x.seq - y.seq).forEach(e => res.write('id: ' + EPOCH + ':' + e.seq + '\ndata: ' + JSON.stringify({ c: e.col, id: e.id, b: e.data }) + '\n\n'));
    }
  }
  if (reset && last) res.write('event: reset\ndata: {}\n\n');
  res.write('retry: 3000\n: verbunden\n\n');
  CLIENTS.add(res);
  req.on('close', () => CLIENTS.delete(res));
}

/* ---------------- Dateien (Fotos, Videos, Belege) ---------------- */
const FILE_ID = /^[a-f0-9]{32}$/;
const INLINE = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime|ogg)|audio\/(mpeg|mp4|ogg|webm)|application\/pdf)$/;
async function upload(req, res, u) {
  if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
  const max = CFG.maxUploadMB * 1048576, len = +req.headers['content-length'] || 0;
  if (len > max) return fail(res, 413, 'too_large', 'Die Datei ist größer als ' + CFG.maxUploadMB + ' MB.');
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
function download(req, res, id) {
  if (!FILE_ID.test(id)) return fail(res, 404, 'not_found');
  const meta = readJson(path.join(P.files, id + '.json'), null), f = path.join(P.files, id);
  if (!meta || !fs.existsSync(f)) return fail(res, 404, 'not_found', 'Datei nicht gefunden');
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
  for (const f of [id, id + '.json']) { try { fs.unlinkSync(path.join(P.files, f)); } catch (e) { /* schon weg */ } }
  audit(u.name, 'datei gelöscht', id + ' ' + meta.name);
  json(res, 200, { ok: true });
}
function filesInfo() {
  let n = 0, b = 0;
  for (const f of fs.readdirSync(P.files)) if (FILE_ID.test(f)) { n++; try { b += fs.statSync(path.join(P.files, f)).size; } catch (e) { /* weiter */ } }
  return n + ' (' + (b / 1048576).toFixed(1) + ' MB)';
}

/* ---------------- E-Mail: SMTP (jeder Anbieter) ---------------- */
function b64Lines(buf) { return buf.toString('base64').replace(/.{76}/g, '$&\r\n'); }
function encWord(s) {
  s = String(s || '');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out = []; let cur = '';
  for (const ch of s) { if (Buffer.byteLength(cur + ch) > 45) { out.push(cur); cur = ''; } cur += ch; }
  if (cur) out.push(cur);
  return out.map(x => '=?UTF-8?B?' + Buffer.from(x).toString('base64') + '?=').join('\r\n ');
}
const addrOk = s => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(String(s || '').trim());
function buildMime(m) {
  const dom = String(m.from).split('@')[1] || 'localhost';
  const head = [
    'From: ' + (m.fromName ? encWord(m.fromName) + ' ' : '') + '<' + m.from + '>',
    m.to.length ? 'To: ' + m.to.join(', ') : '',
    m.cc.length ? 'Cc: ' + m.cc.join(', ') : '',
    m.replyTo ? 'Reply-To: ' + m.replyTo : '',
    'Subject: ' + encWord(m.subject),
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + rnd(12) + '@' + dom + '>',
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'
  ].filter(Boolean);
  return head.join('\r\n') + '\r\n\r\n' + b64Lines(Buffer.from(String(m.body || '').replace(/\r?\n/g, '\r\n'), 'utf8')) + '\r\n';
}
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
  const r = await fetch('https://login.microsoftonline.com/' + encodeURIComponent(g.tenant) + '/oauth2/v2.0/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Microsoft-Anmeldung fehlgeschlagen: ' + (j.error_description || j.error || r.status));
  GTOK = { t: j.access_token, exp: Date.now() + (+j.expires_in || 3000) * 1000 };
  return GTOK.t;
}
async function graph(method, p, body) {
  const r = await fetch('https://graph.microsoft.com/v1.0/users/' + encodeURIComponent(CFG.mail.from) + p, {
    method, headers: { Authorization: 'Bearer ' + await graphToken(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error('Microsoft 365: ' + ((j.error && j.error.message) || r.status)); }
  return r.status === 202 || r.status === 204 ? {} : r.json().catch(() => ({}));
}
const gAddr = l => l.map(a => ({ emailAddress: { address: a } }));
const gMsg = m => ({ subject: m.subject, body: { contentType: 'Text', content: m.body }, toRecipients: gAddr(m.to), ccRecipients: gAddr(m.cc), bccRecipients: gAddr(m.bcc), replyTo: m.replyTo ? gAddr([m.replyTo]) : [] });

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
    const all = m.to.concat(m.cc, m.bcc);
    if (!all.length || !all.every(addrOk)) throw err('tool_error', 'Ungültige Empfängeradresse.');
    if (all.length > 100) throw err('tool_error', 'Höchstens 100 Empfänger pro E-Mail.');
    if (!addrOk(m.from)) throw err('tool_error', 'Absenderadresse in config.json fehlt.');
    if (tool === 'create_draft') {
      if (CFG.mail.type !== 'graph') throw err('tool_error', 'Entwürfe gibt es nur mit Microsoft 365. Bitte „Jetzt senden“ verwenden (Einstellungen: E-Mail-Modus „Senden“).');
      const r = await graph('POST', '/messages', gMsg(m));
      audit(who, 'entwurf', all.join(', ') + ' | ' + m.subject);
      return { payload: { id: r.id || '' } };
    }
    mailBudget(1);
    if (CFG.mail.type === 'graph') await graph('POST', '/sendMail', { message: gMsg(m), saveToSentItems: true });
    else await smtpSend(CFG.mail, m);
    audit(who, 'mail gesendet', all.join(', ') + ' | ' + m.subject);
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

/* ---------------- Nächtliche Prüfung und Sicherung ---------------- */
let RUNNING = null;
function hostGlobals() {
  const g = globalThis;
  return {
    URL: g.URL, URLSearchParams: g.URLSearchParams, TextEncoder: g.TextEncoder, TextDecoder: g.TextDecoder, Blob: g.Blob, atob: g.atob, btoa: g.btoa,
    crypto: g.crypto, structuredClone: g.structuredClone, queueMicrotask: g.queueMicrotask, performance: g.performance, AbortController: g.AbortController,
    fetch: undefined
  };
}
async function nightlyCheck(trigger) {
  if (RUNNING) return RUNNING;
  RUNNING = (async () => {
    const t0 = Date.now(); let r;
    try {
      r = await Core.runHeadless({
        html: appHtml(), store, host: CFG.publicUrl || 'http://localhost', timeoutMs: 120000, hostGlobals: hostGlobals(),
        evalFn: (code, sb) => { const ctx = vm.createContext(sb, { name: 'Hausverwaltung (Prüfung)' }); return vm.runInContext(code, ctx, { filename: 'index.html' }); },
        mcp: mcpCall, log: m => log('[Prüfung] ' + m)
      });
    } catch (e) { r = { ok: false, fehler: e.message }; }
    r.at = new Date().toISOString().replace('T', ' ').slice(0, 16); r.dauer = Math.round((Date.now() - t0) / 1000) + ' s'; r.anlass = trigger;
    const st = readJson(P.status, {}); st.last = r; if (trigger === 'nacht') st.nightDate = today(); writeJson(P.status, st);
    ICSC.t = 0;
    log('Prüfung (' + trigger + '): ' + (r.ok ? r.neu + ' neue Fristen, ' + r.fristenOffen + ' offen' : 'Fehler: ' + r.fehler));
    audit('Server', 'prüfung', JSON.stringify(r));
    return r;
  })();
  try { return await RUNNING; } finally { RUNNING = null; }
}
function backup() {
  const all = {}; for (const [p, b] of store.docs) all[p] = b;
  const name = 'sicherung-' + today() + '.json.gz';
  writeAtomic(path.join(P.backups, name), zlib.gzipSync(JSON.stringify({ v: 1, at: new Date().toISOString(), docs: all, events: loadEvents() })));
  const l = fs.readdirSync(P.backups).filter(f => /^sicherung-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort();
  l.slice(0, Math.max(0, l.length - (+CFG.backupsKeep || 30))).forEach(f => { try { fs.unlinkSync(path.join(P.backups, f)); } catch (e) { /* weiter */ } });
  const st = readJson(P.status, {}); st.backup = name; writeJson(P.status, st);
  log('Sicherung geschrieben: ' + name);
}
function scheduler() {
  setInterval(async () => {
    const st = readJson(P.status, {});
    if (hhmm() >= String(CFG.nightly || '03:00') && st.nightDate !== today() && !RUNNING) {
      st.nightDate = today(); writeJson(P.status, st);
      try { backup(); } catch (e) { log('Sicherung fehlgeschlagen: ' + e.message); }
      await nightlyCheck('nacht');
    }
  }, 60e3).unref();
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
  if (p === '/login') {
    if (!USERS.length) return send(res, 302, '', 'text/plain', { Location: '/setup' });
    if (M === 'GET') return send(res, 200, loginPage(), 'text/html; charset=utf-8');
    if (M === 'POST') {
      if (!sameOrigin(req)) return send(res, 403, 'Herkunft ungültig');
      const ip = ipOf(req);
      if (tooMany(ip)) return send(res, 429, loginPage('Zu viele Fehlversuche. Bitte 15 Minuten warten.'), 'text/html; charset=utf-8');
      const f = await bodyForm(req), u = USERS.find(x => x.login === String(f.login || '').trim().toLowerCase() && !x.disabled);
      if (!u || !checkPw(u, f.pw || '')) { failTry(ip); audit(String(f.login || '').slice(0, 60), 'anmeldung fehlgeschlagen', ip); return send(res, 401, loginPage('Anmeldename oder Passwort falsch.', f.login), 'text/html; charset=utf-8'); }
      TRIES.delete(ip); audit(u.name, 'anmeldung', ip);
      setCookie(req, res, newSession(u), CFG.sessionDays * 86400);
      return send(res, 302, '', 'text/plain', { Location: '/' });
    }
  }
  if (p === '/logout') {
    const t = cookies(req).hv_s; if (t) { SESS.delete(sha(t)); saveSess(); }
    setCookie(req, res, '', 0);
    return send(res, 302, '', 'text/plain', { Location: '/login' });
  }

  const u = userOf(req);
  if (!u) {
    if (p.startsWith('/api/')) return fail(res, 401, 'unauthenticated', 'Bitte neu anmelden.');
    return send(res, 302, '', 'text/plain', { Location: USERS.length ? '/login' : '/setup' });
  }
  if ((p === '/' || p === '/index.html') && M === 'GET') return serveApp(req, res, u);
  if (p === '/benutzer' && M === 'GET') return send(res, 200, usersPage(u), 'text/html; charset=utf-8');
  if (!p.startsWith('/api/')) return send(res, 404, 'Nicht gefunden');

  /* ab hier: Programmschnittstelle */
  if (M !== 'GET' && M !== 'HEAD' && !apiOk(req)) return fail(res, 403, 'csrf', 'Anfrage ohne Kennung abgelehnt.');
  const admin = u.role === 'admin';

  if (p === '/api/me') return json(res, 200, { id: u.id, name: u.name, role: u.role, isOwner: admin, canEdit: admin, canWrite: u.role !== 'lesen' });
  if (p === '/api/profiles') {
    const ids = String(url.searchParams.get('ids') || '').split(',').filter(Boolean), o = {};
    USERS.forEach(x => { if (!ids.length || ids.includes(x.id)) o[x.id] = { name: x.name }; });
    return json(res, 200, o);
  }
  if (p === '/api/doc') {
    const dp = url.searchParams.get('p') || '';
    if (!Core.validPath(dp)) return fail(res, 400, 'invalid_argument', 'Ungültiger Pfad');
    if (M === 'GET') { if (!canRead(u, dp)) return fail(res, 403, 'permission_denied'); const b = store.get(dp); return json(res, 200, { exists: b != null, b }); }
    if (!canWrite(u, dp)) return fail(res, 403, 'permission_denied', 'Keine Schreibberechtigung.');
    if (M === 'PUT') {
      const j = await bodyJson(req, (/^b\//.test(dp) ? 24 : 4) * 1048576);
      if (!j || typeof j.b !== 'object' || j.b === null) return fail(res, 400, 'invalid_argument', 'Inhalt fehlt');
      return json(res, 200, { seq: EPOCH + ':' + store.set(dp, j.b, u.name) });
    }
    if (M === 'DELETE') return json(res, 200, { seq: EPOCH + ':' + store.del(dp, u.name) });
  }
  if (p === '/api/lease' && M === 'POST') {
    const j = await bodyJson(req, 4096);
    if (!Core.validPath(j.p || '') || !canWrite(u, j.p)) return fail(res, 403, 'permission_denied');
    return json(res, 200, store.acquire(j.p, u.id + ':' + String(j.holder || '').slice(0, 60), j.ttlMs));
  }
  if (p === '/api/col' && M === 'GET') {
    const c = url.searchParams.get('c');
    if (c !== 'c' && c !== 'd') return fail(res, 400, 'invalid_argument');
    return json(res, 200, { seq: EPOCH + ':' + store.seq, docs: store.list(c) });
  }
  if (p === '/api/events' && M === 'GET') return events(req, res);

  if (p === '/api/files' && M === 'POST') return upload(req, res, u);
  const fm = /^\/api\/files\/([a-f0-9]+)$/.exec(p);
  if (fm && (M === 'GET' || M === 'HEAD')) return download(req, res, fm[1]);
  if (fm && M === 'DELETE') return removeFile(res, u, fm[1]);

  if (p === '/api/mcp/tools' && M === 'GET') return json(res, 200, toolList());
  if (p === '/api/mcp' && M === 'POST') {
    if (u.role === 'lesen') return fail(res, 403, 'permission_denied', 'Nur lesen');
    const j = await bodyJson(req, 2 * 1048576);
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
  if (p === '/api/status' && M === 'GET') {
    const st = readJson(P.status, {});
    return json(res, 200, { version: VERSION, docs: store.docs.size, files: filesInfo(), mail: mailName() || 'nicht eingerichtet', nightly: CFG.nightly, last: st.last || null, backup: st.backup || '' });
  }
  if (!admin) return fail(res, 403, 'permission_denied', 'Nur für Admins.');
  if (p === '/api/pruefen' && M === 'POST') return json(res, 200, await nightlyCheck('manuell'));
  if (p === '/api/users' && M === 'GET') return json(res, 200, USERS.map(x => ({ id: x.id, name: x.name, login: x.login, role: x.role, disabled: !!x.disabled })));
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
    if (j.role) { if (!ROLES.includes(j.role)) return fail(res, 400, 'invalid_argument'); x.role = j.role; }
    if (j.disabled != null) { x.disabled = !!j.disabled; if (x.disabled) for (const [k, s] of SESS) if (s.uid === x.id) SESS.delete(k); saveSess(); }
    if (j.reset) { const pw = genPw(); setPw(x, pw); out = { ok: true, pw }; for (const [k, s] of SESS) if (s.uid === x.id) SESS.delete(k); saveSess(); }
    saveUsers(); audit(u.name, 'benutzer geändert', x.login + ' ' + JSON.stringify({ role: j.role, disabled: j.disabled, reset: !!j.reset }));
    return json(res, 200, out);
  }
  return fail(res, 404, 'not_found');
}

/* ---------------- Befehlszeile ---------------- */
async function cli(a) {
  const [c, x, y, z] = a;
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
  if (c === 'benutzer-liste') { USERS.forEach(u => console.log(u.login.padEnd(24) + u.role.padEnd(13) + (u.disabled ? 'gesperrt  ' : '') + u.name)); return true; }
  if (c === 'pruefen') { const r = await nightlyCheck('befehl'); console.log(JSON.stringify(r, null, 1)); return true; }
  if (c === 'sicherung') { backup(); return true; }
  if (c) { console.error('Unbekannter Befehl: ' + c); process.exitCode = 1; return true; }
  return false;
}

(async () => {
  if (await cli(process.argv.slice(2))) { clearTimeout(sessT); writeJson(P.sessions, Object.fromEntries(SESS)); return; }
  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => {
      if (!res.headersSent) fail(res, e.status || 500, e.status === 413 ? 'too_large' : 'internal', e.status ? e.message : 'Interner Fehler');
      if (!e.status) log('Fehler bei ' + req.method + ' ' + req.url.split('?')[0] + ': ' + (e.stack || e.message));
    });
  });
  server.requestTimeout = 0; // große Videos und Live-Verbindungen
  server.headersTimeout = 60000;
  server.listen(CFG.port, CFG.host, () => {
    log('Hausverwaltung-Server ' + VERSION + ' läuft auf http://' + CFG.host + ':' + CFG.port + ' · App: ' + APP + ' · Daten: ' + DATA);
    log('E-Mail: ' + (mailName() || 'nicht eingerichtet') + ' · nächtliche Prüfung täglich ' + CFG.nightly + ' Uhr (Zeitzone ' + (process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone) + ')');
    if (!USERS.length) log('Noch kein Benutzer. Ersteinrichtung unter /setup mit dem Einrichtungscode: ' + SECRET.setupCode);
  });
  scheduler();
  const stop = () => { clearTimeout(sessT); try { writeJson(P.sessions, Object.fromEntries(SESS)); } catch (e) { /* egal */ } process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
})();
