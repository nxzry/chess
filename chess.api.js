/*
 * chess-api.js: interface for external applications. Exposes window.ChessAPI.
 *
 * Same page (or a script you inject):
 *   ChessAPI.getFEN()            -> "rnbqkbnr/... w KQkq - 0 1"
 *   ChessAPI.getPGN()            -> full PGN text with headers
 *   ChessAPI.getPosition()       -> {fen, board, turn, castling, enPassant, fullmove, status}
 *   ChessAPI.getHistory()        -> [{ply, color, san, uci}, ...]
 *   ChessAPI.getLegalMoves()     -> ["a2a3", "a2a4", ...] (UCI, promotions like "e7e8q")
 *   ChessAPI.submitMove("e2e4")  -> {ok:true, uci, san, fen, status} or {ok:false, error}
 *   ChessAPI.on("move", fn)      -> unsubscribe function; events: move, end, reset, undo
 *   Also fires window events "chess:move", "chess:end", "chess:reset", "chess:undo" (detail = payload).
 *
 * Embedded in an iframe (or opened by a parent window), use postMessage:
 *   frame.contentWindow.postMessage({type:"chess-api", id:1, method:"getLegalMoves", args:[]}, origin)
 *   -> reply {type:"chess-api-response", id:1, ok:true, result:[...]}
 * By default only the page's own origin is accepted. Add the embedding site to
 * ChessAPI.allowedOrigins (for example ["https://example.com"]) before using it.
 *
 * To let an external program play a side, choose "External app (JavaScript API)" as the opponent.
 * The game then waits for that side's move from submitMove().
 */
(function () {
  'use strict';
  const A = window.ChessApp, G = A.game, E = window.ChessEngine;
  const fail = error => ({ok: false, error});

  const api = {
    version: '1.0.0',
    allowedOrigins: [location.origin],
    getFEN: () => G.fen(),
    getPGN: () => G.pgn(A.headers()),
    getStatus: () => G.status(),
    getHistory: () => G.sans.map((san, i) => ({ply: i + 1, color: i % 2 ? 'b' : 'w', san, uci: G.ucis[i]})),
    getLegalMoves: () => G.legalUCI(),
    getPosition() {
      const S = G.S;
      return {
        fen: G.fen(),
        board: S.b.map(r => r.slice()), // row 0 is rank 8; entries like "wp", "bk" or null
        turn: S.t,
        castling: {whiteKingside: !!S.c.K, whiteQueenside: !!S.c.Q, blackKingside: !!S.c.k, blackQueenside: !!S.c.q},
        enPassant: S.ep ? E.sq(S.ep[0], S.ep[1]) : null,
        fullmove: (G.sans.length >> 1) + 1,
        status: G.status()
      };
    },
        submitMove(uci) {
      if (G.status().over) return fail('game-over');

      if (!A.isExternalTurn || !A.isExternalTurn()) {
        return fail('not-external-turn');
      }

      const r = E.findUCI(G.S, uci);
      if (r.error) return fail(r.error);

      A.playMove(r.m, r.pro);
      const last = api.getHistory().pop();

      return {
        ok: true,
        uci: last.uci,
        san: last.san,
        fen: G.fen(),
        status: G.status()
      };
    },

    on: (evt, fn) => G.on(evt, fn)
  };

  ['move', 'end', 'reset', 'undo'].forEach(evt =>
    G.on(evt, detail => window.dispatchEvent(new CustomEvent('chess:' + evt, {detail}))));

  const METHODS = ['getFEN', 'getPGN', 'getStatus', 'getHistory', 'getLegalMoves', 'getPosition', 'submitMove'];
  window.addEventListener('message', ev => {
    const d = ev.data;
    if (!d || d.type !== 'chess-api' || !ev.source) return;
    if (!api.allowedOrigins.includes('*') && !api.allowedOrigins.includes(ev.origin)) return; // ignore silently
    const reply = p => ev.source.postMessage({type: 'chess-api-response', id: d.id, ...p}, ev.origin === 'null' ? '*' : ev.origin);
    if (!METHODS.includes(d.method)) return reply({ok: false, error: 'unknown-method'});
    try { reply({ok: true, result: api[d.method](...(Array.isArray(d.args) ? d.args : []))}); }
    catch (e) { reply({ok: false, error: String(e && e.message || e)}); }
  });

  window.ChessAPI = api;
  window.dispatchEvent(new CustomEvent('chess:ready'));
})();
