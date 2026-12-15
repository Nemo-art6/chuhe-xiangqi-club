/**
 * 楚河象棋社 · 零相依純前端 QR Code 產生器（ISO/IEC 18004 標準，支援離線與內網）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.XiangqiQR = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Error Correction Level L (Versions 1..10)
  const VERSIONS = [
    null,
    { size: 21, ec: 7,  blocks: [19],             align: [] },
    { size: 25, ec: 10, blocks: [34],             align: [6, 18] },
    { size: 29, ec: 15, blocks: [55],             align: [6, 22] },
    { size: 33, ec: 20, blocks: [80],             align: [6, 26] },
    { size: 37, ec: 26, blocks: [108],            align: [6, 30] },
    { size: 41, ec: 18, blocks: [68, 68],         align: [6, 34] },
    { size: 45, ec: 20, blocks: [78, 78],         align: [6, 22, 38] },
    { size: 49, ec: 24, blocks: [97, 97],         align: [6, 24, 42] },
    { size: 53, ec: 30, blocks: [116, 116],       align: [6, 26, 46] },
    { size: 57, ec: 18, blocks: [68, 68, 69, 69], align: [6, 28, 50] }
  ];

  // GF(256) 指數與對數表（多項式 0x11d）
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      EXP[i] = EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEC(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    return Array.from(Buffer.from(str, 'utf8'));
  }

  function selectVersion(byteLen) {
    for (let v = 1; v < VERSIONS.length; v++) {
      const totalData = VERSIONS[v].blocks.reduce((a, b) => a + b, 0);
      const headerBits = 4 + (v >= 10 ? 16 : 8);
      const maxBytes = Math.floor((totalData * 8 - headerBits) / 8);
      if (byteLen <= maxBytes) return v;
    }
    throw new Error('URL 太長，無法產生 QR Code');
  }

  function encodeData(bytes, version) {
    const spec = VERSIONS[version];
    const totalData = spec.blocks.reduce((a, b) => a + b, 0);
    const bits = [];

    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >> i) & 1);
      }
    };

    // Byte mode indicator (0100) + length
    pushBits(0b0100, 4);
    pushBits(bytes.length, version >= 10 ? 16 : 8);
    for (const b of bytes) pushBits(b, 8);

    // Terminator (up to 4 zeros)
    const maxBits = totalData * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }

    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < totalData) {
      codewords.push(padBytes[padIdx++ % 2]);
    }

    // 分割區塊與計算 RS 糾錯碼
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const len of spec.blocks) {
      const block = codewords.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(block);
      ecBlocks.push(Array.from(rsComputeEC(block, spec.ec)));
    }

    // 交錯輸出資料與糾錯碼
    const interleaved = [];
    const maxDataLen = Math.max(...spec.blocks);
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) {
        if (i < b.length) interleaved.push(b[i]);
      }
    }
    for (let i = 0; i < spec.ec; i++) {
      for (const ec of ecBlocks) {
        interleaved.push(ec[i]);
      }
    }
    return interleaved;
  }

  function buildBaseMatrix(version) {
    const spec = VERSIONS[version];
    const size = spec.size;
    const grid = Array.from({ length: size }, () => Array(size).fill(null));
    const reserved = Array.from({ length: size }, () => Array(size).fill(false));

    const setModule = (r, c, val, isReserved = true) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      grid[r][c] = val;
      if (isReserved) reserved[r][c] = true;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const isOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const isInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          const inSquare = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          setModule(r, c, inSquare && (isOuter || isInner) ? 1 : 0, true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      if (!reserved[6][i]) setModule(6, i, bit, true);
      if (!reserved[i][6]) setModule(i, 6, bit, true);
    }

    // Alignment patterns
    const coords = spec.align;
    for (const r0 of coords) {
      for (const c0 of coords) {
        if (reserved[r0][c0]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const val = (Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0)) ? 1 : 0;
            setModule(r0 + dr, c0 + dc, val, true);
          }
        }
      }
    }

    // Dark module & Format info placeholders
    setModule(size - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) setModule(8, i, 0, true);
      if (!reserved[i][8]) setModule(i, 8, 0, true);
    }
    for (let i = 0; i < 8; i++) {
      if (!reserved[8][size - 1 - i]) setModule(8, size - 1 - i, 0, true);
      if (!reserved[size - 1 - i][8]) setModule(size - 1 - i, 8, 0, true);
    }

    // Version info for v >= 7
    if (version >= 7) {
      let rem = version;
      for (let i = 0; i < 12; i++) {
        rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
      }
      const bits = (version << 12) | (rem & 0xfff);
      for (let i = 0; i < 18; i++) {
        const bit = (bits >> i) & 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setModule(a, b, bit, true);
        setModule(b, a, bit, true);
      }
    }

    return { grid, reserved, size };
  }

  function placeData(grid, reserved, size, codewords) {
    const bits = [];
    for (const cw of codewords) {
      for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);
    }

    let bitIdx = 0;
    let up = true;
    for (let c = size - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let step = 0; step < size; step++) {
        const r = up ? (size - 1 - step) : step;
        for (let dc = 0; dc < 2; dc++) {
          const cc = c - dc;
          if (!reserved[r][cc]) {
            grid[r][cc] = bitIdx < bits.length ? bits[bitIdx++] : 0;
          }
        }
      }
      up = !up;
    }
  }

  const MASK_FNS = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
    (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
    (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0
  ];

  function writeFormatInfo(grid, size, maskIdx) {
    // EC Level L = 01
    const data = (0b01 << 3) | maskIdx;
    let rem = data;
    for (let i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    }
    const formatBits = ((data << 10) | (rem & 0x3ff)) ^ 0x5412;

    for (let i = 0; i < 15; i++) {
      const bit = (formatBits >> i) & 1;
      // Vertical
      if (i < 6) grid[i][8] = bit;
      else if (i < 8) grid[i + 1][8] = bit;
      else grid[size - 15 + i][8] = bit;

      // Horizontal
      if (i < 8) grid[8][size - 1 - i] = bit;
      else if (i < 9) grid[8][15 - i] = bit;
      else grid[8][14 - i] = bit;
    }
  }

  function penaltyScore(grid, size) {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    return score;
  }

  function generateMatrix(text) {
    const bytes = utf8Bytes(String(text || ''));
    const version = selectVersion(bytes.length);
    const codewords = encodeData(bytes, version);
    const { grid: base, reserved, size } = buildBaseMatrix(version);
    placeData(base, reserved, size, codewords);

    let bestGrid = null;
    let bestScore = Infinity;

    for (let m = 0; m < MASK_FNS.length; m++) {
      const candidate = base.map((row) => row.slice());
      const maskFn = MASK_FNS[m];
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!reserved[r][c] && maskFn(r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      writeFormatInfo(candidate, size, m);
      const s = penaltyScore(candidate, size);
      if (s < bestScore) {
        bestScore = s;
        bestGrid = candidate;
      }
    }
    return bestGrid;
  }

  function renderToCanvas(canvas, text, pixelSize = 156) {
    if (!canvas || !text) return;
    const matrix = generateMatrix(text);
    const count = matrix.length;
    const quiet = 2;
    const total = count + quiet * 2;
    const scale = Math.max(2, Math.floor(pixelSize / total));
    const dim = total * scale;

    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, dim, dim);

    ctx.fillStyle = '#1b1410';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (matrix[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
  }

  return { generateMatrix, renderToCanvas };
});
