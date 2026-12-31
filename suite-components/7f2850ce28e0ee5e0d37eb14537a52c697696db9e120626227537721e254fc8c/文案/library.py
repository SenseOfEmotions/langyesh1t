from datetime import date
from functools import lru_cache
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import tempfile
import threading
from urllib.parse import urlsplit, urlunsplit
from uuid import uuid4

VAULT = Path(os.environ.get("LANGYE_VAULT", r"H:\Obsidian知识库\幻帧\幻帧文稿库")).resolve()
BASE = VAULT / "10-文稿库"
PROFILE = BASE / "03-写作参考" / "本期创作需求.md"
STYLE = BASE / "03-写作参考" / "我的表达风格.md"
RULES = BASE / "99-配置" / "给AI的处理规则.md"
CATEGORIES = {"剪辑教学": "02-剪辑教学", "AI教学": "04-AI教学", "王者教学": "01-王者教学", "三角洲教学": "05-三角洲教学", "其他": "06-其他教学"}
LOCK = threading.RLock()
CUSTOM_PREFIX = "08-自建-"


def categories():
    with LOCK:
        for folder in sorted(BASE.glob(CUSTOM_PREFIX + "*")):
            if folder.is_dir() and folder.resolve().is_relative_to(VAULT):
                name = folder.name.removeprefix(CUSTOM_PREFIX)
                if name:
                    CATEGORIES.setdefault(name, folder.name)
        return list(CATEGORIES)


def add_category(name):
    name = str(name).strip()
    if not 1 <= len(name) <= 32 or re.search(r'[<>:"/\\|?*#\[\]^\x00-\x1f]', name) or name.endswith("."):
        raise ValueError("请输入 1 至 32 个字的赛道名，避免斜杠、井号等文件名特殊符号。")
    with LOCK:
        for existing in categories():
            if existing.casefold() == name.casefold():
                return existing
        folder = CUSTOM_PREFIX + name
        safe_file(BASE/folder).mkdir(parents=True, exist_ok=True)
        CATEGORIES[name] = folder
        return name


def reclassify(data):
    with LOCK:
        category = data.get("category")
        catalog = items()
        note = next((n for n in catalog if n["id"] == data.get("id")), None)
        if not note or category not in CATEGORIES:
            raise ValueError("找不到作品或赛道，请刷新列表。")
        if note["category"] != data.get("previous"):
            raise ValueError("作品赛道已在别处修改，请刷新后重试。")
        path = VAULT/note["id"]
        content = read(path)
        field = "分类: " + json.dumps(category,ensure_ascii=False)
        head,sep,body = content.partition("\n---\n")
        if not head.startswith("---\n") or not sep:
            raise ValueError("作品缺少有效的属性区，无法修改赛道。")
        if re.search("^分类:",head,re.M):
            head = re.sub("^分类:.*$",lambda _:field,head,flags=re.M)
        else:
            head += "\n" + field
        # Keep the original path and fingerprint stable for reports, frames and repeat imports.
        if note["dedup"] and not note["original_category"]:
            head += "\n入库赛道: " + json.dumps(note["category"],ensure_ascii=False)
        atomic(path,head+sep+body)


def active():
    if not VAULT.is_dir():
        raise ValueError("文稿库路径暂时不可用，请检查磁盘或启动参数。")


def safe_file(path):
    active()
    if not path.resolve().is_relative_to(VAULT):
        raise ValueError("文件超出文稿库范围。")
    return path


def read(path):
    safe_file(path)
    return path.read_text(encoding="utf-8-sig") if path.is_file() else ""


def atomic(path, content):
    safe_file(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8", suffix=".tmp") as f:
        tmp = Path(f.name)
        try:
            f.write(content)
        except BaseException:
            f.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def revision(content):
    return sha256(content.encode()).hexdigest()


def update_profile(body):
    with LOCK:
        if body.get("rev") != revision(read(PROFILE)):
            raise ValueError("创作需求已在别处修改。请复制当前输入，刷新后合并。")
        text = str(body.get("text", ""))
        if len(text) > 30000:
            raise ValueError("创作需求最多 3 万字，请缩短后再保存。")
        atomic(PROFILE, text)


def metadata(text):
    fields = {}
    if text.startswith("---\n"):
        for line in text.split("\n---\n", 1)[0].splitlines()[1:]:
            key, sep, value = line.partition(":")
            if sep:
                try:
                    value = json.loads(value.strip())
                except ValueError:
                    value = value.strip()
                fields[key] = str(value)
    return fields


def note_paths():
    active()
    paths = set()
    if BASE.exists():
        for group in BASE.iterdir():
            if group.is_dir():
                for kind in ("素材", "成稿"):
                    folder = group / kind
                    if folder.is_dir():
                        paths.update(folder.rglob("*.md"))
    return (path for path in paths if path.is_file() and path.resolve().is_relative_to(VAULT))


def manuscript(content):
    _, marker, text = content.partition("## 原始文案")
    if not marker:
        text = content
        if content.startswith("---\n"):
            text = re.sub(r"\A---\n.*?\n---\n(?:\s*\n)*#[^\n]*\n", "", content, count=1, flags=re.S)
    return re.split(r"^## (?:互动数据|画面索引|本次引用)", text, flags=re.M)[0].strip()


@lru_cache(maxsize=128)
def searchable_manuscript(path, modified_ns, size):
    return manuscript(read(path))


def matching_passage(body,phrase):
    found = phrase.search(body)
    if not found:
        return ""
    start = max(0, found.start() - 24)
    end = min(len(body), found.end() + 55)
    passage = re.sub(r"\s+", " ", body[start:end]).strip()
    return ("…" if start else "") + passage + ("…" if end < len(body) else "")


def search_passages(query, assets=()):
    query = query.strip()
    if len(query) > 120:
        raise ValueError("搜索词最多 120 个字。")
    matches = {}
    if not query:
        return matches
    phrase = re.compile(re.escape(query), re.IGNORECASE)
    for path in note_paths():
        try:
            stat = path.stat()
            body = searchable_manuscript(path, stat.st_mtime_ns, stat.st_size)
        except FileNotFoundError:
            continue
        passage = matching_passage(body,phrase)
        if passage:
            matches[path.relative_to(VAULT).as_posix()] = passage
    for ident,body in assets:
        passage = matching_passage(body or "",phrase)
        if passage:
            matches["asset:"+ident] = passage
    return matches


def items():
    result = []
    for path in note_paths():
        text = read(path)
        fields = metadata(text)
        title = re.search(r"^# (.+)$", text, re.M)
        cover = re.search(r"!\[\[10-文稿库/关键画面/([a-f0-9]{20})/(\d+)\.jpg", text)
        result.append(dict(id=path.relative_to(VAULT).as_posix(), title=fields.get("标题") or (title[1] if title else path.stem),
                           cover=f"/api/frame?folder={cover[1]}&s={cover[2]}" if cover else "",
                           account=fields.get("创作账号") or "默认账号", author=fields.get("作者",""), approved=fields.get("口吻样稿")=="已确认", studied="|查看拆解]]" in text, original_category=fields.get("入库赛道",""),
                           kind=fields.get("归属", "待确认"), category=fields.get("分类", path.parent.parent.name),
                           source=fields.get("来源", ""), dedup=fields.get("入库指纹", ""), stamp=path.stat().st_mtime,
                           linkCard=fields.get("抖音档案")=="是", share=fields.get("分享链接",""), coverage=fields.get("原稿状态","")))
    return sorted(result, key=lambda x: x["stamp"], reverse=True)


def assign_account(note_id,account):
    with LOCK:
        item=next((n for n in items() if n["id"]==note_id and n["kind"] in ("本人作品","创作草稿")),None)
        if not item:raise ValueError("请选择本人作品或创作草稿。")
        path=VAULT/item["id"]
        content=read(path)
        header,sep,body=content.partition("\n---\n")
        if not sep:raise ValueError("稿件缺少文档属性。")
        line="创作账号: "+json.dumps(account,ensure_ascii=False)
        header=re.sub("^创作账号:.*$",lambda _:line,header,flags=re.M) if re.search("^创作账号:",header,re.M) else header+"\n"+line
        atomic(path,header+sep+body)
        return {"id":note_id,"account":account}


def save_draft(data):
    title=str(data.get("title","")).strip()
    body=str(data.get("text","")).strip()
    category=data.get("category")
    key=str(data.get("key") or uuid4().hex)
    if not re.fullmatch(r"[a-f0-9]{32}",key) or category not in CATEGORIES or not 0<len(title)<=140 or not 0<len(body)<=220000:
        raise ValueError("请选择赛道并填写有效的稿件标题和正文。")
    path=BASE/CATEGORIES[category]/"成稿"/("工作台草稿-"+key+".md")
    fields={"标题":title,"归属":"创作草稿","分类":category,"状态":"草稿","原稿状态":"创作中"}
    if data.get("account"):fields["创作账号"]=str(data["account"])[:80]
    if data.get("approved") is True: fields["口吻样稿"]="已确认"
    header="\n".join(k+": "+json.dumps(v,ensure_ascii=False) for k,v in fields.items())
    content=f"---\n{header}\n---\n\n# {title}\n\n{body}\n"
    with LOCK:
        old=read(path)
        if old!=content and (revision(old) if old else "")!=data.get("rev",""):
            raise ValueError("这篇稿子已在别处修改，请先保留当前输入并核对库里的版本。")
        if old!=content: atomic(path,content)
    return {"key":key,"rev":revision(content),"id":path.relative_to(VAULT).as_posix()}


def save_note(data, *, creator_folder=None):
    title = str(data.get("title", "")).strip()
    body = str(data.get("text", "")).strip()
    category, kind = data.get("category"), data.get("kind")
    if not title or len(title) > 140 or not body or len(body) > 220000:
        raise ValueError("请填写标题（最多 140 字）和文案（最多 22 万字）。")
    if category not in CATEGORIES or kind not in ("本人作品", "同行参考"):
        raise ValueError("请选择作品归属和赛道。")
    source = str(data.get("source", "")).strip()[:3000]
    url = re.search(r"https?://[^\s]+", source)
    key = ""
    if url:
        parts = urlsplit(url[0].rstrip("。，）"))
        key = urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, parts.query, ""))
        video = re.search(r"(?:douyin\.com/video/(\d+)|bilibili\.com/video/(BV\w+))", key, re.I)
        if video:
            key = next(v for v in video.groups() if v)
    account=str(data.get("account") or "默认账号")[:80]
    fingerprint = revision("\n".join([kind, category, key or body]))
    with LOCK:
        for item in items():
            if item["category"] != category or kind=="本人作品" and item["account"]!=account: continue
            original = item["original_category"]
            expected = revision("\n".join([kind,original,key or body])) if original else fingerprint
            if item["dedup"] == expected:
                return dict(id=item["id"], duplicate=True)
        fields = {"标题":title, "类型":"教学素材", "分类":category, "归属":kind, "来源":source, "收藏日期":date.today().isoformat(),
                  "作者":str(data.get("author", ""))[:160], "状态":"已提取", "原稿状态":data.get("coverage","手动录入"), "入库指纹":fingerprint}
        if kind=="本人作品": fields["创作账号"]=account
        if data.get("evidence"):
            fields["文稿出处"]=str(data["evidence"])[:3000]
        if data.get("linkCard"):
            fields.update({"抖音档案":"是","分享链接":data.get("share",source)})
            if fields["原稿状态"]=="待补作品内容": fields["状态"]="需补素材"
        header = "\n".join(k + ": " + json.dumps(v, ensure_ascii=False) for k,v in fields.items())
        slug = re.sub(r'[<>:"/\\|?*#\[\]^\x00-\x1f]', " ", title.split(" #")[0])[:48].strip(". ") or "文案"
        folder = BASE / CATEGORIES[category] / "素材" / kind
        if creator_folder:
            folder = BASE / "参考主播" / "素材" / creator_folder
        path = folder / str(date.today()) / f"{date.today()} {slug} {uuid4().hex[:8]}.md"
        atomic(path, f"---\n{header}\n---\n\n# {title.replace(chr(10),' ')}\n\n## 原始文案\n\n{body}\n")
        return dict(id=path.relative_to(VAULT).as_posix(), duplicate=False)

