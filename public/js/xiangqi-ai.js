/**
 * 楚河象棋社 · Chuhe Xiangqi Club
 * 多難度中國象棋 AI 引擎（Alpha-Beta 剪枝 + MVV-LVA 排序 + 經典開局庫）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./xiangqi-engine.js'));
  } else {
    root.XiangqiAI = factory(root.XiangqiEngine);
  }
})(typeof self !== 'undefined' ? self : this, function (XiangqiEngine) {
  'use strict';

  const PIECE_VALUES = {
    K: 10000,
    R: 900,
    C: 450,
    H: 400,
    E: 200,
    A: 200,
    P: 100
  };

  // 兵/卒位置加分（以紅方視角，row 0 在頂端、row 9 在底端）
  const PAWN_PST_RED = [
    [ 9,  9,  9, 11, 13, 11,  9,  9,  9],
    [19, 24, 34, 42, 44, 42, 34, 24, 19],
    [19, 24, 32, 37, 37, 37, 32, 24, 19],
    [19, 23, 27, 29, 30, 29, 27, 23, 19],
    [14, 18, 20, 27, 29, 27, 20, 18, 14],
    [ 7,  0, 13,  0, 16,  0, 13,  0,  7],
    [ 7,  0,  7,  0, 15,  0,  7,  0,  7],
    [ 0,  0,  0,  0,  0,  0,  0,  0,  0],
    [ 0,  0,  0,  0,  0,  0,  0,  0,  0],
    [ 0,  0,  0,  0,  0,  0,  0,  0,  0]
  ];

  // 車位置加分
  const ROOK_PST_RED = [
    [206, 208, 207, 213, 214, 213, 207, 208, 206],
    [206, 212, 209, 216, 233, 216, 209, 212, 206],
    [206, 208, 207, 214, 216, 214, 207, 208, 206],
    [206, 213, 213, 216, 216, 216, 213, 213, 206],
    [208, 211, 211, 214, 215, 214, 211, 211, 208],
    [208, 212, 212, 214, 215, 214, 212, 212, 208],
    [204, 209, 204, 212, 214, 212, 204, 209, 204],
    [198, 208, 204, 212, 212, 212, 204, 208, 198],
    [200, 208, 206, 212, 200, 212, 206, 208, 200],
    [194, 206, 204, 212, 200, 212, 204, 206, 194]
  ];

  // 馬位置加分
  const HORSE_PST_RED = [
    [ 90,  90,  90,  96,  90,  96,  90,  90,  90],
    [ 90,  96, 103,  97,  94,  97, 103,  96,  90],
    [ 92,  98,  99, 103,  99, 103,  99,  98,  92],
    [ 93, 108, 100, 107, 100, 107, 100, 108,  93],
    [ 90, 100,  99, 103, 104, 103,  99, 100,  90],
    [ 90,  98, 101, 102, 103, 102, 101,  98,  90],
    [ 92,  94,  98,  95,  98,  95,  98,  94,  92],
    [ 93,  92,  94,  95,  92,  95,  94,  92,  93],
    [ 85,  90,  92,  93,  78,  93,  92,  90,  85],
    [ 88,  85,  90,  88,  90,  88,  90,  85,  88]
  ];

  // 炮位置加分
  const CANNON_PST_RED = [
    [100, 100,  96,  91,  90,  91,  96, 100, 100],
    [ 98,  98,  96,  92,  89,  92,  96,  98,  98],
    [ 97,  97,  96,  91,  92,  91,  96,  97,  97],
    [ 96,  99,  99,  98, 100,  98,  99,  99,  96],
    [ 96,  96,  96,  96, 100,  96,  96,  96,  96],
    [ 95,  96,  99,  96, 100,  96,  99,  96,  95],
    [ 96,  96,  96,  96,  96,  96,  96,  96,  96],
    [ 97,  96, 100,  99, 101,  99, 100,  96,  97],
    [ 96,  97,  98,  98,  98,  98,  98,  97,  96],
    [ 96,  96,  97,  99,  99,  99,  97,  96,  96]
  ];

  function getPieceSquareBonus(piece, r, c) {
    const row = piece.side === 'r' ? r : (9 - r);
    switch (piece.type) {
      case 'P': return PAWN_PST_RED[row][c];
      case 'R': return ROOK_PST_RED[row][c] - 200;
      case 'H': return HORSE_PST_RED[row][c] - 90;
      case 'C': return CANNON_PST_RED[row][c] - 95;
      default: return 0;
    }
  }

  function evaluateBoard(engine, aiSide) {
    if (engine.result) {
      if (engine.result.winner === 'draw') return 0;
      return engine.result.winner === aiSide ? 99999 : -99999;
    }

    let score = 0;
    for (let r = 0; r < XiangqiEngine.ROWS; r++) {
      for (let c = 0; c < XiangqiEngine.COLS; c++) {
        const p = engine.board[r][c];
        if (!p) continue;
        const val = PIECE_VALUES[p.type] + getPieceSquareBonus(p, r, c);
        score += p.side === aiSide ? val : -val;
      }
    }
    return score;
  }

  function scoreMoveForOrdering(engine, move) {
    const target = engine.board[move.toR][move.toC];
    const moving = engine.board[move.fromR][move.fromC];
    let score = 0;
    if (target) {
      score += 10 * PIECE_VALUES[target.type] - PIECE_VALUES[moving.type];
    }
    // 稍微鼓勵中路與過河進攻
    if (move.toC >= 3 && move.toC <= 5) score += 8;
    return score;
  }

  function orderedMoves(engine, side) {
    const moves = engine.getAllLegalMoves(side);
    moves.sort((a, b) => scoreMoveForOrdering(engine, b) - scoreMoveForOrdering(engine, a));
    return moves;
  }

  function alphaBeta(engine, depth, alpha, beta, maximizing, aiSide, deadline) {
    if (Date.now() > deadline) {
      return { score: evaluateBoard(engine, aiSide), timedOut: true };
    }
    if (depth === 0 || engine.result) {
      return { score: evaluateBoard(engine, aiSide), timedOut: false };
    }

    const moves = orderedMoves(engine, engine.turn);
    if (moves.length === 0) {
      return { score: evaluateBoard(engine, aiSide), timedOut: false };
    }

    let bestMove = moves[0];
    if (maximizing) {
      let maxEval = -Infinity;
      for (const m of moves) {
        engine.makeMove(m.fromR, m.fromC, m.toR, m.toC);
        const res = alphaBeta(engine, depth - 1, alpha, beta, false, aiSide, deadline);
        engine.undo();
        if (res.timedOut) return { score: maxEval === -Infinity ? res.score : maxEval, move: bestMove, timedOut: true };
        if (res.score > maxEval) {
          maxEval = res.score;
          bestMove = m;
        }
        alpha = Math.max(alpha, res.score);
        if (beta <= alpha) break;
      }
      return { score: maxEval, move: bestMove, timedOut: false };
    } else {
      let minEval = Infinity;
      for (const m of moves) {
        engine.makeMove(m.fromR, m.fromC, m.toR, m.toC);
        const res = alphaBeta(engine, depth - 1, alpha, beta, true, aiSide, deadline);
        engine.undo();
        if (res.timedOut) return { score: minEval === Infinity ? res.score : minEval, move: bestMove, timedOut: true };
        if (res.score < minEval) {
          minEval = res.score;
          bestMove = m;
        }
        beta = Math.min(beta, res.score);
        if (beta <= alpha) break;
      }
      return { score: minEval, move: bestMove, timedOut: false };
    }
  }

  // 經典開局首步（紅方與黑方）
  const OPENING_BOOK = {
    r_0: [
      { fromR: 7, fromC: 1, toR: 7, toC: 4 }, // 炮八平五
      { fromR: 7, fromC: 7, toR: 7, toC: 4 }, // 炮二平五
      { fromR: 9, fromC: 2, toR: 7, toC: 4 }, // 相七進五
      { fromR: 6, fromC: 2, toR: 5, toC: 2 }, // 兵七進一（仙人指路）
      { fromR: 6, fromC: 6, toR: 5, toC: 6 }  // 兵三進一
    ],
    b_1: [
      { fromR: 0, fromC: 7, toR: 2, toC: 6 }, // 馬8進7（屏風馬）
      { fromR: 0, fromC: 1, toR: 2, toC: 2 }, // 馬2進3
      { fromR: 2, fromC: 7, toR: 2, toC: 4 }, // 砲8平5（順炮/列炮）
      { fromR: 2, fromC: 1, toR: 2, toC: 4 }  // 砲2平5
    ]
  };

  function chooseMove(engine, difficulty = 'medium') {
    const side = engine.turn;
    const legal = engine.getAllLegalMoves(side);
    if (legal.length === 0) return null;

    // 開局庫（僅限前 2 步）
    if (difficulty !== 'easy') {
      const key = `${side}_${engine.history.length}`;
      const bookMoves = OPENING_BOOK[key];
      if (bookMoves && bookMoves.length > 0) {
        const candidates = bookMoves.filter((bm) =>
          legal.some((lm) => lm.fromR === bm.fromR && lm.fromC === bm.fromC && lm.toR === bm.toR && lm.toC === bm.toC)
        );
        if (candidates.length > 0) {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
    }

    if (difficulty === 'easy') {
      // 35% 機率隨機走法，其餘使用淺層搜尋
      if (Math.random() < 0.35) {
        return legal[Math.floor(Math.random() * legal.length)];
      }
      const res = alphaBeta(engine, 1, -Infinity, Infinity, true, side, Date.now() + 400);
      return res.move || legal[0];
    }

    const maxDepth = difficulty === 'hard' ? 3 : 2;
    const timeLimitMs = difficulty === 'hard' ? 1600 : 800;
    const deadline = Date.now() + timeLimitMs;

    let bestMove = legal[0];
    for (let d = 1; d <= maxDepth; d++) {
      const res = alphaBeta(engine, d, -Infinity, Infinity, true, side, deadline);
      if (res.move && !res.timedOut) {
        bestMove = res.move;
      }
      if (res.timedOut) break;
    }
    return bestMove;
  }

  return { chooseMove, evaluateBoard };
});
