'use strict';
/* Sicherung: verschlüsselte Zweitkopie, Lesen von Sicherungsdateien für die Wiederherstellung und Überwachung
   (server/LIESMICH.md Abschnitt 28). Keine Abhängigkeiten außer Node.

   Verschlüsselte Datei (Endung .enc): AES-256-GCM, Schlüssel aus "backupKey" in config.json (scrypt, fester Salt),
   je Datei ein zufälliger Nonce. Aufbau: 8 Byte Kennung "HVSICH01", 1 Byte Version, 12 Byte Nonce, 8 Byte Länge der
   Klardaten, dann die verschlüsselten Daten, zuletzt 16 Byte Prüfwert (GCM-Tag). Ein falscher Schlüssel oder eine
   veränderte Datei fällt beim Prüfwert auf. Die Länge im Kopf dient dem Vergleich „schon kopiert?“ ohne Entschlüsseln. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const MAGIC = Buffer.from('HVSICH01', 'latin1'), KOPF = 8 + 1 + 12 + 8, TAG = 16, SALT = 'hausverwaltung-zweitkopie-v1';
const KEYS = new Map();
/* Aus dem Eintrag in config.json den 32-Byte-Schlüssel ableiten (einmal je Prozess, scrypt braucht etwa 50 ms) */
function schluessel(passphrase) {
  const p = String(passphrase || '');
  if (!p) return null;
  if (!KEYS.has(p)) KEYS.set(p, crypto.scryptSync(p, SALT, 32, { N: 16384, r: 8, p: 1 }));
  return KEYS.get(p);
}
function neuerSchluessel() { return crypto.randomBytes(32).toString('base64url'); }
function kopfLesen(datei) {
  let fd; try { fd = fs.openSync(datei, 'r'); const b = Buffer.alloc(KOPF); const n = fs.readSync(fd, b, 0, KOPF, 0); if (n < KOPF || !b.subarray(0, 8).equals(MAGIC)) return null; return { version: b[8], nonce: b.subarray(9, 21), laenge: Number(b.readBigUInt64BE(21)) }; }
  catch (e) { return null; } finally { if (fd != null) fs.closeSync(fd); }
}
const istVerschluesselt = datei => !!kopfLesen(datei);
/* Bei einem Fehler: Schreibstrom schließen, Teildatei löschen, dann ablehnen (einmal) */
function abbruch(out, tmp, rej, umformen) {
  let fertig = false;
  return e => {
    if (fertig) return; fertig = true;
    const aufraeumen = () => { try { fs.unlinkSync(tmp); } catch (x) { /* schon weg */ } rej(umformen ? umformen(e) : e); };
    if (out.destroyed || out.closed) aufraeumen(); else { out.once('close', aufraeumen); out.destroy(); }
  };
}
/* Datei verschlüsseln (Strom, auch Videos); Zieldatei entsteht erst vollständig, dann wird umbenannt */
function verschluesseln(key, quelle, ziel) {
  return new Promise((res, rej) => {
    const st = fs.statSync(quelle), nonce = crypto.randomBytes(12), kopf = Buffer.alloc(KOPF);
    MAGIC.copy(kopf, 0); kopf[8] = 1; nonce.copy(kopf, 9); kopf.writeBigUInt64BE(BigInt(st.size), 21);
    const c = crypto.createCipheriv('aes-256-gcm', key, nonce), tmp = ziel + '.' + crypto.randomBytes(4).toString('hex') + '.tmp', out = fs.createWriteStream(tmp);
    const weg = abbruch(out, tmp, rej);
    out.on('error', weg); c.on('error', weg);
    out.write(kopf);
    c.on('end', () => { out.end(c.getAuthTag()); });
    out.on('finish', () => { try { fs.renameSync(tmp, ziel); res({ bytes: st.size }); } catch (e) { weg(e); } });
    fs.createReadStream(quelle).on('error', weg).pipe(c, { end: true }).pipe(out, { end: false });
  });
}
/* Datei entschlüsseln (Strom); wirft einen verständlichen Fehler bei falschem Schlüssel oder veränderter Datei */
function entschluesseln(key, quelle, ziel) {
  return new Promise((res, rej) => {
    const k = kopfLesen(quelle); if (!k) return rej(new Error(path.basename(quelle) + ' ist keine verschlüsselte Sicherungsdatei.'));
    if (!key) return rej(new Error(path.basename(quelle) + ' ist verschlüsselt; in config.json fehlt "backupKey".'));
    const size = fs.statSync(quelle).size; if (size < KOPF + TAG) return rej(new Error(path.basename(quelle) + ' ist unvollständig.'));
    const tag = Buffer.alloc(TAG); { const fd = fs.openSync(quelle, 'r'); try { fs.readSync(fd, tag, 0, TAG, size - TAG); } finally { fs.closeSync(fd); } }
    const d = crypto.createDecipheriv('aes-256-gcm', key, k.nonce); d.setAuthTag(tag);
    const tmp = ziel + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    const falsch = e => /auth|tag/i.test(String(e && e.message)) ? new Error('Der Schlüssel passt nicht zu ' + path.basename(quelle) + ', oder die Datei wurde verändert.') : e;
    if (size === KOPF + TAG) { /* leere Datei: nur der Prüfwert ist zu prüfen */
      try { d.final(); fs.writeFileSync(tmp, ''); fs.renameSync(tmp, ziel); return res({ bytes: 0 }); } catch (e) { try { fs.unlinkSync(tmp); } catch (x) { /* schon weg */ } return rej(falsch(e)); }
    }
    const out = fs.createWriteStream(tmp), weg = abbruch(out, tmp, rej, falsch);
    out.on('error', weg); d.on('error', weg);
    out.on('finish', () => { try { fs.renameSync(tmp, ziel); res({ bytes: k.laenge }); } catch (e) { weg(e); } });
    fs.createReadStream(quelle, { start: KOPF, end: size - TAG - 1 }).on('error', weg).pipe(d).pipe(out);
  });
}
function entschluesselnBuffer(key, buf) {
  if (buf.length < KOPF + TAG || !buf.subarray(0, 8).equals(MAGIC)) throw new Error('Keine verschlüsselte Sicherungsdatei.');
  if (!key) throw new Error('Die Datei ist verschlüsselt; in config.json fehlt "backupKey".');
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(9, 21)); d.setAuthTag(buf.subarray(buf.length - TAG));
  try { return Buffer.concat([d.update(buf.subarray(KOPF, buf.length - TAG)), d.final()]); }
  catch (e) { throw new Error('Der Schlüssel passt nicht zu dieser Datei, oder die Datei wurde verändert.'); }
}

/* Zweitkopie: alle Dateien der Quellordner in den Zielordner, neue und veränderte (Größe) kopieren oder verschlüsseln.
   o: { quellen: [[ordner, unterordner], …], ziel, key, log } → { n, bytes, fehler: [] } */
async function zweitkopie(o) {
  const log = o.log || (() => {}), fehler = []; let n = 0, bytes = 0;
  /* schon kopiert: gleiche Länge der Klardaten und gleicher Zeitstempel (die Kopie bekommt den Zeitstempel der Quelle) */
  const gleich = (b, sa, laenge) => { try { return laenge === sa.size && Math.abs(fs.statSync(b).mtimeMs - sa.mtimeMs) < 2000; } catch (e) { return false; } };
  fs.mkdirSync(o.ziel, { recursive: true });
  for (const [src, sub] of o.quellen) {
    if (!fs.existsSync(src)) continue;
    const d = path.join(o.ziel, sub); fs.mkdirSync(d, { recursive: true });
    for (const f of fs.readdirSync(src)) {
      if (/\.(part|tmp)$/.test(f)) continue;
      const a = path.join(src, f);
      try {
        const sa = fs.statSync(a); if (!sa.isFile()) continue;
        const b = path.join(d, o.key ? f + '.enc' : f);
        if (o.key) {
          const k = fs.existsSync(b) ? kopfLesen(b) : null;
          if (k && gleich(b, sa, k.laenge)) continue;
          await verschluesseln(o.key, a, b);
        } else {
          if (fs.existsSync(b) && gleich(b, sa, fs.statSync(b).size)) continue;
          fs.copyFileSync(a, b + '.tmp'); fs.renameSync(b + '.tmp', b);
        }
        try { fs.utimesSync(b, sa.atime, sa.mtime); } catch (e) { /* Zeitstempel nicht setzbar: beim nächsten Lauf erneut kopiert */ }
        n++; bytes += sa.size;
      } catch (e) { fehler.push(f + ' – ' + e.message); log('Kopie fehlgeschlagen: ' + f + ' – ' + e.message); }
    }
  }
  return { n, bytes, fehler };
}

/* Sicherungsdatei lesen: .json.gz, .json.gz.enc oder .json → Inhalt { v, at, docs, events, dateien } */
function sicherungLesen(datei, key) {
  let buf = fs.readFileSync(datei);
  if (buf.length >= 8 && buf.subarray(0, 8).equals(MAGIC)) buf = entschluesselnBuffer(key, buf);
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  let s; try { s = JSON.parse(buf.toString('utf8')); } catch (e) { throw new Error(path.basename(datei) + ' ist keine lesbare Sicherung (kein JSON).'); }
  if (!s || typeof s !== 'object' || !s.docs || typeof s.docs !== 'object' || Array.isArray(s.docs)) throw new Error(path.basename(datei) + ' ist keine Sicherung dieser Software (Feld docs fehlt).');
  return s;
}
/* Dateien der Zweitkopie (auch verschlüsselt) in den Dateiordner zurückholen; vorhandene bleiben */
async function dateienZurueck(quelle, ziel, key) {
  let n = 0, uebersprungen = 0; const fehler = [];
  if (!quelle || !fs.existsSync(quelle)) return { n, uebersprungen, fehler, gefunden: false };
  fs.mkdirSync(ziel, { recursive: true });
  for (const f of fs.readdirSync(quelle)) {
    const enc = /\.enc$/.test(f), name = enc ? f.slice(0, -4) : f, a = path.join(quelle, f), b = path.join(ziel, name);
    if (/\.(part|tmp)$/.test(name)) continue;
    try {
      if (!fs.statSync(a).isFile()) continue;
      if (fs.existsSync(b)) { uebersprungen++; continue; }
      if (enc) await entschluesseln(key, a, b); else { fs.copyFileSync(a, b + '.tmp'); fs.renameSync(b + '.tmp', b); }
      n++;
    } catch (e) { fehler.push(name + ' – ' + e.message); }
  }
  return { n, uebersprungen, fehler, gefunden: true };
}

/* Freier Platz des Laufwerks, auf dem ein Pfad liegt */
function platz(p) {
  try {
    let q = p; while (q && !fs.existsSync(q)) { const e = path.dirname(q); if (e === q) break; q = e; }
    const s = fs.statfsSync(q), frei = s.bavail * s.bsize, gesamt = s.blocks * s.bsize;
    return { pfad: p, frei, gesamt, freiGB: Math.round(frei / 1073741824 * 10) / 10, gesamtGB: Math.round(gesamt / 1073741824 * 10) / 10, prozent: gesamt ? Math.round(frei / gesamt * 100) : null };
  } catch (e) { return { pfad: p, fehler: e.message }; }
}
const stunden = iso => { const t = Date.parse(iso || ''); return isNaN(t) ? null : Math.max(0, (Date.now() - t) / 3600e3); };
const rund = h => (h == null ? null : Math.round(h * 10) / 10);

/* Überwachung: Sicherungsalter, letzte Läufe, Zweitkopie, freier Platz, Nachtprüfung, Protokoll → Warnungen und Hinweise.
   o: { status (Inhalt von status.json), backupsDir, dataDir, zweitDir, key, dokumente, schwellen } */
function ueberwachung(o) {
  const st = o.status || {}, S = Object.assign({ sicherungStunden: 36, zweitkopieStunden: 36, nachtStunden: 36, platzMinGB: 2, platzMinProzent: 5 }, o.schwellen || {});
  const warnungen = [], hinweise = [];
  /* Sicherungen auf der Platte */
  let dateien = []; try { dateien = fs.readdirSync(o.backupsDir).filter(f => /^sicherung-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).sort(); } catch (e) { /* kein Ordner */ }
  const s = st.sicherung || {}; let letzte = s.name || st.backup || (dateien.length ? dateien[dateien.length - 1] : ''), zeit = s.zeit || '';
  if (!zeit && letzte) { try { zeit = fs.statSync(path.join(o.backupsDir, letzte)).mtime.toISOString(); } catch (e) { /* ohne Zeit */ } }
  const alter = stunden(zeit);
  const sicherung = { letzte, zeit, alterStunden: rund(alter), bytes: s.bytes || 0, dauer: s.dauer || '', dokumente: s.dokumente == null ? null : s.dokumente, ok: s.ok == null ? null : !!s.ok, fehler: s.fehler || '', anzahl: dateien.length, aelteste: dateien[0] || '', behalten: o.behalten || null };
  if (s.ok === false) warnungen.push('Letzte Sicherung fehlgeschlagen' + (s.zeit ? ' (' + String(s.zeit).replace('T', ' ').slice(0, 16) + ')' : '') + ': ' + (s.fehler || 'unbekannter Fehler'));
  if (!letzte) { if ((o.dokumente || 0) > 0) warnungen.push('Noch keine Sicherung geschrieben (' + o.dokumente + ' Dokumente ungesichert)'); }
  else if (alter != null && alter > S.sicherungStunden) warnungen.push('Letzte Sicherung ist ' + Math.round(alter) + ' Stunden alt (' + letzte + ')');
  /* Zweitkopie */
  const z = st.zweitkopie || {}, zweit = { eingerichtet: !!o.zweitDir, ziel: o.zweitDir || '', verschluesselt: !!o.key, zeit: z.zeit || '', alterStunden: rund(stunden(z.zeit)), ok: z.ok == null ? null : !!z.ok, dateien: z.dateien || 0, fehler: z.fehler || '', erreichbar: null };
  if (o.zweitDir) {
    zweit.erreichbar = fs.existsSync(o.zweitDir);
    if (!zweit.erreichbar) warnungen.push('Zweitkopie-Ordner nicht erreichbar: ' + o.zweitDir);
    if (z.ok === false) warnungen.push('Zweitkopie fehlgeschlagen' + (z.zeit ? ' (' + String(z.zeit).replace('T', ' ').slice(0, 16) + ')' : '') + ': ' + (z.fehler || 'unbekannter Fehler'));
    if (z.zeit && zweit.alterStunden > S.zweitkopieStunden) warnungen.push('Zweitkopie seit ' + Math.round(zweit.alterStunden) + ' Stunden nicht gelaufen');
    if (!o.key) hinweise.push('Die Zweitkopie ist unverschlüsselt; mit "backupKey" in config.json wird sie verschlüsselt (node server.js sicherungsschluessel).');
  } else hinweise.push('Keine Zweitkopie eingerichtet ("filesBackupDir" in config.json: zweiter Ordner, NAS oder eingehängtes Laufwerk).');
  /* Platz */
  const pd = platz(o.dataDir), pz = o.zweitDir && fs.existsSync(o.zweitDir) ? platz(o.zweitDir) : null;
  const wenig = p => p && !p.fehler && (p.frei < S.platzMinGB * 1073741824 || (p.prozent != null && p.prozent < S.platzMinProzent));
  if (pd.fehler) hinweise.push('Freier Platz des Datenlaufwerks nicht messbar: ' + pd.fehler); else if (wenig(pd)) warnungen.push('Wenig freier Platz auf dem Datenlaufwerk: ' + pd.freiGB + ' GB von ' + pd.gesamtGB + ' GB');
  if (pz && !pz.fehler && wenig(pz)) warnungen.push('Wenig freier Platz auf dem Laufwerk der Zweitkopie: ' + pz.freiGB + ' GB von ' + pz.gesamtGB + ' GB');
  /* Nachtprüfung und Protokoll */
  const n = st.last || null, nacht = n ? { zeit: n.at || '', ok: !!n.ok, fehler: n.fehler || '', dauer: n.dauer || '', alterStunden: rund(stunden(String(n.at || '').replace(' ', 'T'))) } : null;
  if (n && !n.ok) warnungen.push('Letzte nächtliche Prüfung fehlgeschlagen (' + (n.at || '') + '): ' + (n.fehler || ''));
  if (n && nacht.alterStunden != null && nacht.alterStunden > S.nachtStunden) warnungen.push('Nächtliche Prüfung seit ' + Math.round(nacht.alterStunden) + ' Stunden nicht gelaufen');
  const pk = st.protokoll || null;
  if (pk && pk.ok === false) warnungen.push('Änderungsprotokoll: ' + ((pk.fehler || []).length || 1) + ' Befund(e), zuerst: ' + ((pk.fehler || [])[0] || ''));
  /* Dateiprüfung der Belegdateien (Abschnitt 34) */
  const df = st.dateien || null;
  if (df && df.ok === false) warnungen.push('Dateiprüfung: ' + (df.befunde || (df.fehler || []).length || 1) + ' Datei(en) fehlen oder wurden verändert, zuerst: ' + ((df.fehler || [])[0] || ''));
  /* Liegengebliebene Journaldateien (Transaktionsjournal) */
  let journal = 0; try { const jd = path.join(o.dataDir, 'journal'); journal = fs.readdirSync(jd).filter(f => /^tx-.*\.json$/.test(f) && Date.now() - fs.statSync(path.join(jd, f)).mtimeMs > 3600e3).length; } catch (e) { /* kein Ordner */ }
  if (journal) warnungen.push(journal + ' Vorgang/Vorgänge liegen seit über einer Stunde im Transaktionsjournal (data/journal)');
  return { zeit: new Date().toISOString(), warnungen, hinweise, sicherung, zweitkopie: zweit, platz: { daten: pd, zweitkopie: pz }, nacht, protokoll: pk ? { ok: !!pk.ok, befunde: (pk.fehler || []).length, zeit: pk.zeit || '' } : null, dateien: df ? { ok: !!df.ok, befunde: df.befunde || (df.fehler || []).length, zeit: df.zeit || '', geprueft: df.geprueft || 0, gesperrt: df.gesperrt || 0 } : null, journal };
}

module.exports = { schluessel, neuerSchluessel, verschluesseln, entschluesseln, entschluesselnBuffer, istVerschluesselt, kopfLesen, zweitkopie, sicherungLesen, dateienZurueck, platz, ueberwachung, MAGIC };
