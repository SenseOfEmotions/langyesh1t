const fs = require('fs');
const path = require('path');
function pretty(s) {
  let out = '', q = null, esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    out += c;
    if (q) {
      if (esc) esc = false; else if (c === '\\') esc = true; else if (c === q) { q = null; }
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === ';') out += '\n';
    else if (c === '{') out += '\n';
    else if (c === '}') out += '\n';
  }
  // collapse excessive blank lines but keep structure; indent roughly by brace depth
  const lines = out.split('\n').map(l => l.trim()).filter(l => l.length);
  let depth = 0; const res = [];
  for (const l of lines) {
    let d = depth;
    if (/^\}/.test(l)) d = Math.max(0, depth - 1);
    res.push('  '.repeat(d) + l);
    // update depth by counting braces outside strings (rough: strip quoted content)
    const stripped = l.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '');
    const opens = (stripped.match(/\{/g) || []).length, closes = (stripped.match(/\}/g) || []).length;
    depth = Math.max(0, depth + opens - closes);
  }
  return res.join('\n');
}
for (const f of process.argv.slice(2)) {
  const dst = f.replace(/\.deobf\.(mjs|cjs|js)$/, '.pretty.$1');
  fs.writeFileSync(dst, pretty(fs.readFileSync(f, 'utf8')));
  console.log('pretty ->', path.basename(dst), fs.statSync(dst).size);
}
