'use strict';
/* Prüft den Weg einer Freigabe zum Update-Server der Software-Reihe, ohne den Rechner zu verlassen:
   vertrieb/setup/Hochladen.ps1 im Ordnermodus (Reihenfolge, Prüfsummen, Abbruch bei geheimem Schlüssel und
   unsigniertem Manifest) und vertrieb/setup/Update.ps1 -Pruefen gegen einen einfachen Dateiserver mit demselben
   Ordneraufbau wie der Update-Server (/hausverwaltung/<Kanal>.json, /hausverwaltung/hausverwaltung-<Version>.zip).
   Aufruf: node tests/hochladen-test.js (braucht powershell.exe, Port 18782 auf 127.0.0.1) */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process'), http = require('http');

/* Dateiserver in eigenem Prozess (der Test ruft powershell.exe synchron auf und könnte sonst keine Anfragen beantworten).
   Er kennt nur die Pfade, die auch der Update-Server der Software-Reihe für den Ordner hausverwaltung ausliefert. */
if (process.argv[2] === '--dateiserver') {
  const [wurzel, port, logDatei] = process.argv.slice(3), TYP = { '.json': 'application/json; charset=utf-8', '.zip': 'application/zip', '.exe': 'application/octet-stream' };
  http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]); fs.appendFileSync(logDatei, req.method + ' ' + p + '\n');
    const m = /^\/hausverwaltung\/(stabil\.json|test\.json|hausverwaltung-\d{1,4}(?:\.\d{1,4}){1,3}\.(?:zip|json)|setup-\d{1,4}(?:\.\d{1,4}){1,3}\.zip|node-v\d{1,3}\.\d{1,3}\.\d{1,3}\.exe)$/.exec(p);
    const f = m && path.join(wurzel, m[1]);
    if (!f || !fs.existsSync(f)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Diese Datei gibt es nicht.'); }
    res.writeHead(200, { 'Content-Type': TYP[path.extname(f)], 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'no-store' });
    if (req.method === 'HEAD') return res.end(); fs.createReadStream(f).pipe(res);
  }).listen(+port, '127.0.0.1', () => console.log('bereit'));
  return;
}

const ROOT = path.join(__dirname, '..'), SETUP = path.join(ROOT, 'vertrieb', 'setup');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) pass++; else fail++; console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' ' + String(x).slice(0, 600))); };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hvhochladen-')), Q = path.join(T, 'freigaben'), Z = path.join(T, 'reserve'), V = '2027.01.02.1', PORT = 18782;
const ps = (skript, ...args) => cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', skript, ...args], { encoding: 'utf8', timeout: 120000 });
const manifest = (version, zipName, sha, signatur) => JSON.stringify({ version, datum: '2027-01-02', kanal: 'stabil', datei: zipName, groesse: 3000, sha256: sha, hinweise: 'Test', signatur });

fs.mkdirSync(Q, { recursive: true });
const zipName = `hausverwaltung-${V}.zip`, zipInhalt = crypto.randomBytes(3000), sha = crypto.createHash('sha256').update(zipInhalt).digest('hex');
fs.writeFileSync(path.join(Q, zipName), zipInhalt);
fs.writeFileSync(path.join(Q, 'stabil.json'), manifest(V, zipName, sha, ''));
fs.writeFileSync(path.join(Q, `hausverwaltung-${V}.json`), manifest(V, zipName, sha, ''));
fs.writeFileSync(path.join(Q, `setup-${V}.zip`), crypto.randomBytes(500));

/* 1. Unsigniertes Manifest wird ohne -Unsigniert abgelehnt */
let r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Kanal', 'stabil');
ok(r.status === 1 && /ohne Signatur/.test(r.stdout) && !fs.existsSync(path.join(Z, 'hausverwaltung', 'stabil.json')), 'Hochladen.ps1: unsigniertes Manifest wird abgelehnt, nichts kopiert', r.stdout + r.stderr);

/* 2. Geheimer Schlüssel im Ordner: Abbruch */
fs.writeFileSync(path.join(Q, 'privat.xml'), '<RSAKeyValue><Modulus>abc</Modulus><D>geheim</D></RSAKeyValue>');
r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert');
ok(r.status === 1 && /geheimer Schlüssel: privat\.xml/.test(r.stdout) && !fs.existsSync(path.join(Z, 'hausverwaltung')), 'Hochladen.ps1: geheimer Schlüssel im Freigabeordner – Abbruch', r.stdout + r.stderr);
fs.unlinkSync(path.join(Q, 'privat.xml'));

/* 3. Falsche Prüfsumme: Abbruch */
fs.writeFileSync(path.join(Q, 'stabil.json'), manifest(V, zipName, 'ab'.repeat(32), ''));
r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert');
ok(r.status === 1 && /SHA-256/.test(r.stdout), 'Hochladen.ps1: Paket passt nicht zum Manifest – Abbruch', r.stdout + r.stderr);
fs.writeFileSync(path.join(Q, 'stabil.json'), manifest(V, zipName, sha, ''));

/* 4. Nur anzeigen: nichts übertragen */
r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert', '-NurAnzeigen');
ok(r.status === 0 && /Nur angezeigt/.test(r.stdout) && !fs.existsSync(path.join(Z, 'hausverwaltung')), 'Hochladen.ps1 -NurAnzeigen überträgt nichts', r.stdout + r.stderr);

/* 5. Ordnermodus (Reserve-Server): richtige Dateien in richtiger Reihenfolge, Kanaldatei zuletzt */
r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert');
const zeilen = r.stdout.split(/\r?\n/).filter(z => /^\s\s\S+\s+\(/.test(z)).map(z => z.trim().split(/\s+/)[0]);
ok(r.status === 0 && JSON.stringify(zeilen) === JSON.stringify([zipName, `hausverwaltung-${V}.json`, `setup-${V}.zip`, 'stabil.json']), 'Hochladen.ps1 im Ordnermodus: Paket, Versions-Manifest, Setup, zuletzt stabil.json', r.stdout + r.stderr);
const ZH = path.join(Z, 'hausverwaltung');
ok(fs.existsSync(path.join(ZH, zipName)) && fs.readFileSync(path.join(ZH, zipName)).equals(zipInhalt) && fs.existsSync(path.join(ZH, 'stabil.json')) && fs.existsSync(path.join(ZH, `setup-${V}.zip`)), 'Dateien liegen unter <Ziel>\\hausverwaltung\\ und sind unverändert');
r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert', '-OhneSetup', '-Version', '2027.01.02.2');
ok(r.status === 1 && /nennt Version/.test(r.stdout), 'Hochladen.ps1: verlangte Version passt nicht zu stabil.json – Abbruch', r.stdout + r.stderr);

/* 6. Update.ps1 -Pruefen gegen den Dateiserver mit dem Ordneraufbau des Update-Servers */
const R = path.join(T, 'installation'), LOG = path.join(T, 'anfragen.log');
for (const d of ['app', 'daten', 'werkzeug', 'protokoll', 'sicherung']) fs.mkdirSync(path.join(R, d), { recursive: true });
fs.writeFileSync(path.join(R, 'app', 'version.json'), JSON.stringify({ version: '2026.12.18.1', datum: '2026-12-18', kanal: 'stabil' }));
fs.writeFileSync(path.join(R, 'daten', 'config.json'), JSON.stringify({ port: 18799, update: { quelle: `http://127.0.0.1:${PORT}/hausverwaltung/`, kanal: 'stabil' } }));
fs.copyFileSync(path.join(SETUP, 'Update.ps1'), path.join(R, 'werkzeug', 'Update.ps1'));
fs.writeFileSync(LOG, '');
const srv = cp.spawn(process.execPath, [__filename, '--dateiserver', ZH, String(PORT), LOG], { stdio: ['ignore', 'pipe', 'inherit'] });
(async () => {
  await new Promise((res, rej) => { const z = setTimeout(() => rej(new Error('Dateiserver startet nicht')), 8000); srv.stdout.on('data', d => { if (/bereit/.test(String(d))) { clearTimeout(z); res(); } }); });
  r = ps(path.join(R, 'werkzeug', 'Update.ps1'), '-Pruefen', '-OhneSignatur');
  const log = fs.existsSync(path.join(R, 'protokoll', 'update.log')) ? fs.readFileSync(path.join(R, 'protokoll', 'update.log'), 'utf8') : '';
  ok(r.status === 0 && /Neue Version verfügbar: 2027\.01\.02\.1/.test(log), 'Update.ps1 -Pruefen findet die Version aus /hausverwaltung/stabil.json', r.stdout + r.stderr + log);
  const anfragen = fs.readFileSync(LOG, 'utf8').trim().split('\n');
  ok(anfragen.includes('GET /hausverwaltung/stabil.json') && !anfragen.some(a => /\.zip$/.test(a)), 'Update.ps1 -Pruefen holt nur das Manifest, kein Paket', anfragen.join(' | '));
  let st = null; try { st = JSON.parse(fs.readFileSync(path.join(R, 'protokoll', 'update-status.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (e) {}
  ok(st && st.ergebnis === 'verfuegbar' && st.nach === V, 'update-status.json meldet verfuegbar mit der Serverversion', JSON.stringify(st));
  /* Ordner, den der Server nicht kennt (404): Update.ps1 meldet „nicht erreichbar“ und endet ohne Fehler */
  fs.writeFileSync(path.join(R, 'daten', 'config.json'), JSON.stringify({ port: 18799, update: { quelle: `http://127.0.0.1:${PORT}/anderes/`, kanal: 'stabil' } }));
  r = ps(path.join(R, 'werkzeug', 'Update.ps1'), '-Pruefen', '-OhneSignatur');
  const log2 = fs.readFileSync(path.join(R, 'protokoll', 'update.log'), 'utf8');
  ok(r.status === 0 && /Update-Adresse nicht erreichbar/.test(log2) && fs.readFileSync(LOG, 'utf8').includes('GET /anderes/stabil.json'), 'Update.ps1 -Pruefen gegen fremden Ordner: Server antwortet 404, Skript meldet nicht erreichbar, kein Fehler', r.stdout + r.stderr);
  /* 7. Schon veröffentlichte Dateien: gleiche Größe wird übersprungen, gleicher Name mit anderer Größe bricht ab (unveränderlicher Zwischenspeicher) */
  const ADR = `http://127.0.0.1:${PORT}/hausverwaltung/`;
  r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert', '-Adresse', ADR);
  ok(r.status === 0 && (r.stdout.match(/liegt schon auf dem Server \(gleiche Größe\)/g) || []).length === 3 && /passt\./.test(r.stdout), 'Hochladen.ps1: schon vorhandene Dateien gleicher Größe werden übersprungen, stabil.json erneuert, Nachlesen passt', r.stdout + r.stderr);
  const zip2 = crypto.randomBytes(3001), sha2 = crypto.createHash('sha256').update(zip2).digest('hex');
  fs.writeFileSync(path.join(Q, zipName), zip2); fs.writeFileSync(path.join(Q, 'stabil.json'), manifest(V, zipName, sha2, '')); fs.writeFileSync(path.join(Q, `hausverwaltung-${V}.json`), manifest(V, zipName, sha2, ''));
  r = ps(path.join(SETUP, 'Hochladen.ps1'), '-Quelle', Q, '-Ziel', Z, '-Unsigniert', '-Adresse', ADR);
  ok(r.status === 1 && /anderer Größe/.test(r.stdout) && fs.statSync(path.join(ZH, zipName)).size === 3000 && fs.readFileSync(path.join(ZH, 'stabil.json'), 'utf8').includes(sha), 'Hochladen.ps1: gleiche Version mit anderem Inhalt wird abgelehnt, auf dem Server bleibt alles beim Alten', r.stdout + r.stderr);
})().catch(e => ok(false, 'Ablauf', e.message)).finally(() => {
  srv.kill();
  console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) {}
  process.exit(fail ? 1 : 0);
});
