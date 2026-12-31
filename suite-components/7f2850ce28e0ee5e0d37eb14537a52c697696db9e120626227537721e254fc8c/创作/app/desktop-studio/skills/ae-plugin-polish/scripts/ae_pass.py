"""Reduce storage for newly completed AE passes, without changing AE's render.

Only the waiting parent of a new job may retire its verified 16-bit PNGs.
An old job, an unattended job and any call to finish() remain read-only.
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess as sp
import tempfile
from fractions import Fraction

MODE = 'verified-ffv1-1'
PREFIX = {'spans': 'Pass_', 'detailSpans': 'Detail_'}


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def supports(ff):
    try:
        info = sp.check_output([ff, '-hide_banner', '-h', 'encoder=ffv1'],
                               stderr=sp.STDOUT, timeout=8)
        return b'gbrap16le' in info and b'gbrp16le' in info
    except (sp.SubprocessError, OSError):
        return False


def chunks(spans, rate):
    step = max(1, int(5 * Fraction(rate)))
    return [[n, min(n + step, end)] for a, end in spans for n in range(a, end, step)]


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as src:
        for block in iter(lambda: src.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def stamp(file, directory=False):
    s = file.lstat()
    check((stat.S_ISDIR if directory else stat.S_ISREG)(s.st_mode) and
          not getattr(s, 'st_file_attributes', 0) & 1024 and
          (directory or (s.st_nlink == 1 and s.st_size > 0)), 'Unexpected linked or empty AE output')
    return s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns


def files_for(job, folder, name, a, b):
    d = folder / name
    stamp(d, True)
    files = sorted(d.iterdir())
    check(len(files) == b - a > 0, 'Unexpected file count for ' + name)
    numbers = []
    for file in files:
        match = re.fullmatch(r'light_([0-9]{6,})\.png', file.name, re.I)
        check(match, 'Unexpected file in ' + name)
        numbers.append(int(match[1]))
    check(numbers[0] in (0, a) and numbers == list(range(numbers[0], numbers[0] + b - a)),
          'Incomplete frame sequence in ' + name)
    return files


def encode(ff, job, files, dest, detail):
    import cv2
    import numpy as np
    process = None
    digest = hashlib.sha256()
    values = []
    channels = None
    try:
        for file in files:
            image = cv2.imdecode(np.fromfile(str(file), dtype='u1'), cv2.IMREAD_UNCHANGED)
            check(image is not None and image.dtype == np.uint16 and image.ndim == 3
                  and image.shape[:2] == (job['height'], job['width'])
                  and image.shape[2] in (3, 4) and (not detail or image.shape[2] == 4),
                  'Expected full-resolution 16-bit AE pass')
            if process is None:
                channels = image.shape[2]
                pixel = 'bgra64le' if channels == 4 else 'bgr48le'
                planar = 'gbrap16le' if channels == 4 else 'gbrp16le'
                dims = str(job['width']) + 'x' + str(job['height'])
                process = sp.Popen([ff, '-v', 'error', '-nostdin', '-n', '-f', 'rawvideo',
                                    '-pixel_format', pixel, '-video_size', dims, '-framerate', job['rate'],
                                    '-i', 'pipe:0', '-an', '-c:v', 'ffv1', '-level', '3', '-threads', '2',
                                    '-slicecrc', '1', '-pix_fmt', planar, '-f', 'nut', str(dest)], stdin=sp.PIPE)
            check(image.shape[2] == channels, 'Pass channel count changed')
            values.append(int((image[:, :, 3] if detail else image[:, :, :3]).max()))
            digest.update(image)
            process.stdin.write(memoryview(image).cast('B'))
        check(process is not None, 'Empty pass')
        process.stdin.close()
        check(process.wait() == 0, 'Lossless layer write failed')
    finally:
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
    # Verify every decoded sample, including invisible RGB under alpha. A bad
    # codec, wrong frame count/order or bit-depth change leaves all PNGs intact.
    actual = sp.check_output([ff, '-v', 'error', '-nostdin', '-xerror', '-threads', '2',
                              '-i', str(dest), '-map', '0:v:0', '-pix_fmt', pixel, '-f', 'hash',
                              '-hash', 'sha256', '-']).decode('ascii').strip().split('=')[-1]
    check(actual == digest.hexdigest(), 'Lossless pass mismatch')
    return dict(pixels=actual, channels=channels, maxima=values, sha256=sha(dest))


def block_names(name, start, stop, rate):
    for i, (a, b) in enumerate(chunks([[start, stop]], rate)):
        yield name + ('_' + str(i) if i else ''), a, b


def _collect_block(ff, job, folder, detail, name, a, b, origin, files):
    before = {f: stamp(f) for f in files}
    receipt = folder / (name + '.verified.json')
    pack = folder / (name + '.nut')
    check(not receipt.exists() and not pack.exists(), 'Pass already exists')
    # Stage in a private directory on this volume. A failed encoder or short
    # write must never leave a partial receipt that masks a complete sequence.
    with tempfile.TemporaryDirectory(dir=folder, prefix='.verify-') as scratch:
        output = Path(scratch) / pack.name
        proof = Path(scratch) / receipt.name
        meta = encode(ff, job, files, output, detail)
        meta.update(first=a, stop=b, origin=origin, rate=job['rate'], width=job['width'], height=job['height'],
                    rawBytes=sum(s[2] for s in before.values()), bytes=output.stat().st_size)
        stamp(files[0].parent, True)
        check(all(stamp(f) == s for f, s in before.items()), 'Frames changed during verification')
        check(meta['bytes'] + len(json.dumps(meta)) < meta['rawBytes'], 'PNG sequence is already smaller')
        with output.open('r+b') as stream:
            os.fsync(stream.fileno())
        with proof.open('x', encoding='utf8') as stream:
            json.dump(meta, stream)
            stream.flush()
            os.fsync(stream.fileno())
        # Publish the data first, then the receipt. Never replace pre-existing files.
        for src, dst in ((output, pack), (proof, receipt)):
            if os.name == 'nt':
                src.rename(dst)
            else:
                os.link(src, dst)
                src.unlink()
    installed = stamp(pack)
    check(sha(pack) == meta['sha256'] and stamp(pack) == installed
          and json.loads(receipt.read_text(encoding='utf8')) == meta,
          'Verified layer changed during publication')
    stamp(files[0].parent, True)
    for f, s in before.items():
        if stamp(f) == s:
            f.unlink()
    return meta


def collect(ff, job, folder, name):
    """Called only on a complete span in the directory just created by run."""
    check(job.get('passStorage') == MODE and folder == Path(job['dir']).resolve(), 'Not a managed pass')
    match = re.fullmatch(r'(Pass_|Detail_)([0-9]+)', name)
    check(match, 'Unknown pass name')
    field = 'spans' if match[1] == 'Pass_' else 'detailSpans'
    i = int(match[2])
    check(i < len(job[field]) and str(i) == match[2], 'Bad pass index')
    start, stop = job[field][i]
    check(0 <= start < stop <= job['frames'], 'Bad pass interval')
    files = files_for(job, folder, name, start, stop)
    origin = int(files[0].stem.split('_')[-1])
    total = dict(rawBytes=0, bytes=0)
    # Partition the PNGs, never the render queue. Temporal effects therefore
    # see exactly the same context as in the original After Effects job.
    for block, a, b in block_names(name, start, stop, job['rate']):
        meta = _collect_block(ff, job, folder, field == 'detailSpans', block, a, b, origin,
                              files[a-start:b-start])
        for key in total:
            total[key] += meta[key]
    (folder / name).rmdir()
    return total


def completed(ff, job, folder):
    if job.get('passStorage') != MODE or job.get('mode') != 'render':
        return
    try:
        # Never initiate this pass from finish(), an imported project or a
        # saved session. The creating process has its own in-memory job.
        if (folder != Path(job['dir']).resolve() or
                (folder / 'state.txt').read_text('utf-8-sig').strip() != 'DONE' or
                (folder / 'Finish.aep').stat().st_size <= 512 or
                'LIVE ' not in (folder / 'AE.log').read_text('utf-8-sig') or
                json.loads((folder / 'session.json').read_text('utf-8-sig')) != json.loads(json.dumps(job))):
            return
    except (OSError, ValueError):
        return
    for field, prefix in PREFIX.items():
        for i in range(len(job[field])):
            name = prefix + str(i)
            try:
                meta = collect(ff, job, folder, name)
                print('VERIFIED', name, meta['rawBytes'], '->', meta['bytes'], flush=True)
            except Exception as exc:
                # Includes optional decoder errors. Unverified frames stay
                # available even if other blocks already passed verification.
                print('Retained pass data for', name, str(exc), flush=True)


def assemble(ff, job, folder, work, field):
    """Build a local concat list without expanding all the layers back to PNG."""
    prefix, spans = PREFIX[field], job[field]
    if job.get('passStorage') != MODE or not spans:
        return None
    rows = []
    for i, (start, stop) in enumerate(spans):
        name = prefix + str(i)
        parts = list(block_names(name, start, stop, job['rate']))
        records = {}
        for block, a, b in parts:
            receipt = folder / (block + '.verified.json')
            if not receipt.exists():
                continue
            stamp(receipt)
            meta = json.loads(receipt.read_text(encoding='utf8'))
            check(meta['first'] == a and meta['stop'] == b and len(meta['maxima']) == b-a
                  and meta['origin'] in (0, start)
                  and all(meta[k] == job[k] for k in ('width', 'height', 'rate')),
                  'Pass data mismatch: ' + block)
            records[block] = meta
        rows.append((name, start, stop, parts, records))
    if not any(row[-1] for row in rows):
        return None  # wholly uncompressed, e.g. an unsupported encoder
    detail = field == 'detailSpans'
    sections, peaks = [], {}
    channels = None
    for name, start, stop, parts, records in rows:
        if len(records) < len(parts):
            # A power loss or an incompressible block can leave a mixture of
            # encoded and loose frames. Read the latter from their original span.
            if records:
                stamp(folder / name, True)
                origin = next(iter(records.values()))['origin']
                raw = {int(f.stem.split('_')[-1]): f for f in (folder / name).iterdir()
                       if re.fullmatch(r'light_[0-9]{6,}\.png', f.name, re.I)}
            else:
                files = files_for(job, folder, name, start, stop)
                origin, raw = 0, dict(enumerate(files))
        for block, a, b in parts:
            if block in records:
                meta = records[block]
                file = folder / (block + '.nut')
                stamp(file)
                check(sha(file) == meta['sha256'], 'Pass damaged or changed: ' + block)
            else:
                file = work / (block + '.nut')
                ids = range(origin + a-start, origin + b-start)
                check(all(n in raw for n in ids), 'Missing original frames: ' + block)
                files = [raw[n] for n in ids]
                for f in files:
                    stamp(f)
                meta = encode(ff, job, files, file, detail)
            channels = channels or meta['channels']
            check(channels == meta['channels'] and channels in (3, 4) and (channels == 4 or not detail),
                  'Unexpected number of channels')
            peaks.update((n, value / 65535.) for n, value in enumerate(meta['maxima'], a))
            sections.append((a, b, file))

    import cv2
    import numpy as np
    # Match the exact alpha and bit depth of the original full PNG sequence.
    black = np.zeros((job['height'], job['width'], channels), dtype=np.uint16)
    if not detail and channels == 4:
        black[:, :, 3] = 65535
    blank = work / (prefix + 'off.png')
    cv2.imencode('.png', black)[1].tofile(str(blank))
    lines = ['ffconcat version 1.0']
    def add(file):
        # Keep paths relative to the fresh processing folder (including CJK names).
        path = Path(os.path.relpath(file, work)).as_posix()
        check(re.fullmatch(r'[A-Za-z0-9_./-]+', path), 'Unexpected layer path')
        lines.append("file '" + path + "'")
    cursor = 0
    for a, b, file in sections + [(job['frames'], job['frames'], None)]:
        check(cursor <= a <= b <= job['frames'], 'Invalid layer timing')
        gap = a - cursor
        if gap:
            pad = work / (prefix + 'blank' + str(gap) + '.nut')
            if not pad.exists():
                pixel = 'gbrap16le' if channels == 4 else 'gbrp16le'
                sp.run([ff, '-v', 'error', '-nostdin', '-n', '-loop', '1', '-framerate', job['rate'],
                        '-i', str(blank), '-frames:v', str(gap), '-an', '-c:v', 'ffv1',
                        '-level', '3', '-threads', '2', '-slicecrc', '1', '-pix_fmt', pixel, '-f', 'nut', str(pad)], check=True)
            add(pad)
        if file:
            add(file)
        cursor = b
    index = work / (prefix + ('rgba64be' if channels == 4 else 'rgb48be') + '.ffconcat')
    index.write_text('\n'.join(lines) + '\n', encoding='utf8')
    return index, peaks


def png_layout(sequence):
    # FFmpeg uses different rounding paths when dropping planar alpha or
    # reducing depth. Restore image2's packed 16-bit RGB(A) before applying
    # the existing composition, so layer exports and the master match.
    if sequence.suffix != '.ffconcat':
        return ''
    fmt = 'rgba64be' if sequence.stem.endswith('_rgba64be') else 'rgb48be'
    return 'format=' + fmt + ',setparams=range=full,'


def input_args(sequence, rate):
    if sequence.suffix == '.ffconcat':
        # -r before -i gives every frame the same exact rational timestamp as
        # image2's -framerate. The list is generated above, never supplied by a user.
        return ['-threads', '2', '-r', rate, '-f', 'concat', '-safe', '0',
                '-protocol_whitelist', 'file', '-i', str(sequence)]
    return ['-threads', '2', '-framerate', rate, '-start_number', '0', '-i', str(sequence / '%07d.png')]
