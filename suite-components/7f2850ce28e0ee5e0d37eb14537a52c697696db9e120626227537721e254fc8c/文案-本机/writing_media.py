"""Resumable local video intake. Original bytes remain on disk, independently of ASR segments."""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import re
import shutil
import threading
from uuid import uuid4

import tasks

CHUNK = 8 * 1024**2
POOL = ThreadPoolExecutor(max_workers=1)
LOCK = threading.RLock()
MEDIA_DIR = tasks.DATA / "视频原片"
EXTS = {"mp4","m4v","mov","mkv","webm","avi","ts","wav","mp3","m4a","aac","ogg","flac"}
MIB = 1024**2


def setup(db):
    cols = {r[1] for r in db.execute("PRAGMA table_info(writer_assets)")}
    for column in ("account","category","origin","source","author"):
        if column not in cols:
            db.execute(f"ALTER TABLE writer_assets ADD COLUMN {column} TEXT DEFAULT ''")
    db.executescript("""
        CREATE TABLE IF NOT EXISTS writing_uploads(
            id TEXT PRIMARY KEY, name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL,
            fingerprint TEXT NOT NULL, duration REAL NOT NULL, account TEXT, category TEXT,
            status TEXT NOT NULL, detail TEXT DEFAULT '', UNIQUE(fingerprint,account,category)
        );
        UPDATE writing_uploads SET status='待处理' WHERE status='解析中';
    """)


def info(db,ident):
    row=db.execute("SELECT * FROM writing_uploads WHERE id=?",(ident,)).fetchone()
    if not row: raise ValueError("未找到这次上传，请重新选文件。")
    return row


def path_of(row):
    return MEDIA_DIR / (row["id"]+"."+row["ext"])


def voice_file(ident):
    if not re.fullmatch(r"[a-f0-9]{32}",ident):raise ValueError("素材编号无效。")
    return tasks.lib.BASE/"03-写作参考"/"风格档案"/"视频口播"/(ident+".md")


def state(ident):
    with tasks.connection() as db:
        row=info(db,ident)
    path=path_of(row)
    return dict(id=ident,status=row["status"],detail=row["detail"],received=path.stat().st_size if path.is_file() else 0,
                total=row["size"],chunkSize=CHUNK)


def begin(data):
    name=Path(str(data.get("name",""))).name[:180]
    ext=name.rpartition(".")[2].lower()
    size=int(data.get("size",0))
    fingerprint=str(data.get("fingerprint",""))
    duration=float(data.get("duration") or 0)
    if ext not in EXTS or size<1 or size>2**63-1 or not re.fullmatch(r"[0-9a-f]{64}",fingerprint):
        raise ValueError("请选择有效的音频或视频文件。")
    if not math.isfinite(duration) or duration<0: duration=0
    from writing_room import account_name
    account=account_name(data.get("account")) if data.get("role")=="voice" else ""
    category=str(data.get("category",""))
    if category not in tasks.lib.categories(): raise ValueError("赛道已变更，请刷新。")
    MEDIA_DIR.mkdir(parents=True,exist_ok=True)
    with LOCK,tasks.connection() as db:
        row=db.execute("SELECT * FROM writing_uploads WHERE fingerprint=? AND account=? AND category=?",(fingerprint,account,category)).fetchone()
        if row and (row["size"]!=size or row["ext"]!=ext): raise ValueError("文件与之前选择的版本不同。")
        ident=row["id"] if row else uuid4().hex
        remaining=size
        if row and path_of(row).exists():remaining-=path_of(row).stat().st_size
        if shutil.disk_usage(MEDIA_DIR).free<remaining:raise ValueError("本机素材磁盘空间不足，请释放空间后继续。")
        if not row:
            db.execute("""INSERT INTO writing_uploads(id,name,ext,size,fingerprint,duration,account,category,status)
                        VALUES(?,?,?,?,?,?,?,?,'接收中')""",(ident,name,ext,size,fingerprint,duration,account,category))
        elif row["status"]=="已清理" or row["status"]=="已就绪" and not path_of(row).is_file():
            db.execute("UPDATE writing_uploads SET status='接收中',detail='' WHERE id=?",(ident,))
    return state(ident)


def append(ident,offset,length,stream):
    with LOCK,tasks.connection() as db:
        row=info(db,ident)
        target=path_of(row)
        pos=target.stat().st_size if target.exists() else 0
        if row["status"]!="接收中" or pos!=offset: raise ValueError("上传进度已变化，请按最新进度继续。")
        if not 0<length<=CHUNK or length>row["size"]-pos:raise ValueError("分块大小与文件不一致。")
        with target.open("ab") as f:
            left=length
            try:
                while left:
                    data=stream.read(min(left,1024**2))
                    if not data:raise ValueError("上传中断，本块将重新接收。")
                    f.write(data)
                    left-=len(data)
            except BaseException:
                f.truncate(pos)
                raise
    return state(ident)


def finish(ident,inspect):
    with LOCK,tasks.connection() as db:
        row=info(db,ident)
        if row["status"] in ("已就绪","解析中"):return state(ident)
        path=path_of(row)
        if not path.is_file() or path.stat().st_size!=row["size"]: raise ValueError("原片还未接收完整。")
        cached=db.execute("UPDATE writer_assets SET source=? WHERE id=? AND origin='video'",(str(path),ident))
        if cached.rowcount:
            db.execute("UPDATE writing_uploads SET status='已就绪',detail='' WHERE id=?",(ident,))
            db.commit()
            return state(ident)
        db.execute("UPDATE writing_uploads SET status='解析中',detail='' WHERE id=?",(ident,))
    def process():
        try:
            body,pictures=inspect(path,row["duration"])
            if not body and not pictures:raise ValueError("没有读到可用的画面或口播。")
            frames=json.dumps([(t,base64.b64encode(pic).decode()) for t,pic in pictures])
            if row["account"] and body:
                note=voice_file(ident)
                if not note.exists():
                    tasks.lib.atomic(note,"# "+row["name"]+"\n\n"+row["account"]+" · "+row["category"]+"\n\n## 原始文案\n\n"+body+"\n")
            with tasks.connection() as db:
                db.execute("""INSERT OR REPLACE INTO writer_assets(id,name,body,frames,account,category,origin,source)
                            VALUES(?,?,?,?,?,?,'video',?)""",(ident,row["name"],body,frames,row["account"],row["category"],str(path)))
                db.execute("UPDATE writing_uploads SET status='已就绪',detail='' WHERE id=?",(ident,))
        except Exception as exc:
            with tasks.connection() as db:
                db.execute("UPDATE writing_uploads SET status='可重试',detail=? WHERE id=?",(str(exc)[:350],ident))
    POOL.submit(process)
    return state(ident)


def resume_received(inspect):
    with tasks.connection() as db:
        pending=db.execute("SELECT * FROM writing_uploads WHERE status IN ('接收中','待处理')").fetchall()
    for row in pending:
        path=path_of(row)
        if path.is_file() and path.stat().st_size==row["size"]:
            finish(row["id"],inspect)


def assets(db):
    return [dict(r) for r in db.execute("""SELECT id,name,account,category,origin,author,
            CASE WHEN origin='link' THEN source ELSE '' END AS link,
            (origin='video' AND source!='') AS hasOriginal,
            length(body) AS chars,json_array_length(frames) AS frames FROM writer_assets ORDER BY rowid DESC""")]


def release(ident):
    with LOCK,tasks.connection() as db:
        db.execute("BEGIN IMMEDIATE")
        row=info(db,ident)
        if row["status"]=="已清理":return {"released":True}
        if row["status"]!="已就绪":raise ValueError("请等视频处理完成再清理副本。")
        for run in db.execute("SELECT w.settings FROM writing_runs w JOIN jobs j ON j.id=w.job WHERE j.status IN ('排队中','分析中','等待 Codex')"):
            selected=json.loads(run[0])
            if ident in selected.get("assets",[]) or ident in selected.get("voiceAssets",[]):
                raise ValueError("写稿任务正在使用原片，请在成稿后清理。")
        path=path_of(row).resolve()
        if not re.fullmatch(r"[a-f0-9]{32}",ident) or row["ext"] not in EXTS or path.parent!=MEDIA_DIR.resolve():
            raise ValueError("原片副本路径无效。")
        path.unlink(missing_ok=True)
        db.execute("UPDATE writer_assets SET source='' WHERE id=? AND origin='video'",(ident,))
        db.execute("UPDATE writing_uploads SET status='已清理' WHERE id=?",(ident,))
    return {"released":True}


def asset_text(db,ident):
    row=db.execute("SELECT name,body,origin,source FROM writer_assets WHERE id=?",(ident,)).fetchone()
    if not row:raise ValueError("素材已移除。")
    return dict(title=row["name"],text=row["body"],source=row["source"] if row["origin"]=="link" else "")


def add_text(db,data):
    from writing_room import account_name
    cat=data.get("category")
    role=data.get("role")
    name=str(data.get("title","")).strip()[:140]
    body=str(data.get("text","")).strip()
    if role not in ("voice","content") or cat not in tasks.lib.categories() or not name or not 0<len(body)<=220000:
        raise ValueError("请确认标题、正文与赛道。")
    account=account_name(data.get("account")) if role=="voice" else ""
    link=str(data.get("source","")).strip()
    if link:
        import douyin
        vid=douyin.video_id(douyin.link_from_share(link))
        if not vid:raise ValueError("请先读取完整作品链接。")
        link="https://www.douyin.com/video/"+vid
    if role=="voice":
        note=tasks.lib.save_note(dict(title=name,text=body,category=cat,kind="本人作品",account=account,source=link,
                                      author=data.get("author",""),coverage=data.get("coverage") or "手动录入"))
        return {"note":note["id"]}
    # Identical imports can be reused. Edits produce a distinct sample.
    import hashlib
    ident=hashlib.sha256(json.dumps([account,cat,link,body],ensure_ascii=False).encode()).hexdigest()[:32]
    db.execute("""INSERT OR IGNORE INTO writer_assets(id,name,body,frames,account,category,origin,source,author)
                VALUES(?,?,?,'[]',?,?,?,?,?)""",(ident,name,body,account,cat,"link" if link else "text",link,str(data.get("author",""))[:100]))
    return {"id":ident}
