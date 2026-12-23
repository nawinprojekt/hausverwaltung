'use strict';
/* Datenexport als Exit-Garantie (server/LIESMICH.md Abschnitt 27)

   Schreibt den ganzen Datenbestand in eine Ordner- und Dateistruktur, die ein Prüfer oder ein Nachfolger ohne diese
   Software lesen kann: je Liste eine CSV-Datei (Semikolon, UTF-8 mit BOM, Dezimalkomma) und eine JSON-Datei mit den
   exakten Werten, Schreiben und Protokolle zusätzlich als Textdateien, alle hochgeladenen Dateien unter ihrem
   Originalnamen mit einer Zuordnungsliste, eingebettete Bilder als Dateien, das Änderungsprotokoll des Servers, die
   Rohdaten als Ganzes und ein Inhaltsverzeichnis (INHALT.md, INHALT.json mit SHA-256 jeder Datei).
   Ziel ist ein Ordner oder eine ZIP-Datei; die ZIP-Datei entsteht als Strom (auch direkt in eine HTTP-Antwort),
   damit auch große Dateiablagen nicht in den Speicher müssen. Keine Abhängigkeiten außer Node. */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

/* ---------- Welche Liste gehört in welchen Ordner, und wie heißt sie für Menschen ---------- */
const ORDNER = [
  ['01 Stammdaten', {
    objekte: 'Objekte', einheiten: 'Einheiten', zugaenge: 'Personen (Mieter, Eigentümer, Kontakte)', mv: 'Mietverträge', mvvers: 'Mietsicherheiten und Absicherungen',
    mvfelder: 'Zusatzfelder der Mietverträge', untervermietung: 'Untervermietungen', handwerker: 'Handwerker und Lieferanten', ma: 'Mitarbeiter', vertraege: 'Verwalterverträge',
    konten: 'Kontenplan', versich: 'Versicherungen', wartungsvertraege: 'Wartungsverträge', darlehen: 'Darlehen', anlagen: 'Technische Anlagen', bauteile: 'Bauteile (Instandhaltungsplan)',
    schluessel: 'Schlüssel', zaehler: 'Zählerstände', verbrauch: 'Verbrauchswerte', etagen: 'Etagen', klauseln: 'Vertragsklauseln', vorlagen: 'Textvorlagen', pflichten: 'Prüfserien (Verkehrssicherung)',
    bankregeln: 'Bankregeln (Zuordnung)', warteliste: 'Warteliste', winterdienst: 'Winterdienst'
  }],
  ['02 Buchungen', {
    buchungen: 'Buchungen', soll: 'Sollstellungen (Forderungen)', bank: 'Kontoauszüge (Bankumsätze)', zlauf: 'Zahlungsläufe', raten: 'Ratenzahlungen', esalden: 'Eröffnungssalden',
    posten: 'Offene Posten', rechnungen: 'Eingangsrechnungen', ausg: 'Ausgangsrechnungen (Honorare, Provisionen)', sonderhon: 'Sonderhonorare', provisionen: 'Provisionen',
    mietmind: 'Mietminderungen', mietminderungen: 'Mietminderungen (Vorgänge)', fest: 'Festschreibungen (GoBD)', rwm: 'Rücklastschriften und Mahnwesen', uebst: 'Übergabestände (Objektübernahme)'
  }],
  ['03 Abrechnungen', { bka: 'Betriebskostenabrechnungen', hka: 'Hausgeldabrechnungen', heizk: 'Heizkostenabrechnungen', wp: 'Wirtschaftspläne', bkfr: 'Betriebskosten-Fristen', mwj: 'Wirtschaftsjahre' }],
  ['04 Versammlungen und Beschlüsse', {
    etv: 'Eigentümerversammlungen', mits: 'Mitschriften der Versammlungen (Text, bis zur Löschung)', tops: 'Tagesordnungspunkte', beschl: 'Beschluss-Sammlung', beschluesse: 'Beschlüsse', umlaufbeschluesse: 'Umlaufbeschlüsse', abstimm: 'Abstimmungen',
    protok: 'Versammlungsprotokolle', antraege: 'Anträge der Eigentümer', bauveraenderungen: 'Bauliche Veränderungen', belegeinsichten: 'Belegeinsichten', eiglog: 'Eigentümerwechsel'
  }],
  ['05 Vorgänge', {
    tickets: 'Tickets und Vorgänge', auftraege: 'Aufträge', angebote: 'Angebote', angebotsvergleiche: 'Angebotsvergleiche', vergaben: 'Vergaben', ketten: 'Vorgangsketten', schaeden: 'Schäden',
    versschaeden: 'Versicherungsschäden', rechtsfaelle: 'Rechtsfälle', uebergaben: 'Übergabeprotokolle', rundgaenge: 'Begehungen und Rundgänge', einsaetze: 'Hausmeister-Einsätze',
    wiedtick: 'Wiederkehrende Tickets', termine: 'Termine', anrufe: 'Anrufe', posteingang: 'Posteingang', mails: 'E-Mails', maillog: 'Mail-Protokoll', rundschr: 'Rundschreiben',
    brett: 'Schwarzes Brett (Aushänge)', unterlagen: 'Unterlagen für das Portal', joins: 'Verknüpfungen', ablrund: 'Ablage-Abgleich', kiq: 'KI-Aufträge', kij: 'KI-Journal', zeich: 'Zeichnungen'
  }],
  ['06 Vermarktung', { expose: 'Exposés', inserate: 'Inserate', anfragen: 'Anfragen (Interessenten)', besicht: 'Besichtigungen', selbst: 'Selbstauskünfte', suchprofile: 'Suchprofile', maklervertr: 'Maklerverträge' }],
  ['07 Personal', { stempel: 'Stempeluhr', krank: 'Krankmeldungen', ztabw: 'Kernarbeitszeit – Abweichungen', tzeit: 'Arbeitszeit', zeit: 'Zeiterfassung', urlaub: 'Urlaub', weiterb: 'Weiterbildung', bonus: 'Bonusverteilungen' }],
  ['08 Schreiben', { doks: 'Schreiben (Briefe und Entwürfe)', dokumente: 'Dokumente (Akte und Objektablage)', vdok: 'Vertragsdokumente', ableingang: 'Objektablage – Eingang', abljournal: 'Objektablage – Journal', loeschliste: 'Objektablage – Löschliste (Aufbewahrungsfristen)', ablmig: 'Objektablage – Überführungen alter Ordner' }],
  ['09 Protokolle', { chlog: 'Änderungsprotokoll der App', importlog: 'Import-Protokoll', trash: 'Papierkorb (gelöschte Einträge)' }]
];
const WEITERE = '09 Protokolle/Weitere Listen';
const EINSTELLUNGEN = '01 Stammdaten/Einstellungen';
const DOKUMENTE = '10 Dokumente';
/* Listen, deren Einträge zusätzlich als lesbare Textdatei herauskommen */
const TEXTE = {
  doks: { ordner: '08 Schreiben/Schreiben als Text', titel: ['titel', 'art'], text: 'text', felder: ['datum', 'zeit', 'von', 'st', 'empf', 'obj', 'einh', 'zn', 'ver'] },
  rundschr: { ordner: '08 Schreiben/Rundschreiben als Text', titel: ['betr'], text: 'text', felder: ['datum', 'an', 'obj', 'vers'] },
  protok: { ordner: '04 Versammlungen und Beschlüsse/Protokolle als Text', titel: ['titel'], text: 'text', felder: ['obj', 'datum', 'gespeichert'] },
  vorlagen: { ordner: '01 Stammdaten/Textvorlagen als Text', titel: ['name'], text: 'text', felder: ['kat'] }
};
/* Häufige Feldnamen, damit ein Fremder die Spalten versteht */
const FELDER = [
  ['id', 'eindeutige Kennung des Eintrags; andere Listen verweisen mit Feldern wie sid, mvid, etv, kid auf diese Kennung'],
  ['obj', 'Objekt (Name und Anschrift, wie in der Liste Objekte)'], ['einh', 'Einheit (Wohnung, Gewerbe, Stellplatz) innerhalb des Objekts'],
  ['st / status', 'Stand des Eintrags'], ['datum / am / wv / frist / faellig', 'Datum als JJJJ-MM-TT'], ['monat', 'Monat als JJJJ-MM'],
  ['betrag / miete / nk / kaution / praemie / hon', 'Geldbetrag in Euro (CSV mit Dezimalkomma, JSON mit Punkt)'], ['mea', 'Miteigentumsanteile'], ['flaeche', 'Fläche in m²'],
  ['von / zu / me', 'Person, die den Eintrag angelegt oder bearbeitet hat'], ['iban / mref / e2e', 'IBAN, Mandatsreferenz, Ende-zu-Ende-Kennung (SEPA)'],
  ['bez', 'bezahlt am (Sollstellungen) oder Bezeichnung (Konten)'], ['stufe', 'Mahnstufe'], ['sid / mvid / kid / zid', 'Verweis auf Sollstellung, Mietvertrag, Kontakt, Zugang'],
  ['url', 'Verweis auf eine Datei: /api/files/<Kennung> steht in dokumente.csv (Ordner ' + DOKUMENTE + ')']
];

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const CRCT = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crcWeiter(c, buf) { for (let i = 0; i < buf.length; i++) c = CRCT[(c ^ buf[i]) & 255] ^ (c >>> 8); return c; }
const crc32 = buf => (crcWeiter(-1, buf) ^ -1) >>> 0;
const RESERVIERT = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
/* Dateiname für Windows, macOS und Linux ungefährlich machen */
function sicher(name, max) {
  let s = String(name == null ? '' : name).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (!s || RESERVIERT.test(s)) s = '_' + s;
  if (s.length > (max || 120)) { const e = path.extname(s); s = s.slice(0, (max || 120) - e.length) + e; }
  return s;
}
const stempel = d => { d = d || new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + '-' + p(d.getMinutes()); };
const lesbar = d => { const p = n => String(n).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() + ', ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ' Uhr'; };
const mb = n => (n / 1048576).toFixed(1).replace('.', ',') + ' MB';

/* ---------- CSV (Semikolon, UTF-8 mit BOM, Dezimalkomma, Zeilenende CRLF) ---------- */
function csvWert(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : '';
  if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  /* Tabellenkalkulationen führen Zellen aus, die wie Formeln aussehen. Telefonnummern (+49 …) und negative Zahlen bleiben lesbar. */
  if (/^[=@\t\r]/.test(s) || /^[+-](?![\d.,\s])/.test(s)) s = "'" + s;
  if (/[;"\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function spalten(rows) {
  const cols = [];
  const seen = new Set();
  for (const r of rows) if (r && typeof r === 'object' && !Array.isArray(r)) for (const k of Object.keys(r)) if (!seen.has(k) && r[k] !== undefined) { seen.add(k); cols.push(k); }
  if (seen.has('id')) { cols.splice(cols.indexOf('id'), 1); cols.unshift('id'); }
  return cols;
}
function csv(rows, cols) {
  cols = cols || spalten(rows);
  const z = [cols.map(csvWert).join(';')];
  for (const r of rows) z.push(r && typeof r === 'object' && !Array.isArray(r) ? cols.map(c => csvWert(r[c])).join(';') : csvWert(r));
  return '\uFEFF' + z.join('\r\n') + '\r\n';
}

/* ---------- Ziele: Ordner oder ZIP-Strom. Beide liefern je Eintrag Größe und SHA-256. ---------- */
function pumpe(readable, aufChunk) {
  return new Promise((res, rej) => {
    readable.on('data', c => { readable.pause(); aufChunk(c).then(() => readable.resume(), e => { readable.destroy(); rej(e); }); });
    readable.on('end', res); readable.on('error', rej);
  });
}
const quelleStrom = q => (Buffer.isBuffer(q) ? require('stream').Readable.from([q]) : fs.createReadStream(q.datei));

function ordnerZiel(root) {
  return {
    async eintrag(rel, quelle) {
      const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true });
      const h = crypto.createHash('sha256'); let n = 0;
      const out = fs.createWriteStream(f);
      await pumpe(quelleStrom(quelle), async c => { h.update(c); n += c.length; if (!out.write(c)) await new Promise(r => out.once('drain', r)); });
      await new Promise((res, rej) => { out.on('error', rej); out.end(res); });
      return { bytes: n, sha256: h.digest('hex') };
    },
    async ende() { return { pfad: root }; }
  };
}
function dosZeit(d) {
  d = d || new Date();
  return { zd: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), zt: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1) };
}
const KEIN_DEFLATE = /\.(jpe?g|png|gif|webp|avif|heic|mp4|m4v|mov|webm|mkv|mp3|m4a|ogg|aac|zip|gz|7z|rar|pdf|docx|xlsx|pptx)$/i;
/* ZIP mit Datenbeschreibern (Bit 3): Größe und Prüfsumme kommen hinter den Daten, deshalb lässt sich die Datei
   streamen, ohne vorher alles zu lesen. Bit 11: Dateinamen in UTF-8. Grenze 4 GB je Eintrag und insgesamt (kein ZIP64). */
function zipZiel(out, oben) {
  const cd = []; let off = 0, fehler = null, fertig = false;
  out.on('error', e => { fehler = fehler || e; }); out.on('close', () => { if (!fertig) fehler = fehler || new Error('Die Verbindung wurde beendet.'); });
  const schreiben = async buf => {
    if (fehler) throw fehler;
    off += buf.length;
    if (!out.write(buf)) await new Promise((res, rej) => { const ok = () => { out.off('error', bad); res(); }, bad = e => { out.off('drain', ok); rej(e || fehler || new Error('Verbindung beendet')); }; out.once('drain', ok); out.once('error', bad); out.once('close', bad); });
  };
  const pre = oben ? oben.replace(/\/+$/, '') + '/' : '';
  return {
    async eintrag(rel, quelle, opt) {
      opt = opt || {};
      const name = pre + rel.split(path.sep).join('/'), nm = Buffer.from(name, 'utf8'), { zd, zt } = dosZeit(opt.mtime), method = opt.deflate === false || KEIN_DEFLATE.test(name) ? 0 : 8;
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); lh.writeUInt16LE(method, 8); lh.writeUInt16LE(zt, 10); lh.writeUInt16LE(zd, 12); lh.writeUInt16LE(nm.length, 26);
      const start = off;
      await schreiben(Buffer.concat([lh, nm]));
      const h = crypto.createHash('sha256'); let crc = -1, usize = 0, csize = 0;
      if (method === 8) {
        const d = zlib.createDeflateRaw({ level: 6 });
        const ausgabe = pumpe(d, async c => { csize += c.length; await schreiben(c); });
        await pumpe(quelleStrom(quelle), async c => { h.update(c); crc = crcWeiter(crc, c); usize += c.length; if (!d.write(c)) await new Promise(r => d.once('drain', r)); });
        d.end(); await ausgabe;
      } else {
        await pumpe(quelleStrom(quelle), async c => { h.update(c); crc = crcWeiter(crc, c); usize += c.length; csize += c.length; await schreiben(c); });
      }
      crc = (crc ^ -1) >>> 0;
      if (usize > 0xFFFFFFFF || csize > 0xFFFFFFFF || off > 0xFFFFFF00) throw new Error('Die ZIP-Datei wäre größer als 4 GB. Bitte den Export als Ordner schreiben: node server.js export <ordner>');
      const dd = Buffer.alloc(16); dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc, 4); dd.writeUInt32LE(csize, 8); dd.writeUInt32LE(usize, 12);
      await schreiben(dd);
      cd.push({ nm, method, zt, zd, crc, csize, usize, start });
      return { bytes: usize, sha256: h.digest('hex') };
    },
    async ende() {
      const cdStart = off;
      for (const e of cd) {
        const b = Buffer.alloc(46); b.writeUInt32LE(0x02014b50, 0); b.writeUInt16LE(20, 4); b.writeUInt16LE(20, 6); b.writeUInt16LE(0x0808, 8); b.writeUInt16LE(e.method, 10); b.writeUInt16LE(e.zt, 12); b.writeUInt16LE(e.zd, 14);
        b.writeUInt32LE(e.crc, 16); b.writeUInt32LE(e.csize, 20); b.writeUInt32LE(e.usize, 24); b.writeUInt16LE(e.nm.length, 28); b.writeUInt32LE(e.start, 42);
        await schreiben(Buffer.concat([b, e.nm]));
      }
      const eo = Buffer.alloc(22); eo.writeUInt32LE(0x06054b50, 0); eo.writeUInt16LE(cd.length, 8); eo.writeUInt16LE(cd.length, 10); eo.writeUInt32LE(off - cdStart, 12); eo.writeUInt32LE(cdStart, 16);
      await schreiben(eo);
      fertig = true;
      await new Promise((res, rej) => { if (fehler) return rej(fehler); out.once('error', rej); out.end(res); });
      return { bytes: off, eintraege: cd.length };
    }
  };
}

/* ---------- Der Export ---------- */
/* o: { D, dateienOrdner, protokollOrdner, benutzer, name, version, von, log, ziel: { ordner } oder { strom, oben } } */
async function exportieren(o) {
  const D = JSON.parse(JSON.stringify(o.D || {})), log = o.log || (() => {}), jetzt = new Date();
  const ziel = o.ziel.strom ? zipZiel(o.ziel.strom, o.ziel.oben) : ordnerZiel(o.ziel.ordner);
  const pruefsummen = {}, inhalt = { format: 'hausverwaltung-export', version: 1, erstellt: jetzt.toISOString(), programm: 'Hausverwaltung mit Wissen ' + (o.version || ''), verwaltung: o.name || '', von: o.von || '', listen: [], texte: [], einstellungen: [], dokumente: { anzahl: 0, bytes: 0, eingebettet: 0, ohneMeta: 0 }, protokoll: [] };
  let bytes = 0;
  const ab = async (rel, quelle, opt) => { const r = await ziel.eintrag(rel, quelle, opt); pruefsummen[rel.split(path.sep).join('/')] = { bytes: r.bytes, sha256: r.sha256 }; bytes += r.bytes; return r; };
  const text = (rel, s) => ab(rel, Buffer.from(s, 'utf8'));
  const namen = new Map(); // je Ordner die vergebenen Dateinamen, damit nichts überschrieben wird
  const eindeutig = (ordner, name) => { const k = ordner.toLowerCase(); let m = namen.get(k); if (!m) namen.set(k, m = new Set()); let s = name, i = 1; const e = path.extname(name), b = name.slice(0, name.length - e.length); while (m.has(s.toLowerCase())) s = b + '_' + (++i) + e; m.add(s.toLowerCase()); return s; };

  /* 1. Dateiverweise und eingebettete Daten in allen Listen finden; eingebettete Dateien herausschreiben */
  const verwendung = new Map(); // Datei-Kennung → ["liste id feld", …]
  const ORD_EINGEBETTET = DOKUMENTE + '/Eingebettet';
  const eingebettet = [];
  const MIME_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'text/plain': '.txt', 'application/xml': '.xml', 'text/xml': '.xml' };
  const merken = (id, wo) => { const l = verwendung.get(id) || []; if (l.length < 20) l.push(wo); verwendung.set(id, l); };
  async function suchen(v, liste, rid, feld) {
    if (typeof v === 'string') {
      const m = /^\/api\/files\/([a-f0-9]{32})$/.exec(v) || /\/api\/files\/([a-f0-9]{32})/.exec(v);
      if (m) { merken(m[1], liste + ' ' + rid + ' ' + feld); return v; }
      const d = /^data:([\w.+-]+\/[\w.+-]+)(;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/.exec(v);
      if (d && v.length > 100) {
        const ext = MIME_EXT[d[1].toLowerCase()] || '.bin', name = eindeutig(ORD_EINGEBETTET, sicher(liste + '_' + rid + '_' + String(feld).replace(/[^\w.-]+/g, '_'), 80) + ext);
        let buf; try { buf = Buffer.from(d[3].replace(/\s/g, ''), 'base64'); } catch (e) { return v; }
        await ab(path.join(ORD_EINGEBETTET, name), buf);
        eingebettet.push({ datei: ORD_EINGEBETTET + '/' + name, liste, id: rid, feld, typ: d[1], bytes: buf.length });
        return '→ ' + ORD_EINGEBETTET + '/' + name;
      }
      return v;
    }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = await suchen(v[i], liste, rid, feld + '[' + i + ']'); return v; }
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = await suchen(v[k], liste, rid, feld ? feld + '.' + k : k); return v; }
    return v;
  }
  for (const k of Object.keys(D)) {
    const v = D[k];
    if (Array.isArray(v)) { for (const r of v) if (r && typeof r === 'object') await suchen(r, k, r.id == null ? '?' : String(r.id), ''); }
    else if (v && typeof v === 'object') await suchen(v, k, '-', '');
  }

  /* 2. Listen: CSV und JSON je Liste, geordnet nach Ordnern */
  const zuordnung = {}; for (const [ordner, m] of ORDNER) for (const k in m) zuordnung[k] = { ordner, name: m[k] };
  const listen = Object.keys(D).filter(k => Array.isArray(D[k])).sort((a, b) => { const oa = (zuordnung[a] || { ordner: WEITERE }).ordner, ob = (zuordnung[b] || { ordner: WEITERE }).ordner; return oa < ob ? -1 : oa > ob ? 1 : a < b ? -1 : a > b ? 1 : 0; });
  let datensaetze = 0;
  for (const k of listen) {
    const rows = D[k], z = zuordnung[k] || { ordner: WEITERE, name: k }, cols = spalten(rows);
    await text(path.join(z.ordner, k + '.csv'), csv(rows, cols));
    await text(path.join(z.ordner, k + '.json'), JSON.stringify(rows, null, 1));
    datensaetze += rows.length;
    inhalt.listen.push({ schluessel: k, name: z.name, ordner: z.ordner, csv: z.ordner + '/' + k + '.csv', json: z.ordner + '/' + k + '.json', anzahl: rows.length, spalten: cols });
    const t = TEXTE[k];
    if (t && rows.length) {
      let n = 0;
      for (const r of rows) {
        if (!r || typeof r !== 'object' || typeof r[t.text] !== 'string' || !r[t.text].trim()) continue;
        const titel = t.titel.map(f => r[f]).filter(Boolean).join(' – ') || k, kopf = t.felder.filter(f => r[f] != null && r[f] !== '').map(f => f + ': ' + (typeof r[f] === 'string' ? r[f].replace(/\s*\n\s*/g, ' | ') : JSON.stringify(r[f])));
        const name = eindeutig(t.ordner, sicher((r.datum ? String(r.datum).slice(0, 10) + ' ' : '') + titel, 100) + '.txt');
        await text(path.join(t.ordner, name), titel + '\r\n' + '='.repeat(Math.min(70, titel.length)) + '\r\n' + kopf.join('\r\n') + (kopf.length ? '\r\n' : '') + 'id: ' + (r.id == null ? '' : r.id) + '\r\n\r\n' + String(r[t.text]).replace(/\r?\n/g, '\r\n') + '\r\n');
        n++;
      }
      inhalt.texte.push({ schluessel: k, ordner: t.ordner, anzahl: n });
    }
  }
  /* Einstellungen und Einzelwerte (keine Listen): je Schlüssel eine JSON-Datei */
  const sonstige = {};
  for (const k of Object.keys(D)) {
    const v = D[k];
    if (Array.isArray(v)) continue;
    if (v && typeof v === 'object') { await text(path.join(EINSTELLUNGEN, k + '.json'), JSON.stringify(v, null, 1)); inhalt.einstellungen.push({ schluessel: k, datei: EINSTELLUNGEN + '/' + k + '.json', felder: Object.keys(v).length }); }
    else sonstige[k] = v;
  }
  if (Object.keys(sonstige).length) { await text(path.join(EINSTELLUNGEN, 'einzelwerte.json'), JSON.stringify(sonstige, null, 1)); inhalt.einstellungen.push({ schluessel: '(Einzelwerte)', datei: EINSTELLUNGEN + '/einzelwerte.json', felder: Object.keys(sonstige).length }); }
  /* Benutzerkonten ohne Geheimnisse */
  if (Array.isArray(o.benutzer) && o.benutzer.length) {
    const rows = o.benutzer.map(u => ({ id: u.id, login: u.login, name: u.name, rolle: u.role, gesperrt: !!u.disabled, angelegt: u.created || '', mail: u.mail || '', zweiFaktor: !!u.totpOn }));
    await text(path.join('01 Stammdaten', 'benutzerkonten.csv'), csv(rows));
    inhalt.listen.push({ schluessel: 'benutzerkonten', name: 'Benutzerkonten des Servers (ohne Passwörter)', ordner: '01 Stammdaten', csv: '01 Stammdaten/benutzerkonten.csv', json: '', anzahl: rows.length, spalten: spalten(rows) });
  }

  /* 3. Dateien (Fotos, Belege, Videos, Anhänge) unter ihrem Originalnamen, mit Zuordnungsliste */
  const dok = [];
  if (o.dateienOrdner && fs.existsSync(o.dateienOrdner)) {
    const alle = fs.readdirSync(o.dateienOrdner), metas = new Map(), ids = new Set();
    for (const f of alle) { if (/^[a-f0-9]{32}$/.test(f)) ids.add(f); else if (/^[a-f0-9]{32}\.json$/.test(f)) { try { metas.set(f.slice(0, 32), JSON.parse(fs.readFileSync(path.join(o.dateienOrdner, f), 'utf8'))); } catch (e) { /* ohne Meta */ } } }
    for (const id of [...ids].sort()) {
      const abs = path.join(o.dateienOrdner, id), m = metas.get(id) || null; let st; try { st = fs.statSync(abs); if (!st.isFile()) continue; } catch (e) { continue; }
      const orig = (m && m.name) || id, name = eindeutig(DOKUMENTE, id.slice(0, 8) + '_' + sicher(orig, 100));
      const r = await ab(path.join(DOKUMENTE, name), { datei: abs }, { mtime: m && m.at ? new Date(m.at) : st.mtime });
      dok.push({ 'Datei im Export': DOKUMENTE + '/' + name, Originalname: orig, Typ: (m && m.type) || '', 'Größe (Bytes)': r.bytes, 'Hochgeladen am': (m && m.at) || '', 'Hochgeladen von': (m && m.byName) || '', 'SHA-256': r.sha256, Kennung: id, 'Verweis in den Daten': '/api/files/' + id, 'Verwendet in': (verwendung.get(id) || []).join(', ') || (m && m.by === 'bewerber' ? 'Bewerbungsunterlage' : '') });
      if (!m) inhalt.dokumente.ohneMeta++;
      inhalt.dokumente.bytes += r.bytes;
    }
    inhalt.dokumente.anzahl = dok.length;
    await text(path.join(DOKUMENTE, 'dokumente.csv'), csv(dok));
    await text(path.join(DOKUMENTE, 'dokumente.json'), JSON.stringify(dok, null, 1));
  }
  const fehlend = [...verwendung.keys()].filter(id => !dok.some(d => d.Kennung === id));
  if (eingebettet.length) { inhalt.dokumente.eingebettet = eingebettet.length; await text(path.join(ORD_EINGEBETTET, 'eingebettet.csv'), csv(eingebettet.map(e => ({ 'Datei im Export': e.datei, Liste: e.liste, Eintrag: e.id, Feld: e.feld, Typ: e.typ, 'Größe (Bytes)': e.bytes })))); }

  /* 4. Änderungsprotokoll des Servers (Hash-Kette) unverändert mitgeben */
  if (o.protokollOrdner && fs.existsSync(o.protokollOrdner)) {
    for (const f of fs.readdirSync(o.protokollOrdner).sort()) {
      if (!/^(audit-.*\.log|basis\.json|anker\.json)$/.test(f)) continue;
      const abs = path.join(o.protokollOrdner, f); let st; try { st = fs.statSync(abs); if (!st.isFile()) continue; } catch (e) { continue; }
      const r = await ab(path.join('09 Protokolle', 'Änderungsprotokoll Server', f), { datei: abs }, { mtime: st.mtime });
      inhalt.protokoll.push({ datei: '09 Protokolle/Änderungsprotokoll Server/' + f, bytes: r.bytes });
    }
  }

  /* 5. Rohdaten als Ganzes (unverändert, auch eingebettete Daten) */
  await text(path.join('Rohdaten', 'daten.json'), JSON.stringify(o.D || {}, null, 1));
  if (dok.length) await text(path.join('Rohdaten', 'dateien-meta.json'), JSON.stringify(dok, null, 1));

  /* 6. Inhaltsverzeichnis */
  inhalt.listenAnzahl = listen.length; inhalt.datensaetze = datensaetze; inhalt.fehlendeDateien = fehlend;
  const objekte = (D.objekte || []).filter(x => x && typeof x === 'object');
  const zaehl = (k, f) => (D[k] || []).filter(x => x && x.obj === f).length;
  const md = [];
  md.push('# Datenexport ' + (o.name ? o.name + ' ' : '') + '– Stand ' + lesbar(jetzt), '');
  md.push('Erstellt mit ' + inhalt.programm + (o.von ? ' durch ' + o.von : '') + '. Enthalten sind ' + datensaetze + ' Datensätze in ' + listen.length + ' Listen, ' + dok.length + ' hochgeladene Dateien (' + mb(inhalt.dokumente.bytes) + ')' + (eingebettet.length ? ', ' + eingebettet.length + ' eingebettete Bilder oder Dateien' : '') + ' und das Änderungsprotokoll des Servers. Dieser Export ist vollständig: Er enthält alle Daten, die die Software hält, auch Bewerber- und Personaldaten. Bitte entsprechend geschützt aufbewahren und weitergeben.', '');
  md.push('## So lesen Sie diesen Export', '');
  md.push('- **Je Liste zwei Dateien mit demselben Inhalt:** `name.csv` zum Öffnen in Excel, LibreOffice oder einem Texteditor (Trennzeichen Semikolon, Zeichensatz UTF-8 mit BOM, Dezimalkomma, Datum als JJJJ-MM-TT, Ja/Nein als ja/nein, verschachtelte Angaben als JSON-Text in der Zelle) und `name.json` mit den exakten Werten (Zahlen mit Punkt, Verschachtelungen als Struktur). Für eine Übernahme in andere Software ist die JSON-Datei die verlässlichere Quelle.');
  md.push('- **Spalten** sind die Feldnamen der Software. Die häufigsten stehen unten unter „Feldnamen“. Fehlt ein Feld bei einem Eintrag, ist die Zelle leer.');
  md.push('- **Verweise zwischen Listen** laufen über die Kennung `id` (zum Beispiel `sid` in Kontoauszügen auf `id` der Sollstellung) und über den Objektnamen `obj` sowie die Einheit `einh`.');
  md.push('- **Dateien** (Fotos, Belege, Videos, Anhänge) liegen im Ordner `' + DOKUMENTE + '` unter ihrem Originalnamen, mit einer Kennung davor. `dokumente.csv` sagt zu jeder Datei, in welcher Liste und welchem Eintrag sie verwendet wird; in den Daten steht sie als `/api/files/<Kennung>`.' + (eingebettet.length ? ' Bilder, die direkt in den Daten gespeichert waren, liegen in `' + ORD_EINGEBETTET + '`; in CSV und JSON steht an ihrer Stelle der Pfad (die Rohdaten enthalten sie unverändert).' : ''));
  md.push('- **Schreiben, Rundschreiben, Versammlungsprotokolle und Textvorlagen** gibt es zusätzlich als Textdateien in den Unterordnern „… als Text“.');
  md.push('- **Änderungsprotokoll des Servers** (`09 Protokolle/Änderungsprotokoll Server`): eine JSON-Zeile je Vorgang (wer, wann, was) mit Hash-Kette; `basis.json` ist der Ausgangsstand. Die Felder sind in `server/protokoll.js` der Software beschrieben.');
  md.push('- **Rohdaten** (`Rohdaten/daten.json`): der komplette Datenbestand als eine JSON-Datei, so wie die Software ihn speichert. Diese Datei lässt sich in der Software unter Einstellungen › Datensicherung wieder einspielen.');
  md.push('- **Prüfsummen:** `INHALT.json` enthält zu jeder Datei dieses Exports Größe und SHA-256, dazu dieses Inhaltsverzeichnis als Daten.', '');
  md.push('## Feldnamen', '', '| Feld | Bedeutung |', '|---|---|');
  for (const [f, b] of FELDER) md.push('| `' + f + '` | ' + b + ' |');
  md.push('');
  if (objekte.length) {
    md.push('## Objekte', '', '| Objekt | Art | Einheiten | Mietverträge | Personen | Sollstellungen | Buchungen |', '|---|---|---|---|---|---|---|');
    for (const x of objekte) md.push('| ' + String(x.name || '').replace(/\|/g, '/') + ' | ' + String(x.art || '').replace(/\|/g, '/') + ' | ' + zaehl('einheiten', x.name) + ' | ' + zaehl('mv', x.name) + ' | ' + zaehl('zugaenge', x.name) + ' | ' + zaehl('soll', x.name) + ' | ' + zaehl('buchungen', x.name) + ' |');
    md.push('');
  }
  md.push('## Inhalt', '');
  let letzter = '';
  for (const l of inhalt.listen) {
    if (l.ordner !== letzter) { letzter = l.ordner; md.push('', '### ' + l.ordner, '', '| Datei | Liste | Datensätze | Spalten |', '|---|---|---|---|'); }
    md.push('| `' + l.csv.slice(l.ordner.length + 1) + '`' + (l.json ? ', `' + l.json.slice(l.ordner.length + 1) + '`' : '') + ' | ' + l.name + ' | ' + l.anzahl + ' | ' + l.spalten.join(', ').replace(/\|/g, '/') + ' |');
  }
  if (inhalt.texte.length) { md.push('', '### Texte', ''); for (const t of inhalt.texte) md.push('- `' + t.ordner + '`: ' + t.anzahl + ' Textdateien aus der Liste ' + t.schluessel); }
  if (inhalt.einstellungen.length) { md.push('', '### ' + EINSTELLUNGEN, ''); for (const e of inhalt.einstellungen) md.push('- `' + path.basename(e.datei) + '` – ' + e.schluessel + ' (' + e.felder + ' Felder)'); }
  md.push('', '### ' + DOKUMENTE, '', '- ' + dok.length + ' Dateien, ' + mb(inhalt.dokumente.bytes) + ', Zuordnung in `dokumente.csv`' + (inhalt.dokumente.ohneMeta ? ' (' + inhalt.dokumente.ohneMeta + ' ohne Begleitdaten, nur unter ihrer Kennung)' : '') + (eingebettet.length ? '; ' + eingebettet.length + ' eingebettete Dateien in `Eingebettet/`' : ''));
  if (fehlend.length) md.push('- **Hinweis:** ' + fehlend.length + ' Dateiverweise in den Daten zeigen auf Dateien, die auf dem Server nicht mehr vorhanden sind: ' + fehlend.slice(0, 10).join(', ') + (fehlend.length > 10 ? ' …' : ''));
  if (inhalt.protokoll.length) md.push('', '### 09 Protokolle/Änderungsprotokoll Server', '', '- ' + inhalt.protokoll.length + ' Dateien (' + inhalt.protokoll.map(p => path.basename(p.datei)).join(', ') + ')');
  md.push('', '### Rohdaten', '', '- `daten.json` – der komplette Datenbestand' + (dok.length ? ', `dateien-meta.json` – Begleitdaten aller Dateien' : ''), '');
  await text('INHALT.md', md.join('\r\n'));
  inhalt.dateien = pruefsummen;
  await text('INHALT.json', JSON.stringify(inhalt, null, 1));
  const ende = await ziel.ende();
  log('Export geschrieben: ' + Object.keys(pruefsummen).length + ' Dateien, ' + mb(bytes) + (ende && ende.pfad ? ' nach ' + ende.pfad : ' (ZIP)'));
  return { dateien: Object.keys(pruefsummen).length, bytes, listen: listen.length, datensaetze, dokumente: dok.length, eingebettet: eingebettet.length, pfad: ende && ende.pfad ? ende.pfad : '', zipBytes: ende && ende.bytes ? ende.bytes : 0 };
}

module.exports = { exportieren, csv, csvWert, spalten, sicher, stempel, zipZiel, ordnerZiel, crc32, ORDNER, TEXTE, DOKUMENTE, EINSTELLUNGEN, WEITERE };
