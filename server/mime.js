'use strict';
/* E-Mail-Aufbau (MIME) für den Versand über SMTP und Microsoft Graph: Textteil plus Anhänge, zum Beispiel die E-Rechnung
   als XRechnung-XML und als ZUGFeRD-PDF. Anhänge kommen von der App als Base64 ([{ name, type, b64 }]) und werden hier
   geprüft: höchstens 10 Stück, zusammen höchstens 15 MB, Dateiname ohne Pfad und Steuerzeichen, Inhaltstyp in gültiger Form. */
const crypto = require('crypto');
const MAX_ANH = 10, MAX_BYTES = 15 * 1048576;

function b64Lines(buf) { return buf.toString('base64').replace(/.{76}/g, '$&\r\n'); }

/* Kopfzeilen mit Umlauten (Betreff, Absendername): RFC 2047, in Stücke zu höchstens 45 Byte */
function encWord(s) {
  s = String(s || '');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const out = []; let cur = '';
  for (const ch of s) { if (Buffer.byteLength(cur + ch) > 45) { out.push(cur); cur = ''; } cur += ch; }
  if (cur) out.push(cur);
  return out.map(x => '=?UTF-8?B?' + Buffer.from(x).toString('base64') + '?=').join('\r\n ');
}

/* Dateiname ohne Pfadteile, Anführungszeichen und Steuerzeichen; höchstens 120 Zeichen */
function dateiname(s) {
  s = String(s || '').replace(/[\\/]+/g, ' ').replace(/[\u0000-\u001f\u007f"]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return s || 'anhang.bin';
}

/* Anhänge prüfen und vereinheitlichen; wirft einen Fehler mit verständlichem Text */
function anhaenge(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error('Anhänge müssen als Liste kommen.');
  if (list.length > MAX_ANH) throw new Error('Höchstens ' + MAX_ANH + ' Anhänge je E-Mail.');
  let sum = 0;
  return list.map(a => {
    if (!a || typeof a !== 'object') throw new Error('Ein Anhang ist unvollständig.');
    const name = dateiname(a.name), b64 = String(a.b64 || '').replace(/\s+/g, '');
    if (!b64 || b64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new Error('Anhang „' + name + '“ ist nicht Base64-kodiert.');
    const bytes = Buffer.from(b64, 'base64'); sum += bytes.length;
    if (sum > MAX_BYTES) throw new Error('Die Anhänge sind zusammen größer als 15 MB.');
    const type = /^[\w.+-]+\/[\w.+-]+$/.test(String(a.type || '')) ? String(a.type) : 'application/octet-stream';
    return { name, type, b64: bytes.toString('base64') };
  });
}

/* Dateiname im Kopf: ASCII direkt in Anführungszeichen, sonst nach RFC 2231 */
function fnParam(name) { return /^[\x20-\x7e]*$/.test(name) ? 'filename="' + name + '"' : "filename*=UTF-8''" + encodeURIComponent(name); }

/* Die ganze Nachricht: m = { from, fromName, replyTo, to[], cc[], bcc[], subject, body, att[] } */
function buildMime(m) {
  const dom = String(m.from).split('@')[1] || 'localhost', att = Array.isArray(m.att) ? m.att : [];
  const head = [
    'From: ' + (m.fromName ? encWord(m.fromName) + ' ' : '') + '<' + m.from + '>',
    m.to.length ? 'To: ' + m.to.join(', ') : '',
    m.cc.length ? 'Cc: ' + m.cc.join(', ') : '',
    m.replyTo ? 'Reply-To: ' + m.replyTo : '',
    'Subject: ' + encWord(m.subject),
    'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
    'Message-ID: <' + crypto.randomBytes(8).toString('hex') + '@' + dom + '>',
    'MIME-Version: 1.0'
  ].filter(Boolean);
  const text = b64Lines(Buffer.from(String(m.body || '').replace(/\r?\n/g, '\r\n'), 'utf8'));
  if (!att.length) return head.concat(['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64']).join('\r\n') + '\r\n\r\n' + text + '\r\n';
  const b = '=_hv_' + crypto.randomBytes(12).toString('hex');
  const parts = ['--' + b, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', text];
  for (const a of att) parts.push('--' + b, 'Content-Type: ' + a.type + '; name="' + a.name.replace(/[^\x20-\x7e]/g, '_') + '"', 'Content-Transfer-Encoding: base64', 'Content-Disposition: attachment; ' + fnParam(a.name), '', b64Lines(Buffer.from(a.b64, 'base64')));
  parts.push('--' + b + '--', '');
  return head.concat(['Content-Type: multipart/mixed; boundary="' + b + '"']).join('\r\n') + '\r\n\r\n' + parts.join('\r\n');
}

module.exports = { buildMime, encWord, b64Lines, anhaenge, dateiname };
