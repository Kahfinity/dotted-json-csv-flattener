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
const rows = JSON.parse(fs.readFileSync(inputDir + '/' + inFile, 'utf8'));
const rowCount = rows.length;

if (rowCount === 0) {
  fs.writeFileSync(outPath, '\n');
  return;
}

const colNames = [];
const colNameToId = Object.create(null);
const root = { id: -1, prefix: '', kids: Object.create(null) };

function getColId(name) {
  let id = colNameToId[name];
  if (id === undefined) {
    id = colNames.length;
    colNames.push(name);
    colNameToId[name] = id;
  }
  return id;
}

let cellCap = rowCount < 32 ? 128 : (rowCount < 4096 ? rowCount * 12 : 49152);
let cellCol = new Int32Array(cellCap);
const cellVal = [];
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
  const pref = node.prefix;
  for (const k in obj) {
    const v = obj[k];
    const entry = kids[k];
    if (v !== null && typeof v === 'object') {
      if (Array.isArray(v)) {
        let id;
        if (typeof entry === 'number') {
          id = entry;
        } else if (entry === undefined) {
          id = getColId(pref + k);
          kids[k] = id;
        } else {
          id = entry.id;
          if (id === -1) {
            id = getColId(pref + k);
            entry.id = id;
          }
        }
        if (cellLen === cellCap) grow();
        cellCol[cellLen] = id;
        cellVal[cellLen] = JSON.stringify(v);
        cellLen++;
      } else {
        let br;
        if (entry === undefined) {
          br = { id: -1, prefix: pref + k + '.', kids: Object.create(null) };
          kids[k] = br;
        } else if (typeof entry === 'number') {
          br = { id: entry, prefix: pref + k + '.', kids: Object.create(null) };
          kids[k] = br;
        } else {
          br = entry;
        }
        walk(v, br);
      }
    } else {
      let id;
      if (typeof entry === 'number') {
        id = entry;
      } else if (entry === undefined) {
        id = getColId(pref + k);
        kids[k] = id;
      } else {
        id = entry.id;
        if (id === -1) {
          id = getColId(pref + k);
          entry.id = id;
        }
      }
      if (v === null) continue;
      if (typeof v === 'string') {
        if (v.length !== 0) {
          if (cellLen === cellCap) grow();
          cellCol[cellLen] = id;
          cellVal[cellLen] = v;
          cellLen++;
        }
      } else {
        if (cellLen === cellCap) grow();
        cellCol[cellLen] = id;
        cellVal[cellLen] = v;
        cellLen++;
      }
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
  return;
}

// Default JS UTF-16 code-unit sort on full column names before CSV quoting
colNames.sort();
const colRank = new Int32Array(colCount);
for (let i = 0; i < colCount; i++) {
  colRank[colNameToId[colNames[i]]] = i;
}

const NEED_QUOTE = /[,"\n\r]/;
const Q_RE = /"/g;

function quoteStr(v) {
  if (v.indexOf('"') === -1) return '"' + v + '"';
  return '"' + v.replace(Q_RE, '""') + '"';
}

const fd = fs.openSync(outPath, 'w');
const FLUSH_SIZE = 16384;

const hdr = new Array(colCount);
for (let c = 0; c < colCount; c++) {
  const name = colNames[c];
  hdr[c] = NEED_QUOTE.test(name) ? quoteStr(name) : name;
}
let chunk = hdr.join(',') + '\n';
if (chunk.length >= FLUSH_SIZE) {
  fs.writeSync(fd, chunk);
  chunk = '';
}

const lastCol = colCount - 1;
const sparseLimit = colCount >= 128 ? (colCount >> 4) : 0;
const emptyLine = (lastCol > 0 ? ','.repeat(lastCol) : '') + '\n';
const commaRun = sparseLimit > 0 ? ','.repeat(colCount) : '';
const tmpRank = sparseLimit > 0 ? new Int32Array(Math.min(sparseLimit, maxRowCells)) : null;
const tmpVal = sparseLimit > 0 ? new Array(Math.min(sparseLimit, maxRowCells)) : null;
const denseRow = maxRowCells > sparseLimit ? new Array(colCount).fill('') : null;

let start = 0;
if (sparseLimit === 0) {
  for (let r = 0; r < rowCount; r++) {
    const end = rowEnd[r];
    if (end === start) {
      chunk += emptyLine;
    } else {
      for (let i = start; i < end; i++) {
        const v = cellVal[i];
        denseRow[colRank[cellCol[i]]] = (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
      }
      chunk += denseRow.join(',') + '\n';
      for (let i = start; i < end; i++) {
        denseRow[colRank[cellCol[i]]] = '';
      }
    }
    start = end;
    if (chunk.length >= FLUSH_SIZE) {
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
        tmpRank[j] = colRank[cellCol[start + j]];
        const v = cellVal[start + j];
        tmpVal[j] = (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
      }
      if (k <= 32) {
        for (let i = 1; i < k; i++) {
          const rk = tmpRank[i];
          const rv = tmpVal[i];
          let j = i - 1;
          while (j >= 0 && tmpRank[j] > rk) {
            tmpRank[j + 1] = tmpRank[j];
            tmpVal[j + 1] = tmpVal[j];
            j--;
          }
          tmpRank[j + 1] = rk;
          tmpVal[j + 1] = rv;
        }
      } else {
        for (let gap = k >> 1; gap > 0; gap >>= 1) {
          for (let i = gap; i < k; i++) {
            const rk = tmpRank[i];
            const rv = tmpVal[i];
            let j = i;
            while (j >= gap && tmpRank[j - gap] > rk) {
              tmpRank[j] = tmpRank[j - gap];
              tmpVal[j] = tmpVal[j - gap];
              j -= gap;
            }
            tmpRank[j] = rk;
            tmpVal[j] = rv;
          }
        }
      }
      let prev = 0;
      for (let j = 0; j < k; j++) {
        const rank = tmpRank[j];
        const gap = rank - prev;
        if (gap > 0) chunk += commaRun.slice(0, gap);
        chunk += tmpVal[j];
        prev = rank;
      }
      if (lastCol > prev) chunk += commaRun.slice(0, lastCol - prev);
      chunk += '\n';
    } else {
      for (let i = start; i < end; i++) {
        const v = cellVal[i];
        denseRow[colRank[cellCol[i]]] = (typeof v === 'string' && NEED_QUOTE.test(v)) ? quoteStr(v) : v;
      }
      chunk += denseRow.join(',') + '\n';
      for (let i = start; i < end; i++) {
        denseRow[colRank[cellCol[i]]] = '';
      }
    }
    start = end;
    if (chunk.length >= FLUSH_SIZE) {
      fs.writeSync(fd, chunk);
      chunk = '';
    }
  }
}

if (chunk.length > 0) {
  fs.writeSync(fd, chunk);
}
fs.closeSync(fd);
