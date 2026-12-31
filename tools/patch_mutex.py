# -*- coding: utf-8 -*-
"""Give the offline copy its own single-instance mutex/event so it can run while
the original 朗夜帧公开版 is open. The tray lock name lives in StudioWindow.base.dll
as a UTF-16 string; the replacement is the same length, so the metadata #US heap
stays valid."""
import os, shutil, sys

core = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "offline-build", "core")
dll = os.path.join(core, "StudioWindow.base.dll")
bak = os.path.join(core, "_offline_patch_backup", "StudioWindow.base.dll")
os.makedirs(os.path.dirname(bak), exist_ok=True)
if not os.path.exists(bak):
    shutil.copy2(dll, bak)
    print("backup StudioWindow.base.dll")

old = "Local\\LangyeSealedTrial-".encode("utf-16-le")
new = "Local\\LangyeOfflineTrial".encode("utf-16-le")
assert len(old) == len(new), (len(old), len(new))

data = open(dll, "rb").read()
n = data.count(old)
if n == 0:
    if new in data:
        print("already patched")
        sys.exit(0)
    print("ERROR: lock name not found")
    sys.exit(1)
data = data.replace(old, new)
open(dll, "wb").write(data)
print("patched occurrences:", n, "| old:", old.decode("utf-16-le"), "-> new:", new.decode("utf-16-le"))
