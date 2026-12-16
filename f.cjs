'use strict';

const fs = require('fs');

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const files = fs.readdirSync(inputDir);
let inFile = '';
for (let i = 0; i < files.length; i++) {
  if (files[i].endsWith('.in')) {
    inFile = files[i];
    break;
  }
}

const outPath = outputDir + '/' + inFile.slice(0, -3) + '.out';
let raw = fs.readFileSync(inputDir + '/' + inFile);
const rawLen = raw.length;
const rows = JSON.parse(raw);
raw = null;
const rowCount = rows.length;

if (rowCount === 0) {
  fs.writeFileSync(outPath, '\n');
  process.exit(0);
}

const colNames = [];
const colNameToId = new Map();
const root = { id: -1, prefix: '', kids: new Map() };

function getColId(name) {
  let id = colNameToId.get(name);
  if (id === undefined) {
    id = colNames.length;
    colNames.push(name);
    colNameToId.set(name, id);
  }
  return id;
}

function regLeaf(kids, k, entry, node) {
  if (entry === undefined) {
    const id = getColId(node.prefix + k);
    kids.set(k, id);
    return id;
  }
  if (entry.id === -1) entry.id = getColId(node.prefix + k);
  return entry.id;
}

function regBranch(kids, k, entry, node) {
  const br = {
    id: entry === undefined ? -1 : entry,
    prefix: node.prefix + k + '.',
    kids: new Map(),
  };
  kids.set(k, br);
  return br;
}

let cellCap = (rawLen >> 5) + rowCount * 4;
if (cellCap < 64) cellCap = 64;
let cellCol = new Int32Array(cellCap);
const cellVal = new Array(cellCap);
let cellLen = 0;
const rowEnd = new Int32Array(rowCount);

function grow() {
  cellCap <<= 1;
  const next = new Int32Array(cellCap);
  next.set(cellCol);
  cellCol = next;
}

function walk(obj, node) {
  const kids = node.kids;
  for (const k in obj) {
    const v = obj[k];
    const entry = kids.get(k);
    if (v === null) {
      if (typeof entry !== 'number') regLeaf(kids, k, entry, node);
      continue;
    }
    const t = typeof v;
    if (t === 'object') {
      if (!Array.isArray(v)) {
        walk(v, typeof entry === 'object' ? entry : regBranch(kids, k, entry, node));
        continue;
      }
      const id = typeof entry === 'number' ? entry : regLeaf(kids, k, entry, node);
      if (cellLen === cellCap) grow();
      cellCol[cellLen] = id;
      cellVal[cellLen++] = JSON.stringify(v);
    } else {
      const id = typeof entry === 'number' ? entry : regLeaf(kids, k, entry, node);
      if (t === 'string' && v.length === 0) continue;
      if (cellLen === cellCap) grow();
      cellCol[cellLen] = id;
      cellVal[cellLen++] = v;
    }
  }
}

let maxRowCells = 0;
let prevLen = 0;
for (let r = 0; r < rowCount; r++) {
  walk(rows[r], root);
  rowEnd[r] = cellLen;
  const k = cellLen - prevLen;
  if (k > maxRowCells) maxRowCells = k;
  prevLen = cellLen;
}

const colCount = colNames.length;
if (colCount === 0) {
  fs.writeFileSync(outPath, '\n'.repeat(rowCount + 1));
  process.exit(0);
}

// Default JS UTF-16 code-unit sort on full column names before CSV quoting
colNames.sort();
const colRank = new Int32Array(colCount);
for (let i = 0; i < colCount; i++) {
  colRank[colNameToId.get(colNames[i])] = i;
}

const NEED_QUOTE = /[,"\n\r]/;
const Q_RE = /"/g;

function quoteStr(v) {
  return v.indexOf('"') === -1 ? '"' + v + '"' : '"' + v.replace(Q_RE, '""') + '"';
}

const FLUSH_SIZE = 20480;
let fd = -1;

const hdr = new Array(colCount);
for (let c = 0; c < colCount; c++) {
  const name = colNames[c];
  hdr[c] = NEED_QUOTE.test(name) ? quoteStr(name) : name;
}
let chunk = hdr.join(',') + '\n';
if (chunk.length >= FLUSH_SIZE) {
  fd = fs.openSync(outPath, 'w');
  fs.writeSync(fd, chunk);
  chunk = '';
}

const lastCol = colCount - 1;
const sparseLimit = colCount >= 128 ? (colCount >> 4 > 2047 ? 2047 : colCount >> 4) : 0;
const emptyLine = (lastCol > 0 ? ','.repeat(lastCol) : '') + '\n';
const commaRun = sparseLimit > 0 ? ','.repeat(colCount) : '';
const tmpPair = sparseLimit > 0 ? new Int32Array(Math.min(sparseLimit, maxRowCells)) : null;
const denseRow = maxRowCells > sparseLimit ? new Array(colCount).fill('') : null;

let start = 0;
if (sparseLimit === 0) {
  for (let r = 0; r < rowCount; r++) {
    const end = rowEnd[r];
    if (end === start) {
      chunk += emptyLine;
    } else {
      for (let i = start; i < end; i++) {
        const rk = colRank[cellCol[i]];
        cellCol[i] = rk;
        const v = cellVal[i];
        denseRow[rk] = (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
      }
      chunk += denseRow.join(',') + '\n';
      for (let i = start; i < end; i++) {
        denseRow[cellCol[i]] = '';
      }
    }
    start = end;
    if (chunk.length >= FLUSH_SIZE) {
      if (fd === -1) fd = fs.openSync(outPath, 'w');
      fs.writeSync(fd, chunk);
      chunk = '';
    }
  }
} else {
  for (let r = 0; r < rowCount; r++) {
    const end = rowEnd[r];
    const k = end - start;
    if (k === 0) {
      chunk += emptyLine;
    } else if (k <= sparseLimit) {
      for (let j = 0; j < k; j++) {
        tmpPair[j] = (colRank[cellCol[start + j]] << 11) | j;
      }
      if (k <= 32) {
        for (let i = 1; i < k; i++) {
          const p = tmpPair[i];
          let j = i - 1;
          while (j >= 0 && tmpPair[j] > p) {
            tmpPair[j + 1] = tmpPair[j];
            j--;
          }
          tmpPair[j + 1] = p;
        }
      } else {
        for (let gap = k >> 1; gap > 0; gap >>= 1) {
          for (let i = gap; i < k; i++) {
            const p = tmpPair[i];
            let j = i;
            while (j >= gap && tmpPair[j - gap] > p) {
              tmpPair[j] = tmpPair[j - gap];
              j -= gap;
            }
            tmpPair[j] = p;
          }
        }
      }
      let prev = 0;
      for (let j = 0; j < k; j++) {
        const p = tmpPair[j];
        const rank = p >>> 11;
        const gap = rank - prev;
        if (gap > 0) chunk += commaRun.slice(0, gap);
        const v = cellVal[start + (p & 2047)];
        chunk += (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
        prev = rank;
      }
      if (lastCol > prev) chunk += commaRun.slice(0, lastCol - prev);
      chunk += '\n';
    } else {
      for (let i = start; i < end; i++) {
        const rk = colRank[cellCol[i]];
        cellCol[i] = rk;
        const v = cellVal[i];
        denseRow[rk] = (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
      }
      chunk += denseRow.join(',') + '\n';
      for (let i = start; i < end; i++) {
        denseRow[cellCol[i]] = '';
      }
    }
    start = end;
    if (chunk.length >= FLUSH_SIZE) {
      if (fd === -1) fd = fs.openSync(outPath, 'w');
      fs.writeSync(fd, chunk);
      chunk = '';
    }
  }
}

if (fd === -1) {
  fs.writeFileSync(outPath, chunk);
} else {
  if (chunk.length > 0) fs.writeSync(fd, chunk);
  fs.closeSync(fd);
}
process.exit(0);
