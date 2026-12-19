'use strict';
/* Hausverwaltung – Zugang von außen.
   Zwei Wege, beide mit eigenem Zertifikat von Let's Encrypt auf diesem Server:
   - direkt:  Der Router leitet Port 443 und 80 auf diesen Rechner (Portfreigabe). Dieser Server lauscht dort.
   - tunnel:  Dieser Server hält eine ausgehende Verbindung zum Relay der Zentrale. Das Relay reicht die
              verschlüsselten Verbindungen nur durch (nach Servername), es sieht keine Inhalte – der Schlüssel
              liegt nur hier. Für Anschlüsse ohne eigene Adresse (DS-Lite, Anbieter-NAT) oder ohne Zugriff auf den Router.
   Dazu: ACME-Client (RFC 8555, HTTP-01) ohne Fremdpakete, Erneuerung 30 Tage vor Ablauf, DynDNS-Aufruf.
   Einstellungen in <daten>/zugang.json, Schlüssel und Zertifikat in <daten>/zugang/. */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const tls = require('tls');
const crypto = require('crypto');

const CA = {
  live: 'https://acme-v02.api.letsencrypt.org/directory',
  test: 'https://acme-staging-v02.api.letsencrypt.org/directory'
};
const DEF = { modus: 'aus', domain: '', mail: '', ca: 'live', caUrl: '', httpsPort: 443, aussenPort: 0, httpPort: 80, bind: '0.0.0.0', relay: '', token: '', relayCa: '', dyndns: '', dyndnsMin: 10 };

const b64u = b => Buffer.from(b).toString('base64url');
const okDomain = d => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);

/* ---------- DER für den Zertifikatsantrag (CSR, PKCS#10) ---------- */
function derLen(n) { if (n < 128) return Buffer.from([n]); const b = []; while (n > 0) { b.unshift(n & 255); n >>= 8; } return Buffer.from([0x80 | b.length, ...b]); }
const der = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]); };
const seq = (...p) => der(0x30, ...p), set = (...p) => der(0x31, ...p);
function oid(s) {
  const n = s.split('.').map(Number), out = [40 * n[0] + n[1]];
  for (const v of n.slice(2)) { const b = [v & 127]; let x = v >> 7; while (x > 0) { b.unshift(0x80 | (x & 127)); x >>= 7; } out.push(...b); }
  return der(0x06, Buffer.from(out));
}
function csrDer(domain, key) {
  const subject = seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from(domain)))));
  const spki = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  const san = seq(oid('2.5.29.17'), der(0x04, seq(der(0x82, Buffer.from(domain)))));
  const attrs = der(0xa0, seq(oid('1.2.840.113549.1.9.14'), set(seq(san))));
  const cri = seq(Buffer.from([2, 1, 0]), subject, spki, attrs);
  const sig = crypto.sign('sha256', cri, key);
  return seq(cri, seq(oid('1.2.840.10045.4.3.2')), der(0x03, Buffer.from([0]), sig));
}

/* ---------- ACME ---------- */
function acmeClient(dirUrl, accountKey, log) {
  const jwk = (() => { const j = crypto.createPublicKey(accountKey).export({ format: 'jwk' }); return { crv: j.crv, kty: j.kty, x: j.x, y: j.y }; })();
  const thumb = b64u(crypto.createHash('sha256').update(JSON.stringify(jwk)).digest());
  let dir = null, nonce = null, kid = null;
  async function directory() { if (!dir) { const r = await fetch(dirUrl); if (!r.ok) throw new Error('ACME-Verzeichnis: ' + r.status); dir = await r.json(); } return dir; }
  async function newNonce() { const r = await fetch((await directory()).newNonce, { method: 'HEAD' }); return r.headers.get('replay-nonce'); }
  async function post(url, payload, retry) {
    if (!nonce) nonce = await newNonce();
    const prot = { alg: 'ES256', nonce, url }; if (kid) prot.kid = kid; else prot.jwk = jwk;
    const p = b64u(JSON.stringify(prot)), pl = payload === null ? '' : b64u(JSON.stringify(payload));
    const sig = crypto.sign('sha256', Buffer.from(p + '.' + pl), { key: accountKey, dsaEncoding: 'ieee-p1363' });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/jose+json' }, body: JSON.stringify({ protected: p, payload: pl, signature: b64u(sig) }) });
    nonce = r.headers.get('replay-nonce') || null;
    const ct = r.headers.get('content-type') || '';
    const body = /json/.test(ct) ? await r.json() : await r.text();
    if (!r.ok) {
      if (!retry && body && body.type === 'urn:ietf:params:acme:error:badNonce') return post(url, payload, true);
      throw new Error('ACME ' + r.status + ': ' + ((body && (body.detail || body.type)) || body));
    }
    return { body, location: r.headers.get('location'), headers: r.headers };
  }
  async function account(mail) {
    const d = await directory();
    const r = await post(d.newAccount, Object.assign({ termsOfServiceAgreed: true }, mail ? { contact: ['mailto:' + mail] } : {}));
    kid = r.location; return { kid, status: r.body.status };
  }
  async function poll(url, ok, what) {
    for (let i = 0; i < 40; i++) {
      const r = await post(url, null);
      if (ok.includes(r.body.status)) return r.body;
      if (r.body.status === 'invalid') {
        const ch = (r.body.challenges || []).find(c => c.error) || {};
        throw new Error(what + ' abgelehnt: ' + ((ch.error && ch.error.detail) || (r.body.error && r.body.error.detail) || 'ungültig'));
      }
      await new Promise(z => setTimeout(z, 1500 + i * 250));
    }
    throw new Error(what + ': keine Antwort der Zertifizierungsstelle');
  }
  /* Bestellung bis zum Zertifikat; publish(token, keyAuth) legt die Antwort für /.well-known/acme-challenge ab */
  async function order(domain, certKey, publish, unpublish) {
    const d = await directory();
    const o = await post(d.newOrder, { identifiers: [{ type: 'dns', value: domain }] });
    const orderUrl = o.location; let ord = o.body;
    for (const az of ord.authorizations) {
      const a = (await post(az, null)).body;
      if (a.status === 'valid') continue;
      const ch = (a.challenges || []).find(c => c.type === 'http-01');
      if (!ch) throw new Error('Keine HTTP-Prüfung angeboten');
      publish(ch.token, ch.token + '.' + thumb);
      try { await post(ch.url, {}); await poll(az, ['valid'], 'Prüfung von ' + domain); }
      finally { unpublish(ch.token); }
    }
    ord = await poll(orderUrl, ['ready', 'valid'], 'Bestellung');
    if (ord.status === 'ready') { await post(ord.finalize, { csr: b64u(csrDer(domain, certKey)) }); ord = await poll(orderUrl, ['valid'], 'Ausstellung'); }
    const c = await post(ord.certificate, null);
    return typeof c.body === 'string' ? c.body : String(c.body);
  }
  return { directory, account, order, thumb, post, csrDer };
}

/* ---------- Modul ---------- */
function create(o) {
  const DATA = o.dataDir, log = o.log || console.log, audit = o.audit || (() => {});
  const F = path.join(DATA, 'zugang.json'), D = path.join(DATA, 'zugang');
  const P = { konto: path.join(D, 'konto.pem'), key: path.join(D, 'schluessel.pem'), cert: path.join(D, 'zertifikat.pem'), stand: path.join(D, 'stand.json') };
  fs.mkdirSync(D, { recursive: true });
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };
  const write = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(f + '.tmp', f); };
  let S = Object.assign({}, DEF, read(F, {}));
  const ST = Object.assign({ cert: null, letzteBestellung: '', fehler: '', tunnel: { st: 'aus', seit: '', host: '', fehler: '' }, dyndns: { ip: '', datum: '', fehler: '' }, lauscht: [] }, read(P.stand, {}));
  ST.tunnel = { st: 'aus', seit: '', host: '', fehler: '' }; ST.lauscht = [];
  const saveSt = () => { try { write(P.stand, { letzteBestellung: ST.letzteBestellung, fehler: ST.fehler, dyndns: ST.dyndns }); } catch (e) { /* egal */ } };
  const CHAL = new Map();

  /* --- Zertifikat --- */
  function certInfo() {
    try {
      const pem = fs.readFileSync(P.cert, 'utf8'), x = new crypto.X509Certificate(pem);
      const bis = new Date(x.validTo), san = String(x.subjectAltName || '').replace(/DNS:/g, '').split(/,\s*/).filter(Boolean);
      return { bis: bis.toISOString(), tage: Math.floor((bis - Date.now()) / 864e5), aussteller: (/O=([^\n,]+)/.exec(x.issuer) || [])[1] || x.issuer.split('\n').pop(), namen: san };
    } catch (e) { return null; }
  }
  const certPasst = () => { const c = certInfo(); return !!(c && c.tage > 0 && c.namen.includes(S.domain)); };
  function key(f) {
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    return crypto.createPrivateKey(fs.readFileSync(f));
  }
  let busy = null;
  async function bestellen(wer) {
    if (busy) return busy;
    busy = (async () => {
      if (!okDomain(S.domain)) throw new Error('Bitte zuerst eine gültige Adresse (Domain) eintragen.');
      const url = S.caUrl || CA[S.ca] || CA.live;
      log('Zertifikat für ' + S.domain + ' wird bestellt (' + (S.caUrl ? S.caUrl : S.ca === 'test' ? 'Let\'s Encrypt Test' : 'Let\'s Encrypt') + ') …');
      if (S.modus === 'direkt' && !lauschtHttp) await starteHttp();
      const ac = acmeClient(url, key(P.konto), log);
      await ac.account(S.mail);
      const certKey = key(P.key + '.neu');
      const pem = await ac.order(S.domain, certKey, (t, v) => CHAL.set(t, v), t => CHAL.delete(t));
      fs.renameSync(P.key + '.neu', P.key);
      fs.writeFileSync(P.cert, pem);
      ST.letzteBestellung = new Date().toISOString(); ST.fehler = ''; saveSt();
      ladeZert();
      audit(wer || 'System', 'zertifikat', S.domain);
      log('Zertifikat für ' + S.domain + ' ausgestellt, gültig bis ' + (certInfo() || {}).bis);
      return certInfo();
    })();
    try { return await busy; }
    catch (e) { ST.fehler = e.message; ST.letzteBestellung = new Date().toISOString(); saveSt(); try { fs.unlinkSync(P.key + '.neu'); } catch (x) { /* egal */ } log('Zertifikat: ' + e.message); throw e; }
    finally { busy = null; }
  }

  /* --- HTTPS (Port 443 oder Tunnel) --- */
  let httpsSrv = null, httpSrv = null, lauschtHttps = false, lauschtHttp = false;
  function ctx() { return { key: fs.readFileSync(P.key), cert: fs.readFileSync(P.cert) }; }
  function wrap(req, res) {
    const raw = req.socket && req.socket._parent;
    if (raw && raw.hvTunnel) { req.hvTunnel = true; req.hvIp = raw.hvIp || ''; }
    res.setHeader('Strict-Transport-Security', 'max-age=15552000');
    o.handler(req, res);
  }
  function ladeZert() {
    if (!fs.existsSync(P.key) || !fs.existsSync(P.cert)) return false;
    try {
      if (!httpsSrv) { httpsSrv = https.createServer(ctx(), wrap); httpsSrv.requestTimeout = 0; httpsSrv.headersTimeout = 60000; httpsSrv.on('tlsClientError', () => {}); }
      else httpsSrv.setSecureContext(ctx());
      ST.cert = certInfo();
      return true;
    } catch (e) { log('Zertifikat lässt sich nicht laden: ' + e.message); return false; }
  }
  /* Port 80: Antwort für die Prüfung der Zertifizierungsstelle, sonst Umleitung auf https */
  function plain(req, res) {
    const m = /^\/\.well-known\/acme-challenge\/([A-Za-z0-9_-]+)$/.exec((req.url || '').split('?')[0]);
    if (m) { const v = CHAL.get(m[1]); res.writeHead(v ? 200 : 404, { 'Content-Type': 'text/plain' }); return res.end(v || 'nicht gefunden'); }
    if (!S.domain) { res.writeHead(404); return res.end(); }
    res.writeHead(301, { Location: 'https://' + S.domain + aussenSuffix() + (req.url || '/') }); res.end();
  }
  const challenge = (token) => CHAL.get(token);
  function lausche(srv, port, name) {
    return new Promise(z => {
      const fehl = e => { log('Zugang: Port ' + port + ' (' + name + ') nicht verfügbar: ' + e.message); ST.fehler = 'Port ' + port + ' belegt oder gesperrt: ' + e.code; z(false); };
      srv.once('error', fehl);
      srv.listen(+port, S.bind || '0.0.0.0', () => { srv.removeListener('error', fehl); ST.lauscht.push(name + ' ' + port); log('Zugang: ' + name + ' lauscht auf Port ' + port); z(true); });
    });
  }
  async function starteHttp() { if (!httpSrv) httpSrv = http.createServer(plain); if (!lauschtHttp) lauschtHttp = await lausche(httpSrv, S.httpPort || 80, 'http'); }
  async function starteHttps() { if (ladeZert() && !lauschtHttps) lauschtHttps = await lausche(httpsSrv, S.httpsPort || 443, 'https'); }
  function stoppeListener() {
    if (lauschtHttps) { httpsSrv.close(); lauschtHttps = false; }
    if (lauschtHttp) { httpSrv.close(); lauschtHttp = false; }
    ST.lauscht = [];
  }

  /* --- Tunnel zum Relay --- */
  let tun = null, tunTimer = null, tunPause = 5000, tunAn = false;
  function relayAdr() { const m = /^([^:\s]+)(?::(\d+))?$/.exec(String(S.relay || '').trim()); return m ? { host: m[1], port: +(m[2] || 7443) } : null; }
  function relayOpts(a) {
    const opt = { host: a.host, port: a.port, servername: /^\d+\.\d+\.\d+\.\d+$/.test(a.host) ? undefined : a.host };
    if (S.relayCa) { try { opt.ca = fs.readFileSync(path.resolve(DATA, S.relayCa)); opt.checkServerIdentity = () => undefined; } catch (e) { /* ohne */ } }
    return opt;
  }
  function tunnelStart() {
    tunAn = true; clearTimeout(tunTimer);
    const a = relayAdr();
    if (!a || !S.token) { ST.tunnel = { st: 'fehler', seit: '', host: '', fehler: 'Relay-Adresse oder Zugangsschlüssel fehlt.' }; return; }
    ST.tunnel = { st: 'verbinde', seit: '', host: '', fehler: ST.tunnel.fehler || '' };
    const c = tls.connect(relayOpts(a));
    tun = c; let buf = '', alive = Date.now();
    const ping = setInterval(() => { if (Date.now() - alive > 75000) { c.destroy(new Error('Relay antwortet nicht mehr')); } else c.write('PING\n'); }, 30000);
    c.setNoDelay(true);
    c.on('secureConnect', () => c.write('HV-TUNNEL 1 ' + S.token + '\n'));
    c.on('data', d => {
      alive = Date.now(); buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const z = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        const t = z.split(' ');
        if (t[0] === 'OK') { ST.tunnel = { st: 'verbunden', seit: new Date().toISOString(), host: t[1] || '', fehler: '' }; tunPause = 5000; log('Tunnel: verbunden mit ' + a.host + ' als ' + (t[1] || '?')); }
        else if (t[0] === 'NEIN') { ST.tunnel.fehler = 'Relay lehnt ab: ' + t.slice(1).join(' '); c.destroy(); }
        else if (t[0] === 'NEU') daten(a, t[1], t[2], t[3]);
        else if (t[0] === 'PING') c.write('PONG\n');
      }
    });
    c.on('error', e => { ST.tunnel.fehler = e.message; });
    c.on('close', () => {
      clearInterval(ping); if (tun === c) tun = null;
      if (!tunAn) { ST.tunnel = { st: 'aus', seit: '', host: '', fehler: '' }; return; }
      ST.tunnel.st = 'getrennt'; ST.tunnel.seit = '';
      tunTimer = setTimeout(tunnelStart, tunPause); tunPause = Math.min(tunPause * 2, 120000);
    });
  }
  /* Datenverbindung: eine öffentliche Verbindung, vom Relay durchgereicht */
  function daten(a, id, ip, art) {
    if (!/^[a-f0-9]{32}$/.test(id || '')) return;
    const d = tls.connect(relayOpts(a));
    d.on('secureConnect', () => {
      d.write('HV-DATEN ' + id + '\n');
      d.hvTunnel = true; d.hvIp = String(ip || '').slice(0, 64);
      if (art === 'https') { if (httpsSrv && certPasst()) httpsSrv.emit('connection', d); else d.destroy(); }
      else { if (!httpSrv) httpSrv = http.createServer(plain); httpSrv.emit('connection', d); }
    });
    d.on('error', () => {});
  }
  function tunnelStop() { tunAn = false; clearTimeout(tunTimer); if (tun) tun.destroy(); tun = null; ST.tunnel = { st: 'aus', seit: '', host: '', fehler: '' }; }

  /* --- DynDNS: Aufruf der Update-Adresse, wenn sich die öffentliche Adresse ändert --- */
  let dynTimer = null;
  async function dyndns(force) {
    if (!S.dyndns || S.modus !== 'direkt') return;
    try {
      const ip = (await (await fetch('https://api.ipify.org')).text()).trim();
      if (!force && ip === ST.dyndns.ip) return;
      const u = String(S.dyndns).replace(/<ipaddr>|<ip>|\{ip\}/gi, encodeURIComponent(ip));
      const url = new URL(u), h = {};
      if (url.username) { h.Authorization = 'Basic ' + Buffer.from(decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password)).toString('base64'); url.username = ''; url.password = ''; }
      const r = await fetch(url, { headers: Object.assign({ 'User-Agent': 'Hausverwaltung-DynDNS/1.0' }, h) }), t = (await r.text()).trim().slice(0, 120);
      ST.dyndns = { ip, datum: new Date().toISOString(), fehler: r.ok && !/^(badauth|nohost|notfqdn|abuse|911|badagent)/i.test(t) ? '' : (r.status + ' ' + t) };
      log('DynDNS: ' + ip + ' gemeldet (' + (ST.dyndns.fehler || t) + ')'); saveSt();
    } catch (e) { ST.dyndns.fehler = e.message; saveSt(); }
  }

  /* --- Start, Umschalten, Erneuern --- */
  let erneuerTimer = null;
  async function anwenden() {
    stoppeListener(); tunnelStop(); clearInterval(dynTimer);
    ST.fehler = ST.fehler && /Port/.test(ST.fehler) ? '' : ST.fehler;
    if (S.modus === 'direkt') {
      await starteHttp(); await starteHttps();
      if (S.dyndns) { dyndns(true); dynTimer = setInterval(() => dyndns(false), Math.max(2, +S.dyndnsMin || 10) * 60e3); dynTimer.unref(); }
    } else if (S.modus === 'tunnel') { ladeZert(); tunnelStart(); }
    ST.cert = certInfo();
  }
  async function pruefeErneuerung() {
    if (S.modus === 'aus' || !okDomain(S.domain)) return;
    const c = certInfo();
    if (c && c.namen.includes(S.domain) && c.tage > 30) return;
    const letzte = Date.parse(ST.letzteBestellung || 0) || 0;
    if (ST.fehler && Date.now() - letzte < 6 * 3600e3) return; // nach Fehler höchstens alle 6 Stunden
    if (S.modus === 'tunnel' && ST.tunnel.st !== 'verbunden') return;
    try { await bestellen('System'); if (S.modus === 'direkt' && !lauschtHttps) await starteHttps(); } catch (e) { /* steht in ST.fehler */ }
  }
  function start() {
    anwenden().then(() => setTimeout(pruefeErneuerung, 20000).unref()).catch(e => log('Zugang: ' + e.message));
    erneuerTimer = setInterval(pruefeErneuerung, 6 * 3600e3); erneuerTimer.unref();
  }
  function setzen(neu, wer) {
    const n = Object.assign({}, S);
    for (const k of Object.keys(DEF)) if (neu[k] !== undefined) n[k] = typeof DEF[k] === 'number' ? (+neu[k] || DEF[k]) : String(neu[k]).trim();
    n.domain = n.domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!['aus', 'direkt', 'tunnel'].includes(n.modus)) throw new Error('Unbekannte Betriebsart.');
    if (!['live', 'test'].includes(n.ca)) n.ca = 'live';
    if (n.modus !== 'aus' && !okDomain(n.domain)) throw new Error('Bitte eine gültige Adresse eintragen, z. B. verwaltung.meinefirma.de.');
    if (n.mail && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(n.mail)) throw new Error('Die E-Mail-Adresse für Let\'s Encrypt ist ungültig.');
    if (neu.token === '' && S.token) n.token = S.token; // leeres Feld lässt den Schlüssel stehen
    if (n.modus === 'tunnel' && !/^[^:\s]+(:\d+)?$/.test(n.relay)) throw new Error('Relay-Adresse fehlt (z. B. relay.zentrale.de:7443).');
    if (n.modus === 'tunnel' && !n.token) throw new Error('Zugangsschlüssel für das Relay fehlt.');
    if (n.dyndns && !/^https?:\/\//.test(n.dyndns)) throw new Error('Die DynDNS-Adresse muss mit http:// oder https:// beginnen.');
    const domainNeu = n.domain !== S.domain;
    S = n; write(F, S);
    audit(wer || 'System', 'zugang geändert', S.modus + ' ' + S.domain);
    if (domainNeu) ST.fehler = '';
    return anwenden().then(() => { setTimeout(pruefeErneuerung, 3000).unref(); return status(); });
  }
  function status() {
    const c = certInfo();
    return {
      modus: S.modus, domain: S.domain, mail: S.mail, ca: S.ca, caUrl: S.caUrl, httpsPort: S.httpsPort, aussenPort: S.aussenPort, httpPort: S.httpPort,
      relay: S.relay, tokenGesetzt: !!S.token, relayCa: S.relayCa, dyndns: S.dyndns ? S.dyndns.replace(/\/\/([^:@/]+):([^@/]+)@/, '//$1:•••@') : '', dyndnsMin: S.dyndnsMin,
      cert: c, certPasst: certPasst(), bestellt: ST.letzteBestellung, fehler: ST.fehler, lauscht: ST.lauscht.slice(), tunnel: Object.assign({}, ST.tunnel), dyndnsStand: Object.assign({}, ST.dyndns),
      url: url(), laeuft: !!busy
    };
  }
  const url = () => (S.modus !== 'aus' && S.domain && certPasst()) ? 'https://' + S.domain + aussenSuffix() : '';
  function aussenSuffix() { const p = +S.aussenPort || +S.httpsPort || 443; return S.modus === 'direkt' && p !== 443 ? ':' + p : ''; }
  return { start, setzen, status, bestellen, challenge, url, einstellungen: () => Object.assign({}, S), _intern: { csrDer, acmeClient, okDomain } };
}

module.exports = { create, csrDer, acmeClient, CA };
