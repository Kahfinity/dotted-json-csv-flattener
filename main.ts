'use strict';

const fs = require('node:fs');
const path = require('node:path');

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

const id = inFile.slice(0, -3);
const raw = fs.readFileSync(path.join(inputDir, inFile), 'utf8');
const rows = JSON.parse(raw);
const outPath = path.join(outputDir, id + '.out');

if (rows.length === 0) {
  fs.writeFileSync(outPath, '\n');
  process.exit(0);
}

const colSet = new Set();
const flatRows = new Array(rows.length);

function flatten(obj, prefix, rowMap) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const col = prefix.length === 0 ? k : prefix + '.' + k;
    const val = obj[k];
    if (val === null) {
      colSet.add(col);
      rowMap.set(col, '');
    } else if (typeof val === 'object') {
      if (Array.isArray(val)) {
        colSet.add(col);
        rowMap.set(col, JSON.stringify(val));
      } else {
        flatten(val, col, rowMap);
      }
    } else if (typeof val === 'string') {
      colSet.add(col);
      rowMap.set(col, val);
    } else {
      colSet.add(col);
      rowMap.set(col, String(val));
    }
  }
}

for (let i = 0; i < rows.length; i++) {
  const rowMap = new Map();
  flatten(rows[i], '', rowMap);
  flatRows[i] = rowMap;
}

if (colSet.size === 0) {
  fs.writeFileSync(outPath, '\n'.repeat(rows.length + 1));
  process.exit(0);
}

const cols = Array.from(colSet).sort();

function csvEscape(s) {
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

const lines = new Array(rows.length + 1);
const headerCells = new Array(cols.length);
for (let c = 0; c < cols.length; c++) {
  headerCells[c] = csvEscape(cols[c]);
}
lines[0] = headerCells.join(',');

const rowCells = new Array(cols.length);
for (let r = 0; r < rows.length; r++) {
  const m = flatRows[r];
  for (let c = 0; c < cols.length; c++) {
    const v = m.get(cols[c]);
    rowCells[c] = v === undefined ? '' : csvEscape(v);
  }
  lines[r + 1] = rowCells.join(',');
}

fs.writeFileSync(outPath, lines.join('\n') + '\n');
