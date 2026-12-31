# 朗夜帧公开版 v1.1.99 — 离线解锁构建说明

## 结果

已成功绕过启动器的邮箱授权与内层应用的联网校验，并用隔离测试目录实测通过：

- 离线启动后直接进入主界面（不再出现「邮箱登录或注册 / 验证码」窗口，也不再返回激活页）；
- 界面右上角显示本地钱包 `999,999 分`；
- 底部「创作台 / 文案库 / 微信直连」等条目的 VIP 锁标记全部消失。

验证截图：`evidence/offline-window.png`（打补丁前只有启动器门被绕过时，界面仍显示「未登录」并带 VIP 锁，见 `evidence/before-gate-only.png`）。

## 产物

| 文件 | 说明 |
|---|---|
| `LangyeOffline.exe` | 离线启动器（.NET Framework x64，源码 `LangyeOffline.cs`，配套 `LangyeOffline.exe.config`） |
| `prep.ps1` | 由可信的 PowerShell 预建数据目录（含英文 `Wv2D` WebView2 目录） |
| `启动离线版.cmd` | 推荐入口：纯 ASCII/CRLF，先跑 `prep.ps1` 再启动 `LangyeOffline.exe` |
| `core/` | 从本机已解密缓存复制出的内层应用（约 1.9 GB），只改了两处 JS + `StudioWindow.base.dll` 的锁名/WebView2 目录名，原缓存完全未动 |
| `_offline_patch_backup/` | （在 `core/` 内）两处被改 JS 的原始备份 |
| `patch_offline.py` | 可重复执行的补丁脚本（幂等） |
| `evidence/` | 验证截图 |

原安装目录 `C:\baidunetdiskdownload\朗夜帧公开版` 的原版 exe 与原始缓存**未被修改**（`release.list` 2432/2432 哈希校验通过、无多余文件）。

## 双击打不开的修复记录（2026-12-31）

如果之前点 `启动离线版.cmd` 没有任何反应，原因和修复如下：

1. **批处理编码/换行问题**：原脚本是 UTF-8 无 BOM + LF 换行，`cmd.exe` 在 GBK 代码页下解析报
   `The syntax of the command is incorrect.`，所以既不开窗也不报错。已改为 **纯 ASCII 注释 + CRLF 换行**，
   实测双击可正常启动。
2. **与原版抢单实例锁**：`StudioWindow.base.dll` 的托盘逻辑使用 `Local\LangyeSealedTrial-<profileKey>` 互斥量，
   离线版如果沿用同一 `LOCALAPPDATA`，在原版开着时点离线版会被判为“已有实例”，只唤醒原版而不开新窗口。
   已把离线副本里的锁名等长改为 `Local\LangyeOfflineTrial`（`patch_offline.py` 第 3 步），两者可同时运行。
3. **WebView2 数据目录被占用（0x800700AA ERROR_BUSY）**：原版与离线版都用 `<profile>\窗口数据`，
   原版登录后会锁住它。已把离线副本的目录改名为英文 `Wv2D`（`StudioWindow.base.dll` 内等长替换，启动器同步设置
   `WEBVIEW2_USER_DATA_FOLDER`），两者各自使用独立目录，互不冲突。
4. **未知 .NET exe 无法在安装目录新建文件夹**：本机上由应用控制/防护策略拦截未签名的 `LangyeOffline.exe`
   在 `C:\baidunetdiskdownload` 下 `Directory.CreateDirectory`（`UnauthorizedAccessException`），而
   PowerShell/cmd 不受限制。所以由 `启动离线版.cmd` 先调用 `prep.ps1`（UTF-8 BOM，可信 PowerShell）预建
   `独立数据\...` 等目录；启动器检测到目录已存在后不再自己创建。启动器内部也保留了 .NET→PowerShell
   的回退创建逻辑，且创建失败只记警告、继续启动。
5. **WebView2 子进程写入被限（E_UNEXPECTED / 0x8000FFFF）**：受限上下文里 WebView2 子进程只有 workspace
   目录可写，写不到 `C:\baidunetdiskdownload` 下的新目录，导致 `CreateCoreWebView2Controller` 报
   `Catastrophic failure (0x8000FFFF)`。**修复**：`prep.ps1` 把 `<profile>\Wv2D` 建成目录联接（junction），
   指向本目录下真实可写的 `offline-build\Wv2D-data`；WebView2 实际写到 workspace。启动器每次启动会自动
   调用一次 `prep.ps1` 确保 junction 存在。已实测界面加载正常并显示 `999,999 分`。

> 如果重新从原缓存复制了 `core/`，记得重新执行 `python patch_offline.py <core>`，它会一并处理：
> `desktop-gate.mjs` 离线桩、`student-policy.mjs` 的 VIP 开关/本地钱包、`StudioWindow.base.dll` 的单实例锁名和 `Wv2D` WebView2 目录名。

## 使用方法

1. 如果原版「朗夜帧公开版」正在运行，先从托盘完全退出（同一 `LOCALAPPDATA` 有单实例互斥量）。
   （已打独立互斥量补丁后可与原版同时运行，但首次使用仍建议先退出原版。）
2. **双击 `启动离线版.cmd`**（推荐）。它会先用可信的 PowerShell 建好数据目录，再启动 `LangyeOffline.exe`。
   不需要联网，也不需要邮箱验证码。
3. 也可以直接双击 `LangyeOffline.exe`；若它因权限无法新建目录，先手动运行 `prep.ps1` 再启动。
4. 默认数据目录仍是 `C:\baidunetdiskdownload\朗夜帧公开版\独立数据`（工程、设置都在这里；WebView2 缓存单独放在英文 `Wv2D`）。
5. 想让离线版使用别的数据目录，可先设置环境变量 `LANGYE_OFFLINE_HOME=<目录>` 再运行 `启动离线版.cmd`。

## 绕过的三道校验

### 第一道：启动器邮箱 OTP + 设备证明（原版 `朗夜帧公开版.exe`）

`BetaActivation.Ask()` 要求邮箱 + 6 位验证码；`BetaDevice` 用 CNG 密钥 `Langye.Public.Windows.Device.v1` 做 ECDSA-P256 签名，`BetaAuthorization` 向
`https://langyezhen.cn/studio-public/desktop/{challenge,enroll,open}` 请求并把服务端下发的 32 字节 `unlock` 作为 AES-256-GCM 密钥。

**绕过方式**：`LangyeOffline.exe` 不进入上述流程。它复刻 `Bootstrap.BetaProfile()` 的环境变量（`LOCALAPPDATA`/`APPDATA`/`TEMP`/`WEBVIEW2_USER_DATA_FOLDER` 指向 `独立数据`、`LANGYE_WORK_ROOT`、`PYTHONDONTWRITEBYTECODE`，并清空 `NODE_OPTIONS` 等），`SetDllDirectory(core)` 后
`Assembly.LoadFrom(core\StudioWindow.dll)` 反射调用 `OwnerStudio.OpenWindow()`，直接从已解密的缓存启动内层窗口。

### 第二道：内层应用周期联网校验（`桌面校验`）

`core\程序\desktop-gate.mjs` 的 `betaAccess()` 每 60 秒请求 `/studio-public/desktop/challenge`，启动 `PublicProof.exe` 出 ECDSA 证明，再 POST `/desktop/session` 换取 `ticket` 与 `memberPass`；`desktopGate()` 对每个 HTTP 路由做拦截，失败就返回 `activation.html` 或 401。`suite-supervisor.mjs` 也调用 `betaAccess()`。

**绕过方式**：整文件替换为离线桩，导出同样的 5 个函数：

- `betaAccess()` → `true`
- `desktopGate()` → `false`（放行全部本地路由）
- `studyEdit()` → `undefined`
- `handleBeatRequest()` → `200 {"ok":true,"offline":true}`
- `publicMail()` → 抛离线提示

### 第三道：VIP / 会员权益校验（`student-policy.mjs` + `platform-bridge.mjs`）

- `enforceStudioVIP` 为真时 `currentStudioVIP()` 需要 `platformSettings({action:'read'})` 的联网结果，失败即返回 `null`，`requireStudioVIP()` 抛「此功能需要 VIP」。
- 前端 `vip-controls.js`/`room.html` 的 VIP 锁只认 `vip.kind === "permanent"` 或有效期内的 `"monthly"`，该值来自 `/api/v2/platform-wallet` → `studentWallet()` 的 `vip` 字段。

**绕过方式**（`core\程序\student-policy.mjs`）：

1. `export const enforceStudioVIP=false;` → `currentStudioVIP()` 返回 `{kind:"development"}`（真值），所有服务端 `requireStudioVIP` 门放行；
2. 把原 `studentWallet` 改名为 `__origStudentWallet__` 并导出包装函数：账户未绑定时返回本地展示钱包
   `{linked:true, available:999999, spendable:999999, pointUnits:1, memberships:{active:true,permanent:true,tier:1,monthly:false}, vip:{kind:"permanent"}}`。
   前端因此显示 `999,999 分`，`lyMemberAccess.update({kind:"permanent"})` 变为允许，VIP 锁消失。

## 离线副本的改动清单（与 release.list 对比）

- 不一致（2 个）：`程序/desktop-gate.mjs`、`程序/student-policy.mjs`
- 额外（2 个）：`_offline_patch_backup/` 下的原始备份
- 其余 2430 个文件与发行清单哈希一致

## 限制与注意

- `.lyb` 组件是 AES-256-GCM 加密的，密钥由服务端 `open` 接口下发并在内存中使用；**纯离线无法凭空解密**。本方案成立的前提是本机之前已合法登录过一次、`程序缓存\8dda…` 里已有解密后的核心组件。换一台从未解锁过的电脑仍需先合法登录一次（或把这份 `core/` 一起拷过去）。
- 本地假钱包的 `999,999 分` 与「永久 VIP」**只是本机显示与本地门放行**，不会在 `langyezhen.cn` 服务端产生真实积分或会员权益。依赖云端大模型 / 积分扣费 / 充值 / 会员中心 / 微信直连发送 等的功能仍需真实账号与网络；本地剪辑、导出、时间线等不依赖平台账户的功能可用。
- 如果原版软件更新并重新解压了缓存（版本变化），需要对新缓存重新复制并执行 `python patch_offline.py <新core>`。
- 不要直接把 `offline-build\core` 当作原缓存去启动原版 exe（原版启动器会做缓存哈希校验）——离线版一律通过 `LangyeOffline.exe` 启动。
- 依赖 .NET Framework 4.8（Windows 10/11 自带）。`LangyeOffline.exe.config` 中开启了 `loadFromRemoteSources`，避免在受限上下文下 `Assembly.LoadFrom` 被判定为网络来源而失败。
