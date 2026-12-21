'use strict';
/* Änderungsprotokoll mit Hash-Kette (GoBD: Unveränderbarkeit nachweisbar machen)

   Jeder Eintrag ist eine JSON-Zeile in data/protokoll/audit-JJJJ-MM.log:
     { n, t, who, act, d, [h], v, s }
       n  laufende Nummer über alle Monatsdateien
       h  SHA-256 des gespeicherten Inhalts (bei „speichern“), damit Dokumentdateien prüfbar sind
       v  s des vorigen Eintrags (Kette), beim ersten Eintrag 64 Nullen
       s  SHA-256 über v und den Eintrag ohne s
   Jeden Monat beginnt eine neue Datei, die Kette läuft über die Dateigrenze weiter.
   Beim ersten Start wird ein älteres audit.log (ohne Kette) nach protokoll/audit-alt.log verschoben und mit seinem
   Hash im ersten Eintrag festgehalten; die Hashes aller vorhandenen Dokumente kommen als Ausgangsstand nach
   protokoll/basis.json, deren Hash ebenfalls im ersten Eintrag steht.

   pruefen() geht die ganze Kette durch, vergleicht jede Dokumentdatei mit dem zuletzt protokollierten Hash und
   meldet Brüche. Der Kopf (n, s) geht jede Nacht an die Zentrale; die Zentrale gibt ihren gespeicherten Anker
   zurück, und die nächste Prüfung stellt fest, ob der Eintrag an dieser Stelle noch derselbe ist.
   Eine beim Stromausfall abgeschnittene letzte Zeile wird beim Start entfernt und protokolliert. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NULL = '0'.repeat(64);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const inhaltHash = b => sha(JSON.stringify(b));
const DATEI = /^audit-(\d{4})-(\d{2})\.log$/;

function create(o) {
  const DIR = path.join(o.dataDir, 'protokoll');
  const log = o.log || (() => {});
  fs.mkdirSync(DIR, { recursive: true });
  const ANKER = path.join(DIR, 'anker.json'), BASIS = path.join(DIR, 'basis.json');
  let KOPF = { n: 0, s: NULL }, LETZTE = null;

  const dateien = () => fs.readdirSync(DIR).filter(f => DATEI.test(f)).sort();
  const monat = d => 'audit-' + d.toISOString().slice(0, 7) + '.log';

  function zeile(e) {
    const roh = { n: KOPF.n + 1, t: new Date().toISOString(), who: String(e.who || ''), act: String(e.act || ''), d: String(e.d || '') };
    if (e.h) roh.h = e.h;
    roh.v = KOPF.s;
    roh.s = sha(roh.v + JSON.stringify(roh));
    return roh;
  }
  function schreiben(e) {
    const z = zeile(e);
    fs.appendFileSync(path.join(DIR, monat(new Date(z.t))), JSON.stringify(z) + '\n');
    KOPF = { n: z.n, s: z.s };
    return z;
  }

  /* Start: Kopf aus der letzten Datei lesen, abgeschnittene letzte Zeile entfernen, Altbestand übernehmen */
  function oeffnen(docs) {
    const liste = dateien();
    let repariert = '';
    if (liste.length) {
      const f = path.join(DIR, liste[liste.length - 1]), txt = fs.readFileSync(f, 'utf8');
      const ende = txt.endsWith('\n') ? txt.length : txt.lastIndexOf('\n') + 1;
      if (ende < txt.length) { fs.truncateSync(f, Buffer.byteLength(txt.slice(0, ende))); repariert = txt.slice(ende).slice(0, 200); }
      const z = txt.slice(0, ende).trim().split('\n').filter(Boolean).pop();
      if (z) { const j = JSON.parse(z); KOPF = { n: j.n, s: j.s }; }
      else if (liste.length > 1) { const vor = fs.readFileSync(path.join(DIR, liste[liste.length - 2]), 'utf8').trim().split('\n').pop(); const j = JSON.parse(vor); KOPF = { n: j.n, s: j.s }; }
    }
    if (!KOPF.n) {                                         // Kette beginnt
      const alt = o.altDatei && fs.existsSync(o.altDatei) ? o.altDatei : '';
      let altHash = '', altZeilen = 0;
      if (alt) { const b = fs.readFileSync(alt); altHash = sha(b); altZeilen = b.toString('utf8').split('\n').filter(Boolean).length; fs.renameSync(alt, path.join(DIR, 'audit-alt.log')); }
      const basis = {}; for (const [p, b] of (docs || [])) basis[p] = inhaltHash(b);
      const btxt = JSON.stringify(basis); fs.writeFileSync(BASIS, btxt);
      schreiben({ who: 'Server', act: 'protokollkette begonnen', d: JSON.stringify({ basis: sha(btxt), dokumente: Object.keys(basis).length, alt: altHash, altZeilen }) });
      log('Änderungsprotokoll: Hash-Kette begonnen (' + Object.keys(basis).length + ' Dokumente als Ausgangsstand' + (alt ? ', ' + altZeilen + ' ältere Einträge gesichert' : '') + ').');
    }
    if (repariert) { schreiben({ who: 'Server', act: 'protokoll repariert', d: 'Unvollständige letzte Zeile entfernt (Abbruch beim Schreiben): ' + repariert }); log('Änderungsprotokoll: unvollständige letzte Zeile entfernt.'); }
  }

  const anker = () => { try { return JSON.parse(fs.readFileSync(ANKER, 'utf8')); } catch (e) { return null; } };
  function ankerSetzen(a) {
    if (!a || !(+a.n > 0) || !/^[0-9a-f]{64}$/.test(String(a.h || ''))) return;
    fs.writeFileSync(ANKER, JSON.stringify({ n: +a.n, h: String(a.h), zeit: String(a.zeit || new Date().toISOString()) }));
  }

  /* Ganze Kette und alle Dokumentdateien prüfen. docsDir: Ordner mit {p,b}-Dateien. */
  function pruefen(docsDir) {
    const t0 = Date.now(), fehler = [], erwartet = new Map(), a = anker();
    let vor = NULL, n = 0, start = null, beiAnker = null;
    const bruch = m => { if (fehler.length < 50) fehler.push(m); };
    for (const f of dateien()) {
      const zeilen = fs.readFileSync(path.join(DIR, f), 'utf8').split('\n');
      for (let i = 0; i < zeilen.length; i++) {
        if (!zeilen[i]) continue;
        let j; try { j = JSON.parse(zeilen[i]); } catch (e) { bruch(f + ' Zeile ' + (i + 1) + ': nicht lesbar'); continue; }
        const s = j.s; delete j.s;
        if (j.n !== n + 1) bruch(f + ' Zeile ' + (i + 1) + ': Nummer ' + j.n + ' statt ' + (n + 1) + ' (Eintrag fehlt oder ist eingefügt)');
        if (j.v !== vor) bruch(f + ' Zeile ' + (i + 1) + ' (Nr. ' + j.n + '): passt nicht zum vorigen Eintrag');
        if (sha(j.v + JSON.stringify(j)) !== s) bruch(f + ' Zeile ' + (i + 1) + ' (Nr. ' + j.n + '): Inhalt nachträglich geändert');
        if (!start) start = j;
        if (j.act === 'speichern' && j.h) erwartet.set(j.d, j.h); else if (j.act === 'löschen') erwartet.set(j.d, null);
        if (a && j.n === a.n) beiAnker = s;
        vor = s; n = j.n;
      }
    }
    /* Ausgangsstand und Altbestand gegen den ersten Eintrag */
    const basis = new Map();
    if (start) {
      let g = {}; try { g = JSON.parse(start.d); } catch (e) { /* unten */ }
      let btxt = ''; try { btxt = fs.readFileSync(BASIS, 'utf8'); } catch (e) { bruch('basis.json fehlt'); }
      if (btxt && sha(btxt) !== g.basis) bruch('basis.json (Ausgangsstand) wurde verändert');
      else if (btxt) for (const [p, h] of Object.entries(JSON.parse(btxt))) basis.set(p, h);
      const altF = path.join(DIR, 'audit-alt.log');
      if (g.alt) { try { if (sha(fs.readFileSync(altF)) !== g.alt) bruch('audit-alt.log (ältere Einträge) wurde verändert'); } catch (e) { bruch('audit-alt.log fehlt'); } }
    }
    /* Dokumentdateien gegen den zuletzt protokollierten Stand */
    let dokumente = 0, abweichend = 0;
    if (docsDir) {
      const ist = new Map();
      for (const f of fs.readdirSync(docsDir)) {
        if (!f.endsWith('.json')) continue;
        try { const v = JSON.parse(fs.readFileSync(path.join(docsDir, f), 'utf8')); if (v && v.p) ist.set(v.p, inhaltHash(v.b)); } catch (e) { bruch('Dokumentdatei ' + f + ' nicht lesbar'); }
      }
      const soll = new Map(basis); for (const [p, h] of erwartet) soll.set(p, h);
      for (const [p, h] of ist) { dokumente++; if (!soll.has(p)) { abweichend++; bruch('Dokument ' + p + ' ist ohne Protokolleintrag entstanden'); } else if (soll.get(p) !== h) { abweichend++; bruch('Dokument ' + p + ' wurde außerhalb der Software geändert'); } }
      for (const [p, h] of soll) if (h && !ist.has(p)) { abweichend++; bruch('Dokument ' + p + ' fehlt, ohne dass es gelöscht wurde'); }
    }
    if (a && a.n > n) bruch('Die Zentrale kennt Eintrag ' + a.n + ' (Stand ' + String(a.zeit).slice(0, 10) + '), das Protokoll endet bei ' + n + ': Einträge wurden entfernt');
    else if (a && beiAnker && beiAnker !== a.h) bruch('Eintrag ' + a.n + ' weicht vom Stand ab, den die Zentrale am ' + String(a.zeit).slice(0, 10) + ' bestätigt hat');
    if (n !== KOPF.n || vor !== KOPF.s) bruch('Das Protokoll auf der Platte endet anders als im laufenden Server');
    LETZTE = { ok: !fehler.length, zeit: new Date().toISOString(), eintraege: n, kopf: vor, dokumente, abweichend, fehler, dauerMs: Date.now() - t0,
      anker: a ? { n: a.n, zeit: a.zeit, h: beiAnker || '' } : null };
    return LETZTE;
  }

  return { oeffnen, schreiben, pruefen, anker, ankerSetzen, kopf: () => Object.assign({}, KOPF), letzte: () => LETZTE, inhaltHash, dir: DIR };
}

module.exports = { create, inhaltHash, sha };
