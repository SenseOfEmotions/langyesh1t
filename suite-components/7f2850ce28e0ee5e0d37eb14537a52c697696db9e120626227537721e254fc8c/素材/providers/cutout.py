"""Create a full-resolution PNG by predicting alpha while preserving the source RGB."""
from pathlib import Path
import json
import os
import sys
import tempfile

import numpy as np
from PIL import Image, ImageChops

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE / "runtime"))
import onnxruntime as ort


def predict_alpha(image, session):
    resized = image.resize((1024, 1024), Image.Resampling.BILINEAR)
    frame = np.asarray(resized, dtype=np.float32) / 255
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    tensor = np.ascontiguousarray(((frame - mean) / std).transpose(2, 0, 1)[None])
    output = session.run([session.get_outputs()[0].name], {session.get_inputs()[0].name: tensor})
    logits = output[0][0, 0].astype(np.float32)
    if not np.isfinite(logits).all():
        raise ValueError("图片分割推理未能返回有效遮罩")
    coverage = 1 / (1 + np.exp(-np.clip(logits, -80, 80)))
    alpha = Image.fromarray(np.rint(coverage * 255).astype(np.uint8))
    return alpha.resize(image.size, Image.Resampling.LANCZOS)


def extract(source, destination):
    with Image.open(source) as original:
        original.load()
        rgb = original.convert("RGB")
        existing_alpha = original.convert("RGBA").getchannel("A")
        profile = original.info.get("icc_profile")

    histogram = existing_alpha.histogram()
    if sum(histogram[:48]) < rgb.width * rgb.height * .002:
        options = ort.SessionOptions()
        options.log_severity_level = 3
        options.intra_op_num_threads = min(os.cpu_count() or 2, 4)
        options.inter_op_num_threads = 1
        session = ort.InferenceSession(str(BASE / "models/birefnet-lite-fp16.onnx"), options,
                                       providers=["CPUExecutionProvider"])
        alpha = ImageChops.darker(predict_alpha(rgb, session), existing_alpha)
        values = alpha.histogram()
        if sum(values[:48]) < 2 or sum(values[180:]) < 2:
            raise ValueError("未能可靠分离主体，可保留原画再处理")
        method = "BiRefNet Lite"
    else:
        alpha = existing_alpha
        method = "原图透明通道"

    if alpha.getextrema()[1] < 16:
        raise ValueError("透明图中没有可见的主体")
    rgb.putalpha(alpha)
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, staging = tempfile.mkstemp(suffix=".png", dir=destination.parent)
    os.close(fd)
    try:
        rgb.save(staging, "PNG", icc_profile=profile)
        os.replace(staging, destination)
    finally:
        Path(staging).unlink(missing_ok=True)
    return {"width": rgb.width, "height": rgb.height, "bytes": destination.stat().st_size,
            "method": method, "alpha": True}


if __name__ == "__main__":
    print(json.dumps(extract(Path(sys.argv[1]), Path(sys.argv[2])), ensure_ascii=False))

