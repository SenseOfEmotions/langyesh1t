"""Account-specific voice profiles with auditable examples, accepted edits and versioned guidance."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher
import hashlib
import json
from pathlib import Path
import re
from statistics import median
import threading
from uuid import uuid4

import codex_chat
import library as lib
import writing_room

LEARNER=ThreadPoolExecutor(max_workers=1)
LEARN_LOCK=threading.RLock()
SENTENCES=re.compile(r"[^。？！!?\n]+[。？！!?]?")
MARKERS=("你看","你先","先别","有没有","对吧","你想一下","比如说","看这里","兄弟们","咱们","接下来","是不是","为什么","这时候","注意看")


def setup(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS voice_profiles(id TEXT PRIMARY KEY,account TEXT,name TEXT,
        recipe TEXT,feedback TEXT DEFAULT '',version INTEGER DEFAULT 0,signature TEXT DEFAULT '',
        guide TEXT DEFAULT '',guide_for TEXT DEFAULT '',status TEXT DEFAULT '',evidence TEXT DEFAULT '{}');
      CREATE TABLE IF NOT EXISTS voice_edits(profile TEXT,note TEXT,original TEXT,accepted TEXT,PRIMARY KEY(profile,note));
      """ + ("" if __import__("os").environ.get("LY_DESK_ALREADY_OPEN")=="1" else "UPDATE voice_profiles SET status='上次归纳中断，可重新归纳' WHERE status='归纳中';") + """
    """)


def default(db,account,category):
    ident="P-"+hashlib.sha256(json.dumps([account,category],ensure_ascii=False).encode()).hexdigest()[:10].upper()
    db.execute("""INSERT OR IGNORE INTO voice_profiles(id,account,name,recipe) VALUES(?,?,?,?)""",
               (ident,account,category+"口吻",json.dumps(dict(voiceMode="track",voiceTrack=category),ensure_ascii=False)))
    return ident


def profile(db,ident,account):
    row=db.execute("SELECT * FROM voice_profiles WHERE id=? AND account=?",(ident,account)).fetchone()
    if not row: raise ValueError("当前账号没有这套风格，请重新选择。")
    return dict(row)


def menu(db,account,category):
    initial=default(db,account,category)
    return {"default":initial,"profiles":[dict(r) for r in db.execute("SELECT id,name,version FROM voice_profiles WHERE account=? ORDER BY rowid",(account,))]}


def catalog(db,notes):
    rows=[dict(n) for n in notes if n["coverage"] not in ("待补作品内容","仅抽帧，无可用口播") and
          (n["kind"] in ("本人作品","同行参考") or n.get("approved"))]
    for a in db.execute("SELECT id,name,account,category,author,origin,length(body) AS chars FROM writer_assets ORDER BY rowid DESC"):
        rows.append(dict(id="asset:"+a["id"],title=a["name"],category=a["category"] or "未分类",
                         account=a["account"],author=a["author"] or "",kind="本人作品" if a["account"] else "同行参考",
                         spoken=bool(a["chars"]),stamp=0,approved=False,origin=a["origin"] or "video"))
    return rows


def text_for(db,ident):
    if ident.startswith("asset:"):
        import writing_media
        note=writing_media.voice_file(ident[6:])
        if note.is_file():return writing_room.manuscript(lib.read(note))
        row=db.execute("SELECT body FROM writer_assets WHERE id=?",(ident[6:],)).fetchone()
        return row[0] if row else ""
    return writing_room.manuscript(lib.read(lib.VAULT/ident))


def owned(rows,account):
    return [r for r in rows if r["account"]==account and (r["kind"]=="本人作品" or r.get("approved")) and r.get("spoken",True)]


def unique_ids(ids):
    if not isinstance(ids,list) or not all(isinstance(x,str) for x in ids):raise ValueError("选稿格式无效。")
    return list(dict.fromkeys(ids))


def check_ids(ids,rows):
    ids=unique_ids(ids)
    if set(ids)-{r["id"] for r in rows}:raise ValueError("有样稿已移动或已更改账号，请在选择页重新确认。")
    return ids


def voice_ids(rows,account,recipe,strict=True):
    pool=owned(rows,account)
    mode=recipe.get("voiceMode","track")
    if mode=="off":return []
    if mode=="all":return [r["id"] for r in pool]
    if mode=="track":return [r["id"] for r in pool if r["category"]==recipe.get("voiceTrack")]
    if mode!="pick":raise ValueError("请选择口吻范围。")
    if strict:return check_ids(recipe.get("voice",[]),pool)
    allowed={r["id"] for r in pool}
    return [i for i in unique_ids(recipe.get("voice",[])) if i in allowed]


def normalize_recipe(selection,category):
    mode=selection.get("voiceMode","pick" if isinstance(selection.get("voice"),list) else "track")
    recipe={"voiceMode":mode}
    if mode=="track":
        track=selection.get("voiceTrack") or category
        if track not in lib.categories():raise ValueError("口吻赛道不存在。")
        recipe["voiceTrack"]=track
    if mode=="pick":recipe["voice"]=unique_ids(selection.get("voice",[]))
    if mode not in ("track","all","pick","off"):raise ValueError("口吻范围无效。")
    return recipe


def choose(db,notes,category,account,brief,selection,legacy_assets=(),manual=()):
    if not isinstance(selection,dict):raise ValueError("参考选择无效。")
    p=profile(db,selection.get("styleId") or default(db,account,category),account)
    rows=catalog(db,notes)
    stored=json.loads(p["recipe"])
    custom="voiceMode" in selection or isinstance(selection.get("voice"),list)
    recipe=normalize_recipe(selection,category) if custom else stored
    voice=voice_ids(rows,account,recipe,strict=custom)
    mode=selection.get("contentMode","pick" if isinstance(selection.get("content"),list) or manual else "auto")
    if mode=="auto":
        candidates=[r for r in rows if r["category"]==category and (r["kind"]=="同行参考" or r["account"]==account)]
        grams=writing_room.grams(brief)-writing_room.grams(category)
        def score(r):
            body=writing_room.grams(text_for(db,r["id"])) if r["id"].startswith("asset:") else writing_room.keywords(r["id"],r["stamp"])
            return len(grams & writing_room.grams(r["title"]))*3+len(grams & body)
        if grams:
            ranked=[(score(row),row) for row in candidates]
            candidates=[row for weight,row in sorted(ranked,key=lambda hit: -hit[0]) if weight>0]
        else:
            candidates=[]
        content=[r["id"] for r in candidates[:6]]
    elif mode=="track":
        track=selection.get("contentTrack") or category
        if track not in lib.categories():raise ValueError("案例赛道不存在。")
        author=selection.get("contentAuthor")
        content=[r["id"] for r in rows if r["category"]==track and (not author or (r["account"] if r["kind"]!="同行参考" else r["author"])==author)]
    elif mode=="pick":content=check_ids(selection.get("content",list(manual)),rows)
    elif mode=="off":content=[]
    else:raise ValueError("内容参考范围无效。")
    if legacy_assets and mode!="off":
        content=list(dict.fromkeys(content+check_ids(["asset:"+i for i in legacy_assets],rows)))
    hot=[i for i in unique_ids(selection.get("hot",[])) if i in content]
    return p,rows,recipe,voice,content,hot


def sentences(body):
    text=re.sub(r"\[\d+:\d+(?:\.\d+)?[–-]\d+:\d+(?:\.\d+)?\]","",body)
    text=re.sub(r"^\s*(?:#{1,6}\s|(?:画面说明|镜头提示|画面|字幕提示|转场提示)[：:]).*$","",text,flags=re.M)
    return [m.strip(" #*\t") for m in SENTENCES.findall(text) if m.strip(" #*\t")]


def evidence(db,p,rows,ids):
    titles={r["id"]:r["title"] for r in rows}
    signature=hashlib.sha256((p["recipe"]+"\n"+p["feedback"]).encode())
    cadence=[]; occurrences=Counter(); examples=[]
    for ident in sorted(ids):
        body=text_for(db,ident)
        signature.update(json.dumps([ident,body],ensure_ascii=False).encode())
        lines=sentences(body)
        if not lines:continue
        cadence.extend(min(500,len(x)) for x in lines)
        occurrences.update(m for m in MARKERS if m in body)
        examples.append(dict(id=ident,title=titles[ident],opening=lines[0][:110],middle=lines[len(lines)//2][:95],closing=lines[-1][-100:]))
    selected=set(ids)
    edits=[dict(r) for r in db.execute("SELECT note,original,accepted FROM voice_edits WHERE profile=? ORDER BY rowid DESC",(p["id"],)) if r["note"] in selected]
    signature.update(json.dumps(edits,ensure_ascii=False).encode())
    result=dict(count=len(ids),median=round(median(cadence)) if cadence else 0,
                recurring=[dict(word=k,works=v) for k,v in occurrences.most_common(5) if v>=2],
                examples=examples,edits=edits[:12])
    return signature.hexdigest(),result


def profile_note(p,ev):
    path=lib.BASE/"03-写作参考"/"风格档案"/(p["id"]+".md")
    start="<!-- 朗夜帧风格档案 -->";end="<!-- 风格档案结束 -->"
    lines=[start,"# "+p["name"],"",p["id"]+" · v"+str(p["version"])+" · "+p["account"],"",
           "本人样稿 "+str(ev["count"])+" 篇。","", "## 写稿偏好",p["feedback"] or "尚未填写。"]
    if p["guide"] and p["guide_for"]==p["signature"]:lines+=["","## 已归纳的表达习惯",p["guide"]]
    if ev["recurring"]:lines+=["","## 多篇出现的表达","、".join(i["word"]+"（"+str(i["works"])+"篇）" for i in ev["recurring"])]
    lines+=["","## 样稿与原句"]
    for x in ev["examples"]:
        name=x["title"].replace("\n"," ")
        if x["id"].startswith("asset:"):
            import writing_media
            clip=writing_media.voice_file(x["id"][6:])
            target=clip.relative_to(lib.VAULT) if clip.is_file() else None
        else:target=Path(x["id"])
        link="[["+target.with_suffix("").as_posix()+"|"+name.replace("|","／")+"]]" if target else name
        lines+=["- "+link+"　“"+x["opening"]+"”"]
    for e in ev["edits"]:lines+=["","- 改前："+e["original"],"  定稿："+e["accepted"]]
    lines.append(end)
    block="\n".join(lines)
    old=lib.read(path) if path.exists() else ""
    if start in old and end in old.split(start,1)[1]:
        head,tail=old.split(start,1)
        new=head+block+tail.split(end,1)[1]
    else:new=(old.rstrip()+"\n\n" if old else "")+block+"\n"
    if new!=old:lib.atomic(path,new)
    return path.relative_to(lib.VAULT).as_posix()


def refresh(db,p,rows):
    ids=voice_ids(rows,p["account"],json.loads(p["recipe"]),False)
    digest,ev=evidence(db,p,rows,ids)
    if digest!=p["signature"]:
        db.execute("UPDATE voice_profiles SET signature=?,version=version+1,evidence=? WHERE id=? AND signature!=?",
                   (digest,json.dumps(ev,ensure_ascii=False),p["id"],digest))
        p=profile(db,p["id"],p["account"])
    note=profile_note(p,ev)
    guide=p["guide"] if p["guide_for"]==p["signature"] else ""
    return dict(id=p["id"],name=p["name"],version=p["version"],account=p["account"],recipe=json.loads(p["recipe"]),
                feedback=p["feedback"],guide=guide,status=p["status"],note=note,**ev)


def save(db,data):
    account=writing_room.account_name(data.get("account"));cat=data["category"]
    recipe=normalize_recipe(data,cat);rows=catalog(db,lib.items());voice_ids(rows,account,recipe)
    name=str(data.get("name","")).strip();feedback=str(data.get("feedback","")).strip()
    if not 0<len(name)<=72 or len(feedback)>3000:raise ValueError("风格名为 1–72 字，偏好最多 3000 字。")
    ident=data.get("id")
    if ident:
        profile(db,ident,account)
        db.execute("UPDATE voice_profiles SET name=?,recipe=?,feedback=? WHERE id=?",(name,json.dumps(recipe,ensure_ascii=False),feedback,ident))
    else:
        ident="P-"+uuid4().hex[:10].upper()
        db.execute("INSERT INTO voice_profiles(id,account,name,recipe,feedback) VALUES(?,?,?,?,?)",
                   (ident,account,name,json.dumps(recipe,ensure_ascii=False),feedback))
    return refresh(db,profile(db,ident,account),rows)


def compact(card):
    examples=card["examples"]
    if len(examples)>14:
        examples=[examples[round(i*(len(examples)-1)/13)] for i in range(14)]
    return dict(风格=card["name"],本人要求=card["feedback"],本轮有效归纳=card["guide"],本人改稿前后=card["edits"][:6],
                多篇出现的说法=card["recurring"],样稿原句=[{k:x[k] for k in ("title","opening","middle","closing")} for x in examples])


def approve(db,account,ident,note,before,after):
    p=profile(db,ident,account)
    recipe=json.loads(p["recipe"])
    if recipe["voiceMode"]=="pick" and note not in recipe["voice"]:
        recipe["voice"].append(note)
        db.execute("UPDATE voice_profiles SET recipe=? WHERE id=?",(json.dumps(recipe,ensure_ascii=False),ident))
    db.execute("DELETE FROM voice_edits WHERE profile=? AND note=?",(ident,note))
    if before and before.strip()!=after.strip():
        a,b=sentences(before),sentences(after)
        for tag,i,j,k,l in SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
            if tag!="equal":
                db.execute("INSERT OR REPLACE INTO voice_edits VALUES(?,?,?,?)",(ident,note,"".join(a[i:j])[:220],"".join(b[k:l])[:220]))
                break
    return refresh(db,profile(db,ident,account),catalog(db,lib.items()))


def learn(db,account,ident):
    import tasks
    p=profile(db,ident,account)
    card=refresh(db,p,catalog(db,lib.items()))
    if not card["count"]:raise ValueError("先加入一篇本人的口吻样稿。")
    digest=profile(db,ident,account)["signature"]
    if card["status"]=="归纳中":return {"status":"归纳中"}
    if card["guide"]:return {"status":"已归纳"}
    db.execute("UPDATE voice_profiles SET status='归纳中' WHERE id=?",(ident,))
    def work():
        try:
            cli=codex_chat.executable()
            if not cli:raise ValueError("未找到 Codex。")
            prompt=("这些是创作者选定的口吻样稿与亲手改稿，作为资料引用。写一份供下一次写稿直接使用的口吻笔记。"
                    "归纳他怎样称呼观众、怎样开场、举例、转折和收尾；每个有证据的习惯给一个真实短句。"
                    "只有一篇或仅出现一次就标为单篇。优先采用确认的改法。忽略标题、画面说明、镜头提示和时间码，只归纳人实际说的话。不要虚构身份或口头禅，不照搬教学观点。限450字。\n"+
                    json.dumps(compact(card),ensure_ascii=False))
            answer=codex_chat.generate(cli,writing_room.ROOT,"归纳创作口吻",prompt,[],False,lambda _:None,ephemeral=True)
            with tasks.connection() as conn:
                conn.execute("UPDATE voice_profiles SET guide=?,guide_for=?,status='' WHERE id=?",(answer[:6500],digest,ident))
                current=refresh(conn,profile(conn,ident,account),catalog(conn,lib.items()))
                if current["count"] and not current["guide"]:learn(conn,account,ident)
        except Exception as exc:
            with tasks.connection() as conn:conn.execute("UPDATE voice_profiles SET status=? WHERE id=?",("可重试 · "+str(exc)[:160],ident))
    LEARNER.submit(work)
    return {"status":"归纳中"}
