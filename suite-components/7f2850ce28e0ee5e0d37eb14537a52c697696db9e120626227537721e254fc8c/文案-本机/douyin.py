"""Read-only Douyin integration. Authentication is owned by the official CLI."""
from datetime import datetime
from pathlib import Path
from urllib import request, parse
import json
import os
import re
import secrets
import subprocess
import threading

CLI = Path(os.environ["LOCALAPPDATA"]) / "douyin-open-cli/bin/douyin-open-cli.exe"
AUTH_LOCK = threading.Lock()
QR = {}
CACHE = {}
FIELDS = {"点赞":("diggcount","likecount","digg","likes"),"收藏":("collectcount","favoritecount","favoritescount","collect"),
          "评论":("commentcount","comments"),"分享":("sharecount","shares"),"播放":("playcount","viewcount","views")}
HOSTS = {"www.douyin.com","douyin.com","v.douyin.com","www.iesdouyin.com","iesdouyin.com","m.douyin.com"}
ID = re.compile(r"[1-9]\d{8,18}")


def call(*args):
    if not CLI.is_file():
        raise ValueError("尚未安装抖音官方 CLI。")
    try:
        cmd = subprocess.run([str(CLI),*args],capture_output=True,timeout=48,creationflags=subprocess.CREATE_NO_WINDOW)
        response = json.loads(cmd.stdout.decode("utf-8-sig"))
    except (OSError,ValueError,subprocess.TimeoutExpired) as exc:
        raise ValueError("抖音客户端未及时返回有效结果，请稍后重试。") from exc
    if not response.get("ok"):
        error = response.get("error") or {}
        code = str(error.get("code","未知"))
        if args[:2] == ("video", "text") and "自己的视频" in str(error.get("message", "")):
            raise ValueError("抖音官方文本接口提示只能查询本人视频。")
        if code in ("AUTH_REQUIRED","AUTH_SCOPE_MISSING"):
            raise ValueError("这项查询需要在「我的档案」扫码授权。")
        raise ValueError("抖音接口当前未能获取该数据（"+re.sub(r"[^A-Z0-9_]","",code)[:60]+"）。")
    return response.get("data") or {}


def auth(action):
    with AUTH_LOCK:
        if action=="status":
            if not CLI.is_file(): return {"status":"未安装"}
            result=call("auth","status")
            # Status is local. A read can renew an expired session in the official client.
            if not QR and result.get("credential_status") == "expired":
                try:
                    call("video", "list", "--count", "1")
                except ValueError:
                    return {"status":"授权过期，自动续期未成功"}
                result=call("auth","status")
            if result.get("logged_in") and not result.get("reauthorization_required"):
                QR.clear()
                return {"status":"已授权"}
            if QR:
                return {"status":"等待扫码","qr":"/api/dy/qr?key="+QR["key"],"retry":QR.get("retry",4)}
            return {"status":"待授权"}
        if action not in ("begin","complete"):
            raise ValueError("未知授权操作。")
        try:
            result=call("auth","login","--"+action)
        except ValueError:
            if action=="complete":
                local=call("auth","status")
                if local.get("logged_in") and not local.get("reauthorization_required"):
                    QR.clear()
                    return {"status":"已授权"}
                QR.clear()
                return {"status":"需要重新扫码"}
            raise
        if result.get("status")=="success":
            QR.clear()
            CACHE.clear()
            return {"status":"已授权"}
        if result.get("status")!="pending":
            QR.clear()
            return {"status":"需要重新扫码"}
        if result.get("qr_image_path"):
            path=Path(result["qr_image_path"])
            if path.suffix.lower()==".png" and path.is_file() and path.stat().st_size<2000000:
                QR.clear()
                QR.update(key=secrets.token_urlsafe(24),image=path.read_bytes(),retry=result.get("retry_after_seconds",4))
        return {"status":"等待扫码","qr":"/api/dy/qr?key="+QR["key"] if QR else None,"expires":result.get("expires_at",""),"retry":result.get("retry_after_seconds",4)}


def link_from_share(text):
    match=re.search(r'https?://[a-zA-Z0-9./?=&_%#+~-]+',str(text)[:5000])
    if not match:
        raise ValueError("请粘贴抖音作品链接或完整分享文字。")
    url=match[0].rstrip(".")
    validate(url)
    return url


def validate(url):
    u=parse.urlsplit(url)
    if u.hostname not in HOSTS or u.scheme not in ("http","https") or u.username or u.password or u.port not in (None,80,443):
        raise ValueError("请使用抖音官方分享链接。")


def video_id(url):
    u=parse.urlsplit(url)
    value=re.search(r"/(?:video|note)/([0-9]+)(?:/|$)",u.path)
    item=value[1] if value else (parse.parse_qs(u.query).get("modal_id") or [""])[0]
    return item if ID.fullmatch(item) else ""


class OfficialRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate(newurl)
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def resolve(url):
    uid=video_id(url)
    if uid: return uid
    if parse.urlsplit(url).hostname!="v.douyin.com":
        raise ValueError("请提供单条作品的分享链接。")
    try:
        with request.build_opener(OfficialRedirect()).open(url,timeout=12) as res:
            return video_id(res.geturl())
    except (OSError,ValueError):
        return ""


def normalized(data):
    return {str(k).replace("_","").lower():v for k,v in data.items()}


def objects(data):
    if isinstance(data,dict):
        yield data
        for value in data.values():
            yield from objects(value)
    elif isinstance(data,list):
        for value in data:
            yield from objects(value)


def metric_values(data):
    values={}
    for key,fields in FIELDS.items():
        for field in fields:
            value=data.get(field,data.get(field+"i64"))
            if type(value) is int and value>=0 or isinstance(value,str) and re.fullmatch(r"\d{1,18}",value):
                values[key]=int(value)
                break
    return values


def works(kind):
    return work_page(kind)["items"]


def work_page(kind, cursor=None):
    if kind not in ("本人作品","我的收藏"):
        raise ValueError("未知作品来源。")
    if cursor is not None and not re.fullmatch(r"[1-9][0-9]{0,17}", str(cursor)):
        raise ValueError("分页位置无效，请刷新作品列表。")
    command = ("video","list") if kind=="本人作品" else ("user","favorites")
    paging = ["--max-time", str(cursor)] if cursor else []
    data = call(*command, "--count", "30", *paging)
    found={}
    at=datetime.now().astimezone().isoformat(timespec="seconds")
    for obj in objects(data):
        fields=normalized(obj)
        base=fields.get("baseinfo")
        if isinstance(base,dict):
            fields={**fields,**normalized(base)}
        uid=str(fields.get("awemeid") or fields.get("itemid") or fields.get("videoid") or (fields.get("id") if base else "") or "")
        if not ID.fullmatch(uid): continue
        title=fields.get("desc") or fields.get("title") or fields.get("itemtitle") or ""
        stats=fields.get("statistics") or fields.get("stats") or fields.get("statisticsinfo") or {}
        metrics=metric_values({**fields,**(normalized(stats) if isinstance(stats,dict) else {})})
        raw=fields.get("highqualitytext","")
        entry=found.setdefault(uid,{"id":uid,"title":"","metrics":{},"text":"","at":at,"origin":kind})
        if isinstance(title,str) and title: entry["title"]=title[:140]
        if isinstance(raw,str) and raw: entry["text"]=raw[:220000]
        entry["metrics"].update(metrics)
    for uid,entry in found.items():
        if kind == "我的收藏" and CACHE.get(uid, {}).get("origin") == "本人作品":
            entry["origin"] = "本人作品"
        CACHE[uid] = entry
    page = data.get("data", data)
    next_time = int(page.get("Cursor") or 0)
    more = page.get("HasMore") and next_time > 0 and (not cursor or next_time < int(cursor))
    return {
        "items": [{k:v for k,v in e.items() if k!="text"} for e in found.values()],
        "cursor": str(next_time) if more else None,
    }


def material(uid):
    entry=CACHE.get(uid,{})
    content=entry.get("text","")
    reason=""
    if uid and not content:
        try:
            result=call("video","text","--video-id",uid)
            content=next((v for o in objects(result) for k,v in normalized(o).items() if k=="highqualitytext" and isinstance(v,str) and v.strip()),"")
            if not content: reason="平台没有返回作品文本。"
        except ValueError as exc:
            reason=str(exc)
    return entry,content,reason or ("" if uid else "短链暂未解析出作品 ID。")

