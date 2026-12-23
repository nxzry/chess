/* chess-engine.js: rules only, no DOM. Exposes window.ChessEngine. */
(function (global) {
  'use strict';
  const FILES = 'abcdefgh';
  const KN = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
  const DR = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]; // 0-3 rook, 4-7 bishop
  const VALUE = {p:1, n:3, b:3, r:5, q:9, k:0};
  const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const sq = (r, c) => FILES[c] + (8 - r);
  const other = t => (t === 'w' ? 'b' : 'w');
  const clone = S => ({b: S.b.map(r => r.slice()), t: S.t, c: {...S.c}, ep: S.ep});

  // State: b[row][col] ('wp','bk',...; row 0 = rank 8), t = side to move,
  // c = castling rights {K,Q,k,q}, ep = en passant target [row,col] or null.
  function newState() {
    const b = Array.from({length: 8}, () => Array(8).fill(null));
    [...'rnbqkbnr'].forEach((p, i) => { b[0][i] = 'b' + p; b[7][i] = 'w' + p; b[1][i] = 'bp'; b[6][i] = 'wp'; });
    return {b, t: 'w', c: {K: 1, Q: 1, k: 1, q: 1}, ep: null};
  }

  function attacked(b, r, c, by) {
    const d = by === 'w' ? 1 : -1;
    for (const dc of [-1, 1]) { const rr = r + d, cc = c + dc; if (inb(rr, cc) && b[rr][cc] === by + 'p') return true; }
    for (const [a, e] of KN) { const rr = r + a, cc = c + e; if (inb(rr, cc) && b[rr][cc] === by + 'n') return true; }
    for (const [a, e] of DR) { const rr = r + a, cc = c + e; if (inb(rr, cc) && b[rr][cc] === by + 'k') return true; }
    for (let i = 0; i < 8; i++) {
      const [a, e] = DR[i], diag = i > 3;
      let rr = r + a, cc = c + e;
      while (inb(rr, cc)) {
        const p = b[rr][cc];
        if (p) { if (p[0] === by && (p[1] === 'q' || p[1] === (diag ? 'b' : 'r'))) return true; break; }
        rr += a; cc += e;
      }
    }
    return false;
  }

  function inCheck(b, t) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c] === t + 'k') return attacked(b, r, c, other(t));
    return false;
  }

  // Pseudo-legal moves: {f:[r,c], t:[r,c], p, pr?, cap?, ep?, dp?, cs?}
  function pseudo(S) {
    const b = S.b, t = S.t, o = other(t), ms = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = b[r][c];
      if (!p || p[0] !== t) continue;
      const k = p[1];
      const add = (rr, cc, x) => ms.push({f: [r, c], t: [rr, cc], p, ...x});
      if (k === 'p') {
        const d = t === 'w' ? -1 : 1, st = t === 'w' ? 6 : 1, pr = r + d === (t === 'w' ? 0 : 7);
        if (inb(r + d, c) && !b[r + d][c]) { add(r + d, c, {pr}); if (r === st && !b[r + 2 * d][c]) add(r + 2 * d, c, {dp: 1}); }
        for (const dc of [-1, 1]) {
          const rr = r + d, cc = c + dc;
          if (!inb(rr, cc)) continue;
          if (b[rr][cc] && b[rr][cc][0] === o) add(rr, cc, {pr, cap: 1});
          else if (S.ep && S.ep[0] === rr && S.ep[1] === cc) add(rr, cc, {ep: 1, cap: 1});
        }
      } else if (k === 'n' || k === 'k') {
        for (const [a, e] of k === 'n' ? KN : DR) {
          const rr = r + a, cc = c + e;
          if (inb(rr, cc) && (!b[rr][cc] || b[rr][cc][0] === o)) add(rr, cc, {cap: !!b[rr][cc]});
        }
        if (k === 'k') {
          const row = t === 'w' ? 7 : 0;
          if (r === row && c === 4 && !attacked(b, row, 4, o)) {
            if (S.c[t === 'w' ? 'K' : 'k'] && !b[row][5] && !b[row][6] && b[row][7] === t + 'r' && !attacked(b, row, 5, o) && !attacked(b, row, 6, o)) add(row, 6, {cs: 'k'});
            if (S.c[t === 'w' ? 'Q' : 'q'] && !b[row][1] && !b[row][2] && !b[row][3] && b[row][0] === t + 'r' && !attacked(b, row, 3, o) && !attacked(b, row, 2, o)) add(row, 2, {cs: 'q'});
          }
        }
      } else {
        for (let i = 0; i < 8; i++) {
          if ((k === 'r' && i > 3) || (k === 'b' && i < 4)) continue;
          const [a, e] = DR[i];
          let rr = r + a, cc = c + e;
          while (inb(rr, cc)) {
            if (b[rr][cc]) { if (b[rr][cc][0] === o) add(rr, cc, {cap: 1}); break; }
            add(rr, cc, {}); rr += a; cc += e;
          }
        }
      }
    }
    return ms;
  }

  function applyMove(S, m, pro) {
    const n = clone(S), b = n.b, [r, c] = m.f, [R, C] = m.t, t = S.t;
    b[r][c] = null;
    if (m.ep) b[r][C] = null;
    b[R][C] = m.pr ? t + (pro || 'q') : m.p;
    if (m.cs === 'k') { b[R][5] = b[R][7]; b[R][7] = null; }
    else if (m.cs === 'q') { b[R][3] = b[R][0]; b[R][0] = null; }
    if (m.p[1] === 'k') { if (t === 'w') n.c.K = n.c.Q = 0; else n.c.k = n.c.q = 0; }
    for (const [sr, sc, key] of [[7, 0, 'Q'], [7, 7, 'K'], [0, 0, 'q'], [0, 7, 'k']])
      if ((r === sr && c === sc) || (R === sr && C === sc)) n.c[key] = 0;
    n.ep = m.dp ? [(r + R) / 2, c] : null;
    n.t = other(t);
    return n;
  }

  const legal = S => pseudo(S).filter(m => !inCheck(applyMove(S, m).b, S.t));
  const material = b => b.flat().reduce((a, p) => (p ? a + (p[0] === 'w' ? 1 : -1) * VALUE[p[1]] : a), 0);

  function toUCI(m, pro) { return sq(...m.f) + sq(...m.t) + (m.pr ? (pro || 'q') : ''); }

  function toSAN(S, m, pro, L) {
    const n = applyMove(S, m, pro), suf = inCheck(n.b, n.t) ? (legal(n).length ? '+' : '#') : '';
    if (m.cs) return (m.cs === 'k' ? 'O-O' : 'O-O-O') + suf;
    const k = m.p[1], f = FILES[m.f[1]], dest = sq(...m.t);
    let s = '';
    if (k === 'p') { if (m.cap) s = f + 'x'; s += dest; if (m.pr) s += '=' + (pro || 'q').toUpperCase(); }
    else {
      s = k.toUpperCase();
      const am = L.filter(x => (x.f[0] !== m.f[0] || x.f[1] !== m.f[1]) && x.p === m.p && x.t[0] === m.t[0] && x.t[1] === m.t[1]);
      if (am.length) s += am.some(x => x.f[1] === m.f[1]) ? (8 - m.f[0]) : f;
      s += (m.cap ? 'x' : '') + dest;
    }
    return s + suf;
  }

  function toFEN(S, fullmove) {
    const rows = S.b.map(r => {
      let s = '', e = 0;
      for (const p of r) { if (!p) e++; else { if (e) { s += e; e = 0; } s += p[0] === 'w' ? p[1].toUpperCase() : p[1]; } }
      return s + (e || '');
    }).join('/');
    const c = (S.c.K ? 'K' : '') + (S.c.Q ? 'Q' : '') + (S.c.k ? 'k' : '') + (S.c.q ? 'q' : '') || '-';
    return `${rows} ${S.t} ${c} ${S.ep ? sq(...S.ep) : '-'} 0 ${fullmove}`;
  }

  // Strict UCI: "e2e4", "e7e8q"; castling is the king move ("e1g1").
  function findUCI(S, text) {
    const x = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(String(text).trim().toLowerCase());
    if (!x) return {error: 'invalid-format'};
    const m = legal(S).find(v => sq(...v.f) === x[1] && sq(...v.t) === x[2]);
    if (!m) return {error: 'illegal-move'};
    if (m.pr && !x[3]) return {error: 'promotion-piece-required'};
    if (!m.pr && x[3]) return {error: 'invalid-format'};
    return {m, pro: x[3] || null};
  }

  // Tolerant parser for free text (SAN or coordinates); used for pasted AI replies.
  function findLoose(S, text) {
    const L = legal(S), nz = s => s.replace(/[+#x=!?]/g, '').replace(/0/g, 'O');
    for (const tok of String(text).split(/[\s,.;:()\[\]"*`]+/)) {
      const k = nz(tok);
      if (!k) continue;
      for (const m of L) for (const pro of m.pr ? ['q', 'r', 'b', 'n'] : [null]) {
        const co = toUCI(m, pro), kl = k.toLowerCase();
        if (nz(toSAN(S, m, pro, L)) === k || co === kl || (m.pr && pro === 'q' && co.slice(0, 4) === kl)) return {m, pro};
      }
    }
    return null;
  }

  class Game {
    constructor() { this.listeners = {}; this.reset(); }
    reset() {
      this.S = newState(); this.stack = []; this.sans = []; this.ucis = []; this.last = null; this.end = null;
      this.emit('reset');
    }
    on(evt, fn) {
      (this.listeners[evt] = this.listeners[evt] || []).push(fn);
      return () => { this.listeners[evt] = this.listeners[evt].filter(f => f !== fn); };
    }
    emit(evt, data) { (this.listeners[evt] || []).slice().forEach(f => f(data)); }
    legal() { return legal(this.S); }
    legalUCI() {
      return legal(this.S).flatMap(m => (m.pr ? ['q', 'r', 'b', 'n'].map(p => toUCI(m, p)) : [toUCI(m)])).sort();
    }
    play(m, pro) {
      const L = this.legal(), mover = this.S.t;
      this.stack.push({S: this.S, last: this.last, n: this.sans.length, end: this.end});
      const san = toSAN(this.S, m, pro, L), uci = toUCI(m, pro);
      this.sans.push(san); this.ucis.push(uci);
      this.S = applyMove(this.S, m, pro); this.last = [m.f, m.t];
      this.emit('move', {san, uci, color: mover, fen: this.fen()});
      const st = this.status();
      if (st.over) this.emit('end', st);
      return {san, uci};
    }
    undo() {
      const h = this.stack.pop();
      if (!h) return false;
      this.S = h.S; this.last = h.last; this.sans.length = h.n; this.ucis.length = h.n; this.end = h.end;
      this.emit('undo');
      return true;
    }
    resign(color) { this.end = {type: 'resign', loser: color}; this.emit('end', this.status()); }
    agreeDraw() { this.end = {type: 'draw'}; this.emit('end', this.status()); }
    status() {
      const S = this.S, chk = inCheck(S.b, S.t), e = this.end;
      if (e) {
        const resign = e.type === 'resign';
        return {over: true, reason: resign ? 'resignation' : 'draw agreed', winner: resign ? other(e.loser) : null, check: false, turn: S.t,
          result: resign ? (e.loser === 'w' ? '0-1' : '1-0') : '1/2-1/2'};
      }
      if (!legal(S).length) {
        return chk ? {over: true, reason: 'checkmate', winner: other(S.t), check: true, turn: S.t, result: S.t === 'w' ? '0-1' : '1-0'}
          : {over: true, reason: 'stalemate', winner: null, check: false, turn: S.t, result: '1/2-1/2'};
      }
      return {over: false, reason: null, winner: null, check: chk, turn: S.t, result: '*'};
    }
    fen() { return toFEN(this.S, (this.sans.length >> 1) + 1); }
    moveText() {
      let s = '';
      for (let i = 0; i < this.sans.length; i += 2) s += `${i / 2 + 1}. ${this.sans[i]} ${this.sans[i + 1] || ''} `;
      return s.trim();
    }
    pgn(headers) {
      const result = this.status().result;
      const d = new Date().toISOString().slice(0, 10).replace(/-/g, '.');
      const tags = {Event: 'Casual game', Site: 'Pastel Chess', Date: d, Round: '-', White: 'White', Black: 'Black', ...headers, Result: result};
      const head = Object.entries(tags).map(([k, v]) => `[${k} "${String(v).replace(/(["\\])/g, '\\$1')}"]`).join('\n');
      const lines = [];
      let line = '';
      for (const w of `${this.moveText()} ${result}`.trim().split(/\s+/)) {
        if ((line + ' ' + w).trim().length > 80) { lines.push(line); line = w; } else line = (line + ' ' + w).trim();
      }
      lines.push(line);
      return `${head}\n\n${lines.join('\n')}\n`;
    }
  }

  global.ChessEngine = {Game, newState, legal, applyMove, inCheck, material, san: toSAN, uci: toUCI, fen: toFEN, findUCI, findLoose, sq, other};
})(window);
