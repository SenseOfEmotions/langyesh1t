# -*- coding: utf-8 -*-
import os, sys, zipfile, time

root = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(root, "langye-source-code.zip")
if os.path.exists(out):
    os.remove(out)

SRC_EXT = {'.cs', '.csproj', '.sln', '.mjs', '.cjs', '.js', '.html', '.css', '.json',
           '.md', '.txt', '.py', '.ps1', '.cmd', '.config', '.manifest', '.xml',
           '.list', '.update', '.emblem', '.ts', '.jsx', '.tsx'}
EXCLUDE_PARTS = {'runtime', 'node_modules', 'voice-runtime', '微信文档依赖', '.git'}

t0 = time.time()

def add_tree(z, base, arcprefix, filter_ext=True, exclude_dirs=True):
    nbytes = 0
    nfiles = 0
    for cur, dirs, files in os.walk(base):
        if exclude_dirs:
            dirs[:] = [d for d in dirs if d not in EXCLUDE_PARTS]
        for f in files:
            ext = os.path.splitext(f)[1].lower()
            if filter_ext and ext not in SRC_EXT:
                continue
            full = os.path.join(cur, f)
            rel = os.path.relpath(full, base).replace('\\', '/')
            arc = arcprefix + '/' + rel
            try:
                z.write(full, arc)
                nfiles += 1
                nbytes += os.path.getsize(full)
            except OSError as e:
                print('SKIP', arc, e)
    return nfiles, nbytes

with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, allowZip64=True, compresslevel=6) as z:
    # full decompiled folders (small)
    for base, pref in [(os.path.join(root, 'decompiled'), 'launcher-decompiled'),
                       (os.path.join(root, 'studio_decompiled'), 'studio-window-decompiled'),
                       (os.path.join(root, 'base_decompiled'), 'studio-base-decompiled')]:
        if os.path.isdir(base):
            print(pref, add_tree(z, base, pref, filter_ext=False))

    inner = os.path.join(root, 'standalone', 'core', '程序')
    if os.path.isdir(inner):
        print('inner-app', add_tree(z, inner, 'inner-app/程序'))

    suite = os.path.join(root, 'standalone', 'workroot', '程序缓存', '联合工作台组件')
    if os.path.isdir(suite):
        print('suite-components', add_tree(z, suite, 'suite-components'))

    tools = ['deobf.js', 'pretty.js', 'ctx.py', 'scan_env.js', 'verify_manifest.py',
             'patch_mutex.py', 'make_zip.py', 'make_source_zip.py']
    for t in tools:
        p = os.path.join(root, t)
        if os.path.isfile(p):
            z.write(p, 'tools/' + t)
    ob = os.path.join(root, 'offline-build')
    for t in ['LangyeOffline.cs', 'LangyeOffline.exe.config', 'prep.ps1', 'patch_offline.py',
              '启动离线版.cmd', 'README.md']:
        p = os.path.join(ob, t)
        if os.path.isfile(p):
            z.write(p, 'offline-patch/' + t)

    readme = """朗夜帧源码包说明
    ====================
    本包为逆向还原/反编译得到的客户端源码，不包含官方原始工程和服务端源码。

    目录：
    - launcher-decompiled\\      启动器 朗夜帧公开版.exe 反编译的 C# 源码（ilspycmd）
    - studio-window-decompiled\\ 内层窗口 StudioWindow.dll 反编译源码
    - studio-base-decompiled\\   StudioWindow.base.dll 反编译源码
    - inner-app\\程序\\           内层 Node+WebView 应用源码（mjs/cjs/js/html/css/json 等）
    - suite-components\\         联合工作台组件里的脚本/前端源码
    - tools\\                    反混淆/分析/打包辅助脚本
    - offline-patch\\            离线版启动器、补丁脚本与说明

    说明：
    - 部分 JS 经过 javascript-obfuscator 混淆，可直接运行，配套 tools/deobf.js 可做字符串还原。
    - 未包含运行时二进制（node.exe、exe/dll、onnx 模型、媒体素材等）。
    - 未包含服务端 langyezhen.cn 的源码。
    """
    z.writestr('README.txt', readme, compress_type=zipfile.ZIP_DEFLATED)
    z.writestr('SOURCE_MANIFEST.txt',
               'created=%s\nfiles=%d\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), len(z.namelist())))


print('DONE size', os.path.getsize(out), 'elapsed', round(time.time() - t0, 1), 's')
