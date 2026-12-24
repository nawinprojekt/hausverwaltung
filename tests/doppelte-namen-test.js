'use strict';
/* Doppelt vergebene Namen. In index.html teilen sich alle eingebetteten Skripte einen Namensraum; heißen zwei Funktionen gleich,
   gilt ohne Warnung die spätere, und die frühere wird zu totem Code (so verlor der Menüpunkt „Übergaben“ am 7.12.2026 seine Liste).
   Geprüft werden index.html, wbs-admin.html, server/*.js, extension/*.js, vertrieb/zentrale/*.js und tests/*.js mit dem
   TypeScript-Parser, den VS Code mitbringt (nur lesend, kein Download). Gemeldet als Fehler:
     A  dieselbe Funktion zweimal im selben Gültigkeitsbereich (auch Blockfunktionen gleichen Namens),
     B  var doppelt oder var neben function,
     F  eine Funktionsdeklaration hinter einer sofort ausgeführten Zuweisung auf denselben Namen (wirkungslos, weil die
        Deklaration vorgezogen wird und die Zuweisung zur Laufzeit gewinnt),
     P  Parserfehler in einem Skriptteil.
   Als Hinweis ohne Fehler: eine Ersetzung per Zuweisung, die einen früheren Wrapper derselben Funktion verwirft (G).
   Start: ELECTRON_RUN_AS_NODE=1 Code.exe tests/doppelte-namen-test.js (oder node tests/doppelte-namen-test.js).
   Ohne Parser (kein VS Code, kein typescript-Paket): Hinweis und Exit 0. Pfad notfalls mit HV_TS=…/typescript.js vorgeben.
   Regel für neue Funktionen: eindeutiges Präfix des Bausteins wählen und diesen Test laufen lassen. */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const OUT = [];
const ok = (c, m, x) => { if (c) { pass++; OUT.push('ok   ' + m); } else { fail++; OUT.push('FAIL ' + m + (x === undefined ? '' : ' ' + JSON.stringify(x).slice(0, 300))); } };

function tsPfad() {
  if (process.env.HV_TS && fs.existsSync(process.env.HV_TS)) return process.env.HV_TS;
  const k = [];
  try { k.push(require.resolve('typescript')); } catch (e) { /* kein Paket */ }
  const rel = path.join('resources', 'app', 'extensions', 'node_modules', 'typescript', 'lib', 'typescript.js');
  const basen = [];
  if (process.env.LOCALAPPDATA) basen.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code'));
  if (process.env.ProgramFiles) basen.push(path.join(process.env.ProgramFiles, 'Microsoft VS Code'));
  basen.push('/usr/share/code', '/opt/visual-studio-code', '/Applications/Visual Studio Code.app/Contents/Resources/app/extensions/node_modules/typescript/lib/typescript.js');
  for (const b of basen) {
    if (/typescript\.js$/.test(b)) { k.push(b); continue; }
    k.push(path.join(b, rel));
    try { for (const d of fs.readdirSync(b)) k.push(path.join(b, d, rel)); } catch (e) { /* kein Ordner */ }
  }
  let best = null;
  for (const p of k) { try { const m = fs.statSync(p).mtimeMs; if (!best || m > best.m) best = { p, m }; } catch (e) { /* nicht da */ } }
  return best && best.p;
}
const TS = tsPfad();
if (!TS) { console.log('HINWEIS: Kein TypeScript-Parser gefunden (VS Code nicht installiert, kein typescript-Paket) – Prüfung auf doppelte Namen übersprungen.'); process.exit(0); }
const ts = require(TS);

/* ---- Dateien ---- */
const dateien = ['index.html', 'wbs-admin.html'];
for (const d of ['server', 'extension', path.join('vertrieb', 'zentrale'), 'tests']) {
  const dir = path.join(ROOT, d);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) if (/\.js$/.test(f)) dateien.push(path.join(d, f));
}

/* ---- Skriptteile einer HTML-Datei ---- */
function skripte(html) {
  const out = []; const re = /<script\b([^>]*)>/gi; let m;
  while ((m = re.exec(html))) {
    const ende = html.indexOf('</script>', re.lastIndex); if (ende < 0) break;
    const attrs = m[1], typ = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1];
    if (!/\bsrc\s*=/i.test(attrs) && (!typ || /javascript|ecmascript|module/i.test(typ))) {
      out.push({ code: html.slice(re.lastIndex, ende), zeile: html.slice(0, re.lastIndex).split('\n').length, modul: /module/i.test(typ || '') });
    }
    re.lastIndex = ende + 9;
  }
  return out;
}

/* ---- Gültigkeitsbereiche sammeln ---- */
const bereiche = [];
function neuerBereich(fn, parent, label) { const s = { fn, parent, label, decls: new Map(), zuweisungen: [] }; bereiche.push(s); return s; }
function analyse(code, label, zeilenOff, global) {
  const sf = ts.createSourceFile(label, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const stapel = [global];
  const cur = () => stapel[stapel.length - 1];
  const fnScope = () => { for (let i = stapel.length - 1; i >= 0; i--) if (stapel[i].fn) return stapel[i]; return stapel[0]; };
  const zeile = n => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1 + zeilenOff;
  const norm = s => s.replace(/\s+/g, ' ').trim();
  function decl(s, name, art, node) { if (!s.decls.has(name)) s.decls.set(name, []); s.decls.get(name).push({ art, zeile: zeile(node), text: norm(node.getText(sf)) }); }
  function namen(n, acc) {
    if (!n) return acc;
    if (ts.isIdentifier(n)) acc.push(n.text);
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) for (const el of n.elements) if (ts.isBindingElement(el)) namen(el.name, acc);
    return acc;
  }
  function besuch(node) {
    let offen = 0;
    if (ts.isFunctionDeclaration(node) && node.name) {
      const p = node.parent, imBlock = !(ts.isSourceFile(p) || (ts.isBlock(p) && p.parent && ts.isFunctionLike(p.parent)));
      decl(fnScope(), node.name.text, imBlock ? 'function(block)' : 'function', node);
    } else if (ts.isClassDeclaration(node) && node.name) decl(cur(), node.name.text, 'class', node);
    else if (ts.isVariableDeclarationList(node)) {
      const art = (node.flags & ts.NodeFlags.Const) ? 'const' : (node.flags & ts.NodeFlags.Let) ? 'let' : 'var';
      const s = art === 'var' ? fnScope() : cur();
      for (const d of node.declarations) for (const n of namen(d.name, [])) decl(s, n, art, d);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      const r = node.right, rt = r.getText(sf);
      let p = node.parent, inFn = false; while (p && !ts.isSourceFile(p)) { if (ts.isFunctionLike(p)) { inFn = true; break; } p = p.parent; }
      global.zuweisungen.push({ name: node.left.text, zeile: zeile(node), scope: cur(), inFn, fnWert: ts.isFunctionExpression(r) || ts.isArrowFunction(r),
        wrapper: /\b_\w+\s*(\(|\.apply\(|\.call\()|\b(orig|old|alt|prev|base)\w*\s*(\(|\.apply\(|\.call\()/.test(rt) });
    }
    if (ts.isFunctionLike(node)) {
      stapel.push(neuerBereich(true, cur(), label + ':' + zeile(node))); offen++;
      for (const q of node.parameters || []) for (const n of namen(q.name, [])) decl(cur(), n, 'param', q);
    } else if (ts.isBlock(node) && !(node.parent && ts.isFunctionLike(node.parent))) { stapel.push(neuerBereich(false, cur(), label + ':' + zeile(node))); offen++; }
    else if (ts.isCaseBlock(node) || ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) || ts.isCatchClause(node)) { stapel.push(neuerBereich(false, cur(), label + ':' + zeile(node))); offen++; }
    ts.forEachChild(node, besuch);
    while (offen--) stapel.pop();
  }
  besuch(sf);
  return (sf.parseDiagnostics || []).map(d => 'Z.' + (sf.getLineAndCharacterOfPosition(d.start || 0).line + 1 + zeilenOff) + ': ' + ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

/* ---- Dateien durchgehen ---- */
let teile = 0;
for (const rel of dateien) {
  const voll = path.join(ROOT, rel); if (!fs.existsSync(voll)) continue;
  const text = fs.readFileSync(voll, 'utf8'), label = rel.replace(/\\/g, '/');
  const global = neuerBereich(true, null, label); global.datei = label;
  const parts = /\.html?$/i.test(rel)
    ? skripte(text).map(s => ({ code: s.code, off: s.zeile - 1, scope: s.modul ? Object.assign(neuerBereich(true, null, label + ':' + s.zeile), { datei: label }) : global }))
    : [{ code: text, off: 0, scope: global }];
  for (const p of parts) {
    teile++;
    const fehler = analyse(p.code, label, p.off, p.scope);
    ok(!fehler.length, 'P ' + label + (p.off ? ' ab Z.' + (p.off + 1) : '') + ': ohne Parserfehler', fehler.slice(0, 3));
  }
}

/* ---- Auswertung ---- */
let a = 0, b = 0, f = 0, g = 0;
for (const s of bereiche) {
  for (const [name, es] of s.decls) {
    const echte = es.filter(e => e.art !== 'param'); if (echte.length < 2) continue;
    const arten = echte.map(e => e.art), wo = echte.map(e => e.art + ' Z.' + e.zeile).join(', ');
    const nFn = arten.filter(k => k === 'function' || k === 'function(block)').length;
    const gleich = new Set(echte.map(e => e.text)).size === 1;
    if (nFn >= 2) { a++; ok(false, 'A ' + s.label + ': Funktion „' + name + '“ doppelt deklariert (' + wo + ') – die letzte gewinnt' + (gleich ? ', Text identisch' : ', Text verschieden')); }
    else if (arten.includes('var')) { b++; ok(false, 'B ' + s.label + ': „' + name + '“ mehrfach (' + wo + ')'); }
    else { b++; ok(false, 'B ' + s.label + ': „' + name + '“ mehrfach deklariert (' + wo + ')'); }
  }
}
for (const s of bereiche) {
  if (s.parent) continue;
  const fnDecls = new Map([...s.decls].filter(([n, es]) => es.some(e => e.art === 'function')).map(([n, es]) => [n, es.filter(e => e.art === 'function').map(e => e.zeile)]));
  const glob = s.zuweisungen.filter(z => { let q = z.scope; while (q && q !== s) { if (q.decls.has(z.name)) return false; q = q.parent; } return fnDecls.has(z.name) && !z.inFn; });
  const jeName = new Map(); for (const z of glob) { if (!jeName.has(z.name)) jeName.set(z.name, []); jeName.get(z.name).push(z); }
  for (const [name, zs] of jeName) {
    zs.sort((x, y) => x.zeile - y.zeile);
    const tot = fnDecls.get(name).filter(l => l > zs[0].zeile);
    if (tot.length) { f++; ok(false, 'F ' + s.label + ': Deklaration von „' + name + '“ (Z.' + tot.join(', Z.') + ') steht hinter der Zuweisung in Z.' + zs[0].zeile + ' und ist wirkungslos'); }
    let wrapperGesehen = false;
    for (const z of zs) { if (z.fnWert && z.wrapper) wrapperGesehen = true; else if (z.fnWert && wrapperGesehen) { g++; OUT.push('HINWEIS G ' + s.label + ': „' + name + '“ wird in Z.' + z.zeile + ' ersetzt, obwohl ein früherer Wrapper die Funktion erweitert – der Wrapper geht verloren'); break; } }
  }
  const nGlobal = [...s.decls.values()].filter(es => es.some(e => e.art === 'function')).length;
  if (glob.length) OUT.push('info ' + s.label + ': ' + nGlobal + ' Funktionen auf oberster Ebene, ' + glob.length + ' Zuweisungen auf ' + jeName.size + ' davon');
}
ok(a === 0, 'A Keine Funktion doppelt deklariert (' + teile + ' Skriptteile in ' + dateien.length + ' Dateien)');
ok(b === 0, 'B Keine var-Doppelungen');
ok(f === 0, 'F Keine wirkungslose Deklaration hinter einer Zuweisung');
OUT.push('info G-Hinweise: ' + g);

OUT.forEach(l => console.log(l));
console.log('\n' + pass + ' bestanden, ' + fail + ' fehlgeschlagen');
process.exit(fail ? 1 : 0);
