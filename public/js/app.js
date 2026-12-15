/**
 * 楚河象棋社 · Chuhe Xiangqi Club 主控制器
 */
(function () {
  'use strict';

  const engine = new XiangqiEngine();
  const sound = new SoundEngine();
  const online = new OnlineClient();

  const state = {
    mode: 'ai', // 'ai' | 'local' | 'online'
    flipped: false,
    selected: null, // { r, c }
    legalMoves: [],
    aiDifficulty: 'medium',
    aiPlayerSide: 'r',
    aiThinking: false,
    autoFlipLocal: false,
    reviewIndex: null, // null = live, number = viewing history[0..reviewIndex]

    // 線上對戰狀態
    roomCode: null,
    myRole: null, // 'r' | 'b' | 'spectator'
    onlineClocks: { r: 0, b: 0, unlimited: true },
    lastClockSyncAt: 0,
    onlineActiveTurn: 'r',
    onlinePlayersReady: false,
    networkInfo: { lanUrls: [], publicUrl: '' },
    activeLinkType: null, // 'public' | 'lan'
    qrCollapsed: false,
    offlineClocks: { r: 0, b: 0, incMs: 0, unlimited: true, lastTickAt: 0 }
  };

  const OFFLINE_TIME_PRESETS = {
    none:    { baseMs: 0, incMs: 0 },
    '5+0':   { baseMs: 5 * 60 * 1000, incMs: 0 },
    '10+0':  { baseMs: 10 * 60 * 1000, incMs: 0 },
    '15+10': { baseMs: 15 * 60 * 1000, incMs: 10000 },
    '20+0':  { baseMs: 20 * 60 * 1000, incMs: 0 }
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg, duration = 3400) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => {
      el.remove();
    }, duration);
  }

  function toDisplayCoords(r, c) {
    const dr = state.flipped ? (9 - r) : r;
    const dc = state.flipped ? (8 - c) : c;
    return {
      leftPct: ((dc * 100 + 50) / 900) * 100,
      topPct: ((dr * 100 + 50) / 1000) * 100
    };
  }

  function renderBoardMarkers() {
    const group = $('boardMarkersGroup');
    if (!group) return;
    const points = [
      // 砲/炮位
      [2, 1], [2, 7], [7, 1], [7, 7],
      // 卒/兵位
      [3, 0], [3, 2], [3, 4], [3, 6], [3, 8],
      [6, 0], [6, 2], [6, 4], [6, 6], [6, 8]
    ];
    const gap = 10;
    const arm = 16;
    let paths = '';

    for (const [r, c] of points) {
      const cx = 50 + c * 100;
      const cy = 50 + r * 100;
      const corners = [];
      if (c > 0) {
        corners.push([-1, -1], [-1, 1]);
      }
      if (c < 8) {
        corners.push([1, -1], [1, 1]);
      }
      for (const [sx, sy] of corners) {
        const x0 = cx + sx * gap;
        const y0 = cy + sy * gap;
        paths += `M ${x0 + sx * arm} ${y0} L ${x0} ${y0} L ${x0} ${y0 + sy * arm} `;
      }
    }
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', paths);
    group.innerHTML = '';
    group.appendChild(pathEl);
  }

  function getBoardSnapshotForView() {
    if (state.reviewIndex === null || state.reviewIndex >= engine.history.length - 1) {
      return {
        board: engine.board,
        turn: engine.turn,
        lastMove: engine.history[engine.history.length - 1] || null,
        isLive: true
      };
    }
    const temp = new XiangqiEngine();
    for (let i = 0; i <= state.reviewIndex; i++) {
      const h = engine.history[i];
      temp.makeMove(h.fromR, h.fromC, h.toR, h.toC);
    }
    return {
      board: temp.board,
      turn: temp.turn,
      lastMove: temp.history[temp.history.length - 1] || null,
      isLive: false
    };
  }

  function renderBoard() {
    const overlay = $('boardOverlayLayer');
    const piecesLayer = $('boardPiecesLayer');
    overlay.innerHTML = '';
    piecesLayer.innerHTML = '';

    const view = getBoardSnapshotForView();
    const board = view.board;

    // 最後一步標記
    if (view.lastMove) {
      for (const pt of [
        { r: view.lastMove.fromR, c: view.lastMove.fromC },
        { r: view.lastMove.toR, c: view.lastMove.toC }
      ]) {
        const pos = toDisplayCoords(pt.r, pt.c);
        const box = document.createElement('div');
        box.className = 'last-move-box';
        box.style.left = `${pos.leftPct}%`;
        box.style.top = `${pos.topPct}%`;
        overlay.appendChild(box);
      }
    }

    // 合法步提示
    if (view.isLive && state.selected) {
      for (const m of state.legalMoves) {
        const pos = toDisplayCoords(m.toR, m.toC);
        const target = board[m.toR][m.toC];
        const marker = document.createElement('div');
        marker.className = target ? 'legal-capture-ring' : 'legal-dot';
        marker.style.left = `${pos.leftPct}%`;
        marker.style.top = `${pos.topPct}%`;
        overlay.appendChild(marker);
      }
    }

    // 檢查將軍位置
    const checkSide = view.isLive && engine.isInCheck(engine.turn) ? engine.turn : null;

    // 格點點擊區 + 棋子
    for (let r = 0; r < XiangqiEngine.ROWS; r++) {
      for (let c = 0; c < XiangqiEngine.COLS; c++) {
        const pos = toDisplayCoords(r, c);

        const hitbox = document.createElement('div');
        hitbox.className = 'square-hitbox';
        hitbox.style.left = `${pos.leftPct}%`;
        hitbox.style.top = `${pos.topPct}%`;
        hitbox.addEventListener('click', () => handleSquareClick(r, c));
        piecesLayer.appendChild(hitbox);

        const p = board[r][c];
        if (p) {
          const pieceEl = document.createElement('div');
          pieceEl.className = `piece ${p.side === 'r' ? 'red' : 'black'}`;
          if (view.isLive && state.selected && state.selected.r === r && state.selected.c === c) {
            pieceEl.classList.add('selected');
          }
          if (checkSide && p.side === checkSide && p.type === 'K') {
            pieceEl.classList.add('in-check');
          }
          pieceEl.textContent = XiangqiEngine.PIECE_LABELS[p.side][p.type];
          pieceEl.style.left = `${pos.leftPct}%`;
          pieceEl.style.top = `${pos.topPct}%`;
          pieceEl.addEventListener('click', (ev) => {
            ev.stopPropagation();
            handleSquareClick(r, c);
          });
          piecesLayer.appendChild(pieceEl);
        }
      }
    }

    updateStatusAndPlayers();
    renderMovesList();
  }

  function formatMs(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '00:00';
    const totalSec = Math.ceil(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function updateStatusAndPlayers() {
    const topSide = state.flipped ? 'r' : 'b';
    const bottomSide = state.flipped ? 'b' : 'r';

    const setBar = (prefix, side) => {
      const badge = $(`${prefix}SideBadge`);
      const nameEl = $(`${prefix}PlayerName`);
      const dot = $(`${prefix}TurnDot`);
      badge.className = `side-badge side-${side}`;
      badge.textContent = side === 'r' ? '紅方' : '黑方';

      if (state.mode === 'ai') {
        nameEl.textContent = side === state.aiPlayerSide ? '我方棋手' : 'AI 棋手';
      } else if (state.mode === 'local') {
        nameEl.textContent = side === 'r' ? '紅方棋手' : '黑方棋手';
      } else {
        if (state.myRole === side) nameEl.textContent = '我方';
        else if (state.myRole === 'spectator') nameEl.textContent = side === 'r' ? '紅方棋手' : '黑方棋手';
        else nameEl.textContent = '對手';
      }

      dot.classList.toggle('active', !engine.result && engine.turn === side);
    };

    setBar('top', topSide);
    setBar('bottom', bottomSide);

    // 狀態文字
    const statusEl = $('gameStatusText');
    const subEl = $('gameSubStatusText');

    if (engine.result) {
      const reasonMap = {
        checkmate: '絕殺將死',
        stalemate: '困斃無子可走',
        resign: '認輸',
        timeout: '超時判負',
        draw_agreement: '雙方協議和棋',
        insufficient_material: '雙方無進攻子力，和棋',
        sixty_move_rule: '60 回合無吃子，和棋',
        threefold_repetition: '三次重複局面，和棋'
      };
      const rText = reasonMap[engine.result.reason] || '';
      if (engine.result.winner === 'draw') {
        statusEl.textContent = `和局 · ${rText}`;
      } else {
        const wText = engine.result.winner === 'r' ? '紅方勝' : '黑方勝';
        statusEl.textContent = `${wText}（${rText}）`;
      }
    } else if (state.mode === 'online' && state.roomCode && !state.onlinePlayersReady) {
      statusEl.textContent = '等待對手加入房間…';
    } else if (state.aiThinking) {
      statusEl.textContent = 'AI 思考中…';
    } else {
      const turnText = engine.turn === 'r' ? '紅方回合' : '黑方回合';
      const checkText = engine.isInCheck(engine.turn) ? ' · 將軍！' : '';
      statusEl.textContent = `${turnText}${checkText}`;
    }

    subEl.textContent = `第 ${engine.fullmoveNumber} 回合 · 共 ${engine.history.length} 步`;

    const btnDrawAi = $('btnDrawAi');
    if (btnDrawAi) {
      btnDrawAi.disabled = state.mode !== 'ai' || Boolean(engine.result);
    }
    const btnDrawLocal = $('btnDrawLocal');
    if (btnDrawLocal) {
      btnDrawLocal.disabled = state.mode !== 'local' || Boolean(engine.result);
    }
    const btnResignAi = $('btnResignAi');
    if (btnResignAi) {
      btnResignAi.disabled = state.mode !== 'ai' || Boolean(engine.result);
    }
    const btnResignLocal = $('btnResignLocal');
    if (btnResignLocal) {
      btnResignLocal.disabled = state.mode !== 'local' || Boolean(engine.result);
    }

    // 時鐘
    if (state.mode === 'online' && !state.onlineClocks.unlimited) {
      const now = Date.now();
      const elapsed = (state.onlinePlayersReady && !engine.result) ? (now - state.lastClockSyncAt) : 0;
      const rMs = state.onlineActiveTurn === 'r' ? Math.max(0, state.onlineClocks.r - elapsed) : state.onlineClocks.r;
      const bMs = state.onlineActiveTurn === 'b' ? Math.max(0, state.onlineClocks.b - elapsed) : state.onlineClocks.b;
      $('topClock').textContent = formatMs(topSide === 'r' ? rMs : bMs);
      $('bottomClock').textContent = formatMs(bottomSide === 'r' ? rMs : bMs);
    } else if ((state.mode === 'ai' || state.mode === 'local') && !state.offlineClocks.unlimited) {
      const now = Date.now();
      const elapsed = !engine.result ? (now - state.offlineClocks.lastTickAt) : 0;
      const rMs = engine.turn === 'r' ? Math.max(0, state.offlineClocks.r - elapsed) : state.offlineClocks.r;
      const bMs = engine.turn === 'b' ? Math.max(0, state.offlineClocks.b - elapsed) : state.offlineClocks.b;
      $('topClock').textContent = formatMs(topSide === 'r' ? rMs : bMs);
      $('bottomClock').textContent = formatMs(bottomSide === 'r' ? rMs : bMs);
    } else {
      $('topClock').textContent = '--:--';
      $('bottomClock').textContent = '--:--';
    }
  }

  function renderMovesList() {
    const list = $('movesList');
    if (engine.history.length === 0) {
      list.innerHTML = '<div class="empty-moves">尚無棋步記錄</div>';
      return;
    }

    list.innerHTML = '';
    const activeIdx = state.reviewIndex !== null ? state.reviewIndex : engine.history.length - 1;

    for (let i = 0; i < engine.history.length; i += 2) {
      const roundNum = Math.floor(i / 2) + 1;
      const numEl = document.createElement('div');
      numEl.className = 'move-num';
      numEl.textContent = `${roundNum}.`;
      list.appendChild(numEl);

      for (let offset = 0; offset < 2; offset++) {
        const idx = i + offset;
        const rec = engine.history[idx];
        const cell = document.createElement('div');
        if (rec) {
          cell.className = 'move-item';
          if (idx === activeIdx) cell.classList.add('current');
          cell.textContent = rec.notation;
          cell.addEventListener('click', () => {
            state.reviewIndex = idx === engine.history.length - 1 ? null : idx;
            renderBoard();
          });
        } else {
          cell.className = 'move-num';
        }
        list.appendChild(cell);
      }
    }

    if (state.reviewIndex === null) {
      list.scrollTop = list.scrollHeight;
    }
  }

  function canInteractWithBoard() {
    if (engine.result) return false;
    if (state.reviewIndex !== null) return false;
    if (state.aiThinking) return false;

    if (state.mode === 'ai') {
      return engine.turn === state.aiPlayerSide;
    }
    if (state.mode === 'online') {
      if (!state.roomCode || !state.onlinePlayersReady) return false;
      return state.myRole === engine.turn;
    }
    return true;
  }

  function handleSquareClick(r, c) {
    if (state.reviewIndex !== null) {
      state.reviewIndex = null;
      renderBoard();
      return;
    }
    if (!canInteractWithBoard()) return;

    const clickedPiece = engine.board[r][c];

    if (state.selected) {
      const move = state.legalMoves.find((m) => m.toR === r && m.toC === c);
      if (move) {
        executeMove(move.fromR, move.fromC, move.toR, move.toC);
        return;
      }
    }

    if (clickedPiece && clickedPiece.side === engine.turn) {
      if (state.selected && state.selected.r === r && state.selected.c === c) {
        state.selected = null;
        state.legalMoves = [];
      } else {
        state.selected = { r, c };
        state.legalMoves = engine.getLegalMovesForSquare(r, c);
      }
      renderBoard();
    } else {
      state.selected = null;
      state.legalMoves = [];
      renderBoard();
    }
  }

  function playFeedbackForMove(rec) {
    if (engine.result) {
      sound.playGameEnd(engine.result.winner !== 'draw');
    } else if (rec.inCheck) {
      sound.playCheck();
    } else {
      sound.playMove(Boolean(rec.captured));
    }
  }

  function settleOfflineClock(movedSide = null) {
    if ((state.mode !== 'ai' && state.mode !== 'local') || state.offlineClocks.unlimited || engine.result) return false;
    const now = Date.now();
    const elapsed = Math.max(0, now - state.offlineClocks.lastTickAt);
    const activeSide = movedSide || engine.turn;
    state.offlineClocks[activeSide] = Math.max(0, state.offlineClocks[activeSide] - elapsed);
    state.offlineClocks.lastTickAt = now;

    if (state.offlineClocks[activeSide] <= 0) {
      engine.result = {
        winner: XiangqiEngine.opponent(activeSide),
        reason: 'timeout'
      };
      state.aiThinking = false;
      state.selected = null;
      state.legalMoves = [];
      sound.playGameEnd(state.mode === 'ai' ? engine.result.winner === state.aiPlayerSide : true);
      renderBoard();
      return true;
    }

    if (movedSide && state.offlineClocks.incMs > 0) {
      state.offlineClocks[movedSide] += state.offlineClocks.incMs;
    }
    return false;
  }

  function executeMove(fromR, fromC, toR, toC) {
    if (state.mode === 'online') {
      state.selected = null;
      state.legalMoves = [];
      online.sendMove(fromR, fromC, toR, toC);
      renderBoard();
      return;
    }

    if (settleOfflineClock()) return;
    const movingSide = engine.turn;
    const rec = engine.makeMove(fromR, fromC, toR, toC);
    if (!rec) return;

    if (!state.offlineClocks.unlimited && state.offlineClocks.incMs > 0 && !engine.result) {
      state.offlineClocks[movingSide] += state.offlineClocks.incMs;
      state.offlineClocks.lastTickAt = Date.now();
    }

    state.selected = null;
    state.legalMoves = [];
    if (state.mode === 'local' && state.autoFlipLocal && !engine.result) {
      state.flipped = engine.turn === 'b';
    }

    playFeedbackForMove(rec);
    renderBoard();

    if (state.mode === 'ai' && !engine.result && engine.turn !== state.aiPlayerSide) {
      triggerAiMove();
    }
  }

  function triggerAiMove() {
    state.aiThinking = true;
    updateStatusAndPlayers();
    setTimeout(() => {
      if (engine.result || state.mode !== 'ai') {
        state.aiThinking = false;
        return;
      }
      if (settleOfflineClock()) return;
      const aiSide = engine.turn;
      const move = XiangqiAI.chooseMove(engine, state.aiDifficulty);
      state.aiThinking = false;
      if (move) {
        const rec = engine.makeMove(move.fromR, move.fromC, move.toR, move.toC);
        if (rec) {
          if (!state.offlineClocks.unlimited && state.offlineClocks.incMs > 0 && !engine.result) {
            state.offlineClocks[aiSide] += state.offlineClocks.incMs;
          }
          state.offlineClocks.lastTickAt = Date.now();
          playFeedbackForMove(rec);
        }
      }
      renderBoard();
    }, 120);
  }

  function startNewLocalOrAiGame() {
    engine.loadFEN(XiangqiEngine.INITIAL_FEN);
    state.selected = null;
    state.legalMoves = [];
    state.reviewIndex = null;
    state.aiThinking = false;

    const tcEl = state.mode === 'ai' ? $('aiTimeControl') : $('localTimeControl');
    const tcKey = tcEl ? tcEl.value : 'none';
    const preset = OFFLINE_TIME_PRESETS[tcKey] || OFFLINE_TIME_PRESETS.none;
    state.offlineClocks = {
      r: preset.baseMs,
      b: preset.baseMs,
      incMs: preset.incMs,
      unlimited: preset.baseMs === 0,
      lastTickAt: Date.now()
    };

    if (state.mode === 'ai') {
      state.aiDifficulty = $('aiDifficulty').value;
      const selectedSide = $('aiPlayerSide').value;
      state.aiPlayerSide = selectedSide === 'random'
        ? (Math.random() < 0.5 ? 'r' : 'b')
        : selectedSide;
      state.flipped = state.aiPlayerSide === 'b';
      renderBoard();
      if (selectedSide === 'random') {
        showToast(state.aiPlayerSide === 'r' ? '隨機抽籤：您執紅先手' : '隨機抽籤：您執黑後手');
      }
      if (engine.turn !== state.aiPlayerSide) {
        triggerAiMove();
      }
    } else {
      state.flipped = false;
      renderBoard();
    }
  }

  function handleLocalUndo() {
    if (state.aiThinking) return;
    if (engine.history.length === 0) return;
    if (state.mode === 'ai') {
      // 退回至玩家回合
      engine.undo();
      if (engine.turn !== state.aiPlayerSide && engine.history.length > 0) {
        engine.undo();
      }
    } else {
      engine.undo();
    }
    state.selected = null;
    state.legalMoves = [];
    state.reviewIndex = null;
    renderBoard();
  }

  function handleOfflineResign() {
    if (engine.result || state.aiThinking) return;
    if (state.mode !== 'ai' && state.mode !== 'local') return;
    const resigningSide = state.mode === 'ai' ? state.aiPlayerSide : engine.turn;
    const promptText = state.mode === 'ai'
      ? '確定要向 AI 認輸嗎？'
      : `確定要由${resigningSide === 'r' ? '紅方' : '黑方'}認輸嗎？`;
    if (!window.confirm(promptText)) return;
    engine.result = {
      winner: XiangqiEngine.opponent(resigningSide),
      reason: 'resign'
    };
    state.selected = null;
    state.legalMoves = [];
    sound.playGameEnd(false);
    renderBoard();
  }

  function handleOfflineDraw() {
    if (engine.result || state.aiThinking) return;
    if (state.mode === 'local') {
      if (!window.confirm('雙方確定要協議和棋嗎？')) return;
      engine.result = { winner: 'draw', reason: 'draw_agreement' };
      state.selected = null;
      state.legalMoves = [];
      sound.playGameEnd(true);
      renderBoard();
      return;
    }

    if (state.mode === 'ai') {
      const aiSide = XiangqiEngine.opponent(state.aiPlayerSide);
      const aiScore = XiangqiAI.evaluateBoard(engine, aiSide);
      if (aiScore > 150) {
        showToast('AI 目前子力或局面佔優，婉拒了和棋請求');
        return;
      }
      engine.result = { winner: 'draw', reason: 'draw_agreement' };
      state.selected = null;
      state.legalMoves = [];
      sound.playGameEnd(true);
      showToast('AI 同意和棋，本局和局！');
      renderBoard();
    }
  }

  function switchMode(newMode) {
    if (state.mode === 'online' && newMode !== 'online' && state.roomCode) {
      online.leaveRoom();
      resetOnlineRoomUI();
    }
    state.mode = newMode;
    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.mode === newMode);
    });
    $('panelAi').classList.toggle('hidden', newMode !== 'ai');
    $('panelLocal').classList.toggle('hidden', newMode !== 'local');
    $('panelOnline').classList.toggle('hidden', newMode !== 'online');

    if (newMode !== 'online') {
      startNewLocalOrAiGame();
    } else {
      engine.loadFEN(XiangqiEngine.INITIAL_FEN);
      state.selected = null;
      state.legalMoves = [];
      renderBoard();
      fetchNetworkInfo();
      online.connect().catch(() => {});
    }
  }

  /* ==========================================================================
     內網 / 線上開房連線邏輯
     ========================================================================== */
  function fetchNetworkInfo() {
    if (window.location.protocol === 'file:') return;
    fetch('/api/network-info')
      .then((res) => res.json())
      .then((info) => {
        state.networkInfo = info || { lanUrls: [], publicUrl: '' };
        updateInviteUrls();
      })
      .catch(() => {});
  }

  function getInviteLinks() {
    if (!state.roomCode) return { lanUrl: '', pubUrl: '' };
    const lanBase = (state.networkInfo.lanUrls && state.networkInfo.lanUrls[0]) || window.location.origin;
    const lanUrl = `${lanBase}/?room=${state.roomCode}`;
    const pubBase = state.networkInfo.publicUrl || (
      !/^(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.)/.test(window.location.hostname)
        ? window.location.origin
        : ''
    );
    const pubUrl = pubBase ? `${pubBase}/?room=${state.roomCode}` : '';
    return { lanUrl, pubUrl };
  }

  function updateInviteUrls() {
    if (!state.roomCode) return;
    const { lanUrl, pubUrl } = getInviteLinks();

    $('roomInviteCodeText').textContent = state.roomCode.split('').join(' ');
    $('tabPublicLink').disabled = !pubUrl;

    if (!state.activeLinkType) {
      state.activeLinkType = pubUrl ? 'public' : 'lan';
    } else if (state.activeLinkType === 'public' && !pubUrl) {
      state.activeLinkType = 'lan';
    }

    const isPublic = state.activeLinkType === 'public' && Boolean(pubUrl);
    $('tabPublicLink').classList.toggle('active', isPublic);
    $('tabLanLink').classList.toggle('active', !isPublic);

    const activeUrl = isPublic ? pubUrl : lanUrl;
    $('activeInviteUrl').value = activeUrl;
    $('qrFeatureDesc').textContent = isPublic
      ? '已套用外網穿透網址，手機使用 4G/5G 或任何網路掃碼皆可直接連線。'
      : '已套用內網區網網址，請確認手機與電腦連上同一個 Wi-Fi 後掃碼入座。';

    if (typeof XiangqiQR !== 'undefined' && activeUrl) {
      XiangqiQR.renderToCanvas($('roomQrCanvas'), activeUrl, 132);
      if (!$('qrZoomModal').classList.contains('hidden')) {
        XiangqiQR.renderToCanvas($('qrZoomCanvas'), activeUrl, 240);
      }
    }
  }

  function clearChatMessages() {
    const box = $('chatMessages');
    if (box) {
      box.innerHTML = '<div class="chat-empty">尚未有留言，打聲招呼吧！</div>';
    }
  }

  function appendChatMessage(msg) {
    const box = $('chatMessages');
    if (!box) return;
    const empty = box.querySelector('.chat-empty');
    if (empty) empty.remove();

    const isSelf = msg.senderRole === state.myRole;
    const item = document.createElement('div');
    item.className = `chat-msg ${isSelf ? 'self' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'chat-meta';
    const timeStr = msg.timestamp
      ? new Date(msg.timestamp).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
      : '';
    meta.textContent = `${isSelf ? '我方' : (msg.senderLabel || '棋友')} ${timeStr}`;

    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = msg.text;

    item.appendChild(meta);
    item.appendChild(bubble);
    box.appendChild(item);
    box.scrollTop = box.scrollHeight;
  }

  function sendChatFromInput() {
    const input = $('chatInput');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    online.sendChat(text);
    input.value = '';
  }

  function resetOnlineRoomUI() {
    state.roomCode = null;
    state.myRole = null;
    state.onlinePlayersReady = false;
    $('roomCodeBadge').classList.add('hidden');
    $('onlineLobbyBox').classList.remove('hidden');
    $('onlineRoomBox').classList.add('hidden');
    $('btnOnlineRematch').classList.add('hidden');
    $('chatCard').classList.add('hidden');
    clearChatMessages();
  }

  function applyOnlineState(msg) {
    state.roomCode = msg.roomCode;
    if (msg.role) state.myRole = msg.role;
    state.flipped = state.myRole === 'b';
    state.onlinePlayersReady = Boolean(msg.playersReady);

    if (msg.clocks) {
      state.onlineClocks = msg.clocks;
      state.lastClockSyncAt = Date.now();
      state.onlineActiveTurn = msg.turn || 'r';
    }

    if (msg.fen) {
      engine.loadFEN(msg.fen);
    }
    if (Array.isArray(msg.moves)) {
      // 重建 history 記譜列表供顯示
      const replay = new XiangqiEngine();
      for (const m of msg.moves) {
        replay.makeMove(m.fromR, m.fromC, m.toR, m.toC);
      }
      engine.history = replay.history;
      engine.board = replay.board;
      engine.turn = replay.turn;
      engine.fullmoveNumber = replay.fullmoveNumber;
      engine.result = msg.result || replay.result;
    } else if (msg.result) {
      engine.result = msg.result;
    }

    $('roomCodeBadge').textContent = `房號：${msg.roomCode}`;
    $('roomCodeBadge').classList.remove('hidden');
    $('onlineLobbyBox').classList.add('hidden');
    $('onlineRoomBox').classList.remove('hidden');
    $('chatCard').classList.remove('hidden');
    $('btnOnlineRematch').classList.toggle('hidden', !engine.result || state.myRole === 'spectator');

    const rolePill = $('roomRolePill');
    rolePill.classList.toggle('red', state.myRole === 'r');
    rolePill.textContent = state.myRole === 'r' ? '您執紅棋' : state.myRole === 'b' ? '您執黑棋' : '觀戰中';

    const timeLabels = {
      none: '不限時',
      '5+0': '5 分鐘',
      '10+0': '10 分鐘',
      '15+10': '15 分＋10 秒',
      '20+0': '20 分鐘'
    };
    const timePill = $('roomTimePill');
    if (timePill) {
      timePill.textContent = `⏱ ${timeLabels[msg.timeControl] || '10 分鐘'}`;
    }

    $('roomWaitText').textContent = state.onlinePlayersReady
      ? '👥 對手已入座，祝對弈愉快！'
      : '👥 等待對手掃碼或輸入邀請碼加入…';
    $('roomWaitDot').classList.toggle('ready', state.onlinePlayersReady);

    const isPlayer = state.myRole === 'r' || state.myRole === 'b';
    $('btnOnlineUndo').disabled = !isPlayer || Boolean(engine.result) || engine.history.length === 0;
    $('btnOnlineDraw').disabled = !isPlayer || Boolean(engine.result) || !state.onlinePlayersReady;
    $('btnOnlineResign').disabled = !isPlayer || Boolean(engine.result) || !state.onlinePlayersReady;

    updateInviteUrls();
    renderBoard();
  }

  function setupOnlineEvents() {
    online.on('connection', ({ connected }) => {
      const pill = $('wsStatusPill');
      pill.textContent = connected ? '伺服器已連線' : '未連線';
      pill.classList.toggle('connected', connected);
    });

    online.on('room_state', (msg) => {
      const prevLen = engine.history.length;
      applyOnlineState(msg);
      if (engine.history.length > prevLen) {
        const last = engine.history[engine.history.length - 1];
        playFeedbackForMove(last);
      } else if (engine.result) {
        sound.playGameEnd(engine.result.winner === state.myRole);
      }
    });

    online.on('opponent_joined', () => {
      showToast('對手已加入房間，對局開始！');
    });

    online.on('opponent_left', () => {
      showToast('對手暫時離開了房間');
    });

    online.on('draw_offer', () => {
      const accept = window.confirm('對手提出和棋請求，是否同意和棋？');
      online.respondDraw(accept);
    });

    online.on('undo_request', () => {
      const accept = window.confirm('對手請求悔棋一步，是否同意？');
      online.respondUndo(accept);
    });

    online.on('info', (msg) => {
      if (msg.message) showToast(msg.message);
    });

    online.on('chat_message', (msg) => {
      appendChatMessage(msg);
    });

    online.on('error', (msg) => {
      showToast(msg.message || '操作失敗');
    });
  }

  function copyToClipboard(text, label) {
    if (!text) return;
    navigator.clipboard.writeText(text)
      .then(() => showToast(`已複製${label}`))
      .catch(() => showToast('複製失敗，請手動選取複製'));
  }

  /* ==========================================================================
     事件綁定與初始化
     ========================================================================== */
  function bindEvents() {
    $('themeSelect').addEventListener('change', (e) => {
      document.body.setAttribute('data-theme', e.target.value);
    });

    $('btnFlipBoard').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderBoard();
    });

    function updateSoundUI() {
      const pct = Math.round(sound.volume * 100);
      $('volumeSlider').value = String(pct);
      $('volumeValue').textContent = `${pct}%`;
      $('btnSound').textContent = (sound.enabled && pct > 0) ? '🔊' : '🔇';
    }

    // 載入儲存的音量設定
    try {
      const savedVol = localStorage.getItem('chuhe_volume');
      const savedEnabled = localStorage.getItem('chuhe_sound_enabled');
      if (savedVol !== null) sound.setVolume(parseFloat(savedVol));
      if (savedEnabled !== null) sound.enabled = savedEnabled !== 'false';
    } catch {}
    updateSoundUI();

    $('btnSound').addEventListener('click', () => {
      sound.enabled = !sound.enabled;
      if (sound.enabled && sound.volume === 0) {
        sound.setVolume(0.8);
      }
      try {
        localStorage.setItem('chuhe_sound_enabled', String(sound.enabled));
        localStorage.setItem('chuhe_volume', String(sound.volume));
      } catch {}
      updateSoundUI();
    });

    $('volumeSlider').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      sound.setVolume(val / 100);
      sound.enabled = val > 0;
      try {
        localStorage.setItem('chuhe_volume', String(sound.volume));
        localStorage.setItem('chuhe_sound_enabled', String(sound.enabled));
      } catch {}
      updateSoundUI();
    });

    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchMode(tab.dataset.mode));
    });

    $('btnNewAiGame').addEventListener('click', startNewLocalOrAiGame);
    $('btnNewLocalGame').addEventListener('click', startNewLocalOrAiGame);
    $('btnUndoLocal').addEventListener('click', handleLocalUndo);
    $('btnUndoLocal2').addEventListener('click', handleLocalUndo);
    $('btnDrawAi').addEventListener('click', handleOfflineDraw);
    $('btnDrawLocal').addEventListener('click', handleOfflineDraw);
    $('btnResignAi').addEventListener('click', handleOfflineResign);
    $('btnResignLocal').addEventListener('click', handleOfflineResign);
    $('chkAutoFlip').addEventListener('change', (e) => {
      state.autoFlipLocal = e.target.checked;
    });

    $('btnCreateRoom').addEventListener('click', () => {
      online.createRoom({
        preferredSide: $('onlinePreferredSide').value,
        timeControl: $('onlineTimeControl').value
      }).catch((err) => showToast(err.message));
    });

    $('btnJoinRoom').addEventListener('click', () => {
      const code = $('inputJoinCode').value.trim().toUpperCase();
      if (code.length < 4) {
        showToast('請輸入正確的房間代碼');
        return;
      }
      online.joinRoom(code).catch((err) => showToast(err.message));
    });

    $('btnCopyRoomCode').addEventListener('click', () => {
      if (state.roomCode) copyToClipboard(state.roomCode, '邀請碼');
    });
    $('btnCopyActiveUrl').addEventListener('click', () => {
      const label = state.activeLinkType === 'public' ? '外網邀請連結' : '內網區網連結';
      copyToClipboard($('activeInviteUrl').value, label);
    });
    $('tabPublicLink').addEventListener('click', () => {
      state.activeLinkType = 'public';
      updateInviteUrls();
    });
    $('tabLanLink').addEventListener('click', () => {
      state.activeLinkType = 'lan';
      updateInviteUrls();
    });
    $('btnToggleQr').addEventListener('click', () => {
      state.qrCollapsed = !state.qrCollapsed;
      $('qrFeatureBox').classList.toggle('hidden', state.qrCollapsed);
      $('btnToggleQr').textContent = state.qrCollapsed ? '⊞ 展開條碼' : '⊞ 收合條碼';
    });
    $('btnZoomQr').addEventListener('click', () => {
      const activeUrl = $('activeInviteUrl').value;
      if (!activeUrl || typeof XiangqiQR === 'undefined') return;
      XiangqiQR.renderToCanvas($('qrZoomCanvas'), activeUrl, 240);
      $('qrModalCode').textContent = `房號：${state.roomCode || '------'}`;
      $('qrZoomModal').classList.remove('hidden');
    });
    $('btnCloseQrModal').addEventListener('click', () => {
      $('qrZoomModal').classList.add('hidden');
    });
    $('qrZoomModal').addEventListener('click', (e) => {
      if (e.target === $('qrZoomModal')) {
        $('qrZoomModal').classList.add('hidden');
      }
    });

    $('btnOnlineUndo').addEventListener('click', () => online.requestUndo());
    $('btnOnlineDraw').addEventListener('click', () => online.offerDraw());
    $('btnOnlineResign').addEventListener('click', () => {
      if (window.confirm('確定要認輸嗎？')) online.resign();
    });
    $('btnOnlineRematch').addEventListener('click', () => online.requestRematch());
    $('btnLeaveRoom').addEventListener('click', () => {
      online.leaveRoom();
      resetOnlineRoomUI();
      engine.loadFEN(XiangqiEngine.INITIAL_FEN);
      renderBoard();
    });

    $('btnSendChat').addEventListener('click', sendChatFromInput);
    $('chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendChatFromInput();
      }
    });
    document.querySelectorAll('.chat-quick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        online.sendChat(btn.dataset.text || '');
      });
    });

    $('btnCopyMoves').addEventListener('click', () => {
      if (engine.history.length === 0) {
        showToast('目前尚無棋步可複製');
        return;
      }
      const lines = [];
      for (let i = 0; i < engine.history.length; i += 2) {
        const r = engine.history[i];
        const b = engine.history[i + 1];
        lines.push(`${Math.floor(i / 2) + 1}. ${r.notation}${b ? '  ' + b.notation : ''}`);
      }
      copyToClipboard(lines.join('\n'), '對局棋譜');
    });

    setInterval(() => {
      if (state.mode === 'online' && !state.onlineClocks.unlimited && state.onlinePlayersReady && !engine.result) {
        updateStatusAndPlayers();
      } else if ((state.mode === 'ai' || state.mode === 'local') && !state.offlineClocks.unlimited && !engine.result) {
        if (!settleOfflineClock()) {
          updateStatusAndPlayers();
        }
      }
    }, 250);
  }

  function init() {
    renderBoardMarkers();
    bindEvents();
    setupOnlineEvents();

    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').trim().toUpperCase();
    if (roomParam) {
      switchMode('online');
      $('inputJoinCode').value = roomParam;
      online.joinRoom(roomParam).catch((err) => showToast(err.message));
    } else {
      startNewLocalOrAiGame();
    }
  }

  init();
})();
