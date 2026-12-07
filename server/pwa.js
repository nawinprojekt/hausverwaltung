'use strict';
/* PWA (App aufs Handy) und Web Push ohne fremde Pakete.
   - manifest(), sw(), icon(size): die drei Dateien, die ein Browser für „Zum Startbildschirm hinzufügen“ braucht
   - vapidKeys(): Schlüsselpaar für Web Push (einmal erzeugen, in data/secret.json ablegen)
   - send(sub, payload, keys, subject): eine Nachricht an ein Gerät (RFC 8291 aes128gcm, RFC 8292 VAPID) */
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const zlib = require('zlib');

const b64u = b => Buffer.from(b).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const unb64u = s => { s = String(s || ''); return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4), 'base64'); };

function manifest(name, color) {
  return JSON.stringify({
    name: name || 'Hausverwaltung', short_name: (name || 'Hausverwaltung').slice(0, 12), start_url: '/', scope: '/', display: 'standalone',
    background_color: '#f4f5f7', theme_color: color || '#1f5fbf', lang: 'de', description: 'Hausverwaltung mit Wissen – Objekte, Mieter, Zahlungen, Tickets',
    icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
  });
}

function sw() {
  return `/* Hausverwaltung – Service Worker: Startseite für die App-Installation vorhalten, Push-Nachrichten anzeigen */
const C='hv-shell-v2';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(l=>Promise.all(l.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
 if(u.pathname==='/'||u.pathname==='/index.html'||/^\\/icon-\\d+\\.png$/.test(u.pathname)||u.pathname==='/manifest.webmanifest'){
  e.respondWith(fetch(e.request).then(r=>{if(r.ok&&r.type==='basic'){const c=r.clone();caches.open(C).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request).then(r=>r||new Response('Keine Verbindung zum Server.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}}))))}});
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(x){d={body:e.data?e.data.text():''}}
 e.waitUntil(self.registration.showNotification(d.title||'Hausverwaltung',{body:d.body||'',icon:'/icon-192.png',badge:'/icon-192.png',data:{url:d.url||'/'},tag:d.tag||undefined,renotify:!!d.tag}))});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=(e.notification.data&&e.notification.data.url)||'/';
 e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>{for(const c of l){if('focus' in c){if(c.navigate)c.navigate(url);return c.focus()}}return clients.openWindow(url)}))});
`;
}

/* Ein einfaches Haus-Symbol als PNG, ohne Grafikbibliothek: Pixel rechnen, zlib packen */
const ICONS = {};
function icon(size, color) {
  const key = size + '|' + (color || '');
  if (ICONS[key]) return ICONS[key];
  const s = size, bg = hex(color || '#1f5fbf'), fg = [255, 255, 255];
  const raw = Buffer.alloc((s * 4 + 1) * s);
  const inHouse = (x, y) => {
    const u = x / s, v = y / s;
    if (v >= 0.5 && v <= 0.8 && u >= 0.3 && u <= 0.7) { return !(u >= 0.45 && u <= 0.55 && v >= 0.62); } // Körper mit Tür
    if (v >= 0.24 && v < 0.5) { const w = (v - 0.24) / 0.26 * 0.3; return u >= 0.5 - w && u <= 0.5 + w; } // Dach
    return false;
  };
  for (let y = 0; y < s; y++) {
    raw[y * (s * 4 + 1)] = 0;
    for (let x = 0; x < s; x++) {
      const o = y * (s * 4 + 1) + 1 + x * 4, c = inHouse(x, y) ? fg : bg;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255;
    }
  }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(s, 0); ihdr.writeUInt32BE(s, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  ICONS[key] = png; return png;
}
function hex(h) { const m = /^#?([0-9a-f]{6})$/i.exec(h); if (!m) return [31, 95, 191]; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
let CRC; function crc32(b) { if (!CRC) { CRC = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c; } } let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }

/* ---- Web Push ---- */
function vapidKeys() { const e = crypto.createECDH('prime256v1'); e.generateKeys(); return { pub: b64u(e.getPublicKey()), priv: b64u(e.getPrivateKey()) }; }
function privKey(keys) {
  const p = unb64u(keys.pub);
  return crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(p.slice(1, 33)), y: b64u(p.slice(33, 65)), d: b64u(unb64u(keys.priv)) }, format: 'jwk' });
}
function jwt(aud, sub, keys) {
  const h = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })), p = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub }));
  const sig = crypto.sign('sha256', Buffer.from(h + '.' + p), { key: privKey(keys), dsaEncoding: 'ieee-p1363' });
  return h + '.' + p + '.' + b64u(sig);
}
function encrypt(payload, p256dh, auth) {
  const ua = unb64u(p256dh), authS = unb64u(auth);
  if (ua.length !== 65 || authS.length !== 16) throw new Error('Push-Schlüssel des Geräts ungültig');
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const local = e.getPublicKey(), shared = e.computeSecret(ua);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authS, Buffer.concat([Buffer.from('WebPush: info\0'), ua, local]), 32));
  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const enc = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([local.length]), local, enc]);
}
/* Rückgabe: {ok, status, gone} – gone = Gerät hat das Abo gekündigt (404/410), Eintrag löschen */
function send(sub, payload, keys, subject, ttl) {
  return new Promise(resolve => {
    try {
      const u = new URL(sub.endpoint), body = encrypt(JSON.stringify(payload), sub.keys.p256dh, sub.keys.auth), t = jwt(u.origin, subject, keys);
      const req = (u.protocol === 'http:' ? http : https).request(u, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', 'Content-Length': body.length, TTL: String(ttl || 86400), Urgency: 'normal', Authorization: 'vapid t=' + t + ', k=' + keys.pub } }, res => {
        res.resume(); res.on('end', () => resolve({ ok: res.statusCode < 300, status: res.statusCode, gone: res.statusCode === 404 || res.statusCode === 410 }));
      });
      req.on('error', e => resolve({ ok: false, status: 0, error: e.message }));
      req.setTimeout(15000, () => { req.destroy(); resolve({ ok: false, status: 0, error: 'Zeitüberschreitung' }); });
      req.end(body);
    } catch (e) { resolve({ ok: false, status: 0, error: e.message }); }
  });
}

module.exports = { manifest, sw, icon, vapidKeys, send, encrypt, jwt };
