'use strict';
/* Tests für die Leserechte je Bereich (server/server.js): Ein echter Server läuft mit leerem Datenordner,
   drei Konten (Admin, Mitarbeiterin ohne und mit dem Bereich „Vermarktung“) prüfen Listen, Einzelabruf, Schreiben,
   Live-Änderungen und das Neuladen nach einer Rechteänderung.
   Aufruf:   node tests/leserechte-test.js      (oder mit der VS-Code-Laufzeit, siehe server/LIESMICH.md)
   Ergebnis: Konsole und tests/leserechte-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); } };
let SRV = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'leserechte-test.txt'), s); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-rechte-')), PORT = 18300 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js');
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Rechtetest', port: PORT, host: '127.0.0.1', dataDir: path.join(ROOT, 'data'), appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44', mail: { type: 'aus' } }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Anlegen fehlgeschlagen: ' + r.stdout + r.stderr); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));

function req(m, p, body, cookie, form) {
  return new Promise((res, rej) => {
    const b = body === undefined ? null : form ? body : JSON.stringify(body);
    const h = form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' };
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { let d = ''; x.setEncoding('utf8'); x.on('data', c => d += c); x.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, j, h: x.headers, t: d }); }); });
    r.on('error', rej); if (b != null) r.write(b); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, true);
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
/* Ein Dokument im Format der App: {k,t,j} mit j = {id:[seq, Eintrag]} */
const dok = (k, eintraege) => { const a = {}; eintraege.forEach((e, i) => { a[e.id] = [i + 1, e]; }); return { k, t: 'a', j: JSON.stringify(a) }; };
function strom(cookie) {
  const s = { text: '', ende: null };
  const r = http.request({ host: '127.0.0.1', port: PORT, method: 'GET', path: '/api/events', headers: { Cookie: cookie, 'X-HV': '1', Accept: 'text/event-stream' } }, x => { x.setEncoding('utf8'); x.on('data', c => { s.text += c; }); });
  r.on('error', () => {}); r.end(); s.ende = () => r.destroy();
  return s;
}

(async () => {
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwV = anlegen('vera', 'Vera', 'mitarbeiter');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM), Ve = await login('vera', pwV);
  const U = (await req('GET', '/api/users', undefined, C)).j, id = l => U.find(x => x.login === l).id;
  const maDoc = r => dok('ma', [{ id: 'ma1', name: 'Mona', uid: id('mona'), r }, { id: 'ma2', name: 'Vera', uid: id('vera'), r: { Vermarktung: true, Objekte: true } }]);

  ok((await req('PUT', '/api/doc?p=' + encodeURIComponent('c/ma.a~0'), { b: maDoc({ Tickets: true, Objekte: true }) }, C)).st === 200, 'Admin legt die Mitarbeiter-Rechte an');
  for (const [p, b] of [['d/selbst.a~0', dok('selbst', [{ id: 's1', name: 'Bewerberin', einkommen: 3100 }])], ['d/anfragen.a~0', dok('anfragen', [{ id: 'a1', name: 'Interessent' }])], ['d/bonus.a~0', dok('bonus', [{ id: 'b1', budget: 5000 }])], ['d/objekte.a~0', dok('objekte', [{ id: 'o1', name: 'Haus A' }])]])
    ok((await req('PUT', '/api/doc?p=' + encodeURIComponent(p), { b }, C)).st === 200, 'Admin speichert ' + p);

  const liste = async c => { const r = (await req('GET', '/api/col?c=d', undefined, c)).j; return { ids: r.docs.map(x => x.id).sort(), vb: r.verborgen }; };
  let a = await liste(C);
  ok(a.ids.includes('selbst.a~0') && a.ids.includes('bonus.a~0') && a.vb.length === 0, 'Admin sieht alle Listen', a);
  let m = await liste(Mo);
  ok(!m.ids.includes('selbst.a~0') && !m.ids.includes('anfragen.a~0') && !m.ids.includes('bonus.a~0') && m.ids.includes('objekte.a~0'), 'Ohne Bereich Vermarktung: keine Bewerber- und Bonusdaten in der Liste', m.ids);
  ok(m.vb.includes('selbst') && m.vb.includes('bonus') && m.vb.includes('gwg'), 'Der Server nennt der App die gesperrten Listen', m.vb);
  const v = await liste(Ve);
  ok(v.ids.includes('selbst.a~0') && v.ids.includes('anfragen.a~0') && !v.ids.includes('bonus.a~0'), 'Mit Bereich Vermarktung: Bewerberdaten ja, Bonus nein', v.ids);
  ok((await req('GET', '/api/doc?p=d/selbst.a~0', undefined, Mo)).st === 403, 'Einzelabruf einer gesperrten Liste: 403');
  ok((await req('GET', '/api/doc?p=d/selbst.a~0', undefined, Ve)).st === 200, 'Einzelabruf mit Recht: 200');
  ok((await req('PUT', '/api/doc?p=d/selbst.a~0', { b: dok('selbst', []) }, Mo)).st === 403, 'Gesperrte Liste kann nicht überschrieben werden');
  ok((await req('DELETE', '/api/doc?p=d/selbst.a~0', undefined, Mo)).st === 403, 'Gesperrte Liste kann nicht gelöscht werden');
  ok((await req('POST', '/api/lease', { p: 'd/selbst.a~1', holder: 't' }, Mo)).st === 403, 'Auch ein neues Teil-Dokument der gesperrten Liste ist gesperrt');
  ok((await req('PUT', '/api/doc?p=d/objekte.a~0', { b: dok('objekte', [{ id: 'o1', name: 'Haus A' }, { id: 'o2', name: 'Haus B' }]) }, Mo)).st === 200, 'Andere Listen schreibt die Mitarbeiterin wie bisher');
  ok((await req('GET', '/api/doc?p=d/bonus.a~0', undefined, Ve)).st === 403, 'Bonusverteilung nur für Admins');
  ok(JSON.parse((await req('GET', '/api/doc?p=d/selbst.a~0', undefined, C)).j.b.j).s1[1].einkommen === 3100, 'Daten der gesperrten Liste sind unverändert');

  /* Live-Änderungen: gesperrte Listen erreichen den Browser nicht; Rechteänderung löst Neuladen aus */
  const s = strom(Mo); await warte(400);
  await req('PUT', '/api/doc?p=d/selbst.a~0', { b: dok('selbst', [{ id: 's1', name: 'Bewerberin' }, { id: 's2', name: 'Zweite Bewerberin' }]) }, C);
  await req('PUT', '/api/doc?p=d/objekte.a~0', { b: dok('objekte', [{ id: 'o1', name: 'Haus A' }, { id: 'o3', name: 'Haus C' }]) }, C);
  await warte(400);
  ok(/Haus C/.test(s.text) && !/Zweite Bewerberin/.test(s.text), 'Live-Strom: erlaubte Änderung kommt an, Bewerberdaten nicht');
  ok(!/event: reset/.test(s.text), 'Ohne Rechteänderung kein Neuladen');
  await req('PUT', '/api/doc?p=' + encodeURIComponent('c/ma.a~0'), { b: maDoc({ Tickets: true, Objekte: true, Vermarktung: true }) }, C);
  await warte(400);
  ok(/event: reset/.test(s.text), 'Recht Vermarktung erteilt: der Browser lädt neu');
  m = await liste(Mo);
  ok(m.ids.includes('selbst.a~0') && !m.vb.includes('selbst') && m.vb.includes('bonus'), 'Nach dem Erteilen sieht Mona die Bewerberdaten', m);
  const vorher = s.text.length;
  await req('PUT', '/api/doc?p=d/selbst.a~0', { b: dok('selbst', [{ id: 's3', name: 'Dritte Bewerberin' }]) }, C);
  await warte(400);
  ok(/Dritte Bewerberin/.test(s.text.slice(vorher)), 'Live-Strom liefert die Liste jetzt mit');
  s.ende();

  /* Konto ohne verknüpften Mitarbeiter: gesperrte Listen bleiben gesperrt; Rolle „lesen“ ebenso */
  const pwL = anlegen('lars', 'Lars', 'lesen');
  await warte(300);
  /* das Anlegen über die Kommandozeile ändert users.json, der laufende Server kennt das Konto erst nach dem Neustart */
  SRV.kill(); await warte(500);
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const La = await login('lars', pwL), l = await liste(La);
  ok(!l.ids.includes('selbst.a~0') && l.vb.includes('selbst'), 'Konto ohne Mitarbeiter-Eintrag sieht keine Bewerberdaten', l);
  const m2 = await liste(await login('mona', pwM));
  ok(m2.ids.includes('selbst.a~0'), 'Rechte gelten nach einem Neustart weiter (aus den gespeicherten Dokumenten)');

  /* Rechnungsnummern: fortlaufend je Reihe und Jahr, nie doppelt, nie unter der bekannten Nummer, nur für Schreibende, über den Neustart hinweg */
  const C2 = await login('chef', pwC), nr = async (c, body) => req('POST', '/api/nummer', body, c);
  let r = await nr(C2, { reihe: 'RE', jahr: '2026', min: 0 });
  ok(r.st === 200 && r.j.nr === 1 && r.j.text === 'RE-2026-0001', 'Erste Rechnungsnummer eines Jahres', r.j);
  r = await nr(C2, { reihe: 'RE', jahr: '2026', min: 0 });
  ok(r.st === 200 && r.j.text === 'RE-2026-0002', 'Zweite Nummer folgt', r.j);
  r = await nr(C2, { reihe: 'RE', jahr: '2026', min: 7 });
  ok(r.st === 200 && r.j.text === 'RE-2026-0008', 'Die App kennt schon Nummer 7 (aus der Zeit vor dem Server): der Server springt auf 8', r.j);
  const par = await Promise.all([1, 2, 3, 4, 5].map(() => nr(C2, { reihe: 'RE', jahr: '2026', min: 0 })));
  const nums = par.map(x => x.j && x.j.nr).sort((a, b) => a - b);
  ok(nums.join() === '9,10,11,12,13', 'Fünf gleichzeitige Anfragen bekommen fünf verschiedene Nummern', nums);
  r = await nr(C2, { reihe: 'RE', jahr: '2027' });
  ok(r.st === 200 && r.j.text === 'RE-2027-0001', 'Jedes Jahr zählt für sich', r.j);
  r = await nr(La, { reihe: 'RE', jahr: '2026' });
  ok(r.st === 403, 'Rolle „lesen“ bekommt keine Nummer', r.st);
  r = await nr(C2, { reihe: 're-1', jahr: '26' });
  ok(r.st === 400, 'Ungültige Reihe oder Jahr werden abgewiesen', r.st);
  SRV.kill(); await warte(500);
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { await warte(150); try { const x = await req('GET', '/login'); if (x.st === 200) break; } catch (e) { /* startet noch */ } }
  r = await nr(await login('chef', pwC), { reihe: 'RE', jahr: '2026', min: 0 });
  ok(r.st === 200 && r.j.text === 'RE-2026-0014', 'Der Zähler überlebt den Neustart', r.j);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
