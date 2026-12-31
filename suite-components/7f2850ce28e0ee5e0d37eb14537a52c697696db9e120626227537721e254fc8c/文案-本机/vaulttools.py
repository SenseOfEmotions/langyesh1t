"""Local setup, non-destructive note directory and manual backup."""
from datetime import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import quote
import winreg
import zipfile
import secrets
import time

import library as lib
import tasks
import shelves

INDEX=lib.BASE/"朗夜帧作品目录.md"
BEGIN="<!-- 朗夜帧自动目录 -->"
END="<!-- 自动目录结束 -->"


def registered(scheme):
    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT,scheme):
            return True
    except OSError:
        return False


def index():
    with lib.LOCK:
        groups={}
        notes=lib.items()
        for n in notes:
            path=lib.VAULT/n["id"]
            day=lib.metadata(lib.read(path)).get("收藏日期") or str(datetime.fromtimestamp(n["stamp"]).date())
            label=n["title"].split("#")[0].strip().replace("[","（").replace("]","）").replace("\n"," ") or path.stem
            url=quote(path.relative_to(lib.BASE).as_posix())
            groups.setdefault(n["kind"],{}).setdefault(n["category"],[]).append((day,f"- {day} [{label}]({url})"))
        lines=[BEGIN,"# 作品目录"]
        for kind in dict.fromkeys(["本人作品","同行参考","创作草稿",*groups]):
            lines.append("## "+kind)
            for topic,rows in groups.get(kind,{}).items():
                lines.extend(["### "+topic,"\n".join(v for _,v in sorted(rows,reverse=True))])
        lines.extend(shelves.index_lines(notes))
        lines.append("## 分析报告")
        for path in sorted((lib.BASE/"07-分析报告").glob("*.md"),reverse=True):
            lines.append("- ["+path.stem+"]("+quote(path.relative_to(lib.BASE).as_posix())+")")
        value="\n\n".join(lines+[END])
        old=lib.read(INDEX)
        if BEGIN in old and END in old:
            value=old.partition(BEGIN)[0]+value+old.partition(END)[2]
        elif old: value=old.rstrip()+"\n\n"+value
        if value!=old: lib.atomic(INDEX,value)
        return sum(len(v) for group in groups.values() for v in group.values())


def setup():
    lib.active()
    lib.safe_file(lib.VAULT/".obsidian").mkdir(exist_ok=True)
    for file,template in [(lib.PROFILE,""),(lib.STYLE,"# 本人表达风格\n\n优先从已确认的本人作品和修改意见提炼口吻。"),
                          (lib.RULES,"同行作品只作参考，发布数据标记来源、时间和缺项。")]:
        if not file.exists(): lib.atomic(file,template)
    index()


def backup():
    with lib.LOCK:
        restored=0
        for task in tasks.jobs():
            if task["status"]!="报告待入库":continue
            j=tasks.job(task["id"])
            path=lib.BASE/"07-分析报告"/f"{j['created'][:10]} {j['kind']} {j['id'][:8]}.md"
            if not path.exists():lib.atomic(path,j["result"])
            ids=json.loads(j["sources"])
            if len(ids)==1 and j["kind"] in ("爆点分析","留存复盘"):
                work=lib.safe_file(lib.VAULT/ids[0])
                label="查看拆解" if j["kind"]=="爆点分析" else j["kind"]
                ref=f"[[{path.relative_to(lib.VAULT).with_suffix('').as_posix()}|{label}]]"
                if work.exists() and ref not in lib.read(work):lib.atomic(work,lib.read(work)+"\n"+ref+"\n")
            with tasks.connection() as db:
                db.execute("UPDATE jobs SET status='已完成',note=? WHERE id=?",(path.relative_to(lib.VAULT).as_posix(),j["id"]))
            restored+=1
        count=index()
        folder=tasks.DATA/"备份"
        folder.mkdir(exist_ok=True)
        target=folder/(datetime.now().strftime("%Y%m%d-%H%M%S-%f")+".zip")
        temp=target.with_suffix(".tmp")
        try:
            with zipfile.ZipFile(temp,"x",compression=zipfile.ZIP_DEFLATED) as z:
                for p in lib.BASE.rglob("*"):
                    if p.is_file() and p.suffix.lower() in (".md",".jpg",".png",".json",".webp"):
                        z.write(lib.safe_file(p),p.relative_to(lib.VAULT))
            temp.replace(target)
        finally:temp.unlink(missing_ok=True)
        return f"目录已更新，共 {count} 条作品。补写 {restored} 份报告。备份在 {target}"


def known_note_uri(vaults, note):
    matches = []
    for vault_id, entry in vaults.items():
        folder = entry.get("path") if isinstance(entry, dict) else None
        if isinstance(folder, str) and folder:
            root = Path(os.path.normpath(folder))
            if root.is_absolute() and note.is_relative_to(root):
                matches.append((len(root.parts), vault_id, note.relative_to(root)))
    if matches:
        _, vault_id, relative = max(matches, key=lambda match: match[0])
        return "obsidian://open?vault=" + quote(vault_id, safe="") + "&file=" + quote(relative.as_posix(), safe="")


def obsidian_closed():
    # A running Obsidian keeps its own vault list in memory.
    tasklist = Path(os.environ["SystemRoot"]) / "System32" / "tasklist.exe"
    try:
        result = subprocess.run([str(tasklist), "/FI", "IMAGENAME eq Obsidian.exe", "/FO", "CSV", "/NH"],
                                capture_output=True, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0 and b'"obsidian.exe",' not in result.stdout.lower()


def config_bytes(config):
    try:
        return config.read_bytes()
    except FileNotFoundError:
        return None


def obsidian_note_uri(note):
    config = Path(os.environ["APPDATA"]) / "obsidian" / "obsidian.json"
    try:
        original = config_bytes(config)
        settings = {} if original is None else json.loads(original.decode("utf-8-sig"))
        if not isinstance(settings, dict):
            return None
        vaults = settings.setdefault("vaults", {})
        if not isinstance(vaults, dict):
            return None
        uri = known_note_uri(vaults, note)
        if uri:
            return uri

        config.parent.mkdir(parents=True, exist_ok=True)
        # Serialize registration across workbenches. Windows removes this lock on close, even after a crash.
        lock = config.with_name("langye-vault-registration.lock")
        with open(lock, "xb", opener=lambda path, flags: os.open(path, flags | os.O_TEMPORARY)):
            if not obsidian_closed() or config_bytes(config) != original:
                return None
            vault_id = secrets.token_hex(8)
            while vault_id in vaults:
                vault_id = secrets.token_hex(8)
            vaults[vault_id] = {"path": str(lib.VAULT), "ts": int(time.time() * 1000), "open": True}
            with tempfile.NamedTemporaryFile(dir=config.parent, delete=False) as output:
                temp = Path(output.name)
            try:
                temp.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
                if original is None:
                    temp.rename(config)  # On Windows this fails if another process has created the file.
                else:
                    if config.read_bytes() != original:
                        return None
                    backup_file = config.with_name("obsidian.json.langye-backup")
                    try:
                        with backup_file.open("xb") as saved:
                            saved.write(original)
                    except FileExistsError:
                        pass
                    temp.replace(config)
            finally:
                temp.unlink(missing_ok=True)
        return known_note_uri(vaults, note)
    except (OSError, ValueError):
        # Unreadable configuration or a concurrent update belongs to Obsidian's vault manager.
        return None


def open_obsidian(note=None):
    if not registered("obsidian"):
        raise ValueError("请先在「本机工具与备份」点「一键部署 Obsidian」。")
    if note:
        if not isinstance(note, str) or Path(note).anchor:
            raise ValueError("请选择当前文稿库中的笔记。")
        target = lib.safe_file(lib.VAULT / note).resolve()
        if target.suffix.lower() != ".md" or not target.is_file():
            raise ValueError("这篇笔记已移动或还未写入文稿库。")
    else:
        index()
        target = INDEX
    uri = obsidian_note_uri(target)
    if uri:
        os.startfile(uri)
        return {"message": "已请求 Obsidian 打开「" + target.stem + "」。"}
    os.startfile("obsidian://choose-vault")
    return {"message": "文稿库已就绪。请在 Obsidian 选择「打开本地仓库」，选中此文件夹。", "vaultPath": str(lib.VAULT)}


def action(name, note=None):
    if name=="backup": return {"message": backup()}
    if name=="setup":
        setup()
        if not registered("obsidian"):
            if not shutil.which("winget"):
                raise ValueError("库已建好。这台电脑缺少 Windows 安装工具，请点下载 Obsidian。")
            try:
                p=subprocess.run(["winget","install","--id","Obsidian.Obsidian","--exact","--source","winget","--silent"],
                                 timeout=350,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW)
            except (OSError, subprocess.TimeoutExpired):
                raise ValueError("文稿库已建好，自动安装未完成。请点「下载 Obsidian」，装好后再部署。") from None
            if not registered("obsidian"):
                if not p.returncode:
                    raise ValueError("文稿库已建好。请从开始菜单启动一次 Obsidian，再点「一键部署 Obsidian」。")
                raise ValueError("库已建好，自动安装未完成，请点下载 Obsidian。")
        name="obsidian"
    if name=="obsidian":
        return open_obsidian(note)
    if name=="codex":os.startfile("codex://")
    elif name=="folder":os.startfile(lib.VAULT)
    elif name=="archives":
        p=tasks.DATA/"备份"
        if not p.exists():raise ValueError("还没有手动备份。")
        os.startfile(p)
    else:raise ValueError("未知操作。")
    return {"message": "已请求打开"}
