#!/usr/bin/env node
'use strict';
/* Hausverwaltung – Relay für den Tunnel (läuft auf dem Server der Zentrale). Node 20 oder neuer, keine Pakete.
   Verwaltungen ohne eigene Adresse halten von ihrem Server eine ausgehende Verbindung hierher. Das Relay nimmt
   Verbindungen aus dem Internet an, liest nur den Servernamen (SNI bei HTTPS, Host-Zeile bei HTTP) und reicht die
   Bytes unverändert an den passenden Server durch. Die Verschlüsselung endet erst beim Kunden: Das Relay kennt keinen
   Schlüssel und sieht keine Inhalte, keine Passwörter, keine Daten.

   Start:          node relay.js                     (Einstellungen in relay.json neben dieser Datei, siehe LIESMICH.md)
   Kunde anlegen:  node relay.js kunde-anlegen <name> <host> [weitere Hosts …]   → zeigt den Zugangsschlüssel einmal an
   Kunden:         node relay.js kunden
   Kunde sperren:  node relay.js kunde-sperren <name>
   Eigene Namen:   "lokal": { "zentrale.example.de": { "https": 8443, "http": 8080 } } reicht Verbindungen für die
                   Zentrale an Dienste auf diesem Rechner weiter (Zentrale und Relay teilen sich Port 443 und 80).
   Kunden legt auch die Zentrale an (zentrale.js schreibt relay.json); ein laufendes Relay liest die Datei nach. */

const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.HV_RELAY || path.join(__dirname, 'relay.json');
const DEF = { steuerPort: 7443, httpsPort: 443, httpPort: 80, bind: '0.0.0.0', tlsKey: 'relay.key', tlsCert: 'relay.crt', kunden: [], lokal: {}, protokoll: 'relay.log' };
let C = Object.assign({}, DEF, (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return {}; } })());
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(C, null, 1)); fs.renameSync(FILE + '.tmp', FILE); };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rel = f => path.resolve(path.dirname(FILE), f);
function log(m) { const z = new Date().toISOString() + ' ' + m; console.log(z); try { fs.appendFileSync(rel(C.protokoll), z + '\n'); } catch (e) { /* egal */ } }

/* ---------- Befehle ---------- */
const arg = process.argv.slice(2);
if (arg[0] === 'kunde-anlegen') {
  const name = arg[1], hosts = arg.slice(2).map(h => h.toLowerCase());
  if (!name || !hosts.length || hosts.some(h => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h))) { console.error('Aufruf: node relay.js kunde-anlegen <name> <host> [weitere Hosts]'); process.exit(1); }
  const belegt = hosts.find(h => (C.lokal || {})[h] || C.kunden.some(k => k.name !== name && k.hosts.includes(h)));
  if (belegt) { console.error('Host ' + belegt + ' gehört schon einem anderen Kunden.'); process.exit(1); }
  const tok = crypto.randomBytes(24).toString('base64url');
  C.kunden = C.kunden.filter(k => k.name !== name).concat([{ name, hosts, token: sha(tok), angelegt: new Date().toISOString().slice(0, 10), gesperrt: false }]);
  save();
  console.log('Kunde ' + name + ' angelegt für ' + hosts.join(', '));
  console.log('Zugangsschlüssel (nur jetzt sichtbar, in der Software unter Zugang von außen › Tunnel eintragen):');
  console.log(tok);
  process.exit(0);
}
if (arg[0] === 'kunden') { C.kunden.forEach(k => console.log(k.name.padEnd(24) + (k.gesperrt ? 'GESPERRT ' : '') + k.hosts.join(', '))); process.exit(0); }
if (arg[0] === 'kunde-sperren') { const k = C.kunden.find(x => x.name === arg[1]); if (!k) { console.error('Unbekannt.'); process.exit(1); } k.gesperrt = true; save(); console.log('Gesperrt: ' + k.name + ' (der laufende Relay übernimmt das beim nächsten Verbindungsaufbau)'); process.exit(0); }
if (arg[0]) { console.error('Unbekannter Befehl: ' + arg[0]); process.exit(1); }

/* ---------- Servername aus der ersten Nachricht lesen ---------- */
/* TLS ClientHello → SNI. Gibt den Namen zurück, null bei „noch zu wenig Daten“, '' wenn keiner zu finden ist. */
function sni(b) {
  if (b.length < 5) return null;
  if (b[0] !== 0x16) return '';
  const recLen = b.readUInt16BE(3); if (b.length < 5 + recLen) return recLen > 16384 ? '' : null;
  let p = 5; if (b[p] !== 0x01) return '';
  p += 4 + 2 + 32; // Handshake-Kopf, Version, Zufall
  if (p >= b.length) return '';
  p += 1 + b[p]; // Session-ID
  if (p + 2 > b.length) return '';
  p += 2 + b.readUInt16BE(p); // Cipher-Suites
  if (p >= b.length) return '';
  p += 1 + b[p]; // Kompression
  if (p + 2 > b.length) return '';
  const end = p + 2 + b.readUInt16BE(p); p += 2;
  while (p + 4 <= end && p + 4 <= b.length) {
    const typ = b.readUInt16BE(p), len = b.readUInt16BE(p + 2); p += 4;
    if (typ === 0 && p + 5 <= b.length) {
      let q = p + 2; const lim = p + len;
      while (q + 3 <= lim) { const t = b[q], l = b.readUInt16BE(q + 1); q += 3; if (t === 0) return b.slice(q, q + l).toString('ascii').toLowerCase(); q += l; }
      return '';
    }
    p += len;
  }
  return '';
}
function hostZeile(b) {
  const s = b.toString('latin1'), e = s.indexOf('\r\n\r\n');
  if (e < 0) return b.length > 8192 ? '' : null;
  const m = /\r\nhost:\s*([^\r\n:]+)/i.exec(s.slice(0, e)); return m ? m[1].trim().toLowerCase() : '';
}

/* ---------- Tunnel der Kunden ---------- */
const TUN = new Map();      // host → { sock, kunde }
const WARTE = new Map();    // id → { sock, buf, timer }
function kundeZu(tok) { const h = sha(tok); return C.kunden.find(k => !k.gesperrt && k.token.length === h.length && crypto.timingSafeEqual(Buffer.from(k.token), Buffer.from(h))); }
function steuer(c) {
  let buf = Buffer.alloc(0), art = null, kunde = null;
  const ip = String(c.remoteAddress || '').replace(/^::ffff:/, '');
  c.setTimeout(20000, () => { if (!art) c.destroy(); });
  c.on('error', () => {});
  c.on('data', function an(d) {
    if (art) return;
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf(10); if (i < 0) { if (buf.length > 512) c.destroy(); return; }
    const z = buf.slice(0, i).toString('utf8').trim().split(' '), rest = buf.slice(i + 1);
    if (z[0] === 'HV-TUNNEL') {
      kunde = kundeZu(z[2] || '');
      if (!kunde) { log('Tunnel abgelehnt von ' + ip); c.end('NEIN unbekannter Schlüssel\n'); return; }
      art = 'tunnel'; c.setTimeout(0); c.removeListener('data', an);
      kunde.hosts.forEach(h => { const alt = TUN.get(h); if (alt && alt.sock !== c) alt.sock.destroy(); TUN.set(h, { sock: c, kunde }); });
      c.write('OK ' + kunde.hosts[0] + '\n'); log('Tunnel offen: ' + kunde.name + ' (' + ip + ')');
      let lb = '';
      c.on('data', x => { lb += x.toString('utf8'); let j; while ((j = lb.indexOf('\n')) >= 0) { const l = lb.slice(0, j).trim(); lb = lb.slice(j + 1); if (l === 'PING') c.write('PONG\n'); } if (lb.length > 1024) lb = ''; });
      const ping = setInterval(() => c.write('PING\n'), 30000);
      c.on('close', () => { clearInterval(ping); kunde.hosts.forEach(h => { const t = TUN.get(h); if (t && t.sock === c) TUN.delete(h); }); log('Tunnel zu: ' + kunde.name); });
    } else if (z[0] === 'HV-DATEN') {
      const w = WARTE.get(z[1] || '');
      if (!w) { c.destroy(); return; }
      art = 'daten'; c.setTimeout(0); c.removeListener('data', an); WARTE.delete(z[1]); clearTimeout(w.timer);
      if (rest.length) w.sock.write(rest);
      c.write(w.buf); w.sock.resume();
      w.sock.pipe(c); c.pipe(w.sock);
      const zu = () => { w.sock.destroy(); c.destroy(); };
      w.sock.on('close', zu); c.on('close', zu); w.sock.on('error', zu);
    } else c.destroy();
  });
}

/* ---------- Öffentliche Ports ---------- */
function oeffentlich(artName, lesen) {
  return net.createServer(s => {
    let buf = Buffer.alloc(0);
    const ip = String(s.remoteAddress || '').replace(/^::ffff:/, '');
    s.on('error', () => {});
    s.setTimeout(10000, () => s.destroy());
    s.on('data', function an(d) {
      buf = Buffer.concat([buf, d]);
      const host = lesen(buf); if (host === null) return;
      s.removeListener('data', an); s.pause(); s.setTimeout(0);
      const lok = host && (C.lokal || {})[host], lp = lok && +lok[artName];
      if (lp) { // eigener Dienst auf diesem Rechner (Zentrale)
        const z = net.connect(lp, '127.0.0.1', () => { z.write(buf); s.resume(); s.pipe(z); z.pipe(s); });
        const zu = () => { s.destroy(); z.destroy(); };
        z.on('error', zu); z.on('close', zu); s.on('close', zu);
        return;
      }
      const t = host && TUN.get(host);
      if (!t) {
        if (artName === 'http') s.end('HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nDiese Hausverwaltung ist gerade nicht erreichbar.\r\n');
        else s.destroy();
        return;
      }
      const id = crypto.randomBytes(16).toString('hex');
      WARTE.set(id, { sock: s, buf, timer: setTimeout(() => { WARTE.delete(id); s.destroy(); }, 15000) });
      t.sock.write('NEU ' + id + ' ' + ip + ' ' + artName + '\n');
    });
  });
}

/* Steuerport erst, wenn das Zertifikat da ist (die Zentrale holt es womöglich gerade über Port 80); Erneuerung ohne Neustart */
let steuerSrv = null;
function tlsLaden() {
  let o; try { o = { key: fs.readFileSync(rel(C.tlsKey)), cert: fs.readFileSync(rel(C.tlsCert)) }; } catch (e) { return false; }
  if (steuerSrv) { try { steuerSrv.setSecureContext(o); log('Relay: Zertifikat neu geladen'); } catch (e) { log('Relay: Zertifikat unbrauchbar: ' + e.message); } return true; }
  steuerSrv = tls.createServer(o, steuer);
  steuerSrv.on('tlsClientError', () => {});
  steuerSrv.listen(C.steuerPort, C.bind, () => log('Relay: Steuerverbindungen auf Port ' + C.steuerPort));
  return true;
}
if (!tlsLaden()) {
  log('Relay: Zertifikat ' + rel(C.tlsCert) + ' fehlt noch – Steuerport startet, sobald es da ist');
  const w = setInterval(() => { if (tlsLaden()) clearInterval(w); }, 15000);
}
fs.watchFile(rel(C.tlsCert), { interval: 30000 }, (a, b) => { if (steuerSrv && a.mtimeMs !== b.mtimeMs) setTimeout(tlsLaden, 2000); });
oeffentlich('https', sni).listen(C.httpsPort, C.bind, () => log('Relay: HTTPS-Weiterleitung auf Port ' + C.httpsPort));
oeffentlich('http', hostZeile).listen(C.httpPort, C.bind, () => log('Relay: HTTP-Weiterleitung auf Port ' + C.httpPort + ' (nur Zertifikatsprüfung und Umleitung)'));
fs.watchFile(FILE, { interval: 5000 }, () => { try { const n = JSON.parse(fs.readFileSync(FILE, 'utf8')); C.kunden = n.kunden || []; C.lokal = n.lokal || {}; TUN.forEach((t, h) => { const k = C.kunden.find(x => x.name === t.kunde.name); if (!k || k.gesperrt || !k.hosts.includes(h)) t.sock.destroy(); }); log('Kundenliste neu geladen (' + C.kunden.length + ')'); } catch (e) { /* halbe Datei */ } });
module.exports = { sni, hostZeile };
