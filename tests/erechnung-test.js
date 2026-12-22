'use strict';
/* E-Rechnung, Serverseite: E-Mail-Aufbau mit Anhängen (server/mime.js). Die Fachlogik der E-Rechnung
   (Regelprüfung, CII-Ausgabe, ZUGFeRD-PDF, Eingang mit Original und Rückweisung) prüft tests/app-test.js, Block 25.
   Start: ELECTRON_RUN_AS_NODE=1 Code.exe tests/erechnung-test.js (oder node tests/erechnung-test.js) */
const path = require('path');
const Mime = require(path.join(__dirname, '..', 'server', 'mime.js'));
let pass = 0, fail = 0; const OUT = [];
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); } };
const thr = f => { try { f(); return ''; } catch (e) { return e.message; } };

const xml = '<?xml version="1.0" encoding="UTF-8"?><Invoice><ID>RE-2026-0001</ID><Note>Rechnung über 1,00 € – Prüfung</Note></Invoice>';
const b64 = Buffer.from(xml, 'utf8').toString('base64');
const m0 = { from: 'buero@example.org', fromName: 'Hausverwaltung Müller', replyTo: '', to: ['kunde@example.org'], cc: [], bcc: [], subject: 'Rechnung RE-2026-0001 – Verwaltungshonorar', body: 'Guten Tag,\nanbei die Rechnung.\n' };

let t = Mime.buildMime(Object.assign({}, m0, { att: [] }));
ok(/Content-Type: text\/plain; charset=UTF-8/.test(t) && !/multipart/.test(t) && /Subject: =\?UTF-8\?B\?/.test(t) && /From: =\?UTF-8\?B\?/.test(t) && /Message-ID: <[a-f0-9]+@example\.org>/.test(t), 'Ohne Anhang: einfache Textmail, Umlaute in Betreff und Absender kodiert, Message-ID aus der Absenderdomäne');
ok(Buffer.from(t.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8') === 'Guten Tag,\r\nanbei die Rechnung.\r\n', 'Der Text kommt mit CRLF-Zeilenenden an');

const att = Mime.anhaenge([{ name: 'Rechnung-RE-2026-0001.xml', type: 'application/xml', b64 }, { name: '../böse/Rechnung Ärger.pdf', type: 'application/pdf; evil', b64: Buffer.from('%PDF-1.7 test').toString('base64') }]);
ok(att.length === 2 && att[0].type === 'application/xml' && att[1].name === '.. böse Rechnung Ärger.pdf' && att[1].type === 'application/octet-stream', 'Anhänge geprüft: Pfadteile raus, unzulässiger Inhaltstyp wird zu octet-stream', att.map(a => [a.name, a.type]));
t = Mime.buildMime(Object.assign({}, m0, { att }));
const bm = /boundary="([^"]+)"/.exec(t), segs = bm ? t.split('--' + bm[1]) : [];
ok(bm && /Content-Type: multipart\/mixed/.test(t) && segs.length === 5 && segs[4] === "--\r\n", 'Mit Anhängen: multipart/mixed mit Textteil, zwei Anhängen und Abschlussgrenze', segs.length);
ok(/Content-Disposition: attachment; filename="Rechnung-RE-2026-0001.xml"/.test(t) && /Content-Disposition: attachment; filename\*=UTF-8''\.\.%20b%C3%B6se%20Rechnung%20%C3%84rger\.pdf/.test(t), 'Dateinamen: ASCII direkt, Umlaute nach RFC 2231');
const body = (segs[2] || '').split('\r\n\r\n')[1] || '';
ok(Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8') === xml, 'Der XML-Anhang kommt unverändert an (Base64 hin und zurück, Zeilen zu 76 Zeichen)');
ok(!t.split('\r\n').some(l => l.length > 998), 'Keine Zeile länger als 998 Zeichen (SMTP-Grenze)');

/* Grenzen und Abwehr */
ok(/Höchstens 10/.test(thr(() => Mime.anhaenge(Array.from({ length: 11 }, () => ({ name: 'a.txt', type: 'text/plain', b64 }))))), '11 Anhänge werden abgelehnt');
ok(/Base64/.test(thr(() => Mime.anhaenge([{ name: 'a.txt', type: 'text/plain', b64: 'nicht base64 ***' }]))), 'Kein Base64: abgelehnt');
ok(/15 MB/.test(thr(() => Mime.anhaenge([{ name: 'gross.bin', type: 'application/octet-stream', b64: Buffer.alloc(16 * 1048576).toString('base64') }]))), 'Über 15 MB: abgelehnt');
ok(Mime.anhaenge(undefined).length === 0 && Mime.anhaenge([]).length === 0 && /Liste/.test(thr(() => Mime.anhaenge('x'))), 'Ohne Anhänge: leere Liste; falscher Typ abgelehnt');
ok(Mime.dateiname('') === 'anhang.bin' && Mime.dateiname('a\r\nBcc: boese@example.org\r\n.txt') === 'a Bcc: boese@example.org .txt', 'Dateiname: Standard für leer, Zeilenumbrüche (Kopfzeilen-Einschleusung) entfernt');
const t2 = Mime.buildMime(Object.assign({}, m0, { att: Mime.anhaenge([{ name: 'a\r\nBcc: boese@example.org\r\n.txt', type: 'text/plain', b64 }]) }));
ok(!/\r\nBcc: boese/.test(t2), 'Keine eingeschleuste Kopfzeile über den Dateinamen');

OUT.forEach(l => console.log(l));
console.log('\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen');
process.exit(fail ? 1 : 0);
