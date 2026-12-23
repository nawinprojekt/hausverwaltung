'use strict';
/* Portal-Anbindung für den eigenen Server: Inserate mit einem Klick auf ImmoScout24, Immowelt und Kleinanzeigen
   veröffentlichen, aktualisieren und deaktivieren. Die Software baut die Inseratsdaten (OpenImmo-XML und Exposé-Felder),
   der Server hält die Zugangsdaten verschlüsselt in portale.json und spricht mit den Portalen:
   - ImmoScout24: Import/Export-API (REST, OAuth 1.0a). Der Zugang wird einmal im Browser freigegeben (3-legged OAuth).
   - Immowelt: OpenImmo-Datei per FTP (wahlweise FTPS) auf den Import-Zugang des Portals. Das Portal verarbeitet die Datei
     zeitversetzt und bestätigt per E-Mail; der Server meldet deshalb „übertragen“.
   - Kleinanzeigen: OpenImmo-Datei per FTP wie bei Immowelt. Kleinanzeigen nimmt Anzeigen aus Software nur von Paketkunden an und
     gibt die FTP-Zugangsdaten mit dem Paket aus (Stand 23.12.2026). Der ältere REST-Weg (Partnerzugang) bleibt über den
     Übertragungsweg „api“ wählbar. Bilder (Fotos, Grundrisse) gehen in jede Übertragung mit: OpenImmo im ZIP mit <anhaenge>,
     ImmoScout24 über die Attachment-Schnittstelle; die Energiedaten stehen vollständig in beiden Formaten.
   Jeder Zugang hat einen Modus: „test“ überträgt nichts und meldet ein erfundenes Inserat zurück (zum Ausprobieren des
   Ablaufs ohne Vertrag), „live“ spricht mit dem Portal. Die Abläufe gegen die echten Schnittstellen folgen den veröffentlichten
   Unterlagen der Portale und sind ohne echten Zugang nicht geprüft – vor dem ersten Einsatz mit einem Testinserat prüfen. */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), net = require('net'), tls = require('tls'), https = require('https'), http = require('http');

const TYPES = { is24: 'ImmoScout24', iw: 'Immowelt', ka: 'Kleinanzeigen' };
/* Öffentliche Felder je Portal (werden an die Software gemeldet); alles andere liegt verschlüsselt in c.sec */
const PUB = { is24: ['sandbox'], iw: ['host', 'port', 'user', 'pfad', 'tlsmode'], ka: ['host', 'port', 'user', 'pfad', 'tlsmode', 'weg'] };
const SEC = { is24: ['consumerKey', 'consumerSecret'], iw: ['pass'], ka: ['pass', 'partnerUser', 'partnerPass'] };

function box(secret) {
  const k = crypto.createHash('sha256').update('hv-portale|' + secret).digest();
  return {
    enc(v) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv); const d = Buffer.concat([c.update(JSON.stringify(v || {}), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); },
    dec(s) { if (!s) return {}; const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')); }
  };
}
const X = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(/\./g, '').replace(',', '.')); return isFinite(n) ? n : 0; };
const numS = v => { const s = String(v == null ? '' : v).trim(); if (!s) return 0; return /,\d{1,2}$/.test(s) ? num(s) : (isFinite(parseFloat(s)) ? parseFloat(s) : 0); };
const rnd = n => crypto.randomBytes(n || 8).toString('hex');
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');

/* ---------------- HTTP ---------------- */
function httpReq(method, url, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === 'http:' ? http : https, body = o.body == null ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(o.body, 'utf8');
    const h = Object.assign({}, o.headers || {}); if (body) h['Content-Length'] = body.length;
    const r = lib.request({ method, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search, headers: h, timeout: o.timeout || 30000 }, res => {
      const parts = []; res.on('data', d => parts.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString('utf8') }));
    });
    r.on('timeout', () => { r.destroy(new Error('Zeitüberschreitung')); });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}

/* ---------------- OAuth 1.0a (ImmoScout24) ---------------- */
const pe = s => encodeURIComponent(String(s)).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function oauthHeader(method, url, extra, consumer, token) {
  const u = new URL(url), base = u.origin + u.pathname;
  const p = Object.assign({ oauth_consumer_key: consumer.key, oauth_nonce: rnd(12), oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_version: '1.0' }, token && token.key ? { oauth_token: token.key } : {}, extra || {});
  const all = Object.assign({}, p); u.searchParams.forEach((v, k) => { all[k] = v; });
  const norm = Object.keys(all).sort().map(k => pe(k) + '=' + pe(all[k])).join('&');
  const sig = crypto.createHmac('sha1', pe(consumer.secret) + '&' + pe(token && token.secret ? token.secret : '')).update(method.toUpperCase() + '&' + pe(base) + '&' + pe(norm)).digest('base64');
  p.oauth_signature = sig;
  return 'OAuth ' + Object.keys(p).sort().map(k => pe(k) + '="' + pe(p[k]) + '"').join(', ');
}
const is24Base = c => c.sandbox ? 'https://rest.sandbox-immobilienscout24.de/restapi' : 'https://rest.immobilienscout24.de/restapi';
const is24Web = c => c.sandbox ? 'https://www.sandbox-immobilienscout24.de/expose/' : 'https://www.immobilienscout24.de/expose/';

/* ImmoScout24: Heizungsart und Energieträger als Enev2014-Werte der Schnittstelle */
const IS24_HEIZ = { Zentralheizung: 'CENTRAL_HEATING', Etagenheizung: 'SELF_CONTAINED_CENTRAL_HEATING', 'Fernwärme': 'DISTRICT_HEATING', 'Fußbodenheizung': 'FLOOR_HEATING', Gasheizung: 'GAS_HEATING', 'Ölheizung': 'OIL_HEATING', 'Wärmepumpe': 'HEAT_PUMP', Pelletheizung: 'WOOD_PELLET_HEATING', Elektroheizung: 'ELECTRIC_HEATING', Nachtspeicher: 'NIGHT_STORAGE_HEATER', Blockheizkraftwerk: 'COMBINED_HEAT_AND_POWER_PLANT', Solarheizung: 'SOLAR_HEATING', Ofenheizung: 'STOVE_HEATING' };
const IS24_QUELLE = [[/fl[üu]ssiggas/, 'LIQUID_GAS'], [/gas/, 'GAS'], [/heiz[öo]l|(^|[^a-zäöüß])[öo]l(?![a-zäöüß])/, 'OIL'], [/fernw[äa]rme/, 'DISTRICT_HEATING'], [/nahw[äa]rme/, 'LOCAL_HEATING'], [/pellet/, 'PELLET_HEATING'], [/hackschnitzel/, 'WOOD_CHIPS'], [/holz/, 'WOOD'], [/strom|elektr/, 'ELECTRICITY'], [/solar/, 'SOLAR_HEATING'], [/erdw[äa]rme|geotherm/, 'GEOTHERMAL'], [/koks/, 'COAL_COKE'], [/kohle/, 'COAL'], [/umwelt|luft|w[äa]rmepumpe/, 'ENVIRONMENTAL_THERMAL_ENERGY'], [/bio/, 'BIO_ENERGY'], [/wind/, 'WIND_ENERGY'], [/wasserkraft/, 'HYDRO_ENERGY'], [/kwk|blockheiz|bhkw/, 'COMBINED_HEAT_AND_POWER_FOSSIL_FUELS']];
/* Werte, die ImmoScout24 nur mit dem Parameter usenewenergysourceenev2014values=true annimmt */
const IS24_NEU = ['BIO_ENERGY', 'WIND_ENERGY', 'HYDRO_ENERGY', 'ENVIRONMENTAL_THERMAL_ENERGY', 'COMBINED_HEAT_AND_POWER_FOSSIL_FUELS', 'COMBINED_HEAT_AND_POWER_RENEWABLE_ENERGY', 'COMBINED_HEAT_AND_POWER_REGENERATIVE_ENERGY', 'COMBINED_HEAT_AND_POWER_BIO_ENERGY'];
const is24Quelle = tr => { const t = String(tr || '').toLowerCase(); for (const q of IS24_QUELLE) if (q[0].test(t)) return q[1]; return ''; };
const is24Neu = ex => IS24_NEU.includes(is24Quelle(ex.ea_tr));

/* Inserat als ImmoScout24-Objekt (Wohnung oder Haus, Miete oder Kauf) – Elemente in der Reihenfolge des Schemas (rest.immobilienscout24.de, Stand 23.12.2026),
   mit Energieausweis (energyCertificate), Energiekennwerten, Heizungsart, Energieträger, Sonstigem (otherNote) und Provision (courtage). */
function is24Xml(ex) {
  const kauf = ex.typ === 'Kauf', oart = ex.oart || 'Wohnung', haus = oart === 'Haus';
  const root = { Wohnung: kauf ? 'apartmentBuy' : 'apartmentRent', Haus: kauf ? 'houseBuy' : 'houseRent' }[oart];
  if (!root) throw new Error('Objektart „' + oart + '“ wird bei ImmoScout24 über diese Schnittstelle nicht unterstützt (nur Wohnung und Haus).');
  if (haus && !numS(ex.grund)) throw new Error('Für ein Haus verlangt ImmoScout24 die Grundstücksfläche (Exposé: „Grundstück m²“).');
  const E = (t, v) => v === '' || v == null ? '' : '<' + t + '>' + X(v) + '</' + t + '>';
  const D = v => { const n = numS(v); return n ? n.toFixed(2) : ''; };
  const ea = ex.ea_art === 'Bedarfsausweis' || ex.ea_art === 'Verbrauchsausweis', verbr = ex.ea_art === 'Verbrauchsausweis', dat = String(ex.ea_dat || ''), neu = dat >= '2027-01-01';
  /* Energieausweis (xs:all – Reihenfolge frei) */
  const cert = '<energyCertificate>' + E('energyCertificateAvailability', ea ? 'AVAILABLE' : ex.ea_art === 'nicht erforderlich' ? 'NOT_REQUIRED' : 'NOT_AVAILABLE_YET') +
    E('energyCertificateCreationDate', !ea ? 'NOT_APPLICABLE' : neu ? 'FROM_01_JAN_2027' : dat && dat < '2014-05-01' ? 'BEFORE_01_MAY_2014' : 'FROM_01_MAY_2014') +
    (ea && ex.ea_kl ? E('energyEfficiencyClass', ex.ea_kl) : '') + (ea && /^\d{4}-\d{2}-\d{2}$/.test(dat) ? E('energyCertificateIssueDate', dat) : '') +
    (ea && neu && numS(ex.ea_prim) ? E(verbr ? 'annualPrimaryEnergyConsumption' : 'annualPrimaryEnergyDemand', D(ex.ea_prim)) : '') + '</energyCertificate>';
  const quelle = is24Quelle(ex.ea_tr), heiz = IS24_HEIZ[ex.heiz || ''] || '';
  /* Gebäude- und Energieangaben in Schema-Reihenfolge (Wohnung und Haus gleich): Baujahr, frei ab, Heizung, Energieträger, Ausweisart, Kennwert, Warmwasser */
  const energie = (parseInt(ex.ea_bj, 10) > 1000 ? E('constructionYear', String(parseInt(ex.ea_bj, 10))) : '') + E('freeFrom', ex.verf) + (heiz ? E('heatingTypeEnev2014', heiz) : '') +
    (quelle ? '<energySourcesEnev2014>' + E('energySourceEnev2014', quelle) + '</energySourcesEnev2014>' : '') +
    E('buildingEnergyRatingType', ea ? (verbr ? 'ENERGY_CONSUMPTION' : 'ENERGY_REQUIRED') : 'NO_INFORMATION') + (ea ? E('thermalCharacteristic', D(ex.ea_wert)) : '') +
    (ea && verbr && ex.ea_ww ? E('energyConsumptionContainsWarmWater', ex.ea_ww === 'ja' ? 'true' : 'false') : '');
  const courtage = '<courtage>' + E('hasCourtage', ex.prov ? 'YES' : 'NO') + (ex.prov ? E('courtage', String(ex.prov).slice(0, 100)) : '') + '</courtage>';
  const price = '<price>' + E('value', D(ex.preis)) + '<currency>EUR</currency><marketingType>PURCHASE</marketingType><priceIntervalType>ONE_TIME_CHARGE</priceIntervalType></price>';
  const miete = E('baseRent', D(ex.preis)) + E('serviceCharge', D(ex.nk)) + E('deposit', ex.kaution ? String(ex.kaution).slice(0, 50) : '') + (ex.hk === 'ja' ? E('heatingCostsInServiceCharge', 'true') : '');
  const epc = E('energyPerformanceCertificate', ea ? 'true' : 'false');
  /* Gemeinsamer Kopf (RealEstate): externalId, title, address, Beschreibungen, Sonstiges, showAddress */
  const kopf = E('externalId', 'HV' + String(ex.id || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40)) + E('title', String(ex.titel || '').slice(0, 100)) +
    '<address>' + E('street', ex.str) + E('houseNumber', ex.hnr) + E('postcode', String(ex.plz || '').trim()) + E('city', ex.ort) + '</address>' +
    E('descriptionNote', String(ex.txt || '').slice(0, 2000)) + E('furnishingNote', String(ex.ausst || '').slice(0, 2000)) + E('locationNote', String(ex.lage || '').slice(0, 2000)) + E('otherNote', String(ex.sonst || '').slice(0, 2000)) +
    E('showAddress', ex.adrfrei === 'nein' ? 'false' : 'true');
  let rumpf;
  if (root === 'apartmentRent') rumpf = E('apartmentType', 'APARTMENT') + cert + energie + miete + E('livingSpace', D(ex.flaeche)) + E('numberOfRooms', D(ex.zimmer)) + epc + courtage;
  else if (root === 'houseRent') rumpf = E('livingSpace', D(ex.flaeche)) + E('plotArea', D(ex.grund)) + E('numberOfRooms', D(ex.zimmer)) + epc + courtage + E('buildingType', 'SINGLE_FAMILY_HOUSE') + cert + energie + miete + E('builtInKitchen', 'false') + E('assistedLiving', 'false');
  else if (root === 'apartmentBuy') rumpf = E('apartmentType', 'APARTMENT') + cert + energie + price + E('livingSpace', D(ex.flaeche)) + E('numberOfRooms', D(ex.zimmer)) + epc + courtage + E('serviceCharge', D(ex.nk));
  else rumpf = price + E('livingSpace', D(ex.flaeche)) + E('plotArea', D(ex.grund)) + E('numberOfRooms', D(ex.zimmer)) + epc + courtage + E('buildingType', 'SINGLE_FAMILY_HOUSE') + cert + energie;
  return '<?xml version="1.0" encoding="UTF-8"?>\n<realestate:' + root + ' xmlns:realestate="http://rest.immobilienscout24.de/schema/offer/realestate/1.0" xmlns:common="http://rest.immobilienscout24.de/schema/common/1.0">' + kopf + rumpf + '</realestate:' + root + '>';
}
const is24Id = t => { const m = /\bid \[(\d+)\]/.exec(t || '') || /<id>(\d+)<\/id>/.exec(t || ''); return m ? m[1] : ''; };
const is24Msg = t => { const m = /<message>([^<]{1,300})<\/message>/.exec(t || ''); return m ? m[1] : String(t || '').slice(0, 200); };

/* multipart/form-data mit mehreren Teilen (ImmoScout24-Anhänge: metadata als JSON-Datei, attachment als Bild) */
function mpart(parts) {
  const b = '----HVPortale' + rnd(8), out = [];
  for (const p of parts) out.push(Buffer.from('--' + b + '\r\nContent-Disposition: form-data; name="' + p.name + '"' + (p.filename ? '; filename="' + String(p.filename).replace(/["\r\n]/g, '_') + '"' : '') + '\r\nContent-Type: ' + (p.type || 'application/octet-stream') + '\r\n\r\n', 'utf8'), Buffer.isBuffer(p.data) ? p.data : Buffer.from(String(p.data), 'utf8'), Buffer.from('\r\n', 'utf8'));
  out.push(Buffer.from('--' + b + '--\r\n', 'utf8'));
  return { type: 'multipart/form-data; boundary=' + b, body: Buffer.concat(out) };
}
/* Bilder einer Übertragung: Server-Dateien (url /api/files/<id>) liest der Server aus seinem Dateiordner, Bilder aus dem Gerätespeicher kommen Base64-kodiert mit.
   Namen bild1.jpg … kommen von der Software (sie stehen so in der OpenImmo-Datei unter <anhaenge>); höchstens 20 Bilder, 12 MB je Bild. */
const BILD_MAX = 20, BILD_MB = 12;
function bilderLaden(list, dir) {
  const out = []; let titel = false;
  for (const b of (Array.isArray(list) ? list : []).slice(0, BILD_MAX)) {
    if (!b || typeof b !== 'object') continue;
    let data = null, typ = String(b.typ || '').toLowerCase().split(';')[0];
    const m = /^\/api\/files\/([a-f0-9]{32})$/.exec(String(b.url || ''));
    if (m && dir) { try { const meta = JSON.parse(fs.readFileSync(path.join(dir, m[1] + '.json'), 'utf8')); if (/^image\//.test(meta.type || '')) { data = fs.readFileSync(path.join(dir, m[1])); typ = meta.type; } } catch (e) { data = null; } }
    else if (typeof b.b64 === 'string' && b.b64.length < BILD_MB * 1398102) { try { data = Buffer.from(b.b64, 'base64'); } catch (e) { data = null; } }
    if (!data || !data.length || data.length > BILD_MB * 1048576 || !/^image\/(jpeg|png|webp|gif)$/.test(typ)) continue;
    const ext = typ === 'image/png' ? 'png' : typ === 'image/webp' ? 'webp' : typ === 'image/gif' ? 'gif' : 'jpg', grundriss = !!b.grundriss;
    const tb = !grundriss && !titel && (b.titelbild == null || !!b.titelbild); if (tb) titel = true;
    out.push({ name: /^bild\d{1,3}\.(jpe?g|png|webp|gif)$/i.test(String(b.name || '')) ? String(b.name) : 'bild' + (out.length + 1) + '.' + ext, data, typ, titel: String(b.titel || (grundriss ? 'Grundriss' : '')).slice(0, 100), grundriss, titelbild: tb });
  }
  return out;
}


/* ---------------- Kleinanzeigen (Gewerbekunden-Schnittstelle, XML) ---------------- */
const KA_BASE = 'https://api.kleinanzeigen.de/api';
function kaXml(ex) {
  const kauf = ex.typ === 'Kauf', oart = ex.oart || 'Wohnung', E = (t, v) => v === '' || v == null ? '' : '<' + t + '>' + X(v) + '</' + t + '>';
  /* Kategorien: 203 Mietwohnungen, 196 Eigentumswohnungen, 205 Häuser zur Miete, 208 Häuser zum Kauf, 277 Gewerbeimmobilien, 276 Garagen/Stellplätze, 207 Grundstücke */
  const cat = { Wohnung: kauf ? 196 : 203, Haus: kauf ? 208 : 205, Gewerbe: 277, Stellplatz: 276, 'Grundstück': 207 }[oart] || 203;
  const attr = [['qm', ex.flaeche], ['zimmer', ex.zimmer], ['nebenkosten', ex.nk], ['kaution', ex.kaution], ['verfuegbar_ab', ex.verf]].filter(a => a[1] !== '' && a[1] != null)
    .map(a => '<attr:attribute name="' + a[0] + '" type="STRING"><attr:value>' + X(a[1]) + '</attr:value></attr:attribute>').join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<ad:ad xmlns:ad="http://www.ebayclassifiedsgroup.com/schema/ad/v1" xmlns:cat="http://www.ebayclassifiedsgroup.com/schema/category/v1" xmlns:loc="http://www.ebayclassifiedsgroup.com/schema/location/v1" xmlns:attr="http://www.ebayclassifiedsgroup.com/schema/attribute/v1" xmlns:types="http://www.ebayclassifiedsgroup.com/schema/types/v1">' +
    '<cat:category id="' + cat + '"/>' + E('ad:ad-type', 'OFFERED') + E('ad:title', String(ex.titel || '').slice(0, 65)) + E('ad:description', String([ex.txt, ex.lage, ex.ausst].filter(Boolean).join('\n\n')).slice(0, 4000)) +
    '<ad:price><types:price-type-name>SPECIFIED_AMOUNT</types:price-type-name>' + E('types:amount', numS(ex.preis) ? numS(ex.preis).toFixed(2) : '') + E('types:currency-iso-code', 'EUR') + '</ad:price>' +
    '<loc:locations><loc:location>' + E('loc:zip-code', String(ex.plz || '').trim()) + E('loc:locality', ex.ort) + '</loc:location></loc:locations>' +
    (ex.adrfrei === 'nein' ? '' : '<ad:ad-address>' + E('types:street', [ex.str, ex.hnr].filter(Boolean).join(' ')) + E('types:zip-code', String(ex.plz || '').trim()) + E('types:city', ex.ort) + '</ad:ad-address>') +
    (attr ? '<attr:attributes>' + attr + '</attr:attributes>' : '') + '</ad:ad>';
}
const kaId = t => { const m = /<ad:ad[^>]*\sid="(\d+)"/.exec(t || ''); return m ? m[1] : ''; };

/* ---------------- ZIP (nur speichern) und FTP für OpenImmo ---------------- */
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = b => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function zipStore(files) {
  const parts = [], cen = []; let off = 0;
  const dos = (() => { const d = new Date(); return [((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff]; })();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8'), c = crc32(data), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0, 8); h.writeUInt16LE(dos[0], 10); h.writeUInt16LE(dos[1], 12); h.writeUInt32LE(c, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const ce = Buffer.alloc(46); ce.writeUInt32LE(0x02014b50, 0); ce.writeUInt16LE(20, 4); ce.writeUInt16LE(20, 6); ce.writeUInt16LE(0x800, 8); ce.writeUInt16LE(0, 10); ce.writeUInt16LE(dos[0], 12); ce.writeUInt16LE(dos[1], 14); ce.writeUInt32LE(c, 16); ce.writeUInt32LE(data.length, 20); ce.writeUInt32LE(data.length, 24); ce.writeUInt16LE(name.length, 28); ce.writeUInt16LE(0, 30); ce.writeUInt16LE(0, 32); ce.writeUInt16LE(0, 34); ce.writeUInt16LE(0, 36); ce.writeUInt32LE(0, 38); ce.writeUInt32LE(off, 42);
    parts.push(h, name, data); cen.push(ce, name); off += h.length + name.length + data.length;
  }
  const cd = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(0, 4); e.writeUInt16LE(0, 6); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); e.writeUInt16LE(0, 20);
  return Buffer.concat(parts.concat([cd, e]));
}
/* Kleiner FTP-Client: Anmeldung, wahlweise AUTH TLS, passiver Modus, eine Datei ablegen */
function ftpUpload(c, pass, name, data) {
  return new Promise((resolve, reject) => {
    const host = String(c.host || '').trim(), port = parseInt(c.port, 10) || 21, useTls = c.tlsmode === 'explizit';
    if (!host) return reject(new Error('FTP-Host fehlt.'));
    let sock = net.connect({ host, port }), buf = '', done = false, timer = setTimeout(() => fin(new Error('FTP: Zeitüberschreitung')), 60000);
    const fin = (err, v) => { if (done) return; done = true; clearTimeout(timer); try { sock.end(); } catch (e) { /* zu */ } err ? reject(err) : resolve(v); };
    const waiters = [];
    const feed = d => { buf += d.toString('latin1'); let m; while ((m = /^(\d{3})([ -])([^\r\n]*)\r?\n/m.exec(buf))) { const line = buf.slice(0, m.index + m[0].length); buf = buf.slice(m.index + m[0].length); if (m[2] === '-') { const end = new RegExp('^' + m[1] + ' ', 'm'), rest = end.exec(buf); if (!rest) { buf = line + buf; return; } const l2 = /^[^\r\n]*\r?\n/m.exec(buf.slice(rest.index)); buf = buf.slice(rest.index + l2[0].length); } const w = waiters.shift(); if (w) w({ code: +m[1], text: m[3] }); } };
    const attach = s => { s.on('data', feed); s.on('error', e => fin(e)); s.on('close', () => fin(new Error('FTP: Verbindung geschlossen'))); };
    attach(sock);
    const reply = () => new Promise(r => waiters.push(r));
    const cmd = async (line, okCodes) => { sock.write(line + '\r\n', 'latin1'); const r = await reply(); if (okCodes && !okCodes.includes(Math.floor(r.code / 100))) throw new Error('FTP ' + line.split(' ')[0] + ': ' + r.code + ' ' + r.text); return r; };
    (async () => {
      let r = await reply(); if (Math.floor(r.code / 100) !== 2) throw new Error('FTP: ' + r.code + ' ' + r.text);
      if (useTls) { await cmd('AUTH TLS', [2]); sock.removeAllListeners('data'); sock = tls.connect({ socket: sock, servername: host, rejectUnauthorized: true }); attach(sock); await cmd('PBSZ 0', [2]); await cmd('PROT P', [2]); }
      await cmd('USER ' + c.user, [2, 3]); r = await cmd('PASS ' + pass, [2]);
      await cmd('TYPE I', [2]);
      if (c.pfad && c.pfad !== '/') await cmd('CWD ' + c.pfad, [2]);
      r = await cmd('PASV', [2]); const m = /(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/.exec(r.text); if (!m) throw new Error('FTP: PASV nicht verstanden');
      const dh = m[1] + '.' + m[2] + '.' + m[3] + '.' + m[4], dp = (+m[5]) * 256 + (+m[6]);
      let dsock = net.connect({ host: dh === '0.0.0.0' ? host : dh, port: dp });
      await new Promise((ok, bad) => { dsock.once('connect', ok); dsock.once('error', bad); });
      if (useTls) { dsock = tls.connect({ socket: dsock, servername: host, rejectUnauthorized: true }); await new Promise((ok, bad) => { dsock.once('secureConnect', ok); dsock.once('error', bad); }); }
      sock.write('STOR ' + name + '\r\n', 'latin1'); r = await reply(); if (Math.floor(r.code / 100) !== 1) throw new Error('FTP STOR: ' + r.code + ' ' + r.text);
      await new Promise((ok, bad) => { dsock.once('error', bad); dsock.end(data, ok); });
      r = await reply(); if (Math.floor(r.code / 100) !== 2) throw new Error('FTP: Übertragung nicht bestätigt (' + r.code + ' ' + r.text + ')');
      try { sock.write('QUIT\r\n'); } catch (e) { /* egal */ }
      fin(null, { ok: true });
    })().catch(fin);
  });
}

/* ---------------- Zugänge und Veröffentlichung ---------------- */
function create(o) {
  const B = box(o.secret), log = o.log || (() => {});
  const read = () => { try { return JSON.parse(fs.readFileSync(o.file, 'utf8')); } catch (e) { return { konten: [], inserate: {}, log: [] }; } };
  let S = read(); S.konten = S.konten || []; S.inserate = S.inserate || {}; S.log = S.log || [];
  const save = () => { const t = o.file + '.' + rnd(4) + '.tmp'; fs.writeFileSync(t, JSON.stringify(S, null, 1), { mode: 0o600 }); fs.renameSync(t, o.file); };
  const get = id => S.konten.find(c => c.id === id);
  const sec = c => B.dec(c.sec), setSec = (c, s) => { c.sec = B.enc(s); };
  const clean = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
  function pub(c) {
    const r = { id: c.id, portal: c.portal, portalName: TYPES[c.portal], name: c.name, modus: c.modus, aktiv: c.aktiv !== false, anbieternr: c.anbieternr || '', last: c.last || '', err: c.err || '', n: c.n || 0 };
    for (const k of PUB[c.portal] || []) if (c[k] != null) r[k] = c[k];
    const s = c.sec ? sec(c) : {};
    r.hasSec = (SEC[c.portal] || []).some(k => !!s[k]);
    if (c.portal === 'is24') r.hasToken = !!(s.token && s.tokenSecret);
    return r;
  }
  function setFields(c, j) {
    if (j.name != null) c.name = clean(j.name, 80) || TYPES[c.portal];
    if (j.modus != null) c.modus = j.modus === 'live' ? 'live' : 'test';
    if (j.aktiv != null) c.aktiv = !!j.aktiv;
    if (j.anbieternr != null) c.anbieternr = clean(j.anbieternr, 60);
    for (const k of PUB[c.portal] || []) if (j[k] != null) c[k] = k === 'sandbox' ? !!j[k] && j[k] !== 'false' : k === 'weg' ? (j[k] === 'api' ? 'api' : 'openimmo') : clean(j[k]);
    const s = c.sec ? sec(c) : {}; let ch = false;
    for (const k of SEC[c.portal] || []) if (j[k] != null && String(j[k]) !== '') { s[k] = clean(j[k], 400); ch = true; }
    if (ch) setSec(c, s);
  }
  function add(j) {
    if (!TYPES[j.portal]) throw new Error('Unbekanntes Portal.');
    const c = { id: rnd(6), portal: j.portal, name: '', modus: 'test', aktiv: true, created: new Date().toISOString() };
    setFields(c, j); S.konten.push(c); save(); return pub(c);
  }
  function update(id, j) { const c = get(id); if (!c) throw new Error('Zugang nicht gefunden.'); setFields(c, j); save(); return pub(c); }
  function remove(id) { S.konten = S.konten.filter(c => c.id !== id); save(); }
  const logAdd = e => { S.log.push(Object.assign({ at: new Date().toISOString() }, e)); if (S.log.length > 300) S.log = S.log.slice(-300); };

  /* ImmoScout24: Freigabe des Zugangs (einmalig) */
  async function is24Start(id) {
    const c = get(id); if (!c || c.portal !== 'is24') throw new Error('Kein ImmoScout24-Zugang.');
    const s = sec(c); if (!s.consumerKey || !s.consumerSecret) throw new Error('Consumer Key und Secret fehlen (bekommt man im ImmoScout24-Entwicklerportal).');
    if (c.modus === 'test') { s.token = 'TEST-TOKEN'; s.tokenSecret = 'TEST'; setSec(c, s); save(); return { url: '', test: true }; }
    const url = is24Base(c) + '/security/oauth/request_token';
    const r = await httpReq('POST', url, { headers: { Authorization: oauthHeader('POST', url, { oauth_callback: 'oob' }, { key: s.consumerKey, secret: s.consumerSecret }) } });
    if (r.status !== 200) throw new Error('ImmoScout24 antwortet mit ' + r.status + ': ' + r.text.slice(0, 200));
    const q = new URLSearchParams(r.text); s.reqToken = q.get('oauth_token') || ''; s.reqSecret = q.get('oauth_token_secret') || '';
    if (!s.reqToken) throw new Error('Kein Request-Token erhalten.');
    setSec(c, s); save();
    return { url: is24Base(c) + '/security/oauth/confirm_access?oauth_token=' + encodeURIComponent(s.reqToken) };
  }
  async function is24Finish(id, verifier) {
    const c = get(id); if (!c || c.portal !== 'is24') throw new Error('Kein ImmoScout24-Zugang.');
    const s = sec(c); if (!s.reqToken) throw new Error('Zuerst „Freigabe starten“.');
    const url = is24Base(c) + '/security/oauth/access_token';
    const r = await httpReq('POST', url, { headers: { Authorization: oauthHeader('POST', url, { oauth_verifier: clean(verifier, 40) }, { key: s.consumerKey, secret: s.consumerSecret }, { key: s.reqToken, secret: s.reqSecret }) } });
    if (r.status !== 200) throw new Error('ImmoScout24 antwortet mit ' + r.status + ': ' + r.text.slice(0, 200));
    const q = new URLSearchParams(r.text); s.token = q.get('oauth_token') || ''; s.tokenSecret = q.get('oauth_token_secret') || '';
    if (!s.token) throw new Error('Kein Access-Token erhalten.');
    delete s.reqToken; delete s.reqSecret; setSec(c, s); c.err = ''; save(); return { ok: true };
  }
  async function is24Call(c, method, p, body, type) {
    const s = sec(c), url = is24Base(c) + '/api/offer/v1.0' + p;
    const h = { Authorization: oauthHeader(method, url, null, { key: s.consumerKey, secret: s.consumerSecret }, { key: s.token, secret: s.tokenSecret }), Accept: 'application/xml' };
    if (body) h['Content-Type'] = type || 'application/xml;charset=UTF-8';
    return httpReq(method, url, { headers: h, body });
  }
  async function is24Publish(c, ex, aktion, cur, bilder) {
    const s = sec(c); if (!s.token) throw new Error('Der ImmoScout24-Zugang ist noch nicht freigegeben (Serverseite „Portale“).');
    let pid = cur.pid || '';
    if (aktion === 'offline') {
      if (!pid) throw new Error('Kein Inserat bei ImmoScout24 bekannt.');
      const g = await is24Call(c, 'GET', '/publish?realestate=' + encodeURIComponent(pid) + '&publishchannel=10000');
      const ids = []; g.text.replace(/<publishObject[^>]*\sid="(\d+)"/g, (m, i) => { ids.push(i); return m; });
      for (const i of ids) { const d = await is24Call(c, 'DELETE', '/publish/' + i); if (d.status >= 300 && d.status !== 404) throw new Error('Deaktivieren: ' + d.status + ' ' + is24Msg(d.text)); }
      return { st: 'deaktiviert', pid, url: is24Web(c) + pid, msg: ids.length ? 'Veröffentlichung zurückgenommen' : 'war nicht veröffentlicht' };
    }
    const xml = is24Xml(ex), q = is24Neu(ex) ? '?usenewenergysourceenev2014values=true' : '';
    if (pid) { const r = await is24Call(c, 'PUT', '/user/me/realestate/' + encodeURIComponent(pid) + q, xml); if (r.status === 404) pid = ''; else if (r.status >= 300) throw new Error('Aktualisieren: ' + r.status + ' ' + is24Msg(r.text)); }
    if (!pid) { const r = await is24Call(c, 'POST', '/user/me/realestate' + q, xml); if (r.status >= 300) throw new Error('Anlegen: ' + r.status + ' ' + is24Msg(r.text)); pid = is24Id(r.text) || (r.headers.location || '').split('/').pop(); if (!pid) throw new Error('ImmoScout24 hat keine Objekt-Nr. zurückgegeben.'); }
    let bmsg = ''; if (bilder && bilder.length) { try { bmsg = await is24Bilder(c, pid, bilder); } catch (e) { bmsg = ' – Bilder: ' + e.message; } }
    const pbody = '<common:publishObject xmlns:common="http://rest.immobilienscout24.de/schema/common/1.0"><realEstate id="' + X(pid) + '"/><publishChannel id="10000"/></common:publishObject>';
    const p = await is24Call(c, 'POST', '/publish', pbody);
    if (p.status >= 300 && !/already published|ALREADY_PUBLISHED/i.test(p.text)) throw new Error('Veröffentlichen: ' + p.status + ' ' + is24Msg(p.text));
    return { st: 'online', pid, url: is24Web(c) + pid, msg: 'veröffentlicht' + bmsg, bilder: bilder ? bilder.length : 0 };
  }
  /* Anhänge bei ImmoScout24: vorhandene entfernen, dann jedes Bild einzeln hochladen (Teil „metadata“ als JSON, Teil „attachment“ als Datei) */
  async function is24Bilder(c, pid, bilder) {
    const base = '/user/me/realestate/' + encodeURIComponent(pid) + '/attachment';
    const g = await is24Call(c, 'GET', base);
    if (g.status === 200) { const ids = []; g.text.replace(/<(?:common:)?attachment\b[^>]*\sid="(\d+)"/g, (m, i) => { ids.push(i); return m; }); for (const i of ids) await is24Call(c, 'DELETE', base + '/' + i); }
    let n = 0;
    for (const b of bilder) {
      const meta = JSON.stringify({ 'common.attachment': { '@xsi.type': 'common:Picture', title: b.titel || (b.grundriss ? 'Grundriss' : 'Bild ' + (n + 1)), floorplan: !!b.grundriss, titlePicture: !!b.titelbild } });
      const m = mpart([{ name: 'metadata', filename: 'body.json', type: 'application/json', data: meta }, { name: 'attachment', filename: b.name, type: b.typ, data: b.data }]);
      const r = await is24Call(c, 'POST', base, m.body, m.type);
      if (r.status >= 300) throw new Error(r.status + ' ' + is24Msg(r.text) + ' (' + n + ' von ' + bilder.length + ' Bildern übertragen)');
      n++;
    }
    return n ? ', ' + n + ' Bild(er) übertragen' : '';
  }
  /* Kleinanzeigen – älterer REST-Weg (nur Übertragungsweg „api“, Partnerzugang) */
  const kaAuth = c => { const s = sec(c); return { Authorization: 'Basic ' + Buffer.from((s.partnerUser || '') + ':' + (s.partnerPass || '')).toString('base64'), 'X-ECG-Authorization-User': Buffer.from((c.user || '') + ':' + (s.pass || '')).toString('base64'), Accept: 'application/xml' }; };
  async function kaPublish(c, ex, aktion, cur) {
    if (!c.user) throw new Error('E-Mail des Kleinanzeigen-Kontos fehlt.');
    const base = KA_BASE + '/users/' + encodeURIComponent(c.user) + '/ads';
    let pid = cur.pid || '';
    if (aktion === 'offline') {
      if (!pid) throw new Error('Kein Inserat bei Kleinanzeigen bekannt.');
      const r = await httpReq('DELETE', base + '/' + encodeURIComponent(pid), { headers: kaAuth(c) });
      if (r.status >= 300 && r.status !== 404) throw new Error('Deaktivieren: ' + r.status + ' ' + r.text.slice(0, 200));
      return { st: 'deaktiviert', pid, url: 'https://www.kleinanzeigen.de/s-anzeige/' + pid, msg: 'Anzeige gelöscht' };
    }
    const xml = kaXml(ex), h = Object.assign({ 'Content-Type': 'application/xml;charset=UTF-8' }, kaAuth(c));
    if (pid) { const r = await httpReq('PUT', base + '/' + encodeURIComponent(pid), { headers: h, body: xml }); if (r.status === 404) pid = ''; else if (r.status >= 300) throw new Error('Aktualisieren: ' + r.status + ' ' + r.text.slice(0, 200)); }
    if (!pid) { const r = await httpReq('POST', base, { headers: h, body: xml }); if (r.status >= 300) throw new Error('Anlegen: ' + r.status + ' ' + r.text.slice(0, 200)); pid = kaId(r.text); if (!pid) throw new Error('Kleinanzeigen hat keine Anzeigen-Nr. zurückgegeben.'); }
    return { st: 'online', pid, url: 'https://www.kleinanzeigen.de/s-anzeige/' + pid, msg: 'Anzeige angelegt' };
  }
  /* OpenImmo per FTP (Immowelt und Kleinanzeigen): ZIP mit XML und Bildern auf den Import-Zugang des Portals */
  async function oiPublish(c, ex, aktion, cur, xml, xmlDel, bilder) {
    const s = sec(c), x = aktion === 'offline' ? xmlDel : xml;
    if (!x) throw new Error('OpenImmo-Datei fehlt' + (c.portal === 'ka' ? ' (Vermietung › Portale: Anbieternummer von Kleinanzeigen eintragen)' : '') + '.');
    const base = String(c.anbieternr || 'anbieter').replace(/[^A-Za-z0-9]/g, '').slice(0, 30) + '_' + stamp();
    const files = [{ name: base + '.xml', data: x }].concat(aktion === 'offline' ? [] : (bilder || []).map(b => ({ name: b.name, data: b.data })));
    const zip = zipStore(files);
    await ftpUpload(c, s.pass || '', base + '.zip', zip);
    const pid = cur.pid || 'HV' + String(ex.id || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
    return { st: aktion === 'offline' ? 'deaktiviert' : 'übertragen', pid, url: cur.url || '', bilder: files.length - 1, msg: 'Datei ' + base + '.zip hochgeladen' + (files.length > 1 ? ' (' + (files.length - 1) + ' Bild(er))' : '') + '; das Portal verarbeitet sie und bestätigt per E-Mail' + (aktion === 'offline' ? ' (Löschung)' : '') };
  }
  function testPublish(c, ex, aktion, cur, bilder) {
    const pid = cur.pid || 'TEST' + rnd(3).toUpperCase();
    const url = c.portal === 'is24' ? is24Web(c) + pid : c.portal === 'ka' ? 'https://www.kleinanzeigen.de/s-anzeige/' + pid : 'https://www.immowelt.de/expose/' + pid;
    return { st: aktion === 'offline' ? 'deaktiviert' : 'online', pid, url, msg: 'Testmodus: nichts übertragen' + (bilder && bilder.length ? ' (' + bilder.length + ' Bild(er) bereit)' : ''), test: true, bilder: bilder ? bilder.length : 0 };
  }
  /* Ein Inserat auf mehreren Portalen: aktion online (anlegen oder aktualisieren und veröffentlichen) oder offline (deaktivieren) */
  async function publish(j) {
    const exid = clean(j.exid, 40), ex = j.ex || {}, aktion = j.aktion === 'offline' ? 'offline' : 'online', who = clean(j.who, 80);
    if (!exid) throw new Error('Exposé fehlt.');
    const wanted = Array.isArray(j.portale) ? j.portale : Object.keys(TYPES), ergebnis = {};
    S.inserate[exid] = S.inserate[exid] || {};
    const bilder = aktion === 'online' ? bilderLaden(j.bilder, o.files) : [];
    for (const k of Object.keys(TYPES)) {
      if (!wanted.includes(k)) continue;
      const c = S.konten.find(x => x.portal === k && x.aktiv !== false); if (!c) continue;
      const cur = S.inserate[exid][k] || {};
      try {
        if (c.modus === 'test') ergebnis[k] = testPublish(c, ex, aktion, cur, bilder);
        else if (k === 'is24') ergebnis[k] = await is24Publish(c, ex, aktion, cur, bilder);
        else if (k === 'ka' && c.weg === 'api') ergebnis[k] = await kaPublish(c, ex, aktion, cur);
        else ergebnis[k] = await oiPublish(c, ex, aktion, cur, (j.xml || {})[k], (j.xmlDel || {})[k], bilder);
        ergebnis[k].ok = true; ergebnis[k].at = new Date().toISOString(); ergebnis[k].konto = c.name;
        c.last = ergebnis[k].at; c.err = ''; c.n = (c.n || 0) + 1;
        S.inserate[exid][k] = Object.assign({}, cur, ergebnis[k]);
      } catch (e) {
        ergebnis[k] = { ok: false, st: cur.st || '', pid: cur.pid || '', url: cur.url || '', err: e.message, at: new Date().toISOString(), konto: c.name };
        c.err = e.message; c.last = ergebnis[k].at;
        S.inserate[exid][k] = Object.assign({}, cur, { err: e.message, at: ergebnis[k].at });
        log('Portal ' + TYPES[k] + ': ' + e.message);
      }
      logAdd({ who, exid, titel: clean(ex.titel, 80), portal: k, aktion, ok: ergebnis[k].ok, msg: ergebnis[k].ok ? ergebnis[k].msg : ergebnis[k].err, test: !!ergebnis[k].test });
    }
    save();
    return { ergebnis };
  }
  async function pruefen(id) {
    const c = get(id); if (!c) throw new Error('Zugang nicht gefunden.');
    if (c.modus === 'test') return { ok: true, msg: 'Testmodus: kein Portal angesprochen.' };
    const s = sec(c);
    if (c.portal === 'is24') { if (!s.token) return { ok: false, msg: 'Noch nicht freigegeben.' }; const r = await is24Call(c, 'GET', '/user/me/realestate?pagesize=1'); return r.status === 200 ? { ok: true, msg: 'Verbindung steht, Zugang gültig.' } : { ok: false, msg: 'Antwort ' + r.status + ': ' + is24Msg(r.text) }; }
    if (c.portal === 'ka' && c.weg === 'api') { const r = await httpReq('GET', KA_BASE + '/users/' + encodeURIComponent(c.user || '') + '/ads?size=1', { headers: kaAuth(c) }); return r.status === 200 ? { ok: true, msg: 'Verbindung steht, Zugang gültig.' } : { ok: false, msg: 'Antwort ' + r.status + ': ' + r.text.slice(0, 160) }; }
    try { await ftpUpload(c, s.pass || '', 'hv_verbindungstest_' + stamp() + '.txt', Buffer.from('Verbindungstest Hausverwaltung ' + new Date().toISOString())); return { ok: true, msg: 'FTP-Anmeldung und Ablage klappen (Testdatei abgelegt).' }; }
    catch (e) { return { ok: false, msg: e.message }; }
  }
  const list = () => ({ konten: S.konten.map(pub), inserate: S.inserate, log: S.log.slice(-40).reverse() });
  return { list, add, update, remove, publish, pruefen, is24Start, is24Finish, TYPES, PUB, SEC };
}

module.exports = { create, TYPES, PUB, SEC, is24Xml, is24Neu, is24Quelle, IS24_HEIZ, kaXml, oauthHeader, zipStore, crc32, mpart, bilderLaden, httpReq };
