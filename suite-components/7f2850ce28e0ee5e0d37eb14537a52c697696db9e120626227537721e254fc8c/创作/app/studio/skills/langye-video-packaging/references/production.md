# 独立制作

将本技能目录放入支持 Agent Skills 的客户端。Claude Code 的项目目录为 `.claude/skills/langye-video-packaging/`。Gemini CLI 可以对解压出的技能目录运行 `gemini skills link <目录>`。以下命令在技能目录内执行，素材路径可以是绝对路径。

工具需要 Python 3.10 或更高版本、Chrome / Chromium / Edge 和 `scripts/requirements.txt` 所列 Python 包。在运行项目的 Python 环境内用 `python -m pip install -r scripts/requirements.txt` 安装依赖。浏览器不在常见位置时，用环境变量 `LANGYE_BROWSER` 指定可执行文件。

```text
python scripts/render.py inspect "原片.mp4" "原片11到17秒.jpg" --start 11.2 --end 17.33
python scripts/render.py inspect "对标.mp4" "对标20到26秒.jpg" --start 20 --end 26
python scripts/render.py render "原片.mp4" "方案.json" "有声小样.mp4" --start 11.2 --end 17.33
python scripts/render.py render "原片.mp4" "方案.json" "完成版.mp4"
```

内置舞台面向 16∶9 恒定帧率素材，支持 720p 和 1080p，保留源帧率和原声。方案时间始终使用原片秒数，包括制作局部小样时。先查看原片字幕和实机，按本片填写方案。输出使用新文件名。

[转线示例](route-example.json) 的沙盘从 12.96 秒进入，金线推进后在 15.12 秒退场。线条是转线示意。用于别的原片时，重新选时间和路线，地面坐标原点在图片左上。

- `scenes` 按起始时间排序。每镜含 `start`、`end`、`kind`。可填写 `title`、`detail`、`kicker` 和布尔值 `pip`（同步实机小窗）。
- `map` 使用峡谷底图和高度图，`route` 至少两个归一化坐标点。`hero` 用 `asset` 显示人物，`card` 用 `asset` 和可选的 `back` 展示图像，`timer` 用 `value` 显示稿件明确给出的数值。`edge` 用于画面内标注，可选路线。
- `assets` 是图片名到路径的映射。自备图片路径相对方案文件解析。可用 `terrain` 和 `heightMap` 指定自备地图与配套高度图。自备平面地图可省略高度图。随包素材名见 `assets/catalog.json`。
- `layout.subject` 为主体中心横坐标、纵坐标、宽度比例。`layout.text` 为文字左边、标题中心纵坐标、最大宽度比例。`layout.inset` 为小窗左上横纵坐标、宽度比例。默认构图可以直接使用。
- `fonts` 可将 `title`、`body`、`number` 指向用户自己的 TTF 或 OTF 文件。默认按本机可用的奥运、南征北战等字体选择，缺字或缺字体时可指定随包思源黑体。
- `protected` 为要保留实机的原片秒数区间，如 `[[3.2, 4.5]]`。王者实机也可启用 `scanGameUI` 预扫商店与战绩，再按原速小样核对。
