'use strict';
/* Tests für die Tonaufnahme der Versammlung (server/ton.js, Routen /api/ton* in server/server.js, Abschnitt 29 der LIESMICH):
   Ein nachgebauter whisper-server (tests/fake-whisper.js) und ein echter Hausverwaltungs-Server mit leerem Datenordner.
   Geprüft werden Umwandlung, Aufbewahrung nur mit keep=1, Verschlüsselung auf der Platte, Rechte (Admin, Protokollführung, andere, nur lesen),
   Anhören, Löschen, der Nachtlauf (Löschliste der App, Löschsperre durch Rechtsfall, verwaiste Ordner) und das Modul selbst.
   Mit HV_TON_URL=http://127.0.0.1:8178 (und HV_TON_WAV=<deutsche Sprachprobe.wav>) läuft derselbe Test gegen einen echten whisper-server.
   Aufruf: node tests/ton-test.js   Ergebnis: Konsole und tests/ton-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const Ton = require('../server/ton.js');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 400))); } };
let SRV = null, FAKE = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } if (FAKE) try { FAKE.kill(); } catch (e) { /* */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'ton-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });

const ECHT = process.env.HV_TON_URL || '', PROBE = process.env.HV_TON_WAV || '';
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-ton-')), PORT = 18300 + Math.floor(Math.random() * 500), FPORT = 18800 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data');
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Tontest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44',
  ton: { typ: 'whisper', url: ECHT || ('http://127.0.0.1:' + FPORT), sprache: 'de', zeitMs: 600000 } }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Benutzer ' + login + ' nicht angelegt: ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));
const heute = () => new Date().toISOString().slice(0, 10);
const tage = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

function req(m, p, body, cookie, opt) {
  opt = opt || {};
  return new Promise((res, rej) => {
    const b = body === undefined ? null : Buffer.isBuffer(body) ? body : opt.form ? body : JSON.stringify(body);
    const h = Buffer.isBuffer(body) ? { 'Content-Type': opt.type || 'audio/wav', 'X-HV': '1' } : opt.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' };
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.isBuffer(b) ? b.length : Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { const ch = []; x.on('data', c => ch.push(c)); x.on('end', () => { const buf = Buffer.concat(ch), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, h: x.headers, j, t, buf }); }); });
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
/* WAV 16 kHz mono 16 Bit: Ton (Sinus) oder Stille */
function wav(sek, still) {
  const n = Math.round(16000 * sek), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8, 'latin1'); b.write('fmt ', 12, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36, 'latin1'); b.writeUInt32LE(n * 2, 40);
  if (!still) for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 16000 * 2 * Math.PI * 440) * 9000), 44 + i * 2);
  return b;
}
const probe = () => (ECHT && PROBE && fs.existsSync(PROBE)) ? fs.readFileSync(PROBE) : wav(2);

(async () => {
  /* ---- Modul ohne Server ---- */
  const wi = Ton.wavInfo(wav(1.5));
  ok(wi && wi.rate === 16000 && wi.kanaele === 1 && wi.bits === 16 && Math.abs(wi.dauer - 1.5) < 0.01, 'wavInfo liest Abtastrate, Kanäle, Bits und Dauer', wi);
  ok(!Ton.wavOk(Buffer.from('kein wav, nur text, der aber länger als 44 Zeichen sein muss ...')) && Ton.wavOk(wav(0.1)), 'wavOk erkennt WAV-Dateien am RIFF/WAVE-Kopf');
  ok(Ton.saeubern(' [BLANK_AUDIO]  Hallo   Welt (Musik) ') === 'Hallo Welt', 'Stille- und Musik-Marken werden entfernt, Leerraum zusammengezogen');
  ok(Ton.pegel(wav(1, true)) === -Infinity && Ton.pegel(wav(1)) > -20 && Ton.pegel(wav(1)) < 0 && Ton.pegel(Buffer.from('kein wav .......................................................')) === -Infinity, 'pegel misst den Effektivwert in dBFS (Stille −∞, Sinus mit 9000 ≈ −14 dBFS)', [Ton.pegel(wav(1, true)), Ton.pegel(wav(1))]);
  ok(Ton.FLOSKEL.test('Vielen Dank.') && Ton.FLOSKEL.test(Ton.saeubern(' Untertitelung des ZDF, 2020 ')) && !Ton.FLOSKEL.test('Vielen Dank für die Einladung, wir kommen zu TOP 1.'), 'Floskeln, die whisper bei Stille erfindet, werden erkannt – echte Sätze nicht');
  ok(!Ton.idOk('../x') && !Ton.idOk('a b') && Ton.idOk('etv_12.3-x'), 'Kennungen: nur Buchstaben, Ziffern, _ . : -');
  { const t = Ton.create({ dataDir: ROOT, log: () => {}, cfg: { typ: 'whisper' }, key: 'schluessel-1' }), t2 = Ton.create({ dataDir: ROOT, log: () => {}, cfg: { typ: 'whisper' }, key: 'anderer' }), w = wav(0.5);
    const enc = t.verschluesseln(w); let fremd = false; try { t2.entschluesseln(enc); } catch (e) { fremd = true; }
    ok(enc.slice(0, 4).toString() === 'HVT1' && enc.length === w.length + 32 && Buffer.compare(t.entschluesseln(enc), w) === 0 && fremd, 'AES-256-GCM: Kopf HVT1, 32 Byte Zusatz, Rückweg, fremder Schlüssel scheitert');
    const m = Ton.multipart({ a: '1', response_format: 'json' }, { feld: 'file', name: 't.wav', type: 'audio/wav', data: w }), s = m.body.toString('latin1');
    ok(/name="response_format"\r\n\r\njson\r\n/.test(s) && /filename="t.wav"\r\nContent-Type: audio\/wav\r\n\r\nRIFF/.test(s) && /--\r\n$/.test(s) && /^multipart\/form-data; boundary=----HVTon/.test(m.type), 'multipart/form-data wird korrekt zusammengebaut');
    ok(t.status().aktiv === true && t.status().typ === 'whisper' && t.status().versammlungen === 0, 'status() ohne Ablage');
    const tAus = Ton.create({ dataDir: ROOT, log: () => {}, cfg: { typ: 'aus' }, key: 'x' }); let aus = null; try { await tAus.transkribieren(w); } catch (e) { aus = e.code; }
    ok(aus === 'unavailable' && tAus.aktiv() === false && !tAus.start(), 'typ „aus“: keine Umwandlung, kein Start, nicht aktiv'); }

  /* ---- Nachgebauter whisper-server (oder echter per HV_TON_URL) ---- */
  if (!ECHT) { FAKE = cp.spawn(process.execPath, [path.join(__dirname, 'fake-whisper.js'), String(FPORT)], { stdio: 'ignore' }); await warte(500); }
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwV = anlegen('vera', 'Vera', 'mitarbeiter'), pwL = anlegen('leo', 'Leo', 'lesen');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM), Ve = await login('vera', pwV), Le = await login('leo', pwL);

  const st0 = (await req('GET', '/api/ton/status', undefined, C)).j;
  ok(st0 && st0.aktiv === true && st0.typ === 'whisper' && st0.pruefung && st0.pruefung.ok === true, 'Spracherkennung eingerichtet und erreichbar (/api/ton/status)', st0);
  const app = (await req('GET', '/', undefined, Mo)).t;
  ok(/"ton":true/.test(app) && /"tonTyp":"whisper"/.test(app), 'Die App erfährt beim Laden, dass die Tonaufnahme in der Software möglich ist (HV_SERVER.ton)');

  /* Versammlung: Mona ist Protokollführung, Vera hat nichts damit zu tun */
  const ETV = [{ id: 'etvA', obj: 'Haus T', datum: tage(-10), typ: 'ordentlich', st: 'durchgeführt', eprot: 'Mona', eleit: 'Chef', mart: 'auf' }];
  ok((await put(C, 'etv', ETV)).st === 200 && (await put(C, 'objekte', [{ id: 'oT', name: 'Haus T', art: 'WEG' }, { id: 'oU', name: 'Haus U', art: 'WEG' }])).st === 200, 'Admin legt Objekt und Versammlung an');

  /* Teil umwandeln und aufbewahren */
  const w1 = probe();
  const t1 = await req('POST', '/api/ton/teil?etv=etvA&nr=1&keep=1&ab=0', w1, Mo);
  const erwartet = ECHT ? /versammlung|abrechnung|beschluss/i : /Testtext Teil 1/;
  ok(t1.st === 200 && t1.j && erwartet.test(t1.j.text) && t1.j.gespeichert === true && t1.j.nr === 1 && t1.j.dauer >= 2, 'Teil 1 wird umgewandelt und aufbewahrt (keep=1)', t1.j || t1.t.slice(0, 200));
  if (ECHT) OUT.push('     echter whisper-server: „' + String(t1.j && t1.j.text).slice(0, 160) + '“');
  const f1 = path.join(DATA, 'ton', 'etvA', '00001.wav.enc'), info1 = JSON.parse(fs.readFileSync(path.join(DATA, 'ton', 'etvA', 'info.json'), 'utf8'));
  const raw = fs.readFileSync(f1);
  ok(raw.slice(0, 4).toString() === 'HVT1' && raw.slice(0, 4).toString() !== 'RIFF' && !raw.includes(Buffer.from('WAVEfmt ')) && raw.length === w1.length + 32, 'Auf der Platte liegt der Teil nur verschlüsselt (kein RIFF/WAVE)');
  ok(info1.teile.length === 1 && info1.teile[0].von === 'Mona' && info1.teile[0].nr === 1 && info1.teile[0].bytes === w1.length, 'info.json führt Teil, Dauer und Person', info1);
  const t2 = await req('POST', '/api/ton/teil?etv=etvA&nr=2&keep=0&ab=30', probe(), Mo);
  ok(t2.st === 200 && t2.j.gespeichert === false && !fs.existsSync(path.join(DATA, 'ton', 'etvA', '00002.wav.enc')) && (ECHT || /Testtext Teil 2/.test(t2.j.text)), 'Ohne keep (Nur Mitschrift): Text ja, Datei nein', t2.j);
  const t3 = await req('POST', '/api/ton/teil?etv=etvA&nr=3&keep=1', wav(1, true), Mo);
  ok(t3.st === 200 && t3.j.text === '' && t3.j.gespeichert === true, 'Stille (unter −50 dBFS) geht nicht an die Spracherkennung, ergibt leeren Text und wird bei keep=1 aufbewahrt', t3.j);
  ok((await req('POST', '/api/ton/teil?etv=etvA&nr=4&keep=1', Buffer.from('das ist kein wav, nur ein längerer text ohne riff-kopf ........'), Mo, { type: 'text/plain' })).st === 415, 'Kein WAV: 415');
  ok((await req('POST', '/api/ton/teil?nr=1', wav(0.2), Mo)).st === 400, 'Ohne Versammlung: 400');
  ok((await req('POST', '/api/ton/teil?etv=../x&nr=1', wav(0.2), Mo)).st === 400, 'Ungültige Kennung (Pfad): 400');
  ok((await req('POST', '/api/ton/teil?etv=etvA&nr=5&keep=1', wav(0.2), Le)).st === 403, 'Nur-Lesen-Konto darf keine Teile senden: 403');

  /* Anhören und Löschen: Admin, Protokollführung (Mona), nicht Vera */
  const lM = await req('GET', '/api/ton?etv=etvA', undefined, Mo), lV = await req('GET', '/api/ton?etv=etvA', undefined, Ve), lC = await req('GET', '/api/ton?etv=etvA', undefined, C);
  ok(lM.st === 200 && lM.j.teile.length === 2 && lC.st === 200 && lV.st === 403, 'Liste der Teile: Protokollführung und Admin ja, andere Mitarbeiter 403', [lM.st, lC.st, lV.st]);
  const hM = await req('GET', '/api/ton/teil?etv=etvA&nr=1', undefined, Mo), hV = await req('GET', '/api/ton/teil?etv=etvA&nr=1', undefined, Ve);
  ok(hM.st === 200 && /^audio\/wav/.test(hM.h['content-type']) && hM.buf.slice(0, 4).toString('latin1') === 'RIFF' && Buffer.compare(hM.buf, w1) === 0 && hV.st === 403, 'Anhören liefert den entschlüsselten Teil (identisch mit dem gesendeten), andere 403', [hM.st, hM.h['content-type'], hV.st]);
  ok((await req('GET', '/api/ton/teil?etv=etvA&nr=9', undefined, Mo)).st === 404, 'Nicht vorhandener Teil: 404');
  ok((await req('GET', '/api/ton?etv=etvZ', undefined, Mo)).st === 403 && (await req('GET', '/api/ton?etv=etvZ', undefined, C)).j.teile.length === 0, 'Unbekannte Versammlung: Mitarbeiter 403, Admin leere Liste');
  ok((await req('DELETE', '/api/ton?etv=etvA', undefined, Ve)).st === 403 && fs.existsSync(f1), 'Löschen durch Unbeteiligte: 403, Datei bleibt');
  const dM = await req('DELETE', '/api/ton?etv=etvA', undefined, Mo);
  ok(dM.st === 200 && dM.j.geloescht === true && !fs.existsSync(path.join(DATA, 'ton', 'etvA')), 'Protokollführung löscht die Tonaufnahme: Ordner weg');
  ok((await req('DELETE', '/api/ton?etv=etvA', undefined, C)).j.geloescht === false, 'Nochmals löschen: nichts mehr da (geloescht:false), kein Fehler');

  /* ---- Nachtlauf: Löschliste der App, Sperre durch Rechtsfall, verwaiste Ordner ---- */
  for (const [id, nr] of [['etvA', 1], ['etvB', 1], ['etvC', 1], ['etvX', 1]]) { const r = await req('POST', '/api/ton/teil?etv=' + id + '&nr=' + nr + '&keep=1', wav(0.5), C); if (r.st !== 200) OUT.push('     Vorbereitung ' + id + ': ' + r.st + ' ' + r.t.slice(0, 100)); }
  { const f = path.join(DATA, 'ton', 'etvX', 'info.json'), i = JSON.parse(fs.readFileSync(f, 'utf8')); i.am = i.geaendert = '2026-01-01T00:00:00.000Z'; fs.writeFileSync(f, JSON.stringify(i)); }
  const alt = tage(-95);
  ok((await put(C, 'etv', [
    { id: 'etvA', obj: 'Haus T', datum: tage(-10), typ: 'ordentlich', st: 'durchgeführt', eprot: 'Mona', mart: 'auf', ton: { teile: 1, dauer: 1 } },
    { id: 'etvB', obj: 'Haus T', datum: alt, typ: 'ordentlich', st: 'durchgeführt', eprot: 'Mona', mart: 'auf', ton: { teile: 1, dauer: 1 } },
    { id: 'etvC', obj: 'Haus U', datum: alt, typ: 'ordentlich', st: 'durchgeführt', eprot: 'Mona', mart: 'auf', ton: { teile: 1, dauer: 1 } }])).st === 200
    && (await put(C, 'mits', [{ id: 'mB', etv: 'etvB', i: 0, t: 'Mitschrift B' }, { id: 'mC', etv: 'etvC', i: 0, t: 'Mitschrift C' }])).st === 200
    && (await put(C, 'rechtsfaelle', [{ id: 'rf1', obj: 'Haus U', art: 'WEG: Beschlussanfechtung', st: 'Klage eingereicht', gegner: 'Eigentümer X' }])).st === 200, 'Daten für den Nachtlauf: drei Versammlungen mit Ton, zwei alte Mitschriften, ein offener Rechtsfall (Beschlussanfechtung) im Objekt von etvC');
  const pr = await req('POST', '/api/pruefen', {}, C);
  ok(pr.st === 200 && pr.j && pr.j.ok === true, 'Nachtlauf läuft ohne Fehler (POST /api/pruefen)', pr.j && { ok: pr.j.ok, fehler: pr.j.fehler, ton: pr.j.ton });
  ok(pr.j && pr.j.ton && pr.j.ton.geloescht === 1 && pr.j.ton.verwaist === 1 && pr.j.ton.behalten === 2, 'Nachtlauf: eine Aufnahme nach Frist gelöscht (etvB), eine verwaist (etvX), zwei aufbewahrt (etvA jung, etvC gesperrt)', pr.j && pr.j.ton);
  ok(fs.existsSync(path.join(DATA, 'ton', 'etvA')) && !fs.existsSync(path.join(DATA, 'ton', 'etvB')) && fs.existsSync(path.join(DATA, 'ton', 'etvC')) && !fs.existsSync(path.join(DATA, 'ton', 'etvX')), 'Ordner auf der Platte entsprechen dem Ergebnis', fs.existsSync(path.join(DATA, 'ton')) ? fs.readdirSync(path.join(DATA, 'ton')) : []);
  const nach = JSON.parse((await req('GET', '/api/doc?p=' + encodeURIComponent('d/etv.a~0'), undefined, C)).j.b.j), eB = nach.etvB[1], eC = nach.etvC[1], eA = nach.etvA[1];
  ok(eB.mdel === heute() && eB.ton && eB.ton.loeschen === heute() && (eB.verlauf || []).some(v => v.art === 'loeschung') && !eC.mdel && !eA.mdel, 'Die App hat etvB als gelöscht vermerkt (Mitschrift, Ton, Verlauf); etvC (Rechtsfall) und etvA unberührt', { B: { mdel: eB.mdel, ton: eB.ton }, C: eC.mdel, A: eA.mdel });
  const mits = JSON.parse((await req('GET', '/api/doc?p=' + encodeURIComponent('d/mits.a~0'), undefined, C)).j.b.j);
  ok(!mits.mB && mits.mC, 'Mitschrift von etvB gelöscht, die von etvC bleibt (Löschsperre durch Beschlussanfechtung)', Object.keys(mits));
  const stat = (await req('GET', '/api/status', undefined, C)).j;
  ok(stat.ton && stat.ton.versammlungen === 2 && stat.ton.teile === 2 && stat.ton.aktiv === true, '/api/status zeigt den Stand der Spracherkennung (2 Versammlungen, 2 Teile)', stat.ton);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
