import argparse
import base64
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import threading
from urllib.parse import parse_qs, urlsplit

import library as lib
import tasks
import douyin
import linkdesk
import vaulttools
import shelves
import discovery
import creators
import creator_cards
import writing_room
import suite_points
import writing_log
import writer_styles
import writing_feedback
import writing_media
import math
from local_speech import LocalSpeech

ROOT = Path(__file__).resolve().parent
STUDIO = Path(os.environ.get("LANGYE_STUDIO", r"C:\Users\A\Documents\ChatGPT\平台搭建skill制作完善\studio"))
TOKEN = secrets.token_urlsafe(32)
MEDIA_LOCK = threading.Lock()
EXT = {"wav","mp3","m4a","aac","ogg","flac","mp4","mov","m4v","webm","mkv","ts","avi"}
NODE = shutil.which("node") or str(Path.home()/".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe")
SPEECH = LocalSpeech(STUDIO, NODE, ROOT / "asr-vulkan")


def transcribe(source,start=None,end=None):
    from creator_audio import simplified
    segments = SPEECH.transcribe(source, start, end)
    def mark(sec):
        return f"{int(sec)//60:02}:{int(sec)%60:02}.{int(sec*1000)%1000:03}"
    return "\n".join(f"[{mark(row['start'])}–{mark(row['end'])}] {simplified(row['text'])}" for row in segments)


def inspect_media(source, duration=0):
    return read_media(source,duration,with_frames=True)


def read_media(source,duration=0,*,with_frames):
    images=[]
    text=""
    failure=None
    # Probe the source on disk. Browser metadata can be unavailable for AVI, MKV and streamed recordings.
    try:
        probe=subprocess.run([NODE,str(ROOT/"media-info.cjs"),str(STUDIO),str(source)],capture_output=True,timeout=240,creationflags=subprocess.CREATE_NO_WINDOW)
        meta=json.loads(probe.stdout)
    except (OSError,ValueError,subprocess.TimeoutExpired):meta={}
    duration=float(meta.get("duration") or duration or 0)
    has_audio=meta.get("audio",True) or not (meta.get("video") or duration)
    try:
        if not has_audio:pass
        elif duration>0:
            parts=[]
            for start in range(0,math.ceil(duration),900):
                try:part=transcribe(source,start,min(start+900,duration))
                except ValueError as exc:
                    if "接近静音" in str(exc) or "未识别到可用" in str(exc):continue
                    raise
                def shift(match):
                    sec=start+60*int(match[1])+int(match[2])
                    return f"{sec//60:02}:{sec%60:02}."
                parts.append(tasks.re.sub(r"(?<=[\[–])(\d+):(\d+)\.",shift,part))
            text="\n".join(parts)
        else:
            text=transcribe(source)
    except ValueError as exc: failure=exc
    chapters=[str(60*int(m)+int(s)+2) for m,s in tasks.re.findall(
        r"\[(\d+):(\d+)[^\]\n]*\][^\n]*第[一二三四五六七八九十]个",text)][:6]
    if with_frames and source.suffix.lower()[1:] in ("mp4","mov","m4v","webm","mkv","ts","avi"):
        with tempfile.TemporaryDirectory(prefix="lyz-frames-") as tmp:
            try:
                subprocess.run([NODE,str(ROOT/"sample-frames.cjs"),str(STUDIO),str(source),tmp,str(duration),*chapters],capture_output=True,timeout=160,creationflags=subprocess.CREATE_NO_WINDOW)
            except subprocess.TimeoutExpired:
                pass
            for image in sorted(Path(tmp).glob("*.jpg"),key=lambda p:int(p.stem)):
                if image.stat().st_size <= 900000:
                    images.append((int(image.stem),image.read_bytes()))
    if failure and not images: raise failure
    if not text and not images:raise ValueError("本次未读到可用口播或画面。")
    return text,images


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self,status,value,ctype="application/json; charset=utf-8",cache="no-store"):
        raw = value if isinstance(value,bytes) else json.dumps(value,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",ctype)
        self.send_header("Content-Length",str(len(raw)))
        self.send_header("Cache-Control",cache)
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; media-src 'self' blob:; frame-src https://open.douyin.com/player/video https://player.bilibili.com/player.html; object-src 'none'; frame-ancestors 'self' "+("http://127.0.0.1:"+os.environ["LY_SUITE_PARENT_PORT"] if os.environ.get("LY_SUITE_PARENT_PORT","").isdigit() else "")+"; base-uri 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(raw)

    def valid(self, write=False):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host") != host:
            raise PermissionError("请从本机启动入口访问。")
        if write and (self.headers.get("Origin") not in (None, "http://"+host) or self.headers.get("X-Desk-Token") != TOKEN):
            raise PermissionError("页面连接已过期，请刷新。")

    def do_GET(self):
        try:
            self.valid()
            url = urlsplit(self.path)
            query = parse_qs(url.query)
            if url.path in ("/","/suite-glass.css","/suite-child.js","/ui.css","/ui.js","/dy.js","/writer.js","/composer.css","/workspace.css","/workspace.js","/writing_refs.js","/writing_thread.js","/study.js","/study.css","/discover.js","/discover.css","/creators.js","/shelves.js"):
                file = ROOT / (url.path[1:] or "index.html")
                return self.send(200,file.read_bytes(),{".html":"text/html",".css":"text/css",".js":"text/javascript"}[file.suffix]+"; charset=utf-8")
            if url.path == "/api/state":
                vaulttools.index()
                profile = lib.read(lib.PROFILE)
                notes = [{k:v for k,v in item.items() if k!="dedup"} for item in lib.items()]
                return self.send(200,dict(app="langye-copydesk-v1",token=TOKEN,vault=str(lib.VAULT),notes=notes,jobs=tasks.jobs(),categories=lib.categories(),
                    shelves=shelves.read(),profile=profile,revision=lib.revision(profile),schedule=tasks.schedule(),platformPoints=True,
                    apps={name:vaulttools.registered(name) for name in ("obsidian",)},obsidianVaultPicker=True,creatorWorkflowRevision=3,independentDraftScope=True,media=SPEECH.ready(),speechDevice=SPEECH.status()))
            if url.path == "/api/agent-notes":
                phrase=query.get("q",[""])[0].strip().lower()
                if not 2<=len(phrase)<=60:raise ValueError("请输入具体关键词。")
                hits=lib.search_passages(phrase)
                rows=[]
                for entry in lib.items():
                    ident=entry["id"]
                    if ident not in hits and phrase not in entry["title"].lower():continue
                    rows.append(dict(id=ident,title=entry["title"],kind=entry["kind"],
                                     category=entry["category"],excerpt=hits.get(ident,"")))
                    if len(rows)>=8:break
                return self.send(200,dict(items=rows))
            if url.path == "/api/library/search":
                phrase=query.get("q",[""])[0]
                if query.get("assets")==["1"]:
                    with tasks.connection() as db:
                        return self.send(200,lib.search_passages(phrase,db.execute("SELECT id,body FROM writer_assets")))
                return self.send(200,lib.search_passages(phrase))
            if url.path == "/api/writing/room":
                with tasks.connection() as db: return self.send(200,writing_room.route_state(db))
            if url.path=="/api/writing/conversation":
                with tasks.connection() as db:return self.send(200,writing_log.conversation(db,query.get("job",[""])[0]))
            if url.path == "/api/speech-device":
                return self.send(200,SPEECH.status())
            if url.path == "/api/writing/directory":
                return self.send(200,writing_room.directory())
            if url.path == "/api/writing/assets":
                with tasks.connection() as db: return self.send(200,writing_media.assets(db))
            if url.path=="/api/writing/upload":
                return self.send(200,writing_media.state(query.get("id",[""])[0]))
            if url.path=="/api/writing/styles":
                cat=query.get("category",[""])[0]
                if cat not in lib.categories(): raise ValueError("请选择创作赛道。")
                account=writing_room.account_name(query.get("account",[""])[0])
                with tasks.connection() as db:return self.send(200,writer_styles.menu(db,account,cat))
            if url.path=="/api/writing/ref":
                ident=query.get("id",[""])[0]
                if ident.startswith("asset:"):
                    with tasks.connection() as db:return self.send(200,writing_media.asset_text(db,ident[6:]))
                item=next((n for n in lib.items() if n["id"]==ident),None)
                if not item:raise ValueError("未找到作品。")
                return self.send(200,dict(title=item["title"],source=item["source"],text=writing_room.manuscript(lib.read(lib.VAULT/ident))))
            if url.path == "/api/writing/sources":
                cat=query.get("category",[""])[0]
                content,voice=writing_room.materials(lib.items(),cat,query.get("brief",[""])[0],query.get("id",[]),account=writing_room.account_name(query.get("account",[""])[0]))
                return self.send(200,dict(content=content,voice=voice))
            if url.path == "/api/writing/draft":
                j=tasks.job(query.get("job",[""])[0])
                if j["kind"]!="按我口吻写稿" or not j["note"].endswith("/工作台草稿-"+j["id"]+".md"): raise ValueError("这条记录没有关联稿纸。")
                note=lib.read(lib.VAULT/j["note"])
                if not note:raise ValueError("稿件已移动，请在文案库核对。")
                meta=lib.metadata(note)
                text=note.split("---\n",2)[-1].lstrip().partition("\n")[2].strip()
                with tasks.connection() as db:
                    row=db.execute("SELECT settings FROM writing_runs WHERE job=?",(j["id"],)).fetchone()
                return self.send(200,dict(settings=json.loads(row[0]) if row else {},account=meta.get("创作账号","默认账号"),text=text,title=meta["标题"],key=j["id"],rev=lib.revision(note),category=j["category"],approved=meta.get("口吻样稿")=="已确认"))
            if url.path == "/api/creators":
                owner=query.get("owner",[""])[0]
                if query.get("work"):
                    with tasks.connection() as db:
                        row=db.execute("SELECT body FROM creator_works WHERE owner=? AND uid=? AND note!=''",
                                       (owner,query["work"][0])).fetchone()
                    if not row: raise ValueError("这条作品尚未取得稿件。")
                    return self.send(200,{"text":row["body"]})
                if not owner: return self.send(200,creators.profiles())
                profile=creators.profile(owner)
                updating=creator_cards.refresh(owner) if profile["works"] or profile["status"]!=creators.ACTIVE else False
                return self.send(200,dict(profile,cardsUpdating=updating))
            if url.path == "/api/creator-image":
                key=query.get("key",[""])[0]
                photo=creator_cards.picture_path(key)
                if not photo.is_file(): return self.send(404,{"error":"缩略图暂未取得。"})
                return self.send(200,photo.read_bytes(),"image/jpeg","private, max-age=86400" if query.get("v") else "no-cache")
            if url.path == "/api/jobs":
                return self.send(200,tasks.jobs())
            if url.path == "/api/dy/board":
                return self.send(200,linkdesk.board())
            if url.path == "/api/dy/qr":
                if not douyin.QR.get("key") or query.get("key") != [douyin.QR["key"]]:
                    raise ValueError("二维码已更新，请重新打开授权。")
                return self.send(200,douyin.QR["image"],"image/png")
            if url.path == "/api/job":
                return self.send(200,tasks.job(query.get("id",[""])[0]))
            if url.path == "/api/frame":
                folder=query.get("folder",[""])[0]
                second=query.get("s",[""])[0]
                if not tasks.re.fullmatch(r"[0-9a-f]{20}",folder) or not tasks.re.fullmatch(r"[0-9]{1,5}",second):
                    raise ValueError("画面编号无效。")
                path=lib.safe_file(lib.BASE/"关键画面"/folder/(second+".jpg"))
                return self.send(200,path.read_bytes(),"image/jpeg")
            if url.path == "/api/note":
                note_id = query.get("id",[""])[0]
                if note_id not in {item["id"] for item in lib.items()}:
                    raise ValueError("未找到文案，可能已被移动。")
                path=lib.VAULT/note_id
                body=lib.read(path)
                reports=tasks.re.findall(r"\[\[(10-文稿库/07-分析报告/[^|\]\n]+)\|查看拆解\]\]",body)
                report=lib.read(lib.VAULT/(reports[-1]+".md")) if reports else ""
                reviews=tasks.re.findall(r"\[\[(10-文稿库/07-分析报告/[^|\]\n]+)\|留存复盘\]\]",body)
                retention=lib.read(lib.VAULT/(reviews[-1]+".md")) if reviews else ""
                return self.send(200,dict(text=body,report=report,retention=retention,frames=linkdesk.frames(path),
                    folder=linkdesk.frame_folder(path).name,metrics=linkdesk.history(body)))
            self.send(404,{"error":"页面不存在。"})
        except Exception as exc:
            self.problem(exc)

    def do_POST(self):
        try:
            self.valid(True)
            suite_points.bind(self.headers.get("X-Ly-Offer"))
            url = urlsplit(self.path)
            length = int(self.headers.get("Content-Length","0"))
            if url.path == "/api/media":
                return self.media(parse_qs(url.query),length)
            if url.path=="/api/writing/upload/chunk":
                q=parse_qs(url.query)
                receipt=writing_media.append(q["id"][0],int(q["offset"][0]),length,self.rfile)
                if receipt["received"]==receipt["total"]:receipt=writing_media.finish(receipt["id"],inspect_media)
                return self.send(200,receipt)
            if not 0 < length <= (15_000_000 if url.path=="/api/retention" else 2_000_000):
                raise ValueError("请求大小无效。")
            data = json.loads(self.rfile.read(length))
            if url.path == "/api/notes": result = lib.save_note(data)
            elif url.path=="/api/writing/message":
                submitted=tasks.follow_writing(data)
                with tasks.connection() as db:
                    settings=json.loads(db.execute("SELECT settings FROM writing_runs WHERE job=?",(submitted,)).fetchone()[0])
                result={"id":submitted,"remembered":settings.get("rememberedFeedback")}
            elif url.path=="/api/writing/feedback":
                result=tasks.save_writing_feedback(data)
            elif url.path=="/api/writing/retry":
                result={"id":tasks.retry_writing(data.get("job",""))}
            elif url.path=="/api/writing/sync":
                with tasks.connection() as db:
                    writing_log.sync(db,data.get("job",""),data.get("older") is True)
                    result=writing_log.conversation(db,data.get("job",""))
            elif url.path == "/api/shelves":
                result=shelves.change(data)
                vaulttools.index()
            elif url.path == "/api/creators":
                op=data.get("action")
                if op=="add": result=creators.add(data)
                elif op=="summary": result=creators.summarize(data["owner"])
                elif op=="refresh-cards": result={"updating":creator_cards.refresh(data["owner"],force=True)}
                elif op=="follow": result=creators.follow(data["owner"],data.get("enabled") is True,data.get("audio") is True)
                else:
                    links=data.get("links",[])
                    if not isinstance(links,list) or any(not isinstance(x,str) for x in links):
                        raise ValueError("请输入作品链接。")
                    result=creators.start(data["owner"],op,links,data.get("ids",[]),data.get("audio") is True)
            elif url.path == "/api/local":
                result=vaulttools.action(data.get("action"),data.get("note"))
            elif url.path == "/api/download":
                bv=tasks.re.fullmatch(r"https://www\.bilibili\.com/video/(BV[A-Za-z0-9]{10})/?",str(data.get("link","")))
                uid=bv[1] if bv else douyin.resolve(douyin.link_from_share(data.get("link","")))
                if not uid:raise ValueError("没有找到单条作品。")
                folder=Path.home()/"Downloads"/"朗夜帧"
                folder.mkdir(parents=True,exist_ok=True)
                filename=tasks.re.sub(r'[^\w -]',"",str(data.get("title","")))[:42].strip()
                dest=folder/(filename+"-"+uid+"-"+secrets.token_hex(3)+".mp4")
                def copy_video(source,duration):
                    shutil.move(str(source),dest)
                    return str(dest),[]
                if bv: discovery.save_bili_video(uid,dest)
                else: linkdesk.from_player(uid,copy_video)
                result={"path":str(dest)}
            elif url.path == "/api/downloads":
                os.startfile(Path.home()/"Downloads"/"朗夜帧")
                result={}
            elif url.path == "/api/retention":
                images=[]
                if not 1<=len(data["shots"])<=6: raise ValueError("每次可读 1 到 6 张截图。")
                for shot in data["shots"]:
                    raw=base64.b64decode(shot,validate=True)
                    if not raw.startswith(b"\xff\xd8\xff"):raise ValueError("截图格式错误。")
                    images.append(("本人提供的创作者中心截图",raw))
                task=dict(kind="留存复盘",category=data["category"],sources=[data["id"]],
                          request="核对这条作品的后台数据与原片，指出可修改的时间区间和建议。")
                result={"id":tasks.submit(task,images=images)}
            elif url.path == "/api/ranked/import":
                job=tasks.job(data["job"])
                cards=json.loads(job["ranking"])["items"]
                row=next(r for r in cards if r["id"]==data["work"])
                if row["platform"]=="抖音":
                    info=dict(link=row["source"],title=row["title"],kind="同行参考",category=job["category"])
                    result={"id":tasks.import_link(info,None)}
                else:
                    note=lib.save_note(dict(title=row["title"][:140],source=row["source"],author=row["author"],
                        text=row.get("description") or row["title"],kind="同行参考",category=job["category"],coverage="B站公开简介"))
                    linkdesk.append_snapshot(lib.VAULT/note["id"],row)
                    result={"id":tasks.submit(dict(kind="爆点分析",category=job["category"],sources=[note["id"]],
                        request="从 B 站作品公开简介和互动数据分析选题。缺少口播和画面，不得假造原文或时间。"))}
            elif url.path == "/api/metrics":
                n=next(n for n in lib.items() if n["id"]==data["id"])
                match=discovery.LINK.search(n["source"])
                row=discovery.card(match[1] or match[2]) if match else None
                if not row:raise ValueError("平台本次未返回可核实的数据。")
                result=linkdesk.append_snapshot(lib.VAULT/n["id"],row)
            elif url.path == "/api/categories":
                name = lib.add_category(data.get("name",""))
                result = dict(name=name,categories=lib.categories())
            elif url.path == "/api/classify":
                lib.reclassify(data)
                result = {"ok":True}
            elif url.path == "/api/dy/extract":
                result = linkdesk.extract_copy(data.get("link",""))
            elif url.path == "/api/writing/account":
                result=lib.assign_account(data.get("id"),writing_room.account_name(data.get("account")))
            elif url.path=="/api/writing/upload/begin":
                result=writing_media.begin(data)
            elif url.path=="/api/writing/upload/finish":
                result=writing_media.finish(data["id"],inspect_media)
            elif url.path=="/api/writing/upload/release":
                result=writing_media.release(data["id"])
            elif url.path=="/api/writing/link":
                try:
                    ref=linkdesk.extract_copy(data["link"],search=False,peer=True)
                    if "覆盖范围未核实" in ref["coverage"]:raise ValueError("口播覆盖范围未核实")
                except ValueError:
                    import creator_audio
                    uid=douyin.resolve(douyin.link_from_share(data["link"]))
                    if not uid:raise
                    ref=creator_audio.script(uid,transcribe)
                    info=creators.public_text.browser("work",uid)
                    ref["title"]=info.get("title") or "抖音作品 "+uid
                    ref["author"]=info.get("author") or ""
                with tasks.connection() as db:result=writing_media.add_text(db,{**data,**ref})
            elif url.path=="/api/writing/text":
                with tasks.connection() as db:result=writing_media.add_text(db,data)
            elif url.path=="/api/writing/preview":
                cat=data["category"];account=writing_room.account_name(data.get("account"))
                if cat not in lib.categories():raise ValueError("请选择赛道。")
                with tasks.connection() as db:
                    p,rows,recipe,voice,content,hot=writer_styles.choose(db,lib.items(),cat,account,data.get("brief",""),data.get("selection") or {},data.get("assets") or [])
                    card=writer_styles.refresh(db,p,rows)
                    card["examples"]=card["examples"][:5]
                    result=dict(card=card,recipe=recipe,voice=voice,content=content,hot=hot,custom=recipe!=card["recipe"],
                                editorFeedback=writing_feedback.current(account,cat))
            elif url.path=="/api/writing/style/save":
                with tasks.connection() as db:result=writer_styles.save(db,data)
            elif url.path=="/api/writing/style/learn":
                with tasks.connection() as db:result=writer_styles.learn(db,writing_room.account_name(data.get("account")),data["id"])
            elif url.path == "/api/writing/room":
                with tasks.connection() as db:result=writing_room.choose_route(db,data)
            elif url.path == "/api/draft":
                result=lib.save_draft(data)
                if data.get("approved") is True and data.get("confirmStyle"):
                    with tasks.connection() as db:
                        original=db.execute("SELECT j.result,w.settings FROM jobs j JOIN writing_runs w ON w.job=j.id WHERE j.id=? AND j.kind='按我口吻写稿'",(result["key"],)).fetchone()
                        saved=json.loads(original["settings"]) if original else {}
                        card=writer_styles.approve(db,writing_room.account_name(data.get("account")),saved.get("styleId") or data["confirmStyle"],result["id"],original["result"] if original else "",data["text"])
                        result.update(style=card["id"],version=card["version"])
                        # Saving a draft or confirming a sample is local. Learning is explicit.
                        result["learning"]="已保存样稿"
            elif url.path == "/api/job/open":
                raise ValueError("请在文案库查看创作记录。")
            elif url.path == "/api/dy/auth": result = douyin.auth(data.get("action"))
            elif url.path == "/api/dy/works": result = douyin.works(data.get("kind"))
            elif url.path == "/api/dy/page": result = douyin.work_page(data.get("kind"), data.get("cursor"))
            elif url.path == "/api/dy/resolve":
                result = {"id":douyin.resolve(douyin.link_from_share(data.get("link","")))}
            elif url.path == "/api/dy/import": result = {"id":tasks.import_link(data,inspect_media if data.get("inspectVideo") is True else None)}
            elif url.path == "/api/tasks": result = {"id":tasks.submit(data)}
            elif url.path == "/api/profile":
                lib.update_profile(data)
                result = {"ok":True}
            elif url.path == "/api/schedule": result = tasks.schedule(data)
            else: return self.send(404,{"error":"未知操作。"})
            self.send(200,result)
        except Exception as exc:
            self.problem(exc)

    def media(self, query, length):
        ext = query.get("ext",[""])[0].lower()
        if not SPEECH.ready() or ext not in EXT or length<=0:
            raise ValueError("请选择本机转写组件支持的音视频文件。")
        if not MEDIA_LOCK.acquire(False):
            raise ValueError("其他音视频正在转写，请稍后重试。")
        try:
            with tempfile.TemporaryDirectory(prefix="lyz-media-") as folder:
                source = Path(folder)/("source."+ext)
                if shutil.disk_usage(folder).free<length:raise ValueError("临时目录空间不足。")
                with source.open("wb") as f:
                    remaining = length
                    while remaining:
                        chunk = self.rfile.read(min(remaining,1024*1024))
                        if not chunk: raise ValueError("文件上传中断。")
                        f.write(chunk)
                        remaining -= len(chunk)
                if query.get("writer")==["1"]:
                    duration=float(query.get("duration",["0"])[0])
                    if not 0<=duration<=86400:raise ValueError("视频时长无效。")
                    body,pictures=inspect_media(source,duration)
                    if not body and not pictures:raise ValueError("没有读到视频画面或口播。")
                    ident=secrets.token_hex(16)
                    name=query.get("title",["视频参考"])[0][:180]
                    frames=json.dumps([(s,base64.b64encode(buf).decode()) for s,buf in pictures])
                    with tasks.connection() as db:db.execute("INSERT INTO writer_assets(id,name,body,frames) VALUES(?,?,?,?)",(ident,name,body,frames))
                    return self.send(200,dict(id=ident,name=name,chars=len(body),frames=len(pictures)))
                analyze=bool(query.get("link")) or query.get("analyze")==["1"]
                body,images=read_media(source,with_frames=analyze)
                info=dict(text=body or "未取得可用口播；此次分析使用实际抽帧。",coverage="本机自动转写，待校对" if body else "仅抽帧，无可用口播",**{k:query.get(k,[""])[0] for k in ("title","kind","category","source","author","account")})
                if query.get("link"):
                    info.update(link=query["link"][0],metrics=json.loads(query.get("metrics",["{}"])[0]))
                    result={"id":tasks.import_link(info,None,images)}
                else:
                    result=lib.save_note(info)
                    if analyze:
                        result["task"]=tasks.submit(dict(kind="爆点分析",category=info["category"],sources=[result["id"]]),images=images)
                self.send(200,result)
        finally:
            MEDIA_LOCK.release()

    def problem(self,exc):
        try:
            status = 403 if isinstance(exc,PermissionError) else 400 if isinstance(exc,(ValueError,KeyError)) else 500
            self.send(status,{"error":str(exc)[:500]})
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=18764)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1",args.port),Handler)
    lib.categories()
    tasks.setup()
    creators.setup(transcribe)
    if os.environ.get("LY_DESK_ALREADY_OPEN")!="1":writing_media.resume_received(inspect_media)
    threading.Thread(target=tasks.timer,daemon=True).start()
    server.serve_forever()

