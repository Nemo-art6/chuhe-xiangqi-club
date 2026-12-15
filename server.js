/**
 * 楚河象棋社 · Chuhe Xiangqi Club
 * 零相依 Node.js HTTP + RFC 6455 WebSocket 伺服器（支援內網與外網開房對戰）
 * 啟動指令：node server.js
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const XiangqiEngine = require('./public/js/xiangqi-engine.js');

const DEFAULT_PORT = parseInt(process.env.PORT, 10) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const TIME_PRESETS = {
  none:    { baseMs: 0, incMs: 0 },
  '5+0':   { baseMs: 5 * 60 * 1000, incMs: 0 },
  '10+0':  { baseMs: 10 * 60 * 1000, incMs: 0 },
  '15+10': { baseMs: 15 * 60 * 1000, incMs: 10000 },
  '20+0':  { baseMs: 20 * 60 * 1000, incMs: 0 }
};

function isPrivateOrLocalHost(hostHeader) {
  const host = String(hostHeader || '').split(':')[0].toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (host.startsWith('192.168.') || host.startsWith('10.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true;
  return false;
}

function getLanIPv4Addresses() {
  const nets = os.networkInterfaces();
  const list = [];
  for (const iface of Object.values(nets)) {
    for (const addr of iface || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        list.push(addr.address);
      }
    }
  }
  // 優先排序常見區網網段 (192.168.x.x > 10.x.x.x > 172.16-31.x.x)
  list.sort((a, b) => {
    const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
    return rank(a) - rank(b);
  });
  return list;
}

/* ============================================================================
   輕量級 RFC 6455 WebSocket 封裝（零外部套件）
   ============================================================================ */
class WSClient {
  constructor(socket) {
    this.id = crypto.randomBytes(6).toString('hex');
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.closed = false;
    this.roomCode = null;
    this.role = null;
    this.onMessage = null;
    this.onClose = null;

    socket.on('data', (chunk) => this._handleData(chunk));
    socket.on('close', () => this._handleClose());
    socket.on('error', () => this._handleClose());
  }

  _handleData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        payloadLen = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      if (payloadLen > 65536) {
        this.close();
        return;
      }

      const frameLen = offset + (masked ? 4 : 0) + payloadLen;
      if (this.buffer.length < frameLen) return;

      let payload;
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const raw = this.buffer.subarray(offset + 4, frameLen);
        payload = Buffer.alloc(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw[i] ^ mask[i & 3];
        }
      } else {
        payload = this.buffer.subarray(offset, frameLen);
      }

      this.buffer = this.buffer.subarray(frameLen);

      if (opcode === 0x8) {
        this.close();
        return;
      } else if (opcode === 0x9) {
        this._sendFrame(0x0a, payload);
      } else if (opcode === 0x1) {
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          if (this.onMessage) this.onMessage(msg);
        } catch {
          // 忽略無效 JSON
        }
      }
    }
  }

  _sendFrame(opcode, data) {
    if (this.closed) return;
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch {
      this._handleClose();
    }
  }

  sendJSON(obj) {
    this._sendFrame(0x1, JSON.stringify(obj));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this._sendFrame(0x8, Buffer.alloc(0));
      this.socket.end();
    } catch {
      // ignore
    }
    if (this.onClose) this.onClose();
  }

  _handleClose() {
    if (this.closed) return;
    this.closed = true;
    if (this.onClose) this.onClose();
  }
}

/* ============================================================================
   伺服器與房間管理
   ============================================================================ */
function createChuheServer(options = {}) {
  const rooms = new Map();
  let detectedPublicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return crypto.randomBytes(3).toString('hex').toUpperCase();
  }

  function createRoomObj(code, timeControlKey = '10+0') {
    const preset = TIME_PRESETS[timeControlKey] || TIME_PRESETS['10+0'];
    return {
      code,
      engine: new XiangqiEngine(),
      players: { r: null, b: null },
      spectators: new Set(),
      timeControl: timeControlKey,
      preset,
      clocks: {
        r: preset.baseMs,
        b: preset.baseMs,
        unlimited: preset.baseMs === 0
      },
      lastTickAt: null,
      rematchVotes: new Set()
    };
  }

  function settleActiveClock(room) {
    if (room.clocks.unlimited || room.engine.result) return;
    if (!room.players.r || !room.players.b) return;
    const now = Date.now();
    if (room.lastTickAt) {
      const elapsed = now - room.lastTickAt;
      const turn = room.engine.turn;
      room.clocks[turn] = Math.max(0, room.clocks[turn] - elapsed);
      if (room.clocks[turn] <= 0) {
        room.engine.result = {
          winner: XiangqiEngine.opponent(turn),
          reason: 'timeout'
        };
      }
    }
    room.lastTickAt = now;
  }

  function buildRoomStatePayload(room, role) {
    return {
      type: 'room_state',
      roomCode: room.code,
      role,
      playersReady: Boolean(room.players.r && room.players.b),
      timeControl: room.timeControl,
      turn: room.engine.turn,
      fen: room.engine.toFEN(),
      moves: room.engine.history.map((m) => ({
        fromR: m.fromR,
        fromC: m.fromC,
        toR: m.toR,
        toC: m.toC,
        notation: m.notation
      })),
      result: room.engine.result,
      clocks: { ...room.clocks }
    };
  }

  function broadcastRoomState(room) {
    for (const side of ['r', 'b']) {
      const client = room.players[side];
      if (client && !client.closed) {
        client.sendJSON(buildRoomStatePayload(room, side));
      }
    }
    for (const spec of room.spectators) {
      if (!spec.closed) {
        spec.sendJSON(buildRoomStatePayload(room, 'spectator'));
      }
    }
  }

  function getOpponentClient(room, client) {
    if (room.players.r === client) return room.players.b;
    if (room.players.b === client) return room.players.r;
    return null;
  }

  function leaveCurrentRoom(client) {
    if (!client.roomCode) return;
    const room = rooms.get(client.roomCode);
    client.roomCode = null;
    if (!room) return;

    if (room.players.r === client) room.players.r = null;
    else if (room.players.b === client) room.players.b = null;
    else room.spectators.delete(client);

    const opp = getOpponentClient(room, client);
    if (opp && !opp.closed) {
      opp.sendJSON({ type: 'opponent_left' });
    }

    if (!room.players.r && !room.players.b && room.spectators.size === 0) {
      rooms.delete(room.code);
    } else {
      broadcastRoomState(room);
    }
  }

  function handleWsMessage(client, msg) {
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'create_room': {
        leaveCurrentRoom(client);
        const code = generateRoomCode();
        const room = createRoomObj(code, msg.timeControl || '10+0');
        const side = msg.preferredSide === 'random'
          ? (Math.random() < 0.5 ? 'r' : 'b')
          : (msg.preferredSide === 'b' ? 'b' : 'r');
        room.players[side] = client;
        client.roomCode = code;
        client.role = side;
        rooms.set(code, room);
        broadcastRoomState(room);
        break;
      }

      case 'join_room': {
        const code = String(msg.roomCode || '').trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          client.sendJSON({ type: 'error', message: `找不到房間 ${code}` });
          return;
        }
        leaveCurrentRoom(client);

        let role = 'spectator';
        if (!room.players.r) {
          room.players.r = client;
          role = 'r';
        } else if (!room.players.b) {
          room.players.b = client;
          role = 'b';
        } else {
          room.spectators.add(client);
        }

        client.roomCode = code;
        client.role = role;

        if (room.players.r && room.players.b && !room.lastTickAt) {
          room.lastTickAt = Date.now();
        }

        const opp = getOpponentClient(room, client);
        if (opp && !opp.closed && (role === 'r' || role === 'b')) {
          opp.sendJSON({ type: 'opponent_joined' });
        }

        broadcastRoomState(room);
        break;
      }

      case 'leave_room': {
        leaveCurrentRoom(client);
        break;
      }

      case 'move': {
        const room = rooms.get(client.roomCode);
        if (!room || !room.players.r || !room.players.b || room.engine.result) return;
        if (client.role !== room.engine.turn) {
          client.sendJSON({ type: 'error', message: '尚未輪到您落子' });
          return;
        }

        settleActiveClock(room);
        if (room.engine.result) {
          broadcastRoomState(room);
          return;
        }

        const movedSide = room.engine.turn;
        const rec = room.engine.makeMove(msg.fromR, msg.fromC, msg.toR, msg.toC);
        if (!rec) {
          client.sendJSON({ type: 'error', message: '不合法的棋步' });
          return;
        }

        if (!room.clocks.unlimited && room.preset.incMs > 0) {
          room.clocks[movedSide] += room.preset.incMs;
        }
        room.lastTickAt = Date.now();
        broadcastRoomState(room);
        break;
      }

      case 'resign': {
        const room = rooms.get(client.roomCode);
        if (!room || room.engine.result) return;
        if (client.role !== 'r' && client.role !== 'b') return;
        room.engine.result = {
          winner: XiangqiEngine.opponent(client.role),
          reason: 'resign'
        };
        broadcastRoomState(room);
        break;
      }

      case 'draw_offer': {
        const room = rooms.get(client.roomCode);
        if (!room || room.engine.result) return;
        const opp = getOpponentClient(room, client);
        if (opp && !opp.closed) {
          opp.sendJSON({ type: 'draw_offer' });
          client.sendJSON({ type: 'info', message: '已向對手提出和棋請求' });
        }
        break;
      }

      case 'draw_response': {
        const room = rooms.get(client.roomCode);
        if (!room || room.engine.result) return;
        const opp = getOpponentClient(room, client);
        if (msg.accept) {
          room.engine.result = { winner: 'draw', reason: 'draw_agreement' };
          broadcastRoomState(room);
        } else if (opp && !opp.closed) {
          opp.sendJSON({ type: 'info', message: '對手婉拒了和棋請求' });
        }
        break;
      }

      case 'undo_request': {
        const room = rooms.get(client.roomCode);
        if (!room || room.engine.result || room.engine.history.length === 0) return;
        const opp = getOpponentClient(room, client);
        if (opp && !opp.closed) {
          opp.sendJSON({ type: 'undo_request' });
          client.sendJSON({ type: 'info', message: '已送出悔棋請求，等待對手確認' });
        }
        break;
      }

      case 'undo_response': {
        const room = rooms.get(client.roomCode);
        if (!room || room.engine.result) return;
        const opp = getOpponentClient(room, client);
        if (msg.accept) {
          room.engine.undo();
          room.lastTickAt = Date.now();
          broadcastRoomState(room);
        } else if (opp && !opp.closed) {
          opp.sendJSON({ type: 'info', message: '對手不同意悔棋' });
        }
        break;
      }

      case 'rematch': {
        const room = rooms.get(client.roomCode);
        if (!room || !room.engine.result) return;
        if (client.role !== 'r' && client.role !== 'b') return;
        room.rematchVotes.add(client.role);
        if (room.rematchVotes.size >= 2 || !getOpponentClient(room, client)) {
          // 交換執紅／執黑
          const oldR = room.players.r;
          const oldB = room.players.b;
          room.players.r = oldB;
          room.players.b = oldR;
          if (room.players.r) room.players.r.role = 'r';
          if (room.players.b) room.players.b.role = 'b';

          room.engine.loadFEN(XiangqiEngine.INITIAL_FEN);
          room.clocks = {
            r: room.preset.baseMs,
            b: room.preset.baseMs,
            unlimited: room.preset.baseMs === 0
          };
          room.lastTickAt = (room.players.r && room.players.b) ? Date.now() : null;
          room.rematchVotes.clear();
          broadcastRoomState(room);
        } else {
          const opp = getOpponentClient(room, client);
          if (opp && !opp.closed) {
            opp.sendJSON({ type: 'info', message: '對手邀請交換執紅再戰一局，請點擊「交換執紅再戰一局」' });
          }
        }
        break;
      }

      case 'chat_message': {
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const text = String(msg.text || '').trim().slice(0, 200);
        if (!text) return;

        const senderLabel = client.role === 'r' ? '紅方' : client.role === 'b' ? '黑方' : '觀戰';
        const payload = {
          type: 'chat_message',
          senderRole: client.role || 'spectator',
          senderLabel,
          text,
          timestamp: Date.now()
        };

        for (const side of ['r', 'b']) {
          const target = room.players[side];
          if (target && !target.closed) target.sendJSON(payload);
        }
        for (const spec of room.spectators) {
          if (!spec.closed) spec.sendJSON(payload);
        }
        break;
      }
    }
  }

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    // 若使用者透過外網代理（如 Cloudflare Tunnel）訪問，記錄其公開網址
    const hostHeader = req.headers.host || '';
    if (hostHeader && !isPrivateOrLocalHost(hostHeader)) {
      const proto = req.headers['x-forwarded-proto'] || 'https';
      detectedPublicUrl = `${proto}://${hostHeader}`;
    }

    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', rooms: rooms.size }));
      return;
    }

    if (pathname === '/api/network-info') {
      const addr = server.address();
      const port = (addr && typeof addr === 'object') ? addr.port : DEFAULT_PORT;
      const lanUrls = getLanIPv4Addresses().map((ip) => `http://${ip}:${port}`);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        port,
        lanUrls,
        publicUrl: detectedPublicUrl
      }));
      return;
    }

    const safePath = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(PUBLIC_DIR, safePath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(content);
    });
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const acceptKey = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
    );

    const client = new WSClient(socket);
    client.onMessage = (msg) => handleWsMessage(client, msg);
    client.onClose = () => leaveCurrentRoom(client);
  });

  // 定期檢查計時超時
  const clockInterval = setInterval(() => {
    for (const room of rooms.values()) {
      if (!room.clocks.unlimited && !room.engine.result && room.players.r && room.players.b) {
        settleActiveClock(room);
        if (room.engine.result) {
          broadcastRoomState(room);
        }
      }
    }
  }, 1000);
  if (clockInterval.unref) clockInterval.unref();

  server.on('close', () => clearInterval(clockInterval));

  return server;
}

if (require.main === module) {
  const server = createChuheServer();
  server.listen(DEFAULT_PORT, '0.0.0.0', () => {
    const lanIps = getLanIPv4Addresses();
    console.log('============================================================');
    console.log('  楚河象棋社 · Chuhe Xiangqi Club 伺服器已啟動');
    console.log('============================================================');
    console.log(`  本機網址：http://localhost:${DEFAULT_PORT}`);
    if (lanIps.length > 0) {
      console.log('  內網連線網址（同 Wi-Fi／區域網路手機與電腦可用）：');
      for (const ip of lanIps) {
        console.log(`    -> http://${ip}:${DEFAULT_PORT}`);
      }
    }
    console.log('============================================================');
  });
}

module.exports = { createChuheServer, getLanIPv4Addresses };
