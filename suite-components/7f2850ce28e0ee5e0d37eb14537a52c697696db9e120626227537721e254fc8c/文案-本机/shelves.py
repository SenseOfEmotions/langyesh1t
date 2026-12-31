"""Folder membership belongs to the vault. Manuscript paths remain stable references."""
import json
import re
import unicodedata
from uuid import uuid4
from urllib.parse import quote

import library as lib


def read():
    raw = lib.read(lib.BASE / "文案文件夹.json")
    tree = json.loads(raw) if raw else {"folders": [], "files": {}}
    return {**tree, "rev": lib.revision(raw)}

def folder_name(value, folders, parent, current=None):
    if not isinstance(value, str):
        raise ValueError("请输入文件夹名称。")
    name = unicodedata.normalize("NFC", value.strip())
    if not 1 <= len(name) <= 60 or re.search(r"[/\\\x00-\x1f]", name) or name in (".",".."):
        raise ValueError("名称限 1 至 60 个字，不能含斜杠或换行。")
    if any(f is not current and f["parent"] == parent and f["name"].casefold() == name.casefold() for f in folders):
        raise ValueError("这个位置已有同名文件夹。")
    return name


def change(data):
    with lib.LOCK:
        tree = read()
        if tree.pop("rev") != data.get("rev"):
            raise ValueError("目录已在另一处更新，请重新选择。")
        folders, files = tree["folders"], tree["files"]
        by_id = {f["id"]: f for f in folders}
        action = data.get("action")
        target = data.get("parent", "")
        if not isinstance(target, str) or (target and target not in by_id):
            raise ValueError("目标文件夹已不存在。")
        chosen = data.get("id")
        if action == "assign":
            ids = data.get("notes")
            if not isinstance(ids, list) or not ids or not all(isinstance(s, str) for s in ids):
                raise ValueError("请先选择文案。")
            if not set(ids).issubset(n["id"] for n in lib.items()):
                raise ValueError("有文案已移动，请刷新文案库。")
            if "newName" in data:
                name = folder_name(data["newName"], folders, target)
                chosen = uuid4().hex
                folders.append({"id":chosen, "parent":target, "name":name})
                target = chosen
            for ident in ids:
                if target:
                    files[ident] = target
                else:
                    files.pop(ident, None)
        elif action in ("create", "edit", "delete"):
            current = by_id.get(chosen) if action != "create" and isinstance(chosen, str) else None
            if action != "create" and current is None:
                raise ValueError("文件夹已不存在。")
            if action == "delete":
                existing = {n["id"] for n in lib.items()}
                if any(f["parent"] == chosen for f in folders) or any(k in existing and v == chosen for k,v in files.items()):
                    raise ValueError("请先移出文案和子文件夹。")
                folders.remove(current)
                tree["files"] = {k:v for k,v in files.items() if v != chosen}
            else:
                name = folder_name(data.get("name"), folders, target, current)
                if current:
                    ancestor = target
                    while ancestor:
                        if ancestor == chosen:
                            raise ValueError("不能移入自己或自己的子文件夹。")
                        ancestor = by_id[ancestor]["parent"]
                if action == "create":
                    chosen = uuid4().hex
                    folders.append({"id": chosen, "parent": target, "name": name})
                else:
                    current.update(name=name, parent=target)
        else:
            raise ValueError("未知的文件夹操作。")
        lib.atomic(lib.BASE / "文案文件夹.json", json.dumps(tree, ensure_ascii=False, indent=2))
        return {**read(), "changed": chosen}


def index_lines(notes):
    tree = read()
    if not tree["folders"]:
        return []
    by_id = {f["id"]: f for f in tree["folders"]}
    buckets = {}
    for note in notes:
        key = tree["files"].get(note["id"])
        if key in by_id:
            title = re.sub(r"[\[\]\r\n]", " ", note["title"]).strip()
            url = quote((lib.VAULT / note["id"]).relative_to(lib.BASE).as_posix())
            buckets.setdefault(key, []).append(f"- [{title}]({url})")
    paths = []
    for f in by_id.values():
        parts = [f["name"]]
        parent = f["parent"]
        while parent:
            parts.append(by_id[parent]["name"])
            parent = by_id[parent]["parent"]
        paths.append((" / ".join(reversed(parts)), f["id"]))
    lines = ["## 自定义文件夹"]
    for label, ident in sorted(paths):
        lines.append("### " + label)
        lines.extend(buckets.get(ident, []))
    return lines
