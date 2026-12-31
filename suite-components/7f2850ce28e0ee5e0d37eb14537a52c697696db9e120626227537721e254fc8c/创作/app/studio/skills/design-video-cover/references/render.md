# 使用离线工具

从技能根目录运行。路径含空格时加引号。仅执行自己编写或信任的项目脚本。

## 选帧（可选）

有 Python 3.9+ 和 opencv-python 时用下列命令。位置按视频报告的平均帧率估算，变帧率或跳转不精确时，用播放器或 FFmpeg 按时间复核。

```text
python scripts/frames.py clip.mp4 scan --count 20
python scripts/frames.py clip.mp4 picks --at 1.2 1.3 1.4 --save
```

## 创建工程

Node 18+ 可在不安装包的情况下生成单文件 HTML。指定全新的工程目录，标题上句必填，其他文字可省略。

```text
node scripts/init.mjs my-cover photo.jpg "上句" "下句" "引题"
node my-cover/src/build.mjs
```

- 只改新工程副本。src/project.json 的 images 对应本地素材（路径相对 src），copy 是文字，effects 是 0 到 1.5 的滑块，layers 是能独立移动的组，sizes 是各版设计坐标，scale 为导出倍数。可以增删字段，设计代码要同步。默认两个画幅的短边均为 900 设计单位。
- 重点修改 src/design.js 的 makeDesign。先按照片和题材另做构图，重写横版与竖版的绘制函数，避免直接交付占位示例。可在外层缓存裁剪和抠图。每帧用 copy、fx、layout 和 polish 重画，只有精修增量受 polish 控制。可通过 S.place(c,layout.主体,[中心X,中心Y],draw) 让效果跟着主体走。使用 S.rand(种子) 保证重绘稳定。
- src/studio.js 的 S.type(c,str,[x,y,w,h],{face,weight,track,color,angle,align}) 按实际墨迹缩放。face 是 CSS 字体族，track 单位为 em，angle 单位为度，align 从 0 到 1。默认保持字形比例。仅在专门设计字形且文字长度已知时使用 fillBox。长标题主动分行，别强压。S.rim、S.stamp、S.light、S.sharpen、S.grain 只在需要时调用。S.pixels 操作物理像素，坐标换算注意 scale。
- 改完重新运行 build.mjs，打开工程根目录的「打开封面.html」。照片已内嵌，双击即可预览、改字、拖动所选组、独立调构图、保存/载入本地参数、导出当前比例和版本。手动保存的参数不自动写回源码。页面不依赖 Node。默认入口被重建时会更新，旧版有保留需要时用 build.mjs 的第一个参数指定另一 HTML 路径。

## 批量输出（可选）

Node 能解析 playwright 且已有 Chromium、Chrome 或 Edge 时可自动输出。可设 COVER_BROWSER 指向可执行文件。若有独立 Node 运行库，令 NODE_PATH 指向含 playwright 的 node_modules 目录。没有该包可直接使用页面导出。

```text
node my-cover/src/render.cjs my-cover/打开封面.html draft-1 draft
node my-cover/src/render.cjs my-cover/打开封面.html type-1 proofs
node my-cover/src/render.cjs my-cover/打开封面.html release-1 all
```

输出使用新目录。draft 生成设计尺寸试稿，all 输出高清精修 PNG、JPG 及基础 PNG。proofs 额外输出按文字和字体属性索引的透明字样 proofs.json。核对字形后将它复制进 src，设置 project.json 的 "proofs" 为 "proofs.json"，重建后再跑 all。这样离线设备能够还原 S.type 的定稿字样，无需分发整套字体。要重做字样先取消该字段。改字后优先调用设备字体，需检查缺字、宽度变化和使用权限。

对照手机预览可用 Python + Pillow 运行以下命令，文件名按默认比例。

```text
python scripts/review.py release-1 proof-1
```

对比图右侧放局部细节。可加 `--detail 0.68 0.47` 指定横版焦点中心，两个值分别是从左、从上算的占比。检查对比图是否准确展示了边光或材质变化，避开切断商标或只截到背景。短边有变时指定 `--short 1200`。

尺寸和可解码性检查无法判定美感，应打开图像复核。
