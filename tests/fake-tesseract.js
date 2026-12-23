'use strict';
/* Nachgebautes tesseract für Tests (echtes: Tesseract 5, siehe server/LIESMICH.md Abschnitt 30).
   Aufruf wie das Original: node tests/fake-tesseract.js <bild> stdout -l deu --psm 3 [--tessdata-dir <ordner>]
   Gibt einen festen deutschen Beispieltext aus, der Bildart, Größe und Sprache nennt, damit Tests prüfen können, was ankam. */
const fs = require('fs'), a = process.argv.slice(2), bild = a[0], l = a[a.indexOf('-l') + 1] || '';
if (!bild || !fs.existsSync(bild)) { process.stderr.write('Error: Datei fehlt\n'); process.exit(1); }
if (a[1] !== 'stdout') { process.stderr.write('Error: nur stdout wird nachgebaut\n'); process.exit(1); }
const b = fs.readFileSync(bild), art = b[0] === 0xFF && b[1] === 0xD8 ? 'JPEG-Seite' : b[0] === 0x89 && b[1] === 0x50 ? 'PNG-Bild' : 'Bild';
if (b.length === 7 && b.toString('latin1') === 'KAPUTT!') { process.stderr.write('Error in pixReadStream: Unknown format\nError during processing.\n'); process.exit(1); }
process.stdout.write('Heizkostenabrechnung ' + art + ' ' + b.length + ' Bytes Sprache ' + l + '\nAbrechnungszeitraum 01.01.2025 - 31.12.2025\nMusterstraße 1, 10115 Berlin\nDatum: 05.03.2026\nMessdienst Wärme GmbH\n');
