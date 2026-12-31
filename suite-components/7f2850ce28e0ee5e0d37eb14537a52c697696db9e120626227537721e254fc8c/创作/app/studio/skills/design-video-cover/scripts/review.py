"""Read back default dual-ratio exports and assemble proof sheets. Requires Pillow >= 10."""
from pathlib import Path
import argparse
import hashlib
import json
from PIL import Image, ImageChops, ImageDraw, ImageFont

BG = '#1a1b20'
RESAMPLE = Image.Resampling.LANCZOS


def main():
    p = argparse.ArgumentParser()
    p.add_argument('folder', type=Path)
    p.add_argument('out', type=Path)
    p.add_argument('--short', type=int, default=1800)
    p.add_argument('--detail', type=float, nargs=2, metavar=('X', 'Y'), default=(.66125, .4775),
                   help='Center of the detail crop as fractions of landscape width and height')
    args = p.parse_args()
    if any(not 0 <= x <= 1 for x in args.detail):
        p.error('--detail needs two numbers in [0,1]')
    if args.short < 3 or args.short % 3:
        p.error('Expected short edge divisible by 3')
    large = args.short * 4 // 3
    photos, records = {}, {}
    for name, size in [('4x3', (large, args.short)), ('3x4', (args.short, large))]:
        for suffix in ('_base.png', '.png', '.jpg'):
            path = args.folder / (name+suffix)
            with Image.open(path) as im:
                im.load()
                if im.size != size or im.format != ('PNG' if suffix.endswith('png') else 'JPEG'):
                    raise ValueError(f'Unexpected export {path}: {im.size}, {im.format}')
                if im.convert('RGBA').getchannel('A').getextrema()[0] < 255:
                    raise ValueError('Unintended transparency in ' + str(path))
                rgb = im.convert('RGB')
                if max(hi-lo for lo, hi in rgb.getextrema()) < 5:
                    raise ValueError('Blank output: '+str(path))
                if suffix != '.jpg':
                    photos[name, suffix == '.png'] = rgb
                records[path.name] = {'size': im.size, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}
        if not ImageChops.difference(photos[name, False], photos[name, True]).getbbox():
            raise ValueError(name + ' base and polished are identical. Check polish flag.')
    args.out.mkdir(parents=True, exist_ok=False)
    def save(name, img):
        img.save(args.out / (name + '.jpg'), quality=95, subsampling=0)
    def put(img, key, x, y, w, h):
        img.paste(photos[key].resize((w, h), RESAMPLE), (x, y))
    duo = Image.new('RGB', (1560, 768), BG)
    put(duo, ('4x3', True), 16, 24, 960, 720)
    put(duo, ('3x4', True), 1004, 24, 540, 720)
    save('pair', duo)
    phone = Image.new('RGB', (424, 288), BG)
    put(phone, ('4x3', True), 8, 66, 208, 156)
    put(phone, ('3x4', True), 224, 16, 192, 256)
    save('phone', phone)
    board = Image.new('RGB', (1592, 1266), BG)
    ctx = ImageDraw.Draw(board)
    font = ImageFont.load_default(size=24)
    for polished, y in [(False, 62), (True, 680)]:
        ctx.text((24, y-42), 'AFTER' if polished else 'BEFORE', fill='#fbe5c0', font=font)
        put(board, ('4x3', polished), 18, y, 756, 567)
        put(board, ('3x4', polished), 790, y, 426, 568)
        # Use the same detail region in both panels. Clamp at canvas edges.
        crop = photos['4x3', polished]
        w, h = max(1, round(large*.1425)), max(1, round(args.short*.315))
        x0 = max(0, min(large-w, round(large*args.detail[0]-w/2)))
        y0 = max(0, min(args.short-h, round(args.short*args.detail[1]-h/2)))
        board.paste(crop.crop((x0, y0, x0+w, y0+h)).resize((342,567),RESAMPLE), (1232,y))
    save('compare', board)
    (args.out/'checks.json').write_text(json.dumps(records, indent=2), encoding='utf-8')
    print('Decoded and verified six exports. Review pair.jpg, phone.jpg, compare.jpg at native size.')


if __name__ == '__main__':
    main()
