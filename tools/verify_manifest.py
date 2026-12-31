# -*- coding: utf-8 -*-
import hashlib, io, os, sys
core = sys.argv[1]
manifest = sys.argv[2]
exp = {}
for line in io.open(manifest, encoding='utf-8'):
    line = line.rstrip('\n').rstrip('\r')
    if len(line) < 66 or line[64] != '\t':
        continue
    exp[line[65:]] = line[:64]
got = {}
for root, dirs, files in os.walk(core):
    for f in files:
        full = os.path.join(root, f)
        rel = os.path.relpath(full, core).replace('\\', '/')
        got[rel] = full
missing = [p for p in exp if p not in got]
extra = [p for p in got if p not in exp]
mismatch = []
for p in exp:
    if p in got:
        h = hashlib.sha256(open(got[p], 'rb').read()).hexdigest()
        if h != exp[p]:
            mismatch.append(p)
print('manifest entries:', len(exp), 'files on disk:', len(got))
print('missing:', len(missing), missing[:5])
print('extra:', len(extra), extra[:10])
print('mismatch:', len(mismatch), mismatch[:10])
