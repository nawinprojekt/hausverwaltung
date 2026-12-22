'use strict';
/* Tests für den Datenexport als Exit-Garantie (server/export.js, LIESMICH Abschnitt 27): Ein echter Server läuft mit
   leerem Datenordner, bekommt Stammdaten, Buchungen, Beschlüsse, ein Protokoll, ein Schreiben, ein eingebettetes Bild und
   eine hochgeladene Datei. Dann wird exportiert – als Ordner über die Befehlszeile und als ZIP über die Schnittstelle –
   und alles zurückgelesen: CSV (Semikolon, Dezimalkomma, Anführungszeichen), JSON, Textdateien, Dateien, Inhalts-
   verzeichnis mit Prüfsummen, ZIP-Verzeichnis, Rechte und Änderungsprotokoll.
   Aufruf:   node tests/export-test.js      (oder mit der VS-Code-Laufzeit, siehe server/LIESMICH.md)
   Ergebnis: Konsole und tests/export-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http'), zlib = require('zlib'), crypto = require('crypto');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); } };
let SRV = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'export-test.txt'), s); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-export-')), PORT = 18900 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data');
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Exporttest Verwaltung', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44', mail: { type: 'aus' } }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Anlegen fehlgeschlagen: ' + r.stdout + r.stderr); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));

function req(m, p, body, cookie, form, extraH) {
  return new Promise((res, rej) => {
    const b = body === undefined ? null : form || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    const h = Object.assign(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' }, extraH || {});
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { const chunks = []; x.on('data', c => chunks.push(c)); x.on('end', () => { const buf = Buffer.concat(chunks), d = buf.toString('utf8'); let j = null; try { j = JSON.parse(d); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, j, h: x.headers, t: d, buf }); }); });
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

/* CSV-Leser für den Test: Semikolon, Anführungszeichen mit "" als Escape, CRLF, BOM */
function csvLesen(txt) {
  txt = txt.replace(/^\uFEFF/, ''); const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) { if (c === '"') { if (txt[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ';') { row.push(cell); cell = ''; } else if (c === '\r') { /* CRLF */ } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.length > 1 || r[0] !== '').map(r => { const o = {}; head.forEach((h, i) => { o[h] = r[i]; }); return o; });
}
/* ZIP-Leser für den Test: zentrales Verzeichnis, Datenbeschreiber, Deflate */
function zipLesen(buf) {
  let eo = buf.length - 22; while (eo >= 0 && buf.readUInt32LE(eo) !== 0x06054b50) eo--;
  if (eo < 0) throw new Error('kein ZIP-Ende');
  const n = buf.readUInt16LE(eo + 10), cdOff = buf.readUInt32LE(eo + 16), out = {}; let p = cdOff;
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zentrales Verzeichnis kaputt');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lo = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('lokaler Kopf kaputt: ' + name);
    const lnl = buf.readUInt16LE(lo + 26), lel = buf.readUInt16LE(lo + 28), dataOff = lo + 30 + lnl + lel;
    const raw = buf.slice(dataOff, dataOff + csize), data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    const dd = buf.readUInt32LE(dataOff + csize) === 0x08074b50;
    out[name] = { data, method, crc, usize, flags, dd, crcOk: zlib.crc32 ? zlib.crc32(data) === crc : true, sizeOk: data.length === usize };
    p += 46 + nl + el + cl;
  }
  return out;
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const lesen = (root, rel) => fs.readFileSync(path.join(root, ...rel.split('/')));

(async () => {
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM);

  /* Datei hochladen (Beleg) und Daten anlegen: Umlaute, Semikolon, Anführungszeichen, Zeilenumbruch, Zahlen, Verschachtelung, Dateiverweis, eingebettetes Bild */
  const belegInhalt = Buffer.from('%PDF-1.4 Beleg Nr. 1 – Müller & Söhne; "Dach" ' + 'x'.repeat(3000));
  const up = await req('POST', '/api/files', belegInhalt, C, false, { 'Content-Type': 'application/pdf', 'X-Filename': encodeURIComponent('Beleg Nr. 1 – Müller & Söhne: "Dach"/2026.pdf') });
  ok(up.st === 200 && /^[a-f0-9]{32}$/.test(up.j.id), 'Datei hochgeladen', up.j);
  const fid = up.j.id;
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c636000020000050001e221bc330000000049454e44ae426082', 'hex');
  const objekte = [{ id: 'o1', name: 'Lindenweg 4, 30159 Hannover', art: 'WEG', eig: 'WEG Lindenweg 4', jahr: 2026 }, { id: 'o2', name: 'Bahnhofstraße 12; Hinterhaus', art: 'MV', eig: 'Erwin "Ede" Eigner', jahr: 2026 }];
  const einheiten = [{ id: 'e1', obj: objekte[0].name, einh: 'WE 1', mea: 98.5, flaeche: 72, pers: 2 }, { id: 'e2', obj: objekte[0].name, einh: 'WE 2', mea: 101.5, flaeche: 80 }, { id: 'e3', obj: objekte[1].name, einh: 'EG links', flaeche: 55.25 }];
  const zugaenge = [{ id: 'z1', name: 'Daniela Schubert', rolle: 'Eigentümer', obj: objekte[0].name, einh: 'WE 1', mail: 'daniela@beispiel.invalid', tel: '+49 511 815339', adr: 'Am Anger 21\n30519 Hannover', iban: 'DE40250501800007026449' }, { id: 'z2', name: 'Jürgen Özdemir', rolle: 'Mieter', obj: objekte[1].name, einh: 'EG links', adr: 'Bahnhofstraße 12; Hinterhaus\n30159 Hannover', notiz: '=SUMME(A1)' }];
  const mv = [{ id: 'm1', obj: objekte[1].name, einh: 'EG links', mieter: 'Jürgen Özdemir', beginn: '2016-08-01', miete: 543.2, nk: 134.4, kaution: 1629.6, mietart: 'Staffelmiete', staffel: [{ ab: '2027-01-01', miete: 564.93 }, { ab: '2028-01-01', miete: 587.5 }], aktiv: true }];
  const buchungen = [{ id: 'b1', obj: objekte[0].name, text: 'Stadtwerke – Wasser/Abwasser', datum: '2026-02-25', konto: '4100 Wasser / Abwasser', betrag: -925.84 }, { id: 'b2', obj: objekte[0].name, text: 'Hausgeld Schubert', datum: '2026-03-04', konto: '8000 Hausgeld', betrag: 319.49 }, { id: 'b3', obj: objekte[1].name, text: 'Miete Özdemir', datum: '2026-03-02', konto: '8100 Miete', betrag: 677.6, beleg: '/api/files/' + fid }];
  const beschl = [{ id: 'bs1', obj: objekte[0].name, top: 'TOP 1', datum: '2026-05-28', text: 'Genehmigung der Jahresabrechnung 2025', erg: 'angenommen', ja: 50, nein: 0, enth: 4 }, { id: 'bs2', obj: objekte[0].name, top: 'TOP 2', datum: '2026-05-28', text: 'Austausch der Briefkastenanlage; Angebot "Nord"', erg: 'abgelehnt', ja: 10, nein: 30, enth: 4 }];
  const protok = [{ id: 'pr1', etv: 'etv1', obj: objekte[0].name, datum: '2026-05-28', titel: 'Protokoll ordentliche Eigentümerversammlung 2026', text: 'Versammlungsleitung: Jonas Weber.\nBeschlussfähigkeit festgestellt.\n\nTOP 1 bis 2 siehe Beschluss-Sammlung.', gespeichert: '2026-05-29' }];
  const doks = [{ id: 'd1', datum: '2026-06-01', zeit: '09:15', titel: 'Zahlungserinnerung Özdemir', art: 'Mahnwesen', text: 'Sehr geehrter Herr Özdemir,\n\nbitte überweisen Sie 677,60 €.\n\nMit freundlichen Grüßen', obj: objekte[1].name, einh: 'EG links', empf: 'Jürgen Özdemir\nBahnhofstraße 12', st: 'freigegeben', von: 'Chef', ver: 1 }];
  const tickets = [{ id: 't1', titel: 'Wasserfleck an der Decke', typ: 'Auftrag', obj: objekte[0].name, st: 'Offen', am: '2026-12-06', fotos: [{ n: 'beleg.pdf', typ: 'application/pdf', url: '/api/files/' + fid }, { n: 'fehlt.jpg', typ: 'image/jpeg', url: '/api/files/' + 'f'.repeat(32) }] }];
  const expose = [{ id: 'x1', titel: 'Helle 2-Zimmer-Wohnung', obj: objekte[1].name, bilder: [{ titel: 'Titelbild', url: 'data:image/png;base64,' + png.toString('base64') }] }];
  const selbst = [{ id: 's1', name: 'Bewerberin Vertraulich', einkommen: 3100 }];
  const firma = { k: 'firma', t: 'o', j: JSON.stringify({ _: [1, { name: 'Exporttest Verwaltung GmbH', mail: 'post@exporttest.invalid', adr: 'Georgstraße 10\n30159 Hannover' }] }) };
  const listen = { objekte, einheiten, zugaenge, mv, buchungen, beschl, protok, doks, tickets, expose, selbst };
  for (const k of Object.keys(listen)) ok((await req('PUT', '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0'), { b: dok(k, listen[k]) }, C)).st === 200, 'Liste ' + k + ' gespeichert');
  ok((await req('PUT', '/api/doc?p=' + encodeURIComponent('c/firma.o~0'), { b: firma }, C)).st === 200, 'Firma gespeichert');
  await warte(300);

  /* 1. Export als Ordner über die Befehlszeile (bei laufendem Server: nicht im Änderungsprotokoll, aber vollständig) */
  const zielOrdner = path.join(ROOT, 'export');
  const cli = cp.spawnSync(process.execPath, [SJS, 'export', zielOrdner], { env, encoding: 'utf8' });
  ok(cli.status === 0 && /Export geschrieben/.test(cli.stdout), 'Befehl export läuft durch', (cli.stdout + cli.stderr).slice(-400));
  ok(/Server läuft gerade/.test(cli.stdout), 'Bei laufendem Server sagt der Befehl, dass er nicht protokolliert wird');
  const exp = fs.readdirSync(zielOrdner).filter(f => /^Export-\d{4}-\d\d-\d\d_\d\d-\d\d$/.test(f)).map(f => path.join(zielOrdner, f))[0];
  ok(!!exp, 'Exportordner Export-JJJJ-MM-TT_HH-MM angelegt', fs.readdirSync(zielOrdner));
  const inhalt = JSON.parse(lesen(exp, 'INHALT.json')), md = lesen(exp, 'INHALT.md').toString('utf8');
  ok(inhalt.format === 'hausverwaltung-export' && inhalt.verwaltung === 'Exporttest Verwaltung' && inhalt.datensaetze === Object.values(listen).reduce((a, l) => a + l.length, 0), 'INHALT.json: Format, Verwaltung, Zahl der Datensätze', { ds: inhalt.datensaetze });
  ok(Object.keys(listen).every(k => inhalt.listen.some(l => l.schluessel === k)), 'Jede Liste steht im Inhaltsverzeichnis', inhalt.listen.map(l => l.schluessel));
  const li = k => inhalt.listen.find(l => l.schluessel === k);
  ok(li('objekte').ordner === '01 Stammdaten' && li('buchungen').ordner === '02 Buchungen' && li('beschl').ordner === '04 Versammlungen und Beschlüsse' && li('doks').ordner === '08 Schreiben' && li('expose').ordner === '06 Vermarktung', 'Listen liegen in sprechenden Ordnern');
  ok(li('objekte').name === 'Objekte' && li('zugaenge').name.startsWith('Personen') && li('selbst').name === 'Selbstauskünfte', 'Listen tragen deutsche Namen');
  ok(/^# Datenexport Exporttest Verwaltung/.test(md) && /## So lesen Sie diesen Export/.test(md) && /Dezimalkomma/.test(md) && /## Objekte/.test(md) && /Lindenweg 4, 30159 Hannover \| WEG \| 2 \|/.test(md) && /### 01 Stammdaten/.test(md) && /`objekte.csv`, `objekte.json` \| Objekte \| 2 \|/.test(md), 'INHALT.md: Anleitung, Objektübersicht, Ordner mit Listen und Zahlen');
  ok(/## Feldnamen/.test(md) && /`obj` \| Objekt/.test(md), 'INHALT.md erklärt die häufigen Feldnamen');
  /* CSV zurücklesen */
  const ob = csvLesen(lesen(exp, '01 Stammdaten/objekte.csv').toString('utf8'));
  ok(ob.length === 2 && ob[0].id === 'o1' && ob[0].name === 'Lindenweg 4, 30159 Hannover' && ob[1].name === 'Bahnhofstraße 12; Hinterhaus' && ob[1].eig === 'Erwin "Ede" Eigner' && ob[0].jahr === '2026', 'objekte.csv: Umlaute, Semikolon und Anführungszeichen im Wert kommen heil zurück', ob);
  const zu = csvLesen(lesen(exp, '01 Stammdaten/zugaenge.csv').toString('utf8'));
  ok(zu.length === 2 && zu[0].adr === 'Am Anger 21\n30519 Hannover' && zu[0].tel === '+49 511 815339' && zu[1].notiz === "'=SUMME(A1)", 'zugaenge.csv: Zeilenumbruch in der Zelle, Telefonnummer mit + unverändert, Formel entschärft', zu);
  const mvc = csvLesen(lesen(exp, '01 Stammdaten/mv.csv').toString('utf8'));
  ok(mvc[0].miete === '543,2' && mvc[0].kaution === '1629,6' && mvc[0].aktiv === 'ja' && JSON.parse(mvc[0].staffel)[1].miete === 587.5, 'mv.csv: Dezimalkomma, ja/nein, Verschachtelung als JSON in der Zelle', mvc[0]);
  const bu = csvLesen(lesen(exp, '02 Buchungen/buchungen.csv').toString('utf8'));
  ok(bu.length === 3 && bu[0].betrag === '-925,84' && bu[2].beleg === '/api/files/' + fid, 'buchungen.csv: negative Beträge und Dateiverweise', bu);
  const kopf = lesen(exp, '02 Buchungen/buchungen.csv').toString('utf8');
  ok(kopf.charCodeAt(0) === 0xFEFF && kopf.slice(1).split('\r\n')[0] === 'id;obj;text;datum;konto;betrag;beleg', 'CSV beginnt mit BOM, id zuerst, Spalten in Reihenfolge des Auftretens, CRLF', kopf.split('\r\n')[0]);
  /* JSON exakt */
  const bj = JSON.parse(lesen(exp, '02 Buchungen/buchungen.json').toString('utf8')), mj = JSON.parse(lesen(exp, '01 Stammdaten/mv.json').toString('utf8'));
  ok(JSON.stringify(bj) === JSON.stringify(buchungen) && JSON.stringify(mj) === JSON.stringify(mv), 'JSON je Liste ist mit den gespeicherten Daten identisch');
  const sj = JSON.parse(lesen(exp, '06 Vermarktung/selbst.json').toString('utf8'));
  ok(sj.length === 1 && sj[0].einkommen === 3100, 'Auch Listen mit Leserechten (Selbstauskünfte) sind im Export, denn er ist vollständig');
  /* Einstellungen (Firma) */
  const fj = JSON.parse(lesen(exp, '01 Stammdaten/Einstellungen/firma.json').toString('utf8'));
  ok(fj.name === 'Exporttest Verwaltung GmbH' && inhalt.einstellungen.some(e => e.schluessel === 'firma'), 'Einstellungen ohne Listenform (Firma) als eigene JSON-Datei');
  /* Texte */
  const txtDir = path.join(exp, '08 Schreiben', 'Schreiben als Text'), txts = fs.readdirSync(txtDir);
  ok(txts.length === 1 && txts[0] === '2026-06-01 Zahlungserinnerung Özdemir – Mahnwesen.txt', 'Schreiben als Textdatei mit Datum und Titel im Namen', txts);
  const t1 = fs.readFileSync(path.join(txtDir, txts[0]), 'utf8');
  ok(/^Zahlungserinnerung Özdemir – Mahnwesen\r\n=+\r\ndatum: 2026-06-01\r\n/.test(t1) && /empf: Jürgen Özdemir \| Bahnhofstraße 12\r\n/.test(t1) && /\r\n\r\nSehr geehrter Herr Özdemir,\r\n\r\nbitte überweisen Sie 677,60 €\./.test(t1), 'Textdatei: Kopf mit Feldern, dann der Brieftext', t1.slice(0, 300));
  const pDir = path.join(exp, '04 Versammlungen und Beschlüsse', 'Protokolle als Text');
  ok(fs.existsSync(pDir) && fs.readdirSync(pDir)[0] === '2026-05-28 Protokoll ordentliche Eigentümerversammlung 2026.txt', 'Versammlungsprotokoll als Textdatei', fs.existsSync(pDir) && fs.readdirSync(pDir));
  /* Dateien */
  const dokCsv = csvLesen(lesen(exp, '10 Dokumente/dokumente.csv').toString('utf8'));
  ok(dokCsv.length === 1 && dokCsv[0].Kennung === fid && dokCsv[0].Originalname === 'Beleg Nr. 1 – Müller & Söhne: _Dach__2026.pdf' && dokCsv[0]['Hochgeladen von'] === 'Chef' && dokCsv[0].Typ === 'application/pdf', 'dokumente.csv: Kennung, Originalname, Typ, wer', dokCsv[0]);
  ok(/^10 Dokumente\/[a-f0-9]{8}_Beleg Nr\. 1 – Müller & Söhne_ _Dach__2026\.pdf$/.test(dokCsv[0]['Datei im Export']), 'Dateiname im Export: Kennung davor, verbotene Zeichen ersetzt', dokCsv[0]['Datei im Export']);
  const belegExp = lesen(exp, dokCsv[0]['Datei im Export']);
  ok(belegExp.equals(belegInhalt) && dokCsv[0]['SHA-256'] === sha(belegInhalt) && dokCsv[0]['Größe (Bytes)'] === String(belegInhalt.length), 'Die Datei ist unverändert kopiert, Prüfsumme und Größe stimmen');
  ok(/buchungen b3 beleg/.test(dokCsv[0]['Verwendet in']) && /tickets t1 fotos\[0\]\.url/.test(dokCsv[0]['Verwendet in']), 'dokumente.csv nennt, wo die Datei verwendet wird (Liste, Eintrag, Feld)', dokCsv[0]['Verwendet in']);
  ok(inhalt.fehlendeDateien.length === 1 && inhalt.fehlendeDateien[0] === 'f'.repeat(32) && /Dateiverweise in den Daten zeigen auf Dateien, die auf dem Server nicht mehr vorhanden sind/.test(md), 'Verweis auf eine fehlende Datei wird gemeldet');
  /* eingebettetes Bild */
  const eing = csvLesen(lesen(exp, '10 Dokumente/Eingebettet/eingebettet.csv').toString('utf8'));
  ok(eing.length === 1 && eing[0].Liste === 'expose' && eing[0].Eintrag === 'x1' && eing[0].Feld === 'bilder[0].url' && eing[0].Typ === 'image/png', 'Eingebettetes Bild (data:) erkannt', eing);
  ok(lesen(exp, eing[0]['Datei im Export']).equals(png) && /\.png$/.test(eing[0]['Datei im Export']), 'Eingebettetes Bild liegt als PNG-Datei im Export');
  const xj = JSON.parse(lesen(exp, '06 Vermarktung/expose.json').toString('utf8')), xc = csvLesen(lesen(exp, '06 Vermarktung/expose.csv').toString('utf8'));
  ok(xj[0].bilder[0].url === '→ ' + eing[0]['Datei im Export'] && JSON.parse(xc[0].bilder)[0].url === '→ ' + eing[0]['Datei im Export'], 'In JSON und CSV steht an der Stelle des Bildes der Pfad');
  const roh = JSON.parse(lesen(exp, 'Rohdaten/daten.json').toString('utf8'));
  ok(roh.expose[0].bilder[0].url.startsWith('data:image/png;base64,') && roh.objekte.length === 2 && roh.firma.name === 'Exporttest Verwaltung GmbH' && roh.selbst[0].name === 'Bewerberin Vertraulich', 'Rohdaten/daten.json enthält alles unverändert (auch das eingebettete Bild)');
  /* Protokoll des Servers */
  const prot = fs.readdirSync(path.join(exp, '09 Protokolle', 'Änderungsprotokoll Server'));
  ok(prot.some(f => /^audit-\d{4}-\d\d\.log$/.test(f)) && prot.includes('basis.json'), 'Änderungsprotokoll des Servers (Hash-Kette) liegt bei', prot);
  /* Benutzerkonten ohne Geheimnisse */
  const bk = csvLesen(lesen(exp, '01 Stammdaten/benutzerkonten.csv').toString('utf8'));
  ok(bk.length === 2 && bk.some(b => b.login === 'chef' && b.rolle === 'admin') && !/pw|hash|salt/i.test(Object.keys(bk[0]).join()), 'Benutzerkonten als Liste, ohne Passwortfelder', Object.keys(bk[0]));
  /* Prüfsummen über alles */
  const alle = []; (function walk(d, rel) { for (const f of fs.readdirSync(d)) { const a = path.join(d, f), r = rel ? rel + '/' + f : f; if (fs.statSync(a).isDirectory()) walk(a, r); else alle.push(r); } })(exp, '');
  const ohne = alle.filter(f => f !== 'INHALT.json');
  ok(ohne.every(f => inhalt.dateien[f]) && Object.keys(inhalt.dateien).length === ohne.length, 'INHALT.json kennt jede Datei des Exports', { fehlt: ohne.filter(f => !inhalt.dateien[f]).slice(0, 5), zuviel: Object.keys(inhalt.dateien).filter(f => !ohne.includes(f)).slice(0, 5) });
  ok(ohne.every(f => inhalt.dateien[f].sha256 === sha(lesen(exp, f)) && inhalt.dateien[f].bytes === lesen(exp, f).length), 'Alle Prüfsummen und Größen stimmen');

  /* 2. Export als ZIP über die Schnittstelle: Rechte, Verzeichnis, Inhalt, Änderungsprotokoll */
  let r = await req('GET', '/api/export', undefined, Mo);
  ok(r.st === 403, 'Mitarbeiterin bekommt keinen Export (403)', r.st);
  r = await req('GET', '/api/export', undefined, C);
  ok(r.st === 200 && /application\/zip/.test(r.h['content-type']) && /attachment; filename\*=UTF-8''Exporttest-Verwaltung-Export-/.test(r.h['content-disposition']), 'Admin bekommt eine ZIP-Datei mit sprechendem Namen', r.h);
  const zip = zipLesen(r.buf), zn = Object.keys(zip), top = zn[0].split('/')[0];
  ok(/^Export-\d{4}-\d\d-\d\d_\d\d-\d\d$/.test(top) && zn.every(n => n.startsWith(top + '/')), 'Alles liegt im ZIP unter einem Ordner Export-JJJJ-MM-TT_HH-MM', top);
  const zrel = zn.map(n => n.slice(top.length + 1));
  ok(alle.every(f => zrel.includes(f)) && zrel.length === alle.length, 'Die ZIP-Datei enthält dieselben Dateien wie der Ordnerexport', { fehlt: alle.filter(f => !zrel.includes(f)).slice(0, 5), zuviel: zrel.filter(f => !alle.includes(f)).slice(0, 5) });
  ok(zn.every(n => zip[n].dd && (zip[n].flags & 0x0800) && zip[n].sizeOk && zip[n].crcOk), 'ZIP: Datenbeschreiber, UTF-8-Namen, Größen und CRC stimmen', zn.filter(n => !(zip[n].sizeOk && zip[n].crcOk)).slice(0, 3));
  const zi = JSON.parse(zip[top + '/INHALT.json'].data.toString('utf8'));
  ok(zip[top + '/01 Stammdaten/objekte.csv'].method === 8 && zip[top + '/' + dokCsv[0]['Datei im Export']].method === 0 && zip[top + '/' + dokCsv[0]['Datei im Export']].data.equals(belegInhalt), 'Texte sind komprimiert, PDF unkomprimiert und unverändert');
  ok(zip[top + '/02 Buchungen/buchungen.csv'].data.toString('utf8') === lesen(exp, '02 Buchungen/buchungen.csv').toString('utf8') && zi.datensaetze === inhalt.datensaetze && zi.von === 'Chef', 'ZIP-Inhalt entspricht dem Ordnerexport; der Export nennt, wer ihn erzeugt hat');
  await warte(300);
  const pdir = path.join(DATA, 'protokoll'), audits = fs.readdirSync(pdir).filter(f => /^audit-.*\.log$/.test(f)).map(f => fs.readFileSync(path.join(pdir, f), 'utf8')).join('\n');
  const ex = audits.split('\n').filter(l => /"act":"export"/.test(l));
  ok(ex.length === 1 && /"who":"Chef"/.test(ex[0]) && /Datenexport als ZIP: 11 Listen/.test(ex[0]), 'Der Export über die App steht im Änderungsprotokoll mit Name und Umfang; der Befehlszeilen-Export bei laufendem Server nicht', ex);
  /* 3. Kleiner Export mit Sonderfällen direkt über das Modul: Liste ohne Zuordnung, Windows-Dateinamen, leere Werte */
  const Export = require(path.join(__dirname, '..', 'server', 'export.js'));
  const klein = path.join(ROOT, 'klein');
  const e3 = await Export.exportieren({ D: { neuartig: [{ id: 'n1', wert: null, leer: '', x: 0 }, { id: 'n2', extra: 'da' }], doks: [{ id: 'd9', titel: 'CON', text: 'Datei mit Windows-Namen' }, { id: 'd10', titel: 'A/B:C*D?', text: 'x' }, { id: 'd11', titel: 'A/B:C*D?', text: 'y' }] }, name: 'K', version: 't', von: 'Test', ziel: { ordner: klein } });
  ok(e3.listen === 2 && fs.existsSync(path.join(klein, Export.WEITERE, 'neuartig.csv')), 'Unbekannte Listen landen unter „Weitere Listen“');
  const nc = csvLesen(fs.readFileSync(path.join(klein, Export.WEITERE, 'neuartig.csv'), 'utf8'));
  ok(nc[0].wert === '' && nc[0].leer === '' && nc[0].x === '0' && nc[0].extra === '' && nc[1].extra === 'da', 'Leere und fehlende Werte sind leere Zellen, 0 bleibt 0', nc);
  const kn = fs.readdirSync(path.join(klein, '08 Schreiben', 'Schreiben als Text')).sort();
  ok(kn.includes('_CON.txt') && kn.includes('A_B_C_D_.txt') && kn.includes('A_B_C_D__2.txt'), 'Reservierte und verbotene Dateinamen werden entschärft, doppelte nummeriert', kn);
  ok(Export.csvWert(1234.5) === '1234,5' && Export.csvWert(true) === 'ja' && Export.csvWert('a;b') === '"a;b"' && Export.csvWert('sag "hallo"') === '"sag ""hallo"""' && Export.csvWert('-12,5') === '-12,5' && Export.csvWert('@x') === "'@x", 'csvWert: Zahl, Wahrheitswert, Trennzeichen, Anführungszeichen, Formelschutz');
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
