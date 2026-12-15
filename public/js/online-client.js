/**
 * 楚河象棋社 · WebSocket 線上開房連線模組
 */
(function (root) {
  'use strict';

  class OnlineClient {
    constructor() {
      this.ws = null;
      this.connected = false;
      this.listeners = new Map();
      this.pendingQueue = [];
      this.wsUrl = this._resolveWsUrl();
    }

    _resolveWsUrl() {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/ws`;
    }

    on(event, fn) {
      if (!this.listeners.has(event)) this.listeners.set(event, new Set());
      this.listeners.get(event).add(fn);
    }

    _emit(event, payload) {
      const set = this.listeners.get(event);
      if (!set) return;
      for (const fn of set) {
        try {
          fn(payload);
        } catch (err) {
          console.error(err);
        }
      }
    }

    connect() {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return Promise.resolve();
      }
      if (window.location.protocol === 'file:') {
        return Promise.reject(new Error('離線開啟 HTML 無法使用線上開房，請執行 start-lan.bat 啟動伺服器'));
      }

      return new Promise((resolve, reject) => {
        const ws = new WebSocket(this.wsUrl);
        this.ws = ws;
        let settled = false;

        ws.addEventListener('open', () => {
          this.connected = true;
          settled = true;
          this._emit('connection', { connected: true });
          while (this.pendingQueue.length > 0) {
            ws.send(JSON.stringify(this.pendingQueue.shift()));
          }
          resolve();
        });

        ws.addEventListener('message', (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            this._emit(msg.type, msg);
          } catch {
            // ignore invalid JSON
          }
        });

        ws.addEventListener('close', () => {
          this.connected = false;
          this._emit('connection', { connected: false });
          if (!settled) {
            settled = true;
            reject(new Error('無法連線至線上對戰伺服器'));
          }
        });

        ws.addEventListener('error', () => {
          if (!settled) {
            settled = true;
            reject(new Error('WebSocket 連線失敗'));
          }
        });
      });
    }

    send(payload) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(payload));
      } else {
        this.pendingQueue.push(payload);
        this.connect().catch(() => {});
      }
    }

    createRoom(options = {}) {
      return this.connect().then(() => {
        this.send({
          type: 'create_room',
          preferredSide: options.preferredSide || 'r',
          timeControl: options.timeControl || '10+0',
          playerName: options.playerName || '棋友'
        });
      });
    }

    joinRoom(roomCode, playerName = '棋友') {
      return this.connect().then(() => {
        this.send({
          type: 'join_room',
          roomCode: String(roomCode || '').trim().toUpperCase(),
          playerName
        });
      });
    }

    sendMove(fromR, fromC, toR, toC) {
      this.send({ type: 'move', fromR, fromC, toR, toC });
    }

    resign() {
      this.send({ type: 'resign' });
    }

    offerDraw() {
      this.send({ type: 'draw_offer' });
    }

    respondDraw(accept) {
      this.send({ type: 'draw_response', accept: Boolean(accept) });
    }

    requestUndo() {
      this.send({ type: 'undo_request' });
    }

    respondUndo(accept) {
      this.send({ type: 'undo_response', accept: Boolean(accept) });
    }

    requestRematch() {
      this.send({ type: 'rematch' });
    }

    sendChat(text) {
      const clean = String(text || '').trim();
      if (clean) {
        this.send({ type: 'chat_message', text: clean });
      }
    }

    leaveRoom() {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'leave_room' });
      }
    }
  }

  root.OnlineClient = OnlineClient;
})(typeof self !== 'undefined' ? self : this);
