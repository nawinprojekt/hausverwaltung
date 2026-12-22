'use strict';
/* Prüft die Fernwartung im Zusammenspiel: startet die Zentrale (vertrieb/zentrale/zentrale.js) in einem Testordner,
   legt Schlüssel und einen Kunden an und lässt server/meldung.js und server/fernwartung.js gegen sie laufen.
   Nichts verlässt den Rechner (Ports 18190/18191 auf 127.0.0.1). Aufruf: node tests/fernwartung-test.js */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), ZJS = path.join(ROOT, 'vertrieb', 'zentrale', 'zentrale.js');
const Meldung = require(path.join(ROOT, 'server', 'meldung.js')), Fern = require(path.join(ROOT, 'server', 'fernwartung.js'));
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) pass++; else fail++; console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 400))); };
const warte = ms => new Promise(r => setTimeout(r, ms));
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'fwtest-')), ZC = path.join(T, 'zentrale.json');
fs.writeFileSync(ZC, JSON.stringify({ httpPort: 18190, bind: '127.0.0.1', verwaltungPort: 18191, verwaltungBind: '127.0.0.1' }));
const env = Object.assign({}, process.env, { HV_ZENTRALE: ZC });
const cli = (...a) => cp.spawnSync(process.execPath, [ZJS, ...a], { env, encoding: 'utf8' }).stdout;
let Z = null;

(async () => {
  cli('schluessel');
  const vkey = cli('verwaltung-schluessel').trim().split('\n').pop().trim();
  const ka = cli('kunde-anlegen', 'testverwaltung', 'Test', 'Verwaltung'), nr = /Kundennummer: (K\d+)/.exec(ka)[1], schl = /Schlüssel:\s+(\S+)/.exec(ka)[1];
  fs.copyFileSync(path.join(T, 'lizenz-oeffentlich.pem'), path.join(T, 'pub.pem'));
  Z = cp.spawn(process.execPath, [ZJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { if ((await fetch('http://127.0.0.1:18190/health')).ok) break; } catch (e) { /* startet */ } await warte(200); }
  /* Verwaltung der Zentrale */
  const lr = await fetch('http://127.0.0.1:18191/login', { method: 'POST', body: 'schluessel=' + encodeURIComponent(vkey), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const keks = (lr.headers.get('set-cookie') || '').split(';')[0];
  const zv = async (m, u, b) => { const r = await fetch('http://127.0.0.1:18191' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-HV': '1', Cookie: keks }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error((j.error && j.error.message) || r.status), { status: r.status }); return j; };
  ok(!!keks, 'Zentrale: Anmeldung an der Verwaltung');
  let e0 = ''; try { await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'pruefen' }); } catch (e) { e0 = e.message; }
  ok(/nicht gebucht/.test(e0), 'Zentrale: ohne gebuchte Stufe kein Wartungsbefehl', e0);

  /* Kundenserver */
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'fwkunde-')), audits = [], hinweise = [], angelegt = [], entfernt = [];
  const ZEN = Meldung.create({ dataDir: D, log: () => {}, schluesselDatei: path.join(T, 'pub.pem'), bericht: () => ({ programm: 'test' }) });
  ZEN.setzen({ url: 'http://127.0.0.1:18190', kunde: nr, schluessel: schl }, 'Test');
  await ZEN.melden('Test');
  ok(ZEN.lizenz().zustand === 'gueltig' && ZEN.lizenz().signatur === 'ok' && !ZEN.gebucht('wartung'), 'Kunde: signierte Lizenz, Wartung noch nicht gebucht', ZEN.lizenz().zustand);
  let runs = { pruefen: 0, sicherung: 0 }, basis = 'https://hv.beispiel.de';
  const FW = Fern.create({ dataDir: D, log: () => {}, audit: (w, a, d) => audits.push(w + '|' + a + '|' + (d || '')), version: '2026.12.19.1', root: '', schluesselDatei: path.join(T, 'pub.pem'),
    zentrale: { bereit: () => ZEN.bereit(), kunde: () => ZEN.kunde(), gebucht: k => ZEN.gebucht(k), anfrage: (p, b) => ZEN.anfrage(p, b) },
    diagnose: () => ({ version: '2026.12.19.1', konfiguration: { mail: 'smtp' } }),
    protokoll: () => ['2026-12-19T10:00:00.000Z Hausverwaltung-Server 1.0 läuft auf http://203.0.113.45:8080 · App: C:\\Users\\max.mustermann\\hv\\index.html', '2026-12-19T10:01:00.000Z Bestätigungsmail: 550 Empfänger max.mustermann@beispiel.de unbekannt, "Rechnung Müller" IBAN DE89 3704 0044 0532 0130 00 Tel. 0511 1234567',
      '2026-12-19T10:01:30.000Z Eingang nach 5 Versuchen verworfen: m17 Mieterhöhung Familie Schulze', '2026-12-19T10:02:00.000Z Bank Konto Müller WEG: 12 neue Buchungen', '2026-12-19T10:02:30.000Z Fehler bei POST /api/doc: TypeError: x is undefined',
      '    at handle (C:\\Users\\max.mustermann\\hv\\server\\server.js:120:5)', '2026-12-19T10:03:00.000Z Mieter Herr Schulze angelegt', '2026-12-19T10:03:30.000Z Noch kein Benutzer. Ersteinrichtung unter /setup mit dem Einrichtungscode: ab12cd34',
      '2026-12-19T10:04:00.000Z Push an Mozilla/5.0 (Windows NT 10.0): 410', '2026-12-19T10:04:30.000Z [App] Mahnung an Familie Schulze erstellt', '2026-12-19T10:05:00.000Z Fernwartung: Prüfung (B1234, Erika Admin)'],
    aktionen: { pruefen: async () => { runs.pruefen++; return { ok: true, text: 'Prüfung ohne Fehler.' }; }, sicherung: async () => { runs.sicherung++; return 'Sicherung sicherung-2026-12-19.json.gz geschrieben.'; } },
    support: { basisUrl: () => basis, benutzer: id => angelegt.find(u => u.id === id && !entfernt.includes(id)), anlegen: x => { const u = Object.assign({ id: 'u' + angelegt.length }, x); angelegt.push(u); return u; }, entfernen: id => entfernt.push(id) },
    hinweis: x => hinweise.push(x) });

  /* 1. Ferndiagnose */
  await zv('POST', '/api/kunde/' + nr + '/diagnose');
  await FW.abfrage();
  let k = await zv('GET', '/api/kunde/' + nr);
  ok(k.fern.diagnosen.length === 1 && !k.fern.wunsch, 'Diagnose: angefordert, automatisch gesendet, Wunsch erledigt', k.fern);
  const dg = (await zv('GET', '/api/diagnose/' + k.fern.diagnosen[0].id)).diagnose, txt = JSON.stringify(dg.protokoll.server);
  ok(dg.protokoll.server.length === 11 && !/mustermann|DE89|Rechnung Müller|\.45|1234567|Schulze|Konto Müller|ab12cd34|Erika|Mozilla/.test(txt) && /<E-Mail>/.test(txt) && /<IBAN>/.test(txt) && /203\.0\.113\.x/.test(txt), 'Diagnose: Positivliste – Namen, Betreff, Einrichtungscode, Adressen, IBAN und Nummern unkenntlich', dg.protokoll.server);
  ok(/^\(1 Zeile\(n\) ohne bekannte Form ausgelassen\)$/.test(dg.protokoll.server[0]) && /Eingang nach 5 Versuchen verworfen: …"?$/.test(txt.replace(/\\"/g, '"').split('","').find(z => /verworfen/.test(z)) || '') && /Bank …: 12 neue Buchungen/.test(txt) && /Fehler bei POST \/api\/doc: TypeError/.test(txt) && /at handle/.test(txt) && /\[App\] …/.test(txt) && /Fernwartung: Prüfung \(B1234\)/.test(txt), 'Diagnose: bekannte Zeilenformen bleiben lesbar, unbekannte fallen weg', dg.protokoll.server);
  ok(dg.technik.konfiguration.mail === 'smtp' && dg.fernwartung.befehle === 'auto', 'Diagnose: Technikwerte und Stand der Fernwartung dabei');
  FW.setzen({ diagnoseAuto: false }, 'Admin'); await zv('POST', '/api/kunde/' + nr + '/diagnose'); await FW.abfrage();
  ok(!!FW.status().wunsch && (await zv('GET', '/api/kunde/' + nr)).fern.diagnosen.length === 1, 'Diagnose: ohne Automatik wartet der Wunsch auf den Admin');
  await FW.diagnoseSenden('Admin');
  ok(!FW.status().wunsch && (await zv('GET', '/api/kunde/' + nr)).fern.diagnosen.length === 2, 'Diagnose: „jetzt senden“ erfüllt den Wunsch');

  /* 2. Wartungsbefehle */
  await zv('PUT', '/api/kunde/' + nr, { lizenz: { stufen: { tunnel: false, wartung: true, support: true } } });
  await ZEN.melden('Test');
  ok(ZEN.gebucht('wartung') && ZEN.gebucht('support'), 'Lizenz: Wartung und Support gebucht');
  const b1 = await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'pruefen' });
  ok(b1.status === 'neu' && !b1.signiert, 'Zentrale: Befehl angelegt, Signatur bleibt intern');
  await FW.abfrage(); await warte(50); await FW.abfrage();
  k = await zv('GET', '/api/kunde/' + nr);
  ok(runs.pruefen === 1 && k.fern.befehle[0].status === 'ok' && /ohne Fehler/.test(k.fern.befehle[0].text), 'Befehl: abgeholt, automatisch ausgeführt, Ergebnis zurück', k.fern.befehle[0]);
  await FW.abfrage(); ok(runs.pruefen === 1, 'Befehl: läuft nur einmal');
  FW.setzen({ befehle: 'freigabe' }, 'Admin');
  await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'sicherung' }); await FW.abfrage();
  let bs = FW.status().befehle[0];
  ok(bs.status === 'freigabe' && runs.sicherung === 0 && hinweise.length === 1 && /wartet auf Freigabe/.test(hinweise[0].betr), 'Freigabe: Befehl wartet, Hinweis im Posteingang', bs);
  await FW.abfrage(); ok((await zv('GET', '/api/kunde/' + nr)).fern.befehle[0].status === 'freigabe', 'Freigabe: Zentrale sieht „wartet auf Freigabe“');
  await FW.entscheiden(bs.id, true, 'Admin'); await warte(50);
  ok(runs.sicherung === 1 && FW.status().befehle[0].status === 'ok', 'Freigabe: nach Freigabe ausgeführt');
  await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'neustart' }); await FW.abfrage();
  await FW.entscheiden(FW.status().befehle[0].id, false, 'Admin');
  ok(FW.status().befehle[0].status === 'abgelehnt', 'Freigabe: Ablehnen');
  FW.setzen({ befehle: 'auto' }, 'Admin');
  await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'neustart' }); await FW.abfrage(); await warte(50);
  ok(FW.status().befehle[0].status === 'fehler' && /Dienst-Wächter/.test(FW.status().befehle[0].text), 'Neustart ohne Dienst-Wächter wird abgelehnt statt den Server zu beenden', FW.status().befehle[0]);
  await warte(100); ok((await zv('GET', '/api/kunde/' + nr)).fern.befehle[0].status === 'fehler', 'Ergebnis ist ohne weitere Abfragerunde bei der Zentrale');
  await zv('POST', '/api/kunde/' + nr + '/befehl', { befehl: 'update' }); await FW.abfrage(); await warte(50);
  ok(FW.status().befehle[0].status === 'fehler' && /Setup/.test(FW.status().befehle[0].text), 'Update ohne Setup: Fehler mit Grund');
  /* gefälscht, abgelaufen, fremder Kunde, doppelt */
  const fremd = crypto.generateKeyPairSync('ed25519').privateKey, echt = crypto.createPrivateKey(fs.readFileSync(path.join(T, 'lizenz-privat.pem')));
  const sig = (d, key) => { const daten = Buffer.from(JSON.stringify(d)).toString('base64url'); return { daten, signatur: crypto.sign(null, Buffer.from(daten), key).toString('base64url') }; };
  const bis = new Date(Date.now() + 3600e3).toISOString(), I = FW._intern;
  I.annehmen([sig({ art: 'befehl', id: 'Bfalsch1', kunde: nr, befehl: 'sicherung', bis }, fremd)]);
  I.annehmen([sig({ art: 'befehl', id: 'Balt0001', kunde: nr, befehl: 'sicherung', bis: new Date(Date.now() - 1000).toISOString() }, echt)]);
  I.annehmen([sig({ art: 'befehl', id: 'Bkunde01', kunde: 'K9999', befehl: 'sicherung', bis }, echt)]);
  I.annehmen([sig({ art: 'befehl', id: 'Bunbek01', kunde: nr, befehl: 'format-c', bis }, echt)]);
  const by = id => FW.status().befehle.find(b => b.id === id) || {};
  ok(/Signatur ungültig/.test(by('Bfalsch1').text) && /abgelaufen/.test(by('Balt0001').text) && /anderen Kundennummer/.test(by('Bkunde01').text) && /Unbekannter Befehl/.test(by('Bunbek01').text) && runs.sicherung === 1, 'Abgelehnt: fremde Signatur, abgelaufen, fremder Kunde, unbekannter Befehl', ['Bfalsch1', 'Balt0001', 'Bkunde01', 'Bunbek01'].map(by));
  const n0 = FW.status().befehle.length; I.annehmen([sig({ art: 'befehl', id: 'Bfalsch1', kunde: nr, befehl: 'sicherung', bis }, echt)]);
  ok(FW.status().befehle.length === n0 && runs.sicherung === 1, 'Eine schon gesehene Nummer läuft nie (auch nicht neu signiert)');
  /* Wartungsaufgabe mit Setup-Ordner */
  const R = fs.mkdtempSync(path.join(os.tmpdir(), 'fwroot-')); fs.mkdirSync(path.join(R, 'werkzeug')); fs.mkdirSync(path.join(R, 'protokoll')); fs.writeFileSync(path.join(R, 'werkzeug', 'Update.ps1'), '# Attrappe');
  const FW2 = Fern.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'fwk2-')), log: () => {}, root: R, schluesselDatei: path.join(T, 'pub.pem'), zentrale: { bereit: () => false, kunde: () => nr, gebucht: () => true, anfrage: async () => ({}) }, aktionen: {}, support: { basisUrl: () => '' } });
  FW2._intern.annehmen([sig({ art: 'befehl', id: 'Bupd0001', kunde: nr, befehl: 'update', bis }, echt)]); await warte(50);
  const af = JSON.parse(fs.readFileSync(path.join(R, 'protokoll', 'wartung-auftrag.json'), 'utf8'));
  ok(af.id === 'Bupd0001' && af.befehl === 'update' && FW2.status().befehle[0].status === 'laeuft', 'Update: Auftrag für die Wartungsaufgabe abgelegt', af);
  fs.writeFileSync(path.join(R, 'protokoll', 'wartung-ergebnis.json'), '\uFEFF' + JSON.stringify({ id: 'Bupd0001', ok: true, text: 'Ergebnis: ok 2026.12.19.1 -> 2026.12.19.2', ende: new Date().toISOString() }));
  const s2 = FW2.status().befehle[0];
  ok(s2.status === 'ok' && /2026.12.19.2/.test(s2.text) && !fs.existsSync(path.join(R, 'protokoll', 'wartung-ergebnis.json')), 'Update: Ergebnis der Aufgabe übernommen', s2);
  /* echte Update.ps1 im Auftragsmodus (Rückfall ohne gesicherte Version: bricht vor jedem Eingriff ab) */
  if (process.platform === 'win32') {
    fs.copyFileSync(path.join(ROOT, 'vertrieb', 'setup', 'Update.ps1'), path.join(R, 'werkzeug', 'Update.ps1'));
    fs.writeFileSync(path.join(R, 'protokoll', 'wartung-auftrag.json'), JSON.stringify({ id: 'Bzur0001', befehl: 'zurueck', zeit: new Date().toISOString() }));
    FW2._intern.ST().befehle.unshift({ id: 'Bzur0001', befehl: 'zurueck', name: 'Rückfall', status: 'laeuft', start: new Date().toISOString() });
    cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(R, 'werkzeug', 'Update.ps1'), '-Auftrag'], { encoding: 'utf8', timeout: 120000 });
    const s3 = FW2.status().befehle.find(b => b.id === 'Bzur0001');
    ok(s3.status === 'fehler' && /Code 1/.test(s3.text) && !fs.existsSync(path.join(R, 'protokoll', 'wartung-auftrag.json')), 'Update.ps1 -Auftrag: Rückfall ohne Sicherung meldet Fehler zurück, Auftrag verbraucht', s3);
    fs.writeFileSync(path.join(R, 'protokoll', 'wartung-auftrag.json'), JSON.stringify({ id: 'Bbad0001', befehl: 'format', zeit: '' }));
    const r4 = cp.spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(R, 'werkzeug', 'Update.ps1'), '-Auftrag'], { encoding: 'utf8', timeout: 60000 });
    ok(r4.status === 1 && !fs.existsSync(path.join(R, 'protokoll', 'wartung-auftrag.json')) && !fs.existsSync(path.join(R, 'protokoll', 'wartung-ergebnis.json')), 'Update.ps1 -Auftrag: nicht erlaubter Befehl wird verworfen', r4.stdout);
  }

  /* 3. Support-Sitzung */
  let e1 = ''; try { FW.supportFreigeben({ minuten: 45, rolle: 'admin' }, 'Admin'); } catch (e) { e1 = e.message; } ok(/Dauer/.test(e1), 'Support: nur feste Dauern');
  const fr = FW.supportFreigeben({ minuten: 30, rolle: 'mitarbeiter' }, 'Admin');
  ok(/^\d{6}$/.test(fr.pin) && fr.status === 'offen', 'Support: freigegeben mit sechsstelliger PIN');
  let e2 = ''; try { FW.supportFreigeben({ minuten: 30, rolle: 'lesen' }, 'Admin'); } catch (e) { e2 = e.message; } ok(/schon eine/.test(e2), 'Support: nur eine Sitzung zugleich');
  await warte(100); await FW.abfrage();
  k = await zv('GET', '/api/kunde/' + nr); const zs = k.fern.sitzungen[0];
  ok(zs && zs.status === 'offen' && /^https:\/\/hv\.beispiel\.de\/support\/[\w-]{30,}$/.test(zs.url) && !JSON.stringify(k).includes(fr.pin), 'Support: Link liegt in der Zentrale, die PIN nicht', zs);
  const token = zs.url.split('/support/')[1];
  ok(FW.supportAnmelden('falsch' + token).fehler && FW.supportAnmelden(token, '000000').fehler === 'Die PIN stimmt nicht.' || fr.pin === '000000', 'Support: falscher Link oder falsche PIN');
  const an = FW.supportAnmelden(token, fr.pin);
  ok(an.benutzer && angelegt.length === 1 && angelegt[0].rolle === 'mitarbeiter' && angelegt[0].bis === fr.bis && /Support Hersteller/.test(angelegt[0].name), 'Support: Anmeldung legt befristeten Benutzer an', angelegt[0]);
  FW.supportAnmelden(token, fr.pin); ok(angelegt.length === 1, 'Support: zweite Anmeldung nutzt denselben Benutzer');
  FW.beenden(fr.id, 'Admin', 'beendet', 'fertig');
  ok(entfernt.includes(angelegt[0].id) && FW.supportAnmelden(token, fr.pin).fehler === 'Diese Support-Sitzung ist beendet.', 'Support: Beenden löscht den Benutzer, der Link gilt nicht mehr');
  await FW.abfrage(); k = await zv('GET', '/api/kunde/' + nr);
  ok(k.fern.sitzungen[0].status === 'beendet' && !k.fern.sitzungen[0].url && k.fern.sitzungen[0].angemeldet, 'Support: Zentrale sieht Ende und Nutzung, Link gelöscht', k.fern.sitzungen[0]);
  const f2 = FW.supportFreigeben({ minuten: 30, rolle: 'lesen' }, 'Admin'); await warte(50); await FW.abfrage();
  const t2 = (await zv('GET', '/api/kunde/' + nr)).fern.sitzungen[0].url.split('/support/')[1];
  for (let i = 0; i < 5; i++) FW.supportAnmelden(t2, String((+f2.pin + 1) % 1e6).padStart(6, '0'));
  ok(FW.status().sitzungen[0].status === 'beendet' && FW.supportAnmelden(t2, f2.pin).fehler, 'Support: nach fünf falschen PINs beendet');
  const f3 = FW.supportFreigeben({ minuten: 30, rolle: 'lesen' }, 'Admin'); FW._intern.ST().sitzungen[0].bis = new Date(Date.now() - 1000).toISOString(); FW.aufraeumen();
  ok(FW.status().sitzungen[0].status === 'abgelaufen' && !FW.status().sitzungen[0].pin && f3.pin, 'Support: Ablauf beendet die Sitzung');
  basis = ''; const f4 = FW.supportFreigeben({ minuten: 30, rolle: 'lesen' }, 'Admin');
  ok(f4.ohneAdresse === true, 'Support: ohne Adresse von außen ein deutlicher Hinweis'); FW.beenden(f4.id, 'Admin');
  let e3 = ''; await zv('PUT', '/api/kunde/' + nr, { lizenz: { stufen: { tunnel: false, wartung: true, support: false } } }); await ZEN.melden('Test');
  try { FW.supportFreigeben({ minuten: 30, rolle: 'lesen' }, 'Admin'); } catch (e) { e3 = e.message; } ok(/nicht gebucht/.test(e3), 'Support: ohne gebuchte Stufe keine Freigabe');

  /* Fälle */
  FW.anfrage({ text: 'Die Kontoauszüge kommen seit gestern nicht mehr an.', kontakt: 'Büro, 0511 000000' }, 'Admin'); await warte(50); await FW.abfrage();
  let u = await zv('GET', '/api/uebersicht');
  const fall = u.faelle.find(x => x.quelle === 'anfrage');
  ok(fall && fall.kunde === nr && /Kontoauszüge/.test(fall.titel) && FW.status().anfragen[0].gemeldet, 'Fall: Hilfe-Anfrage des Kunden wird zum Fall, quittiert', fall);
  let e4 = ''; try { await zv('PUT', '/api/fall/' + fall.nr, { status: 'erledigt' }); } catch (e) { e4 = e.message; } ok(/Ursache/.test(e4), 'Fall: ohne Ursache kein Abschluss');
  await zv('PUT', '/api/fall/' + fall.nr, { ursache: 'hardware', minuten: 25, status: 'erledigt', text: 'Router hatte die Verbindung zur Bank gesperrt.' });
  const f5 = await zv('POST', '/api/fall', { kunde: nr, titel: 'Fehler im Mahnlauf' }); await zv('PUT', '/api/fall/' + f5.nr, { ursache: 'software', minuten: 40, status: 'erledigt' });
  await FW.abfrage();
  const st = FW.status();
  ok(st.faelle.length === 2 && st.kosten.frei === 1 && st.kosten.pflichtig === 1 && st.kosten.minutenPflichtig === 25 && st.faelle.some(x => /Router/.test(x.text)), 'Fall: Kunde sieht Ursache, Text und was kostenpflichtig ist', st.kosten);
  u = await zv('GET', '/api/uebersicht');
  ok(u.abrechnung.length === 1 && u.abrechnung[0].minuten === 25 && u.abrechnung[0].kunde === nr, 'Abrechnung: nur kostenpflichtige erledigte Fälle', u.abrechnung);
  ok(audits.some(a => /wartungsbefehl freigegeben/.test(a)) && audits.some(a => /support-sitzung freigegeben/.test(a)) && audits.some(a => /support-sitzung angemeldet/.test(a)) && audits.some(a => /hilfe angefordert/.test(a)), 'Protokoll: Freigaben, Anmeldung und Anfragen stehen im Audit');
  /* Sperre */
  await zv('PUT', '/api/kunde/' + nr, { gesperrt: true });
  let e5 = ''; try { await FW.abfrage(); } catch (e) { e5 = e.message; } ok(/gesperrt/.test(e5) && /gesperrt/.test(FW.status().fehler), 'Gesperrter Kunde: Zentrale weist die Abfrage ab', e5);

  console.log('\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen');
  Z.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ABBRUCH ' + e.stack); if (Z) Z.kill(); process.exit(1); });
