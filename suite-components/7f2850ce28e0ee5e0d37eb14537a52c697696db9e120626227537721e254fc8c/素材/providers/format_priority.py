"""Rank only the media already supplied by the public extractor."""
import re
from urllib.parse import parse_qsl, urlsplit


def marked(f):
    if f.get("watermarked") is True or f.get("has_watermark") is True:
        return True
    text = " ".join(str(f.get(field) or "") for field in ("format_note", "format_id"))
    text = re.sub(r"(?i)\b(?:no[ _-]?watermark|unwatermarked|without watermark|watermark[- ]free)\b|无水印", "", text)
    if re.search(r"(?i)(?:^|\W|_)watermark(?:ed)?(?:$|\W|_)|水印", text):
        return True
    url = urlsplit(f.get("url") or "")
    return bool(re.search(r"(?i)/(?:playwm|watermarked)(?:/|$)", url.path)) or any(
        k.lower() in {"wm", "watermark", "is_watermark", "with_watermark"} and v.lower() in {"1", "true", "yes"}
        for k, v in parse_qsl(url.query)
    )


def preference(f):
    preview = bool(re.search(r"(?i)\b(?:sample|preview|trailer)\b|试看|预览", str(f.get("format_note") or "")))
    return not preview, not marked(f)


def video_rank(f, separate_audio):
    return (*preference(f), separate_audio or f.get("acodec") != "none",
            f.get("height") or 0, f.get("width") or 0,
            str(f.get("vcodec")).startswith(("avc", "h264")), f.get("tbr") or 0)
