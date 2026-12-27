'use strict';
/* Kern des Hausverwaltungs-Servers ohne Node-Abhängigkeiten: Dokumentenspeicher, Datenaufbereitung,
   Kalender-Feed und der Kopflos-Betrieb der App für die nächtliche Prüfung. Läuft in Node und im Browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HVCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  const PATH_RX = /^[A-Za-z0-9_.:~@+|\-\/]{1,300}$/;
  const validPath = p => typeof p === 'string' && PATH_RX.test(p) && p.indexOf('..') < 0 && p.indexOf('/') > 0 && !p.endsWith('/');

  class Store {
    constructor(o) {
      o = o || {};
      this.docs = new Map();
      this.seq = 0;
      this.log = [];
      this.maxLog = o.maxLog || 20000;
      this.subs = new Set();
      this.onWrite = o.onWrite || null;
      this.leases = new Map();
    }
    load(entries) { for (const [p, b] of entries) this.docs.set(p, b); }
    get(p) { return this.docs.has(p) ? this.docs.get(p) : null; }
    set(p, b, who) { this.docs.set(p, b); return this._chg(p, b, who); }
    del(p, who) { if (!this.docs.has(p)) return this.seq; this.docs.delete(p); return this._chg(p, null, who); }
    _chg(p, b, who) {
      const s = ++this.seq, i = p.indexOf('/');
      const e = { seq: s, col: p.slice(0, i), id: p.slice(i + 1), data: b };
      this.log.push(e);
      if (this.log.length > this.maxLog) this.log.splice(0, this.log.length - this.maxLog);
      if (this.onWrite) this.onWrite(p, b, who);
      for (const f of this.subs) { try { f(e); } catch (x) { /* ein fehlerhafter Abonnent darf die anderen nicht aufhalten */ } }
      return s;
    }
    list(col) {
      const pre = col + '/', out = [];
      for (const [p, b] of this.docs) if (p.startsWith(pre) && p.indexOf('/', pre.length) < 0) out.push({ id: p.slice(pre.length), data: b });
      return out;
    }
    /* Änderungen einer Sammlung seit seq; null heißt: Lücke, der Client muss alles neu laden */
    since(col, seq) {
      seq = +seq || 0;
      if (seq >= this.seq) return [];
      const first = this.log.length ? this.log[0].seq : this.seq + 1;
      if (seq < first - 1) return null;
      return this.log.filter(e => e.seq > seq && e.col === col);
    }
    subscribe(f) { this.subs.add(f); return () => this.subs.delete(f); }
    acquire(p, holder, ttl) {
      const now = Date.now(), l = this.leases.get(p);
      if (l && l.until > now && l.holder !== holder) return { acquired: false };
      this.leases.set(p, { holder, until: now + Math.min(+ttl || 3000, 10000) });
      return { acquired: true };
    }
  }

  /* Aus den Dokumenten der App wieder den Datenbestand D zusammensetzen (wie plRevert im Client) */
  function docsToD(store) {
    const acc = {};
    for (const col of ['c', 'd']) {
      for (const { data } of store.list(col)) {
        if (!data || !data.k || typeof data.j !== 'string') continue;
        let a; try { a = JSON.parse(data.j); } catch (e) { continue; }
        const kt = data.k + '|' + data.t, g = acc[kt] = acc[kt] || { k: data.k, t: data.t, items: {} };
        for (const id in a) g.items[id] = a[id];
      }
    }
    const blob = h => { const b = store.get('b/' + h); return b && typeof b.d === 'string' ? b.d : 'blob~' + h; };
    const res = v => {
      if (typeof v === 'string') return v.startsWith('blob~') ? blob(v.slice(5)) : v;
      if (Array.isArray(v)) return v.map(res);
      if (v && typeof v === 'object') { const o = {}; for (const k in v) o[k] = res(v[k]); return o; }
      return v;
    };
    const D = {};
    for (const kt in acc) {
      const g = acc[kt], ids = Object.keys(g.items);
      if (g.t === 'a') D[g.k] = ids.sort((x, y) => (g.items[x][0] || 0) - (g.items[y][0] || 0)).map(id => res(g.items[id][1]));
      else if (g.t === 'm') { const o = {}; ids.forEach(id => { o[id] = res(g.items[id][1]); }); D[g.k] = o; }
      else if (g.items._) D[g.k] = res(g.items._[1]);
    }
    return D;
  }

  /* ---------- Kalender-Feed (iCalendar, RFC 5545) ---------- */
  const icsEsc = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function icsFold(line) {
    const out = []; let cur = '', len = 0;
    for (const ch of line) {
      const n = unescape(encodeURIComponent(ch)).length;
      if (len + n > 74) { out.push(cur); cur = ' '; len = 1; }
      cur += ch; len += n;
    }
    out.push(cur);
    return out.join('\r\n');
  }
  const dOnly = d => String(d).slice(0, 10).replace(/-/g, '');
  const dTime = (d, t) => dOnly(d) + 'T' + String(t || '09:00').replace(':', '').slice(0, 4) + '00';
  function addDay(d) { const x = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); }
  const okDate = d => /^\d{4}-\d{2}-\d{2}/.test(String(d || ''));
  function icsFromD(D, extra, o) {
    o = o || {};
    const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'), ev = [];
    const allDay = (uid, d, sum, desc) => ev.push(['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + now, 'DTSTART;VALUE=DATE:' + dOnly(d), 'DTEND;VALUE=DATE:' + dOnly(addDay(d)), 'SUMMARY:' + icsEsc(sum), desc ? 'DESCRIPTION:' + icsEsc(desc) : '', 'TRANSP:TRANSPARENT', 'END:VEVENT']);
    const timed = (uid, d, a, b, sum, loc, desc) => ev.push(['BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + now, 'DTSTART;TZID=Europe/Berlin:' + dTime(d, a), 'DTEND;TZID=Europe/Berlin:' + dTime(d, b && b > a ? b : a), 'SUMMARY:' + icsEsc(sum), loc ? 'LOCATION:' + icsEsc(loc) : '', desc ? 'DESCRIPTION:' + icsEsc(desc) : '', 'END:VEVENT']);
    (D.tickets || []).forEach(t => { const d = t.wv || t.frist; if (t.st !== 'Erledigt' && okDate(d)) allDay('t-' + t.id + '@hv', d, (t.auto ? 'Frist: ' : '') + (t.titel || 'Vorgang'), t.obj || ''); });
    (D.termine || []).forEach(t => { if (okDate(t.datum)) timed('m-' + t.id + '@hv', t.datum, t.von || '09:00', t.bis || '', t.titel || 'Termin', t.raum || '', t.teiln ? 'Teilnehmer: ' + t.teiln : ''); });
    (D.etv || []).forEach(e => { if (okDate(e.datum)) allDay('e-' + e.id + '@hv', e.datum, 'Eigentümerversammlung ' + (e.obj || ''), e.ort || ''); });
    (extra || []).forEach(x => {
      const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(x.start || ''), n = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(x.end || '');
      if (m) timed('x-' + x.id + '@hv', m[1], m[2], n ? n[2] : '', x.summary || 'Termin', x.location || '', x.description || '');
    });
    const body = ev.map(e => e.filter(Boolean).map(icsFold).join('\r\n')).join('\r\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hausverwaltung//Fristen//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:' + icsEsc(o.name || 'Hausverwaltung'), 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:MESZ', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
      'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:MEZ', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE']
      .join('\r\n') + (body ? '\r\n' + body : '') + '\r\nEND:VCALENDAR\r\n';
  }

  /* ---------- Kopflos-Betrieb: die App selbst ohne Bildschirm ausführen ---------- */
  /* Ein Platzhalter, der jede DOM-Operation schluckt: Eigenschaften liefern wieder den Platzhalter,
     Texte und Werte sind leer, Zahlen 0, Aufrufe tun nichts. So läuft die Logik der App unverändert. */
  function makeStub() {
    const STR = { innerHTML: 1, outerHTML: 1, value: 1, textContent: 1, innerText: 1, className: 1, id: 1, src: 1, href: 1, tagName: 1, type: 1, name: 1 };
    let p;
    p = new Proxy(() => p, {
      get(t, k) {
        if (k === Symbol.toPrimitive) return h => (h === 'number' ? 0 : '');
        if (k === Symbol.iterator) return function* () {};
        if (k === 'then') return undefined;
        if (k === 'length' || k === 'width' || k === 'height' || k === 'scrollTop') return 0;
        if (typeof k === 'string' && STR[k]) return '';
        if (k === 'toString' || k === 'valueOf' || k === 'toJSON') return () => '';
        if (k === 'getContext') return () => null;
        if (k === 'querySelectorAll' || k === 'getElementsByTagName' || k === 'getElementsByClassName') return () => [];
        if (k === 'checked' || k === 'disabled' || k === 'files') return k === 'files' ? [] : false;
        return p;
      },
      set() { return true; },
      apply() { return p; },
      has() { return true; },
      deleteProperty() { return true; },
      ownKeys() { return []; },
      getOwnPropertyDescriptor() { return undefined; }
    });
    return p;
  }
  /* document.getElementById liefert ein Element-Platzhalterobjekt, damit $('x').innerHTML='…' nicht scheitert */
  function makeDocument(stub) {
    const el = () => stub;
    return new Proxy({}, {
      get(t, k) {
        if (k === 'getElementById' || k === 'querySelector' || k === 'createElement' || k === 'createTextNode' || k === 'createElementNS') return el;
        if (k === 'querySelectorAll' || k === 'getElementsByTagName' || k === 'getElementsByClassName') return () => [];
        if (k === 'visibilityState') return 'visible';
        if (k === 'readyState') return 'complete';
        if (k === 'activeElement' || k === 'body' || k === 'documentElement' || k === 'head') return stub;
        if (k === 'addEventListener' || k === 'removeEventListener' || k === 'execCommand') return () => false;
        if (k === 'cookie' || k === 'title') return '';
        return stub;
      },
      set() { return true; }
    });
  }
  function memStorage() {
    const m = new Map();
    return { getItem: k => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); }, clear: () => m.clear(), key: i => [...m.keys()][i] || null, get length() { return m.size; } };
  }
  /* Datenbank-Adapter direkt auf den Store, mit derselben Schnittstelle wie die Plattform-Datenbank */
  function localDb(store, holder, who) {
    const clone = v => JSON.parse(JSON.stringify(v));
    return {
      doc: p => ({
        get: async () => { const b = store.get(p); return { exists: !!b, data: () => (b ? clone(b) : undefined) }; },
        set: async b => { if (!validPath(p)) throw Object.assign(new Error('Ungültiger Pfad'), { code: 'invalid_argument' }); store.set(p, clone(b), who); },
        delete: async () => { store.del(p, who); },
        acquire: async o => store.acquire(p, (o && o.holder) || holder, o && o.ttlMs)
      }),
      /* Mehrere Dokumente als ein Vorgang, wie POST /api/docs des Servers – hier direkt auf den Store */
      batch: async (ops, tx) => {
        for (const op of ops) if (!op || !validPath(op.p)) throw Object.assign(new Error('Ungültiger Pfad'), { code: 'invalid_argument' });
        let seq = store.seq;
        for (const op of ops) seq = op.b == null ? store.del(op.p, who) : store.set(op.p, clone(op.b), who);
        return { seq, n: ops.length, tx };
      },
      collection: col => ({
        onSnapshot: (cb, ecb) => {
          let live = true;
          const first = store.list(col).map(d => ({ type: 'added', doc: { id: d.id, data: () => clone(d.data) } }));
          Promise.resolve().then(() => { if (live) cb({ docChanges: () => first, metadata: { fromCache: false } }); });
          const un = store.subscribe(e => {
            if (!live || e.col !== col) return;
            const d = e.data;
            cb({ docChanges: () => [{ type: d ? 'modified' : 'removed', doc: { id: e.id, data: () => (d ? clone(d) : undefined) } }], metadata: { fromCache: false } });
          });
          return () => { live = false; un(); };
        }
      })
    };
  }

  /* Kleiner XML-Leser für den Kopflos-Betrieb (E-Rechnungen, Kontoauszüge): genug DOM für getElementsByTagName(NS), textContent, children */
  const XENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  const xDec = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (XENT[e] != null ? XENT[e] : m));
  class XNode {
    constructor(name) { this.nodeType = 1; this.tagName = this.nodeName = name; const i = name.indexOf(':'); this.localName = i >= 0 ? name.slice(i + 1) : name; this.prefix = i >= 0 ? name.slice(0, i) : null; this.attrs = {}; this.childNodes = []; this.children = []; this.parentNode = null; }
    get textContent() { let s = ''; for (const c of this.childNodes) s += c.nodeType === 3 ? c.data : c.textContent; return s; }
    get firstChild() { return this.childNodes[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    _walk(f, out) { for (const c of this.children) { if (f(c)) out.push(c); c._walk(f, out); } return out; }
    getElementsByTagName(n) { return this._walk(c => n === '*' || c.tagName === n, []); }
    getElementsByTagNameNS(ns, n) { return this._walk(c => n === '*' || c.localName === n, []); }
    querySelector(n) { return this.getElementsByTagName(n)[0] || null; }
    querySelectorAll(n) { return this.getElementsByTagName(n); }
  }
  function parseXml(src) {
    const doc = new XNode('#document'); doc.nodeType = 9; let cur = doc, i = 0;
    const text = t => { if (cur !== doc && t) cur.childNodes.push({ nodeType: 3, data: t, get textContent() { return this.data; } }); };
    try {
      src = String(src).replace(/^﻿/, '');
      while (i < src.length) {
        const lt = src.indexOf('<', i);
        if (lt < 0) { text(xDec(src.slice(i))); break; }
        if (lt > i) text(xDec(src.slice(i, lt)));
        if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); if (e < 0) throw 0; i = e + 3; continue; }
        if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); if (e < 0) throw 0; text(src.slice(lt + 9, e)); i = e + 3; continue; }
        if (src.startsWith('<?', lt)) { const e = src.indexOf('?>', lt); if (e < 0) throw 0; i = e + 2; continue; }
        if (src.startsWith('<!', lt)) { const e = src.indexOf('>', lt); if (e < 0) throw 0; i = e + 1; continue; }
        const gt = (() => { let q = null; for (let k = lt + 1; k < src.length; k++) { const ch = src[k]; if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '>') return k; } return -1; })();
        if (gt < 0) throw 0;
        const raw = src.slice(lt + 1, gt);
        if (raw[0] === '/') { const n = raw.slice(1).trim(); if (cur.tagName !== n) throw 0; cur = cur.parentNode; i = gt + 1; continue; }
        const self = raw.endsWith('/'), body = self ? raw.slice(0, -1) : raw, m = /^([^\s/>]+)/.exec(body);
        if (!m) throw 0;
        const el = new XNode(m[1]), ar = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g; let a;
        while ((a = ar.exec(body.slice(m[1].length)))) el.attrs[a[1]] = xDec(a[3] != null ? a[3] : a[4]);
        el.parentNode = cur; cur.childNodes.push(el); cur.children.push(el);
        if (!self) cur = el;
        i = gt + 1;
      }
      if (cur !== doc || !doc.children.length) throw 0;
    } catch (e) {
      const d = new XNode('#document'), p = new XNode('parsererror'); d.nodeType = 9; d.children.push(p); d.childNodes.push(p); p.parentNode = d; d.documentElement = p; return d;
    }
    doc.documentElement = doc.children[0];
    return doc;
  }
  function MiniDOMParser() {}
  MiniDOMParser.prototype.parseFromString = function (s) { return parseXml(s); };

  /* Die Haupt-Skriptdatei der App aus der HTML-Datei holen (das Skript, das plInit() aufruft) */
  function appScript(html) {
    const rx = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m, best = '';
    while ((m = rx.exec(html))) { if (m[1] && /\bsrc=/.test(m[1])) continue; if (m[2].indexOf('plInit()') >= 0 && m[2].length > best.length) best = m[2]; }
    return best;
  }

  /* o: {html, store, evalFn(code, sandbox), mcp(server, tool, input), now, log, host, timeoutMs, Host-Globals} */
  async function runHeadless(o) {
    const code = appScript(o.html);
    if (!code) throw new Error('Das Hauptskript der App wurde nicht gefunden.');
    const log = o.log || (() => {});
    const timers = new Set(), ivs = new Set();
    const T = {
      setTimeout: (f, ms, ...a) => { const h = setTimeout(() => { timers.delete(h); try { typeof f === 'function' && f(...a); } catch (e) { log('Fehler im Ablauf: ' + (e && e.message)); } }, Math.max(0, +ms || 0)); timers.add(h); return h; },
      clearTimeout: h => { clearTimeout(h); timers.delete(h); },
      setInterval: (f, ms) => { const h = setInterval(() => { try { f(); } catch (e) { /* weiter */ } }, Math.max(1000, +ms || 0)); ivs.add(h); return h; },
      clearInterval: h => { clearInterval(h); ivs.delete(h); }
    };
    const stub = makeStub(), doc = makeDocument(stub), ls = memStorage();
    const who = 'Server (nächtliche Prüfung)';
    const claude = {
      use: async n => {
        if (n === 'db') return localDb(o.store, 'srv-' + Date.now(), who);
        if (n === 'user') return { me: async () => ({ name: 'Server', isOwner: true, canEdit: true }), can: async () => true, profiles: async () => ({}) };
        if (n === 'mcp') return {
          listTools: async () => ({ servers: [{ server: 'Gmail', authStatus: 'ok', tools: [{ name: 'send_message' }] }, { server: 'Google Calendar', authStatus: 'ok', tools: [{ name: 'create_event' }] }] }),
          callTool: (s, t, i) => o.mcp(s, t, i, who)
        };
        return null;
      }
    };
    const H = o.hostGlobals || {};
    const sb = Object.assign({
      document: doc, localStorage: ls, sessionStorage: memStorage(), claude, HV_SERVER: Object.assign({ headless: true }, o.hv || {}),
      navigator: { userAgent: 'Hausverwaltung-Server', language: 'de-DE', onLine: true, clipboard: { writeText: async () => {} } },
      location: { href: (o.host || 'http://localhost') + '/', origin: o.host || 'http://localhost', host: 'localhost', hostname: 'localhost', protocol: 'http:', pathname: '/', search: '', hash: '', reload() {}, assign() {}, replace() {} },
      history: { pushState() {}, replaceState() {}, back() {} },
      requestAnimationFrame: f => T.setTimeout(() => f(Date.now()), 16), cancelAnimationFrame: h => T.clearTimeout(h),
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      alert() {}, confirm: () => false, prompt: () => null, open: () => null, print() {}, scrollTo() {}, focus() {},
      Image: function () { return stub; }, FileReader: function () { return stub; }, MutationObserver: function () { return { observe() {}, disconnect() {} }; },
      ResizeObserver: function () { return { observe() {}, disconnect() {} }; }, IntersectionObserver: function () { return { observe() {}, disconnect() {} }; },
      Notification: undefined, indexedDB: undefined, EventSource: undefined, showDirectoryPicker: undefined, DOMParser: MiniDOMParser,
      console: { log: () => {}, info: () => {}, debug: () => {}, warn: m => log('Hinweis: ' + m), error: m => log('Fehler: ' + (m && m.message || m)) },
      innerWidth: 1280, innerHeight: 900, devicePixelRatio: 1, self: null, top: null, parent: null
    }, T, H);
    sb.window = sb; sb.self = sb; sb.top = sb; sb.parent = sb; sb.globalThis = sb;

    const trailer = '\n;({ready:()=>!!PL.ready,gate:()=>PL.gateT||"",pending:()=>{try{return plDiff().length}catch(e){return 0}},busy:()=>!!PL.busy,' +
      'fa:()=>{try{return fa()}catch(e){return -1}},fm:async()=>{if(typeof cnCheck=="function")await cnCheck();return typeof fmSend=="function"?fmSend(0):null},flush:()=>plFlush(),' +
      'call:(n,a)=>{const f=eval(n);return typeof f=="function"?f(a):undefined},' +
      'stop:()=>{try{(PL.unsub||[]).forEach(f=>{try{f()}catch(e){}})}catch(e){}PL.unsub=[];PL.sync=false},' +
      'autoN:()=>(D.tickets||[]).filter(t=>t.auto).length,fristen:()=>(D.tickets||[]).filter(t=>t.auto&&t.st!="Erledigt").length,err:()=>PL.err||""})';
    const before = (docsToD(o.store).tickets || []).filter(t => t && t.auto).length;
    const api = o.evalFn(code + trailer, sb);
    const t0 = Date.now(), max = o.timeoutMs || 90000, wait = ms => new Promise(r => setTimeout(r, ms));
    try {
      while (!api.ready() && Date.now() - t0 < max) {
        if (api.gate() === 'Wo sollen die Daten liegen?' || api.gate() === 'Noch nicht eingerichtet') throw new Error('Die Datenbank ist noch leer – bitte die Software zuerst im Browser einrichten.');
        await wait(200);
      }
      if (!api.ready()) throw new Error('Die App wurde nicht rechtzeitig bereit' + (api.gate() ? ' (' + api.gate() + ')' : '') + '.');
      const tasks = {};
      for (const t of o.tasks || []) {
        if (!/^[A-Za-z_$][\w$]*$/.test(t.fn)) continue;
        try { tasks[t.fn] = await api.call(t.fn, t.arg); } catch (e) { log('Aufgabe ' + t.fn + ': ' + (e && e.message)); tasks[t.fn] = null; }
      }
      if (o.fristen !== false) api.fa();
      if (o.fristen !== false) try { await api.fm(); } catch (e) { log('Fristen-Mail: ' + (e && e.message)); }
      await wait(800);
      await api.flush();
      while ((api.pending() || api.busy()) && Date.now() - t0 < max) { await wait(300); if (!api.busy() && api.pending()) await api.flush(); }
      return { ok: true, neu: Math.max(0, api.autoN() - before), fristenOffen: api.fristen(), nichtUebertragen: api.pending(), fehler: api.err(), tasks };
    } finally {
      /* Die Instanz vom Datenbestand abmelden: ein beendeter oder abgebrochener Lauf darf später nichts mehr schreiben (Rundgang 27.12.2026) */
      try { api.stop(); } catch (e) { /* weiter */ }
      timers.forEach(h => clearTimeout(h)); ivs.forEach(h => clearInterval(h));
    }
  }

  /* Daten für das Mieter- und Eigentümerportal: nur was zur eigenen Einheit und zum eigenen Objekt gehört */
  function portalData(D, zid) {
    const z = (D.zugaenge || []).find(x => x && x.id === zid);
    if (!z) return null;
    const n = s => String(s || '').trim().toLowerCase(), td = new Date().toISOString().slice(0, 10);
    const o = (D.objekte || []).find(x => x && x.name === z.obj) || {}, pf = D.pf || { name: 1, vw: 1, sb: 1 }, f = D.firma || {};
    const lab = { name: 'Objekt / Adresse', art: 'Verwaltungsart', eig: 'Eigentümer', vw: 'Verwalter', sb: 'Sachbearbeiter' };
    const ym = new Date(); ym.setMonth(ym.getMonth() - 24); const ab = ym.toISOString().slice(0, 7);
    return {
      name: z.name, rolle: z.rolle, obj: z.obj, einh: z.einh || '',
      verwaltung: { name: f.name || '', mail: f.mail || '', tel: f.tel || '' },
      stamm: Object.keys(lab).filter(k => pf[k] && o[k]).map(k => [lab[k], String(o[k])]),
      unterlagen: (D.unterlagen || []).filter(u => u && u.obj === z.obj && u.frei && (u.fuer === 'Beide' || u.fuer === z.rolle || !u.fuer) && (!u.einh || u.einh === z.einh)).map(u => ({ kat: u.kat || '', titel: u.titel || '', url: /^(https:\/\/|\/api\/files\/)/.test(u.url || '') ? u.url : '' })),
      brett: (D.brett || []).filter(b => b && b.obj === z.obj && (!b.bis || b.bis >= td)).sort((x, y) => (y.pin ? 1 : 0) - (x.pin ? 1 : 0)).map(b => ({ titel: b.titel || '', text: b.text || '', datum: b.datum || '', pin: !!b.pin })),
      verbrauch: z.einh ? (D.verbrauch || []).filter(v => v && v.obj === z.obj && n(v.einh) === n(z.einh) && String(v.monat) >= ab).sort((a, b) => a.monat < b.monat ? -1 : 1).map(v => ({ monat: v.monat, heiz: v.heiz, ww: v.ww, kw: v.kw })) : [],
      anliegen: (D.tickets || []).filter(t => t && t.kid === z.id).slice(-30).reverse().map(t => ({ datum: t.wv || t.frist || '', titel: String(t.titel || '').replace(/^Meldung: /, ''), st: t.st || '' })),
      /* Zähler der eigenen Einheit, je Nummer der letzte Stand – damit der Nutzer den neuen Stand melden kann */
      zaehler: z.einh ? (() => { const g = {}; (D.zaehler || []).filter(x => x && x.obj === z.obj && n(x.einh) === n(z.einh) && x.nr).forEach(x => { const c = g[x.nr]; if (!c || String(x.datum || '') >= String(c.datum || '')) g[x.nr] = x; }); return Object.values(g).map(x => ({ nr: String(x.nr), art: x.art || '', standort: x.standort || '', stand: x.stand == null ? '' : String(x.stand), datum: x.datum || '' })); })() : [],
      /* Offene Abstimmungen des Objekts – nur für Eigentümer, mit der eigenen Stimme */
      abstimmungen: z.rolle === 'Eigentümer' ? (D.abstimm || []).filter(a => a && a.obj === z.obj && a.st === 'offen' && (!a.bis || a.bis >= td)).map(a => ({ id: a.id, titel: a.titel || '', text: a.text || '', art: a.art || '', bis: a.bis || '', meine: a.stimmen && a.stimmen[z.id] ? a.stimmen[z.id].v : '' })) : [],
      /* Hybride und virtuelle Versammlungen des Objekts (§ 23 WEG) – nur für Eigentümer: Termin, Zugang, Tagesordnung, eigene Anmeldung */
      versammlungen: z.rolle === 'Eigentümer' ? (D.etv || []).filter(e => e && e.obj === z.obj && (e.form === 'Hybrid' || e.form === 'Online') && e.st !== 'durchgeführt' && String(e.datum || '') >= td).sort((a, b) => String(a.datum) < String(b.datum) ? -1 : 1).map(e => { const lab = e.obj + ' – ' + (e.datum ? new Date(e.datum).toLocaleDateString('de-DE') : ''); return { id: e.id, datum: e.datum || '', zeit: e.evon || '', form: e.form, ort: e.ort || '', link: /^https:\/\//.test(e.vlink || '') ? e.vlink : '', hin: e.vhin || '', tops: (D.tops || []).filter(t => t && t.etv === lab && t.inv).map(t => String(t.text || '')), meine: e.online && e.online[z.id] ? e.online[z.id].v : '' }; }) : [],
      files: (D.unterlagen || []).filter(u => u && u.obj === z.obj && u.frei).map(u => (/^\/api\/files\/([a-f0-9]{32})$/.exec(u.url || '') || [])[1]).filter(Boolean)
    };
  }

  return { Store, validPath, docsToD, icsFromD, makeStub, makeDocument, memStorage, localDb, appScript, runHeadless, parseXml, MiniDOMParser, portalData };
});
