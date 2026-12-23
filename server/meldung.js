'use strict';
/* Hausverwaltung – Verbindung zur Zentrale des Herstellers.
   Einmal je Nacht (nach dem Update-Fenster, zwischen 4 und 6 Uhr) meldet der Server seinen technischen Zustand:
   Version, Rechnerwerte, letzte Sicherung, Ergebnis von Update und Nachtprüfung, Zugang von außen, Zahl der Benutzer.
   Keine Kundendaten: keine Namen, keine Adressen, keine Dokumente. Der Admin sieht unter /zentrale genau, was gesendet wird.
   Die Antwort enthält die Lizenz (von der Zentrale mit Ed25519 signiert). Sie zeigt gebuchte Stufen an und sperrt nie
   den Zugriff auf die eigenen Daten.
   Einstellungen und Stand in <daten>/zentrale.json; der öffentliche Lizenzschlüssel liegt als lizenz-oeffentlich.pem neben dieser Datei. */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const DEF = { url: '', kunde: '', schluessel: '', an: true };
const STUFEN = [['tunnel', 'Tunnel über die Zentrale'], ['wartung', 'Wartungsbefehle aus der Zentrale'], ['support', 'Support-Sitzung nach Freigabe']];
/* Fachliche Bausteine der App (Schritt 7, 23.12.2026): die Lizenz nennt, welche gebucht sind; fehlt die Angabe, gelten alle als gebucht */
const MODULE = [['fristen', 'Fristenübersicht'], ['protokoll', 'Versammlungsprotokoll'], ['inserate', 'Inserieren'], ['ablage', 'Objektablage'], ['zeit', 'Zeiterfassung']];
const modAlle = () => MODULE.map(([k, name]) => ({ k, name, gebucht: true }));

function kiStufe(ramGB, kerne) { return ramGB >= 32 && kerne >= 12 ? 2 : ramGB >= 16 && kerne >= 6 ? 1 : 0; }
const okUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.hostname)); } catch (e) { return false; } };

function create(o) {
  const DATA = o.dataDir, log = o.log || console.log, audit = o.audit || (() => {});
  const F = path.join(DATA, 'zentrale.json');
  const PUB = o.schluesselDatei || path.join(__dirname, 'lizenz-oeffentlich.pem');
  const read = () => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch (e) { return {}; } };
  const write = v => { fs.writeFileSync(F + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(F + '.tmp', F); };
  const alt = read();
  let S = Object.assign({}, DEF, { url: o.vorgabeUrl || '' }, alt);
  let ST = Object.assign({ letzte: '', versuch: '', fehler: '', hinweise: [], nachricht: '', lizenz: null }, alt.stand || {});
  const save = () => write(Object.assign({}, S, { stand: ST }));
  if (!alt.url && S.url) save(); // Vorgabe aus config.json festhalten (Update.ps1 liest die Adresse hier)

  /* --- Lizenz prüfen --- */
  function lizenz() {
    const L = ST.lizenz;
    if (!L || !L.daten) return { zustand: 'keine', text: 'Noch keine Lizenz von der Zentrale erhalten.', module: modAlle() };
    let d; try { d = JSON.parse(Buffer.from(L.daten, 'base64url').toString('utf8')); } catch (e) { return { zustand: 'falsch', text: 'Lizenz nicht lesbar.', module: modAlle() }; }
    let sig = 'ungeprueft';
    try { const k = crypto.createPublicKey(fs.readFileSync(PUB)); sig = L.signatur && crypto.verify(null, Buffer.from(L.daten), k, Buffer.from(L.signatur, 'base64url')) ? 'ok' : 'falsch'; } catch (e) { sig = fs.existsSync(PUB) ? 'falsch' : 'ungeprueft'; }
    const stufen = STUFEN.map(([k, name]) => ({ k, name, gebucht: !!(d.stufen && d.stufen[k]) }));
    const module = MODULE.map(([k, name]) => ({ k, name, gebucht: !(d.module && d.module[k] === false) }));
    const r = { daten: d, stufen, module, signatur: sig, kundePasst: !S.kunde || d.kunde === S.kunde, tage: d.bis ? Math.floor((Date.parse(d.bis + 'T23:59:59') - Date.now()) / 864e5) : null };
    if (sig === 'falsch') return Object.assign(r, { zustand: 'falsch', module: modAlle(), text: 'Die Signatur der Lizenz stimmt nicht. Bitte die Zentrale anrufen.' });
    if (!r.kundePasst) return Object.assign(r, { zustand: 'falsch', module: modAlle(), text: 'Die Lizenz gehört zu einer anderen Kundennummer.' });
    if (r.tage !== null && r.tage < 0) return Object.assign(r, { zustand: 'abgelaufen', text: 'Die Lizenz ist abgelaufen. Alles läuft weiter; gebuchte Zusatzstufen ruhen bis zur Verlängerung.' });
    return Object.assign(r, { zustand: 'gueltig', text: sig === 'ok' ? 'Lizenz gültig und von der Zentrale signiert.' : 'Lizenz gültig (Signatur nicht prüfbar: lizenz-oeffentlich.pem fehlt).' });
  }
  const gebucht = k => { const l = lizenz(); return l.zustand === 'gueltig' && l.stufen.some(s => s.k === k && s.gebucht); };

  /* --- Meldung --- */
  function rechner() {
    const ram = os.totalmem() / 2 ** 30, kerne = os.cpus().length;
    let platte = null; try { const s = fs.statfsSync(DATA); platte = { gesamtGB: Math.round(s.blocks * s.bsize / 2 ** 30), freiGB: Math.round(s.bavail * s.bsize / 2 ** 30) }; } catch (e) { /* ältere Laufzeit */ }
    return { system: os.type() + ' ' + os.release(), prozessor: (os.cpus()[0] || {}).model || '', kerne, ramGB: Math.round(ram), ramFreiGB: Math.round(os.freemem() / 2 ** 30), platte, laufzeitStd: Math.round(os.uptime() / 3600), node: process.version, kiStufe: kiStufe(Math.round(ram), kerne) };
  }
  function vorschau() {
    let extra = {}; try { extra = o.bericht ? o.bericht() : {}; } catch (e) { extra = { fehler: e.message }; }
    return Object.assign({ kunde: S.kunde, version: o.version || '', zeit: new Date().toISOString(), rechner: rechner() }, extra);
  }
  let laeuft = null;
  async function melden(wer) {
    if (laeuft) return laeuft;
    laeuft = (async () => {
      if (!okUrl(S.url)) throw new Error('Adresse der Zentrale fehlt oder ist ungültig.');
      if (!S.kunde || !S.schluessel) throw new Error('Kundennummer und Schlüssel der Zentrale fehlen.');
      ST.versuch = new Date().toISOString();
      try {
        const r = await fetch(S.url.replace(/\/+$/, '') + '/api/meldung', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'HV ' + S.kunde + ' ' + S.schluessel }, body: JSON.stringify(vorschau()), signal: AbortSignal.timeout(20000) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((j.error && j.error.message) || ('Zentrale antwortet ' + r.status));
        ST.letzte = new Date().toISOString(); ST.fehler = ''; ST.hinweise = Array.isArray(j.hinweise) ? j.hinweise.slice(0, 10).map(String) : []; ST.nachricht = String(j.nachricht || '').slice(0, 2000);
        if (j.lizenz && j.lizenz.daten) ST.lizenz = { daten: String(j.lizenz.daten), signatur: String(j.lizenz.signatur || '') };
        if (j.protokollAnker && o.anker) try { o.anker(j.protokollAnker); } catch (e) { log('Anker des Änderungsprotokolls: ' + e.message); }   // Stand, den die Zentrale bestätigt
        save(); if (wer) audit(wer, 'meldung an zentrale', S.url);
        log('Zentrale: Meldung angenommen' + (ST.lizenz ? ' · Lizenz ' + lizenz().zustand : ''));
        return status();
      } catch (e) {
        ST.fehler = e.name === 'TimeoutError' ? 'Zentrale antwortet nicht (20 s).' : e.message; save();
        log('Zentrale: Meldung fehlgeschlagen: ' + ST.fehler); throw new Error(ST.fehler);
      }
    })();
    try { return await laeuft; } finally { laeuft = null; }
  }

  /* --- Zeitplan: einmal je Nacht ab 04:00 plus fester Versatz je Kunde (bis 90 Min.), bei Fehler stündlich neu --- */
  function versatzMin() { return parseInt(crypto.createHash('sha256').update(S.kunde || 'x').digest('hex').slice(0, 6), 16) % 90; }
  function faellig(jetzt) {
    if (!S.an || !okUrl(S.url) || !S.kunde || !S.schluessel) return false;
    const seitVersuch = jetzt - (Date.parse(ST.versuch) || 0), seitOk = jetzt - (Date.parse(ST.letzte) || 0);
    if (seitVersuch < 3600e3) return false;
    if (!ST.letzte) return true;                         // noch nie gemeldet
    if (seitOk > 26 * 3600e3) return true;               // zu lange her (Rechner war nachts aus)
    const d = new Date(jetzt), ab = new Date(d); ab.setHours(4, versatzMin(), 0, 0);
    return d >= ab && d.getHours() < 7 && new Date(ST.letzte) < ab;
  }
  function start() {
    const t = setInterval(() => { if (faellig(Date.now())) melden('').catch(() => {}); }, 5 * 60e3); t.unref();
    setTimeout(() => { if (faellig(Date.now())) melden('').catch(() => {}); }, 120e3).unref();
  }
  function setzen(neu, wer) {
    const n = Object.assign({}, S);
    if (neu.url !== undefined) n.url = String(neu.url).trim().replace(/\/+$/, '');
    if (neu.kunde !== undefined) n.kunde = String(neu.kunde).trim().toUpperCase();
    if (neu.schluessel) n.schluessel = String(neu.schluessel).trim();
    if (neu.an !== undefined) n.an = !!neu.an;
    if (n.url && !okUrl(n.url)) throw new Error('Die Adresse der Zentrale muss mit https:// beginnen.');
    if (n.kunde && !/^[A-Z0-9-]{2,32}$/.test(n.kunde)) throw new Error('Die Kundennummer besteht aus Buchstaben und Ziffern, z. B. K1001.');
    if (n.kunde !== S.kunde) ST.lizenz = null;
    S = n; save(); audit(wer || 'System', 'zentrale geändert', (S.url || '–') + ' ' + (S.kunde || '–') + (S.an ? '' : ' (Meldung aus)'));
    return status();
  }
  function status() {
    return { url: S.url, kunde: S.kunde, schluesselGesetzt: !!S.schluessel, an: S.an, letzte: ST.letzte, versuch: ST.versuch, fehler: ST.fehler, hinweise: ST.hinweise, nachricht: ST.nachricht, lizenz: lizenz(), naechste: (v => '0' + (4 + Math.floor(v / 60)) + ':' + String(v % 60).padStart(2, '0'))(versatzMin()), laeuft: !!laeuft };
  }
  /* Weitere Anfragen an die Zentrale mit derselben Anmeldung (Fernwartung) */
  const bereit = () => !!(S.an && okUrl(S.url) && S.kunde && S.schluessel);
  async function anfrage(pfad, body, ms) {
    if (!bereit()) throw new Error('Zentrale nicht eingerichtet oder Meldung ausgeschaltet.');
    let r;
    try { r = await fetch(S.url.replace(/\/+$/, '') + pfad, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'HV ' + S.kunde + ' ' + S.schluessel }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms || 30000) }); }
    catch (e) { throw new Error(e.name === 'TimeoutError' ? 'Zentrale antwortet nicht.' : 'Zentrale nicht erreichbar (' + ((e.cause && e.cause.code) || e.message) + ').'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j.error && j.error.message) || ('Zentrale antwortet ' + r.status));
    return j;
  }
  return { start, setzen, status, melden, vorschau, lizenz, gebucht, bereit, anfrage, kunde: () => S.kunde, schluesselDatei: PUB, _intern: { faellig, kiStufe, versatzMin } };
}

module.exports = { create, kiStufe, STUFEN, MODULE };
