"""Local AE read-only MCP server. Only the private launcher can stage a separate post-handshake job."""
from __future__ import annotations
import argparse
import json
import os
import secrets
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import unquote

PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
URI = "ae://host/session"
TOOL = "ae_session"
NAME = "xuan_ae"
HERE = Path(__file__).resolve().parent


def decode(path):
    fields = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.partition("=")
        if not sep or not key.isidentifier():
            raise RuntimeError("Invalid AE reply")
        fields[key] = unquote(value)
    if fields.get("error"):
        raise RuntimeError(fields["error"])
    return fields


def jsquote(value):
    return json.dumps(str(value).replace("\\", "/"), ensure_ascii=True)


def hidden():
    if os.name != "nt":
        raise RuntimeError("This bundled AfterFX launcher requires Windows.")
    opt = subprocess.STARTUPINFO()
    opt.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    opt.wShowWindow = subprocess.SW_HIDE
    return opt


def launch(exe, root, uid, major, isolated):
    # Launch from the desktop caller with its normal Adobe environment.
    if exe.name.lower() != "afterfx.exe":
        raise RuntimeError("Select AfterFX.exe from the intended AE installation")
    js = (HERE / "probe.jsx").read_text(encoding="utf-8-sig")
    path = root / (uid + ".jsx")
    call = ("(" + js.strip() + ")(" + ",".join(
        [jsquote(root), jsquote(uid), str(major), json.dumps(isolated)]
    ) + ");")
    path.write_text(call, encoding="utf-8-sig")
    name = jsquote(path)[1:-1].replace("'", r"\u0027").replace(" ", r"\u0020")
    loader = ("(function(){var f=new File('" + name + "');var b=new File(f.fsName+'.trace');"
              "try{b.open('w');b.writeln('AE '+app.version);b.close();f.encoding='UTF-8';"
              "if(!f.open('r'))throw Error(f.error);var src=f.read();f.close();eval(src);"
              "}catch(e){b.open('a');b.writeln(e.toString()+' line '+e.line);b.close();}})();")
    # Studio jobs use the same headless startup as the ordinary AEP exporter.
    # Avoid loading a user's workspace and extension dialogs in our private worker.
    if isolated:
        # Quoted -r paths with spaces can make AE exit before the handshake.
        launch_script = ["-s", "$.evalFile(File('" + name + "'))"] if any(c.isspace() for c in str(path)) else ["-r", str(path)]
        args = ["-m", "-noui", *launch_script]
    else:
        args = ["-s", loader]
    return subprocess.Popen([str(exe)] + args, cwd=str(exe.parent),
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, startupinfo=hidden())


def host_session(args, client, protocol):
    uid = secrets.token_hex(16)
    root = args.run.resolve()
    result = root / (uid + ".ae")
    start = time.monotonic()
    proc = None
    if args.relay:
        # One challenge per disposable Codex client. No MCP input controls the AE script.
        request = root/"challenge"
        with request.open("x", encoding="ascii") as f:
            f.write(uid)
        request.rename(root/"started")
    else:
        proc = launch(args.ae.resolve(strict=True), root, uid, args.major, False)
    while not result.exists():
        if time.monotonic()-start > args.timeout:
            raise RuntimeError("AE reply timed out. Check the selected installation, dialogs and scripting file permission. No job released.")
        if (root/"worker-error.txt").is_file():
            raise RuntimeError((root/"worker-error.txt").read_text(encoding="utf-8"))
        time.sleep(.1)
    info = decode(result)
    if info.get("nonce") != uid or info.get("version", "").partition(".")[0] != str(args.major):
        raise RuntimeError("Stale AE response or wrong AE version")
    info.update(client=client, protocol=protocol, elapsed=round(time.monotonic()-start, 2))
    return info


def serve(args):
    version = None
    client = None
    ready = False
    args.run.mkdir(parents=True, exist_ok=True)
    for line in sys.stdin.buffer:
        rpc, req = {"jsonrpc": "2.0", "id": None}, None
        try:
            req = json.loads(line)
            if not isinstance(req, dict) or req.get("jsonrpc") != "2.0" or not isinstance(req.get("method"), str):
                raise ValueError("Invalid JSON-RPC request")
            method = req["method"]
            p = req.get("params", {})
            if "id" not in req:
                if method == "notifications/initialized" and version and client:
                    ready = True
                continue
            rpc["id"] = req["id"]
            if method == "initialize" and not version:
                client = p["clientInfo"]["name"]
                v = p["protocolVersion"]
                version = v if v in PROTOCOLS else PROTOCOLS[0]
                rpc["result"] = {"protocolVersion": version,
                                 "serverInfo": {"name": NAME, "version": "1.0.0"},
                                 "capabilities": {"tools": {}, "resources": {}}}
            elif method == "ping":
                rpc["result"] = {}
            elif not ready:
                rpc["error"] = {"code": -32002, "message": "Complete initialize and notifications/initialized first"}
            elif method == "tools/list":
                rpc["result"] = {"tools": [{"name": TOOL, "description": "Read the live local After Effects version, project, active composition and render-queue state. This never runs submitted code.",
                    "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
                    "annotations": {"readOnlyHint": True, "openWorldHint": False}}]}
            elif method == "resources/list":
                rpc["result"] = {"resources": [{"name": "AE session", "uri": URI, "mimeType": "application/json"}]}
            elif method == "resources/templates/list":
                rpc["result"] = {"resourceTemplates": []}
            elif method in ("resources/read", "tools/call"):
                tool = method == "tools/call"
                if (tool and (p.get("name") != TOOL or p.get("arguments", {}) != {})) or (not tool and p.get("uri") != URI):
                    raise ValueError("Unknown resource, tool or arguments")
                try:
                    state = host_session(args, client, version)
                except Exception as exc:
                    if not tool:
                        raise
                    rpc["result"] = {"content": [{"type": "text", "text": str(exc)}], "isError": True}
                else:
                    payload = json.dumps(state, ensure_ascii=False)
                    rpc["result"] = ({"content": [{"type": "text", "text": payload}], "isError": False}
                                     if tool else {"contents": [{"uri": URI, "mimeType": "application/json", "text": payload}]})
            else:
                rpc["error"] = {"code": -32601, "message": "Method not found"}
        except json.JSONDecodeError:
            rpc["error"] = {"code": -32700, "message": "Parse error"}
        except (KeyError, ValueError, TypeError) as exc:
            rpc["error"] = {"code": -32602, "message": str(exc)}
        except Exception as exc:
            rpc["error"] = {"code": -32001, "message": str(exc)}
        sys.stdout.buffer.write((json.dumps(rpc, ensure_ascii=True) + "\n").encode("ascii"))
        sys.stdout.buffer.flush()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ae", required=True, type=Path)
    parser.add_argument("--run", required=True, type=Path)
    parser.add_argument("--major", required=True, type=int)
    parser.add_argument("--timeout", type=int, default=100)
    parser.add_argument("--relay", action="store_true")
    serve(parser.parse_args())
