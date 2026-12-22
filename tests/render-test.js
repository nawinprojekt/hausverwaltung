'use strict';
/* Rundgang durch alle Ansichten ohne Browser: lädt das Hauptskript mit dem großen Testbestand (tests/testbestand.json)
   und ruft jeden Bereich, jeden Unterpunkt, jede Objekt-Registerkarte, die Einstellungen und das Cockpit einmal auf.
   Gemeldet werden Fehler (Ausnahme, Konsolenfehler), leere Ansichten und Rohwerte wie „undefined“, „NaN“, „[object Object]“ im HTML.
   Aufruf:   node tests/render-test.js            (oder mit der VS-Code-Laufzeit, siehe server/LIESMICH.md)
             node tests/render-test.js liste      schreibt zusätzlich PRUEFLISTE.md (alle Unterpunkte zum Abhaken)
   Ergebnis: Konsole und tests/render-test.txt; Exit-Code 1 bei Fehlern. Vorher tests/testbestand.js laufen lassen. */
const fs = require('fs'), path = require('path'), vm = require('vm');
const Core = require('../server/core.js');
const OUT = []; let fail = 0, warn = 0, n = 0;

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const code = Core.appScript(html);
if (!code) { console.log('Hauptskript nicht gefunden'); process.exit(1); }
const bestand = path.join(__dirname, 'testbestand.json');
if (!fs.existsSync(bestand)) { console.log('tests/testbestand.json fehlt – zuerst tests/testbestand.js laufen lassen'); process.exit(1); }

/* ---- Sandbox wie in app-test.js (lokaler Modus) ---- */
const stub = Core.makeStub(), doc = Core.makeDocument(stub), ls = Core.memStorage();
/* Ein Objektname mit Apostroph, Anführungszeichen und Tag: Klick-Befehle müssen ihn sicher als Text tragen (jq in index.html) */
const NAME_ALT = 'Lindenweg 4, 30159 Hannover', NAME_NEU = 'Lindenweg 4 "O\'Brien" <i>x</i>, 30159 Hannover';
ls.setItem('hv2', fs.readFileSync(bestand, 'utf8').split(JSON.stringify(NAME_ALT).slice(1, -1)).join(JSON.stringify(NAME_NEU).slice(1, -1)));
const errors = [];
const T = { setTimeout: (f, ms, ...a) => setTimeout(() => { try { typeof f === 'function' && f(...a); } catch (e) { errors.push('Ablauf: ' + e.message); } }, Math.max(0, +ms || 0)), clearTimeout: h => clearTimeout(h), setInterval: () => 0, clearInterval: () => {} };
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
  console: { log() {}, info() {}, debug() {}, warn() {}, error: m => errors.push(String(m && m.message || m)) },
  innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1,
  URL, URLSearchParams, TextEncoder, TextDecoder, Blob, atob, btoa, crypto: globalThis.crypto, structuredClone, queueMicrotask, performance, AbortController, fetch: undefined
}, T);
sb.window = sb; sb.self = sb; sb.top = sb; sb.parent = sb; sb.globalThis = sb;
const ctx = vm.createContext(sb, { name: 'Hausverwaltung (Rundgang)' });
const api = vm.runInContext(code + '\n;({ev:s=>eval(s)})', ctx, { filename: 'index.html' });
const ev = s => api.ev(s);

/* ---- eine Ansicht aufrufen und prüfen ---- */
const ROH = [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /\bnull\b(?![a-z])/i];
function pruefe(name, run) {
  n++; errors.length = 0; let h = '', err = '';
  const t0 = Date.now();
  try { h = String(run() == null ? '' : run()); } catch (e) { err = e && e.stack ? e.stack.split('\n').slice(0, 2).join(' | ') : String(e); }
  const ms = Date.now() - t0;
  const txt = h.replace(/<[^>]*>/g, ' ');
  const roh = ROH.filter(r => r.test(txt)).map(r => r.source.replace(/\\b|\(\?.*\)/g, ''));
  if (err || errors.length) { fail++; OUT.push('FAIL ' + name + ' – ' + (err || errors.join('; ')).slice(0, 300)); return; }
  /* jeden Klick-/Eingabe-Befehl so übersetzen, wie der Browser es tut (Attribut entschlüsseln, als Funktion kompilieren) */
  const ent = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const kaputt = []; const AR = /\son[a-z]+=(?:"([^"]*)"|'([^']*)')/g; let am;
  while ((am = AR.exec(h))) { const c = ent(am[1] != null ? am[1] : am[2]); try { new Function('event', c); } catch (e) { kaputt.push(c.slice(0, 120)); } }
  if (kaputt.length) { fail++; OUT.push('FAIL ' + name + ' – ' + kaputt.length + ' Klick-Befehl(e) mit Syntaxfehler, z. B. ' + kaputt[0]); return; }
  if (/<i>x<\/i>/.test(h)) { fail++; OUT.push('FAIL ' + name + ' – Objektname ungeschützt im HTML (Tag aus dem Namen wirkt)'); return; }
  if (!h.trim()) { warn++; OUT.push('LEER ' + name); return; }
  if (roh.length) { warn++; OUT.push('ROH  ' + name + ' – ' + roh.join(', ') + ' im Text: „' + txt.replace(/\s+/g, ' ').match(new RegExp('.{0,40}(' + roh.join('|') + ').{0,40}'))[0].trim() + '“'); return; }
  OUT.push('ok   ' + name + (ms > 400 ? ' (' + ms + ' ms)' : ''));
}

const liste = []; /* für PRUEFLISTE.md */
(async () => {
  await new Promise(r => setTimeout(r, 300));
  OUT.push('Testbestand: ' + ev("L('objekte').length") + ' Objekte, ' + ev("L('einheiten').length") + ' Einheiten, ' + ev("L('mv').length") + ' Mietverträge, ' + ev("L('soll').length") + ' Sollstellungen, ' + ev("L('tickets').length") + ' Tickets');

  /* Startseite, Cockpit, Einstellungen, Datenqualität, Fristen-Automatik */
  pruefe('Cockpit', () => ev('cockpit()'));
  pruefe('Einstellungen', () => ev('S.set=true;S.o=null;settings()'));
  ev('S.set=false');
  pruefe('Datenqualität (Liste)', () => ev('dqX().join("\\n")||"keine Meldungen"'));
  pruefe('Fristen-Automatik fa()', () => { const k = ev('fa()'); return 'Tickets angelegt: ' + k; });

  /* Bereiche › Teile › Unterpunkte (so, wie die Leiste sie zeigt) */
  const nav = ev('JSON.stringify(navAll().map(a=>({n:a.n,p:a.p.filter(t=>T.includes(t))})))');
  for (const g of JSON.parse(nav)) {
    for (const t of g.p) {
      const name = ev(`navName(${JSON.stringify(t)})`);
      const gr = ev(`JSON.stringify(GR[${JSON.stringify(t)}]?gList(${JSON.stringify(t)}).map(e=>[e[0],(GC[${JSON.stringify(t)}]||{})[e[0]]||'']):(SU[${JSON.stringify(t)}]||[]).map(l=>[l,'']))`);
      const ents = JSON.parse(gr);
      if (!ents.length) { liste.push({ g: g.n, t: name, l: '' }); pruefe(g.n + ' › ' + name, () => ev(`S.set=false;S.o=null;navP(${JSON.stringify(t)});view()`)); continue; }
      for (const [l, cap] of ents) {
        liste.push({ g: g.n, t: name, l, cap });
        const isGr = ev(`!!GR[${JSON.stringify(t)}]`);
        pruefe(g.n + ' › ' + name + ' › ' + l, () => ev(isGr ? `S.set=false;S.o=null;goT(${JSON.stringify(t)},${JSON.stringify(l)});gView(${JSON.stringify(t)})` :`S.set=false;S.o=null;S.t=${JSON.stringify(t)};S.s[${JSON.stringify(t)}]=${JSON.stringify(l)};view()`));
      }
    }
  }

  /* Objekt-Registerkarten für ein kleines und ein großes Objekt jeder Art */
  const objs = JSON.parse(ev("JSON.stringify(L('objekte').map(o=>({id:o.id,name:o.name,weg:(o.art||'').startsWith('WEG')})))"));
  for (const o of objs) {
    const tabs = JSON.parse(ev(`(()=>{const o=L('objekte').find(x=>x.id==${JSON.stringify(o.id)}),weg=(o.art||'').startsWith('WEG');return JSON.stringify(['Stammdaten','Technische Anlagen','Buchhaltung','Verteilerschlüssel','Unterlagen',weg?'Eigentümer':'Mieter','Schwarzes Brett','Rundschreiben'].concat(weg?['ETV']:[]).concat(typeof mhTab=='function'&&mhTab(o)?['Mieterhöhung']:[]).concat(['Zahlungsverkehr','Versicherungen','Zähler','Heizkosten','Hausmeister','Schlüssel']).concat(weg?['Wirtschaftsplan','Vermögensbericht']:[]))})()`));
    for (const tab of tabs) {
      if (o === objs[0]) liste.push({ g: 'Objekte', t: 'Objekt-Akte', l: tab, cap: 'Registerkarte im Objekt' });
      pruefe('Objekt „' + o.name.split(',')[0] + '“ › ' + tab, () => ev(`S.set=false;S.t='Objekte';S.o=${JSON.stringify(o.id)};S.ot=${JSON.stringify(tab)};view()`));
    }
  }
  ev('S.o=null');

  /* Verträge: Anruf-Assistent mit gewählter Einheit */
  pruefe('Verträge › Anruf-Assistent (Einheit gewählt)', () => ev("vaNew();const u=vaUnits()[0];if(u)vaPick(u.obj,u.einh);vaView()"));

  const s = OUT.join('\n') + '\n\n' + n + ' Ansichten, ' + fail + ' Fehler, ' + warn + ' Hinweise (leer oder Rohwerte)';
  fs.writeFileSync(path.join(__dirname, 'render-test.txt'), s);
  console.log(s);

  if (process.argv.includes('liste')) {
    const md = ['# Prüfliste: jede Funktion einmal durchgehen', '', 'Erzeugt aus der Navigation der Software (tests/render-test.js liste). Status: ☐ offen · ☑ geprüft · ✎ Verbesserung notiert. Anmerkungen in die letzte Spalte.', '', '| Status | Bereich | Teil | Unterpunkt | Anmerkung |', '|---|---|---|---|---|'];
    let lg = '';
    liste.forEach(x => { if (x.g !== lg) { lg = x.g; } md.push('| ☐ | ' + x.g + ' | ' + x.t + ' | ' + (x.l || '–') + (x.cap && x.cap !== x.l ? ' *(' + x.cap + ')*' : '') + ' |  |'); });
    md.push('', 'Abläufe von Anfang bis Ende (zusätzlich zu den Unterpunkten):', '', ...['Objekt mit Einheiten, Eigentümern bzw. Mietern anlegen', 'Anruf-Assistent: Einheit wählen, Vertrag als Entwurf, Neuvermietungs-Kette bis Einzug', 'Ticket › Schadensmeldung › Handwerkerauftrag › Rechnung prüfen › Freigabe › Zahlung', 'Sollstellung › Kontoauszug einlesen › Abgleich › Mahnlauf › Ratenzahlung', 'Nebenkostenabrechnung (Mietobjekt) und Hausgeldabrechnung mit Wirtschaftsplan (WEG)', 'Eigentümerversammlung: Einladung, Tagesordnung, Beschlüsse, Protokoll, Umlaufbeschluss', 'Kündigung › Übergabe › Kaution › Inserat › Interessent', 'Schreiben, Rundschreiben, Postausgang, E-Mail', 'Fristen-Automatik über Nacht (fa) und Prüfserien', 'Mitarbeiter, Rechte, Login, Portal für Eigentümer und Mieter', 'Datensicherung, Export, Import, Datenqualität'].map((x, i) => '| ☐ | Ablauf | ' + (i + 1) + ' | ' + x + ' |  |'));
    fs.writeFileSync(path.join(__dirname, '..', 'PRUEFLISTE.md'), md.join('\n') + '\n');
    console.log('PRUEFLISTE.md geschrieben: ' + liste.length + ' Unterpunkte');
  }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ABBRUCH ' + e.stack); process.exit(1); });
