'use strict';
/* Hausverwaltung – Fernwartung in drei Stufen. Nichts wird von außen ins Kundennetz geschoben: Der Server fragt die
   Zentrale alle paar Minuten selbst, ob etwas für ihn anliegt, und meldet Ergebnisse zurück.
   1. Ferndiagnose (im Grundpreis): Auf Anforderung schickt der Server Technikwerte und gefilterte Protokollzeilen,
      ohne Kundendaten. Der Admin sieht unter /fernwartung genau, was gesendet würde.
   2. Wartungsbefehle (Stufe „wartung“): Dienst neu starten, Update holen, Rückfall, Daten prüfen, Sicherung. Jeder Befehl
      ist mit dem Lizenzschlüssel der Zentrale signiert (Ed25519), gilt 24 Stunden und wird nur einmal ausgeführt.
      Der Kunde sieht jeden Befehl; er kann sie automatisch ausführen lassen, erst freigeben oder ausschalten.
   3. Support-Sitzung (Stufe „support“): Der Admin gibt je Fall eine Sitzung frei (Dauer, Rechte). Die Zentrale bekommt
      den Link, der Kunde nennt die PIN am Telefon. Angemeldet ist ein befristeter Benutzer „Support Hersteller“, jede
      Änderung steht damit im Änderungsprotokoll. Mit Ablauf oder „Beenden“ wird er gelöscht.
   Fälle mit Ursache pflegt die Zentrale (Softwarefehler kostenlos); der Kunde sieht sie und kann Hilfe anfordern.
   Stand in <daten>/fernwartung.json. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BEFEHLE = { neustart: 'Dienst neu starten', update: 'Update jetzt holen', zurueck: 'Auf die vorige Version zurück', pruefen: 'Daten prüfen (Nachtprüfung)', sicherung: 'Sicherung jetzt' };
const URSACHEN = { offen: 'noch offen', software: 'Softwarefehler', bedienung: 'Bedienfehler', hardware: 'Hardware oder Netz des Kunden', wunsch: 'Kundenwunsch' };
const kostenlos = u => u === 'software' || u === 'offen' || !u;
const DEF = { befehle: 'auto', diagnoseAuto: true };
const ROLLEN = { lesen: 'nur lesen', mitarbeiter: 'lesen und schreiben', admin: 'Admin (auch Einstellungen)' };
const DAUER = [30, 60, 120, 240];
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const gleich = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/* Protokollzeilen ohne personenbezogene Werte: nur technische Zeilen, Adressen, Kontonummern, Telefonnummern,
   Texte in Anführungszeichen und Pfade unter dem Datenordner werden unkenntlich. */
const TECHNIK = /fehler|error|warn|zentrale|update|sicherung|dienst|zertifikat|tunnel|\bKI\b|server|neustart|gestartet|beendet|pause|speicher|platte|timeout|abgelehnt|nachtpr|meldung|wartung|support|laufzeit|datens(ä|ae)tze geladen|port|https?/i;
function maske(s) {
  return String(s)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<E-Mail>')
    .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?\b/g, '<IBAN>')
    .replace(/(^|[^\w.:-])((?:\+|0)\d[\d /()-]{6,}\d)/g, '$1<Nummer>')            // Telefonnummern beginnen mit 0 oder +, Zeitstempel nicht
    .replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\b/g, '$1.x')
    .replace(/"[^"\n]{1,300}"|„[^“\n]{1,300}“|'[^'\n]{2,300}'/g, '"…"')
    .replace(/([\\/](files|daten|data)[\\/])[^\s'"]+/gi, '$1…')
    .replace(/([A-Za-z]:\\(?:Users|Benutzer)\\|\/(?:home|Users)\/)[^\\/\s'"]+/gi, '$1…')   // Name des Windows- oder Linux-Kontos
    .slice(0, 400);
}
const zeilen = (txt, n) => String(txt || '').split(/\r?\n/).filter(l => l.trim() && TECHNIK.test(l)).slice(-n).map(maske);

/* Server-Protokoll (dienst.log): Positivliste der Zeilenformen, die der Server und der Dienst schreiben. Variable Teile aus
   den Daten (Betreff, Namen von Bankkonten, Personen, Dateien, Browsern, der Einrichtungscode) werden zu „…“; Fehlermeldungen
   von Bibliotheken bleiben als erste Zeile, gekürzt und maskiert. Zeilen ohne bekannte Form fallen weg, gezählt wird nur ihre Anzahl. */
const F = t => String(t || '').split('\n')[0].slice(0, 200);
const BEREICHE = 'Anker des Änderungsprotokolls|Anmeldecode-Mail|Bankabruf|Bestätigungsmail|Bewerber-Dateien|Bewerbungsseite|Eingang|Fristen-Mail|KI-Nachtlauf|KI-Stand nicht gespeichert|KI-Vorschlag|Kontoauszug-Ordner|Mail nicht lesbar|Modellliste der Zentrale|Passwort-Mail|Postfach|Support-Benutzer entfernen|VPI|Zertifikat lässt sich nicht laden|Zertifikat|Zugang|Zweitkopie|Zweitkopie fehlgeschlagen|Überwachung|Wiederherstellung|Fehler im Ablauf|Fehler|Hinweis|Änderungsprotokoll nicht schreibbar|Fernwartung: Zentrale nicht erreicht|Zentrale: Meldung fehlgeschlagen|Sicherung fehlgeschlagen|Aufgabe \\w+|Portal [\\w .()-]+|KI entladen [\\w.:/-]+|KI-Modell laden [\\w.:/-]+|WBS-Regelwerk von \\S+|Push an [^:]+|Bank [^:]+';
const ZEILEN = [
  [/^(Dienst startet|Dienst gestoppt|Konsolenmodus|Pause \(Update läuft\)|Pause beendet|Server gestartet \(PID \d+\)|Server beendet \(Code -?\d+\)|Neustart in \d+ s)$/],
  [/^Start fehlgeschlagen: (.*)$/, m => 'Start fehlgeschlagen: ' + F(m[1])],
  [/^\d+ Datensätze geladen\.$/],
  [/^Hausverwaltung-Server (\S+) läuft auf (\S+)/, m => 'Hausverwaltung-Server ' + m[1] + ' läuft auf ' + m[2]],
  [/^E-Mail: (Outlook \(Microsoft 365\)|E-Mail-Server|nicht eingerichtet) · nächtliche Prüfung täglich (\d\d:\d\d) Uhr/, m => 'E-Mail: ' + m[1] + ' · nächtliche Prüfung täglich ' + m[2] + ' Uhr'],
  [/^Noch kein Benutzer\./, () => 'Noch kein Benutzer (Ersteinrichtung offen).'],
  [/^Sicherung geschrieben: sicherung-\d{4}-\d\d-\d\d\.json\.gz$/],
  [/^Zweitkopie: (\d+) Dateien nach /, m => 'Zweitkopie: ' + m[1] + ' Dateien nach …'],
  [/^Kopie fehlgeschlagen: .* – (.*)$/, m => 'Kopie fehlgeschlagen: … – ' + F(m[1])],
  [/^Speichern fehlgeschlagen für ([cdb]\/[\w.~@+|:-]+|data\/users\/\w+\/\w+): (.*)$/, m => 'Speichern fehlgeschlagen für ' + m[1] + ': ' + F(m[2])],
  [/^Änderungsprotokoll(?: \(\w+\))?: (unvollständige letzte Zeile entfernt\.|Hash-Kette begonnen \(.*|\d+ Befund\(e\), zuerst: .*)$/],
  [/^Änderungsprotokoll geprüft: \d+ Einträge, .*$/],
  [/^Prüfung \(\w+\): [\d\w ,.äöüÄÖÜß-]*$/],
  [/^(Eingang: \d+ Einträge verarbeitet|Postfach: \d+ neue E-Mail\(s\)|Bewerber-Dateien gelöscht: \d+|VPI: \d+ Monatswerte übernommen|Zentrale: Meldung angenommen( · Lizenz \w+)?)$/],
  [/^Eingang nach (\d+) Versuchen verworfen: /, m => 'Eingang nach ' + m[1] + ' Versuchen verworfen: …'],
  [/^Mail \S+ zu groß \((\d+) MB\) – übersprungen$/, m => 'Mail … zu groß (' + m[1] + ' MB) – übersprungen'],
  [/^Bank [^:]*: (\w+) eingereicht, (\d+) Posten/, m => 'Bank …: ' + m[1] + ' eingereicht, ' + m[2] + ' Posten'],
  [/^Bank [^:]*: (\d+) neue Buchungen/, m => 'Bank …: ' + m[1] + ' neue Buchungen'],
  [/^KI-Modell geladen: [\w.:/-]+$/],
  [/^Zertifikat für [\w.-]+ (ausgestellt, gültig bis \S+|wird bestellt \(.*\))$/],
  [/^Zugang: [\w-]+ lauscht auf Port \d+$/],
  [/^Zugang: Port (\d+) \(([\w-]+)\) nicht verfügbar: (.*)$/, m => 'Zugang: Port ' + m[1] + ' (' + m[2] + ') nicht verfügbar: ' + F(m[3])],
  [/^Tunnel: verbunden mit ([\w.:-]+)/, m => 'Tunnel: verbunden mit ' + m[1]],
  [/^DynDNS: \S+ gemeldet/, () => 'DynDNS: Adresse gemeldet'],
  [/^Fernwartung: Befehl ([\w-]+) abgelehnt: (.*)$/, m => 'Fernwartung: Befehl ' + m[1] + ' abgelehnt: ' + F(m[2])],
  [/^Fernwartung: ([^(:]+) \(([\w-]+), .*\)$/, m => 'Fernwartung: ' + m[1].trim() + ' (' + m[2] + ')'],
  [/^Fehler bei (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/[\w/.~-]*): (.*)$/, m => 'Fehler bei ' + m[1] + ' ' + m[2] + ': ' + F(m[3])],
  [/^\s+at \S.*$/],                                   // Aufrufstapel einer Fehlermeldung (Pfade maskiert maske())
  [/^\[App\] (.*)$/, m => /^(Uncaught )?[A-Z]\w*Error\b/.test(m[1]) ? '[App] ' + F(m[1]) : '[App] …'],
  [new RegExp('^(' + BEREICHE + '): (.*)$'), m => m[1].replace(/^(Push an|Bank) .*/, '$1 …') + ': ' + F(m[2])]
];
function serverZeile(l) {
  const m = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d )?(FEHLER )?(\d{4}-\d\d-\d\dT[\d:.]+Z )?(.*)$/.exec(l), vor = (m[1] || '') + (m[2] || '') + (m[3] || ''), t = m[4];
  for (const [re, f] of ZEILEN) { const x = re.exec(t); if (x) return vor + (f ? f(x) : x[0]); }
  if (m[2] && /^((Uncaught )?[A-Z]\w*(Error|Exception)\b|\(node:\d+\) \w*Warning)/.test(t)) return vor + F(t); // Ausgabe von Node selbst
  return null;
}
function serverZeilen(txt, n) {
  const roh = String(txt || '').split(/\r?\n/).filter(l => l.trim()).slice(-4 * n), out = []; let weg = 0;
  for (const l of roh) { const z = serverZeile(l); if (z == null) weg++; else out.push(maske(z)); }
  const r = out.slice(-n);
  if (weg) r.unshift('(' + weg + ' Zeile(n) ohne bekannte Form ausgelassen)');
  return r;
}
function dateiEnde(f, bytes) {
  try { const st = fs.statSync(f), fd = fs.openSync(f, 'r'), n = Math.min(st.size, bytes), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd); return b.toString('utf8'); }
  catch (e) { return ''; }
}

function create(o) {
  const DATA = o.dataDir, log = o.log || console.log, audit = o.audit || (() => {});
  const F = path.join(DATA, 'fernwartung.json');
  const PUB = o.schluesselDatei || path.join(__dirname, 'lizenz-oeffentlich.pem');
  const ROOT = o.root || '', PROT = ROOT ? path.join(ROOT, 'protokoll') : '';
  const read = () => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch (e) { return {}; } };
  const alt = read();
  let S = Object.assign({}, DEF, alt.einstellungen || {});
  const ST = Object.assign({ befehle: [], ids: [], faelle: [], sitzungen: [], diagnosen: [], anfragen: [], letzte: '', versuch: '', fehler: '', wunsch: null, senden: false }, alt.stand || {});
  const save = () => { fs.writeFileSync(F + '.tmp', JSON.stringify({ einstellungen: S, stand: ST }, null, 1)); fs.renameSync(F + '.tmp', F); };
  const Z = o.zentrale; // { bereit(), kunde(), gebucht(stufe), anfrage(pfad, body) }
  const jetzt = () => new Date().toISOString();

  /* ---------- 1. Ferndiagnose ---------- */
  function diagnose(anlass) {
    let technik = {}; try { technik = o.diagnose ? o.diagnose() : {}; } catch (e) { technik = { fehler: e.message }; }
    const server = PROT && fs.existsSync(path.join(PROT, 'dienst.log')) ? dateiEnde(path.join(PROT, 'dienst.log'), 400e3) : (o.protokoll ? o.protokoll().join('\n') : '');
    return {
      anlass: anlass || 'von Hand', zeit: jetzt(), technik,
      protokoll: { server: serverZeilen(server, 150), update: PROT ? zeilen(dateiEnde(path.join(PROT, 'update.log'), 100e3), 40) : [] },
      fernwartung: { befehle: S.befehle, stufen: { wartung: Z.gebucht('wartung'), support: Z.gebucht('support') }, offeneBefehle: ST.befehle.filter(b => b.status === 'freigabe' || b.status === 'laeuft').length, dienst: dienst(), setup: setup() }
    };
  }

  /* ---------- 2. Wartungsbefehle ---------- */
  function dienst() { try { return !!PROT && fs.readFileSync(path.join(PROT, 'dienst.pid'), 'utf8').trim() === String(process.ppid); } catch (e) { return false; } }
  const setup = () => !!ROOT && fs.existsSync(path.join(ROOT, 'werkzeug', 'Update.ps1'));
  function pruefe(sb) {
    let d; try { d = JSON.parse(Buffer.from(String(sb.daten), 'base64url').toString('utf8')); } catch (e) { return { grund: 'Befehl nicht lesbar.' }; }
    const id = /^[\w-]{4,40}$/.test(String(d.id || '')) ? d.id : '';
    if (!id) return { grund: 'Befehl ohne gültige Nummer.' };
    const r = { id, d };
    if (ST.ids.includes(id) || ST.befehle.some(b => b.id === id)) return Object.assign(r, { doppelt: true });
    let key; try { key = crypto.createPublicKey(fs.readFileSync(PUB)); } catch (e) { return Object.assign(r, { grund: 'Ohne öffentlichen Schlüssel der Zentrale (lizenz-oeffentlich.pem) nimmt der Server keine Befehle an.' }); }
    let ok = false; try { ok = !!sb.signatur && crypto.verify(null, Buffer.from(String(sb.daten)), key, Buffer.from(String(sb.signatur), 'base64url')); } catch (e) { ok = false; }
    if (!ok) return Object.assign(r, { grund: 'Signatur ungültig – Befehl stammt nicht von der Zentrale.' });
    if (d.art !== 'befehl') return Object.assign(r, { grund: 'Kein Wartungsbefehl.' });
    if (d.kunde !== Z.kunde()) return Object.assign(r, { grund: 'Befehl gehört zu einer anderen Kundennummer.' });
    if (!BEFEHLE[d.befehl]) return Object.assign(r, { grund: 'Unbekannter Befehl.' });
    if (!(Date.parse(d.bis) > Date.now())) return Object.assign(r, { grund: 'Befehl abgelaufen.' });
    if (!Z.gebucht('wartung')) return Object.assign(r, { grund: 'Die Stufe Wartungsbefehle ist nicht gebucht.' });
    if (S.befehle === 'aus') return Object.assign(r, { grund: 'Wartungsbefehle sind auf diesem Server ausgeschaltet.' });
    return Object.assign(r, { gut: true });
  }
  function annehmen(liste) {
    let neu = 0;
    for (const sb of (Array.isArray(liste) ? liste : []).slice(0, 20)) {
      const r = pruefe(sb || {});
      if (r.doppelt || !r.id) continue;
      const d = r.d || {}, b = { id: r.id, befehl: BEFEHLE[d.befehl] ? d.befehl : String(d.befehl || '?').slice(0, 20), fall: String(d.fall || '').slice(0, 20), von: String(d.von || '').slice(0, 60), ausgestellt: String(d.ausgestellt || ''), eingang: jetzt(), status: '', text: '' };
      b.name = BEFEHLE[b.befehl] || b.befehl;
      ST.ids.push(r.id); ST.ids = ST.ids.slice(-500); ST.befehle.unshift(b); ST.befehle = ST.befehle.slice(0, 200); neu++;
      if (!r.gut) { b.status = 'abgelehnt'; b.text = r.grund; b.ende = jetzt(); audit('Zentrale', 'wartungsbefehl abgelehnt', b.name + ': ' + r.grund); log('Fernwartung: Befehl ' + b.id + ' abgelehnt: ' + r.grund); continue; }
      if (S.befehle === 'freigabe') {
        b.status = 'freigabe'; audit('Zentrale', 'wartungsbefehl wartet auf freigabe', b.name);
        if (o.hinweis) o.hinweis({ id: 'fw' + b.id, betr: 'Fernwartung: Befehl „' + b.name + '“ wartet auf Freigabe', text: 'Die Zentrale des Herstellers möchte auf diesem Server ausführen: ' + b.name + (b.fall ? ' (Fall ' + b.fall + ')' : '') + '.\nFreigeben oder ablehnen unter Benutzer und Server › Fernwartung (nur Admins).' });
      } else { b.status = 'wartet'; KETTE = KETTE.then(() => ausfuehren(b, 'Zentrale')).then(() => abfrage()).catch(() => {}); }   // Ergebnis gleich melden
    }
    if (neu) { save(); if (ST.befehle.slice(0, neu).some(b => b.status !== 'wartet')) WIEDER = true; }   // Ablehnung oder „wartet auf Freigabe“ gleich melden
    return neu;
  }
  let KETTE = Promise.resolve();
  async function ausfuehren(b, wer) {
    if (!['wartet', 'freigabe'].includes(b.status)) return b;
    b.status = 'laeuft'; b.start = jetzt(); b.text = ''; save();
    log('Fernwartung: ' + b.name + ' (' + b.id + ', ' + wer + ')');
    try {
      const A = o.aktionen || {};
      if (b.befehl === 'pruefen') { const r = await A.pruefen(); b.status = r && r.ok === false ? 'fehler' : 'ok'; b.text = (r && r.text) || 'Prüfung gelaufen.'; }
      else if (b.befehl === 'sicherung') { b.text = String(await A.sicherung() || 'Sicherung erstellt.'); b.status = 'ok'; }
      else if (b.befehl === 'neustart') {
        if (!dienst()) throw new Error('Der Server läuft ohne Dienst-Wächter; nach einem Beenden startete er nicht von selbst neu.');
        b.status = 'ok'; b.text = 'Neustart ausgelöst.'; b.ende = jetzt(); save(); audit(wer, 'wartungsbefehl', b.name);
        try { await abfrage(); } catch (e) { /* Ergebnis geht nach dem Neustart hinaus */ }
        setTimeout(() => (A.beenden || (() => process.exit(0)))(), 1500).unref();
        return b;
      } else if (b.befehl === 'update' || b.befehl === 'zurueck') {
        if (!setup()) throw new Error('Nur mit dem Setup (Dienst und Update-Aufgabe) möglich.');
        fs.writeFileSync(path.join(PROT, 'wartung-auftrag.json'), JSON.stringify({ id: b.id, befehl: b.befehl, zeit: jetzt() }));
        b.text = 'An die Wartungsaufgabe übergeben (startet innerhalb von 5 Minuten, der Server ist dabei kurz nicht erreichbar).';
        save(); audit(wer, 'wartungsbefehl', b.name); return b;     // bleibt „läuft“, bis die Aufgabe ihr Ergebnis schreibt
      } else throw new Error('Unbekannter Befehl.');
    } catch (e) { b.status = 'fehler'; b.text = e.message; }
    b.ende = jetzt(); save(); audit(wer, 'wartungsbefehl', b.name + ': ' + b.status + (b.text ? ' – ' + b.text.slice(0, 160) : ''));
    return b;
  }
  /* Ergebnis der Wartungsaufgabe (Update.ps1 -Auftrag) abholen */
  function aufgabeErgebnis() {
    if (!PROT) return;
    const f = path.join(PROT, 'wartung-ergebnis.json');
    let r = null; try { r = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { /* keins */ }
    if (r && r.id) {
      const b = ST.befehle.find(x => x.id === r.id);
      if (b && b.status === 'laeuft') { b.status = r.ok ? 'ok' : 'fehler'; b.text = String(r.text || '').slice(0, 400); b.ende = r.ende || jetzt(); audit('Wartungsaufgabe', 'wartungsbefehl', b.name + ': ' + b.status + ' – ' + b.text.slice(0, 160)); }
      try { fs.unlinkSync(f); } catch (e) { /* egal */ }
      save();
    }
    for (const b of ST.befehle) if (b.status === 'laeuft' && Date.now() - Date.parse(b.start) > 3 * 3600e3) { b.status = 'fehler'; b.text = 'Keine Rückmeldung der Wartungsaufgabe nach 3 Stunden (Aufgabe „Hausverwaltung mit Wissen - Wartung“ prüfen).'; b.ende = jetzt(); save(); }
  }
  async function entscheiden(id, frei, wer) {
    const b = ST.befehle.find(x => x.id === id);
    if (!b || b.status !== 'freigabe') throw new Error('Dieser Befehl wartet nicht (mehr) auf Freigabe.');
    if (!frei) { b.status = 'abgelehnt'; b.text = 'Vom Kunden abgelehnt (' + wer + ').'; b.ende = jetzt(); save(); audit(wer, 'wartungsbefehl abgelehnt', b.name); abfrage().catch(() => {}); return b; }
    if (!Z.gebucht('wartung')) throw new Error('Die Stufe Wartungsbefehle ist nicht (mehr) gebucht.');
    audit(wer, 'wartungsbefehl freigegeben', b.name);
    const r = await ausfuehren(b, wer); abfrage().catch(() => {}); return r;
  }

  /* ---------- 3. Support-Sitzung ---------- */
  const offen = () => ST.sitzungen.find(s => s.status === 'offen');
  function supportFreigeben(j, wer) {
    if (!Z.gebucht('support')) throw new Error('Die Stufe Support-Sitzung ist nicht gebucht.');
    if (offen()) throw new Error('Es läuft schon eine Support-Sitzung. Bitte erst beenden.');
    const min = +j.minuten, rolle = String(j.rolle || 'lesen');
    if (!DAUER.includes(min)) throw new Error('Dauer: 30, 60, 120 oder 240 Minuten.');
    if (!ROLLEN[rolle]) throw new Error('Unbekannte Rechte.');
    const fall = String(j.fall || '').trim().slice(0, 20);
    if (fall && !/^[\w-]+$/.test(fall)) throw new Error('Fallnummer ungültig.');
    const id = 'S' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), token = crypto.randomBytes(24).toString('base64url'), pin = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    const basis = (o.support.basisUrl() || '').replace(/\/+$/, '');
    const s = { id, fall, rolle, minuten: min, start: jetzt(), bis: new Date(Date.now() + min * 60e3).toISOString(), von: wer, token: sha(token), pin, versuche: 0, status: 'offen', url: basis ? basis + '/support/' + token : '', ohneAdresse: !basis, angemeldet: '', uid: '', gemeldet: '' };
    ST.sitzungen.unshift(s); ST.sitzungen = ST.sitzungen.slice(0, 50); save();
    audit(wer, 'support-sitzung freigegeben', (fall ? 'Fall ' + fall + ', ' : '') + min + ' Min., ' + ROLLEN[rolle]);
    abfrage().catch(() => {});
    return oeffentlich(s, true);
  }
  function supportAnmelden(token, pin) {
    const s = ST.sitzungen.find(x => x.token === sha(token));
    if (!s) return { fehler: 'Dieser Link gilt nicht.' };
    if (s.status !== 'offen') return { fehler: 'Diese Support-Sitzung ist beendet.' };
    if (Date.parse(s.bis) < Date.now()) { beenden(s.id, 'Ablauf', 'abgelaufen'); return { fehler: 'Diese Support-Sitzung ist abgelaufen.' }; }
    if (!pin) return { sitzung: s };
    if (!gleich(String(pin).replace(/\s/g, ''), s.pin)) {
      s.versuche++; save(); audit('Support', 'support-pin falsch', s.id + ' (' + s.versuche + '/5)');
      if (s.versuche >= 5) { beenden(s.id, 'Sicherheit', 'beendet', 'fünf falsche PINs'); return { fehler: 'Fünfmal falsche PIN – die Sitzung ist beendet. Der Kunde kann eine neue freigeben.' }; }
      return { fehler: 'Die PIN stimmt nicht.', sitzung: s };
    }
    let u = s.uid && o.support.benutzer(s.uid);
    if (!u) { u = o.support.anlegen({ sid: s.id, name: 'Support Hersteller' + (s.fall ? ' · Fall ' + s.fall : ''), rolle: s.rolle, bis: s.bis }); s.uid = u.id; }
    s.angemeldet = s.angemeldet || jetzt(); s.gemeldet = ''; save();
    audit(u.name, 'support-sitzung angemeldet', s.id + ' bis ' + s.bis);
    abfrage().catch(() => {});
    return { benutzer: u, sitzung: s };
  }
  function beenden(id, wer, status, grund) {
    const s = ST.sitzungen.find(x => x.id === id);
    if (!s || s.status !== 'offen') throw new Error('Diese Sitzung läuft nicht.');
    s.status = status || 'beendet'; s.ende = jetzt(); s.grund = grund || ''; s.pin = ''; s.url = ''; s.gemeldet = '';
    if (s.uid) try { o.support.entfernen(s.uid); } catch (e) { log('Support-Benutzer entfernen: ' + e.message); }
    save(); audit(wer, 'support-sitzung ' + s.status, s.id + (grund ? ' – ' + grund : ''));
    abfrage().catch(() => {});
    return oeffentlich(s);
  }
  function aufraeumen() {
    for (const s of ST.sitzungen) if (s.status === 'offen' && Date.parse(s.bis) < Date.now()) beenden(s.id, 'Ablauf', 'abgelaufen');
    if (o.support && o.support.reste) o.support.reste(ST.sitzungen.filter(s => s.status === 'offen' && s.uid).map(s => s.uid)); // verwaiste Support-Benutzer löschen
  }
  const oeffentlich = (s, mitPin) => ({ id: s.id, fall: s.fall, rolle: s.rolle, rolleText: ROLLEN[s.rolle], minuten: s.minuten, start: s.start, bis: s.bis, von: s.von, status: s.status, angemeldet: s.angemeldet, ende: s.ende || '', grund: s.grund || '', ohneAdresse: !!s.ohneAdresse, pin: mitPin || s.status === 'offen' ? s.pin : undefined, gemeldet: !!s.gemeldet });

  /* ---------- Hilfe anfordern ---------- */
  function anfrage(j, wer) {
    const text = String(j.text || '').trim().slice(0, 3000), kontakt = String(j.kontakt || '').trim().slice(0, 200);
    if (text.length < 5) throw new Error('Bitte kurz beschreiben, worum es geht.');
    const a = { id: 'A' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), zeit: jetzt(), text, kontakt, von: wer, gemeldet: false };
    ST.anfragen.unshift(a); ST.anfragen = ST.anfragen.slice(0, 100); save(); audit(wer, 'hilfe angefordert', text.slice(0, 120));
    abfrage().catch(() => {});
    return a;
  }

  /* ---------- Abfrage bei der Zentrale ---------- */
  /* Eine Abfrage zur Zeit; wer währenddessen fragt (oder die Zentrale bittet um eine Diagnose), bekommt eine weitere Runde
     und wartet auf deren Ende mit. */
  let LAEUFT = null, WIEDER = false;
  function abfrage() {
    if (!Z.bereit()) return Promise.resolve(null);
    if (LAEUFT) { WIEDER = true; return LAEUFT; }
    LAEUFT = (async () => { let r, n = 0; try { do { WIEDER = false; r = await runde(); } while (WIEDER && ++n < 4); return r; } finally { LAEUFT = null; } })();
    return LAEUFT;
  }
  async function runde() {
      aufgabeErgebnis();
      const sendDiag = ST.senden || (ST.wunsch && S.diagnoseAuto);
      const body = {
        ergebnisse: ST.befehle.filter(b => b.status && b.status !== 'wartet' && b.gemeldet !== b.status).map(b => ({ id: b.id, status: b.status, text: b.text, start: b.start || '', ende: b.ende || '' })),
        sitzungen: ST.sitzungen.filter(s => s.gemeldet !== s.status + (s.angemeldet ? '+' : '')).map(s => ({ id: s.id, fall: s.fall, rolle: s.rolle, minuten: s.minuten, start: s.start, bis: s.bis, status: s.status, angemeldet: s.angemeldet, ende: s.ende || '', grund: s.grund || '', url: s.status === 'offen' ? s.url : '', ohneAdresse: !!s.ohneAdresse })),
        anfragen: ST.anfragen.filter(a => !a.gemeldet).map(a => ({ id: a.id, zeit: a.zeit, text: a.text, kontakt: a.kontakt })),
        diagnose: sendDiag ? diagnose(ST.senden ? 'vom Kunden gesendet' : 'angefordert ' + ((ST.wunsch && ST.wunsch.id) || '')) : null,
        version: o.version || ''
      };
      if (body.diagnose && ST.wunsch) body.diagnose.wunsch = ST.wunsch.id;
      ST.versuch = jetzt();
      let j;
      try { j = await Z.anfrage('/api/fernwartung', body); }
      catch (e) { ST.fehler = e.message; save(); throw e; }
      ST.letzte = jetzt(); ST.fehler = '';
      body.ergebnisse.forEach(e => { const b = ST.befehle.find(x => x.id === e.id); if (b && b.status === e.status) b.gemeldet = e.status; });
      body.sitzungen.forEach(e => { const s = ST.sitzungen.find(x => x.id === e.id); if (s && s.status === e.status && s.angemeldet === e.angemeldet) s.gemeldet = e.status + (e.angemeldet ? '+' : ''); });
      const q = new Set(Array.isArray(j.quittiert) ? j.quittiert : []); ST.anfragen.forEach(a => { if (q.has(a.id)) a.gemeldet = true; });
      if (body.diagnose) { ST.diagnosen.unshift({ zeit: body.diagnose.zeit, anlass: body.diagnose.anlass }); ST.diagnosen = ST.diagnosen.slice(0, 20); ST.wunsch = null; ST.senden = false; audit('System', 'ferndiagnose gesendet', body.diagnose.anlass); }
      if (j.diagnose && j.diagnose.id && !body.diagnose) {
        if (!ST.wunsch || ST.wunsch.id !== j.diagnose.id) { ST.wunsch = { id: String(j.diagnose.id).slice(0, 40), zeit: jetzt() }; if (S.diagnoseAuto) WIEDER = true; }
      }
      ST.faelle = (Array.isArray(j.faelle) ? j.faelle : []).slice(0, 200).map(f => ({ nr: String(f.nr || ''), titel: String(f.titel || '').slice(0, 200), status: f.status === 'erledigt' ? 'erledigt' : 'offen', ursache: URSACHEN[f.ursache] ? f.ursache : 'offen', minuten: Math.max(0, +f.minuten || 0), text: String(f.text || '').slice(0, 2000), eroeffnet: String(f.eroeffnet || ''), erledigt: String(f.erledigt || '') }));
      const neu = annehmen(j.befehle);
      save();
      return { neueBefehle: neu };
  }

  function start() {
    aufgabeErgebnis(); aufraeumen();
    const tick = () => { aufraeumen(); abfrage().catch(e => log('Fernwartung: Zentrale nicht erreicht: ' + e.message)); };
    setTimeout(tick, 20e3).unref();
    setInterval(tick, (o.abfrageSek || 120) * 1000).unref();
    setInterval(aufraeumen, 30e3).unref();
  }
  function setzen(j, wer) {
    const n = Object.assign({}, S);
    if (j.befehle !== undefined) { if (!['auto', 'freigabe', 'aus'].includes(j.befehle)) throw new Error('Wartungsbefehle: auto, freigabe oder aus.'); n.befehle = j.befehle; }
    if (j.diagnoseAuto !== undefined) n.diagnoseAuto = !!j.diagnoseAuto;
    S = n; save(); audit(wer, 'fernwartung geändert', 'Befehle ' + S.befehle + ', Diagnose ' + (S.diagnoseAuto ? 'automatisch' : 'nach Rückfrage'));
    return status();
  }
  function diagnoseSenden(wer) { ST.senden = true; save(); audit(wer, 'ferndiagnose senden', ''); return abfrage(); }
  function status() {
    aufgabeErgebnis();
    return {
      einstellungen: S, zentrale: Z.bereit(), letzte: ST.letzte, versuch: ST.versuch, fehler: ST.fehler,
      stufen: { diagnose: true, wartung: Z.gebucht('wartung'), support: Z.gebucht('support') },
      dienst: dienst(), setup: setup(), schluessel: fs.existsSync(PUB), basisUrl: o.support ? o.support.basisUrl() : '',
      wunsch: ST.wunsch, diagnosen: ST.diagnosen, befehle: ST.befehle.slice(0, 50), faelle: ST.faelle,
      sitzungen: ST.sitzungen.slice(0, 20).map(s => oeffentlich(s)), anfragen: ST.anfragen.slice(0, 20),
      kosten: { frei: ST.faelle.filter(f => kostenlos(f.ursache)).length, pflichtig: ST.faelle.filter(f => !kostenlos(f.ursache)).length, minutenPflichtig: ST.faelle.filter(f => !kostenlos(f.ursache)).reduce((a, f) => a + f.minuten, 0) },
      befehlNamen: BEFEHLE, ursachen: URSACHEN, rollen: ROLLEN, dauer: DAUER
    };
  }
  return { start, status, setzen, abfrage, diagnose, diagnoseSenden, entscheiden, supportFreigeben, supportAnmelden, beenden, anfrage, aufraeumen, _intern: { annehmen, pruefe, ST: () => ST, aufgabeErgebnis } };
}

module.exports = { create, maske, zeilen, BEFEHLE, URSACHEN, ROLLEN, kostenlos };
