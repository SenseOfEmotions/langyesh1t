import json
import re
import subprocess
import os
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from urllib import request, parse

import douyin as dy
import library as lib
import discovery
import public_text

MARK = "<!-- 朗夜帧指标 "
END = " -->"
WAITING = "待补作品内容"


def history(text):
    rows=[]
    for line in text.splitlines():
        if line.startswith(MARK) and line.endswith(END):
            try:
                row=json.loads(line[len(MARK):-len(END)])
                if isinstance(row.get("metrics"),dict): rows.append(row)
            except (ValueError,AttributeError): pass
    def observed(row):
        try:
            return datetime.fromisoformat(row.get("at","")).timestamp()
        except (OSError, OverflowError, TypeError, ValueError):
            return float("-inf")
    return sorted(rows,key=observed)


def board():
    result=[]
    for item in lib.items():
        if not item.get("linkCard"): continue
        snapshots=history(lib.read(lib.VAULT/item["id"]))
        result.append({**{k:item[k] for k in ("id","title","category","kind","source","coverage")},"snapshots":snapshots})
    return result


def validate(data):
    url=dy.link_from_share(data.get("link",""))
    if data.get("kind") not in ("本人作品","同行参考") or data.get("category") not in lib.CATEGORIES:
        raise ValueError("请选择作品归属和赛道。")
    values=data.get("metrics",{})
    if not isinstance(values,dict) or any(k not in dy.FIELDS or not re.fullmatch(r"\d{1,15}",str(v)) for k,v in values.items()):
        raise ValueError("请输入非负整数，缺失的指标留空。")
    if not dy.video_id(url) and parse.urlsplit(url).hostname!="v.douyin.com":
        raise ValueError("请提供单条作品链接。")
    return url


def public_record(uid):
    """Only inspect openly delivered page data for the exact work."""
    url="https://www.douyin.com/video/"+uid
    try:
        with request.build_opener(dy.OfficialRedirect()).open(url,timeout=10) as res:
            page=res.read(4_000_000).decode("utf-8","replace")
    except (OSError,ValueError): return {}
    scripts=re.findall(r'<script\b[^>]*>(.*?)</script>',page,re.I|re.S)
    for raw in scripts:
        raw=raw.strip()
        if raw.startswith("window._ROUTER_DATA"): raw=raw.partition("=")[2].strip().rstrip(";")
        if raw.startswith("%7B"): raw=parse.unquote(raw)
        if not raw.startswith(("{","[")): continue
        try: tree=json.loads(raw)
        except (ValueError,RecursionError): continue
        for obj in dy.objects(tree):
            fields=dy.normalized(obj)
            if str(fields.get("awemeid") or fields.get("itemid") or "")!=uid: continue
            stats=fields.get("statistics") or {}
            spoken=next((fields[k].strip() for k in ("asrtext","subtitletext","transcript") if isinstance(fields.get(k),str) and fields[k].strip() and fields[k]!=fields.get("desc")),"")
            return dict(title=str(fields.get("desc") or "")[:140],spoken=spoken,metrics=dy.metric_values(dy.normalized(stats)) if isinstance(stats,dict) else {},
                        text=fields.get("highqualitytext") if isinstance(fields.get("highqualitytext"),str) else "")
    return {}


def count_row(origin,values,at=None):
    return dict(at=at or datetime.now().astimezone().isoformat(timespec="seconds"),source=origin,metrics=values)


def append_snapshot(path,card):
    row=count_row(card["platform"]+" · 公开作品",card["metrics"],card["at"])
    with lib.LOCK:
        old=lib.read(path)
        if not old:raise ValueError("原笔记已移动。")
        if row not in history(old):
            counts="　".join(k+" "+str(v) for k,v in row["metrics"].items())
            lib.atomic(path,old+f"\n## 互动数据 · {row['at']}\n\n{row['source']}　{counts}\n"+MARK+json.dumps(row,ensure_ascii=False)+END+"\n")
    return row

def from_player(uid, inspect):
    node=shutil.which("node") or str(Path.home()/".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe")
    with tempfile.TemporaryDirectory(prefix="lyz-player-") as folder:
        source=Path(folder)/"work.mp4"
        result=subprocess.run([node,str(Path(__file__).with_name("player-source.cjs")),uid,str(source)],
                              capture_output=True,timeout=125,creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode or not result.stdout:
            raise ValueError("播放器暂未提供可处理的音视频。")
        info=json.loads(result.stdout)
        text,images=inspect(source,info["duration"])
        return text,images,info


def frame_folder(path):
    return lib.safe_file(lib.BASE/"关键画面"/lib.revision(path.relative_to(lib.VAULT).as_posix())[:20])


def extract_copy(link, *, metadata=None, search=True,peer=False):
    """Return a temporary writing reference without creating a note or analysis job."""
    uid = dy.resolve(dy.link_from_share(link))
    if not uid:
        raise ValueError("短链接暂时无法解析，请换成作品页链接重试。")
    source = "https://www.douyin.com/video/" + uid
    existing = next((n for n in lib.items() if n["source"] == source), None)
    if existing and existing["coverage"] not in (WAITING,"仅抽帧，无可用口播"):
        note = lib.read(lib.VAULT/existing["id"])
        original = re.search(r"^## 原始文案\s*\n(.*?)(?=^## (?:互动数据|画面索引)|^\[\[10-文稿库/07-分析报告/|\Z)",note,re.M|re.S)
        if original and existing["coverage"] in ("手动调整的提取文案","公开口播稿","手动录入","用户补充原文","独立音轨听写，待校对"):
            return dict(source=source,title=existing["title"],text=original[1].strip(),
                          kind=existing["kind"],coverage="库内"+existing["coverage"],author=existing.get("author",""))
        refs = re.findall(r"\[\[(10-文稿库/07-分析报告/[^|\]\n]+)\|查看拆解\]\]",note)
        if refs and ("转写" in existing["coverage"] or "口播" in existing["coverage"]):
            report = lib.read(lib.VAULT/(refs[-1]+".md"))
            polished = re.search(r"^## 口播整理\s*\n(.*?)(?=^## |\Z)",report,re.M|re.S)
            if polished and polished[1].strip():
                text = polished[1].strip().replace("**","").replace(chr(96),"")
                text = re.sub(r"\[[^\]\n]+\]\(https?://[^)]+\)","",text)
                text = re.sub(r"^以下[^\n]*转写[^\n]*\n+", "", text).strip()
                return dict(source=source,title=existing["title"],text=text,kind=existing["kind"],coverage="库内口播整理稿",author=existing.get("author",""))

    cached = dy.CACHE.get(uid,{})
    title = existing["title"] if existing else cached.get("title","")
    kind = "本人作品" if cached.get("origin")=="本人作品" or (existing and existing["kind"]=="本人作品") else "同行参考"
    row = public_text.read(uid, metadata=metadata, search=search,peer=peer)
    coverage = "公开口播稿" if row["evidence"].startswith("https://") else row["evidence"]
    return dict(source=source,title=str(title or row["title"] or "抖音作品 "+uid)[:140],
                text=row["body"],kind=kind,coverage=coverage,author=row.get("author",""),evidence=row["evidence"])



def frames(path):
    return sorted(int(p.stem) for p in frame_folder(path).glob("*.jpg") if p.stem.isdigit())


def store_frames(path, images):
    folder=frame_folder(path)
    for second,picture in images:
        if not isinstance(second,int):
            continue
        folder.mkdir(parents=True,exist_ok=True)
        target=lib.safe_file(folder/f"{second}.jpg")
        if not target.exists():
            with tempfile.NamedTemporaryFile(dir=folder,delete=False) as out:
                out.write(picture)
            Path(out.name).replace(target)


def frame_markdown(path, seconds):
    folder=frame_folder(path).relative_to(lib.VAULT).as_posix()
    return "\n\n".join(f"**{s//60:02}:{s%60:02}**\n\n![[{folder}/{s}.jpg|380]]" for s in seconds)


def save(data,transcribe=None):
    url=validate(data)
    uid=dy.resolve(url)
    canonical="https://www.douyin.com/video/"+uid if uid else url
    if uid and (data["kind"]=="本人作品" or uid not in dy.CACHE):
        try: dy.works("本人作品")
        except ValueError: pass
    if uid and uid not in dy.CACHE:
        try: dy.works("我的收藏")
        except ValueError: pass
    entry,official,reason=dy.material(uid)
    if entry.get("origin")=="本人作品": data={**data,"kind":"本人作品"}
    try: public=public_record(uid) if uid else {}
    except (ValueError,RecursionError,OSError): public={}
    if uid and not entry.get("metrics"):
        row=discovery.card(uid)
        if row:
            public.update(title=row["title"],metrics=row["metrics"])
    body=official or public.get("text") or ""
    coverage="平台作品文本，逐字覆盖范围未核实"
    images=[]
    info={}
    if uid and not data.get("text","").strip():
        try:
            ref=extract_copy(canonical,search=False)
            body,coverage=ref["text"],ref["coverage"]
            public["title"]=public.get("title") or ref["title"]
        except ValueError as exc:
            reason=str(exc)
    if uid and transcribe and data.get("inspectVideo") is True:
        try:
            spoken,images,info=from_player(uid,transcribe)
            if spoken and not body: body,coverage=spoken,"播放器音轨转写，待校对"
        except (ValueError,OSError,RuntimeError,subprocess.TimeoutExpired):
            reason+=" 本次未取得原片画面。"
    if data.get("text","").strip():
        body=data["text"].strip()
        coverage=data.get("coverage","用户补充原文")
    if len(body)>220000: raise ValueError("原文超过 22 万字。")
    if not body: coverage=WAITING
    title=str(data.get("title") or entry.get("title") or public.get("title") or info.get("title") or "抖音作品 "+(uid or url.split("/")[-2]))[:140]
    manual={k:int(v) for k,v in data.get("metrics",{}).items()}
    rows=[]
    if uid and not (set(dy.FIELDS)-{"播放"})<=set(entry.get("metrics",{}))|set(public.get("metrics",{})):
        capture=Path(__file__).with_name("public-page.cjs")
        node=shutil.which("node") or str(Path(os.environ["USERPROFILE"])/".cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe")
        with tempfile.TemporaryDirectory(prefix="langye-public-") as folder:
            try:
                proc=subprocess.run([node,str(capture),uid,folder],capture_output=True,timeout=35,creationflags=subprocess.CREATE_NO_WINDOW)
                visible=json.loads(proc.stdout) if proc.stdout else {}
                picture=Path(folder)/"page.jpg"
                if visible.get("title") and picture.is_file():
                    if not entry.get("title") and not data.get("title"): title=visible["title"][:140]
                    images.append(("该作品公开页截图",picture.read_bytes()))
                    if visible.get("metrics"): rows.append(count_row("抖音公开页可见计数",visible["metrics"]))
            except (ValueError,OSError,subprocess.TimeoutExpired): pass
    if entry.get("metrics"): rows.append(count_row("抖音官方 · "+entry["origin"],entry["metrics"],entry["at"]))
    if public.get("metrics"): rows.append(count_row("抖音公开作品页",public["metrics"]))
    if manual: rows.append(count_row("用户录入",manual))
    with lib.LOCK:
        existing=next((i for i in lib.items() if i["kind"]==data["kind"] and i["category"]==data["category"] and (i["kind"]!="本人作品" or i["account"]==(data.get("account") or "默认账号")) and
                       (i["source"] in (url,canonical) or i.get("share")==url)),None)
        if not existing:
            created=lib.save_note(dict(title=title,account=data.get("account"),author=data.get("author") or entry.get("author",""),text=body or "尚未取得作品原文。",source=canonical,category=data["category"],kind=data["kind"],coverage=coverage,linkCard=True,share=url))
            path=lib.VAULT/created["id"]
        else:
            path=lib.VAULT/existing["id"]
        note=lib.read(path)
        head,sep,tail=note.partition("\n---\n")
        if not sep: raise ValueError("此笔记缺少属性区，请检查原文。")
        def prop(key,value):
            nonlocal head
            line=key+": "+json.dumps(value,ensure_ascii=False)
            pat=r"^"+key+r":.*$"
            head=re.sub(pat,lambda _:line,head,flags=re.M) if re.search(pat,head,re.M) else head+"\n"+line
        prop("抖音档案","是")
        prop("分享链接",url)
        prop("来源",canonical)
        if info:
            prop("视频秒数",round(info["duration"],2))
        store_frames(path,images)
        seconds=frames(path)
        if seconds and "\n## 画面索引\n" not in tail:
            tail+="\n## 画面索引\n\n"+frame_markdown(path,seconds)+"\n"
        prior=lib.metadata(note).get("原稿状态")
        if existing and body and (prior==WAITING or body not in tail):
            placeholder="## 原始文案\n\n尚未取得作品原文。\n"
            if prior==WAITING and placeholder in tail:
                tail=tail.replace(placeholder,"## "+coverage+"\n\n"+body+"\n",1)
                tail=tail.replace("\n采集状态：","\n早前采集记录：")
            else:
                tail+="\n## "+coverage+"\n\n"+body+"\n"
        if not existing or prior==WAITING or (body and existing and prior!="手动调整的提取文案"):
            prop("原稿状态",coverage)
            prop("状态","已提取" if body else "需补素材")
        saved=history(note)
        for row in rows:
            if row in saved: continue
            tail+="\n## 互动数据 · "+row["at"]+"\n\n"+row["source"]+"　"+"　".join(k+" "+str(row["metrics"][k]) for k in dy.FIELDS if k in row["metrics"])+"\n"+MARK+json.dumps(row,ensure_ascii=False)+END+"\n"
            saved.append(row)
        if not saved and "互动数据暂缺" not in tail: tail+="\n互动数据暂缺。\n"
        if saved: tail=tail.replace("\n互动数据暂缺。\n","\n")
        if (not existing or existing["coverage"]==WAITING) and not body and reason and reason not in tail:
            tail+="\n采集状态："+reason+"\n"
        output=head+sep+tail
        if output!=note: lib.atomic(path,output)
        ready=lib.metadata(output).get("原稿状态")!=WAITING
        return path.relative_to(lib.VAULT).as_posix(),ready,reason,images

