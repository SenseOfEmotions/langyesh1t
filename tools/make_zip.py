# -*- coding: utf-8 -*-
import os, sys, zipfile, time

src = sys.argv[1]
out = sys.argv[2]
if os.path.exists(out):
    os.remove(out)

EXCLUDE_TOP = {'Wv2D-data', '独立数据', 'launch.log', 't-out.txt', 't-err.txt'}
EXCLUDE_WORKROOT = {'Wv2D', '工程数据', '助手设置'}
EXCLUDE_SUFFIX = ('.deobf.js', '.deobf.mjs', '.deobf.cjs', '.pretty.js', '.pretty.mjs', '.pretty.cjs')

t0 = time.time()
n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, allowZip64=True, compresslevel=3) as z:
    for root, dirs, files in os.walk(src):
        rel = os.path.relpath(root, src).replace('\\', '/')
        # prune excluded directories
        pruned = []
        for d in dirs:
            child_rel = d if rel == '.' else rel + '/' + d
            top = child_rel.split('/')[0]
            if top in EXCLUDE_TOP:
                continue
            if top == 'workroot':
                parts = child_rel.split('/')
                if len(parts) >= 2 and parts[1] in EXCLUDE_WORKROOT:
                    continue
            pruned.append(d)
        dirs[:] = pruned
        for f in files:
            if f.endswith(EXCLUDE_SUFFIX):
                continue
            full = os.path.join(root, f)
            arc = (f if rel == '.' else rel + '/' + f).replace('\\', '/')
            top = arc.split('/')[0]
            if top in EXCLUDE_TOP:
                continue
            if top == 'workroot':
                parts = arc.split('/')
                if len(parts) >= 2 and parts[1] in EXCLUDE_WORKROOT:
                    continue
            try:
                z.write(full, arc)
            except OSError as e:
                print('SKIP', arc, e)
                continue
            n += 1
            if n % 2000 == 0:
                print('packed', n, 'files, elapsed', round(time.time() - t0, 1), 's', flush=True)
print('DONE files', n, 'elapsed', round(time.time() - t0, 1), 's')
print('size', os.path.getsize(out), 'bytes')
