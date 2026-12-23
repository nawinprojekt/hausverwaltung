#!/usr/bin/env node
'use strict';
/* Hausverwaltung mit Wissen – Zentrale des Herstellers (läuft auf dem Mietserver, Node 20 oder neuer, keine Pakete).
   Öffentlich (https, Zertifikat holt sie selbst über zugang.js):
     POST /api/pruefbericht   Prüfbericht aus der Prüfdatei (ohne Anmeldung, begrenzt je Stunde)
     POST /api/meldung        nächtliche Technik-Meldung eines Kundenservers (Kopf „Authorization: HV <Nr> <Schlüssel>“),
                              Antwort: signierte Lizenz, Hinweise, Nachricht
     GET  /updates/<datei>    Update-Pakete und signierte Manifeste aus dem Ordner releases (Release.ps1)
     GET  /api/modelle        Modellliste für die KI-Stufen (daten/modelle.json)
     GET  /wbs-regeln.json    WBS-Regelwerk für die Kundenserver (daten/wbs-regeln.json, nachgeladen von wbsQuelle)
     POST /api/fernwartung    Abfrage der Kundenserver alle zwei Minuten: Ergebnisse, Support-Sitzungen, Diagnose und
                              Hilfe-Anfragen hinein; signierte Wartungsbefehle, Diagnose-Wunsch und Fälle hinaus
   Verwaltung (nur auf diesem Rechner, Port 7080, per SSH-Weiterleitung erreichbar): Kunden, Lizenzen, Meldungen mit
   Warnungen, Prüfberichte, Tunnel anlegen (schreibt relay.json, das Relay liest nach).

   Befehle:  node zentrale.js                       starten (Einstellungen in zentrale.json neben dieser Datei)
             node zentrale.js schluessel            Lizenz-Schlüsselpaar erzeugen (einmalig)
             node zentrale.js verwaltung-schluessel Anmeldeschlüssel für die Verwaltungsseite (einmal angezeigt)
             node zentrale.js kunde-anlegen <kurz> <Name …>
             node zentrale.js kunden                                                                     */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.HV_ZENTRALE || path.join(__dirname, 'zentrale.json');
const DEF = {
  domain: '', mail: '', ca: 'live', caUrl: '', httpsPort: 443, aussenPort: 0, httpPort: 80, bind: '0.0.0.0',
  verwaltungPort: 7080, verwaltungBind: '127.0.0.1', daten: 'daten', releases: 'releases', relay: 'relay.json',
  relayAdresse: '', tunnelDomain: '', wbsQuelle: 'https://nawinprojekt.github.io/hausverwaltung/wbs-regeln.json', berichteJeStunde: 30, lizenzSchluessel: 'lizenz-privat.pem', protokoll: 'zentrale.log'
};
const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return d; } };
const writeJ = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); };
const C = Object.assign({}, DEF, readJ(FILE, {}));
const rel = f => path.resolve(path.dirname(FILE), f);
const DIR = rel(C.daten);
const P = { kunden: path.join(DIR, 'kunden.json'), verwaltung: path.join(DIR, 'verwaltung.json'), modelle: path.join(DIR, 'modelle.json'), berichte: path.join(DIR, 'berichte'), meldungen: path.join(DIR, 'meldungen'), faelle: path.join(DIR, 'faelle.json'), diagnosen: path.join(DIR, 'diagnosen') };
[DIR, P.berichte, P.meldungen, P.diagnosen].forEach(d => fs.mkdirSync(d, { recursive: true }));
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const gleich = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const neuerSchluessel = () => crypto.randomBytes(24).toString('base64url');
/* WBS-Regelwerk für die Kundenserver: daten/wbs-regeln.json. Mit wbsQuelle (Vorgabe: die Adresse, auf die wbs-admin.html
   veröffentlicht) holt die Zentrale die Datei höchstens alle 6 Stunden neu; mit wbsQuelle "" gilt nur die hinterlegte Datei. */
let WBS_HOLT = null;
function wbsRegeln() {
  const f = path.join(rel(C.daten), 'wbs-regeln.json'), alt = readJ(f, null);
  if (!C.wbsQuelle || (alt && Date.now() - (Date.parse(alt._geholt) || 0) < 6 * 3600e3)) return Promise.resolve(alt);
  if (!WBS_HOLT) WBS_HOLT = (async () => {
    try {
      const r = await fetch(C.wbsQuelle, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); if (!j || !j.laender || typeof j.laender !== 'object') throw new Error('Datei ist kein Regelwerk');
      j._geholt = new Date().toISOString(); writeJ(f, j); return j;
    } catch (e) { log('WBS-Regelwerk von ' + C.wbsQuelle + ': ' + e.message); return alt; } finally { WBS_HOLT = null; }
  })();
  return WBS_HOLT;
}
function log(m) { const z = new Date().toISOString() + ' ' + m; console.log(z); try { fs.appendFileSync(rel(C.protokoll), z + '\n'); } catch (e) { /* egal */ } }

/* ---------- Kunden ---------- */
let KUNDEN = readJ(P.kunden, []);
const saveKunden = () => writeJ(P.kunden, KUNDEN);
const inEinemJahr = () => { const d = new Date(); d.setFullYear(d.getFullYear() + 1); return d.toISOString().slice(0, 10); };
function basisUrl() { const p = +C.aussenPort || +C.httpsPort; return C.domain ? 'https://' + C.domain + (p && p !== 443 ? ':' + p : '') : 'http://' + (C.bind === '0.0.0.0' ? '127.0.0.1' : C.bind) + ':' + C.httpPort; }
/* Fachliche Bausteine der App (Schritt 7, 23.12.2026): je Kunde gebucht oder nicht; die Lizenz trägt die Angabe, der Kundenserver nimmt sie als Obergrenze */
const BAUSTEINE = ['fristen', 'protokoll', 'inserate', 'ablage', 'zeit'];
const moduleVon = k => { const o = {}; BAUSTEINE.forEach(b => { o[b] = !(k.lizenz.module && k.lizenz.module[b] === false); }); return o; };
function kundeAnlegen(o) {
  const kurz = String(o.kurz || '').trim().toLowerCase(), name = String(o.name || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{1,29}$/.test(kurz)) throw new Error('Kurzname: 2–30 Zeichen, Kleinbuchstaben, Ziffern und Bindestrich (wird Teil der Tunnel-Adresse).');
  if (!name) throw new Error('Name der Verwaltung fehlt.');
  if (KUNDEN.some(k => k.kurz === kurz)) throw new Error('Diesen Kurznamen gibt es schon.');
  const nr = 'K' + (KUNDEN.reduce((m, k) => Math.max(m, +k.nr.slice(1) || 0), 1000) + 1), schluessel = neuerSchluessel();
  const k = { nr, kurz, name, kontakt: String(o.kontakt || '').trim(), notiz: '', nachricht: '', bericht: String(o.bericht || ''), angelegt: new Date().toISOString().slice(0, 10), schluessel: sha(schluessel), gesperrt: false, tunnelHost: '', lizenz: { stufen: { tunnel: false, wartung: false, support: false }, ki: 'auto', kanal: 'stabil', bis: inEinemJahr(), module: { fristen: true, protokoll: true, inserate: true, ablage: true, zeit: true } }, meldung: null };
  KUNDEN.push(k); saveKunden(); log('Kunde angelegt: ' + nr + ' ' + name);
  return { nr, schluessel, url: basisUrl() };
}
function lizenzKey() { try { return crypto.createPrivateKey(fs.readFileSync(rel(C.lizenzSchluessel))); } catch (e) { return null; } }
function signiere(k) {
  const d = { kunde: k.nr, name: k.name, stufen: k.lizenz.stufen, ki: k.lizenz.ki, kanal: k.lizenz.kanal, bis: k.lizenz.bis, module: moduleVon(k), ausgestellt: new Date().toISOString() };
  const daten = Buffer.from(JSON.stringify(d)).toString('base64url'), key = lizenzKey();
  return { daten, signatur: key ? crypto.sign(null, Buffer.from(daten), key).toString('base64url') : '' };
}

/* ---------- Befehle ---------- */
const arg = process.argv.slice(2);
if (arg[0] === 'schluessel') {
  const priv = rel(C.lizenzSchluessel), pub = /privat/.test(path.basename(priv)) ? path.join(path.dirname(priv), path.basename(priv).replace('privat', 'oeffentlich')) : priv.replace(/\.pem$/, '') + '-oeffentlich.pem';
  if (fs.existsSync(priv) && arg[1] !== '--neu') { console.error('Schlüssel ' + priv + ' gibt es schon. Ein neuer macht alle ausgegebenen Lizenzen ungültig (dann mit --neu).'); process.exit(1); }
  const p = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(priv, p.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  fs.writeFileSync(pub, p.publicKey.export({ type: 'spki', format: 'pem' }));
  console.log('Lizenzschlüssel erzeugt:\n  geheim:     ' + priv + '  (bleibt hier, sichern!)\n  öffentlich: ' + pub + '  → als server/lizenz-oeffentlich.pem in den Quellstand, dann Release bauen');
  process.exit(0);
}
if (arg[0] === 'verwaltung-schluessel') {
  const s = neuerSchluessel(); writeJ(P.verwaltung, { schluessel: sha(s), erstellt: new Date().toISOString() });
  console.log('Anmeldeschlüssel für die Verwaltungsseite (nur jetzt sichtbar, der alte gilt nicht mehr):\n' + s); process.exit(0);
}
if (arg[0] === 'kunde-anlegen') {
  try { const r = kundeAnlegen({ kurz: arg[1], name: arg.slice(2).join(' ') }); console.log('Kunde ' + r.nr + ' angelegt.\nFür die Verwaltung (Benutzer und Server › Zentrale und Lizenz):\n  Adresse:      ' + r.url + '\n  Kundennummer: ' + r.nr + '\n  Schlüssel:    ' + r.schluessel + '   (nur jetzt sichtbar)'); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
}
if (arg[0] === 'kunden') { KUNDEN.forEach(k => console.log(k.nr + '  ' + k.kurz.padEnd(20) + (k.gesperrt ? 'GESPERRT ' : '') + k.name + '  · Lizenz bis ' + k.lizenz.bis + '  · letzte Meldung ' + (k.meldung ? k.meldung.eingang.slice(0, 16) : '–'))); process.exit(0); }
if (arg[0] === 'baustein') {
  const k = KUNDEN.find(x => x.kurz === arg[1] || x.nr === arg[1]);
  if (!k) { console.error('Kunde nicht gefunden: ' + arg[1]); process.exit(1); }
  if (!BAUSTEINE.includes(arg[2]) || !['an', 'aus'].includes(arg[3])) { console.error('Aufruf: node zentrale.js baustein <kurz|Nr> <' + BAUSTEINE.join('|') + '> an|aus'); process.exit(1); }
  k.lizenz.module = k.lizenz.module || {}; k.lizenz.module[arg[2]] = arg[3] === 'an'; saveKunden(); log('Kunde ' + k.nr + ': Baustein ' + arg[2] + ' ' + arg[3]);
  console.log(k.nr + ' ' + k.name + ': ' + BAUSTEINE.map(b => b + '=' + (k.lizenz.module[b] === false ? 'aus' : 'an')).join(', ') + '\nGilt mit der nächsten Meldung des Kundenservers (nachts oder „Jetzt melden“).'); process.exit(0);
}
if (arg[0]) { console.error('Unbekannter Befehl: ' + arg[0]); process.exit(1); }

/* ---------- Fernwartung: Befehle, Diagnosen, Support-Sitzungen, Fälle ---------- */
const BEFEHLE = { neustart: 'Dienst neu starten', update: 'Update jetzt holen', zurueck: 'Auf die vorige Version zurück', pruefen: 'Daten prüfen (Nachtprüfung)', sicherung: 'Sicherung jetzt' };
const URSACHEN = { offen: 'noch offen', software: 'Softwarefehler (kostenlos)', bedienung: 'Bedienfehler', hardware: 'Hardware/Netz des Kunden', wunsch: 'Kundenwunsch' };
let FAELLE = readJ(P.faelle, []);
const saveFaelle = () => writeJ(P.faelle, FAELLE);
const fern = k => (k.fern = k.fern || { befehle: [], sitzungen: [], diagnosen: [], wunsch: null, kontakt: '' });
const stempel = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function befehlAnlegen(k, j) {
  if (!BEFEHLE[j.befehl]) throw new Error('Unbekannter Befehl.');
  if (!k.lizenz.stufen.wartung) throw new Error('Die Stufe Wartungsbefehle ist für diesen Kunden nicht gebucht.');
  const key = lizenzKey(); if (!key) throw new Error('Ohne Lizenzschlüssel keine Befehle (node zentrale.js schluessel).');
  const fall = String(j.fall || ''); if (fall && !FAELLE.some(x => x.nr === fall && x.kunde === k.nr)) throw new Error('Unbekannter Fall.');
  const id = 'B' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), aus = new Date();
  const d = { art: 'befehl', id, kunde: k.nr, befehl: j.befehl, fall, von: 'Hersteller', ausgestellt: aus.toISOString(), bis: new Date(aus.getTime() + 24 * 3600e3).toISOString() };
  const daten = Buffer.from(JSON.stringify(d)).toString('base64url');
  const b = { id, befehl: j.befehl, name: BEFEHLE[j.befehl], fall, ausgestellt: d.ausgestellt, bis: d.bis, status: 'neu', text: '', signiert: { daten, signatur: crypto.sign(null, Buffer.from(daten), key).toString('base64url') } };
  fern(k).befehle.unshift(b); k.fern.befehle = k.fern.befehle.slice(0, 200); saveKunden(); log('Befehl ' + id + ' für ' + k.nr + ': ' + b.name);
  return b;
}
function fallAnlegen(o) {
  const n = 'F' + (FAELLE.reduce((m, x) => Math.max(m, +String(x.nr).slice(1) || 0), 1000) + 1);
  const x = Object.assign({ nr: n, kunde: '', titel: '', beschreibung: '', kontakt: '', quelle: 'zentrale', anfrage: '', eroeffnet: new Date().toISOString(), erledigt: '', status: 'offen', ursache: 'offen', minuten: 0, text: '', notiz: '' }, o);
  FAELLE.push(x); saveFaelle(); log('Fall ' + n + ' für ' + x.kunde + ': ' + x.titel); return x;
}
const fallFuerKunde = x => ({ nr: x.nr, titel: x.titel, status: x.status, ursache: x.ursache, minuten: x.minuten, text: x.text, eroeffnet: x.eroeffnet, erledigt: x.erledigt });
const S500 = (v, n) => String(v == null ? '' : v).slice(0, n || 500);
function fernAbfrage(k, d, ip) {
  const fw = fern(k), quittiert = [];
  fw.kontakt = new Date().toISOString(); fw.ip = ip; fw.version = S500(d.version, 40);
  for (const e of (Array.isArray(d.ergebnisse) ? d.ergebnisse : []).slice(0, 100)) {
    const b = fw.befehle.find(x => x.id === e.id); if (!b) continue;
    const st = ['freigabe', 'laeuft', 'ok', 'fehler', 'abgelehnt'].includes(e.status) ? e.status : b.status;
    if (st !== b.status) log('Befehl ' + b.id + ' (' + k.nr + ', ' + b.name + '): ' + st + (e.text ? ' – ' + S500(e.text, 160) : ''));
    Object.assign(b, { status: st, text: S500(e.text), start: S500(e.start, 40), ende: S500(e.ende, 40) });
  }
  for (const e of (Array.isArray(d.sitzungen) ? d.sitzungen : []).slice(0, 20)) {
    if (!/^[\w-]{4,40}$/.test(String(e.id || ''))) continue;
    let s = fw.sitzungen.find(x => x.id === e.id); if (!s) { s = { id: e.id }; fw.sitzungen.unshift(s); log('Support-Sitzung ' + e.id + ' von ' + k.nr + ' freigegeben (' + S500(e.minuten, 4) + ' Min.)'); }
    const url = /^https?:\/\/[^\s"'<>]+\/support\/[\w-]+$/.test(String(e.url || '')) ? e.url : '';
    Object.assign(s, { fall: S500(e.fall, 20), rolle: S500(e.rolle, 20), minuten: +e.minuten || 0, start: S500(e.start, 40), bis: S500(e.bis, 40), status: S500(e.status, 20), angemeldet: S500(e.angemeldet, 40), ende: S500(e.ende, 40), grund: S500(e.grund, 200), ohneAdresse: !!e.ohneAdresse, url: e.status === 'offen' ? (url || s.url || '') : '' });
  }
  fw.sitzungen = fw.sitzungen.slice(0, 50);
  if (d.diagnose && typeof d.diagnose === 'object') {
    const id = k.nr + '-' + stempel() + '-' + crypto.randomBytes(2).toString('hex');
    writeJ(path.join(P.diagnosen, id + '.json'), { id, kunde: k.nr, eingang: new Date().toISOString(), diagnose: d.diagnose });
    fw.diagnosen.unshift({ id, zeit: new Date().toISOString(), anlass: S500(d.diagnose.anlass, 80) }); fw.diagnosen = fw.diagnosen.slice(0, 30);
    if (!fw.wunsch || d.diagnose.wunsch === fw.wunsch.id || /vom Kunden/.test(d.diagnose.anlass || '')) fw.wunsch = null;
    log('Diagnose von ' + k.nr + ' (' + S500(d.diagnose.anlass, 60) + ')');
  }
  for (const a of (Array.isArray(d.anfragen) ? d.anfragen : []).slice(0, 10)) {
    if (!/^[\w-]{4,40}$/.test(String(a.id || ''))) continue;
    if (!FAELLE.some(x => x.anfrage === a.id && x.kunde === k.nr)) fallAnlegen({ kunde: k.nr, titel: S500(a.text, 120).split('\n')[0], beschreibung: S500(a.text, 3000), kontakt: S500(a.kontakt, 200), quelle: 'anfrage', anfrage: a.id });
    quittiert.push(a.id);
  }
  const jetzt = Date.now();
  fw.befehle.forEach(b => { if (b.status === 'neu' && Date.parse(b.bis) < jetzt) { b.status = 'verfallen'; b.text = 'nicht abgeholt'; } });
  const raus = fw.befehle.filter(b => b.status === 'neu' || b.status === 'abgeholt').map(b => { b.status = 'abgeholt'; b.abgeholt = b.abgeholt || new Date().toISOString(); return b.signiert; });
  saveKunden();
  return { ok: true, befehle: raus, diagnose: fw.wunsch, faelle: FAELLE.filter(x => x.kunde === k.nr).slice(-100).map(fallFuerKunde), quittiert };
}

/* ---------- Auswertung der Meldungen ---------- */
function releases() { const r = {}; for (const k of ['stabil', 'test']) { const m = readJ(path.join(rel(C.releases), k + '.json'), null); if (m && m.version) r[k] = String(m.version); } return r; }
function neuer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
/* Änderungsprotokoll des Kunden: Die Zentrale merkt sich den gemeldeten Kopf der Hash-Kette (Nummer und Hash, keine
   Inhalte) als Anker. Der Server meldet beim nächsten Mal, welchen Hash der Eintrag an der Stelle des Ankers jetzt hat.
   Weicht er ab oder ist das Protokoll kürzer geworden, wurde nachträglich etwas verändert: Das bleibt als Bruch stehen,
   bis es in der Verwaltungsseite quittiert wird. */
function protokollAnkern(k, pk) {
  if (!pk || !(+pk.eintraege > 0) || !/^[0-9a-f]{64}$/.test(String(pk.kopf || ''))) return;
  const liste = Array.isArray(k.protokollAnker) ? k.protokollAnker : [], jetzt = new Date().toISOString();
  const alt = liste[0];
  let bruch = '';
  if (alt) {
    const bei = pk.bei || {}, ref = liste.find(a => a.n === +bei.n);
    if (+pk.eintraege < alt.n) bruch = 'Das Protokoll endet bei Eintrag ' + pk.eintraege + ', bestätigt war schon Eintrag ' + alt.n + ' (' + alt.zeit.slice(0, 10) + ').';
    else if (!bei.n) bruch = 'Der Server kennt den letzten Anker der Zentrale nicht (anker.json gelöscht oder Datenordner ersetzt).';
    else if (!ref) bruch = 'Der Server prüft gegen einen Anker (Eintrag ' + bei.n + '), den die Zentrale nicht ausgegeben hat.';
    else if (ref.h !== bei.h) bruch = 'Eintrag ' + bei.n + ' weicht vom Stand ab, den die Zentrale am ' + ref.zeit.slice(0, 10) + ' bestätigt hat.';
  }
  if (bruch && !(k.protokollBruch && k.protokollBruch.text === bruch)) { k.protokollBruch = { zeit: jetzt, text: bruch }; log('Kunde ' + k.nr + ': Änderungsprotokoll – ' + bruch); }
  if (!alt || alt.n !== +pk.eintraege || alt.h !== pk.kopf) k.protokollAnker = [{ n: +pk.eintraege, h: pk.kopf, zeit: jetzt }].concat(liste).slice(0, 60);
}
function warnungen(k, rl) {
  const w = [], jetzt = Date.now(), m = k.meldung;
  if (k.gesperrt) w.push(['grau', 'gesperrt']);
  if (k.protokollBruch) w.push(['rot', 'Änderungsprotokoll verändert: ' + k.protokollBruch.text]);
  if (!m) w.push(['gelb', 'noch keine Meldung']);
  else {
    const h = (jetzt - Date.parse(m.eingang)) / 3600e3, d = m.daten || {};
    if (h > 36) w.push(['rot', 'keine Meldung seit ' + (h > 72 ? Math.floor(h / 24) + ' Tagen' : Math.floor(h) + ' Stunden')]);
    const sb = /(\d{4}-\d{2}-\d{2})/.exec((d.sicherung && d.sicherung.letzte) || '');
    if (!sb) w.push(['rot', 'keine Sicherung gemeldet']); else if ((jetzt - Date.parse(sb[1])) / 864e5 > 2.5) w.push(['rot', 'letzte Sicherung ' + sb[1]]);
    if (d.update && /fehler|zurueck/i.test(d.update.ergebnis || '')) w.push(['rot', 'Update: ' + d.update.ergebnis + (d.update.meldung ? ' – ' + String(d.update.meldung).slice(0, 80) : '')]);
    if (d.nacht && d.nacht.ok === false) w.push(['gelb', 'Nachtprüfung mit Fehler']);
    if (d.protokoll && d.protokoll.ok === false) w.push(['rot', 'Änderungsprotokoll: ' + d.protokoll.befunde + ' Befund(e) bei der Prüfung auf dem Server']);
    if (d.zugang && d.zugang.modus !== 'aus' && d.zugang.zertTage != null && d.zugang.zertTage < 14) w.push(['rot', 'Zertifikat noch ' + d.zugang.zertTage + ' Tage']);
    if (d.zugang && d.zugang.modus === 'tunnel' && d.zugang.tunnel !== 'verbunden') w.push(['gelb', 'Tunnel ' + d.zugang.tunnel]);
    const pl = d.rechner && d.rechner.platte; if (pl && pl.gesamtGB && (pl.freiGB < 10 || pl.freiGB / pl.gesamtGB < 0.1)) w.push(['rot', 'Platte fast voll (' + pl.freiGB + ' GB frei)']);
    const soll = rl && rl[k.lizenz.kanal]; if (soll && d.version && neuer(soll, d.version) && h < 36) w.push(['gelb', 'Version ' + d.version + ', freigegeben ' + soll]);
  }
  const t = (Date.parse(k.lizenz.bis + 'T23:59:59') - jetzt) / 864e5;
  if (t < 0) w.push(['rot', 'Lizenz abgelaufen']); else if (t < 30) w.push(['gelb', 'Lizenz läuft in ' + Math.floor(t) + ' Tagen ab']);
  return w;
}
function verlauf(nr, n) { try { return fs.readFileSync(path.join(P.meldungen, nr + '.jsonl'), 'utf8').trim().split('\n').slice(-n).reverse().map(l => JSON.parse(l)); } catch (e) { return []; } }
function verlaufAnhaengen(nr, eintrag) {
  const f = path.join(P.meldungen, nr + '.jsonl');
  fs.appendFileSync(f, JSON.stringify(eintrag) + '\n');
  try { if (fs.statSync(f).size > 2e6) { const l = fs.readFileSync(f, 'utf8').trim().split('\n'); fs.writeFileSync(f, l.slice(-Math.floor(l.length / 2)).join('\n') + '\n'); } } catch (e) { /* egal */ }
}

/* ---------- Relay (Tunnel) ---------- */
function relayEintrag(k, aenderung) {
  const f = rel(C.relay), r = readJ(f, null);
  if (!r) throw new Error('relay.json nicht gefunden (' + f + '). Relay zuerst einrichten.');
  r.kunden = r.kunden || [];
  const e = r.kunden.find(x => x.name === k.nr);
  const n = aenderung(e, r); if (n && !e) r.kunden.push(n);
  writeJ(f, r);
}
function tunnelAnlegen(k) {
  if (!C.tunnelDomain || !C.relayAdresse) throw new Error('In zentrale.json fehlen tunnelDomain und relayAdresse.');
  const host = k.tunnelHost || (k.kurz + '.' + C.tunnelDomain), token = neuerSchluessel();
  relayEintrag(k, (e, r) => {
    if ((r.lokal || {})[host] || r.kunden.some(x => x.name !== k.nr && (x.hosts || []).includes(host))) throw new Error('Der Name ' + host + ' ist schon vergeben.');
    if (e) { e.token = sha(token); e.hosts = Array.from(new Set([host].concat(e.hosts || []))); e.gesperrt = !!k.gesperrt; return null; }
    return { name: k.nr, hosts: [host], token: sha(token), angelegt: new Date().toISOString().slice(0, 10), gesperrt: !!k.gesperrt };
  });
  k.tunnelHost = host; k.lizenz.stufen.tunnel = true; saveKunden(); log('Tunnel für ' + k.nr + ': ' + host);
  return { host, token, relay: C.relayAdresse };
}

/* ---------- HTTP-Helfer ---------- */
function send(res, code, body, typ, extra) { res.writeHead(code, Object.assign({ 'Content-Type': typ || 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }, extra || {})); res.end(body); }
const json = (res, code, v) => send(res, code, JSON.stringify(v), 'application/json; charset=utf-8');
const fail = (res, code, msg) => json(res, code, { error: { message: msg } });
function koerper(req, max) {
  return new Promise((ok, nein) => {
    const t = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { if (!req.zuGross) { req.zuGross = true; req.pause(); nein(Object.assign(new Error('Zu groß.'), { status: 413 })); } } else t.push(d); });
    req.on('end', () => ok(Buffer.concat(t))); req.on('error', nein);
  });
}
async function jsonKoerper(req, max) { try { return JSON.parse((await koerper(req, max)).toString('utf8').replace(/^\uFEFF/, '') || '{}'); } catch (e) { if (e.status) throw e; throw Object.assign(new Error('Kein gültiges JSON.'), { status: 400 }); } }
const ipOf = req => String((req.socket._parent || req.socket).remoteAddress || '').replace(/^::ffff:/, '');

/* ---------- Öffentlicher Teil ---------- */
async function kundeAus(req, res) {
  const a = /^HV\s+(\S+)\s+(\S+)$/.exec(String(req.headers.authorization || '')), k = a && KUNDEN.find(x => x.nr === a[1]);
  if (!k || !gleich(k.schluessel, sha(a[2]))) { await new Promise(z => setTimeout(z, 500)); fail(res, 401, 'Kundennummer oder Schlüssel unbekannt.'); return null; }
  if (k.gesperrt) { fail(res, 403, 'Dieser Zugang ist gesperrt. Bitte beim Hersteller melden.'); return null; }
  return k;
}
const BER = [];
async function oeffentlich(req, res) {
  const p = new URL(req.url, 'http://x').pathname, M = req.method;
  if (p === '/health') return send(res, 200, 'ok');
  if (p === '/' && M === 'GET') return send(res, 200, '<!doctype html><meta charset="utf-8"><title>Zentrale</title><body style="font-family:system-ui;margin:3em;color:#333"><h1>Hausverwaltung mit Wissen – Zentrale</h1><p>Updates, Lizenzen und Prüfberichte. Hier gibt es nichts anzuklicken.</p>', 'text/html; charset=utf-8');
  if (p === '/api/pruefbericht' && M === 'POST') {
    const jetzt = Date.now(); while (BER.length && jetzt - BER[0] > 3600e3) BER.shift();
    if (BER.length >= +C.berichteJeStunde) return fail(res, 429, 'Gerade zu viele Berichte. Bitte später erneut senden oder per E-Mail schicken.');
    const b = await jsonKoerper(req, 1e6);
    if (!b || typeof b !== 'object' || !b.rechner || !b.einstufung) return fail(res, 400, 'Das sieht nicht wie ein Prüfbericht aus.');
    BER.push(jetzt);
    const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15) + '-' + crypto.randomBytes(2).toString('hex');
    writeJ(path.join(P.berichte, id + '.json'), { id, eingang: new Date().toISOString(), ip: ipOf(req), bericht: b });
    log('Prüfbericht ' + id + ' von ' + ((b.absender && b.absender.firma) || 'ohne Namen') + ' (' + ipOf(req) + ')');
    return json(res, 200, { ok: true, nr: id });
  }
  if (p === '/api/fernwartung' && M === 'POST') {
    const k = await kundeAus(req, res); if (!k) return;
    return json(res, 200, fernAbfrage(k, await jsonKoerper(req, 2e6), ipOf(req)));
  }
  if (p === '/api/meldung' && M === 'POST') {
    const k = await kundeAus(req, res); if (!k) return;
    const d = await jsonKoerper(req, 256e3);
    k.meldung = { eingang: new Date().toISOString(), ip: ipOf(req), daten: d };
    protokollAnkern(k, d.protokoll);
    verlaufAnhaengen(k.nr, k.meldung); saveKunden();
    const rl = releases(), soll = rl[k.lizenz.kanal], hinweise = [];
    if (soll && d.version && neuer(soll, d.version)) hinweise.push('Version ' + soll + ' ist freigegeben; das nächtliche Update spielt sie ein.');
    const w = warnungen(k, rl).filter(x => x[0] === 'rot'); if (w.length) log('Meldung ' + k.nr + ': ' + w.map(x => x[1]).join(' · '));
    const an = (k.protokollAnker || [])[0];
    return json(res, 200, { ok: true, lizenz: signiere(k), hinweise, nachricht: k.nachricht || '', protokollAnker: an ? { n: an.n, h: an.h, zeit: an.zeit } : null });
  }
  if (p.startsWith('/updates/') && (M === 'GET' || M === 'HEAD')) {
    const name = decodeURIComponent(p.slice(9));
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return fail(res, 404, 'Nicht gefunden.');
    const f = path.join(rel(C.releases), name); let st; try { st = fs.statSync(f); } catch (e) { return fail(res, 404, 'Nicht gefunden.'); }
    if (!st.isFile()) return fail(res, 404, 'Nicht gefunden.');
    res.writeHead(200, { 'Content-Type': /\.json$/.test(name) ? 'application/json' : /\.zip$/.test(name) ? 'application/zip' : 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': /\.json$/.test(name) ? 'no-cache' : 'public, max-age=86400' });
    if (M === 'HEAD') return res.end();
    return fs.createReadStream(f).pipe(res);
  }
  if (p === '/api/modelle' && M === 'GET') return json(res, 200, readJ(P.modelle, { modelle: [] }));
  if (p === '/wbs-regeln.json' && M === 'GET') { const j = await wbsRegeln(); return j ? json(res, 200, j) : fail(res, 404, 'Kein WBS-Regelwerk hinterlegt.'); }
  return fail(res, 404, 'Nicht gefunden.');
}

/* ---------- Verwaltung (nur über SSH-Weiterleitung) ---------- */
const SITZ = new Map(), FEHL = [];
const keks = req => { const m = /(?:^|;\s*)hvz=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || ''); return m && SITZ.get(m[1]) > Date.now() ? m[1] : null; };
const STIL = '<style>body{font-family:system-ui,Segoe UI,sans-serif;margin:0;background:#f3f4f6;color:#1f2937}main{max-width:1180px;margin:24px auto;background:#fff;padding:24px 32px;border-radius:12px}table{border-collapse:collapse;width:100%;font-size:14px;margin:8px 0}th,td{border-bottom:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}tr.z{cursor:pointer}tr.z:hover{background:#f9fafb}label{display:block;margin:8px 0;font-size:14px}input:not([type=checkbox]),select,textarea{display:block;width:100%;max-width:520px;padding:6px 8px;font:inherit;border:1px solid #d1d5db;border-radius:6px}.g label{display:inline-block;margin-right:16px}button{background:#1f5fbf;color:#fff;border:0;border-radius:6px;padding:8px 14px;font:inherit;cursor:pointer;margin:4px 4px 4px 0}button.s{background:#e5e7eb;color:#111;padding:4px 10px;font-size:13px}.mu{color:#6b7280;font-size:13px}.box{background:#f0f7ff;border:1px solid #bcd;border-radius:8px;padding:10px 14px;margin:8px 0}code{background:#eef;padding:1px 4px;border-radius:4px;user-select:all}pre{background:#f6f6f6;padding:8px;font-size:12px;overflow:auto;max-height:360px}</style>';
const LOGIN = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zentrale – Anmelden</title>' + STIL + '<main style="max-width:420px"><h1>Zentrale</h1><form method="post" action="/login"><label>Anmeldeschlüssel<input name="schluessel" type="password" autofocus></label><button>Anmelden</button></form><p class="mu">Den Schlüssel erzeugt <code>node zentrale.js verwaltung-schluessel</code> auf dem Server.</p></main>';
const SEITE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zentrale</title>${STIL}<main>
<h1>Zentrale <span class="mu" style="font-size:14px;font-weight:400"><a href="/logout">abmelden</a></span></h1><p class="mu" id="rel"></p>
<h2>Kunden</h2><div id="kl">Lädt …</div>
<details><summary><b>Neuer Kunde</b></summary><label>Kurzname (für die Tunnel-Adresse)<input id="n_kurz" placeholder="musterverwaltung"></label><label>Name der Verwaltung<input id="n_name"></label><label>Kontakt<input id="n_kontakt"></label><input type="hidden" id="n_bericht"><button onclick="neu()">Anlegen</button> <span id="n_r"></span></details>
<h2>Fernwartung</h2><div id="fw">Lädt …</div>
<h2>Prüfberichte</h2><div id="bl">Lädt …</div>
<div id="dt" style="margin-top:28px"></div></main>
<script>
const H={'Content-Type':'application/json','X-HV':'1'},$=i=>document.getElementById(i),E=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(m,u,b){const r=await fetch(u,{method:m,headers:H,body:b?JSON.stringify(b):undefined});if(r.status==401){location.href='/login';throw new Error('Bitte anmelden')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&j.error.message)||r.status);return j}
const AMP={rot:'#c62828',gelb:'#b26a00',grau:'#777'},dt=s=>s?new Date(s).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'}):'–';
let U=null;
function stufen(s){return [['tunnel','T','Tunnel'],['wartung','W','Wartungsbefehle'],['support','S','Support-Sitzung']].map(x=>'<span title="'+x[2]+'" style="'+(s[x[0]]?'font-weight:700':'color:#bbb')+'">'+x[1]+'</span>').join(' ')}
async function load(){U=await api('GET','/api/uebersicht');
 $('rel').innerHTML='Freigegeben: stabil '+E(U.releases.stabil||'–')+' · test '+E(U.releases.test||'–')+' · öffentlich unter '+E(U.url)+(U.lizenzSchluessel?'':' · <b style="color:#c62828">Lizenzschlüssel fehlt (node zentrale.js schluessel)</b>')+(U.relay?'':' · ohne Relay');
 $('kl').innerHTML=U.kunden.length?'<table><tr><th>Nr.</th><th>Verwaltung</th><th>Version</th><th>Letzte Meldung</th><th>Lizenz bis</th><th>Stufen</th><th>Zustand</th></tr>'+U.kunden.map(k=>'<tr class="z" data-nr="'+E(k.nr)+'"><td>'+E(k.nr)+'</td><td>'+E(k.name)+'</td><td>'+E(k.version||'–')+'</td><td>'+dt(k.letzte)+(k.faelleOffen?'<br><b>'+k.faelleOffen+' Fall offen</b>':'')+'</td><td>'+E(k.bis)+'</td><td>'+stufen(k.stufen)+'</td><td>'+(k.warnungen.length?k.warnungen.map(w=>'<span style="color:'+AMP[w[0]]+'">● '+E(w[1])+'</span>').join('<br>'):'<span style="color:#2e7d32">● alles gut</span>')+'</td></tr>').join('')+'</table>':'<p class="mu">Noch keine Kunden.</p>';
 fwUebersicht();
 $('bl').innerHTML=U.berichte.length?'<table><tr><th>Eingang</th><th>Verwaltung</th><th>Rechner</th><th>Server</th><th>Zugang von außen</th><th>KI</th><th></th></tr>'+U.berichte.map(b=>'<tr><td>'+dt(b.eingang)+'</td><td>'+E(b.firma||'–')+(b.kontakt?'<br><span class="mu">'+E(b.kontakt)+'</span>':'')+'</td><td>'+E(b.rechner)+'</td><td>'+E(b.server)+'</td><td>'+E(b.zugang)+'</td><td>'+E(b.ki)+'</td><td><button class="s" data-b="'+E(b.id)+'">Ansehen</button><button class="s" data-neu="'+E(b.id)+'">Als Kunde</button></td></tr>').join('')+'</table>':'<p class="mu">Noch keine Prüfberichte.</p>'}
document.addEventListener('click',e=>{const t=e.target.closest('[data-nr],[data-b],[data-neu]');if(!t)return;if(t.dataset.b)return zeigBericht(t.dataset.b);if(t.dataset.neu)return neuAus(t.dataset.neu);if(t.dataset.nr)return zeigKunde(t.dataset.nr)});
function zugangstext(r){return '<div class="box">Für die Verwaltung (Benutzer und Server › Zentrale und Lizenz):<br>Adresse der Zentrale: <code>'+E(r.url)+'</code><br>Kundennummer: <code>'+E(r.nr)+'</code><br>Schlüssel: <code>'+E(r.schluessel)+'</code><br><span class="mu">Der Schlüssel ist nur jetzt sichtbar; gespeichert wird nur sein Hash.</span></div>'}
async function zeigKunde(nr){const k=await api('GET','/api/kunde/'+encodeURIComponent(nr)),L=k.lizenz,ck=(id,v)=>'<input type="checkbox" id="'+id+'"'+(v?' checked':'')+'>';
 $('dt').innerHTML='<h2>'+E(k.nr)+' · '+E(k.name)+'</h2><p class="mu">Kurzname '+E(k.kurz)+' · angelegt '+E(k.angelegt)+(k.tunnelHost?' · Tunnel '+E(k.tunnelHost):'')+'</p>'+
 '<label>Name<input id="k_name" value="'+E(k.name)+'"></label><label>Kontakt<input id="k_kontakt" value="'+E(k.kontakt)+'"></label>'+
 '<p><b>Gebuchte Stufen</b> (Grundpaket mit Ferndiagnose ist immer enthalten)</p><div class="g"><label>'+ck('k_tunnel',L.stufen.tunnel)+' Tunnel</label><label>'+ck('k_wartung',L.stufen.wartung)+' Wartungsbefehle</label><label>'+ck('k_support',L.stufen.support)+' Support-Sitzung</label></div>'+
 '<p><b>Gebuchte Bausteine</b> (Obergrenze; der Admin der Verwaltung kann darunter abschalten)</p><div class="g">'+[['fristen','Fristenübersicht'],['protokoll','Versammlungsprotokoll'],['inserate','Inserieren'],['ablage','Objektablage'],['zeit','Zeiterfassung']].map(x=>'<label>'+ck('k_m_'+x[0],!(L.module&&L.module[x[0]]===false))+' '+x[1]+'</label>').join('')+'</div>'+
 '<label>KI<select id="k_ki">'+[['auto','automatisch nach Hardware'],['cloud','Cloud-Anbindung'],['aus','aus']].map(o=>'<option value="'+o[0]+'"'+(L.ki==o[0]?' selected':'')+'>'+o[1]+'</option>').join('')+'</select></label>'+
 '<label>Update-Kanal<select id="k_kanal">'+['stabil','test'].map(o=>'<option'+(L.kanal==o?' selected':'')+'>'+o+'</option>').join('')+'</select></label>'+
 '<label>Lizenz gültig bis<input type="date" id="k_bis" value="'+E(L.bis)+'"></label>'+
 '<label>Nachricht an die Verwaltung (steht beim Admin unter „Zentrale und Lizenz“)<textarea id="k_nachricht" rows="2">'+E(k.nachricht)+'</textarea></label>'+
 '<label>Notiz (nur hier sichtbar)<textarea id="k_notiz" rows="2">'+E(k.notiz)+'</textarea></label>'+
 '<label>'+ck('k_gesperrt',k.gesperrt)+' gesperrt (Meldungen und Tunnel werden abgewiesen)</label>'+
 '<button id="k_sp">Speichern</button> <button class="s" id="k_sl">Neuer Schlüssel</button> <button class="s" id="k_tu">'+(k.tunnelHost?'Neuer Tunnel-Schlüssel':'Tunnel einrichten')+'</button><div id="k_r"></div>'+
 (k.protokollBruch?'<div style="border:1px solid #b42318;border-radius:8px;padding:8px 10px;margin:10px 0;color:#b42318"><b>Änderungsprotokoll verändert</b> ('+dt(k.protokollBruch.zeit)+'): '+E(k.protokollBruch.text)+'<br><span class="mu">Mit der Verwaltung klären (Wiederherstellung einer alten Sicherung? Eingriff in den Datenordner?), dann quittieren.</span> <button class="s" id="k_pq">Geklärt, quittieren</button></div>':'')+
 '<h3>Letzte Meldungen</h3>'+(k.verlauf.length?'<table><tr><th>Eingang</th><th>Version</th><th>Sicherung</th><th>Update</th><th>Zugang</th><th>Platte frei</th><th>KI-Stufe</th></tr>'+k.verlauf.map(m=>{const d=m.daten||{},r=d.rechner||{};return '<tr><td>'+dt(m.eingang)+'</td><td>'+E(d.version)+'</td><td>'+E(d.sicherung&&d.sicherung.letzte)+'</td><td>'+E(d.update?d.update.ergebnis+' '+(d.update.nach||''):'–')+'</td><td>'+E(d.zugang?d.zugang.modus+(d.zugang.zertTage!=null?' · Zert. '+d.zugang.zertTage+' T.':''):'–')+'</td><td>'+E(r.platte?r.platte.freiGB+' von '+r.platte.gesamtGB+' GB':'–')+'</td><td>'+E(r.kiStufe)+'</td></tr>'}).join('')+'</table>':'<p class="mu">Noch keine Meldung.</p>')+
 (k.meldung?'<details><summary>Letzte Meldung vollständig</summary><pre>'+E(JSON.stringify(k.meldung.daten,null,1))+'</pre></details>':'')+fwKunde(k);
 $('k_sp').onclick=async()=>{try{await api('PUT','/api/kunde/'+encodeURIComponent(nr),{name:$('k_name').value,kontakt:$('k_kontakt').value,nachricht:$('k_nachricht').value,notiz:$('k_notiz').value,gesperrt:$('k_gesperrt').checked,lizenz:{stufen:{tunnel:$('k_tunnel').checked,wartung:$('k_wartung').checked,support:$('k_support').checked},module:{fristen:$('k_m_fristen').checked,protokoll:$('k_m_protokoll').checked,inserate:$('k_m_inserate').checked,ablage:$('k_m_ablage').checked,zeit:$('k_m_zeit').checked},ki:$('k_ki').value,kanal:$('k_kanal').value,bis:$('k_bis').value}});$('k_r').innerHTML='<p>✓ gespeichert – die Verwaltung bekommt die neue Lizenz mit der nächsten Meldung.</p>';load()}catch(e){$('k_r').textContent=e.message}};
 if($('k_pq'))$('k_pq').onclick=async()=>{try{await api('PUT','/api/kunde/'+encodeURIComponent(nr),{protokollQuittiert:true});load();zeigKunde(nr)}catch(e){alert(e.message)}};
$('k_sl').onclick=async()=>{if(!confirm('Neuen Schlüssel erzeugen? Der alte gilt sofort nicht mehr; die Verwaltung muss den neuen eintragen.'))return;try{$('k_r').innerHTML=zugangstext(await api('POST','/api/kunde/'+encodeURIComponent(nr)+'/schluessel'))}catch(e){$('k_r').textContent=e.message}};
 $('k_tu').onclick=async()=>{try{const r=await api('POST','/api/kunde/'+encodeURIComponent(nr)+'/tunnel');$('k_r').innerHTML='<div class="box">In der Software unter <b>Zugang von außen › Tunnel</b> eintragen:<br>Adresse: <code>'+E(r.host)+'</code><br>Relay der Zentrale: <code>'+E(r.relay)+'</code><br>Zugangsschlüssel: <code>'+E(r.token)+'</code><br><span class="mu">Nur jetzt sichtbar. Die Stufe Tunnel ist damit gebucht.</span></div>';load()}catch(e){$('k_r').textContent=e.message}};
 fwKnoepfe(k);$('dt').scrollIntoView()}
const BST={neu:'bereit',abgeholt:'abgeholt',freigabe:'wartet auf Freigabe beim Kunden',laeuft:'läuft',ok:'erledigt',fehler:'Fehler',abgelehnt:'abgelehnt',verfallen:'verfallen'};
function fwUebersicht(){const f=U.faelle,s=U.sitzungen,a=U.abrechnung;
 $('fw').innerHTML=(s.length?'<div class="box"><b>Offene Support-Sitzungen</b><br>'+s.map(x=>E(x.kunde+' · '+x.name)+' bis '+dt(x.bis)+(x.fall?' · Fall '+E(x.fall):'')+' · '+(x.url?'<a href="'+E(x.url)+'" target="_blank" rel="noopener">Sitzung öffnen</a> (PIN vom Kunden am Telefon)':'<span style="color:#c62828">ohne Adresse von außen</span>')).join('<br>')+'</div>':'')+
 '<h3>Offene Fälle</h3>'+(f.length?'<table><tr><th>Fall</th><th>Kunde</th><th>Thema</th><th>Eröffnet</th><th>Quelle</th></tr>'+f.map(x=>'<tr class="z" data-nr="'+E(x.kunde)+'"><td>'+E(x.nr)+'</td><td>'+E(x.kunde+' '+x.name)+'</td><td>'+E(x.titel)+'</td><td>'+dt(x.eroeffnet)+'</td><td>'+(x.quelle=='anfrage'?'Anfrage des Kunden':'Zentrale')+'</td></tr>').join('')+'</table>':'<p class="mu">Keine offenen Fälle.</p>')+
 (a.length?'<details><summary>Abrechnung (erledigte kostenpflichtige Fälle je Monat)</summary><table><tr><th>Monat</th><th>Kunde</th><th>Fälle</th><th>Minuten</th></tr>'+a.map(x=>'<tr><td>'+E(x.monat)+'</td><td>'+E(x.kunde)+'</td><td>'+x.faelle+'</td><td>'+x.minuten+'</td></tr>').join('')+'</table></details>':'')}
function fwKunde(k){const fw=k.fern||{befehle:[],sitzungen:[],diagnosen:[]},S=k.lizenz.stufen,of=k.faelle.filter(x=>x.status=='offen'),U2=k.ursachen;
 return '<h3>Fernwartung</h3><p class="mu">Letzte Abfrage des Servers: '+dt(fw.kontakt)+(fw.version?' · Version '+E(fw.version):'')+'</p>'+
 '<p><b>Ferndiagnose</b> (Grundpreis) <button class="s" id="f_dia">Diagnose anfordern</button>'+(fw.wunsch?' <span class="mu">angefordert '+dt(fw.wunsch.zeit)+'</span>':'')+'</p>'+(fw.diagnosen.length?'<p>'+fw.diagnosen.slice(0,8).map(d=>'<button class="s" data-dia="'+E(d.id)+'">'+dt(d.zeit)+' · '+E(d.anlass)+'</button>').join(' ')+'</p>':'')+
 '<p><b>Wartungsbefehl</b>'+(S.wartung?'':' <span class="mu">(Stufe nicht gebucht)</span>')+'</p><div class="g"><select id="f_bef"'+(S.wartung?'':' disabled')+' style="display:inline-block;width:auto">'+Object.entries(k.befehlNamen).map(b=>'<option value="'+b[0]+'">'+E(b[1])+'</option>').join('')+'</select> <select id="f_bfall" style="display:inline-block;width:auto"><option value="">ohne Fall</option>'+of.map(x=>'<option>'+E(x.nr)+'</option>').join('')+'</select> <button id="f_bs"'+(S.wartung?'':' disabled')+'>Befehl senden</button></div>'+
 (fw.befehle.length?'<table><tr><th>Ausgestellt</th><th>Befehl</th><th>Fall</th><th>Stand</th><th>Ergebnis</th></tr>'+fw.befehle.slice(0,15).map(b=>'<tr><td>'+dt(b.ausgestellt)+'</td><td>'+E(b.name)+'</td><td>'+E(b.fall||'–')+'</td><td>'+E(BST[b.status]||b.status)+'</td><td class="mu">'+E(b.text)+'</td></tr>').join('')+'</table>':'')+
 '<p><b>Support-Sitzungen</b>'+(S.support?'':' <span class="mu">(Stufe nicht gebucht)</span>')+' <span class="mu">– gibt der Kunde frei; der Link erscheint hier, die PIN nennt er am Telefon.</span></p>'+(fw.sitzungen.length?'<table><tr><th>Freigegeben</th><th>bis</th><th>Fall</th><th>Rechte</th><th>Stand</th><th></th></tr>'+fw.sitzungen.slice(0,10).map(s=>'<tr><td>'+dt(s.start)+'</td><td>'+dt(s.bis)+'</td><td>'+E(s.fall||'–')+'</td><td>'+E(s.rolle)+'</td><td>'+E(s.status)+(s.angemeldet?' · angemeldet '+dt(s.angemeldet):'')+(s.grund?' · '+E(s.grund):'')+'</td><td>'+(s.status=='offen'&&s.url?'<a href="'+E(s.url)+'" target="_blank" rel="noopener">öffnen</a>':s.status=='offen'&&s.ohneAdresse?'<span style="color:#c62828">ohne Adresse von außen</span>':'')+'</td></tr>').join('')+'</table>':'<p class="mu">Keine.</p>')+
 '<h3>Fälle</h3><div class="g"><input id="f_neu" placeholder="Thema des neuen Falls" style="display:inline-block;width:60%"> <button class="s" id="f_na">Fall anlegen</button></div>'+(k.faelle.length?'<table><tr><th>Fall</th><th>Thema / Text an den Kunden</th><th>Ursache</th><th>Min.</th><th>Stand</th><th></th></tr>'+k.faelle.map(x=>'<tr data-fall="'+E(x.nr)+'"><td>'+E(x.nr)+'<br><span class="mu">'+dt(x.eroeffnet)+'</span></td><td><input data-f="titel" value="'+E(x.titel)+'">'+(x.beschreibung?'<div class="mu">'+E(x.beschreibung)+(x.kontakt?'<br>Rückruf: '+E(x.kontakt):'')+'</div>':'')+'<textarea data-f="text" rows="2" placeholder="Text für den Kunden">'+E(x.text)+'</textarea><textarea data-f="notiz" rows="1" placeholder="Notiz (nur hier)">'+E(x.notiz)+'</textarea></td><td><select data-f="ursache">'+Object.entries(U2).map(u=>'<option value="'+u[0]+'"'+(x.ursache==u[0]?' selected':'')+'>'+E(u[1])+'</option>').join('')+'</select></td><td><input data-f="minuten" type="number" min="0" value="'+E(x.minuten)+'" style="width:70px"></td><td><select data-f="status"><option'+(x.status=='offen'?' selected':'')+'>offen</option><option'+(x.status=='erledigt'?' selected':'')+'>erledigt</option></select></td><td><button class="s" data-fs="'+E(x.nr)+'">Speichern</button></td></tr>').join('')+'</table>':'<p class="mu">Noch keine Fälle.</p>')+'<div id="f_r"></div>'}
function fwKnoepfe(k){const nr=k.nr,r=t=>$('f_r').innerHTML='<p>'+E(t)+'</p>',neu=()=>zeigKunde(nr);
 $('f_dia').onclick=async()=>{try{await api('POST','/api/kunde/'+nr+'/diagnose');r('Diagnose angefordert – kommt mit der nächsten Abfrage des Servers (höchstens zwei Minuten).');neu()}catch(e){r(e.message)}};
 $('f_bs').onclick=async()=>{const b=$('f_bef');if(!confirm('Befehl „'+b.options[b.selectedIndex].text+'“ an '+nr+' senden? Der Kunde sieht ihn.'))return;try{await api('POST','/api/kunde/'+nr+'/befehl',{befehl:b.value,fall:$('f_bfall').value});neu()}catch(e){r(e.message)}};
 $('f_na').onclick=async()=>{try{await api('POST','/api/fall',{kunde:nr,titel:$('f_neu').value});neu();load()}catch(e){r(e.message)}};
 document.querySelectorAll('[data-dia]').forEach(b=>b.onclick=async()=>{const d=await api('GET','/api/diagnose/'+b.dataset.dia);$('f_r').innerHTML='<pre>'+E(JSON.stringify(d.diagnose,null,1))+'</pre>'});
 document.querySelectorAll('[data-fs]').forEach(b=>b.onclick=async()=>{const tr=b.closest('tr'),v={};tr.querySelectorAll('[data-f]').forEach(i=>v[i.dataset.f]=i.value);try{await api('PUT','/api/fall/'+b.dataset.fs,v);r('Fall '+b.dataset.fs+' gespeichert.');load()}catch(e){r(e.message)}})}
async function zeigBericht(id){const b=await api('GET','/api/bericht/'+encodeURIComponent(id)),d=b.bericht||{},e=d.einstufung||{},r=d.rechner||{},a=d.absender||{};
 $('dt').innerHTML='<h2>Prüfbericht '+E(id)+'</h2><p>'+E(a.firma||'ohne Namen')+(a.kontakt?' · '+E(a.kontakt):'')+' · Rechner '+E(r.name)+' · '+E(r.os)+' · eingegangen '+dt(b.eingang)+'</p><p><b>Als Server:</b> '+E(e.server)+'<br><b>Zugang von außen:</b> '+E(e.zugang)+'<br><b>KI:</b> '+E(e.ki)+'</p>'+
 '<table><tr><th>Bereich</th><th>Punkt</th><th>Wert</th><th>Hinweis</th></tr>'+(d.ergebnisse||[]).map(x=>'<tr><td>'+E(x.bereich)+'</td><td>'+E(x.punkt)+'</td><td style="color:'+(x.status=='problem'?AMP.rot:x.status=='hinweis'?AMP.gelb:'#2e7d32')+'">'+E(x.wert)+'</td><td class="mu">'+E(x.text)+'</td></tr>').join('')+'</table><details><summary>Vollständig</summary><pre>'+E(JSON.stringify(d,null,1))+'</pre></details>';$('dt').scrollIntoView()}
async function neuAus(id){const b=await api('GET','/api/bericht/'+encodeURIComponent(id)),a=(b.bericht&&b.bericht.absender)||{},f=a.firma||'';$('n_name').value=f;$('n_kontakt').value=a.kontakt||'';$('n_kurz').value=f.toLowerCase().replace(/ä/g,'ae').replace(/ö/g,'oe').replace(/ü/g,'ue').replace(/ß/g,'ss').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,30);$('n_bericht').value=id;$('n_kurz').closest('details').open=true;$('n_name').focus()}
async function neu(){try{const r=await api('POST','/api/kunde',{kurz:$('n_kurz').value,name:$('n_name').value,kontakt:$('n_kontakt').value,bericht:$('n_bericht').value});$('n_r').innerHTML=zugangstext(r);['n_kurz','n_name','n_kontakt','n_bericht'].forEach(i=>$(i).value='');load()}catch(e){$('n_r').textContent=e.message}}
load().catch(e=>$('kl').textContent=e.message);setInterval(()=>load().catch(()=>{}),60000);
</script>`;
/* Abrechnung: kostenpflichtige Fälle je Kunde und Monat (Ursache nicht Softwarefehler) */
function abrechnung() {
  const r = {};
  for (const x of FAELLE) if (x.status === 'erledigt' && x.ursache !== 'software' && x.ursache !== 'offen') { const key = x.kunde + ' ' + String(x.erledigt).slice(0, 7); (r[key] = r[key] || { kunde: x.kunde, monat: String(x.erledigt).slice(0, 7), faelle: 0, minuten: 0 }); r[key].faelle++; r[key].minuten += +x.minuten || 0; }
  return Object.values(r).sort((a, b) => b.monat.localeCompare(a.monat) || a.kunde.localeCompare(b.kunde)).slice(0, 60);
}
function berichtListe() {
  return fs.readdirSync(P.berichte).filter(f => /\.json$/.test(f)).sort().reverse().slice(0, 100).map(f => {
    const b = readJ(path.join(P.berichte, f), {}), d = b.bericht || {}, e = d.einstufung || {}, a = d.absender || {};
    return { id: b.id, eingang: b.eingang, firma: a.firma || '', kontakt: a.kontakt || '', rechner: (d.rechner && d.rechner.name) || '', server: e.server || '', zugang: e.zugang || '', ki: e.ki || '' };
  });
}
async function verwaltung(req, res) {
  const u = new URL(req.url, 'http://x'), p = u.pathname, M = req.method;
  if (p === '/login' && M === 'GET') return send(res, 200, LOGIN, 'text/html; charset=utf-8');
  if (p === '/login' && M === 'POST') {
    const jetzt = Date.now(); while (FEHL.length && jetzt - FEHL[0] > 900e3) FEHL.shift();
    const v = readJ(P.verwaltung, null), s = new URLSearchParams((await koerper(req, 4096)).toString()).get('schluessel') || '';
    if (FEHL.length >= 10 || !v || !gleich(v.schluessel, sha(s))) { FEHL.push(jetzt); await new Promise(z => setTimeout(z, 1000)); log('Verwaltung: Anmeldung abgelehnt'); return send(res, 401, LOGIN.replace('<form', '<p style="color:#c62828">' + (v ? 'Schlüssel falsch.' : 'Noch kein Schlüssel: node zentrale.js verwaltung-schluessel') + '</p><form'), 'text/html; charset=utf-8'); }
    const t = crypto.randomBytes(24).toString('base64url'); SITZ.set(t, jetzt + 12 * 3600e3); log('Verwaltung: angemeldet');
    return send(res, 302, '', 'text/plain', { Location: '/', 'Set-Cookie': 'hvz=' + t + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200' });
  }
  const t = keks(req);
  if (p === '/logout') { if (t) SITZ.delete(t); return send(res, 302, '', 'text/plain', { Location: '/login', 'Set-Cookie': 'hvz=; Path=/; Max-Age=0' }); }
  if (!t) return p.startsWith('/api/') ? fail(res, 401, 'Bitte anmelden.') : send(res, 302, '', 'text/plain', { Location: '/login' });
  if (p === '/' && M === 'GET') return send(res, 200, SEITE, 'text/html; charset=utf-8', { 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'" });
  if (!p.startsWith('/api/')) return fail(res, 404, 'Nicht gefunden.');
  if (M !== 'GET' && req.headers['x-hv'] !== '1') return fail(res, 403, 'Anfrage abgelehnt.');
  if (p === '/api/uebersicht' && M === 'GET') {
    const rl = releases();
    return json(res, 200, {
      url: basisUrl(), releases: rl, lizenzSchluessel: !!lizenzKey(), relay: fs.existsSync(rel(C.relay)),
      kunden: KUNDEN.map(k => ({ nr: k.nr, name: k.name, faelleOffen: FAELLE.filter(x => x.kunde === k.nr && x.status === 'offen').length, kontakt: k.fern && k.fern.kontakt, version: k.meldung && k.meldung.daten && k.meldung.daten.version, letzte: k.meldung && k.meldung.eingang, bis: k.lizenz.bis, stufen: k.lizenz.stufen, warnungen: warnungen(k, rl) }))
        .sort((a, b) => (b.warnungen.some(w => w[0] === 'rot') - a.warnungen.some(w => w[0] === 'rot')) || a.nr.localeCompare(b.nr)),
      berichte: berichtListe(),
      faelle: FAELLE.filter(x => x.status === 'offen').map(x => Object.assign({ name: (KUNDEN.find(k => k.nr === x.kunde) || {}).name || '' }, x)),
      sitzungen: KUNDEN.flatMap(k => ((k.fern && k.fern.sitzungen) || []).filter(s => s.status === 'offen').map(s => Object.assign({ kunde: k.nr, name: k.name }, s))),
      abrechnung: abrechnung()
    });
  }
  let m;
  if ((m = /^\/api\/bericht\/([\w-]+)$/.exec(p)) && M === 'GET') { const b = readJ(path.join(P.berichte, m[1] + '.json'), null); return b ? json(res, 200, b) : fail(res, 404, 'Nicht gefunden.'); }
  if (p === '/api/kunde' && M === 'POST') { try { return json(res, 200, kundeAnlegen(await jsonKoerper(req, 16384))); } catch (e) { return fail(res, e.status || 400, e.message); } }
  if ((m = /^\/api\/diagnose\/([\w-]+)$/.exec(p)) && M === 'GET') { const d = readJ(path.join(P.diagnosen, m[1] + '.json'), null); return d ? json(res, 200, d) : fail(res, 404, 'Nicht gefunden.'); }
  if (p === '/api/fall' && M === 'POST') {
    try { const j = await jsonKoerper(req, 16384), k = KUNDEN.find(x => x.nr === j.kunde); if (!k) throw new Error('Unbekannter Kunde.'); if (!String(j.titel || '').trim()) throw new Error('Thema fehlt.');
      return json(res, 200, fallAnlegen({ kunde: k.nr, titel: S500(j.titel, 200).trim() })); } catch (e) { return fail(res, e.status || 400, e.message); }
  }
  if ((m = /^\/api\/fall\/(F\d+)$/.exec(p)) && M === 'PUT') {
    const x = FAELLE.find(y => y.nr === m[1]); if (!x) return fail(res, 404, 'Unbekannter Fall.');
    try { const j = await jsonKoerper(req, 16384);
      if (j.ursache !== undefined) { if (!URSACHEN[j.ursache]) throw new Error('Unbekannte Ursache.'); x.ursache = j.ursache; }
      if (j.status !== undefined) { if (!['offen', 'erledigt'].includes(j.status)) throw new Error('Stand: offen oder erledigt.'); if (j.status === 'erledigt' && x.ursache === 'offen') throw new Error('Vor dem Abschluss bitte die Ursache festlegen.'); x.erledigt = j.status === 'erledigt' ? (x.erledigt || new Date().toISOString()) : ''; x.status = j.status; }
      if (j.minuten !== undefined) x.minuten = Math.max(0, Math.min(100000, Math.round(+j.minuten || 0)));
      ['titel', 'text', 'notiz'].forEach(f => { if (j[f] !== undefined) x[f] = S500(j[f], 2000); });
      saveFaelle(); log('Fall ' + x.nr + ': ' + x.status + ', ' + x.ursache + ', ' + x.minuten + ' Min.'); return json(res, 200, x);
    } catch (e) { return fail(res, e.status || 400, e.message); }
  }
  if ((m = /^\/api\/kunde\/(K\d+)\/(befehl|diagnose)$/.exec(p)) && M === 'POST') {
    const k = KUNDEN.find(x => x.nr === m[1]); if (!k) return fail(res, 404, 'Unbekannter Kunde.');
    try {
      if (m[2] === 'befehl') return json(res, 200, Object.assign({}, befehlAnlegen(k, await jsonKoerper(req, 4096)), { signiert: undefined }));
      fern(k).wunsch = { id: 'D' + Date.now().toString(36), zeit: new Date().toISOString() }; saveKunden(); log('Diagnose bei ' + k.nr + ' angefordert');
      return json(res, 200, { ok: true });
    } catch (e) { return fail(res, e.status || 400, e.message); }
  }
  if ((m = /^\/api\/kunde\/(K\d+)(\/schluessel|\/tunnel)?$/.exec(p))) {
    const k = KUNDEN.find(x => x.nr === m[1]); if (!k) return fail(res, 404, 'Unbekannter Kunde.');
    try {
      if (!m[2] && M === 'GET') { const o = Object.assign({}, k, { verlauf: verlauf(k.nr, 20), faelle: FAELLE.filter(x => x.kunde === k.nr).slice(-50).reverse(), befehlNamen: BEFEHLE, ursachen: URSACHEN }); delete o.schluessel; if (o.fern) o.fern = Object.assign({}, o.fern, { befehle: o.fern.befehle.map(b => { const c = Object.assign({}, b); delete c.signiert; return c; }) }); return json(res, 200, o); }
      if (!m[2] && M === 'PUT') {
        const j = await jsonKoerper(req, 32768), L = j.lizenz || {};
        if (L.kanal && !['stabil', 'test'].includes(L.kanal)) throw new Error('Kanal: stabil oder test.');
        if (L.ki && !['auto', 'cloud', 'aus'].includes(L.ki)) throw new Error('Unbekannte KI-Einstellung.');
        if (L.bis && !/^\d{4}-\d{2}-\d{2}$/.test(L.bis)) throw new Error('Datum im Format JJJJ-MM-TT.');
        ['name', 'kontakt', 'notiz', 'nachricht'].forEach(f => { if (j[f] !== undefined) k[f] = String(j[f]).slice(0, 2000); });
        if (j.protokollQuittiert && k.protokollBruch) { log('Kunde ' + k.nr + ': Bruch im Änderungsprotokoll quittiert (' + k.protokollBruch.text + ')'); k.protokollGeklaert = (k.protokollGeklaert || []).concat([Object.assign({ quittiert: new Date().toISOString() }, k.protokollBruch)]).slice(-20); k.protokollBruch = null; }
        if (L.stufen) for (const s of ['tunnel', 'wartung', 'support']) k.lizenz.stufen[s] = !!L.stufen[s];
        if (L.module) { k.lizenz.module = k.lizenz.module || {}; for (const b of BAUSTEINE) if (L.module[b] !== undefined) k.lizenz.module[b] = !!L.module[b]; }
        ['ki', 'kanal', 'bis'].forEach(f => { if (L[f]) k.lizenz[f] = L[f]; });
        if (j.gesperrt !== undefined && !!j.gesperrt !== k.gesperrt) {
          k.gesperrt = !!j.gesperrt;
          if (k.tunnelHost) try { relayEintrag(k, e => { if (e) e.gesperrt = k.gesperrt; return null; }); } catch (e) { log('Relay: ' + e.message); }
        }
        saveKunden(); log('Kunde geändert: ' + k.nr + (k.gesperrt ? ' (gesperrt)' : ''));
        return json(res, 200, { ok: true });
      }
      if (m[2] === '/schluessel' && M === 'POST') { const s = neuerSchluessel(); k.schluessel = sha(s); saveKunden(); log('Neuer Schlüssel: ' + k.nr); return json(res, 200, { nr: k.nr, schluessel: s, url: basisUrl() }); }
      if (m[2] === '/tunnel' && M === 'POST') return json(res, 200, tunnelAnlegen(k));
    } catch (e) { return fail(res, e.status || 400, e.message); }
  }
  return fail(res, 404, 'Nicht gefunden.');
}

/* ---------- Start ---------- */
const sicher = h => (req, res) => h(req, res).catch(e => { if (!res.headersSent) { if (req.zuGross) res.setHeader('Connection', 'close'); fail(res, e.status || 500, e.status ? e.message : 'Interner Fehler.'); } if (!e.status) log('Fehler ' + req.method + ' ' + req.url + ': ' + (e.stack || e.message)); });
function zugangModul() {
  for (const f of [path.join(__dirname, 'zugang.js'), path.join(__dirname, '..', '..', 'server', 'zugang.js')]) if (fs.existsSync(f)) return require(f);
  throw new Error('zugang.js fehlt: aus server/ neben zentrale.js kopieren.');
}
const serve = sicher(oeffentlich);
if (C.domain) {
  writeJ(path.join(DIR, 'zugang.json'), { modus: 'direkt', domain: C.domain, mail: C.mail, ca: C.ca, caUrl: C.caUrl, httpsPort: C.httpsPort, aussenPort: C.aussenPort, httpPort: C.httpPort, bind: C.bind });
  zugangModul().create({ dataDir: DIR, log: m => log(m), audit: (w, a, d) => log(a + (d ? ' ' + d : '')), handler: serve }).start();
  log('Zentrale ' + basisUrl() + ' (Zertifikat in ' + path.join(DIR, 'zugang') + ')');
} else {
  http.createServer(serve).listen(C.httpPort, C.bind, () => log('Zentrale ohne Domain, nur http auf ' + C.bind + ':' + C.httpPort + ' (Test)'));
}
const vw = http.createServer(sicher(verwaltung));
vw.listen(C.verwaltungPort, C.verwaltungBind, () => log('Verwaltung auf http://' + C.verwaltungBind + ':' + C.verwaltungPort + (C.verwaltungBind === '127.0.0.1' ? ' (per SSH: ssh -L ' + C.verwaltungPort + ':127.0.0.1:' + C.verwaltungPort + ' <server>)' : '')));
if (!fs.existsSync(P.verwaltung)) log('Hinweis: noch kein Anmeldeschlüssel – node zentrale.js verwaltung-schluessel');
if (!lizenzKey()) log('Hinweis: noch kein Lizenzschlüssel – node zentrale.js schluessel (Lizenzen gehen sonst unsigniert hinaus)');
fs.watchFile(P.kunden, { interval: 5000 }, (a, b) => { if (a.mtimeMs !== b.mtimeMs) { const n = readJ(P.kunden, null); if (n && JSON.stringify(n) !== JSON.stringify(KUNDEN)) { KUNDEN = n; log('Kundenliste neu geladen'); } } });
