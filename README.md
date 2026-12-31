# 朗夜帧公开版 · 客户端逆向还原源码

本仓库是「朗夜帧公开版」Windows 客户端（v1.1.99）的逆向还原/反编译源码集合，仅供学习与安全研究使用，**不包含官方原始工程，也不包含 `langyezhen.cn` 服务端源码**。

> 全程由 DeepSeek V4.1 Flash 操作。

## 目录结构

| 目录 | 内容 |
|---|---|
| `launcher-decompiled/` | 启动器 `朗夜帧公开版.exe` 的 C# 反编译源码（Bootstrap、BetaAuthorization、BetaDevice、BetaPackageStream、InvitedUpdates 等） |
| `studio-window-decompiled/` | 内层窗口 `StudioWindow.dll` 反编译源码 |
| `studio-base-decompiled/` | `StudioWindow.base.dll` 反编译源码（WinForms + WebView2 窗口） |
| `inner-app/程序/` | 内层 Node.js + WebView2 应用源码（mjs/cjs/js/html/css/json，含离线补丁） |
| `suite-components/` | 「联合工作台」组件前端/脚本源码 |
| `offline-patch/` | 离线启动器 `LangyeOffline.cs`、`prep.ps1`、`patch_offline.py` 及说明 |
| `tools/` | 反混淆（`deobf.js`、`pretty.js`）与分析/打包辅助脚本 |

## 技术要点

- 启动器为 .NET Framework x64 WinForms 程序，负责邮箱验证码/设备密钥授权与 AES-256-GCM 加密组件（`.lyb`）解包。
- 内层为本地 Node.js HTTP 服务（`studio.mjs`）+ WebView2 浏览器界面（`room.html` 等），通过 `127.0.0.1` 提供 UI 与本地 API。
- 内层应用带二次联网校验（`desktop-gate.mjs` 的 `/desktop/challenge`、`/desktop/session`）与 VIP 校验（`student-policy.mjs`、`suite-supervisor.mjs`）。
- `offline-patch/` 中为离线解锁补丁：替换 `desktop-gate.mjs` 为本地桩、关闭 `enforceStudioVIP`、使用本地假钱包、将 WebView2 数据目录改为 `Wv2D` 等。

## 说明

- 部分 JS 经过 javascript-obfuscator 混淆，可直接运行；可用 `tools/deobf.js` 做字符串数组还原。
- 未包含运行时二进制（`node.exe`、exe/dll、onnx 模型、音视频/图片素材等）。
- 源码仅用于研究客户端实现与授权/校验机制，请勿用于非法用途。
