'use strict';
/* Prüft das Änderungsprotokoll mit Hash-Kette (server/protokoll.js): Beginn mit Altbestand, Prüfung, jede Art von
   Eingriff (Zeile geändert, gelöscht, eingefügt, Dokumentdatei geändert, ergänzt, gelöscht, Ausgangsstand geändert),
   Anker der Zentrale, abgeschnittene letzte Zeile, Monatswechsel. Aufruf: node tests/protokoll-test.js */
const fs = require('fs'), path = require('path'), os = require('os');
const Protokoll = require(path.join(__dirname, '..', 'server', 'protokoll.js'));
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) pass++; else fail++; console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 500))); };

function aufbau() {
  const D = fs.mkdtempSync(path.join(os.tmpdir(), 'pktest-')), docs = path.join(D, 'docs'); fs.mkdirSync(docs);
  let nr = 0; const datei = new Map();
  const speichern = (P, p, b, wer) => { let f = datei.get(p); if (!f) { f = path.join(docs, 'd' + (++nr) + '.json'); datei.set(p, f); } fs.writeFileSync(f, JSON.stringify({ p, b })); P.schreiben({ who: wer || 'Test', act: 'speichern', d: p, h: Protokoll.inhaltHash(b) }); };
  const loeschen = (P, p) => { fs.unlinkSync(datei.get(p)); datei.delete(p); P.schreiben({ who: 'Test', act: 'löschen', d: p }); };
  return { D, docs, datei, speichern, loeschen };
}
const dateien = dir => fs.readdirSync(dir).filter(f => /^audit-\d{4}-\d{2}\.log$/.test(f)).sort();

/* 1. Beginn mit Altbestand und vorhandenen Dokumenten */
const A = aufbau();
fs.writeFileSync(path.join(A.D, 'audit.log'), '{"t":"2026-12-01","who":"x","act":"speichern","d":"c/a"}\n{"t":"2026-12-02","who":"x","act":"speichern","d":"c/b"}\n');
fs.writeFileSync(path.join(A.docs, 'vorher.json'), JSON.stringify({ p: 'c/vorher', b: { name: 'Bestand' } }));
let P = Protokoll.create({ dataDir: A.D, altDatei: path.join(A.D, 'audit.log') });
P.oeffnen([['c/vorher', { name: 'Bestand' }]]);
const dir = P.dir, erste = JSON.parse(fs.readFileSync(path.join(dir, dateien(dir)[0]), 'utf8').split('\n')[0]);
ok(erste.n === 1 && erste.act === 'protokollkette begonnen' && JSON.parse(erste.d).altZeilen === 2 && JSON.parse(erste.d).dokumente === 1, 'Kette beginnt mit Altbestand und Ausgangsstand', erste);
ok(!fs.existsSync(path.join(A.D, 'audit.log')) && fs.existsSync(path.join(dir, 'audit-alt.log')), 'Altes Protokoll wird übernommen, nicht gelöscht');
A.speichern(P, 'c/vertrag1', { miete: 500 }, 'Petra'); A.speichern(P, 'c/vertrag2', { miete: 700 }); A.speichern(P, 'c/vertrag1', { miete: 520 }, 'Petra');
P.schreiben({ who: 'Server', act: 'prüfung', d: '{}' });
let r = P.pruefen(A.docs);
ok(r.ok && r.eintraege === 5 && r.dokumente === 3 && r.abweichend === 0, 'Unveränderter Stand: Kette lückenlos, Dokumente passen', r);

/* 2. Neu öffnen setzt die Kette fort */
P = Protokoll.create({ dataDir: A.D, altDatei: path.join(A.D, 'audit.log') }); P.oeffnen([]);
ok(P.kopf().n === 5, 'Nach Neustart geht die Nummerierung weiter', P.kopf());
A.speichern(P, 'c/ticket', { t: 'Heizung' }); r = P.pruefen(A.docs); ok(r.ok && r.eintraege === 6, 'Weiter geschrieben und lückenlos');

/* 3. Eingriffe in das Protokoll */
const f = path.join(dir, dateien(dir).pop()), orig = fs.readFileSync(f, 'utf8');
const zeilen = orig.split('\n');
fs.writeFileSync(f, orig.replace('"who":"Petra"', '"who":"Jonas"'));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /nachträglich geändert/.test(x)), 'Geänderter Name in einer Zeile wird erkannt', r.fehler);
fs.writeFileSync(f, zeilen.filter((z, i) => i !== 2).join('\n'));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /Eintrag fehlt|passt nicht zum vorigen/.test(x)), 'Gelöschte Zeile wird erkannt', r.fehler);
const fremd = JSON.parse(zeilen[3]); fremd.d = 'c/gefaelscht';
fs.writeFileSync(f, zeilen.slice(0, 4).concat([JSON.stringify(fremd)], zeilen.slice(4)).join('\n'));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.length >= 1, 'Eingefügte Zeile wird erkannt', r.fehler);
fs.writeFileSync(f, zeilen.slice(0, 5).join('\n') + '\n');
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /endet anders/.test(x)), 'Abgeschnittenes Ende wird erkannt', r.fehler);
fs.writeFileSync(f, orig); ok(P.pruefen(A.docs).ok, 'Original wiederhergestellt: wieder lückenlos');

/* 4. Eingriffe in Dokumentdateien */
const df = A.datei.get('c/vertrag1'), dorig = fs.readFileSync(df, 'utf8');
fs.writeFileSync(df, dorig.replace('520', '420'));
r = P.pruefen(A.docs); ok(!r.ok && r.abweichend === 1 && r.fehler.some(x => /c\/vertrag1 wurde außerhalb der Software geändert/.test(x)), 'Geänderte Miete in der Datei wird erkannt', r.fehler);
fs.writeFileSync(df, dorig);
fs.writeFileSync(path.join(A.docs, 'neu.json'), JSON.stringify({ p: 'c/eingeschoben', b: { x: 1 } }));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /ohne Protokolleintrag/.test(x)), 'Untergeschobenes Dokument wird erkannt', r.fehler);
fs.unlinkSync(path.join(A.docs, 'neu.json'));
fs.renameSync(df, df + '.weg');
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /fehlt, ohne dass es gelöscht wurde/.test(x)), 'Verschwundenes Dokument wird erkannt', r.fehler);
fs.renameSync(df + '.weg', df);
A.loeschen(P, 'c/vertrag2'); r = P.pruefen(A.docs); ok(r.ok, 'Löschen über die Software ist in Ordnung', r.fehler);
fs.writeFileSync(path.join(A.docs, 'vorher.json'), JSON.stringify({ p: 'c/vorher', b: { name: 'Geändert' } }));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /c\/vorher wurde außerhalb/.test(x)), 'Auch ein Dokument aus dem Ausgangsstand ist geschützt', r.fehler);
fs.writeFileSync(path.join(A.docs, 'vorher.json'), JSON.stringify({ p: 'c/vorher', b: { name: 'Bestand' } }));
const bas = path.join(dir, 'basis.json'), borig = fs.readFileSync(bas, 'utf8');
fs.writeFileSync(bas, borig.replace(/"c\/vorher":"[0-9a-f]+"/, '"c/vorher":"' + Protokoll.inhaltHash({ name: 'Geändert' }) + '"'));
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /basis\.json/.test(x)), 'Geänderter Ausgangsstand wird erkannt', r.fehler);
fs.writeFileSync(bas, borig);
fs.appendFileSync(path.join(dir, 'audit-alt.log'), '{"t":"x"}\n');
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.some(x => /audit-alt\.log/.test(x)), 'Geändertes Altprotokoll wird erkannt', r.fehler);
const alt = fs.readFileSync(path.join(dir, 'audit-alt.log'), 'utf8').split('\n'); fs.writeFileSync(path.join(dir, 'audit-alt.log'), alt.slice(0, 2).join('\n') + '\n');
ok(P.pruefen(A.docs).ok, 'Alles zurück: lückenlos');

/* 5. Anker der Zentrale */
r = P.pruefen(A.docs); P.ankerSetzen({ n: r.eintraege, h: r.kopf, zeit: '2026-12-20T04:10:00Z' });
A.speichern(P, 'c/ticket', { t: 'Heizung repariert' });
r = P.pruefen(A.docs); ok(r.ok && r.anker && r.anker.h === P.anker().h, 'Anker: Eintrag an der Ankerstelle ist unverändert', r.anker);
const g = path.join(dir, dateien(dir).pop()), gtxt = fs.readFileSync(g, 'utf8').trim().split('\n');
/* Fälscher schreibt die Kette ab der Ankerstelle komplett neu: lokal wieder „lückenlos“, aber der Anker passt nicht mehr */
const neuKette = []; let vor = null;
for (const z of gtxt) { const j = JSON.parse(z); if (vor) j.v = vor; if (j.n === P.anker().n) j.who = 'Fälscher'; delete j.s; j.s = Protokoll.sha(j.v + JSON.stringify(j)); vor = j.s; neuKette.push(JSON.stringify(j)); }
fs.writeFileSync(g, neuKette.join('\n') + '\n');
P = Protokoll.create({ dataDir: A.D }); P.oeffnen([]);
r = P.pruefen(A.docs); ok(!r.ok && r.fehler.length === 1 && /bestätigt hat/.test(r.fehler[0]) && r.anker.h !== P.anker().h, 'Neu berechnete Kette fällt am Anker der Zentrale auf', r.fehler);
fs.writeFileSync(g, gtxt.join('\n') + '\n'); P = Protokoll.create({ dataDir: A.D }); P.oeffnen([]);
ok(P.pruefen(A.docs).ok, 'Mit der echten Kette passt der Anker wieder');

/* 6. Stromausfall: halbe letzte Zeile */
fs.appendFileSync(g, '{"n":99,"t":"2026-12-2');
P = Protokoll.create({ dataDir: A.D }); P.oeffnen([]);
const letzte = fs.readFileSync(g, 'utf8').trim().split('\n').pop();
r = P.pruefen(A.docs);
ok(r.ok && /protokoll repariert/.test(letzte) && /Abbruch beim Schreiben/.test(letzte), 'Abgeschnittene letzte Zeile wird beim Start entfernt und vermerkt', letzte);

/* 7. Monatswechsel: Kette läuft über die Dateigrenze */
const jetzt = dateien(dir).pop(), frueher = 'audit-2026-01.log';
fs.renameSync(path.join(dir, jetzt), path.join(dir, frueher));
P = Protokoll.create({ dataDir: A.D }); P.oeffnen([]);
A.speichern(P, 'c/ticket', { t: 'neuer Monat' });
ok(dateien(dir).length === 2 && P.pruefen(A.docs).ok, 'Neue Monatsdatei, Kette über beide Dateien lückenlos', dateien(dir));
fs.unlinkSync(path.join(dir, frueher));
r = P.pruefen(A.docs); ok(!r.ok, 'Gelöschte Monatsdatei wird erkannt', r.fehler.slice(0, 2));

/* 8. Ohne Altbestand und ohne Dokumente */
const B = aufbau(); const Q = Protokoll.create({ dataDir: B.D, altDatei: path.join(B.D, 'audit.log') }); Q.oeffnen([]);
B.speichern(Q, 'c/x', { a: 1 }); r = Q.pruefen(B.docs);
ok(r.ok && r.eintraege === 2, 'Neue Installation: Kette beginnt leer', r);
const t0 = Date.now(); for (let i = 0; i < 5000; i++) Q.schreiben({ who: 'Last', act: 'speichern', d: 'c/x', h: Protokoll.inhaltHash({ a: 1 }) });
const ms = Date.now() - t0, t1 = Date.now(); r = Q.pruefen(B.docs);
ok(r.ok && r.eintraege === 5002, '5000 Einträge: schreiben ' + ms + ' ms, prüfen ' + (Date.now() - t1) + ' ms');

console.log('\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen');
process.exit(fail ? 1 : 0);
