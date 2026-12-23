'use strict';
/* Nachgebauter whisper-server für Tests (echter: whisper.cpp, siehe server/LIESMICH.md Abschnitt 29).
   POST /inference (whisper.cpp) und POST /v1/audio/transcriptions (OpenAI-Schnittstelle) nehmen multipart/form-data mit einer WAV-Datei
   und antworten {text:'Testtext Teil N (D Sekunden)'}; /test/log zeigt, was ankam. Aufruf: node tests/fake-whisper.js [Port] (Vorgabe 18178) */
const http = require('http'), port = (require.main === module && +process.argv[2]) || 18178, log = []; let n = 0;
function felder(body, ct) {
  const m = /boundary=(.+)$/.exec(ct || ''); if (!m) return { f: {}, datei: null };
  const b = Buffer.from('--' + m[1].replace(/^"|"$/g, '')), f = {}; let datei = null, p = body.indexOf(b);
  while (p >= 0) {
    const q = body.indexOf(b, p + b.length); if (q < 0) break;
    const teil = body.slice(p + b.length + 2, q - 2), he = teil.indexOf('\r\n\r\n'); if (he < 0) break;
    const kopf = teil.slice(0, he).toString('utf8'), inhalt = teil.slice(he + 4), nm = /name="([^"]+)"/.exec(kopf);
    if (nm) { if (/filename=/.test(kopf)) datei = { name: nm[1], typ: (/Content-Type: (.+)/i.exec(kopf) || [])[1] || '', daten: inhalt }; else f[nm[1]] = inhalt.toString('utf8'); }
    p = q;
  }
  return { f, datei };
}
const srv = http.createServer((req, res) => {
  const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
    const body = Buffer.concat(ch), p = req.url.split('?')[0], send = (c, j) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (p === '/test/log') return send(200, { log, n });
    if (req.method === 'GET') return send(200, { ok: true, fake: 'whisper' });
    if (p !== '/inference' && p !== '/v1/audio/transcriptions') return send(404, { error: 'unbekannt ' + p });
    const { f, datei } = felder(body, req.headers['content-type']);
    if (!datei || datei.daten.slice(0, 4).toString('latin1') !== 'RIFF') return send(400, { error: 'keine WAV-Datei' });
    const rate = datei.daten.readUInt32LE(24), bytes = datei.daten.length - 44, sek = Math.round(bytes / (rate * 2));
    n++; log.push({ pfad: p, sprache: f.language || '', format: f.response_format || '', modell: f.model || '', rate, sek, auth: req.headers.authorization ? 'ja' : 'nein' });
    const still = datei.daten.slice(44, 44 + Math.min(bytes, 4000)).every(x => x === 0);
    send(200, { text: still ? '[BLANK_AUDIO]' : 'Testtext Teil ' + n + ' (' + sek + ' Sekunden)' });
  });
});
srv.listen(port, '127.0.0.1', () => { if (require.main === module) console.log('fake-whisper auf http://127.0.0.1:' + port); });
module.exports = srv;
