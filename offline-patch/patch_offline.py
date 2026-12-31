# -*- coding: utf-8 -*-
"""Patch the decrypted inner app copy so it starts offline without the
email/device online session and treats VIP as enabled locally."""
import hashlib, io, os, re, shutil, sys

core = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "core")
prog = os.path.join(core, "程序")
bak = os.path.join(core, "_offline_patch_backup")
os.makedirs(bak, exist_ok=True)

def backup(name):
    src = os.path.join(prog, name)
    dst = os.path.join(bak, name)
    if not os.path.exists(dst):
        shutil.copy2(src, dst)
        print("backup", name)


def write(name, text):
    with io.open(os.path.join(prog, name), "w", encoding="utf-8", newline="") as f:
        f.write(text)


# 1) desktop-gate.mjs -> offline stub with the same five exports
backup("desktop-gate.mjs")
stub = """"use strict";
// --- offline patch: local approval shim (no e-mail OTP, no /desktop/challenge) ---
// The real module performs the launcher-side ticket/memberPass handshake with
// https://langyezhen.cn:8443/studio-public/desktop/{challenge,session} and gates every
// local HTTP route through betaAccess()/desktopGate().  In the offline copy those
// checks are replaced by local stubs.
export async function betaAccess() { return true; }
export async function desktopGate() { return false; }
export async function studyEdit() { return undefined; }
export async function handleBeatRequest(req, res) {
  try {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, offline: true }));
  } catch (e) {}
}
export async function publicMail() {
  throw new Error("离线版未启用邮箱登录。");
}
"""
write("desktop-gate.mjs", stub)
print("patched desktop-gate.mjs")

# 2) student-policy.mjs -> enforceStudioVIP = false (all VIP gates become development/allow)
backup("student-policy.mjs")
sp = os.path.join(prog, "student-policy.mjs")
txt = io.open(sp, "r", encoding="utf-8").read()
pat = re.compile(r"export const enforceStudioVIP=[^;]*;")
m = pat.search(txt)
if not m:
    print("ERROR: enforceStudioVIP assignment not found"); sys.exit(1)
txt2 = pat.sub("export const enforceStudioVIP=false;", txt, count=1)
# 2b) wrap studentWallet(): always return the local display wallet
#     (linked:true, integer points, permanent VIP) regardless of the cached account.
marker = "// --- offline patch: local display wallet"
if "export function studentWallet(" in txt2:
    txt2 = txt2.replace("export function studentWallet(", "function __origStudentWallet__(", 1)
if marker in txt2:
    txt2 = txt2[:txt2.index(marker)]
txt2 += """
// --- offline patch: local display wallet (never contacts the platform) ---
const __LY_OFFLINE_WALLET__ = Object.freeze({
  version: 3, linked: true, demo: false, issue: "",
  address: "https://langyezhen.cn:8443",
  id: "00000000-0000-0000-0000-000000000000",
  name: "离线用户", mail: { owner: 1, masked: "离线用户" },
  available: 999999, held: 0, pendingPoints: 0, spendable: 999999, unsettled: 0,
  pointUnits: 1, unitsPerPoint: 1,
  membership: { active: true, permanent: true, tier: 1, monthly: false, unitsPerPoint: 1 },
  vip: { kind: "permanent" },
  routes: [], entries: [],
  cardAccount: "00000000-0000-0000-0000-000000000000"
});
export function studentWallet(w) {
  return { ...__LY_OFFLINE_WALLET__ };
}
"""
write("student-policy.mjs", txt2)
print("patched student-policy.mjs: enforceStudioVIP=false; studentWallet local display wallet")

# 3) StudioWindow.base.dll: separate single-instance mutex + separate WebView2 data folder
dll = os.path.join(core, "StudioWindow.base.dll")
dbak = os.path.join(bak, "StudioWindow.base.dll")
if os.path.exists(dll):
    if not os.path.exists(dbak):
        shutil.copy2(dll, dbak)
        print("backup StudioWindow.base.dll")
    data = open(dll, "rb").read()
    # 3a) mutex name: same length (Local\LangyeSealedTrial- -> Local\LangyeOfflineTrial)
    old_m = "Local\\LangyeSealedTrial-".encode("utf-16-le")
    new_m = "Local\\LangyeOfflineTrial".encode("utf-16-le")
    assert len(old_m) == len(new_m)
    if old_m in data:
        data = data.replace(old_m, new_m)
        print("patched StudioWindow.base.dll mutex")
    # 3b) WebView2 user-data folder -> ASCII "Wv2D" (same 4-char UTF-16 length)
    new_u = "Wv2D".encode("utf-16-le")
    done = False
    for old_u in ("窗口数据".encode("utf-16-le"), "离线窗口".encode("utf-16-le")):
        if old_u in data:
            data = data.replace(old_u, new_u)
            print("patched StudioWindow.base.dll WebView2 folder -> Wv2D")
            done = True
            break
    if not done and new_u in data:
        print("StudioWindow.base.dll WebView2 folder already Wv2D")
    open(dll, "wb").write(data)

# verify
for name in ("desktop-gate.mjs", "student-policy.mjs"):
    p = os.path.join(prog, name)
    h = hashlib.sha256(open(p, "rb").read()).hexdigest()
    print("sha256", name, h)
print("OK")
