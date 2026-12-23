'use strict';
/* Tests für die Zeiterfassung auf dem Server (Schritt 5, 23.12.2026): Leserecht je Datensatz (Entscheidung 9) beim Sammelabruf, Einzelabruf und in Live-Änderungen,
   Verschmelzen beim Schreiben (fremde Einträge bleiben, fremde Neueinträge, Selbstgenehmigung und abgeschlossene Monate werden abgelehnt), Gehalt nur für Admin, Person und Vorgesetzte,
   Microsoft 365 Abwesenheit über einen nachgebauten Graph-Dienst (Postfach der Person, Rückfall Verwaltungskalender), nächtliche Aufgabe.
   Aufruf: node tests/zeit-test.js   Ergebnis: Konsole und tests/zeit-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 700))); } };
let SRV = null, FAKE = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } if (FAKE) try { FAKE.close(); } catch (e) { /* egal */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'zeit-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });
process.on('unhandledRejection', e => { OUT.push('UNHANDLED ' + (e && e.stack || e)); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-zeit-')), PORT = 18300 + Math.floor(Math.random() * 500), FPORT = PORT + 1;
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data');
/* Nachgebauter Microsoft-Dienst: Anmeldung, Kalender und Postfacheinstellungen; das Postfach von leo ist nicht freigegeben */
const GRAPH = { calls: [] };
FAKE = http.createServer((req, res) => {
  const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
    const body = Buffer.concat(ch).toString('utf8'); GRAPH.calls.push({ m: req.method, p: req.url, body });
    const send = (st, j) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (/\/oauth2\/v2\.0\/token$/.test(req.url)) return send(200, { access_token: 'test-token', expires_in: 3600 });
    const m = /^\/v1\.0\/users\/([^/]+)(\/.*)$/.exec(req.url);
    if (!m) return send(404, { error: { code: 'NotFound', message: 'unbekannt' } });
    const user = decodeURIComponent(m[1]), rest = m[2];
    if (/^leo@/.test(user)) return send(403, { error: { code: 'ErrorAccessDenied', message: 'Access to the mailbox is denied (Application Access Policy)' } });
    if (req.method === 'POST' && rest === '/events') return send(201, { id: 'ev' + GRAPH.calls.length });
    if (req.method === 'PATCH' && rest === '/mailboxSettings') return send(200, {});
    if (req.method === 'GET') return send(200, { value: [] });
    return send(404, { error: { code: 'NotFound', message: rest } });
  });
});
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Zeittest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44',
  mail: { type: 'graph', tenant: 'tenant-test', clientId: 'client-test', clientSecret: 'geheim-test', from: 'verwaltung@test.invalid', fromName: 'Testverwaltung', graphBase: 'http://127.0.0.1:' + FPORT + '/v1.0', loginBase: 'http://127.0.0.1:' + FPORT } }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Benutzer ' + login + ' nicht angelegt: ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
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
/* Live-Strom kurz mitlesen: alle Ereignisse seit Beginn, dann abbrechen */
function events(cookie, since) {
  return new Promise(res => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method: 'GET', path: '/api/events?since=' + encodeURIComponent(since), headers: { Cookie: cookie, Accept: 'text/event-stream', 'X-HV': '1' } }, x => {
      let buf = ''; x.on('data', c => { buf += c.toString('utf8'); }); const t = setTimeout(() => { r.destroy(); res(buf); }, 700); x.on('end', () => { clearTimeout(t); res(buf); });
    });
    r.on('error', () => res('')); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, { form: true });
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
const dok = (k, eintraege, t) => { const a = {}; eintraege.forEach((e, i) => { a[e.id] = [i + 1, e]; }); return { k, t: t || 'a', j: JSON.stringify(a) }; };
const putD = (c, k, list) => req('PUT', '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0'), { b: dok(k, list) }, c);
const putC = (c, k, list) => req('PUT', '/api/doc?p=' + encodeURIComponent('c/' + k + '.a~0'), { b: dok(k, list) }, c);
const getD = async (c, k) => { const r = await req('GET', '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0'), undefined, c); return r.j && r.j.b ? JSON.parse(r.j.b.j) : null; };
const ids = a => a ? Object.keys(a).sort().join(',') : '';
const recs = (col, k) => { const d = (col || []).find(x => x.id === k + '.a~0'); return d && d.data ? JSON.parse(d.data.j) : null; };

(async () => {
  await new Promise(r => FAKE.listen(FPORT, '127.0.0.1', r));
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwV = anlegen('vera', 'Vera', 'mitarbeiter'), pwL = anlegen('leo', 'Leo', 'mitarbeiter'), pwR = anlegen('rita', 'Rita', 'lesen');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM), Ve = await login('vera', pwV), Le = await login('leo', pwL), Ri = await login('rita', pwR);
  const us = (await req('GET', '/api/users', undefined, C)).j, uid = l => (us.find(x => x.login === l) || {}).id || '';
  ok(uid('mona') && uid('vera') && uid('leo'), 'Benutzerkennungen gelesen');
  /* Mitarbeiter (Liste c/ma): Chef › Mona › Vera; Leo ohne Zuordnung; Gehalt je Person */
  const r1 = await putC(C, 'ma', [{ id: 'm0', name: 'Chef', uid: uid('chef'), gehalt: 9000 }, { id: 'm1', name: 'Mona', uid: uid('mona'), vorg: 'Chef', gehalt: 5000, mail: 'mona@test.invalid' }, { id: 'm2', name: 'Vera', uid: uid('vera'), vorg: 'Mona', gehalt: 3500, mail: 'vera@test.invalid' }, { id: 'm3', name: 'Leo', uid: uid('leo'), gehalt: 3000, mail: 'leo@test.invalid' }]);
  const r2 = await req('PUT', '/api/doc?p=' + encodeURIComponent('c/cfg.m~0'), { b: { k: 'cfg', t: 'm', j: JSON.stringify({ zeit: [1, { abschluss: { '2026-01': { am: '2026-02-01 09:00', von: 'Chef' } } }] }) } }, C);
  const r3 = await putD(C, 'zeit', [{ id: 'z1', ma: 'Mona', datum: '2026-03-02', von: '08:00', bis: '16:00', pause: 30 }, { id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '13:00', pause: 0 }, { id: 'z3', ma: 'Leo', datum: '2026-03-02', von: '07:00', bis: '15:00', pause: 30 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '13:00', pause: 0 }]);
  const r4 = await putD(C, 'urlaub', [{ id: 'u1', ma: 'Leo', von: '2026-05-04', bis: '2026-05-08', st: 'genehmigt', art: 'Urlaub', notiz: 'Kur in Bad Test' }, { id: 'u2', ma: 'Vera', von: '2026-06-01', bis: '2026-06-02', st: 'beantragt', art: 'Urlaub', notiz: 'Umzug' }]);
  const r5 = await putD(C, 'krank', [{ id: 'k1', ma: 'Mona', von: '2026-03-09', bis: '2026-03-10', art: 'Kind krank', au: true, notiz: 'Kita zu' }]);
  ok([r1, r2, r3, r4, r5].every(r => r.st === 200), 'Admin schreibt Mitarbeiter, Einstellungen (Januar abgeschlossen), Zeiten, Urlaub und Krankmeldungen', [r1.st, r2.st, r3.st, r4.st, r5.st]);
  /* Sammelabruf je Person */
  const colV = (await req('GET', '/api/col?c=d', undefined, Ve)).j, colM = (await req('GET', '/api/col?c=d', undefined, Mo)).j, colL = (await req('GET', '/api/col?c=d', undefined, Le)).j, colC = (await req('GET', '/api/col?c=d', undefined, C)).j;
  ok(ids(recs(colV.docs, 'zeit')) === 'z2,z4' && ids(recs(colM.docs, 'zeit')) === 'z1,z2,z4' && ids(recs(colL.docs, 'zeit')) === 'z3' && ids(recs(colC.docs, 'zeit')) === 'z1,z2,z3,z4', 'Arbeitszeiten: Vera sieht nur ihre, Mona ihre und Veras (Vorgesetzte), Leo nur seine, der Admin alle', [ids(recs(colV.docs, 'zeit')), ids(recs(colM.docs, 'zeit')), ids(recs(colL.docs, 'zeit'))]);
  const uV = recs(colV.docs, 'urlaub'), uL = recs(colL.docs, 'urlaub');
  ok(uV && uV.u2[1].notiz === 'Umzug' && uV.u1[1].abwesend === 1 && uV.u1[1].notiz === undefined && uV.u1[1].von === '2026-05-04' && uV.u1[1].st === 'genehmigt' && uL.u1[1].notiz === 'Kur in Bad Test' && uL.u2[1].abwesend === 1, 'Urlaub anderer: nur „abwesend von–bis“ mit Status, ohne Notiz; der eigene vollständig', uV && uV.u1);
  const kV = recs(colV.docs, 'krank'), kM = recs(colM.docs, 'krank'), kC = recs(colC.docs, 'krank');
  ok(kV && kV.k1[1].abwesend === 1 && kV.k1[1].art === undefined && kV.k1[1].notiz === undefined && kM.k1[1].art === 'Kind krank' && kC.k1[1].notiz === 'Kita zu', 'Krankmeldung: andere sehen nur abwesend von–bis, die Person und der Admin alles', kV && kV.k1);
  const dL = await getD(Le, 'zeit'), dC = await getD(C, 'zeit');
  ok(ids(dL) === 'z3' && ids(dC) === 'z1,z2,z3,z4', 'Einzelabruf eines Dokuments ist ebenso gefiltert', ids(dL));
  const maV = recs((await req('GET', '/api/col?c=c', undefined, Ve)).j.docs, 'ma'), maM = recs((await req('GET', '/api/col?c=c', undefined, Mo)).j.docs, 'ma'), maC = recs((await req('GET', '/api/col?c=c', undefined, C)).j.docs, 'ma');
  ok(maV.m2[1].gehalt === 3500 && maV.m1[1].gehalt === undefined && maV.m3[1].gehalt === undefined && maM.m2[1].gehalt === 3500 && maM.m1[1].gehalt === 5000 && maM.m0[1].gehalt === undefined && maC.m0[1].gehalt === 9000, 'Gehalt: nur das eigene, das der Zugeordneten und für den Admin alle; sonst ausgeblendet', [maV.m1[1].gehalt, maM.m0[1].gehalt]);
  /* Live-Änderungen seit Beginn */
  const seq0 = String(colV.seq || '').split(':')[0] + ':0', evV = await events(Ve, seq0), evC = await events(C, seq0);
  const evDoc = (txt, k) => { const l = txt.split('\n').filter(x => x.startsWith('data: ')).map(x => { try { return JSON.parse(x.slice(6)); } catch (e) { return null; } }).filter(x => x && x.id === k + '.a~0' && x.b); return l.length ? JSON.parse(l[l.length - 1].b.j) : null; };
  ok(ids(evDoc(evV, 'zeit')) === 'z2,z4' && ids(evDoc(evC, 'zeit')) === 'z1,z2,z3,z4' && evDoc(evV, 'urlaub').u1[1].abwesend === 1, 'Live-Strom (Nachholen seit Beginn) liefert dieselbe gefilterte Sicht', [ids(evDoc(evV, 'zeit')), ids(evDoc(evC, 'zeit'))]);
  /* Schreiben: Vera ändert ihre Zeit, legt eine neue an und schickt – wie der Browser – nur, was sie sieht */
  const w1 = await putD(Ve, 'zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '13:00', pause: 0 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }]);
  const n1 = await getD(C, 'zeit');
  ok(w1.st === 200 && ids(n1) === 'z1,z2,z3,z4,z5' && n1.z2[1].bis === '14:00' && n1.z1[1].ma === 'Mona' && n1.z3[1].ma === 'Leo', 'Schreiben verschmilzt: eigene Änderung und Neueintrag übernommen, fremde Einträge (Mona, Leo) bleiben erhalten', [w1.st, ids(n1)]);
  const w2 = await putD(Ve, 'zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '13:00', pause: 0 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }, { id: 'z6', ma: 'Leo', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }]);
  ok(w2.st === 403 && /Leo/.test(w2.t), 'Neuer Eintrag für eine fremde Person wird abgelehnt (403 mit Namen)', [w2.st, w2.t.slice(0, 120)]);
  const w3 = await putD(Ve, 'zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '17:00', pause: 0 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }]);
  const w4 = await putD(Ve, 'zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }]);
  ok(w3.st === 403 && /2026-01/.test(w3.t) && w4.st === 403 && /Löschen/.test(w4.t), 'Abgeschlossener Monat: Ändern und Löschen eigener Zeiten wird abgelehnt (403)', [w3.st, w4.st]);
  const w5 = await putD(C, 'zeit', [{ id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '17:00', pause: 0 }, { id: 'z1', ma: 'Mona', datum: '2026-03-02', von: '08:00', bis: '16:00', pause: 30 }, { id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z3', ma: 'Leo', datum: '2026-03-02', von: '07:00', bis: '15:00', pause: 30 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:00', pause: 0 }]);
  ok(w5.st === 200 && (await getD(C, 'zeit')).z4[1].bis === '17:00', 'Der Admin ändert auch im abgeschlossenen Monat');
  const w6 = await putD(Ve, 'urlaub', [{ id: 'u1', ma: 'Leo', von: '2026-05-04', bis: '2026-05-08', st: 'genehmigt', abwesend: 1 }, { id: 'u2', ma: 'Vera', von: '2026-06-01', bis: '2026-06-02', st: 'genehmigt', art: 'Urlaub', notiz: 'Umzug' }]);
  const w7 = await putD(Mo, 'urlaub', [{ id: 'u1', ma: 'Leo', von: '2026-05-04', bis: '2026-05-08', st: 'genehmigt', abwesend: 1 }, { id: 'u2', ma: 'Vera', von: '2026-06-01', bis: '2026-06-02', st: 'genehmigt', art: 'Urlaub', notiz: 'Umzug', entsch: 'Mona' }]);
  const nU = await getD(C, 'urlaub');
  ok(w6.st === 403 && /vorgesetzte Person/.test(w6.t) && w7.st === 200 && nU.u2[1].st === 'genehmigt' && nU.u2[1].entsch === 'Mona' && nU.u1[1].notiz === 'Kur in Bad Test' && nU.u1[1].abwesend === undefined, 'Eigenen Urlaub genehmigen: abgelehnt; die Vorgesetzte genehmigt; die zurückgeschickte Kurzfassung von Leos Urlaub überschreibt nicht das Original', [w6.st, w7.st, nU.u1]);
  const w8 = await req('DELETE', '/api/doc?p=' + encodeURIComponent('d/zeit.a~0'), undefined, Ve);
  const w9 = await req('POST', '/api/docs', { ops: [{ p: 'd/zeit.a~0', b: dok('zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '17:00', pause: 0 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:30', pause: 0 }, { id: 'z7', ma: 'Mona', datum: '2026-03-04', von: '08:00', bis: '12:00', pause: 0 }]) }], tx: 'zt-test-1' }, Ve);
  const w10 = await req('POST', '/api/docs', { ops: [{ p: 'd/zeit.a~0', b: dok('zeit', [{ id: 'z2', ma: 'Vera', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }, { id: 'z4', ma: 'Vera', datum: '2026-01-10', von: '09:00', bis: '17:00', pause: 0 }, { id: 'z5', ma: 'Vera', datum: '2026-03-03', von: '08:00', bis: '12:30', pause: 0 }]) }], tx: 'zt-test-2' }, Ve);
  const nZ = await getD(C, 'zeit');
  ok(w8.st === 403 && w9.st === 403 && w10.st === 200 && ids(nZ) === 'z1,z2,z3,z4,z5' && nZ.z5[1].bis === '12:30', 'Ganze Liste löschen: abgelehnt; Paket mit fremdem Eintrag: abgelehnt; gültiges Paket verschmilzt ebenso', [w8.st, w9.st, w10.st, ids(nZ)]);
  const w11 = await putD(Ri, 'zeit', [{ id: 'z9', ma: 'Rita', datum: '2026-03-02', von: '09:00', bis: '14:00', pause: 15 }]);
  ok(w11.st === 403, 'Nur-Lesen-Konto schreibt nichts', w11.st);
  const au = fs.existsSync(path.join(DATA, 'audit.log')) ? fs.readFileSync(path.join(DATA, 'audit.log'), 'utf8') : '';
  /* Microsoft 365 */
  const st = (await req('GET', '/api/m365/status', undefined, Mo)).j;
  ok(st && st.graph === true && st.from === 'verwaltung@test.invalid', 'Zustand: Microsoft 365 eingerichtet', st);
  GRAPH.calls.length = 0;
  const a1 = (await req('POST', '/api/m365/abwesenheit', { ma: 'Mona', mail: 'mona@test.invalid', von: '2026-04-07', bis: '2026-04-10', betreff: 'Urlaub', text: 'Ich bin bis 10.04. nicht erreichbar.' }, Mo)).j;
  const evCall = GRAPH.calls.find(c => c.m === 'POST' && /mona%40test\.invalid\/events$/.test(c.p)), mbCall = GRAPH.calls.find(c => c.m === 'PATCH' && /mona%40test\.invalid\/mailboxSettings$/.test(c.p));
  const evB = evCall ? JSON.parse(evCall.body) : {}, mbB = mbCall ? JSON.parse(mbCall.body) : {};
  ok(a1 && a1.weg === 'person' && a1.kalender === true && a1.notiz === true && evB.isAllDay === true && evB.showAs === 'oof' && evB.start.dateTime === '2026-04-07T00:00:00' && evB.end.dateTime === '2026-04-11T00:00:00' && mbB.automaticRepliesSetting.status === 'scheduled' && /nicht erreichbar/.test(mbB.automaticRepliesSetting.externalReplyMessage) && GRAPH.calls.some(c => /oauth2/.test(c.p)), 'Abwesenheit im Postfach der Person: ganztägiger Termin „abwesend“ bis einschließlich letztem Tag und geplante Abwesenheitsnotiz; Anmeldung mit Mandant', [a1, evB.end]);
  GRAPH.calls.length = 0;
  const a2 = (await req('POST', '/api/m365/abwesenheit', { ma: 'Leo', mail: 'leo@test.invalid', von: '2026-05-04', bis: '2026-05-08', betreff: 'Urlaub', text: 'Text' }, C)).j;
  const vwCall = GRAPH.calls.find(c => c.m === 'POST' && /verwaltung%40test\.invalid\/events$/.test(c.p)), vwB = vwCall ? JSON.parse(vwCall.body) : {};
  ok(a2 && a2.weg === 'verwaltung' && /nicht freigegeben/.test(a2.hinweis) && /Application Access Policy/.test(a2.hinweis) && vwB.subject === 'Leo: Urlaub' && a2.text === 'Text', 'Postfach nicht freigegeben (Sicherheitsgruppe): Rückfall auf den Verwaltungskalender mit Namen im Betreff und Text zum Einfügen', a2);
  const a3 = await req('POST', '/api/m365/abwesenheit', { ma: 'Mona', mail: 'mona@test.invalid', von: '07.04.2026' }, Mo), a4 = await req('POST', '/api/m365/abwesenheit', { ma: 'Rita', von: '2026-04-07' }, Ri);
  ok(a3.st === 400 && a4.st === 403, 'Falsches Datum 400, Nur-Lesen 403', [a3.st, a4.st]);
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const prot = walk(DATA).filter(f => !/[\\/]files[\\/]/.test(f)).map(f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } }).join('\n');
  ok(/m365_abwesenheit/.test(prot) && /Mona/.test(prot), 'Jede Abwesenheitsbuchung steht im Änderungsprotokoll', au.length);
  const pr = (await req('POST', '/api/pruefen', {}, C)).j;
  ok(pr && pr.zeit && typeof pr.zeit.geprueft === 'number' && /^\d{4}-\d{2}-\d{2}$/.test(pr.zeit.tag), 'Nächtliche Prüfung führt die Zeiterfassungs-Aufgabe aus (Vortag geprüft, vergessene Stempeluhren)', pr && pr.zeit);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
