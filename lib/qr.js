'use strict';
/*
 * Minimal QR Code encoder.
 * Byte mode only, error correction level M, versions 1-10.
 *
 * It has no dependencies on purpose: the demo has to run on a laptop that has
 * nothing installed but Node.js, with no internet access. The requirements
 * document asks for a "pre-existing QR code library"; in a normal deployment
 * that would be an npm package such as `qrcode`. This file is the offline
 * stand-in, and it implements the same standard (ISO/IEC 18004).
 *
 * Public API:
 *   toMatrix(text)        -> boolean[][]  (true = dark module)
 *   toSvg(text, options)  -> { svg, version, size }
 */

// ---------------------------------------------------------------------------
// Error correction table for level M (per version):
//   ecPerBlock: error correction codewords per block
//   groups:     [ [numberOfBlocks, dataCodewordsPerBlock], ... ]
// ---------------------------------------------------------------------------
const ECC_M = {
  1:  { ecPerBlock: 10, groups: [[1, 16]] },
  2:  { ecPerBlock: 16, groups: [[1, 28]] },
  3:  { ecPerBlock: 26, groups: [[1, 44]] },
  4:  { ecPerBlock: 18, groups: [[2, 32]] },
  5:  { ecPerBlock: 24, groups: [[2, 43]] },
  6:  { ecPerBlock: 16, groups: [[4, 27]] },
  7:  { ecPerBlock: 18, groups: [[4, 31]] },
  8:  { ecPerBlock: 22, groups: [[2, 38], [2, 39]] },
  9:  { ecPerBlock: 22, groups: [[3, 36], [2, 37]] },
  10: { ecPerBlock: 26, groups: [[4, 43], [1, 44]] },
};

// Alignment pattern centre coordinates per version.
const ALIGNMENT = {
  1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
  6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
};

const MAX_VERSION = 10;

// ---------------------------------------------------------------------------
// Galois field GF(256) arithmetic for Reed-Solomon
// ---------------------------------------------------------------------------
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function buildGaloisTables() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMultiply(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

// Generator polynomial (coefficients highest degree first) for `degree` EC codewords.
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMultiply(divisor[i], factor);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Bit buffer + data codeword construction
// ---------------------------------------------------------------------------
class BitBuffer {
  constructor() { this.bits = []; }
  push(value, length) {
    for (let i = length - 1; i >= 0; i--) this.bits.push((value >>> i) & 1);
  }
  toBytes() {
    const bytes = [];
    for (let i = 0; i < this.bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | (this.bits[i + j] || 0);
      bytes.push(b);
    }
    return bytes;
  }
}

function dataCodewordCount(version) {
  const spec = ECC_M[version];
  return spec.groups.reduce((sum, [blocks, perBlock]) => sum + blocks * perBlock, 0);
}

function pickVersion(byteLength) {
  for (let v = 1; v <= MAX_VERSION; v++) {
    const countBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= dataCodewordCount(v) * 8) return v;
  }
  throw new Error('Text is too long for this QR encoder (max version 10, ECC M)');
}

function buildDataCodewords(bytes, version) {
  const capacityBits = dataCodewordCount(version) * 8;
  const buffer = new BitBuffer();
  buffer.push(0b0100, 4); // byte mode indicator
  buffer.push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) buffer.push(b, 8);

  // Terminator, then pad to a byte boundary.
  const terminator = Math.min(4, capacityBits - buffer.bits.length);
  buffer.push(0, terminator);
  while (buffer.bits.length % 8 !== 0) buffer.push(0, 1);

  // Pad codewords 0xEC / 0x11 until the data capacity is full.
  const pads = [0xEC, 0x11];
  let p = 0;
  while (buffer.bits.length < capacityBits) buffer.push(pads[p++ % 2], 8);
  return buffer.toBytes();
}

function interleaveWithEcc(dataCodewords, version) {
  const spec = ECC_M[version];
  const divisor = rsDivisor(spec.ecPerBlock);

  const blocks = [];
  let offset = 0;
  for (const [blockCount, perBlock] of spec.groups) {
    for (let i = 0; i < blockCount; i++) {
      blocks.push(dataCodewords.slice(offset, offset + perBlock));
      offset += perBlock;
    }
  }

  const ecBlocks = blocks.map((block) => rsRemainder(block, divisor));
  const out = [];
  const longest = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.length) out.push(block[i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const block of ecBlocks) out.push(block[i]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Matrix construction
// ---------------------------------------------------------------------------
function createGrid(size) {
  const modules = [];
  const isFunction = [];
  for (let r = 0; r < size; r++) {
    modules.push(new Array(size).fill(false));
    isFunction.push(new Array(size).fill(false));
  }
  return { modules, isFunction };
}

function setModule(grid, row, col, dark) {
  grid.modules[row][col] = dark;
  grid.isFunction[row][col] = true;
}

function drawFunctionPatterns(grid, version) {
  const size = grid.modules.length;

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setModule(grid, 6, i, i % 2 === 0);
    setModule(grid, i, 6, i % 2 === 0);
  }

  // Finder patterns plus separators
  const finder = (row, col) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inRing = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setModule(grid, r, c, inRing);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  // Alignment patterns
  const centres = ALIGNMENT[version];
  const last = centres.length - 1;
  for (let i = 0; i < centres.length; i++) {
    for (let j = 0; j < centres.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const row = centres[i];
      const col = centres[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const ring = Math.max(Math.abs(dr), Math.abs(dc));
          setModule(grid, row + dr, col + dc, ring !== 1);
        }
      }
    }
  }

  // Reserve format areas (real bits are written after the mask is chosen).
  drawFormatBits(grid, 0);
  if (version >= 7) drawVersionBits(grid, version);
}

function drawFormatBits(grid, mask) {
  const size = grid.modules.length;
  // Error correction level M = 0b00
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) !== 0;

  for (let i = 0; i <= 5; i++) setModule(grid, i, 8, bit(i));
  setModule(grid, 7, 8, bit(6));
  setModule(grid, 8, 8, bit(7));
  setModule(grid, 8, 7, bit(8));
  for (let i = 9; i < 15; i++) setModule(grid, 8, 14 - i, bit(i));

  for (let i = 0; i < 8; i++) setModule(grid, 8, size - 1 - i, bit(i));
  for (let i = 8; i < 15; i++) setModule(grid, size - 15 + i, 8, bit(i));
  setModule(grid, size - 8, 8, true); // always-dark module
}

function drawVersionBits(grid, version) {
  const size = grid.modules.length;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setModule(grid, b, a, dark);
    setModule(grid, a, b, dark);
  }
}

function drawCodewords(grid, codewords) {
  const size = grid.modules.length;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!grid.isFunction[row][col] && i < codewords.length * 8) {
          grid.modules[row][col] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
      }
    }
  }
}

function maskCondition(mask, row, col) {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: throw new Error('bad mask');
  }
}

function applyMask(grid, mask) {
  const size = grid.modules.length;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!grid.isFunction[r][c] && maskCondition(mask, r, c)) {
        grid.modules[r][c] = !grid.modules[r][c];
      }
    }
  }
}

// Standard penalty rules, used to pick the most readable mask.
function penaltyScore(modules) {
  const size = modules.length;
  let score = 0;

  // Rule 1: runs of five or more same-coloured modules.
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b < size; b++) {
        const current = pass === 0 ? modules[a][b] : modules[b][a];
        const previous = pass === 0 ? modules[a][b - 1] : modules[b - 1][a];
        if (current === previous) {
          run++;
        } else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
  }

  // Rule 2: 2x2 blocks of the same colour.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns.
  const patterns = [
    [true, false, true, true, true, false, true, false, false, false, false],
    [false, false, false, false, true, false, true, true, true, false, true],
  ];
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < size; a++) {
      for (let b = 0; b + 11 <= size; b++) {
        for (const pattern of patterns) {
          let match = true;
          for (let k = 0; k < 11; k++) {
            const value = pass === 0 ? modules[a][b + k] : modules[b + k][a];
            if (value !== pattern[k]) { match = false; break; }
          }
          if (match) score += 40;
        }
      }
    }
  }

  // Rule 4: balance of dark and light modules.
  let dark = 0;
  for (const row of modules) for (const cell of row) if (cell) dark++;
  const total = size * size;
  const percent = (dark * 100) / total;
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;

  return score;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function toMatrix(text) {
  const bytes = Array.from(Buffer.from(String(text), 'utf8'));
  const version = pickVersion(bytes.length);
  const dataCodewords = buildDataCodewords(bytes, version);
  const codewords = interleaveWithEcc(dataCodewords, version);
  const size = version * 4 + 17;

  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const grid = createGrid(size);
    drawFunctionPatterns(grid, version);
    drawCodewords(grid, codewords);
    applyMask(grid, mask);
    drawFormatBits(grid, mask);
    if (version >= 7) drawVersionBits(grid, version);
    const score = penaltyScore(grid.modules);
    if (!best || score < best.score) best = { score, modules: grid.modules };
  }
  return best.modules;
}

function toSvg(text, options = {}) {
  const quietZone = options.quietZone === undefined ? 4 : options.quietZone;
  const scale = options.scale || 8;
  const dark = options.dark || '#0f172a';
  const light = options.light || '#ffffff';
  const modules = toMatrix(text);
  const size = modules.length;
  const total = size + quietZone * 2;

  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${total * scale}" height="${total * scale}" ` +
    `viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR code">` +
    `<rect width="${total}" height="${total}" fill="${light}"/>` +
    `<path d="${path}" fill="${dark}"/></svg>`;

  return { svg, version: (size - 17) / 4, size };
}

module.exports = { toMatrix, toSvg };
