// deobfuscator for javascript-obfuscator string arrays. Usage: node deobf.js file...
const fs = require('fs');
const vm = require('vm');
const path = require('path');

function findBlock(s, start) {
  let depth = 0, q = null, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (q) { if (esc) { esc = false; continue; } if (c === '\\') { esc = true; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function deobfFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const ctx = {};
  vm.createContext(ctx);
  const arrFns = [];
  const prefixRe = /function\s+([A-Za-z_$][\w$]*)\s*\(\)\s*\{\s*const\s+([A-Za-z_$][\w$]*)\s*=\s*\[/g;
  let m;
  while ((m = prefixRe.exec(src))) {
    const name = m[1], arr = m[2];
    const marker = name + '=function(){return ' + arr + ';};';
    const mk = src.indexOf(marker, m.index);
    if (mk < 0) continue;
    // array closing ']' right before marker (allow ';')
    let close = mk - 1;
    while (close > 0 && (src[close] === ';' || /\s/.test(src[close]))) close--;
    if (src[close] !== ']') continue;
    const brace = src.indexOf('{', m.index);
    const end = findBlock(src, brace);
    if (end < 0) continue;
    arrFns.push({ name, full: src.slice(m.index, end + 1) });
  }
  for (const f of arrFns) { try { vm.runInContext(f.full, ctx); } catch (e) { console.log('arr eval fail', f.name, e.message); } }
  const decRe = /function\s+([A-Za-z_$][\w$]*)\s*\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\s*\{/g;
  const decoders = {};
  while ((m = decRe.exec(src))) {
    const name = m[1];
    const brace = src.indexOf('{', m.index);
    const end = findBlock(src, brace);
    if (end < 0) continue;
    const body = src.slice(m.index, end + 1);
    if (!/-\s*0x[0-9a-fA-F]+/.test(body) || !/return\s+/.test(body) || body.length > 5000) continue;
    try { vm.runInContext(body + '\n', ctx); if (typeof ctx[name] === 'function') decoders[name] = ctx[name]; } catch (e) {}
  }
  const names = Object.keys(decoders);
  if (!names.length) { console.log('no decoders', path.basename(file)); return; }
  // aliases: const X=NAME;  or ,X=NAME, ; also direct assignment
  const aliases = new Set(names);
  for (let round = 0; round < 10; round++) {
    const before = aliases.size;
    for (const n of [...aliases]) {
      const re = new RegExp('(?:const|let|var|,)\\s*([A-Za-z_$][\\w$]*)\\s*=\\s*' + n.replace(/\$/g, '\\$') + '\\b', 'g');
      let mm;
      while ((mm = re.exec(src))) aliases.add(mm[1]);
    }
    if (aliases.size === before) break;
  }
  const ifRe = new RegExp('\\b(' + [...aliases].map(n => n.replace(/\$/g, '\\$')).join('|') + ')\\((0x[0-9a-fA-F]+)\\)', 'g');
  const repl = [];
  while ((m = ifRe.exec(src))) {
    const idx = parseInt(m[2], 16);
    let val;
    if (decoders[m[1]]) val = decoders[m[1]](idx);
    else { for (const n of names) { try { const v = decoders[n](idx); if (typeof v === 'string') { val = v; break; } } catch (e) {} } }
    if (typeof val === 'string') repl.push([m.index, m.index + m[0].length, JSON.stringify(val)]);
  }
  let out = src;
  for (let i = repl.length - 1; i >= 0; i--) { const [a, b, t] = repl[i]; out = out.slice(0, a) + t + out.slice(b); }
  // strip the array/decoder helper definitions to shrink output
  out = out.replace(/function\s+[A-Za-z_$][\w$]*\s*\(\)\s*\{\s*const\s+[A-Za-z_$][\w$]*\s*=\s*\[[\s\S]*?\];\s*[A-Za-z_$][\w$]*\s*=\s*function\s*\(\)\s*\{\s*return\s+[A-Za-z_$][\w$]*\s*;\s*\};\s*return\s+[A-Za-z_$][\w$]*\(\);\s*\}/g, '/*ARR*/');
  out = out.replace(/function\s+[A-Za-z_$][\w$]*\s*\([A-Za-z_$][\w$]*,[A-Za-z_$][\w$]*\)\s*\{[^{}]*?reencode[^{}]*?\}/g, '/*DEC*/');
  const dst = file.replace(/\.(mjs|cjs|js)$/, '.deobf.$1');
  fs.writeFileSync(dst, out);
  console.log('deobf', path.basename(file), 'len', src.length, 'arrFns', arrFns.length, 'decoders', names.length, 'replaced', repl.length, '->', path.basename(dst));
}

for (const f of process.argv.slice(2)) { try { deobfFile(f); } catch (e) { console.log('ERR', f, e.message); } }
