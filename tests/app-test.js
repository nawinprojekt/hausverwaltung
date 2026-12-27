'use strict';
/* Tests für die Fachlogik der App (index.html) ohne Browser.
   Lädt das Hauptskript in einer Sandbox (lokaler Modus, Daten aus einem festen Testbestand) und prüft
   Nebenkostenabrechnung, Mahnwesen, Fristen-Automatik, Bankzuordnung, Zählerstände, Abstimmungen, Änderungsprotokoll u. a.
   Aufruf:   node tests/app-test.js            (oder mit der VS-Code-Laufzeit, siehe server/LIESMICH.md)
   Ergebnis: Konsole und tests/app-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const Core = require('../server/core.js');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); } };
const done = () => { const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'app-test.txt'), s); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const code = Core.appScript(html);
if (!code) { console.log('Hauptskript nicht gefunden'); process.exit(1); }

/* ---- Datumshilfen ---- */
const d0 = new Date(); const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); /* Ortsdatum wie td() in der App, sonst kippt der Test zwischen 0 und 1 Uhr */
const today = iso(d0), plus = n => { const d = new Date(d0); d.setDate(d.getDate() + n); return iso(d); };
const Y = +today.slice(0, 4);

/* ---- Testbestand ---- */
const D = {
  seed1: 1, seedV: 1, me: 'Admin', admin: 'Admin',
  firma: { name: 'Test-Verwaltung GmbH', mail: 'post@test.invalid' },
  cfg: { mahnAuto: true, mahnKarenz: 7, mahnMin: 20, idxMin: 3 },
  objekte: [
    { id: 'o1', name: 'Haus A', art: 'MV', eig: 'Erwin Eigner', saldo: -2000, liqMin: 0, heizart: 'Gas-Konstanttemperatur', heizjahr: 1990, msqm: 12, jahr: Y, aufzugP: plus(-720), oeltankP: '-' },
    { id: 'o2', name: 'WEG B', art: 'WEG', eig: 'WEG B', jahr: Y, verwalter: 'Test-Verwaltung GmbH', verwalterVon: '2020-01-01', verwalterBis: plus(90), umwVerkauf: plus(-365), sperrjahre: '3' }
  ],
  etv: [{ id: 'et1', obj: 'WEG B', datum: plus(40), typ: 'ordentlich', ort: 'Gemeindesaal', form: 'Präsenz', st: 'geplant' }],
  einheiten: [
    { id: 'e1', obj: 'Haus A', einh: 'W1', flaeche: 60, mea: 500, pers: 2 }, { id: 'e2', obj: 'Haus A', einh: 'W2', flaeche: 40, mea: 500, pers: 1 },
    { id: 'e3', obj: 'WEG B', einh: 'E1', flaeche: 80, mea: 600 }, { id: 'e4', obj: 'WEG B', einh: 'E2', flaeche: 50, mea: 400 }
  ],
  mv: [
    { id: 'm1', obj: 'Haus A', einh: 'W1', mieter: 'Max Muster', beginn: '2020-01-01', miete: 600, nk: 150, kaution: 1800 },
    { id: 'm2', obj: 'Haus A', einh: 'W2', mieter: 'Erika Beispiel', beginn: '2024-06-01', miete: 500, nk: 100, ende: plus(60) },
    { id: 'm3', obj: 'WEG B', einh: 'E2', mieter: 'Alt Mieter', beginn: '2015-01-01', miete: 400, nk: 80, kaution: 900, ende: plus(-80) }
  ],
  zugaenge: [
    { id: 'z1', name: 'Anna Eigner', rolle: 'Eigentümer', obj: 'WEG B', einh: 'E1', mail: 'anna@test.invalid' },
    { id: 'z2', name: 'Bernd Besitzer', rolle: 'Eigentümer', obj: 'WEG B', einh: 'E2' },
    { id: 'z3', name: 'Max Muster', rolle: 'Mieter', obj: 'Haus A', einh: 'W1', mail: 'max@test.invalid' }
  ],
  konten: [{ id: 'k1', nr: '4100', bez: 'Wasser', vs: 'Wohnfläche' }, { id: 'k2', nr: '4200', bez: 'Versicherung', vs: 'Einheiten (gleich)' }],
  buchungen: [
    { id: 'bu1', obj: 'Haus A', text: 'Stadtwerke Wasser', datum: Y + '-03-01', konto: '4100 Wasser', betrag: -1000 },
    { id: 'bu2', obj: 'Haus A', text: 'Gebäudeversicherung', datum: Y + '-02-01', konto: '4200 Versicherung', betrag: -500 }
  ],
  soll: [{ id: 's1', obj: 'Haus A', einh: 'W1', name: 'Max Muster', art: 'Miete', monat: plus(-65).slice(0, 7), betrag: 750, faellig: plus(-65) }],
  bank: [{ id: 'b1', obj: 'Haus A', datum: plus(-60), betrag: 750, name: 'Max Muster', vz: 'Miete W1', iban: 'DE44500105175407324931' }],
  pflichten: [{ id: 'p1', obj: 'Haus A', art: 'Rauchwarnmelder prüfen', intM: 12, letzt: plus(-400) }],
  rechtsfaelle: [{ id: 'r1', obj: 'Haus A', gegner: 'Firma Pfusch', art: 'Handwerker / Werkvertrag', frist: plus(10), fristWas: 'Klageerwiderung', st: 'offen' }],
  antraege: [{ id: 'a1', obj: 'Haus A', einh: 'W1', name: 'Max Muster', art: 'Ladestation für E-Fahrzeug', datum: plus(-30), st: 'eingegangen' }],
  bauteile: [{ id: 'bt1', obj: 'Haus A', bauteil: 'Heizung', baujahr: 1990, dauer: 25, kosten: 30000 }],
  zaehler: [
    { id: 'za1', obj: 'Haus A', einh: 'W1', nr: 'W-001', art: 'Wasser kalt', stand: '100', datum: Y - 1 + '-01-01' },
    { id: 'za2', obj: 'Haus A', einh: 'W1', nr: 'W-001', art: 'Wasser kalt', stand: '112', datum: Y + '-01-01' }
  ],
  abstimm: [{ id: 'ab1', obj: 'WEG B', titel: 'Fahrradständer anschaffen', text: 'Die Gemeinschaft beschließt …', art: 'Umlaufbeschluss', von: today, bis: plus(21), st: 'offen', stimmen: {} }],
  rechnungen: [{ id: 'rg1', obj: 'Haus A', lief: 'Dachdecker Meier', nr: '2026-117', datum: plus(-7), betrag: 1234.56, status: 'Offen', skb: plus(2), skp: 3 }],
  wartungsvertraege: [{ id: 'wv1', obj: 'Haus A', firma: 'Aufzug AG', leistung: 'Aufzugswartung', ende: plus(50), kfrist: 3, kosten: 1200 }]
};

/* ---- Sandbox wie im Server-Betrieb, aber ohne Datenbank (lokaler Modus) ---- */
const stub = Core.makeStub(), doc = Core.makeDocument(stub), ls = Core.memStorage();
ls.setItem('hv2', JSON.stringify(D));
const timers = new Set();
const T = {
  setTimeout: (f, ms, ...a) => { const h = setTimeout(() => { timers.delete(h); try { typeof f === 'function' && f(...a); } catch (e) { OUT.push('Hinweis Ablauf: ' + e.message); } }, Math.max(0, +ms || 0)); timers.add(h); return h; },
  clearTimeout: h => { clearTimeout(h); timers.delete(h); }, setInterval: () => 0, clearInterval: () => {}
};
const errors = [];
const sb = Object.assign({
  document: doc, localStorage: ls, sessionStorage: Core.memStorage(),
  navigator: { userAgent: 'Test', language: 'de-DE', onLine: true, clipboard: { writeText: async () => {} } },
  location: { href: 'http://localhost/', origin: 'http://localhost', host: 'localhost', hostname: 'localhost', protocol: 'http:', pathname: '/', search: '', hash: '', reload() {}, assign() {}, replace() {} },
  history: { pushState() {}, replaceState() {}, back() {} }, requestAnimationFrame: f => T.setTimeout(() => f(Date.now()), 16), cancelAnimationFrame: h => T.clearTimeout(h),
  addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }),
  getComputedStyle: () => ({ getPropertyValue: () => '' }), alert() {}, confirm: () => false, prompt: () => null, open: () => null, print() {}, scrollTo() {}, focus() {},
  Image: function () { return stub; }, FileReader: function () { return stub; }, MutationObserver: function () { return { observe() {}, disconnect() {} }; },
  ResizeObserver: function () { return { observe() {}, disconnect() {} }; }, IntersectionObserver: function () { return { observe() {}, disconnect() {} }; },
  Notification: undefined, indexedDB: undefined, EventSource: undefined, DOMParser: Core.MiniDOMParser,
  console: { log() {}, info() {}, debug() {}, warn: m => OUT.push('Hinweis: ' + m), error: m => errors.push(String(m && m.message || m)) },
  innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1,
  URL, URLSearchParams, TextEncoder, TextDecoder, Blob, atob, btoa, crypto: globalThis.crypto, structuredClone, queueMicrotask, performance, AbortController, fetch: undefined
}, T);
sb.window = sb; sb.self = sb; sb.top = sb; sb.parent = sb; sb.globalThis = sb;
const ctx = vm.createContext(sb, { name: 'Hausverwaltung (Test)' });
const api = vm.runInContext(code + '\n;({ev:s=>eval(s)})', ctx, { filename: 'index.html' });
const ev = s => api.ev(s);
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await wait(300);
  ok(ev('PL.mode') === 'lokal', 'App startet im lokalen Modus', ev('PL.mode'));
  ok(ev('L("objekte").length') === 2 && ev('L("zugaenge").length') === 3, 'Testbestand geladen, kein Beispieldatensatz dazugekommen', [ev('L("objekte").length'), ev('L("zugaenge").length')]);

  /* 1. Nebenkostenabrechnung: Wasser nach Wohnfläche (60/40), Versicherung je Einheit gleich */
  const nk = ev(`nkBerechnung('Haus A',${Y})`);
  ok(nk && nk.rows && nk.rows.length === 2, 'Nebenkosten: zwei Mieter abgerechnet', nk && nk.rows && nk.rows.length);
  const w1 = nk.rows.find(r => r.einh === 'W1'), w2 = nk.rows.find(r => r.einh === 'W2');
  ok(w1 && Math.abs(w1.kosten - 900) < 0.01 && w2 && Math.abs(w2.kosten - 600) < 0.01 && w1.anteil === 60, 'Nebenkosten: Verteilung nach Wohnfläche 60/40 (900 / 600)', [w1 && w1.kosten, w2 && w2.kosten]);
  ok(Math.abs(nk.gesamt - 1500) < 0.01 && Math.abs(w1.vz - 150) < 0.01 && Math.abs(w2.vz - 1200) < 0.01, 'Nebenkosten: Gesamtkosten 1500; Vorauszahlung je gestelltem Monat (W1 ein Monat), sonst 12 × Vorauszahlung', [nk.gesamt, w1.vz, w2.vz]);

  /* 2. Mahnwesen: ein Zahler 65 Tage im Rückstand */
  const mg = ev('mahnG()');
  ok(mg.length === 1 && mg[0].sum === 750 && mg[0].vs === 3, 'Mahnwesen: Rückstand erkannt, Stufe „letzte Mahnung“ fällig', mg[0]);

  /* 3. Fristen-Automatik: ein Lauf legt die Tickets der neuen Bausteine an */
  const n = ev('fa()');
  ok(n > 0, 'fa() legt Tickets an', n);
  const auto = ev('L("tickets").filter(t=>t.auto).map(t=>t.auto)');
  const has = p => auto.some(k => k.startsWith(p));
  ok(has('pf|p1|'), 'A3 Prüfserie: Rauchwarnmelder überfällig → Ticket', auto);
  ok(has('rf|r1|'), 'B6 Rechtsfall: Frist in 10 Tagen → Ticket');
  ok(has('an|a1'), 'B10 Antrag: 30 Tage unbeantwortet → Ticket');
  ok(has('liq|Haus A|'), 'B2 Liquidität: Konto unter Mindestbestand → Ticket');
  ok(has('geg|Haus A|'), 'B3 GEG: Konstanttemperatur-Kessel von 1990 → Austauschpflicht-Ticket');
  ok(has('mhr|m1|'), 'A4 Erhöhungs-Radar: Miete seit 2020 unverändert, Vergleichsmiete höher → Ticket');
  ok(has('rgs|rg1|'), 'A10 Skonto läuft in 2 Tagen ab → Ticket');
  ok(ev('L("ketten").some(c=>c.typ=="kuendigung"&&c.mv=="m2"&&c.auto)'), 'B8 Mietende eingetragen → Kette „Kündigung“ automatisch gestartet');
  ok(ev('L("mv").find(m=>m.id=="m2").kuend') === today, 'B8 Kette setzt Eingangsdatum auf heute');
  ok(ev('ktRun("mahnung").length') === 1 && ev('ktRun("mahnung")[0].auto') === 1, 'A2 Mahnlauf von selbst gestartet (Karenz 7 Tage überschritten)', ev('ktRun("mahnung")'));
  ok(ev('L("doks").some(d=>d.st=="entwurf"&&/Zahlungserinnerung|Mahnung/i.test(d.titel+" "+d.art))'), 'A2 Mahnschreiben liegt als Entwurf (Freigabe beim Menschen)', ev('L("doks").map(d=>d.titel+"|"+d.st)'));
  const n2 = ev('fa()');
  ok(ev('L("tickets").filter(t=>t.auto).length') === auto.length, 'Zweiter Lauf legt keine doppelten Tickets an', n2);

  /* 4. Prüfserie rollt weiter, wenn das Ticket erledigt ist */
  const pfT = ev('L("tickets").find(t=>t.auto&&t.auto.startsWith("pf|p1|"))');
  ev(`tkDone('${pfT.id}')`); ev('fa()');
  ok(ev('L("pflichten")[0].letzt') === today, 'A3 Erledigtes Prüf-Ticket setzt „zuletzt“ auf heute', ev('L("pflichten")[0]'));
  ok(ev('L("tickets").filter(t=>t.auto&&t.auto.startsWith("pf|p1|")&&t.st!="Erledigt").length') === 0, 'A3 Nächste Runde erst in 12 Monaten');

  /* 5. Lernende Bankzuordnung */
  ev("xbind('b1','s1')");
  ok(ev('L("bankregeln").length') === 1 && ev('L("bankregeln")[0].zu') === 'Max Muster', 'A1 Zuordnung von Hand → Regel gelernt (IBAN + Name)', ev('L("bankregeln")'));
  ev(`L('soll').push({id:'s2',obj:'Haus A',einh:'W1',name:'Max Muster',art:'Miete',monat:'${plus(-5).slice(0, 7)}',betrag:750,faellig:'${plus(-5)}'});L('bank').push({id:'b2',obj:'Haus A',datum:'${plus(-3)}',betrag:750,name:'MAX MUSTER',vz:'Miete',iban:'DE44 5001 0517 5407 3249 31'})`);
  const ap = ev('brApply()');
  const b2 = ev('L("bank").find(b=>b.id=="b2")');
  ok(ap === 1 && b2.al && b2.al.length === 1 && b2.al[0].s === 's2' && b2.al[0].b === 750, 'A1 Nächster Eingang derselben IBAN wird von selbst zugeordnet', b2);
  ok(ev('L("bank").find(b=>b.id=="b1").al[0].s') === 's1' && ev('L("soll").find(s=>s.id=="s2").bez') === plus(-3), 'A1 Bestehende Zuordnung bleibt, Soll gilt als bezahlt', ev('L("soll")'));
  ok(ev('brApply()') === 0, 'A1 Zweiter Lauf ordnet nichts doppelt zu');
  ev(`L('soll').push({id:'s3',obj:'Haus A',einh:'W1',name:'Max Muster',art:'Miete',monat:'${plus(25).slice(0, 7)}',betrag:760,faellig:'${plus(25)}'});L('bank').push({id:'b3',obj:'Haus A',datum:'${plus(-1)}',betrag:700,name:'Max Muster',vz:'Miete',iban:'DE44500105175407324931'})`);
  ok(ev('brApply()') === 0 && ev('L("bank").find(b=>b.id=="b3").vp[0].s') === 's3', 'A1 Abweichender Betrag wird nur vorgeschlagen, nicht zugeordnet', ev('L("bank").find(b=>b.id=="b3")'));

  /* 6. Zählerstände aus dem Portal mit Plausibilität */
  const zN = ev('L("zaehler").length'), tN = ev('L("tickets").length');
  ev("zpIn({id:'i1',zid:'z3',nr:'W-001',stand:'118'})");
  ok(ev('L("zaehler").length') === zN + 1 && ev('L("tickets").length') === tN, 'A5 Plausibler Stand wird übernommen');
  ev("zpIn({id:'i2',zid:'z3',nr:'W-001',stand:'50'})");
  ok(ev('L("tickets").length') === tN + 1 && /niedriger/.test(ev('L("tickets").slice(-1)[0].titel')), 'A5 Niedrigerer Stand → Prüf-Ticket', ev('L("tickets").slice(-1)[0].titel'));
  ev("zpIn({id:'i3',zid:'z3',nr:'XX-9',stand:'5'})");
  ok(/unbekannt/.test(ev('L("tickets").slice(-1)[0].titel')), 'A5 Unbekannter Zähler → Prüf-Ticket');
  ev("zpIn({id:'i4',zid:'z3',nr:'W-001',stand:'900'})");
  ok(/dreimal/.test(ev('L("tickets").slice(-1)[0].titel')), 'A5 Verbrauchssprung → Prüf-Ticket');
  ok(ev('L("posteingang").filter(e=>e.quelle=="portal").length') === 4, 'A5 Jede Meldung steht im Posteingang');

  /* 7. Abstimmung: Umlaufbeschluss braucht alle Stimmen */
  ev("abStimme({id:'v1',aid:'ab1',zid:'z1',v:'ja'})");
  let erg = ev('abErg(L("abstimm")[0])');
  ok(erg.ja === 1 && !erg.ok && /offen/.test(erg.erg), 'B4 Eine von zwei Stimmen → noch offen', erg);
  ev("abStimme({id:'v2',aid:'ab1',zid:'z2',v:'ja'})");
  erg = ev('abErg(L("abstimm")[0])');
  ok(erg.ja === 2 && erg.ok && erg.mja === 1000, 'B4 Alle stimmen zu → angenommen, MEA 1000', erg);
  ev("abStimme({id:'v3',aid:'ab1',zid:'z3',v:'ja'})");
  ok(ev('abErg(L("abstimm")[0]).ja') === 2, 'B4 Mieter kann nicht mitstimmen');

  /* 8. Änderungsprotokoll und Papierkorb */
  ev("upd('objekte','o1','eig','Erwin Neu')");
  const ch = ev('L("chlog").filter(c=>c.k=="objekte"&&c.a=="geändert")');
  ok(ch.length >= 1 && ch[ch.length - 1].f.some(f => /eig: Erwin Eigner → Erwin Neu/.test(f)), 'B1 Änderung protokolliert mit altem und neuem Wert', ch.slice(-1));
  ev("del('rechtsfaelle','r1')");
  const tr = ev('L("trash").find(t=>t.k=="rechtsfaelle")');
  ok(tr && tr.rec.id === 'r1', 'B1 Gelöschter Datensatz liegt im Papierkorb', tr);
  ev(`chRestore('${tr.id}')`);
  ok(ev('L("rechtsfaelle").some(r=>r.id=="r1")') && ev('L("trash").length') === 0, 'B1 Wiederherstellen aus dem Papierkorb');

  /* 9. Fachrechner */
  const bt = ev("btPlan('Haus A')");
  ok(bt.sum === 30000 && bt.mon === 250 && bt.je === 125, 'B5 Instandhaltungsplan: 30.000 € → 250 €/Monat, 125 € je Einheit', bt);
  const lq = ev("liqCalc(obG('Haus A'))");
  ok(lq.rows.length === 12 && lq.rows[0].ein === 1350 && lq.rows[0].saldo < 0, 'B2 Liquidität: 12 Monate, Einnahmen aus beiden Mietverträgen', lq.rows[0]);
  ok(lq.rows[11].ein === 750, 'B2 Nach dem Mietende zählt nur noch ein Vertrag', lq.rows[11]);
  const geg = ev("gegInfo(obG('Haus A'))");
  ok(geg.alter === Y - 1990 && geg.out.some(x => x.w && /Austauschpflicht/.test(x.t)), 'B3 GEG-Hinweise: Austauschpflicht erkannt', geg.out.map(x => x.t.slice(0, 40)));
  const fr = ev('frL()');
  ok(fr.some(f => /Mietende/.test(f.art) && f.obj === 'Haus A') && fr.some(f => /Wartung/.test(f.art)), 'A13 Fristenliste enthält Mietende und Wartungsvertrag', fr.map(f => f.art));
  const mr = ev('mhRadarL()'), mr1 = mr.find(x => x.m.id === 'm1'), mr2 = mr.find(x => x.m.id === 'm2');
  ok(mr1 && mr1.ok && mr1.vgl === 720 && mr1.ziel === 720 && mr1.plus === 120 && mr1.max === 720, 'A4 Erhöhungs-Radar: Vergleichsmiete 720 € = Kappungsgrenze (20 % auf 600 €), Plus 120 €', mr1 && { ok: mr1.ok, plus: mr1.plus, ziel: mr1.ziel, max: mr1.max, vgl: mr1.vgl, kapp: mr1.kapp });
  ok(mr2 && !mr2.ok && mr2.plus < 0, 'A4 Erhöhungs-Radar: Miete über der Vergleichsmiete → kein Vorschlag', mr2 && { plus: mr2.plus, vgl: mr2.vgl });

  /* 10. Bedienung */
  const gs = ev("gsHits('muster')");
  ok(gs.some(h => h.typ === 'Mietvertrag') && gs.some(h => h.typ === 'Mieter'), 'C3 Suche findet Mieter und Mietvertrag', gs.map(h => h.typ));
  ok(ev("gsHits('liquid')").some(h => h.typ === 'Seite'), 'C3 Suche findet Seitennamen');
  const ck = ev('cockpit()');
  const ckT = ck.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  ok(/1 Rechnungen offen/.test(ckT) && /1 Skonto läuft ab/.test(ckT) && /1 Mahnläufe laufen/.test(ckT) && /1 Fristen in 30 Tagen/.test(ckT) && /1 Zahlungseingänge unzugeordnet/.test(ckT) && /1 Abstimmungen offen/.test(ckT), 'C4 Cockpit: Rechnung, Skonto, Mahnlauf, Frist, offener Zahlungseingang, Abstimmung', ckT);
  ok(!/Zahler im Rückstand/.test(ckT), 'C4 Cockpit: kein Rückstand mehr, nachdem die Zahlungen zugeordnet sind');
  ev("L('ma').push({id:'ma1',name:'Hans Hausmeister',r:{}});maTpl('ma1','Hausmeister')");
  ok(ev('Object.keys(L("ma").find(m=>m.id=="ma1").r).sort().join()') === 'Büro,Objekte,Tickets,Wissen', 'C6 Rollenvorlage Hausmeister setzt die heutigen Bereichsnamen');
  ok(ev('typeof IMT.einheiten=="object"&&typeof IMT.zugaenge=="object"'), 'C7 Importziele Einheiten und Zugänge vorhanden');
  ok(ev("conv({k:'rolle'},'Eigentuemer')") === 'Eigentümer' && ev("conv({k:'rolle'},'Mieter')") === 'Mieter', 'C7 Rolle wird beim Import erkannt');

  /* 11. Antwortschreiben und Vorgangsketten */
  const dk0 = ev('L("doks").length');
  ev("anBrief('a1')");
  const brief = ev('L("doks").slice(-1)[0]');
  ok(ev('L("doks").length') === dk0 + 1 && /§ 554 BGB/.test(brief.text) && brief.st === 'entwurf', 'B10 Antwortschreiben Ladestation nennt § 554 BGB, bleibt Entwurf', brief.text.slice(0, 120));
  ev("ewStart('WEG B','E1','Clara Käufer','" + plus(30) + "')");
  ok(ev('L("ketten").some(c=>c.typ=="ewechsel"&&c.steps.length===7)'), 'B9 Eigentümerwechsel-Kette mit sieben Schritten');
  ok(ev('L("tickets").some(t=>t.kette&&/Eigentümerwechsel/.test(t.titel))'), 'B9 Kette hat ihr Ticket');

  /* 12. Rechtliche Fristen (Block RECHT) – die Tickets entstanden schon im fa()-Lauf von Schritt 3 */
  ok(has('pr|o1|aufzugP|'), 'R7 Prüfserie Aufzug: Termin in 10 Tagen → Ticket');
  ok(!auto.some(k => k.startsWith('pr|o1|oeltankP')), 'R7 „entfällt“ (Öltank) erzeugt kein Ticket');
  const pd = ev('pruefDashboard()');
  ok(/Ausgeblendet/.test(pd) && /Heizöltank/.test(pd) && /Blitzschutzanlage/.test(pd) && /Feuerstättenschau/.test(pd), 'R7 Prüffristen-Übersicht zeigt neue Reihen und die ausgeblendete');
  ok(has('kautF|m3'), 'R4 Kaution: Rückgabe vor 80 Tagen, keine Kette → Abrechnungsticket');
  ok(has('vwB|o2|') && has('vwL|o2|'), 'R6 Verwalterbestellung: Ende in 90 Tagen → Ticket; Dauer über 5 Jahre → Hinweis-Ticket');
  ok(ev('L("tops").some(x=>/Bestellung des Verwalters/.test(x.text)&&x.inv)'), 'R6 Tagesordnungspunkt für die nächste ETV angelegt', ev('L("tops")'));
  ok(has('ja28|o2|') && has('z26a|'), 'R6 Jahresabrechnung/Vermögensbericht (§ 28) und Zertifikat (§ 26a) → Tickets');
  ok(/über dem gesetzlichen Höchstmaß/.test(ev('verwalterView()')), 'R6 Verwalter-Ansicht warnt vor zu langer Bestellung');
  ok(ev('eichSync()') === 1 && ev('L("zeich")[0].art') === 'Kaltwasser' && ev('L("zeich")[0].nr') === 'W-001', 'R1 Eichliste aus der Zählerliste: ein Zähler, Art erkannt', ev('L("zeich")'));
  ev(`L('zeich')[0].einbau=${Y - 7}`);
  ok(ev('eichAblauf(L("zeich")[0])') === (Y - 1) + '-12-31', 'R1 Kaltwasser 6 Jahre → Ablauf 31.12. des sechsten Jahres');
  ev('fa()');
  ok(ev('L("tickets").some(t=>t.auto&&t.auto.startsWith("eich|")&&/abgelaufen/.test(t.titel))'), 'R1 Abgelaufene Eichung → Ticket');
  ok(/Eichfristen/.test(ev('eichView()')), 'R1 Ansicht Eichfristen rendert');
  const sp = ev('sperrInfo(L("mv").find(m=>m.id=="m3"))');
  ok(sp && sp.aktiv && sp.jahre === 3, 'R2 Sperrfrist § 577a: Mieter wohnte vor dem Verkauf → aktiv, 3 Jahre', sp);
  ev("L('mv').push({id:'m4',obj:'WEG B',einh:'E1',mieter:'Dauer Mieter',beginn:'2016-01-01',miete:500})");
  ok(/577a/.test(ev('eigenbedarfView()')) && /Dauer Mieter/.test(ev('eigenbedarfView()')), 'R2 Eigenbedarf-Ansicht zeigt den geschützten Mieter mit Sperrfrist');
  ok(ev("eigenbedarfKuend('m4')") === 'gesperrt' && ev('ktRun("vkuend").length') === 0, 'R2 Kündigungsentwurf wird während der Sperrfrist verweigert');
  const dkN = ev('L("doks").length');
  ev(`vkStart('m1','Tochter Tina (Tochter des Eigentümers)','Einzug nach dem Studium','${today}')`);
  const vk = ev('ktRun("vkuend")[0]');
  ok(vk && vk.steps.length === 7 && vk.frist === 6 && vk.ende > today && /-(28|29|30|31)$/.test(vk.ende), 'R3 Vermieterkündigung: Mietdauer ~7 Jahre → 6 Monate, Mietende am Monatsletzten', vk && { frist: vk.frist, ende: vk.ende, steps: vk.steps.length });
  ok(ev('L("mv").find(m=>m.id=="m1").ende') === vk.ende && ev('L("mv").find(m=>m.id=="m1").kuendArt') === 'Eigenbedarf', 'R3 Mietende und Kündigungsart im Vertrag eingetragen');
  const vkDok = ev('L("doks").slice(-1)[0]');
  ok(ev('L("doks").length') === dkN + 1 && /§ 574 BGB/.test(vkDok.text) && /§ 568 Abs. 2/.test(vkDok.text) && vkDok.st === 'entwurf', 'R3 Schreiben mit Widerspruchshinweis als Entwurf (Freigabe beim Menschen)', vkDok.text.slice(0, 80));
  ok(vk.steps.find(s => s.k === 'wid').due === ev(`dAddM('${vk.ende}',-2)`), 'R3 Widerspruchsfrist zwei Monate vor Mietende (§ 574b BGB)');
  ok(ev('eichSync()') === 0, 'R1 Zweiter Abgleich legt nichts doppelt an');
  const mdB = ev("dAddM(td(),4)");
  const md = ev(`modStart('Haus A','W1','Fassadendämmung und neue Fenster','${mdB}',6,50000)`);
  ok(md && md.steps.length === 6 && md.zug === ev(`dAddM('${mdB}',-3)`), 'R5 Modernisierung: Ankündigung drei Monate vor Beginn', md && { zug: md.zug, beginn: md.beginn });
  ok(md.haerte === ev(`ymL(ymA('${md.zug.slice(0, 7)}',1))`), 'R5 Härteeinwand bis Ende des Monats nach Zugang (§ 555d Abs. 3)');
  const mdDok = ev(`dkG(ktRun('modern')[0].steps[0].dok)`);
  ok(mdDok && /§ 555c BGB/.test(mdDok.text) && /§ 555e BGB/.test(mdDok.text) && /8 %/.test(mdDok.text), 'R5 Ankündigungsschreiben entsteht von selbst mit Härte- und Kündigungshinweis', mdDok && mdDok.text.slice(0, 80));
  ok(ev(`modStart('Haus A','','Dach','${plus(10)}',2,1000)`) === undefined && ev('ktRun("modern").length') === 1, 'R5 Beginn in 10 Tagen wird abgelehnt (Frist § 555c)');
  ok(ev('rcfg("eichKalt")') === 6 && (ev("cfgSet('r_eichKalt','8')"), ev('rcfg("eichKalt")') === 8), 'R9 Fristen sind unter Einstellungen anpassbar');
  ok(/Gesetzliche Fristen/.test(ev('settings()')), 'R9 Einstellungen zeigen die Karte');

  /* 13. Bausteine Dezember 2026: DATEV-Kopfzeile, Objektübernahme, Jahresplaner */
  const dvH = ev(`dvHead(dvCfg(),'${Y}','','20261207120000000')`);
  ok(dvH.length === 31 && dvH[0] === '"EXTF"' && dvH[1] === 700 && dvH[2] === 21 && dvH[4] === 13 && dvH[12] === Y + '0101' && dvH[14] === Y + '0101' && dvH[15] === Y + '1231' && dvH[26] === '"04"' && dvH[20] === 0, 'X1 DATEV-Kopfzeile: 31 Felder, EXTF 700, Kategorie 21, Wirtschaftsjahr, SKR 04, Festschreibung 0', dvH);
  ok(ev('dvCheck(dvCfg()).length') === 2, 'X1 Ohne Berater- und Mandantennummer zwei Beanstandungen');
  ev("cfgSet('dvB','12345');cfgSet('dvM','678');cfgSet('dvSkr','03');cfgSet('dvFest','1')");
  const dvH2 = ev(`dvHead(dvCfg(),'${Y}','Haus A')`);
  ok(ev('dvCheck(dvCfg()).length') === 0 && dvH2[10] === '12345' && dvH2[11] === '678' && dvH2[26] === '"03"' && dvH2[20] === 1 && /Haus A/.test(dvH2[16]), 'X1 Nach dem Eintragen importierbar; Berater, Mandant, SKR 03 und Festschreibung in der Kopfzeile', dvH2);
  const dvR = ev(`dvRows('${Y}','')`);
  ok(dvR.length === 2 && dvR.every(r => r.sh === 'S'), 'X1 Zwei Ausgaben-Buchungen im Stapel, beide Soll', dvR);
  const dvLn = ev(`dvLine(dvRows('${Y}','')[0])`);
  ok(dvLn.length === 14 && /^\d+,\d\d$/.test(dvLn[0]) && dvLn[1] === '"S"' && /^\d{4}$/.test(dvLn[9]), 'X1 Buchungszeile: 14 Felder, Komma-Betrag, Belegdatum TTMM', dvLn);
  ok(/Kopfzeile des Buchungsstapels/.test(ev('datevExportView()')) && /Kopfzeile vollständig/.test(ev('datevExportView()')), 'X1 DATEV-Ansicht zeigt Kopfzeile und Prüfung');
  const ue = ev(`ueStart('WEG B','Alt-Verwaltung GmbH','${today}')`);
  ok(ue && ue.typ === 'uebernahme' && ue.weg === true && ue.steps.length === 13 && ue.steps.some(s => s.k === 'eig') && ue.steps.some(s => s.k === 'etv'), 'X2 Übernahme WEG: 13 Schritte mit Eigentümerliste und erster Versammlung', ue && ue.steps.map(s => s.k));
  const ueD = k => ev(`(c=>ktIsDone(c.steps.find(s=>s.k=='${k}'),c))(ktRun('uebernahme')[0])`);
  ok(ueD('vertrag') && ueD('stamm') && ueD('eig') && ueD('etv') && !ueD('zaehler') && !ueD('unterl'), 'X2 Schritte mit vorhandenen Daten (Bestellung, Einheiten, Eigentümer, ETV) gelten als erledigt, andere nicht');
  ok(ev(`ueStart('WEG B','','${today}')`) === undefined && ev('ktRun("uebernahme").length') === 1, 'X2 Zweite Übernahme desselben Objekts wird abgelehnt');
  ok(ev('L("tickets").some(t=>t.kette&&/^Objektübernahme WEG B: /.test(t.titel))'), 'X2 Ticket der Kette nennt das Objekt', ev('L("tickets").filter(t=>t.kette).map(t=>t.titel)'));
  const ueDok = ev("KT_DRAFT.uebernahme(ktRun('uebernahme')[0],{k:'info'})");
  ok(ueDok && /Hausgeld/.test(ueDok.text) && /Alt-Verwaltung GmbH/.test(ueDok.text) && /§ 24 WEG/.test(ueDok.text) && ueDok.st === 'entwurf', 'X2 Anschreiben an die Eigentümer entsteht als Entwurf mit Hausgeld-Konto und Vorverwalter', ueDok && ueDok.text.slice(0, 100));
  const ue2 = ev(`ueStart('Haus A','','${today}')`);
  ok(ue2 && ue2.weg === false && ue2.steps.some(s => s.k === 'mv') && ue2.steps.some(s => s.k === 'nk') && ev(`(c=>ktIsDone(c.steps.find(s=>s.k=='mv'),c)&&ktIsDone(c.steps.find(s=>s.k=='wart'),c)&&ktIsDone(c.steps.find(s=>s.k=='zaehler'),c))(ktRun('uebernahme').find(c=>c.obj=='Haus A'))`), 'X2 Übernahme Mietobjekt: Mietverträge, Wartungsvertrag und Zähler schon da → erledigt', ue2 && ue2.steps.map(s => s.k));
  ok(/Neues Objekt übernehmen/.test(ev('S.kt=null;uebernahmeView()')), 'X2 Ansicht Objektübernahme rendert (eigener Name seit 24.12.2026)');
  ev("L('uebergaben').push({id:'ue24',einh:'E1',obj:'Haus A',mieter:'Max Muster',typ:'Einzug',datum:'2026-12-01'})");
  const ueL = ev('S.kt=null;ueView()');
  ok(/xuc\('ue24'\)/.test(ueL) && /ugOpen\('ue24'\)/.test(ueL) && /Checkliste/.test(ueL) && !/Neues Objekt übernehmen/.test(ueL), 'Vermietung › Übergaben zeigt wieder die Übergabeliste mit Checkliste und Protokoll (Namenskollision mit der Objektübernahme behoben 24.12.2026)', ueL.slice(0, 200));
  ev("L('uebergaben').splice(L('uebergaben').findIndex(x=>x.id=='ue24'),1)");
  const jp = ev(`jpL('${Y}','')`);
  ok(jp.filter(e => e.art === 'Steuer').length === 4 && jp.some(e => e.art === 'Saison') && jp.some(e => /Weiterbildung/.test(e.text)), 'X3 Jahresplaner: vier Grundsteuer-Raten, Winterdienst, Weiterbildung', jp.filter(e => e.art === 'Steuer').length);
  ok(jp.some(e => e.art === 'Abrechnung' && e.obj === 'Haus A' && !e.done) && jp.some(e => e.art === 'WEG' && e.obj === 'WEG B' && /Jahresabrechnung/.test(e.text)), 'X3 Betriebskostenabrechnung (§ 556) fürs Mietobjekt, Jahresabrechnung (§ 28) für die WEG');
  const yPr = plus(10).slice(0, 4), jpPr = ev(`jpL('${yPr}','Haus A')`);
  ok(jpPr.some(e => e.art === 'Prüfung' && /Aufzugsprüfung \(/.test(e.text) && e.d === plus(10)) && jpPr.every(e => !e.obj || e.obj === 'Haus A'), 'X3 Prüfserie Aufzug am richtigen Tag; Objektfilter greift', jpPr.filter(e => e.art === 'Prüfung').map(e => e.d + ' ' + e.text));
  const yEt = plus(40).slice(0, 4), jpEt = ev(`jpL('${yEt}','WEG B')`);
  ok(jpEt.some(e => e.art === 'Versammlung' && e.d === plus(40) && !e.done) && jpEt.some(e => /Verwalterbestellung endet/.test(e.text) && e.d === plus(90)), 'X3 Geplante ETV und Ende der Verwalterbestellung im Planer', jpEt.map(e => e.d + ' ' + e.art));
  ok(jp.some(e => e.art === 'Vorgang' && /Objektübernahme/.test(e.text)), 'X3 Nächster Schritt laufender Vorgangsketten erscheint');
  const jpV = ev(`S.jpJ='${Y}';S.jpO='';jpView()`);
  ok(/Jahresplaner/.test(jpV) && /Dezember/.test(jpV) && /Januar/.test(jpV) && /Grundsteuer/.test(jpV), 'X3 Ansicht zeigt zwölf Monate mit Einträgen');
  ok(ev('typeof XV.JpV=="function"&&typeof XV.UeV=="function"&&GR["Fristen"].some(x=>x[1]=="JpV")&&GR["Büro"].some(x=>x[1]=="UeV")'), 'X Neue Seiten eingehängt (Jahresplaner unter Fristen, Übergaben unter Büro)');

  /* 14. Bausteine Dezember 2026 (II): Ratenzahlung, NK-Hochrechnung, Reaktionszeiten, Eigentümerbericht */
  const hasN = p => ev('L("tickets").some(t=>t.auto&&t.auto.startsWith(' + JSON.stringify(p) + '))');
  ev(`L('soll').push({id:'s9',obj:'Haus A',einh:'W2',name:'Erika Beispiel',art:'Miete',monat:'${plus(-40).slice(0, 7)}',betrag:600,faellig:'${plus(-40)}',stufe:0},{id:'s10',obj:'Haus A',einh:'W2',name:'Erika Beispiel',art:'Miete',monat:'${plus(-10).slice(0, 7)}',betrag:600,faellig:'${plus(-10)}',stufe:0});S.o=null;fa()`);
  ok(ev("ktRun('mahnung').some(c=>c.key=='Haus A|W2|Erika Beispiel')"), 'X4 Vorbereitung: Mahnlauf für Erika Beispiel läuft');
  const rz = ev(`rzStart('Haus A|W2|Erika Beispiel',3,'${plus(20)}')`);
  ok(rz && rz.st === 'läuft' && rz.summe === 1200 && rz.raten.length === 3 && rz.raten.every(x => x.betrag === 400) && rz.raten[0].due === plus(20), 'X4 Ratenzahlung: 1200 € in 3 × 400 €, erste Rate am Wunschtag', rz && rz.raten);
  ok(ev("!ktRun('mahnung').some(c=>c.key=='Haus A|W2|Erika Beispiel')&&L('ketten').some(c=>c.key=='Haus A|W2|Erika Beispiel'&&c.st=='abgeschlossen'&&/Ratenzahlung/.test(c.grund))"), 'X4 Laufender Mahnlauf endet mit Grund „Ratenzahlung vereinbart“');
  ok(ev("!mahnG().some(g=>g.l[0].name=='Erika Beispiel')"), 'X4 Posten der Vereinbarung erscheinen nicht mehr im Mahnwesen');
  const rzDok = ev("dkG(L('raten')[0].dok)");
  ok(rzDok && rzDok.art === 'Vertrag' && /#TABELLE/.test(rzDok.text) && /§ 543 Abs\. 2/.test(rzDok.text) && /3 Raten/.test(rzDok.text) && rzDok.st === 'entwurf', 'X4 Vereinbarung als Entwurf mit Ratenplan, Verfallsklausel und Kündigungsvorbehalt', rzDok && rzDok.text.slice(0, 80));
  ok(hasN('rz|' + rz.id) && ev(`rzStart('Haus A|W2|Erika Beispiel',3,'${plus(20)}')`) === undefined && ev("L('raten').length") === 1, 'X4 Ticket „unterschreiben lassen“, zweite Vereinbarung wird abgelehnt');
  ev("xsb('s9')");
  const rzP = ev("rzPlan(L('raten')[0])");
  ok(ev("rzPaid(L('raten')[0])") === 600 && rzP[0].ok && !rzP[1].ok && !rzP[1].faellig, 'X4 Zahlung auf einen alten Posten deckt die erste Rate, zweite offen aber nicht fällig', rzP);
  ev(`L('raten')[0].raten[1].due='${plus(-3)}'`);
  ok(ev('rzSync()') === 1 && hasN('rzf|' + rz.id + '|' + plus(-3)) && ev("L('raten')[0].st") === 'läuft', 'X4 Überfällige Rate: Erinnerungs-Ticket, Vereinbarung läuft weiter (Karenz 5 Tage)');
  ev(`L('raten')[0].raten[1].due='${plus(-9)}'`);
  ok(ev('rzSync()') === 1 && ev("L('raten')[0].st") === 'verfallen' && hasN('rzv|' + rz.id) && ev("mahnG().some(g=>g.l[0].name=='Erika Beispiel'&&g.sum==600)"), 'X4 Rate 9 Tage überfällig: Vereinbarung verfällt, Ticket, Restbetrag wieder im Mahnwesen');
  ok(/Ratenzahlung vereinbaren/.test(ev('rzView()')) && /verfallen/.test(ev('rzView()')) && /Raten<\/button>/.test(ev('mahnView()')), 'X4 Ansicht rendert; Mahnwesen bekommt den Knopf „Raten“');
  const nkh = ev(`nkHoch('Haus A','${Y}')`);
  ok(nkh.konten.length === 2 && nkh.ist === 1500 && nkh.m === +today.slice(5, 7) && Math.abs(nkh.prog - 1500 * 12 / nkh.m) < 0.02 && nkh.rows.length === 2 && nkh.rows.every(x => !x.warn), 'X5 Hochrechnung: Ist 1500 € aufs Jahr gestreckt, zwei Mieter, niemand über der 10-%-Grenze', { m: nkh.m, prog: nkh.prog, rows: nkh.rows.map(x => x.saldo) });
  ev("L('mv').find(m=>m.id=='m2').nk='10'");
  const nkh2 = ev(`nkHoch('Haus A','${Y}')`), er = nkh2.rows.find(x => x.mieter === 'Erika Beispiel');
  ok(er && er.warn && er.vz === 120 && er.saldo < -100 && er.vorschlag > 10, 'X5 Zu niedrige Vorauszahlung wird erkannt; Vorschlag = Kosten/12 + 10 %', er);
  if (+today.slice(5, 7) >= 9) ok(ev('nkhRun()') === 1 && hasN('nkh|o1|' + Y), 'X5 Ab September Ticket für das Objekt'); else ok(ev('nkhRun()') === 0, 'X5 Vor September kein Ticket');
  ok(ev(`nkhInfo('Haus A','${Y}')`) === 1 && ev("L('doks').some(d=>d.quelle=='NK-Hochrechnung'&&/§ 560 Abs\\. 4 BGB/.test(d.text)&&/Erika Beispiel/.test(d.text))") && ev(`nkhInfo('Haus A','${Y}')`) === 0, 'X5 Informationsschreiben als Entwurf, kein zweites für denselben Mieter');
  ev("L('mv').find(m=>m.id=='m2').nk='100'");
  ok(/Nebenkosten-Hochrechnung/.test(ev('nkhView()')) && /von 12 Monaten/.test(ev('nkhView()')), 'X5 Ansicht rendert');
  ev(`L('tickets').push({id:'tk9',titel:'Schadensmeldung: Wasserrohr tropft',typ:'Auftrag',obj:'Haus A',st:'Offen',wv:'${today}',am:'${plus(-5)}',zu:'Admin'},{id:'tk10',titel:'Frage zur Abrechnung',typ:'Vorgang',obj:'Haus A',kid:'z3',st:'Offen',wv:'${today}',am:'${plus(-1)}'},{id:'tk11',titel:'Heizung ausgefallen',typ:'Vorgang',obj:'Haus A',prio:'Notfall',st:'Offen',wv:'${today}',am:'${plus(-1)}'})`);
  const esk = ev('eskL()');
  ok(esk.find(x => x.t.id === 'tk9').kl === 'Schaden' && esk.find(x => x.t.id === 'tk9').over && esk.find(x => x.t.id === 'tk10').kl === 'Anfrage' && !esk.find(x => x.t.id === 'tk10').over && esk.find(x => x.t.id === 'tk11').kl === 'Notfall' && esk.find(x => x.t.id === 'tk11').over, 'X6 Klassen und Fristen: Schaden 2 Tage (überfällig), Anfrage 7 Tage (im Rahmen), Notfall sofort (überfällig)', esk.map(x => x.t.id + ':' + x.kl + ':' + x.over));
  const eskN = ev('eskRun()');
  ok(eskN === 2 && hasN('esk|tk9') && hasN('esk|tk11') && !hasN('esk|tk10') && ev("L('tickets').find(t=>t.id=='tk9').esk") === today && ev("L('tickets').find(t=>t.auto=='esk|tk9').zu") === 'Admin' && ev("L('tickets').find(t=>t.auto=='esk|tk11').prio") === 'Dringend', 'X6 Eskalation: zwei Tickets für den Admin, Original markiert, Notfall als dringend', { eskN, esk: ev("L('tickets').find(t=>t.id=='tk9').esk"), zu: ev("L('tickets').find(t=>t.auto=='esk|tk9').zu"), prio: ev("L('tickets').find(t=>t.auto=='esk|tk11').prio") });
  ok(ev('eskRun()') === 0 && ev("L('tickets').every(t=>t.am)"), 'X6 Kein zweites Eskalations-Ticket; alle Tickets haben ein Anlagedatum');
  ev("tkDone('tk9')");
  const kpi = ev('eskKpi(90)');
  ok(ev("L('tickets').find(t=>t.id=='tk9').react") === today && kpi.re >= 1 && kpi.over === 1 && ev("eskL().every(x=>x.t.id!='tk9')"), 'X6 Erledigen zählt als Reaktion; Kennzahl zeigt noch ein überfälliges Ticket', kpi);
  ok(/Reaktionszeiten/.test(ev("XV.Tickets('Reaktionszeiten')")) && /Reaktionsfristen/.test(ev('eskView()')) && /Ohne Reaktion/.test(ev('cockpit()')) && ev("SU.Tickets.includes('Reaktionszeiten')"), 'X6 Unterreiter, Einstellungen und Cockpit-Kachel');
  const eb = ev(`ebData('Haus A',['${Y}-03'])`);
  ok(eb.aus.length === 1 && eb.ausS === 1000 && eb.lbl === 'März ' + Y && eb.es.length === 2 && eb.rueckS === 600 && eb.saldo === -1000, 'X7 Monatsdaten: eine Ausgabe (Buchung), Leerstand nein, Rückstand gesamt 600 €', { aus: eb.aus, lbl: eb.lbl, rueck: eb.rueckS });
  ok(ev("ebMonths('" + Y + "-05',1).join()") === Y + '-04,' + Y + '-05,' + Y + '-06' && ev("ebLbl(ebMonths('" + Y + "-05',1))") === '2. Quartal ' + Y, 'X7 Quartal aus einem Monat; Beschriftung');
  const ebT = ev(`ebText(ebData('Haus A',['${Y}-03']))`);
  ok(/^Betreff: Eigentümerbericht März/.test(ebT) && /Sehr geehrte\/r Erwin/.test(ebT) && /#TABELLE/.test(ebT) && /Stadtwerke Wasser/.test(ebT) && /Rechnerischer Überschuss/.test(ebT), 'X7 Berichtstext mit Anrede, Tabellen und Ergebnis', ebT.slice(0, 120));
  const ebD = ev(`ebMake('Haus A',['${Y}-03'],1)`);
  ok(ebD && ebD.zt === 'e' && /^Erwin/.test(ebD.zn) && ebD.quelle === 'Eigentümerbericht' && ev(`ebMake('Haus A',['${Y}-03'],1).id`) === ebD.id, 'X7 Schreiben an die Eigentümerakte, kein Duplikat', ebD && { zt: ebD.zt, zn: ebD.zn });
  const prevM = ev("ymA(td().slice(0,7),-1)");
  /* der fa()-Lauf oben hat den Bericht des Vormonats schon angelegt; ein weiterer Lauf legt nichts doppelt an */
  ok(ev(`L('doks').some(d=>d.ref=='eb|Haus A|${prevM}'&&d.st=='entwurf')`) && hasN('eb|' + prevM) && ev('ebRun()') === 0 && ev(`L('doks').filter(d=>d.ref=='eb|Haus A|${prevM}').length`) === 1, 'X7 Automatik: Bericht des Vormonats für das Mietobjekt als Entwurf, Ticket „prüfen und versenden“, kein zweiter Lauf', { prevM, refs: ev("L('doks').filter(d=>d.quelle=='Eigentümerbericht').map(d=>d.ref)") });
  ok(ev("S.ebO='Haus A';S.ebM='" + Y + "-03';S.ebQ=false;ebView()").includes('Eigentümerbericht März') && /Schreiben öffnen/.test(ev('ebView()')) && ev('typeof XV.EbV=="function"&&typeof XV.NkhV=="function"&&GR["Büro"].some(x=>x[1]=="EbV")&&!GR.Zahlungen&&SU.Zahlungen.indexOf("Ratenzahlung")==SU.Zahlungen.indexOf("Mahnwesen")+1&&/Ratenzahlung vereinbaren/.test(XV.Zahlungen("Ratenzahlung"))&&GR.Abrechnung.some(x=>x[1]=="NkhV")'), 'X7 Ansicht rendert; neue Seiten eingehängt');

  /* 15. Datenqualität für die Automatiken */
  const dq1 = ev('dqX()');
  ok(dq1.some(x => /Mieter „Erika Beispiel“.*ohne Kontakt/.test(x)) && dq1.some(x => /Eigentümer „Erwin.*ohne Anschrift/.test(x)) && !dq1.some(x => /Max Muster/.test(x)) && !dq1.some(x => /ohne Kennung|ohne Wohnfläche|Eskalation/.test(x)), 'X8 Datenqualität: Mieterin ohne Kontakt und Eigentümer ohne Anschrift gemeldet; id, Fläche und Admin in Ordnung', dq1);
  ev("const _o=L('objekte').find(o=>o.name=='Haus A');_o.radr='Weg 1\\n12345 Ort';_o._id=_o.id;delete _o.id;L('einheiten').find(e=>e.id=='e1').flaeche=0;L('mv').find(m=>m.id=='m1').nk=0;D._admin=D.admin;D.admin=''");
  const dq2 = ev('dqX()');
  ok(!dq2.some(x => /ohne Anschrift/.test(x)) && dq2.some(x => /Objekt „Haus A“ ohne Kennung/.test(x)) && dq2.some(x => /Einheit Haus A \/ W1 ohne Wohnfläche/.test(x)) && dq2.some(x => /Max Muster.*ohne NK-Vorauszahlung/.test(x)) && dq2.some(x => /Eskalation/.test(x)), 'X8 Datenqualität: Anschrift behebt Meldung; fehlende id, Fläche, Vorauszahlung und Admin werden gemeldet', dq2);
  ok(ev("L('ma').push({id:'maAdm',name:'Chef Admin',adm:true});eskEmpf()") === 'Chef Admin' && ev("L('ma').pop();eskEmpf()") === '', 'X8 Eskalationsempfänger: ohne lokalen Admin zählt der Mitarbeiter mit Admin-Recht (Login-Betrieb)');
  ev("const _o2=L('objekte').find(o=>o.name=='Haus A');_o2.id=_o2._id;delete _o2._id;L('einheiten').find(e=>e.id=='e1').flaeche=60;L('mv').find(m=>m.id=='m1').nk=150;D.admin=D._admin;delete D._admin");
  const dq3 = ev('dqX()');
  const ck8 = ev('cockpit()');
  ok(dq3.length === dq1.length - 1 && new RegExp('<b[^>]*>' + dq3.length + '</b> Stammdaten unvollständig').test(ck8) && /Erika Beispiel“ \(Haus A\) ohne Kontakt/.test(ev('settings()')), 'X8 Datenqualität: Zustand wiederhergestellt; Cockpit-Kachel zählt, Einstellungen zeigen die Liste', { n1: dq1.length, n3: dq3.length, ck: ck8.slice(ck8.indexOf('Stammdaten') - 60, ck8.indexOf('Stammdaten') + 30) });

  /* 16. Design C2: Farbschemata, Leiste links, Startseite „Verträge“ mit Anruf-Assistent */
  ok(ev("Object.keys(THEMES).join()") === 'dunkel,nacht,hell,warm,gruen,sw' && ev("THEMES.dunkel.dark&&!THEMES.hell.dark&&Object.values(THEMES).every(t=>t.n&&t.bg&&t.card&&t.tx&&t.mu&&t.bd&&t.ac&&t.rail&&t.sub)") && ev("thCur()") === 'dunkel', 'D1 Sechs Farbschemata, Standard „Dunkel“, jedes vollständig');
  ok(ev("thSet('hell');thCur()") === 'hell' && ev("!THEMES[thCur()].dark") === true && ev("thSet('dunkel');!!THEMES[thCur()].dark") === true && /Darstellung/.test(ev('thCard()')) && /Schwarz-weiß/.test(ev('thCard()')) && /Darstellung/.test(ev('settings()')), 'D1 Schema wechseln wirkt sofort und steht in den Einstellungen');
  ok(ev("TT[0]") === 'Verträge' && ev("NAV[0][0]") === 'Verträge' && ev("SU['Verträge'].join()") === 'Anruf-Assistent,Entwürfe,Mietverträge,Enden bald' && ev("typeof XV['Verträge']=='function'&&!!NP['Verträge']&&!!SCH['Verträge']&&navAll()[0].n=='Verträge'"), 'D2 Bereich „Verträge“ steht ganz oben (Startseite im Browser)');
  const sn = ev("snHtml(navOf('Verträge'),{'Verträge|Entwürfe':2},{})"), sn2 = ev("snHtml(navAll().find(a=>a.p.length>1),{},{})");
  ok(/Anruf-Assistent/.test(sn) && /Enden bald/.test(sn) && /class="bd"[^>]*>2</.test(sn) && /class="sn-g"/.test(sn2), 'D2 Untermenü zeigt Unterpunkte mit Markierung; Gruppen mit mehreren Teilen zeigen deren Namen', sn.slice(0, 200));
  const vu = ev("vaUnits()");
  ok(vu.length >= 1 && vu.every(u => u.obj === 'Haus A') && !vu.some(u => u.st === 'frei' && (u.einh === 'W1' || u.einh === 'W2')) && vu.every(u => u.st === 'frei' || u.st === 'bald'), 'D3 Freie Einheiten: vermietete fehlen, bald endende stehen als „bald“ drin', vu);
  ev("L('einheiten').push({id:'eC2',obj:'Haus A',einh:'W9',flaeche:'55'})");
  ok(ev("vaUnits().some(u=>u.einh=='W9')") && ev("vaNew();vaPick('Haus A','W9');S.va.obj=='Haus A'&&S.va.einh=='W9'&&!!S.va.ab"), 'D3 Neue Einheit ist frei; Auswahl setzt Objekt, Einheit und Mietbeginn');
  ev("vaSet('name','Klara Test');vaSet('tel','0151 1');vaSet('miete','500');vaSet('nk','120');vtbSeed();L('vtbaust').push({id:'tbKlein',art:'wohn',nr:vtbNext('wohn'),titel:'Kleinreparaturen',text:'Der Mieter trägt Kleinreparaturen bis [120 €] je Einzelfall.',vorgabe:false});vaKl('tbKlein',true);vaSet('bes','Kellerraum 3')");
  const vt = ev('vaText()');
  ok(ev("S.va.kaution") === 1500 && /Klara Test/.test(vt) && /W9/.test(vt) && /500,00 €/.test(vt) && /620,00 €/.test(vt) && /1\.500,00 €/.test(vt) && /Kleinreparaturen/.test(vt) && /Kellerraum 3/.test(vt) && !/\[bitte ergänzen\]/.test(vt) && /<mark>/.test(ev('vaDoc()')), 'D3 Vertragstext: Kaution 3 Kaltmieten, Warmmiete, Klausel, Vereinbarung eingesetzt; Vorschau markiert Werte', { k: ev('S.va.kaution'), t: vt.slice(0, 160) });
  ok(/Mietvertrag Wohnung/.test(ev('vaView()')) && /W9/.test(ev('vaView()')) && /Entwurf speichern/.test(ev('vaView()')) && /id="va_prev"/.test(ev('vaView()')), 'D3 Ansicht: Einheitenliste, Formular, Vorschau');
  const nMv = ev("L('mv').length"), nZ = ev("L('zugaenge').length"), nDk = ev("L('doks').length");
  ev('vaSave()');
  const mvC2 = ev("L('mv').find(m=>m.mieter=='Klara Test')"), zC2 = ev("L('zugaenge').find(z=>z.name=='Klara Test')"), dkC2 = ev("L('doks').find(d=>d.quelle=='Anruf-Assistent')");
  ok(mvC2 && mvC2.obj === 'Haus A' && mvC2.einh === 'W9' && mvC2.miete === '500' && mvC2.nk === '120' && +mvC2.kaution === 1500 && zC2 && zC2.tel === '0151 1' && zC2.rolle === 'Mieter' && dkC2 && dkC2.art === 'Vertrag' && dkC2.st === 'entwurf' && dkC2.ref === 'va|' + mvC2.id && ev("L('mv').length") === nMv + 1 && ev("L('zugaenge').length") === nZ + 1 && ev("L('doks').length") === nDk + 1, 'D3 Entwurf speichern: Mietvertrag, Person und Schreiben in der Mieterakte, Einheit nicht mehr frei', { mv: mvC2, z: zC2 && { tel: zC2.tel, rolle: zC2.rolle }, dk: dkC2 && { st: dkC2.st, ref: dkC2.ref } });
  ok(!ev("vaUnits().some(u=>u.einh=='W9')") && ev("S.s['Verträge']") === 'Entwürfe' && /Klara Test/.test(ev('vaEntw()')) && /<tr><td>/.test(ev('vaEntw()')) && ev("bdg().SB['Verträge|Entwürfe']") >= 1 && /Mietverträge, die in 6 Monaten enden/.test(ev('vaEnd()')), 'D3 Danach: Einheit vergeben, Entwürfe-Liste zeigt den Vertrag, Markierung in der Leiste, „Enden bald“ rendert');
  ok(ev("vaNew();vaSave()") === null && ev("vaSet('name','Klara Test');vaSave()") === null && ev("S.va.obj='Haus A';S.va.einh='W9';S.va.ab=L('mv').find(m=>m.mieter=='Klara Test').beginn;vaSet('miete','520');!!vaSave()") && ev("L('mv').filter(m=>m.mieter=='Klara Test').length") === 1 && ev("L('mv').find(m=>m.mieter=='Klara Test').miete") === '520' && ev("L('doks').filter(d=>d.quelle=='Anruf-Assistent').length") === 1 && ev("S.va.name='Fremde Person';S.va.obj='Haus A';S.va.einh='W9';S.va.ab=td();vaSave()") === null, 'D3 Ohne Einheit oder Name keine Speicherung; derselbe Mieter aktualisiert den Vertrag statt ihn zu verdoppeln; fremder Name auf vergebener Einheit wird abgelehnt');

  /* 17. Wohnberechtigung (WBS): Bundesland aus PLZ, Regelwerk je Land, Einheiten-Kennzeichen, Eignung der Bewerber */
  const pl = ev("[['89073','Ulm'],['89231','Neu-Ulm'],['30159','Hannover'],['10115','Berlin'],['22850','Norderstedt'],['20095','Hamburg'],['27568','Bremerhaven'],['28816','Stuhr'],['19322','Wittenberge'],['63739','Aschaffenburg'],['65183','Wiesbaden'],['55252','Mainz-Kastel'],['01945','Ruhland'],['37308','Heilbad Heiligenstadt'],['66482','Zweibrücken'],['66111','Saarbrücken'],['76829','Landau'],['97877','Wertheim'],['12345','Berlin'],['abc','']].map(x=>plzLand(x[0],x[1])).join()");
  ok(pl === 'BW,BY,NI,BE,SH,HH,HB,NI,BB,BY,HE,HE,BB,TH,RP,SL,RP,BW,BE,', 'W1 Postleitzahl und Ort ergeben das Bundesland, auch an Landesgrenzen (Ulm/Neu-Ulm, Norderstedt, Bremerhaven, Wittenberge, Aschaffenburg)', pl);
  ok(ev("Object.keys(LAND).length") === 16 && ev("Object.keys(WBS0).length") === 16 && ev("Object.keys(WBS0).every(l=>wbsRules(l).stufen.length>=1&&wbsRules(l).stufen.every(s=>s.n&&fnum(s.p1)>0&&fnum(s.p2)>0&&fnum(s.w)>=0)&&wbsRules(l).stand&&wbsRules(l).quelle)") && ev("wbsRules('BW').stufen.length") === 1 && ev("wbsRules('BY').stufen.length") === 3 && ev("wbsRules('BE').stufen.length") === 5 && ev("wbsRules('XX')") === null, 'W1 Regelwerk für alle 16 Länder mit Stand und Quelle; Baden-Württemberg eine Stufe, Bayern drei, Berlin fünf');
  ok(ev("wbsStufe('BY',2,0,30000)") === 'Stufe II' && ev("wbsStufe('BY',1,0,17500)") === 'Stufe I' && ev("wbsStufe('BY',1,0,50000)") === null && ev("wbsGrenze(wbsRules('BY').stufen[0],4,2)") === 40100 && ev("wbsGrenze(wbsRules('BW').stufen[0],3,1)") === 69350 && ev("wbsStufe('BE',2,0,25200)") === 'WBS 140' && ev("wbsRang('BY','Stufe III')") === 2 && ev("wbsRang('BY','Stufe X')") === -1, 'W2 Grenze und Stufe: Bayern 2 Personen 30.000 € = Stufe II, Familie mit 2 Kindern Stufe I bis 40.100 €, Baden-Württemberg 3 Personen 69.350 €');
  ev("wbsStSet('BY',0,'p1','18000')");
  ok(ev("wbsRules('BY').stufen[0].p1") === 18000 && ev("WBS0.BY.stufen[0].p1") === 17500 && ev("!!D.wbs.BY") && ev("wbsStufe('BY',1,0,17800)") === 'Stufe I' && /Wohnberechtigung \(WBS\) nach Bundesland/.test(ev("S.wbsL='BY';settings()")) && /\(angepasst\)/.test(ev('settings()')) && /Startwerte wiederherstellen/.test(ev('wbsCard()')), 'W3 Eigene Grenzen überlagern den Startwert, erscheinen in den Einstellungen und wirken in der Prüfung');
  ev("wbsStAdd('BY');wbsStSet('BY',3,'n','Stufe IV')");
  ok(ev("wbsRules('BY').stufen.length") === 4 && ev("wbsRules('BY').stufen[3].n") === 'Stufe IV' && ev("wbsStDel('BY',3);wbsRules('BY').stufen.length") === 3 && ev("wbsReset('BY');wbsRules('BY').stufen[0].p1") === 17500 && !ev("D.wbs.BY"), 'W3 Stufe hinzufügen, entfernen, Startwerte wiederherstellen');
  ev("L('objekte').push({id:'oW',name:'Augsburger Straße 5, 89231 Neu-Ulm',art:'MV',eig:'Erwin Eigner'});L('einheiten').push({id:'eW1',obj:'Augsburger Straße 5, 89231 Neu-Ulm',einh:'W1',flaeche:60},{id:'eW2',obj:'Augsburger Straße 5, 89231 Neu-Ulm',einh:'W2',flaeche:45});L('objekte').push({id:'oU',name:'Münsterplatz 1, 89073 Ulm',art:'GM',eig:'Ulla Ulm'});L('einheiten').push({id:'eU1',obj:'Münsterplatz 1, 89073 Ulm',einh:'W1',flaeche:50})");
  ok(ev("objLand(L('objekte').find(o=>o.id=='oW'))") === 'BY' && ev("objLand(L('objekte').find(o=>o.id=='oU'))") === 'BW' && ev("objLand(L('objekte').find(o=>o.id=='o1'))") === '' && ev("const _o=L('objekte').find(o=>o.id=='o1');_o.land='NW';const r=objLand(_o);delete _o.land;r") === 'NW', 'W4 Objekt: Land aus „Straße Nr, PLZ Ort“, ohne PLZ leer, ausdrückliche Wahl geht vor');
  const obW = ev("S.set=false;S.t='Objekte';S.o='oW';S.ot='Stammdaten';objekt()"), obWeg = ev("S.o='o2';S.ot='Stammdaten';objekt()"), obO1 = ev("S.o='o1';S.ot='Stammdaten';objekt()");
  ok(/Wohnberechtigung \(WBS\)/.test(obW) && /automatisch: Bayern/.test(obW) && /Stufe I · Stufe II · Stufe III/.test(obW) && /wbsUnit\('eW1'/.test(obW) && !/Wohnberechtigung \(WBS\)/.test(obWeg) && /Wohnberechtigung \(WBS\)/.test(obO1) && /nicht erkannt/.test(obO1) && !/Wohnberechtigung/.test(ev("S.ot='Mieter';objekt()")), 'W4 Karte „Wohnberechtigung“ nur bei Mietverwaltung im Reiter Stammdaten: erkanntes Land, Stufen, Einheitenliste; WEG ohne Karte; ohne PLZ Hinweis');
  ev("wbsUnit('eW1',true);upd('einheiten','eW1','wbsSt','Stufe I');upd('einheiten','eW1','wbsBis','2035-12-31');wbsUnit('eU1',true)");
  ok(ev("L('einheiten').find(e=>e.id=='eW1').wbs") === true && ev("L('einheiten').find(e=>e.id=='eW1').wbsSt") === 'Stufe I' && ev("L('einheiten').find(e=>e.id=='eU1').wbsSt") === 'WBS' && /WBS Stufe I/.test(ev("wbsTag('Augsburger Straße 5, 89231 Neu-Ulm','W1')")) && ev("wbsTag('Augsburger Straße 5, 89231 Neu-Ulm','W2')") === '' && /WBS Stufe I/.test(ev("vaView()")) && ev("wbsUnit('eW1',false);const e=L('einheiten').find(e=>e.id=='eW1');const r=!e.wbs&&!e.wbsSt&&!e.wbsBis;wbsUnit('eW1',true);upd('einheiten','eW1','wbsSt','Stufe I');r") === true, 'W4 Einheit kennzeichnen: Stufe wählbar, bei einem Land mit nur einer Stufe automatisch gesetzt, Marke im Anruf-Assistenten, Abwahl räumt auf');
  ev("L('selbst').push({id:'sb1',name:'Anna Antrag',obj:'Augsburger Straße 5, 89231 Neu-Ulm W1',miete:'700',netto:'2400',pers:'2',kinder:'0',wbs:'ja',wbsSt:'Stufe III'},{id:'sb2',name:'Ben Bewerber',obj:'Augsburger Straße 5, 89231 Neu-Ulm, W1',miete:'700',netto:'2000',pers:'1',wbs:'ja',wbsSt:'Stufe I',wbsBis:'2020-01-01'},{id:'sb3',name:'Cem Can',obj:'Augsburger Straße 5, 89231 Neu-Ulm / W1',miete:'700',netto:'1400',pers:'1',wbs:'nein'},{id:'sb4',name:'Dora Dach',obj:'Augsburger Straße 5, 89231 Neu-Ulm W2',miete:'600',netto:'2500',pers:'1'},{id:'sb5',name:'Emil Ems',obj:'Augsburger Straße 5, 89231 Neu-Ulm W1',miete:'700',netto:'1500',pers:'1',wbs:'ja',wbsSt:'Stufe I',wbsBis:'2099-01-01'})");
  const sw = ev("['sb1','sb2','sb3','sb4','sb5'].map(i=>saWbs(L('selbst').find(s=>s.id==i)))");
  ok(/Stufe passt nicht.*gefordert Stufe I/.test(sw[0]) && /WBS abgelaufen/.test(sw[1]) && /WBS fehlt/.test(sw[2]) && /nach Einkommen etwa Stufe I/.test(sw[2]) && sw[3] === '' && /WBS passt/.test(sw[4]), 'W5 Eignung: falsche Stufe, abgelaufener Schein, fehlender Schein mit Einkommensschätzung, frei finanzierte Einheit ohne Prüfung, passender Schein', sw);
  const saH = ev("S.set=false;S.o=null;S.t='Vermietung';S.s['Vermietung']='Selbstauskunft';view()");
  ok(/Wohnberechtigung/.test(saH) && /WBS-Stufe/.test(saH) && /davon Kinder/.test(saH) && /WBS passt/.test(saH) && /Stufe passt nicht/.test(saH) && /Anna Antrag/.test(saH), 'W5 Selbstauskunft zeigt die neuen Felder und die Spalte Wohnberechtigung');
  ev("D.selbst=L('selbst').filter(s=>!/^sb/.test(s.id));D.objekte=L('objekte').filter(o=>o.id!='oW'&&o.id!='oU');D.einheiten=L('einheiten').filter(e=>!/^e[WU]/.test(e.id))");
  /* 18. Zentrales WBS-Regelwerk: Datei prüfen, übernehmen, Vorrang eigener Anpassungen, Versionen */
  {
    const feed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'wbs-regeln.json'), 'utf8'));
    ok(feed.version >= 1 && Object.keys(feed.laender).length === 16, 'wbs-regeln.json: 16 Länder, Version gesetzt', [feed.version, Object.keys(feed.laender).length]);
    ok(Object.keys(feed.laender).every(k => JSON.stringify(feed.laender[k].stufen) === ev('JSON.stringify(WBS0.' + k + '.stufen)')), 'wbs-regeln.json: Stufen stimmen mit den eingebauten Startwerten überein');
    ok(ev('wbsFeedApply({a:1}).ok') === false && ev('wbsFeedApply({version:2,laender:{XX:{stufen:[]}}}).ok') === false && ev('wbsFeedApply({version:2,laender:{BY:{stufen:[{n:"",p1:1}]}}}).ok') === false, 'Fehlerhafte Regelwerk-Datei wird abgewiesen');
    ev('wbsStSet("BY",0,"p1",11111)');
    const e1 = ev('wbsFeedApply(' + JSON.stringify({ version: 2, stand: 'Test 2027', hinweis: 'Hallo Installationen', laender: { BW: { stand: '1/2027', quelle: 'Q', stufen: [{ n: 'WBS', p1: 70000, p2: 70000, w: 9500, k: 0 }] }, BY: { stand: '2027', stufen: [{ n: 'Stufe I', p1: 99999, p2: 1, w: 1, k: 1 }] } } }) + ',"test")');
    ok(e1.ok && e1.neu && /Bayern/.test(e1.meld), 'Regelwerk Version 2 übernommen, Hinweis auf eigene Anpassung Bayern', e1);
    ok(ev('wbsRules("BW").stufen[0].p1') === 70000 && ev('wbsRules("BW").stand') === '1/2027', 'Zentraler Wert ersetzt den eingebauten Startwert (BW)', ev('wbsRules("BW")'));
    ok(ev('wbsRules("BY").stufen[0].p1') === 11111, 'Eigene Anpassung hat Vorrang vor dem zentralen Wert (BY)');
    ev('wbsReset("BY")');
    ok(ev('wbsRules("BY").stufen[0].p1') === 99999 && ev('wbsRules("BY").stufen.length') === 1, 'Nach „Startwerte wiederherstellen“ gilt der zentrale Wert (BY)');
    ok(ev('wbsRules("HE").stufen[0].p1') === 20146, 'Land ohne zentralen Eintrag behält den eingebauten Startwert (HE)');
    const e2 = ev('wbsFeedApply({version:1,laender:{BW:{stufen:[{n:"WBS",p1:1,p2:1,w:1,k:1}]}}},"alt")');
    ok(e2.ok && !e2.neu && ev('wbsRules("BW").stufen[0].p1') === 70000, 'Ältere Version wird nicht übernommen', e2);
    const st = ev('S.set=true;S.wbsL="BW";settings()');
    ok(/Zentrales Regelwerk/.test(st) && /Version 2/.test(st) && /Hallo Installationen/.test(st) && /zentrales Regelwerk/.test(st), 'Einstellungen zeigen Version, Herstellerhinweis und Herkunft „zentrales Regelwerk“');
    ok(ev('typeof wbsFeedCheck') === 'function' && ev('(wbsFeedCheck(),1)') === 1, 'Abruf ohne fetch (Server-Hintergrund, Test) bricht still ab');
    ev('delete D.wbsFeed;S.set=false;sv()');
  }
  /* 19. Bewerbungsseite: Inserate, Prüfung, Eingang, Vergabe, Suchprofile, Seite */
  {
    ev('L("objekte").push({id:"oB",name:"Testweg 1, 89231 Neu-Ulm",art:"MV",eig:"Test"});L("einheiten").push({id:"eB1",obj:"Testweg 1, 89231 Neu-Ulm",einh:"W1",flaeche:"70",zimmer:"3",wbs:true,wbsSt:"Stufe I"},{id:"eB2",obj:"Testweg 1, 89231 Neu-Ulm",einh:"W2",flaeche:"55",zimmer:"2"});' +
      'L("expose").push({id:"exB1",titel:"3-Zimmer-Wohnung Neu-Ulm",typ:"Miete",obj:"Testweg 1, 89231 Neu-Ulm",einh:"W1",preis:"700",nk:"200",grenze:"2700",adr:"Testweg 1, 89231 Neu-Ulm",pt:{web:{st:"online"}}},{id:"exB2",titel:"2-Zimmer frei finanziert",typ:"Miete",obj:"Testweg 1, 89231 Neu-Ulm",einh:"W2",preis:"600",nk:"150",pt:{web:{st:"online"}}},{id:"exB3",titel:"Nicht online",typ:"Miete",pt:{web:{st:"vorbereitet"}}},{id:"exB4",titel:"Kauf",typ:"Kauf",pt:{web:{st:"online"}}});sv()');
    const li = ev('bwListe()');
    ok(li.length === 2 && li[0].wbs && li[0].wbs.land === 'BY' && li[0].wbs.stufen.length === 3 && li[0].wbs.stufe === 'Stufe I' && li[0].wbs.zimmer === 3 && li[0].zimmer === 3 && li[0].grenze === 2700 && !li[1].wbs, 'bwListe: nur Miet-Exposés mit Status online bei „Eigene Website“; WBS-Angaben aus Einheit und Regelwerk Bayern', li);
    const pr = (b) => ev('bwPruef(L("expose").find(x=>x.id=="exB1"),' + JSON.stringify(b) + ').map(x=>x.t+":"+x.s)');
    ok(/w:Haushaltsnetto 1.500 bis 2.500 €: unter/.test(pr({ spanne: '1', wbs: 'ja', wbsSt: 'Stufe I' }).join('|')) && /ok:Haushaltsnetto 3.500 bis 5.000 €: über/.test(pr({ spanne: '3', wbs: 'ja', wbsSt: 'Stufe I' }).join('|')) && /mu:Haushaltsnetto 2.500 bis 3.500 €: Spanne umfasst/.test(pr({ spanne: '2', wbs: 'ja', wbsSt: 'Stufe I' }).join('|')), 'Spanne gegen Betragsgrenze: unter, über, umfasst', [pr({ spanne: '1' }), pr({ spanne: '3' }), pr({ spanne: '2' })]);
    ok(/w:Stufe Stufe II passt nicht \(gefordert Stufe I\)/.test(pr({ wbs: 'ja', wbsSt: 'Stufe II' }).join('|')) && /w:WBS fehlt/.test(pr({ wbs: 'nein' }).join('|')) && /w:Laut Schein höchstens 2 Räume, Wohnung hat 3/.test(pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsZi: '2' }).join('|')) && /w:Laut Schein höchstens 60 m², Wohnung hat 70/.test(pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsQm: '60' }).join('|')) && /w:Schein gilt für 2 Personen, Haushalt hat 3/.test(pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsPers: '2', erw: '2', kinder: '1' }).join('|')) && /w:Schein abgelaufen/.test(pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsBis: '2020-01-01' }).join('|')), 'WBS-Prüfung: Stufe, fehlender Schein, Räume, Fläche, Personen, Gültigkeit', pr({ wbs: 'ja', wbsSt: 'Stufe II', wbsZi: '2' }));
    ok(pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsZi: '3', wbsQm: '75', wbsPers: '3', erw: '2', kinder: '1', wbsBis: '2099-01-01', spanne: '3', insolv: 'nein', raeum: 'nein' }).join('|').replace(',00 €',' €') === 'ok:Haushaltsnetto 3.500 bis 5.000 €: über die Grenze 2.700 €|ok:WBS passt zur Wohnung (Stufe I)', 'Passende Bewerbung: alles grün', pr({ wbs: 'ja', wbsSt: 'Stufe I', wbsZi: '3', wbsQm: '75', wbsPers: '3', erw: '2', kinder: '1', wbsBis: '2099-01-01', spanne: '3' }));
    const a0 = ev('L("anfragen").length'), s0 = ev('L("selbst").length');
    const items = [{ id: 'bwT1', quelle: 'bewerbung', typ: 'mieten', exid: 'exB1', datum: '2026-12-17', b: { vor: 'Anna', nach: 'Test', mail: 'anna@example.org', tel: '0170', erw: '2', kinder: '1', spanne: '3', wbs: 'ja', wbsSt: 'Stufe I', wbsBis: '2027-06-01', wbsPers: '3', insolv: 'nein', raeum: 'nein', suche: 'ja', ds: 'ja', best: 'ja' }, datei: { n: 'wbs.pdf', typ: 'application/pdf', url: '/api/files/abc' } },
      { id: 'bwT2', quelle: 'bewerbung', typ: 'besichtigung', exid: 'exB2', datum: '2026-12-17', b: { vor: 'Ben', nach: 'Test', mail: 'ben@example.org', tel: '0171', ds: 'ja' } },
      { id: 'bwT1', quelle: 'bewerbung', typ: 'mieten', exid: 'exB1', datum: '2026-12-17', b: { vor: 'Anna', nach: 'Test' } }];
    const done = ev('eingang(' + JSON.stringify(items) + ')');
    ok(Array.isArray(done) && done.includes('bwT1') && done.includes('bwT2') && ev('L("anfragen").length') === a0 + 2 && ev('L("selbst").length') === s0 + 1, 'Eingang: Anmietwunsch wird Anfrage und Selbstauskunft, Besichtigung nur Anfrage, Doppel ignoriert', [done, ev('L("anfragen").length') - a0, ev('L("selbst").length') - s0]);
    const an = ev('L("anfragen").find(a=>a.bwid=="bwT1")'), se = ev('L("selbst").find(a=>a.bwid=="bwT1")');
    ok(an && an.name === 'Anna Test' && an.einh === 'Testweg 1, 89231 Neu-Ulm W1' && an.st === 'neu' && an.bw.typ === 'mieten' && an.bw.datei.url === '/api/files/abc' && se && se.obj === 'Testweg 1, 89231 Neu-Ulm W1' && se.miete === '900' && se.pers === '3' && se.kinder === '1' && se.wbs === 'ja' && se.wbsSt === 'Stufe I' && se.netto === '', 'Anfrage und Selbstauskunft tragen Einheit, Warmmiete, Haushalt und WBS; keine erfundene Netto-Zahl aus der Spanne', [an, se]);
    ok(ev('L("suchprofile").filter(s=>s.bwid=="bwT1").length') === 1 && ev('L("suchprofile").filter(s=>s.bwid=="bwT2").length') === 0 && ev('L("suchprofile").find(s=>s.bwid=="bwT1").bis') === ev('ad(td(),90)'), 'Suchprofil nur mit Einwilligung, gültig 90 Tage');
    ok(/WBS passt/.test(ev('saWbs(L("selbst").find(a=>a.bwid=="bwT1"))')), 'Selbstauskunft-Prüfung erkennt den passenden Schein', ev('saWbs(L("selbst").find(a=>a.bwid=="bwT1"))'));
    const v = ev('S.t="Vermietung";S.s={Vermietung:"Anfragen"};XV.Vermietung("Anfragen")');
    ok(/Anna Test/.test(v) && /bwShow\(/.test(v) && /Anmietwunsch/.test(v) && /Vergabe abschließen/.test(v) && /Suchprofile/.test(v), 'Anfragen-Ansicht zeigt Details-Knopf, Anmietwunsch-Marke, Vergabe und Suchprofile');
    const mo = ev('bwShowHtml(L("anfragen").find(a=>a.bwid=="bwT1").id)') || ['', ''];
    ok(/Anmietwunsch – Anna Test/.test(mo[0]) && /WBS passt zur Wohnung/.test(mo[1]) && /über die Grenze/.test(mo[1]) && /wbs\.pdf/.test(mo[1]) && /Nachweise anfordern/.test(mo[1]), 'Details zeigen Prüfung, Schein-Link und Nachweis-Anforderung', mo[1].slice(0, 300));
    ok(/Portale und Export|Eigene Website: Inserate/.test(ev('ptView()')) && /2 Inserate online/.test(ev('ptView()')), 'Portale-Ansicht zeigt die Website-Karte mit Zahl der Inserate', ev('ptView()').slice(-400));
    const seite = ev('bwSeite({modus:"server"})'), seiteM = ev('bwSeite({modus:"mail"})');
    ok(/3-Zimmer-Wohnung Neu-Ulm/.test(seite) && /\/mieten\/bewerbung/.test(seite) && /Datenschutzhinweis für Bewerber/.test(seite) && /"modus":"server"/.test(seite) && /"modus":"mail"/.test(seiteM) && /"stufen":\["Stufe I","Stufe II","Stufe III"\]/.test(seite) && !/"eig"/.test(seite), 'Seite enthält Inserate, Formularziel, Datenschutzhinweis und WBS-Stufen, aber keine internen Felder');
    const sc = /<script>([\s\S]*?)<\/script>/.exec(seite);
    let scOk = true; try { new vm.Script(sc ? sc[1] : 'x(', { filename: 'mieten.js' }); } catch (e) { scOk = e.message; }
    ok(scOk === true, 'Das Skript der Bewerbungsseite ist syntaktisch korrekt', scOk);
    ev('L("mv").push({id:"mvB",obj:"Testweg 1, 89231 Neu-Ulm",einh:"W1",mieter:"Anna Test",beginn:td()});L("suchprofile").push({id:"spAlt",name:"Alt",bis:ad(td(),-20)});fa()');
    ok(ev('L("tickets").some(t=>t.auto=="bwdel|mvB")') && !ev('L("suchprofile").some(s=>s.id=="spAlt")'), 'Fristenlauf: Erinnerung an die Löschung nach Vertragsbeginn, abgelaufenes Suchprofil weg');
    ev('L("anfragen").find(a=>a.bwid=="bwT1").st="Zusage"');
    const n = ev('bwVergabe("Testweg 1, 89231 Neu-Ulm W1")');
    ok(n === 1 && ev('L("anfragen").some(a=>a.bwid=="bwT1")') && !ev('L("selbst").some(a=>a.bwid=="bwT1")') && ev('L("vergaben").slice(-1)[0].n') === 1 && !/Anna/.test(JSON.stringify(ev('L("vergaben").slice(-1)[0]'))), 'Vergabe abschließen: löscht die übrigen Bewerbungen, behält die Zusage, Vermerk ohne Namen', [n, ev('L("vergaben").slice(-1)[0]')]);
    ev('D.anfragen=L("anfragen").filter(a=>!a.bwid);D.selbst=L("selbst").filter(a=>!a.bwid);D.suchprofile=L("suchprofile").filter(a=>!a.bwid);D.vergaben=[];D.mv=L("mv").filter(m=>m.id!="mvB");D.tickets=L("tickets").filter(t=>t.auto!="bwdel|mvB");delete D.ak["bwdel|mvB"];D.expose=L("expose").filter(x=>!/^exB/.test(x.id));D.einheiten=L("einheiten").filter(x=>!/^eB/.test(x.id));D.objekte=L("objekte").filter(x=>x.id!="oB");sv()');
  }
  /* ---- Prüfliste 17.12.2026: Regressionen aus dem Rundgang durch alle Ansichten und Abläufe ---- */
  {
    ev('L("objekte").push({id:"vsT",name:"WEG V",art:"WEG"});L("einheiten").push({id:"vsT1",obj:"WEG V",einh:"T1",mea:0.08},{id:"vsT2",obj:"WEG V",einh:"T2",mea:514.94},{id:"vsT3",obj:"WEG V",einh:"T3",mea:484.98})');
    const vs = ev('vsum(L("objekte").find(o=>o.id=="vsT"))');
    ok(/MEA: 1000 ‰/.test(vs) && !/sollte 1000/.test(vs), 'Verteilerschlüssel: MEA-Summe wird gerundet (kein 1000.0000000000001)', vs.slice(0, 120));
    ev('L("einheiten").find(e=>e.id=="e3").mea=0.08;L("einheiten").find(e=>e.id=="e4").mea=514.94;L("einheiten").push({id:"vsT4",obj:"WEG B",einh:"E3",mea:484.98})');
    const mall = ev('abErg(L("abstimm")[0]).mall');
    ok(Number.isInteger(mall * 10000), 'Abstimmung: MEA-Summe im Ergebnis gerundet', mall);
    ev('L("einheiten").find(e=>e.id=="e3").mea=600;L("einheiten").find(e=>e.id=="e4").mea=400;D.einheiten=L("einheiten").filter(e=>!/^vsT/.test(e.id));D.objekte=L("objekte").filter(o=>o.id!="vsT")');
    const so = ev('(()=>{try{return "ok:"+sOpen({id:"soT",betrag:"100"})}catch(e){return e.message}})()');
    ok(so === 'ok:100', 'Offener Soll-Betrag auch ohne übergebenen Zahlungsindex berechenbar', so);
    ev('chSnap("objekte");L("objekte")[0].chT={a:1};chDiff()');
    const ce = ev('JSON.stringify(L("chlog").filter(c=>c.k=="objekte"&&c.a=="geändert").slice(-1)[0]||{})');
    ok(/chT: – → \{\\?"a\\?":1\}/.test(ce) && !/object Object/.test(ce), 'Änderungsprotokoll zeigt Objektwerte als JSON statt [object Object]', ce.slice(0, 200));
    ev('delete L("objekte")[0].chT;chSnap("objekte")');
    ev('L("mv").push({id:"kaT",obj:"Haus A",einh:"W1",mieter:"Kaution Test",miete:"518.4",kaution:"1555.2"})');
    const kr = (ev('kaView()').split('<tr').find(r => /Kaution Test/.test(r)) || '');
    ok(kr && !/über 3 Monatskaltmieten/.test(kr), 'Kautionen: genau drei Kaltmieten (518,40 × 3) gelten nicht als zu hoch', kr.slice(0, 200));
    ev('D.mv=L("mv").filter(m=>m.id!="kaT")');
    const yE = +ev('L("mv").find(m=>m.id=="m3").ende.slice(0,4)') + 10;
    ok(new RegExp('Alt Mieter[\\s\\S]{0,200}31\\.12\\.' + yE).test(ev('datenloeschView()')), 'Datenlöschkonzept: Aufbewahren bis 31.12. zehn Jahre nach Mietende', ev('datenloeschView()').slice(0, 300));
    ev('L("objekte").push({id:"rlT",name:"Altbau T",art:"WEG",baujahr:' + (Y - 40) + '})');
    const rl = JSON.parse(ev('JSON.stringify(rlCalc("Altbau T"))'));
    ok(rl && rl.sum > 0 && isFinite(rl.sum) && rl.bt.every(x => !x.aktiv || (isFinite(x.jrl) && x.jrl >= 0)), 'Rücklagenberechnung (Peters): keine Division durch null bei abgelaufener Lebensdauer', rl && rl.sum);
    ev('D.objekte=L("objekte").filter(o=>o.id!="rlT")');
    const mp = ev('mietprognoseView()'), pf = ev('portfolioView()');
    ok(/WEG B<\/td><td>\d+<\/td><td>–<\/td><td>– \(WEG\)/.test(mp), 'Mietprognose: WEG-Einheiten zählen nicht als Leerstand', mp.slice(0, 300));
    ok(/Leerstandsquote<\/td><td[^>]*><b>0 %/.test(pf), 'Portfolio: Leerstandsquote nur über Mietobjekte', (pf.match(/Leerstandsquote.{0,80}/) || [''])[0]);
    ev('L("bka").push({id:"bkaT",obj:"Haus A",jahr:' + (Y - 1) + ',von:"' + (Y - 1) + '-01-01",bis:"' + (Y - 1) + '-12-31",pos:[],nut:[]});L("buchungen").push({id:"buT1",obj:"Haus A",datum:"' + (Y - 1) + '-03-01",konto:"4100 Heizkosten",betrag:-500,text:"Gas"});bkaImp("bkaT","b")');
    const pos = ev('(bkaG("bkaT").pos||[]).map(p=>+p.betrag)');
    ok(pos.length === 1 && pos[0] === 500, 'Betriebskosten: negativ gebuchte Ausgaben kommen als positive Kostenpositionen an', pos);
    ev('D.bka=L("bka").filter(b=>b.id!="bkaT");D.buchungen=L("buchungen").filter(b=>b.id!="buT1")');
    ev('L("buchungen").push({id:"buW1",obj:"WEG B",datum:"' + (Y - 1) + '-05-01",konto:"4200 Versicherung",betrag:-1200});S.o="o2";wpGenerate()');
    const wpK = ev('L("wp").filter(w=>w.obj=="WEG B"&&w.konto).map(w=>w.konto+":"+w.soll)');
    ok(wpK.length === 1 && wpK[0] === '4200 Versicherung:1236', 'Wirtschaftsplan legt Planansätze je Konto an (Basis +3 %), daraus rechnet die Sollstellung', wpK);
    ev('D.wp=L("wp").filter(w=>w.obj!="WEG B");D.buchungen=L("buchungen").filter(b=>b.id!="buW1");S.o=null');
    ev('L("mv").push({id:"nvDraft",obj:"Haus A",einh:"W2",mieter:"Neue Mieterin",beginn:"' + plus(61) + '",miete:"550",nk:"120",kaution:"1650"});Object.assign(NVX,{obj:"Haus A",einh:"W2",ab:"' + plus(61) + '",miete:"550",nk:"120",kaution:"1650",kd:""})');
    const nvErr = ev('globalThis._nvK=nvKeep;nvKeep=function(){};(()=>{try{nvGo();return ""}catch(e){return e.message}finally{nvKeep=globalThis._nvK}})()');
    const nvC = ev('ktRun("neuvermietung").find(c=>c.obj=="Haus A"&&c.einh=="W2")||null');
    ok(nvErr === '' && nvC, 'Neuvermietung startet, obwohl der künftige Mietvertrag schon als Entwurf angelegt ist', [nvErr, ev('JSON.stringify(nvMvAkt("Haus A","W2","' + plus(61) + '")||null)'), ev('bkaOk("' + plus(61) + '")'), ev('typeof $("nv_msg")')]);
    if (nvC) {
      const n0 = ev('L("mv").length'), stepK = ev('(ktG("' + nvC.id + '").steps.find(s=>s.act=="mv")||{}).k');
      ev('ktG("' + nvC.id + '").mieter="Neue Mieterin";nvAct("' + nvC.id + '","' + stepK + '")');
      ok(ev('L("mv").length') === n0 && ev('ktG("' + nvC.id + '").mv') === 'nvDraft', 'Neuvermietung übernimmt den vorhandenen Vertragsentwurf statt einen zweiten anzulegen', [n0, ev('L("mv").length'), ev('ktG("' + nvC.id + '").mv')]);
      ev('D.ketten=L("ketten").filter(c=>c.id!="' + nvC.id + '")');
    }
    ev('D.mv=L("mv").filter(m=>m.id!="nvDraft");D.ketten=L("ketten").filter(c=>typeof c.obj=="string")');
    const za = ev('XV.Vermietung("Zähler")'), st = ev('settings()');
    ok(/Ablesung anfordern/.test(za) && /drei Tage vor dem Stichtag/.test(za) && !/Ablage-Ordner und automatische Sicherung/.test(za), 'Zähler-Ansicht zeigt „Ablesung anfordern“ (Namenskollision ablCard behoben)', za.slice(0, 200));
    ok((st.match(/<h3>Ablage-Ordner und automatische Sicherung/g) || []).length === 1, 'Einstellungen zeigen die Ablage-Karte genau einmal', (st.match(/<h3>Ablage-Ordner und automatische Sicherung/g) || []).length);
  }
  /* 20. Mieterwechsel: Stand je Einheit, Journal, Filter ehemalige Mieter */
  {
    ev('L("einheiten").push({id:"eW7",obj:"Haus A",einh:"W7",flaeche:55,mea:300});L("mv").push({id:"mwAkt1",obj:"Haus A",einh:"W7",mieter:"Tim Test",beginn:"2021-02-01",miete:520,nk:110,kaution:1560},{id:"mwAlt1",obj:"Haus A",einh:"W7",mieter:"Vera Vormieterin",beginn:"2012-03-01",ende:"2019-12-31",miete:450,nk:90,kaution:1350,krueck:true});L("zugaenge").push({id:"zAkt1",name:"Tim Test",rolle:"Mieter",obj:"Haus A",einh:"W7"},{id:"zAlt1",name:"Vera Vormieterin",rolle:"Mieter",obj:"Haus A",einh:"W7"});L("uebergaben").push({id:"ugAlt1",obj:"Haus A",einh:"W7",mieter:"Vera Vormieterin",typ:"Auszug",datum:"2019-12-30",prot:{fertig:"2019-12-30 10:00",zaehler:[{art:"Strom",nr:"1",stand:"12345"}],schl:[{a:"Haustür",n:"2"}],raeume:[{n:"Bad",z:"Mängel",b:"Fuge"}]}});S.mwAlt=false');
    ok(ev('mwIstAlt(L("zugaenge").find(z=>z.id=="zAlt1"))') === true && ev('mwIstAlt(L("zugaenge").find(z=>z.id=="zAkt1"))') === false, 'Ehemalige Mieter werden am beendeten Mietvertrag erkannt, aktuelle nicht');
    const st1 = ev('JSON.stringify(mwStand("Haus A","W7"))'), st2 = ev('mwStand("Haus A","W2").st'), st3 = ev('JSON.stringify(mwStand("Haus A","W8"))');
    ok(/"st":"vermietet"/.test(st1) && /Vera Vormieterin/.test(st1), 'Stand W7: vermietet, mit einer ehemaligen Mieterin', st1.slice(0, 200));
    ok(/^gekündigt zum /.test(st2), 'Stand W2: gekündigt zum Mietende', st2);
    ok(/"st":"Leerstand/.test(st3), 'Stand ohne Mietvertrag: Leerstand', st3);
    const v0 = ev('XV.Vermietung("Mieterwechsel")'), p0 = ev('pers(L("objekte").find(o=>o.id=="o1"),"Mieter")'), m0 = ev('mvView()');
    ok(/Tim Test/.test(v0) && !/Vera Vormieterin/.test(v0) && /ehemalige Mieter anzeigen/.test(v0) && /mwJournal/.test(v0) && /Kündigung erfassen/.test(v0), 'Mieterwechsel-Ansicht zeigt aktuelle Mieter, blendet ehemalige aus, bietet Journal und Kündigung', v0.length);
    ok(/Tim Test/.test(p0) && !/Vera Vormieterin/.test(p0) && /mwJz/.test(p0), 'Objekt › Mieter blendet ehemalige Mieter ohne Häkchen aus und hat den Journal-Knopf');
    ok(!/Beendete Mietverträge \(Archiv\)/.test(m0) && /ehemalige Mieter anzeigen/.test(m0), 'Mietverträge: Archiv ohne Häkchen ausgeblendet');
    ev('S.mwAlt=true');
    const v1 = ev('XV.Vermietung("Mieterwechsel")'), p1 = ev('pers(L("objekte").find(o=>o.id=="o1"),"Mieter")'), m1 = ev('mvView()');
    ok(/Vera Vormieterin/.test(v1) && /Vera Vormieterin/.test(p1) && /Beendete Mietverträge \(Archiv\)/.test(m1), 'Mit Häkchen erscheinen ehemalige Mieter in allen drei Ansichten');
    ev('S.mwAlt=false');
    ok(ev('GR.Vermarktung.some(e=>e[0]=="Mieterwechsel")') === true && ev('GC.Vermarktung.Mieterwechsel') === 'Mietverhältnis' && /Tim Test/.test(ev('XV.Wechsel()')), 'Reiter „Mieterwechsel“ steht im Menü bei Mietverhältnis und rendert');
    const j = ev('mwJournalHtml("Haus A","W7")[1]');
    ok(/Mietbeginn: Tim Test/.test(j) && /Mietbeginn: Vera Vormieterin/.test(j) && /Auszug \/ Mietende: Vera Vormieterin/.test(j) && /Kaution zurückgezahlt/.test(j), 'Journal W7 zeigt Mietbeginn, Auszug und Kautionsrückzahlung', j.slice(0, 300));
    ok(/Übergabe \(Auszug\): Vera Vormieterin/.test(j) && /Protokoll unterschrieben am 30\.12\.2019/.test(j) && /Zähler: Strom 12345/.test(j) && /2 Schlüssel/.test(j) && /1 Raum\/Räume mit Mängeln/.test(j), 'Journal zeigt die Übergabe mit Protokoll, Zählern, Schlüsseln und Mängeln');
    ok(/ehemalig/.test(j) && /aktuell/.test(j), 'Mieterliste im Journal kennzeichnet aktuelle und ehemalige Mieter');
    const n0 = ev('mwEvents("Haus A","W7").length');
    ev('L("mwj").push({id:"n1",obj:"Haus A",einh:"W7",datum:"' + today + '",text:"Kellerschlüssel übergeben",von:"Admin"})');
    const j2 = ev('mwJournalHtml("Haus A","W7")[1]');
    ok(ev('mwEvents("Haus A","W7").length') === n0 + 1 && /Notiz: Kellerschlüssel übergeben/.test(j2) && /mwNoteDel/.test(j2), 'Eigene Notiz steht im Journal und lässt sich löschen');
    const tx = ev('(function(){let out="";const _x=xout;xout=function(t,x){out=x};mwText("Haus A","W7");xout=_x;return out})()');
    ok(/Kellerschlüssel übergeben/.test(tx) && tx.indexOf('Vera Vormieterin') < tx.indexOf('Kellerschlüssel'), 'Textausgabe des Journals ist chronologisch, älteste zuerst', tx.slice(0, 120));
    ev('D.mv=L("mv").filter(m=>!/^mw(Akt|Alt)1$/.test(m.id));D.zugaenge=L("zugaenge").filter(z=>!/^z(Akt|Alt)1$/.test(z.id));D.uebergaben=L("uebergaben").filter(u=>u.id!="ugAlt1");D.einheiten=L("einheiten").filter(e=>e.id!="eW7");D.mwj=[]');
  }
  /* 21. Portal-Schnittstelle über den Server: Ziele, Daten, Antwort übernehmen, überall deaktivieren, Ansicht */
  {
    ev(`L('expose').push({id:'exPt1',titel:'Portal-Test',typ:'Miete',oart:'Wohnung',str:'Weg',hnr:'1',plz:'10115',ort:'Berlin',flaeche:'70',zimmer:'3',preis:'800',nk:'150',ea_art:'nicht erforderlich'});const c=JSON.parse(JSON.stringify(ptCfg()));['is24','iw','ka','web'].forEach(k=>{c[k]=Object.assign({},c[k],{aktiv:true})});cfgSet('pt',c)`);
    ok(ev('ptSrv()') === false && ev('JSON.stringify(ptZiele())') === '["web"]', 'Ohne Server ist nur die eigene Website Ziel', ev('JSON.stringify(ptZiele())'));
    ok(/Übertragung mit einem Klick/.test(ev('ptView()')) && /eigenen Server/.test(ev('ptView()')), 'Portale-Seite erklärt ohne Server den Weg über den eigenen Server');
    ev(`window.hvPortale={calls:[],list:async()=>({konten:[{id:'a1',portal:'is24',portalName:'ImmoScout24',name:'IS Test',modus:'test',aktiv:true},{id:'a2',portal:'ka',portalName:'Kleinanzeigen',name:'KA',modus:'live',aktiv:false}],inserate:{},log:[]}),publish:async b=>{window.hvPortale.calls.push(b);return {ergebnis:{is24:{ok:true,st:b.aktion=='offline'?'deaktiviert':'online',pid:'T1',url:'https://www.immobilienscout24.de/expose/T1',test:true}}}}}`);
    await ev('ptSrvLoad(1)');
    ok(ev('ptSrv()') === true && ev('JSON.stringify(ptZiele())') === '["is24","web"]', 'Mit Server: Ziele sind Portale mit aktivem Server-Zugang plus eigene Website (Kleinanzeigen ausgeschaltet)', ev('JSON.stringify(ptZiele())'));
    const pd = ev('ptExData(L("expose").find(r=>r.id=="exPt1"))');
    ok(pd.id === 'exPt1' && pd.plz === '10115' && pd.preis === '800' && pd.ea_art === 'nicht erforderlich' && !('obj' in pd), 'Exposé-Daten für den Server: nur gefüllte Felder', pd);
    await ev('ptPublish("exPt1","online",null,1)');
    const pt = ev('L("expose").find(r=>r.id=="exPt1").pt');
    ok(pt.is24 && pt.is24.st === 'online' && pt.is24.pid === 'T1' && pt.is24.seit === today && pt.is24.test === true, 'Veröffentlichen: Status, Portal-Nr., Link und „seit“ aus der Serverantwort übernommen', pt.is24);
    ok(pt.web && pt.web.st === 'online' && pt.web.seit === today, 'Veröffentlichen: eigene Website gleich mit online', pt.web);
    const call = ev('window.hvPortale.calls[0]');
    ok(call.exid === 'exPt1' && call.aktion === 'online' && JSON.stringify(call.portale) === '["is24"]' && call.ex.titel === 'Portal-Test', 'Server bekommt Exposé-Nr., Aktion, Portale und Daten', call);
    ok(ev('bwListe().some(x=>x.id=="exPt1")') === true, 'Inserat erscheint auf der eigenen Website (/mieten)');
    await ev('ptPublish("exPt1","offline")');
    const pt2 = ev('L("expose").find(r=>r.id=="exPt1").pt');
    ok(pt2.is24.st === 'deaktiviert' && pt2.web.st === 'deaktiviert' && ev('window.hvPortale.calls.length') === 2 && ev('window.hvPortale.calls[1].aktion') === 'offline', 'Deaktivieren: überall gleichzeitig, auch auf der eigenen Website', [pt2.is24.st, pt2.web.st]);
    ok(ev('bwListe().some(x=>x.id=="exPt1")') === false, 'Inserat verschwindet von der eigenen Website');
    const ap = ev(`ptApply(L("expose").find(r=>r.id=="exPt1"),{is24:{ok:false,err:'Anlegen: 412 Pflichtfeld fehlt'}},'online',['is24'])`);
    ok(ap.ok === 0 && ap.bad.length === 1 && /412/.test(ap.bad[0]) && /412/.test(ev('L("expose").find(r=>r.id=="exPt1").pt.is24.err')), 'Ablehnung des Portals wird je Portal gemeldet und am Exposé gespeichert', ap);
    const pv = ev('ptView()');
    ok(pv.includes('IS Test') && /Überall veröffentlichen/.test(pv) && /412/.test(pv) && /Testmodus/.test(pv), 'Portale-Seite zeigt Server-Zugänge, Knöpfe, Testmodus-Hinweis und den Fehler', 0);
    ev(`L('expose').splice(L('expose').findIndex(r=>r.id=='exPt1'),1);delete window.hvPortale;PTS.konten=null;PTS.at=0`);
  }
  /* 22. Personal: Zeit je Ticket, Überstundenkonto, Kennzahl Umsatz je Stunde, Bonusbudget, Rollen */
  {
    const prevM = ev('addM(td().slice(0,7)+"-01",-1).slice(0,7)'), curM = today.slice(0, 7);
    ev(`L('ma').push({id:'maPk1',name:'Anna Test',r:{},sollw:40,ueVortrag:10,ueSeit:'${prevM}'},{id:'maPk2',name:'Ben Test',r:{},sollw:20});L('objekte').find(o=>o.id=='o1').vw='Anna Test';L('vertraege').push({id:'vtPk',obj:'Haus A',art:'MV',hon:500});L('zeit').push({id:'ztPk1',ma:'Anna Test',datum:'${today}',von:'08:00',bis:'16:30',pause:30},{id:'ztPk2',ma:'Ben Test',datum:'${today}',von:'09:00',bis:'13:00',pause:0});L('sonderhon').push({id:'shPk1',datum:'${today}',ma:'Ben Test',text:'Mieterwechsel',betrag:150},{id:'shPk2',datum:'${today}',obj:'Haus A',text:'Außerordentliche ETV',betrag:100});L('tickets').push({id:'tkPk1',titel:'Kennzahl-Ticket',typ:'Vorgang',st:'Offen'});L('tzeit').push({id:'tzPk1',tid:'tkPk1',ma:'Anna Test',datum:'${today}',min:90});L('uebst').push({id:'ubPk1',ma:'Anna Test',datum:'${today}',art:'ausgezahlt',std:4});S.pkv='${today}';S.pkb='${today}';S.pkBud='';S.pkArt='Umsatz je Stunde'`);
    const team = ev('pkTeam("Haus A")');
    ok(team.includes('Anna Test'), 'Objektteam von Haus A enthält den Verwalter', team);
    const rows = ev(`pkData('${today}','${today}')`), A = rows.find(r => r.n === 'Anna Test'), B = rows.find(r => r.n === 'Ben Test');
    ok(A && Math.abs(A.hon - 500 / team.length) < 0.01 && Math.abs(A.sonder - 100 / team.length) < 0.01 && A.std === 8 && A.tmin === 90, 'Kennzahl: Grundhonorar und Objekt-Sonderhonorar anteilig im Team, 8 Stunden gebucht, 90 Minuten auf Tickets', A);
    ok(B && B.hon === 0 && B.sonder === 150 && B.std === 4 && Math.abs(B.kz - 37.5) < 0.01, 'Kennzahl: Sonderhonorar mit Mitarbeiter direkt; 150 € ÷ 4 h = 37,50 €/h', B);
    ok(Math.abs(A.kz - A.umsatz / 8) < 0.01, 'Kennzahl = Umsatz ÷ gebuchte Stunden', [A.kz, A.umsatz]);
    const bo = ev(`pkBonus(1000,'Umsatz je Stunde',pkData('${today}','${today}'))`), bA = bo.find(b => b.ma === 'Anna Test'), bB = bo.find(b => b.ma === 'Ben Test'), kzSum = bo.reduce((a, b) => a + (b.kz || 0), 0);
    ok(Math.abs(bB.anteil - 37.5 / kzSum) < 0.0001 && Math.abs(bo.reduce((a, b) => a + b.betrag, 0) - 1000) < 0.05 && bA.betrag > bB.betrag === (A.kz > 37.5), 'Bonus: Anteil = eigene Kennzahl ÷ Summe der Kennzahlen, Budget vollständig verteilt', bo);
    const boU = ev(`pkBonus(1000,'Umsatz',pkData('${today}','${today}'))`), uSum = boU.reduce((a, b) => a + b.umsatz, 0);
    ok(Math.abs(boU.find(b => b.ma === 'Ben Test').anteil - 150 / uSum) < 0.0001, 'Bonus nach Umsatz: Anteil = eigener Umsatz ÷ Gesamtumsatz');
    ev("cfgSet('bonusGeprueft',true);S.pkBud='1000';pkBonusSave()");
    const bn = ev('L("bonus")[L("bonus").length-1]');
    ok(bn && bn.budget === 1000 && bn.art === 'Umsatz je Stunde' && bn.rows.length >= 2 && bn.von === today, 'Bonus festhalten speichert Zeitraum, Budget, Regel und Verteilung', bn && [bn.budget, bn.art, bn.rows.length]);
    ev(`pkBonusText('${bn.id}')`);
    const ue = ev('ukKonto("Anna Test")'), sollPrev = ev(`loData('${prevM}').find(r=>r.r.name=='Anna Test').soll`), sollCur = ev(`loData('${curM}').find(r=>r.r.name=='Anna Test').soll`);
    ok(ue.rows.length === 1 && ue.rows[0].m === prevM && Math.abs(ue.ue + sollPrev) < 0.01 && ue.aus === 4 && Math.abs(ue.saldo - (10 - sollPrev - 4)) < 0.01, 'Überstundenkonto: Vortrag + Minderstunden des Vormonats − Auszahlung', [ue.saldo, sollPrev]);
    ok(Math.abs(ue.lauf - (8 - sollCur)) < 0.01, 'Überstundenkonto: laufender Monat getrennt ausgewiesen', [ue.lauf, sollCur]);
    const ueB = ev('ukKonto("Ben Test")');
    ok(ueB.rows.length === 0 && ueB.saldo === 0, 'Überstundenkonto ohne „zählt seit“ beginnt im laufenden Monat mit 0');
    ok(ev('tkZeitSum("tkPk1")') === 90, 'Zeit je Ticket: Minuten werden je Vorgang summiert');
    ev('tko("tkPk1")');
    ev("D.me='Anna Test';tkZeit('tkPk1')");
    ok(ev('L("tzeit").length') === 1, 'Zeit buchen ohne Minuten legt nichts an');
    ev("D.me='Admin'");
    ok(ev('GR.Auswertung.some(e=>e[0]=="Kennzahlen")') && ev('GR.Zeiterfassung.some(e=>e[0]=="Überstunden")'), 'Reiter Kennzahlen (Auswertung) und Überstunden (Zeiterfassung) sind eingehängt');
    let pv = ev('pkView()'), uv = ev('ukView()');
    ok(/Anna Test/.test(pv) && /Ben Test/.test(pv) && /Bonusbudget/.test(pv) && /37,50/.test(pv), 'Kennzahlen-Seite (Admin) zeigt beide Mitarbeiter, Bonus und die Kennzahl', 0);
    ok(/Anna Test/.test(uv) && /Ben Test/.test(uv) && /Überstundenkonto/.test(uv) && /type="month"/.test(uv), 'Überstunden-Seite (Admin) zeigt alle Konten mit Vortrag und „zählt seit“ bearbeitbar', 0);
    ev("D.me='Anna Test'");
    pv = ev('pkView()'); uv = ev('ukView()');
    ok(/Nur für den Admin/.test(pv) && !/Ben Test/.test(pv), 'Kennzahlen sind für Mitarbeiter gesperrt', 0);
    ok(/Anna Test/.test(uv) && !/Ben Test/.test(uv) && /Verwendung/.test(uv) && !/type="month"/.test(uv), 'Mitarbeiter sehen nur das eigene Überstundenkonto, ohne Bearbeitung', 0);
    ev(`D.me='';D.ma=L('ma').filter(m=>!/^maPk/.test(m.id));delete L('objekte').find(o=>o.id=='o1').vw;D.vertraege=L('vertraege').filter(v=>v.id!='vtPk');D.zeit=L('zeit').filter(z=>!/^ztPk/.test(z.id));D.sonderhon=[];D.tickets=L('tickets').filter(t=>t.id!='tkPk1');D.tzeit=[];D.uebst=[];D.bonus=[];S.pkv=S.pkb=null;cfgSet('bonusGeprueft',false)`);
  }
  /* 23. Datenübernahme: Eröffnungssalden je Einheit und Konto, Import-Vorlagen, Übernahme-Status */
  {
    const st = plus(-40), saldoAlt = ev('L("objekte").find(o=>o.name=="Haus A").saldo');
    ev(`S.o=null;cfgSet('esStichtag','${st}');L('esalden').push({id:'esT1',obj:'Haus A',einh:'W1',name:'Max Muster',datum:'${st}',betrag:450},{id:'esT2',obj:'Haus A',einh:'W2',name:'Erika Beispiel',datum:'${st}',betrag:-80},{id:'esT3',obj:'Haus A',konto:'Bank',datum:'${st}',betrag:12300},{id:'esT4',obj:'WEG B',konto:'Erhaltungsrücklage',datum:'${st}',betrag:50000},{id:'esT5',obj:'WEG B',konto:'Bank',datum:'${st}',betrag:7000})`);
    ok(ev('esArt(L("esalden").find(r=>r.id=="esT1"))') === 'Einheit' && ev('esArt(L("esalden").find(r=>r.id=="esT3"))') === 'Konto', 'Eröffnungssaldo: Einheit oder Konto wird aus den Feldern erkannt');
    const ap = ev('esApply()'), sv1 = ev('L("soll").filter(s=>s.esid)');
    ok(ap.n === 2 && sv1.length === 2 && sv1.every(s => s.art === 'Saldovortrag') && sv1.find(s => s.esid === 'esT1').betrag === 450 && sv1.find(s => s.esid === 'esT1').faellig === st && sv1.find(s => s.esid === 'esT1').einh === 'W1', 'Salden je Einheit werden als Sollstellung „Saldovortrag“ zum Stichtag eingestellt', [ap, sv1.length]);
    ok(sv1.find(s => s.esid === 'esT2').betrag === -80 && !!sv1.find(s => s.esid === 'esT2').bez, 'Guthaben wird als negativer Vortrag ohne offene Forderung geführt');
    const mg = ev('mahnG()');
    ok(mg.some(g => g.l.some(s => s.esid === 'esT1')) && !mg.some(g => g.l.some(s => s.esid === 'esT2')), 'Mahnwesen führt den Rückstand aus dem Altsystem, nicht das Guthaben', mg.length);
    ok(ev('L("objekte").find(o=>o.name=="Haus A").saldo') === '12300' && ev('L("objekte").find(o=>o.name=="Haus A").saldoDatum') === st && ap.k === 2, 'Banksaldo setzt den Kontostand des Objekts für die Liquidität', ap);
    ok(ev('esSum("WEG B","Erhaltungsrücklage")') === 50000 && ev('esSum("WEG B","Bank")') === 7000 && ev('esSum("Haus A","Erhaltungsrücklage")') === 0, 'Kontosalden je Objekt und Kontoart summiert');
    const nb = ev('L("buchungen").length');
    ev('vbGen("WEG B")');
    ok(ev('L("buchungen").length') === nb && ev('L("buchungen").some(b=>/^es\\|/.test(b.id))') === false, 'Vermögensbericht nutzt Bank und Rücklage aus den Eröffnungssalden, ohne Buchungen zu hinterlassen');
    const stt = ev('esStatus()'), rA = stt.rows.find(r => r.o === 'Haus A'), rB = stt.rows.find(r => r.o === 'WEG B');
    ok(rA && rA.bank && rA.ue === 2 && rA.sum === 370 && !rA.fehlt.includes('Banksaldo') && !rA.fehlt.includes('Rücklage') && rB && rB.bank && rB.rl && !rB.fehlt.includes('Mietverträge'), 'Übernahme-Status je Objekt: Bank, Rücklage, Salden je Einheit, Summe; WEG ohne Mietvertragspflicht, Mietobjekt ohne Rücklagepflicht', [rA, rB]);
    ev('L("esalden").find(r=>r.id=="esT1").betrag=0;esApply()');
    ok(ev('L("soll").filter(s=>s.esid=="esT1").length') === 0 && ev('L("soll").filter(s=>s.esid=="esT2").length') === 1, 'Saldo auf 0 entfernt den Vortrag wieder; andere bleiben');
    ev(`IM.tgt='esalden';IM.src='Sonstige / Excel / CSV';IM.head=['Objekt','Einheit','Mieter','Stichtag','Saldo'];IM.rows=[['Haus A','W9','Klara Test','01.11.2026','120,50']];IM.map={obj:0,einh:1,name:2,konto:-1,datum:3,betrag:4,text:-1};impgo()`);
    const imS = ev('L("soll").find(s=>s.name=="Klara Test"&&s.art=="Saldovortrag")');
    ok(imS && imS.betrag === 120.5 && imS.faellig === '2026-11-01' && ev('L("esalden").some(r=>r.name=="Klara Test"&&r.imp)'), 'Import „Eröffnungssalden“ legt den Saldo an und stellt ihn sofort ein', imS);
    ev('impun(L("importlog")[L("importlog").length-1].b)');
    ok(ev('L("esalden").some(r=>r.name=="Klara Test")') === false && ev('L("soll").some(s=>s.name=="Klara Test"&&s.art=="Saldovortrag")') === false, 'Rückgängig entfernt Saldo und Vortrag');
    ev(`IM.tgt='mv';IM.src='Haufe PowerHaus';IM.head=['Einheit','Vertragspartner','Vertragsbeginn','Kaltmiete','Kaution'];IM.rows=[['W1','A','01.01.2026','500','1500']];IM.map={einh:-1,mieter:-1,beginn:-1,miete:-1,kaution:-1};IM.vorlDone=''`);
    ok(ev('impVorlApply()') === 5 && ev('IM.map.mieter') === 1 && ev('impVorlApply()') === 0, 'Mitgelieferte Vorlage setzt die Spalten eines PowerHaus-Exports, nur einmal je Datei', ev('JSON.stringify(IM.map)'));
    ev('IM.map.mieter=0;impVorlSave()');
    ok(ev('impVorlGet("Haufe PowerHaus","mv").mieter') === 'Einheit' && ev('Object.keys(impVorl()).length') === 1, 'Gemerkte Zuordnung hat Vorrang vor den Startwerten');
    const ih = ev('imp()');
    ok(/Import-Vorlagen je Altprogramm/.test(ih) && /Vertragspartner/.test(ih) && /Eröffnungssalden zum Übernahme-Stichtag/.test(ih) && /Übernahme-Status/.test(ih) && /Übernahme-Stichtag/.test(ev('settings()')), 'Einstellungen zeigen Vorlagen, Eröffnungssalden, Status und Stichtag', 0);
    ev('impVorlDel("Haufe PowerHaus|mv")');
    ok(ev('Object.keys(impVorl()).length') === 0 && ev('impVorlGet("Haufe PowerHaus","mv").mieter') === 'Vertragspartner', 'Vorlage löschen fällt auf die Startwerte zurück');
    ev(`D.esalden=[];esApply();const o=L('objekte').find(o=>o.name=='Haus A');o.saldo=${JSON.stringify(saldoAlt)};delete o.saldoDatum;delete o.esDatum;cfgSet('esStichtag','');IM.tgt='objekte';IM.src=SRC[0];IM.head=[];IM.rows=[];IM.map={};IM.vorlDone=''`);
    ok(ev('L("soll").filter(s=>s.esid).length') === 0, 'Aufräumen: keine Vorträge mehr');
  }
  /* 24. GoBD: Festschreibung, Storno statt Löschen, Prüfsumme, Verfahrensdokumentation */
  {
    ev(`D.me='Admin';L('buchungen').push({id:'gbB1',obj:'Haus A',text:'Gartenpflege',datum:'2026-10-05',konto:'4200 Gartenpflege',betrag:'100'},{id:'gbB2',obj:'Haus A',text:'Später',datum:'2026-12-01',konto:'4200 Gartenpflege',betrag:'50'});L('rechnungen').push({id:'gbR1',obj:'Haus A',lief:'Gärtner',datum:'2026-10-01',betrag:100,status:'Offen'})`);
    ok(ev('festBis("Haus A")') === '' && ev('festIst("buchungen",L("buchungen").find(b=>b.id=="gbB1"))') === false, 'Ohne Festschreibung ist nichts gesperrt');
    const f1 = ev(`festRun('Haus A','2026-10-31','Monatsabschluss 10/2026')`);
    ok(f1 && f1.n >= 2 && f1.ids.includes('gbB1') && f1.ids.includes('gbR1') && !f1.ids.includes('gbB2') && /^[0-9a-f]{64}$/.test(f1.sha), 'Festschreibung erfasst Buchung und Rechnung bis zum Stichtag mit SHA-256, nicht die spätere Buchung', f1 && [f1.n, f1.sha.length]);
    ok(ev('festBis("Haus A")') === '2026-10-31' && ev('festBis("WEG B")') === '' && ev('festIst("buchungen",L("buchungen").find(b=>b.id=="gbB1"))') === true && ev('festIst("buchungen",L("buchungen").find(b=>b.id=="gbB2"))') === false, 'Sperre gilt je Objekt und nur bis zum Stichtag');
    ev('upd("buchungen","gbB1","betrag","5")');
    ok(ev('L("buchungen").find(b=>b.id=="gbB1").betrag') === '100', 'Festgeschriebene Buchung lässt sich nicht ändern');
    ev('del("rechnungen","gbR1")');
    ok(ev('L("rechnungen").some(r=>r.id=="gbR1")') === true, 'Festgeschriebene Rechnung lässt sich nicht löschen');
    ev('del("buchungen","gbB2")');
    ok(ev('L("buchungen").some(b=>b.id=="gbB2")') === false, 'Nicht festgeschriebene Buchung lässt sich löschen');
    const st = ev('festStorno2("gbB1")');
    ok(st && st.betrag === '-100' && st.storno === 'gbB1' && ev('L("buchungen").find(b=>b.id=="gbB1").storniert') === st.id && ev('festStorno2("gbB1")') === null, 'Storno erzeugt Gegenbuchung mit Verweis; Original bleibt und ist nur einmal stornierbar', st);
    let p = ev(`festPruef('${f1.id}')`);
    ok(p && p.ok === true && p.fehlt === 0, 'Prüfung nach Storno: Datensätze unverändert (Storno-Vermerk zählt nicht als Änderung)', p);
    ev('L("buchungen").find(b=>b.id=="gbB1").betrag="101"'); p = ev(`festPruef('${f1.id}')`);
    ok(p && p.ok === false, 'Prüfung erkennt eine nachträgliche Änderung', p);
    ev('L("buchungen").find(b=>b.id=="gbB1").betrag="100"');
    ev(`festRun('','2026-09-30','Alle Objekte')`);
    ok(ev('festBis("WEG B")') === '2026-09-30' && ev('festBis("Haus A")') === '2026-10-31', 'Festschreibung für alle Objekte gilt überall; je Objekt zählt der spätere Stichtag');
    const vt = ev('vdText()');
    ok(/Verfahrensdokumentation nach GoBD/.test(vt) && /Test-Verwaltung GmbH/.test(vt) && /Monatsabschluss 10\/2026/.test(vt) && /5\. Internes Kontrollsystem/.test(vt) && /erste Fassung/.test(vt), 'Verfahrensdokumentation enthält Firma, Festschreibungen und alle sechs Abschnitte', vt.slice(0, 120));
    const v = ev('vdMake()');
    ok(v && /^[0-9a-f]{64}$/.test(v.sha) && ev('L("vdok").length') === 1 && /Fassungen dieser Dokumentation/.test(ev('vdText()')) && ev('vdText()').indexOf('erste Fassung') < 0, 'Fassung wird mit Prüfsumme gespeichert und in der nächsten Fassung aufgeführt');
    ev(`S.gobdChk={['${f1.id}']:festPruef('${f1.id}')}`);
    const gv = ev('gobdView()');
    ok(/Festschreibung \(GoBD\)/.test(gv) && /Monatsabschluss 10\/2026/.test(gv) && /unverändert/.test(gv) && /Verfahrensdokumentation/.test(gv) && ev('GR["Büro"].some(e=>e[0]=="GoBD")'), 'GoBD-Seite zeigt Festschreibungen mit Prüfergebnis, Fassungen und ist unter Büro eingehängt', 0);
    ev("D.me='Anna'");
    ok(/Nur für den Admin/.test(ev('gobdView()')) && ev("festRun('Haus A','2026-11-30','x')") === undefined && ev('L("fest").length') === 2, 'Nur der Admin sieht die Seite und schreibt fest');
    ev(`D.me='';D.fest=[];D.vdok=[];S.gobdChk=null;D.buchungen=L('buchungen').filter(b=>!/^gbB/.test(b.id)&&b.storno!='gbB1');D.rechnungen=L('rechnungen').filter(r=>r.id!='gbR1')`);
    ok(ev('L("buchungen").some(b=>b.storno=="gbB1")') === false && ev('festBis("Haus A")') === '', 'Aufräumen');
  }
  /* 25. Virtuelle und hybride Eigentümerversammlung (§ 23 WEG) */
  {
    ev(`D.me='Admin';L('etv').push({id:'et6',obj:'WEG B',datum:plus(10),typ:'ordentlich',ort:'Saal',form:'Hybrid',st:'eingeladen'});L('tops').push({id:'tp6',text:'Dachsanierung beauftragen',etv:lab(L('etv').find(e=>e.id=='et6')),inv:1})`.replace('plus(10)', JSON.stringify(plus(10))));
    let b = ev('evBasis(L("etv").find(e=>e.id=="et6"))');
    ok(b && b.ok === false && /§ 23 Abs. 1 Satz 2/.test(b.why[0]), 'Hybrid ohne Beschluss: Warnung mit § 23 Abs. 1 Satz 2 WEG', b && b.why);
    ev(`L('beschl').push({id:'bs6',obj:'WEG B',top:'TOP 4',datum:${JSON.stringify(plus(-200))},text:'Die Eigentümer dürfen an Versammlungen online per Videokonferenz teilnehmen.',erg:'angenommen'})`);
    b = ev('evBasis(L("etv").find(e=>e.id=="et6"))');
    ok(b && b.ok === true && b.b.id === 'bs6', 'Beschluss über Online-Teilnahme wird als Grundlage erkannt');
    /* andere Versammlungen von WEG B aus dem Jahr schieben, sonst hängt das Ergebnis vom Tagesdatum ab (Jahreswechsel) */
    ev('L("etv").filter(e=>e.obj=="WEG B"&&e.id!="et6").forEach(e=>{e._d=e.datum;e.datum="1999-01-01"})');
    ev('L("etv").find(e=>e.id=="et6").form="Online"'); b = ev('evBasis(L("etv").find(e=>e.id=="et6"))');
    ev('L("etv").filter(e=>e._d).forEach(e=>{e.datum=e._d;delete e._d})');
    ok(b && b.ok === false && /§ 23 Abs. 1a/.test(b.why[0] || '') === false && b.why.some(w => /§ 48 Abs. 6/.test(w)), 'Rein virtuell: Beschluss gilt, aber Hinweis auf jährliche Präsenzversammlung bis 2028', b && b.why);
    ev('L("etv").find(e=>e.id=="et6").form="Hybrid";S.ev="et6"');
    const vv = ev('evView()');
    ok(/Online-Teilnahme \(Hybrid, § 23 WEG\)/.test(vv) && /Grundlage: Beschluss vom/.test(vv) && /Anna Eigner/.test(vv) && /<option value="o"[^>]*>online/.test(vv) && vv.indexOf('Online-Teilnahme (Hybrid') < vv.indexOf('2 · Anwesenheit'), 'Versammlungsansicht zeigt Online-Karte vor der Anwesenheit mit Option „online“');
    ev(`eingang([{id:'tn1',quelle:'system',typ:'teilnahme',eid:'et6',zid:'z1',v:'ja'},{id:'tn2',quelle:'system',typ:'teilnahme',eid:'et6',zid:'z2',v:'nein'}])`);
    ok(ev('L("etv").find(e=>e.id=="et6").online.z1.v') === 'ja' && ev('L("etv").find(e=>e.id=="et6").online.z2.v') === 'nein' && ev('L("posteingang").filter(p=>/Online-Teilnahme/.test(p.betr)).length') >= 1, 'Teilnahme-Meldungen aus dem Portal werden vermerkt');
    ev('evOnAnw("et6")');
    ok(ev('L("etv").find(e=>e.id=="et6").anw["zz1"].da') === 'o' && ev('L("etv").find(e=>e.id=="et6").anw["zz2"]') === undefined && ev('evStat(L("etv").find(e=>e.id=="et6")).da') === 1, 'Angemeldete werden als online anwesend gezählt (eine von zwei Einheiten)');
    const a = ev('evAbStart("et6",1,"Dach sanieren für 80.000 €")');
    ok(a && a.st === 'offen' && a.etv === 'et6' && a.top === 1 && /^TOP 1: Dachsanierung/.test(a.titel) && a.bis === plus(10) && ev('evAbStart("et6",1,"x")') === null, 'Online-Abstimmung je TOP startet, läuft bis zum Versammlungstag, nur eine gleichzeitig', a);
    ev(`eingang([{id:'st1',quelle:'system',typ:'stimme',aid:'${a.id}',zid:'z1',v:'ja'},{id:'st2',quelle:'system',typ:'stimme',aid:'${a.id}',zid:'z2',v:'nein'}])`);
    let r = ev(`abErg(L('abstimm').find(x=>x.id=='${a.id}'))`);
    ok(r.ja === 1 && r.nein === 1 && r.abg === 2, 'Portal-Stimmen laufen in die Versammlungs-Abstimmung', r);
    ev(`evAbEnde('${a.id}')`);
    ok(ev(`L('abstimm').find(x=>x.id=='${a.id}').st`) === 'beendet' && ev('L("beschl").filter(b=>b.obj=="WEG B").length') === 1, 'Beenden schließt die Online-Abstimmung ohne eigenen Eintrag in der Beschluss-Sammlung');
    /* Formularfelder und Dialog-Anhang nachbilden: das Stub-Dokument hält keine Werte */
    ev(`window._F={};['evb_ja','evb_nein','evb_enth','evb_erg','evb_msg','evb_text','enl'].forEach(k=>_F[k]={value:'',dataset:{},textContent:''});_F.evb_top={value:'1'};_F.evb_verk={checked:true};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});window._mo='';window._ma=moAppend;moAppend=h=>{_mo+=h}`);
    ev('evBe("et6","")');
    ok(/Online-Stimmen aus dem Portal/.test(ev('_mo')) && /1 Ja · 1 Nein/.test(ev('_mo')), 'Beschluss-Dialog zeigt die Online-Stimmen', ev('_mo').slice(0, 200));
    ev(`$('evb_ja').value='3';$('evb_nein').value='0';evBeOnl('${a.id}');`);
    ok(ev('$("evb_ja").value') === '4' && ev('$("evb_nein").value') === '1' && ev('$("evb_erg").value') === 'angenommen', 'Übernehmen addiert Online-Stimmen zu den Saalstimmen und schlägt das Ergebnis vor', [ev('$("evb_ja").value'), ev('$("evb_nein").value')]);
    ev(`$('evb_text').value='Dach sanieren für 80.000 €';evBeOk('et6','')`);
    const ns = ev('evNsText(L("etv").find(e=>e.id=="et6"),null)');
    ok(/hybride Versammlung mit Online-Teilnahme \(§ 23 Abs. 1 Satz 2 WEG\), Grundlage: Beschluss vom/.test(ns) && /Online teilgenommen: 1 Einheiten/.test(ns) && /Online-Stimmen wurden über das Eigentümerportal/.test(ns) && /Ja 4 · Nein 1/.test(ns), 'Niederschrift nennt Form, Grundlage, Online-Teilnahme und das Gesamtergebnis', ns.split('\n').filter(l => /Form der|Online|Abstimmung:/.test(l)));
    ev(`L('etv').find(e=>e.id=='et6').vlink='https://meet.example.org/weg-b';L('etv').find(e=>e.id=='et6').vhin='Kennwort 1234';inv('et6')`);
    ok(/Zugangsdaten zur Online-Teilnahme einfügen/.test(ev('_mo')), 'Einladung bietet die Zugangsdaten an', ev('_mo').slice(-200));
    ev("_F.enl.value='Sehr geehrte Damen und Herren,\\n\\nhiermit lade ich ein.\\n\\nMit freundlichen Grüßen\\nVerwaltung'");
    ev('evLinkIns("et6")');
    ok(/https:\/\/meet\.example\.org\/weg-b – Kennwort 1234/.test(ev('$("enl").value')), 'Zugangsdaten stehen in der Einladung', ev('$("enl").value').slice(-300));
    ev("document=_doc;moAppend=_ma;_mo=''");
    /* Portaldaten des Servers: Versammlung, Link und Tagesordnung für den Eigentümer */
    const Dsrv = ev('JSON.stringify({zugaenge:L("zugaenge"),objekte:L("objekte"),etv:L("etv"),tops:L("tops"),abstimm:L("abstimm"),unterlagen:[],brett:[],tickets:[],zaehler:[],verbrauch:[]})');
    const pd = Core.portalData(JSON.parse(Dsrv), 'z1');
    ok(pd && pd.versammlungen && pd.versammlungen.length === 1 && pd.versammlungen[0].id === 'et6' && pd.versammlungen[0].link === 'https://meet.example.org/weg-b' && pd.versammlungen[0].tops[0] === 'Dachsanierung beauftragen' && pd.versammlungen[0].meine === 'ja' && pd.versammlungen[0].form === 'Hybrid', 'Server-Portaldaten enthalten die Online-Versammlung mit Link, Tagesordnung und eigener Anmeldung', pd && pd.versammlungen);
    ok(Core.portalData(JSON.parse(Dsrv), 'z3').versammlungen.length === 0, 'Mieter sehen keine Eigentümerversammlung');
    ev(`document.getElementById('mo').innerHTML='';S.ev=null;D.me='';D.etv=L('etv').filter(e=>e.id!='et6');D.tops=L('tops').filter(t=>t.id!='tp6');D.beschl=L('beschl').filter(b=>b.id!='bs6');D.abstimm=L('abstimm').filter(a=>a.etv!='et6');D.posteingang=L('posteingang').filter(p=>!/Online-Teilnahme|Stimme: TOP 1/.test(p.betr||''))`);
    ok(ev('L("etv").length') === 1 && ev('L("abstimm").filter(a=>a.etv).length') === 0, 'Aufräumen');
  }
  /* 26. Browser-Erweiterung: Statusmeldung aus der Ausfüllhilfe */
  {
    ev(`L('expose').push({id:'ex26',titel:'2-Zimmer-Wohnung',obj:'Haus A',einh:'W2',typ:'Miete',oart:'Wohnung',preis:'600',pt:{}})`);
    ev(`eingang([{id:'xs1',quelle:'system',typ:'extstatus',exid:'ex26',portal:'iw',st:'online',pid:'2abcd3ef',url:'https://www.immowelt.de/expose/2abcd3ef',wer:'Anna Test'}])`);
    const pt = ev('L("expose").find(x=>x.id=="ex26").pt.iw');
    ok(pt && pt.st === 'online' && pt.pid === '2abcd3ef' && /immowelt/.test(pt.url) && pt.seit === today && pt.via === 'Erweiterung', 'Meldung „veröffentlicht“ setzt das Portal am Exposé auf online mit Nr., Link und Datum', pt);
    ok(ev('L("posteingang").some(p=>/Immowelt: 2-Zimmer-Wohnung veröffentlicht \\(Nr\\. 2abcd3ef\\)/.test(p.betr))'), 'Posteingang vermerkt die Meldung');
    ev(`eingang([{id:'xs2',quelle:'system',typ:'extstatus',exid:'ex26',portal:'iw',st:'deaktiviert',wer:'Anna Test'},{id:'xs3',quelle:'system',typ:'extstatus',exid:'fehlt',portal:'iw',st:'online'},{id:'xs4',quelle:'system',typ:'extstatus',exid:'ex26',portal:'xx',st:'online'}])`);
    const pt2 = ev('L("expose").find(x=>x.id=="ex26").pt');
    ok(pt2.iw.st === 'deaktiviert' && pt2.iw.seit === '' && !pt2.xx, 'Meldung „deaktiviert“ wirkt; unbekanntes Exposé oder Portal wird ignoriert', pt2);
    ok(/Browser-Erweiterung/.test(ev('SCH.Vermarktung')) && typeof ev('ptExtHint') === 'function' && /Ohne Portalvertrag/.test(ev('ptExtHint()')), 'Hilfetext und Hinweis am Exposé vorhanden');
    ev(`D.expose=L('expose').filter(x=>x.id!='ex26');D.posteingang=L('posteingang').filter(p=>!/Immowelt: 2-Zimmer/.test(p.betr||''))`);
    ok(ev('L("expose").some(x=>x.id=="ex26")') === false, 'Aufräumen');
  }
  /* 27. Assistent: Katalog, Stichwortsuche, Wege */
  {
    const kat = ev('JSON.stringify({n:HIW.length,ids:HIW.map(w=>w.id),dupl:HIW.length-new Set(HIW.map(w=>w.id)).size,leer:HIW.filter(w=>!w.t||!w.st.length).length})');
    const K = JSON.parse(kat);
    ok(K.n >= 30 && K.dupl === 0 && K.leer === 0, 'Assistent: Katalog mit eindeutigen, vollständigen Wegen', K);
    const unauf = ev('JSON.stringify(hiWege().filter(w=>w.st.some(s=>s.a&&!hiPart(s))).map(w=>w.id))');
    ok(unauf === '[]', 'Assistent: jeder Navigationsschritt führt zu einem vorhandenen Bereich und Unterpunkt', unauf);
    const fehlt = ev('JSON.stringify(HIW.filter(w=>!w.adm&&!hiWege().some(x=>x.id==w.id)).map(w=>w.id))');
    ok(fehlt === '[]', 'Assistent: alle Anleitungen sind für den Admin erreichbar', fehlt);
    const such = q => ev(`(hiSuche(${JSON.stringify(q)},3)[0]||{}).id`);
    const fall = [['Wie verschicke ich eine Mahnung?','mahnen'],['Nebenkostenabrechnung machen','bka'],['Kontoauszug einlesen','kontoauszug'],['wo trage ich einen Zählerstand ein','zaehler'],['neuen Mieter suchen','neuvermietung'],['Backup','sicherung'],['Miete per Lastschrift abbuchen','lastschrift'],['Kündigung eines Mieters','kuendigung']];
    const fx = fall.filter(([q, id]) => such(q) !== id).map(([q, id]) => q + ' → ' + such(q) + ' statt ' + id);
    ok(fx.length === 0, 'Assistent: Freitext findet die passende Anleitung', fx);
    ok(ev('hiSuche("xyz quatsch").length') === 0 && ev('hiSuche("wie mache ich").length') === 0, 'Assistent: Unsinn und reine Füllwörter finden nichts');
    ev(`S.t='Wissen';S.s.Wissen='Nachschlagen';S.set=false;S.o=null;R();hiGo({a:'Finanzen',l:'Mahnwesen'})`);
    ok(ev('S.t') === 'Zahlungen' && ev('S.s.Zahlungen') === 'Mahnwesen' && ev('hiIst({a:"Finanzen",l:"Mahnwesen"})') === true, 'Assistent: „Für mich klicken“ öffnet Bereich und Unterpunkt', [ev('S.t'), ev('S.s.Zahlungen')]);
    ev(`hiGo({a:'Vermietung',l:'Kündigungen'})`);
    ok(ev('S.t') === 'Vermarktung' && ev('gCur("Vermarktung")[0]') === 'Kündigungen', 'Assistent: Unterpunkte in Gruppen werden ebenso angesteuert', [ev('S.t'), ev('gCur("Vermarktung")[0]')]);
    const op = ev('(()=>{try{hiOpen();hiStart("mahnen");const r=HIA.w&&HIA.w.id;hiEnd();return r}catch(e){return "Fehler: "+e.message}})()');
    ok(op === 'mahnen', 'Assistent: Fenster „Wie mache ich …?“ und Start eines Weges ohne Fehler', op);
    ev(`document.getElementById('mo').innerHTML='';hiEnd();S.t='Tickets';R()`);
  }
  /* 28. KI-Stufen: Vorschlag für Rechnungen, Anschluss für den Assistenten (KI hier nachgebildet) */
  {
    ev(`window._plai=PL.ai;window._kij=null;PL.ai=async()=>({text:''});PL.ai.json=async p=>{window._kip=p;return window._kij};
      L('rechnungen').push({id:'kir1',lief:'Neu GmbH',nr:'1',betrag:'100',rtx:'Wartung',zst:'pruefen',zgr:['Objekt unklar'],obj:'',konto:''},{id:'kir2',lief:'Neu2 GmbH',nr:'2',betrag:'50',rtx:'x',zst:'pruefen',zgr:['Lieferant unbekannt'],obj:'',konto:''})`);
    const o0 = ev("L('objekte')[0].name"), k0 = ev("(k=>k.nr+' '+k.bez)(L('konten').filter(k=>!k.obj)[0])");
    ev(`window._kij={objekt:'Erfundene Straße 1',konto:'9999 Gibt es nicht',grund:'?'}`);
    ok(await ev("riKi(riSel('kir1'),1)") === false && !ev("riSel('kir1').vo") && ev("riSel('kir1').zst") === 'pruefen', 'KI: Vorschlag außerhalb der Listen wird verworfen');
    ev(`window._kij={objekt:${JSON.stringify(o0)},konto:${JSON.stringify(k0)},grund:'laut Text'}`);
    const r1 = await ev("riKi(riSel('kir1'),1)"), R1 = JSON.parse(ev("JSON.stringify(riSel('kir1'))"));
    ok(r1 === true && R1.vo === o0 && R1.vk === k0 && R1.zst === 'vorschlag' && !R1.obj && !R1.konto && R1.zwhy.some(x => /^KI-Vorschlag/.test(x)), 'KI: gültiger Vorschlag wird als Vorschlag markiert, nicht übernommen', R1);
    ok(/Objekte:/.test(ev('window._kip')) && ev('window._kip').includes(o0) && /als JSON/.test(ev('window._kip')), 'KI: Anfrage enthält die Listen und verlangt JSON');
    await ev("riKi(riSel('kir2'),1)");
    ok(ev("riSel('kir2').zst") === 'pruefen' && ev("riSel('kir2').vk") === k0, 'KI: unbekannter Lieferant bleibt „prüfen“, auch mit Vorschlag');
    ok(!/riKiB\('kir1'\)/.test(ev("riRow(riSel('kir1'),'vorschlag')")) && /riKiB/.test(ev("riRow(Object.assign({},riSel('kir1'),{kiO:'',kiK:''}),'vorschlag')")) && !/riKiB/.test(ev("riRow(riSel('kir1'),'auto')")), 'KI: Knopf „KI fragen“ nur ohne Zuordnung und ohne KI-Vorschlag');
    ev(`window._kij={id:'mahnen'}`);
    ok(await ev("window.hvKiWeg('Mieter zahlt nicht, was tun?')") === 'mahnen' && /Welche dieser Anleitungen/.test(ev('window._kip')), 'KI: Assistent bildet eine freie Frage auf eine Anleitung ab');
    ev("PL.ai=null");
    ok(/Claude-Artefakt/.test(ev('kiNA()')), 'KI: ohne KI ehrlicher Hinweis');
    ev(`PL.ai=window._plai;D.rechnungen=L('rechnungen').filter(r=>!/^kir/.test(r.id))`);
  }
  /* 22. Vermarktungsobjekte ohne Verwaltung (Maklergeschäft) und automatische Provisionsrechnung */
  {
    const snap = ev('JSON.stringify({firma:D.firma||{},hr:D.hr||null,ak:D.ak||{},tickets:L("tickets"),ausg:L("ausg"),rechnungen:L("rechnungen")})');
    ev(`L('expose').push({id:'voT1',titel:'Villa Testweg 9',typ:'Kauf',oart:'Haus',str:'Testweg',hnr:'9',plz:'30159',ort:'Hannover',preis:'450000',ag:'Erika Verkäuferin',agk:'erika@example.org',st:'in Vermarktung',ea_art:'nicht erforderlich'})`);
    ok(ev('vob().includes("Villa Testweg 9") && !ob().includes("Villa Testweg 9") && vob().slice(0,ob().length).join("|")===ob().join("|")'), 'Vermarktungsobjekt steht in der Objektauswahl hinter den verwalteten Objekten', ev('vob()'));
    ev('L("expose").find(r=>r.id=="voT1").st="archiviert"');
    ok(!ev('vob().includes("Villa Testweg 9")'), 'Archivierte Vermarktungsobjekte verschwinden aus der Auswahl');
    ev('L("expose").find(r=>r.id=="voT1").st="in Vermarktung"');
    ok(/<datalist[^>]*>[\s\S]*Villa Testweg 9/.test(ev('inp("besicht",{k:"obj",l:"Objekt",t:"list",o:vob})')), 'Eingabefeld mit Vorschlagsliste bietet das Vermarktungsobjekt an');
    ok(/<input type="date"[^>]*onchange="upd\('provisionen'/.test(ev('cell("provisionen",{id:"x1",unterschr:""},{k:"unterschr",t:"edate"})')) && /<input type="text"[^>]*value="Kurt"/.test(ev('cell("provisionen",{id:"x1",zname:"Kurt"},{k:"zname",t:"edit"})')), 'Zeilenfelder (edit, edate) sind in der Tabelle änderbar');
    const exv = ev('exView()');
    ok(/nur Vermarktung/.test(exv) && /Erika Verkäuferin/.test(exv) && /voAkte\('voT1'\)/.test(exv), 'Exposé-Liste kennzeichnet Objekte ohne Verwaltung, nennt den Auftraggeber und bietet die Akte');
    ev('voMv("voT1")');
    const mv = ev('L("maklervertr").find(m=>m.exid=="voT1")');
    ok(mv && mv.obj === 'Villa Testweg 9' && mv.art === 'Verkauf' && mv.ag === 'Erika Verkäuferin', 'Maklervertrag aus der Akte übernimmt Objekt, Art und Auftraggeber', mv);
    ev('voProv("voT1")');
    const pv = ev('L("provisionen").find(p=>p.exid=="voT1")');
    ok(pv && pv.titel === 'Villa Testweg 9' && pv.art === 'Verkauf' && pv.basis === '450000' && pv.zahler === 'Käufer', 'Provision aus der Akte: Verkauf, Kaufpreis als Grundlage, Käufer zahlt', pv);
    const ak = ev('(function(){const d0=document;let out="";const moEl={set innerHTML(v){out=v},get innerHTML(){return out},remove(){},querySelector(){return d0.querySelector()}};document=new Proxy({},{get(t,k){if(k=="getElementById")return id=>id=="mo"?moEl:d0.getElementById(id);const v=d0[k];return typeof v=="function"?v.bind(d0):v}});try{voAkte("voT1")}finally{document=d0}return out})()');
    ok(/Erika Verkäuferin/.test(ak) && /In die Verwaltung übernehmen/.test(ak) && /Vertrag noch nicht unterschrieben/.test(ak) && /Verkauf vom/.test(ak) && !/Maklervertrag anlegen/.test(ak), 'Vermarktungsakte zeigt Auftraggeber, Maklervertrag, Provisionsstand und die Übernahme', ak.slice(0, 200));
    ok(/Rechnungsempfänger/.test(ev('prFehlt(L("provisionen").find(p=>p.exid=="voT1")).join("|")')), 'Ohne Empfänger keine Rechnung: die fehlenden Angaben werden genannt');
    ev('D.firma=Object.assign({},D.firma,{name:"Test Hausverwaltung GmbH",strasse:"Verwalterweg 2",plz:"30159",ort:"Hannover",ustid:"DE123456789",tel:"0511 123",mail:"buero@example.org",iban:"DE89370400440532013000"});hrc().on=false');
    ev('(function(){const p=L("provisionen").find(p=>p.exid=="voT1");p.satz="3";p.zname="Kurt Käufer";p.zadr="Kaufweg 1, 30159 Hannover";p.zmail="kurt@example.org";p.unterschr=td()})()');
    ok(ev('prFehlt(L("provisionen").find(p=>p.exid=="voT1")).length') === 0, 'Mit Firmenangaben, Empfänger und Vertragsdatum ist die Provision rechnungsreif');
    ev('hrc().provAuto=false');
    ok(await ev('prRun()') === 0, 'Automatik ausgeschaltet: keine Rechnung');
    ev('hrc().provAuto=true');
    ok(await ev('prRun()') === 1 && await ev('prRun()') === 0, 'Automatik erzeugt genau eine Rechnung, kein Doppel beim zweiten Lauf');
    const a = ev('(function(){const p=L("provisionen").find(p=>p.exid=="voT1");return Object.assign({rgnr:p.rgnr,berechnet:p.berechnet},L("ausg").find(x=>x.id==p.rgid)||{})})()');
    ok(/^RE-\d{4}-\d{4}$/.test(a.nr) && a.nr === a.rgnr && a.berechnet === true && a.netto === '13500.00' && a.ust === '2565.00' && a.brutto === '16065.00' && a.empf === 'Kurt Käufer' && a.art === 'Provision', 'Rechnung: fortlaufende Nummer, 3 % von 450.000 € = 13.500 € netto, 19 % USt, Empfänger', { nr: a.nr, netto: a.netto, ust: a.ust, brutto: a.brutto, empf: a.empf });
    ok(/unitCode="C62"/.test(a.xml) && /Kurt Käufer/.test(a.xml) && /<cbc:StartDate>\d{4}-\d{2}-\d{2}<\/cbc:StartDate>/.test(a.xml) && /Kaufweg 1/.test(a.xml), 'E-Rechnung (XRechnung) mit Stückeinheit, Leistungsdatum und Anschrift');
    ok(/Leistungsdatum/.test(ev('hrHtml(L("ausg").find(x=>x.nr=="' + a.nr + '"))')) && /Kaufweg 1/.test(ev('hrText(L("ausg").find(x=>x.nr=="' + a.nr + '"))')) && /Rechnung RE-/.test(ev('hrText(L("ausg").find(x=>x.nr=="' + a.nr + '"))')), 'Lesbare Rechnung und Mailtext nennen Leistungsdatum, Nummer und Anschrift');
    ev('fa()');
    ok(ev('L("tickets").some(t=>t.auto=="pv|"+L("provisionen").find(p=>p.exid=="voT1").id)') && !ev('L("tickets").some(t=>t.auto=="p|"+L("provisionen").find(p=>p.exid=="voT1").id)'), 'Fristen-Automatik: Ticket zum Versand, kein Ticket „Rechnung stellen“ mehr');
    const h2 = ev('(function(){const d0=document;let out="";const moEl={set innerHTML(v){out=v},get innerHTML(){return out},remove(){},querySelector(){return d0.querySelector()}};document=new Proxy({},{get(t,k){if(k=="getElementById")return id=>id=="mo"?moEl:d0.getElementById(id);const v=d0[k];return typeof v=="function"?v.bind(d0):v}});try{xrg(L("provisionen").find(p=>p.exid=="voT1").id)}finally{document=d0}return out})()');
    ok(h2.includes(a.nr) && /Per E-Mail/.test(h2), '„Rechnung“ zeigt die erzeugte Rechnung mit Versand per E-Mail', h2.slice(0, 120));
    ev('xrgB(L("provisionen").find(p=>p.exid=="voT1").id)');
    ok(/bezahlt/.test(ev('provView()')) && /Provisionsrechnungen/.test(ev('provView()')), 'Zahlungseingang und Automatik-Einstellung stehen in der Provisionsliste');
    const o = ev('voUeber("voT1")');
    ok(o && o.name === 'Testweg 9, 30159 Hannover' && o.art === 'SEV' && o.eig === 'Erika Verkäuferin' && o.vorl === 1 && ev('L("expose").find(r=>r.id=="voT1").obj') === 'Testweg 9, 30159 Hannover' && !ev('vob().includes("Villa Testweg 9")'), 'Übernahme in die Verwaltung legt ein vorläufiges Objekt an und verknüpft das Exposé', o);
    ok(ev('voUeber("voT1")') === null, 'Eine zweite Übernahme passiert nicht');
    ev('D.objekte=L("objekte").filter(o=>o.name!="Testweg 9, 30159 Hannover");D.expose=L("expose").filter(r=>r.id!="voT1");D.maklervertr=L("maklervertr").filter(m=>m.exid!="voT1");D.provisionen=L("provisionen").filter(p=>p.exid!="voT1");D.inserate=L("inserate").filter(i=>i.exid!="voT1")');
    ev('(function(s){D.firma=s.firma;D.hr=s.hr;D.ak=s.ak;D.tickets=s.tickets;D.ausg=s.ausg;D.rechnungen=s.rechnungen;$("mo").innerHTML="";sv()})(' + snap + ')');
  }
  /* 23. Rechnungsnummern (Server oder lokal), Stornorechnung, Offene Posten mit Bankabgleich, Fotos am Exposé */
  {
    const snap = ev('JSON.stringify({firma:D.firma||{},hr:D.hr||null,ak:D.ak||{},tickets:L("tickets"),ausg:L("ausg"),rechnungen:L("rechnungen"),bank:L("bank")})');
    ev('D.firma=Object.assign({},D.firma,{name:"Test Hausverwaltung GmbH",strasse:"Verwalterweg 2",plz:"30159",ort:"Hannover",ustid:"DE123456789",tel:"0511 123",mail:"buero@example.org",iban:"DE89370400440532013000"});hrc().on=false;hrc().provAuto=true');
    /* Nummern: lokal fortlaufend, nie unter der höchsten bekannten Nummer; mit Server vom Server */
    ok(await ev('hrNummer("2030")') === 'RE-2030-0001', 'Erste Nummer eines Jahres ist 0001');
    ev('L("ausg").push({id:"nrT1",nr:"RE-2030-0007",datum:"2030-01-05",monat:"Provision",obj:"Alt",empf:"Alt",netto:"1.00",ust:"0.19",brutto:"1.19",art:"Provision",due:"2030-01-19",d:"{}"})');
    ok(await ev('hrNummer("2030")') === 'RE-2030-0008', 'Lokal: nächste Nummer liegt über der höchsten vorhandenen Rechnung, auch wenn der Zähler fehlte');
    const srvNr = await ev('(async()=>{const m0=PL.mode;PL.mode="db";window.hvNummer=async(r,y,min)=>({nr:min+5,text:r+"-"+y+"-"+String(min+5).padStart(4,"0"),min});try{return [await hrNummer("2031"),hrc().seq["2031"]]}finally{PL.mode=m0;delete window.hvNummer}})()');
    ok(srvNr[0] === 'RE-2031-0005' && srvNr[1] === 5, 'Mit Server kommt die Nummer vom Server und der Zähler folgt ihr', srvNr);
    /* Provision mit Rechnung, Bankabgleich gegen den Kontoauszug, Erinnerung, Storno */
    ev(`L('provisionen').push({id:'opP1',titel:'Haus Testallee 3',art:'Verkauf',basis:'300000',satz:'3',zahler:'Käufer',zname:'Karla Käuferin',zadr:'Kaufweg 2, 30159 Hannover',zmail:'karla@example.org',unterschr:td()})`);
    ok(await ev('prRun()') === 1, 'Rechnung für die Provision erzeugt');
    const nr = ev('L("provisionen").find(p=>p.id=="opP1").rgnr');
    ev('L("bank").push({id:"opB1",obj:"",datum:td(),betrag:10710,name:"K. Kaeuferin",vz:"Provision " + "' + nr + '".replace(/-/g," ") + " Testallee"},{id:"opB2",obj:"",datum:td(),betrag:10710,name:"Karla Kaeuferin",vz:"Ueberweisung"})');
    const m = ev('xmatch()');
    const a1 = ev('(function(){const p=L("provisionen").find(p=>p.id=="opP1");return L("ausg").find(x=>x.id==p.rgid)})()');
    ok(m.sure >= 1 && a1.bez === ev('td()') && a1.bezB === 'opB1' && ev('L("bank").find(b=>b.id=="opB1").ar') === a1.id, 'Überweisung mit Rechnungsnummer im Verwendungszweck (auch ohne Bindestriche) wird sicher zugeordnet', [m, a1.bez, a1.bezB]);
    ok(ev('opStatus(L("ausg").find(x=>x.id=="' + a1.id + '")).k') === 'bezahlt' && /bezahlt/.test(ev('opView()')), 'Offene Posten zeigen die Rechnung als bezahlt');
    ev('opBezX("' + a1.id + '")');
    ok(!ev('L("ausg").find(x=>x.id=="' + a1.id + '").bez') && !ev('L("bank").find(b=>b.id=="opB1").ar') && ev('bRest(L("bank").find(b=>b.id=="opB1"))') === 10710, 'Zahlung lösen nimmt die Zuordnung zurück, die Buchung ist wieder offen');
    ev('L("bank").find(b=>b.id=="opB1").ign=1');
    const m2 = ev('xmatch()');
    ok(m2.vor >= 1 && !ev('L("bank").find(b=>b.id=="opB2").vor') && ev('L("bank").find(b=>b.id=="opB2").arv') === a1.id, 'Gleicher Betrag mit passendem Namen wird als Vorschlag angeboten', m2);
    const opv = ev('opView()'), bkv = ev('(function(){const o=S.o;S.o="";try{return bankView()}finally{S.o=o}})()');
    ok(/Vorschläge aus dem Kontoauszug/.test(opv) && /Vorschlag: Rechnung/.test(bkv), 'Vorschlag erscheint in den Offenen Posten und im Kontoauszug des Geschäftskontos (ohne gewähltes Objekt)', { op: /Vorschläge aus dem Kontoauszug/.test(opv), bank: /Vorschlag: Rechnung/.test(bkv), arv: ev('L("bank").find(b=>b.id=="opB2").arv'), bankIds: ev('L("bank").filter(b=>!b.obj).map(b=>b.id).join()'), bk: bkv.slice(0, 300) });
    ev('xvorAll()');
    ok(ev('L("ausg").find(x=>x.id=="' + a1.id + '").bezB') === 'opB2' && ev('bRest(L("bank").find(b=>b.id=="opB2"))') === 0 && !/Vorschlag: Rechnung/.test(ev('bankView()')), 'Vorschlag übernommen: Buchung gilt als zugeordnet und verschwindet aus den offenen Buchungen');
    ev('opBezX("' + a1.id + '")');
    ev('L("ausg").find(x=>x.id=="' + a1.id + '").due="2020-01-01"');
    ok(ev('opStatus(L("ausg").find(x=>x.id=="' + a1.id + '")).k') === 'ueberfaellig' && /Ausgangsrechnungen überfällig/.test(ev('cockpit()')), 'Überfällige Rechnung steht im Cockpit');
    ev('opMahn("' + a1.id + '")');
    const mq = ev('S.mq?{to:S.mq.msgs[0].to,subj:S.mq.msgs[0].subj,body:S.mq.msgs[0].body}:null');
    ok(mq && mq.to === 'karla@example.org' && /Zahlungserinnerung/.test(mq.subj) && mq.body.includes(nr) && ev('L("ausg").find(x=>x.id=="' + a1.id + '").mahn') === 1, 'Zahlungserinnerung als E-Mail mit Rechnungsnummer, Mahnstufe 1', mq && mq.subj);
    ev('S.mq=null');
    const sid = await ev('hrStorno("' + a1.id + '","Testgrund")');
    const st = ev('(function(){const s=L("ausg").find(x=>x.id=="' + sid + '"),a=L("ausg").find(x=>x.id=="' + a1.id + '"),p=L("provisionen").find(p=>p.id=="opP1");return {snr:s.nr,sart:s.art,sbrutto:s.brutto,zu:s.zu,typ:/InvoiceTypeCode>384</.test(s.xml),ref:s.xml.includes("<cbc:ID>"+a.nr+"</cbc:ID>"),qty:/InvoicedQuantity unitCode="C62">-1</.test(s.xml),price:/PriceAmount currencyID="EUR">9000.00</.test(s.xml),astorno:a.storno,prgid:p.rgid,pauto:p.auto,pst:p.storni}})()');
    ok(/^RE-\d{4}-\d{4}$/.test(st.snr) && st.snr !== nr && st.sart === 'Storno' && st.sbrutto === '-10710.00' && st.zu === a1.id && st.typ && st.ref && st.qty && st.price && st.astorno === sid, 'Stornorechnung: eigene Nummer, negativer Betrag, Typ 384 mit Bezug, negative Menge statt negativem Preis', st);
    ok(st.prgid === '' && st.pauto === false && Array.isArray(st.pst) && st.pst.length === 1 && await ev('prRun()') === 0, 'Provision ist wieder frei, aber nicht mehr automatisch; Ursprungsrechnung gilt als storniert', [st.prgid, st.pauto, st.pst]);
    ok(ev('opStatus(L("ausg").find(x=>x.id=="' + a1.id + '")).k') === 'storniert' && ev('opStatus(L("ausg").find(x=>x.id=="' + sid + '")).k') === 'storno' && /Stornorechnung/.test(ev('hrHtml(L("ausg").find(x=>x.id=="' + sid + '"))')) && /Stornorechnung zu/.test(ev('hrText(L("ausg").find(x=>x.id=="' + sid + '"))')), 'Ansicht und Mailtext nennen die Stornierung');
    ok(/Offene Posten/.test(ev('JSON.stringify(SU.Verwaltungsvertrag)')) && /Offene Posten der Verwaltung/.test(ev('XV.Verwaltungsvertrag("Offene Posten")')), 'Offene Posten sind als Ansicht unter Firma erreichbar');
    /* Fotos und Grundrisse: Liste, Titelbild, OpenImmo-Anhänge, Exposé-PDF (ohne Bildverarbeitung bleibt das Vorschaubild) */
    ev(`L('expose').push({id:'exF1',titel:'Fototest',typ:'Miete',oart:'Wohnung',str:'Bildweg',hnr:'4',plz:'10115',ort:'Berlin',flaeche:'70',zimmer:'3',preis:'900',nk:'200',ea_art:'nicht erforderlich',txt:'Helle Wohnung',bilder:[{id:'b1',n:'kueche.jpg',art:'Foto',typ:'image/jpeg',th:'data:image/jpeg;base64,AAA',loc:1},{id:'b2',n:'grundriss.png',art:'Grundriss',typ:'image/png',th:'data:image/png;base64,BBB',loc:1,titel:'EG'},{id:'b3',n:'energie.pdf',art:'Dokument',typ:'application/pdf',th:'',loc:1}]})`);
    const bh = ev('exBildHtml("exF1",L("expose").find(r=>r.id=="exF1"))');
    ok(/★ Titelbild · kueche.jpg/.test(bh) && /grundriss.png/.test(bh) && /📄/.test(bh) && /type="file"/.test(bh), 'Bilderleiste zeigt Titelbild, Grundriss, Dokument und Upload');
    ok(/<td>2<\/td>/.test(ev('exView()')), 'Exposé-Liste zählt die Bilder');
    ev('(function(){const r=L("expose").find(r=>r.id=="exF1");r.bilder=r.bilder.concat([{id:"b4",n:"bad.jpg",art:"Foto",typ:"image/jpeg",th:"data:image/jpeg;base64,CCC",loc:1}]);const _o=exOpen;exOpen=function(){};try{exBildTitel("exF1","b4")}finally{exOpen=_o}})()');
    ok(ev('L("expose").find(r=>r.id=="exF1").bilder.map(b=>b.id).join()') === 'b4,b1,b2,b3', 'Titelbild wechseln schiebt das Foto nach vorn');
    const xml = ev('oiXml(L("expose").find(r=>r.id=="exF1"),"is24","CHANGE",[{pfad:"bild1.jpg",format:"jpg",gruppe:"TITELBILD",titel:"Bad"},{pfad:"bild2.png",format:"png",gruppe:"GRUNDRISS",titel:"EG"}])');
    ok(/<anhaenge><anhang location="EXTERN" gruppe="TITELBILD"><anhangtitel>Bad<\/anhangtitel><format>jpg<\/format><daten><pfad>bild1.jpg<\/pfad>/.test(xml) && /gruppe="GRUNDRISS"/.test(xml) && xml.indexOf('<anhaenge>') < xml.indexOf('<verwaltung_objekt>') && xml.indexOf('<anhaenge>') > xml.indexOf('</freitexte>'), 'OpenImmo-Datei führt die Bilder als Anhänge an der richtigen Stelle');
    ok(!/<anhaenge>/.test(ev('oiXml(L("expose").find(r=>r.id=="exF1"),"is24","CHANGE",[])')), 'Ohne Bilder keine Anhänge');
    const zip = await ev('exBilderZip(L("expose").find(r=>r.id=="exF1"))');
    ok(Array.isArray(zip.files) && zip.files.length === 0 && zip.meta.length === 0, 'Ohne Gerätespeicher bleibt die Zip-Datei ohne Bilder, die Übertragung bricht nicht ab');
    const pdf = await ev('(async function(){let out="";const _p=plPrint;plPrint=function(t,h){out=h};try{await exDruck("exF1")}finally{plPrint=_p}return out})()');
    ok(/Fototest/.test(pdf) && /900,00/.test(pdf) && /Bildweg 4, 10115 Berlin/.test(pdf) && /Helle Wohnung/.test(pdf) && (pdf.match(/<img /g) || []).length === 3 && /Grundriss|EG/.test(pdf) && /Energieausweis nicht erforderlich/.test(pdf) && /Test Hausverwaltung GmbH/.test(pdf), 'Exposé als PDF: Titel, Preis, Adresse, Text, Titelbild plus zwei Bilder, Energieausweis, Absender', pdf.slice(0, 200));
    ev('D.expose=L("expose").filter(r=>r.id!="exF1");D.provisionen=L("provisionen").filter(p=>p.id!="opP1")');
    ev('(function(s){D.firma=s.firma;D.hr=s.hr;D.ak=s.ak;D.tickets=s.tickets;D.ausg=s.ausg;D.rechnungen=s.rechnungen;D.bank=s.bank;S.mq=null;sv()})(' + snap + ')');
  }
  /* Sicherheit: Werte in Klick-Befehlen (jq) und Listen ohne Leserecht im Servermodus (plHid) */
  {
    const roh = 'Haus \'Am Park\' "x" </b><img src=x onerror=alert(1)> \\';
    const q = ev('jq(' + JSON.stringify(roh) + ')');
    const dec = String(q).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    ok(!/['"<>]/.test(q) && JSON.parse(dec) === roh, 'jq: Apostroph, Anführung und Tags bleiben ein einziger JS-Text im Attribut', q);
    ok(!/\\''\+esc\(|'\$\{esc\(/.test(html), 'Keine maskierten Werte mehr in \'…\' innerhalb von Klick-Befehlen');
    ok(ev('(()=>{window.HV_VERBORGEN=["selbst"];const vor=D.selbst;D.selbst=[{id:"zz1",name:"Bewerber"}];const o=plDiff();const r=!o.some(x=>x[0]=="selbst")&&D.selbst.length===0;window.HV_VERBORGEN=null;D.selbst=vor;return r})()') === true, 'Servermodus: Liste ohne Leserecht wird weder hochgeladen noch gelöscht');
  }
  /* ---- 24. Transaktionsjournal: alle geänderten Dokumente einer Runde als ein Paket, nach einem Verbindungsabbruch dieselbe Kennung; Kontoauszug nie doppelt ---- */
  {
    const r0 = ev('(()=>{const n0=L("bank").length,z={datum:"2026-02-03",betrag:12.34,name:"Testüberweisung Journal",vz:"Paket",kto:""};const r1=bankAdd([Object.assign({ref:"BANK-REF-1"},z)]),r2=bankAdd([Object.assign({},z,{ref:"BANK-REF-1",name:"Testueberweisung  Journal",vz:"PAKET Danke"})]),r3=bankAdd([z]),r4=bankAdd([Object.assign({},z,{ref:"BANK-REF-1",betrag:12.35})]);const n=L("bank").length-n0;D.bank=D.bank.filter(b=>!/BANK-REF-1/.test(b.ref||"")&&b.name!="Testüberweisung Journal");return [r1.n,r2.n,r3.n,r4.n,n]})()');
    ok(r0.join() === '1,0,0,1,2', 'Kontoauszug: dieselbe Bankreferenz oder derselbe Inhalt wird nicht zweimal eingelesen, ein anderer Betrag zur selben Sammelreferenz schon', r0);
    const st = new Core.Store(), ADMK = ev('ADMK');
    const dok = (k, t, items) => { const a = {}; let i = 0; for (const id in items) a[id] = [++i, items[id]]; return { k, t, j: JSON.stringify(a) }; };
    const D2 = Object.assign(JSON.parse(JSON.stringify(D)), { sys: { id: 'journaltest', init: '2026-01-01' } });
    for (const k of Object.keys(D2)) { const v = D2[k], col = ADMK.includes(k) ? 'c/' : 'd/';
      if (Array.isArray(v) && v.length && v.every(x => x && x.id != null)) { const m = {}; v.forEach(x => { m[String(x.id)] = x; }); st.set(col + k + '.a~0', dok(k, 'a', m), 'Test'); }
      else if (v && typeof v === 'object' && !Array.isArray(v)) st.set(col + k + '.m~0', dok(k, 'm', v), 'Test');
      else st.set(col + k + '.v~0', dok(k, 'v', { _: v }), 'Test'); }
    const db = Core.localDb(st, 'test', 'Test'), calls = [], orig = db.batch;
    db.batch = async (ops, tx) => { calls.push({ p: ops.map(o => o.p).sort(), tx }); if (calls.length === 1) throw Object.assign(new Error('Verbindung weg'), { code: 'unavailable' }); return orig(ops, tx); };
    const claude = { use: async n => n === 'db' ? db : n === 'user' ? { me: async () => ({ id: 'u1', name: 'Admin', isOwner: true, canEdit: true }), can: async () => true, profiles: async () => ({}) } : null };
    const aufgabe = '(()=>{bankAdd([{datum:"2026-02-03",betrag:12.34,name:"Testüberweisung Journal",vz:"Paket",kto:"",ref:"BANK-REF-2"}]);L("notizen").push({id:"jn1",text:"Journal"});cfgSet("journalTest",1);return L("bank").length})()';
    const hr = await Core.runHeadless({ html, store: st, hostGlobals: { claude }, fristen: false, mcp: async () => ({}), timeoutMs: 30000,
      evalFn: (c, s) => vm.runInContext(c, vm.createContext(s, { name: 'Hausverwaltung (Journal-Test)' }), { filename: 'index.html' }), tasks: [{ fn: 'eval', arg: aufgabe }] });
    ok(hr.ok && hr.nichtUebertragen === 0 && !hr.fehler, 'Lauf mit Datenbank: alles übertragen, kein Fehler', hr);
    ok(calls.length === 2 && calls[0].tx === calls[1].tx && /^t[a-z0-9]+\.[a-z0-9]+\.\d+$/.test(calls[1].tx), 'Nach dem Verbindungsabbruch wiederholt die App das Paket mit derselben Kennung', calls.map(c => c.tx));
    ok(calls.length === 2 && ['d/bank.a~0', 'd/notizen.a~0', 'c/cfg.m~0'].every(p => calls[1].p.includes(p)), 'Alle geänderten Dokumente einer Runde stehen in einem Paket', calls[1] && calls[1].p);
    const bd = st.get('d/bank.a~0'), cd = st.get('c/cfg.m~0'), nd = st.get('d/notizen.a~0');
    ok(bd && /BANK-REF-2/.test(bd.j) && cd && /journalTest/.test(cd.j) && nd && /jn1/.test(nd.j), 'Das Paket ist vollständig im Speicher angekommen');
  }
  /* ---- 25. E-Rechnung komplett: Regelprüfung (Auszug EN 16931/XRechnung), CII-Ausgabe, ZUGFeRD-PDF mit eingebettetem XML, Mailanhänge mit Versandprotokoll, Eingang mit Original und Rückweisung ---- */
  {
    const a = await ev('(async()=>{D.firma=Object.assign({},D.firma,{name:"Test Hausverwaltung GmbH",strasse:"Verwalterweg 2",plz:"30159",ort:"Hannover",ustid:"DE123456789",tel:"0511 123",mail:"buero@example.org",iban:"DE89370400440532013000"});const o={name:"Haus E25",radr:"Rechnungsweg 5, 30159 Hannover",eig:"WEG Haus E25",rmail:"weg@example.org"},i=hrMake({hon:"500"},o,"2026-01",await hrNummer()),id=uid();L("ausg").push({id,nr:i.nr,datum:i.datum,monat:"2026-01",obj:o.name,empf:i.b.name,netto:m2(i.netto),ust:m2(i.ust),brutto:m2(i.brutto),xml:i.xml,d:JSON.stringify({s:i.s,b:i.b,satz:i.satz,text:i.text,due:i.due,ziel:i.ziel,von:i.von,bis:i.bis,ref:i.ref})});return {id,nr:i.nr,brutto:m2(i.brutto)}})()');
    ok(a && /^RE-\d{4}-\d{4}$/.test(a.nr) && a.brutto === '595.00', 'Honorarrechnung für den Test erzeugt (500 € netto, 19 % USt)', a);
    const p1 = ev('xrPruef(L("ausg").find(x=>x.id=="' + a.id + '").xml)');
    ok(p1.ok && p1.syntax === 'UBL' && p1.nr === a.nr, 'Eigene XRechnung (UBL) besteht den Regelauszug ohne Befund', p1.fehler);
    const kaputt = ev('(()=>{const x=L("ausg").find(x=>x.id=="' + a.id + '").xml;return x.replace(/<cbc:BuyerReference>[^<]*<\\/cbc:BuyerReference>/,"").replace(/<cbc:PayableAmount currencyID="EUR">[^<]*</,"<cbc:PayableAmount currencyID=\\"EUR\\">1.00<").replace(/<cac:Contact>[\\s\\S]*?<\\/cac:Contact>/,"")})()');
    const p2 = ev('xrPruef(' + JSON.stringify(kaputt) + ')'), regeln = p2.fehler.map(f => f.r);
    ok(!p2.ok && regeln.includes('BR-DE-15') && regeln.includes('BR-CO-16') && regeln.includes('BR-DE-2'), 'Fehlende Käuferreferenz, falscher Zahlbetrag und fehlender Kontakt werden mit Regelnummer gemeldet', regeln);
    ok(ev('xrPruef("<kaputt>")').fehler[0].r === 'XML' && ev('xrPruef("<Sonst/>")').syntax === '' && !ev('xrPruef("<Sonst/>")').ok, 'Kein XML oder kein Rechnungsformat: klare Meldung statt Absturz');
    const cii = ev('hrCii(hrInv(L("ausg").find(x=>x.id=="' + a.id + '")))');
    ok(/<rsm:CrossIndustryInvoice/.test(cii) && /urn:cen\.eu:en16931:2017/.test(cii) && /format="102">\d{8}</.test(cii) && cii.includes('<ram:DuePayableAmount>' + a.brutto + '</ram:DuePayableAmount>') && /IBANID>DE89370400440532013000</.test(cii) && /unitCode="MON"/.test(cii) && /<ram:BillingSpecifiedPeriod>/.test(cii), 'CII-Ausgabe (ZUGFeRD EN 16931): Profil, Datum im Format 102, fälliger Betrag, IBAN, Monatseinheit, Leistungszeitraum');
    const p3 = ev('xrPruef(hrCii(hrInv(L("ausg").find(x=>x.id=="' + a.id + '"))))');
    ok(p3.ok && p3.syntax === 'CII' && p3.nr === a.nr, 'Die CII-Ausgabe besteht denselben Regelauszug', p3.fehler);
    const pdf = ev('(()=>{const u=hrZugferdBytes(L("ausg").find(x=>x.id=="' + a.id + '"));let s="";for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return {n:u.length,s}})()');
    ok(/^%PDF-1\.7/.test(pdf.s) && /\/EmbeddedFile/.test(pdf.s) && /\/AFRelationship \/Alternative/.test(pdf.s) && /\(factur-x\.xml\)/.test(pdf.s) && /fx:ConformanceLevel>EN 16931</.test(pdf.s) && /pdfaid:part>3</.test(pdf.s) && /\/ID \[</.test(pdf.s) && /%%EOF/.test(pdf.s), 'ZUGFeRD-PDF: PDF 1.7, eingebettete factur-x.xml als Alternative, XMP mit Factur-X-Kennung und PDF/A-3-Angabe, Datei-ID', pdf.n);
    const back = await ev('(async()=>{const u=hrZugferdBytes(L("ausg").find(x=>x.id=="' + a.id + '"));return await pdfXml(u.buffer)})()');
    ok(/<rsm:CrossIndustryInvoice/.test(back) && back.includes('<ram:ID>' + a.nr + '</ram:ID>'), 'Der eigene Rechnungseingang liest das eingebettete XML aus dem ZUGFeRD-PDF wieder heraus');
    ev('S.mq=null;hrMail("' + a.id + '")');
    const mq = ev('S.mq?{n:S.mq.msgs.length,att:S.mq.msgs[0].att.map(x=>({name:x.name,type:x.type,len:x.b64.length})),hasFn:typeof S.mq.msgs[0].onsent=="function",subj:S.mq.msgs[0].subj,body:S.mq.msgs[0].body}:null');
    ok(mq && mq.att.length === 2 && /\.xml$/.test(mq.att[0].name) && mq.att[0].type === 'application/xml' && /\.pdf$/.test(mq.att[1].name) && mq.att[1].len > 1000 && mq.hasFn && /Im Anhang/.test(mq.body), 'Per E-Mail: XRechnung-XML und ZUGFeRD-PDF hängen als Base64 an, der Text nennt die Anhänge', mq && mq.att);
    ev('S.mq.msgs[0].onsent({to:["kunde@example.org"],cc:[],bcc:[]},"send");S.mq=null');
    const vs = ev('L("ausg").find(x=>x.id=="' + a.id + '").versand');
    ok(Array.isArray(vs) && vs.length === 1 && vs[0].an === 'kunde@example.org' && vs[0].art === 'gesendet' && /\.xml, .*\.pdf/.test(vs[0].anh) && /^[a-f0-9]{16}$/.test(vs[0].hash), 'Versandprotokoll an der Rechnung: Empfänger, Art, Anhänge, Prüfsumme', vs);
    ok(/Versand: /.test(ev('hrVersandHtml(L("ausg").find(x=>x.id=="' + a.id + '"))')) && /kein Befund/.test(ev('hrPruefZeile(L("ausg").find(x=>x.id=="' + a.id + '"))')), 'Rechnungsansicht zeigt Prüfung und Versand');
    ok(ev('xrText("<a><b>Musterstraße 1</b> <c>30159 &amp; Hannover</c></a>")') === 'Musterstraße 1 30159 & Hannover', 'E-Rechnung (XML): Text für die Zuordnung ohne Tags, Entities aufgelöst');
    const zo = ev('(()=>{L("objekte").push({id:"o-zo",name:"Haus E25"});const x=L("ausg").find(x=>x.id=="' + a.id + '").xml;const r={id:"t-zo",lief:"Dach-Dieter GmbH",nr:"L-1",rtx:xrText(x)};riSug(r);const i=L("objekte").findIndex(o=>o.id=="o-zo");if(i>=0)L("objekte").splice(i,1);return {obj:r.obj||"",vo:r.vo||"",zgr:r.zgr||[]}})()');
    ok(zo.obj === 'Haus E25' || zo.vo === 'Haus E25', 'Rechnungseingang erkennt das Objekt an der Anschrift im XML', zo);
    /* Eingang: gültige E-Rechnung mit Original und Prüfsumme; fehlerhafte bleibt in „Bitte prüfen“, ist nicht freigebbar und kann zurückgewiesen oder bewusst angenommen werden */
    const fremd = x => x.replace(/<cbc:ID>RE-/, '<cbc:ID>LIEF-').replace(/Test Hausverwaltung GmbH/g, 'Dach-Dieter GmbH');
    const e1 = ev('(()=>{const x=xreParse(' + JSON.stringify(fremd(ev('L("ausg").find(x=>x.id=="' + a.id + '").xml'))) + ');if(x.err)return {err:x.err};L("rechnungen").push(x.r);return {id:x.r.id,lief:x.r.lief,ok:x.r.epr&&x.r.epr.ok,hash:x.r.xmlHash,zst:x.r.zst,xml:!!x.r.xml,eing:!!x.r.eing}})()');
    ok(e1.lief === 'Dach-Dieter GmbH' && e1.ok === true && /^[a-f0-9]{64}$/.test(e1.hash) && e1.xml && e1.eing && e1.zst !== 'pruefen', 'Eingehende gültige E-Rechnung: Original gespeichert, SHA-256, Prüfung ohne Befund', e1);
    const e2 = ev('(()=>{const x=xreParse(' + JSON.stringify(fremd(kaputt).replace('LIEF-', 'LIEF-X-')) + ');if(x.err)return {err:x.err};L("rechnungen").push(x.r);return {id:x.r.id,ok:x.r.epr.ok,n:x.r.epr.fehler.length,zst:x.r.zst,zgr:x.r.zgr,frei:rgFreiErr(Object.assign({},x.r,{obj:"Haus A",konto:"4000 Instandhaltung"}))}})()');
    ok(e2.ok === false && e2.n >= 3 && e2.zst === 'pruefen' && (e2.zgr || []).some(x => /E-Rechnung fehlerhaft/.test(x)) && /Regelverstöße/.test(e2.frei), 'Fehlerhafte E-Rechnung landet in „Bitte prüfen“ und ist nicht freigebbar', e2);
    const row = ev('riRow(riSel("' + e2.id + '"),"pruefen")');
    ok(/Original-XML/.test(row) && /Prüfbericht/.test(row) && /Zurückweisen/.test(row) && /Regelverstoß/.test(row), 'Rechnungszeile bietet Original-XML, Prüfbericht und Zurückweisen');
    ok(/BR-DE-15/.test(ev('xrPruefHtml(xrPruef(riSel("' + e2.id + '").xml))')) && /KoSIT/.test(ev('xrPruefHtml(xrPruef(riSel("' + e2.id + '").xml))')), 'Prüfbericht nennt die Regelnummern und die Grenze der Prüfung');
    const ab = ev('(()=>{const r=riAbweisen("' + e2.id + '","Summen stimmen nicht");return {status:r.status,zst:r.zst,grund:r.abg.grund,prot:r.prot.length,frei:rgFreiErr(Object.assign({},r,{obj:"Haus A",konto:"4000"})),inbox:reView().includes("' + e2.id + '")}})()');
    ok(ab.status === 'Zurückgewiesen' && ab.zst === 'abgelehnt' && ab.grund === 'Summen stimmen nicht' && ab.prot === 1 && /zurückgewiesen/.test(ab.frei) && !ab.inbox, 'Zurückgewiesen: Status, Grund, Protokoll, keine Freigabe, raus aus dem Eingangskorb', ab);
    const e3 = ev('(()=>{const x=xreParse(' + JSON.stringify(fremd(kaputt).replace('LIEF-', 'LIEF-Y-')) + ');L("rechnungen").push(x.r);riPruefOk(x.r.id);return {ueber:x.r.epr.ueber,frei:rgFreiErr(Object.assign({},x.r,{obj:"Haus A",konto:"4000"})),zgr:(x.r.zgr||[]).some(z=>/fehlerhaft/.test(z)),prot:x.r.prot.length}})()');
    ok(!!e3.ueber && !/Regelverstöße/.test(e3.frei) && !e3.zgr && e3.prot === 1, 'Bewusst angenommen: Prüfhinweis entfällt, Freigabe hängt nur noch an der Zuordnung, Protokolleintrag', e3);
    ok(ev('(()=>{const x=xreParse(' + JSON.stringify(fremd(kaputt).replace('LIEF-', 'LIEF-Y-')) + ');return x.dup===1})()'), 'Dieselbe Lieferantenrechnung ein zweites Mal: Dublette');
    ev('D.rechnungen=D.rechnungen.filter(r=>!/^LIEF-/.test(r.nr||""))');
  }
  /* ---- 26. Rücklastschriften als Prozess: Erkennung im CAMT, automatische Verbuchung über die Ende-zu-Ende-Kennung, Einzugssperre, Gebührenforderung, Schreiben, Wiederaufnahme, zweite Rückgabe, Pauschale, Markierung ohne Kennungen ---- */
  {
    const st = ev('(()=>{S.o=null;S.zo="";D.cfg=Object.assign({},D.cfg||{},{glid:"DE98ZZZ09999999999",rkPausch:0});const o=L("objekte").find(x=>x.name=="Haus A");o.iban="DE02120300000000202051";const z=L("zugaenge").find(x=>x.id=="z3");z.iban="DE89370400440532013000";z.mst="aktiv";mdNew("z3");z.mdat="2024-01-15";L("soll").push({id:"rk1",obj:"Haus A",einh:"W1",name:"Max Muster",art:"Miete",monat:"' + plus(-35).slice(0, 7) + '",betrag:750,faellig:"' + plus(-35) + '"});const c=sddCand(tgtNext(td(),2)).filter(x=>x.s.id=="rk1");return {n:c.length,e:c.length?c[0].e:null,mref:z.mref,zl:L("zlauf").length}})()');
    ok(st.n === 1 && st.e && st.e.length === 0 && /^M-/.test(st.mref), 'Vorbereitung: Forderung mit aktivem Mandat ist einziehbar', st);
    const run = ev('(()=>{xsdd(1);const s=L("soll").find(x=>x.id=="rk1");return {ls:!!s.ls,lsb:s.lsb,zl:L("zlauf").length}})()');
    ok(run.ls && run.lsb === 750 && run.zl === st.zl + 1, 'Lastschriftlauf erstellt: Forderung ist eingereicht', run);
    const camtTxt = '<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><Stmt><Acct><Id><IBAN>DE02120300000000202051</IBAN></Id></Acct><Ntry><Amt Ccy="EUR">753.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>' + plus(-2) + '</Dt></BookgDt><ValDt><Dt>' + plus(-2) + '</Dt></ValDt><AcctSvcrRef>RK-TEST-1</AcctSvcrRef><BkTxCd><Domn><Cd>PMNT</Cd><Fmly><Cd>IDDT</Cd><SubFmlyCd>RRTN</SubFmlyCd></Fmly></Domn><Prtry><Cd>NTRF+109</Cd><Issr>DK</Issr></Prtry></BkTxCd><NtryDtls><TxDtls><Refs><EndToEndId>Srk1</EndToEndId><MndtId>' + st.mref + '</MndtId></Refs><Amt Ccy="EUR">753.00</Amt><RltdPties><Dbtr><Pty><Nm>Max Muster</Nm></Pty></Dbtr><DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct><Cdtr><Pty><Nm>Max Muster</Nm></Pty></Cdtr></RltdPties><RmtInf><Ustrd>Miete Haus A W1 RETOURE</Ustrd></RmtInf><RtrInf><Rsn><Cd>AM04</Cd></Rsn><AddtlInf>Konto nicht gedeckt</AddtlInf></RtrInf></TxDtls></NtryDtls></Ntry></Stmt></BkToCstmrStmt></Document>';
    const rows = ev('camt(' + JSON.stringify(camtTxt) + ')');
    ok(rows.length === 1 && rows[0].rk === 1 && /^AM04 – Konto nicht gedeckt/.test(rows[0].rgrund) && rows[0].e2e === 'Srk1' && rows[0].mref === st.mref && rows[0].betrag === -753, 'CAMT: Rücklastschrift erkannt mit Rückgabegrund, Ende-zu-Ende-Kennung und Mandatsreferenz', rows[0]);
    const imp = ev('(()=>{const r=bankAdd(camt(' + JSON.stringify(camtTxt) + '));const b=L("bank").find(x=>x.e2e=="Srk1"),s=L("soll").find(x=>x.id=="rk1"),z=L("zugaenge").find(x=>x.id=="z3"),g=L("soll").find(x=>x.rkvon=="rk1"),dk=L("doks").find(d=>d.id==s.rkdk);return {rk:r.rk,b:{rks:b.rks,rkg:b.rkg,ign:b.ign,rk:b.rk,rkb:b.rkb},s:{rueck:s.rueck,ls:s.ls,rkn:s.rkn,grund:s.rkgrund,bez:s.bez,stufe:s.stufe,offen:sOpen(s),prot:(s.prot||[]).length},z:z.rksperre,g:g?{betrag:g.betrag,art:g.art,rkzid:g.rkzid,zof:(zOf(g)||{}).id,faellig:g.faellig,monat:g.monat}:null,dk:dk?{quelle:dk.quelle,st:dk.st,t:dk.text}:null}})()');
    ok(imp.rk === 1 && imp.b.rks === 'rk1' && imp.b.rkg === 3 && imp.b.ign === 1 && !imp.b.rk && imp.b.rkb === 0, 'Import: Rücklastschrift automatisch der eingereichten Forderung zugeordnet (Ende-zu-Ende-Kennung), Bankentgelt 3 € erkannt', imp.b);
    ok(imp.s.rueck === plus(-2) && imp.s.ls === '' && imp.s.rkn === 1 && /AM04/.test(imp.s.grund) && imp.s.bez === '' && imp.s.stufe === 1 && imp.s.offen === 750 && imp.s.prot === 1, 'Forderung wieder offen mit Grund, Protokoll und Mahnstufe 1', imp.s);
    ok(imp.z && imp.z.am === plus(-2) && /AM04/.test(imp.z.grund) && imp.z.sid === 'rk1' && imp.z.n === 1, 'Einzug für den Zahler ausgesetzt', imp.z);
    ok(imp.g && imp.g.betrag === 3 && imp.g.art === 'Rücklastschriftgebühr' && imp.g.rkzid === 'z3' && imp.g.zof === 'z3' && imp.g.faellig === plus(14) && imp.g.monat === plus(-2).slice(0,7), 'Bankentgelt als eigene Forderung (14 Tage), dem Zahler zugeordnet', imp.g);
    ok(imp.dk && imp.dk.quelle === 'Rücklastschrift' && imp.dk.st === 'entwurf' && /AM04/.test(imp.dk.t) && /753,00/.test(imp.dk.t) && /Lastschrifteinzug aus/.test(imp.dk.t) && /DE02120300000000202051/.test(imp.dk.t), 'Schreiben an den Zahler als Entwurf: Grund, Gesamtbetrag, Aussetzung, Bankverbindung', imp.dk && imp.dk.t);
    const sp = ev('(()=>{const c=sddCand(tgtNext(td(),2));S.bf="alle";const r={rk1:(c.find(x=>x.s.id=="rk1")||{}).e,geb:c.some(x=>x.s.art=="Rücklastschriftgebühr"),ls:lsView(),md:mdView(),mv:mahnView(),bv:bankView()};S.bf="offen";return r})()');
    ok(sp.rk1 && sp.rk1.some(x => /ausgesetzt/.test(x)) && !sp.geb, 'Nächster Lastschriftlauf: Zahler ist ausgesetzt, die Gebühr wird nie eingezogen', sp.rk1);
    ok(/Einzug ausgesetzt: <b>Max Muster<\/b> \(Rücklastschrift, /.test(sp.ls) && /Wieder zulassen/.test(sp.md) && /Rücklastschriften \(1\)/.test(sp.mv) && /AM04/.test(sp.mv) && /Rücklastschrift zu/.test(sp.bv) && /Bankentgelt 3,00/.test(sp.bv), 'Lastschrift-Einzug, Mandate, Mahnwesen und Kontoauszug zeigen Rücklastschrift und Sperre');
    const fr = ev('(()=>{const ok=rkFreiDo("z3");const z=L("zugaenge").find(x=>x.id=="z3"),c=sddCand(tgtNext(td(),2)).find(x=>x.s.id=="rk1");return {ok,sp:z.rksperre,prot:(z.prot||[]).length,e:c?c.e:null}})()');
    ok(fr.ok && !fr.sp && fr.prot === 2 && fr.e && fr.e.length === 0, 'Wieder zugelassen: Sperre weg, Protokoll, Forderung wieder einziehbar', fr);
    const rr = ev('(()=>{const s=L("soll").find(x=>x.id=="rk1");s.ls="lauf2";s.lsd=td();s.lsb=750;L("bank").push({id:"rkb2",obj:"Haus A",datum:"' + plus(-1) + '",betrag:-750,name:"Max Muster",vz:"Rueckgabe Lastschrift"});const r=xruck("rkb2","rk1");const z=L("zugaenge").find(x=>x.id=="z3"),dk=L("doks").find(d=>d.id==s.rkdk);return {rkn:s.rkn,n:z.rksperre&&z.rksperre.n,geb:L("soll").filter(x=>x.rkvon=="rk1").length,t:dk.text,mo:rkHtml(r)}})()');
    ok(rr.rkn === 2 && rr.n === 2 && rr.geb === 1 && /2\. Rücklastschrift/.test(rr.t) && /nicht mehr per Lastschrift/.test(rr.t) && /2\. Rücklastschrift/.test(rr.mo) && /§ 543/.test(rr.mo), 'Zweite Rücklastschrift von Hand zugeordnet: kein Entgelt enthalten, keine zweite Gebühr, deutlicheres Schreiben, Hinweis auf Kündigungsprüfung', [rr.rkn, rr.n, rr.geb]);
    const r3 = ev('(()=>{D.cfg.rkPausch=2.5;rkFreiDo("z3");const s=L("soll").find(x=>x.id=="rk1");s.ls="lauf3";s.lsb=750;L("bank").push({id:"rkb3",obj:"Haus A",datum:"' + plus(-1) + '",betrag:-752.5,name:"Max Muster",vz:"Retoure"});xruck("rkb3","rk1");const g=L("soll").filter(x=>x.rkvon=="rk1");D.cfg.rkPausch=0;return {n:g.length,b:g[1]&&g[1].betrag,t:g[1]&&g[1].text}})()');
    ok(r3.n === 2 && r3.b === 5 && /Pauschale 2,50/.test(r3.t), 'Pauschale aus den Einstellungen kommt zum Bankentgelt dazu', r3);
    const csv = ev('(()=>{const r=bankAdd([{datum:"' + plus(-1) + '",betrag:-600,name:"Erika Beispiel",vz:"RUECKLASTSCHRIFT Miete 10/2026 Haus A W2"}]);const b=L("bank").find(x=>x.vz&&x.vz.startsWith("RUECKLASTSCHRIFT Miete 10/2026"));return {rk:r.rk,b:{rk:b.rk,rks:b.rks,grund:b.rgrund},row:bankView().includes("mögliche Rücklastschrift: laut Verwendungszweck")}})()');
    ok(csv.rk === 0 && csv.b.rk === 1 && !csv.b.rks && csv.row, 'CSV ohne Kennungen: Rücklastschrift nur markiert, Zuordnung bleibt Handarbeit', csv);
    ev('D.soll=D.soll.filter(s=>s.id!="rk1"&&s.rkvon!="rk1");D.bank=D.bank.filter(b=>!/^rkb/.test(b.id)&&b.e2e!="Srk1"&&!(b.vz||"").startsWith("RUECKLASTSCHRIFT Miete 10/2026"));D.zlauf=D.zlauf.filter(z=>!(z.items||[]).includes("rk1"));D.doks=D.doks.filter(d=>d.quelle!="Rücklastschrift");const z=L("zugaenge").find(x=>x.id=="z3");["rksperre","rkn","prot","mref","mdat","mst","iban","mlast"].forEach(k=>delete z[k]);delete L("objekte").find(x=>x.name=="Haus A").iban;$("mo").innerHTML=""');
  }
  /* 29. Fundament für die fünf Bausteine (23.12.2026): Gewerbe, Objektnummer, Bundesland, E-Mail, Änderungsprotokoll, Datenmodell-Version */
  {
    ok(ev("AR.includes('Gewerbe')&&G.Mietverwaltung.includes('Gewerbe')&&!isW({art:'Gewerbe'})"), 'Gewerbe ist sechste Verwaltungsart, zählt zur Mietverwaltung und nicht als WEG');
    const ia = ev("[impArt('Gewerbe-Mietverwaltung'),impArt('WEG light'),impArt('Mietverwaltung'),impArt('Garantiemiete'),impArt('Sondereigentum')]");
    ok(JSON.stringify(ia) === JSON.stringify(['Gewerbe', 'WEG light', 'MV', 'GM', 'SEV']), 'Import ordnet Verwaltungsarten zu, Gewerbe vor Miete', ia);
    ok(ev("OF[0].k==='nr'&&IMT.objekte.F[0].k==='nr'"), 'Objektnummer ist erstes Feld im Objekt und im Excel-Import');
    ev("L('objekte').forEach(o=>delete o.nr)");
    const n1 = ev("objNextNr()"); ev("L('objekte')[0].nr='007'"); const n2 = ev("objNextNr()"); ev("delete L('objekte')[0].nr");
    ok(n1 === '001' && n2 === '008', 'Nächste freie Objektnummer dreistellig', [n1, n2]);
    ok(ev("firmaLand()") === 'BW', 'Bundesland der Verwaltung: ohne Angabe wie bisher Baden-Württemberg');
    ev("D.firma=Object.assign({},D.firma||{},{land:'BY'});L('ma').push({id:'maT1',name:'Test Mitarbeiterin',mail:' test@example.org '},{id:'maT2',name:'Außenstelle',land:'HH'})");
    ok(ev("firmaLand()") === 'BY' && ev("maLand('Test Mitarbeiterin')") === 'BY' && ev("maLand('Außenstelle')") === 'HH' && ev("maMail('Test Mitarbeiterin')") === 'test@example.org' && ev("maMail('Niemand')") === '', 'Bundesland je Mitarbeiter: Standard Verwaltung, Abweichung je Person; E-Mail je Mitarbeiter', [ev("maLand('Außenstelle')"), ev("maMail('Test Mitarbeiterin')")]);
    const mh = ev("mac()");
    ok(/<option value="BY"[^>]*>Bayern<\/option>/.test(mh) && /E-Mail/.test(mh), 'Personalliste zeigt Bundesland mit Namen (Wert = Kürzel) und E-Mail', mh.length);
    ev("delete D.firma.land;D.ma=L('ma').filter(m=>!/^maT/.test(m.id))");
    ev('chSnap("objekte");const o=L("objekte")[0];o.f1="a";o.f2="b";o.f3="c";o.f4="d";o.f5="e";o.f6="x".repeat(80);o.text="Brief";chDiff()');
    const ce = ev('L("chlog").filter(c=>c.k=="objekte"&&c.a=="geändert").slice(-1)[0]');
    ok(ce && ce.f.length === 7 && ce.f.some(f => f.length > 85) && ce.f.some(f => /^text: – → Brief$/.test(f)), 'Änderungsprotokoll hält alle geänderten Felder mit vollen Werten fest (auch Texte, keine Kürzung auf 4 Felder und 40 Zeichen)', ce && ce.f.map(f => f.length));
    ev('const o=L("objekte")[0];["f1","f2","f3","f4","f5","f6","text"].forEach(k=>delete o[k]);chSnap("objekte")');
    ev('chDiff();D.nkst=D.nkst||{};D.nkst["Haus A|2025"]="Versendet";D.cfg.testwert="neu";chDiff()');
    const cm = ev('L("chlog").filter(c=>c.k=="nkst").slice(-1)[0]'), cc = ev('L("chlog").filter(c=>c.k=="cfg"&&c.rid=="testwert").slice(-1)[0]');
    ok(cm && cm.rid === 'Haus A|2025' && /– → Versendet/.test(cm.f[0]) && cc && /– → neu/.test(cc.f[0]), 'Statuskarten (Nebenkosten-Status) und Einstellungen werden je Schlüssel protokolliert', [cm, cc]);
    const hist = ev('chHist("nkst","Haus A|2025").length') , last = ev('chLast("objekte",L("objekte")[0].id,"f6")');
    ok(hist === 1 && /^– → x{80} \(/.test(last), 'Verlauf je Datensatz und letzter Wert je Feld abrufbar', [hist, last.slice(0, 30)]);
    ev('delete D.nkst["Haus A|2025"];delete D.cfg.testwert;chDiff()');
    const vh = ev('xchHist("nkst","Haus A|2025")'), cv = ev('chView()');
    ok(/gelöscht/.test(vh) && /Versendet/.test(vh) && /Nebenkosten-Status/.test(cv) && /xchHistE/.test(cv), 'Verlauf-Fenster und Bereichsfilter zeigen die neuen Bereiche', [String(vh).slice(0, 200), /Nebenkosten-Status/.test(cv), /xchHistE/.test(cv)]);
    ev('$("mo").innerHTML=""');
    ev("D.schema=0;D.migs=[];L('objekte').forEach(o=>delete o.nr)");
    const mr = await ev("migRun()");
    const ms = ev("({v:D.schema,nr:L('objekte').map(o=>o.nr),migs:L('migs').length,log:L('chlog').filter(c=>c.k=='schema').length,sich:L('migs')[0]&&L('migs')[0].sicherung})");
    ok(mr === 5 && ms.v === 5 && JSON.stringify(ms.nr) === JSON.stringify(['001', '002']) && ms.migs === 5 && ms.log >= 5 && /Browser-Kopie/.test(ms.sich), 'Datenmodell Version 1 bis 5: Sicherung vorher, Objektnummern vergeben, Fristen-Reiter freigeschaltet, Beschluss-Sammlung zusammengeführt, Inserate mit Exposés verknüpft, Schritte protokolliert', ms);
    const mb = await ev("migBackDo()"), mb1 = ev("D.schema"), mb2 = await ev("migBackDo()"), mb3 = await ev("migBackDo()"), mb4 = await ev("migBackDo()"), mb5 = await ev("migBackDo()");
    const ms2 = ev("({v:D.schema,nr:L('objekte').map(o=>o.nr),migs:L('migs').length})");
    ok(mb === 1 && mb1 === 4 && mb2 === 1 && mb3 === 1 && mb4 === 1 && mb5 === 1 && ms2.v === 0 && ms2.nr.every(x => x === undefined) && ms2.migs === 10, 'Datenmodell-Schritte rückwärts (5 → 4 → 3 → 2 → 1 → 0): Objektnummern wieder entfernt, protokolliert', ms2);
    ev("L('objekte')[0].nr='042'");
    await ev("migRun()");
    ok(ev("L('objekte').map(o=>o.nr).join()") === '042,043' && ev("D.schema") === 5, 'Vorhandene Nummern bleiben, fehlende werden fortgezählt', ev("L('objekte').map(o=>o.nr)"));
    ok(/Datenmodell/.test(ev('migCard()')) && /Version 5 von 5/.test(ev('migCard()')), 'Einstellungen zeigen Datenmodell-Karte mit Stand', '');
  }
  /* 30. Fristenzentrale (Schritt 1, 23.12.2026): Reiter „Fristen“, Ampel, Stufen, Versammlung als Sammelpunkt, Glocke, Tagesmail, Feiertage */
  {
    ok(ev("TT.includes('Fristen')&&NAV[1][0]==='Fristen'&&GR.Fristen.map(e=>e[0]).join()==='Übersicht,Jahresplaner,Verträge & Versicherungen,Fristen-Automatik,Gesetzliche Fristen'&&!GR['Büro'].some(e=>e[0]=='Jahresplaner'||e[0]=='Fristen & Verträge')&&!SU.Tickets.includes('Fristen-Automatik')"), 'Reiter „Fristen“ mit fünf Unterpunkten; Jahresplaner, Verträge und Fristen-Automatik sind dorthin umgezogen');
    ok(ev("rcfg('frGelb')===42&&rcfg('frRot')===28&&rcfg('frGlocke')===14&&rcfg('bkMonate')===12&&rcfg('jaMonate')===12&&rcfg('hkMeldMonate')===2&&/Ampel gelb/.test(rechtCard())&&CH_MAPS.includes('frst')&&CH_NAME.frst==='Fristen-Stand'"), 'Vorgaben (42/28/14 Tage, 12/12/2 Monate) stehen unter „Gesetzliche Fristen“; Fristen-Stand im Änderungsprotokoll');
    const am = ev("[fzAmpel('" + plus(50) + "',false,null),fzAmpel('" + plus(42) + "',false,null),fzAmpel('" + plus(29) + "',false,null),fzAmpel('" + plus(28) + "',false,null),fzAmpel('" + plus(0) + "',false,null),fzAmpel('" + plus(-1) + "',false,null),fzAmpel('" + plus(-1) + "',true,null),fzAmpel('" + plus(30) + "',false,{frRot:35})]");
    ok(JSON.stringify(am) === JSON.stringify(['', 'y', 'y', 'r', 'r', 'ro', 'ok', 'r']), 'Ampel: grau, gelb ab 42 Tagen, rot ab 28, Termin verstrichen, erledigt; Vorlauf je Objekt abweichend', am);
    const ft = ev("({by:[...feiertage(2026,'BY')].sort(),nw:feiertage(2026,'NW').has('2026-01-06'),ni:feiertage(2026,'NI').has('2026-10-31'),bw:feiertage(2026,'BW').has('2026-10-31'),sn:feiertage(2026,'SN').has('2026-11-18'),be:feiertage(2026,'BE').has('2026-03-08'),w1:fzWerktag('2026-05-01','BW'),w2:fzWerktag('2026-01-06','BY'),w3:fzWerktag('2026-01-06','NW')})");
    ok(ft.by.join() === ['2026-01-01', '2026-01-06', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-06-04', '2026-10-03', '2026-11-01', '2026-12-25', '2026-12-26'].join() && !ft.nw && ft.ni && !ft.bw && ft.sn && ft.be && ft.w1 === '2026-05-04' && ft.w2 === '2026-01-07' && ft.w3 === '2026-01-06', 'Feiertage je Bundesland (Ostern 2026 = 5. April, Buß- und Bettag Sachsen 18.11.) und nächster Werktag nach § 193 BGB', ft);
    const exp = (() => { const d = new Date(d0), w = d.getDay(), n = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()); while (n.getDay() !== w) n.setDate(n.getDate() + 1); if (n.getFullYear() !== d.getFullYear() + 1) n.setDate(n.getDate() - 7); return iso(n); })();
    ev("L('ma').push({id:'maFz',name:'Fritz Frist',mail:'fritz@example.org'},{id:'maFz2',name:'Vera Vorgesetzt',mail:'vera@example.org'});L('ma').find(m=>m.id=='maFz').vorg='Vera Vorgesetzt';L('objekte').push({id:'oFz',nr:'900',name:'Fristen-WEG',art:'WEG',ob:'Fritz Frist'},{id:'oFm',nr:'901',name:'Fristen-Miete',art:'MV',ob:'Fritz Frist',frGelb:400,frRot:380});L('etv').push({id:'etFz0',obj:'Fristen-WEG',datum:'" + today + "',typ:'ordentlich',st:'Protokoll versendet'});D.frst={};D.frmd={}");
    const so = ev("fzSoll(L('objekte').find(o=>o.id=='oFz')," + (Y + 1) + ")"), so2 = ev("fzSoll({name:'Niemand'}," + (Y + 1) + ")");
    ok(so === exp && so2 === (Y + 1) + '-12-31', 'Vorschlag Versammlungstermin: Vorjahrestermin ein Jahr später am gleichen Wochentag, ohne Vorjahr der 31.12.', [so, exp, so2]);
    ok(ev("fzSoll({name:'X'},2026)") === '2026-12-31' && ev("L('etv').push({id:'etFzT',obj:'Wochentag',datum:'2025-05-13',typ:'ordentlich',st:'durchgeführt'});const s=fzSoll({name:'Wochentag'},2026);D.etv=L('etv').filter(e=>e.id!='etFzT');s") === '2026-05-19', 'Beispiel: Dienstag 13.05.2025 → Dienstag 19.05.2026');
    const c1 = ev("const c=fzCalc('etv',L('objekte').find(o=>o.id=='oFz')," + (Y + 1) + ");({st:c.stage,t:c.termin,a:c.ampel,f:c.fehlt,p:c.periode})");
    ok(c1.st === 'offen' && c1.t === exp && c1.a === '' && c1.f.length === 4 && /Jahresabrechnung/.test(c1.f[0]) && /Wirtschaftsplan/.test(c1.f[1]) && c1.f[2] === 'Tagesordnung' && c1.f[3] === 'Einladung', 'Versammlung ohne Planung: Stand offen, Termin = Vorschlag, Sammelpunkt nennt Abrechnung, Wirtschaftsplan, Tagesordnung, Einladung', c1);
    ok(ev("jpL(" + (Y + 1) + ",'Fristen-WEG').some(e=>e.art=='Versammlung'&&e.d=='" + exp + "')&&!jpL(" + (Y + 1) + ").some(e=>e.art=='WEG'&&/-(06-30|10-31)$/.test(e.d))&&jpL(" + (Y + 1) + ",'Fristen-WEG').some(e=>e.art=='WEG'&&e.d=='" + (Y + 1) + "-12-31'&&/Jahresabrechnung/.test(e.text))"), 'Jahresplaner: Versammlungsvorschlag, Jahresabrechnung und Wirtschaftsplan am 31.12., kein 30.06./31.10. mehr');
    ev("L('etv').push({id:'etFz1',obj:'Fristen-WEG',datum:'" + exp + "',typ:'ordentlich',ort:'Saal',form:'Präsenz',st:'geplant'})");
    ev("window._F={mo:{innerHTML:''}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=='getElementById'?(id=>_F[id]||_doc.getElementById(id)):_doc[k]})");
    ev("inv('etFz1')");
    const iv1 = ev("_F.mo.innerHTML");
    ok(/Keine Tagesordnungspunkte/.test(iv1) && /btn p" disabled onclick="const x=L\('etv'\)/.test(iv1), 'Einladung ohne Tagesordnungspunkte ist gesperrt', iv1.slice(0, 160));
    ev("L('tops').push({id:'tpFz',etv:lab(L('etv').find(e=>e.id=='etFz1')),text:'Jahresabrechnung',inv:true});inv('etFz1')");
    const iv2 = ev("_F.mo.innerHTML");
    ok(!/Keine Tagesordnungspunkte/.test(iv2) && !/btn p" disabled/.test(iv2), 'Mit markiertem Tagesordnungspunkt lässt sich die Einladung speichern');
    const c2 = ev("const o=L('objekte').find(x=>x.id=='oFz');const a=fzCalc('etv',o," + (Y + 1) + ");L('etv').find(e=>e.id=='etFz1').st='eingeladen';const b=fzCalc('etv',o," + (Y + 1) + ");L('etv').find(e=>e.id=='etFz1').st='Protokoll versendet';const c=fzCalc('etv',o," + (Y + 1) + ");L('etv').find(e=>e.id=='etFz1').st='geplant';({a:[a.stage,a.fehlt],b:[b.stage,b.fehlt],c:[c.stage,c.ampel,c.done]})");
    ok(c2.a[0] === 'geplant' && c2.a[1].length === 3 && !c2.a[1].includes('Tagesordnung') && c2.b[0] === 'eingeladen' && c2.b[1].length === 2 && c2.c[0] === 'Protokoll versendet' && c2.c[1] === 'ok' && c2.c[2] === true, 'Versammlung: geplant → eingeladen → Protokoll versendet; die Fehlt-Liste schrumpft mit, am Ende grün', c2);
    const kb = ev("fzKey('bk',L('objekte').find(o=>o.id=='oFm')," + Y + ")");
    const b0 = ev("const o=L('objekte').find(x=>x.id=='oFm');const c=fzCalc('bk',o," + Y + ");({st:c.stage,t:c.termin,a:c.ampel,p:c.periode,idx:c.idx})");
    ok(b0.st === 'offen' && b0.t === Y + '-12-31' && b0.p === String(Y - 1) && b0.a === 'r' && b0.idx === 0, 'Betriebskosten ' + (Y - 1) + ': Frist 12 Monate nach Periodenende = 31.12.' + Y + ', mit Vorlauf 380 Tage rot', b0);
    ev("fzClick('" + kb + "')");
    const kc = ev("_F.mo.innerHTML");
    ok(/Weiter: in Arbeit/.test(kc) && /§ 556 Abs\. 3 BGB/.test(kc) && /Entfällt für dieses Jahr/.test(kc) && /Abrechnungsfrist \(Monate/.test(kc) && /Zuständig: Fritz Frist/.test(kc), 'Klick auf die Zelle: nächster Schritt, Rechtsgrundlage, entfällt, Frist je Objekt, Zuständige', kc.slice(0, 200));
    ev("fzSet('" + kb + "','in Arbeit');fzSet('" + kb + "','versendet')");
    const b1 = ev("const c=fzCalc('bk',L('objekte').find(x=>x.id=='oFm')," + Y + ");[c.stage,c.idx,c.done]");
    ev("fzSet('" + kb + "','in Arbeit')");
    const b2 = ev("const c=fzCalc('bk',L('objekte').find(x=>x.id=='oFm')," + Y + ");[c.stage,c.idx,c.done]");
    ev("fzSet('" + kb + "','zugegangen')");
    const b3 = ev("const c=fzCalc('bk',L('objekte').find(x=>x.id=='oFm')," + Y + ");[c.stage,c.idx,c.done,c.ampel]");
    ok(b1.join() === 'versendet,2,false' && b2.join() === 'in Arbeit,1,false' && b3.join() === 'zugegangen,3,true,ok', 'Stufen weiterschalten, Rückgängig, letzte Stufe = erledigt', [b1, b2, b3]);
    ev("chDiff()");
    const cl = ev("L('chlog').filter(c=>c.k=='frst'&&c.rid=='" + kb + "').length");
    ok(cl >= 1, 'Jeder Statuswechsel steht im Änderungsprotokoll (Bereich Fristen-Stand)', cl);
    ev("fzSet('" + kb + "','entfällt')");
    ok(ev("const c=fzCalc('bk',L('objekte').find(x=>x.id=='oFm')," + Y + ");c.ent&&c.done&&c.ampel=='ok'&&c.stage=='entfällt'"), '„entfällt“ nimmt die Frist aus der Ampel');
    ev("fzSet('" + kb + "','')");
    const wer = ev("const o=L('objekte').find(x=>x.id=='oFm');const a=fzWer(o);L('urlaub').push({id:'uFz',ma:'Fritz Frist',st:'genehmigt',von:'" + plus(-1) + "',bis:'" + plus(1) + "'});const b=fzWer(o);L('ma').find(m=>m.id=='maFz').vertr='Vera Vorgesetzt';const c=fzWer(o);D.urlaub=L('urlaub').filter(u=>u.id!='uFz');delete L('ma').find(m=>m.id=='maFz').vertr;[a,b,c]");
    ok(wer.join() === 'Fritz Frist,Vera Vorgesetzt,Vera Vorgesetzt', 'Zuständig: Objektbetreuer; bei Abwesenheit Vorgesetzte bzw. Vertretung', wer);
    ev("D.me='Fritz Frist'");
    const bell = ev("const l=fzBellItems();({n:l.length,r:l.some(x=>x.o.id=='oFm'&&x.ampel=='r'&&x.th=='bk'),ro:l.some(x=>x.o.id=='oFm'&&x.ampel=='ro'),other:l.some(x=>x.o.id!='oFm'&&x.o.id!='oFz'),cnt:fzBellN(),badge:fzBadgeN()})");
    ok(bell.n >= 2 && bell.r && bell.ro && !bell.other && bell.cnt === bell.n && bell.badge === bell.n, 'Glocke je Person: nur die eigenen Fristen (rot und verstrichen), Zähler und Markierung am Reiter', bell);
    ev("xbell()");
    const bh = ev("_F.mo.innerHTML");
    ok(/Fristen \(\d+\)/.test(bh) && /Betriebskosten/.test(bh) && /Fristen-Miete/.test(bh) && /nicht durch Wegklicken/.test(bh), 'Glocke listet die Fristen mit Stand; sie sind nicht wegklickbar', bh.slice(0, 200));
    const ml = ev("fzMailAlle(0)");
    const mf = ml.find(x => x.name === 'Fritz Frist');
    ok(mf && mf.to === 'fritz@example.org' && /Fristen-Miete/.test(mf.body) && /ROT:|ÜBERFÄLLIG/.test(mf.body) && /Betriebskosten/.test(mf.body) && /^Fristen \d\d\.\d\d\.\d{4}: \d+ offen$/.test(mf.subject) && !ml.some(x => x.name === 'Vera Vorgesetzt'), 'Tagesmail je Person: nur wer etwas offen hat, mit Stand und Frist', mf && mf.subject);
    const ml2 = ev("fzMailAlle(1)"), ml3 = ev("fzMailAlle(1)");
    ok(ml2.some(x => x.name === 'Fritz Frist') && !ml3.some(x => x.name === 'Fritz Frist') && ev("D.frmd['Fritz Frist']") === today, 'Tagesmail wird je Person nur einmal am Tag zusammengestellt');
    ev("L('ma').find(m=>m.id=='maFz').frMail='nein';D.frmd={}");
    ok(!ev("fzMailAlle(0)").some(x => x.name === 'Fritz Frist'), 'Abgeschaltete Tagesmail wird nicht erzeugt');
    ok(ev("D.me='Vera Vorgesetzt';const a=fzMaySwitch(L('ma').find(m=>m.id=='maFz'));D.me='Fritz Frist';const b=fzMaySwitch(L('ma').find(m=>m.id=='maFz2'));D.me='Admin';[a,b].join()") === 'true,false', 'Tagesmail umstellen dürfen Vorgesetzte (für ihre Leute) und der Admin, nicht die Person selbst');
    const fv = ev("S.fzJ=" + Y + ";S.fzO='';fzView()");
    ok(/Fristen-WEG/.test(fv) && /Fristen-Miete/.test(fv) && /Tagesmail je Person/.test(fv) && new RegExp('Versammlung ' + Y).test(fv) && new RegExp('Betriebskosten ' + (Y - 1)).test(fv) && /fritz@example\.org/.test(fv), 'Übersicht zeigt die Matrix je Objekt und Thema und die Tagesmail-Karte', fv.length);
    ok(/Ampel gelb/.test(ev("fzRechtView()")) && /Stand je Objekt/.test(ev("S.set=false;S.o=null;goT('Fristen','Übersicht');gView('Fristen')")), 'Unterpunkt „Gesetzliche Fristen“ und Sprung in die Übersicht');
    const mg = ev("const m={id:'mxFz',name:'Neu',r:{Tickets:true}};L('ma').push(m);const s=MIG.find(x=>x.v==2).up(D);const a=m.r.Fristen===true&&s.ids.includes('mxFz');MIG.find(x=>x.v==2).down(D,s);const b=m.r.Fristen===undefined;D.ma=L('ma').filter(x=>x.id!='mxFz');[a,b].join()");
    ok(mg === 'true,true' && ev("SCHEMA") === 5, 'Datenmodell Version 2 schaltet den Reiter für alle Mitarbeiter mit Rechten frei und lässt sich zurücknehmen', mg);
    ev("document=_doc;D.me='Admin';D.ma=L('ma').filter(m=>!/^maFz/.test(m.id));D.objekte=L('objekte').filter(o=>!/^oF[zm]$/.test(o.id));D.etv=L('etv').filter(e=>!/^etFz/.test(e.id));D.tops=L('tops').filter(t=>t.id!='tpFz');D.frst={};D.frmd={};S.fzJ=0;chDiff()");
  }
  /* 31. Versammlung durchführen (Schritt 2, 23.12.2026): Leitung mit Verlauf, Kommen und Gehen, Stimmprinzip und Mehrheiten, Unterschriften am Tablet, Tonaufnahme, Löschfristen, Unterschriftstermin, Versand, Datenmodell 3 */
  {
    ev("L('objekte').push({id:'oVs',name:'WEG Vs',art:'WEG',vw:'Admin'});L('einheiten').push({id:'uVs1',obj:'WEG Vs',einh:'1',mea:300},{id:'uVs2',obj:'WEG Vs',einh:'2',mea:300},{id:'uVs3',obj:'WEG Vs',einh:'3',mea:400});L('zugaenge').push({id:'zVs1',name:'Anna Alt',rolle:'Eigentümer',obj:'WEG Vs',einh:'1',mail:'anna@example.de'},{id:'zVs2',name:'Bernd Blau',rolle:'Eigentümer',obj:'WEG Vs',einh:'2'},{id:'zVs3',name:'Clara Cord',rolle:'Eigentümer',obj:'WEG Vs',einh:'3',mail:'clara@example.de'});L('etv').push({id:'etVs1',obj:'WEG Vs',datum:td(),typ:'ordentlich',st:'eingeladen',mart:'auf',mhin:1,eleit:'Admin'});L('tops').push({id:'tVs1',etv:lab(evG('etVs1')),text:'Jahresabrechnung 2025 genehmigen',inv:1});S.ev='etVs1';D.me='Admin';window._ask=ask;ask=(t,h,fn)=>fn()");
    ok(ev("EV_MART.some(m=>m[0]=='auf')&&!!DEFVL[EV_VL.auf]&&/Zwei getrennte Einwilligungen/.test(DEFVL[EV_VL.auf])&&rcfg('tonMonate')===2&&/tonMonate/.test(rechtCard())&&OF.some(f=>f.k=='stimm')&&OF.some(f=>f.k=='beirat')&&SCHEMA===5"), 'Mitschrift-Art „Tonaufnahme in der Software“ mit eigenem Hinweis, Aufbewahrung 2 Monate, Objektfelder Stimmprinzip und Beirat, Datenmodell 3');
    const sp = ev("const e=evG('etVs1'),o=L('objekte').find(x=>x.id=='oVs');const a=[evStimm(e),evStimmen(e).all];o.stimm='MEA';a.push(evStimm(e),evStimmen(e).all);e.stimm='einheiten';a.push(evStimm(e),evStimmen(e).all);e.stimm='';o.stimm='';a.join()");
    ok(sp === 'koepfe,3,mea,1000,einheiten,3', 'Stimmprinzip: Vorgabe Köpfe (§ 25 Abs. 2 WEG), je Objekt MEA, je Versammlung überschreibbar; Stimmen gesamt stimmen', sp);
    const op = ev("vsOpen('etVs1');const e=evG('etVs1');[e.lauf,!!e.evon,e.verlauf.length,e.verlauf[0].art].join()");
    ok(op === 'offen,true,1,eroeffnet', 'Versammlung eröffnen: läuft, Beginn mit Uhrzeit, Verlauf', op);
    const kg = ev("vsKommt('etVs1','zzVs1',0);evAnw('etVs1','zzVs2','da','a');const e=evG('etVs1'),A=e.anw;const a1=[A.zzVs1.da,!!A.zzVs1.von,!!A.zzVs2.von,evStimmen(e).da];vsGeht('etVs1','zzVs2',0);a1.push(!!A.zzVs2.bis,evDa(A.zzVs2),evStimmen(e).da,evPers(e).length);evAnw('etVs1','zzVs2','da','a');a1.push(!A.zzVs2.bis,evStimmen(e).da,e.verlauf.filter(v=>v.art=='kommt'||v.art=='geht').map(v=>v.wer).join('|'));a1.join()");
    ok(kg === 'a,true,true,2,true,false,1,1,true,2,Anna Alt|Bernd Blau', 'Kommen und Gehen: Ankunft setzt Anwesenheit und Uhrzeit, Gehen nimmt die Person aus Stimmen und Anwesenden, Rückkehr zählt wieder; Verlauf mit Namen', kg);
    const sg = ev("const e=evG('etVs1'),a=vsA(e,'zzVs1',0),S0={d:'data:image/jpeg;base64,/9j/',w:600,h:180,am:dkNow()};a.sigA=S0;a.sigE=S0;a.sigT=S0;vsSigOk('etVs1','zzVs1',0);const r=[a.ok,a.okT,e.verlauf.slice(-1)[0].art,e.verlauf.slice(-1)[0].txt];evAnw('etVs1','zzVs2','ok',true);r.push(evGateTon(e).ok,evGate(e).ok);vsTonOk('etVs1','zzVs2',0,true);r.push(evGateTon(e).ok);vsA(e,'zzVs2',0).widT=1;r.push(evGateTon(e).ok,/Bernd Blau/.test(evGateTon(e).why.join(' ')));delete vsA(e,'zzVs2',0).widT;r.join()");
    ok(sg === '1,1,unterschrift,Anwesenheit, Einwilligung Mitschrift, Einwilligung Tonaufnahme,false,true,true,false,true', 'Unterschrift am Tablet setzt Anwesenheit und beide Einwilligungen getrennt; Ton nur aufbewahren, wenn alle Anwesenden einwilligen; Widerruf sperrt', sg);
    ev("window._F={};['evb_ja','evb_nein','evb_enth','evb_erg','evb_msg','evb_text','evb_mehr','evb_basis','vs_d','vs_v','vs_b','vs_o','vs_leit','vs_beirat','vs_sg'].forEach(k=>_F[k]={value:'',dataset:{},textContent:''});_F.evb_top={value:'1'};_F.evb_verk={checked:true};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=='getElementById'?(id=>_F[id]||_doc.getElementById(id)):k=='querySelectorAll'?(sel=>sel=='.vs_unt'?(_F.__qs||[]):_doc.querySelectorAll(sel)):_doc[k]});EV.beId='etVs1'");
    const b1 = ev("_F.evb_text.value='Die Jahresabrechnung 2025 wird genehmigt.';_F.evb_ja.value='1';_F.evb_nein.value='1';_F.evb_enth.value='0';_F.evb_erg.value='angenommen';_F.evb_mehr.value='einfach';_F.evb_basis.value='abgegeben';evBeOk('etVs1','');const e=evG('etVs1');[(e.be||[]).length,/reicht das Ergebnis nicht/.test(_F.evb_msg.textContent)].join()");
    ok(b1 === '0,true', 'Gleichstand ist nicht „angenommen“ – der Dialog weist darauf hin', b1);
    const b2 = ev("_F.evb_ja.value='2';_F.evb_nein.value='0';_F.evb_msg.textContent='';evBeOk('etVs1','');const e=evG('etVs1'),b=e.be[0];[e.be.length,b.erg,b.stimm,b.mehr,b.basis,b.anw.da,b.anw.all,b.anw.k,!!b.anw.t,e.verlauf.slice(-1)[0].art].join()");
    ok(b2 === '1,angenommen,koepfe,einfach,abgegeben,2,3,koepfe,true,beschluss', 'Beschluss mit Stimmprinzip, Mehrheitserfordernis und Anwesenheit im Moment der Abstimmung (2 von 3 Köpfen); Verlauf', b2);
    const mq = ev("const e=evG('etVs1');[evMehrOk({ja:2,nein:1,enth:0,mehr:'zweidrittel',basis:'abgegeben'},e),evMehrOk({ja:2,nein:0,enth:0,mehr:'dreiviertel',basis:'alle'},e),evMehrOk({ja:3,nein:0,enth:0,mehr:'allstimmig'},e),evMehrOk({ja:2,nein:0,enth:1,mehr:'allstimmig'},e),evMehrOk({ja:1,nein:0,enth:5,mehr:'einstimmig'},e),evMehrOk({ja:1,nein:1,enth:0,mehr:'einfach'},e),evMehrOk({ja:2,nein:0,enth:0,mehr:'zweidrittel',basis:'anwesend',anw:{da:3}},e)].join()");
    ok(mq === 'true,false,true,false,true,false,true', 'Mehrheiten: Zweidrittel der abgegebenen, Dreiviertel aller, allstimmig, einstimmig (Enthaltungen zählen nicht), einfache Mehrheit bei Gleichstand nein, Bezug „anwesend“ aus der Momentaufnahme', mq);
    const au = ev("_F.evb_erg.dataset={};_F.evb_ja.value='2';_F.evb_nein.value='1';_F.evb_enth.value='0';_F.evb_mehr.value='dreiviertel';_F.evb_basis.value='abgegeben';evBeAuto();const a=_F.evb_erg.value;_F.evb_mehr.value='einfach';evBeAuto();[a,_F.evb_erg.value].join()");
    ok(au === 'abgelehnt,angenommen', 'Ergebnisvorschlag folgt dem gewählten Mehrheitserfordernis', au);
    const ns = ev("vsPause('etVs1');vsWeiter('etVs1');const e=evG('etVs1'),t=evNsText(e,null);[/Anwesend oder vertreten bei der Abstimmung: 2 von 3 Köpfe/.test(t),/Abstimmung: .*\\(Köpfe\\)/.test(t),/Unterbrechungen: \\d\\d:\\d\\d–\\d\\d:\\d\\d Uhr/.test(t),/Kommen und Gehen \\(Anwesenheitsliste\\): .*Bernd Blau bis \\d\\d:\\d\\d Uhr/.test(t),e.lauf,e.verlauf.filter(v=>v.art=='unterbrochen'||v.art=='fortgesetzt').length].join()");
    ok(ns === 'true,true,true,true,offen,2', 'Niederschrift nennt Anwesenheit je Abstimmung, Stimmprinzip, Unterbrechungen sowie Kommen und Gehen', ns);
    const pdf = ev("(()=>{try{evListePdf(evG('etVs1'));return 'ok'}catch(x){return 'ERR '+x.message}})()");
    ok(pdf === 'ok' || /Blob|URL|createObjectURL|window|document/.test(pdf), 'Anwesenheitsliste auf Papier mit Spalte „Ton“ lässt sich erzeugen', pdf);
    ok(/Tonaufnahme in der Software/.test(ev("evEntry(L('etv').filter(e=>e.id=='etVs1'),'x')")) && /braucht den eigenen Server/.test(ev("evMicHtml(evG('etVs1'),evGate(evG('etVs1')))")), 'Liste nennt die Mitschrift-Art; ohne Server erklärt die Mitschrift-Karte, dass die Tonaufnahme den eigenen Server braucht');
    const cl = ev("vsClose('etVs1');const e=evG('etVs1');[e.lauf,!!e.ebis,e.st,e.verlauf.slice(-1)[0].art].join()");
    ok(cl === 'zu,true,durchgeführt,geschlossen', 'Schließen: Ende mit Uhrzeit, Stand „durchgeführt“, Verlauf; danach wird der Unterschriftstermin geplant', cl);
    const d3 = plus(3);
    const sv1 = ev("_F.vs_d.value='" + d3 + "';_F.vs_v.value='10:00';_F.vs_b.value='10:30';_F.vs_o.value='Verwaltungsräume, Musterweg 1';_F.vs_leit.value='Admin';_F.vs_beirat.value='Clara Cord';_F.__qs=[{checked:true,dataset:{k:'zzVs1'}},{checked:false,dataset:{k:'zzVs2'}}];vsSignSave('etVs1');const e=evG('etVs1'),T=e.sigT,t=L('termine').find(x=>x.id==T.termin),ics=vsIcs(e);[T.datum,T.von,T.bis,T.keys.join('|'),T.beirat,T.wer.length,!!t,t&&t.titel,e.anw.zzVs1.unt,e.anw.zzVs2.unt,e.verlauf.slice(-1)[0].art,/BEGIN:VEVENT/.test(ics)&&/DTSTART;TZID=Europe\\/Berlin:" + d3.replace(/-/g, '') + "T100000/.test(ics)&&/SUMMARY:Unterschrift der Niederschrift/.test(ics)].join()");
    ok(sv1 === d3 + ',10:00,10:30,zzVs1,Clara Cord,3,true,Unterschrift Niederschrift ' + ev("lab(evG('etVs1'))") + ',1,0,sigplan,true', 'Unterschriftstermin: Datum, Zeit, Ort, bereite Eigentümer und Beiratsvorsitz; Termin unter Büro › Termine; ICS-Datei', sv1);
    const sd = ev("(()=>{try{vsSignSend('etVs1')}catch(x){return 'ERR '+x.message}const e=evG('etVs1'),V=e.sigT.vers;return [V.some(v=>v.wer=='Clara Cord'&&v.weg=='Brief'),L('doks').some(d=>d.quelle=='Unterschriftstermin'&&/Clara Cord/.test(d.text)),S.mq&&S.mq.msgs.length,S.mq&&S.mq.msgs[0].to,S.mq&&S.mq.msgs[0].att.length].join()})()");
    ok(sd === 'true,true,1,anna@example.de,1', 'Einladungen: E-Mail mit ICS-Anhang für Anna, Briefentwurf für den Beiratsvorsitz ohne E-Mail, Versandprotokoll', sd);
    const fz = ev("const o=L('objekte').find(x=>x.id=='oVs'),e=evG('etVs1');const a=fzCalc('etv',o," + Y + ").fehlt.join('|');e.unt={am:dkNow(),von:'Admin',name:'Niederschrift.pdf',typ:'application/pdf',d:'data:application/pdf;base64,JVBERi0='};const b=fzCalc('etv',o," + Y + ").fehlt.join('|');[/Unterschrift der Niederschrift am/.test(a),/Versand der Niederschrift an alle Eigentümer/.test(b),fzCalc('etv',o," + Y + ").idx].join()");
    ok(fz === 'true,true,3', 'Fristen: nach der Versammlung fehlt erst die Unterschrift (mit Termin), dann der Versand; Stufe bleibt „durchgeführt“', fz);
    ev("evTxtSet('etVs1','Mitschrift der Versammlung – Testtext.');evG('etVs1').ton={teile:2,dauer:60}");
    const vd = ev("vsVersandDone('etVs1',1);const e=evG('etVs1'),o=L('objekte').find(x=>x.id=='oVs');[e.st,!!(e.vers&&e.vers.am),e.vers.offen.length,e.verlauf.some(v=>v.art=='versand'),e.mdel===td(),evTxt('etVs1'),e.ton.loeschen===td(),fzCalc('etv',o," + Y + ").idx].join()");
    ok(vd === 'Protokoll versendet,true,3,true,true,,true,4', 'Versand abschließen: Stand „Protokoll versendet“ (Fristen Stufe 4), offene Empfänger vermerkt, danach Mitschrift und Ton gelöscht', vd);
    const tn = ev("const r=vsTonNacht();[r.loeschen.join('|'),r.behalten.length,r.monate].join()");
    ok(tn === 'etVs1,0,2', 'Liste für den Nachtlauf des Servers: zu löschende und aufzubewahrende Tonaufnahmen, Frist in Monaten', tn);
    const hd = ev("L('etv').push({id:'etVs2',obj:'WEG Vs',datum:'" + plus(-95) + "',typ:'ordentlich',st:'durchgeführt'},{id:'etVs3',obj:'WEG Vs',datum:'" + plus(-95) + "',typ:'ordentlich',st:'durchgeführt',mlFrist:'" + plus(10) + "'},{id:'etVs4',obj:'WEG Vs',datum:'" + plus(-96) + "',typ:'ordentlich',st:'durchgeführt'});evTxtSet('etVs2','alt');evTxtSet('etVs3','alt');evTxtSet('etVs4','alt');L('rechtsfaelle').push({id:'rfVs',obj:'WEG Vs',art:'WEG: Beschlussanfechtung',st:'offen',etv:lab(evG('etVs4'))});const e2=evG('etVs2'),e3=evG('etVs3'),e4=evG('etVs4');const r=[vsLoeschDatum(e3),!!evHold(e4),evHold(e4).art,!evHold(e2),evLoeschListe().map(e=>e.id).join('|')];const n=evLoeschLauf();r.push(n,e2.mdel===td(),evTxt('etVs2'),!e3.mdel,!e4.mdel,L('tickets').some(t=>t.auto=='mlx|etVs2'));e4.sperre={am:dkNow(),von:'Admin',grund:'Test'};r.push(evHold(e4).art);delete e4.sperre;r.join()");
    ok(hd === plus(10) + ',true,rechtsfall,true,etVs2,1,true,,true,true,true,manuell', 'Löschung: Frist zwei Monate, Übergangsfrist (mlFrist) verlängert, Beschlussanfechtung (Rechtsfall je Versammlung) und Löschsperre von Hand sperren, automatischer Lauf löscht nur Fälliges und legt ein Ticket an', hd);
    const m3 = ev("D.beschluesse=[{id:'bA',obj:'WEG Vs',top:'TOP 1',datum:'2025-05-05',text:'Alt',ergebnis:'abgelehnt',status:'gültig'},{id:'bB',obj:'WEG Vs',top:'TOP 2',datum:'2025-05-05',text:'Alt 2',ergebnis:'angenommen (12:3)',status:'angefochten'}];L('etv').push({id:'etVs5',obj:'WEG Vs',datum:'" + plus(-95) + "',typ:'ordentlich',st:'durchgeführt'});evTxtSet('etVs5','alte Mitschrift');const n0=L('beschl').length,M=MIG.find(x=>x.v==3),st=M.up(D);const nb=L('beschl').slice(-2);const r=[L('beschl').length-n0,nb[0].erg,nb[0].alt,nb[1].erg,nb[1].anf,!D.beschluesse,D.beschlAlt.length,evG('etVs5').mlFrist===ad(td(),28),st.ids.length,st.alt.includes('etVs5')];M.down(D,st);r.push(L('beschl').length===n0,D.beschluesse.length,!D.beschlAlt,!evG('etVs5').mlFrist);r.join()");
    ok(m3 === '2,abgelehnt,bA,angenommen,angefochten,true,2,true,2,true,true,2,true,true', 'Datenmodell 3: zweite Beschlussliste wird in die Beschluss-Sammlung übernommen (Ergebnis gemappt, Anfechtung vermerkt), alte Mitschriften bekommen vier Wochen Übergang; rückwärts vollständig', m3);
    const tw = ev("const u=tonWav(new Float32Array(48000).fill(0.5),48000),v=new DataView(u.buffer);[u.length,String.fromCharCode(u[0],u[1],u[2],u[3]),v.getUint32(24,true),v.getUint16(22,true),v.getUint16(34,true),v.getInt16(44,true),tonSrv(),tonOK()].join()");
    ok(tw === '32044,RIFF,16000,1,16,16384,false,false', 'tonWav: 48 kHz → 16 kHz mono 16 Bit mit gültigem WAV-Kopf; ohne Server keine Aufnahme in der Software', tw);
    const vw = ev("S.ev='etVs1';const h=evView();[/Leitung · /.test(h),/5 · Nach der Versammlung/.test(h),/Zeiten · Tablet · Ton/.test(h),/versendet /.test(h),/Löschsperre setzen/.test(h),/Verteilprüfung öffnen/.test(h),/Schließung zurücknehmen/.test(h)].join()");
    ok(vw === 'true,true,true,true,true,true,true', 'Versammlungsansicht: Karte „Leitung“, Spalte „Zeiten · Tablet · Ton“ und Karte 5 (Unterschrift, Ablage, Versand, Löschung)', vw);
    ok(/an einer Stelle geführt/.test(ev("XV.BeschlV()")), 'Finanzen › Beschlüsse zeigt die eine Beschluss-Sammlung (§ 24 Abs. 7 WEG)');
    ev("document=_doc;ask=_ask;D.me='Admin';S.ev=null;S.mq=null;D.objekte=L('objekte').filter(o=>o.id!='oVs');D.einheiten=L('einheiten').filter(u=>!/^uVs/.test(u.id));D.zugaenge=L('zugaenge').filter(z=>!/^zVs/.test(z.id));D.etv=L('etv').filter(e=>!/^etVs/.test(e.id));D.tops=L('tops').filter(t=>t.id!='tVs1');D.rechtsfaelle=L('rechtsfaelle').filter(r=>r.id!='rfVs');D.termine=L('termine').filter(t=>!/Unterschrift Niederschrift WEG Vs/.test(t.titel||''));D.doks=L('doks').filter(d=>d.quelle!='Unterschriftstermin');D.beschl=L('beschl').filter(b=>b.obj!='WEG Vs');D.tickets=L('tickets').filter(t=>!/^mlx?\\|etVs/.test(t.auto||''));D.mits=L('mits').filter(m=>!/^etVs/.test(m.etv||''));delete D.beschluesse;delete D.beschlAlt;$('mo').innerHTML=''");
  }
  /* 32. Inserieren (Schritt 3, 23.12.2026): Exposé aus Objekt, Einheit und Vertrag, Datenmodell 4, Recht „Inserate veröffentlichen“ mit Kostenbestätigung und Vorlage, Pausieren, Kettenschritt „Inserat überall deaktivieren“, Anfragen gestaffelt und aus dem Postfach, Bilder und Energiedaten */
  {
    ev("window._F={};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=='getElementById'?(id=>_F[id]||_doc.getElementById(id)):k=='querySelectorAll'?(sel=>sel=='.ins_p'?(_F.__qs||[]):_doc.querySelectorAll(sel)):_doc[k]});_ask=ask;ask=(t,h,fn)=>fn();D.me='Admin';S.mq=null;cfgSet('pt',{web:{aktiv:true}})");
    ok(ev("[SCHEMA===5,OF.some(f=>f.k=='ea_art')&&OF.some(f=>f.k=='heiz'),EXF[0][1].some(f=>f[0]=='sonst')&&EXF[3][1].some(f=>f[0]=='heiz')&&EXF[3][1].some(f=>f[0]=='ea_ww'),PST.includes('pausiert'),ANF_ST.length===6&&ANF_ST.includes('Warteliste'),MIG.some(m=>m.v==4)].join()") === 'true,true,true,true,true,true', 'Datenmodell 4, Energiefelder und Heizungsart am Objekt, Felder Sonstiges/Heizungsart/Warmwasser am Exposé, Status „pausiert“, sechs Anfrage-Stufen');
    const ad = ev("JSON.stringify([exAdr('Musterstraße 12a, 12345 Berlin'),exAdr('Haus A'),exAdr('Am Markt 3-5, 80331 München')])");
    ok(ad === JSON.stringify([{ str: 'Musterstraße', hnr: '12a', plz: '12345', ort: 'Berlin' }, null, { str: 'Am Markt', hnr: '3-5', plz: '80331', ort: 'München' }]), 'exAdr liest Straße, Hausnummer, PLZ und Ort aus dem Objektnamen', ad);
    const ex1 = ev("const o=L('objekte').find(x=>x.id=='o1');Object.assign(o,{ea_art:'Verbrauchsausweis',ea_wert:'120',ea_tr:'Erdgas',ea_bj:'1990',ea_kl:'D',heiz:'Gasheizung',ea_dat:'2020-03-01'});const n0=L('expose').length;const r=exVon('Haus A','W2',{miete:520,quelle:'Test'});window._exId=r.id;[r.obj,r.einh,r.ea_art,r.ea_wert,r.heiz,r.ea_kl,String(r.flaeche),String(r.preis),r.st,r.oart,r.log.length,L('expose').length-n0,exFuer('Haus A','W2')===r,exHolen('Haus A','W2')===r,L('expose').length-n0].join()");
    ok(ex1 === 'Haus A,W2,Verbrauchsausweis,120,Gasheizung,D,40,520,in Vorbereitung,Wohnung,1,1,true,true,1', 'exVon: Exposé aus Objekt (Energieausweis, Heizung), Einheit (Fläche) und Kettenwerten (Miete); exFuer/exHolen finden es wieder statt doppelt anzulegen', ex1);
    const mg4 = ev("L('inserate').push({id:'insM1',obj:'WEG B',einh:'E1',portal:'',miete:400,st:'Inseriert'});const m=MIG.find(x=>x.v==4),s=m.up(D),i=L('inserate').find(x=>x.id=='insM1'),e=L('expose').find(x=>x.id==i.exid);const a=[s.neu.length,s.link.includes('insM1'),!!e,e&&e.st,e&&e.obj,e&&String(e.preis)];m.down(D,s);a.push(i.exid===undefined,!L('expose').some(x=>x.id==(e||{}).id));D.inserate=L('inserate').filter(x=>x.id!='insM1');a.join()");
    ok(mg4 === '1,true,true,in Vermarktung,WEG B,400,true,true', 'Datenmodell 4: altes Inserat ohne Exposé bekommt eines (Stand aus dem Inserat übernommen), rückwärts vollständig', mg4);
    const re = ev("L('ma').push({id:'maIn1',name:'Mona Inserat',pos:'Vermietung'},{id:'maIn2',name:'Vera Vorlage',pos:'Vermietung'});const a=[];D.me='Admin';a.push(insDarf());D.me='Vera Vorlage';a.push(insDarf());D.me='Mona Inserat';a.push(insDarf());L('ma').find(m=>m.id=='maIn1')[INS_R]=true;a.push(insDarf(),insBerechtigte().join('|'));D.me='Admin';a.push(/Darf Inserate veröffentlichen/.test(mac()));D.me='Vera Vorlage';a.push(/Darf Inserate veröffentlichen/.test(mac()));D.me='Admin';a.join()");
    ok(re === 'true,false,false,true,Admin|Mona Inserat,true,false', 'Recht „Inserate veröffentlichen“: Admin immer, Mitarbeiter nur mit Häkchen; Berechtigte = Admin und Mitarbeiter mit Recht; Häkchen sieht nur der Admin', re);
    const vo = ev("D.me='Vera Vorlage';D.notif=[];const r=L('expose').find(x=>x.id==_exId);r.pt={};ptPublish(_exId,'online');_F.ins_notiz={value:'bitte zuerst nur Website'};insVorlegenOk(_exId,['web']);[!!(r.vorlage&&!r.vorlage.erledigt),r.vorlage.von,r.vorlage.notiz,(r.vorlage.portale||[]).join(),D.notif.filter(n=>n.an=='Admin'||n.an=='Mona Inserat').length,L('tickets').some(t=>/Inserat freigeben/.test(t.titel)),(r.pt.web||{}).st||'-',r.log[r.log.length-1].art].join()");
    ok(vo === 'true,Vera Vorlage,bitte zuerst nur Website,web,2,true,-,vorgelegt', 'Ohne Recht wird nichts übertragen: Vorlage mit Notiz, Glocke an alle Berechtigten, Ticket, Verlaufseintrag', vo);
    const kb = await ev("D.me='Mona Inserat';D.notif=[];_F.__qs=[{checked:true,dataset:{k:'web'}}];const r=L('expose').find(x=>x.id==_exId);insBestOk(_exId).then(()=>[r.pub.length,r.pub[0].von,r.pub[0].portale.join(),!!r.vorlage.erledigt,r.vorlage.durch,D.notif.some(n=>n.an=='Vera Vorlage'&&/veröffentlicht/.test(n.text)),(r.pt.web||{}).st,r.log.some(l=>l.art=='kostenbestätigt'),r.log.some(l=>l.art=='veröffentlicht')].join())");
    ok(kb === '1,Mona Inserat,web,true,Mona Inserat,true,online,true,true', 'Mit Recht: Kostenbestätigung je Portal (Name, Zeit, Portale am Exposé), Vorlage erledigt, Nachricht an die vorlegende Person, eigene Website online, Verlauf', kb);
    const pa = await ev("const r=L('expose').find(x=>x.id==_exId);insPause(_exId,'web').then(()=>{const a=[r.pt.web.st,!!r.pt.web.pause];return insWeiter(_exId,'web').then(()=>{a.push(r.pt.web.st);return ptPublish(_exId,'online','web',1)}).then(()=>{a.push(r.pt.web.st,!!r.pt.web.pause);return a.join()})})");
    ok(pa === 'pausiert,true,pausiert,online,false', 'Pausieren nimmt das Inserat zurück und merkt „pausiert“; Fortsetzen verlangt die Kostenbestätigung, danach wieder online ohne Merker', pa);
    const kt = await ev("D.me='Admin';const c=nvStart({obj:'Haus A',einh:'W2',ab:'" + plus(40) + "',miete:520,nk:100,kaution:1560});window._ktId=c.id;const r=L('expose').find(x=>x.id==_exId);const i=c.steps.findIndex(s=>s.k=='insoff'),v=c.steps.findIndex(s=>s.k=='vtr');const a=[i>0&&i===v+1,r.pt.web.st];ktStep(c.id,'vtr',1);a.push(c.steps.find(s=>s.k=='vtr').done===td());new Promise(res=>setTimeout(()=>{a.push(r.pt.web.st,!!c.steps.find(s=>s.k=='insoff').done,r.log.some(l=>l.art=='deaktiviert'));res(a.join())},60))");
    ok(kt === 'true,online,true,deaktiviert,true,true', 'Kette Neuvermietung: Schritt „Inserat überall deaktivieren“ folgt auf die Vertragsunterschrift und läuft beim Abhaken von selbst (Website deaktiviert, Schritt erledigt, Verlauf)', kt);
    const iv = ev("D.me='Admin';const h=insView();D.me='Vera Vorlage';const h2=insView();D.me='Admin';[/Sicht auf die Exposés/.test(h),/Haus A/.test(h),/Pflichtangaben/.test(h),/Veröffentlichen/.test(h),/Vorlegen/.test(h2),/Exposé aus Objekt und Einheit anlegen/.test(h),/GModG/.test(h),/Inserate/.test(XV.Vermietung('Inserate'))].join()");
    ok(iv === 'true,true,true,true,true,true,true,true', 'Vermietung › Inserate zeigt die Exposé-Sicht mit Pflichtangaben, Portalständen und Rollen-Schaltfläche (Veröffentlichen / Vorlegen)', iv);
    const st = ev("D.anfragen=L('anfragen').filter(a=>!/^anIn/.test(a.id));const r=L('expose').find(x=>x.id==_exId);for(let i=1;i<=7;i++)L('anfragen').push({id:'anIn'+i,name:'Bewerber '+i,einh:'W2',kontakt:'b'+i+'@test.invalid',mail:'b'+i+'@test.invalid',datum:'" + plus(-8) + "',st:'neu',exid:_exId});cfgSet('anfStaffel',5);S.mq=null;const n=anfStaffel(_exId);const a=[n,L('anfragen').filter(x=>x.exid==_exId&&x.st=='Besichtigung').length,L('anfragen').filter(x=>x.exid==_exId&&x.st=='neu').length,S.mq&&S.mq.msgs.length,S.mq&&S.mq.msgs[0].to,/Staffel/.test(anfStaffelCard()),/Anfragen je Inserat/.test(XV.Vermietung('Anfragen'))];anfStop(_exId);a.push(r.anfStop);a.join()");
    ok(st === '5,5,2,5,b1@test.invalid,true,true,1', 'Anfragen gestaffelt: die nächsten fünf wandern zur Besichtigung mit Einladungsmails, zwei warten; Karte in Vermietung › Anfragen; Anfragenstopp', st);
    const po = ev("D.me='Admin';const it={id:'peIn1',quelle:'mail',datum:'" + today + "',von:'noreply@immobilienscout24.de',name:'ImmoScout24',betr:'Kontaktanfrage zu Ihrem Objekt W2 – Haus A',text:'Name: Hans Interessent\\nE-Mail: hans@test.invalid\\nTelefon: 0171 123456\\nNachricht: Ich interessiere mich für die Wohnung.\\nScout-ID: 123456789'};const n=anfAusPost(it);const a=L('anfragen').find(x=>x.mid=='pe:peIn1');const n2=anfAusPost(it);const it2=Object.assign({},it,{id:'peIn2',text:it.text.replace('Hans','Hanna').replace('hans@','hanna@')});eingang([it2]);const p=L('posteingang').find(x=>x.id=='peIn2');const a2=L('anfragen').find(x=>x.mid=='pe:peIn2');[n,!!a,a&&a.st,a&&a.exid==_exId,a&&a.quelle,n2,!!p,p&&p.zu.includes('Anfrage angelegt'),!!a2,a2&&a2.name].join()");
    ok(po === '1,true,Warteliste,true,ImmoScout24,0,true,true,true,Hanna Interessent', 'Anfragen aus dem Server-Postfach: Portal-Mail wird zur Anfrage (bei Anfragenstopp auf der Warteliste), nicht doppelt, Eingangseintrag vermerkt „Anfrage angelegt“', po);
    const bw = ev("const r=L('expose').find(x=>x.id==_exId);r.bilder=[{id:'b1',n:'wohnzimmer.jpg',art:'Foto',typ:'image/jpeg',sz:1000,url:'/api/files/" + 'a'.repeat(32) + "'},{id:'b2',n:'plan.png',art:'Grundriss',typ:'image/png',sz:1000,loc:1},{id:'b3',n:'ausweis.pdf',art:'Dokument',typ:'application/pdf',sz:1000,url:'/api/files/" + 'b'.repeat(32) + "'}];r.sonst='Kellerabteil, Fahrradraum';r.ea_ww='ja';r.heiz='Gasheizung';const p=bwPub(r),m=insBilderMeta(r),x=ptExData(r),o=oiXml(r,'iw','CHANGE',m);[p.bilder.length,p.bilder[0].url,p.heiz,p.ea.ww,p.sonst,m.length,m[0].gruppe+'/'+m[0].pfad,m[1].gruppe+'/'+m[1].pfad,x.heiz,x.sonst,x.ea_ww,/<mitwarmwasser>true<\\/mitwarmwasser>/.test(o),/<sonstige_angaben>Kellerabteil, Fahrradraum<\\/sonstige_angaben>/.test(o),/<befeuerung [^>]*GAS=\"true\"/.test(o),/<anhang location=\"EXTERN\" gruppe=\"TITELBILD\">/.test(o)&&/<pfad>bild2.png<\\/pfad>/.test(o)].join()");
    ok(bw === '1,/mieten/bild/' + 'a'.repeat(32) + ',Gasheizung,ja,Kellerabteil, Fahrradraum,2,TITELBILD/bild1.jpg,GRUNDRISS/bild2.png,Gasheizung,Kellerabteil, Fahrradraum,ja,true,true,true,true', 'Website bekommt nur Server-Bilder (öffentlicher Pfad) und volle Energiedaten; OpenImmo: Warmwasser, Sonstiges, Befeuerung, Anhänge; Exposé-Daten für den Server mit Heizung und Sonstigem', bw);
    ev("document=_doc;ask=_ask;D.me='Admin';S.mq=null;D.expose=L('expose').filter(x=>x.id!=_exId);D.inserate=L('inserate').filter(x=>!x.exid||x.exid!=_exId);D.ma=L('ma').filter(m=>!/^maIn/.test(m.id));D.anfragen=L('anfragen').filter(a=>!/^anIn/.test(a.id)&&!/^pe:peIn/.test(a.mid||''));D.posteingang=L('posteingang').filter(p=>!/^peIn/.test(p.id));D.ketten=L('ketten').filter(k=>k.id!=_ktId);D.tickets=L('tickets').filter(t=>!/^(inspub|insoff)\\|/.test(t.auto||''));D.notif=[];const o=L('objekte').find(x=>x.id=='o1');['ea_art','ea_wert','ea_tr','ea_bj','ea_kl','heiz','ea_dat'].forEach(k=>delete o[k]);delete cfg().pt;delete cfg().anfStaffel");
  }
  /* 33. Objektablage (Schritt 4, 23.12.2026): Ordnervorlagen je Verwaltungsart, Einrichtung, ZIP-Baum, Pfade und Dateinamen aus Bausteinen, Regeln für den Eingang, Ablegen mit Journal und Rückgängig,
     Sammelbestätigung, Nicht zuordenbar, Verschieben, Vertraulichkeit und Leserechte, Löschliste, Fristen-Vorschlag, Überführung alter Ordner, neue Objekte, Objekte aus PDF, Ansichten, Posteingang */
  {
    const s33 = ev("[typeof oaEinrichten,typeof oaRegeln,typeof oaAblegen,typeof oaLoeschliste,typeof oaLesen,typeof oaMigPlan,typeof impPdfText,typeof XO.Unterlagen,typeof XV.DokumenteV,SCHEMA,MIG.some(m=>m.v==5),OA_VOR.WEG.length,OA_VOR.MV[1][1],OA_VOR.MV[3][1],OA_ART.length>=25].join()");
    ok(s33 === 'function,function,function,function,function,function,function,function,function,5,true,10,Mieter und Mietverträge,Betriebskostenabrechnungen,true', 'Modul Objektablage geladen: Datenmodell 5, zehn Ordner je Gruppe, Mietgruppe mit 02 Mieter und 04 Betriebskosten', s33);
    const e33 = ev("oaEinrichten('vorschlag');const c=oaCfg();[oaFertig(),c.weg,c.baum.WEG.length,c.baum.WEG[2].aufb,c.baum.WEG[4].aufb,c.baum.MV[7].aufb,c.zuord.WEG['Heizkostenabrechnung'],c.zuord.MV['Rechnung'],c.zuord.WEG['Protokoll'],Object.keys(c.zuord.WEG).length===OA_ART.length,L('abljournal').some(j=>j.art=='eingerichtet')].join()");
    ok(e33 === 'true,vorschlag,10,0,8,6,04,05,03,true,true', 'Einrichtung mit Vorschlag: Beschlüsse dauerhaft, Belege 8 Jahre, Schriftverkehr 6 Jahre, jede Dokumentart hat einen Ordner, Journal', e33);
    const z33 = ev("const b=oaBaumAusPfaden(['01 Verträge/','01 Verträge/Verwalter/','02 Mieter/x.pdf','Fotos/','__MACOSX/x']);[b.length,b[0].nr,b[0].name,b[0].kinder.length,b[0].kinder[0].name,b[1].nr,b[1].name,b[2].nr,b[2].name].join('|')");
    ok(z33 === '3|01|Verträge|1|Verwalter|02|Mieter|03|Fotos', 'Ordnerbaum aus ZIP-Pfaden: Nummern aus den Namen, Unterordner, Zählung für Ordner ohne Nummer, Systemordner ausgelassen', z33);
    const p33 = ev("const o=L('objekte').find(x=>x.name=='Haus A');o.nr='042';const d={obj:'Haus A',kat:'Rechnung',datum:'2026-03-05',absender:'Müller GmbH',betreff:'Heizungswartung: Rechnung 4711/2026',orig:'scan.pdf',typ:'application/pdf',ordner:'05'};const p=oaPfad(d);[oaObjName(o),oaDateiname(d,1),p.pfad,oaPfadTeile({obj:'Haus A',kat:'Mietvertrag',einh:'W1',ordner:'02',orig:'v.pdf'}).join('/'),oaPfadTeile({personal:'maX',orig:'a.pdf'}).join('/')].join('|')");
    ok(p33 === '042 Haus A|2026-03-05 Rechnung Müller GmbH Heizungswartung Rechnung 4711 2026.pdf|042 Haus A/05 Buchhaltung und Belege/2026-03-05 Rechnung Müller GmbH Heizungswartung Rechnung 4711 2026.pdf|042 Haus A/02 Mieter und Mietverträge/W1|Personal/maX', 'Ordnername „Nummer Name“, Dateiname aus Bausteinen (Datum Art Absender Betreff, unzulässige Zeichen ersetzt), Mieterakte unter 02 je Einheit, Personalakte', p33);
    const HK = 'Messdienst Wärme GmbH\\nHeizkostenabrechnung\\nAbrechnungszeitraum 01.01.2025 - 31.12.2025\\nLiegenschaft Haus A, Wohnung W1\\nDatum: 05.03.2026\\nSehr geehrte Damen und Herren';
    const r33 = ev("const v=oaRegeln('" + HK + "','scan_0815.pdf',null);[v.art,v.obj,v.einh,v.datum,v.periode,v.absender,v.betreff,v.ordner,v.sicher,v.gruende.length].join('|')");
    ok(r33 === 'Heizkostenabrechnung|Haus A|W1|2026-03-05|2025|Messdienst Wärme GmbH|Heizkostenabrechnung|04|true|0', 'Regeln: Art, Objekt, Einheit, Datum, Abrechnungsjahr, Absender aus dem Briefkopf, Betreff, Ordner aus der Zuordnung, sicher', r33);
    const a33 = ev("D.fzVor=[];D.notif=(D.notif||[]).filter(n=>!/Heizkostenabrechnung 2025/.test(n.text));const e=oaEingangAdd({name:'scan_0815.pdf',typ:'application/pdf',sz:1234,url:'/api/files/" + 'b'.repeat(32) + "',text:'" + HK + "',quelle:'Upload',sha:'sha1'});window._e33=e.id;const d=oaAblegen(e.id);window._d33=d.id;const v=(D.fzVor||[])[0];[e.st,d.kat,d.obj,d.einh,d.ordner,d.pfad,String(d.vert),d.hist.length,d.hist[0].was,L('abljournal').filter(j=>j.art=='abgelegt'&&j.dokid==d.id).length,v&&v.th,v&&v.j,v&&v.st,/Heizkostenabrechnung 2025 für Haus A/.test((D.notif||[]).map(n=>n.text).join('|'))].join('|')");
    ok(a33 === 'abgelegt|Heizkostenabrechnung|Haus A|W1|04|042 Haus A/04 Betriebskostenabrechnungen/2026-03-05 Heizkostenabrechnung Messdienst Wärme GmbH Heizkostenabrechnung.pdf|undefined|1|abgelegt|1|hk|2026|Abrechnung eingegangen|true', 'Eingang → Ablegen: Pfad im nummerierten Baum, Verlauf, Journal; Heizkostenabrechnung erzeugt einen Statusvorschlag für die Fristen (Jahr 2026 = Abrechnung 2025) und eine Glocke', a33);
    const u33 = ev("const e2=oaEingangAdd({name:'scan_0816.pdf',typ:'application/pdf',sz:99,text:'Messdienst Wärme GmbH\\nHeizkostenabrechnung\\nAbrechnungszeitraum 01.01.2025 - 31.12.2025\\nLiegenschaft Haus A\\nDatum: 05.03.2026',quelle:'Upload',sha:'sha2'});const d2=oaAblegen(e2.id);window._d33b=d2.id;[d2.pfad.endsWith(' (2).pdf'),L('dokumente').filter(x=>x.pfad==d2.pfad).length,(D.fzVor||[]).length].join('|')");
    ok(u33 === 'true|1|1', 'Gleicher Dateiname im selben Ordner: nie überschreiben, Zusatz „(2)“; derselbe Fristen-Vorschlag entsteht nicht doppelt', u33);
    const n33 = ev("const e3=oaEingangAdd({name:'unbekannt.pdf',typ:'application/pdf',sz:5,text:'Irgendein Schreiben ohne Bezug, sehr geehrte Damen und Herren, mit freundlichen Grüßen',quelle:'E-Mail',meta:{von:'x@y.de',betr:'Info'}});const e4=oaEingangAdd({name:'scan.jpg',typ:'image/jpeg',sz:5,text:'',quelle:'Upload'});const r=oaAblegen(e3.id);[e3.v.sicher,e3.v.gruende.join(';'),e3.v.absender,e3.v.betreff,r===null,e3.st,e3.grund,e4.lesbar,e4.v.sicher,e4.v.gruende[0],e4.grund].join('|')");
    ok(n33 === 'false|Objekt nicht erkannt;Dokumentart unsicher|x@y.de|Info|true|nz|Objekt fehlt|false|false|keine Textebene (Scan) – keine Texterkennung eingerichtet|keine Textebene (Scan) – keine Texterkennung eingerichtet', 'Ohne Objekt: Vorschlag unsicher, Ablegen ohne Objekt landet unter „Nicht zuordenbar“ mit Grund; Scan ohne Text und ohne Texterkennung: Grund genannt', n33);
    const s33b = ev("_ask=ask;ask=(t,h,fn)=>fn();const t='Rechnung Nr. 4711\\nRechnungsdatum: 02.02.2026\\nObjekt WEG B\\nMüller Heizungsbau GmbH\\nBetrag laut Rechnung 100,00 €';const a=oaEingangAdd({name:'re1.pdf',typ:'application/pdf',sz:1,text:t,quelle:'Upload',sha:'s3'}),b=oaEingangAdd({name:'re2.pdf',typ:'application/pdf',sz:1,text:t.replace('4711','4712'),quelle:'Upload',sha:'s4'});const vor=L('ableingang').filter(e=>e.st=='offen'&&e.v.sicher).length;oaAlle();ask=_ask;[a.v.art,a.v.obj,a.v.ordner,a.v.sicher,vor,a.st,b.st,L('dokumente').filter(d=>d.eid==a.id||d.eid==b.id).length].join('|')");
    ok(s33b === 'Rechnung|WEG B|05|true|2|abgelegt|abgelegt|2', 'Sammelbestätigung legt alle sicheren Vorschläge in einem Schritt ab (Rechnung → 05 Buchhaltung und Belege)', s33b);
    const g33 = ev("const d=L('dokumente').find(x=>x.id==_d33b);const j=L('abljournal').find(x=>x.art=='abgelegt'&&x.dokid==d.id);oaRueck(j.id);const e=L('ableingang').find(x=>x.dokid==undefined&&x.name=='scan_0816.pdf');[!!j.rueck,L('dokumente').some(x=>x.id==_d33b),e&&e.st,L('abljournal').some(x=>x.art=='rückgängig')].join('|')");
    ok(g33 === 'true|false|offen|true', 'Rückgängig: die Unterlage geht zurück in den Eingang, der Journalschritt ist als zurückgenommen vermerkt', g33);
    const v33 = ev("const d=L('dokumente').find(x=>x.id==_d33);oaVerschieben(d.id,'08');const p1=d.pfad;oaVert(d.id,'2');L('ma').push({id:'maA1',name:'Mona Ablage',vertMax:'0'},{id:'maA2',name:'Vera Ablage',vorg:'Mona Ablage'},{id:'maA3',name:'Paul Personal',personal:'alle'},{id:'maA4',name:'Lena Lesen',ablAus:'Haus A'});const pa={id:'dP',personal:'maA2',kat:'Sonstiges',titel:'Arbeitsvertrag.pdf'};const res=[];D.me='Mona Ablage';res.push(oaLesen(d),oaLesen({obj:'Haus A',ordner:'05',kat:'Rechnung'}),oaLesen(pa));D.me='Vera Ablage';res.push(oaLesen(d),oaLesen(pa));D.me='Paul Personal';res.push(oaLesen(pa));D.me='Lena Lesen';res.push(oaLesen({obj:'Haus A',ordner:'05'}),oaLesen({obj:'WEG B',ordner:'05'}),oaLesen(pa));D.me='Admin';res.push(oaLesen(d),oaLesen(pa));[p1.includes('/08 Schriftverkehr/'),d.ordner,d.vert,oaStufe(d),res.join(''),L('abljournal').filter(j=>j.dokid==d.id).map(j=>j.art).join(',')].join('|')");
    ok(v33 === 'true|08|2|2|falsetruetruetruetruetruefalsetruefalsetruetrue|abgelegt,verschoben,vertraulichkeit', 'Verschieben ändert Ordner und Pfad; „streng vertraulich“: Lesegrenze 0 sperrt, Vorgabe liest alles; Personalakte nur für die Person, Vorgesetzte, Personalrolle und Admin; Ausschluss je Objekt', v33);
    const l33 = ev("L('dokumente').push({id:'dAlt',titel:'alt.pdf',obj:'Haus A',kat:'Rechnung',ordner:'05',datum:'2010-04-01',pfad:'042 Haus A/05 Buchhaltung und Belege/alt.pdf',hist:[]},{id:'dDauer',titel:'protokoll.pdf',obj:'WEG B',kat:'Protokoll',ordner:'03',datum:'2001-01-01',pfad:'x',hist:[]},{id:'dNeu',titel:'neu.pdf',obj:'Haus A',kat:'Rechnung',ordner:'05',datum:'" + today + "',pfad:'y',hist:[]});const neu=oaLoeschliste(2026);const x=neu.find(n=>n.dokid=='dAlt');[oaFrist(L('dokumente').find(d=>d.id=='dAlt')),oaFrist(L('dokumente').find(d=>d.id=='dDauer')),neu.length,x&&x.frist,x&&x.st,oaLoeschliste(2026).length].join('|')");
    ok(l33 === '2018||1|2018|offen|0', 'Löschliste: Beleg von 2010 mit 8 Jahren Frist (bis 2018) steht drauf, Protokolle dauerhaft nie, aktuelle Belege nicht; ein zweiter Lauf im selben Jahr ergänzt nichts', l33);
    const m33 = ev("const x=L('loeschliste').find(n=>n.dokid=='dAlt');oaLoeschSt(x.id,'behalten');const b=x.st;const neu27=oaLoeschliste(2027);oaLoeschSt(x.id,'frei');oaLoeschen();[b,neu27.length,x.st,!!L('dokumente').find(d=>d.id=='dAlt').geloescht,L('abljournal').some(j=>j.art=='gelöscht'&&j.dokid=='dAlt'),oaJahr(),oaJahr(),oaCfg().loeschJahr].join('|')");
    ok(m33 === 'behalten|1|geloescht|true|true|0|0|' + Y, '„Noch behalten“ kommt im Folgejahr wieder auf die Liste; erst die Freigabe löscht (Vermerk im Journal); die Jahresliste läuft nur einmal je Jahr', m33);
    const mg33 = ev("const o=L('objekte').find(x=>x.name=='WEG B');o.nr='043';L('doks').push({id:'dkM1',titel:'Mahnung',art:'Mahnung',st:'frei',abl:{pfad:'Objekte/WEG B/Objektakte/2026-01-05 Mahnung.pdf'}},{id:'dkM2',titel:'Brief',art:'Schreiben',st:'frei',abl:{pfad:'Objekte/WEG B/Eigentümer/E1 Erika/2026-02-01 Schreiben.pdf'}});D.aktp=Object.assign({},D.aktp||{},{['o:'+o.id]:'Objekte/WEG B/Objektakte'});const plan=oaMigPlan(o);[oaAltHat(o),plan.length,plan.map(p=>p.neu).join(';')].join('|')");
    ok(mg33 === 'true|3|043 WEG B/05 Buchhaltung und Belege/2026-01-05 Mahnung.pdf;043 WEG B/02 Eigentümer und Einheiten/E1 Erika/2026-02-01 Schreiben.pdf;043 WEG B/08 Schriftverkehr', 'Überführungsplan je Objekt: Objektakte nach Dokumentart, Eigentümerakten unter 02, Aktenpfad nach Schriftverkehr', mg33);
    const oid = ev("L('objekte').find(x=>x.name=='WEG B').id");
    await ev("oaMigGo('" + oid + "')");
    const mg33b = ev("const o=L('objekte').find(x=>x.name=='WEG B');[o.ablNeu,L('doks').find(d=>d.id=='dkM1').abl.pfad,D.aktp['o:'+o.id],L('ablmig').length,L('ablmig')[0].eintraege.length,akPfad('o:'+o.id).join('/')].join('|')");
    ok(mg33b === '1|043 WEG B/05 Buchhaltung und Belege/2026-01-05 Mahnung.pdf|043 WEG B/08 Schriftverkehr|1|3|043 WEG B/08 Schriftverkehr', 'Überführen: Pfade umgeschrieben, Aktenpfad auf den neuen Baum, Journal; neue Schreiben landen im Ordner Schriftverkehr', mg33b);
    await ev("oaMigRueck(L('ablmig')[0].id)");
    const mg33c = ev("const o=L('objekte').find(x=>x.name=='WEG B');[o.ablNeu,L('doks').find(d=>d.id=='dkM1').abl.pfad,D.aktp['o:'+o.id],!!L('ablmig')[0].rueck].join('|')");
    ok(mg33c === '|Objekte/WEG B/Objektakte/2026-01-05 Mahnung.pdf|Objekte/WEG B/Objektakte|true', 'Rückgängig der Überführung stellt Pfade und Aktenpfad wieder her', mg33c);
    const ne33 = ev("const o={id:'oNeu',name:'Neuhof 3, 10115 Berlin',art:'MV',ort:'Berlin'};L('objekte').push(o);oaObjNeu(o);[o.nr,o.ablNeu,oaObjName(o),akPfad('o:oNeu').join('/')].join('|')");
    ok(ne33 === '044|1|044 Neuhof 3, 10115 Berlin|044 Neuhof 3, 10115 Berlin/08 Schriftverkehr', 'Neues Objekt: nächste Nummer, neuer Baum, Akte unter „Nummer Name, PLZ Ort/08 Schriftverkehr“', ne33);
    const ip33 = ev("impPdfText('Objektliste\\nWEG Rosenweg 12, 80331 München\\nLindenstraße 4a, 50667 Köln\\nLindenstraße 4a, 50667 Köln\\nGewerbe: Marktplatz 1, 20095 Hamburg\\nkeine Adresse hier').map(o=>o.name+'='+o.art).join(';')");
    ok(ip33 === 'Rosenweg 12, 80331 München=WEG;Lindenstraße 4a, 50667 Köln=MV;Marktplatz 1, 20095 Hamburg=Gewerbe', 'Objekte aus PDF-Text: Adressen „Straße Nr, PLZ Ort“ ohne Dubletten, Verwaltungsart aus der Zeile', ip33);
    const pe33 = ev("const n0=L('ableingang').length;eingang([{id:'peA1',quelle:'mail',datum:'" + today + "',von:'messdienst@test.invalid',name:'Messdienst',betr:'Heizkostenabrechnung 2025 Haus A',text:'Anbei die Abrechnung.',att:[{n:'HKA_2025.pdf',typ:'application/pdf',url:'/api/files/" + 'c'.repeat(32) + "'},{n:'logo.gif',typ:'image/gif',url:'/api/files/" + 'd'.repeat(32) + "',text:''},{n:'x.xml',typ:'application/xml',url:'/x',text:'<a/>'}]}]);eingang([{id:'peA1',quelle:'mail',datum:'" + today + "',von:'messdienst@test.invalid',att:[{n:'HKA_2025.pdf',typ:'application/pdf',url:'/api/files/" + 'c'.repeat(32) + "'}]}]);const l=L('ableingang').slice(n0);[l.length,l[0].name,l[0].textFehlt,l[0].quelle,l[0].meta.von,l[0].v.betreff,l[1].name].join('|')");
    ok(pe33 === '2|HKA_2025.pdf|1|E-Mail|messdienst@test.invalid|Heizkostenabrechnung 2025 Haus A|logo.gif', 'Posteingang: PDF- und Bildanhänge einer E-Mail landen einmal im Eingang (Text wird bei Bedarf nachgelesen), Betreff aus der Mail, XML-Anhänge nicht', pe33);
    const vw33 = ev("S.t='DokumenteV';D.me='Admin';const h=XV.DokumenteV();const o=L('objekte').find(x=>x.name=='Haus A');const h2=XO.Unterlagen(o);const h3=settings();const h4=fzView();[/Objektablage/.test(h),/Eingang/.test(h),/Löschliste/.test(h),/Ablagejournal/.test(h),/Nicht zuordenbar/.test(h),/Ordner: 042 Haus A/.test(h2),/04 Betriebskostenabrechnungen/.test(h2),/Links auf externe Unterlagen/.test(h2),/Objektablage/.test(h3),/hierher ziehen/.test(h3),/Vorschläge aus der Ablage/.test(h4),/Abrechnung eingegangen/.test(h4)].join()");
    ok(vw33 === 'true,true,true,true,true,true,true,true,true,true,true,true', 'Ansichten: Dokumente › Objektablage, Objekt › Unterlagen mit Ordnerleiste und bisherigen Links, Einstellungen mit Zuordnung per Ziehen, Fristen mit Vorschlagskarte', vw33);
    const vo33 = ev("const v=D.fzVor[0];oaVorOk(v.id);D.me='Admin';const a=/ma_vertMax/.test(mac())&&/Personalrolle/.test(mac());D.me='Mona Ablage';const b=/Personalrolle/.test(mac());D.me='Admin';[(D.frst||{})[v.key],D.fzVor.length,a,b].join('|')");
    ok(vo33 === 'Abrechnung eingegangen|0|true|false', 'Vorschlag übernehmen setzt den Fristenstand; Lesegrenze und Personalrolle je Mitarbeiter sieht nur der Admin', vo33);
    ev("D.ableingang=[];D.abljournal=[];D.loeschliste=[];D.ablmig=[];D.fzVor=[];D.dokumente=L('dokumente').filter(d=>!['dAlt','dDauer','dNeu'].includes(d.id)&&!d.eid);D.doks=L('doks').filter(d=>!/^dkM/.test(d.id));D.ma=L('ma').filter(m=>!/^maA/.test(m.id));D.objekte=L('objekte').filter(o=>o.id!='oNeu');delete D.aktp['o:" + oid + "'];D.notif=(D.notif||[]).filter(n=>!/Heizkostenabrechnung 2025|Löschliste/.test(n.text));delete cfg().ablage;D.frst=D.frst||{};Object.keys(D.frst).forEach(k=>{if(/^hk\\|/.test(k))delete D.frst[k]});D.me='Admin'");
  }
  /* 34. Zeiterfassung (Schritt 5, 23.12.2026): Feiertage je Land, Soll aus Regelarbeitszeit, Urlaub/Krank mindern das Soll, ArbZG-Hinweise mit Glocke, Kernarbeitszeit mit Grund, Stempeluhr,
     Leserechte je Datensatz, Urlaubskonto mit Antrag und Genehmigung, Krankmeldung, Vertretung, Monatsabschluss, Lohnexport LODAS/LuG, Bonus-Schalter, Nachtlauf, Ansichten */
  {
    const s34 = ev("[typeof ztStart,typeof ztPruef,typeof ztKernFehlt,typeof ztUrlKonto,typeof ztKrankMelden,typeof ztLodas,typeof ztNacht,typeof m365Abwesenheit=='undefined',GR.Zeiterfassung.some(e=>e[0]=='Krankmeldungen'),feier(2026).has('2026-01-06'),feier(2026).has('2026-11-01')].join()");
    ok(s34 === 'function,function,function,function,function,function,function,true,true,true,true', 'Modul Zeiterfassung geladen; Reiter Krankmeldungen; feier() nutzt jetzt die Tabelle je Bundesland (Verwaltung BW: Heilige Drei Könige, Allerheiligen)', s34);
    const f34 = ev("D.firma=D.firma||{};D.firma.land='NW';const a=feier(2026).has('2026-01-06'),b=feier(2026).has('2026-11-01');D.firma.land='';[a,b].join()");
    ok(f34 === 'false,true', 'Bundesland der Verwaltung NW: kein Heilige Drei Könige, aber Allerheiligen', f34);
    ev("L('ma').push({id:'maZ0',name:'Chef Zeit',sollw:40},{id:'maZ1',name:'Mona Zeit',vorg:'Chef Zeit',sollw:40,land:'BY',urlAnspruch:30,mail:'mona@test.invalid',pnr:'7'},{id:'maZ2',name:'Vera Zeit',vorg:'Mona Zeit',sollw:20,land:'NW',urlAnspruch:28,pnr:'12'},{id:'maZ3',name:'Leo Zeit',sollw:40});D.ztMeld={};D.zeit=L('zeit').filter(z=>!/^zZ/.test(z.id))");
    const so34 = ev("const M=ztMa('Mona Zeit'),V=ztMa('Vera Zeit');const a=[ztSollTag(M,'2026-01-06'),ztSollTag(V,'2026-01-06'),ztSollTag(M,'2026-01-07'),ztSollTag(M,'2026-01-10'),ztSollTag(V,'2026-06-04'),ztSollTag(M,'2026-06-04')];cfgSet('zeit',Object.assign(ztCfg(),{regel:{1:7,2:7,3:7,4:7,5:5,6:0,0:0}}));a.push(ztSollTag(M,'2026-01-07'),ztSollTag(M,'2026-01-09'));M.regelTxt='6;6;6;6;6;0;0';a.push(ztSollTag(M,'2026-01-07'));delete M.regelTxt;cfgSet('zeit',Object.assign(ztCfg(),{regel:null}));a.join('|')");
    ok(so34 === '0|4|8|0|0|0|7|5|6', 'Soll je Tag: Feiertag nur im Bundesland der Person (Heilige Drei Könige in BY, nicht in NW; Fronleichnam in beiden), Wochenstunden ÷ 5, Samstag 0; Regelarbeitszeit der Verwaltung, dann Abweichung der Person', so34);
    const lo34 = ev("const s0=loData('2026-03').find(x=>x.r.name=='Mona Zeit');L('urlaub').push({id:'uZ0',ma:'Mona Zeit',von:'2026-03-02',bis:'2026-03-03',st:'genehmigt',art:'Urlaub'},{id:'uZh',ma:'Mona Zeit',von:'2026-03-04',bis:'2026-03-04',st:'genehmigt',art:'Urlaub',halb:true});L('krank').push({id:'kZ0',ma:'Mona Zeit',von:'2026-03-05',bis:'2026-03-06',art:'krank'});const s1=loData('2026-03').find(x=>x.r.name=='Mona Zeit');[s0.soll-s1.soll,s1.urT,s1.krT,s0.urT,s0.krT].join('|')");
    ok(lo34 === '36|2.5|2|0|0', 'Monatssoll: zwei Urlaubstage (16 h), ein halber Tag (4 h) und zwei Krankheitstage (16 h) mindern das Soll; Urlaubstage 2,5, Kranktage 2', lo34);
    const ar34 = ev("L('zeit').push({id:'zZ1',ma:'Mona Zeit',datum:'2026-03-09',von:'08:00',bis:'15:00',pause:20},{id:'zZ2',ma:'Mona Zeit',datum:'2026-03-10',von:'07:00',bis:'18:30',pause:45},{id:'zZ3',ma:'Mona Zeit',datum:'2026-03-11',von:'05:00',bis:'13:00',pause:30});const a=ztPruef('Mona Zeit','2026-03-09'),b=ztPruef('Mona Zeit','2026-03-10'),c=ztPruef('Mona Zeit','2026-03-11');const n0=(D.notif||[]).length;const w=ztPruefMelden('Mona Zeit','2026-03-10');const n1=(D.notif||[]).filter(n=>/gesetzlichen Vorgaben/.test(n.text));ztPruefMelden('Mona Zeit','2026-03-10');const n2=(D.notif||[]).filter(n=>/gesetzlichen Vorgaben/.test(n.text));[a.length,/30 Minuten/.test(a[0]),b.length,/10 Stunden/.test(b[0]),c.length,/Ruhezeit/.test(c[0]),w.length,n1.length,n1.map(n=>n.an).sort().join('+'),n2.length].join('|')");
    ok(ar34 === '1|true|1|true|1|true|1|2|Admin+Chef Zeit|2', 'ArbZG-Hinweise: zu kurze Pause, über 10 Stunden, Ruhezeit unter 11 Stunden – nur Hinweis; Glocke an Admin und Vorgesetzte genau einmal', ar34);
    const ke34 = ev("cfgSet('zeit',Object.assign(ztCfg(),{kern:{an:true,von:'09:00',bis:'15:00',pvon:'12:00',pbis:'13:00',tage:{}}}));L('zeit').push({id:'zZ4',ma:'Mona Zeit',datum:'2026-03-12',von:'10:00',bis:'16:00',pause:0},{id:'zZ5',ma:'Mona Zeit',datum:'2026-03-13',von:'08:00',bis:'17:00',pause:30});const f=ztKernFehlt('Mona Zeit','2026-03-12'),g=ztKernFehlt('Mona Zeit','2026-03-13'),u=ztKernFehlt('Mona Zeit','2026-03-02');const e=ztKernMelden('Mona Zeit','2026-03-12');const n1=(D.notif||[]).filter(n=>/Kernarbeitszeit: Mona Zeit war/.test(n.text));ztGrund(e.id,'Arzttermin');const n2=(D.notif||[]).filter(n=>/Arzttermin/.test(n.text));[f.min,f.teile.join(','),g===null,u===null,e.fehlt,n1.length,n1.map(n=>n.an).sort().join('+'),L('ztabw').find(x=>x.id==e.id).grund,n2.length].join('|')");
    ok(ke34 === '60|09:00–10:00|true|true|60|2|Admin+Chef Zeit|Arzttermin|2', 'Kernarbeitszeit: fehlende Stunde erkannt (Kernpause ausgenommen), voller Tag und Urlaubstag ohne Meldung; Glocke an Admin und Vorgesetzte, Grund der Person wird ihnen angezeigt', ke34);
    const st34 = ev("D.me='Mona Zeit';D.stempel=[];ztStart();const s=ztLauf();const a=[!!s,s&&s.st,s&&s.datum==td()];ztStart();a.push(L('stempel').length);ztPause();a.push(ztLauf().st,ztLauf().pausen.length);ztWeiter();a.push(ztLauf().st,!!ztLauf().pausen[0].bis);const n=L('zeit').length;ztEnde();const z=L('zeit')[L('zeit').length-1];a.push(ztLauf()===null,L('zeit').length-n,z.quelle,z.ma,z.datum==td(),!!z.sid,typeof ztHeute('Mona Zeit'));D.me='Admin';a.join('|')");
    ok(st34 === 'true|läuft|true|1|Pause|1|läuft|true|true|1|Stempeluhr|Mona Zeit|true|true|number', 'Stempeluhr: Start (kein zweiter Start), Pause, Weiter, Ende bucht die Arbeitszeit mit Quelle und Verweis; Tagessumme', st34);
    const re34 = ev("const r=[];D.me='Vera Zeit';r.push(ztDarf('Vera Zeit'),ztDarf('Mona Zeit'),ztDarf('Leo Zeit'),ztTeam().join('+'));D.me='Mona Zeit';r.push(ztDarf('Vera Zeit'),ztDarf('Leo Zeit'),ztTeam().join('+'));D.me='Chef Zeit';r.push(ztDarf('Vera Zeit'),ztDarf('Leo Zeit'));D.me='Admin';r.push(ztDarf('Leo Zeit'),ztVorgesetzte('Vera Zeit').join('+'));r.join('|')");
    ok(re34 === 'true|false|false|Vera Zeit|true|false|Mona Zeit+Vera Zeit|true|false|true|Mona Zeit+Chef Zeit', 'Leserecht je Datensatz: eigene Einträge, Vorgesetzte über die ganze Kette, Admin alles', re34);
    const ur34 = ev("L('urlaub').push({id:'uZ1',ma:'Vera Zeit',von:'2026-04-07',bis:'2026-04-10',st:'beantragt',art:'Urlaub'});const k0=ztUrlKonto('Vera Zeit',2026);D.me='Vera Zeit';ztUrlSt('uZ1','genehmigt');const a=L('urlaub').find(u=>u.id=='uZ1').st;D.me='Mona Zeit';ztUrlSt('uZ1','genehmigt');const u=L('urlaub').find(x=>x.id=='uZ1'),k1=ztUrlKonto('Vera Zeit',2026);L('urlaub').push({id:'uZ2',ma:'Vera Zeit',von:'2026-04-13',bis:'2026-04-13',st:'genehmigt',art:'Urlaub',halb:true});const k2=ztUrlKonto('Vera Zeit',2026);D.me='Admin';[ztUrlTage(u),k0.rest,k0.beantragt,k0.restNachAntrag,a,u.st,u.entsch,k1.rest,k2.genommen,k2.rest,(D.notif||[]).some(n=>n.an=='Vera Zeit'&&/genehmigt von Mona Zeit/.test(n.text))].join('|')");
    ok(ur34 === '4|28|4|24|beantragt|genehmigt|Mona Zeit|24|4.5|23.5|true', 'Urlaub: vier Werktage; eigener Antrag kann nicht selbst genehmigt werden, Vorgesetzte genehmigt mit Glocke an die Person; halber Tag zählt 0,5; Konto Anspruch − genommen', ur34);
    const an34 = ev("window._F={zu_von:{value:'2026-05-04'},zu_bis:{value:'2026-05-05'},zu_halb:{checked:false},zu_art:{value:'Urlaub'},zu_notiz:{value:'Umzug'}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=='getElementById'?(id=>_F[id]||_doc.getElementById(id)):(typeof _doc[k]=='function'?_doc[k].bind(_doc):_doc[k])});D.me='Vera Zeit';const n0=(D.notif||[]).length;ztUrlAntrag();ztUrlAntrag();document=_doc;D.me='Admin';const u=L('urlaub').filter(x=>x.ma=='Vera Zeit'&&x.von=='2026-05-04');[u.length,u[0]&&u[0].st,u[0]&&u[0].notiz,(D.notif||[]).filter(n=>n.an=='Mona Zeit'&&/Urlaubsantrag von Vera Zeit/.test(n.text)).length].join('|')");
    ok(an34 === '1|beantragt|Umzug|1', 'Antrag aus dem Formular: einmal angelegt (kein Doppelantrag für denselben Zeitraum), Glocke an die Vorgesetzte', an34);
    const kr34 = ev("window._F={zk_von:{value:'" + today + "'},zk_bis:{value:'" + plus(2) + "'},zk_art:{value:'krank'},zk_au:{checked:false},zk_notiz:{value:'Grippe'}};document=new Proxy({},{get:(t,k)=>k=='getElementById'?(id=>_F[id]||_doc.getElementById(id)):(typeof _doc[k]=='function'?_doc[k].bind(_doc):_doc[k])});D.me='Vera Zeit';ztKrankMelden();document=_doc;D.me='Admin';const k=L('krank').find(x=>x.ma=='Vera Zeit');[!!k,k&&k.bis=='" + plus(2) + "',k&&k.an.join('+'),k&&k.mail,telAbw('Vera Zeit')=='" + plus(2) + "',(D.notif||[]).filter(n=>n.an=='Mona Zeit'&&/krank gemeldet/.test(n.text)).length,(D.notif||[]).filter(n=>n.an=='Chef Zeit'&&/krank gemeldet/.test(n.text)).length].join('|')");
    ok(kr34 === 'true|true|Mona Zeit+Chef Zeit|mailto|true|1|1', 'Krankmeldung: Dauer, Glocke an alle Vorgesetzten, Mail über das Mailprogramm (ohne Server), Abwesenheit greift sofort', kr34);
    const ve34 = ev("L('tickets').push({id:'tkZ1',titel:'Zähler ablesen Haus A',zu:'Vera Zeit',st:'Offen'});D.me='Mona Zeit';const c=ztVertretungCard(),m=meineView();D.me='Leo Zeit';const l=ztVertretungCard();D.me='Admin';[/vertrittst/.test(c),/Zähler ablesen Haus A/.test(c),/Vertretung/.test(m),l===''].join()");
    ok(ve34 === 'true,true,true,true', 'Vertretung: die Vorgesetzte sieht die offenen Aufgaben der erkrankten Person unter „Meine“, Unbeteiligte nicht', ve34);
    const ab34 = ev("ztAbschliessen('2026-03');const a=[ztOffen('2026-03-15'),ztOffen('2026-04-01')];D.me='Mona Zeit';upd('zeit','zZ1','pause','25');del('zeit','zZ1');a.push(L('zeit').find(z=>z.id=='zZ1').pause,L('zeit').some(z=>z.id=='zZ1'));D.me='Admin';upd('zeit','zZ1','pause','25');a.push(L('zeit').find(z=>z.id=='zZ1').pause);ztWiederOeffnen('2026-03');a.push(ztOffen('2026-03-15'));a.join('|')");
    ok(ab34 === 'false|true|20|true|25|true', 'Monatsabschluss: Mitarbeiter ändern oder löschen nichts mehr im abgeschlossenen Monat, der Admin schon; wieder öffnen', ab34);
    const lx34 = ev("cfgSet('lohn',{berater:'1234567',mandant:'12345',pnrLen:5,la:{std:'1000',ue:'1010',url:'2000',krank:'3000'}});const t=ztLodas('2026-03'),c=ztLug('2026-03'),i=ztLohnIni();const m=loData('2026-03').find(x=>x.r.name=='Mona Zeit');[/^\\[Allgemein\\]\\r\\nZiel=LODAS/.test(t),/BeraterNr=1234567/.test(t),/MandantenNr=12345/.test(t),/u_lod_bwd_buchung_standard;pnr_betriebliche#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;la_eigene#bwd;/.test(t),t.includes('100;\"00007\";31.03.2026;'+ztZahl(m.ist)+';\"1000\";'),t.includes('100;\"00007\";31.03.2026;2,50;\"2000\";'),t.includes(';\"3000\";'),c.split('\\r\\n')[0],c.includes('00007;1000;'+ztZahl(m.ist)+';03/2026;Iststunden'),/\\[Felder\\]/.test(i)].join()");
    ok(lx34 === 'true,true,true,true,true,true,true,Personalnummer;Lohnart;Wert;Abrechnungsmonat;Bezeichnung,true,true', 'Lohnexport: LODAS-Datei mit Allgemein, Satzbeschreibung und Bewegungsdaten (Personalnummer fünfstellig, letzter Monatstag, Komma); Lohn und Gehalt als CSV mit Importbeschreibung', lx34);
    const bo34 = ev("D.me='Admin';const a=pkView(),s=L('bonus').length;pkBonusSave();const b=L('bonus').length;cfgSet('bonusGeprueft',true);const c=pkView();cfgSet('bonusGeprueft',false);[/abgeschaltet/.test(a),!/Bonus festhalten/.test(a),/Umsatz je Arbeitsstunde/.test(a),b===s,/Bonusbudget verteilen/.test(c),/Bonus festhalten/.test(c)].join()");
    ok(bo34 === 'true,true,true,true,true,true', 'Bonus-Schalter „rechtlich geprüft“ (Standard aus): ohne Schalter kein Bonusbudget und kein Festhalten, die Kennzahl bleibt; mit Schalter wieder da', bo34);
    const na34 = ev("const g=new Date(td()+'T00:00:00Z');g.setUTCDate(g.getUTCDate()-1);const gestern=g.toISOString().slice(0,10);D.ztMeld={};L('zeit').push({id:'zZ9',ma:'Leo Zeit',datum:gestern,von:'06:00',bis:'17:30',pause:30});L('stempel').push({id:'sZ9',ma:'Leo Zeit',datum:gestern,von:'08:00',pausen:[],st:'läuft'});const r=ztNacht();const s=L('stempel').find(x=>x.id=='sZ9');[r.tag==gestern,r.geprueft,r.hinweise,r.offen,s.st,(D.notif||[]).some(n=>n.an=='Leo Zeit'&&/nicht beendet/.test(n.text))].join()");
    ok(na34 === 'true,1,1,1,offen,true', 'Nachtlauf: Vortag geprüft (Hinweis über 10 Stunden), vergessene Stempeluhr geschlossen und die Person per Glocke gebeten, die Zeit von Hand einzutragen', na34);
    const vw34 = ev("D.me='Admin';const a=XV.Zeiterfassung('Arbeitszeit'),u=XV.Zeiterfassung('Urlaub'),k=XV.Zeiterfassung('Krankmeldungen'),l=loView(),s=settings(),m=mac(),t=ztAbwText('Vera Zeit','2026-04-07','2026-04-10');[/Stempeluhr/.test(a),/Kernarbeitszeit – Abweichungen/.test(a),/Urlaubskonto/.test(u),/Urlaub beantragen/.test(u),/Krank melden/.test(k),/Monatsabschluss/.test(l),/LODAS/.test(l),/Regelarbeitszeit/.test(s),/Kernarbeitszeit/.test(s),/rechtlich geprüft/.test(s),/Urlaubsanspruch/.test(m),/nicht erreichbar/.test(t),/Mona Zeit/.test(t)].join()");
    ok(vw34 === 'true,true,true,true,true,true,true,true,true,true,true,true,true', 'Ansichten: Arbeitszeit mit Stempeluhr und Kernzeit-Abweichungen, Urlaub mit Konto und Antrag, Krankmeldungen, Lohn-Export mit Abschluss und LODAS, Einstellungen, Mitarbeiterfelder, Abwesenheitstext nennt die Vertretung', vw34);
    const tz34 = ev("const t0=tkZeitSum('tkZ1'),p0=pkTMin('Vera Zeit','2026-03-01','2026-03-31');L('zeit').push({id:'zZ8',ma:'Vera Zeit',datum:'2026-03-16',von:'09:00',bis:'11:00',pause:0,obj:'Haus A',tid:'tkZ1'});[tkZeitSum('tkZ1')-t0,pkTMin('Vera Zeit','2026-03-01','2026-03-31')-p0].join()");
    ok(tz34 === '120,120', 'Zeit je Objekt/Aufgabe freiwillig: eine Arbeitszeit mit Aufgabe zählt in die Ticket-Minuten und in die Kennzahl „davon auf Tickets“ (Liste tzeit bleibt, nichts doppelt)', tz34);
    ev("D.me='Admin';D.ma=L('ma').filter(m=>!/^maZ/.test(m.id));D.zeit=L('zeit').filter(z=>!/^zZ/.test(z.id)&&z.quelle!='Stempeluhr');D.urlaub=L('urlaub').filter(u=>!/^uZ/.test(u.id));D.krank=[];D.stempel=[];D.ztabw=[];D.tickets=L('tickets').filter(t=>t.id!='tkZ1');D.notif=(D.notif||[]).filter(n=>!/Zeit\\b|Kernarbeitszeit|gesetzlichen Vorgaben|Urlaubsantrag|krank gemeldet|nicht beendet|genehmigt von/.test(n.text));D.ztMeld={};delete cfg().zeit;delete cfg().lohn;delete cfg().bonusGeprueft;if(D.firma)D.firma.land=''");
  }
  /* 35. Tutorial-Modus (Schritt 6, 23.12.2026): Übungsdaten an/aus ohne Spuren, Markierung 🎓, fünf Verbindungstouren in ihren Reitern, Tour je Reiter, Tutorial-Leiste, Anleitung in der Software = ANLEITUNG.md */
  {
    const t35 = ev("[typeof tutAn,typeof tutAus,typeof tutTouren,typeof tutMd,tutOn(),HIW.filter(w=>w.tut).length,HIW.filter(w=>w.tut).map(w=>w.tut).sort().join('+')].join('|')");
    ok(t35 === 'function|function|function|function|false|5|Büro+Firma+Objekte+Objekte+Vermietung', 'Modul geladen, Tutorial-Modus aus, fünf Verbindungstouren in den Reitern Objekte (2), Büro, Vermietung, Firma', t35);
    const vor35 = ev("JSON.stringify(Object.fromEntries(Object.keys(D).filter(k=>Array.isArray(D[k])&&k!='chlog'&&k!='trash').map(k=>[k,D[k].map(x=>x&&x.id).filter(Boolean)])))");
    const an35 = ev("D.me='Admin';tutAn();const w=hiWege();[tutOn(),L('objekte').filter(o=>o.tut).length,L('objekte').filter(o=>o.tut).every(o=>o.name.startsWith('🎓')),L('ma').filter(m=>m.tut).length,L('urlaub').some(u=>u.tut&&u.st=='genehmigt'),L('ableingang').some(e=>e.tut),L('etv').some(e=>e.tut),HIW.filter(x=>x.tut).every(x=>w.some(y=>y.id==x.id)),/Tutorial-Modus/.test(tutBar()),telAbw(TUT_MA[0])!='',(ztMa(TUT_MA[1])||{}).vertr==TUT_MA[0],telVertr(TUT_MA[1])===''].join('|')");
    ok(an35 === 'true|2|true|2|true|true|true|true|true|true|true|true', 'Einschalten: zwei Übungsobjekte (🎓), zwei Kollegen, genehmigter Urlaub (abwesend, deshalb keine Vertretung durch sie), Eingangsdokument, Versammlung; alle fünf Touren sind erreichbar; Leiste da', an35);
    const to35 = ev("S.set=false;S.t='Objekte';const a=tutTouren().map(w=>w.id);S.t='Vermarktung';const v=tutTouren().map(w=>w.id);S.t='Zeiterfassung';const z=tutTouren().map(w=>w.id);S.t='Büro';const b=tutTouren().map(w=>w.id);S.t='Fristen';const f=tutTouren();[a.includes('tut_objekt'),a.includes('tut_versammlung'),a.includes('tut:Objekte'),v.includes('tut_kuendigung'),z.includes('tut_abwesend'),b.includes('tut_heizkosten'),f.length>=1&&f[0].st.length>=3,tutBereich()].join('|')");
    ok(to35 === 'true|true|true|true|true|true|true|Fristen', 'Tour je Reiter: Objekte bietet Verbindung 1 und 3 plus Rundgang, Vermietung Verbindung 4, Firma Verbindung 5, Büro Verbindung 2; Fristen bekommt den Rundgang durch seine Unterpunkte', to35);
    const vw35 = ev("S.t='Objekte';const o=view();const f=fzView();const d=XV.DokumenteV();const u=XV.Zeiterfassung('Urlaub');const s=settings();[/🎓/.test(o),/🎓/.test(f),/Heizkostenabrechnung/.test(d)&&/🎓/.test(d),/Tina Test/.test(u),/Tutorial-Modus/.test(s)].join()");
    ok(vw35 === 'true,true,true,true,true', 'Übungsdaten erscheinen markiert in Objekten, Fristenübersicht, Objektablage-Eingang und Urlaub; Einstellungen haben die Karte Tutorial-Modus', vw35);
    const md35 = ev("const h=tutMd(TUT_ANLEITUNG);S.tutDoc=1;const v=view();S.tutDoc=0;[/<h2>/.test(h),/<h3>/.test(h),/<li>/.test(h),/<table>/.test(h),/<b>Ampel<\\/b>/.test(h),/Drucken/.test(v)&&/ANLEITUNG\\.md/.test(v),h.includes('<script')].join()");
    ok(md35 === 'true,true,true,true,true,true,false', 'Anleitung: Überschriften, Listen, Tabelle und Fettdruck gerendert, Ansicht mit Druckknopf, kein Skript', md35);
    const datei35 = fs.readFileSync(path.join(__dirname, '..', 'ANLEITUNG.md'), 'utf8').replace(/\r\n/g, '\n').trim(), app35 = String(ev('TUT_ANLEITUNG')).replace(/\r\n/g, '\n').trim();
    ok(datei35 === app35 && datei35.length > 3000, 'ANLEITUNG.md und die Anleitung in der Software sind derselbe Text', [datei35.length, app35.length]);
    const aus35 = ev("tutAus();const vor=" + vor35 + ";const fehlt=[];Object.keys(vor).forEach(k=>vor[k].forEach(id=>{if(!L(k).some(x=>x&&x.id==id))fehlt.push(k+':'+id)}));[tutOn(),Object.keys(D).filter(k=>Array.isArray(D[k])&&k!='chlog').some(k=>D[k].some(x=>tutRef(x)||(x&&x.rec&&tutRef(x.rec)))),fehlt.length,L('chlog').some(e=>e.a=='gelöscht'&&/🎓/.test(e.n||''))].join('|')");
    ok(aus35 === 'false|false|0|true', 'Ausschalten: keine Übungsdaten mehr (auch nicht im Papierkorb), alle echten Einträge noch da, das Änderungsprotokoll behält die Historie', aus35);
    ev("S.t='Tickets';S.tutDoc=0");
  }
  /* 36. Bausteine-Schalter (Schritt 7, 23.12.2026): Lizenz als Obergrenze, Admin-Schalter darunter; aus = Reiter, Unterpunkte, Einstellungskarten, Automatiken und Touren des Bausteins weg, der Rest läuft */
  {
    const m36 = ev("D.me='Admin';R();[MODS.length,MODS.map(m=>m.k).join('+'),MODS.every(m=>modOn(m.k)),/<h3>Bausteine<\\/h3>/.test(settings()),T.includes('Fristen'),GR['Büro'].some(e=>e[0]=='Jahresplaner'),SU.Tickets.includes('Fristen-Automatik'),typeof XO['Unterlagen']].join('|')");
    ok(m36 === '5|fristen+protokoll+inserate+ablage+zeit|true|true|true|false|false|function', 'Fünf Bausteine angemeldet und eingeschaltet, Karte „Bausteine“ in den Einstellungen, Reiter Fristen da, alte Plätze nicht doppelt', m36);
    const f36 = ev("modSet('fristen',false);[modOn('fristen'),T.includes('Fristen'),tabOK('Fristen'),GR['Büro'].some(e=>e[0]=='Jahresplaner')&&GR['Büro'].some(e=>e[0]=='Verträge & Versicherungen'),SU.Tickets.indexOf('Fristen-Automatik')==SU.Tickets.indexOf('Liste')+1,fzBellItems().length+fzDueT().length+fzMailAlle(0).length,hiWege().some(w=>w.st.some(s=>s.a=='Fristen')),hiWege().some(w=>w.id=='tut_objekt'||w.id=='tut_abwesend'),S.t].join('|')");
    ok(f36 === 'false|false|false|true|true|0|false|false|Tickets', 'Fristenübersicht aus: Reiter weg, Jahresplaner und Verträge wieder unter Büro, Fristen-Automatik wieder unter Tickets, Glocke und Tagesmail still, keine Fristen-Touren', f36);
    const f36b = ev("modSet('fristen',true);[T.includes('Fristen'),GR['Büro'].some(e=>e[0]=='Jahresplaner'),SU.Tickets.includes('Fristen-Automatik'),hiWege().some(w=>w.id=='tut_objekt')].join('|')");
    ok(f36b === 'true|false|false|true', 'Wieder ein: Reiter zurück, alte Plätze wieder nur Verweise, Touren zurück', f36b);
    const z36 = ev("modSet('zeit',false);const a=XV.Zeiterfassung('Arbeitszeit')||'';const r=[modOn('zeit'),GR.Zeiterfassung.some(e=>e[0]=='Krankmeldungen'),SU.Zeiterfassung.includes('Krankmeldungen'),/Stempeluhr/.test(a),settings().includes(ztEinstCard()),hiWege().some(w=>w.id=='tut_abwesend')];modSet('zeit',true);r.push(/Stempeluhr/.test(XV.Zeiterfassung('Arbeitszeit')||''),settings().includes(ztEinstCard()),GR.Zeiterfassung.some(e=>e[0]=='Krankmeldungen'));r.join('|')");
    ok(z36 === 'false|false|false|false|false|false|true|true|true', 'Zeiterfassung aus: Krankmeldungen weg, Arbeitszeit ohne Stempeluhr, Einstellungskarte weg, Tour „Mitarbeiter abwesend“ weg – wieder ein: alles zurück', z36);
    const a36 = ev("window.HV_SERVER={module:{ablage:false}};R();const r=[modLiz('ablage'),modAdm('ablage'),modOn('ablage'),typeof XO['Unterlagen'],XV.DokumenteV()==dokView(),settings().includes(oaEinrichtCard()),/nicht gebucht/.test(settings()),hiWege().some(w=>w.id=='tut_heizkosten'||w.id=='tut_versammlung')];modSet('ablage',true);r.push(modOn('ablage'));delete window.HV_SERVER;R();r.push(modOn('ablage'),typeof XO['Unterlagen'],XV.DokumenteV()!=dokView());r.join('|')");
    ok(a36 === 'false|true|false|undefined|true|false|true|false|false|true|function|true', 'Lizenz als Obergrenze: Objektablage nicht gebucht → bisherige Dokumentenablage, keine Registerkarte Unterlagen, keine Einstellungskarte, Admin kann nicht einschalten; ohne Lizenzgrenze wieder da', a36);
    const p36 = ev("modSet('protokoll',false);modSet('inserate',false);const a=XV.Vermietung('Inserate');const r=[modOn('protokoll'),modOn('inserate'),hiWege().some(w=>w.id=='tut_versammlung'||w.id=='tut_kuendigung'),/<h3>Bausteine<\\/h3>/.test(settings())];modSet('protokoll',true);modSet('inserate',true);r.push(XV.Vermietung('Inserate')!==a,hiWege().some(w=>w.id=='tut_kuendigung'),MODS.every(m=>modOn(m.k)),JSON.stringify(cfg().module));r.join('|')");
    ok(p36 === 'false|false|false|true|true|true|true|{}', 'Versammlungsprotokoll und Inserieren aus: Touren weg, Inserate-Ansicht die bisherige; wieder ein: alles zurück, Einstellung leer', p36);
    ev("S.t='Tickets'");
  }
  /* 37. Belegdateien (A2, 24.12.2026): Löschsperre auf dem Server beim Festschreiben und beim Ablegen, Vorgabe 8 Jahre (§ 147 AO) einstellbar, Ablage-Zeile zeigt die Sperre, Verfahrensdokumentation und GoBD-Seite nennen Sperre und Dateiprüfung */
  {
    const b37 = ev("[RECHT_DEF.belegJahre,rcfg('belegJahre'),typeof belegSperre,typeof festSperren,typeof oaSperre,/belegJahre/.test(rechtCard()),festUrls({datei:'/api/files/'+'a'.repeat(32),anh:[{url:'/api/files/'+'b'.repeat(32)},{url:'/api/files/kurz'}],dateien:'/api/files/'+'a'.repeat(32)}).length].join('|')");
    ok(b37 === '8|8|function|function|function|true|3', 'Vorgabe 8 Jahre, Einstellung in der Karte „Gesetzliche Fristen“, Datei-Verweise eines Belegs werden eingesammelt (fremde Adressen nicht)', b37);
    const s37 = await ev("(async()=>{const m0=PL.mode;PL.mode='db';const calls=[];window.hvFileSperre=async(id,bis,grund)=>{calls.push([id,bis,grund]);return{ok:true}};try{const n1=await festSperren([{k:'rechnungen',r:{id:'r37',datum:'2026-03-05',datei:'/api/files/'+'a'.repeat(32)}},{k:'buchungen',r:{id:'b37',datum:'2026-03-06'}}],'Festschreibung');cfgSet('r_belegJahre',10);const n2=await festSperren([{k:'rechnungen',r:{id:'r37b',datum:'2025-11-30',datei:{url:'/api/files/'+'c'.repeat(32)}}}],'F2');cfgSet('r_belegJahre','');const n3=await festSperren([{k:'rechnungen',r:{id:'r37c',datum:'2026-01-01',datei:'/api/files/'+'d'.repeat(32)}}],'F3');PL.mode='lokal';const n4=await festSperren([{k:'rechnungen',r:{id:'r37d',datum:'2026-01-01',datei:'/api/files/'+'e'.repeat(32)}}],'F4');return [n1,n2,n3,n4,calls.map(c=>c[0].slice(0,1)+':'+c[1]).join(','),calls[0][2]].join('|')}finally{PL.mode=m0;delete window.hvFileSperre}})()");
    ok(s37 === '1|1|1|0|a:2034-12-31,c:2035-12-31,d:2034-12-31|Festschreibung', 'Festschreiben sperrt die Belegdateien bis 31.12. des letzten Aufbewahrungsjahres (8 Jahre, mit Einstellung 10), doppelte Adressen einmal, ohne Server nichts', s37);
    const o37 = await ev("(async()=>{const m0=PL.mode;PL.mode='db';const calls=[];window.hvFileSperre=async(id,bis,grund)=>{calls.push([id,bis,grund]);return{ok:true}};try{const nr=(oaBaum('MV')[0]||{}).nr||'10';const d={id:'d37',obj:'Haus A',kat:'Rechnung',datum:'2026-02-01',ordner:nr,url:'/api/files/'+'f'.repeat(32),pfad:'Haus A/'+nr+'/Rechnung'};const j=oaFrist(d);const n1=await oaSperre(d);const n2=await oaSperre(d);return [j,n1,n2,d.sperre&&d.sperre.bis,calls.length,calls[0]&&calls[0][2]].join('|')}finally{PL.mode=m0;delete window.hvFileSperre}})()");
    const j37 = o37.split('|')[0];
    ok(/^\d{4}$/.test(j37) && +j37 >= 2032 && o37.split('|').slice(1, 5).join('|') === '1|0|' + j37 + '-12-31|1' && /^Objektablage Haus A\//.test(o37.split('|')[5]), 'Ablegen sperrt bis 31.12. des Aufbewahrungsjahres des Ordners, ein zweites Mal nicht noch einmal, Grund nennt den Ablagepfad', o37);
    const r37 = ev("[/🔒 bis 31\\.12\\.2034/.test(oaDokRow({id:'x37',titel:'T',kat:'Rechnung',obj:'Haus A',ordner:'10',sperre:{bis:'2034-12-31'}},true)),/🔒/.test(oaDokRow({id:'y37',titel:'T',kat:'Rechnung',obj:'Haus A',ordner:'10'},true))].join('|')");
    ok(r37 === 'true|false', 'Die Ablage-Zeile zeigt die Sperre mit Datum, ohne Sperre nichts', r37);
    const v37 = ev("D.me='Admin';window.HV_SERVER={};const t=vdText();delete window.HV_SERVER;const t2=vdText();const m0=PL.mode;PL.mode='db';PL.adm=true;const g=gobdView();PL.mode=m0;delete PL.adm;[/Belegdateien: Dateien festgeschriebener Belege/.test(t),/dateien-pruefen/.test(t),/Belegdateien: Ohne Server gibt es keine technische Löschsperre/.test(t2),/gegen Löschen \\(Belege 8 Jahre/.test(g),/gegen Löschen/.test(gobdView())].join('|')");
    ok(v37 === 'true|true|true|true|false', 'Verfahrensdokumentation nennt Löschsperre und Dateiprüfung (mit Server) bzw. deren Fehlen (ohne), GoBD-Seite nur mit Server', v37);
  }
  /* 38. Lastschrift-Vorankündigung (A3, 24.12.2026): geänderter oder nie angekündigter Betrag → Schreiben aus der Vorlage, festgehalten je Zahler und in der Akte; Lastschriftlauf fragt nach; Monatslauf-Schritt 2; Einzug von Hand aussetzen */
  {
    const s38 = ev('(()=>{S.o=null;S.zo="";D.cfg=Object.assign({},D.cfg||{},{glid:"DE98ZZZ09999999999",rkPausch:0});const o=L("objekte").find(x=>x.name=="Haus A");o.iban="DE02120300000000202051";L("zugaenge").push({id:"z38",name:"Vera Vorab",rolle:"Mieter",obj:"Haus A",einh:"W38",iban:"DE89370400440532013000",mst:"aktiv",mdat:"2024-02-01",mail:"vera@example.org"});mdNew("z38");L("soll").push({id:"va1",obj:"Haus A",einh:"W38",name:"Vera Vorab",art:"Miete",monat:td().slice(0,7),betrag:640,faellig:td()});const ex=tgtNext(td(),2),c=sddCand(ex).filter(x=>x.s.id=="va1"),v=vaCand(ex,c);return JSON.stringify([c.length,c[0]&&c[0].e.length,v.length,v[0]&&v[0].st,v[0]&&v[0].hin,v[0]&&v[0].betrag,v[0]&&v[0].alt,RECHT_DEF.vaTage,rcfg("vaTage"),/vaTage/.test(rechtCard()),VKAT["Lastschrift-Vorankündigung"],DEFVL["Lastschrift-Vorankündigung"].includes("{{Mandatsreferenz}}"),vaTag()>=ad(td(),13)])})()');
    ok(s38 === JSON.stringify([1, 0, 1, 'fehlt', 'noch keine Vorankündigung festgehalten', 640, null, 14, 14, true, 'Zahlungen', true, true]), 'Neue Forderung mit Mandat, nie angekündigt: Vorankündigung fehlt; Frist 14 Tage einstellbar in „Gesetzliche Fristen“; Vorlage und Kategorie da', s38);
    const m38 = ev('(()=>{const z=zOv(),l=lsView();return JSON.stringify([/2\\. Vorankündigungen verschicken/.test(z),/1 Zahler mit geändertem/.test(z),/3\\. Lastschriften einziehen/.test(z),/6\\. Rechnungen prüfen/.test(z),/Vorankündigung \\(Pre-Notification\\)/.test(l),/Schreiben erzeugen \\(1\\)/.test(l),/⚠ Vorankündigung: noch keine/.test(l),/Schon angekündigt/.test(l)])})()');
    ok(m38 === JSON.stringify([true, true, true, true, true, true, true, true]), 'Monatslauf hat den Schritt „2. Vorankündigungen verschicken“ (3 bis 6 rücken nach), Karte Vorankündigung über den Lastschriften, Warnung in der Zeile', m38);
    const x38 = ev('(()=>{window._F={mo:{innerHTML:""},ld:{value:""},vad:{value:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{const n0=L("zlauf").length;PL._ask=null;xsdd();const h=_F.mo.innerHTML,gefragt=typeof PL._ask=="function";PL._ask=null;_F.mo.innerHTML="";return JSON.stringify([/Vorankündigung fehlt/.test(h),/Vera Vorab/.test(h),/Trotzdem erzeugen/.test(h),gefragt,L("zlauf").length-n0])}finally{document=_doc}})()');
    ok(x38 === JSON.stringify([true, true, true, true, 0]), 'SEPA-Datei erzeugen fragt nach, wenn die Vorankündigung fehlt, und erzeugt noch nichts', x38);
    const v38 = ev('(()=>{window._F={mo:{innerHTML:""},ld:{value:""},vad:{value:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{S.mq=null;xva();const q=S.mq,b=q&&q.msgs[0]&&q.msgs[0].body||"",tag=vaTag(),offen=/Fertig/.test(_F.mo.innerHTML);mqDone();const z=L("zugaenge").find(x=>x.id=="z38"),d=L("doks").filter(x=>x.zi=="z38");return JSON.stringify([q&&q.msgs.length,q&&q.msgs[0].to,offen,/640,00 €/.test(b),b.includes("Einzug frühestens am: "+dt(tag)),/DE89 •••• 3000/.test(b),b.includes(z.mref),/DE98ZZZ09999999999/.test(b),/\\[Grund\\]/.test(b),/erste Ankündigung/.test(b),z.va&&z.va.betrag,z.va&&z.va.einzug==tag,z.va&&z.va.art,(z.prot||[]).some(p=>p.was=="Vorankündigung Lastschrift"),d.length,d[0]&&d[0].st,/Vorankündigung/.test(d[0]&&d[0].titel||""),d[0]&&d[0].quelle,d[0]&&d[0].versand&&d[0].versand[0].wie])}finally{document=_doc}})()');
    ok(v38 === JSON.stringify([1, 'vera@example.org', true, true, true, true, true, true, false, true, 640, true, 'Schreiben', true, 1, 'frei', true, 'Vorankündigung Lastschrift', 'Vorankündigung']), 'Schreiben aus der Vorlage mit Betrag, Einzugstag, maskierter IBAN, Mandatsreferenz und Gläubiger-ID; „Fertig“ hält die Ankündigung je Zahler fest und legt das Schreiben in die Akte', v38);
    const f38 = ev('(()=>{window._F={mo:{innerHTML:""},ld:{value:""},vad:{value:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{const z=L("zugaenge").find(x=>x.id=="z38"),ex=tgtNext(td(),2),c=sddCand(ex).filter(x=>x.s.id=="va1"),v1=vaCand(ex,c)[0],v2=vaCand(vaTag(),c)[0];z.va.einzug=td();z.va.am=ad(td(),-20);const n0=L("zlauf").length;PL._ask=null;xsdd();const gefragt=typeof PL._ask=="function",s=L("soll").find(x=>x.id=="va1"),n1=L("zlauf").length-n0;D.zlauf=D.zlauf.filter(x=>!(x.items||[]).includes("va1"));s.ls="";s.lsd="";s.lsb="";_F.mo.innerHTML="";return JSON.stringify([v1.st,/frühestem Einzug/.test(v1.hin),v2.st,gefragt,n1])}finally{document=_doc}})()');
    ok(f38 === JSON.stringify(['frueh', true, 'ok', false, 1]), 'Vor dem angekündigten Einzugstag warnt der Lauf (zu früh), am angekündigten Tag ist alles in Ordnung; mit passender Ankündigung entsteht die SEPA-Datei ohne Nachfrage', f38);
    const g38 = ev('(()=>{window._F={mo:{innerHTML:""},ld:{value:""},vad:{value:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{L("soll").push({id:"va2",obj:"Haus A",einh:"W38",name:"Vera Vorab",art:"NK-Nachzahlung",monat:td().slice(0,7),betrag:120,faellig:td()});const ex=tgtNext(td(),2),v=vaCand(ex).find(x=>x.p.id=="z38");vaMerken("z38");const h=_F.mo.innerHTML,f=PL._ask;PL._ask=null;_F.mo.innerHTML="";f();const z=L("zugaenge").find(x=>x.id=="z38"),v2=vaCand(ex).find(x=>x.p.id=="z38");return JSON.stringify([v.st,v.betrag,v.alt,v.grund,/^Betrag 760,00 € statt zuletzt 640,00 € \\(angekündigt \\d{1,2}\\.\\d{1,2}\\.\\d{4}\\)$/.test(v.hin)||v.hin,/760,00 €/.test(h),z.va.betrag,z.va.art,z.va.einzug==td(),v2.st])}finally{document=_doc}})()');
    ok(g38 === JSON.stringify(['fehlt', 760, 640, 'NK-Nachzahlung', true, true, 760, 'ohne Schreiben', true, 'ok']), 'Nachzahlung ändert den Betrag: neue Ankündigung nötig mit Anlass; „Schon angekündigt“ hält sie ohne Schreiben fest', g38);
    const l38 = ev('(()=>{const z=L("zugaenge").find(x=>x.id=="z38"),va=z.va;delete z.va;const s=L("soll").find(x=>x.id=="va1");s.lsb=760;L("zlauf").push({id:"zl38",art:"SDD",datum:ad(td(),-32),ausf:ad(td(),-30),obj:"Haus A",items:["va1"],st:"gebucht",summe:760});const ex=tgtNext(td(),2),v=vaCand(ex).find(x=>x.p.id=="z38"),a=vaLetzter(z);s.lsb="";D.zlauf=D.zlauf.filter(x=>x.id!="zl38");const v2=vaCand(ex).find(x=>x.p.id=="z38");z.va=va;return JSON.stringify([a,v.st,v2.st,v2.hin])})()');
    ok(l38 === JSON.stringify([760, 'ok', 'fehlt', 'noch keine Vorankündigung festgehalten']), 'Ohne festgehaltene Ankündigung zählt der letzte Einzug: gleicher Betrag wie beim letzten Lauf ist in Ordnung, ohne Lauf fehlt die Ankündigung', l38);
    const r38 = ev('(()=>{const z=L("zugaenge").find(x=>x.id=="z38"),md0=mdView();rkStop("z38");S.rkG="Widerspruch gegen die Nebenkostenabrechnung";const f=PL._ask;PL._ask=null;$("mo").innerHTML="";f();const sp=z.rksperre,e=(sddCand(tgtNext(td(),2)).find(x=>x.s.id=="va1")||{e:["(nicht mehr in der Liste)"]}).e,sh=rkSperrHtml("Haus A"),md=mdView(),p1=z.prot[z.prot.length-1];const ok1=rkFreiDo("z38");const p2=z.prot[z.prot.length-1];return JSON.stringify([/Einzug aussetzen/.test(md0),sp&&sp.man,sp&&sp.grund,e.length,/^Einzug ausgesetzt seit \\d\\d\\.\\d\\d\\.\\d{4} \\(Widerspruch/.test(e[0]||""),/Rücklastschrift/.test(e[0]||""),/von Hand, /.test(sh),/Wieder zulassen/.test(md),/Vorankündigung/.test(md)&&/760,00 €/.test(md),p1.was,p1.text,ok1,p2.text.startsWith("nach Aussetzen von Hand am "),z.rksperre===undefined])})()');
    ok(r38 === JSON.stringify([true, 1, 'Widerspruch gegen die Nebenkostenabrechnung', 1, true, false, true, true, true, 'Lastschrift ausgesetzt', 'von Hand: Widerspruch gegen die Nebenkostenabrechnung', true, true, true]), 'Einzug von Hand aussetzen mit Grund: Sollstellung nennt den Grund ohne „Rücklastschrift“, Mandate zeigen „Wieder zulassen“ und die Vorankündigung, Akte des Zahlers führt beides', r38);
    ev('D.zugaenge=L("zugaenge").filter(z=>z.id!="z38");D.soll=L("soll").filter(s=>s.id!="va1"&&s.id!="va2");D.doks=L("doks").filter(d=>d.zi!="z38");D.zlauf=L("zlauf").filter(z=>!(z.items||[]).some(i=>i=="va1"||i=="va2"));S.mq=null;$("mo").innerHTML="";');
  }
  /* 39. Löschfrist abgelehnter Bewerber einstellbar (A4, 24.12.2026): Vorgabe 90 Tage in „Gesetzliche Fristen“, wirkt auf Löschvorschläge, Dialog und Text */
  {
    const b39 = ev('(()=>{L("selbst").push({id:"s39",st:"abgelehnt",datum:ad(td(),-40),name:"Kurz Abgelehnt"});L("anfragen").push({id:"a39",st:"Absage",datum:ad(td(),-100),name:"Lang Abgelehnt"});const k1=loeschK();cfgSet("r_bewTage",30);const k2=loeschK();D.me="Admin";const s=settings();window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});let h="";try{xloeschAsk();h=_F.mo.innerHTML}finally{document=_doc}cfgSet("r_bewTage","");const k3=loeschK();D.selbst=L("selbst").filter(x=>x.id!="s39");D.anfragen=L("anfragen").filter(x=>x.id!="a39");return JSON.stringify([RECHT_DEF.bewTage,k1.selbst.length,k1.anf.length,k2.selbst.length,k2.anf.length,/älter als 30 Tage/.test(s),/bewTage/.test(s),/älter als 30 Tage/.test(h),k3.selbst.length,rcfg("bewTage")])})()');
    ok(b39 === JSON.stringify([90, 0, 1, 1, 1, true, true, true, 0, 90]), 'Löschfrist abgelehnter Bewerber: Vorgabe 90 Tage; mit Einstellung 30 Tage kommt auch die 40 Tage alte Absage auf die Liste; Karte, Text und Dialog nennen die eingestellte Frist', b39);
  }
  /* ---- 40. Nr. 9 (27.12.2026): Vier-Augen-Prinzip für Überweisungsläufe (ab Betrag / immer / nie), Fremdgeld-Sicht, Ersteinrichtung mit Briefbogen ---- */
  {
    const d40 = ev('(()=>{const c=cfg();return [c.z4l,c.z4lb,zlNeed(6000,500),zlNeed(4999.99,4999.99),zlNeed(100,5000)]})()');
    ok(JSON.stringify(d40) === JSON.stringify(['ab', 5000, true, false, true]), 'Vorgabe: zweite Freigabe ab 5.000 € je Lauf oder Einzelzahlung', d40);
    const s40 = ev('(()=>{S.o=null;S.zo="Haus A";$("mo").innerHTML="";const o=L("objekte").find(x=>x.name=="Haus A");S._o40=o.iban;o.iban="DE02120300000000202051";L("ma").push({id:"ma40a",name:"Anna Zahl",zf:true},{id:"ma40b",name:"Bernd Zahl",zf:true});S._me40=D.me;S._adm40=D.admin;delete D.admin;D.me="Anna Zahl";D.notif=D.notif||[];const n0=D.notif.length;L("rechnungen").push({id:"rg40a",obj:"Haus A",lief:"Dach Gross",nr:"G-1",datum:td(),betrag:6000,status:"Freigegeben",iban:"DE89370400440532013000"});const z0=L("zlauf").length;window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});let h="";try{xsct();h=_F.mo.innerHTML}finally{document=_doc}const z=L("zlauf")[L("zlauf").length-1],r=L("rechnungen").find(x=>x.id=="rg40a"),nn=D.notif.slice(n0).map(n=>n.an);return [L("zlauf").length-z0,z.st,z.frei1,r.status,r.zl==z.id,nn.includes("Bernd Zahl"),nn.includes("Anna Zahl"),/Zweite Freigabe nötig/.test(h),h.includes("SEPA-Datei speichern")]})()');
    ok(JSON.stringify(s40) === JSON.stringify([1, 'wartet', 'Anna Zahl', 'In Zahlung', true, true, false, true, false]), 'Lauf über 6.000 €: wartet auf zweite Freigabe, Rechnung gesperrt, zweite Person per Glocke benachrichtigt, noch keine Datei', s40);
    const o40 = ev('(()=>{$("mo").innerHTML="";return [/warten auf zweite Freigabe/.test(zOv()),/warten auf zweite Freigabe/.test(cockpit()),/Vier-Augen-Prinzip für Überweisungsläufe/.test(zuView()),/wartet auf zweite Freigabe/.test(zlList("SCT")),/Zweite Freigabe/.test(zlList("SCT"))]})()');
    ok(JSON.stringify(o40) === JSON.stringify([true, true, true, true, true]), 'Übersicht, Cockpit, Überweisungsseite und Laufliste zeigen den wartenden Lauf und die geltende Regel', o40);
    const f40 = ev('(()=>{const z=L("zlauf")[L("zlauf").length-1];window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});let e1,e2,e3,h;try{e1=zlFrei2(z.id);_F.mo.innerHTML="";D.me="";e2=zlFrei2(z.id);_F.mo.innerHTML="";D.me="Bernd Zahl";e3=zlFrei2(z.id);h=_F.mo.innerHTML}finally{document=_doc}const f=zlFile(z);return [/andere Person/.test(e1),/wer du bist/.test(e2),e3,z.st,z.frei2,/pain\\.001\\.001\\.09/.test(f.xml),/6000\\.00/.test(f.xml),h.includes("SEPA-Datei speichern"),/Anna Zahl \\+ Bernd Zahl/.test(zlList("SCT"))]})()');
    ok(JSON.stringify(f40) === JSON.stringify([true, true, '', 'erstellt', 'Bernd Zahl', true, true, true, true]), 'Zweite Freigabe: nicht durch dieselbe Person, nicht ohne Namen; durch Bernd entsteht die Datei, beide Namen stehen am Lauf', f40);
    const k40 = ev('(()=>{D.me="Anna Zahl";const mk=(id,nr,b)=>L("rechnungen").push({id,obj:"Haus A",lief:"Klein GmbH",nr,datum:td(),betrag:b,status:"Freigegeben",iban:"DE89370400440532013000"});const a=[];mk("rg40b","K-1",300);xsct();let z=L("zlauf")[L("zlauf").length-1];a.push(z.st,z.von,!!z.frei1);$("mo").innerHTML="";cfgSet("z4l","immer");mk("rg40c","K-2",300);xsct();z=L("zlauf")[L("zlauf").length-1];a.push(z.st);$("mo").innerHTML="";cfgSet("z4l","nie");mk("rg40d","R-1",60000);xsct();z=L("zlauf")[L("zlauf").length-1];a.push(z.st);$("mo").innerHTML="";cfgSet("z4l","ab");D.me="";mk("rg40e","R-2",60000);const n=L("zlauf").length;window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});let h;try{xsct();h=_F.mo.innerHTML}finally{document=_doc}a.push(L("zlauf").length-n,/wer du bist/.test(h),L("rechnungen").find(x=>x.id=="rg40e").status);$("mo").innerHTML="";return a})()');
    ok(JSON.stringify(k40) === JSON.stringify(['erstellt', 'Anna Zahl', false, 'wartet', 'erstellt', 0, true, 'Freigegeben']), 'Unter der Grenze sofort (Ersteller steht am Lauf); „immer“ lässt auch 300 € warten; „nie“ lässt 60.000 € durch; ohne Personenauswahl entsteht kein wartender Lauf', k40);
    const v40 = ev('(()=>{const z=L("zlauf").find(x=>x.st=="wartet"&&x.items.includes("rg40c"));zlDrop(z.id);const f=PL._ask;PL._ask=null;$("mo").innerHTML="";f();const r=L("rechnungen").find(x=>x.id=="rg40c");return [z.st,r.status,r.zl||""]})()');
    ok(JSON.stringify(v40) === JSON.stringify(['verworfen', 'Freigegeben', '']), 'Wartender Lauf verworfen: Rechnung wieder frei', v40);
    const t40 = ev('(()=>{const w=L("objekte").find(x=>x.name=="WEG B");S._w40=w.iban;S._f40=JSON.stringify(D.firma);D.firma.iban="DE02120300000000202051";w.iban="DE02120300000000202051";const m=L("mv").find(x=>x.id=="m1");S._m40=[m.kaution,m.kbank];m.kaution=1500;m.kbank="";const ks=L("mv").filter(x=>fnum(x.kaution)>0).reduce((a,x)=>a+fnum(x.kaution),0);const h=treuView(),p=treuProbleme();const r=[p>=3,/vermischt/.test(h),/Anlage nicht dokumentiert/.test(h),/Konto wird von 2 Objekten/.test(h),h.includes("Mietkautionen ("+eur(ks)+")"),SU.Zahlungen.includes("Fremdgeld"),/Fremdgeld: Welches Geld/.test(XV.Zahlungen("Fremdgeld")),/Fremdgeld nicht getrennt/.test(cockpit())];D.firma=JSON.parse(S._f40);w.iban=S._w40;m.kaution=S._m40[0];m.kbank=S._m40[1];return r})()');
    ok(JSON.stringify(t40) === JSON.stringify([true, true, true, true, true, true, true, true]), 'Fremdgeld-Sicht: gleiches Konto wie die Verwaltung, Sammelkonto zweier Objekte und Kaution ohne Konto werden gemeldet; Unterpunkt Zahlungen › Fremdgeld; Cockpit zählt', t40);
    const e40 = ev('(()=>{const f0=JSON.stringify(D.firma),a0=D.admin,me0=D.me;D.firma={};S.einrAuto=0;const need=einrNeeded();window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});let h;try{einrStart(1);h=_F.mo.innerHTML}finally{document=_doc}const vals={name:"Neue Verwaltung GmbH",strasse:"Weg 1",plz:"12345",ort:"Ort",tel:"",mail:"post@neu.invalid",ustid:"",stnr:"",iban:"DE02120300000000202051",bic:"",land:"NI",admin:"Chef Neu"};const ok1=einrSave(vals);const f=fi();const r=[need,/Ersteinrichtung|Willkommen/.test(h),/Später/.test(h),ok1,f.name,f.adr,f.land,D.admin,L("ma").some(m=>m.name=="Chef Neu"&&m.adm),einrNeeded(),/Einrichtungsdialog öffnen/.test(settings())];D.firma=JSON.parse(f0);if(a0!==undefined)D.admin=a0;else delete D.admin;D.me=me0;D.ma=L("ma").filter(m=>m.name!="Chef Neu");$("mo").innerHTML="";return r})()');
    ok(JSON.stringify(e40) === JSON.stringify([true, true, true, true, 'Neue Verwaltung GmbH', 'Weg 1, 12345 Ort', 'NI', 'Chef Neu', true, false, true]), 'Ersteinrichtung: Dialog beim ersten Start mit „Später“, speichert Firmendaten, Anschrift, Bundesland und Admin; danach gilt sie als erledigt; Knopf in den Einstellungen', e40);
    const b40 = ev('(()=>{const f0=JSON.stringify(D.firma);const n0=dkBogen();D.firma.bogen="data:image/jpeg;base64,/9j/4AAQSkZJRg==";D.firma.bogenW=1240;D.firma.bogenH=1754;const b=dkBogen();const dec=u=>{let s="";for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,Array.from(u.subarray(i,i+8192)));return s};const s=dec(pdfBrief({abs:dkAbs(),empf:["Max Muster","Weg 2","12345 Ort"],info:[["Datum","01.01.2026"]],betr:"Test",text:"Hallo"}));delete D.firma.bogen;const s2=dec(pdfBrief({abs:dkAbs(),empf:["Max Muster"],info:[],betr:"Test",text:"Hallo"}));D.firma=JSON.parse(f0);return [n0===null,!!(b&&b.bytes.length>0&&b.pw==1240),/\\/XObject/.test(s),/\\/Im1 Do/.test(s),/DCTDecode/.test(s),/\\/XObject/.test(s2)]})()');
    ok(JSON.stringify(b40) === JSON.stringify([true, true, true, true, true, false]), 'Briefbogen: als JPEG hinterlegt wird er ins Schreiben-PDF eingebettet (erste Seite als Hintergrund); ohne Briefbogen bleibt der Kopf aus den Firmendaten', b40);
    ev('(()=>{const o=L("objekte").find(x=>x.name=="Haus A");o.iban=S._o40;D.me=S._me40;if(S._adm40!==undefined)D.admin=S._adm40;else delete D.admin;D.ma=L("ma").filter(m=>m.id!="ma40a"&&m.id!="ma40b");D.rechnungen=L("rechnungen").filter(r=>!/^rg40/.test(r.id));D.zlauf=L("zlauf").filter(z=>!(z.items||[]).some(i=>/^rg40/.test(i)));D.notif=(D.notif||[]).filter(n=>!/wartet auf deine zweite Freigabe/.test(n.text));if(D.cfg){delete D.cfg.z4l;delete D.cfg.z4lb}S.zli=[];S.zo="";$("mo").innerHTML="";delete S._o40;delete S._me40;delete S._adm40;delete S._w40;delete S._f40;delete S._m40})()');
  }
  /* ---- 41. Vertragsbausteine (Nr. 16 Gewerbemiete, Schritt 1) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    ev("D.vtbaust=L('vtbaust').filter(b=>b.id!='tbKlein');vtbSeed()");
    const W = ev("vtbList('wohn').map(b=>b.sys)"), G = ev("vtbList('gew').map(b=>b.sys)");
    ok(W.join() === 'kopf,mietsache,laufzeit,miete,kaution,index,staffel,verzug,salva,schluss' && G.join() === 'kopf,mietsache,laufzeit,miete,kaution,index,staffel,verzug,konkurrenz,salva,schluss' && ev("L('vtbaust').every(b=>b.std)") && ev("vtbList('wohn').filter(b=>b.vorgabe).map(b=>b.sys).join()") === 'kopf,mietsache,laufzeit,miete,kaution,salva,schluss' && !ev("L('vorlagen').some(v=>v.name=='Mietvertrag (Entwurf)')") && !ev("'Mietvertrag (Entwurf)' in DEFVL") && ev("SU.Vorlagen.includes('Vertragsbausteine')"), 'Bausteine: je Vertragsart nur Grundbausteine, Wahlbausteine ohne Vorgabe, kein eingebauter Vertragstext mehr, Unterseite verdrahtet', { W, G });
    const M1 = ev("(m=>({mieter:m.mieter,miete:fnum(m.miete),nk:fnum(m.nk),kaution:fnum(m.kaution),eig:String((L('objekte').find(o=>o.name==m.obj)||{}).eig||'').trim(),firma:fi().name,fl:(e=>fnum(e.flaeche)?fnum(e.flaeche)+' m²':'[Flaeche]')(L('einheiten').find(e=>e.obj==m.obj&&nm(e.einh)==nm(m.einh))||{})}))(L('mv').find(m=>m.id=='m1'))");
    const E = x => ev('eur(' + x + ')');
    const ustSave = ev("(o=>{const s={ust:o.ust,ustOptierung:o.ustOptierung};delete o.ust;delete o.ustOptierung;return s})(L('objekte').find(o=>o.name=='Haus A'))");
    const txt = art => ev("vtbText('" + art + "',vtbWerte(L('mv').find(m=>m.id=='m1'),L('objekte').find(o=>o.name=='Haus A'),'" + art + "'))");
    const h1 = txt('wohn');
    ok(/^MIETVERTRAG ÜBER WOHNRAUM/.test(h1) && h1.includes(M1.eig) && h1.includes(M1.mieter) && /§ 1 Mietsache/.test(h1) && h1.includes(M1.fl) && h1.includes(E(M1.miete)) && h1.includes(E(M1.miete + M1.nk)) && h1.includes(E(M1.kaution)) && /§ \d+ Salvatorische Klausel/.test(h1) && h1.includes('Kaution ' + M1.mieter + ', Haus A, W1') && /\[KautionKonto\]/.test(h1) && !/Indexmiete/.test(h1) && !/Konkurrenzschutz/.test(h1) && /Vermieter {10,}Mieter$/.test(h1) && h1.includes(M1.firma), 'Vertragstext Wohnraum: Kopf, Mietsache mit Fläche, Kaltmiete + Nebenkosten = Gesamtmiete, Kaution mit Verwendungszweck, Salvatorische Klausel, kein Wahlbaustein, Unterschriften am Ende', h1.slice(0, 400));
    const h2 = txt('gew');
    ok(/^MIETVERTRAG ÜBER GEWERBERÄUME/.test(h2) && /Umsatzsteuer wird nicht berechnet\./.test(h2) && /\[Nutzungszweck\]/.test(h2) && /\[Kuendigungsfrist\]/.test(h2) && /§ 550 BGB/.test(h2) && !/Konkurrenzschutz/.test(h2) && !/§ 551 BGB/.test(h2), 'Vertragstext Gewerbe: Gewerbe-Bausteine, offene Angaben in eckigen Klammern, ohne Umsatzsteuer, ohne Wohnraum-Kautionsregel', { ohneUst: /Umsatzsteuer wird nicht berechnet\./.test(h2), nutz: /\[Nutzungszweck\]/.test(h2), kuend: /\[Kuendigungsfrist\]/.test(h2) });
    ev("L('objekte').find(o=>o.name=='Haus A').ust='ja'");
    const h3 = txt('gew');
    ev("(o=>{delete o.ust;delete o.ustOptierung;Object.assign(o," + JSON.stringify(ustSave) + ")})(L('objekte').find(o=>o.name=='Haus A'))");
    ok(/zuzüglich der gesetzlichen Umsatzsteuer/.test(h3) && h3.includes(E('r2(' + (M1.miete + M1.nk) + '*1.19)') + ' einschließlich Umsatzsteuer'), 'Gewerbe mit Umsatzsteuer-Schalter am Objekt: Hinweis im Text, Gesamtmiete = (Kaltmiete + Nebenkosten) × 1,19', (h3.match(/Gesamtmiete[^\n]{0,80}/) || [])[0]);
    const nb = ev("vtbSave('','wohn',{vtb_t:'Hausordnung',vtb_x:'Die Hausordnung ist Bestandteil des Vertrags.',vtb_v:false})");
    const Wn = ev("vtbList('wohn').map(b=>b.sys||b.titel)");
    const tOhne = ev("vtbText('wohn',vtbWerte(L('mv')[0],L('objekte')[0],'wohn'))"), tMit = ev("vtbText('wohn',vtbWerte(L('mv')[0],L('objekte')[0],'wohn'),{'" + nb.id + "':true})");
    ok(nb && nb.vorgabe === false && !nb.std && Wn[Wn.length - 2] === 'Hausordnung' && Wn[Wn.length - 1] === 'schluss' && !/Hausordnung/.test(tOhne) && /§ \d+ Hausordnung\nDie Hausordnung ist Bestandteil/.test(tMit) && tMit.indexOf('Hausordnung') < tMit.indexOf('Vermieter                             Mieter') && ev("vtbSave('','wohn',{vtb_t:'',vtb_x:'x'})") === null, 'Eigener Baustein: landet vor den Unterschriften, als Wahlbaustein nur angehakt im Text; ohne Überschrift keine Speicherung', { Wn, nb });
    ev("vtbVorgabe('" + nb.id + "',true);vtbMove('" + nb.id + "',-1)");
    const Wm = ev("vtbList('wohn').map(b=>b.sys||b.titel)"), tVor = ev("vtbText('wohn',vtbWerte(L('mv')[0],L('objekte')[0],'wohn'))");
    ok(Wm[Wm.length - 3] === 'Hausordnung' && Wm[Wm.length - 2] === 'salva' && /Hausordnung/.test(tVor) && tVor.indexOf('Hausordnung') < tVor.indexOf('Salvatorische'), 'Vorgabe setzen und nach oben schieben: steht jetzt vor der Salvatorischen Klausel im Vertrag', Wm);
    ev("(b=>{b.text='Geändert.';vtbReset(b.id)})(L('vtbaust').find(b=>b.sys=='salva'&&b.art=='wohn'))");
    ok(ev("L('vtbaust').find(b=>b.sys=='salva'&&b.art=='wohn').text") === ev("VTB_DEF.find(d=>d.sys=='salva'&&d.art=='wohn').text") && ev("PL._ask=null;vtbDel(L('vtbaust').find(b=>b.sys=='salva'&&b.art=='wohn').id);L('vtbaust').some(b=>b.sys=='salva'&&b.art=='wohn')&&!PL._ask"), 'Zurücksetzen stellt den mitgelieferten Text wieder her; mitgelieferte Bausteine lassen sich nicht löschen', null);
    ev("vtbDel('" + nb.id + "')"); const hadAsk = ev("!!PL._ask"); ev("(f=>{PL._ask=null;f&&f()})(PL._ask)");
    ok(hadAsk && !ev("L('vtbaust').some(b=>b.id=='" + nb.id + "')") && ev("vtbList('wohn').length") === 10, 'Eigenen Baustein löschen: Rückfrage, dann weg', ev("vtbList('wohn').length"));
    const nImp = ev("vtbImportText('Vorbemerkung\\n§ 1 Nutzung\\nDer Mieter nutzt die Räume als Büro.\\n\\n§ 2 Werbung\\nWerbeanlagen nur mit Zustimmung.\\n','gew','Muster-Gewerbe')");
    const Gi = ev("vtbList('gew').map(b=>b.sys||b.titel)");
    ok(nImp === 3 && Gi.slice(-4).join('|') === 'Muster-Gewerbe|Nutzung|Werbung|schluss' && ev("vtbList('gew').find(b=>b.titel=='Werbung').text") === 'Werbeanlagen nur mit Zustimmung.' && ev("vtbImportText('   ','gew','leer')") === 0 && ev("vtbImportText('Nur ein Absatz ohne Überschrift.','wohn','Eigene Datei')") === 1 && ev("vtbList('wohn').find(b=>b.titel=='Eigene Datei').text") === 'Nur ein Absatz ohne Überschrift.', 'Textdatei hochladen: Vorbemerkung und zwei §-Abschnitte werden drei Bausteine vor den Unterschriften; ohne Überschrift ein Baustein mit dem Dateinamen', { nImp, Gi });
    ev("S.vtbArt='gew'");
    const hv = ev('vtbView()');
    ok(/Vertragsbausteine – Gewerbe/.test(hv) && /Konkurrenzschutz/.test(hv) && /eigener Baustein/.test(hv) && /Werbung/.test(hv) && /Neuer Baustein/.test(hv) && /Vorlage hochladen \(Textdatei\)/.test(hv) && /Muster ansehen/.test(hv) && /\{\{KautionZweck\}\}/.test(hv) && ev("XV.Vorlagen('Vertragsbausteine')==vtbView()") && ev("S.vtbArt='wohn';!/Konkurrenzschutz|Werbung/.test(vtbView())") && /MIETVERTRAG ÜBER WOHNRAUM/.test(modal('vtbMuster()')) && /Indexmiete/.test(modal('vtbMuster()')), 'Ansicht Vertragsbausteine: Gewerbe zeigt Konkurrenzschutz und die hochgeladenen Bausteine, Wohnraum nicht; Knöpfe, Platzhalterliste, Muster mit allen Bausteinen', hv.slice(0, 200));
    ev("L('einheiten').push({id:'eG1',obj:'Haus A',einh:'G1',flaeche:'120'});vaNew();vaPick('Haus A','G1');vaSet('name','Büro Beispiel GmbH');vaSet('art','Gewerbe');vaSet('miete','1000');vaSet('nk','200');vaSet('kaution','3000');vaKl('konkurrenz',true);vaKl('laufzeit',false);vaSet('bes','Schaufensterwerbung erlaubt.')");
    const vt2 = ev('vaText()'), vv2 = ev('vaView()');
    ok(/MIETVERTRAG ÜBER GEWERBERÄUME/.test(vt2) && /Büro Beispiel GmbH/.test(vt2) && /120 m²/.test(vt2) && /Konkurrenzschutz/.test(vt2) && !/Mietzeit, Optionen und Kündigung/.test(vt2) && /1\.200,00 €/.test(vt2) && /3\.000,00 €/.test(vt2) && /§ \d+ Besondere Vereinbarungen\nSchaufensterwerbung erlaubt\./.test(vt2) && vt2.indexOf('Schaufensterwerbung') < vt2.indexOf('Vermieter                             Mieter') && /Indexmiete/.test(vv2) && /Konkurrenzschutz/.test(vv2) && !/Kleinreparaturen|Tierhaltung/.test(vv2) && /Bausteine der Verwaltung/.test(vv2) && /Speichern und Werte abfragen/.test(vv2), 'Anruf-Assistent Gewerbe: Gewerbe-Bausteine, angehakter Konkurrenzschutz, abgewählte Mietzeit, Besondere Vereinbarungen vor den Unterschriften, Wahlbausteine als Häkchen, Knopf für den Vertragsablauf', vt2.slice(0, 200));
    ev("S.va={};D.einheiten=L('einheiten').filter(e=>e.id!='eG1');D.vtbaust=L('vtbaust').filter(b=>b.std);S.vtbArt='wohn'");
  }
  /* ---- 42. Vertragsablauf mit Abfrage der Systemwerte (Nr. 16 Gewerbemiete, Schritt 2) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    const m1b = ev("JSON.stringify(L('mv').find(m=>m.id=='m1'))");
    const s1 = modal("xmvv('m1')");
    ok(/Schritt 1 von 3/.test(s1) && /Bausteine anhaken/.test(s1) && /<b>Salvatorische Klausel<\/b>/.test(s1) && /<b>Kaution<\/b>/.test(s1) && /<b>Miete und Nebenkosten<\/b>/.test(s1) && !/<b>(Indexmiete|Staffelmiete|Konkurrenzschutz|Zahlungsverzug)<\/b>/.test(s1) && /selected>Wohnraum/.test(s1) && ev("S.vf&&S.vf.id=='m1'&&S.vf.art=='wohn'&&S.vf.step==1"), 'Vertragsablauf Schritt 1: Vorgabe- und Wahlbausteine zum Anhaken, systemgesteuerte Bausteine nicht; Vertragsart aus der Objektart', s1.slice(0, 300));
    ev("vfPickTgl('salva',false);vfArt('gew')");
    const s2 = modal("vfStep(2)");
    ok(/Schritt 2 von 3/.test(s2) && /id="vf_ust"/.test(s2) && /id="vf_optionen"/.test(s2) && /id="vf_kfrist"/.test(s2) && /id="vf_konk"/.test(s2) && /id="vf_nutz"/.test(s2) && /id="vf_ws"/.test(s2) && /id="vf_idxschwelle"/.test(s2) && /id="vf_kautKonto"/.test(s2) && /id="vf_kautZweck"/.test(s2) && /id="vf_verzugJa"/.test(s2) && /id="vf_miettyp"/.test(s2) && /Preisklauselgesetz/.test(s2), 'Schritt 2 Gewerbe: Abfrage von Miettyp, Umsatzsteuer, Optionen, Kündigungsfrist, Konkurrenzschutz mit Nutzungszweck, Wertsicherung mit Schwelle, Kaution mit Konto und Verwendungszweck, Verzugszins', s2.slice(0, 200));
    const s2w = modal("vfArt('wohn');vfStep(2)");
    ok(!/id="vf_ust"/.test(s2w) && !/id="vf_optionen"/.test(s2w) && !/id="vf_konk"/.test(s2w) && /§ 573c BGB/.test(s2w) && /id="vf_idxbasis"/.test(s2w) && !/id="vf_idxschwelle"/.test(s2w), 'Schritt 2 Wohnraum: ohne Umsatzsteuer, Optionen und Konkurrenzschutz; Hinweis auf die gesetzlichen Kündigungsfristen; Index nur mit Basis', null);
    ev("vfArt('gew')");
    const s3 = modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_miete:'1000',vf_nk:'250',vf_beginn:'2027-01-01',vf_ende:'2031-12-31',vf_optionen:'2 × 5 Jahre, Ausübung 12 Monate vor Ablauf',vf_kfrist:'6 Monate zum Quartalsende',vf_ws:'index',vf_idxbasis:'118,5',vf_idxschwelle:'5',vf_kaution:'3000',vf_kautKonto:'DE02 1203 0000 0000 2020 51',vf_kautZweck:'Kaution Muster Laden 1',vf_verzugJa:true,vf_verzug:'neun Prozentpunkten über dem Basiszinssatz',vf_konk:true,vf_nutz:'Bäckerei mit Café'})");
    const mv1 = ev("L('mv').find(m=>m.id=='m1')");
    ok(/Schritt 3 von 3/.test(s3) && /MIETVERTRAG ÜBER GEWERBERÄUME/.test(s3) && /zur Nutzung als Bäckerei mit Café/.test(s3) && /beginnt am 01\.01\.2027 und läuft bis zum 31\.12\.2031/.test(s3) && /Optionen: 2 × 5 Jahre/.test(s3) && /Kündigungsfrist beträgt 6 Monate zum Quartalsende/.test(s3) && /1\.000,00 €/.test(s3) && /250,00 €/.test(s3) && /1\.487,50 € einschließlich Umsatzsteuer/.test(s3) && /zuzüglich der gesetzlichen Umsatzsteuer/.test(s3) && /3\.000,00 €/.test(s3) && /DE02 1203 0000 0000 2020 51, Verwendungszweck: Kaution Muster Laden 1/.test(s3) && /§ \d+ Wertsicherung \(Indexmiete\)/.test(s3) && /Stand bei Vertragsbeginn: 118,5\)/.test(s3) && /um mehr als 5 %/.test(s3) && !/Staffelmiete/.test(s3) && /§ \d+ Zahlungsverzug\nBei Zahlungsverzug schuldet der Mieter Verzugszinsen in Höhe von neun Prozentpunkten/.test(s3) && /§ \d+ Konkurrenzschutz/.test(s3) && !/Salvatorische Klausel/.test(s3) && /id="xo"/.test(s3) && /Als PDF \(Briefbogen\)/.test(s3) && /Fertig: in der Akte speichern/.test(s3), 'Schritt 3: Text mit allen Werten, Gesamtmiete 1.250 + 19 % = 1.487,50 €, Index mit Basis und Schwelle, Verzug und Konkurrenzschutz drin, abgewählte Salvatorische Klausel und Staffel fehlen', s3.slice(0, 400));
    ok(mv1.ust === 'ja' && mv1.ws === 'index' && mv1.mietart === 'Indexmiete' && mv1.idxbasis === '118,5' && mv1.idxschwelle === '5' && mv1.miete === '1000' && mv1.nk === '250' && mv1.beginn === '2027-01-01' && mv1.ende === '2031-12-31' && mv1.optionen === '2 × 5 Jahre, Ausübung 12 Monate vor Ablauf' && mv1.kfrist === '6 Monate zum Quartalsende' && mv1.kaution === '3000' && mv1.kautKonto === 'DE02 1203 0000 0000 2020 51' && mv1.kautZweck === 'Kaution Muster Laden 1' && mv1.verzugJa === true && mv1.konk === true && mv1.nutz === 'Bäckerei mit Café' && mv1.vart === 'gew' && mv1.vfPick && mv1.vfPick.salva === false, 'Werte stehen im Mietvertrag der Verwaltung: Umsatzsteuer, Wertsicherung, Laufzeit, Optionen, Kündigungsfrist, Kaution mit Konto, Verzug, Konkurrenzschutz, Bausteinwahl', mv1);
    const nD = ev("L('doks').length");
    const dk = ev("vfDone()");
    ok(dk && dk.art === 'Vertrag' && dk.quelle === 'Vertragsablauf' && dk.ref === 'vf|m1' && dk.st === 'entwurf' && /Bäckerei mit Café/.test(dk.text) && ev("L('doks').length") === nD + 1 && ev("L('mv').find(m=>m.id=='m1').vfAm") === today && ev("S.vf") === null && /Vertragsablauf/.test(ev("vaEntw()")), 'Fertig: Vertragsentwurf in der Akte, Datum am Mietvertrag, Entwürfe-Liste mit Knopf „Vertragsablauf“', dk && { titel: dk.titel, zn: dk.zn });
    ev("xmvv('m1');vfStep(3)");
    const dk2 = ev("vfDone('Geänderter Text')");
    ok(dk2 && dk2.id === dk.id && dk2.text === 'Geänderter Text' && ev("L('doks').length") === nD + 1, 'Erneut Fertig: derselbe Entwurf wird aktualisiert, kein Doppel', null);
    ev("L('einheiten').push({id:'eG2',obj:'Haus A',einh:'G2',flaeche:'80'});vaNew();vaPick('Haus A','G2');vaSet('name','Laden Zwei GmbH');vaSet('art','Gewerbe');vaSet('miete','800');vaSet('nk','150');vaKl('salva',false);vaSet('bes','Schaufenster erlaubt.')");
    const sf = modal("vaSaveFlow()");
    const mv2 = ev("L('mv').find(m=>m.mieter=='Laden Zwei GmbH')");
    ok(mv2 && mv2.vart === 'gew' && mv2.vfPick && mv2.vfPick.salva === false && mv2.bes === 'Schaufenster erlaubt.' && /Schritt 2 von 3/.test(sf) && ev("S.vf&&S.vf.id==='" + mv2.id + "'&&S.vf.art=='gew'") && /id="vf_ust"/.test(sf), 'Anruf-Assistent „Speichern und Werte abfragen“: Mietvertrag mit Bausteinwahl und Vereinbarungen angelegt, Ablauf startet bei Schritt 2 für Gewerbe', mv2 && { vart: mv2.vart, pick: mv2.vfPick });
    const s3b = modal("vfSave({vf_miettyp:'umsatz',vf_umsatzTxt:'Der Mieter zahlt zusätzlich 5 % des Nettoumsatzes, abgerechnet jährlich.',vf_ust:'nein',vf_miete:'800',vf_nk:'150',vf_beginn:'" + today + "',vf_ende:'',vf_optionen:'',vf_kfrist:'',vf_ws:'staffel',vf_staffel:'01.01.2028 850\\n01.01.2029 900',vf_kaution:'2400',vf_kautKonto:'',vf_kautZweck:'Kaution Laden Zwei',vf_verzugJa:false,vf_verzug:'',vf_konk:false,vf_nutz:''})");
    const mv2b = ev("L('mv').find(m=>m.mieter=='Laden Zwei GmbH')");
    ok(/§ \d+ Umsatzmiete\nDer Mieter zahlt zusätzlich 5 % des Nettoumsatzes/.test(s3b) && /§ \d+ Staffelmiete\nDie Nettokaltmiete erhöht sich wie folgt: ab 01\.01\.2028: 850,00 €; ab 01\.01\.2029: 900,00 €\./.test(s3b) && /Umsatzsteuer wird nicht berechnet/.test(s3b) && /950,00 € monatlich/.test(s3b) && /läuft auf unbestimmte Zeit/.test(s3b) && /\[Optionen\]/.test(s3b) && /\[KautionKonto\]/.test(s3b) && !/Zahlungsverzug|Konkurrenzschutz|Salvatorische/.test(s3b) && /§ \d+ Besondere Vereinbarungen\nSchaufenster erlaubt\./.test(s3b) && s3b.indexOf('Schaufenster erlaubt.') < s3b.indexOf('Vermieter                             Mieter') && mv2b.miettyp === 'umsatz' && mv2b.ws === 'staffel' && mv2b.mietart === 'Staffelmiete' && mv2b.staffel === JSON.stringify([{ ab: '2028-01-01', miete: '850' }, { ab: '2029-01-01', miete: '900' }]), 'Umsatzmiete als Text, Staffel aus Zeilen in das vorhandene Staffel-Feld, unbefristet, offene Angaben in Klammern, Besondere Vereinbarungen vor den Unterschriften', { miettyp: mv2b.miettyp, staffel: mv2b.staffel, s: s3b.slice(0, 200) });
    ev("(m=>{['vart','vfPick','miettyp','umsatzTxt','ws','idxbasis','idxschwelle','wsText','staffel','kautKonto','kautZweck','verzugJa','verzug','ust','optionen','kfrist','konk','nutz','vfAm','bes'].forEach(k=>delete m[k]);Object.assign(m," + m1b + ")})(L('mv').find(m=>m.id=='m1'))");
    ev("D.mv=L('mv').filter(m=>m.mieter!='Laden Zwei GmbH');D.zugaenge=L('zugaenge').filter(z=>z.name!='Laden Zwei GmbH');D.doks=L('doks').filter(d=>d.ref!='vf|m1'&&!/Laden Zwei/.test(d.titel||''));D.einheiten=L('einheiten').filter(e=>e.id!='eG2');S.va={};S.vf=null");
  }
  /* ---- 43. Mietbestandteile, Umsatzsteuer, Vermieter und Dauermietrechnung (Nr. 16 Gewerbemiete, Schritt 3) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    const OBJ = 'Laden C, Marktplatz 1, 12345 Teststadt';
    ev("L('objekte').push({id:'o5',name:'" + OBJ + "',art:'Gewerbe',eig:'Gerd Gewerbe',iban:'DE02120300000000202051',vmArt:'Unternehmen',vmName:'Gewerbe Immobilien GmbH',vmAdr:'Hauptstraße 5, 12345 Teststadt',vmUstid:'DE123456789',vmMail:'vermieter@test.invalid'});L('einheiten').push({id:'e9',obj:'" + OBJ + "',einh:'L1',flaeche:'120'});L('mv').push({id:'m9',obj:'" + OBJ + "',einh:'L1',mieter:'Firma Mustermann GmbH',beginn:'2027-01-01',miete:'2000',nk:'400',vart:'gew',ust:'ja',best:[{bez:'Stellplatz',betrag:'80',ust:true},{bez:'Werbefläche',betrag:'50',ust:false}]});L('zugaenge').push({id:'z9',name:'Firma Mustermann GmbH',rolle:'Mieter',obj:'" + OBJ + "',einh:'L1',mail:'mieter@test.invalid'});Object.assign(D.firma,{strasse:'Teststraße 1',plz:'12345',ort:'Teststadt',tel:'0123 456'})");
    const s9 = ev("mvSum(L('mv').find(m=>m.id=='m9'))");
    ok(s9.rows.length === 4 && s9.netto === 2530 && s9.ust === 471.2 && s9.brutto === 3001.2 && s9.hatUst === true && s9.rows[0].bez === 'Nettokaltmiete' && s9.rows[0].ust && s9.rows[1].ust && s9.rows[2].ust && !s9.rows[3].ust && s9.rows[3].bez === 'Werbefläche', 'Mietbestandteile: Kaltmiete und Nebenkosten zuerst, weitere Zeilen frei, Umsatzsteuer je angehakter Zeile', s9);
    const s1w = ev("mvSum(L('mv').find(m=>m.id=='m1'))");
    ok(s1w.ust === 0 && !s1w.hatUst && s1w.brutto === ev("(m=>r2(fnum(m.miete)+fnum(m.nk)))(L('mv').find(m=>m.id=='m1'))") && s1w.rows[0].bez === 'Kaltmiete' && s1w.rows.length === 2, 'Wohnraum: keine Umsatzsteuer, Gesamtmiete = Kaltmiete + Nebenkosten', s1w);
    ok(/Gesamtmiete/.test(ev("mvView()")) && /Bestandteile \/ USt/.test(ev("mvView()")), 'Mietvertragsliste: Spalte Gesamtmiete und Knopf „Bestandteile / USt“', null);
    const oldS = ev("JSON.stringify({sm:S.sm||null,o:S.o||null,ot:S.ot||null})");
    ev("S.sm='2027-02';S.o=null;xsoll('Miete')");
    const so9 = ev("L('soll').find(s=>s.monat=='2027-02'&&s.name=='Firma Mustermann GmbH')");
    const so1 = ev("L('soll').find(s=>s.monat=='2027-02'&&s.name=='Max Muster')");
    const exp1 = ev("(m=>mvSum(m,vfObj(m),mmProzent(m.id)).brutto)(L('mv').find(m=>m.id=='m1'))");
    ok(so9 && so9.betrag === 3001.2 && so9.netto === 2530 && so9.ust === 471.2 && so9.ustSatz === 19 && so1 && !so1.ust && so1.betrag === exp1, 'Sollstellung Miete: Gesamtmiete aller Bestandteile mit getrennt ausgewiesener Umsatzsteuer; Wohnraum ohne Steuer', [so9, so1, exp1]);
    const skr3 = ev("/^0?3$/.test(String((D.cfg||{}).dvSkr||''))");
    const kt = ev("ustKonten().map(k=>k.nr+' '+k.bez)");
    ok(kt.length === 2 && kt[0] === (skr3 ? '8400' : '4400') + ' Mieterlöse mit Umsatzsteuer' && kt[1] === (skr3 ? '1776' : '3806') + ' Umsatzsteuer 19 %' && ev("ustKonten();L('konten').filter(k=>k.erl=='erloes'||k.erl=='ust').length") === 2, 'Eigene Konten „Mieterlöse mit Umsatzsteuer“ und „Umsatzsteuer“ je Kontenrahmen, nur einmal angelegt', kt);
    const uz = ev("ustZeilen(s=>s.obj=='" + OBJ + "')");
    ok(uz.length === 1 && uz[0].monat === '2027-02' && uz[0].netto === 2530 && uz[0].ust === 471.2 && uz[0].brutto === 3001.2 && uz[0].n === 1, 'Übersicht je Objekt: Netto, Umsatzsteuer und Gesamt je Monat aus den Sollstellungen', uz);
    const vm5 = ev("vmOf(L('objekte').find(o=>o.id=='o5'))");
    ok(vm5.art === 'firma' && vm5.name === 'Gewerbe Immobilien GmbH' && vm5.strasse === 'Hauptstraße 5' && vm5.plz === '12345' && vm5.ort === 'Teststadt' && vm5.ustid === 'DE123456789' && vm5.iban === 'DE02120300000000202051' && ev("vmMissing(L('objekte').find(o=>o.id=='o5')).length") === 0, 'Vermieter am Objekt als Unternehmen: Anschrift, USt-IdNr., Mietkonto', vm5);
    const vmE = ev("vmOf({vmArt:'eigene Verwaltung (Eigenbestand)',iban:'DE02 1203 0000 0000 2020 51'})");
    ok(vmE.art === 'vw' && vmE.name === ev("fi().name") && vmE.plz === '12345' && vmE.iban === 'DE02120300000000202051' && /eigene Verwaltung/.test(vmE.anzeige), 'Eigene Verwaltung als Vermieter (Eigenbestand): Firmendaten aus der Ersteinrichtung, Mietkonto vom Objekt', vmE);
    const vmP = ev("vmMissing({eig:'Privat Person'})");
    ok(vmP.length === 2 && /Anschrift/.test(vmP[0]) && /USt-IdNr/.test(vmP[1]), 'Privatperson ohne Anschrift und Steuernummer: Fehlendes wird benannt', vmP);
    const vmS = ev("vmSave('o5',{art:'Eigentümer (Privatperson)',name:'',adr:'Marktplatz 1, 12345 Teststadt',ustid:'',stnr:'12/345/67890',mail:''})");
    ok(vmS.art === 'privat' && vmS.name === 'Gerd Gewerbe' && vmS.stnr === '12/345/67890' && vmS.strasse === 'Marktplatz 1' && ev("vmMissing(L('objekte').find(o=>o.id=='o5')).length") === 0, 'Vermieter bearbeiten: Privatperson, Name leer = Eigentümer des Objekts, Steuernummer statt USt-IdNr.', vmS);
    ev("vmSave('o5',{art:'Unternehmen',name:'Gewerbe Immobilien GmbH',adr:'Hauptstraße 5, 12345 Teststadt',ustid:'DE123456789',stnr:'',mail:'vermieter@test.invalid'})");
    const op = ev("S.o='o5';S.ot='Stammdaten';objekt()");
    const ob = ev("S.ot='Buchhaltung';objekt()");
    ok(/Vermieter und Rechnungssteller/.test(op) && /Gewerbe Immobilien GmbH \(Unternehmen\)/.test(op) && /DMR-Jahr-Nummer/.test(op) && /Erlöse mit Umsatzsteuer/.test(ob) && /471,20 €/.test(ob) && /Mieterlöse mit Umsatzsteuer/.test(ob), 'Objektseite: Karte „Vermieter und Rechnungssteller“ (Stammdaten) und Erlöse mit Umsatzsteuer (Buchhaltung)', null);
    const mb = modal("mbView('m9')");
    ok(/Mietbestandteile/.test(mb) && /id="mb_ustMiete" checked/.test(mb) && /id="mb_ustNk" checked/.test(mb) && /value="Stellplatz"/.test(mb) && /id="mb_ust_1" >/.test(mb) && /Gesamtmiete 3\.001,20 €/.test(mb) && /Dauermietrechnung erstellen/.test(mb) && /Noch keine Dauermietrechnung/.test(mb), 'Fenster „Bestandteile / USt“: Zeilen mit Häkchen, Summen und Karte Dauermietrechnung', mb.slice(0, 300));
    const m9b = ev("mbSave('m9',{mb_miete:'2100',mb_nk:'400',mb_ustMiete:true,mb_ustNk:false,mb_bez_0:'Stellplatz',mb_betrag_0:'80',mb_ust_0:true})");
    const s9b = ev("mvSum(L('mv').find(m=>m.id=='m9'))");
    ok(m9b.miete === '2100' && m9b.ustMiete === true && m9b.ustNk === false && m9b.best.length === 1 && m9b.ust === 'ja' && s9b.netto === 2580 && s9b.ust === 414.2 && s9b.brutto === 2994.2 && !s9b.rows[1].ust, 'Speichern: Beträge, Häkchen und Zeilen übernommen; Nebenkosten jetzt ohne Umsatzsteuer', [m9b, s9b]);
    const w9 = ev("vtbWerte(L('mv').find(m=>m.id=='m9'),L('objekte').find(o=>o.id=='o5'),'gew')");
    ok(w9.Gesamtmiete === '2.994,20 € einschließlich Umsatzsteuer' && w9.Mietbestandteile === 'Nettokaltmiete 2.100,00 € zuzüglich Umsatzsteuer, Nebenkosten-Vorauszahlung 400,00 €, Stellplatz 80,00 € zuzüglich Umsatzsteuer' && /derzeit 19 %/.test(w9.USt) && w9.Warmmiete === '2.580,00 €', 'Vertragswerte: Gesamtmiete mit Umsatzsteuer, Liste der Bestandteile, Steuersatz aus den Einstellungen', w9);
    const vt9 = ev("vfText(L('mv').find(m=>m.id=='m9'),'gew',true)");
    ok(/§ \d+ Weitere Mietbestandteile\nNeben der Miete und der Vorauszahlung auf die Betriebskosten schuldet der Mieter monatlich: Stellplatz 80,00 € zuzüglich der gesetzlichen Umsatzsteuer\./.test(vt9), 'Vertragstext: eigener Paragraf für die weiteren Mietbestandteile', vt9.slice(0, 200));
    ev("xmvv('m9')");
    const vs2 = modal("vfStep(2)");
    ok(/id="vf_ustMiete" checked/.test(vs2) && /id="vf_ustNk" >/.test(vs2) && /id="vf_b_bez_0" value="Stellplatz"/.test(vs2) && /id="vf_b_ust_0" checked/.test(vs2) && /id="vf_b_bez_2"/.test(vs2), 'Vertragsablauf Schritt 2: Umsatzsteuer-Häkchen je Zeile und freie Zeilen für weitere Bestandteile', null);
    modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_ustMiete:true,vf_ustNk:true,vf_b_bez_0:'Lager',vf_b_betrag_0:'120',vf_b_ust_0:false,vf_miete:'2100',vf_nk:'400',vf_beginn:'2027-01-01',vf_ende:'',vf_optionen:'',vf_kfrist:'',vf_ws:'keine',vf_kaution:'6300',vf_kautKonto:'',vf_kautZweck:'',vf_verzugJa:true,vf_verzug:'',vf_konk:false,vf_nutz:'Lager und Büro'})");
    const m9c = ev("L('mv').find(m=>m.id=='m9')");
    ok(m9c.ustNk === true && m9c.best.length === 1 && m9c.best[0].bez === 'Lager' && m9c.best[0].ust === false && ev("mvSum(L('mv').find(m=>m.id=='m9')).brutto") === 3095 && ev("S.vf=null;mbSave('m9',{mb_ustNk:false,mb_bez_0:'Stellplatz',mb_betrag_0:'80',mb_ust_0:true,mb_ustMiete:true}).ustNk") === false, 'Vertragsablauf speichert Häkchen und Bestandteile wie das Fenster', m9c.best);
    const rid = await ev("dmrCreate('m9','2027-03-01')");
    const a9 = ev("L('ausg').find(a=>a.id=='" + rid + "')");
    const d9 = JSON.parse(a9.d);
    ok(a9.dmr === 1 && a9.art === 'Dauermietrechnung' && a9.nr === 'DMR-' + today.slice(0, 4) + '-0001' && a9.brutto === '2994.20' && a9.netto === '2580.00' && a9.ust === '414.20' && a9.ab === '2027-03-01' && a9.due === '2027-03-03' && d9.lines.length === 3 && d9.lines[0].k === 'S' && d9.lines[1].k === 'E' && d9.lines[2].text === 'Stellplatz' && d9.s.name === 'Gewerbe Immobilien GmbH' && d9.s.kontakt === ev("fi().name") && d9.s.tel === '0123 456' && d9.b.name === 'Firma Mustermann GmbH' && d9.b.mail === 'mieter@test.invalid' && d9.b.plz === '12345' && d9.b.ort === 'Teststadt', 'Dauermietrechnung: Nummernkreis DMR-Jahr-0001, Rechnungssteller Vermieter mit Verwaltung als Kontakt, Mieter mit Portal-E-Mail, drei Positionen, erste Fälligkeit 3. Werktag', a9);
    const px = ev("xrPruef(L('ausg').find(a=>a.id=='" + rid + "').xml)");
    const pc = ev("(a=>xrPruef(hrCii(hrInv(a))))(L('ausg').find(a=>a.id=='" + rid + "'))");
    ok(px.ok === true && px.syntax === 'UBL' && pc.ok === true && /CII/i.test(pc.syntax) && (a9.xml.match(/<cac:InvoiceLine>/g) || []).length === 3 && (a9.xml.match(/<cac:TaxSubtotal>/g) || []).length === 2 && /§ 4 Nr\. 12 UStG/.test(a9.xml) && /<cbc:InvoiceTypeCode>380</.test(a9.xml) && /<cbc:PayableAmount currencyID="EUR">2994\.20</.test(a9.xml) && /<cbc:StartDate>2027-03-01</.test(a9.xml) && !/<cbc:EndDate>/.test(a9.xml) && /DE123456789/.test(a9.xml), 'E-Rechnung als XRechnung (UBL) und CII besteht die Regelprüfung: drei Positionen, zwei Steuerkategorien (19 % und steuerfrei § 4 Nr. 12), Zeitraum ab Gültigkeit', [px.fehler, pc.fehler]);
    const h9 = ev("hrHtml(L('ausg').find(a=>a.id=='" + rid + "'))");
    ok(/Dauermietrechnung DMR-/.test(h9) && /Gültig ab <b>01\.03\.2027<\/b> bis auf Weiteres/.test(h9) && /Stellplatz/.test(h9) && /steuerfrei, § 4 Nr\. 12 UStG/.test(h9) && /2\.994,20 €/.test(h9) && h9.includes('vertreten durch ' + ev("fi().name")) && /dritten Werktag/.test(h9) && /gültig ab 01\.03\.2027/.test(h9), 'Lesbare Fassung: Vermieter vertreten durch die Verwaltung, Gültigkeit, Positionen, Fälligkeit je Monat', null);
    const pdf9 = ev('(()=>{const u=hrZugferdBytes(L("ausg").find(x=>x.id=="' + rid + '"));let s="";for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return {n:u.length,kopf:s.slice(0,5),fx:s.includes("factur-x.xml")}})()');
    const pdf9x = ev('(()=>{const u=dmrPdfBytes(L("ausg").find(x=>x.id=="' + rid + '"),false);let s="";for(let i=0;i<u.length;i++)s+=String.fromCharCode(u[i]);return {n:u.length,kopf:s.slice(0,5),fx:s.includes("factur-x.xml")}})()');
    ok(pdf9.n > 2000 && pdf9.kopf === '%PDF-' && pdf9.fx === true && pdf9x.kopf === '%PDF-' && pdf9x.fx === false, 'PDF der Dauermietrechnung: als ZUGFeRD mit eingebettetem Factur-X-XML oder als lesbare Fassung ohne', [pdf9, pdf9x]);
    const nN = ev("(D.notif||[]).length");
    ev("L('mv').push({id:'m10',obj:'" + OBJ + "',einh:'L2',mieter:'Zweite Firma KG',beginn:'2027-01-01',miete:'900',nk:'100',vart:'gew',ust:'ja'});dmrPruefen()");
    ok(ev("L('tickets').some(t=>t.auto=='dmr|fehlt|m10'&&/Dauermietrechnung erstellen: Zweite Firma KG/.test(t.titel))") && !ev("L('tickets').some(t=>t.auto&&t.auto.startsWith('dmr|neu|m9'))") && !ev("L('tickets').some(t=>t.auto=='dmr|fehlt|m9')") && ev("(D.notif||[]).length") === nN + 1 && /Dauermietrechnung fehlt: Zweite Firma KG/.test(ev("(D.notif||[]).slice(-1)[0].text")), 'Erinnerung: Umsatzsteuer-Mietvertrag ohne Dauermietrechnung erzeugt Vorgang und Glocke; der Vertrag mit passender Rechnung nicht', null);
    ev("dmrAltSave('m10',{nr:'DR-2025-17',datum:'2025-01-02'});D.ak['dmr|fehlt|m10']=0;D.tickets=L('tickets').filter(t=>t.auto!='dmr|fehlt|m10');dmrPruefen()");
    ok(!ev("L('tickets').some(t=>t.auto=='dmr|fehlt|m10')") && /DR-2025-17/.test(modal("mbView('m10')")), 'Vorhandene Dauerrechnung von vor 2027 vermerkt: keine Erinnerung mehr, Vermerk im Fenster', null);
    ev("L('mv').find(m=>m.id=='m9').miete='2200';dmrPruefen();dmrPruefen()");
    ok(ev("L('tickets').filter(t=>t.auto&&t.auto.startsWith('dmr|neu|m9|')).length") === 1 && /Gesamtmiete jetzt 3\.113,20 €/.test(ev("L('tickets').find(t=>t.auto&&t.auto.startsWith('dmr|neu|m9|')).titel")) && /weicht von der gültigen Dauermietrechnung/.test(modal("mbView('m9')")), 'Miete geändert: genau ein Vorgang „Neue Dauermietrechnung“ mit neuer Gesamtmiete, Hinweis im Fenster', null);
    const sid = await ev("dmrEnde('" + rid + "','2027-06-30','Insolvenz des Mieters')");
    const a9b = ev("L('ausg').find(a=>a.id=='" + rid + "')"), k9 = ev("L('ausg').find(a=>a.id=='" + sid + "')");
    const pk = ev("xrPruef(L('ausg').find(a=>a.id=='" + sid + "').xml)");
    ok(a9b.storno === sid && a9b.zum === '2027-06-30' && a9b.stornoGrund === 'Insolvenz des Mieters' && k9.art === 'Korrektur' && k9.dmr === 1 && k9.nr === 'DMR-' + today.slice(0, 4) + '-0002' && k9.brutto === '-2994.20' && k9.zu === rid && /<cbc:InvoiceTypeCode>384</.test(k9.xml) && new RegExp('<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>' + a9b.nr + '<').test(k9.xml) && /<cbc:InvoicedQuantity unitCode="MON">-1</.test(k9.xml) && pk.ok === true && ev("dmrStatus(L('ausg').find(a=>a.id=='" + rid + "')).t") === 'storniert zum 30.06.2027 (gilt bis dahin)' && /Korrekturrechnung zu DMR-\d{4}-0001, beendet zum 30\.06\.2027/.test(ev("dmrStatus(L('ausg').find(a=>a.id=='" + sid + "')).t")) && ev("dmrAktiv(L('mv').find(m=>m.id=='m9')).length") === 1, 'Beenden zum Stichtag: Korrekturrechnung mit eigener Nummer und Bezug, Original bleibt als „storniert zum“ erhalten und gilt bis zum Stichtag', [a9b.storno, k9 && k9.nr, pk.fehler]);
    const h9k = ev("hrHtml(L('ausg').find(a=>a.id=='" + sid + "'))");
    ok(/Korrekturrechnung DMR-/.test(h9k) && /beendet zum <b>30\.06\.2027<\/b>/.test(h9k) && /Insolvenz des Mieters/.test(ev("hrText(L('ausg').find(a=>a.id=='" + sid + "'))")), 'Korrekturrechnung lesbar: Bezug, Stichtag und Grund', null);
    ok(!/DMR-/.test(ev("hrView()")) && !/DMR-/.test(ev("opView()")) && ev("opMatch();L('bank').filter(b=>b.ar&&L('ausg').some(a=>a.id==b.ar&&a.dmr)).length") === 0, 'Dauermietrechnungen erscheinen nicht bei Honorarrechnungen, offenen Posten und Bankabgleich der Verwaltung (Mieten laufen über die Sollstellungen)', null);
    ev("dmrMail('" + rid + "')");
    const mq1 = ev("JSON.stringify({to:S.mq.msgs[0].to,att:S.mq.msgs[0].att.map(a=>a.name),body:S.mq.msgs[0].body.slice(-120)})");
    ev("cfgSet('erf','zf');dmrMail('" + rid + "')");
    const mq2 = ev("JSON.stringify({att:S.mq.msgs[0].att.map(a=>a.name),body:S.mq.msgs[0].body.slice(-120)})");
    ev("cfgSet('erf','xr');S.mq=null");
    ok(/"to":"mieter@test.invalid"/.test(mq1) && /Dauermietrechnung-DMR-\d{4}-0001\.xml","Dauermietrechnung-DMR-\d{4}-0001\.pdf"/.test(mq1) && /XRechnung \(XML-Datei\) und eine lesbare PDF-Fassung/.test(mq1) && /\["Dauermietrechnung-DMR-\d{4}-0001\.pdf"\]/.test(mq2) && /ZUGFeRD-PDF/.test(mq2), 'Versand an die Portal-E-Mail des Mieters: Anhänge je nach eingestelltem Format (XRechnung + lesbares PDF oder nur ZUGFeRD-PDF)', [mq1, mq2]);
    ev("einrSave(Object.assign({},D.firma,{erf:'zf'}))");
    const ec = ev("erfCard()");
    ok(ev("cfg().erf") === 'zf' && ev("erfWahl()") === 'zf' && /selected>ZUGFeRD/.test(ec) && /Umsatzsteuersatz/.test(ec) && /E-Rechnungen und Umsatzsteuer/.test(ev("S.set=true;settings()")) && /id="ei_erf"/.test(modal("einrStart()")) && ev("D.firma.strasse") === 'Teststraße 1', 'E-Rechnungsformat: in der Ersteinrichtung gewählt, in den Einstellungen änderbar, Firmendaten bleiben', null);
    ev("cfgSet('erf','xr');S.set=false");
    const uv = ev("ustView()");
    ok(/Laden C/.test(uv) && /Firma Mustermann GmbH/.test(uv) && /433,20 €/.test(uv) && !/USt 19%/.test(uv), 'USt-Übersicht rechnet je Mietvertrag mit den Bestandteilen und dem eingestellten Satz', null);
    ev("D.objekte=L('objekte').filter(o=>o.id!='o5');D.einheiten=L('einheiten').filter(e=>e.id!='e9');D.mv=L('mv').filter(m=>m.id!='m9'&&m.id!='m10');D.zugaenge=L('zugaenge').filter(z=>z.id!='z9');D.soll=L('soll').filter(s=>s.monat!='2027-02');D.ausg=L('ausg').filter(a=>!a.dmr);D.tickets=L('tickets').filter(t=>!(t.auto&&t.auto.startsWith('dmr|')));D.notif=(D.notif||[]).filter(n=>!/Dauermietrechnung/.test(n.text));Object.keys(D.ak||{}).forEach(k=>{if(k.startsWith('dmr|'))delete D.ak[k]});D.dmrSeq={};const _o=" + oldS + ";S.sm=_o.sm;S.o=_o.o;S.ot=_o.ot;S.vf=null");
  }
  /* ---- 44. Indexanpassung mit Schreiben, Buchung und Versand (Nr. 16 Gewerbemiete, Schritt 4) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    const OBJ = 'Büro D, Bahnhofstraße 2, 12345 Teststadt';
    const vpiAlt = ev("JSON.stringify(D.vpi||null)");
    ev("L('objekte').push({id:'o6',name:'" + OBJ + "',art:'Gewerbe',eig:'Gerd Gewerbe',iban:'DE02120300000000202051',vmArt:'Unternehmen',vmName:'Gewerbe Immobilien GmbH',vmAdr:'Hauptstraße 5, 12345 Teststadt',vmUstid:'DE123456789'});L('einheiten').push({id:'e10',obj:'" + OBJ + "',einh:'B1',flaeche:'200'},{id:'e11',obj:'" + OBJ + "',einh:'B2',flaeche:'300'});L('mv').push({id:'m11',obj:'" + OBJ + "',einh:'B1',mieter:'Index GmbH',beginn:'2026-01-01',miete:'1000',nk:'200',vart:'gew',ust:'ja',ws:'index',mietart:'Indexmiete',idxbasis:'118,5',idxschwelle:'5'},{id:'m12',obj:'Haus A',einh:'W3',mieter:'Wohn Index',beginn:'2026-06-01',miete:'500',nk:'100',mietart:'Indexmiete',idxbasis:'118,5'},{id:'m13',obj:'" + OBJ + "',einh:'B2',mieter:'Papier AG',beginn:'2025-01-01',miete:'2000',nk:'0',vart:'gew',ust:'ja',ws:'index',mietart:'Indexmiete',idxbasis:'118,5',idxschwelle:'2',idxform:'schrift'});L('zugaenge').push({id:'z11',name:'Index GmbH',rolle:'Mieter',obj:'" + OBJ + "',einh:'B1',mail:'index@test.invalid'});D.vpi={'2026-11':125.3}");
    const abG = ev("addM(m1st(td()),1)"), abW = ev("addM(m1st(td()),2)");
    const c11 = ev("idxaCalc(L('mv').find(m=>m.id=='m11'))"), c12 = ev("idxaCalc(L('mv').find(m=>m.id=='m12'))");
    ok(c11.gew && c11.ym === '2026-11' && c11.vNeu === 125.3 && c11.vAlt === 118.5 && c11.p === 5.74 && c11.neu === 1057.38 && c11.diff === 57.38 && c11.faellig === true && c11.ab === abG && c11.form === 'text' && c11.ust === true, 'Gewerbe: Änderung seit Basis, neue Kaltmiete nach Rechenweg, Schwelle erreicht, Stichtag Erster des Folgemonats', c11);
    ok(!c12.gew && c12.jahrSperre === true && c12.faellig === false && c12.ab === abW && c12.neu === 528.69, 'Wohnraum (§ 557b): Jahresfrist noch nicht um, Stichtag übernächster Monat', c12);
    const nN = ev("(D.notif||[]).length");
    ev("idxaPruefen()");
    ok(ev("L('tickets').some(t=>t.auto=='idxa|m11|2026-11'&&/neue Kaltmiete 1\\.057,38 €/.test(t.titel))") && ev("L('tickets').some(t=>t.auto=='idxa|m13|2026-11')") && !ev("L('tickets').some(t=>t.auto=='idxa|m12|2026-11')") && ev("(D.notif||[]).length") === nN + 2, 'Erinnerung: Vorgang und Glocke für Gewerbeverträge über der Schwelle, nicht für Wohnraum in der Jahresfrist', null);
    const nD = ev("L('doks').length");
    const p11 = ev("idxaSave('m11',{neu:'',ab:'',form:''})");
    const d11 = ev("dkG(L('mv').find(m=>m.id=='m11').idxPlan.dok)");
    ok(p11 && p11.neu === '1057.38' && p11.ab === abG && p11.form === 'text' && !p11.versand && d11 && d11.art === 'Mieterhöhung' && d11.quelle === 'Indexanpassung' && d11.ref === 'idxa|m11|' + abG && d11.st === 'entwurf' && /Wertsicherungsklausel/.test(d11.text) && /von 118,5 \(Stand bei Vertragsbeginn bzw\. letzter Anpassung\) auf 125,3 \(November 2026\) verändert, das sind 5,74 %/.test(d11.text) && /von 1\.000,00 € auf 1\.057,38 € je Monat \(Erhöhung um 57,38 €\)/.test(d11.text) && d11.text.includes('ab dem ' + ev("dD('" + abG + "')")) && /zuzüglich der gesetzlichen Umsatzsteuer von derzeit 19 %/.test(d11.text) && /Rechenweg: 1\.000,00 € × 125,3 ÷ 118,5 = 1\.057,38 €/.test(d11.text) && ev("L('doks').length") === nD + 1 && ev("L('tickets').some(t=>t.auto=='idxa|send|m11|" + abG + "')") && /^Schreiben versenden: Indexanpassung Index GmbH/.test(ev("(D.notif||[]).slice(-1)[0].text")), 'Vormerken: Schreiben mit Rechenweg und Umsatzsteuer-Hinweis in der Akte, Versand-Erinnerung über Vorgang und Glocke', [p11, d11 && d11.text]);
    const abM = abG.slice(0, 7);
    ok(ev("mvSum(L('mv').find(m=>m.id=='m11'),null,0,'" + abM + "').rows[0].betrag") === 1000, 'Sollstellung nutzt die neue Miete erst, wenn das Schreiben versendet ist', null);
    const sent = await ev("idxaSend('m11','mail')");
    const mq = ev("JSON.stringify({to:S.mq.msgs[0].to,subj:S.mq.msgs[0].subj,att:S.mq.msgs[0].att.map(a=>a.name),n:S.mq.msgs[0].att.length?S.mq.msgs[0].att[0].b64.length:0})");
    ev("S.mq.msgs[0].onsent({to:['index@test.invalid']},'send');S.mq=null");
    const v11 = ev("L('mv').find(m=>m.id=='m11').idxPlan.versand");
    ok(sent === true && /"to":"index@test.invalid"/.test(mq) && /Mietanpassung nach der Wertsicherungsklausel/.test(mq) && /\.pdf"\]/.test(mq) && /"n":[1-9]\d{3,}/.test(mq) && v11 && v11.weg === 'E-Mail' && v11.am === today && v11.an === 'index@test.invalid' && ev("dkG(L('mv').find(m=>m.id=='m11').idxPlan.dok).versand.length") === 1, 'Textform: Versand per E-Mail an die Portal-Adresse des Mieters mit PDF, Versand am Vertrag und am Schreiben vermerkt', [mq, v11]);
    ok(ev("mvSum(L('mv').find(m=>m.id=='m11'),null,0,'" + abM + "').rows[0].betrag") === 1057.38 && ev("mvSum(L('mv').find(m=>m.id=='m11'),null,0,'" + today.slice(0, 7) + "').rows[0].betrag") === 1000, 'Sollstellung: ab dem Stichtag die neue Miete, davor die alte', null);
    ok(ev("idxaRun()") === 0 && ev("L('mv').find(m=>m.id=='m11').miete") === '1000', 'Vor dem Stichtag wird nichts gebucht', null);
    ev("L('mv').find(m=>m.id=='m11').idxPlan.ab='" + today + "';idxaRun()");
    const m11 = ev("L('mv').find(m=>m.id=='m11')");
    ok(m11.miete === '1057.38' && m11.idxbasis === '125.3' && m11.idxbasisYm === '2026-11' && m11.idxdat === today && m11.letzt === today && m11.mietH.length === 1 && m11.mietH[0].alt === '1000.00' && m11.mietH[0].neu === '1057.38' && m11.idxPlan.gebucht === today && /^Neue Miete gebucht: Index GmbH/.test(ev("(D.notif||[]).slice(-1)[0].text")) && ev("idxaCalc(L('mv').find(m=>m.id=='m11')).p") === 0 && ev("idxaCalc(L('mv').find(m=>m.id=='m11')).faellig") === false, 'Am Stichtag bucht die Software die neue Kaltmiete, Basisindex und Datum wandern mit, Historie und Glocke', m11);
    const p11b = ev("idxaSave('m11',{neu:'1100',ab:'2027-06-01',form:'text'})");
    ok(p11b && p11b.neu === '1100.00' && p11b.ab === '2027-06-01' && !p11b.gebucht && !p11b.versand && ev("L('mv').find(m=>m.id=='m11').mietH.length") === 1, 'Nach der Buchung ist eine weitere Anpassung möglich (neuer Plan, Historie bleibt)', p11b);
    const p12 = ev("idxaSave('m12',{neu:'',ab:'',form:''})");
    const d12 = ev("dkG(L('mv').find(m=>m.id=='m12').idxPlan.dok)");
    ok(p12 && p12.ab === abW && p12.neu === '528.69' && /§ 557b BGB/.test(d12.text) && /Rechenweg: 500,00 € × 125,3 ÷ 118,5 = 528,69 €/.test(d12.text) && ev("idxaStop('m12')") === true && ev("L('mv').find(m=>m.id=='m12').idxPlan") === null && /\(ausgesetzt\)$/.test(ev("dkG('" + d12.id + "').titel")), 'Wohnraum: Schreiben nach § 557b mit Rechenweg; Aussetzen vor der Buchung nimmt den Plan zurück, das Schreiben bleibt markiert', [p12, d12 && d12.titel]);
    const p13 = ev("idxaSave('m13',{neu:'',ab:'',form:'schrift'})");
    const b1 = await ev("idxaSend('m13','mail')");
    const b2 = await ev("idxaSend('m13','post',{datum:'2026-12-28',ohnePdf:true})");
    const v13 = ev("L('mv').find(m=>m.id=='m13').idxPlan.versand");
    ok(p13 && p13.form === 'schrift' && ev("(D.notif||[]).some(n=>/^Schriftform nötig: Indexanpassung Papier AG/.test(n.text))") && b1 === false && ev("S.mq") == null && b2 === true && v13 && v13.weg === 'Post (Schriftform)' && v13.am === '2026-12-28', 'Schriftform: keine E-Mail und kein Portal, nur Drucken und Versand per Post vermerken', [p13, v13]);
    const ik = ev("idxCalc()"), ih = ev("mhView()"), ia = modal("idxaStart('m13')"), ib = modal("idxaStart('m11')");
    ok(/Indexmietverträge/.test(ik) && /Index GmbH/.test(ik) && /Papier AG/.test(ik) && /Index anpassen/.test(ik) && /Index anpassen/.test(ih) && /Vorgemerkte Anpassung/.test(ia) && /versendet am 28\.12\.2026 \(Post \(Schriftform\)\)/.test(ia) && /Drucken und als versendet vermerken/.test(ia) && /id="ixa_neu"/.test(ia) && /Per E-Mail an index@test.invalid/.test(ib) && /Bisherige Anpassungen: .*1\.000,00 € → 1\.057,38 €/.test(ib), 'Ansichten: Tabelle der Indexmietverträge, Knopf in der Mieterhöhung, Fenster mit Plan, Versandknöpfen und Historie', null);
    ev("xmvv('m13')");
    const vs2 = modal("vfStep(2)");
    modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_ustMiete:true,vf_ustNk:true,vf_miete:'2000',vf_nk:'0',vf_beginn:'2025-01-01',vf_ende:'',vf_optionen:'',vf_kfrist:'',vf_ws:'index',vf_idxbasis:'118,5',vf_idxschwelle:'2',vf_idxform:'text',vf_kaution:'',vf_kautKonto:'',vf_kautZweck:'',vf_verzugJa:true,vf_verzug:'',vf_konk:false,vf_nutz:'Büro'})");
    ok(/id="vf_idxform"/.test(vs2) && ev("S.vf=null;L('mv').find(m=>m.id=='m13').idxform") === 'text' && ev("L('mv').find(m=>m.id=='m13').idxschwelle") === '2', 'Vertragsablauf Schritt 2 fragt die Form der Anpassungsmitteilung ab und speichert sie', null);
    ok(typeof ev("vpiRun()") === 'number' && ev("L('mv').find(m=>m.id=='m13').idxakt") === '125.3' && ev("L('mv').find(m=>m.id=='m13').idxym") === '2026-11', 'Index-Automatik übernimmt den aktuellen Index in alle Indexmietverträge', null);
    ev("D.objekte=L('objekte').filter(o=>o.id!='o6');D.einheiten=L('einheiten').filter(e=>e.id!='e10'&&e.id!='e11');D.mv=L('mv').filter(m=>!['m11','m12','m13'].includes(m.id));D.zugaenge=L('zugaenge').filter(z=>z.id!='z11');D.doks=L('doks').filter(d=>d.quelle!='Indexanpassung');D.tickets=L('tickets').filter(t=>!(t.auto&&t.auto.startsWith('idxa|')));D.notif=(D.notif||[]).filter(n=>!/Index/.test(n.text));Object.keys(D.ak||{}).forEach(k=>{if(k.startsWith('idxa|'))delete D.ak[k]});D.vpi=" + vpiAlt + "||{};S.mq=null;S.vf=null");
  }
  /* ---- 45. Vertragsfristen Gewerbe: Kündigungsfrist, Optionsfristen, Erinnerungen (Nr. 16 Gewerbemiete, Schritt 5) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    const OBJ = 'Halle E, Industriestraße 9, 12345 Teststadt';
    const ende = ev("lastD(addM(td(),10).slice(0,7))"), optBis = ev("addM(td(),5)"), kuendBis = ev("lastD(addM(m1st('" + ende + "'),-6).slice(0,7))");
    ev("L('objekte').push({id:'o7',name:'" + OBJ + "',art:'Gewerbe',eig:'Gerd Gewerbe',sb:'Sabine Sach'});L('einheiten').push({id:'e12',obj:'" + OBJ + "',einh:'G1',flaeche:'900'});L('mv').push({id:'m14',obj:'" + OBJ + "',einh:'G1',mieter:'Frist GmbH',beginn:'2022-01-01',ende:'" + ende + "',miete:'5000',nk:'800',vart:'gew',ust:'ja',kfMon:'6',kfTermin:'quartal',optFristen:[{bis:'" + optBis + "',text:'1. Option 5 Jahre'}]},{id:'m15',obj:'" + OBJ + "',einh:'G2',mieter:'Unbefristet KG',beginn:'2020-01-01',miete:'1000',nk:'100',vart:'gew',ust:'nein',kfMon:'3',kfTermin:'monat'})");
    const T = ev("vfrTermine(L('mv').find(m=>m.id=='m14'))");
    ok(T.length === 3 && T.map(t => t.art).sort().join('|') === 'Laufzeitende|Letzter Kündigungstermin|Optionsausübung' && T.find(t => t.key === 'ende').datum === ende && T.find(t => t.key === 'kuend').datum === kuendBis && /Kündigungsfrist 6 Monate zum Quartalsende/.test(T.find(t => t.key === 'kuend').text) && T.find(t => t.key === 'opt0').datum === optBis && ev("vfrKfText(L('mv').find(m=>m.id=='m14'))") === '6 Monate zum Quartalsende' && ev("vfrOptText(L('mv').find(m=>m.id=='m14'))") === '1. Option 5 Jahre – Ausübung bis ' + ev("dD('" + optBis + "')"), 'Fristen aus dem Vertrag: Laufzeitende, letzter Kündigungstermin (Laufzeitende minus Frist, Monatsende) und Optionsausübung; Texte für den Vertrag', T);
    ok(ev("vfrNext({kfMon:'3',kfTermin:'monat'})") === ev("lastD(addM(td(),3).slice(0,7))") && ev("vfrNext({kfMon:'3',kfTermin:'jahr'})") === ev("addM(td(),3).slice(0,4)+'-12-31'") && /-(03|06|09|12)-(30|31)$/.test(ev("vfrNext({kfMon:'3',kfTermin:'quartal'})")) && ev("vfrNext({kfMon:'3',kfTermin:'quartal'})") >= ev("addM(td(),3)") && ev("vfrNext({kfMon:'',kfTermin:'monat'})") === '' && ev("vfrKuendBis({ende:'2031-12-31',kfMon:'6',kfTermin:'frei'})") === '', 'Unbefristet: frühestes Mietende bei Kündigung heute zum Monats-, Quartals- oder Jahresende; ohne Monate oder bei freiem Termin nichts', null);
    const w14 = ev("vtbWerte(L('mv').find(m=>m.id=='m14'),L('objekte').find(o=>o.id=='o7'),'gew')");
    ok(w14.Kuendigungsfrist === '6 Monate zum Quartalsende' && /^1\. Option 5 Jahre – Ausübung bis /.test(w14.Optionen), 'Vertragswerte nutzen die strukturierten Angaben, wenn kein eigener Text eingetragen ist', [w14.Kuendigungsfrist, w14.Optionen]);
    const nN = ev("(D.notif||[]).length");
    ev("vfrPruefen()");
    const tk = ev("L('tickets').filter(t=>t.auto&&t.auto.startsWith('vfr|m14|')).map(t=>t.auto.split('|').slice(2).join('|')+' :: '+t.titel)");
    ok(tk.length === 3 && tk.some(x => x.startsWith('ende|' + ende + '|12 :: Gewerbemietvertrag: Laufzeitende ' + ev("dD('" + ende + "')") + ' (in 10 Monaten) – Frist GmbH, ' + OBJ + ' G1')) && tk.some(x => x.startsWith('kuend|' + kuendBis + '|6 ::')) && tk.some(x => x.startsWith('opt0|' + optBis + '|6 ::') && /1\. Option 5 Jahre/.test(x)) && ev("(D.notif||[]).length") === nN + 3 && ev("(D.notif||[]).slice(-3).every(n=>n.an=='Sabine Sach'&&n.go=='Fristen')") && ev("vfrPruefen()") === 0 && !ev("L('tickets').some(t=>t.auto&&t.auto.startsWith('vfr|m15|'))"), 'Erinnerungen: je Frist die erreichte Stufe (12 Monate fürs Laufzeitende, 6 für Kündigungstermin und Option) einmal als Vorgang und Glocke an die Sachbearbeitung; unbefristet ohne', tk);
    const fr = ev("frL().filter(x=>x.art=='Gewerbemietvertrag')");
    ok(fr.length === 3 && fr.find(x => /^Laufzeitende – Frist GmbH G1$/.test(x.was)).k === kuendBis && fr.some(x => /^Letzter Kündigungstermin – Frist GmbH G1 \(Kündigungsfrist 6 Monate zum Quartalsende\)$/.test(x.was)) && fr.some(x => /^Optionsausübung – Frist GmbH G1 \(1\. Option 5 Jahre\)$/.test(x.was)) && fr.every(x => x.obj === OBJ), 'Fristenliste (Verträge & Versicherungen) führt die Vertragsfristen mit „Kündigen bis“', fr);
    const fv = ev("XV.FrV()");
    ok(/Vertragsfristen Gewerbe/.test(fv) && /Frist GmbH/.test(fv) && /Unbefristet KG/.test(fv) && /bei Kündigung heute frühestens zum/.test(fv) && /Erinnerung 12 und 6 Monate/.test(fv) && /Vertragsfristen/.test(modal("mbView('m14')")) && /Erinnerung/.test(ev("gewCard()")) && ev("cfg().gewErinner") === '12, 6' && /Gewerbemiete/.test(ev("S.set=true;settings()")), 'Ansichten: Karte „Vertragsfristen Gewerbe“ in Fristen, Karte im Fenster Bestandteile, Einstellung der Erinnerungsmonate', null);
    ev("S.set=false;xmvv('m14')");
    const vs2 = modal("vfStep(2)");
    modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_ustMiete:true,vf_ustNk:true,vf_miete:'5000',vf_nk:'800',vf_beginn:'2022-01-01',vf_ende:'" + ende + "',vf_kfMon:'9',vf_kfTermin:'jahr',vf_kfrist:'',vf_optionen:'',vf_opt_bis_0:'2030-06-30',vf_opt_text_0:'Option A',vf_opt_bis_1:'',vf_opt_text_1:'',vf_ws:'keine',vf_kaution:'',vf_kautKonto:'',vf_kautZweck:'',vf_verzugJa:true,vf_verzug:'',vf_konk:false,vf_nutz:'Lager'})");
    const m14 = ev("S.vf=null;L('mv').find(m=>m.id=='m14')");
    ok(/id="vf_kfMon" type="number"[^>]*value="6"/.test(vs2) && /id="vf_kfTermin"/.test(vs2) && /value="quartal" selected/.test(vs2) && /id="vf_opt_bis_0" value="/.test(vs2) && /id="vf_opt_text_0" value="1\. Option 5 Jahre"/.test(vs2) && /id="vf_opt_bis_2"/.test(vs2) && m14.kfMon === '9' && m14.kfTermin === 'jahr' && m14.kfrist === '9 Monate zum Jahresende' && m14.optFristen.length === 1 && m14.optFristen[0].bis === '2030-06-30' && m14.optionen === 'Option A – Ausübung bis 30.06.2030' && ev("vfrKuendBis(L('mv').find(m=>m.id=='m14'))") === ev("lastD(addM(m1st('" + ende + "'),-9).slice(0,7))"), 'Vertragsablauf Schritt 2: Monate, Termin und Optionszeilen; Texte werden daraus gebildet, wenn leer', [m14.kfrist, m14.optionen, m14.optFristen]);
    modal("xmvv('m14');vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_miete:'5000',vf_nk:'800',vf_beginn:'2022-01-01',vf_ende:'" + ende + "',vf_kfMon:'9',vf_kfTermin:'jahr',vf_kfrist:'neun Monate zum Jahresende, Schriftform',vf_optionen:'zwei Optionen zu je fünf Jahren',vf_opt_bis_0:'2030-06-30',vf_opt_text_0:'Option A',vf_ws:'keine',vf_kaution:'',vf_verzugJa:true,vf_nutz:'Lager'})");
    ok(ev("S.vf=null;L('mv').find(m=>m.id=='m14').kfrist") === 'neun Monate zum Jahresende, Schriftform' && ev("L('mv').find(m=>m.id=='m14').optionen") === 'zwei Optionen zu je fünf Jahren', 'Eigener Text für Kündigungsfrist und Optionen hat Vorrang', null);
    ev("D.objekte=L('objekte').filter(o=>o.id!='o7');D.einheiten=L('einheiten').filter(e=>e.id!='e12');D.mv=L('mv').filter(m=>m.id!='m14'&&m.id!='m15');D.tickets=L('tickets').filter(t=>!(t.auto&&t.auto.startsWith('vfr|')));D.notif=(D.notif||[]).filter(n=>n.go!='Fristen'||!/Gewerbemietvertrag/.test(n.text));Object.keys(D.ak||{}).forEach(k=>{if(k.startsWith('vfr|'))delete D.ak[k]});D.zugaenge=L('zugaenge').filter(z=>z.name!='Frist GmbH');D.doks=L('doks').filter(d=>!/Frist GmbH/.test(d.titel||''));S.vf=null");
  }
  /* ---- 46. Kaution: Barkaution am Kontoauszug, Bankbürgschaft mit Urkunde (Nr. 16 Gewerbemiete, Schritt 6) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML})()');
    const OBJ = 'Laden F, Marktstraße 3, 12345 Teststadt', beg = ev("ad(td(),-40)");
    ev("L('objekte').push({id:'o8',name:'" + OBJ + "',art:'Gewerbe',eig:'Gerd Gewerbe',sb:'Sabine Sach',iban:'DE02120300000000202051'});L('einheiten').push({id:'e13',obj:'" + OBJ + "',einh:'L1'},{id:'e14',obj:'" + OBJ + "',einh:'L2'});L('mv').push({id:'m16',obj:'" + OBJ + "',einh:'L1',mieter:'Kautions GmbH',beginn:'" + beg + "',miete:'800',nk:'150',kaution:'3000',vart:'gew',ust:'ja',kautZweck:'Kaution Laden F L1'},{id:'m17',obj:'" + OBJ + "',einh:'L2',mieter:'Bürg AG',beginn:'" + beg + "',miete:'2000',nk:'300',kaution:'6000',vart:'gew',ust:'ja',kautArt:'buerg'});L('uebergaben').push({id:'u1',obj:'" + OBJ + "',einh:'L1',mieter:'Kautions GmbH',typ:'Einzug',datum:'" + beg + "'});L('bank').push({id:'k1',obj:'" + OBJ + "',datum:'" + ev("ad(td(),-12)") + "',betrag:1500,name:'Kautions GmbH',vz:'Kaution Laden F L1 1. Rate',iban:'DE02100100100006820101'},{id:'k3',obj:'" + OBJ + "',datum:'" + ev("ad(td(),-9)") + "',betrag:800,name:'Kautions GmbH',vz:'Miete L1 " + ev("td().slice(0,7)") + "',iban:'DE02100100100006820101'})");
    const s0 = ev("kautStatus(L('mv').find(m=>m.id=='m16'))");
    const nN = ev("(D.notif||[]).length");
    const n1 = ev("kautMatch()");
    const m16a = ev("L('mv').find(m=>m.id=='m16')"), k1 = ev("L('bank').find(b=>b.id=='k1')"), k3 = ev("L('bank').find(b=>b.id=='k3')");
    ok(s0.k === 'offen' && /noch nicht eingegangen \(Mietbeginn /.test(s0.t) && n1 === 1 && m16a.kautEing.length === 1 && m16a.kautEing[0].betrag === 1500 && m16a.kautEing[0].b === 'k1' && !m16a.kautVoll && k1.kaut === 'm16' && k1.ign === 1 && ev("bRest(L('bank').find(b=>b.id=='k1'))") === 0 && !k3.kaut && !k3.ign && ev("kautStatus(L('mv').find(m=>m.id=='m16'))").t === '1.500,00 € von 3.000,00 € eingegangen, 1.500,00 € offen' && /^Teilzahlung Kaution: Kautions GmbH/.test(ev("(D.notif||[]).slice(-1)[0].text")) && ev("(D.notif||[]).length") === nN + 1, 'Barkaution: Teilzahlung mit Verwendungszweck „Kaution“ wird erkannt und dem Vertrag zugeordnet, die Mietzahlung nicht; Eingang für die Mietzuordnung gesperrt', [s0, m16a.kautEing, k1, k3]);
    ev("L('bank').push({id:'k2',obj:'" + OBJ + "',datum:'" + ev("ad(td(),-5)") + "',betrag:1500,name:'KAUTIONS GMBH',vz:'Mietsicherheit Rest',iban:'DE02100100100006820101'});xmatch()");
    const m16b = ev("L('mv').find(m=>m.id=='m16')");
    ok(m16b.kautEing.length === 2 && m16b.kautVoll === ev("ad(td(),-5)") && m16b.kdat === m16b.kautVoll && ev("kautVoll(L('mv').find(m=>m.id=='m16'))") === true && ev("kautStatus(L('mv').find(m=>m.id=='m16'))").t === 'eingegangen am ' + ev("dD(ad(td(),-5))") + ' (2 Teilzahlungen)' && ev("L('uebergaben').find(u=>u.id=='u1').chk[1]") === true && /^Kaution eingegangen: Kautions GmbH, .* – 3\.000,00 € in 2 Teilzahlungen$/.test(ev("(D.notif||[]).slice(-1)[0].text")) && ev("kautMatch()") === 0, 'Zweite Rate (Name groß geschrieben, „Mietsicherheit“) vervollständigt die Kaution beim Bankabgleich: eingegangen am Tag der letzten Rate, Haken in der Einzugs-Checkliste, Glocke', [m16b.kautEing, m16b.kautVoll]);
    const tN = ev("L('tickets').length");
    ev("kautPruefen()");
    ok(!ev("L('tickets').some(t=>t.auto=='kautE|m16')") && ev("L('tickets').some(t=>t.auto=='kautU|m17'&&/^Bürgschaftsurkunde fehlt: Bürg AG/.test(t.titel)&&/6\\.000,00 €/.test(t.titel))") && ev("L('tickets').length") === tN + 1 && ev("(D.notif||[]).slice(-1)[0].an") === 'Sabine Sach' && ev("kautStatus(L('mv').find(m=>m.id=='m17'))").k === 'buergOffen', 'Erinnerung: fehlende Bürgschaftsurkunde als Vorgang und Glocke an die Sachbearbeitung; vollständige Barkaution ohne Vorgang', ev("L('tickets').slice(-1)[0]"));
    ev("kautBuergSave('m17',{kb_bank:'Sparkasse Test',kb_betrag:'6000',kb_datum:'2026-12-01',kb_erhalten:'2026-12-20',kb_bis:'',still:1})");
    const m17 = ev("L('mv').find(m=>m.id=='m17')");
    ok(m17.kautArt === 'buerg' && m17.buergBank === 'Sparkasse Test' && m17.buergErhalten === '2026-12-20' && ev("kautVoll(L('mv').find(m=>m.id=='m17'))") === true && ev("kautStatus(L('mv').find(m=>m.id=='m17'))").t === 'Bankbürgschaft Sparkasse Test, Urkunde erhalten am 20.12.2026' && /^Bürgschaftsurkunde erhalten: Bürg AG/.test(ev("(D.notif||[]).slice(-1)[0].text")), 'Bankbürgschaft: Bürge, Betrag, Datum und „Urkunde erhalten am“ – damit gilt die Kaution als geleistet', m17);
    const dN = ev("L('dokumente').length");
    const dokId = await ev("kautUrkundeBytes('m17',new TextEncoder().encode('Buergschaftsurkunde Sparkasse Test 6000 EUR'),'buergschaft.txt','text/plain')");
    const dok = ev("L('dokumente').find(d=>d.id==" + JSON.stringify(dokId) + ")");
    ok(dokId && dok && dok.obj === OBJ && dok.einh === 'L2' && dok.betreff === 'Bankbürgschaft Kaution Bürg AG' && dok.absender === 'Sparkasse Test' && dok.datum === '2026-12-01' && dok.pfad && ev("L('dokumente').length") === dN + 1 && ev("L('mv').find(m=>m.id=='m17').buergDok") === dokId && ev("L('ableingang').find(e=>e.dokid==" + JSON.stringify(dokId) + ").st") === 'abgelegt', 'Urkunde als Datei: landet in der Objektablage beim Objekt und der Einheit und ist am Vertrag verknüpft', dok);
    const kv = ev("XV.Kaution()"), tv = ev("treuView()"), kk = ev("kautionskontoView()"), uc = modal("xuc('u1')");
    ok(/Kaution: Eingang und Bürgschaften/.test(kv) && /Bankbürgschaft Sparkasse Test, Urkunde erhalten am 20\.12\.2026/.test(kv) && /eingegangen am .* \(2 Teilzahlungen\)/.test(kv) && /Urkunde<\/a>/.test(kv) && !/über 3 Monatskaltmieten/.test(kv) && /Sparkasse Test/.test(tv) && !/Konto fehlt/.test(tv.split('<tr>').find(r=>/Bürg AG/.test(r))||'x') && /Bankbürgschaft/.test(kk) && /Kaution 3\.000,00 €: eingegangen am/.test(uc) && /class="ok"/.test(uc), 'Ansichten: Karte Eingang und Bürgschaften, Fremdgeld-Sicht ohne Konto-Warnung bei Bürgschaft, Kautionskonto-Zuordnung, Einzugs-Checkliste zeigt den Stand', null);
    ev("L('mv').find(m=>m.id=='m16').kautEing=[];L('mv').find(m=>m.id=='m16').kautVoll=''");
    const uc2 = modal("xuc('u1')");
    ev("kautEingSave('m16',{ka_datum:'" + ev("ad(td(),-2)") + "',ka_betrag:'3000',ka_name:'Barzahlung Quittung 7',still:1})");
    ok(/class="w">Kaution 3\.000,00 €: noch nicht eingegangen/.test(uc2) && /vor der Schlüsselübergabe prüfen/.test(uc2) && ev("kautStatus(L('mv').find(m=>m.id=='m16'))").k === 'voll' && ev("L('mv').find(m=>m.id=='m16').kautEing[0].name") === 'Barzahlung Quittung 7', 'Checkliste warnt bei offener Kaution; Eingang von Hand (Barzahlung) vervollständigt', uc2.slice(0, 300));
    const t16 = ev("vfText(L('mv').find(m=>m.id=='m16'),'gew')"), t17 = ev("vfText(L('mv').find(m=>m.id=='m17'),'gew')");
    ok(/Kaution von 3\.000,00 €\. Sie ist vor Übergabe der Mietsache auf folgendes Konto zu überweisen: \[KautionKonto\], Verwendungszweck: Kaution Laden F L1\./.test(t16) && /Kaution von 6\.000,00 €\. Sie wird durch Übergabe einer unbefristeten, unwiderruflichen und selbstschuldnerischen Bürgschaft .*\(Sparkasse Test\)\. Die Bürgschaftsurkunde ist vor Übergabe der Mietsache zu übergeben\./.test(t17) && !/Verwendungszweck: Kaution/.test(t17), 'Vertragstext: Barkaution mit Konto und Verwendungszweck, Bankbürgschaft mit Bürgschaftsklausel', [t16.match(/Kaution von[^\n]*/)[0], t17.match(/Kaution von[^\n]*/)[0]]);
    ev("xmvv('m17')");
    const vs2 = modal("vfStep(2)");
    modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_miete:'2000',vf_nk:'300',vf_beginn:'" + beg + "',vf_ende:'',vf_kfMon:'6',vf_kfTermin:'quartal',vf_ws:'keine',vf_kaution:'6000',vf_kautArt:'buerg',vf_kautKonto:'',vf_kautZweck:'',vf_buergBank:'Volksbank Test',vf_buergErhalten:'2026-12-20',vf_buergDatum:'2026-12-01',vf_buergBis:'2031-12-31',vf_verzugJa:true,vf_verzug:'',vf_nutz:'Laden'})");
    const m17b = ev("S.vf=null;L('mv').find(m=>m.id=='m17')");
    ok(/id="vf_kautArt"/.test(vs2) && /value="buerg" selected/.test(vs2) && /id="vf_buergBank" value="Sparkasse Test"/.test(vs2) && /id="vf_kaut_bar" style="display:none"/.test(vs2) && m17b.kautArt === 'buerg' && m17b.buergBank === 'Volksbank Test' && m17b.buergBis === '2031-12-31' && m17b.kaution === '6000', 'Vertragsablauf Schritt 2: Form der Kaution mit Feldern für Konto oder Bürgschaft, Speichern übernimmt die Bürgschaftsangaben', [m17b.kautArt, m17b.buergBank, m17b.buergBis]);
    ev("L('mv').find(m=>m.id=='m17').buergBis='" + ev("ad(td(),60)") + "';kautPruefen()");
    ok(ev("L('tickets').some(t=>t.auto=='kautB|m17|" + ev("ad(td(),60)") + "'&&/Bankbürgschaft läuft ab/.test(t.titel))"), 'Befristete Bürgschaft: Erinnerung 90 Tage vor Ablauf', null);
    const ra = modal("kautAbr('m17')");
    const rd = ev("kautBuergRueck('m17',{datum:'2027-01-15',still:1})");
    const m17c = ev("L('mv').find(m=>m.id=='m17')"), rdok = ev("dkG(" + JSON.stringify(rd) + ")");
    ok(/Rückgabe der Bürgschaft/.test(ra) && /Rückgabe vermerken und Schreiben erstellen/.test(ra) && m17c.krueck === 1 && m17c.buergZurueck === '2027-01-15' && rdok && rdok.art === 'Kaution' && rdok.ref === 'kautRueck|m17' && /Bürgschaftsurkunde Volksbank Test über 6\.000,00 € vom 01\.12\.2026 zurück/.test(rdok.text) && ev("kautStatus(L('mv').find(m=>m.id=='m17'))").t === 'Bürgschaftsurkunde zurückgegeben am 15.01.2027', 'Nach Mietende: statt Kautionsabrechnung die Rückgabe der Urkunde mit Schreiben an den Mieter', [m17c.buergZurueck, rdok && rdok.text.slice(0, 120)]);
    ev("D.objekte=L('objekte').filter(o=>o.id!='o8');D.einheiten=L('einheiten').filter(e=>e.id!='e13'&&e.id!='e14');D.mv=L('mv').filter(m=>m.id!='m16'&&m.id!='m17');D.uebergaben=L('uebergaben').filter(u=>u.id!='u1');D.bank=L('bank').filter(b=>!['k1','k2','k3'].includes(b.id));D.tickets=L('tickets').filter(t=>!(t.auto&&/^kaut[EUB]\\|/.test(t.auto)));D.notif=(D.notif||[]).filter(n=>n.go!='Kautionen');Object.keys(D.ak||{}).forEach(k=>{if(/^kaut[EUB]\\|/.test(k))delete D.ak[k]});D.doks=L('doks').filter(d=>d.quelle!='Bürgschaft');D.dokumente=L('dokumente').filter(d=>d.id!=" + JSON.stringify(dokId) + ");D.ableingang=L('ableingang').filter(e=>e.dokid!=" + JSON.stringify(dokId) + ");S.vf=null");
  }
  /* ---- 47. Gewerbe-Regeln: Verzugszins, 40-€-Pauschale, Konkurrenzschutz, § 558, DATEV-Konten, USt je Monat (Nr. 16 Gewerbemiete, Schritt 7) ---- */
  {
    const modal = code => ev('(()=>{window._F={mo:{innerHTML:""},xo:{value:""}};globalThis._doc=document;document=new Proxy({},{get:(t,k)=>k=="getElementById"?(id=>_F[id]||_doc.getElementById(id)):_doc[k]});try{' + code + '}finally{document=_doc}return _F.mo.innerHTML+"\\u0001"+_F.xo.value})()');
    const OBJ = 'Passage G, Hauptstraße 7, 12345 Teststadt', mon = ev("td().slice(0,7)"), f45 = ev("ad(td(),-45)");
    ev("L('objekte').push({id:'o9',name:'" + OBJ + "',art:'Gewerbe',eig:'Gerd Gewerbe',sb:'Sabine Sach'});L('einheiten').push({id:'e15',obj:'" + OBJ + "',einh:'P1'},{id:'e16',obj:'" + OBJ + "',einh:'P2'},{id:'e17',obj:'" + OBJ + "',einh:'P3'});L('mv').push({id:'m18',obj:'" + OBJ + "',einh:'P1',mieter:'Bäcker GmbH',beginn:'2024-01-01',miete:'1500',nk:'300',vart:'gew',ust:'ja',nutz:'Bäckerei mit Café',konk:true,verzugJa:true},{id:'m19',obj:'" + OBJ + "',einh:'P2',mieter:'Konditorei Süß',beginn:'2026-01-01',miete:'1200',nk:'200',vart:'gew',ust:'ja',nutz:'Konditorei und Café',verzugJa:true},{id:'m20',obj:'" + OBJ + "',einh:'P3',mieter:'Schuh AG',beginn:'2023-06-01',miete:'1000',nk:'190',vart:'gew',ust:'ja',nutz:'Schuhgeschäft',verzugJa:true,verzugPkt:'8',pausch40:true});L('soll').push({id:'s20',obj:'" + OBJ + "',einh:'P3',name:'Schuh AG',art:'Miete',monat:'" + ev("addM(td(),-2).slice(0,7)") + "',betrag:1190,netto:1000,ust:190,ustSatz:19,faellig:'" + f45 + "'},{id:'s21',obj:'" + OBJ + "',einh:'P1',name:'Bäcker GmbH',art:'Miete',monat:'" + mon + "',betrag:2142,netto:1800,ust:342,ustSatz:19,faellig:'" + ev("td()") + "'});L('bank').push({id:'kb1',obj:'" + OBJ + "',datum:'" + ev("td()") + "',betrag:2142,name:'Bäcker GmbH',vz:'Miete P1',al:[{s:'s21',b:2142}]})");
    const T = ev("konkTreffer(L('mv').find(m=>m.id=='m19'))"), T20 = ev("konkTreffer(L('mv').find(m=>m.id=='m20'))");
    ok(T.length === 1 && T[0].m.id === 'm18' && T[0].worte.join() === 'café' && T20.length === 0 && /Konkurrenzschutz prüfen: im selben Objekt Bäcker GmbH \(P1: „Bäckerei mit Café“, Konkurrenzschutz vereinbart\)/.test(ev("konkHtml(L('mv').find(m=>m.id=='m19'))")) && /Ein bestehender Mieter hat Konkurrenzschutz/.test(ev("konkHtml(L('mv').find(m=>m.id=='m19'))")) && ev("konkHtml(L('mv').find(m=>m.id=='m20'))") === '', 'Konkurrenzschutz: ähnlicher Nutzungszweck im selben Objekt wird erkannt (gemeinsamer Begriff), unähnlicher nicht', [T.map(x => x.worte), T20.length]);
    const nN = ev("(D.notif||[]).length");
    ok(ev("konkPruefen(L('mv').find(m=>m.id=='m19'),1)") === 1 && ev("L('tickets').some(t=>t.auto=='konk|m19'&&/^Konkurrenzschutz prüfen: Konditorei Süß \\(Konditorei und Café\\) – im Objekt .* bei Bäcker GmbH P1 \\(Konkurrenzschutz vereinbart\\)$/.test(t.titel))") && ev("(D.notif||[]).length") === nN + 1 && ev("(D.notif||[]).slice(-1)[0].an") === 'Sabine Sach' && ev("konkPruefen(L('mv').find(m=>m.id=='m19'),1)") === 0, 'Konkurrenzschutz: Vorgang und Glocke an die Sachbearbeitung, nur einmal', ev("L('tickets').slice(-1)[0]"));
    ev("xmvv('m19')");
    const vs2 = modal("vfStep(2)");
    ok(/Konkurrenzschutz prüfen: im selben Objekt Bäcker GmbH/.test(vs2) && /id="vf_verzugPkt"[^>]*value="9"/.test(vs2) && /id="vf_pausch40"/.test(vs2) && /placeholder="neun Prozentpunkten über dem Basiszinssatz \(§ 288 Abs\. 2 BGB\)"/.test(vs2), 'Vertragsablauf Schritt 2: Warnung beim Nutzungszweck, Prozentpunkte (Vorgabe 9) und Pauschale als Felder, Verzugstext als Vorschau', null);
    modal("vfSave({vf_miettyp:'fest',vf_ust:'ja',vf_miete:'1200',vf_nk:'200',vf_beginn:'2026-01-01',vf_ende:'',vf_kfMon:'6',vf_kfTermin:'quartal',vf_ws:'keine',vf_kaution:'',vf_kautArt:'bar',vf_verzugJa:true,vf_verzugPkt:'8,5',vf_pausch40:true,vf_verzug:'',vf_konk:false,vf_nutz:'Konditorei und Café'})");
    const m19 = ev("S.vf=null;L('mv').find(m=>m.id=='m19')");
    ok(m19.verzugPkt === '8,5' && m19.pausch40 === true && m19.verzug === '' && ev("vzText(L('mv').find(m=>m.id=='m19'))") === '8,5 Prozentpunkten über dem Basiszinssatz (§ 288 Abs. 2 BGB)' && ev("vzText(L('mv').find(m=>m.id=='m18'))") === 'neun Prozentpunkten über dem Basiszinssatz (§ 288 Abs. 2 BGB)' && ev("vzText(L('mv').find(m=>m.id=='m1'))") === 'fünf Prozentpunkten über dem Basiszinssatz (§ 288 Abs. 1 BGB)', 'Speichern: Prozentpunkte und Pauschale am Vertrag; Verzugstext aus den Punkten (Wohnraum fünf, Abs. 1)', [m19.verzugPkt, m19.pausch40]);
    const t20 = ev("vfText(L('mv').find(m=>m.id=='m20'),'gew')"), t18 = ev("vfText(L('mv').find(m=>m.id=='m18'),'gew')");
    ok(/Verzugszinsen in Höhe von acht Prozentpunkten über dem Basiszinssatz \(§ 288 Abs\. 2 BGB\)\./.test(t20) && /§ \d+ Verzugspauschale\nKommt der Mieter mit einer Entgeltforderung in Verzug, schuldet er zusätzlich die Pauschale nach § 288 Abs\. 5 BGB in Höhe von 40,00 €/.test(t20) && /neun Prozentpunkten/.test(t18) && !/Verzugspauschale/.test(t18), 'Vertragstext: Prozentpunkte in Worten, eigener Paragraph Verzugspauschale nur wenn vereinbart', null);
    const vi = ev("vzInfo(L('soll').find(s=>s.id=='s20'))"), bz = ev("fnum(cfg().bz)");
    const zi = ev("r2(1190*(fnum(cfg().bz)+8)/100*45/365)");
    const xo = modal("S.mg=['s20'];xmt(2)").split('\u0001')[1];
    ok(vi.gew === true && vi.pkt === 8 && vi.satz === ev("r2(fnum(cfg().bz)+8)") && vi.pausch === 40 && new RegExp('Verzugszinsen bis .* \\(' + ev("r2(fnum(cfg().bz)+8).toFixed(2).replace('.',',')") + ' % p\\. a\\., 8 Prozentpunkte über dem Basiszinssatz, § 288 Abs\\. 2 BGB\\): ' + ev("eur(" + zi + ")").replace(/[.]/g, '\\.').replace(/\s/g, '\\s')).test(xo) && xo.includes('- Pauschale für Verzugsschaden (§ 288 Abs. 5 BGB): 40,00 €') && xo.includes(ev("eur(1190+" + zi + "+40)")), 'Mahnung an Gewerbemieter: Zinsen mit den vereinbarten Prozentpunkten, Pauschale 40 € als Position, Summe inklusive', [vi, xo.slice(0, 600)]);
    const xo1 = modal("S.mg=['s20'];xmt(1)").split('\u0001')[1];
    ok(!/Pauschale/.test(xo1) && !/Verzugszinsen bis/.test(xo1) && xo1.includes(ev("eur(1190)")), 'Zahlungserinnerung (Stufe 1) ohne Zinsen und ohne Pauschale', null);
    const mh = ev("mhView()"), mr = ev("mhRadarL()");
    ok(/§ 558 gilt nicht/.test(mh) && /Vertragsablauf/.test(mh) && !mr.some(x => x.m.id === 'm20' || x.m.id === 'm18') && /Gewerbemiete\)/.test(ev("mahnView()")), 'Mieterhöhung: für Gewerbe kein § 558 (Hinweis, Knopf zum Vertragsablauf, nicht im Erhöhungs-Radar); Mahnwesen nennt die Gewerbe-Regel', null);
    const uk = ev("ustMonatKarte()"), uv = ev("XV.UstV()");
    ok(/Umsatzsteuer aus Mieten \d{4} je Monat/.test(uk) && new RegExp(ev("mnTxt('" + mon + "')").replace(/\s/g, '\\s') + '</td><td>1</td><td>1\\.800,00 €</td><td>342,00 €</td><td>2\\.142,00 €').test(uk) && /Umsatzsteuer aus Mieten/.test(uv), 'USt-Optierung: Monatsübersicht Netto, Umsatzsteuer, Brutto aus den Sollstellungen', uk.slice(0, 400));
    const skrAlt = ev("String((D.cfg||{}).dvSkr||'')");
    ev("cfgSet('dvSkr','')");
    const c4 = ev("dvCfg()"), r4 = ev("dvRows(yr(td()),'').filter(r=>/Bäcker GmbH/.test(r.t))");
    ev("cfgSet('dvSkr','03')");
    const c3 = ev("dvCfg()"), r3 = ev("dvRows(yr(td()),'').filter(r=>/Bäcker GmbH/.test(r.t))"), dv = ev("datevExportView()");
    ev("cfgSet('dvSkr'," + JSON.stringify(skrAlt) + ");cfgSet('dvErlU','');cfgSet('dvUst','')");
    ok(c4.skr === '04' && c4.erlU === '4400' && c4.ust === '3806' && r4.length === 2 && r4[0].u === 1800 && r4[0].k === '4400' && r4[0].sh === 'H' && r4[0].g === c4.bank && r4[1].u === 342 && r4[1].k === '3806' && /^USt 19 % Bäcker GmbH Miete /.test(r4[1].t) && c3.skr === '03' && c3.erlU === '8400' && c3.ust === '1776' && r3[0].k === '8400' && r3[1].k === '1776' && /Kontenrahmen/.test(dv) && /Erlöskonto Miete mit USt/.test(dv) && /Umsatzsteuer-Konto/.test(dv) && /value="8400"/.test(dv), 'DATEV: zugeordneter Mieteingang mit USt als zwei Zeilen (netto auf Erlöskonto, Steuer auf USt-Konto), Konten je Kontenrahmen SKR04/SKR03 und einstellbar', [c4, r4, c3]);
    ev("D.objekte=L('objekte').filter(o=>o.id!='o9');D.einheiten=L('einheiten').filter(e=>!['e15','e16','e17'].includes(e.id));D.mv=L('mv').filter(m=>!['m18','m19','m20'].includes(m.id));D.soll=L('soll').filter(s=>s.id!='s20'&&s.id!='s21');D.bank=L('bank').filter(b=>b.id!='kb1');D.tickets=L('tickets').filter(t=>!(t.auto&&t.auto.startsWith('konk|')));D.notif=(D.notif||[]).filter(n=>!/^Konkurrenzschutz/.test(n.text));Object.keys(D.ak||{}).forEach(k=>{if(k.startsWith('konk|'))delete D.ak[k]});S.mg=null;S.ms=null;S.vf=null");
  }
  /* ---- 48. Vertragsbausteine: Doppel zusammenführen, kein Seed vor dem Laden der Datenbank, nie im Serverbetrieb (Rundgang 27.12.2026) ---- */
  {
    const n0 = ev("vtbSeed();L('vtbaust').length");
    ev("L('vtbaust').push({id:'dupA',art:'gew',nr:10,titel:'Vertragskopf',text:'Bearbeiteter Kopf',sys:'kopf',std:1,fest:true,vorgabe:true},{id:'dupB',art:'wohn',nr:4,titel:'Kaution',text:VTB_DEF.find(x=>x.art=='wohn'&&x.sys=='kaution').text,sys:'kaution',std:1,vorgabe:true})");
    const r = ev("vtbSeed();[L('vtbaust').length,L('vtbaust').filter(b=>b.art=='gew'&&b.sys=='kopf').map(b=>b.id+':'+b.text).join('|'),L('vtbaust').filter(b=>b.art=='wohn'&&b.sys=='kaution').length]");
    ok(r[0] === n0 && r[1] === 'dupA:Bearbeiteter Kopf' && r[2] === 1, 'Doppelte Standardbausteine werden zusammengeführt: die bearbeitete Fassung bleibt, unveränderte Doppel fallen weg', r);
    const g = ev("(()=>{const A=D.vtbaust,m0=PL.mode,r0=PL.ready;D.vtbaust=[];PL.mode='db';PL.ready=false;const a=vtbSeed(),n1=L('vtbaust').length;PL.ready=true;const b=vtbSeed(),n2=L('vtbaust').length;PL.mode=m0;PL.ready=r0;D.vtbaust=A;return [a,n1,b>0,n2===VTB_DEF.length]})()");
    ok(g[0] === 0 && g[1] === 0 && g[2] === true && g[3] === true, 'Kein Seed, solange die gemeinsame Datenbank noch lädt; danach werden die fehlenden Bausteine angelegt', g);
    const h = ev("(()=>{const A=D.vtbaust;D.vtbaust=[];window.HV_SERVER={headless:true};const a=vtbSeed(),n1=L('vtbaust').length;delete window.HV_SERVER;D.vtbaust=A;return [a,n1]})()");
    ok(h[0] === 0 && h[1] === 0, 'Die Server-Instanz der App legt keine Bausteine an', h);
  }
  /* ---- 49. Rundgang 27.12.2026: Vermieter im Vertragskopf, Zusatzparagraphen vor der Salvatorischen Klausel, Gewerbe unter Mieterhöhung und Kautionen ---- */
  {
    const OBJ = 'Passage R, Hauptstraße 9, 12345 Teststadt';
    ev("L('objekte').push({id:'rgO',name:'" + OBJ + "',art:'Gewerbe',eig:'Erika Eigentümer',vmArt:'Unternehmen',vmName:'Passage Immobilien GmbH',vmAdr:'Marktplatz 2, 12345 Teststadt'})");
    ev("L('mv').push({id:'rgM',obj:'" + OBJ + "',einh:'L1',mieter:'Bäcker Rundgang GmbH',beginn:'2026-01-01',miete:'2000',nk:'400',vart:'gew',ws:'index',idxbasis:'120',idxschwelle:'5',kaution:'6000',kautArt:'buerg',buergBank:'Testbank AG'})");
    const v = ev("[vtbVermieter({eig:'Erika Eigentümer'}),vtbVermieter(L('objekte').find(o=>o.id=='rgO'))]");
    ok(v[0] === 'Erika Eigentümer' && v[1] === 'Passage Immobilien GmbH, Marktplatz 2, 12345 Teststadt', 'Vertragskopf: der am Objekt eingetragene Vermieter mit Anschrift, ohne Eintrag der Eigentümer', v);
    const z = ev("(()=>{const t=vtbText('gew',{},true,[{titel:'Zusatz',text:'Zusatztext'}]);return [t.indexOf('Zusatz'),t.indexOf('Salvatorische Klausel')]})()");
    ok(z[0] > -1 && z[1] > -1 && z[0] < z[1], 'Zusatzparagraphen (Mietbestandteile, Verzugspauschale) stehen vor der Salvatorischen Klausel', z);
    const h = ev("(()=>{const t=mhListe(''),i=t.indexOf('Bäcker Rundgang GmbH'),r=t.slice(i,t.indexOf('</tr>',i));return [r.includes('§ 558 gilt nicht'),r.includes('Index anpassen'),r.includes('Schwelle 5 %'),r.includes('Prüfen und starten'),t.includes('Indexmietverträge')]})()");
    ok(h[0] && h[1] && h[2] && !h[3] && h[4], 'Vermietung › Mieterhöhung: Gewerbezeile ohne § 558 mit „Index anpassen“, Tabelle Indexmietverträge darunter', h);
    const k = ev("(()=>{const t=XV.Vermietung('Kautionen')||'';return [t.includes('Kaution: Eingang und Bürgschaften'),t.includes('Bankbürgschaft: Testbank AG')]})()");
    ok(k[0] && k[1], 'Vermietung › Kautionen: Karte „Kaution: Eingang und Bürgschaften“ und Bürgschaft in der Spalte Anlage / Bank', k);
    ev("D.mv=D.mv.filter(m=>m.id!='rgM');D.objekte=D.objekte.filter(o=>o.id!='rgO')");
  }
  ok(errors.length === 0, 'Keine Fehler in der Konsole', errors.slice(0, 5));
  timers.forEach(h => clearTimeout(h));
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
