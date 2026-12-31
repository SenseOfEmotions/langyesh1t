"""Run the real local Codex app-server as an MCP client for one AE session. No model call."""
from __future__ import annotations
import argparse
import json
import os
import queue
import hashlib
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from ae_mcp import HERE, NAME, PROTOCOLS, TOOL, URI, decode, hidden, launch


def bundled_codex(editor):
    """Use only the installed build's offline engine, never a personal PATH entry."""
    try:
        editor = editor.resolve(strict=True)
        manifest = editor/"client-release.json"
        if manifest.resolve(strict=True) != manifest:
            raise ValueError
        meta = json.loads(manifest.read_text("utf-8-sig"))
        if meta["edition"] != "internal":
            raise ValueError
        name = "runtime/agents/codex.exe"
        engine = editor/name
        if engine.resolve(strict=True) != engine or not engine.is_file():
            raise ValueError
        with engine.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if digest != meta["outputs"][name]:
            raise ValueError
        return str(engine), digest
    except (OSError, KeyError, TypeError, ValueError, RuntimeError):
        raise RuntimeError("内测版的内置 Codex 缺失或校验失败，请联系管理员获取配套内测包。") from None


def send(proc, method, params, ident=None):
    data = {"method": method, "params": params}
    if ident is not None:
        data["id"] = ident
    proc.stdin.write((json.dumps(data) + "\n").encode("utf-8"))
    proc.stdin.flush()


def pump(out, q):
    try:
        for line in out:
            q.put(json.loads(line))
    finally:
        q.put(None)


def receive(q, ident, timeout):
    end = time.monotonic()+timeout
    while time.monotonic() < end:
        try:
            obj = q.get(timeout=max(.1, end-time.monotonic()))
        except queue.Empty:
            break
        if obj is None:
            raise RuntimeError("Codex app-server closed before replying")
        if obj.get("id") == ident and "method" not in obj:
            if "error" in obj:
                raise RuntimeError(str(obj["error"]))
            return obj["result"]
    raise RuntimeError("Codex timed out at request " + str(ident) + ". No new job released.")


def start_host(root, args, handle, stop):
    try:
        token = root/"started"
        while not stop.is_set() and not token.exists():
            stop.wait(.05)
        if stop.is_set():
            return
        uid = token.read_text(encoding="ascii")
        if len(uid) != 32 or any(ch not in "0123456789abcdef" for ch in uid):
            raise ValueError("Invalid challenge")
        proc = launch(args.ae, root, uid, args.major, not args.current)
        handle.append(proc)
        while not stop.is_set() and not (root/(uid+".ae")).is_file():
            if not args.current and proc.poll() is not None:
                raise RuntimeError("Dedicated AE quit before acknowledgement, exit code "+str(proc.returncode))
            stop.wait(.1)
    except Exception as exc:
        (root/"worker-error.txt").write_text(str(exc), encoding="utf-8")


def call(args, root, home, codex, text):
    # An isolated CODEX_HOME contains only this one stdio server. No config edits, login or threads.
    server = ["-I", "-B", "-X", "utf8", str(HERE/"ae_mcp.py"), "--ae", str(args.ae), "--run", str(root),
              "--major", str(args.major), "--timeout", str(args.timeout)]
    server += ["--relay"]
    toml = '\n'.join(['check_for_update_on_startup = false', '[features]', 'plugins = false',
                      'apps = false', '[analytics]', 'enabled = false',
                      '[mcp_servers.'+NAME+']', 'command = '+json.dumps(sys.executable, ensure_ascii=False),
                      'args = '+json.dumps(server, ensure_ascii=False),
                      'startup_timeout_sec = 30', 'tool_timeout_sec = '+str(args.timeout+15), ''])
    (home/"config.toml").write_text(toml, encoding="utf-8")
    env = dict(os.environ, CODEX_HOME=str(home), PYTHONDONTWRITEBYTECODE="1")
    for k in ("OPENAI_API_KEY","CODEX_API_KEY","CODEX_THREAD_ID","CODEX_HOME_OVERRIDE"):
        env.pop(k, None)
    with (root/"app-server.log").open("wb") as log:
        proc = subprocess.Popen([codex, "app-server", "--listen", "stdio://"], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=log, env=env,
                                cwd=home, startupinfo=hidden())
        q = queue.Queue()
        threading.Thread(target=pump, args=(proc.stdout, q), daemon=True).start()
        try:
            send(proc, "initialize", {"clientInfo": {"name": "ae_skill", "version": "1.0.0"},
                                      "capabilities": {"experimentalApi": True}}, 1)
            boot = receive(q, 1, 30)
            send(proc, "initialized", {})
            send(proc, "mcpServerStatus/list", {"serverName": NAME}, 2)
            status = receive(q, 2, 45).get("data", [])
            selected = next((d for d in status if d.get("name") == NAME), None)
            if not selected or TOOL not in selected.get("tools", {}) or not any(
                    r["uri"] == URI for r in selected.get("resources", [])):
                raise RuntimeError("MCP session tool or resource unavailable. " + str((selected or {}).get("toolsError")))
            send(proc, "mcpServer/resource/read", {"server": NAME, "uri": URI}, 3)
            workers, stop = [], threading.Event()
            watcher = threading.Thread(target=start_host, args=(root, args, workers, stop), daemon=True)
            watcher.start()
            try:
                reply = receive(q, 3, args.timeout+30)["contents"]
            finally:
                stop.set()
                watcher.join(1)
            if len(reply)!=1 or reply[0]["uri"] != URI:
                raise RuntimeError("Unexpected reply to MCP resource request")
            info = json.loads(reply[0]["text"])
            nonce = info["nonce"]
            if len(nonce)!=32 or any(c not in "0123456789abcdef" for c in nonce):
                raise RuntimeError("Malformed challenge")
            local = decode(root/(nonce+".ae"))
            if "codex" not in info.get("client","").lower() or info["protocol"] not in PROTOCOLS or local.get("nonce") != nonce or any(
                    info.get(k)!=v for k,v in local.items()) or info["version"].split(".")[0]!=str(args.major):
                raise RuntimeError("Codex and After Effects session receipts do not match")
            info["codex"] = boot.get("userAgent", "codex app-server")
            info["mcp"] = "verified"
            if not args.current:
                if not workers or workers[0].poll() is not None:
                    raise RuntimeError("Isolated AE worker no longer present")
                info["workerPid"] = workers[0].pid
                if info["mode"]!="isolated" or info["dirty"]!="false" or info["items"]!="0" or info["file"] or info["active"] or info["queue"]!="0" or (
                        root/"started").read_text(encoding="ascii")!=nonce:
                    raise RuntimeError("Isolated AE session is not clean")
                (root/"handshake.json").write_text(json.dumps(info,ensure_ascii=False,indent=2),encoding="utf-8")
                print("MCP verified by "+info["client"]+" / AE "+info["version"]+" / worker "+str(workers[0].pid), file=sys.stderr,flush=True)
                if text is not None:
                    (root/"job.jsx").write_text(text, encoding="utf-8")
                permit = [nonce, "run" if text is not None else "probe", HERE.as_posix(),
                          args.workspace.as_posix(), args.job.as_posix() if args.job else ""]
                temp = root/"ack.tmp"
                temp.write_bytes("\n".join(permit).encode("utf-8"))
                temp.rename(root/(nonce+".permit"))
                end = time.monotonic()+args.job_timeout
                done = root/(nonce+".done")
                while not done.is_file() and time.monotonic()<end:
                    time.sleep(.10)
                if not done.exists():
                    raise RuntimeError("AE job acknowledgement timed out. Inspect the isolated instance and logs before retrying.")
                try:
                    result = decode(done)
                except RuntimeError as exc:
                    raise RuntimeError("Handshake verified, AE job failed: "+str(exc)) from exc
                if result.get("nonce")!=nonce:
                    raise RuntimeError("AE returned a different job token")
                info["job"] = result
            elif info["mode"] != "current":
                raise RuntimeError("Expected current AE state")
            return info
        finally:
            proc.stdin.close()
            try:
                proc.wait(6)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(5)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--ae", type=Path, required=True, help="AfterFX.exe of the intended installation")
    p.add_argument("--major", type=int, required=True, help="AE internal major version. 2025 = 25, 2021 = 18")
    p.add_argument("--workspace", type=Path, default=Path.cwd())
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--job", type=Path, help="Trusted JSX body inside this workspace's .code, run only after a verified fresh handshake")
    mode.add_argument("--current", action="store_true", help="Read-only query to the normal AE instance, which may open if closed")
    p.add_argument("--timeout", type=int, default=150)
    p.add_argument("--job-timeout", type=int, default=300)
    args = p.parse_args()
    args.workspace = args.workspace.resolve(strict=True)
    args.ae = args.ae.resolve(strict=True)
    if args.ae.name.lower() != "afterfx.exe" or not args.ae.is_file() or args.major<=0:
        p.error("Supply the installed AfterFX.exe and correct major version")
    codex, digest = bundled_codex(Path(__file__).resolve().parents[3])
    base = args.workspace/".code"
    if base.resolve().parent != args.workspace:
        p.error("Expected a local .code directory under this workspace")
    text = None
    if args.job:
        args.job = args.job.resolve(strict=True)
        if base not in args.job.parents or args.job.suffix.lower() != ".jsx" or not args.job.is_file():
            p.error("Use a trusted .jsx under this workspace's .code")
        text = args.job.read_text(encoding="utf-8-sig")
    base.mkdir(exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix="ae-session-", dir=base))
    print("Session directory: "+str(root), file=sys.stderr, flush=True)
    with tempfile.TemporaryDirectory(prefix="client-", dir=root, ignore_cleanup_errors=True) as home:
        state = call(args, root, Path(home), codex, text)
        state["engineSha256"] = digest
    report = json.dumps(state, ensure_ascii=False, indent=2)
    (root/"receipt.json").write_text(report, encoding="utf-8")
    print(report)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("AE MCP stopped: "+str(exc), file=sys.stderr)
        sys.exit(1)
