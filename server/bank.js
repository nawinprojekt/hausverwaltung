'use strict';
/* Bankanbindung für den eigenen Server: EBICS (H005 und H004), FinTS 3.0 mit PIN/TAN und finAPI.
   Abruf von Kontoumsätzen (automatisch) und Einreichen von Zahlungsdateien (nur auf ausdrückliche Freigabe eines Admins).
   Alle drei Wege liefern Kontoauszüge als CAMT-XML; die App ordnet die Buchungen danach wie gewohnt zu.
   Keine weiteren Pakete nötig (Node 20 oder neuer). */

const crypto = require('crypto');
const https = require('https');
const zlib = require('zlib');
const fs = require('fs');

const PRODUCT = 'Hausverwaltung-Server 1.0';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const p2 = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const xe = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));

/* ---------------- HTTPS ---------------- */
function httpReq(url, o) {
  o = o || {};
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(new Error('Ungültige Adresse: ' + url)); }
    if (u.protocol !== 'https:') return reject(new Error('Nur verschlüsselte Verbindungen (https://) sind erlaubt.'));
    const body = o.body == null ? null : Buffer.isBuffer(o.body) ? o.body : Buffer.from(String(o.body), 'utf8');
    const h = Object.assign({ 'User-Agent': PRODUCT, Accept: '*/*' }, o.headers || {});
    if (body) h['Content-Length'] = body.length;
    const r = https.request(u, { method: o.method || (body ? 'POST' : 'GET'), headers: h, timeout: o.timeout || 60000 }, res => {
      const parts = []; let n = 0;
      res.on('data', d => { n += d.length; if (n > 80 * 1048576) r.destroy(new Error('Antwort der Bank zu groß.')); else parts.push(d); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
      res.on('error', reject);
    });
    r.on('timeout', () => r.destroy(new Error('Zeitüberschreitung bei ' + u.host + '.')));
    r.on('error', e => reject(new Error('Verbindung zu ' + u.host + ' fehlgeschlagen: ' + e.message)));
    if (body) r.write(body);
    r.end();
  });
}

/* ---------------- Geheimnisse verschlüsselt ablegen (PIN, Schlüssel, Zugangsdaten) ---------------- */
function box(secret) {
  const k = crypto.createHash('sha256').update('hv-bank|' + secret).digest();
  return {
    enc(v) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
      const d = Buffer.concat([c.update(JSON.stringify(v || {}), 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64');
    },
    dec(s) {
      if (!s) return {};
      const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, 12));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    }
  };
}

/* ---------------- Kontoauszug-Formate ---------------- */
/* Buchungen als CAMT.053 ausgeben (für MT940 und finAPI). r: {datum, valuta, betrag, name, iban, vz, e2e, mref, ref} */
function rowsToCamt(kto, rows) {
  const id = 'HV' + Date.now().toString(36).toUpperCase(), now = new Date().toISOString().slice(0, 19);
  const ent = rows.map(r => {
    const cr = r.betrag >= 0, p = cr ? 'Dbtr' : 'Cdtr';
    return '<Ntry>' + (r.ref ? '<NtryRef>' + xe(r.ref) + '</NtryRef>' : '') + '<Amt Ccy="EUR">' + Math.abs(r.betrag).toFixed(2) + '</Amt><CdtDbtInd>' + (cr ? 'CRDT' : 'DBIT') + '</CdtDbtInd><Sts>BOOK</Sts>' +
      '<BookgDt><Dt>' + r.datum + '</Dt></BookgDt><ValDt><Dt>' + (r.valuta || r.datum) + '</Dt></ValDt><NtryDtls><TxDtls>' +
      (r.e2e || r.mref ? '<Refs>' + (r.e2e ? '<EndToEndId>' + xe(r.e2e) + '</EndToEndId>' : '') + (r.mref ? '<MndtId>' + xe(r.mref) + '</MndtId>' : '') + '</Refs>' : '') +
      '<RltdPties>' + (r.name ? '<' + p + '><Nm>' + xe(r.name) + '</Nm></' + p + '>' : '') + (r.iban ? '<' + p + 'Acct><Id><IBAN>' + xe(r.iban) + '</IBAN></Id></' + p + 'Acct>' : '') + '</RltdPties>' +
      (r.vz ? '<RmtInf><Ustrd>' + xe(r.vz) + '</Ustrd></RmtInf>' : '') + '</TxDtls></NtryDtls></Ntry>';
  }).join('');
  return '<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><GrpHdr><MsgId>' + id + '</MsgId><CreDtTm>' + now + '</CreDtTm></GrpHdr>' +
    '<Stmt><Id>' + id + '</Id><CreDtTm>' + now + '</CreDtTm><Acct><Id><IBAN>' + xe(kto) + '</IBAN></Id></Acct>' + ent + '</Stmt></BkToCstmrStmt></Document>';
}

/* MT940 (SWIFT, älteres Format vieler Banken) lesen */
function mt940Rows(txt) {
  const out = []; let kto = '', cur = null;
  const blocks = String(txt).replace(/\r/g, '').split(/\n(?=:\d\d[A-Z]?:)/);
  for (const b of blocks) {
    const m = /^\s*:(\d\d[A-Z]?):([\s\S]*)$/.exec(b);
    if (!m) continue;
    const tag = m[1], v = m[2];
    if (tag === '25') kto = v.trim().split('/').pop();
    else if (tag === '61') {
      const r = /^(\d{6})(\d{4})?(RC|RD|C|D)[A-Z]?([\d,]+)/.exec(v.trim());
      if (!r) { cur = null; continue; }
      const val = '20' + r[1].slice(0, 2) + '-' + r[1].slice(2, 4) + '-' + r[1].slice(4, 6);
      let bd = val;
      if (r[2]) {
        let y = +val.slice(0, 4); const bm = +r[2].slice(0, 2), vm = +val.slice(5, 7);
        if (bm - vm > 6) y--; else if (vm - bm > 6) y++;
        bd = y + '-' + r[2].slice(0, 2) + '-' + r[2].slice(2, 4);
      }
      const sign = r[3] === 'D' || r[3] === 'RC' ? -1 : 1;
      cur = { datum: bd, valuta: val, betrag: sign * parseFloat(r[4].replace(',', '.')), name: '', iban: '', vz: '', e2e: '', mref: '' };
      out.push(cur);
    } else if (tag === '86' && cur) mt86(v, cur);
  }
  return { kto, rows: out.filter(r => r.betrag && /^\d{4}-\d\d-\d\d$/.test(r.datum)) };
}
function mt86(v, r) {
  const s = v.replace(/\n/g, '');
  if (!/\?\d\d/.test(s)) { r.vz = s.trim(); return; }
  const f = {};
  s.split(/\?(?=\d\d)/).slice(1).forEach(x => { const k = x.slice(0, 2); f[k] = (f[k] || '') + x.slice(2); });
  let vz = ''; for (let i = 20; i <= 29; i++) vz += f[i] || ''; for (let i = 60; i <= 63; i++) vz += f[i] || '';
  r.name = ((f['32'] || '') + (f['33'] || '')).trim(); r.iban = (f['31'] || '').trim();
  const parts = vz.split(/(EREF|KREF|MREF|CRED|DEBT|COAM|OAMT|SVWZ|ABWA|ABWE)\+/);
  if (parts.length > 1) {
    const k = {}; for (let i = 1; i < parts.length; i += 2) k[parts[i]] = (parts[i + 1] || '').trim();
    r.vz = k.SVWZ || parts[0].trim() || vz.trim();
    if (k.EREF && k.EREF !== 'NOTPROVIDED') r.e2e = k.EREF;
    if (k.MREF) r.mref = k.MREF;
  } else r.vz = vz.trim();
}
function mt940ToCamt(txt) {
  const chunks = String(txt).split(/\n-\s*(?:\n|$)/).filter(x => /:61:/.test(x));
  const by = {};
  (chunks.length ? chunks : [txt]).forEach(c => { const x = mt940Rows(c); (by[x.kto] = by[x.kto] || []).push(...x.rows); });
  return Object.keys(by).filter(k => by[k].length).map(k => rowsToCamt(k, by[k]));
}

/* Nur neue Buchungen weitergeben: jede Buchung (Ntry) bekommt einen Fingerabdruck */
function newOnly(xml, seen) {
  let neu = 0, total = 0;
  const out = xml.replace(/<((?:[\w-]+:)?)Ntry\b[^>]*>[\s\S]*?<\/\1Ntry>/g, blk => {
    total++;
    const h = crypto.createHash('sha256').update(blk.replace(/\s+/g, ' ')).digest('hex').slice(0, 16);
    if (seen.has(h)) return '';
    seen.add(h); neu++;
    return blk;
  });
  return { xml: out, neu, total };
}
const camtIban = xml => { const m = /<(?:[\w-]+:)?Acct>[\s\S]*?<(?:[\w-]+:)?IBAN>([^<]+)</.exec(xml); return m ? m[1].trim() : ''; };

/* ======================================================================
   FinTS 3.0 (HBCI mit PIN/TAN)
   ====================================================================== */
const fEsc = s => String(s == null ? '' : s).replace(/([?@:+'])/g, '?$1');
function fParse(s) {
  const segs = []; let seg = [], de = [], cur = '', bin = null, i = 0;
  const gd = () => { de.push(bin != null ? { bin } : cur); cur = ''; bin = null; };
  while (i < s.length) {
    const c = s[i];
    if (c === '?' && i + 1 < s.length) { cur += s[i + 1]; i += 2; continue; }
    if (c === '@' && cur === '' && bin == null) {
      const j = s.indexOf('@', i + 1), n = s.slice(i + 1, j);
      if (j > i && /^\d+$/.test(n)) { bin = s.substr(j + 1, +n); i = j + 1 + +n; continue; }
    }
    if (c === ':') { gd(); i++; continue; }
    if (c === '+') { gd(); seg.push(de); de = []; i++; continue; }
    if (c === "'") { gd(); seg.push(de); segs.push(seg); seg = []; de = []; i++; continue; }
    cur += c; i++;
  }
  const out = [];
  for (const sg of segs) {
    if (sg[0] && sg[0][0] === 'HNVSD') { const b = sg[1] && sg[1][0]; if (b && b.bin != null) out.push(...fParse(b.bin)); }
    else out.push(sg);
  }
  return out;
}
const gv = x => x == null ? '' : typeof x === 'object' ? x.bin : x;
const sType = s => s[0][0], sVer = s => +s[0][2];
function fResp(segs) {
  const out = [];
  for (const sg of segs) {
    const t = sType(sg);
    if (t === 'HIRMG' || t === 'HIRMS') for (const de of sg.slice(1)) out.push({ ref: t === 'HIRMS' ? sg[0][3] : '', code: gv(de[0]), text: gv(de[2]), par: de.slice(3).map(gv) });
  }
  return out;
}
function fErr(r) {
  const e = r.resp.filter(x => /^9/.test(x.code));
  if (!e.length) return;
  const err = new Error('Bank: ' + e.map(x => x.text + ' (' + x.code + ')').join('; '));
  err.codes = e.map(x => x.code);
  throw err;
}
const maxVer = (segs, t, lim) => (segs || []).filter(s => sType(s) === t && (!lim || sVer(s) <= lim)).reduce((m, s) => Math.max(m, sVer(s)), 0);
function tanMethods(bpd) {
  let best = null;
  for (const s of bpd || []) if (sType(s) === 'HITANS' && sVer(s) <= 7 && (!best || sVer(s) > sVer(best))) best = s;
  if (!best) return { ver: 0, list: [] };
  const v = sVer(best), size = v >= 7 ? 26 : v === 6 ? 21 : 0, g = (best[4] || []).map(gv).slice(3), list = [];
  if (size) for (let i = 0; i + size <= g.length; i += size) {
    const x = g.slice(i, i + size);
    list.push({ sf: x[0], proc: x[1], name: x[5], descReq: x[18], media: +x[20] || 0, decoupled: v >= 7 && (x[21] !== '' || /decoupled/i.test(x[3])), maxPoll: +x[21] || 60, firstWait: +x[22] || 5, nextWait: +x[23] || 2 });
  }
  return { ver: v, list };
}
function pinsNeed(bpd, t) {
  const s = (bpd || []).find(x => sType(x) === 'HIPINS');
  if (!s) return false;
  const g = (s[4] || []).map(gv);
  for (let i = 5; i + 1 < g.length; i += 2) if (g[i] === t) return g[i + 1] === 'J';
  return false;
}
function photoImg(bin) {
  try {
    const b = Buffer.from(bin, 'latin1'); if (b.length < 6) return null;
    const l1 = b.readUInt16BE(0), mime = b.toString('latin1', 2, 2 + l1);
    if (!/^image\//.test(mime)) return null;
    const l2 = b.readUInt16BE(2 + l1);
    return 'data:' + mime + ';base64,' + b.subarray(4 + l1, 4 + l1 + l2).toString('base64');
  } catch (e) { return null; }
}
const KEEP_BPD = /^HI(TANS|PINS|CAZS|KAZS|SPAS|BPA|KOM|CCSS|CCMS|DSES|DMES|IPZS|IPMS|VPPS)$/, KEEP_UPD = /^HI(UPA|UPD)$/;

class FinTS {
  constructor(c, pin, product) {
    this.c = c; this.pin = pin; this.product = product;
    this.dlg = '0'; this.no = 1; this.sf = c.sf || '999';
    const tm = tanMethods(c.bpd); this.tanVer = tm.ver || 7; this.method = tm.list.find(x => x.sf === this.sf) || {};
  }
  get sys() { return this.c.sysId || '0'; }
  build(inner, tan) {
    const d = new Date(), ds = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()), ts = p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
    const blz = fEsc(this.c.blz), user = fEsc(this.c.user), ref = String(crypto.randomInt(1000000, 9999999)), two = this.sf !== '999';
    let n = 2;
    const body = ['HNSHK:2:4+PIN:1+' + this.sf + '+' + ref + '+1+1+1::' + fEsc(this.sys) + '+1+1:' + ds + ':' + ts + '+1:999:1+6:10:16+280:' + blz + ':' + user + ':S:0:0'];
    for (const s of inner) body.push(s[0] + ':' + (++n) + ':' + s[1] + (s[2] ? '+' + s[2] : ''));
    body.push('HNSHA:' + (++n) + ':2+' + ref + '++' + fEsc(this.pin) + (tan != null ? ':' + fEsc(tan) : ''));
    const signed = body.map(x => x + "'").join('');
    const rest = 'HNVSK:998:3+PIN:' + (two ? 2 : 1) + '+998+1+1::' + fEsc(this.sys) + '+1:' + ds + ':' + ts + '+2:2:13:@8@' + '\0'.repeat(8) + ':5:1+280:' + blz + ':' + user + ':V:0:0+0\'' +
      'HNVSD:999:1+@' + Buffer.byteLength(signed, 'latin1') + '@' + signed + '\'' + 'HNHBS:' + (n + 1) + ':1+' + this.no + '\'';
    const head = len => 'HNHBK:1:3+' + String(len).padStart(12, '0') + '+300+' + fEsc(this.dlg) + '+' + this.no + '\'';
    return head(head(0).length + Buffer.byteLength(rest, 'latin1')) + rest;
  }
  async send(inner, tan) {
    const msg = this.build(inner, tan);
    const r = await httpReq(this.c.url, { body: Buffer.from(msg, 'latin1').toString('base64'), headers: { 'Content-Type': 'text/plain' }, timeout: 120000 });
    if (r.status !== 200) throw new Error('Die Bank antwortet mit HTTP ' + r.status + ' (FinTS-Adresse prüfen).');
    const txt = Buffer.from(r.body.toString('latin1').replace(/\s+/g, ''), 'base64').toString('latin1');
    const segs = fParse(txt);
    if (!segs.length) throw new Error('Die Antwort der Bank war leer oder unlesbar.');
    const hd = segs.find(s => sType(s) === 'HNHBK');
    if (hd && hd[3] && gv(hd[3][0])) this.dlg = gv(hd[3][0]);
    this.no++;
    return { segs, resp: fResp(segs), num: k => String(3 + k), find: t => segs.filter(s => sType(s) === t) };
  }
  async end() {
    if (this.dlg && this.dlg !== '0') { try { await this.send([['HKEND', 1, fEsc(this.dlg)]]); } catch (e) { /* Dialog ist ohnehin zu Ende */ } }
    this.dlg = '0'; this.no = 1;
  }
  tanSeg(proc, o) {
    o = o || {};
    const f = [proc, o.seg || '', '', '', o.ref ? fEsc(o.ref) : '', o.more || '', '', '', '', '', o.medium ? fEsc(o.medium) : ''];
    while (f.length > 1 && f[f.length - 1] === '') f.pop();
    return ['HKTAN', this.tanVer, f.join('+')];
  }
  keep(r) {
    const b = r.segs.filter(s => KEEP_BPD.test(sType(s))), u = r.segs.filter(s => KEEP_UPD.test(sType(s)));
    if (b.some(s => sType(s) === 'HIBPA')) this.c.bpd = b;
    if (u.length) this.c.upd = u;
  }
  async open(tanCb, fresh) {
    this.dlg = '0'; this.no = 1;
    const c = this.c, bpdV = fresh ? '0' : (c.bpd || []).filter(s => sType(s) === 'HIBPA').map(s => gv(s[1][0]))[0] || '0', updV = (c.upd || []).filter(s => sType(s) === 'HIUPA').map(s => gv(s[2] && s[2][0]))[0] || '0';
    const inner = [['HKIDN', 2, '280:' + fEsc(c.blz) + '+' + fEsc(c.kunde || c.user) + '+' + fEsc(this.sys) + '+1'], ['HKVVB', 3, bpdV + '+' + updV + '+0+' + fEsc(this.product) + '+1.0']];
    if (this.sf !== '999') inner.push(this.tanSeg('4', { seg: 'HKIDN', medium: c.medium }));
    const r = await this.send(inner);
    fErr(r); this.keep(r);
    if (this.sf !== '999') await this.handleTan(r, 2, tanCb);
    return r;
  }
  async handleTan(r, k, tanCb) {
    const codes = r.resp.filter(x => x.ref === r.num(k) || !x.ref).map(x => x.code);
    if (!codes.includes('0030') && !codes.includes('3955')) return r;
    const h = r.find('HITAN')[0], ref = h && h[3] ? gv(h[3][0]) : '', ch = h && h[4] ? gv(h[4][0]) : '', hhd = h && h[5] ? h[5][0] : null;
    const decoupled = codes.includes('3955');
    const ans = (await tanCb({ decoupled, challenge: ch, img: hhd && typeof hhd === 'object' ? photoImg(hhd.bin) : null })) || {};
    if (decoupled) {
      const m = this.method;
      await sleep((m.firstWait || 5) * 1000);
      for (let i = 0; i < Math.min(m.maxPoll || 60, 150); i++) {
        const r2 = await this.send([this.tanSeg('S', { ref, more: 'N' })]);
        fErr(r2);
        if (!r2.resp.some(x => x.code === '3956')) { if (ans.done) ans.done(); return r2; }
        if (ans.cancelled && ans.cancelled()) throw new Error('Abgebrochen.');
        await sleep(Math.max(2, m.nextWait || 2) * 1000);
      }
      throw new Error('Die Freigabe in der Banking-App kam nicht rechtzeitig.');
    }
    const r2 = await this.send([this.tanSeg('2', { ref, more: 'N' })], ans.tan);
    fErr(r2);
    return r2;
  }
  async accounts() {
    const list = [], v = maxVer(this.c.bpd, 'HISPAS', 3);
    if (v) {
      const r = await this.send([['HKSPA', v, '']]);
      fErr(r);
      for (const s of r.find('HISPA')) for (const de of s.slice(1)) { const g = de.map(gv); if (g[1]) list.push({ iban: g[1], bic: g[2] || '', konto: g[3] || '', unter: g[4] || '', blz: g[6] || this.c.blz }); }
    }
    if (!list.length) for (const s of this.c.upd || []) {
      if (sType(s) !== 'HIUPD' || !s[2]) continue;
      const a = (s[1] || []).map(gv), iban = gv(s[2][0]), typ = +gv(s[4] && s[4][0]) || 1;
      if (iban && typ <= 19) list.push({ iban, bic: '', konto: a[0] || '', unter: a[1] || '', blz: a[3] || this.c.blz });
    }
    return list;
  }
  kti(a) { return fEsc(a.iban) + (a.bic ? ':' + fEsc(a.bic) : ''); }
  async statements(a, from, tanCb) {
    const bpd = this.c.bpd, caz = maxVer(bpd, 'HICAZS', 1), kaz = maxVer(bpd, 'HIKAZS', 7), out = { camt: [], mt940: '' };
    const two = this.sf !== '999';
    if (caz) {
      const s = bpd.find(x => sType(x) === 'HICAZS');
      let fm = [].concat(...s.slice(1).map(de => de.map(gv))).filter(x => /^urn:iso:std:iso:20022:tech:xsd:camt\.05[23]\.001\.\d\d$/.test(x));
      if (!fm.length) fm = ['urn:iso:std:iso:20022:tech:xsd:camt.052.001.02'];
      let touch = '', guard = 0;
      do {
        const inner = [['HKCAZ', caz, this.kti(a) + '+' + fm.map(fEsc).join(':') + '+N+' + from.replace(/-/g, '') + (touch ? '+++' + fEsc(touch) : '')]];
        if (two && pinsNeed(bpd, 'HKCAZ')) inner.push(this.tanSeg('4', { seg: 'HKCAZ', medium: this.c.medium }));
        let r = await this.send(inner);
        fErr(r);
        if (inner.length > 1) r = await this.handleTan(r, 1, tanCb);
        for (const s2 of r.find('HICAZ')) for (const g of s2[3] || []) { const v = gv(g); if (v && v.indexOf('<') >= 0) out.camt.push(Buffer.from(v, 'latin1').toString('utf8')); }
        const t = r.resp.find(x => x.code === '3040'); touch = t && t.par[0] || '';
      } while (touch && ++guard < 40);
      return out;
    }
    if (kaz) {
      const acct = kaz >= 7 ? this.kti(a) : fEsc(a.konto) + ':' + fEsc(a.unter) + ':280:' + fEsc(a.blz);
      let touch = '', guard = 0;
      do {
        const inner = [['HKKAZ', kaz, acct + '+N+' + from.replace(/-/g, '') + (touch ? '+++' + fEsc(touch) : '')]];
        if (two && pinsNeed(bpd, 'HKKAZ')) inner.push(this.tanSeg('4', { seg: 'HKKAZ', medium: this.c.medium }));
        let r = await this.send(inner);
        fErr(r);
        if (inner.length > 1) r = await this.handleTan(r, 1, tanCb);
        for (const s2 of r.find('HIKAZ')) out.mt940 += gv(s2[1] && s2[1][0]) + '\n';
        const t = r.resp.find(x => x.code === '3040'); touch = t && t.par[0] || '';
      } while (touch && ++guard < 40);
      return out;
    }
    throw new Error('Die Bank bietet über FinTS keinen Umsatzabruf an.');
  }
}

/* Erstkontakt: Kundensystem-ID holen und die TAN-Verfahren der Bank lesen */
async function fintsSync(c, pin, product) {
  const f = new FinTS(Object.assign({}, c, { sysId: '0', sf: '999', bpd: [], upd: [] }), pin, product);
  try {
    const r = await f.send([['HKIDN', 2, '280:' + fEsc(c.blz) + '+' + fEsc(c.kunde || c.user) + '+0+1'], ['HKVVB', 3, '0+0+0+' + fEsc(product) + '+1.0'], ['HKSYN', 3, '0']]);
    fErr(r); f.keep(r);
    const sys = r.find('HISYN')[0], allowed = (r.resp.find(x => x.code === '3920') || { par: [] }).par.filter(Boolean);
    const methods = tanMethods(f.c.bpd).list.filter(m => m.sf !== '999' && (!allowed.length || allowed.includes(m.sf)));
    return { sysId: sys ? gv(sys[1][0]) : '', bpd: f.c.bpd, upd: f.c.upd, methods };
  } finally { await f.end(); }
}
async function fintsFetch(c, pin, product, from, tanCb) {
  const f = new FinTS(c, pin, product), res = [];
  try {
    await f.open(tanCb);
    let accs = await f.accounts();
    const want = String(c.ibans || '').toUpperCase().replace(/\s/g, '').split(/[,;]/).filter(Boolean);
    if (want.length) accs = accs.filter(a => want.includes(a.iban.toUpperCase()));
    if (!accs.length) throw new Error('Die Bank hat keine Konten gemeldet.');
    for (const a of accs) {
      const s = await f.statements(a, from, tanCb);
      for (const x of s.camt) res.push({ iban: a.iban, xml: x });
      if (s.mt940.trim()) for (const x of mt940ToCamt(s.mt940)) res.push({ iban: a.iban, xml: x });
    }
    return res;
  } finally { await f.end(); }
}

/* ======================================================================
   EBICS 3.0 (H005) und 2.5 (H004)
   ====================================================================== */
const DS = 'http://www.w3.org/2000/09/xmldsig#', C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const EV = {
  H005: { ns: 'urn:org:ebics:H005', s: 'http://www.ebics.org/S002' },
  H004: { ns: 'urn:org:ebics:H004', s: 'http://www.ebics.org/S001' }
};
const X = (n, a, ...k) => ({ n, a: a || {}, k: [].concat(...k).filter(v => v != null && v !== false && v !== '') });
const xt = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
const xa = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
const isNs = k => k === 'xmlns' || k.startsWith('xmlns:');
/* Kanonische Form (C14N 1.0, inklusive): so wird das Dokument auch geschrieben, damit Signatur und Bank dasselbe sehen */
function xs(el, nsd) {
  if (typeof el === 'string' || typeof el === 'number') return xt(el);
  const ns = Object.assign({}, nsd || {});
  for (const k of Object.keys(el.a)) if (isNs(k)) ns[k] = el.a[k];
  const nk = Object.keys(ns).sort((p, q) => p === 'xmlns' ? -1 : q === 'xmlns' ? 1 : p < q ? -1 : 1);
  const ak = Object.keys(el.a).filter(k => !isNs(k) && el.a[k] != null).sort();
  return '<' + el.n + nk.map(k => ' ' + k + '="' + xa(ns[k]) + '"').join('') + ak.map(k => ' ' + k + '="' + xa(el.a[k]) + '"').join('') + '>' + el.k.map(c => xs(c)).join('') + '</' + el.n + '>';
}
const tagRe = n => new RegExp('<(?:[\\w-]+:)?' + n + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?' + n + '>', 'g');
const tagv = (x, n) => { const m = tagRe(n).exec(x || ''); return m ? m[1].trim() : ''; };
const tagAll = (x, n) => [...String(x || '').matchAll(tagRe(n))].map(m => m[1].trim());

/* ---- RSA, AES, ZIP ---- */
const b64u2hex = s => Buffer.from(s, 'base64url').toString('hex');
function modPow(b, e, m) { let r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; e >>= 1n; b = b * b % m; } return r; }
function rsaDecrypt(priv, buf) {
  try { return crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_PADDING }, buf); }
  catch (e) {
    /* Manche Node-Versionen sperren PKCS#1 v1.5 beim Entschlüsseln; EBICS verlangt es. Dann von Hand rechnen. */
    const j = priv.export({ format: 'jwk' }), n = BigInt('0x' + b64u2hex(j.n)), d = BigInt('0x' + b64u2hex(j.d)), k = Buffer.from(j.n, 'base64url').length;
    const em = Buffer.from(modPow(BigInt('0x' + buf.toString('hex')), d, n).toString(16).padStart(k * 2, '0'), 'hex');
    if (em[0] !== 0 || em[1] !== 2) throw new Error('Der Transaktionsschlüssel ließ sich nicht entschlüsseln (falscher Schlüssel?).');
    return em.subarray(em.indexOf(0, 2) + 1);
  }
}
function aesDec(key, data) {
  const d = crypto.createDecipheriv('aes-128-cbc', key, Buffer.alloc(16));
  d.setAutoPadding(false);
  const out = Buffer.concat([d.update(data), d.final()]), p = out[out.length - 1];
  return p > 0 && p <= 16 ? out.subarray(0, out.length - p) : out;
}
function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Die ZIP-Datei der Bank ist unvollständig.');
  const cnt = buf.readUInt16LE(e + 10), out = [];
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < cnt; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const meth = buf.readUInt16LE(p + 10), csz = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl), ds = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(ds, ds + csz);
    if (!name.endsWith('/')) out.push({ name, data: meth === 8 ? zlib.inflateRawSync(raw) : raw });
    p += 46 + nl + xl + cl;
  }
  return out;
}

/* ---- Selbst ausgestellte Zertifikate (EBICS 3.0 verlangt die Schlüssel als X.509-Zertifikat) ---- */
const dLen = n => n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]);
const der = (tag, ...p) => { const b = Buffer.concat(p); return Buffer.concat([Buffer.from([tag]), dLen(b.length), b]); };
const dSeq = (...p) => der(0x30, ...p), dSet = (...p) => der(0x31, ...p);
function dOid(s) {
  const a = s.split('.').map(Number), o = [40 * a[0] + a[1]];
  for (const v of a.slice(2)) { const t = [v & 127]; let x = v >>> 7; while (x) { t.unshift((x & 127) | 128); x >>>= 7; } o.push(...t); }
  return der(6, Buffer.from(o));
}
const dInt = b => der(2, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const dUtf = s => der(0x0c, Buffer.from(String(s), 'utf8'));
const dTime = d => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
function selfCert(priv, cn, org, usage) {
  const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' });
  const serial = crypto.randomBytes(8); serial[0] &= 0x7f; if (!serial[0]) serial[0] = 1;
  const name = dSeq(dSet(dSeq(dOid('2.5.4.6'), der(0x13, Buffer.from('DE')))), dSet(dSeq(dOid('2.5.4.10'), dUtf(org))), dSet(dSeq(dOid('2.5.4.3'), dUtf(cn))));
  const alg = dSeq(dOid('1.2.840.113549.1.1.11'), der(5));
  const nb = new Date(Date.now() - 86400e3), na = new Date(Date.now() + 5 * 365 * 86400e3);
  let unused = 0; while (unused < 7 && !(usage & (1 << unused))) unused++;
  const ku = dSeq(dOid('2.5.29.15'), der(1, Buffer.from([0xff])), der(4, der(3, Buffer.from([unused, usage]))));
  const tbs = dSeq(der(0xa0, dInt(Buffer.from([2]))), dInt(serial), alg, name, dSeq(dTime(nb), dTime(na)), name, pub, der(0xa3, dSeq(ku)));
  const sig = crypto.sign('sha256', tbs, priv);
  const cert = dSeq(tbs, alg, der(3, Buffer.from([0]), sig));
  const x = new crypto.X509Certificate(cert);
  if (!x.verify(crypto.createPublicKey(priv))) throw new Error('Zertifikat ließ sich nicht prüfen.');
  return { der: cert.toString('base64'), issuer: 'CN=' + cn + ',O=' + org + ',C=DE', serial: BigInt('0x' + serial.toString('hex')).toString() };
}
const KU = { A: 0x40, X: 0x80, E: 0x20 }; /* nonRepudiation, digitalSignature, keyEncipherment */
const KV = { A: 'A006', X: 'X002', E: 'E002' };

function ebKeys(c, s) {
  let ch = false;
  for (const t of ['A', 'X', 'E']) {
    if (!s[t]) {
      const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 0x10001 });
      s[t] = privateKey.export({ type: 'pkcs8', format: 'pem' }); ch = true;
    }
    if (!s[t + 'c']) { s[t + 'c'] = selfCert(crypto.createPrivateKey(s[t]), (c.userName || c.user) + ' ' + KV[t], c.firma || c.partner, KU[t]); ch = true; }
  }
  return ch;
}
const priv = (s, t) => crypto.createPrivateKey(s[t]);
function keyHashH004(pubKey) {
  const j = pubKey.export({ format: 'jwk' });
  return crypto.createHash('sha256').update(b64u2hex(j.e).replace(/^0+/, '') + ' ' + b64u2hex(j.n).replace(/^0+/, '')).digest();
}
/* Prüfsumme für den Initialisierungsbrief und die BankPubKeyDigests */
function keyHash(c, s, t) {
  if (c.ver === 'H005') return crypto.createHash('sha256').update(Buffer.from(s[t + 'c'].der, 'base64')).digest();
  return keyHashH004(crypto.createPublicKey(priv(s, t)));
}
function keyInfo(c, s, t) {
  if (c.ver === 'H005') {
    const ce = s[t + 'c'];
    return X('ds:X509Data', {}, X('ds:X509IssuerSerial', {}, X('ds:X509IssuerName', {}, ce.issuer), X('ds:X509SerialNumber', {}, ce.serial)), X('ds:X509Certificate', {}, ce.der));
  }
  const j = crypto.createPublicKey(priv(s, t)).export({ format: 'jwk' });
  return X('PubKeyValue', {}, X('ds:RSAKeyValue', {}, X('ds:Modulus', {}, Buffer.from(j.n, 'base64url').toString('base64')), X('ds:Exponent', {}, Buffer.from(j.e, 'base64url').toString('base64'))), X('TimeStamp', {}, new Date().toISOString().replace(/\.\d+Z$/, 'Z')));
}
function od(c, type, attr, params) {
  return c.ver === 'H005' ? X('OrderDetails', {}, X('AdminOrderType', {}, type), params) : X('OrderDetails', {}, X('OrderType', {}, type), X('OrderAttribute', {}, attr), params);
}
function stat(c, o) {
  return X('static', {}, X('HostID', {}, c.host),
    o.nonce ? [X('Nonce', {}, crypto.randomBytes(16).toString('hex').toUpperCase()), X('Timestamp', {}, new Date().toISOString())] : null,
    X('PartnerID', {}, c.partner), X('UserID', {}, c.user), X('Product', { Language: 'de' }, PRODUCT), o.od,
    o.digests ? X('BankPubKeyDigests', {}, X('Authentication', { Version: 'X002', Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }, c.bankXd), X('Encryption', { Version: 'E002', Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }, c.bankEd)) : null,
    X('SecurityMedium', {}, '0000'), o.nseg ? X('NumSegments', {}, String(o.nseg)) : null);
}
const rootA = (c, n) => ({ xmlns: EV[c.ver].ns, 'xmlns:ds': DS, Version: c.ver, Revision: '1' });
/* Authentifikationssignatur X002: SHA-256 über alle Elemente mit authenticate="true", RSA PKCS#1 v1.5 */
function ebSign(c, s, root) {
  const nsd = { xmlns: EV[c.ver].ns, 'xmlns:ds': DS }, parts = [];
  (function walk(e) { if (typeof e !== 'object') return; if (e.a.authenticate === 'true') { parts.push(xs(e, nsd)); return; } e.k.forEach(walk); })(root);
  const dig = crypto.createHash('sha256').update(parts.join(''), 'utf8').digest('base64');
  const si = X('ds:SignedInfo', {}, X('ds:CanonicalizationMethod', { Algorithm: C14N }), X('ds:SignatureMethod', { Algorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256' }),
    X('ds:Reference', { URI: "#xpointer(//*[@authenticate='true'])" }, X('ds:Transforms', {}, X('ds:Transform', { Algorithm: C14N })), X('ds:DigestMethod', { Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }), X('ds:DigestValue', {}, dig)));
  const sig = crypto.sign('sha256', Buffer.from(xs(si, nsd), 'utf8'), priv(s, 'X')).toString('base64');
  root.k.splice(1, 0, X('AuthSignature', {}, si, X('ds:SignatureValue', {}, sig)));
  return '<?xml version="1.0" encoding="UTF-8"?>' + xs(root);
}
const EB_TXT = {
  '011000': 'Abruf bestätigt', '061001': 'Die Bank hat die Signatur nicht angenommen (Schlüssel freigeschaltet?)', '061002': 'Nachricht von der Bank abgelehnt',
  '091002': 'Teilnehmer unbekannt oder noch nicht freigeschaltet – ist der Initialisierungsbrief bei der Bank angekommen und bearbeitet?',
  '091003': 'Teilnehmer noch nicht freigeschaltet', '091004': 'Teilnehmerstatus erlaubt das nicht', '091005': 'Auftragsart nicht erlaubt – bitte die Abrufart bei der Bank erfragen',
  '091006': 'Auftragsart wird nicht unterstützt', '091008': 'Die Bankschlüssel haben sich geändert – bitte „Bankschlüssel holen“ erneut ausführen', '091010': 'Fehler in den Auftragsdaten',
  '091011': 'Schlüssel mit diesem Verfahren nicht unterstützt', '091116': 'Die Abrufart (BTF-Parameter) kennt die Bank nicht', '091117': 'Die Schlüssel wurden schon übermittelt'
};
function ebCheck(x, ok) {
  const codes = tagAll(x, 'ReturnCode');
  if (!codes.length) throw new Error('Unerwartete Antwort der Bank (keine EBICS-Antwort).');
  const bad = codes.find(c => c !== '000000' && !(ok || []).includes(c));
  if (bad) { const e = new Error('EBICS ' + bad + ': ' + (EB_TXT[bad] || tagv(x, 'ReportText') || 'Fehler')); e.code = bad; throw e; }
  return codes;
}
async function ebPost(c, xml) {
  const r = await httpReq(c.url, { body: xml, headers: { 'Content-Type': 'text/xml; charset=UTF-8' }, timeout: 180000 });
  if (r.status !== 200) throw new Error('Die Bank antwortet mit HTTP ' + r.status + ' (EBICS-Adresse prüfen).');
  return r.body.toString('utf8');
}
async function ebUnsecured(c, s, type, orderXml) {
  const root = X('ebicsUnsecuredRequest', rootA(c),
    X('header', { authenticate: 'true' }, X('static', {}, X('HostID', {}, c.host), X('PartnerID', {}, c.partner), X('UserID', {}, c.user), X('Product', { Language: 'de' }, PRODUCT), od(c, type, 'DZNNN'), X('SecurityMedium', {}, '0000')), X('mutable', {})),
    X('body', {}, X('DataTransfer', {}, X('OrderData', {}, zlib.deflateSync(Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + orderXml, 'utf8')).toString('base64')))));
  const x = await ebPost(c, '<?xml version="1.0" encoding="UTF-8"?>' + xs(root));
  ebCheck(x, ['091117']);
}
async function ebINI(c, s) {
  const v = EV[c.ver];
  await ebUnsecured(c, s, 'INI', xs(X('SignaturePubKeyOrderData', { xmlns: v.s, 'xmlns:ds': DS }, X('SignaturePubKeyInfo', {}, keyInfo(c, s, 'A'), X('SignatureVersion', {}, 'A006')), X('PartnerID', {}, c.partner), X('UserID', {}, c.user))));
}
async function ebHIA(c, s) {
  const v = EV[c.ver];
  await ebUnsecured(c, s, 'HIA', xs(X('HIARequestOrderData', { xmlns: v.ns, 'xmlns:ds': DS },
    X('AuthenticationPubKeyInfo', {}, keyInfo(c, s, 'X'), X('AuthenticationVersion', {}, 'X002')),
    X('EncryptionPubKeyInfo', {}, keyInfo(c, s, 'E'), X('EncryptionVersion', {}, 'E002')),
    X('PartnerID', {}, c.partner), X('UserID', {}, c.user))));
}
function ebOpen(x, s) {
  const tk = tagv(x, 'TransactionKey'), data = tagAll(x, 'OrderData').join('');
  if (!tk || !data) throw new Error('Die Antwort der Bank enthält keine Daten.');
  return zlib.inflateSync(aesDec(rsaDecrypt(priv(s, 'E'), Buffer.from(tk, 'base64')), Buffer.from(data, 'base64')));
}
/* Öffentliche Schlüssel der Bank holen (HPB) */
async function ebHPB(c, s) {
  const root = X('ebicsNoPubKeyDigestsRequest', rootA(c), X('header', { authenticate: 'true' }, stat(c, { nonce: 1, od: od(c, 'HPB', 'DZHNN') }), X('mutable', {})), X('body', {}));
  const x = await ebPost(c, ebSign(c, s, root));
  ebCheck(x);
  const d = ebOpen(x, s).toString('utf8'), out = {};
  for (const [t, sec] of [['X', 'AuthenticationPubKeyInfo'], ['E', 'EncryptionPubKeyInfo']]) {
    const part = tagv(d, sec), cert = tagv(part, 'X509Certificate').replace(/\s+/g, '');
    let key, hash;
    if (cert) {
      const raw = Buffer.from(cert, 'base64');
      key = new crypto.X509Certificate(raw).publicKey; hash = crypto.createHash('sha256').update(raw).digest();
    } else {
      if (c.ver === 'H005') throw new Error('Die Bank hat keine Zertifikate geliefert. Bitte EBICS-Version 2.5 (H004) einstellen.');
      const n = Buffer.from(tagv(part, 'Modulus').replace(/\s+/g, ''), 'base64'), e = Buffer.from(tagv(part, 'Exponent').replace(/\s+/g, ''), 'base64');
      key = crypto.createPublicKey({ key: { kty: 'RSA', n: n.toString('base64url'), e: e.toString('base64url') }, format: 'jwk' });
      hash = keyHashH004(key);
    }
    out[t] = { pem: key.export({ type: 'spki', format: 'pem' }), digest: hash.toString('base64'), hex: hash.toString('hex').toUpperCase() };
  }
  return out;
}
/* Kontoauszüge abholen: H005 BTD (camt.053 im ZIP), H004 C53 */
async function ebDownload(c, s, range) {
  const dr = range ? X('DateRange', {}, X('Start', {}, range[0]), X('End', {}, range[1])) : null;
  const params = c.ver === 'H005'
    ? X('BTDOrderParams', {}, X('Service', {}, X('ServiceName', {}, c.btfService || 'EOP'), X('Scope', {}, c.btfScope || 'DE'), X('Container', { containerType: 'ZIP' }), X('MsgName', { version: c.btfVersion || '08' }, c.btfMsg || 'camt.053')), dr)
    : X('StandardOrderParams', {}, dr);
  const init = X('ebicsRequest', rootA(c), X('header', { authenticate: 'true' }, stat(c, { nonce: 1, digests: 1, od: od(c, c.ver === 'H005' ? 'BTD' : (c.orderType || 'C53'), 'DZHNN', params) }), X('mutable', {}, X('TransactionPhase', {}, 'Initialisation'))), X('body', {}));
  let x = await ebPost(c, ebSign(c, s, init));
  const codes = ebCheck(x, ['090005']);
  if (codes.includes('090005')) return [];
  const tid = tagv(x, 'TransactionID'), nseg = +tagv(x, 'NumSegments') || 1, tk = tagv(x, 'TransactionKey'), parts = [tagAll(x, 'OrderData').join('')];
  for (let i = 2; i <= nseg; i++) {
    const tr = X('ebicsRequest', rootA(c), X('header', { authenticate: 'true' }, X('static', {}, X('HostID', {}, c.host), X('TransactionID', {}, tid)), X('mutable', {}, X('TransactionPhase', {}, 'Transfer'), X('SegmentNumber', { lastSegment: i === nseg ? 'true' : 'false' }, String(i)))), X('body', {}));
    x = await ebPost(c, ebSign(c, s, tr));
    ebCheck(x);
    parts.push(tagAll(x, 'OrderData').join(''));
  }
  const plain = zlib.inflateSync(aesDec(rsaDecrypt(priv(s, 'E'), Buffer.from(tk, 'base64')), Buffer.concat(parts.map(p => Buffer.from(p, 'base64')))));
  const rc = X('ebicsRequest', rootA(c), X('header', { authenticate: 'true' }, X('static', {}, X('HostID', {}, c.host), X('TransactionID', {}, tid)), X('mutable', {}, X('TransactionPhase', {}, 'Receipt'))), X('body', {}, X('TransferReceipt', { authenticate: 'true' }, X('ReceiptCode', {}, '0'))));
  x = await ebPost(c, ebSign(c, s, rc));
  ebCheck(x, ['011000']);
  return plain[0] === 0x50 && plain[1] === 0x4b ? unzip(plain) : [{ name: 'kontoauszug.xml', data: plain }];
}
const grp = h => h.replace(/(..)/g, '$1 ').trim().replace(/((?:.. ){16})/g, '$1\n');
function ebLetter(c, s, firma) {
  const d = new Date().toLocaleDateString('de-DE'), tm = new Date().toLocaleTimeString('de-DE').slice(0, 5);
  const head = (t, ver) => '<h2>' + t + '</h2><table><tr><td>Datum / Uhrzeit</td><td>' + d + ' ' + tm + '</td></tr><tr><td>Empfänger (Host-ID)</td><td>' + xe(c.host) + '</td></tr><tr><td>Teilnehmer-ID (User-ID)</td><td>' + xe(c.user) + '</td></tr><tr><td>Kunden-ID (Partner-ID)</td><td>' + xe(c.partner) + '</td></tr><tr><td>Version</td><td>' + ver + ' (' + (c.ver === 'H005' ? 'EBICS 3.0' : 'EBICS 2.5') + ')</td></tr></table>';
  const key = t => {
    const hx = keyHash(c, s, t).toString('hex').toUpperCase();
    if (c.ver === 'H005') return '<p>Hashwert des Zertifikats (SHA-256):</p><pre>' + grp(hx) + '</pre>';
    const j = crypto.createPublicKey(priv(s, t)).export({ format: 'jwk' });
    return '<p>Exponent:</p><pre>' + grp(b64u2hex(j.e).toUpperCase()) + '</pre><p>Modulus (' + Buffer.from(j.n, 'base64url').length * 8 + ' Bit):</p><pre>' + grp(b64u2hex(j.n).toUpperCase()) + '</pre><p>Hashwert (SHA-256):</p><pre>' + grp(hx) + '</pre>';
  };
  const sign = '<p style="margin-top:48px">_______________________________<br>Ort, Datum &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Unterschrift ' + xe(c.userName || '') + '</p>';
  return '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>EBICS-Initialisierungsbrief</title><style>body{font:13px/1.45 system-ui,sans-serif;max-width:720px;margin:24px auto;color:#111}h1{font-size:18px}h2{font-size:16px;margin-top:0}table{border-collapse:collapse;margin:10px 0}td{padding:3px 12px 3px 0}pre{font:12px/1.5 ui-monospace,Consolas,monospace;background:#f4f4f4;padding:8px}.pg{page-break-after:always;margin-bottom:40px}@media print{.np{display:none}}</style></head><body>' +
    '<p class="np"><button onclick="print()">Drucken</button> Beide Seiten ausdrucken, unterschreiben und an die Bank schicken (Post oder wie mit der Bank vereinbart).</p>' +
    '<div class="pg"><h1>EBICS-Initialisierungsbrief INI</h1><p>' + xe(firma || c.firma || '') + '</p>' + head('Öffentlicher bankfachlicher Schlüssel', 'A006') + key('A') + sign + '</div>' +
    '<div><h1>EBICS-Initialisierungsbrief HIA</h1><p>' + xe(firma || c.firma || '') + '</p>' + head('Öffentlicher Authentifikationsschlüssel', 'X002') + key('X') + head('Öffentlicher Verschlüsselungsschlüssel', 'E002') + key('E') + sign + '</div></body></html>';
}

/* ======================================================================
   finAPI (Kontoinformationsdienst, Vertrag mit finAPI nötig)
   ====================================================================== */
const faBase = c => c.env === 'live' ? ['https://live.finapi.io', 'https://webform-live.finapi.io'] : ['https://sandbox.finapi.io', 'https://webform-sandbox.finapi.io'];
async function faToken(c, s, user) {
  const f = new URLSearchParams({ grant_type: user ? 'password' : 'client_credentials', client_id: s.clientId || '', client_secret: s.clientSecret || '' });
  if (user) { f.set('username', s.faUser); f.set('password', s.faPw); }
  const r = await httpReq(faBase(c)[0] + '/oauth/token', { body: f.toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const j = JSON.parse(r.body.toString('utf8') || '{}');
  if (r.status >= 300 || !j.access_token) throw new Error('finAPI-Anmeldung fehlgeschlagen' + (j.error_description ? ': ' + j.error_description : ' (Client-ID und Secret prüfen)') + '.');
  return j.access_token;
}
async function faApi(url, tok, method, body) {
  const r = await httpReq(url, { method: method || 'GET', body: body ? JSON.stringify(body) : null, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', 'X-Request-Id': crypto.randomUUID() } });
  let j = {}; try { j = JSON.parse(r.body.toString('utf8') || '{}'); } catch (e) { /* leer */ }
  if (r.status >= 300) { const e = new Error('finAPI: ' + ((j.errors && j.errors[0] && j.errors[0].message) || ('HTTP ' + r.status))); e.status = r.status; throw e; }
  return j;
}
async function faUser(c, s) {
  if (s.faUser) return false;
  const tok = await faToken(c, s), id = 'hv' + crypto.randomBytes(10).toString('hex'), pw = crypto.randomBytes(18).toString('hex');
  await faApi(faBase(c)[0] + '/api/v1/users', tok, 'POST', { id, password: pw, isAutoUpdateEnabled: true });
  s.faUser = id; s.faPw = pw;
  return true;
}
async function faForm(c, s, kind) {
  await faUser(c, s);
  const tok = await faToken(c, s, true), b = { accountTypes: ['CHECKING', 'SAVINGS'] };
  if (c.redirect) b.redirectUrl = c.redirect;
  if (kind === 'update') b.bankConnectionId = c.bcId;
  const j = await faApi(faBase(c)[1] + '/api/webForms/' + (kind === 'update' ? 'bankConnectionUpdate' : 'bankConnectionImport'), tok, 'POST', b);
  return { id: j.id, url: j.url };
}
async function faFormStatus(c, s, id) {
  const tok = await faToken(c, s, true);
  return faApi(faBase(c)[1] + '/api/webForms/' + encodeURIComponent(id), tok);
}
async function faFetch(c, s, from) {
  const tok = await faToken(c, s, true), [A, W] = faBase(c);
  /* Aktualisierung bei der Bank anstoßen (falls im finAPI-Vertrag enthalten); sonst gelten die automatischen Aktualisierungen */
  try {
    const t = await faApi(W + '/api/tasks/backgroundUpdate', tok, 'POST', { bankConnectionId: c.bcId });
    for (let i = 0; i < 45 && t.id; i++) {
      await sleep(2000);
      const st = await faApi(W + '/api/tasks/' + encodeURIComponent(t.id), tok);
      if (st.status === 'WEB_FORM_REQUIRED') { const e = new Error('Die Bank verlangt eine erneute Freigabe.'); e.need = 'erneuern'; throw e; }
      if (st.status === 'COMPLETED' || st.status === 'COMPLETED_WITH_ERROR') break;
    }
  } catch (e) { if (e.need) throw e; }
  const acc = await faApi(A + '/api/v1/accounts?bankConnectionIds=' + encodeURIComponent(c.bcId), tok), ib = {};
  for (const a of acc.accounts || []) ib[a.id] = a.iban || a.accountNumber || String(a.id);
  const ids = Object.keys(ib);
  if (!ids.length) return [];
  const by = {};
  for (let page = 1; page <= 40; page++) {
    const q = new URLSearchParams({ view: 'bankView', accountIds: ids.join(','), minBankBookingDate: from, page: String(page), perPage: '500', order: 'bankBookingDate,asc' });
    const j = await faApi(A + '/api/v1/transactions?' + q.toString(), tok);
    for (const t of j.transactions || []) {
      if (t.parentId) continue;
      const k = ib[t.accountId] || '';
      (by[k] = by[k] || []).push({ datum: String(t.bankBookingDate || t.valueDate || '').slice(0, 10), valuta: String(t.valueDate || '').slice(0, 10), betrag: +t.amount || 0, name: t.counterpartName || '', iban: t.counterpartIban || '', vz: t.purpose || '', e2e: t.endToEndReference || '', mref: t.counterpartMandateReference || '', ref: 'FA' + t.id });
    }
    if (!j.paging || page >= (j.paging.pageCount || 1)) break;
  }
  return Object.keys(by).map(k => ({ iban: k, xml: rowsToCamt(k, by[k].filter(r => r.betrag && r.datum)) }));
}

/* ======================================================================
   Zahlungen: SEPA-Überweisung, Echtzeitüberweisung und SEPA-Lastschrift
   Die App erzeugt die SEPA-Datei (pain.001 / pain.008); der Server reicht sie über den gewählten Zugang ein.
   FinTS und finAPI: Freigabe immer mit TAN oder in der Banking-App. EBICS: Unterschrift mit dem eigenen Schlüssel,
   wahlweise zusätzlich Freigabe in der VEU der Bank.
   ====================================================================== */
const PAIN = 'urn:iso:std:iso:20022:tech:xsd:';
function painInfo(xml) {
  xml = String(xml || '').replace(/^﻿/, '').replace(/[\r\n\x1a]/g, '');
  const m = /urn:iso:std:iso:20022:tech:xsd:(pain\.00[18])\.001\.(\d\d)/.exec(xml);
  if (!m) throw new Error('Das ist keine SEPA-Zahlungsdatei (pain.001 oder pain.008).');
  const sdd = m[1] === 'pain.008', blocks = tagAll(xml, 'PmtInf');
  if (blocks.length !== 1) throw new Error('Die Datei muss genau einen Zahlungsblock (ein Konto, ein Datum) enthalten.');
  const pmt = blocks[0], acct = sdd ? 'CdtrAcct' : 'DbtrAcct', other = sdd ? 'Dbtr' : 'Cdtr';
  const own = tagv(tagv(pmt, acct), 'IBAN').replace(/\s/g, '').toUpperCase();
  const tx = tagAll(pmt, sdd ? 'DrctDbtTxInf' : 'CdtTrfTxInf').map(t => ({
    e2e: tagv(t, 'EndToEndId'), betrag: Math.round(parseFloat(tagv(t, 'InstdAmt')) * 100) / 100, name: tagv(tagv(t, other), 'Nm'),
    iban: tagv(tagv(t, other + 'Acct'), 'IBAN').replace(/\s/g, '').toUpperCase(), vz: tagv(t, 'Ustrd'), mref: tagv(t, 'MndtId'), mdat: tagv(t, 'DtOfSgntr')
  }));
  const n = +tagv(xml, 'NbOfTxs'), sum = Math.round(parseFloat(tagv(xml, 'CtrlSum')) * 100) / 100, tot = Math.round(tx.reduce((a, t) => a + t.betrag, 0) * 100) / 100;
  if (!own) throw new Error('In der Datei fehlt das eigene Konto.');
  if (!tx.length || n !== tx.length) throw new Error('Die Anzahl der Zahlungen in der Datei stimmt nicht.');
  if (tx.some(t => !(t.betrag > 0) || !t.iban || !t.name)) throw new Error('Eine Zahlung in der Datei ist unvollständig (Betrag, Name oder IBAN).');
  if (Math.abs(sum - tot) > 0.004) throw new Error('Die Kontrollsumme der Datei stimmt nicht.');
  const date = tagv(tagv(pmt, 'ReqdExctnDt'), 'Dt') || tagv(pmt, 'ReqdExctnDt') || tagv(pmt, 'ReqdColltnDt');
  const inst = /<(?:[\w-]+:)?LclInstrm>\s*<(?:[\w-]+:)?Cd>INST</.test(pmt);
  const glid = sdd ? tagv(tagv(tagv(pmt, 'CdtrSchmeId'), 'Othr'), 'Id') : '';
  return { xml, sdd, inst, ver: m[2], msg: m[1], desc: PAIN + m[1] + '.001.' + m[2], own, n, sum, date, tx, glid };
}
const euro = v => v.toFixed(2).replace('.', ',');
const VOP_TXT = { RCVC: 'Name stimmt', RVMC: 'Name stimmt nur ungefähr', RVNM: 'Name stimmt nicht', RVNA: 'Prüfung nicht möglich', PDNG: 'Prüfung läuft noch' };
/* Ergebnis der Empfängerüberprüfung (Verification of Payee) aus HIVPP lesen */
function vopResult(h, p) {
  const vals = [].concat(...h.slice(1).map(de => de.map(gv))), rep = vals.find(v => typeof v === 'string' && /<(?:[\w-]+:)?Document/.test(v)) || '';
  const items = [];
  for (const b of tagAll(rep, 'TxInfAndSts')) {
    const e2e = tagv(b, 'OrgnlEndToEndId'), code = (/\b(RCVC|RVMC|RVNM|RVNA|PDNG)\b/.exec(b) || [])[1] || '', t = p.tx.find(x => x.e2e === e2e) || {};
    items.push({ name: t.name || '', iban: t.iban || '', betrag: t.betrag || 0, code, text: VOP_TXT[code] || code, besser: tagv(tagv(b, 'Cdtr'), 'Nm') || '' });
  }
  if (!items.length) {
    const code = vals.find(v => VOP_TXT[v]) || '';
    const other = vals.filter(v => typeof v === 'string' && v && !VOP_TXT[v] && !/^\d+$/.test(v) && v.length < 141 && !/^[A-Z]{2}\d\d[A-Z0-9]{8,}$/.test(v));
    if (code) items.push({ name: p.tx.length === 1 ? p.tx[0].name : '', iban: p.tx.length === 1 ? p.tx[0].iban : '', betrag: p.tx.length === 1 ? p.tx[0].betrag : p.sum, code, text: VOP_TXT[code], besser: code === 'RVMC' ? (other.find(v => v !== (p.tx[0] || {}).name) || '') : '' });
  }
  const bin = de => de && de[0] && typeof de[0] === 'object' ? de[0].bin : (de && gv(de[0])) || '';
  return { vopId: bin(h[1]), pollId: bin(h[3]), wait: +gv(h[8] && h[8][0]) || 0, notice: gv(h[7] && h[7][0]) || '', items };
}
async function fintsPay(c, pin, product, p, tanCb, ask) {
  const f = new FinTS(c, pin, product);
  try {
    await f.open(tanCb, true);
    const bpd = f.c.bpd, a = (await f.accounts()).find(x => x.iban.toUpperCase() === p.own);
    if (!a) throw new Error('Das Konto ' + p.own + ' gehört nicht zu diesem Bankzugang.');
    const sup = [].concat(...(bpd || []).filter(s => sType(s) === 'HISPAS').map(s => [].concat(...s.slice(1).map(de => de.map(gv))))).filter(x => typeof x === 'string' && x.indexOf(PAIN + 'pain.') === 0);
    if (sup.length && !sup.includes(p.desc)) throw new Error('Die Bank nimmt über FinTS das Format ' + p.desc.slice(PAIN.length) + ' nicht an (angeboten: ' + sup.map(x => x.slice(PAIN.length)).join(', ') + ').');
    const multi = p.n > 1, t = p.sdd ? (multi ? 'HKDME' : 'HKDSE') : p.inst ? (multi ? 'HKIPM' : 'HKIPZ') : (multi ? 'HKCCM' : 'HKCCS');
    const v = maxVer(bpd, 'HI' + t.slice(2) + 'S', { HKDME: 2, HKDSE: 2 }[t] || 1);
    if (!v) throw new Error('Die Bank bietet ' + { HKDME: 'Sammellastschriften', HKDSE: 'Lastschriften', HKIPM: 'Sammel-Echtzeitüberweisungen', HKIPZ: 'Echtzeitüberweisungen', HKCCM: 'Sammelüberweisungen', HKCCS: 'Überweisungen' }[t] + ' über FinTS nicht an. Bitte die SEPA-Datei im Online-Banking hochladen.');
    const bin = Buffer.from(p.xml, 'utf8').toString('latin1');
    const body = f.kti(a) + (multi ? '+' + euro(p.sum) + ':EUR+N' : '') + '+' + fEsc(p.desc) + '+@' + bin.length + '@' + bin;
    const two = f.sf !== '999', pay = [t, v, body], tan = () => f.tanSeg('4', { seg: t, medium: c.medium });
    const vop = maxVer(bpd, 'HIVPPS', 1);
    let r;
    if (vop && two) {
      let poll = '';
      for (let i = 0; i < 30; i++) {
        r = await f.send([['HKVPP', 1, fEsc(PAIN + 'pain.002.001.10') + (poll ? '+@' + poll.length + '@' + poll : '')], pay, tan()]);
        fErr(r);
        const h = r.find('HIVPP')[0];
        if (!h || r.find('HITAN').some(x => x[4] && gv(x[4][0]))) return { r: await f.handleTan(r, 2, tanCb), f };
        const res = vopResult(h, p);
        if (res.pollId && !res.vopId) { poll = res.pollId; await sleep(Math.min(10, Math.max(1, res.wait || 2)) * 1000); continue; }
        if (!res.vopId) break;
        if (!res.items.length || res.items.some(x => x.code !== 'RCVC')) {
          const ok = await ask({ vop: res.items, notice: res.notice });
          if (!ok) throw new Error('Abgebrochen: Die Zahlung wurde nach der Empfängerüberprüfung nicht freigegeben.');
        }
        r = await f.send([['HKVPA', 1, '@' + res.vopId.length + '@' + res.vopId], pay, tan()]);
        fErr(r);
        return { r: await f.handleTan(r, 2, tanCb), f };
      }
    }
    r = await f.send(two ? [pay, tan()] : [pay]);
    fErr(r);
    if (two) r = await f.handleTan(r, 1, tanCb);
    return { r, f };
  } finally { await f.end(); }
}
async function fintsPayText(c, pin, product, p, tanCb, ask) {
  const { r } = await fintsPay(c, pin, product, p, tanCb, ask);
  const ok = r.resp.filter(x => /^[03]/.test(x.code) && !/^(0030|3955|3956|3920|0901|3060|3076)$/.test(x.code)).map(x => x.text).filter(Boolean);
  return { ref: '', text: 'Von der Bank angenommen' + (ok.length ? ': ' + [...new Set(ok)].join('; ') : '.') };
}

/* EBICS: Auftrag hochladen (H005 BTU, H004 CCT / CIP / CDD) mit elektronischer Unterschrift A006 */
function rsaEncrypt(pem, buf) {
  try { return crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, buf); }
  catch (e) {
    const j = crypto.createPublicKey(pem).export({ format: 'jwk' }), n = BigInt('0x' + b64u2hex(j.n)), ex = BigInt('0x' + b64u2hex(j.e)), k = Buffer.from(j.n, 'base64url').length;
    const ps = Buffer.alloc(k - 3 - buf.length); for (let i = 0; i < ps.length; i++) { let b = 0; while (!b) b = crypto.randomBytes(1)[0]; ps[i] = b; }
    const em = Buffer.concat([Buffer.from([0, 2]), ps, Buffer.from([0]), buf]);
    return Buffer.from(modPow(BigInt('0x' + em.toString('hex')), ex, n).toString(16).padStart(k * 2, '0'), 'hex');
  }
}
function aesEnc(key, data) { const c = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16)); return Buffer.concat([c.update(data), c.final()]); }
function ebOrderSig(c, s, data) {
  const v = crypto.sign('sha256', data, { key: priv(s, 'A'), padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 });
  return '<?xml version="1.0" encoding="UTF-8"?>' + xs(X('UserSignatureData', { xmlns: EV[c.ver].s }, X('OrderSignatureData', {}, X('SignatureVersion', {}, 'A006'), X('SignatureValue', {}, v.toString('base64')), X('PartnerID', {}, c.partner), X('UserID', {}, c.user))));
}
async function ebUpload(c, s, p) {
  if (!c.bankE) throw new Error('Die Bankschlüssel fehlen.');
  const data = Buffer.from(p.xml, 'utf8'), tk = crypto.randomBytes(16);
  const sigData = aesEnc(tk, zlib.deflateSync(Buffer.from(ebOrderSig(c, s, data), 'utf8'))).toString('base64');
  const enc = aesEnc(tk, zlib.deflateSync(data)).toString('base64'), segs = [];
  for (let i = 0; i < enc.length; i += 1048576) segs.push(enc.slice(i, i + 1048576));
  let type, params;
  if (c.ver === 'H005') {
    type = 'BTU';
    const svc = p.sdd ? [X('ServiceName', {}, 'SDD'), X('Scope', {}, 'DE'), X('ServiceOption', {}, 'COR'), X('MsgName', { version: p.ver }, 'pain.008')]
      : [X('ServiceName', {}, p.inst ? 'SCI' : 'SCT'), X('Scope', {}, 'DE'), X('MsgName', { version: p.ver }, 'pain.001')];
    params = X('BTUOrderParams', { fileName: (p.sdd ? 'lastschrift' : 'ueberweisung') + '.xml' }, X('Service', {}, svc), c.veu ? X('SignatureFlag', { requestEDS: 'true' }) : null);
  } else { type = p.sdd ? 'CDD' : p.inst ? 'CIP' : 'CCT'; params = X('StandardOrderParams', {}); }
  const dt = [X('DataEncryptionInfo', { authenticate: 'true' }, X('EncryptionPubKeyDigest', { Version: 'E002', Algorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' }, c.bankEd), X('TransactionKey', {}, rsaEncrypt(c.bankE, tk).toString('base64'))),
    X('SignatureData', { authenticate: 'true' }, sigData)];
  if (c.ver === 'H005') dt.push(X('DataDigest', { SignatureVersion: 'A006' }, crypto.createHash('sha256').update(data).digest('base64')));
  const init = X('ebicsRequest', rootA(c), X('header', { authenticate: 'true' }, stat(c, { nonce: 1, digests: 1, nseg: segs.length, od: od(c, type, 'OZHNN', params) }), X('mutable', {}, X('TransactionPhase', {}, 'Initialisation'))), X('body', {}, X('DataTransfer', {}, dt)));
  let x = await ebPost(c, ebSign(c, s, init));
  ebCheck(x);
  const tid = tagv(x, 'TransactionID');
  let ref = tagv(x, 'OrderID');
  if (!tid) throw new Error('Die Bank hat keine Transaktionsnummer geliefert.');
  for (let i = 1; i <= segs.length; i++) {
    const tr = X('ebicsRequest', rootA(c), X('header', { authenticate: 'true' }, X('static', {}, X('HostID', {}, c.host), X('TransactionID', {}, tid)), X('mutable', {}, X('TransactionPhase', {}, 'Transfer'), X('SegmentNumber', { lastSegment: i === segs.length ? 'true' : 'false' }, String(i)))),
      X('body', {}, X('DataTransfer', {}, X('OrderData', {}, segs[i - 1]))));
    x = await ebPost(c, ebSign(c, s, tr));
    ebCheck(x);
    ref = ref || tagv(x, 'OrderID');
  }
  return { ref, text: c.veu ? 'An die Bank übermittelt. Der Auftrag wartet dort auf die Freigabe in der VEU (verteilte Unterschrift).' : 'An die Bank übermittelt und elektronisch unterschrieben.' };
}

/* finAPI: Zahlung über das finAPI-Formular, dort Freigabe mit TAN */
async function faPay(c, s, p, show, cancelled) {
  const tok = await faToken(c, s, true), [A, W] = faBase(c);
  const acc = await faApi(A + '/api/v1/accounts?bankConnectionIds=' + encodeURIComponent(c.bcId), tok);
  const a = (acc.accounts || []).find(x => String(x.iban || '').toUpperCase() === p.own);
  if (!a) throw new Error('Das Konto ' + p.own + ' gehört nicht zu diesem finAPI-Zugang.');
  let path, b;
  if (p.sdd) {
    path = 'directDebitWithAccountId';
    b = { accountId: a.id, directDebitType: 'BASIC', sequenceType: 'RECURRING', executionDate: p.date, singleBooking: false,
      directDebits: p.tx.map(t => ({ debitorName: t.name, debitorIban: t.iban, amount: t.betrag, purpose: t.vz, endToEndId: t.e2e, mandateId: t.mref, mandateDate: t.mdat, creditorId: p.glid })) };
  } else {
    path = 'paymentWithAccountId';
    b = { accountId: a.id, executionDate: p.date, singleBooking: false, instantPayment: !!p.inst, payments: p.tx.map(t => ({ recipientName: t.name, recipientIban: t.iban, amount: t.betrag, purpose: t.vz, endToEndId: t.e2e })) };
  }
  if (c.redirect) b.redirectUrl = c.redirect;
  const f = await faApi(W + '/api/webForms/' + path, tok, 'POST', b);
  show(f.url);
  for (let i = 0; i < 300; i++) {
    await sleep(3000);
    if (cancelled()) throw new Error('Abgebrochen.');
    const st = await faApi(W + '/api/webForms/' + encodeURIComponent(f.id), await faToken(c, s, true));
    if (st.status === 'COMPLETED') { const pl = st.payload || {}; return { ref: String(pl.paymentId || f.id), text: 'Über finAPI an die Bank übermittelt und freigegeben.' }; }
    if (/ERROR|ABORTED|EXPIRED|CANCEL/.test(st.status || '')) throw new Error('finAPI-Formular: ' + st.status + (st.payload && st.payload.errorMessage ? ' – ' + st.payload.errorMessage : ''));
  }
  throw new Error('Das finAPI-Formular wurde nicht rechtzeitig abgeschlossen (15 Minuten).');
}

/* ======================================================================
   Verwaltung der Bankzugänge
   ====================================================================== */
const TYPES = { fints: 'FinTS (Online-Banking mit PIN/TAN)', ebics: 'EBICS (Firmenkunden-Zugang)', finapi: 'finAPI (Kontodienst)' };
const PUB = {
  fints: ['blz', 'url', 'user', 'kunde', 'ibans', 'sf', 'medium', 'methods'],
  ebics: ['url', 'host', 'partner', 'user', 'userName', 'firma', 'ver', 'btfService', 'btfScope', 'btfMsg', 'btfVersion', 'orderType', 'bankXhex', 'bankEhex', 'veu'],
  finapi: ['env', 'redirect', 'bcId', 'formUrl']
};

function create(o) {
  const B = box(o.secret);
  const read = () => { try { return JSON.parse(fs.readFileSync(o.file, 'utf8')); } catch (e) { return { conns: [] }; } };
  let S = read();
  const save = () => { const t = o.file + '.' + crypto.randomBytes(4).toString('hex') + '.tmp'; fs.writeFileSync(t, JSON.stringify(S, null, 1), { mode: 0o600 }); fs.renameSync(t, o.file); };
  const JOBS = new Map(), RUN = new Set(), PEND = new Set();
  const get = id => S.conns.find(c => c.id === id);
  const sec = c => B.dec(c.sec), setSec = (c, s) => { c.sec = B.enc(s); };
  function pub(c) {
    const r = { id: c.id, typ: c.typ, typName: TYPES[c.typ], name: c.name, st: c.st, need: c.need || '', last: c.last || '', lastOk: c.lastOk || '', err: c.err || '', neu: c.neu || 0, auto: c.auto !== false };
    for (const k of PUB[c.typ] || []) if (c[k] != null) r[k] = c[k];
    if (c.typ === 'fints') r.hasPin = !!c.sec;
    if (c.typ === 'ebics') { r.iniOk = !!c.iniOk; r.hiaOk = !!c.hiaOk; }
    r.paid = (c.paid || []).slice(-5).reverse().map(x => ({ at: x.at, art: x.art, n: x.n, sum: x.sum, own: x.own, ref: x.ref }));
    r.zahlung = c.typ === 'fints' ? !!c.sysId : c.typ === 'ebics' ? c.st === 'aktiv' : !!c.bcId;
    return r;
  }
  const clean = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
  function setFields(c, j) {
    if (j.name != null) c.name = clean(j.name, 80) || TYPES[c.typ];
    if (j.auto != null) c.auto = !!j.auto;
    if (c.typ === 'fints') {
      for (const k of ['blz', 'url', 'user', 'kunde', 'ibans', 'medium']) if (j[k] != null) c[k] = clean(j[k]);
      if (c.blz && !/^\d{8}$/.test(c.blz)) throw new Error('Die Bankleitzahl hat 8 Ziffern.');
      if (j.pin) { const s = sec(c); s.pin = String(j.pin); setSec(c, s); }
    }
    if (c.typ === 'ebics') {
      for (const k of ['url', 'host', 'partner', 'user', 'userName', 'firma', 'btfService', 'btfScope', 'btfMsg', 'btfVersion', 'orderType']) if (j[k] != null) c[k] = clean(j[k]);
      if (j.ver != null) c.ver = j.ver === 'H004' ? 'H004' : 'H005';
      if (j.veu != null) c.veu = !!j.veu;
      c.ver = c.ver || 'H005';
    }
    if (c.typ === 'finapi') {
      if (j.env != null) c.env = j.env === 'live' ? 'live' : 'sandbox';
      if (j.redirect != null) c.redirect = clean(j.redirect, 500);
      if (j.clientId || j.clientSecret) { const s = sec(c); if (j.clientId) s.clientId = clean(j.clientId); if (j.clientSecret) s.clientSecret = clean(j.clientSecret); setSec(c, s); }
    }
  }
  function add(j) {
    if (!TYPES[j.typ]) throw new Error('Unbekannte Art.');
    const c = { id: crypto.randomBytes(6).toString('hex'), typ: j.typ, st: 'neu', seen: [], at: new Date().toISOString() };
    setFields(c, j);
    if (c.typ === 'fints' && (!c.blz || !c.url || !c.user)) throw new Error('Bitte Bankleitzahl, FinTS-Adresse und Anmeldenamen angeben.');
    if (c.typ === 'ebics' && (!c.url || !c.host || !c.partner || !c.user)) throw new Error('Bitte EBICS-Adresse, Host-ID, Kunden-ID und Teilnehmer-ID angeben.');
    S.conns.push(c); save();
    return pub(c);
  }
  function update(id, j) { const c = get(id); if (!c) throw new Error('Nicht gefunden.'); setFields(c, j); save(); return pub(c); }
  function remove(id) { S.conns = S.conns.filter(c => c.id !== id); save(); }

  /* Ergebnis eines Abrufs: nur neue Buchungen an die App weitergeben */
  function deliver(c, list) {
    const seen = new Set(c.seen || []); let neu = 0;
    for (const x of list) {
      const r = newOnly(x.xml, seen);
      if (!r.neu) continue;
      neu += r.neu;
      o.deliver(c, (x.iban || camtIban(r.xml) || c.name) + ' ' + ymd(new Date()), r.xml);
    }
    c.seen = [...seen].slice(-12000);
    return neu;
  }
  const fromDate = c => c.lastOk ? daysAgo(Math.max(3, Math.ceil((Date.now() - Date.parse(c.lastOk)) / 86400e3) + 3)) : daysAgo(+c.firstDays || 90);

  async function fetchConn(c, tanCb) {
    const s = sec(c);
    if (c.typ === 'fints') {
      if (!o.product) throw new Error('Für FinTS fehlt die Produkt-Registrierungsnummer (fintsProduct in config.json).');
      if (!c.sysId) throw new Error('Bitte zuerst „Mit der Bank verbinden“.');
      return fintsFetch(c, s.pin, o.product, fromDate(c), tanCb);
    }
    if (c.typ === 'ebics') {
      if (c.st !== 'aktiv') throw new Error('Der EBICS-Zugang ist noch nicht fertig eingerichtet.');
      const files = await ebDownload(c, s, c.range ? [fromDate(c), ymd(new Date())] : null);
      const out = [];
      for (const f of files) {
        const t = f.data.toString('utf8');
        if (/<(?:[\w-]+:)?Ntry\b/.test(t)) out.push({ iban: camtIban(t), xml: t });
        else if (/:61:/.test(t)) for (const x of mt940ToCamt(f.data.toString('latin1'))) out.push({ iban: camtIban(x), xml: x });
      }
      return out;
    }
    if (c.typ === 'finapi') {
      if (!c.bcId) throw new Error('Bitte zuerst das Konto über finAPI verbinden.');
      return faFetch(c, s, fromDate(c));
    }
    return [];
  }
  async function run(c, tanCb, label) {
    if (RUN.has(c.id)) throw new Error('Läuft bereits.');
    RUN.add(c.id);
    c.last = new Date().toISOString();
    try {
      const list = await fetchConn(c, tanCb);
      const n = deliver(c, list);
      c.lastOk = c.last; c.err = ''; c.need = ''; c.neu = n; if (c.st !== 'aktiv') c.st = 'aktiv';
      o.log('Bank ' + c.name + ': ' + n + ' neue Buchungen' + (label ? ' (' + label + ')' : ''));
      return n;
    } catch (e) {
      c.err = e.message;
      if (e.needTan) c.need = 'Die Bank verlangt eine Freigabe (TAN oder Banking-App). Bitte „Jetzt abrufen“ wählen.';
      else if (e.need === 'erneuern') c.need = 'Die Bank verlangt eine erneute Freigabe. Bitte „Zugang erneuern“ wählen.';
      throw e;
    } finally { RUN.delete(c.id); save(); }
  }
  /* Automatischer Abruf: ohne Rückfrage. Verlangt die Bank eine TAN, wird nur ein Hinweis erzeugt. */
  async function runAll(maxAgeH) {
    let n = 0;
    for (const c of S.conns) {
      if (c.auto === false || c.st !== 'aktiv' || RUN.has(c.id)) continue;
      if (maxAgeH && c.last && Date.now() - Date.parse(c.last) < maxAgeH * 3600e3) continue;
      try { n += await run(c, async () => { const e = new Error('Freigabe nötig'); e.needTan = true; throw e; }, 'automatisch'); }
      catch (e) {
        o.log('Bank ' + c.name + ': ' + e.message);
        if (c.need && c.notified !== ymd(new Date())) { c.notified = ymd(new Date()); save(); o.notify(c, c.need); }
      }
    }
    return n;
  }
  /* Abläufe mit Rückfragen (TAN, App-Freigabe) laufen als Job; die Seite fragt den Stand ab */
  function startJob(c, fn) {
    const job = { id: crypto.randomBytes(8).toString('hex'), conn: c.id, state: 'läuft', msg: '', ch: null, t: Date.now() };
    const tanCb = async ch => {
      job.ch = { challenge: ch.challenge || '', img: ch.img || null, decoupled: !!ch.decoupled };
      if (ch.decoupled) { job.state = 'app'; return { cancelled: () => job.cancel, done: () => { job.state = 'läuft'; job.ch = null; } }; }
      job.state = 'tan';
      const tan = await new Promise((res, rej) => { job.give = res; job.abort = rej; setTimeout(() => rej(new Error('Keine TAN eingegeben (5 Minuten).')), 300e3); });
      job.state = 'läuft'; job.ch = null;
      return { tan };
    };
    /* Rückfrage an den Benutzer (Ergebnis der Empfängerüberprüfung) */
    const ask = async q => {
      job.q = q; job.state = 'frage';
      const ok = await new Promise((res, rej) => { job.reply = res; job.abort = rej; setTimeout(() => rej(new Error('Keine Antwort (10 Minuten).')), 600e3); });
      job.q = null; job.reply = null; job.state = 'läuft';
      return ok;
    };
    const show = url => { job.url = url; job.state = 'formular'; };
    JOBS.set(job.id, job);
    (async () => {
      try { job.msg = await fn(tanCb, { ask, show, job, cancelled: () => !!job.cancel }); job.state = 'fertig'; }
      catch (e) { job.state = 'fehler'; job.msg = e.message; }
      job.ch = null; job.q = null;
      setTimeout(() => JOBS.delete(job.id), 15 * 60e3).unref();
    })();
    return { job: job.id };
  }
  function jobState(id) { const j = JOBS.get(id); if (!j) return null; const c = get(j.conn); return { state: j.state, msg: j.msg, ch: j.ch, q: j.q || null, url: j.url || '', ref: j.ref || '', pay: j.pay || null, conn: c ? pub(c) : null }; }
  function jobTan(id, tan) { const j = JOBS.get(id); if (!j || !j.give) throw new Error('Keine TAN-Abfrage offen.'); j.give(String(tan || '').trim()); j.give = null; }
  function jobAnswer(id, ok) { const j = JOBS.get(id); if (!j || !j.reply) throw new Error('Keine Rückfrage offen.'); j.reply(!!ok); j.reply = null; }
  function jobCancel(id) { const j = JOBS.get(id); if (!j) return; j.cancel = true; if (j.abort) j.abort(new Error('Abgebrochen.')); }

  /* Zahlungsdatei einreichen. Dieselbe Datei wird nie zweimal übermittelt. */
  function pay(id, xml, who) {
    const c = get(id);
    if (!c) throw new Error('Bankzugang nicht gefunden.');
    const p = painInfo(xml), msgId = tagv(p.xml, 'MsgId');
    if (!msgId) throw new Error('In der Datei fehlt die Nachrichten-ID (MsgId).');
    /* Erkennung über Konto und Nachrichten-ID: dieselbe Zahlung bleibt dieselbe, auch wenn die Datei neu erzeugt wurde */
    const h = crypto.createHash('sha256').update(p.own + '|' + msgId).digest('hex').slice(0, 24);
    if (S.conns.some(k => (k.paid || []).some(x => x.h === h))) throw new Error('Diese Zahlung wurde schon an die Bank übermittelt.');
    if (PEND.has(h)) throw new Error('Diese Zahlung wird gerade übermittelt.');
    if (c.typ === 'fints') { if (!o.product) throw new Error('Für FinTS fehlt die Produkt-Registrierungsnummer (fintsProduct in config.json).'); if (!c.sysId) throw new Error('Bitte zuerst „Mit der Bank verbinden“.'); }
    if (c.typ === 'ebics' && c.st !== 'aktiv') throw new Error('Der EBICS-Zugang ist noch nicht fertig eingerichtet.');
    if (c.typ === 'finapi' && !c.bcId) throw new Error('Bitte zuerst das Konto über finAPI verbinden.');
    if (RUN.has(c.id)) throw new Error('Über diesen Zugang läuft gerade ein anderer Vorgang. Bitte kurz warten.');
    const art = p.sdd ? 'Lastschrift' : p.inst ? 'Echtzeitüberweisung' : 'Überweisung';
    PEND.add(h);
    const r = startJob(c, async (tanCb, J) => {
      RUN.add(c.id);
      J.job.pay = { art, n: p.n, sum: p.sum, own: p.own, date: p.date };
      try {
        const s = sec(c);
        const res = c.typ === 'fints' ? await fintsPayText(c, s.pin, o.product, p, tanCb, J.ask)
          : c.typ === 'ebics' ? await ebUpload(c, s, p)
          : await faPay(c, s, p, J.show, J.cancelled);
        c.paid = (c.paid || []).concat([{ h, at: new Date().toISOString(), art, n: p.n, sum: p.sum, own: p.own, ref: res.ref || '', von: who || '' }]).slice(-500);
        J.job.ref = res.ref || '';
        o.log('Bank ' + c.name + ': ' + art + ' eingereicht, ' + p.n + ' Posten, ' + euro(p.sum) + ' EUR' + (who ? ' (' + who + ')' : ''));
        return res.text + (res.ref ? ' Auftragsnummer: ' + res.ref : '');
      } finally { RUN.delete(c.id); PEND.delete(h); save(); }
    });
    return Object.assign(r, { art, n: p.n, sum: p.sum, own: p.own });
  }
  const payments = id => { const c = get(id); return c ? (c.paid || []).slice().reverse() : []; };

  async function action(id, act, j) {
    const c = get(id);
    if (!c) throw new Error('Nicht gefunden.');
    j = j || {};
    if (act === 'abruf') return startJob(c, async tanCb => { const n = await run(c, tanCb, 'von Hand'); return n + ' neue Buchungen übernommen.'; });
    if (c.typ === 'fints' && act === 'verbinden') {
      if (!o.product) throw new Error('Für FinTS fehlt die Produkt-Registrierungsnummer (fintsProduct in config.json). Siehe LIESMICH.');
      const s = sec(c); if (!s.pin) throw new Error('Bitte zuerst die PIN eingeben.');
      const r = await fintsSync(c, s.pin, o.product);
      if (!r.sysId) throw new Error('Die Bank hat keine Kundensystem-ID vergeben.');
      c.sysId = r.sysId; c.bpd = r.bpd; c.upd = r.upd;
      c.methods = r.methods.map(m => ({ sf: m.sf, name: m.name, decoupled: m.decoupled, medium: m.descReq === '2' && m.media > 1 }));
      const pick = c.methods.find(m => m.decoupled) || c.methods[0];
      c.sf = c.sf && c.methods.some(m => m.sf === c.sf) ? c.sf : (pick ? pick.sf : '999');
      c.st = c.lastOk ? 'aktiv' : 'bereit'; c.err = ''; save();
      return { ok: true, conn: pub(c) };
    }
    if (c.typ === 'fints' && act === 'verfahren') { c.sf = clean(j.sf, 10) || c.sf; if (j.medium != null) c.medium = clean(j.medium, 60); save(); return { ok: true, conn: pub(c) }; }
    if (c.typ === 'ebics' && act === 'senden') {
      const s = sec(c);
      if (ebKeys(c, s)) { setSec(c, s); save(); }
      if (!c.iniOk) { await ebINI(c, s); c.iniOk = new Date().toISOString(); save(); }
      if (!c.hiaOk) { await ebHIA(c, s); c.hiaOk = new Date().toISOString(); save(); }
      c.st = 'brief'; c.err = ''; save();
      return { ok: true, conn: pub(c) };
    }
    if (c.typ === 'ebics' && act === 'bankschluessel') {
      const s = sec(c), b = await ebHPB(c, s);
      c.bankX = b.X.pem; c.bankE = b.E.pem; c.bankXd = b.X.digest; c.bankEd = b.E.digest; c.bankXhex = b.X.hex; c.bankEhex = b.E.hex;
      c.st = 'pruefen'; c.err = ''; save();
      return { ok: true, conn: pub(c) };
    }
    if (c.typ === 'ebics' && act === 'bestaetigen') { if (!c.bankXd) throw new Error('Erst die Bankschlüssel holen.'); c.st = 'aktiv'; save(); return { ok: true, conn: pub(c) }; }
    if (c.typ === 'ebics' && act === 'neu') { if (!j.sicher) throw new Error('Bitte bestätigen.'); const s = sec(c); delete s.A; delete s.X; delete s.E; delete s.Ac; delete s.Xc; delete s.Ec; setSec(c, s); c.iniOk = c.hiaOk = ''; c.st = 'neu'; save(); return { ok: true, conn: pub(c) }; }
    if (c.typ === 'finapi' && (act === 'verbinden' || act === 'erneuern')) {
      const s = sec(c);
      if (!s.clientId || !s.clientSecret) throw new Error('Bitte Client-ID und Client-Secret von finAPI eintragen.');
      if (act === 'erneuern' && !c.bcId) throw new Error('Noch kein Konto verbunden.');
      const f = await faForm(c, s, act === 'erneuern' ? 'update' : 'import');
      setSec(c, s); c.form = f.id; c.formUrl = f.url; c.st = act === 'erneuern' ? c.st : 'formular'; save();
      return { ok: true, url: f.url, conn: pub(c) };
    }
    if (c.typ === 'finapi' && act === 'formstatus') {
      if (!c.form) return { ok: true, conn: pub(c) };
      const f = await faFormStatus(c, sec(c), c.form);
      if (f.status === 'COMPLETED') { if (f.payload && f.payload.bankConnectionId) c.bcId = String(f.payload.bankConnectionId); c.form = ''; c.formUrl = ''; c.st = 'aktiv'; c.need = ''; }
      else if (/ERROR|ABORTED|EXPIRED/.test(f.status || '')) { c.err = 'Formular: ' + f.status + (f.payload && f.payload.errorCode ? ' (' + f.payload.errorCode + ')' : ''); c.form = ''; c.formUrl = ''; }
      save();
      return { ok: true, status: f.status, conn: pub(c) };
    }
    throw new Error('Unbekannte Aktion.');
  }
  function letter(id, firma) { const c = get(id); if (!c || c.typ !== 'ebics') return null; const s = sec(c); if (ebKeys(c, s)) { setSec(c, s); save(); } return ebLetter(c, s, firma); }
  return { list: () => S.conns.map(pub), add, update, remove, action, jobState, jobTan, jobAnswer, jobCancel, runAll, letter, pay, payments, count: () => S.conns.length };
}

module.exports = { create, mt940ToCamt, mt940Rows, rowsToCamt, newOnly, painInfo, TYPES,
  _t: { painInfo, vopResult, ebOrderSig, rsaEncrypt, aesEnc, fParse, fEsc, FinTS, tanMethods, pinsNeed, photoImg, xs, X, ebSign, unzip, aesDec, rsaDecrypt, selfCert, keyHash, keyHashH004, ebKeys, ebLetter, tagv, tagAll, od, stat, rootA, EV, box } };
