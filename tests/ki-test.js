'use strict';
/* Prüft server/ki.js gegen eine nachgebaute Laufzeit (tests/fake-ollama.js, Port 18434) und eine nachgebaute Cloud (Port 18435). Aufruf: node tests/ki-test.js */
require('./fake-ollama.js');
const Ki = require(process.argv[2] || require('path').join(__dirname, '..', 'server', 'ki.js')), fs = require('fs'), path = require('path'), os = require('os');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) pass++; else fail++; console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); };
const L = Ki.VORGABE_MODELLE.modelle;
/* Modellwahl nach Hardware */
const w = hw => { const r = Ki.waehle(L, hw); return [r.stufe, r.tag && r.tag.id, r.nacht && r.nacht.id]; };
ok(JSON.stringify(w({ ramGB: 8, kerne: 4, vramGB: 0 })) === '[0,null,null]', '8 GB: kein lokales Modell (Cloud empfohlen)', w({ ramGB: 8, kerne: 4 }));
ok(JSON.stringify(w({ ramGB: 16, kerne: 8, vramGB: 0 })) === '[1,"qwen2.5:7b",null]', '16 GB, 8 Kerne: Tagmodell 7b, nachts dasselbe', w({ ramGB: 16, kerne: 8, vramGB: 0 }));
ok(JSON.stringify(w({ ramGB: 32, kerne: 12, vramGB: 0 })) === '[1,"qwen2.5:14b",null]', '32 GB, 12 Kerne: Tag 14b; Nacht nur, wenn größer als Tag', w({ ramGB: 32, kerne: 12, vramGB: 0 }));
ok(JSON.stringify(w({ ramGB: 64, kerne: 16, vramGB: 0 })) === '[2,"qwen2.5:14b","qwen2.5:32b"]', '64 GB, 16 Kerne: Tag 14b, Nacht 32b', w({ ramGB: 64, kerne: 16, vramGB: 0 }));
ok(JSON.stringify(w({ ramGB: 16, kerne: 4, vramGB: 12 })) === '[1,"qwen2.5:14b",null]', '16 GB + 12 GB Grafik: 14b auf der Grafikkarte', w({ ramGB: 16, kerne: 4, vramGB: 12 }));
ok(JSON.stringify(w({ ramGB: 128, kerne: 32, vramGB: 24 })) === '[2,"qwen2.5:14b","llama3.3:70b"]', '128 GB, 24 GB Grafik: Nacht 70b über Arbeitsspeicher', w({ ramGB: 128, kerne: 32, vramGB: 24 }));
/* Fenster */
const d = (h, m) => { const x = new Date(2026, 11, 19, h, m); return x; };
ok(Ki.imFenster(d(1, 30), '01:00', '03:15') && !Ki.imFenster(d(3, 20), '01:00', '03:15') && Ki.imFenster(d(23, 30), '23:00', '02:00') && !Ki.imFenster(d(12, 0), '23:00', '02:00'), 'Nachtfenster auch über Mitternacht');
ok(Math.round(Ki.minBis(d(1, 0), '03:15')) === 135, 'Restminuten im Fenster');
/* Umwandlung der Nachrichten */
const M = [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }, { role: 'assistant', content: '', tool_calls: [{ id: 'a1', name: 'x', input: { q: 1 } }] }, { role: 'tool', tool_call_id: 'a1', name: 'x', content: 'R' }];
const A = Ki.zuAnthropic(M);
ok(A.system === 'S' && A.messages.length === 3 && A.messages[1].content[0].type === 'tool_use' && A.messages[2].content[0].type === 'tool_result' && A.messages[2].content[0].tool_use_id === 'a1', 'Anthropic: System, tool_use, tool_result', A);
const O = Ki.zuOpenAI(M); ok(O[2].tool_calls[0].function.arguments === '{"q":1}' && O[3].tool_call_id === 'a1', 'OpenAI: Werkzeugaufruf und Ergebnis', O);
const OL = Ki.zuOllama(M); ok(OL[2].tool_calls[0].function.arguments.q === 1 && OL[3].role === 'tool', 'Ollama: Werkzeugaufruf und Ergebnis', OL);
ok(Ki.jsonAus('Hier: ```json\n{"a":1}\n```').a === 1 && Ki.jsonAus('nichts') === null, 'JSON aus umrahmter Antwort');
/* Ablauf gegen die nachgebaute Laufzeit */
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kitest-')), hin = [];
  let cfg = { modus: 'lokal', laufzeit: 'http://127.0.0.1:18434', tagModell: 'qwen2.5:3b', nachtModell: 'qwen2.5:14b', nachtVon: '00:00', nachtBis: '23:59' }, lizenz = null;
  const D = { konten: [{ nr: '4100', bez: 'Wartung Heizung' }, { nr: '4200', bez: 'Allgemeinstrom' }], rechnungen: [
    { id: 'r1', lief: 'Stadtwerke', nr: 'S1', betrag: '120', obj: 'Haus A', konto: '4100 Wartung Heizung', zst: 'ok', rtx: 'Abrechnung Allgemeinstrom Treppenhaus' },
    { id: 'r2', lief: 'Heizung Müller', nr: 'H1', betrag: '300', obj: 'Haus A', konto: '4100 Wartung Heizung', zst: 'ok', rtx: 'Wartung der Heizungsanlage' },
    { id: 'r3', lief: 'X', nr: '3', obj: 'Haus A', konto: '', zst: 'vorschlag', rtx: '' }] };
  const K = Ki.create({ dataDir: dir, log: () => {}, cfg: () => cfg, lizenzKi: () => lizenz, daten: () => D, hinweis: x => hin.push(x) });
  await K.messen();
  const r1 = await K.chat({ messages: [{ role: 'user', content: 'Bist du bereit?' }] });
  ok(r1.quelle === 'lokal' && r1.modell === 'qwen2.5:3b' && /bereit/.test(r1.text), 'Tagesanfrage mit dem Tagmodell', r1);
  const r2 = await K.chat({ messages: [{ role: 'user', content: 'Was ist heute zu tun?' }], tools: [{ name: 'ueberblick', description: 'Überblick', parameters: { type: 'object', properties: {} } }] });
  ok(r2.tool_calls.length === 1 && r2.tool_calls[0].name === 'ueberblick' && r2.tool_calls[0].id, 'Werkzeugaufruf kommt einheitlich zurück', r2);
  const par = await Promise.all([1, 2, 3].map(i => K.chat({ messages: [{ role: 'user', content: 'Frage ' + i }] })));
  ok(par.every(x => /bereit/.test(x.text)), 'Gleichzeitige Anfragen laufen nacheinander durch');
  const n = await K.nachtlauf({ jetzt: true });
  ok(n.modell === 'qwen2.5:14b' && n.geprueft === 2 && n.auffaellig.length === 1 && n.auffaellig[0].id === 'r1' && n.auffaellig[0].vorschlag === '4200 Allgemeinstrom', 'Nachtlauf: Nachtmodell prüft zwei Kontierungen, eine auffällig mit Vorschlag', n);
  ok(hin.length === 1 && /1 Kontierung/.test(hin[0].betr) && /Stadtwerke/.test(hin[0].text), 'Auffälligkeit als Hinweis für den Posteingang', hin);
  const n2 = await K.nachtlauf({ jetzt: true }); ok(n2.geprueft === 0 && /Keine neuen/.test(n2.text), 'Geprüftes wird nicht noch einmal geprüft', n2);
  const lg = await new Promise(res => require('http').get('http://127.0.0.1:18434/test/log', r => { let b = ''; r.on('data', c => b += c); r.on('end', () => res(JSON.parse(b))); }));
  ok(lg.maxGeladen === 1 && lg.geladen.length === 0, 'Nie zwei Modelle gleichzeitig geladen; nach der Nacht keins', { max: lg.maxGeladen, geladen: lg.geladen });
  ok(lg.log.some(x => /generate qwen2.5:3b keep=0/.test(x)) && lg.log.some(x => /generate qwen2.5:14b keep=0/.test(x)), 'Tagmodell vor der Nacht entladen, Nachtmodell danach', lg.log.filter(x => /generate/.test(x)));
  const st = await K.status(true);
  ok(Array.isArray(st.installiert) && st.fehlt.length === 0 && st.modelleStat['qwen2.5:3b'].n >= 5 && st.modelleStat['qwen2.5:3b'].tokS === 50, 'Status: installierte Modelle, gemessene Geschwindigkeit', st.modelleStat);
  cfg = Object.assign({}, cfg, { tagModell: 'gibtsnicht:1b' }); const st2 = await K.status(true);
  ok(st2.fehlt.includes('gibtsnicht:1b'), 'Fehlendes Modell wird gemeldet', st2.fehlt);
  let e1 = ''; try { await K.chat({ messages: [{ role: 'user', content: 'x' }] }); } catch (e) { e1 = e.message; } ok(/not found/.test(e1), 'Fehler der Laufzeit kommt an', e1);
  cfg = Object.assign({}, cfg, { tagModell: 'qwen2.5:3b' }); lizenz = 'aus';
  let e2 = null; try { await K.chat({ messages: [{ role: 'user', content: 'x' }] }); } catch (e) { e2 = e; } ok(e2 && e2.code === 'not_granted' && /Lizenz/.test(e2.message), 'Lizenz „aus“ schaltet die KI ab', e2 && e2.message);
  lizenz = 'cloud'; ok(K.quelle().q === 'aus' && /Schlüssel/.test(K.quelle().grund), 'Lizenz „cloud“ ohne Schlüssel: aus mit Grund', K.quelle());
  lizenz = null; cfg = { modus: 'auto', laufzeit: 'http://127.0.0.1:1', tagModell: 'qwen2.5:3b', key: 'k', cloudUrl: 'http://127.0.0.1:18435/v1/messages' };
  /* Cloud über nachgebaute Messages-Schnittstelle */
  const srv = require('http').createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { const j = JSON.parse(b); s.writeHead(200, { 'Content-Type': 'application/json' });
    const last = j.messages[j.messages.length - 1]; s.end(JSON.stringify(Array.isArray(last.content) && last.content[0].type === 'tool_result' ? { content: [{ type: 'text', text: 'fertig: ' + last.content[0].content }], usage: { output_tokens: 5 } } : { content: [{ type: 'text', text: 'ich schaue' }, { type: 'tool_use', id: 'tu1', name: 'ueberblick', input: {} }], usage: { output_tokens: 9 }, hdr: q.headers['x-api-key'] })); }); }).listen(18435);
  const K2 = Ki.create({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kitest-')), log: () => {}, cfg: () => cfg });
  await K2.messen(); const qq = K2.quelle(); ok(qq.q === 'cloud' && /nicht erreichbar/.test(qq.grund), 'Automatisch: Laufzeit nicht erreichbar → Cloud', qq);
  const c1 = await K2.chat({ messages: [{ role: 'user', content: 'heute?' }], tools: [{ name: 'ueberblick', parameters: {} }] });
  const c2 = await K2.chat({ messages: [{ role: 'user', content: 'heute?' }, { role: 'assistant', content: 'ich schaue', tool_calls: c1.tool_calls }, { role: 'tool', tool_call_id: 'tu1', name: 'ueberblick', content: '3 Tickets' }] });
  ok(c1.quelle === 'cloud' && c1.tool_calls[0].id === 'tu1' && c2.text === 'fertig: 3 Tickets', 'Cloud: Werkzeugrunde über die Messages-Schnittstelle (' + qq.q + ')', [c1, c2]);
  srv.close();
  console.log('\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen'); process.exit(fail ? 1 : 0);
})().catch(e => { console.log('ABBRUCH ' + e.stack); process.exit(1); });
