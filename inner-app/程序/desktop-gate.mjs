"use strict";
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
