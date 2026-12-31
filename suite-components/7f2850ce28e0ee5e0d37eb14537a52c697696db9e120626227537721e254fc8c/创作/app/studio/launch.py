"""Start or reuse the studio in this extracted folder. Never take over another copy."""
import argparse
import json
import msvcrt
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener

HERE = Path(__file__).resolve().parent
DATA = HERE / "作品数据"
LOCAL = build_opener(ProxyHandler({}))

def is_ours(port):
    try:
        with LOCAL.open(f"http://127.0.0.1:{port}/api/creator-ready", timeout=0.6) as response:
            return json.load(response).get("creator")==__import__("hashlib").sha256(str(HERE.resolve()).encode()).hexdigest()
    except (OSError, KeyError, ValueError):
        return False

def launch():
    ports = range(8769, 8790)
    available = []
    for port in ports:
        with socket.socket() as sock:
            try:
                sock.bind(("127.0.0.1", port))
                available.append(port)
                continue
            except OSError:
                pass
        if is_ours(port):
            return port
    for port in available:
        with (DATA/"启动日志.txt").open("ab") as log:
            child = subprocess.Popen([sys.executable, "-X", "utf8", str(HERE/"server.py")], cwd=HERE,
                    env={**os.environ, "LYF_WEB_PORT":str(port)}, stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                    creationflags=subprocess.CREATE_NO_WINDOW)
        for _ in range(120):
            if is_ours(port):
                return port
            if child.poll() is not None:
                with socket.socket() as sock:
                    if sock.connect_ex(("127.0.0.1",port))==0:
                        break
                raise RuntimeError("服务启动失败。请查看 " + str(DATA/"启动日志.txt"))
            time.sleep(0.25)
        else:
            raise RuntimeError("服务启动超时。请查看 " + str(DATA/"启动日志.txt"))
    raise RuntimeError("未找到可用的本机端口（8769–8789）。")

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true", help="启动后在控制台显示地址")
    args=parser.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    with (DATA/"启动.lock").open("a+b") as lock:
        if not lock.tell():
            lock.write(b"0");lock.flush()
        lock.seek(0)
        msvcrt.locking(lock.fileno(),msvcrt.LK_LOCK,1)
        port=launch()
    url=f"http://127.0.0.1:{port}/#studio"
    print(url,flush=True)
    if not args.no_browser:
        os.startfile(url)
