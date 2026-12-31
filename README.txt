朗夜帧源码包说明
    ====================
    本包为逆向还原/反编译得到的客户端源码，不包含官方原始工程和服务端源码。

    目录：
    - launcher-decompiled\      启动器 朗夜帧公开版.exe 反编译的 C# 源码（ilspycmd）
    - studio-window-decompiled\ 内层窗口 StudioWindow.dll 反编译源码
    - studio-base-decompiled\   StudioWindow.base.dll 反编译源码
    - inner-app\程序\           内层 Node+WebView 应用源码（mjs/cjs/js/html/css/json 等）
    - suite-components\         联合工作台组件里的脚本/前端源码
    - tools\                    反混淆/分析/打包辅助脚本
    - offline-patch\            离线版启动器、补丁脚本与说明

    说明：
    - 部分 JS 经过 javascript-obfuscator 混淆，可直接运行，配套 tools/deobf.js 可做字符串还原。
    - 未包含运行时二进制（node.exe、exe/dll、onnx 模型、媒体素材等）。
    - 未包含服务端 langyezhen.cn 的源码。
    