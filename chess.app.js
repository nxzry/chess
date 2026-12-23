/* app.js: UI, opponents, resign/draw, FEN/PGN export. Exposes window.ChessApp. */
(function () {
  'use strict';
  const E = window.ChessEngine;
  const $ = id => document.getElementById(id);
  const GLYPH = {p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚'};
  const START = {p: 8, n: 2, b: 2, r: 2, q: 1};
  const AI_NAMES = {bot: 'Basic bot', claude: 'Claude', paste: 'ChatGPT or Gemini', external: 'External app'};
  const CANNED = ['Bold words from someone who just hung a pawn.', 'I will remember that when I take your queen.', 'Fair. My bot brain is only two moves deep.', 'You win this round. The board is not done with you yet.'];
  const game = new E.Game();
  const ui = {mode: 'friend', bc: 'b', flip: false, sel: null, pending: null, offer: false, msg: '', gen: 0, timer: null, btn: null};
  const name = c => (c === 'w' ? 'White' : 'Black');
  const aiTurn = () => ui.mode !== 'friend' && game.S.t === ui.bc;
  const over = () => game.status().over;

  // ---------- autosave ----------
  const SAVE_KEY = 'pastelChessSaveV1';

  function saveGame() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        version: 1,
        mode: ui.mode,
        humanSide: $('sd').value,
        flip: ui.flip,
        moves: game.ucis.slice(),
        end: game.end
      }));
        } catch (e) {
      console.warn('Save could not be restored:', e);
      try {
        localStorage.removeItem(SAVE_KEY);
      } catch (_) {
        // Storage is unavailable.
      }
      return false;
    }
  }

      const data = JSON.parse(raw);
      const modes = ['friend', 'bot', 'claude', 'paste', 'external'];

      if (
        data.version !== 1 ||
        !modes.includes(data.mode) ||
        !['w', 'b'].includes(data.humanSide) ||
        !Array.isArray(data.moves) ||
        data.moves.length > 1000
      ) throw new Error('Invalid save');

      $('md').value = data.mode;
      $('sd').value = data.humanSide;

      ui.mode = data.mode;
      ui.bc = data.humanSide === 'w' ? 'b' : 'w';
      ui.flip = !!data.flip;

      Object.assign(ui, {
        sel: null,
        pending: null,
        offer: false,
        msg: ''
      });

      game.reset();

      // Replay every move using the legal chess engine.
      for (const uci of data.moves) {
        const move = E.findUCI(game.S, uci);
        if (move.error) throw new Error('Invalid saved move: ' + uci);
        game.play(move.m, move.pro);
      }

      if (data.end?.type === 'resign' &&
          ['w', 'b'].includes(data.end.loser)) {
        game.resign(data.end.loser);
      } else if (data.end?.type === 'draw') {
        game.agreeDraw();
      }

      return true;
    } catch (e) {
  console.warn('Save could not be restored:', e);
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch (_) {
    // Storage is unavailable.
  }
  return false;
}

  const glyph = (p, x = '') => `<span class="pc ${p[0]} ${x}">${GLYPH[p[1]]}\uFE0E</span>`;

  /* ---------- game flow ---------- */
  function start() {
    clearTimeout(ui.timer); ui.gen++;
    ui.mode = $('md').value; ui.bc = $('sd').value === 'w' ? 'b' : 'w';
    ui.flip = ui.mode !== 'friend' && ui.bc === 'w';
    Object.assign(ui, {sel: null, pending: null, offer: false, msg: ''});
    game.reset(); render(); botMove();
  }
  function commit(m, pro) {
    Object.assign(ui, {msg: '', sel: null, pending: null, offer: false});
    game.play(m, pro); render(); botMove();
  }
  // Entry point for moves from outside the UI (see chess-api.js); cancels any pending AI move.
  function playMove(m, pro) { ui.gen++; clearTimeout(ui.timer); commit(m, pro); }
  function undo() {
    clearTimeout(ui.timer); ui.gen++;
    if (game.end || ui.offer) { game.end = null; ui.offer = false; render(); botMove(); return; }
    if (!game.stack.length) return;
    game.undo();
    if (ui.mode !== 'friend' && game.stack.length && game.S.t === ui.bc) game.undo();
    Object.assign(ui, {sel: null, pending: null, msg: ''}); render(); botMove();
  }
  function onSquare(r, c) {
    if (ui.pending || ui.offer || aiTurn() || over()) return;
    const p = game.S.b[r][c];
    if (ui.sel) {
      const ms = ui.sel.ms.filter(m => m.t[0] === r && m.t[1] === c);
      if (ms.length) { if (ms[0].pr) { ui.pending = ms[0]; render(); return; } commit(ms[0]); return; }
    }
    ui.sel = p && p[0] === game.S.t ? {r, c, ms: game.legal().filter(m => m.f[0] === r && m.f[1] === c)} : null;
    render();
  }

  /* ---------- opponents ---------- */
  function basic() {
    const S = game.S, L = game.legal(), sg = ui.bc === 'w' ? 1 : -1, o = E.other(ui.bc);
    let best = L[0], bv = -1e9;
    for (const m of L) {
      const n = E.applyMove(S, m, 'q'), R = E.legal(n);
      let w;
      if (!R.length) w = E.inCheck(n.b, o) ? 9999 : 0;
      else { w = 1e9; for (const x of R) { const v = sg * E.material(E.applyMove(n, x, 'q').b); if (v < w) w = v; } }
      w += Math.random() * 0.3;
      if (w > bv) { bv = w; best = m; }
    }
    return best;
  }
  const hasClaude = () => !!(window.claude && window.claude.use);
  function ask() {
    const L = game.legal();
    return `Let us play chess. You are ${name(game.S.t)}.\nFEN: ${game.fen()}\nMoves so far: ${game.moveText() || '(none)'}\nLegal moves: ${L.map(m => E.san(game.S, m, 'q', L)).join(', ')}\nPick the strongest move. Reply with exactly one move from the legal moves list and nothing else.`;
  }
  async function claudeMove(g) {
    ui.msg = 'Claude is thinking…'; render();
    try {
      const sm = hasClaude() && await window.claude.use('sample');
      if (!sm) throw new Error('no-sample');
      const r = await sm(ask(), {cache: false, modelTier: 'complex'});
      if (g !== ui.gen) return;
      const f = E.findLoose(game.S, r.text);
      if (!f) throw new Error('illegal');
      commit(f.m, f.pro);
    } catch (e) {
      if (g !== ui.gen) return;
      commit(basic(), 'q'); ui.msg = 'Claude was unavailable or gave an illegal move, so the basic bot played.'; render();
    }
  }
  function botMove() {
    if (!aiTurn() || over()) return;
    const g = ui.gen;
    if (ui.mode === 'paste') { render(); return; }
    if (ui.mode === 'external') { ui.msg = 'Waiting for the external player…'; render(); return; }
    if (ui.mode === 'bot') { ui.timer = setTimeout(() => { if (g === ui.gen) commit(basic(), 'q'); }, 400); return; }
    claudeMove(g);
  }
  function pasteMove() {
    const f = E.findLoose(game.S, $('pm').value);
    if (!f) { $('pe').textContent = 'That is not a legal move here. Check the reply and try again.'; return; }
    $('pm').value = ''; $('pe').textContent = ''; commit(f.m, f.pro);
  }

  /* ---------- resign and draw ---------- */
  function resign() {
    if (over()) return;
    const b = $('rs');
    if (ui.btn !== 'r') {
      ui.btn = 'r'; b.textContent = 'Tap again to resign';
      clearTimeout(resign.t); resign.t = setTimeout(() => { ui.btn = null; b.textContent = 'Resign'; }, 3000);
      return;
    }
    clearTimeout(resign.t); ui.btn = null; b.textContent = 'Resign';
    clearTimeout(ui.timer); ui.gen++; Object.assign(ui, {pending: null, sel: null, offer: false});
    game.resign(ui.mode === 'friend' ? game.S.t : E.other(ui.bc)); render();
  }
  const botAccepts = () => (ui.bc === 'w' ? 1 : -1) * E.material(game.S.b) <= 0;
  function drawAgreed() { clearTimeout(ui.timer); ui.gen++; Object.assign(ui, {pending: null, sel: null, msg: '', offer: false}); game.agreeDraw(); render(); }
  function answerOffer(yes) {
    ui.offer = false;
    if (yes) { drawAgreed(); return; }
    ui.msg = 'Draw declined.'; render();
  }
  async function offerDraw() {
    if (over() || ui.offer || ui.pending || (ui.mode !== 'friend' && ui.mode !== 'paste' && ui.mode !== 'external' && aiTurn())) return;
    if (ui.mode === 'friend' || ui.mode === 'paste' || ui.mode === 'external') { ui.offer = true; ui.sel = null; render(); return; }
    const g = ui.gen; let ok;
    if (ui.mode === 'claude' && hasClaude()) {
      ui.msg = 'Claude is considering your draw offer…'; render();
      try {
        const sm = await window.claude.use('sample');
        const r = await sm(`You are Claude playing chess as ${name(ui.bc)}. FEN: ${game.fen()}\nMoves so far: ${game.moveText() || '(none)'}\nYour opponent offers a draw. Accept only if the position is equal or you are worse. Reply with exactly one word: accept or decline.`, {cache: false, modelTier: 'default'});
        ok = /accept/i.test(r.text) && !/decline/i.test(r.text);
      } catch (e) { ok = botAccepts(); }
    } else ok = botAccepts();
    if (g !== ui.gen) return;
    if (ok) drawAgreed(); else { ui.msg = (ui.mode === 'claude' ? 'Claude' : 'The bot') + ' declined the draw.'; render(); }
  }

  /* ---------- export ---------- */
  function headers() {
    if (ui.mode === 'friend') return {};
    const ai = AI_NAMES[ui.mode], human = 'Human';
    return ui.bc === 'b' ? {White: human, Black: ai} : {White: ai, Black: human};
  }
  function copy(text, label) {
    const done = ok => { $('xs').textContent = ok ? label : 'Copy failed'; setTimeout(() => { $('xs').textContent = ''; }, 2000); };
    if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(() => done(true), () => done(false)); return; }
    const t = document.createElement('textarea');
    t.value = text; document.body.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) { /* ignore */ }
    t.remove(); done(ok);
  }
  function downloadPGN() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([game.pgn(headers())], {type: 'application/x-chess-pgn'}));
    a.download = 'pastel-chess.pgn'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- roast box ---------- */
  const chat = [];
  function addBubble(cls, text) {
    const d = document.createElement('div'); d.className = cls; d.textContent = text;
    $('rl').appendChild(d); $('rl').scrollTop = 1e5; return d;
  }
  async function roast() {
    const i = $('ri'), t = i.value.trim();
    if (!t) return;
    i.value = ''; addBubble('u', t); chat.push('Them: ' + t);
    const el = addBubble('c', '…');
    try {
      const sm = hasClaude() && await window.claude.use('sample');
      if (!sm) throw new Error('no-sample');
      const r = await sm(`You are Claude, playing chess against the person messaging you. They are roasting your play. Current FEN: ${game.fen()}. Moves so far: ${game.moveText() || '(none)'}. Reply with a short, witty, good-natured comeback in 1-2 sentences. Own your mistakes honestly. No chess advice, no long explanations.\n\nChat so far:\n${chat.slice(-8).join('\n')}\n\nWrite only your next reply.`, {cache: false, modelTier: 'quick'});
      el.textContent = r.text.trim(); chat.push('You: ' + el.textContent);
    } catch (e) { el.textContent = CANNED[Math.floor(Math.random() * CANNED.length)]; }
    $('rl').scrollTop = 1e5;
  }

  /* ---------- rendering ---------- */
  function render() {
    const S = game.S, b = S.b, st = game.status(), sel = ui.sel, lm = game.last;
    let h = '';
    for (let i = 0; i < 64; i++) {
      const r = ui.flip ? 7 - (i >> 3) : i >> 3, c = ui.flip ? 7 - (i & 7) : i & 7, p = b[r][c];
      const cls = ['sq', (r + c) % 2 ? 'd' : 'l'];
      if (sel && sel.r === r && sel.c === c) cls.push('sel');
      if (lm && ((lm[0][0] === r && lm[0][1] === c) || (lm[1][0] === r && lm[1][1] === c))) cls.push('lm');
      if (st.check && p === S.t + 'k') cls.push('chk');
      const tm = sel && sel.ms.find(m => m.t[0] === r && m.t[1] === c);
      if (tm) cls.push(p || tm.ep ? 'ring' : 'dot');
      h += `<div class="${cls.join(' ')}" data-r="${r}" data-c="${c}">${(i & 7) === 0 ? `<span class="co rk">${8 - r}</span>` : ''}${i >> 3 === 7 ? `<span class="co fl">${'abcdefgh'[c]}</span>` : ''}${p ? glyph(p) : ''}</div>`;
    }
    $('bd').innerHTML = h;
    const cnt = {w: {...START}, b: {...START}};
    b.flat().forEach(p => { if (p && p[1] !== 'k') cnt[p[0]][p[1]] -= 1; });
    const lost = col => Object.keys(START).map(k => glyph(col + k).repeat(Math.max(0, Math.min(cnt[col][k], 8)))).join('');
    $('ct').innerHTML = lost(ui.flip ? 'w' : 'b'); $('cb').innerHTML = lost(ui.flip ? 'b' : 'w');
    let s;
    if (st.reason === 'checkmate') s = `Checkmate. ${name(st.winner)} wins.`;
    else if (st.reason === 'stalemate') s = 'Stalemate. Draw.';
    else if (st.reason === 'resignation') s = `${name(E.other(st.winner))} resigned. ${name(st.winner)} wins.`;
    else if (st.reason === 'draw agreed') s = 'Draw agreed.';
    else s = (ui.msg || `${name(S.t)} to move${st.check ? ' (check)' : ''}`);
    $('st').textContent = s;
    $('pr').style.display = ui.pending ? 'flex' : 'none';
    $('pr').innerHTML = ui.pending ? '<span>Promote to</span>' + ['q', 'r', 'b', 'n'].map(k => `<button data-k="${k}">${glyph(S.t + k)}</button>`).join('') : '';
    $('dp').style.display = ui.offer && !st.over ? 'flex' : 'none';
    $('dt').textContent = ui.mode === 'friend' ? 'Draw offered. Accept?' : 'Draw offered. Did your opponent accept?';
    const show = !st.over && ui.mode === 'paste' && aiTurn();
    $('ap').style.display = show ? 'flex' : 'none';
    if (show) $('pt').value = ask();
    let mv = '';
    for (let i = 0; i < game.sans.length; i += 2) mv += `<span><b>${i / 2 + 1}.</b>${game.sans[i]}</span><span>${game.sans[i + 1] || ''}</span> `;
    $('mv').innerHTML = mv || 'No moves yet.'; $('mv').scrollTop = $('mv').scrollHeight;
saveGame();
  }

  /* ---------- wiring ---------- */
  $('bd').addEventListener('click', e => { const d = e.target.closest('.sq'); if (d) onSquare(+d.dataset.r, +d.dataset.c); });
  $('pr').addEventListener('click', e => { const k = e.target.closest('button'); if (k && ui.pending) commit(ui.pending, k.dataset.k); });
  $('nb').onclick = start; $('ub').onclick = undo; $('rs').onclick = resign; $('dw').onclick = offerDraw;
  $('fb').onclick = () => { ui.flip = !ui.flip; render(); };
  $('md').onchange = start; $('sd').onchange = start;
  $('da').onclick = () => answerOffer(true); $('dn').onclick = () => answerOffer(false);
  $('cpb').onclick = () => { $('pt').select(); copy($('pt').value, 'Prompt copied'); };
  $('pmb').onclick = pasteMove;
  $('pm').addEventListener('keydown', e => { if (e.key === 'Enter') pasteMove(); });
  $('cf').onclick = () => copy(game.fen(), 'FEN copied');
  $('cg').onclick = () => copy(game.pgn(headers()), 'PGN copied');
  $('dg').onclick = downloadPGN;
  $('rsend').onclick = roast;
  $('ri').addEventListener('keydown', e => { if (e.key === 'Enter') roast(); });
  if (!hasClaude()) $('md').querySelector('option[value="claude"]').disabled = true;

  window.ChessApp = {
  game,
  playMove,
  headers,
  render,
  isExternalTurn: () => ui.mode === 'external' && aiTurn()
};
  if (restoreGame()) {
  render();
  botMove();
} else {
  start();
}
})();
