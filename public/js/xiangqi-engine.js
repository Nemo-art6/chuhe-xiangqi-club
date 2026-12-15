/**
 * 楚河象棋社 · Chuhe Xiangqi Club
 * 完整中國象棋規則引擎（瀏覽器與 Node.js 共用）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XiangqiEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROWS = 10;
  const COLS = 9;

  const RED_NUMERALS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const PIECE_LABELS = {
    r: { K: '帥', A: '仕', E: '相', R: '俥', H: '傌', C: '炮', P: '兵' },
    b: { K: '將', A: '士', E: '象', R: '車', H: '馬', C: '砲', P: '卒' }
  };

  const INITIAL_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';

  const FEN_TO_TYPE = {
    k: 'K', a: 'A', e: 'E', b: 'E', h: 'H', n: 'H', r: 'R', c: 'C', p: 'P'
  };
  const TYPE_TO_FEN = {
    K: 'k', A: 'a', E: 'b', H: 'n', R: 'r', C: 'c', P: 'p'
  };

  function inBounds(r, c) {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  function inPalace(r, c, side) {
    if (c < 3 || c > 5) return false;
    return side === 'r' ? (r >= 7 && r <= 9) : (r >= 0 && r <= 2);
  }

  function onOwnSide(r, side) {
    return side === 'r' ? r >= 5 : r <= 4;
  }

  function opponent(side) {
    return side === 'r' ? 'b' : 'r';
  }

  class XiangqiEngine {
    constructor(fen = INITIAL_FEN) {
      this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      this.turn = 'r';
      this.history = [];
      this.positionCounts = new Map();
      this.halfmoveClock = 0;
      this.fullmoveNumber = 1;
      this.result = null; // null | { winner: 'r'|'b'|'draw', reason: string }
      this.loadFEN(fen);
    }

    cloneBoard() {
      return this.board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
    }

    loadFEN(fen) {
      const parts = String(fen || INITIAL_FEN).trim().split(/\s+/);
      const rowsStr = parts[0].split('/');
      if (rowsStr.length !== ROWS) {
        throw new Error('Invalid Xiangqi FEN: expected 10 ranks');
      }

      this.board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
      for (let r = 0; r < ROWS; r++) {
        let c = 0;
        for (const ch of rowsStr[r]) {
          if (ch >= '1' && ch <= '9') {
            c += parseInt(ch, 10);
          } else {
            const lower = ch.toLowerCase();
            const type = FEN_TO_TYPE[lower];
            if (!type || c >= COLS) {
              throw new Error(`Invalid FEN character "${ch}" at row ${r}`);
            }
            const side = ch === ch.toUpperCase() ? 'r' : 'b';
            this.board[r][c] = { side, type };
            c++;
          }
        }
        if (c !== COLS) {
          throw new Error(`Invalid FEN row ${r}: expected 9 files`);
        }
      }

      const turnToken = (parts[1] || 'w').toLowerCase();
      this.turn = (turnToken === 'b') ? 'b' : 'r';
      this.halfmoveClock = parseInt(parts[4] || '0', 10) || 0;
      this.fullmoveNumber = parseInt(parts[5] || '1', 10) || 1;
      this.history = [];
      this.positionCounts = new Map();
      this.result = null;
      this._recordPosition();
      this._evaluateGameEnd();
    }

    toFEN() {
      const ranks = [];
      for (let r = 0; r < ROWS; r++) {
        let rank = '';
        let empty = 0;
        for (let c = 0; c < COLS; c++) {
          const p = this.board[r][c];
          if (!p) {
            empty++;
          } else {
            if (empty > 0) {
              rank += String(empty);
              empty = 0;
            }
            const ch = TYPE_TO_FEN[p.type];
            rank += p.side === 'r' ? ch.toUpperCase() : ch;
          }
        }
        if (empty > 0) rank += String(empty);
        ranks.push(rank);
      }
      const turnChar = this.turn === 'r' ? 'w' : 'b';
      return `${ranks.join('/')} ${turnChar} - - ${this.halfmoveClock} ${this.fullmoveNumber}`;
    }

    positionKey() {
      let s = '';
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = this.board[r][c];
          s += p ? (p.side === 'r' ? p.type : p.type.toLowerCase()) : '.';
        }
      }
      return `${s}:${this.turn}`;
    }

    _recordPosition() {
      const key = this.positionKey();
      const count = (this.positionCounts.get(key) || 0) + 1;
      this.positionCounts.set(key, count);
      return count;
    }

    findKing(side, board = this.board) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = board[r][c];
          if (p && p.side === side && p.type === 'K') {
            return { r, c };
          }
        }
      }
      return null;
    }

    /**
     * 檢查王見王（將帥對臉）
     */
    kingsFacing(board = this.board) {
      const rk = this.findKing('r', board);
      const bk = this.findKing('b', board);
      if (!rk || !bk || rk.c !== bk.c) return false;
      for (let r = bk.r + 1; r < rk.r; r++) {
        if (board[r][rk.c]) return false;
      }
      return true;
    }

    /**
     * 判斷某方棋子在 (r, c) 是否能攻擊到目標 (tr, tc)（不含王見王檢查，用於將軍判定）
     */
    _pseudoAttacksSquare(r, c, tr, tc, board = this.board) {
      const p = board[r][c];
      if (!p) return false;
      const dr = tr - r;
      const dc = tc - c;
      const adr = Math.abs(dr);
      const adc = Math.abs(dc);

      switch (p.type) {
        case 'K':
          return adr + adc === 1 && inPalace(tr, tc, p.side);
        case 'A':
          return adr === 1 && adc === 1 && inPalace(tr, tc, p.side);
        case 'E': {
          if (adr !== 2 || adc !== 2 || !onOwnSide(tr, p.side)) return false;
          const eyeR = r + dr / 2;
          const eyeC = c + dc / 2;
          return !board[eyeR][eyeC];
        }
        case 'H': {
          if (!((adr === 2 && adc === 1) || (adr === 1 && adc === 2))) return false;
          const legR = adr === 2 ? r + dr / 2 : r;
          const legC = adc === 2 ? c + dc / 2 : c;
          return !board[legR][legC];
        }
        case 'R': {
          if (dr !== 0 && dc !== 0) return false;
          const stepR = Math.sign(dr);
          const stepC = Math.sign(dc);
          let cr = r + stepR;
          let cc = c + stepC;
          while (cr !== tr || cc !== tc) {
            if (board[cr][cc]) return false;
            cr += stepR;
            cc += stepC;
          }
          return true;
        }
        case 'C': {
          if (dr !== 0 && dc !== 0) return false;
          const stepR = Math.sign(dr);
          const stepC = Math.sign(dc);
          let cr = r + stepR;
          let cc = c + stepC;
          let screens = 0;
          while (cr !== tr || cc !== tc) {
            if (board[cr][cc]) screens++;
            cr += stepR;
            cc += stepC;
          }
          return board[tr][tc] ? screens === 1 : screens === 0;
        }
        case 'P': {
          const forward = p.side === 'r' ? -1 : 1;
          if (dr === forward && dc === 0) return true;
          if (!onOwnSide(r, p.side) && dr === 0 && adc === 1) return true;
          return false;
        }
        default:
          return false;
      }
    }

    isInCheck(side, board = this.board) {
      const king = this.findKing(side, board);
      if (!king) return true;
      const opp = opponent(side);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = board[r][c];
          if (p && p.side === opp) {
            if (this._pseudoAttacksSquare(r, c, king.r, king.c, board)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    _generatePseudoMovesForPiece(r, c, board = this.board) {
      const p = board[r][c];
      if (!p) return [];
      const moves = [];
      const tryAdd = (tr, tc) => {
        if (!inBounds(tr, tc)) return;
        const target = board[tr][tc];
        if (target && target.side === p.side) return;
        moves.push({ fromR: r, fromC: c, toR: tr, toC: tc });
      };

      switch (p.type) {
        case 'K': {
          const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
          for (const [dr, dc] of dirs) {
            const tr = r + dr;
            const tc = c + dc;
            if (inPalace(tr, tc, p.side)) tryAdd(tr, tc);
          }
          break;
        }
        case 'A': {
          const dirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
          for (const [dr, dc] of dirs) {
            const tr = r + dr;
            const tc = c + dc;
            if (inPalace(tr, tc, p.side)) tryAdd(tr, tc);
          }
          break;
        }
        case 'E': {
          const dirs = [[-2, -2], [-2, 2], [2, -2], [2, 2]];
          for (const [dr, dc] of dirs) {
            const tr = r + dr;
            const tc = c + dc;
            if (!inBounds(tr, tc) || !onOwnSide(tr, p.side)) continue;
            if (!board[r + dr / 2][c + dc / 2]) tryAdd(tr, tc);
          }
          break;
        }
        case 'H': {
          const jumps = [
            [-2, -1, -1, 0], [-2, 1, -1, 0],
            [2, -1, 1, 0], [2, 1, 1, 0],
            [-1, -2, 0, -1], [1, -2, 0, -1],
            [-1, 2, 0, 1], [1, 2, 0, 1]
          ];
          for (const [dr, dc, lr, lc] of jumps) {
            const tr = r + dr;
            const tc = c + dc;
            if (!inBounds(tr, tc)) continue;
            if (!board[r + lr][c + lc]) tryAdd(tr, tc);
          }
          break;
        }
        case 'R': {
          const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
          for (const [dr, dc] of dirs) {
            let tr = r + dr;
            let tc = c + dc;
            while (inBounds(tr, tc)) {
              const target = board[tr][tc];
              if (!target) {
                moves.push({ fromR: r, fromC: c, toR: tr, toC: tc });
              } else {
                if (target.side !== p.side) {
                  moves.push({ fromR: r, fromC: c, toR: tr, toC: tc });
                }
                break;
              }
              tr += dr;
              tc += dc;
            }
          }
          break;
        }
        case 'C': {
          const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
          for (const [dr, dc] of dirs) {
            let tr = r + dr;
            let tc = c + dc;
            let jumped = false;
            while (inBounds(tr, tc)) {
              const target = board[tr][tc];
              if (!jumped) {
                if (!target) {
                  moves.push({ fromR: r, fromC: c, toR: tr, toC: tc });
                } else {
                  jumped = true;
                }
              } else if (target) {
                if (target.side !== p.side) {
                  moves.push({ fromR: r, fromC: c, toR: tr, toC: tc });
                }
                break;
              }
              tr += dr;
              tc += dc;
            }
          }
          break;
        }
        case 'P': {
          const forward = p.side === 'r' ? -1 : 1;
          tryAdd(r + forward, c);
          if (!onOwnSide(r, p.side)) {
            tryAdd(r, c - 1);
            tryAdd(r, c + 1);
          }
          break;
        }
      }
      return moves;
    }

    _isLegalMoveOnBoard(move, side) {
      const { fromR, fromC, toR, toC } = move;
      const moving = this.board[fromR][fromC];
      const captured = this.board[toR][toC];

      this.board[toR][toC] = moving;
      this.board[fromR][fromC] = null;

      const legal = !this.kingsFacing(this.board) && !this.isInCheck(side, this.board);

      this.board[fromR][fromC] = moving;
      this.board[toR][toC] = captured;
      return legal;
    }

    getLegalMovesForSquare(r, c) {
      const p = this.board[r][c];
      if (!p || p.side !== this.turn || this.result) return [];
      const pseudo = this._generatePseudoMovesForPiece(r, c, this.board);
      return pseudo.filter((m) => this._isLegalMoveOnBoard(m, p.side));
    }

    getAllLegalMoves(side = this.turn) {
      if (this.result) return [];
      const all = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = this.board[r][c];
          if (p && p.side === side) {
            const pseudo = this._generatePseudoMovesForPiece(r, c, this.board);
            for (const m of pseudo) {
              if (this._isLegalMoveOnBoard(m, side)) {
                all.push(m);
              }
            }
          }
        }
      }
      return all;
    }

    /**
     * 產生中文縱線記譜（需在實際落子前呼叫）
     */
    formatMoveNotation(move) {
      const { fromR, fromC, toR, toC } = move;
      const p = this.board[fromR][fromC];
      if (!p) return '';
      const side = p.side;
      const name = PIECE_LABELS[side][p.type];

      const colNum = (c) => (side === 'r' ? (9 - c) : (c + 1));
      const numStr = (n) => (side === 'r' ? RED_NUMERALS[n] : String(n));

      // 檢查同直線上是否有同類己方棋子
      const sameFileRows = [];
      for (let r = 0; r < ROWS; r++) {
        const other = this.board[r][fromC];
        if (other && other.side === side && other.type === p.type) {
          sameFileRows.push(r);
        }
      }

      let prefix = '';
      if (sameFileRows.length === 1) {
        prefix = `${name}${numStr(colNum(fromC))}`;
      } else {
        // 依前進方向排序（最接近對方底線者為「前」）
        sameFileRows.sort((a, b) => (side === 'r' ? a - b : b - a));
        const idx = sameFileRows.indexOf(fromR);
        if (sameFileRows.length === 2) {
          prefix = `${idx === 0 ? '前' : '後'}${name}`;
        } else if (sameFileRows.length === 3) {
          prefix = `${['前', '中', '後'][idx]}${name}`;
        } else {
          prefix = `${numStr(idx + 1)}${name}`;
        }
      }

      const dr = toR - fromR;
      if (dr === 0) {
        return `${prefix}平${numStr(colNum(toC))}`;
      }

      const isForward = side === 'r' ? dr < 0 : dr > 0;
      const dirChar = isForward ? '進' : '退';
      const straightTypes = new Set(['K', 'R', 'C', 'P']);
      const targetVal = straightTypes.has(p.type) ? Math.abs(dr) : colNum(toC);
      return `${prefix}${dirChar}${numStr(targetVal)}`;
    }

    makeMove(fromR, fromC, toR, toC) {
      if (this.result) return null;
      const p = inBounds(fromR, fromC) ? this.board[fromR][fromC] : null;
      if (!p || p.side !== this.turn) return null;

      const legal = this.getLegalMovesForSquare(fromR, fromC);
      const matched = legal.find((m) => m.toR === toR && m.toC === toC);
      if (!matched) return null;

      const notation = this.formatMoveNotation(matched);
      const captured = this.board[toR][toC];
      const prevHalfmove = this.halfmoveClock;
      const prevResult = this.result;

      this.board[toR][toC] = p;
      this.board[fromR][fromC] = null;

      if (captured) {
        this.halfmoveClock = 0;
      } else {
        this.halfmoveClock++;
      }

      if (this.turn === 'b') {
        this.fullmoveNumber++;
      }

      const movedSide = this.turn;
      this.turn = opponent(this.turn);
      const repCount = this._recordPosition();
      const inCheck = this.isInCheck(this.turn, this.board);
      this._evaluateGameEnd(repCount);

      const record = {
        fromR,
        fromC,
        toR,
        toC,
        piece: { ...p },
        captured: captured ? { ...captured } : null,
        notation,
        side: movedSide,
        inCheck,
        prevHalfmove,
        prevResult
      };
      this.history.push(record);
      return record;
    }

    undo() {
      if (this.history.length === 0) return null;
      const key = this.positionKey();
      const curCount = this.positionCounts.get(key) || 0;
      if (curCount <= 1) {
        this.positionCounts.delete(key);
      } else {
        this.positionCounts.set(key, curCount - 1);
      }

      const last = this.history.pop();
      this.board[last.fromR][last.fromC] = { ...last.piece };
      this.board[last.toR][last.toC] = last.captured ? { ...last.captured } : null;
      this.turn = last.side;
      if (this.turn === 'b') {
        this.fullmoveNumber = Math.max(1, this.fullmoveNumber - 1);
      }
      this.halfmoveClock = last.prevHalfmove;
      this.result = last.prevResult || null;
      return last;
    }

    hasInsufficientMaterial() {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = this.board[r][c];
          if (!p) continue;
          if (p.type === 'R' || p.type === 'H' || p.type === 'C' || p.type === 'P') {
            return false;
          }
        }
      }
      return true;
    }

    _evaluateGameEnd(repCount = 1) {
      const legalMoves = this.getAllLegalMoves(this.turn);
      if (legalMoves.length === 0) {
        const winner = opponent(this.turn);
        const inCheck = this.isInCheck(this.turn, this.board);
        this.result = {
          winner,
          reason: inCheck ? 'checkmate' : 'stalemate'
        };
        return;
      }

      if (this.hasInsufficientMaterial()) {
        this.result = { winner: 'draw', reason: 'insufficient_material' };
        return;
      }

      if (this.halfmoveClock >= 120) {
        this.result = { winner: 'draw', reason: 'sixty_move_rule' };
        return;
      }

      if (repCount >= 3) {
        this.result = { winner: 'draw', reason: 'threefold_repetition' };
      }
    }
  }

  XiangqiEngine.ROWS = ROWS;
  XiangqiEngine.COLS = COLS;
  XiangqiEngine.INITIAL_FEN = INITIAL_FEN;
  XiangqiEngine.PIECE_LABELS = PIECE_LABELS;
  XiangqiEngine.opponent = opponent;

  return XiangqiEngine;
});
