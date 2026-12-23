'use strict';
/* Tests für das Inserieren (Schritt 3, 23.12.2026): server/portale.js (ImmoScout24-XML in Schema-Reihenfolge mit Energiedaten, OpenImmo-ZIP mit Bildern,
   Kleinanzeigen über OpenImmo/FTP, multipart für Anhänge, Bilder laden, HTTP mit Binärdaten) und der Server (Recht „Inserate veröffentlichen“ bei
   /api/portale/publish, Bilder der eigenen Website unter /mieten/bild/<id>). Echter Hausverwaltungs-Server mit leerem Datenordner, Portal-Zugänge im Testmodus.
   Aufruf: node tests/inserate-test.js   Ergebnis: Konsole und tests/inserate-test.txt; Exit-Code 1 bei Fehlern. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), http = require('http');
const Portale = require('../server/portale.js');
const OUT = []; let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 600))); } };
let SRV = null, ECHO = null;
const done = () => { if (SRV) try { SRV.kill(); } catch (e) { /* schon beendet */ } if (ECHO) try { ECHO.close(); } catch (e) { /* */ } const s = OUT.join('\n') + '\n\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'; fs.writeFileSync(path.join(__dirname, 'inserate-test.txt'), s + '\n'); console.log(s); process.exit(fail ? 1 : 0); };
process.on('uncaughtException', e => { OUT.push('UNCAUGHT ' + e.stack); fail++; done(); });
process.on('unhandledRejection', e => { OUT.push('UNHANDLED ' + (e && e.stack || e)); fail++; done(); });

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-ins-')), PORT = 18300 + Math.floor(Math.random() * 500);
const CFGF = path.join(ROOT, 'config.json'), SJS = path.join(__dirname, '..', 'server', 'server.js'), DATA = path.join(ROOT, 'data');
fs.writeFileSync(CFGF, JSON.stringify({ name: 'Inseratetest', port: PORT, host: '127.0.0.1', dataDir: DATA, appFile: path.join(__dirname, '..', 'index.html'), trustProxy: false, totpAussen: false, nightly: '04:44' }));
const env = Object.assign({}, process.env, { HV_CONFIG: CFGF });
const anlegen = (login, name, rolle) => { const r = cp.spawnSync(process.execPath, [SJS, 'benutzer-anlegen', login, name, rolle], { env, encoding: 'utf8' }); const m = /Startpasswort: (\S+)/.exec(r.stdout || ''); if (!m) throw new Error('Benutzer ' + login + ' nicht angelegt: ' + (r.stdout || '') + (r.stderr || '')); return m[1]; };
const warte = ms => new Promise(r => setTimeout(r, ms));

function req(m, p, body, cookie, opt) {
  opt = opt || {};
  return new Promise((res, rej) => {
    const b = body === undefined ? null : Buffer.isBuffer(body) ? body : opt.form ? body : JSON.stringify(body);
    const h = Object.assign(Buffer.isBuffer(body) ? { 'Content-Type': opt.type || 'application/octet-stream', 'X-HV': '1' } : opt.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json', 'X-HV': '1' }, opt.headers || {});
    if (cookie) h.Cookie = cookie;
    if (b != null) h['Content-Length'] = Buffer.isBuffer(b) ? b.length : Buffer.byteLength(b);
    const r = http.request({ host: '127.0.0.1', port: PORT, method: m, path: p, headers: h }, x => { const ch = []; x.on('data', c => ch.push(c)); x.on('end', () => { const buf = Buffer.concat(ch), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* kein JSON */ } res({ st: x.statusCode, h: x.headers, t, j, buf }); }); });
    r.on('error', rej); if (b != null) r.write(b); r.end();
  });
}
async function login(l, pw) {
  const r = await req('POST', '/login', 'login=' + encodeURIComponent(l) + '&pw=' + encodeURIComponent(pw), null, { form: true });
  const c = (r.h['set-cookie'] || []).map(x => x.split(';')[0]).find(x => /^hv_s=/.test(x));
  if (!c) throw new Error('Anmeldung ' + l + ' fehlgeschlagen: ' + r.st + ' ' + r.t.slice(0, 200));
  return c;
}
const dok = (k, eintraege) => { const a = {}; eintraege.forEach((e, i) => { a[e.id] = [i + 1, e]; }); return { k, t: 'a', j: JSON.stringify(a) }; };
const put = (c, k, list) => req('PUT', '/api/doc?p=' + encodeURIComponent('d/' + k + '.a~0'), { b: dok(k, list) }, c);
/* 1×1-PNG */
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

(async () => {
  /* ---- Modul: ImmoScout24-XML ---- */
  const ex = { id: 'ex-1', titel: 'Helle 3-Zimmer-Wohnung', typ: 'Miete', oart: 'Wohnung', str: 'Musterstraße', hnr: '12a', plz: '10115', ort: 'Berlin', adrfrei: 'ja', txt: 'Beschreibung', lage: 'Lage', ausst: 'Ausstattung', sonst: 'Kellerabteil', flaeche: '72,5', zimmer: '3', preis: '890', nk: '180', kaution: '2670', hk: 'ja', verf: '2027-02-01', ea_art: 'Verbrauchsausweis', ea_dat: '2020-03-01', ea_wert: '95,3', ea_tr: 'Erdgas', ea_bj: '1998', ea_kl: 'C', ea_ww: 'ja', heiz: 'Gasheizung' };
  const x = Portale.is24Xml(ex);
  const pos = (s, t) => s.indexOf('<' + t), asc = (s, l) => l.every((t, i) => pos(s, t) >= 0 && (i === 0 || pos(s, t) > pos(s, l[i - 1])));
  ok(/^<\?xml[^>]*>\n<realestate:apartmentRent /.test(x) && asc(x, ['externalId', 'title', 'address', 'descriptionNote', 'furnishingNote', 'locationNote', 'otherNote', 'showAddress', 'apartmentType', 'energyCertificate', 'constructionYear', 'freeFrom', 'heatingTypeEnev2014', 'energySourcesEnev2014', 'buildingEnergyRatingType', 'thermalCharacteristic', 'energyConsumptionContainsWarmWater', 'baseRent', 'serviceCharge', 'deposit', 'heatingCostsInServiceCharge', 'livingSpace', 'numberOfRooms', 'energyPerformanceCertificate', 'courtage']), 'ImmoScout24 Wohnung zur Miete: Elemente in Schema-Reihenfolge (Kopf, Energieausweis, Gebäude, Miete, Flächen, Provision)', x);
  ok(/<energyCertificateAvailability>AVAILABLE<\/energyCertificateAvailability>/.test(x) && /<energyCertificateCreationDate>FROM_01_MAY_2014<\/energyCertificateCreationDate>/.test(x) && /<energyEfficiencyClass>C<\/energyEfficiencyClass>/.test(x) && /<energyCertificateIssueDate>2020-03-01<\/energyCertificateIssueDate>/.test(x) && /<heatingTypeEnev2014>GAS_HEATING<\/heatingTypeEnev2014>/.test(x) && /<energySourceEnev2014>GAS<\/energySourceEnev2014>/.test(x) && /<buildingEnergyRatingType>ENERGY_CONSUMPTION<\/buildingEnergyRatingType>/.test(x) && /<thermalCharacteristic>95.30<\/thermalCharacteristic>/.test(x) && /<energyConsumptionContainsWarmWater>true<\/energyConsumptionContainsWarmWater>/.test(x) && /<otherNote>Kellerabteil<\/otherNote>/.test(x) && /<constructionYear>1998<\/constructionYear>/.test(x) && /<hasCourtage>NO<\/hasCourtage>/.test(x) && /<heatingCostsInServiceCharge>true<\/heatingCostsInServiceCharge>/.test(x) && /<livingSpace>72.50<\/livingSpace>/.test(x) && /<showAddress>true<\/showAddress>/.test(x), 'ImmoScout24: Energieausweis (Verfügbarkeit, Datum-Kennung, Klasse, Ausstellung), Heizung, Energieträger, Kennwert, Warmwasser, Sonstiges, Baujahr, Provision „nein“, Heizkosten enthalten', x);
  const x27 = Portale.is24Xml(Object.assign({}, ex, { ea_art: 'Bedarfsausweis', ea_dat: '2027-01-15', ea_prim: '60', ea_tr: 'Wärmepumpe', prov: '2 Nettokaltmieten' }));
  ok(/FROM_01_JAN_2027/.test(x27) && /<annualPrimaryEnergyDemand>60.00<\/annualPrimaryEnergyDemand>/.test(x27) && /ENERGY_REQUIRED/.test(x27) && /<energySourceEnev2014>ENVIRONMENTAL_THERMAL_ENERGY<\/energySourceEnev2014>/.test(x27) && Portale.is24Neu({ ea_tr: 'Wärmepumpe' }) === true && Portale.is24Neu({ ea_tr: 'Erdgas' }) === false && /<hasCourtage>YES<\/hasCourtage><courtage>2 Nettokaltmieten<\/courtage>/.test(x27) && !/energyConsumptionContainsWarmWater/.test(x27), 'Ausweis ab 2027: Primärenergiebedarf und Datum-Kennung; Wärmepumpe ist neuer Energieträger (Parameter nötig); Provision; Warmwasser nur beim Verbrauchsausweis', x27);
  const alt = Portale.is24Xml(Object.assign({}, ex, { ea_dat: '2010-05-05', ea_art: 'Bedarfsausweis' })), ohne = Portale.is24Xml(Object.assign({}, ex, { ea_art: 'nicht erforderlich' }));
  ok(/BEFORE_01_MAY_2014/.test(alt) && /<energyCertificateAvailability>NOT_REQUIRED<\/energyCertificateAvailability><energyCertificateCreationDate>NOT_APPLICABLE<\/energyCertificateCreationDate>/.test(ohne) && /<buildingEnergyRatingType>NO_INFORMATION<\/buildingEnergyRatingType>/.test(ohne) && /<energyPerformanceCertificate>false<\/energyPerformanceCertificate>/.test(ohne) && !/thermalCharacteristic/.test(ohne), 'Ausweis vor Mai 2014 und „nicht erforderlich“ werden richtig gekennzeichnet', (ohne.match(/<energyCertificate>.*?<\/energyCertificate>/) || [])[0]);
  let hausErr = ''; try { Portale.is24Xml(Object.assign({}, ex, { oart: 'Haus' })); } catch (e) { hausErr = e.message; }
  const haus = Portale.is24Xml(Object.assign({}, ex, { oart: 'Haus', grund: '450' }));
  ok(/Grundstücksfläche/.test(hausErr) && /<realestate:houseRent /.test(haus) && asc(haus, ['showAddress', 'livingSpace', 'plotArea', 'numberOfRooms', 'energyPerformanceCertificate', 'courtage', 'buildingType', 'energyCertificate', 'constructionYear', 'freeFrom', 'heatingTypeEnev2014', 'baseRent', 'serviceCharge', 'builtInKitchen', 'assistedLiving']) && /<plotArea>450.00<\/plotArea>/.test(haus), 'Haus zur Miete: Grundstücksfläche ist Pflicht, Elemente in Schema-Reihenfolge', [hausErr, haus]);
  let gewErr = ''; try { Portale.is24Xml(Object.assign({}, ex, { oart: 'Gewerbe' })); } catch (e) { gewErr = e.message; }
  ok(/nur Wohnung und Haus/.test(gewErr), 'Gewerbe wird für ImmoScout24 klar abgelehnt', gewErr);
  ok(Portale.is24Quelle('Heizöl') === 'OIL' && Portale.is24Quelle('Öl') === 'OIL' && Portale.is24Quelle('Holzpellets') === 'PELLET_HEATING' && Portale.is24Quelle('Fernwärme') === 'DISTRICT_HEATING' && Portale.is24Quelle('Strom') === 'ELECTRICITY' && Portale.is24Quelle('Solar') === 'SOLAR_HEATING' && Portale.is24Quelle('Flüssiggas') === 'LIQUID_GAS' && Portale.is24Quelle('Holz') === 'WOOD' && Portale.is24Quelle('Erdgas') === 'GAS' && Portale.is24Quelle('') === '' && Portale.IS24_HEIZ['Fernwärme'] === 'DISTRICT_HEATING' && Portale.IS24_HEIZ['Wärmepumpe'] === 'HEAT_PUMP', 'Energieträger-Zuordnung (Öl, Pellets, Fernwärme, Strom, Solar, Flüssiggas, Holz, Erdgas) und Heizungsarten', ['Heizöl', 'Öl', 'Holzpellets', 'Fernwärme', 'Strom', 'Solar', 'Flüssiggas', 'Holz'].map(Portale.is24Quelle));

  /* ---- Modul: multipart, Bilder laden, ZIP, HTTP mit Binärdaten ---- */
  const mp = Portale.mpart([{ name: 'metadata', filename: 'body.json', type: 'application/json', data: '{"a":1}' }, { name: 'attachment', filename: 'bild1.png', type: 'image/png', data: png }]);
  const ms = mp.body.toString('latin1');
  ok(/^multipart\/form-data; boundary=----HVPortale/.test(mp.type) && /name="metadata"; filename="body.json"\r\nContent-Type: application\/json\r\n\r\n\{"a":1\}\r\n/.test(ms) && /name="attachment"; filename="bild1.png"\r\nContent-Type: image\/png\r\n\r\n\x89PNG/.test(ms) && /--\r\n$/.test(ms) && mp.body.includes(png), 'multipart/form-data für ImmoScout24-Anhänge: Teil metadata (JSON) und Teil attachment (Datei), Binärdaten unverändert', mp.type);
  const FD = path.join(ROOT, 'files'); fs.mkdirSync(FD, { recursive: true });
  const fid = 'a'.repeat(32), fid2 = 'b'.repeat(32);
  fs.writeFileSync(path.join(FD, fid), png); fs.writeFileSync(path.join(FD, fid + '.json'), JSON.stringify({ id: fid, name: 'wohnzimmer.png', type: 'image/png', size: png.length }));
  fs.writeFileSync(path.join(FD, fid2), Buffer.from('%PDF-1.4')); fs.writeFileSync(path.join(FD, fid2 + '.json'), JSON.stringify({ id: fid2, name: 'ausweis.pdf', type: 'application/pdf', size: 8 }));
  const bl = Portale.bilderLaden([{ name: 'bild1.png', url: '/api/files/' + fid, typ: 'image/png', titel: 'Wohnzimmer' }, { name: 'bild2.jpg', typ: 'image/jpeg', b64: Buffer.from('jpegdaten').toString('base64'), grundriss: true }, { name: 'bild3.jpg', url: '/api/files/' + fid2, typ: 'image/jpeg' }, { name: 'x.jpg', url: '/api/files/' + 'c'.repeat(32), typ: 'image/jpeg' }, { typ: 'image/jpeg', b64: 'AAAA' }, 'kaputt', { name: '../../etc', typ: 'image/png', b64: 'AAAA' }], FD);
  ok(bl.length === 4 && bl[0].name === 'bild1.png' && bl[0].titelbild === true && bl[0].titel === 'Wohnzimmer' && Buffer.compare(bl[0].data, png) === 0 && bl[1].name === 'bild2.jpg' && bl[1].grundriss === true && bl[1].titelbild === false && bl[1].titel === 'Grundriss' && bl[1].data.toString() === 'jpegdaten' && bl[2].name === 'bild3.jpg' && bl[2].titelbild === false && bl[3].name === 'bild4.png' && !bl.some(b => /\.\./.test(b.name)), 'bilderLaden: Server-Datei nur bei Bildtyp, Base64-Bild, erstes Foto ist Titelbild, Grundriss nie; PDF, fehlende Datei und Müll werden übergangen; fremde Namen ersetzt', bl.map(b => [b.name, b.titelbild, b.grundriss, b.data.length]));
  ok(Portale.bilderLaden(null, FD).length === 0 && Portale.bilderLaden([{ name: 'bild1.png', url: '/api/files/' + fid, typ: 'image/png' }], null).length === 0, 'bilderLaden ohne Liste oder ohne Dateiordner liefert nichts');
  const zip = Portale.zipStore([{ name: 'KA123_20261223.xml', data: '<openimmo/>' }, { name: 'bild1.png', data: png }]);
  ok(zip.readUInt32LE(0) === 0x04034b50 && zip.includes(Buffer.from('KA123_20261223.xml')) && zip.includes(Buffer.from('bild1.png')) && zip.includes(png) && zip.readUInt32LE(zip.length - 22) === 0x06054b50 && zip.readUInt16LE(zip.length - 12) === 2, 'OpenImmo-ZIP enthält XML und Bild (zwei Einträge, gültige Kopf- und Endmarken)', zip.length);
  ECHO = http.createServer((rq, rs) => { const ch = []; rq.on('data', c => ch.push(c)); rq.on('end', () => { const b = Buffer.concat(ch); rs.setHeader('Content-Type', 'application/json'); rs.end(JSON.stringify({ len: b.length, cl: rq.headers['content-length'], ct: rq.headers['content-type'], gleich: Buffer.compare(b, mp.body) === 0 })); }); });
  await new Promise(r => ECHO.listen(0, '127.0.0.1', r));
  const er = await Portale.httpReq('POST', 'http://127.0.0.1:' + ECHO.address().port + '/x', { headers: { 'Content-Type': mp.type }, body: mp.body });
  const ej = JSON.parse(er.text);
  ok(er.status === 200 && ej.len === mp.body.length && +ej.cl === mp.body.length && ej.gleich === true && /^multipart/.test(ej.ct), 'httpReq überträgt Binärdaten (Buffer) unverändert mit richtiger Länge', ej);
  const er2 = await Portale.httpReq('POST', 'http://127.0.0.1:' + ECHO.address().port + '/x', { body: 'äöü' });
  ok(JSON.parse(er2.text).len === Buffer.byteLength('äöü'), 'httpReq: Text weiterhin als UTF-8');

  /* ---- Server ---- */
  const pwC = anlegen('chef', 'Chef', 'admin'), pwM = anlegen('mona', 'Mona', 'mitarbeiter'), pwV = anlegen('vera', 'Vera', 'mitarbeiter'), pwL = anlegen('leo', 'Leo', 'lesen');
  SRV = cp.spawn(process.execPath, [SJS], { env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { await warte(150); try { const r = await req('GET', '/login'); if (r.st === 200) break; } catch (e) { /* startet noch */ } }
  const C = await login('chef', pwC), Mo = await login('mona', pwM), Ve = await login('vera', pwV), Le = await login('leo', pwL);
  await put(C, 'ma', [{ id: 'ma1', name: 'Mona', pos: 'Vermietung', inspub: true }, { id: 'ma2', name: 'Vera', pos: 'Vermietung' }]);
  const ka = (await req('POST', '/api/portale', { portal: 'ka', name: 'Kleinanzeigen Paket', modus: 'test', weg: 'openimmo', anbieternr: 'KA123', host: 'ftp.example.invalid', port: '21', user: 'paket', pass: 'geheim', tlsmode: 'explizit' }, C)).j;
  const iw = (await req('POST', '/api/portale', { portal: 'iw', name: 'Immowelt', modus: 'test', anbieternr: 'IW1', host: 'ftp.example.invalid', user: 'u', pass: 'p' }, C)).j;
  const is = (await req('POST', '/api/portale', { portal: 'is24', name: 'ImmoScout24', modus: 'test', consumerKey: 'k', consumerSecret: 's' }, C)).j;
  ok(ka && ka.id && ka.weg === 'openimmo' && ka.host === 'ftp.example.invalid' && ka.tlsmode === 'explizit' && ka.hasSec === true && ka.anbieternr === 'KA123' && iw && iw.id && is && is.id, 'Kleinanzeigen-Zugang mit OpenImmo/FTP-Feldern angelegt (Übertragungsweg openimmo, Passwort verschlüsselt); Immowelt und ImmoScout24 im Testmodus', ka);
  const kaApi = (await req('POST', '/api/portale', { portal: 'ka', name: 'Kleinanzeigen alt', modus: 'test', weg: 'api', user: 'mail@x.invalid', pass: 'p', partnerUser: 'pu', partnerPass: 'pp' }, C)).j;
  const kaX = (await req('POST', '/api/portale', { portal: 'ka', name: 'x', modus: 'test', weg: 'unsinn' }, C)).j;
  ok(kaApi && kaApi.weg === 'api' && kaX && kaX.weg === 'openimmo', 'Übertragungsweg: api bleibt wählbar, alles andere wird openimmo');
  await req('PATCH', '/api/portale/' + kaApi.id, { aktiv: false }, C); await req('DELETE', '/api/portale/' + kaX.id, undefined, C);
  const pr = (await req('POST', '/api/portale/' + ka.id + '/pruefen', {}, C)).j;
  ok(pr && pr.ok === true && /Testmodus/.test(pr.msg), 'Verbindung prüfen im Testmodus spricht kein Portal an', pr);
  const up = (await req('POST', '/api/files', png, C, { type: 'image/png', headers: { 'X-Filename': 'wohnzimmer.png' } })).j;
  const up2 = (await req('POST', '/api/files', png, C, { type: 'image/png', headers: { 'X-Filename': 'anderes.png' } })).j;
  ok(up && up.id && up.url === '/api/files/' + up.id && up2 && up2.id, 'Zwei Bilder auf den Server geladen', up);
  const exS = { id: 'exS1', titel: 'Testwohnung Inserat', typ: 'Miete', oart: 'Wohnung', obj: 'Haus T', einh: 'W1', str: 'Teststraße', hnr: '1', plz: '10115', ort: 'Berlin', flaeche: '60', zimmer: '2', preis: '700', nk: '150', ea_art: 'Verbrauchsausweis', ea_wert: '100', ea_tr: 'Gas', ea_bj: '1990', ea_kl: 'D', ea_dat: '2019-01-01', st: 'in Vermarktung', pt: { web: { st: 'deaktiviert' } }, bilder: [{ id: 'b1', n: 'wohnzimmer.png', art: 'Foto', typ: 'image/png', sz: png.length, url: up.url }] };
  await put(C, 'expose', [exS]);
  const b0 = await req('GET', '/mieten/bild/' + up.id);
  ok(b0.st === 404, 'Bild der Website: solange das Exposé nicht online ist, kein öffentlicher Zugriff (404)', b0.st);
  exS.pt.web.st = 'online'; await put(C, 'expose', [exS]);
  const b1 = await req('GET', '/mieten/bild/' + up.id), b2 = await req('GET', '/mieten/bild/' + up2.id), b3 = await req('GET', '/mieten/bild/zzz'), b4 = await req('GET', '/mieten/bild/' + up.id + '/../' + up2.id);
  ok(b1.st === 200 && /^image\/png/.test(b1.h['content-type'] || '') && b1.buf.length === png.length && Buffer.compare(b1.buf, png) === 0 && b2.st === 404 && b3.st === 404 && b4.st !== 200, 'Bild der Website: ohne Anmeldung nur Bilder von Exposés, die online sind; andere Dateien und krumme Pfade 404', [b1.st, b1.h['content-type'], b2.st, b3.st, b4.st]);
  const seite = await req('GET', '/mieten');
  ok(seite.st === 200 && seite.t.includes('/mieten/bild/' + up.id) && /class="bl"/.test(seite.t) && /Testwohnung Inserat/.test(seite.t), 'Die Seite /mieten zeigt das Bild über den öffentlichen Pfad', [seite.st, seite.t.length]);
  const body = { exid: 'exS1', ex: exS, aktion: 'online', portale: ['ka', 'iw', 'is24'], xml: { ka: '<openimmo/>', iw: '<openimmo/>' }, xmlDel: {}, bilder: [{ name: 'bild1.png', url: up.url, typ: 'image/png', titelbild: true }, { name: 'bild2.jpg', typ: 'image/jpeg', b64: Buffer.from('xx').toString('base64'), grundriss: true }] };
  const pV = await req('POST', '/api/portale/publish', body, Ve), pL = await req('POST', '/api/portale/publish', body, Le);
  ok(pV.st === 403 && /Inserate veröffentlichen/.test(pV.t) && pL.st === 403, 'Ohne Recht (Mitarbeiterin ohne Häkchen, Nur-Lesen) weist der Server das Veröffentlichen ab (403)', [pV.st, pV.t.slice(0, 200), pL.st]);
  const pM = await req('POST', '/api/portale/publish', body, Mo), pC = await req('POST', '/api/portale/publish', body, C);
  ok(pM.st === 200 && pM.j && pM.j.ergebnis.ka && pM.j.ergebnis.ka.ok === true && pM.j.ergebnis.ka.test === true && pM.j.ergebnis.ka.bilder === 2 && pM.j.ergebnis.iw.ok === true && pM.j.ergebnis.is24.ok === true && pM.j.ergebnis.is24.bilder === 2 && pC.st === 200, 'Mit Recht (Häkchen in der Mitarbeiterliste) und als Admin läuft die Übertragung im Testmodus auf alle drei Portale, zwei Bilder bereit', pM.j);
  const off = await req('POST', '/api/portale/publish', Object.assign({}, body, { aktion: 'offline', xmlDel: { ka: '<openimmo/>', iw: '<openimmo/>' } }), Ve);
  ok(off.st === 200 && off.j && off.j.ergebnis.ka.st === 'deaktiviert' && off.j.ergebnis.iw.st === 'deaktiviert', 'Deaktivieren darf jede Person mit Schreibrecht, auch ohne das Recht zum Veröffentlichen', off.j && off.j.ergebnis);
  const offL = await req('POST', '/api/portale/publish', Object.assign({}, body, { aktion: 'offline' }), Le);
  ok(offL.st === 403, 'Nur-Lesen darf auch nicht deaktivieren', offL.st);
  const list = (await req('GET', '/api/portale', undefined, Mo)).j;
  ok(list && list.konten.some(k => k.portal === 'ka' && k.weg === 'openimmo' && k.hasSec === true) && list.inserate.exS1 && list.inserate.exS1.ka && list.inserate.exS1.ka.st === 'deaktiviert' && list.log.length === 0, 'Liste für Mitarbeiter: Zugänge mit Übertragungsweg (ohne Geheimnisse), Stand je Inserat, kein Protokoll', list && Object.keys(list));
  const lst = (await req('GET', '/api/portale', undefined, C)).j;
  ok(lst.log.length >= 6 && lst.log.some(l => l.who === 'Mona' && l.portal === 'ka' && l.aktion === 'online' && l.test === true) && lst.log.some(l => l.who === 'Vera' && l.aktion === 'offline'), 'Protokoll für den Admin: wer hat was wann übertragen', lst.log.slice(0, 3));
  const pj = fs.readFileSync(path.join(DATA, 'portale.json'), 'utf8');
  ok(!/geheim|"pu"|"pp"/.test(pj) && /KA123/.test(pj), 'Zugangsdaten liegen verschlüsselt in portale.json (kein Passwort im Klartext)');
  const ext = (await req('GET', '/api/ext/inserate', undefined, Mo));
  ok(ext.st === 401 || ext.st === 200, 'Erweiterungs-Route unverändert erreichbar (Schlüssel nötig)', ext.st);
  done();
})().catch(e => { OUT.push('ABBRUCH ' + e.stack); fail++; done(); });
