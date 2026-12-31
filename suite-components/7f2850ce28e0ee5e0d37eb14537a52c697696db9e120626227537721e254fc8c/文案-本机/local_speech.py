"""Local Whisper inference for the copy desk. GPU and CPU share the same model."""
import json
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time


class LocalSpeech:
    def __init__(self, studio, node, gpu_dir):
        self.node = node
        self.decoder = studio / "speech-decode.cjs"
        runtime = studio / "runtime"
        self.cpu = runtime / "whisper-cli.exe"
        self.gpu = gpu_dir / "whisper-cli.exe"
        self.model = Path(os.environ.get("LANGYE_WHISPER_MODEL") or runtime / "ggml-base-q5_1.bin")
        loader = Path(os.environ.get("SystemRoot", "C:/Windows")) / "System32/vulkan-1.dll"
        self.try_gpu = (os.environ.get("LANGYE_WHISPER_DEVICE", "auto").lower() != "cpu"
                        and self.gpu.is_file() and loader.is_file())
        self._lock = threading.Lock()
        self._gpu_busy = False
        self._retry_at = 0
        self._device = ""

    def ready(self):
        return self.decoder.is_file() and self.model.is_file() and self.cpu.is_file()

    def status(self):
        if not self.ready():
            return "未找到本机听写组件"
        with self._lock:
            if not self.try_gpu:
                return "CPU 本机听写"
            if time.monotonic() < self._retry_at:
                return "CPU 本机听写 · 显卡暂不可用，稍后自动重试"
            if self._device:
                return self._device + " 加速 · CPU 可同时听写另一条"
            return "自动选择显卡或 CPU · 首次听写时检测"

    def _decode(self, source, folder, start, end):
        args = [self.node, str(self.decoder), str(source), str(folder / "decoded.wav"), source.suffix[1:].lower()]
        if start is not None:
            if not (end is not None and math.isfinite(start) and math.isfinite(end)
                    and 0 <= start < end and end - start <= 1800):
                raise ValueError("请选择 30 分钟以内的有效语音区间。")
            args.extend([str(end - start), str(start)])
        elif source.stat().st_size > 240 * 1024 * 1024:
            raise ValueError("大文件请按时间区间听写。")
        try:
            subprocess.run(args, capture_output=True, check=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
        except subprocess.TimeoutExpired as exc:
            raise ValueError("音轨解码超时，请缩短素材。") from exc
        except subprocess.CalledProcessError as exc:
            error = exc.stderr.decode("utf-8", errors="replace")
            if "SILENT_AUDIO" in error:
                raise ValueError("音轨为空白或接近静音，请选择带有人声的素材。") from exc
            if "NO_AUDIO_STREAM" in error:
                raise ValueError("此素材没有音轨。") from exc
            if "30 分钟" in error:
                raise ValueError("音轨超过 30 分钟，请先截取片段。") from exc
            raise ValueError("未找到可解码的音轨。") from exc

    def _infer(self, folder, use_gpu, segmented):
        binary = self.gpu if use_gpu else self.cpu
        prefix = "gpu" if use_gpu else "cpu"
        args = [str(binary), "-m", "model.bin", "-f", "decoded.wav", "-l", "zh",
                "-t", str(min(8, os.cpu_count() or 1)), "-sns"]
        if not use_gpu:
            args.append("-ng")
        # Keep native phrase boundaries for UTF-8 transcripts.
        args.extend(["-oj", "-of", prefix])
        proc = subprocess.run(args, cwd=folder, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                              check=True, timeout=900, creationflags=subprocess.CREATE_NO_WINDOW)
        result = json.loads((folder / (prefix + ".json")).read_text(encoding="utf-8-sig"))
        rows = result.get("transcription")
        if not isinstance(rows, list):
            raise ValueError("听写组件没有返回转写结果。")
        segments = []
        for row in rows:
            start, end = row["offsets"]["from"] / 1000, row["offsets"]["to"] / 1000
            text = row["text"].strip()
            if math.isfinite(start) and math.isfinite(end) and end > start and text:
                segments.append(dict(start=start, end=end, text=text))
        log = proc.stderr.decode("utf-8", errors="replace")
        return segments, log

    def _recognize(self, folder, segmented):
        # Reserve a GPU only after CPU decoding. Overlapping requests can use the CPU.
        with self._lock:
            take_gpu = self.try_gpu and not self._gpu_busy and time.monotonic() >= self._retry_at
            if take_gpu:
                self._gpu_busy = True
        if take_gpu:
            device = ""
            try:
                segments, log = self._infer(folder, True, segmented)
                backend = re.search(r"whisper_backend_init_gpu: using Vulkan(\d+) backend", log)
                if backend:
                    match = re.search(r"^ggml_vulkan:\s+" + backend[1] + r"\s*=\s*([^|\r\n]+)", log, re.M)
                    device = re.sub(r"\s+\([^()]*\)$", "", match[1].strip()) if match else "Vulkan GPU"
                return segments
            except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
                # Retry the same decoded audio with the independent CPU binary.
                pass
            finally:
                with self._lock:
                    self._device = device
                    self._retry_at = 0 if device else time.monotonic() + 300
                    self._gpu_busy = False
        try:
            return self._infer(folder, False, segmented)[0]
        except subprocess.TimeoutExpired as exc:
            raise ValueError("本机听写超时，请选取更短的片段。") from exc
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
            raise ValueError("本机 Whisper 无法运行，请检查听写组件和 Windows x64 VC++ 运行库。") from exc

    def transcribe(self, source, start=None, end=None):
        if not self.ready():
            raise ValueError("本机听写组件或语音模型不完整。")
        with tempfile.TemporaryDirectory(prefix="langye-whisper-") as scratch:
            folder = Path(scratch)
            self._decode(Path(source).resolve(), folder, start, end)
            # Native Windows builds use relative ASCII names for the model and WAV.
            try:
                os.link(self.model, folder / "model.bin")
            except OSError:
                shutil.copyfile(self.model, folder / "model.bin")
            segments = self._recognize(folder, start is not None)
            if not segments:
                raise ValueError("未识别到可用的中文语音。")
            return segments


def _legacy_cli(args):
    """Existing Node callers launch one process per item, including during an upgrade."""
    import msvcrt

    studio, node, source, *bounds = args
    engine = LocalSpeech(Path(studio), node, Path(__file__).resolve().parent / "asr-vulkan")
    bounds = [float(v) for v in bounds]
    if len(bounds) not in (0, 2):
        raise ValueError("听写区间无效。")
    # Closing the handle releases the byte lock, including on process termination.
    with (Path(tempfile.gettempdir()) / "langye-copydesk-whisper-legacy.lock").open("a+b") as slot:
        if engine.try_gpu:
            slot.seek(0)
            try:
                msvcrt.locking(slot.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                engine.try_gpu = False
        rows = engine.transcribe(source, *bounds)
    sys.stdout.buffer.write(json.dumps(rows, ensure_ascii=False).encode("utf-8"))
    sys.stderr.buffer.write(engine.status().encode("utf-8"))


if __name__ == "__main__":
    try:
        _legacy_cli(sys.argv[1:])
    except (OSError, ValueError) as exc:
        sys.stderr.buffer.write(str(exc).encode("utf-8"))
        sys.exit(1)
