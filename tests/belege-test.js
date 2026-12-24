'use strict';
/* Tests für Löschsperre und Dateiprüfung der Belegdateien (A2, 24.12.2026, LIESMICH Abschnitt 34): POST /api/files/<id>/sperre setzt die Sperre und
   verlängert sie nur, DELETE einer gesperrten Datei antwortet 423 gesperrt (auch dem Admin), eine abgelaufene Sperre gibt frei; die Dateiprüfung
   rechnet die SHA-256 aller Dateien nach, meldet veränderte und fehlende Dateien in status.json, Überwachung, Änderungsprotokoll und Posteingang
   (einmal je Befund); Befehl dateien-pruefen bei laufendem (nur rechnen) und bei gestopptem Server (mit Eintrag).
   Aufruf: node tests/belege-test.js   Ergebnis: Konsole und tests/belege-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 700))); } };
let SRV = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'belege-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });
process.on('unhandledRejection', e => { OUT.push('UNHANDLED ' + (e && e.stack || e)); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-belege-')), PORT = 19400 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data'), FILES = path.join(DATA, 'files');
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Belegtest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44' }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('benutzer-anlegen ' + login + ': ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));
function req(m, p, body, cookie, opt) {
  opt = opt || {};
  return new Promise((res, rej) => {
    const b = body === undefined ? null : (opt.form || opt.raw) ? body : JSON.stringify(body);
    const h = Object.assign(opt.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' }, opt.headers || {});
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { const ch = []; x.on('data', c => ch.push(c)); x.on('end', () => { const t = Buffer.concat(ch).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, h: x.headers, t, j }); }); });
    r.on('error', rej); if (b != null) r.write(b); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, { form: true });
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
async function start() { SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' }); for (let i = 0; i < 100; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) return; } catch (e) { /* noch nicht da */ } } throw new Error('Server startet nicht'); }
async function stop() { if (!SRV) return; const s = SRV; SRV = null; const p = new Promise(r => s.on('exit', r)); s.kill(); await p; await warte(300); }
const upload = (c, name, inhalt) => req('POST', '/api/files', Buffer.from(inhalt), c, { raw: true, headers: { 'Content-Type': 'application/pdf', 'X-Filename': encodeURIComponent(name), 'X-HV': '1' } });
const status = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'status.json'), 'utf8')); } catch (e) { return {}; } };
const eingang = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'eingang.json'), 'utf8')); } catch (e) { return []; } };
/* Änderungsprotokoll: alle Dateien unter data/ (Protokollordner, audit.log) nach einem Text durchsuchen */
function protokollHat(text) {
  const walk = d => { let out = []; for (const f of fs.readdirSync(d)) { const p = path.join(d, f); const st = fs.statSync(p); if (st.isDirectory()) { if (f !== 'files' && f !== 'backups') out = out.concat(walk(p)); } else if (st.size < 8e6 && !/\.(gz|enc)$/.test(f)) out.push(p); } return out; };
  return walk(DATA).some(p => fs.readFileSync(p, 'utf8').includes(text));
}
const cli = (...a) => { const r = cp.spawnSync(process.execPath, [SJS].concat(a), { env, encoding: 'utf8' }); const t = r.stdout || ''; let j = null; try { j = JSON.parse(t.slice(t.indexOf('{'))); } catch (e) { /* kein JSON */ } return { code: r.status, out: t, err: r.stderr || '', j }; };
const heute = () => new Date().toISOString().slice(0, 10);
const gestern = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);

(async () => {
  const pwA = anlegen('admin', 'Admin', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwL = anlegen('lea', 'Lea', 'lesen');
  await start();
  const A = await login('admin', pwA), Mo = await login('mona', pwM), Le = await login('lea', pwL);
  /* 1. Drei Belegdateien hochladen */
  const u1 = await upload(A, 'Rechnung-Dach-2026.pdf', '%PDF-1.4 Rechnung Dachdecker 4.820,00'), u2 = await upload(Mo, 'Kontoauszug-03.pdf', '%PDF-1.4 Kontoauszug März'), u3 = await upload(A, 'Beleg-Gartenpflege.pdf', '%PDF-1.4 Beleg Gartenpflege');
  ok(u1.st === 200 && u2.st === 200 && u3.st === 200 && /^[a-f0-9]{32}$/.test(u1.j.id), 'Drei Dateien hochgeladen (Upload-Meta mit SHA-256)', [u1.st, u2.st, u3.st]);
  const f1 = u1.j.id, f2 = u2.j.id, f3 = u3.j.id;
  const meta = id => JSON.parse(fs.readFileSync(path.join(FILES, id + '.json'), 'utf8'));
  ok(/^[a-f0-9]{64}$/.test(meta(f1).sha256), 'Die Datei-Beschreibung trägt die Prüfsumme', meta(f1).sha256);
  /* 2. Sperre setzen: Mitarbeiterin darf, Leserolle nicht; nur verlängern */
  const s1 = await req('POST', '/api/files/' + f1 + '/sperre', { bis: '2035-12-31', grund: 'Festschreibung bis 31.03.2026' }, Mo);
  ok(s1.st === 200 && s1.j.ok && s1.j.sperre.bis === '2035-12-31' && s1.j.sperre.von === 'Mona', 'Mitarbeiterin sperrt die Datei bis 31.12.2035 (Grund, Name, Datum in der Datei-Beschreibung)', s1.j);
  ok(meta(f1).sperre && meta(f1).sperre.bis === '2035-12-31' && meta(f1).sperre.am === heute(), 'Die Sperre steht in der Datei-Beschreibung auf der Platte', meta(f1).sperre);
  const s2 = await req('POST', '/api/files/' + f1 + '/sperre', { bis: '2030-12-31', grund: 'kürzer' }, A);
  ok(s2.st === 200 && s2.j.unveraendert && meta(f1).sperre.bis === '2035-12-31', 'Eine kürzere Sperre verkürzt nichts (auch nicht durch den Admin)', s2.j);
  const s3 = await req('POST', '/api/files/' + f1 + '/sperre', { bis: '2036-12-31', grund: 'länger' }, A);
  ok(s3.st === 200 && !s3.j.unveraendert && meta(f1).sperre.bis === '2036-12-31' && meta(f1).sperre.grund === 'länger', 'Eine längere Sperre verlängert', s3.j);
  const s4 = await req('POST', '/api/files/' + f3 + '/sperre', { bis: '2034-12-31' }, Le);
  ok(s4.st === 403 && s4.j.error.code === 'permission_denied', 'Leserolle darf nicht sperren (403)', s4.st);
  const s5 = await req('POST', '/api/files/' + f3 + '/sperre', { bis: '31.12.2034' }, A), s6 = await req('POST', '/api/files/' + 'f'.repeat(32) + '/sperre', { bis: '2034-12-31' }, A);
  ok(s5.st === 400 && s6.st === 404, 'Falsches Datum 400, unbekannte Datei 404', [s5.st, s6.st]);
  /* 3. Löschen: gesperrt → 423, auch für den Admin; Datei bleibt lesbar; abgelaufene Sperre gibt frei */
  const d1 = await req('DELETE', '/api/files/' + f1, undefined, A);
  ok(d1.st === 423 && d1.j.error.code === 'gesperrt' && /31\.12\.2036/.test(d1.j.error.message) && fs.existsSync(path.join(FILES, f1)), 'Löschen einer gesperrten Datei: 423 gesperrt mit Datum, Datei bleibt', d1.j);
  const g1 = await req('GET', '/api/files/' + f1, undefined, A);
  ok(g1.st === 200 && /Dachdecker/.test(g1.t), 'Die gesperrte Datei lässt sich weiter lesen', g1.st);
  ok(protokollHat('datei löschen verweigert'), 'Der verweigerte Löschversuch steht im Änderungsprotokoll');
  const s7 = await req('POST', '/api/files/' + f2 + '/sperre', { bis: gestern(), grund: 'abgelaufen' }, Mo);
  const d2 = await req('DELETE', '/api/files/' + f2, undefined, Mo);
  ok(s7.st === 200 && d2.st === 200 && !fs.existsSync(path.join(FILES, f2)), 'Eine abgelaufene Sperre (bis gestern) gibt das Löschen frei', [s7.st, d2.st]);
  const d3 = await req('DELETE', '/api/files/' + f3, undefined, Mo);
  ok(d3.st === 403, 'Fremde Datei ohne Sperre: wie bisher nur Hochlader oder Admin (403)', d3.st);
  /* 4. Dateiprüfung ohne Befund */
  const p1 = await req('POST', '/api/pruefen', undefined, A);
  ok(p1.st === 200 && p1.j.dateien && p1.j.dateien.ok === true && p1.j.dateien.dateien === 2 && p1.j.dateien.geprueft === 2 && p1.j.dateien.gesperrt === 1 && p1.j.dateien.befunde === 0, 'Prüfung (manuell): zwei Dateien nachgerechnet, eine gesperrt, kein Befund', p1.j.dateien);
  const st1 = status();
  ok(st1.dateien && st1.dateien.ok === true && st1.dateien.anlass === 'manuell' && !st1.dateienSig, 'status.json führt das Ergebnis der Dateiprüfung', st1.dateien);
  ok(!eingang().some(x => x.name === 'Dateiprüfung'), 'Ohne Befund kein Hinweis im Posteingang');
  /* 5. Eingriff: eine Datei verändert, eine gelöscht (Beschreibung bleibt) */
  fs.appendFileSync(path.join(FILES, f1), ' nachträglich geändert');
  fs.unlinkSync(path.join(FILES, f3));
  const p2 = await req('POST', '/api/pruefen', undefined, A);
  ok(p2.st === 200 && p2.j.dateien && p2.j.dateien.ok === false && p2.j.dateien.befunde === 2, 'Prüfung findet beide Eingriffe (verändert, fehlt)', p2.j.dateien);
  const st2 = status(), fe = (st2.dateien && st2.dateien.fehler) || [];
  ok(fe.length === 2 && fe.some(x => /^verändert: Rechnung-Dach-2026\.pdf/.test(x) && /statt/.test(x)) && fe.some(x => /^fehlt: Beleg-Gartenpflege\.pdf/.test(x)) && st2.dateienSig, 'status.json nennt beide Dateien mit Befund', fe);
  const hin = eingang().filter(x => x.name === 'Dateiprüfung');
  ok(hin.length === 1 && hin[0].quelle === 'hinweis' && /2 Datei\(en\)/.test(hin[0].betr) && /Rechnung-Dach-2026\.pdf/.test(hin[0].text) && /Sicherung zurückholen/.test(hin[0].text), 'Ein Hinweis im Posteingang mit beiden Befunden und dem, was zu tun ist', hin.map(x => x.betr));
  ok(protokollHat('"dateiprüfung"') && protokollHat('Beleg-Gartenpflege.pdf'), 'Die Befunde stehen im Änderungsprotokoll');
  const ue = await req('GET', '/api/status', undefined, A);
  const uw = ue.j && ue.j.ueberwachung && ue.j.ueberwachung.warnungen || [];
  ok(ue.st === 200 && uw.some(w => /^Dateiprüfung: 2 Datei\(en\)/.test(w)) && ue.j.ueberwachung.dateien && ue.j.ueberwachung.dateien.befunde === 2, 'Die Überwachung warnt (Dateiprüfung: 2 Dateien) und zeigt den Stand', uw);
  /* 6. Befehlszeile bei laufendem Server: nur rechnen, Exit-Code 2, kein zweiter Hinweis */
  const c1 = cli('dateien-pruefen');
  ok(c1.code === 2 && c1.j && c1.j.ok === false && c1.j.befunde === 2 && /Server läuft gerade/.test(c1.out), 'Befehl dateien-pruefen bei laufendem Server: Befunde, Exit-Code 2, Hinweis auf den laufenden Server', [c1.code, c1.j && c1.j.befunde]);
  const c2 = cli('ueberwachung');
  ok(c2.code === 2 && c2.j && c2.j.warnungen.some(w => /^Dateiprüfung/.test(w)), 'Befehl ueberwachung meldet die Dateiprüfung als Warnung (Exit-Code 2)', c2.j && c2.j.warnungen);
  const p3 = await req('POST', '/api/pruefen', undefined, A);
  ok(p3.st === 200 && p3.j.dateien.befunde === 2 && eingang().filter(x => x.name === 'Dateiprüfung').length === 1, 'Zweite Prüfung mit denselben Befunden: kein zweiter Hinweis (der erste wartet im Eingang des Servers, bis die eingerichtete App ihn abholt)', eingang().map(x => x.name));
  /* 7. Server gestoppt: Befehl schreibt selbst; nach Aufräumen ohne Befund, Exit-Code 0 */
  await stop();
  const c3 = cli('dateien-pruefen');
  ok(c3.code === 2 && c3.j && c3.j.befunde === 2 && status().dateien.anlass === 'befehl' && !/Server läuft gerade/.test(c3.out), 'Befehl bei gestopptem Server: rechnet, schreibt status.json (Anlass befehl), Exit-Code 2', [c3.code, status().dateien && status().dateien.anlass]);
  fs.unlinkSync(path.join(FILES, f1)); fs.unlinkSync(path.join(FILES, f1 + '.json')); fs.unlinkSync(path.join(FILES, f3 + '.json'));
  const c4 = cli('dateien-pruefen'), c5 = cli('ueberwachung');
  ok(c4.code === 0 && c4.j && c4.j.ok === true && c4.j.dateien === 0 && status().dateien.ok === true, 'Nach dem Aufräumen: kein Befund, Exit-Code 0, status.json wieder ok', [c4.code, c4.j]);
  ok(c5.j && !c5.j.warnungen.some(w => /^Dateiprüfung/.test(w)) && c5.j.dateien && c5.j.dateien.ok === true, 'Die Überwachung warnt nicht mehr wegen der Dateien', c5.j && c5.j.warnungen);
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { /* Aufräumen ist nicht Teil des Tests */ }
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
