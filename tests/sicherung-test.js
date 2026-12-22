'use strict';
/* Tests für die Datensicherung (server/sicherung.js und server/server.js, LIESMICH Abschnitt 28): ein echter Server läuft mit leerem
   Datenordner, verschlüsselter Zweitkopie und zwei Konten. Geprüft werden Sicherung von Hand, die verschlüsselte Zweitkopie
   (Entschlüsseln, falscher Schlüssel, veränderte Datei), die Überwachung mit Warnungen im Status, im Änderungsprotokoll und im
   Eingang, die Wiederherstellung mit Rückfrage und Ist-Stand-Sicherung, die Hash-Kette danach und die Wiederherstellung auf einem
   leeren Server aus der verschlüsselten Kopie (Benutzer, Dateien). Die Platzschwellen stehen auf 0, damit der Test nicht vom freien Platz der Testmaschine abhängt.
   Aufruf:   node tests/sicherung-test.js      (oder mit der VS-Code-Laufzeit, siehe server/LIESMICH.md)
   Ergebnis: Konsole und tests/sicherung-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http'), zlib = require('zlib'), crypto = require('crypto');
const Sicherung = require('../server/sicherung.js');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 400))); } };
let SRV = null, SRV2 = null;
const done = () => { for (const s of [SRV, SRV2]) if (s) try { s.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'sicherung-test.txt'), s); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-sich-')), PORT = 18900 + Math.floor(Math.random() * 400), PORT2 = PORT + 1;
const DATA = path.join(ROOT, 'data'), ZWEIT = path.join(ROOT, 'zweit'), DATA2 = path.join(ROOT, 'neu', 'data'), KEY = 'Test-Schluessel-1234-abcd';
const CFGF = path.join(ROOT, 'config.json'), CFGF2 = path.join(ROOT, 'config2.json'), SJS = path.join(__dirname, '..', 'server', 'server.js');
const grund = { host: '127.0.0.1', appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44', mail: { type: 'aus' }, backupKey: KEY, backupsKeep: 5, ueberwachung: { platzMinGB: 0, platzMinProzent: 0 } };
fs.writeFileSync(CFGF, JSON.stringify(Object.assign({ name: 'Sicherungstest', port: PORT, dataDir: DATA, filesBackupDir: ZWEIT }, grund)));
fs.writeFileSync(CFGF2, JSON.stringify(Object.assign({ name: 'Neuer Server', port: PORT2, dataDir: DATA2 }, grund)));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF }), env2 = Object.assign({}, process.env, { HV_CONFIG: CFGF2 });
const befehl = (args, o) => cp.spawnSync(process.execPath, [SJS, ...args], Object.assign({ env, encoding: 'utf8', timeout: 90000 }, o || {}));
const anlegen = (login, name, rolle) => { const r = befehl(['benutzer-anlegen', login, name, rolle]); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('benutzer-anlegen: ' + r.stdout + r.stderr); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));
let CUR = PORT;

function req(m, p, body, cookie, form, extraH) {
  return new Promise((res, rej) => {
    const b = body === undefined ? null : form || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const h = Object.assign(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' }, extraH || {});
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: CUR, method: m, path: p, headers: h }, x => { const cs = []; x.on('data', c => cs.push(c)); x.on('end', () => { const buf = Buffer.concat(cs), d = buf.toString('utf8'); let j = null; try { j = JSON.parse(d); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, h: x.headers, t: d, j, buf }); }); });
    r.on('error', rej); if (b != null) r.write(b); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, true);
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
const dok = (k, eintraege) => { const a = {}; eintraege.forEach((e, i) => { a[e.id] = [i + 1, e]; }); return { k, t: 'a', j: JSON.stringify(a) }; };
const pfad = k => '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0');
async function starten(e) {
  const s = cp.spawn(process.execPath, [SJS], { env: e, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) return s; } catch (x) { /* startet noch */ } }
  throw new Error('Server startet nicht');
}
const stoppen = async s => { s.kill(); await warte(800); };
const docsStand = dir => { const m = {}; for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) { const v = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); m[v.p] = JSON.stringify(v.b); } return m; };
const audit = dir => fs.readdirSync(path.join(dir, 'protokoll')).filter(f => /^audit-.*\.log$/.test(f)).sort().map(f => fs.readFileSync(path.join(dir, 'protokoll', f), 'utf8')).join('');
const zaehl = (s, re) => (s.match(re) || []).length;
const gz = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
const status = () => JSON.parse(fs.readFileSync(path.join(DATA, 'status.json'), 'utf8'));
const vorStunden = h => new Date(Date.now() - h * 3600e3).toISOString();

(async () => {
  const pwC = anlegen('chef', 'Chefin Admin', 'admin'), pwM = anlegen('mona', 'Mona Mitarbeiterin', 'mitarbeiter');
  SRV = await starten(env);
  const C = await login('chef', pwC), Mo = await login('mona', pwM);

  /* ---- Daten: eine Datei, drei Listen ---- */
  const belegInhalt = Buffer.from('%PDF-1.4 Testbeleg Sicherung ' + 'y'.repeat(2500));
  const up = await req('POST', '/api/files', belegInhalt, C, false, { 'Content-Type': 'application/pdf', 'X-Filename': encodeURIComponent('Beleg Sicherung.pdf') });
  ok(up.st === 200 && /^[a-f0-9]{32}$/.test(up.j.id), 'Datei hochgeladen', up.j);
  const fid = up.j.id;
  const objekte = [{ id: 'o1', name: 'Haus Lindenstraße 5', ort: 'Hannover' }, { id: 'o2', name: 'Haus Am Markt 2', ort: 'Celle' }];
  ok((await req('PUT', pfad('objekte'), { b: dok('objekte', objekte) }, C)).st === 200, 'Liste objekte gespeichert');
  ok((await req('PUT', pfad('einheiten'), { b: dok('einheiten', [{ id: 'e1', oid: 'o1', bez: 'EG links' }, { id: 'e2', oid: 'o1', bez: 'OG rechts' }]) }, C)).st === 200, 'Liste einheiten gespeichert');
  ok((await req('PUT', pfad('zugaenge'), { b: dok('zugaenge', [{ id: 'z1', name: 'Max Mieter', beleg: '/api/files/' + fid }]) }, C)).st === 200, 'Liste zugaenge gespeichert');

  /* ---- Überwachung im Status: vor der ersten Sicherung ---- */
  let s = (await req('GET', '/api/status', undefined, C)).j, u = s.ueberwachung;
  ok(u && Array.isArray(u.warnungen) && Array.isArray(u.hinweise) && u.sicherung && u.zweitkopie && u.platz, 'Status enthält die Überwachung', s);
  ok(u.warnungen.some(w => /Noch keine Sicherung/.test(w)), 'Warnung: noch keine Sicherung (bei vorhandenen Dokumenten)', u.warnungen);
  ok(u.zweitkopie.eingerichtet === true && u.zweitkopie.verschluesselt === true && u.zweitkopie.ziel === ZWEIT && u.zweitkopie.zeit === '', 'Zweitkopie eingerichtet, verschlüsselt, noch nicht gelaufen', u.zweitkopie);
  ok(typeof u.platz.daten.freiGB === 'number' && u.platz.daten.freiGB > 0 && u.platz.daten.pfad === DATA && u.sicherung.behalten === 5, 'Freier Platz gemessen, Aufbewahrung 5 Stände', u.platz);
  ok(u.hinweise.length === 0, 'Keine Hinweise (Zweitkopie eingerichtet und verschlüsselt)', u.hinweise);
  const sm = (await req('GET', '/api/status', undefined, Mo)).j;
  ok(sm.ueberwachung && sm.ueberwachung.zweitkopie.ziel === '' && sm.ueberwachung.platz.daten.pfad === '' && sm.ueberwachung.warnungen.length === u.warnungen.length, 'Mitarbeiterin sieht die Warnungen, aber keine Serverpfade', sm.ueberwachung);

  /* ---- Sicherung von Hand ---- */
  ok((await req('POST', '/api/sicherung', {}, Mo)).st === 403, 'Sicherung von Hand nur für Admins (403)');
  const h1 = await req('POST', '/api/sicherung', {}, C);
  ok(h1.st === 200 && h1.j.ok === true && /^sicherung-\d{4}-\d\d-\d\d\.json\.gz$/.test(h1.j.sicherung.name) && h1.j.sicherung.dokumente === 3 && h1.j.sicherung.ok === true, 'Sicherung geschrieben: Name, 3 Dokumente', h1.j);
  ok(h1.j.zweitkopie && h1.j.zweitkopie.ok === true && h1.j.zweitkopie.verschluesselt === true && h1.j.zweitkopie.dateien >= 5, 'Zweitkopie gelaufen: mindestens Datei, Metadatei, Sicherung, Protokoll', h1.j.zweitkopie);
  ok(h1.j.ueberwachung && h1.j.ueberwachung.warnungen.length === 0 && h1.j.ueberwachung.sicherung.letzte === h1.j.sicherung.name && h1.j.ueberwachung.sicherung.alterStunden < 1, 'Nach der Sicherung keine Warnungen, Alter unter einer Stunde', h1.j.ueberwachung);
  const bk = path.join(DATA, 'backups', h1.j.sicherung.name), inhalt = gz(bk);
  ok(inhalt.v === 2 && inhalt.docs && Object.keys(inhalt.docs).length === 3 && Array.isArray(inhalt.events) && inhalt.name === 'Sicherungstest', 'Sicherungsdatei: Format 2, 3 Dokumente, Ereignisse, Name', Object.keys(inhalt));
  ok(inhalt.dateien && Array.isArray(inhalt.dateien['users.json']) && inhalt.dateien['users.json'].length === 2 && inhalt.dateien['secret.json'] && !('sessions.json' in inhalt.dateien) && !('status.json' in inhalt.dateien), 'Sicherungsdatei enthält users.json und secret.json, nicht sessions.json und status.json', Object.keys(inhalt.dateien || {}));
  ok(inhalt.dateien['users.json'].every(x => x.hash && !x.pw), 'Benutzer in der Sicherung nur mit Hash', inhalt.dateien['users.json'].map(x => Object.keys(x)));

  /* ---- Zweitkopie auf der Platte: verschlüsselt ---- */
  const enc = path.join(ZWEIT, 'backups', h1.j.sicherung.name + '.enc'), encDatei = path.join(ZWEIT, 'files', fid + '.enc');
  ok(fs.existsSync(enc) && fs.existsSync(encDatei) && fs.existsSync(path.join(ZWEIT, 'files', fid + '.json.enc')), 'Zweitkopie: Sicherung, Datei und Metadatei als .enc', fs.existsSync(ZWEIT) ? fs.readdirSync(ZWEIT) : null);
  ok(fs.readdirSync(path.join(ZWEIT, 'protokoll')).some(f => /^audit-\d{4}-\d\d\.log\.enc$/.test(f)) && fs.existsSync(path.join(ZWEIT, 'protokoll', 'basis.json.enc')), 'Zweitkopie: Änderungsprotokoll (Kette und Ausgangsstand) dabei', fs.readdirSync(path.join(ZWEIT, 'protokoll')));
  ok(fs.readFileSync(enc).subarray(0, 8).toString('latin1') === 'HVSICH01' && Sicherung.istVerschluesselt(enc) && !Sicherung.istVerschluesselt(bk), 'Kennung HVSICH01, istVerschluesselt erkennt Kopie und Original', null);
  ok(!fs.readFileSync(encDatei).includes('Testbeleg Sicherung'), 'Verschlüsselte Datei enthält den Klartext nicht');
  const k = Sicherung.schluessel(KEY), tmpOut = path.join(ROOT, 'entschl.pdf');
  await Sicherung.entschluesseln(k, encDatei, tmpOut);
  ok(fs.readFileSync(tmpOut).equals(belegInhalt), 'Entschlüsselte Datei ist Byte für Byte das Original');
  let fehlerText = ''; try { await Sicherung.entschluesseln(Sicherung.schluessel('falsch'), encDatei, tmpOut + '2'); } catch (e) { fehlerText = e.message; }
  ok(/Schlüssel passt nicht/.test(fehlerText) && !fs.existsSync(tmpOut + '2'), 'Falscher Schlüssel: verständlicher Fehler, keine Zieldatei', fehlerText);
  { const buf = fs.readFileSync(encDatei); buf[buf.length - 20] ^= 0x55; const kaputt = path.join(ROOT, 'kaputt.enc'); fs.writeFileSync(kaputt, buf); let m = ''; try { await Sicherung.entschluesseln(k, kaputt, tmpOut + '3'); } catch (e) { m = e.message; } ok(/verändert/.test(m), 'Veränderte Kopie fällt beim Prüfwert auf', m); }
  fehlerText = ''; try { await Sicherung.entschluesseln(null, encDatei, tmpOut + '4'); } catch (e) { fehlerText = e.message; }
  ok(/fehlt "backupKey"/.test(fehlerText), 'Ohne Schlüssel: Hinweis auf backupKey', fehlerText);
  const ausEnc = Sicherung.sicherungLesen(enc, k);
  ok(JSON.stringify(Object.keys(ausEnc.docs).sort()) === JSON.stringify(Object.keys(inhalt.docs).sort()) && ausEnc.v === 2, 'Verschlüsselte Sicherung lesbar: gleiche Dokumente', Object.keys(ausEnc.docs));
  const st1 = status();
  ok(st1.sicherung && st1.sicherung.ok === true && st1.sicherung.name === h1.j.sicherung.name && st1.zweitkopie && st1.zweitkopie.ok === true && st1.zweitkopie.verschluesselt === true && st1.backup === h1.j.sicherung.name, 'status.json: sicherung, zweitkopie, backup', { s: st1.sicherung, z: st1.zweitkopie });

  /* ---- Zweiter Lauf kopiert nur Veränderte ---- */
  await warte(1100);
  const h2 = await req('POST', '/api/sicherung', {}, C);
  ok(h2.st === 200 && h2.j.zweitkopie.dateien >= 1 && h2.j.zweitkopie.dateien <= 3, 'Zweiter Lauf: nur Sicherung und Protokoll neu kopiert (' + h2.j.zweitkopie.dateien + ')', h2.j.zweitkopie);
  const a1 = audit(DATA);
  ok(zaehl(a1, /"act":"sicherung"/g) === 2 && zaehl(a1, /"act":"zweitkopie"/g) >= 1 && zaehl(a1, /"act":"sicherung von hand"/g) === 2 && zaehl(a1, /"act":"sicherung fehlgeschlagen"/g) === 0, 'Änderungsprotokoll: sicherung, zweitkopie, sicherung von hand', { s: zaehl(a1, /"act":"sicherung"/g), z: zaehl(a1, /"act":"zweitkopie"/g), h: zaehl(a1, /"act":"sicherung von hand"/g) });

  /* ---- Warnungen: alter Stand, Fehler der Zweitkopie und der Nachtprüfung ---- */
  { const st = status(); st.sicherung.zeit = vorStunden(50); st.zweitkopie.ok = false; st.zweitkopie.fehler = 'Platte voll'; st.last = { at: '2026-12-01 03:00', ok: false, fehler: 'Testfehler' }; fs.writeFileSync(path.join(DATA, 'status.json'), JSON.stringify(st)); }
  u = (await req('GET', '/api/status', undefined, C)).j.ueberwachung;
  ok(u.warnungen.some(w => /50 Stunden alt/.test(w)) && u.warnungen.some(w => /Zweitkopie fehlgeschlagen.*Platte voll/.test(w)) && u.warnungen.some(w => /nächtliche Prüfung fehlgeschlagen.*Testfehler/.test(w)) && u.warnungen.some(w => /Nächtliche Prüfung seit \d+ Stunden/.test(w)), 'Warnungen: Alter, Zweitkopie, Nachtprüfung (Fehler und Alter)', u.warnungen);
  ok(u.sicherung.alterStunden >= 49 && u.sicherung.alterStunden <= 51 && u.nacht && u.nacht.ok === false, 'Alter in Stunden und Nachtprüfung im Status', { a: u.sicherung.alterStunden, n: u.nacht });
  const uw1 = befehl(['ueberwachung']);
  ok(uw1.status === 2 && /Hinweis: Der Server läuft gerade/.test(uw1.stdout) && JSON.parse(uw1.stdout.slice(uw1.stdout.indexOf('{'))).warnungen.length >= 4, 'Befehl ueberwachung bei laufendem Server: Exit-Code 2, JSON mit Warnungen', uw1.stdout.slice(0, 300) + uw1.stderr);
  { const st = status(); st.sicherung.zeit = new Date().toISOString(); st.zweitkopie.ok = true; st.zweitkopie.fehler = ''; delete st.last; fs.writeFileSync(path.join(DATA, 'status.json'), JSON.stringify(st)); }
  ok((await req('GET', '/api/status', undefined, C)).j.ueberwachung.warnungen.length === 0, 'Nach der Korrektur wieder ohne Warnungen');
  const sk = befehl(['sicherungsschluessel']);
  ok(sk.status === 0 && /backupKey/.test(sk.stdout) && /^[A-Za-z0-9_-]{43}$/m.test(sk.stdout), 'Befehl sicherungsschluessel liefert einen neuen Schlüssel', sk.stdout);
  const wl = befehl(['wiederherstellen', bk, '--ja']);
  ok(wl.status === 1 && /Der Server läuft gerade/.test(wl.stderr) && docsStand(path.join(DATA, 'docs'))['d/objekte.a~0'], 'Wiederherstellen bei laufendem Server wird abgelehnt', wl.stderr);

  /* ---- Daten nach der Sicherung ändern: ersetzt, neu, gelöscht, zweite Datei ---- */
  const objekte2 = [{ id: 'o1', name: 'Haus Lindenstraße 5 (umbenannt)', ort: 'Hannover' }, { id: 'o2', name: 'Haus Am Markt 2', ort: 'Celle' }];
  ok((await req('PUT', pfad('objekte'), { b: dok('objekte', objekte2) }, C)).st === 200, 'objekte geändert');
  ok((await req('PUT', pfad('tickets'), { b: dok('tickets', [{ id: 't1', titel: 'Heizung tropft' }]) }, C)).st === 200, 'tickets neu angelegt');
  ok((await req('DELETE', pfad('zugaenge'), undefined, C)).st === 200, 'zugaenge gelöscht');
  const up2 = await req('POST', '/api/files', Buffer.from('zweite Datei nach der Sicherung'), C, false, { 'Content-Type': 'text/plain', 'X-Filename': 'zwei.txt' });
  ok(up2.st === 200, 'Zweite Datei hochgeladen (nicht in der Zweitkopie)');
  await stoppen(SRV); SRV = null;

  /* ---- Wiederherstellung: Rückfrage mit „nein“ ändert nichts ---- */
  const vorher = docsStand(path.join(DATA, 'docs'));
  const w0 = befehl(['wiederherstellen', bk], { input: 'nein\n' });
  ok(w0.status === 0 && /Wiederherstellen\? \(ja\/nein\)/.test(w0.stdout) && /Abgebrochen, nichts geändert/.test(w0.stdout), 'Rückfrage erscheint, „nein“ bricht ab', w0.stdout.slice(-400) + w0.stderr);
  ok(/3 in der Sicherung, 3 im Datenordner → 1 kommen hinzu, 1 werden ersetzt, 1 sind gleich, 1 werden gelöscht/.test(w0.stdout), 'Vorschau zählt richtig: 1 neu, 1 ersetzt, 1 gleich, 1 gelöscht', w0.stdout);
  ok(/Einstellungsdateien: .*users\.json.*\n\s+→ bleiben unverändert \(alle mit --alles\)/.test(w0.stdout), 'Vorschau: Einstellungsdateien bleiben ohne --alles unverändert', w0.stdout);
  ok(JSON.stringify(docsStand(path.join(DATA, 'docs'))) === JSON.stringify(vorher) && !fs.readdirSync(path.join(DATA, 'backups')).some(f => f.startsWith('vor-wiederherstellung-')), 'Nach „nein“: Dokumente unverändert, keine Ist-Stand-Sicherung');
  const w1 = befehl(['wiederherstellen'], { input: '' });
  ok(w1.status === 1 && /Aufruf: node server.js wiederherstellen/.test(w1.stderr), 'Ohne Datei: Aufrufhilfe', w1.stderr);
  const w2 = befehl(['wiederherstellen', CFGF, '--ja']);
  ok(w2.status === 1 && /keine Sicherung dieser Software/.test(w2.stderr), 'Falsche Datei wird erkannt', w2.stderr);

  /* ---- Wiederherstellung mit --ja ---- */
  const usersVor = fs.readFileSync(path.join(DATA, 'users.json'), 'utf8');
  const w3 = befehl(['wiederherstellen', bk, '--ja']);
  ok(w3.status === 0 && /Ist-Stand gesichert: data\/backups\/vor-wiederherstellung-/.test(w3.stdout) && /Wiederhergestellt: 3 Dokumente \(1 neu, 1 ersetzt, 1 gelöscht\), 0 Einstellungsdateien/.test(w3.stdout), 'Wiederherstellung läuft durch und meldet 1 neu, 1 ersetzt, 1 gelöscht', w3.stdout.slice(-500) + w3.stderr);
  const vorDatei = fs.readdirSync(path.join(DATA, 'backups')).filter(f => f.startsWith('vor-wiederherstellung-'));
  ok(vorDatei.length === 1, 'Ist-Stand-Sicherung vorhanden', vorDatei);
  const vorInhalt = gz(path.join(DATA, 'backups', vorDatei[0]));
  ok(vorInhalt.v === 2 && vorInhalt.docs['d/tickets.a~0'] && !vorInhalt.docs['d/zugaenge.a~0'] && /umbenannt/.test(vorInhalt.docs['d/objekte.a~0'].j) && /vor der Wiederherstellung/.test(vorInhalt.anlass), 'Ist-Stand-Sicherung enthält den Stand vor der Wiederherstellung', Object.keys(vorInhalt.docs));
  const nachher = docsStand(path.join(DATA, 'docs'));
  ok(JSON.stringify(Object.keys(nachher).sort()) === JSON.stringify(Object.keys(inhalt.docs).sort()) && Object.keys(inhalt.docs).every(p => nachher[p] === JSON.stringify(inhalt.docs[p])), 'Dokumente entsprechen der Sicherung (Inhalt und Menge)', Object.keys(nachher));
  ok(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8') === usersVor && fs.existsSync(path.join(DATA, 'files', up2.j.id)), 'users.json unangetastet, zweite Datei bleibt liegen');
  const a2 = audit(DATA);
  ok(zaehl(a2, /"act":"wiederherstellung begonnen"/g) === 1 && zaehl(a2, /"act":"wiederherstellung"/g) === 1 && zaehl(a2, /"who":"Wiederherstellung","act":"speichern"/g) === 2 && zaehl(a2, /"who":"Wiederherstellung","act":"löschen"/g) === 1, 'Änderungsprotokoll: Beginn, 2× speichern, 1× löschen, Abschluss', { b: zaehl(a2, /"act":"wiederherstellung begonnen"/g), w: zaehl(a2, /"act":"wiederherstellung"/g), s: zaehl(a2, /"who":"Wiederherstellung","act":"speichern"/g), l: zaehl(a2, /"who":"Wiederherstellung","act":"löschen"/g) });
  const stW = status().wiederherstellung;
  ok(stW && stW.neu === 1 && stW.geaendert === 1 && stW.geloescht === 1 && stW.vorher === vorDatei[0] && stW.datei === path.basename(bk), 'status.json: wiederherstellung', stW);

  /* ---- Überwachung als Befehl bei gestopptem Server: Protokoll und Eingang, nur einmal je Befund ---- */
  { const st = status(); st.sicherung.zeit = vorStunden(72); fs.writeFileSync(path.join(DATA, 'status.json'), JSON.stringify(st)); }
  const uw2 = befehl(['ueberwachung']);
  ok(uw2.status === 2 && /72 Stunden alt/.test(uw2.stdout) && !/Server läuft gerade/.test(uw2.stdout), 'Befehl ueberwachung (Server gestoppt): Exit-Code 2 mit Warnung', uw2.stdout.slice(0, 300));
  const a3 = audit(DATA), eingang = JSON.parse(fs.readFileSync(path.join(DATA, 'eingang.json'), 'utf8'));
  ok(zaehl(a3, /"act":"überwachung"/g) === 1 && /72 Stunden alt/.test(a3), 'Warnung steht im Änderungsprotokoll', zaehl(a3, /"act":"überwachung"/g));
  const hinweis = (Array.isArray(eingang) ? eingang : eingang.items || []).find(x => /^uw/.test(x.id));
  ok(hinweis && /Datensicherung: 1 Warnung/.test(hinweis.betr) && /72 Stunden alt/.test(hinweis.text) && hinweis.quelle === 'hinweis', 'Hinweis im Eingang', hinweis);
  befehl(['ueberwachung']);
  ok(zaehl(audit(DATA), /"act":"überwachung"/g) === 1, 'Gleicher Befund wird nicht erneut protokolliert');
  { const st = status(); st.sicherung.zeit = new Date().toISOString(); fs.writeFileSync(path.join(DATA, 'status.json'), JSON.stringify(st)); }
  const uw3 = befehl(['ueberwachung']);
  ok(uw3.status === 0 && zaehl(audit(DATA), /"act":"überwachung ok"/g) === 1, 'Behobene Warnung: Eintrag „überwachung ok“, Exit-Code 0', uw3.stdout.slice(0, 200));

  /* ---- Server wieder starten: Anmeldung, Daten, Hash-Kette ---- */
  SRV = await starten(env);
  const C2 = await login('chef', pwC);
  const o = (await req('GET', pfad('objekte'), undefined, C2)).j;
  ok(o && o.b && /Haus Lindenstraße 5"/.test(o.b.j) && !/umbenannt/.test(o.b.j), 'Nach dem Neustart: objekte im Stand der Sicherung', o);
  ok((await req('GET', pfad('tickets'), undefined, C2)).j.exists === false && (await req('GET', pfad('zugaenge'), undefined, C2)).j.exists === true, 'tickets weg, zugaenge wieder da');
  await warte(12000);
  s = (await req('GET', '/api/status', undefined, C2)).j;
  ok(s.protokoll && s.protokoll.ok === true && s.protokoll.dokumente === 3, 'Hash-Kette nach der Wiederherstellung lückenlos, Dokumente unverändert', s.protokoll);
  ok(s.ueberwachung.warnungen.length === 0 && s.sicherung && s.sicherung.name === path.basename(bk), 'Überwachung ohne Warnungen, letzte Sicherung bekannt', s.ueberwachung.warnungen);
  await stoppen(SRV); SRV = null;

  /* ---- Leerer Server aus der verschlüsselten Kopie: Benutzer, Schlüssel, Dateien ---- */
  const w4 = befehl(['wiederherstellen', enc, '--ja'], { env: env2 });
  ok(w4.status === 0 && /leerer Datenordner, alle werden übernommen/.test(w4.stdout) && /fehlende werden aus .* zurückgeholt/.test(w4.stdout) && /Wiederhergestellt: 3 Dokumente \(3 neu, 0 ersetzt, 0 gelöscht\), \d+ Einstellungsdateien, 2 Dateien zurückgeholt/.test(w4.stdout), 'Leerer Server: alles aus der verschlüsselten Kopie übernommen', w4.stdout.slice(-600) + w4.stderr);
  ok(JSON.parse(fs.readFileSync(path.join(DATA2, 'users.json'), 'utf8')).length === 2 && fs.readFileSync(path.join(DATA2, 'files', fid)).equals(belegInhalt) && fs.existsSync(path.join(DATA2, 'files', fid + '.json')), 'users.json, Datei und Metadatei liegen entschlüsselt im neuen Datenordner');
  ok(JSON.stringify(docsStand(path.join(DATA2, 'docs'))) === JSON.stringify(nachher), 'Dokumente des neuen Servers gleich dem Original');
  CUR = PORT2; SRV2 = await starten(env2);
  const C3 = await login('chef', pwC);
  ok(!!C3, 'Anmeldung mit dem alten Passwort auf dem neuen Server');
  const dl = await req('GET', '/api/files/' + fid, undefined, C3);
  ok(dl.st === 200 && dl.buf.equals(belegInhalt), 'Hochgeladene Datei auf dem neuen Server abrufbar', dl.st);
  s = (await req('GET', '/api/status', undefined, C3)).j;
  ok(s.docs === 3 && s.ueberwachung.hinweise.some(h => /Keine Zweitkopie eingerichtet/.test(h)), 'Neuer Server: 3 Dokumente, Hinweis auf fehlende Zweitkopie', { d: s.docs, h: s.ueberwachung.hinweise });
  await stoppen(SRV2); SRV2 = null; CUR = PORT;

  /* ---- Modul: Randfälle ---- */
  const leer = path.join(ROOT, 'leer.bin'), leerEnc = leer + '.enc'; fs.writeFileSync(leer, '');
  await Sicherung.verschluesseln(k, leer, leerEnc); await Sicherung.entschluesseln(k, leerEnc, leer + '.zurueck');
  ok(fs.statSync(leerEnc).size === 45 && fs.statSync(leer + '.zurueck').size === 0, 'Leere Datei: 29 Byte Kopf plus 16 Byte Prüfwert', fs.statSync(leerEnc).size);
  const gross = path.join(ROOT, 'gross.bin'), grossInhalt = crypto.randomBytes(1200000); fs.writeFileSync(gross, grossInhalt);
  await Sicherung.verschluesseln(k, gross, gross + '.enc'); await Sicherung.entschluesseln(k, gross + '.enc', gross + '.zurueck');
  ok(fs.readFileSync(gross + '.zurueck').equals(grossInhalt) && Sicherung.kopfLesen(gross + '.enc').laenge === 1200000, 'Große Datei als Strom: Original zurück, Länge im Kopf');
  let m = ''; try { Sicherung.sicherungLesen(CFGF, null); } catch (e) { m = e.message; }
  ok(/Feld docs fehlt/.test(m), 'Falsche Datei: kein Feld docs', m);
  const pl = Sicherung.platz(path.join(ROOT, 'gibt', 'es', 'nicht'));
  ok(!pl.fehler && pl.frei > 0 && pl.gesamt >= pl.frei, 'Freier Platz auch für einen noch nicht vorhandenen Pfad', pl);
  const u0 = Sicherung.ueberwachung({ status: {}, backupsDir: path.join(ROOT, 'nix'), dataDir: ROOT, zweitDir: '', key: '', dokumente: 0, schwellen: { platzMinGB: 0, platzMinProzent: 0 } });
  ok(u0.warnungen.length === 0 && u0.hinweise.some(h => /Keine Zweitkopie eingerichtet/.test(h)) && u0.sicherung.letzte === '' && u0.zweitkopie.eingerichtet === false, 'Leerer Server ohne Dokumente: keine Warnung, Hinweis zur Zweitkopie', u0);
  const u1 = Sicherung.ueberwachung({ status: { sicherung: { name: 'sicherung-2026-12-20.json.gz', zeit: vorStunden(40), ok: true }, zweitkopie: { zeit: vorStunden(40), ok: true, dateien: 3 }, protokoll: { ok: false, fehler: ['Dokument x fehlt'] } }, backupsDir: path.join(ROOT, 'nix'), dataDir: ROOT, zweitDir: path.join(ROOT, 'nicht-da'), key: '', dokumente: 5, schwellen: { platzMinGB: 0, platzMinProzent: 0 } });
  ok(u1.warnungen.some(w => /40 Stunden alt/.test(w)) && u1.warnungen.some(w => /nicht erreichbar/.test(w)) && u1.warnungen.some(w => /Zweitkopie seit 40 Stunden/.test(w)) && u1.warnungen.some(w => /Änderungsprotokoll: 1 Befund/.test(w)) && u1.hinweise.some(h => /unverschlüsselt/.test(h)), 'Warnungen: Alter, Ziel fehlt, Zweitkopie alt, Protokollbefund; Hinweis unverschlüsselt', u1.warnungen.concat(u1.hinweise));
  const u2 = Sicherung.ueberwachung({ status: { sicherung: { name: 'x', zeit: new Date().toISOString(), ok: false, fehler: 'ENOSPC' } }, backupsDir: path.join(ROOT, 'nix'), dataDir: ROOT, zweitDir: '', key: '', dokumente: 5, schwellen: { platzMinGB: 1e6 } });
  ok(u2.warnungen.some(w => /Letzte Sicherung fehlgeschlagen.*ENOSPC/.test(w)) && u2.warnungen.some(w => /Wenig freier Platz auf dem Datenlaufwerk/.test(w)), 'Warnungen: Sicherung fehlgeschlagen, wenig Platz (Schwelle 1 PB)', u2.warnungen);

  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (e) { /* Ordner bleibt im Temp */ }
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
