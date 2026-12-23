'use strict';
/* Texterkennung (OCR) für Scans in der Objektablage – Tesseract, lokal und ohne Internet (Entscheidungen 10 und 27 vom 23.12.2026).
   config.json › ocr: { "exe": "C:\\Hausverwaltung\\ocr\\tesseract.exe", "tessdata": "C:\\Hausverwaltung\\ocr\\tessdata", "sprache": "deu", "psm": 3, "seiten": 5, "zeitS": 120 }
   oder { "typ": "aus" }. Ohne Eintrag sucht der Server tesseract.exe an den üblichen Orten. Fehlt die deutsche Sprachdatei, meldet info() das.
   Bilder (PNG, JPEG, TIFF, WebP) gehen direkt an Tesseract; aus Scan-PDFs werden die eingebetteten JPEG-Seiten (DCTDecode) herausgelöst.
   Andere PDF-Bildformate rastert die App im Browser (pdf.js) und schickt PNG-Seiten. Die Ablage funktioniert auch ohne Texterkennung: Scans landen dann unter „Nicht zuordenbar“. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const KANDIDATEN = ['C:\\Hausverwaltung\\ocr\\tesseract.exe', 'C:\\Program Files\\Tesseract-OCR\\tesseract.exe', 'C:\\Program Files (x86)\\Tesseract-OCR\\tesseract.exe', '/usr/bin/tesseract', '/usr/local/bin/tesseract', '/opt/homebrew/bin/tesseract'];
/* JPEG-Seiten aus einem PDF: DCTDecode-Datenströme liegen unverändert als JPEG (FF D8 …) zwischen „stream“ und „endstream“ */
function pdfBilder(buf, max) {
  const out = []; let i = 0;
  while (out.length < (max || 5)) {
    const s = buf.indexOf('stream', i, 'latin1'); if (s < 0) break;
    const kopf0 = buf.slice(Math.max(0, s - 600), s).toString('latin1'), kopf = kopf0.slice(Math.max(0, kopf0.lastIndexOf('endobj'))); /* nur das Wörterbuch dieses Objekts, nicht das des vorigen */
    let ds = s + 6; if (buf[ds] === 13) ds++; if (buf[ds] === 10) ds++;
    const e = buf.indexOf('endstream', ds, 'latin1'); if (e < 0) break;
    if (/\/DCTDecode/.test(kopf) && buf[ds] === 0xFF && buf[ds + 1] === 0xD8) {
      let ende = e; while (ende > ds && (buf[ende - 1] === 10 || buf[ende - 1] === 13)) ende--;
      out.push(buf.slice(ds, ende));
    }
    i = e + 9;
  }
  return out;
}
function create(o) {
  const cfg = () => (o && o.cfg && o.cfg()) || {}, log = (o && o.log) || (() => {});
  function exe() { const c = cfg(); if (c.typ === 'aus') return ''; if (c.exe) return fs.existsSync(c.exe) ? c.exe : ''; for (const p of KANDIDATEN) if (fs.existsSync(p)) return p; return ''; }
  function tessdata() { const c = cfg(); if (c.tessdata) return fs.existsSync(c.tessdata) ? c.tessdata : ''; const e = exe(); if (!e) return ''; const d = path.join(path.dirname(e), 'tessdata'); return fs.existsSync(d) ? d : ''; }
  const sprache = () => cfg().sprache || 'deu';
  function sprachdatei() { const d = tessdata(); return d ? fs.existsSync(path.join(d, sprache() + '.traineddata')) : null; }
  const aktiv = () => !!exe() && sprachdatei() !== false;
  function info() { const e = exe(); return { aktiv: aktiv(), exe: e, tessdata: tessdata(), sprache: sprache(), sprachdatei: sprachdatei(), hinweis: !e ? 'tesseract.exe nicht gefunden (config.json › ocr.exe oder Setup -Texterkennung)' : sprachdatei() === false ? 'Sprachdatei ' + sprache() + '.traineddata fehlt im tessdata-Ordner' : '' }; }
  function lauf(bild) {
    return new Promise((res, rej) => {
      const c = cfg(), e = exe(); if (!e) return rej(Object.assign(new Error('keine Texterkennung eingerichtet'), { code: 'ocr_aus' }));
      const args = (Array.isArray(c.args) ? c.args : []).concat([bild, 'stdout', '-l', sprache(), '--psm', String(c.psm || 3)]), td = tessdata(); if (td) args.push('--tessdata-dir', td);
      cp.execFile(e, args, { timeout: (c.zeitS || 120) * 1000, maxBuffer: 32 * 1048576, windowsHide: true, env: Object.assign({}, process.env, { OMP_THREAD_LIMIT: String(c.threads || 4) }) }, (err, out, errOut) => {
        if (err) return rej(Object.assign(new Error('Tesseract: ' + (String(errOut || '').trim().split('\n').pop() || err.message)), { code: 'ocr_fehler' }));
        res(String(out || ''));
      });
    });
  }
  async function erkennen(buf, typ) {
    const t0 = Date.now(); if (!aktiv()) throw Object.assign(new Error('keine Texterkennung eingerichtet (config.json › ocr, LIESMICH Abschnitt 30)'), { code: 'ocr_aus' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-ocr-'));
    try {
      let bilder, ext;
      if (/pdf/i.test(typ || '') || buf.slice(0, 5).toString('latin1') === '%PDF-') { bilder = pdfBilder(buf, cfg().seiten || 5); ext = 'jpg'; if (!bilder.length) throw Object.assign(new Error('Das PDF enthält keine Bildseiten im JPEG-Format – bitte die Seiten als Bild (PNG oder JPG) schicken.'), { code: 'ocr_pdf' }); }
      else { bilder = [buf]; ext = /png/i.test(typ || '') ? 'png' : /tif/i.test(typ || '') ? 'tif' : /webp/i.test(typ || '') ? 'webp' : /bmp/i.test(typ || '') ? 'bmp' : 'jpg'; }
      const teile = [];
      for (let i = 0; i < bilder.length; i++) { const f = path.join(dir, 'seite' + (i + 1) + '.' + ext); fs.writeFileSync(f, bilder[i]); teile.push((await lauf(f)).trim()); }
      const r = { text: teile.join('\n\n'), seiten: teile.length, dauer: Date.now() - t0 }; log('Texterkennung: ' + r.seiten + ' Seite(n), ' + r.dauer + ' ms, ' + r.text.length + ' Zeichen'); return r;
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* Temp-Ordner bleibt, stört nicht */ } }
  }
  return { aktiv, info, erkennen, pdfBilder };
}
module.exports = { create, pdfBilder, KANDIDATEN };
