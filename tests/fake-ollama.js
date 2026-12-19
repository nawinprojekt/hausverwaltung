'use strict';
/* Nachgebaute Ollama-Schnittstelle für Tests: /api/tags, /api/ps, /api/chat (Werkzeuge, JSON), /api/generate (Entladen), /api/pull.
   Protokolliert, wie viele Modelle gleichzeitig geladen waren (maxGeladen muss 1 bleiben). */
const http = require('http'), port = (require.main === module && +process.argv[2]) || 18434;
const inst = new Set(((require.main === module && process.argv[3]) || 'qwen2.5:3b,qwen2.5:7b,qwen2.5:14b').split(',')), geladen = new Set(); let maxGeladen = 0; const log = [];
const send = (res, c, j) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    let j = {}; try { j = JSON.parse(b || '{}'); } catch (e) { /* */ }
    const p = req.url.split('?')[0]; log.push(req.method + ' ' + p + (j.model ? ' ' + j.model : '') + (j.keep_alive !== undefined ? ' keep=' + j.keep_alive : ''));
    if (p === '/test/log') return send(res, 200, { log, maxGeladen, geladen: [...geladen], inst: [...inst] });
    if (p === '/api/version') return send(res, 200, { version: '0.0.0-test' });
    if (p === '/api/tags') return send(res, 200, { models: [...inst].map(name => ({ name })) });
    if (p === '/api/ps') return send(res, 200, { models: [...geladen].map(name => ({ name })) });
    if (p === '/api/generate') { if (j.keep_alive === 0) geladen.delete(j.model); return send(res, 200, { done: true }); }
    if (p === '/api/pull') { setTimeout(() => { inst.add(j.model); send(res, 200, { status: 'success' }); }, 300); return; }
    if (p === '/api/chat') {
      if (!inst.has(j.model)) return send(res, 404, { error: 'model "' + j.model + '" not found, try pulling it first' });
      geladen.add(j.model); maxGeladen = Math.max(maxGeladen, geladen.size);
      const ms = j.messages || [], last = ms[ms.length - 1] || {}, u = String(last.content || '');
      const out = m => send(res, 200, Object.assign({ model: j.model, message: Object.assign({ role: 'assistant', content: '' }, m), done: true, eval_count: 40, eval_duration: 800e6 }));
      if (last.role === 'tool') return out({ content: 'Zusammenfassung (' + j.model + '): ' + u.slice(0, 160) });
      if (j.tools && j.tools.length && /heute|zu tun/i.test(u) && j.tools.some(t => t.function.name === 'ueberblick')) return out({ tool_calls: [{ function: { name: 'ueberblick', arguments: {} } }] });
      if (j.format === 'json') {
        if (/Gebuchtes Konto/.test(u)) { const k = /Gebuchtes Konto: (.*)/.exec(u)[1], tx = (u.split('Rechnungstext (Auszug):\n')[1] || '').split('\n\nKonten')[0], strom = /strom/i.test(tx); return out({ content: JSON.stringify(strom && !/strom/i.test(k) ? { passt: false, grund: 'Der Text nennt Allgemeinstrom, gebucht ist ' + k + '.', konto: (/^(\d+ Allgemeinstrom)$/m.exec(u) || [])[1] || '' } : { passt: true, grund: 'passt' }) }); }
        if (/Eingangsrechnung einem Objekt und einem Konto/.test(u)) { const sec = n => (u.split(n + ':\n')[1] || '').split('\n\n')[0].split('\n').filter(Boolean); const ob = sec('Objekte'), ko = sec('Konten'), t = u.toLowerCase();
          const o = ob.find(x => t.includes(x.split(',')[0].toLowerCase())) || '', k = ko.find(x => /wartung|instand/i.test(x) && /wartung|heizung/.test(t)) || ko.find(x => /strom/i.test(x) && /strom/.test(t)) || '';
          return out({ content: '```json\n' + JSON.stringify({ objekt: o, konto: k, grund: 'nach Rechnungstext' }) + '\n```' }); }
        if (/Welche dieser Anleitungen/.test(u)) { const ids = [...u.matchAll(/^([\w:|äöüÄÖÜß .&-]+): /gm)].map(x => x[1]); return out({ content: JSON.stringify({ id: /geld|miete|abbuch/i.test(u) && ids.includes('lastschrift') ? 'lastschrift' : ids[0] || '' }) }); }
        return out({ content: '{}' });
      }
      return out({ content: 'Ja, ich bin bereit. (' + j.model + ')' });
    }
    send(res, 404, { error: 'unbekannt' });
  });
}).listen(port, '127.0.0.1', () => console.log('fake-ollama ' + port));
