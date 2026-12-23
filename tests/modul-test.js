'use strict';
/* Tests für die Bausteine-Schalter auf dem Server (Schritt 7, 23.12.2026, LIESMICH Abschnitt 33): Lizenz der Zentrale als Obergrenze (Ed25519-signiert),
   Admin-Schalter darunter (Einstellung „module“), gesperrte Routen eines ausgeschalteten Bausteins (404 modul_aus) samt öffentlicher Seite /mieten,
   Obergrenze in der ausgelieferten App, Nachtlauf nur für eingeschaltete Bausteine, manipulierte Lizenz bucht und sperrt nichts.
   Aufruf: node tests/modul-test.js   Ergebnis: Konsole und tests/modul-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http'), crypto = require('crypto');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 700))); } };
let SRV = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'modul-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });
process.on('unhandledRejection', e => { OUT.push('UNHANDLED ' + (e && e.stack || e)); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-modul-')), PORT = 18900 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data'), PUB = path.join(ROOT, 'lizenz-oeffentlich.pem');
/* Eigenes Schlüsselpaar wie bei der Zentrale (node zentrale.js schluessel); der Server bekommt den öffentlichen Teil über config.json › lizenzSchluessel */
const KEYS = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(PUB, KEYS.publicKey.export({ type: 'spki', format: 'pem' }));
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Modultest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44', lizenzSchluessel: PUB }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Benutzer anlegen: ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));
function req(m, p, body, cookie, opt) {
  opt = opt || {};
  return new Promise((res, rej) => {
    const b = body === undefined ? null : opt.form ? body : JSON.stringify(body);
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
async function start() { SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' }); for (let i = 0; i < 100; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) return; } catch (e) { /* startet noch */ } } throw new Error('Server startet nicht'); }
async function stop() { if (!SRV) return; const s = SRV; SRV = null; const p = new Promise(r => s.on('exit', r)); s.kill(); await p; await warte(200); }
const cfgModule = (c, seq, m) => req('PUT', '/api/doc?p=' + encodeURIComponent('c/cfg.m~0'), { b: { k: 'cfg', t: 'm', j: JSON.stringify({ module: [seq, m] }) } }, c);
const lizenz = d => { const daten = Buffer.from(JSON.stringify(d)).toString('base64url'); return { daten, signatur: crypto.sign(null, Buffer.from(daten), KEYS.privateKey).toString('base64url') }; };
const zentraleJson = liz => JSON.stringify({ url: 'http://127.0.0.1:9/', kunde: 'K1001', schluessel: 'test', an: false, stand: { letzte: '', versuch: '', fehler: '', hinweise: [], nachricht: '', lizenz: liz } });
const sts = l => l.map(r => r.st);

(async () => {
  const pwA = anlegen('admin', 'Admin', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter');
  await start();
  let A = await login('admin', pwA), Mo = await login('mona', pwM);
  /* 1. Ohne Lizenz: alles gebucht, alle Routen offen */
  const app = await req('GET', '/', undefined, A);
  ok(app.st === 200 && /"module":\{"fristen":true,"protokoll":true,"inserate":true,"ablage":true,"zeit":true\}/.test(app.t), 'Ohne Lizenz liefert der Server der App alle fünf Bausteine als gebucht (Obergrenze im Startblock)', app.st);
  const r1 = await Promise.all([req('GET', '/api/m365/status', undefined, Mo), req('GET', '/api/ocr', undefined, Mo), req('GET', '/api/ton/status', undefined, Mo), req('GET', '/api/portale', undefined, Mo), req('GET', '/mieten')]);
  ok(r1.slice(0, 4).every(r => r.st === 200) && r1[4].st !== 404, 'Alle Routen der Bausteine antworten: Microsoft 365, Texterkennung, Tonaufnahme, Portale; die öffentliche Seite /mieten gibt es (ohne Inserate 503 statt Seite, nie 404)', sts(r1));
  /* 2. Der Admin schaltet Zeiterfassung und Inserieren ab */
  const c1 = await cfgModule(A, 1, { zeit: false, inserate: false });
  ok(c1.st === 200, 'Admin speichert die Schalter (Einstellung module)', c1.st + ' ' + c1.t.slice(0, 120));
  const r2 = await Promise.all([req('GET', '/api/m365/status', undefined, Mo), req('POST', '/api/m365/abwesenheit', { ma: 'Mona', von: '2026-12-28', bis: '2026-12-29' }, A), req('GET', '/api/portale', undefined, Mo), req('POST', '/api/portale/publish', {}, A), req('GET', '/mieten'), req('GET', '/mieten/bewerbung'), req('GET', '/api/ocr', undefined, Mo), req('GET', '/api/ton/status', undefined, Mo)]);
  ok(r2.slice(0, 6).every(r => r.st === 404) && r2.slice(0, 4).every(r => /modul_aus/.test(r.t)), 'Aus: Routen von Zeiterfassung und Inserieren gibt es nicht mehr (404, Fehlercode modul_aus), die Website /mieten auch nicht', sts(r2));
  ok(r2.slice(6).every(r => r.st === 200), 'Die anderen Bausteine laufen weiter (Texterkennung, Tonaufnahme)', sts(r2.slice(6)));
  const pr = (await req('POST', '/api/pruefen', {}, A)).j;
  ok(pr && Array.isArray(pr.bausteine) && pr.bausteine.join() === 'fristen,protokoll,ablage' && pr.zeit === undefined, 'Nachtlauf führt nur die Aufgaben eingeschalteter Bausteine aus und nennt sie', pr && { bausteine: pr.bausteine, zeit: pr.zeit });
  /* 3. Lizenz der Zentrale: Objektablage nicht gebucht – der Admin kann sie nicht einschalten */
  await stop();
  const bis = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
  const daten = { kunde: 'K1001', name: 'Modultest', stufen: { tunnel: false, wartung: false, support: false }, ki: 'auto', kanal: 'stabil', bis, module: { fristen: true, protokoll: true, inserate: true, ablage: false, zeit: true }, ausgestellt: new Date().toISOString() };
  fs.writeFileSync(path.join(DATA, 'zentrale.json'), zentraleJson(lizenz(daten)));
  await start(); A = await login('admin', pwA); Mo = await login('mona', pwM);
  const z = await req('GET', '/api/zentrale', undefined, A), lm = z.j && z.j.status && z.j.status.lizenz;
  ok(z.st === 200 && lm && lm.zustand === 'gueltig' && Array.isArray(lm.module) && lm.module.map(x => x.k + ':' + x.gebucht).join() === 'fristen:true,protokoll:true,inserate:true,ablage:false,zeit:true', 'Signierte Lizenz gilt; „Zentrale und Lizenz“ zeigt die Bausteine (Objektablage nicht gebucht)', lm && (lm.text || lm.zustand));
  const c2 = await cfgModule(A, 2, {}), app2 = await req('GET', '/', undefined, A);
  ok(c2.st === 200 && /"module":\{"fristen":true,"protokoll":true,"inserate":true,"ablage":false,"zeit":true\}/.test(app2.t), 'App bekommt die Lizenz als Obergrenze (Objektablage aus), obwohl der Admin alles eingeschaltet hat', app2.st);
  const r3 = await Promise.all([req('GET', '/api/ocr', undefined, Mo), req('GET', '/api/m365/status', undefined, Mo), req('GET', '/mieten')]);
  ok(r3[0].st === 404 && /modul_aus/.test(r3[0].t) && r3[1].st === 200 && r3[2].st === 200, 'Nicht gebucht: Texterkennung gesperrt; Zeiterfassung und Website laufen wieder', sts(r3));
  const pr2 = (await req('POST', '/api/pruefen', {}, A)).j;
  ok(pr2 && Array.isArray(pr2.bausteine) && pr2.bausteine.join() === 'fristen,protokoll,inserate,zeit' && pr2.ablage === undefined && pr2.zeit && typeof pr2.zeit.geprueft === 'number', 'Nachtlauf: Löschliste der Objektablage entfällt, Zeiterfassung läuft wieder', pr2 && { bausteine: pr2.bausteine, ablage: pr2.ablage, zeit: pr2.zeit });
  /* 4. Manipulierte Lizenz: ungültig, bucht nichts, sperrt nichts */
  await stop();
  const liz = lizenz(daten); liz.signatur = (liz.signatur[0] === 'A' ? 'B' : 'A') + liz.signatur.slice(1);
  fs.writeFileSync(path.join(DATA, 'zentrale.json'), zentraleJson(liz));
  await start(); A = await login('admin', pwA); Mo = await login('mona', pwM);
  const z2 = await req('GET', '/api/zentrale', undefined, A), app3 = await req('GET', '/', undefined, A), o3 = await req('GET', '/api/ocr', undefined, Mo);
  const l2 = z2.j && z2.j.status && z2.j.status.lizenz;
  ok(l2 && l2.zustand === 'falsch' && l2.module.every(x => x.gebucht) && /"module":\{"fristen":true,"protokoll":true,"inserate":true,"ablage":true,"zeit":true\}/.test(app3.t) && o3.st === 200, 'Manipulierte Lizenz: ungültig, bucht nichts und sperrt nichts – alle Bausteine wie ohne Lizenz', [l2 && l2.zustand, o3.st]);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
