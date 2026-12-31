"""Thumbnails and observed counts for the public works in a creator's collection."""
import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import hashlib
import json
import logging
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import time

import library as lib
import linkdesk
import tasks

FIELDS = ("点赞", "收藏", "评论")
SOURCE = "抖音公开播放器"
DAY = 86400
RETRY = 3600
BATCH = 8
POOL = ThreadPoolExecutor(max_workers=1)
LOCK = threading.Lock()
RUNNING = set()
BEGIN = "<!-- langye:creator-card -->"
END = "<!-- /langye:creator-card -->"


def setup(db):
    for table, fields in (("creators", {"avatar":"TEXT DEFAULT '{}'", "avatar_due":"INTEGER DEFAULT 0"}),
                          ("creator_works", {"card":"TEXT DEFAULT '{}'", "card_due":"INTEGER DEFAULT 0"})):
        columns = {row[1] for row in db.execute("PRAGMA table_info("+table+")")}
        for name, definition in fields.items():
            if name not in columns:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
    db.execute("CREATE INDEX IF NOT EXISTS creator_cards_due ON creator_works(owner,card_due)")


def picture_path(key):
    if not re.fullmatch(r"(?:cover-\d{16,19}|avatar-[a-f0-9]{20})", key):
        raise ValueError("无效的缩略图编号。")
    return lib.safe_file(lib.BASE / "参考主播" / "缩略图" / (key+".jpg"))


def avatar_key(owner):
    return "avatar-"+lib.revision(owner)[:20]


def local_source(image):
    return image.get("source","") if image and picture_path(image["key"]).is_file() else ""


def store_picture(incoming, previous, key, edge):
    if not incoming or not re.fullmatch(r"[0-9a-f]{24}", str(incoming.get("source",""))):
        return previous
    if not incoming.get("bytes"):
        return previous
    width, height = incoming.get("width"), incoming.get("height")
    if not all(isinstance(n,int) and 0 < n <= edge for n in (width,height)):
        return previous
    raw = base64.b64decode(incoming["bytes"], validate=True)
    if len(raw)>96*1024 or not raw.startswith(b"\xff\xd8") or not raw.endswith(b"\xff\xd9"):
        return previous
    rev = hashlib.sha256(raw).hexdigest()[:16]
    path = picture_path(key)
    if previous.get("rev") != rev or not path.is_file():
        path.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False,suffix=".tmp") as out:
            temp = Path(out.name)
            try:
                out.write(raw)
            except BaseException:
                out.close()
                temp.unlink(missing_ok=True)
                raise
        try:
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)
    return dict(key=key, rev=rev, source=incoming["source"], width=width, height=height)


def reading_time(stamp):
    return datetime.fromtimestamp(stamp).astimezone().isoformat(timespec="seconds")


def annotate(owner, uid):
    with tasks.connection() as db:
        row = db.execute("SELECT note,card FROM creator_works WHERE owner=? AND uid=?", (owner,uid)).fetchone()
    if not row or not row["note"]:
        return
    card = json.loads(row["card"] or "{}")
    if not card:
        return
    path = lib.safe_file(lib.VAULT/row["note"])
    with lib.LOCK:
        content = lib.read(path)
        if not content:
            return
        old_block = ""
        if BEGIN in content and END in content.split(BEGIN,1)[1]:
            old_block = content.split(BEGIN,1)[1].split(END,1)[0]
        source = "https://www.douyin.com/video/"+uid
        lines = [BEGIN, "## 作品数据", "", "[抖音原作]("+source+")", ""]
        if card.get("cover"):
            relative = picture_path(card["cover"]["key"]).relative_to(lib.VAULT).as_posix()
            lines += ["![["+relative+"|240]]", ""]
        metrics = card.get("metrics",{})
        snapshots = {r["at"]:r for r in linkdesk.history(old_block) if r.get("source")==SOURCE}
        lines += ["| 指标 | 数量 | 抖音采集时间 |", "| --- | ---: | --- |"]
        for name in FIELDS:
            sample = metrics.get(name)
            if sample is None:
                lines.append("| "+name+" | — | — |")
                continue
            at = reading_time(sample["at"])
            lines.append(f"| {name} | {sample['value']:,} | {at[:16].replace('T',' ')} |")
            snapshots.setdefault(at, linkdesk.count_row(SOURCE, {}, at))["metrics"][name] = sample["value"]
        lines += ["", SOURCE]
        for at in sorted(snapshots):
            lines.append(linkdesk.MARK+json.dumps(snapshots[at],ensure_ascii=False)+linkdesk.END)
        block = "\n".join([*lines,END])
        if old_block:
            start, rest = content.split(BEGIN,1)
            content_new = start+block+rest.split(END,1)[1]
        else:
            before, marker, after = content.partition("## 原始文案")
            content_new = before.rstrip()+"\n\n"+block+"\n\n"+marker+after if marker else content.rstrip()+"\n\n"+block+"\n"
        if content_new != content:
            lib.atomic(path,content_new)


def store_work(owner, item):
    uid = item["uid"]
    with tasks.connection() as db:
        row = db.execute("SELECT card FROM creator_works WHERE owner=? AND uid=?", (owner,uid)).fetchone()
        if not row:
            return
        card = json.loads(row["card"] or "{}")
        at = item["at"]
        old = card.setdefault("metrics",{})
        for name in FIELDS:
            value = item.get("metrics",{}).get(name)
            if type(value) is int and value >= 0 and at >= old.get(name,{}).get("at",0):
                old[name] = {"value":value,"at":at}
        for field in ("duration","published"):
            if item.get(field,0)>0:
                card[field]=item[field]
        card["cover"] = store_picture(item.get("cover"),card.get("cover",{}),"cover-"+uid,400)
        complete = all(name in item.get("metrics",{}) for name in FIELDS) and bool(item.get("cover") and card["cover"])
        db.execute("UPDATE creator_works SET card=?,card_due=? WHERE owner=? AND uid=?",
                   (json.dumps(card,ensure_ascii=False),int(time.time())+(DAY if complete else RETRY),owner,uid))
    annotate(owner,uid)


def do_batch(owner, rows, avatar, want_avatar):
    works = []
    for row in rows:
        data = json.loads(row["card"] or "{}")
        works.append({"uid":row["uid"],"known":local_source(data.get("cover"))})
    node = shutil.which("node") or str(Path.home()/".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe")
    params = dict(owner=owner,works=works,wantAvatar=want_avatar)
    try:
        result = subprocess.run([node,str(Path(__file__).with_name("creator-cards.cjs"))],
                                input=json.dumps(params).encode(),capture_output=True,timeout=175,
                                creationflags=subprocess.CREATE_NO_WINDOW,check=True)
        batch = json.loads(result.stdout)
    except (OSError,ValueError,subprocess.SubprocessError):
        return
    if batch.get("owner")!=owner:
        return
    ids = {w["uid"] for w in works}
    for item in batch.get("items",[]):
        if not isinstance(item,dict) or item.get("uid") not in ids:
            continue
        try:
            store_work(owner,item)
        except (OSError, ValueError):
            logging.exception("Could not store one work card")
    if want_avatar and batch.get("avatar"):
        updated = store_picture(batch["avatar"],avatar,avatar_key(owner),112)
        if updated:
            with tasks.connection() as db:
                db.execute("UPDATE creators SET avatar=?,avatar_due=? WHERE owner=?",
                           (json.dumps(updated),int(time.time())+DAY,owner))
            if updated!=avatar:
                import creators
                creators.store_index(owner)


def drain(owner):
    try:
        while True:
            now = int(time.time())
            with tasks.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                creator = db.execute("SELECT avatar,avatar_due FROM creators WHERE owner=?", (owner,)).fetchone()
                if not creator:
                    return
                rows = db.execute("SELECT uid,card FROM creator_works WHERE owner=? AND card_due<=? ORDER BY uid DESC LIMIT ?",
                                  (owner,now,BATCH)).fetchall()
                need_avatar = creator["avatar_due"]<=now
                if not rows and not need_avatar:
                    return
                db.executemany("UPDATE creator_works SET card_due=? WHERE owner=? AND uid=?",
                               [(now+RETRY,owner,row["uid"]) for row in rows])
                if need_avatar:
                    db.execute("UPDATE creators SET avatar_due=? WHERE owner=?", (now+RETRY,owner))
                    # A published work can identify the author when only the portrait is due.
                    if not rows:
                        rows = db.execute("SELECT uid,card FROM creator_works WHERE owner=? ORDER BY uid DESC LIMIT 1",(owner,)).fetchall()
            do_batch(owner,rows,json.loads(creator["avatar"] or "{}"),need_avatar)
    except Exception:
        logging.exception("Could not refresh reference creator cards")
    finally:
        with LOCK:
            RUNNING.discard(owner)


def refresh(owner, force=False):
    with LOCK:
        if owner in RUNNING:
            return True
        with tasks.connection() as db:
            row = db.execute("SELECT avatar_due FROM creators WHERE owner=?",(owner,)).fetchone()
            if not row:
                raise ValueError("未找到参考主播。")
            now = int(time.time())
            if force:
                db.execute("UPDATE creators SET avatar_due=0 WHERE owner=?",(owner,))
                db.execute("UPDATE creator_works SET card_due=0 WHERE owner=?",(owner,))
            elif row["avatar_due"]>now and not db.execute(
                    "SELECT 1 FROM creator_works WHERE owner=? AND card_due<=? LIMIT 1",(owner,now)).fetchone():
                return False
        RUNNING.add(owner)
        POOL.submit(drain,owner)
        return True
