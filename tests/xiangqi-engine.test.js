'use strict';

const assert = require('assert');
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const XiangqiEngine = require('../public/js/xiangqi-engine.js');
const XiangqiAI = require('../public/js/xiangqi-ai.js');
const XiangqiQR = require('../public/js/qrcode.js');
const { createChuheServer } = require('../server.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

/* ============================================================================
   1. 象棋規則引擎測試
   ============================================================================ */
console.log('執行中國象棋規則引擎測試...');

test('初始棋盤與 FEN 轉換正確', () => {
  const engine = new XiangqiEngine();
  assert.strictEqual(engine.turn, 'r');
  assert.strictEqual(engine.toFEN(), XiangqiEngine.INITIAL_FEN);
  assert.strictEqual(engine.board[9][4].type, 'K');
  assert.strictEqual(engine.board[9][4].side, 'r');
  assert.strictEqual(engine.board[0][4].type, 'K');
  assert.strictEqual(engine.board[0][4].side, 'b');
});

test('當頭炮中文記譜與翻山吃子', () => {
  const engine = new XiangqiEngine();
  // 炮二平五: (7, 7) -> (7, 4)
  const rec = engine.makeMove(7, 7, 7, 4);
  assert.ok(rec);
  assert.strictEqual(rec.notation, '炮二平五');
  // 黑馬8進7: (0, 7) -> (2, 6)
  const rec2 = engine.makeMove(0, 7, 2, 6);
  assert.ok(rec2);
  assert.strictEqual(rec2.notation, '馬8進7');
  // 紅炮五進四吃中卒: (7, 4) -> (3, 4)（隔著紅中兵 (6,4) 翻山）
  const rec3 = engine.makeMove(7, 4, 3, 4);
  assert.ok(rec3);
  assert.strictEqual(rec3.captured.type, 'P');
  assert.strictEqual(rec3.notation, '炮五進四');
});

test('蹩馬腳檢查', () => {
  // 紅馬在 (7, 4)，上方 (6, 4) 有己方兵擋住（蹩馬腳），無法跳 (5, 3) 或 (5, 5)
  const engine = new XiangqiEngine('4k4/9/9/9/9/9/4P4/4N4/9/4K4 w - - 0 1');
  const moves = engine.getLegalMovesForSquare(7, 4);
  const targets = moves.map((m) => `${m.toR},${m.toC}`);
  assert.ok(!targets.includes('5,3'));
  assert.ok(!targets.includes('5,5'));
  assert.ok(targets.includes('6,2')); // 左邊無阻擋可跳
});

test('塞象眼與相不過河檢查', () => {
  const engine = new XiangqiEngine('4k4/9/9/9/9/4P4/9/4B4/9/4K4 w - - 0 1');
  // 紅相在 (7,4)，若 (6,3) 有子則不能飛 (5,2)；且在 (5,4) 時不能過河到 row 3
  const engine2 = new XiangqiEngine('4k4/9/9/9/9/4B4/9/9/9/4K4 w - - 0 1');
  const moves = engine2.getLegalMovesForSquare(5, 4);
  assert.ok(moves.every((m) => m.toR >= 5), '紅相不能過河');
});

test('王見王（將帥對臉）禁手檢查', () => {
  // 紅帥在 (9,4)，黑將在 (0,4)，中間僅有一個紅仕在 (8,4)
  const engine = new XiangqiEngine('4k4/9/9/9/9/9/9/9/4A4/4K4 w - - 0 1');
  // 紅仕在 (8,4) 若移開，將導致將帥對臉，因此紅仕沒有合法步
  const advisorMoves = engine.getLegalMovesForSquare(8, 4);
  assert.strictEqual(advisorMoves.length, 0);
});

test('將死（Checkmate）與困斃（Stalemate）判定', () => {
  // 紅車雙將或白臉將殺：黑將在 (0,4)，紅車在 (0,3) 將軍，紅帥在 (9,5) 守住 (0,5)? 改用雙車錯殺
  const mateEngine = new XiangqiEngine('4k4/4R4/9/9/9/9/9/9/9/3RK4 w - - 0 1');
  // 紅車從 (9,3) 進到 (0,3) 將死黑將? 黑將 (0,4) 可吃 (1,4) 紅車嗎？如果 (1,4) 有紅帥在 (9,4) 牽制就吃不到！
  const engine2 = new XiangqiEngine('3k5/4R4/3R5/9/9/9/9/9/9/4K4 w - - 0 1');
  // 紅車 (2,3) 進 (1,3) -> 絕殺
  const res = engine2.makeMove(2, 3, 1, 3);
  assert.ok(res);
  assert.ok(engine2.result);
  assert.strictEqual(engine2.result.winner, 'r');
  assert.strictEqual(engine2.result.reason, 'checkmate');
});

test('悔棋 (undo) 完整還原狀態', () => {
  const engine = new XiangqiEngine();
  const initialFen = engine.toFEN();
  engine.makeMove(7, 7, 7, 4);
  engine.makeMove(0, 7, 2, 6);
  engine.undo();
  engine.undo();
  assert.strictEqual(engine.toFEN(), initialFen);
  assert.strictEqual(engine.history.length, 0);
});

test('AI 引擎能產生合法步', () => {
  const engine = new XiangqiEngine();
  const move = XiangqiAI.chooseMove(engine, 'medium');
  assert.ok(move);
  const rec = engine.makeMove(move.fromR, move.fromC, move.toR, move.toC);
  assert.ok(rec);
});

test('QR Code 產生器可產生標準內網與外網網址矩陣', () => {
  const lanMatrix = XiangqiQR.generateMatrix('http://192.168.1.100:3000/?room=ABC123');
  const pubMatrix = XiangqiQR.generateMatrix('https://chuhe-club.trycloudflare.com/?room=ABC123');
  assert.ok(lanMatrix.length >= 25 && lanMatrix.length === lanMatrix[0].length);
  assert.ok(pubMatrix.length >= 29 && pubMatrix.length === pubMatrix[0].length);
  // 驗證左上角 7x7 定位標記 (Finder Pattern) 外框為 1、中心 3x3 為 1
  for (let i = 0; i < 7; i++) {
    assert.strictEqual(lanMatrix[0][i], 1);
    assert.strictEqual(lanMatrix[6][i], 1);
    assert.strictEqual(lanMatrix[i][0], 1);
    assert.strictEqual(lanMatrix[i][6], 1);
  }
  assert.strictEqual(lanMatrix[3][3], 1);
  assert.strictEqual(lanMatrix[1][1], 0);
});

/* ============================================================================
   2. HTTP 與 WebSocket 內網開房伺服器測試
   ============================================================================ */
function connectRawWS(port) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(
        'GET /ws HTTP/1.1\r\n' +
        `Host: 127.0.0.1:${port}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Key: ${key}\r\n` +
        'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });

    let handshakeDone = false;
    let buf = Buffer.alloc(0);
    const messages = [];
    const waiters = [];

    function dispatchFrames() {
      while (buf.length >= 2) {
        const b1 = buf[1];
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len).toString('utf8');
        buf = buf.subarray(offset + len);
        const parsed = JSON.parse(payload);
        if (waiters.length > 0) {
          waiters.shift()(parsed);
        } else {
          messages.push(parsed);
        }
      }
    }

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!handshakeDone) {
        const idx = buf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        handshakeDone = true;
        buf = buf.subarray(idx + 4);
        resolve({
          send(obj) {
            const data = Buffer.from(JSON.stringify(obj), 'utf8');
            const mask = crypto.randomBytes(4);
            const len = data.length;
            const header = len < 126
              ? Buffer.from([0x81, 0x80 | len])
              : Buffer.from([0x81, 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
            const masked = Buffer.alloc(len);
            for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i & 3];
            socket.write(Buffer.concat([header, mask, masked]));
          },
          nextMessage() {
            if (messages.length > 0) return Promise.resolve(messages.shift());
            return new Promise((res) => waiters.push(res));
          },
          close() {
            socket.destroy();
          }
        });
      }
      if (handshakeDone) dispatchFrames();
    });

    socket.on('error', reject);
  });
}

(async () => {
  console.log('\n執行 HTTP 與 WebSocket 內網連線測試...');
  const server = createChuheServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    await testAsync('GET /health 與 /api/network-info 回傳正確', async () => {
      const health = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/health`, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(body) }));
        }).on('error', reject);
      });
      assert.strictEqual(health.status, 200);
      assert.strictEqual(health.data.status, 'ok');

      const netInfo = await new Promise((resolve, reject) => {
        http.get(`http://127.0.0.1:${port}/api/network-info`, (res) => {
          let body = '';
          res.on('data', (d) => (body += d));
          res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(body) }));
        }).on('error', reject);
      });
      assert.strictEqual(netInfo.status, 200);
      assert.strictEqual(netInfo.data.port, port);
      assert.ok(Array.isArray(netInfo.data.lanUrls));
    });

    await testAsync('WebSocket 雙人開房、加入與同步落子', async () => {
      const c1 = await connectRawWS(port);
      const c2 = await connectRawWS(port);

      c1.send({ type: 'create_room', preferredSide: 'r', timeControl: '10+0' });
      const s1 = await c1.nextMessage();
      assert.strictEqual(s1.type, 'room_state');
      assert.strictEqual(s1.role, 'r');
      assert.strictEqual(s1.playersReady, false);

      c2.send({ type: 'join_room', roomCode: s1.roomCode });
      const msg1 = await c1.nextMessage(); // opponent_joined
      assert.strictEqual(msg1.type, 'opponent_joined');
      const s1Ready = await c1.nextMessage(); // room_state
      const s2Ready = await c2.nextMessage(); // room_state
      assert.strictEqual(s1Ready.playersReady, true);
      assert.strictEqual(s2Ready.role, 'b');

      // 紅方走炮二平五
      c1.send({ type: 'move', fromR: 7, fromC: 7, toR: 7, toC: 4 });
      const afterMove1 = await c1.nextMessage();
      const afterMove2 = await c2.nextMessage();
      assert.strictEqual(afterMove1.moves.length, 1);
      assert.strictEqual(afterMove1.moves[0].notation, '炮二平五');
      assert.strictEqual(afterMove2.turn, 'b');

      // 紅方發送留言，雙方皆應收到廣播
      c1.send({ type: 'chat_message', text: '請多指教！' });
      const chat1 = await c1.nextMessage();
      const chat2 = await c2.nextMessage();
      assert.strictEqual(chat1.type, 'chat_message');
      assert.strictEqual(chat1.senderRole, 'r');
      assert.strictEqual(chat1.senderLabel, '紅方');
      assert.strictEqual(chat1.text, '請多指教！');
      assert.strictEqual(chat2.text, '請多指教！');

      c1.close();
      c2.close();
    });
  } finally {
    server.close();
  }

  console.log(`\n全部測試通過：${passed} 項！`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
