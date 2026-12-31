"""Package an explicitly selected creator handoff folder. Reject external files and tool scratch files."""
from __future__ import annotations
import argparse
from hashlib import sha256
from pathlib import Path
import tempfile
import zipfile
import shutil


def digest(file):
    h = sha256()
    for block in iter(lambda: file.read(1024 * 1024), b""):
        h.update(block)
    return h.digest()


def build(folder, output, media=None):
    base = folder.resolve(strict=True)
    out = output.resolve()
    if not base.is_dir() or out.suffix.lower() != ".zip" or out.exists() or base in out.parents:
        raise ValueError("Choose a new ZIP outside a dedicated handoff folder")
    files = {}
    for f in sorted(base.rglob("*")):
        if f.is_symlink() or (hasattr(f,"is_junction") and f.is_junction()) or base not in f.resolve().parents:
            raise ValueError("External link: "+str(f))
        parts = f.relative_to(base).parts
        if any(s.startswith(".") or "auto-save" in s.casefold() or "自动保存" in s for s in parts):
            raise ValueError("Exclude hidden folders or auto-saves: "+str(f))
        if f.is_dir():
            continue
        if f.suffix.casefold() in {".jsx",".jsxinc",".jsxbin",".js",".bat",".cmd",".vbs",".ps1",".py",".exe",".dll",".aex",".zip",".log",".otf",".ttf",".ttc"}:
            raise ValueError("Check separate redistribution rights or exclude helper file: "+str(f))
        if not f.is_file() or f.stat().st_size==0:
            raise ValueError("Missing or empty file: "+str(f))
        files[f.relative_to(base.parent).as_posix()]=f
    if not any(f.suffix.lower() in (".aep",".aepx") for f in files.values()):
        raise ValueError("No AEP in delivery")
    if len({x.casefold() for x in files})!=len(files):
        raise ValueError("Case-insensitive collision")
    if media:
        for row in media.read_text(encoding="utf-8-sig").splitlines():
            if not row.strip():
                continue
            src=Path(row)
            if not src.is_absolute() or src.resolve(strict=True) not in files.values():
                raise ValueError("An AE media path is outside the handoff: "+row)
    out.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(prefix=".verify-",dir=out.parent) as tmp:
        path=Path(tmp)/"checked.zip"
        with zipfile.ZipFile(path,"x",compression=zipfile.ZIP_DEFLATED,compresslevel=5) as z:
            for name,f in files.items():
                z.write(f,name)
        with zipfile.ZipFile(path,"r") as z:
            if sorted(z.namelist())!=sorted(files):
                raise ValueError("ZIP contents changed")
            for name,f in files.items():
                # Reading every entry verifies its CRC as well.
                with z.open(name) as packed,f.open("rb") as raw:
                    if digest(packed)!=digest(raw):
                        raise ValueError("Content mismatch "+name)
        if out.exists():
            raise FileExistsError(out)
        try:
            out.hardlink_to(path)
        except FileExistsError:
            raise
        except OSError:
            with path.open("rb") as source,out.open("xb") as dest:
                shutil.copyfileobj(source,dest,1024*1024)
            with path.open("rb") as source,out.open("rb") as dest:
                if digest(source)!=digest(dest):
                    raise ValueError("Copy verification failed")
    print(f"Verified {len(files)} files, {out.stat().st_size} bytes. {out}")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--media",type=Path,help="UTF-8 list of absolute AE media paths, one per line")
    a=parser.parse_args()
    build(a.folder,a.output,a.media)
