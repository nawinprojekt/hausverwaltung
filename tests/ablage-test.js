'use strict';
/* Tests für die Objektablage (Schritt 4, 23.12.2026) auf dem Server: server/ocr.js (Tesseract-Aufruf, JPEG-Seiten aus Scan-PDFs, Zustand ohne Einrichtung),
   Route /api/ocr mit nachgebautem Tesseract (tests/fake-tesseract.js), Leserecht je Datei nach Vertraulichkeitsstufe, Ordnerstufe, Ausschluss und Personalakte,
   nächtliche Prüfung mit Löschlisten-Aufgabe. Echter Hausverwaltungs-Server mit leerem Datenordner.
   Aufruf: node tests/ablage-test.js   Ergebnis: Konsole und tests/ablage-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const Ocr = require('../server/ocr.js');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 600))); } };
let SRV = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'ablage-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });
process.on('unhandledRejection', e => { OUT.push('UNHANDLED ' + (e && e.stack || e)); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-abl-')), PORT = 18300 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data'), FAKE = path.join(__dirname, 'fake-tesseract.js');
const TESS = path.join(ROOT, 'tessdata'); fs.mkdirSync(TESS, { recursive: true }); fs.writeFileSync(path.join(TESS, 'deu.traineddata'), 'dummy');
const OCRCFG = { exe: process.execPath, args: [FAKE], tessdata: TESS, sprache: 'deu', psm: 3, seiten: 5, zeitS: 30 };
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Ablagetest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44', ocr: OCRCFG }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Benutzer ' + login + ' nicht angelegt: ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));
function req(m, p, body, cookie, opt) {
  opt = opt || {};
  return new Promise((res, rej) => {
    const b = body === undefined ? null : Buffer.isBuffer(body) ? body : opt.form ? body : JSON.stringify(body);
    const h = Object.assign(Buffer.isBuffer(body) ? { 'Content-Type': opt.type || 'application/octet-stream', 'X-HV': '1' } : opt.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' }, opt.headers || {});
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.isBuffer(b) ? b.length : Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { const ch = []; x.on('data', c => ch.push(c)); x.on('end', () => { const buf = Buffer.concat(ch), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, h: x.headers, t, j, buf }); }); });
    r.on('error', rej); if (b != null) r.write(b); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, { form: true });
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
const dok = (k, eintraege) => { const a = {}; eintraege.forEach((e, i) => { a[e.id] = [i + 1, e]; }); return { k, t: 'a', j: JSON.stringify(a) }; };
const put = (c, k, list) => req('PUT', '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0'), { b: dok(k, list) }, c);
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const jpg = n => Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(n, 0x41), Buffer.from([0xFF, 0xD9])]);
const pdfMit = bilder => Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Filter /FlateDecode /Length 3 >>\nstream\nabc\nendstream\nendobj\n')].concat(bilder.map((b, i) => Buffer.concat([Buffer.from((3 + i) + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width 10 /Height 10 /Filter /DCTDecode /Length ' + b.length + ' >>\nstream\n'), b, Buffer.from('\nendstream\nendobj\n')]))).concat([Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n')]));

(async () => {
  /* ---- Modul ocr.js ---- */
  const j1 = jpg(40), j2 = jpg(70), pdf = pdfMit([j1, j2]), bl = Ocr.pdfBilder(pdf, 5);
  ok(bl.length === 2 && Buffer.compare(bl[0], j1) === 0 && Buffer.compare(bl[1], j2) === 0 && Ocr.pdfBilder(pdfMit([]), 5).length === 0 && Ocr.pdfBilder(pdf, 1).length === 1, 'Scan-PDF: JPEG-Seiten (DCTDecode) werden unverändert herausgelöst, andere Datenströme nicht, Seitenzahl begrenzt', bl.map(b => b.length));
  const aus = Ocr.create({ cfg: () => ({ typ: 'aus' }) });
  let ausErr = null; try { await aus.erkennen(png, 'image/png'); } catch (e) { ausErr = e; }
  ok(aus.aktiv() === false && ausErr && ausErr.code === 'ocr_aus' && /keine Texterkennung/.test(ausErr.message), 'Ohne Einrichtung: nicht aktiv, erkennen() meldet „keine Texterkennung“ mit Kennung', ausErr && ausErr.message);
  const TESS2 = path.join(ROOT, 'tess-ohne-deu'); fs.mkdirSync(TESS2); fs.writeFileSync(path.join(TESS2, 'eng.traineddata'), 'x');
  const ohneDeu = Ocr.create({ cfg: () => Object.assign({}, OCRCFG, { tessdata: TESS2 }) }).info();
  ok(ohneDeu.aktiv === false && ohneDeu.sprachdatei === false && /deu\.traineddata fehlt/.test(ohneDeu.hinweis), 'Fehlt die deutsche Sprachdatei im tessdata-Ordner, ist die Texterkennung nicht aktiv und der Hinweis nennt die Datei', ohneDeu);
  const O = Ocr.create({ cfg: () => OCRCFG, log: () => {} });
  const r1 = await O.erkennen(png, 'image/png');
  ok(O.aktiv() === true && O.info().sprachdatei === true && r1.seiten === 1 && /PNG-Bild 66 Bytes Sprache deu/.test(r1.text) && /Abrechnungszeitraum 01\.01\.2025/.test(r1.text) && r1.dauer >= 0, 'Bild → Tesseract (nachgebaut): Sprache deu, Text zurück', r1);
  const r2 = await O.erkennen(pdf, 'application/pdf');
  ok(r2.seiten === 2 && (r2.text.match(/JPEG-Seite/g) || []).length === 2 && /JPEG-Seite 46 Bytes/.test(r2.text) && /JPEG-Seite 76 Bytes/.test(r2.text), 'Scan-PDF → zwei JPEG-Seiten einzeln erkannt, Texte zusammengefügt', r2);
  let pdfErr = null; try { await O.erkennen(pdfMit([]), 'application/pdf'); } catch (e) { pdfErr = e; }
  ok(pdfErr && pdfErr.code === 'ocr_pdf' && /keine Bildseiten im JPEG-Format/.test(pdfErr.message), 'PDF ohne JPEG-Seiten: klare Meldung, Kennung ocr_pdf (die App rastert dann im Browser)', pdfErr && pdfErr.message);
  let kaputt = null; try { await O.erkennen(Buffer.from('KAPUTT!'), 'image/png'); } catch (e) { kaputt = e; }
  ok(kaputt && kaputt.code === 'ocr_fehler' && /Tesseract: .*Unknown format|Error during processing/.test(kaputt.message), 'Scheitert Tesseract, kommt die letzte Fehlerzeile als Meldung', kaputt && kaputt.message);
  ok(Ocr.KANDIDATEN.some(p => /Hausverwaltung\\ocr\\tesseract\.exe$/.test(p)) && Ocr.KANDIDATEN.some(p => /Program Files\\Tesseract-OCR/.test(p)), 'Ohne config-Eintrag werden der Setup-Ordner und die übliche Installation gesucht');

  /* ---- Server ---- */
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwV = anlegen('vera', 'Vera', 'mitarbeiter'), pwL = anlegen('leo', 'Leo', 'lesen');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM), Ve = await login('vera', pwV), Le = await login('leo', pwL);
  const inf = (await req('GET', '/api/ocr', undefined, Mo)).j;
  ok(inf && inf.aktiv === true && inf.sprache === 'deu' && inf.sprachdatei === true, 'GET /api/ocr meldet die eingerichtete Texterkennung', inf);
  const app = await req('GET', '/', undefined, Mo);
  ok(app.st === 200 && /"ocr":true/.test(app.t), 'Die App erfährt beim Laden, dass Texterkennung vorhanden ist (HV_SERVER.ocr)', app.st);
  const o1 = await req('POST', '/api/ocr', png, Mo, { type: 'image/png' });
  ok(o1.st === 200 && o1.j && o1.j.seiten === 1 && /PNG-Bild 66 Bytes Sprache deu/.test(o1.j.text), 'POST /api/ocr mit Bild: Text vom (nachgebauten) Tesseract', o1.j);
  const o2 = await req('POST', '/api/ocr', pdf, C, { type: 'application/pdf' });
  ok(o2.st === 200 && o2.j && o2.j.seiten === 2, 'POST /api/ocr mit Scan-PDF: zwei Seiten', o2.j && o2.j.seiten);
  const o3 = await req('POST', '/api/ocr', png, Le, { type: 'image/png' }), o4 = await req('POST', '/api/ocr', Buffer.alloc(0), Mo, { type: 'image/png' }), o5 = await req('POST', '/api/ocr', pdfMit([]), Mo, { type: 'application/pdf' }), o6 = await req('POST', '/api/ocr', png);
  ok(o3.st === 403 && o4.st === 400 && o5.st === 422 && /keine Bildseiten/.test(o5.t) && (o6.st === 401 || o6.st === 403 || o6.st === 302), 'Nur-Lesen darf nicht, leerer Körper 400, PDF ohne Bildseiten 422 mit Meldung, ohne Anmeldung kein Zugriff', [o3.st, o4.st, o5.st, o6.st]);
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const au = walk(DATA).filter(f => !/[\\/]files[\\/]/.test(f)).map(f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } }).join('\n');
  ok(/texterkennung/.test(au) && /Mona/.test(au), 'Jede Texterkennung steht im Audit-Protokoll mit Person');

  /* Leserecht je Datei */
  const us = (await req('GET', '/api/users', undefined, C)).j, ul = Array.isArray(us) ? us : (us && (us.users || us.list)) || [];
  const uid = l => (ul.find(x => x.login === l) || {}).id || '';
  ok(uid('mona') && uid('vera') && uid('leo'), 'Benutzerkennungen für die Verknüpfung mit Mitarbeitern gelesen', ul.map(x => x.login));
  const hoch = async name => (await req('POST', '/api/files', png, C, { type: 'image/png', headers: { 'X-Filename': name } })).j;
  const f1 = await hoch('geheim.png'), f2 = await hoch('normal.png'), f3 = await hoch('versicherung.png'), f4 = await hoch('personalakte.png'), f5 = await hoch('frei.png');
  await put(C, 'objekte', [{ id: 'o1', name: 'Haus T', art: 'MV', nr: '001' }]);
  await put(C, 'ma', [{ id: 'ma1', name: 'Mona', uid: uid('mona'), vertMax: '0' }, { id: 'ma2', name: 'Vera', uid: uid('vera'), vorg: 'Mona' }, { id: 'ma3', name: 'Leo', uid: uid('leo'), ablAus: 'Haus T' }]);
  await req('PUT', '/api/doc?p=' + encodeURIComponent('d/cfg.m~0'), { b: { k: 'cfg', t: 'm', j: JSON.stringify({ ablage: [1, { eingerichtet: true, baum: { MV: [{ nr: '05', name: 'Buchhaltung und Belege', aufb: 8, vert: 0 }, { nr: '07', name: 'Versicherungen und Schäden', aufb: 10, vert: 1 }] } }] }) } }, C);
  await put(C, 'dokumente', [{ id: 'd1', titel: 'geheim.png', obj: 'Haus T', kat: 'Rechnung', ordner: '05', url: f1.url, vert: 2 }, { id: 'd2', titel: 'normal.png', obj: 'Haus T', kat: 'Rechnung', ordner: '05', url: f2.url }, { id: 'd3', titel: 'versicherung.png', obj: 'Haus T', kat: 'Versicherungsschein', ordner: '07', url: f3.url }, { id: 'd4', titel: 'personalakte.png', personal: 'ma2', kat: 'Sonstiges', url: f4.url }]);
  const g = async (f, c) => (await req('GET', f.url, undefined, c)).st;
  const chef = [await g(f1, C), await g(f2, C), await g(f3, C), await g(f4, C), await g(f5, C)];
  ok(chef.join() === '200,200,200,200,200', 'Admin liest jede Datei', chef);
  const mona = [await g(f1, Mo), await g(f2, Mo), await g(f3, Mo), await g(f4, Mo), await g(f5, Mo)];
  ok(mona.join() === '403,200,403,200,200', 'Lesegrenze „nur normal“: streng vertrauliche Unterlage und Ordner der Stufe „vertraulich“ gesperrt, normale frei, Personalakte der unterstellten Person lesbar, Datei ohne Ablagebezug frei', mona);
  const vera = [await g(f1, Ve), await g(f3, Ve), await g(f4, Ve)];
  ok(vera.join() === '200,200,200', 'Ohne Einschränkung liest die Mitarbeiterin alles, auch die eigene Personalakte', vera);
  const leo = [await g(f2, Le), await g(f4, Le), await g(f5, Le), (await req('HEAD', f2.url, undefined, Le)).st];
  ok(leo.join() === '403,403,200,403', 'Ausschluss je Objekt sperrt die Unterlagen dieses Objekts (auch HEAD); fremde Personalakte gesperrt; Datei ohne Ablagebezug frei', leo);
  const txt = await req('GET', f1.url, undefined, Mo);
  ok(/Vertraulichkeit/.test(txt.t) && txt.j && txt.j.error && txt.j.error.code === 'permission_denied', 'Die Sperre nennt den Grund (Vertraulichkeit) und wo der Admin es einstellt', txt.t.slice(0, 200));
  const pr = (await req('POST', '/api/pruefen', {}, C)).j;
  ok(pr && pr.ablage && pr.ablage.liste === 0 && typeof pr.ablage.eingang === 'number', 'Nächtliche Prüfung führt die Löschlisten-Aufgabe der Ablage aus (ohne Einrichtung: nichts zu tun)', pr && pr.ablage);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
