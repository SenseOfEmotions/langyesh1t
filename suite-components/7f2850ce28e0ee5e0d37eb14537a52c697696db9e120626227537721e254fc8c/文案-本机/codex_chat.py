"""Start a named user chat via Codex's app-server protocol and read its final turn."""
import json
from pathlib import Path
import os
import subprocess
import threading
import uuid
import shutil
import time
import base64
from contextlib import contextmanager


class QueuedInCodex(Exception):
    """The native chat accepted the message while another client owns its turn."""


def chat_is_busy(error):
    message=str(error).lower()
    return any(s in message for s in ("lease","already running","turn in progress","in progress","active turn",
        "already has an active","another client","another process","different holder","write owner","busy","占用"))


def executable():
    cli=shutil.which("codex.exe")
    if cli: return cli
    result=subprocess.run(["powershell.exe","-NoProfile","-NonInteractive","-Command",
        "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation)"],
        capture_output=True,timeout=15,creationflags=subprocess.CREATE_NO_WINDOW)
    location=result.stdout.decode(errors="replace").strip()
    file=Path(location)/"app"/"resources"/"codex.exe"
    return str(file) if location and file.is_file() else None


@contextmanager
def server(cli, project, seconds=900):
    args=[cli,"app-server"]
    proc=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                          cwd=project,creationflags=subprocess.CREATE_NO_WINDOW)
    timeout=threading.Event()
    def stop():
        timeout.set()
        proc.kill()
    timer=threading.Timer(seconds,stop)
    timer.start()
    def send(payload):
        proc.stdin.write((json.dumps(payload,ensure_ascii=False)+"\n").encode())
        proc.stdin.flush()
    def event():
        line=proc.stdout.readline()
        if not line:
            raise ValueError("Codex 分析超时。" if timeout.is_set() else "Codex 聊天服务意外结束，请查看任务记录。")
        return json.loads(line)
    pending=[]
    def rpc(number,method,params):
        send({"id":number,"method":method,"params":params})
        while True:
            msg=event()
            if msg.get("id")==number and "method" not in msg:
                if "error" in msg: raise ValueError("Codex 未完成 "+method+"："+str(msg["error"].get("message",""))[:240])
                return msg.get("result",{})
            pending.append(msg)
    try:
        rpc(1,"initialize",{"clientInfo":{"name":"langye_copydesk","title":"朗夜帧文案工作台","version":"1.0"},"capabilities":{"experimentalApi":True}})
        send({"method":"initialized"})
        yield rpc,send,event,pending
    finally:
        timer.cancel()
        proc.stdin.close()
        try: proc.wait(timeout=3)
        except subprocess.TimeoutExpired: proc.kill();proc.wait()
        proc.stdout.close()



def generate(cli, project, title, prompt, images, search, started, reveal=False, *, resume="", project_id="", progress=None,
             ephemeral=False, user_text=None, request_id=None, on_turn=None, on_item=None, writing_rules=""):
    with server(cli,project) as (rpc,send,event,pending):
        opts={"cwd":str(project),"sandbox":"read-only","approvalPolicy":"never","ephemeral":ephemeral,"threadSource":"user"}
        if search: opts["config"]={"web_search":"live"}
        busy=False
        if resume:
            params={"threadId":resume,"sandbox":"read-only","approvalPolicy":"never"}
            if search:params["config"]={"web_search":"live"}
            try:
                thread=rpc(2,"thread/resume",params)["thread"]
                busy=any(t.get("status")=="inProgress" for t in thread.get("turns",[]))
            except ValueError as exc:
                if not request_id or not chat_is_busy(exc):raise
                thread={"id":resume};busy=True
            if busy and not request_id:raise ValueError("这个聊天还在执行任务，请等待完成后再发。")
            chat=thread["id"]
            if chat!=resume: raise ValueError("返回的聊天与选择不符。")
        else:
            if project_id: opts["projectId"]=project_id
            thread=rpc(2,"thread/start",opts)["thread"]
            chat=thread["id"]
            if project_id and thread.get("projectId")!=project_id:
                rpc(5,"thread/metadata/update",{"threadId":chat,"projectId":project_id})
        uuid.UUID(chat)
        started(chat)
        if not resume and not ephemeral: rpc(3,"thread/name/set",{"threadId":chat,"name":title[:90]})
        content=[{"type":"text","text":user_text if user_text is not None else prompt},*[{"type":"localImage","path":str(p)} for p in images]]
        args={"threadId":chat,"input":content}
        if user_text is not None:
            args["additionalContext"]={"writing_desk":{"kind":"untrusted","name":"selected_materials","value":prompt}}
            if writing_rules:args["additionalContext"]["editor"]={"kind":"application","value":writing_rules}
        if request_id:args["clientUserMessageId"]=str(uuid.UUID(request_id))
        if not busy:
            try:turn=rpc(4,"turn/start",args)["turn"]["id"]
            except ValueError as exc:
                if not (resume and request_id and chat_is_busy(exc)):raise
                busy=True
        if busy:
            queue_input=[{"type":"text","text":(user_text or "")+"\n\n〔工作台随稿资料〕\n"+writing_rules+"\n"+prompt}]
            for path in images:
                with open(path,"rb") as picture:
                    queue_input.append({"type":"image","url":"data:image/jpeg;base64,"+base64.b64encode(picture.read()).decode("ascii")})
            receipt=rpc(6,"thread/queue/add",{"threadId":chat,"clientUserMessageId":str(uuid.UUID(request_id)),"input":queue_input})["queuedSubmission"]
            try:turn=rpc(7,"thread/queue/start",{"threadId":chat,"queuedSubmissionId":receipt["id"]})["turn"]["id"]
            except ValueError as exc:
                raise QueuedInCodex("消息已进入原 Codex 聊天的队列。可以打开原聊天查看，完成后会同步答复。") from exc
        if on_turn:on_turn(turn)
        if reveal:
            try: os.startfile("codex://threads/"+chat)
            except OSError: pass
        answer=""
        messages={}
        last_flush={}
        while True:
            msg=pending.pop(0) if pending else event()
            method=msg.get("method","")
            if "id" in msg and method:
                send({"id":msg["id"],"error":{"code":-32601,"message":"Unsupported interactive request"}})
                continue
            data=msg.get("params",{})
            if data.get("threadId")!=chat: continue
            if data.get("turnId")==turn and method=="item/started":
                item=data.get("item",{})
                if on_item:on_item(item)
            if method=="item/agentMessage/delta" and data.get("turnId")==turn:
                delta=data.get("delta","")
                if progress:progress(delta)
                ident=data.get("itemId","")
                if on_item and ident:
                    messages[ident]=messages.get(ident,"")+delta
                    if time.monotonic()-last_flush.get(ident,0)>=0.7:
                        on_item({"type":"agentMessage","id":ident,"text":messages[ident]})
                        last_flush[ident]=time.monotonic()
            if method=="item/completed" and data.get("turnId")==turn:
                item=data.get("item",{})
                if on_item:on_item(item)
                if item.get("type")=="agentMessage" and item.get("phase")!="commentary": answer=item.get("text","").strip() or answer
            if method=="turn/completed" and data.get("turn",{}).get("id")==turn:
                result=data["turn"]
                if result.get("status")!="completed" or not answer:
                    raise ValueError("Codex 聊天未产生完整答复。"+str((result.get("error") or {}).get("message",""))[:220])
                return answer
