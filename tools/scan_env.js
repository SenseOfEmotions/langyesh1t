// Scan obfuscated string arrays for env var usages without touching files.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2];
const needle = process.argv[3] || 'LANGYE_WORK_ROOT';
const files = [];
(function walk(d, depth) {
  if (depth > 1) return;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'ui' && e.name !== 'runtime' && e.name !== 'skills') walk(path.join(d, e.name), depth + 1); }
    else if (/\.(mjs|cjs|js)$/.test(e.name)) files.push(path.join(d, e.name));
  }
})(root, 0);
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  if (!/^[\x00-\x7f]*$/.test(s) && false) continue;
  // collect all string array literals
  const re = /=\s*(\[[^\]]*'[^\]]*\])/g;
  let m, hits = [];
  const ctx = {}; vm.createContext(ctx);
  while ((m = re.exec(s))) {
    try { const arr = vm.runInContext(m[1], ctx); if (Array.isArray(arr) && arr.some(x => typeof x === 'string' && x.includes(needle))) hits.push(...arr.filter(x => typeof x === 'string' && (x.includes(needle) || x.includes('窗口') || x.includes('工程数据') || x.includes('助手设置')))); } catch (e) {}
  }
  // also raw literal occurrences
  const rawHas = s.includes(needle);
  if (hits.length || rawHas) console.log(path.relative(root, f), 'rawHas=' + rawHas, 'strings=', JSON.stringify([...new Set(hits)]));
}
