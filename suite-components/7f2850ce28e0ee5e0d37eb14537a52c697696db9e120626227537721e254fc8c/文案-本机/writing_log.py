"""Show the user's writing conversation and observable actions in the workbench."""
import json
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import codex_chat


def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS writing_events(
        job TEXT, item TEXT, role TEXT, body TEXT, PRIMARY KEY(job,item))""")
    db.execute("CREATE TABLE IF NOT EXISTS writing_native(chat TEXT PRIMARY KEY, history TEXT,older TEXT DEFAULT '')")
    if "older" not in {c[1] for c in db.execute("PRAGMA table_info(writing_native)")}:
        db.execute("ALTER TABLE writing_native ADD COLUMN older TEXT")


def visible(item):
    kind=item.get("type")
    if kind=="agentMessage" and item.get("text"):
        return ("答复" if item.get("phase")=="final_answer" else "Codex",item["text"].partition("<!--写稿核查-->")[0].rstrip())
    if kind=="webSearch":
        action=item.get("action") or {}
        url=action.get("url") or ""
        if urlsplit(url).scheme not in ("http","https"):url=""
        query=action.get("query") or "、".join(action.get("queries") or []) or item.get("query") or ""
        return "联网核查",str(url or query or "正在查询公开资料")[:1400]
    if kind=="imageView":return "查看画面",Path(str(item.get("path") or "")).name or "参考画面"
    if kind=="commandExecution":
        names=[a.get("name") for a in item.get("commandActions",[]) if a.get("type")=="read" and a.get("name")]
        return "工作进度",("读取 "+"、".join(names))[:240] if names else "执行本地资料检查"
    if kind=="mcpToolCall":return "工作进度","调用 "+str(item.get("tool") or "已连接工具")[:100]
    return None


def save_event(db,job,item,role,body):
    if not item or not body:return
    db.execute("""INSERT INTO writing_events VALUES(?,?,?,?) ON CONFLICT(job,item)
        DO UPDATE SET role=excluded.role,body=excluded.body""",(job,item,role,body[:220000]))


def compact_turn(turn):
    lines=[]
    client=""
    for item in turn.get("items",[]):
        if item.get("type")=="userMessage":
            client=(item.get("clientId") or "").replace("-","")
            body="\n".join(i.get("text","") for i in item.get("content",[]) if i.get("type")=="text")
            body=body.split("\n\n〔工作台随稿资料〕",1)[0]
            # Older workbench versions embedded the library context in the user's chat bubble.
            match=re.search(r"\n用户任务：(.*?)\n文稿库处理约定：",body,re.S)
            if match:body=match[1]
            if body:lines.append(dict(role="你",text=body[:6000],item=item["id"]))
        else:
            line=visible(item)
            if line:lines.append(dict(role=line[0],text=line[1][:220000],item=item["id"]))
            if item.get("type")=="agentMessage" and item.get("phase")=="final_answer":
                research=(item.get("text") or "").partition("<!--写稿核查-->")[2].strip()
                if research:lines.append(dict(role="核查说明",text=research[:220000],item="sources"))
    return dict(id=turn["id"],client=client,lines=lines,status=turn.get("status",""),time=turn.get("startedAt") or 0)


def sync(db,job,older=False):
    row=db.execute("""SELECT coalesce(nullif(j.thread_id,''),r.chat) FROM jobs j
        JOIN writing_runs w ON w.job=j.id JOIN writing_rooms r ON r.id=w.room WHERE j.id=?""",(job,)).fetchone()
    if not row or not row[0]:raise ValueError("这篇稿的聊天还未建立。")
    chat=row[0]
    cursor=db.execute("SELECT older FROM writing_native WHERE chat=?",(chat,)).fetchone()
    params=dict(threadId=chat,limit=40,itemsView="full",sortDirection="desc")
    if older:
        if not cursor or not cursor[0]:return
        params["cursor"]=cursor[0]
    cli=codex_chat.executable()
    if not cli:raise ValueError("本机未找到 Codex。")
    with codex_chat.server(cli,Path.cwd(),40) as (rpc,*_):
        page=rpc(2,"thread/turns/list",params)
    turns=[compact_turn(t) for t in reversed(page["data"])]
    if not db.in_transaction:db.execute("BEGIN IMMEDIATE")
    # A message accepted by a desktop-owned session must keep its original job and chat.
    import library as lib
    for t in turns:
        queued=db.execute("""SELECT j.*,w.title,w.settings FROM jobs j JOIN writing_runs w ON w.job=j.id
            WHERE j.thread_id=? AND j.status='等待 Codex' AND (j.id=? OR w.turn=?)""",(chat,t["client"],t["id"])).fetchone()
        if not queued:continue
        db.execute("UPDATE writing_runs SET turn=? WHERE job=?",(t["id"],queued["id"]))
        answer=next((l["text"] for l in reversed(t["lines"]) if l["role"]=="答复"),"")
        if t["status"]=="completed" and answer:
            note="";status="已完成"
            if queued["kind"]=="按我口吻写稿":
                try:note=lib.save_draft(dict(key=queued["id"],title=queued["title"] or queued["request"][:100],text=answer,
                    category=queued["category"],account=json.loads(queued["settings"]).get("account","默认账号")))["id"]
                except (OSError,ValueError):status="稿件待保存"
            db.execute("UPDATE jobs SET status=?,result=?,note=? WHERE id=?",(status,answer,note,queued["id"]))
        elif t["status"] in ("failed","interrupted"):
            db.execute("UPDATE jobs SET status='中断',result='Codex 已中止本轮，原聊天和已收到的记录仍可查看。' WHERE id=?",(queued["id"],))
    old=db.execute("SELECT history,older FROM writing_native WHERE chat=?",(chat,)).fetchone()
    history={t["id"]:t for t in json.loads(old[0])} if old else {}
    frontier=page.get("nextCursor") or ""
    if old and old[1] is not None and not older and any(t["id"] in history for t in turns):frontier=old[1]
    if older and old and old[1]!=params["cursor"]:frontier=old[1]
    history.update((t["id"],t) for t in turns)
    db.execute("INSERT OR REPLACE INTO writing_native(chat,history,older) VALUES(?,?,?)",(chat,json.dumps(list(history.values()),ensure_ascii=False),frontier))


def conversation(db,job):
    anchor=db.execute("""SELECT w.room,r.chat,r.label,r.cwd FROM writing_runs w JOIN writing_rooms r ON w.room=r.id
        WHERE w.job=?""",(job,)).fetchone()
    if not anchor:raise ValueError("未找到这篇稿的聊天。")
    chat=anchor["chat"]
    records=db.execute("""SELECT j.id,j.created,j.status,j.kind,j.request,j.result,j.note,w.turn,w.settings,w.parent
      FROM writing_runs w JOIN jobs j ON j.id=w.job LEFT JOIN writing_rooms r ON r.id=w.room
      WHERE w.room=? OR (?!='' AND r.chat=?) ORDER BY j.rowid""",(anchor["room"],chat,chat)).fetchall()
    cached=db.execute("SELECT history,older FROM writing_native WHERE chat=?",(chat,)).fetchone()
    native=json.loads(cached[0]) if cached else []
    by_id={t["id"]:t for t in native}
    used=set(); turns=[]; anchor_sources={}
    for r in records:
        if r["id"]==job:
            s=json.loads(r["settings"] or "{}")
            videos=s.get("videoCount")
            if videos is None:videos=sum(1 for i in s.get("assets",[]) if db.execute(
                "SELECT 1 FROM writer_assets WHERE id=? AND json_array_length(frames)>0",(i,)).fetchone())
            anchor_sources=dict(voice=len(s.get("voice",[]))+len(s.get("voiceAssets",[])),
                content=len(s.get("content",[]))+len(s.get("assets",[]))-videos,videos=videos,authors=s.get("authors",[]))
        remote=by_id.get(r["turn"]) or next((t for t in native if t.get("client")==r["id"]),None)
        if not remote and not r["turn"]:
            remote=next((t for t in native if t["id"] not in used and any(l["role"]=="你" and l["text"].strip()==r["request"].strip() for l in t["lines"])),None)
        lines={l["item"]:l for l in (remote or {}).get("lines",[]) if l["role"]!="你"}
        if remote:used.add(remote["id"])
        for e in db.execute("SELECT * FROM writing_events WHERE job=? ORDER BY rowid",(r["id"],)):
            lines[e["item"]]=dict(item=e["item"],role=e["role"],text=e["body"])
        if r["status"] in ("已完成","稿件待保存","报告待入库") and r["result"] and not any(l["text"]==r["result"] for l in lines.values()):
            lines["result"]=dict(item="result",role="答复",text=r["result"])
        elif r["status"] in ("失败","中断","等待 Codex") and r["result"]:
            lines["error"]=dict(item="error",role="任务状态",text=r["result"])
        turns.append(dict(job=r["id"],time=(remote or {}).get("time") or datetime.fromisoformat(r["created"]).timestamp(),parent=r["parent"] or "",turn=r["turn"] or (remote or {}).get("id",""),kind=r["kind"],status=r["status"],
            request=r["request"],lines=list(lines.values()),saved=bool(r["note"])))
    for t in native:
        if t["id"] not in used:
            turns.append(dict(job="",time=t.get("time") or 0,turn=t["id"],kind="Codex 聊天",status={"completed":"已完成","inProgress":"进行中","interrupted":"中断"}.get(t["status"],t["status"]),
                request="\n".join(l["text"] for l in t["lines"] if l["role"]=="你"),
                lines=[l for l in t["lines"] if l["role"]!="你"],saved=False))
    turns.sort(key=lambda t:t["time"])
    return dict(chat=chat,title=anchor["label"] if chat else "",folder=Path(anchor["cwd"]).name,turns=turns,sources=anchor_sources,hasOlder=bool(cached and cached[1]))
