"""Creator-approved editorial feedback, stored as editable notes in the writing vault."""
from datetime import date
import hashlib
import re

import library as lib


def note_path(account, category):
    label = re.sub(r'[<>:"/\\|?*#\[\]^\x00-\x1f.]', "_", account)[:50]
    key = hashlib.sha256(account.encode()).hexdigest()[:12]
    folder = lib.BASE / "03-写作参考" / "写稿反馈" / f"账号-{label}-{key}"
    name = "全赛道" if category is None else lib.CATEGORIES[category]
    return lib.safe_file(folder / (name + ".md"))


def current(account, category):
    notes = []
    for track in (None, category):
        path = note_path(account, track)
        body = lib.read(path)
        body = re.sub(r"\A# [^\n]*\n", "", body)
        body = re.sub(r"<!--写稿反馈:[a-f0-9]{32}-->", "", body).strip()
        if body:
            notes.append(dict(scope=track or "账号通用", text=body, note=path.relative_to(lib.VAULT).as_posix()))
    return notes


def remember(account, category, text, receipt, scope="track"):
    if scope not in ("account", "track") or not isinstance(receipt,str) or not re.fullmatch(r"[a-f0-9]{32}", receipt):
        raise ValueError("写稿反馈的范围或编号无效。")
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 4000:
        raise ValueError("请写下要记住的具体意见，最多 4000 字。")
    track = category if scope == "track" else None
    path = note_path(account, track)
    marker = f"<!--写稿反馈:{receipt}-->"
    with lib.LOCK:
        previous = lib.read(path)
        if marker not in previous:
            header = previous.rstrip() or f"# {account} · {track or '全赛道'}写稿反馈"
            cleaned = re.sub(r"<!--写稿反馈:.*?-->", "", text.strip(), flags=re.S)
            lib.atomic(path, f"{header}\n\n{marker}\n## {date.today().isoformat()}\n\n{cleaned}\n")
    return dict(scope=track or "账号通用", note=path.relative_to(lib.VAULT).as_posix())


# A quotation in a draft is not a request to remember its contents.
QUOTED = re.compile(r'“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"\n]*"|`[^`\n]*`')
FUTURE = re.compile(
    r"(?:^|[\n。！？；，,:：;！!？?])\s*(?:我希望|我想让|我要求|麻烦|请)?(?:你)?"
    r"(?P<intent>(?:以后|今后|往后|后续每次)[，,、：:\s]*(?:写|做|改|出|生成|开头|开场|口播|文案|稿子|复盘|所有赛道|各个赛道|每个赛道|都|别|不要|少|多|先|讲|说|每篇|每次)"
    r"|(?:请)?记住(?:这一点|这条(?:意见|偏好|要求)?|这个(?:要求|偏好|写法)|我的写稿偏好)[，,:：])")
ONE_OFF = re.compile(r"[\n。！？；，,;]\s*(?:但|另外|然后)?(?:这篇|本篇|这次先|这次只|这版先|现在先|当前这篇)")
POINTS_BACK = re.compile(r"^(?:(?:以后|今后|往后)(?:写稿|改稿)?(?:都)?(?:照这样|照这个|这样|按这个|按上面|注意这些点|这么)(?:来|写|做|改)?|记住(?:这一点|这条(?:意见|偏好|要求)?|这个写法))[。！，,:：！!\s]*$")


def stated_intent(text, category):
    masked = QUOTED.sub(lambda m: " " * len(m[0]), text)
    if re.search(r"(?:不要|不用|别|无需)(?:长期)?(?:记住|记录|保存|记下来)|(?:只改这篇|仅限本次)[，。！!]?\s*$",masked):
        return None
    # An explicit track name may immediately follow “以后”, including a user-created track.
    candidate = FUTURE.search(masked) or re.search(
        r"(?:^|[\n。！？；，,])\s*(?:我希望|请)?(?:你)?(?P<intent>(?:以后|今后)" + re.escape(category) + r")", masked)
    if not candidate:return None
    start = candidate.start("intent")
    if re.search(r"(?:台词|原句|读作|开头写成|结尾写成|口播写成|原稿写的是|举个例子)[：:]\s*$",masked[:start]):
        return None
    remainder = masked[start:]
    end = ONE_OFF.search(remainder)
    stop = start + end.start() if end else len(text)
    rule = text[start:stop].strip()
    visible = masked[start:stop].strip()
    if not visible or re.search(r"(?:吗|么)[？?。！!]*$|[？?]$", visible):
        return None
    if POINTS_BACK.fullmatch(visible):
        rule = text[:start].strip(" \n，,:：。！!")
        if not rule or not re.search(r"开头|开场|口播|句子|文案|表达|报分|报数|举例|镜头|教学|结尾",masked[:start]):return None
    broad = re.search(r"(?:所有|各个|每个|全部)赛道|跨赛道通用", visible)
    scope = "account" if broad and not re.search(r"不|别|仅限|只在",visible[max(0,broad.start()-8):broad.start()]) else "track"
    return dict(text=rule, scope=scope)
