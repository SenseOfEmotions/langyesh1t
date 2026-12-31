# 在剪辑完成后执行

## 先确定底片

- 有代码工程时先跑出本轮无附加光效的高质量底片，保留混音。已交付的最终压制版通常不适合再次加同一套光。
- 有可编辑 AEP 时，用用户已保存的工程与同一时间线的参考视频，给 `run` 增加 `--project "…\剪辑.aep" --comp "主合成的完整名称"`。脚本在新实例里导入原合成，保留嵌套图层。输出音频来自参考视频，须与目标工程一致。导入的 AEP 可能仍使用原位置的素材。
- 只有 MP4 或 MOV 时，源片作为完整底层，新增光效可改。单条视频无法由此找回原始文字和分轨。需要便携副本可传 `--copy-source`。已有同类插件的片子只处理新指定的范围。
- 只给 AEP 且没有匹配视频时，在独立副本里渲出带声底片或按下方手工流程做。不让用户为自动脚本额外导出本机已有的内容。

## 自动流程

在 Windows 使用已安装的 AE、Python 3.10+、NumPy、OpenCV、FFmpeg 和 ffprobe。脚本根据 Program Files 找 AE，可用 `--ae` 指定实际的 AfterFX.exe。终端找不到 FFmpeg 时，检查当前项目渲染脚本中的路径、已有视频工具环境或下列定位方式，使用进程内变量 `AE_POLISH_FFMPEG` 或 `--ffmpeg`。本机可核对工作区下的 `vda-miniconda3/envs/video-depth-anything/Library/bin/ffmpeg.exe`，其他电脑用各自可信的视频工具目录。无需改全局 PATH。脚本路径按 Skill 实际位置解析。目录和文件名仅为示意，执行前换成本次真实路径。

```powershell
$tool = Join-Path $env:CODEX_HOME 'skills\ae-native-polish\scripts\polish.py'
$ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($ff) { $env:AE_POLISH_FFMPEG = $ff.Source }
$film = (Resolve-Path -LiteralPath '.\剪辑底片.mov').Path
$plan = Join-Path (Get-Location) '局部光效.json'
$work = Join-Path (Get-Location) ('AE精修_' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
python -B $tool inspect $film --out "$work\看片" --count 30
```

打开 `shots.jpg`、原视频和 `source.json`。初筛后再用 `--at 4,8,12,16` 等真实帧号在**另一个新目录**看动作相邻帧。可以直接读取现有镜头表和时间码。不要只看抽帧就决定音画重拍。

## 计划

在 scripts 目录用 python -B palette.py ideas logo 选出不同方向。可选场景 type、logo、action、product、portrait、esports、tech、film。用 --inventory 后跟当前 inventory.txt 过滤缺失效果，用 --avoid optics 跳过光效组。按[编号表](directions.md)选择，每个事件填一个编号。

下例在输入片长至少 35 帧时有效。根据实际素材修改后保存到 $plan，所有数值按本镜头重新测量。

```json
{
 "events": [
  {
   "name": "弧上掠光",
   "frames": [
    2,
    16,
    35
   ],
   "effects": [
    "N02"
   ],
   "orbit": [
    0.5,
    0.5,
    0.17,
    0.3,
    132,
    238
   ],
   "radius": [
    0.044,
    0.077
   ],
   "strength": 0.8,
   "protect": [
    [
     0,
     0.815,
     1,
     1
    ]
   ]
  }
 ]
}
```

- frames 为开始帧、峰值、结束帧。按源片帧率从零数，结束帧不含。首帧和最后一帧强度为零。
- from、to 均为中心坐标，左上角是 0,0，右下角是 1,1。radius 为相对宽高的两个半径。orbit 六个数为中心 X、中心 Y、横半径、竖半径、起始角、扫过角，角度用度。传 null 取消圆弧。
- shape 支持 oval、band、outside、frame，分别为椭圆、条带、中心保护、整幅。tilt 控制条带角度，feather 为羽化比例 0 至 1.5，protect 为若干左上右下的矩形保护区。非线性目标须分段或另做跟踪。
- strength 为强度，大于 0 且不超过 1.5。tint、ink 是分别表示亮暗色的 0 至 1 RGB 三元数组。仅支持着色的效果使用颜色。未填的数值从 catalog.json 中 defaults 读取。
- 已有 AEP 可能带有额外效果。原生版遇到非 Adobe 依赖会停止，改用干净底片创建独立工程，说明以前的图层已经合并。只有渲染前端和时间线完全一致时才用 AEP 与底片同做。先出试样，正常画面处理和滤色亮层独立，按底片、材质、光效从下到上合成。

先跑预览，打开 `Review\Compare.jpg` 看同一帧左右对照。原速播放有明显运动的短样再决定最终强度。做短样可选用原工程同一段的几秒底片，事件帧号改为片段内的帧号，使用 `--mode render` 出带声视频。

```powershell
python -B $tool run $film --plan $plan --out "$work\试光" --mode preview --wait 480 --known-note
python -B $tool finish "$work\试光"
```

确认后把调整过的方案送入新目录。若用户只要 AEP，可用已通过试光的工程。正常交付继续完成实际渲染。

```powershell
python -B $tool run $film --plan $plan --out "$work\精修" --mode render --wait 2400 --known-note
python -B $tool finish "$work\精修" --layer
```

带 `--wait` 的新渲染在 AE 保存工程并完成渲染后，每次整理不超过 5 秒的帧。渲染时仍要预留原 PNG 序列所需空间，请等命令返回后再执行 `finish`。工具逐帧校验 16 位颜色和透明度，确认无损且文件变小后，才会用 `.nut` 和 `.verified.json` 代替本次生成的对应 PNG。重复 `finish` 要保留这两种文件以及未封装的帧。需要完整 PNG 序列时在 `run` 加 `--keep-frames`。未等待、编码器不支持或校验失败时保留原帧。旧工程、输入素材和 AEP 均不参与清理。

`--known-note` 是本机可选兼容项，需配合 `--wait`。它仅确认本次新进程里已实测且完整画面哈希完全相同的 Twixtor 重复加载通知，不改任何插件。其他提示需要先检查。不要自动确认未知窗口、许可、覆盖或保存提示。若提示 Sapphire 自动改用 CPU，等待实际输出并检查。任一命令报错先处理原因，不能继续假定成功。

## 输出与核对

- `run` 使用 `-m -r` 在单独 AE 实例执行。空白检查发现已有内容就记录 `BUSY`。查看 `state.txt`、`AE.log`、`inventory.txt`、`launch.json`。启动进程、看到插件文件和看到 `Finish.aep` 均不代表渲染完成。核对 `LIVE` 记录，特别留意 `UNAVAILABLE` 和 `UNSUPPORTED`。某处一个效果也不可用时会停止。缺效果时按清单另选可用方案。材质、时差等处理缺失时，请按作用重选方案，不自动替换成发光。
- 未传 `--wait` 时命令只负责提交。等待超时不会终止 AE。继续查看同一任务的实际进度，确认未运行后才用新目录重试。若出现脚本写文件限制，只说明需要的权限，不擅自放宽系统设置。中文项目路径会先在临时英文目录渲染 PNG。若临时目录也有中文，可传 `--scratch` 指定已有英文工作目录。
- 完成状态为 `DONE`，核对 `Proof` 下的最高光帧和插件通道。预览只抽查最多九组关键帧。正式渲染额外核对所有光效窗口，其他时间保留原画。导出在 `Delivery`，包括 `Polished.mp4`、`Compare.jpg`、`Effects.txt`、`checks.json`。加 `--layer` 时，按实际使用的通道输出黑底滤色层 `Accents.mov` 或直通道透明层 `Material.mov`，混合任务会同时生成两个。重复执行 finish 会另建结果。检查黑帧、水印、重复帧、冲击是否盖住标志、肤色和字形是否干净。若光效输出几乎为空，先检查扫光范围与材质，再重试。
- 重新打开 `Finish.aep` 后看 `01   FINISH` 的成片和实际使用的 `02   ACCENTS` 或 `02   MATERIAL`。光效蒙版在 Light 合成，普通处理的遮罩在 MATERIAL 里的对应图层。对象效果、蒙版路径与强度关键帧可分别改。改 AEP 后按新工程实际渲染，原 Proof、Pass 和 Delivery 是之前那次的记录。
- 交付前在真实播放器从头播完，核对声音和画面。AAC 优先复制并校验音频数据，其他普通音轨转 AAC，保留原音源。全片要保留无损音频、多轨或特别的颜色管理时，按原工程规格另存母版。

## 手工路线

本脚本针对方形像素、偶数尺寸、恒定帧率、普通有限范围 SDR Rec.709、单条视频及至多一条常规音轨。旋转元数据、HDR、可变帧率、透明母版、多音轨、非标准色彩、专业套底、AE 版本差异等情况，需要回到用户指定的制作环境处理。

复制工程或新建匹配底片的合成。核实原项目的帧率、起始时间、工作空间、预乘和音轨。在单独预合成里按镜头做亮度选区或跟踪遮罩，再用可用插件点缀。将独立光效通过滤色或实际适合的混合模式叠回，保留原轨。用相同时间、同一裁切检查开关对照，在副本的渲染队列里只提交自己的项目。对照片头、剪点、最亮处和最后一帧，完成相同的播放与工程验收。






## 只记已选定的版本

在 scripts 目录使用 python -B palette.py remember "精修任务目录" --main N02，用真实编号替换示例。同一底片只保留最近一次定稿，默认保存在本机 %LOCALAPPDATA%/ae-plugin-polish/recent.json。只保存最近 12 项的去重摘要和手法，不收录视频或路径。ideas 与 remember 可以用同一个 --history 文件隔离系列。未定稿或不想留记录时不执行 remember。
