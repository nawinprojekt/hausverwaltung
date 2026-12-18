/* Hausverwaltung mit Wissen – Browser-Erweiterung: Feldlogik
   Läuft im Inhaltsskript (Seite des Portals), im Popup und auf dem Server (Vorschlag der Zuordnung).
   Hält keine Zugangsdaten. Die Schlüssel entsprechen den Exposé-Feldern der Software (EXF). */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.HVFelder = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /* Zielfelder: Schlüssel, Beschriftung, Synonyme (klein, ohne Sonderzeichen), Art */
  const ZIEL = [
    ['titel', 'Titel', ['titel', 'überschrift', 'ueberschrift', 'anzeigentitel', 'headline', 'title'], 'text'],
    ['typ', 'Angebot (Miete/Kauf)', ['angebotsart', 'vermarktungsart', 'miete oder kauf', 'angebot'], 'select'],
    ['oart', 'Objektart', ['objektart', 'immobilientyp', 'immobilienart', 'art der immobilie', 'kategorie', 'typ'], 'select'],
    ['str', 'Straße', ['straße', 'strasse', 'street'], 'text'],
    ['hnr', 'Hausnummer', ['hausnummer', 'hausnr', 'nr', 'house number'], 'text'],
    ['plz', 'PLZ', ['plz', 'postleitzahl', 'zip', 'postal code'], 'text'],
    ['ort', 'Ort', ['ort', 'stadt', 'city', 'wohnort'], 'text'],
    ['etage', 'Etage', ['etage', 'stockwerk', 'geschoss', 'floor'], 'text'],
    ['adrfrei', 'Adresse zeigen', ['adresse anzeigen', 'adresse veröffentlichen', 'straße anzeigen', 'adresse im inserat', 'show address'], 'bool'],
    ['flaeche', 'Fläche m²', ['wohnfläche', 'wohnflaeche', 'nutzfläche', 'fläche', 'flaeche', 'quadratmeter', 'qm', 'm²', 'living space', 'size'], 'number'],
    ['zimmer', 'Zimmer', ['zimmer', 'anzahl zimmer', 'zimmeranzahl', 'räume', 'raeume', 'rooms'], 'number'],
    ['preis', 'Kaltmiete / Kaufpreis €', ['kaltmiete', 'nettokaltmiete', 'miete', 'kaufpreis', 'preis', 'price', 'rent'], 'number'],
    ['nk', 'Nebenkosten €', ['nebenkosten', 'betriebskosten', 'nk', 'additional costs', 'utilities'], 'number'],
    ['hk', 'Heizkosten in Nebenkosten', ['heizkosten in nebenkosten', 'heizkosten enthalten', 'heizkosten inklusive', 'heating costs included'], 'bool'],
    ['kaution', 'Kaution €', ['kaution', 'sicherheitsleistung', 'genossenschaftsanteile', 'deposit'], 'number'],
    ['prov', 'Provision', ['provision', 'courtage', 'käuferprovision', 'maklerprovision', 'commission'], 'text'],
    ['verf', 'Verfügbar ab', ['verfügbar ab', 'verfuegbar ab', 'bezugsfrei ab', 'frei ab', 'available from', 'einzugsdatum'], 'date'],
    ['txt', 'Beschreibung', ['beschreibung', 'objektbeschreibung', 'beschreibungstext', 'text', 'description'], 'textarea'],
    ['lage', 'Lage', ['lage', 'lagebeschreibung', 'umgebung', 'location'], 'textarea'],
    ['ausst', 'Ausstattung', ['ausstattung', 'ausstattungsbeschreibung', 'features', 'equipment'], 'textarea'],
    ['ea_art', 'Energieausweis Art', ['energieausweistyp', 'art des energieausweises', 'energieausweis art', 'ausweisart', 'energieausweis'], 'select'],
    ['ea_wert', 'Endenergie kWh/(m²·a)', ['endenergiebedarf', 'endenergieverbrauch', 'energiekennwert', 'energieverbrauchskennwert', 'kwh', 'endenergie'], 'number'],
    ['ea_kl', 'Effizienzklasse', ['energieeffizienzklasse', 'effizienzklasse', 'energieklasse', 'klasse'], 'select'],
    ['ea_tr', 'Energieträger', ['energieträger', 'energietraeger', 'wesentlicher energieträger', 'heizungsart', 'befeuerung', 'brennstoff'], 'text'],
    ['ea_bj', 'Baujahr', ['baujahr', 'baujahr laut energieausweis', 'year of construction'], 'number'],
    ['ea_dat', 'Ausstellungsdatum', ['ausstellungsdatum', 'ausgestellt am', 'erstellt am'], 'date'],
    ['ea_bis', 'Gültig bis', ['gültig bis', 'gueltig bis', 'ablaufdatum', 'valid until'], 'date']
  ];
  /* Zugangsdaten der Portale (Einrichten): welche Beschriftungen die Seite dafür trägt */
  const ZUGANG = {
    is24: [['consumerKey', 'Consumer Key', ['consumer key', 'client key', 'api key', 'schlüssel']], ['consumerSecret', 'Consumer Secret', ['consumer secret', 'client secret', 'secret']], ['anbieternr', 'Kundennummer', ['kundennummer', 'customer number', 'anbieternummer']]],
    iw: [['host', 'FTP-Host', ['ftp-server', 'ftp host', 'server', 'host', 'adresse']], ['user', 'FTP-Benutzer', ['benutzername', 'benutzer', 'user', 'login', 'ftp-benutzer']], ['pass', 'FTP-Passwort', ['passwort', 'password', 'kennwort', 'ftp-passwort']], ['anbieternr', 'Anbieternummer', ['anbieternummer', 'kundennummer', 'anbieter-nr']]],
    ka: [['user', 'E-Mail des Kontos', ['e-mail', 'email', 'benutzer', 'login']], ['partnerUser', 'Partner-Benutzer', ['partner', 'api-benutzer', 'partner user']], ['partnerPass', 'Partner-Passwort', ['api-passwort', 'partner password', 'token']]]
  };
  const PORTALE = [['is24', 'ImmoScout24', /immobilienscout24\.de$/], ['iw', 'Immowelt', /immowelt\.(de|at|ch)$/], ['ka', 'Kleinanzeigen', /kleinanzeigen\.de$/]];
  const portalOf = host => { const p = PORTALE.find(x => x[2].test(String(host || '').toLowerCase())); return p ? { k: p[0], n: p[1] } : null; };
  const norm = s => String(s || '').toLowerCase().replace(/\s*\*\s*$/, '').replace(/[:*]/g, '').replace(/\s+/g, ' ').trim();
  const tokens = s => norm(s).replace(/[^a-z0-9äöüß²]+/g, ' ').trim().split(' ').filter(Boolean);

  /* Formularfelder der Seite erfassen – nur Struktur: Selektor, Beschriftung, Name, Art, Pflicht. Keine Inhalte. */
  function scan(doc) {
    const out = [], seen = new Set();
    const els = doc.querySelectorAll('input, select, textarea, [contenteditable="true"]');
    els.forEach((el, i) => {
      const tag = el.tagName.toLowerCase(), type = tag === 'input' ? (el.type || 'text').toLowerCase() : tag;
      if (['hidden', 'submit', 'button', 'image', 'reset', 'file', 'password'].includes(type)) return;
      if (el.closest && el.closest('[aria-hidden="true"]')) return;
      const sel = selectorOf(el, doc, i); if (!sel || seen.has(sel)) return; seen.add(sel);
      const label = labelOf(el, doc);
      const f = { sel, label, name: el.name || el.id || '', type, req: !!(el.required || el.getAttribute('aria-required') === 'true') };
      if (type === 'select') f.opts = Array.from(el.options || []).map(o => o.textContent.trim()).filter(Boolean).slice(0, 40);
      if (type === 'radio' || type === 'checkbox') f.val = el.value || '';
      out.push(f);
    });
    return out;
  }
  function selectorOf(el, doc, i) {
    if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && doc.querySelectorAll('#' + el.id).length === 1) return '#' + el.id;
    const tag = el.tagName.toLowerCase();
    if (el.name) { const s = tag + '[name="' + el.name.replace(/"/g, '\\"') + '"]' + (el.type === 'radio' && el.value ? '[value="' + String(el.value).replace(/"/g, '\\"') + '"]' : ''); if (doc.querySelectorAll(s).length === 1) return s; }
    const da = ['data-testid', 'data-test', 'data-qa', 'aria-label'].find(a => el.getAttribute && el.getAttribute(a));
    if (da) { const s = tag + '[' + da + '="' + el.getAttribute(da).replace(/"/g, '\\"') + '"]'; if (doc.querySelectorAll(s).length === 1) return s; }
    return tag + ':nth-of-type(' + (Array.from(el.parentNode ? el.parentNode.children : []).filter(x => x.tagName === el.tagName).indexOf(el) + 1) + ')' + '@' + i;
  }
  function labelOf(el, doc) {
    const t = [];
    if (el.id) doc.querySelectorAll('label[for="' + el.id.replace(/"/g, '\\"') + '"]').forEach(l => t.push(l.textContent));
    const p = el.closest && el.closest('label'); if (p) t.push(p.textContent);
    ['aria-label', 'placeholder', 'title'].forEach(a => { const v = el.getAttribute && el.getAttribute(a); if (v) t.push(v); });
    const lb = el.getAttribute && el.getAttribute('aria-labelledby'); if (lb) lb.split(/\s+/).forEach(id => { const e = doc.getElementById(id); if (e) t.push(e.textContent); });
    if (!t.length && el.parentNode) { const prev = el.previousElementSibling; if (prev && /^(label|span|div|p|legend|b|strong)$/i.test(prev.tagName) && prev.textContent.trim().length < 80) t.push(prev.textContent); }
    if (!t.length && el.closest) { const fs = el.closest('fieldset'); const lg = fs && fs.querySelector('legend'); if (lg) t.push(lg.textContent); }
    return norm(t.map(x => String(x || '').replace(/\s+/g, ' ')).filter(Boolean).join(' | ')).slice(0, 160);
  }

  /* Vorschlag: zu jedem Zielfeld das passendste Formularfeld (Heuristik über Beschriftung und Name) */
  function score(ziel, f) {
    const hay = norm(f.label + ' ' + f.name.replace(/[_\-\[\].]+/g, ' ')), tk = tokens(hay);
    let best = 0;
    ziel[2].forEach(syn => { const s = norm(syn); if (!s) return; if (hay === s) best = Math.max(best, 100); else if (hay.split(' | ').some(part => part === s)) best = Math.max(best, 95); else if (hay.includes(s)) best = Math.max(best, s.length > 3 ? 70 : 40); else { const st = tokens(s); if (st.length > 1 && st.every(x => tk.includes(x))) best = Math.max(best, 60); } });
    if (!best) return 0;
    const art = ziel[3];
    if (art === 'textarea' && f.type === 'textarea') best += 10; else if (art === 'textarea' && f.type !== 'textarea' && f.type !== 'contenteditable') best -= 25;
    if (art === 'select' && f.type === 'select') best += 10;
    if (art === 'bool' && (f.type === 'checkbox' || f.type === 'radio' || f.type === 'select')) best += 10; else if (art === 'bool') best -= 20;
    if (art === 'number' && (f.type === 'number' || /zahl|betrag|euro|€|m²|qm/.test(hay))) best += 5;
    if (art === 'date' && f.type === 'date') best += 10;
    return best;
  }
  function vorschlag(felder) {
    const map = {}, used = new Set();
    const cands = [];
    ZIEL.forEach(z => felder.forEach(f => { const s = score(z, f); if (s >= 40) cands.push({ k: z[0], sel: f.sel, s }); }));
    cands.sort((a, b) => b.s - a.s);
    cands.forEach(c => { if (map[c.k] || used.has(c.sel)) return; map[c.k] = c.sel; used.add(c.sel); });
    return map;
  }
  function zugangVorschlag(portal, felder) {
    const map = {}, used = new Set(), Z = ZUGANG[portal] || [];
    Z.forEach(z => { let best = null, bs = 0; felder.forEach(f => { const s = score([z[0], z[1], z[2], 'text'], f); if (s > bs && !used.has(f.sel)) { bs = s; best = f; } }); if (best && bs >= 40) { map[z[0]] = best.sel; used.add(best.sel); } });
    return map;
  }
  /* Prüfung einer gespeicherten Zuordnung gegen die Seite: welche Zielfelder fehlen, welche Pflichtfelder sind nicht zugeordnet */
  function pruefen(map, felder) {
    const sels = new Set(felder.map(f => f.sel)), fehlt = [], pflicht = [];
    Object.keys(map || {}).forEach(k => { if (map[k] && !sels.has(map[k])) fehlt.push(k); });
    felder.forEach(f => { if (f.req && !Object.values(map || {}).includes(f.sel)) pflicht.push(f); });
    return { fehlt, pflicht, ok: !fehlt.length };
  }

  /* Werte für das Portal: Zahlen mit Punkt, Datum als TT.MM.JJJJ, ja/nein für Kästchen */
  const WERT = {
    verf: v => /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.slice(8, 10) + '.' + v.slice(5, 7) + '.' + v.slice(0, 4) : v,
    ea_dat: v => WERT.verf(v), ea_bis: v => WERT.verf(v),
    hk: v => v === 'ja', adrfrei: v => v !== 'nein'
  };
  function wert(k, v) { if (v == null) return ''; return WERT[k] ? WERT[k](String(v)) : String(v); }
  function setValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? (typeof HTMLTextAreaElement !== 'undefined' ? HTMLTextAreaElement.prototype : null) : (typeof HTMLInputElement !== 'undefined' ? HTMLInputElement.prototype : null);
    const d = proto && Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(el, v); else el.value = v;
    ['input', 'change', 'blur'].forEach(t => { try { el.dispatchEvent(new Event(t, { bubbles: true })); } catch (e) {} });
  }
  function pickOption(el, v) {
    const want = norm(v), opts = Array.from(el.options || []);
    let o = opts.find(x => norm(x.textContent) === want || norm(x.value) === want) || opts.find(x => norm(x.textContent).includes(want) || want.includes(norm(x.textContent)) && norm(x.textContent).length > 2);
    if (!o && /^miete$/.test(want)) o = opts.find(x => /miet|rent/.test(norm(x.textContent)));
    if (!o && /^kauf$/.test(want)) o = opts.find(x => /kauf|buy|sale/.test(norm(x.textContent)));
    if (!o) return false; el.value = o.value; try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {} return true;
  }
  function find(doc, sel) { if (!sel) return null; const at = sel.lastIndexOf('@'); const s = at > 0 ? sel.slice(0, at) : sel; try { return doc.querySelector(s); } catch (e) { return null; } }
  /* Ausfüllen: nur zugeordnete Felder, nur leere oder vorher von uns gefüllte Felder überschreiben (force: alle) */
  function fill(doc, map, data, force) {
    const res = { ok: [], fehlt: [], leer: [], ueber: [] };
    Object.keys(map || {}).forEach(k => {
      const el = find(doc, map[k]); if (!el) { res.fehlt.push(k); return; }
      const v = wert(k, data[k]); if (v === '' || v == null) { res.leer.push(k); return; }
      const type = el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : (el.type || 'text').toLowerCase();
      if (type === 'select') { if (pickOption(el, v)) res.ok.push(k); else res.fehlt.push(k); return; }
      if (type === 'checkbox') { const on = v === true || v === 'true' || v === 'ja'; if (el.checked !== on) { el.checked = on; try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {} } res.ok.push(k); return; }
      if (type === 'radio') { el.checked = true; try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {} res.ok.push(k); return; }
      if (el.isContentEditable) { el.textContent = String(v); try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {} res.ok.push(k); return; }
      if (el.value && !force && el.getAttribute('data-hv') !== '1') { res.ueber.push(k); return; }
      setValue(el, type === 'number' ? String(v).replace(',', '.') : String(v)); el.setAttribute('data-hv', '1'); res.ok.push(k);
    });
    return res;
  }
  /* Werte ablesen (Einrichten): nur die zugeordneten Felder der Seite */
  function lesen(doc, map) { const o = {}; Object.keys(map || {}).forEach(k => { const el = find(doc, map[k]); if (el) o[k] = el.isContentEditable ? el.textContent.trim() : String(el.value || '').trim(); }); return o; }
  /* Inserats-Nummer aus der Adresse der Seite */
  function inseratId(portal, url) {
    const u = String(url || '');
    const m = portal === 'is24' ? /\/expose\/(\d+)|exposeId=(\d+)|\/(\d{6,})(?:[/?#]|$)/.exec(u) : portal === 'iw' ? /\/expose\/([a-z0-9]{5,})|\/([a-z0-9]{8,})(?:[/?#]|$)/i.exec(u) : /\/s-anzeige\/[^/]*\/(\d+)-|adId=(\d+)|\/(\d{8,})(?:[/?#]|$)/.exec(u);
    return m ? (m[1] || m[2] || m[3] || '') : '';
  }
  return { ZIEL, ZUGANG, PORTALE, portalOf, norm, scan, vorschlag, zugangVorschlag, pruefen, fill, lesen, wert, inseratId, score };
});
