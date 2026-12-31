# -*- coding: utf-8 -*-
import re, io, os, sys
pat = sys.argv[1]
before = int(sys.argv[2]) if len(sys.argv) > 2 else 140
after = int(sys.argv[3]) if len(sys.argv) > 3 else 180
limit = int(sys.argv[4]) if len(sys.argv) > 4 else 20
paths = sys.argv[5:]
count = 0
for p in paths:
    if os.path.isdir(p):
        files = [os.path.join(p, f) for f in os.listdir(p) if f.endswith(('.mjs', '.js', '.cjs'))]
    else:
        files = [p]
    for f in files:
        try:
            t = io.open(f, encoding='utf-8', errors='replace').read()
        except Exception:
            continue
        for m in re.finditer(pat, t):
            s = max(0, m.start() - before)
            print('== %s @%d ==' % (os.path.basename(f), m.start()))
            print(t[s:m.end() + after].replace('\n', ' '))
            print()
            count += 1
            if count >= limit:
                sys.exit(0)
