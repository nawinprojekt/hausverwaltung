/* Testbestand für die Hausverwaltung: vier Objekte in zwei Größen.
 *
 *   Lindenweg 4                 WEG,  12 Einheiten (10 Wohnungen, 2 Stellplätze)
 *   Parkresidenz Am Stadtgarten WEG, 100 Einheiten (96 Wohnungen, 4 Gewerbe) in vier Häusern
 *   Bahnhofstraße 12            Mietobjekt,  12 Einheiten (10 Wohnungen, 2 Gewerbe)
 *   Wohnpark Nordlicht          Mietobjekt, 100 Einheiten (94 Wohnungen, 6 Gewerbe) in sieben Häusern
 *
 * Dazu Eigentümer, Mieter, Mietverträge, Sollstellungen und Bankumsätze der letzten zwölf Monate, Kontenplan,
 * Buchungen, Wirtschaftspläne, Rechnungen, Handwerker, Tickets, Versammlungen, Beschlüsse, Zähler, Anlagen,
 * Prüfserien, Versicherungen, Wartungsverträge, Darlehen, Bauteile, Inserate, Interessenten, Termine, Mitarbeiter.
 *
 * Aufruf (ohne Node: mit dem Electron von VS Code):
 *   $env:ELECTRON_RUN_AS_NODE='1'; & "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe" tests\testbestand.js
 * Ergebnis: tests/testbestand.json – in der Software unter ⚙ Einstellungen › Datensicherung „Sicherung einspielen“.
 * Alle Daten sind erfunden; Daten liegen relativ zum Tag der Erzeugung (Fristen, Rückstände, Versammlungen).
 */
'use strict';
const fs = require('fs'), path = require('path');

/* ---------- Zufall mit festem Startwert: jeder Lauf liefert dieselben Namen ---------- */
let seed = 20261209;
const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = a => a[Math.floor(rnd() * a.length)];
const chance = p => rnd() < p;
let idn = 0;
const uid = p => (p || 't') + (++idn).toString(36).padStart(4, '0');
const r2 = x => Math.round(x * 100) / 100;

/* ---------- Datum ---------- */
const d0 = new Date();
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = iso(d0), Y = d0.getFullYear(), M = d0.getMonth() + 1;
const plus = n => { const d = new Date(d0); d.setDate(d.getDate() + n); return iso(d); };
const ym = (y, m) => y + '-' + String(m).padStart(2, '0');
const addM = (y, m, k) => { const t = (y * 12 + m - 1) + k; return [Math.floor(t / 12), t % 12 + 1]; };
/* die letzten zwölf Monate einschließlich des laufenden */
const MONATE = []; for (let k = -11; k <= 0; k++) { const [y, m] = addM(Y, M, k); MONATE.push(ym(y, m)); }

/* ---------- Namen ---------- */
const VN = ['Anna', 'Bernd', 'Claudia', 'Dirk', 'Elke', 'Frank', 'Gisela', 'Hans', 'Ingrid', 'Jürgen', 'Karin', 'Lutz', 'Monika', 'Norbert', 'Olga', 'Peter', 'Renate', 'Stefan', 'Tanja', 'Uwe', 'Vera', 'Wolfgang', 'Yvonne', 'Zoe', 'Ahmet', 'Fatma', 'Giovanni', 'Marek', 'Natalia', 'Sven', 'Leonie', 'Timo', 'Heike', 'Rainer', 'Sabine', 'Thorsten', 'Beate', 'Christoph', 'Daniela', 'Emre'];
const NN = ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Schröder', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Krüger', 'Hofmann', 'Hartmann', 'Lange', 'Schmitt', 'Werner', 'Krause', 'Meier', 'Lehmann', 'Huber', 'Kaiser', 'Fuchs', 'Peters', 'Lang', 'Scholz', 'Möller', 'Weiß', 'Jung', 'Hahn', 'Schubert', 'Vogel', 'Yilmaz', 'Kowalski', 'Rossi', 'Nowak', 'Öztürk'];
const STR = ['Gartenstraße', 'Bergweg', 'Am Anger', 'Lindenallee', 'Feldstraße', 'Mühlenweg', 'Kirchplatz', 'Birkenweg', 'Schulstraße', 'Hafenstraße', 'Rosenweg', 'Waldstraße'];
const ORTE = ['30159 Hannover', '30161 Hannover', '30165 Hannover', '30173 Hannover', '30449 Hannover', '30519 Hannover', '31134 Hildesheim', '38100 Braunschweig', '29221 Celle', '30880 Laatzen'];
const used = new Set();
function person() { let n; do { n = pick(VN) + ' ' + pick(NN); } while (used.has(n)); used.add(n); return n; }
const mailOf = n => n.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z ]/g, '').replace(' ', '.') + '@beispiel.invalid';
const telOf = () => '0511 ' + ri(200000, 999999);
const adrOf = () => pick(STR) + ' ' + ri(1, 80) + '\n' + pick(ORTE);

/* ---------- IBAN mit gültiger Prüfziffer ---------- */
function iban(blz, kto) {
  const bban = String(blz).padStart(8, '0') + String(kto).padStart(10, '0');
  const t = (bban + '131400').replace(/[A-Z]/g, c => c.charCodeAt(0) - 55); /* D=13 E=14 00 */
  let r = 0; for (const ch of t) r = (r * 10 + +ch) % 97;
  return 'DE' + String(98 - r).padStart(2, '0') + bban;
}
const ibanP = () => iban(pick([25050180, 25010030, 25190001, 20041111, 50010517]), ri(1000000, 9999999));

/* ---------- Bestand ---------- */
const D = {
  seed1: 1, seedV: 1, me: 'Admin', admin: 'Admin',
  firma: { name: 'Leinetal Hausverwaltung GmbH', mail: 'post@leinetal-hv.invalid', tel: '0511 123456-0', fuss: 'Leinetal Hausverwaltung GmbH · Georgstraße 10 · 30159 Hannover · Geschäftsführerin Petra Lindner · HRB 20001 Hannover' },
  cfg: { mahnAuto: true, mahnKarenz: 7, mahnMin: 20, idxMin: 3, esk: { Notfall: 0, Dringend: 1, Schaden: 2, Anfrage: 7 } },
  objekte: [], einheiten: [], zugaenge: [], mv: [], soll: [], bank: [], konten: [], buchungen: [], wp: [], rechnungen: [], handwerker: [], tickets: [],
  etv: [], tops: [], protok: [], beschl: [], abstimm: [], zaehler: [], anlagen: [], pflichten: [], versich: [], wartungsvertraege: [], darlehen: [], bauteile: [],
  inserate: [], anfragen: [], termine: [], ma: [], vertraege: [], schluessel: [], unterlagen: [], antraege: [], rechtsfaelle: [], schaeden: [], uebergaben: [], einsaetze: [], klauseln: []
};
const L = k => D[k];

/* Mitarbeiter */
['Petra Lindner|Geschäftsführung|Leitung', 'Jonas Weber|Sachbearbeitung WEG|Verwaltung', 'Miriam Kaya|Sachbearbeitung Miete|Verwaltung', 'Ralf Bode|Buchhaltung|Finanzen', 'Karl Hausmann|Hausmeister|Technik'].forEach((s, i) => {
  const [name, pos, abt] = s.split('|'); L('ma').push({ id: uid('ma'), name, pos, abt, raum: String(101 + i), platz: String(i + 1), dw: String(10 + i), handy: '0171 ' + ri(1000000, 9999999), adm: i == 0, r: {} });
});

/* Kontenplan (gilt für alle Objekte; vs = Verteilerschlüssel) */
const KONTEN = [['4100', 'Wasser / Abwasser', 'Personen', 1], ['4110', 'Allgemeinstrom', 'MEA', 1], ['4120', 'Heizung / Warmwasser', 'Verbrauch', 1], ['4200', 'Gebäudeversicherung', 'MEA', 1], ['4210', 'Haftpflichtversicherung', 'MEA', 1],
  ['4300', 'Hausmeister', 'MEA', 1], ['4310', 'Gartenpflege', 'MEA', 1], ['4320', 'Treppenhausreinigung', 'Einheiten (gleich)', 1], ['4330', 'Müllabfuhr', 'Personen', 1], ['4340', 'Straßenreinigung', 'MEA', 1], ['4400', 'Aufzug', 'MEA', 1],
  ['4500', 'Verwaltervergütung', 'Einheiten (gleich)', 0], ['4600', 'Instandhaltung', 'MEA', 0], ['4700', 'Erhaltungsrücklage', 'MEA', 0], ['4800', 'Grundsteuer', 'MEA', 1], ['4900', 'Schornsteinfeger', 'Einheiten (gleich)', 1], ['4910', 'Bankgebühren', 'MEA', 0]];
KONTEN.forEach(k => L('konten').push({ id: uid('k'), nr: k[0], bez: k[1], vs: k[2] }));
const KO = k => k[0] + ' ' + k[1];

/* Handwerker */
const HW = [['Sanitär Brinkmann GmbH', 'Sanitär / Heizung'], ['Elektro Lücke', 'Elektro'], ['Dachdeckerei Petersen', 'Dach'], ['Malerbetrieb Farbenfroh', 'Maler'], ['Schlüsseldienst Nord', 'Schlösser'], ['Aufzugtechnik Hanse AG', 'Aufzug'], ['Gartenbau Grün & Co.', 'Garten'], ['Reinigung Blitzblank', 'Reinigung'], ['Schornsteinfeger Kamm', 'Schornsteinfeger'], ['Rohrreinigung Sofort', 'Rohrreinigung']];
HW.forEach((h, i) => L('handwerker').push({ id: uid('h'), name: h[0], gewerk: h[1], mail: 'info@' + h[0].toLowerCase().replace(/[^a-z]/g, '').slice(0, 12) + '.invalid', tel: telOf(), iban: ibanP(), frei_bis: i < 6 ? plus(ri(30, 400)) : '', vers_bis: plus(ri(60, 500)) }));
const hwBy = g => L('handwerker').find(h => h.gewerk.startsWith(g)).name;

/* Verteilungsanteil einer Einheit nach Schlüssel (wie in der Software) */
function anteil(e, vs, l) {
  const sum = f => l.reduce((a, x) => a + (+f(x) || 0), 0);
  if (vs == 'Personen') return (+e.pers || 0) / (sum(x => x.pers) || 1);
  if (vs == 'Wohnfläche') return (+e.flaeche || 0) / (sum(x => x.flaeche) || 1);
  if (vs == 'Einheiten (gleich)') return 1 / l.length;
  if (vs == 'Verbrauch') return (+e.verb || 0) / (sum(x => x.verb) || 1);
  return (+e.mea || 0) / (sum(x => x.mea) || 1);
}

/* ---------- Ein Objekt mit allem, was dazugehört ---------- */
function objekt(o) {
  const weg = o.art == 'WEG', n = o.n, einh = [];
  const rec = { id: uid('o'), name: o.name, art: o.art, eig: weg ? 'WEG ' + o.kurz : o.eig, vw: 'Leinetal Hausverwaltung GmbH', bh: 'Ralf Bode', sb: weg ? 'Jonas Weber' : 'Miriam Kaya', jahr: Y, iban: ibanP(), stamm: hwBy('Sanitär'),
    baujahr: o.baujahr, heizart: o.heizart, heizjahr: o.heizjahr, msqm: o.msqm, liqMin: weg ? 5000 : 2000, saldo: o.saldo, hm: 'Karl Hausmann', rund: 4, rueck: weg ? o.rueck : undefined };
  if (weg) Object.assign(rec, { verwalter: 'Leinetal Hausverwaltung GmbH', verwalterVon: o.seit, verwalterBis: o.bis, umwVerkauf: '', sperrjahre: '' });
  else Object.assign(rec, { radr: o.radr, rmail: o.rmail || '' });
  if (o.aufzug) rec.aufzugP = plus(-ri(100, 700));
  L('objekte').push(rec);

  /* Einheiten: Wohnungen, Gewerbe, Stellplätze; MEA in Tausendstel */
  let meaRest = 1000; const specs = [];
  for (let i = 0; i < n; i++) {
    const typ = i < o.we ? 'WE' : i < o.we + o.ge ? 'GE' : 'ST';
    const fl = typ == 'WE' ? ri(42, 118) : typ == 'GE' ? ri(60, 220) : 12.5;
    const haus = o.haeuser ? o.haeuser[Math.floor(i * o.haeuser.length / n)] : '';
    const nr = typ == 'WE' ? i + 1 : typ == 'GE' ? i - o.we + 1 : i - o.we - o.ge + 1;
    specs.push({ typ, fl, haus, nr, lage: typ == 'ST' ? 'Tiefgarage' : pick(['EG links', 'EG rechts', '1. OG links', '1. OG rechts', '2. OG links', '2. OG rechts', '3. OG', 'DG']) });
  }
  const flSum = specs.reduce((a, s) => a + s.fl, 0);
  specs.forEach((s, i) => {
    let mea = i == n - 1 ? meaRest : Math.max(1, Math.round(1000 * s.fl / flSum * 10) / 10); if (i < n - 1) meaRest = r2(meaRest - mea);
    const name = (s.haus ? 'Haus ' + s.haus + ' · ' : '') + s.typ + ' ' + s.nr;
    const e = { id: uid('e'), obj: o.name, einh: name, mea, flaeche: s.fl, pers: s.typ == 'WE' ? ri(1, 4) : s.typ == 'GE' ? 0 : 0, verb: s.typ == 'ST' ? 0 : ri(60, 180), lage: s.lage, typ: s.typ };
    L('einheiten').push(e); einh.push(e);
  });
  const wohn = einh.filter(e => e.typ != 'ST');

  /* Personen: Eigentümer (WEG) oder Mieter mit Mietvertrag (Mietobjekt) */
  const ANZ = weg ? einh.length : wohn.length;
  const leer = new Set(), bald = new Set(), rueck = new Map(), sonder = {};
  if (!weg) {
    const cand = wohn.map((e, i) => i).filter(i => wohn[i].typ == 'WE');
    const take = (set, k) => { for (let j = 0; j < k; j++) { const i = pick(cand.filter(x => !leer.has(x) && !bald.has(x) && !rueck.has(x))); if (i != null) set.add(i); } };
    take(leer, o.leer); take(bald, o.bald);
    for (let j = 0; j < o.rueck; j++) { const i = pick(cand.filter(x => !leer.has(x) && !bald.has(x) && !rueck.has(x))); if (i != null) rueck.set(i, ri(1, 3)); }
    sonder.staffel = cand.find(x => !leer.has(x) && !bald.has(x) && !rueck.has(x)); sonder.index = cand.filter(x => x != sonder.staffel && !leer.has(x) && !bald.has(x) && !rueck.has(x))[1];
  }
  const owners = []; /* WEG: manche Eigentümer besitzen zwei Einheiten (Wohnung + Stellplatz) */
  einh.forEach((e, i) => {
    if (weg) {
      let name, z;
      if (e.typ == 'ST' && owners.length) { z = pick(owners); name = z.name; } else { name = person(); }
      if (!z) { z = { id: uid('z'), name, rolle: 'Eigentümer', obj: o.name, einh: e.einh, mail: chance(.85) ? mailOf(name) : '', tel: telOf(), adr: adrOf(), iban: ibanP(), mref: 'M-' + o.kurz.toUpperCase().slice(0, 3) + '-' + String(i + 1).padStart(3, '0'), seit: Y - ri(1, 20) + '-01-01' }; owners.push(z); L('zugaenge').push(z); }
      else L('zugaenge').push({ id: uid('z'), name, rolle: 'Eigentümer', obj: o.name, einh: e.einh, mail: z.mail, tel: z.tel, adr: z.adr, iban: z.iban, mref: z.mref });
      return;
    }
    if (e.typ == 'ST') return;
    const wi = wohn.indexOf(e);
    if (leer.has(wi)) { /* Leerstand: letzter Mieter ausgezogen, Inserat läuft */
      const alt = person(), ende = plus(-ri(20, 90));
      L('mv').push({ id: uid('m'), obj: o.name, einh: e.einh, mieter: alt, beginn: Y - ri(3, 9) + '-04-01', ende, miete: r2(e.flaeche * 9.2), nk: r2(e.flaeche * 2.6), kaution: r2(e.flaeche * 9.2 * 3), mietart: 'Normal' });
      L('zugaenge').push({ id: uid('z'), name: alt, rolle: 'Mieter', obj: o.name, einh: e.einh, mail: mailOf(alt), tel: telOf(), adr: adrOf(), iban: ibanP() });
      L('uebergaben').push({ id: uid('u'), einh: e.einh, obj: o.name, mieter: alt, typ: 'Auszug', datum: ende });
      L('inserate').push({ id: uid('i'), einh: e.einh, obj: o.name, portal: pick(['ImmoScout24', 'Immowelt', 'Eigene Website']), miete: r2(e.flaeche * 10.5), st: 'Inseriert', seit: plus(-ri(5, 40)) });
      for (let k = 0; k < ri(1, 3); k++) { const p = person(); L('anfragen').push({ id: uid('a'), name: p, einh: e.einh, obj: o.name, kontakt: mailOf(p) + ', ' + telOf(), datum: plus(-ri(1, 20)), st: pick(['neu', 'neu', 'Besichtigung']) }); }
      return;
    }
    const name = person(), gew = e.typ == 'GE';
    const qm = gew ? ri(11, 16) : (o.name.includes('Nordlicht') ? ri(75, 95) / 10 : ri(85, 115) / 10);
    const miete = r2(e.flaeche * qm), nk = r2(e.flaeche * (gew ? 3.2 : 2.4)), beginn = (Y - ri(0, 12)) + '-' + String(ri(1, 12)).padStart(2, '0') + '-01';
    const m = { id: uid('m'), obj: o.name, einh: e.einh, mieter: name, beginn: beginn > today ? Y - 1 + beginn.slice(4) : beginn, miete, nk, kaution: r2(miete * 3), mietart: wi == sonder.staffel ? 'Staffelmiete' : wi == sonder.index ? 'Indexmiete' : 'Normal' };
    if (gew) m.gewerbe = 1;
    if (bald.has(wi)) { m.ende = plus(ri(20, 75)); m.kuend = plus(-ri(10, 60)); }
    if (wi == sonder.staffel) m.staffel = [{ ab: ym(Y + 1, 1) + '-01', miete: r2(miete * 1.04) }, { ab: ym(Y + 2, 1) + '-01', miete: r2(miete * 1.08) }];
    L('mv').push(m);
    L('zugaenge').push({ id: uid('z'), name, rolle: 'Mieter', obj: o.name, einh: e.einh, mail: chance(.8) ? mailOf(name) : '', tel: chance(.9) ? telOf() : '', adr: '', iban: ibanP(), geb: (Y - ri(22, 75)) + '-' + String(ri(1, 12)).padStart(2, '0') + '-' + String(ri(1, 28)).padStart(2, '0'), mref: 'M-' + o.kurz.toUpperCase().slice(0, 3) + '-' + String(i + 1).padStart(3, '0') });
    if (bald.has(wi)) L('tickets').push({ id: uid('t'), titel: 'Kündigung ' + name + ', ' + e.einh + ' – Übergabe planen, Einheit neu vermieten', typ: 'Vorgang', obj: o.name, st: 'Offen', wv: plus(ri(1, 14)), am: m.kuend, zu: 'Miriam Kaya', prio: 'Normal' });
  });

  /* Wirtschaftsplan (WEG) und Buchungen des laufenden und des Vorjahres */
  const kostenJahr = {}; /* Konto → Jahreskosten (laufendes Jahr, Plan) */
  KONTEN.forEach(k => {
    const basis = { '4100': 310, '4110': 45, '4120': 760, '4200': 160, '4210': 22, '4300': 170, '4310': 60, '4320': 95, '4330': 150, '4340': 25, '4400': o.aufzug ? 90 : 0, '4500': 300, '4600': 420, '4700': weg ? 520 : 0, '4800': 95, '4900': 28, '4910': 4 }[k[0]] || 0;
    const jahr = r2(basis * (weg ? einh.length : wohn.length) * (0.9 + rnd() * 0.25)); kostenJahr[k[0]] = jahr;
    if (!jahr) return;
    if (weg) L('wp').push({ id: uid('w'), obj: o.name, jahr: String(Y), konto: KO(k), soll: jahr });
    [Y - 1, Y].forEach(y => { /* Buchungen: Rücklage und Verwaltervergütung monatlich, der Rest in 1–4 Rechnungen */
      const anz = k[0] == '4500' || k[0] == '4700' ? 12 : k[0] == '4120' || k[0] == '4100' ? 4 : ri(1, 2);
      for (let j = 0; j < anz; j++) {
        const mon = anz == 12 ? j + 1 : anz == 4 ? j * 3 + 2 : ri(1, 12); if (y == Y && mon > M) continue;
        const txt = { '4100': 'Stadtwerke Hannover – Wasser/Abwasser', '4110': 'enercity – Allgemeinstrom', '4120': 'enercity – Gas', '4200': 'Provinzial – Gebäudeversicherung', '4210': 'Provinzial – Haftpflicht', '4300': 'Hausmeisterdienst Hausmann', '4310': 'Gartenbau Grün & Co.', '4320': 'Reinigung Blitzblank', '4330': 'aha Abfallwirtschaft', '4340': 'Stadt Hannover – Straßenreinigung', '4400': 'Aufzugtechnik Hanse AG – Wartung', '4500': 'Verwaltervergütung ' + ym(y, mon), '4600': pick(['Sanitär Brinkmann – Reparatur', 'Elektro Lücke – Reparatur', 'Malerbetrieb Farbenfroh']), '4700': 'Zuführung Erhaltungsrücklage ' + ym(y, mon), '4800': 'Stadt Hannover – Grundsteuer', '4900': 'Schornsteinfeger Kamm', '4910': 'Kontoführung' }[k[0]];
        L('buchungen').push({ id: uid('b'), obj: o.name, text: txt, datum: ym(y, mon) + '-' + String(ri(2, 27)).padStart(2, '0'), konto: KO(k), betrag: -r2(jahr * (y == Y - 1 ? 0.96 : 1) / anz * (0.85 + rnd() * 0.3)) });
      }
    });
  });
  if (weg) L('buchungen').push({ id: uid('b'), obj: o.name, text: 'Provinzial – Erstattung Leitungswasserschaden', datum: ym(Y, Math.max(1, M - 2)) + '-14', konto: KO(KONTEN[12]), betrag: r2(einh.length * 38) });

  /* Sollstellung der letzten zwölf Monate (Hausgeld je Einheit aus dem Wirtschaftsplan, Miete = Kaltmiete + NK) und Bankumsätze */
  const umlage = KONTEN.filter(k => kostenJahr[k[0]]);
  const hg = e => r2(umlage.reduce((a, k) => a + kostenJahr[k[0]] * anteil(e, k[2], einh), 0) / 12);
  const trg = weg ? einh.map(e => ({ e, name: (L('zugaenge').find(z => z.obj == o.name && z.einh == e.einh && z.rolle == 'Eigentümer') || {}).name || e.einh, betrag: hg(e), art: 'Hausgeld' }))
    : L('mv').filter(m => m.obj == o.name && (!m.ende || m.ende >= MONATE[0] + '-01')).map(m => ({ e: einh.find(x => x.einh == m.einh), name: m.mieter, betrag: r2(+m.miete + +m.nk), art: 'Miete', m }));
  trg.forEach((t, ti) => {
    const z = L('zugaenge').find(x => x.obj == o.name && x.name == t.name) || {};
    const wi = t.e ? wohn.indexOf(t.e) : -1, offen = weg ? (chance(o.rueckW) ? ri(1, 2) : 0) : (rueck.get(wi) || 0);
    const beginn = t.m ? t.m.beginn.slice(0, 7) : '', ende = t.m && t.m.ende ? t.m.ende.slice(0, 7) : '';
    MONATE.forEach((mo, k) => {
      if (beginn && mo < beginn) return; if (ende && mo > ende) return;
      const s = { id: uid('s'), obj: o.name, einh: t.e.einh, name: t.name, art: t.art, monat: mo, betrag: t.betrag, faellig: mo + '-03', bez: '', stufe: 0 };
      const istOffen = k >= MONATE.length - offen; /* die letzten Monate unbezahlt */
      const laufend = k == MONATE.length - 1 && d0.getDate() < 5; /* im laufenden Monat vor dem 5.: noch nicht fällig */
      if (!istOffen && !laufend) {
        const dat = mo + '-' + String(ri(1, 4)).padStart(2, '0');
        const b = { id: uid('bk'), obj: o.name, datum: dat, betrag: t.betrag, name: t.name, vz: (t.art == 'Hausgeld' ? 'Hausgeld ' : 'Miete ') + t.e.einh + ' ' + mo, iban: z.iban || '', e2e: '' };
        /* im letzten Monat bleibt jeder zehnte Umsatz unzugeordnet – Übung für den Kontoabgleich */
        if (!(k == MONATE.length - 1 && ti % 10 == 0)) { b.sid = s.id; s.bez = dat; }
        L('bank').push(b);
      }
      L('soll').push(s);
    });
  });
  /* unzuordenbare Umsätze */
  L('bank').push({ id: uid('bk'), obj: o.name, datum: plus(-ri(3, 20)), betrag: r2(ri(40, 400) + rnd()), name: 'Provinzial Versicherung', vz: 'Erstattung Schaden-Nr. ' + ri(100000, 999999), iban: iban(20050550, 1234567890) });
  L('bank').push({ id: uid('bk'), obj: o.name, datum: plus(-ri(3, 20)), betrag: -r2(ri(80, 900) + rnd()), name: pick(HW)[0], vz: 'Rechnung ' + Y + '-' + ri(100, 999), iban: ibanP() });

  /* Rechnungen: offen, freigegeben, bezahlt; eine mit Skonto, eine zu prüfen */
  const RG = [['Sanitär Brinkmann GmbH', 'Reparatur Steigleitung', 'Offen', -5, 1], ['Elektro Lücke', 'Austausch Treppenhausleuchten LED', 'Freigegeben', -12, 0], ['Malerbetrieb Farbenfroh', 'Anstrich Treppenhaus', 'Bezahlt', -40, 0], ['Reinigung Blitzblank', 'Treppenhausreinigung ' + ym(Y, Math.max(1, M - 1)), 'Offen', -3, 0], ['Dachdeckerei Petersen', 'Sturmschaden Dachrinne', 'Offen', -9, 1]];
  RG.slice(0, weg ? 5 : 4).forEach((r, i) => L('rechnungen').push({ id: uid('r'), obj: o.name, lief: r[0], nr: Y + '-' + ri(1000, 9999), datum: plus(r[3]), betrag: r2(ri(180, 4800) + rnd()), status: r[2], fmt: i == 1 ? 'E-Rechnung' : 'PDF', text: r[1], konto: KO(KONTEN[i == 3 ? 7 : 12]), iban: L('handwerker').find(h => h.name == r[0]).iban, skb: r[4] ? plus(r[3] + 10) : '', skp: r[4] ? 2 : '', zst: i == 4 ? 'pruefen' : 'auto', zgr: i == 4 ? ['Betrag weicht vom Angebot ab'] : [] }));

  /* Tickets */
  const TK = [['Wasserfleck an der Decke 2. OG – Ursache klären', 'Auftrag', 'Sanitär', 'Normal', -3, 2], ['Haustür schließt nicht richtig', 'Auftrag', 'Schlösser', 'Normal', -6, 1], ['Beschwerde Lärm nach 22 Uhr', 'Vorgang', '', 'Normal', -2, 5], ['Namensschild Klingel tauschen', 'Vorgang', '', 'Niedrig', -1, 10], ['Heizung ausgefallen Haus ' + (o.haeuser ? o.haeuser[0] : '1'), 'Auftrag', 'Sanitär', 'Notfall', 0, 0], ['Angebot Fassadenreinigung einholen', 'Angebot', 'Maler', 'Normal', -15, -2]];
  TK.forEach((t, i) => { if (!weg && i == 5) return; L('tickets').push({ id: uid('t'), titel: t[0], typ: t[1], obj: o.name, firma: t[2] ? hwBy(t[2]) : '', st: 'Offen', prio: t[3], am: plus(t[4]), wv: plus(t[5]), zu: i % 2 ? 'Jonas Weber' : 'Miriam Kaya', zuvon: 'Petra Lindner' }); });
  L('tickets').push({ id: uid('t'), titel: 'Rauchwarnmelder geprüft – Protokoll abgelegt', typ: 'Auftrag', obj: o.name, firma: hwBy('Elektro'), st: 'Erledigt', prio: 'Normal', am: plus(-60), wv: plus(-50), erl: plus(-48), zu: 'Jonas Weber' });
  L('schaeden').push({ id: uid('sc'), beschr: 'Rohrbruch Kellerleitung, Wasser im Fahrradkeller', obj: o.name, einh: '', art: 'Leitungswasser', datum: plus(-8), quelle: 'Hausmeister', st: 'neu', dringend: 1, versicherung: 'Provinzial', snr: '' });

  /* Zähler mit Vorjahres- und Jahresstand */
  wohn.forEach(e => {
    const arten = e.typ == 'GE' ? ['Wasser kalt', 'Heizung / Wärme'] : ['Wasser kalt', 'Wasser warm', 'Heizung / Wärme'];
    arten.forEach((art, j) => { const nr = (art == 'Wasser kalt' ? 'KW' : art == 'Wasser warm' ? 'WW' : 'HZ') + '-' + String(ri(100000, 999999)); const base = ri(100, 900), diff = art.startsWith('Heizung') ? ri(400, 2200) : ri(12, 70);
      L('zaehler').push({ id: uid('za'), obj: o.name, einh: e.einh, nr, art, standort: e.lage, stand: String(base), datum: (Y - 1) + '-12-31' });
      L('zaehler').push({ id: uid('za'), obj: o.name, einh: e.einh, nr, art, standort: e.lage, stand: String(base + diff), datum: Y + '-12-31' > today ? plus(-ri(5, 60)) : Y + '-12-31', von: 'Ablesung' }); });
  });
  ['Allgemeinstrom', 'Gas Heizzentrale'].forEach(art => L('zaehler').push({ id: uid('za'), obj: o.name, einh: '', nr: 'ALG-' + ri(10000, 99999), art: art == 'Allgemeinstrom' ? 'Strom' : 'Gas', standort: 'Keller', stand: String(ri(10000, 90000)), datum: plus(-ri(10, 300)) }));

  /* Anlagen, Prüfserien, Versicherungen, Wartungsverträge, Bauteile, Darlehen, Schlüssel, Unterlagen */
  const AN = [['Heizungsanlage ' + o.heizart, 12, -ri(30, 330), 'Sanitär'], ['Rauchwarnmelder (alle Wohnungen)', 12, -ri(30, 330), 'Elektro'], ['Rückstauklappe', 12, -ri(200, 400), 'Rohrreinigung']].concat(o.aufzug ? [['Aufzug Haus ' + (o.haeuser ? o.haeuser[0] : '1'), 3, -ri(10, 100), 'Aufzug']] : []).concat(o.haeuser ? [['Tiefgaragentor', 6, -ri(10, 200), 'Schlösser'], ['Brandmeldeanlage TG', 12, -ri(10, 300), 'Elektro']] : []);
  AN.forEach(a => L('anlagen').push({ id: uid('an'), obj: o.name, anl: a[0], int: a[1], letzt: plus(a[2]), vertrag: a[3] == 'Aufzug' ? 'Vollwartung' : '', firma: hwBy(a[3]) }));
  [['Rauchwarnmelder: Funktionsprüfung', 12, -ri(300, 420)], ['Heizungswartung', 12, -ri(200, 330)], ['Begehung Verkehrssicherung', 3, -ri(30, 100)], ['Dachrinnen und Dach (Sichtprüfung)', 12, -ri(100, 400)]].concat(o.aufzug ? [['Aufzug: Hauptprüfung', 24, -ri(400, 760)]] : []).concat(o.n >= 100 ? [['Legionellenprüfung', 36, -ri(600, 1100)], ['Feuerlöscher prüfen', 24, -ri(300, 760)]] : [])
    .forEach(p => L('pflichten').push({ id: uid('pf'), obj: o.name, art: p[0], intM: p[1], letzt: plus(p[2]), vor: 30, wer: 'Karl Hausmann' }));
  [['Gebäude', 'Provinzial', 'GB-' + ri(1000000, 9999999), kostenJahr['4200']], ['Haftpflicht', 'Provinzial', 'HP-' + ri(1000000, 9999999), kostenJahr['4210']], ['Leitungswasser', 'Provinzial', 'LW-' + ri(1000000, 9999999), r2(kostenJahr['4200'] * 0.3)]].forEach(v => L('versich').push({ id: uid('v'), art: v[0], obj: o.name, versicherer: v[1], police: v[2], praemie: r2(v[3]), ablauf: ym(Y + (M > 6 ? 1 : 0), ri(1, 12)) + '-01', kfrist: 3 }));
  L('wartungsvertraege').push({ id: uid('wv'), obj: o.name, firma: hwBy('Sanitär'), leistung: 'Heizungswartung jährlich', ende: plus(ri(60, 400)), kfrist: 3, verl: 12, kosten: r2(kostenJahr['4120'] * 0.08) });
  if (o.aufzug) L('wartungsvertraege').push({ id: uid('wv'), obj: o.name, firma: hwBy('Aufzug'), leistung: 'Aufzug Vollwartung', ende: plus(ri(40, 300)), kfrist: 6, verl: 12, kosten: kostenJahr['4400'] });
  [['Heizung', o.heizjahr, 25, 38000 * (n / 12)], ['Dach (Ziegel/Eindeckung)', o.baujahr + (n >= 100 ? 22 : 0), 50, 95000 * (n / 12)], ['Fenster', o.baujahr + 18, 35, 60000 * (n / 12)], ['Fassade / Putz / Anstrich', o.baujahr + 25, 30, 70000 * (n / 12)]].concat(o.aufzug ? [['Aufzug', o.baujahr + 20, 30, 45000]] : [])
    .forEach(b => L('bauteile').push({ id: uid('bt'), obj: o.name, bauteil: b[0], baujahr: b[1], dauer: b[2], kosten: Math.round(b[3]) }));
  if (o.darlehen) L('darlehen').push({ id: uid('dl'), obj: o.name, bank: 'KfW über Sparkasse Hannover', nr: 'KfW 261-' + ri(100000, 999999), rest: o.darlehen, zins: 1.9, tilg: 4, zb: ym(Y + 6, 3) + '-31', zweck: 'Energetische Sanierung Fassade' });
  ['Hauseingangstür', 'Keller', 'Briefkasten'].forEach((t, i) => L('schluessel').push({ id: uid('sk'), obj: o.name, einh: '', typ: t, nr: 'S-' + (i + 1), person: 'Karl Hausmann', ausgabe: plus(-ri(100, 900)), rueckgabe: null }));
  [['Teilungserklärung', 'Teilungserklärung'], ['Hausordnung ' + (Y - 2), 'Hausordnung'], ['Energieausweis', 'Sonstiges']].slice(0, weg ? 3 : 2).forEach(u => L('unterlagen').push({ id: uid('ul'), obj: o.name, titel: u[0], kat: u[1], datum: (Y - ri(1, 6)) + '-05-10', link: '', frei: 1 }));

  /* Versammlungen, Beschlüsse, Umlaufbeschluss (WEG) */
  if (weg) {
    const e1 = { id: uid('etv'), obj: o.name, datum: plus(-ri(150, 280)), typ: 'ordentlich', ort: 'Gemeindesaal St. Johannis, Hannover', form: 'Präsenz', st: 'durchgeführt', beginn: '18:30' };
    const e2 = { id: uid('etv'), obj: o.name, datum: plus(o.etvIn), typ: 'ordentlich', ort: 'Gemeindesaal St. Johannis, Hannover', form: 'Präsenz', st: 'geplant', beginn: '18:30', einl: '' };
    L('etv').push(e1, e2);
    ['Genehmigung der Jahresabrechnung ' + (Y - 1), 'Beschluss über den Wirtschaftsplan ' + Y, 'Entlastung des Verwalters', 'Sanierung Treppenhausanstrich (Angebot Malerbetrieb Farbenfroh)', 'Anschaffung Fahrradständer'].forEach((t, i) => {
      L('tops').push({ id: uid('tp'), etv: e1.id, obj: o.name, nr: i + 1, text: t, erg: i < 4 ? 'angenommen' : 'abgelehnt', ja: ri(50, 90), nein: i < 4 ? ri(0, 10) : ri(40, 60), enth: ri(0, 8) });
      L('beschl').push({ id: uid('bs'), obj: o.name, top: 'TOP ' + (i + 1), datum: e1.datum, text: t, erg: i < 4 ? 'angenommen' : 'abgelehnt', ja: ri(50, 90), nein: i < 4 ? ri(0, 10) : ri(40, 60), enth: ri(0, 8), ort: e1.ort, verk: 1 });
    });
    L('protok').push({ id: uid('pr'), etv: e1.id, obj: o.name, datum: e1.datum, titel: 'Protokoll ordentliche Eigentümerversammlung ' + e1.datum.slice(0, 4), text: 'Versammlungsleitung: Jonas Weber. Beschlussfähigkeit festgestellt. TOP 1–5 siehe Beschluss-Sammlung. Ende 20:45 Uhr.', gespeichert: plus(-ri(100, 140)) });
    ['Genehmigung der Jahresabrechnung ' + Y, 'Wirtschaftsplan ' + (Y + 1), 'Entlastung des Verwalters', 'Bestellung des Verwalters und Verwaltervertrag ab ' + (Y + 1), 'Erneuerung der Hauseingangstür (3 Angebote)', 'Ladestationen in der Tiefgarage (§ 20 WEG)'].forEach((t, i) => L('tops').push({ id: uid('tp'), etv: e2.id, obj: o.name, nr: i + 1, text: t }));
    L('abstimm').push({ id: uid('ab'), obj: o.name, titel: 'Austausch der Briefkastenanlage', text: 'Die Gemeinschaft beschließt den Austausch der Briefkastenanlage laut Angebot Schlüsseldienst Nord (2.980 €) aus der Erhaltungsrücklage.', art: 'Umlaufbeschluss', von: plus(-5), bis: plus(16), st: 'offen', stimmen: {} });
    L('antraege').push({ id: uid('at'), obj: o.name, einh: einh[2].einh, name: L('zugaenge').find(z => z.obj == o.name && z.einh == einh[2].einh).name, art: 'Ladestation für E-Fahrzeug', datum: plus(-25), st: 'in Prüfung' });
    L('termine').push({ id: uid('tm'), titel: 'Eigentümerversammlung ' + o.kurz, datum: e2.datum, von: '18:30', bis: '21:00', teiln: 'Jonas Weber, Petra Lindner', raum: '' });
  } else {
    L('antraege').push({ id: uid('at'), obj: o.name, einh: wohn[1].einh, name: (L('mv').find(m => m.obj == o.name && m.einh == wohn[1].einh) || {}).mieter || '', art: 'Ladestation für E-Fahrzeug', datum: plus(-18), st: 'eingegangen' });
    L('termine').push({ id: uid('tm'), titel: 'Objektbegehung ' + o.kurz + ' mit Eigentümer', datum: plus(ri(5, 30)), von: '10:00', bis: '11:30', teiln: 'Miriam Kaya, Karl Hausmann', raum: '' });
  }
  /* Verwaltervertrag (Firma › Verwaltungsverträge) */
  L('vertraege').push({ id: uid('vt'), obj: o.name, eig: rec.eig, bis: weg ? o.bis : plus(ri(200, 900)), hon: r2(kostenJahr['4500'] / 12), art: o.art, seit: o.seit });
  return rec;
}

objekt({ name: 'Lindenweg 4, 30159 Hannover', kurz: 'Lindenweg 4', art: 'WEG', n: 12, we: 10, ge: 0, baujahr: 1978, heizart: 'Gas-Brennwert', heizjahr: 2012, msqm: 11, seit: '2021-01-01', bis: plus(240), etvIn: 45, rueck: 48500, aufzug: 0, rueckW: 0.15, saldo: 18400 });
objekt({ name: 'Parkresidenz Am Stadtgarten 1-7, 30161 Hannover', kurz: 'Parkresidenz', art: 'WEG', n: 100, we: 96, ge: 4, haeuser: ['1', '3', '5', '7'], baujahr: 1996, heizart: 'Fernwärme', heizjahr: 2019, msqm: 13, seit: '2019-07-01', bis: plus(620), etvIn: 70, rueck: 412000, aufzug: 1, darlehen: 480000, rueckW: 0.06, saldo: 96500 });
objekt({ name: 'Bahnhofstraße 12, 30159 Hannover', kurz: 'Bahnhofstraße 12', art: 'MV', n: 12, we: 10, ge: 2, eig: 'Erbengemeinschaft Hartmann', radr: 'Rosenweg 3\n30173 Hannover', rmail: 'hartmann-erben@beispiel.invalid', baujahr: 1962, heizart: 'Gas-Niedertemperatur', heizjahr: 1998, msqm: 10, seit: '2022-04-01', leer: 1, bald: 1, rueck: 2, aufzug: 0, saldo: 7200 });
objekt({ name: 'Wohnpark Nordlicht, Nordring 20-32, 30165 Hannover', kurz: 'Nordlicht', art: 'MV', n: 100, we: 94, ge: 6, haeuser: ['20', '22', '24', '26', '28', '30', '32'], eig: 'Nordlicht Immobilien GmbH', radr: 'Vahrenwalder Straße 200\n30165 Hannover', rmail: 'buchhaltung@nordlicht-immo.invalid', baujahr: 1972, heizart: 'Gas-Brennwert', heizjahr: 2016, msqm: 9, seit: '2020-01-01', leer: 5, bald: 3, rueck: 6, aufzug: 1, saldo: 41800 });

/* ein Rechtsfall, ein Eigentümer-Einsatz, Klauseln für Verwalterverträge */
L('rechtsfaelle').push({ id: uid('rf'), obj: 'Wohnpark Nordlicht, Nordring 20-32, 30165 Hannover', gegner: L('soll').find(s => s.obj.startsWith('Wohnpark') && !s.bez && s.monat < MONATE[MONATE.length - 1]).name, art: 'Mietrückstand / Räumung', az: '', anwalt: 'RA Dr. Feld, Hannover', gericht: 'AG Hannover', frist: plus(12), fristWas: 'Mahnbescheid beantragen', kosten: 0, st: 'offen' });
L('klauseln').push({ id: uid('kl'), titel: 'Vergütung', text: 'Die Vergütung des Verwalters beträgt monatlich den vereinbarten Betrag je Einheit zuzüglich Umsatzsteuer.', aWEG: 'Pflicht', aMV: 'Pflicht' }, { id: uid('kl'), titel: 'Laufzeit', text: 'Der Vertrag läuft bis zum vereinbarten Datum und verlängert sich nicht stillschweigend (§ 26 Abs. 2 WEG).', aWEG: 'Pflicht', aMV: 'optional' });

const out = path.join(__dirname, 'testbestand.json');
fs.writeFileSync(out, JSON.stringify(D));
const n = k => (D[k] || []).length;
console.log('Testbestand geschrieben: ' + out + ' (' + Math.round(fs.statSync(out).size / 1024) + ' KB)');
console.log(['objekte', 'einheiten', 'zugaenge', 'mv', 'soll', 'bank', 'buchungen', 'wp', 'rechnungen', 'tickets', 'zaehler', 'etv', 'beschl', 'anlagen', 'pflichten', 'handwerker', 'ma'].map(k => k + ' ' + n(k)).join(', '));
console.log('Erzeugt am ' + today + ' – für frische Fristen den Generator erneut laufen lassen.');
