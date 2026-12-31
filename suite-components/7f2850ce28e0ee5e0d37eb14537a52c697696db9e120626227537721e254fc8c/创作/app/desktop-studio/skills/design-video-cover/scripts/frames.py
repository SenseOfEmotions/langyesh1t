"""Optional video contact sheet. Python 3.9+, opencv-python. Nothing is uploaded."""
import argparse
import math
from pathlib import Path
import cv2 as cv
import numpy as np


def main():
    p = argparse.ArgumentParser()
    p.add_argument("video", type=Path)
    p.add_argument("out", type=Path, help="New folder")
    p.add_argument("--count", type=int, default=16)
    p.add_argument("--at", type=float, nargs="+", help="Seconds, replaces uniform sampling")
    p.add_argument("--save", action="store_true", help="Keep full size PNG frames")
    a = p.parse_args()
    cap = cv.VideoCapture(str(a.video))
    fps, total = cap.get(cv.CAP_PROP_FPS), int(cap.get(cv.CAP_PROP_FRAME_COUNT))
    if not cap.isOpened() or not (fps > 0 and total > 0):
        p.error("Cannot decode this video. Try a compatible proxy or FFmpeg.")
    count = len(a.at) if a.at else a.count
    if not 1 <= count <= 100:
        p.error("Choose 1 to 100 frames per sheet")
    times = a.at or [(i + .5) * total / fps / count for i in range(count)]
    if any(not 0 <= t < total / fps for t in times):
        p.error(f"Time outside clip (0 to {total/fps:.3f} seconds, end excluded)")
    a.out.mkdir(parents=True, exist_ok=False)
    cols = min(count, 4)
    sheet = np.full((math.ceil(count / cols)*230, cols*360, 3), 25, np.uint8)
    for i, t in enumerate(times):
        k = min(total - 1, round(t*fps))
        cap.set(cv.CAP_PROP_POS_FRAMES, k)
        ok, im = cap.read()
        if not ok:
            raise RuntimeError(f"No frame at {t:.3f} s")
        h, w = im.shape[:2]
        f = min(352/w, 198/h)
        thumb = cv.resize(im, (round(w*f), round(h*f)), interpolation=cv.INTER_AREA)
        h, w = thumb.shape[:2]
        x, y = 360*(i % cols), 230*(i//cols)
        xx, yy = x+(360-w)//2, y+(200-h)//2
        sheet[yy:yy+h, xx:xx+w] = thumb
        label = f"{i+1:02d}   {k/fps:07.3f}s   #{k}"
        cv.putText(sheet, label, (x+8, y+219), cv.FONT_HERSHEY_SIMPLEX, .48, (215, 215, 215), 1, cv.LINE_AA)
        if a.save:
            cv.imencode(".png", im)[1].tofile(str(a.out / f"{i+1:02d}_{k}.png"))
    cap.release()
    cv.imencode(".jpg", sheet, [cv.IMWRITE_JPEG_QUALITY, 94])[1].tofile(str(a.out / "sheet.jpg"))
    print(f"{total} frames, {fps:.3f} fps, {total/fps:.2f}s. Approximate times for variable FPS.")


if __name__ == "__main__":
    main()
