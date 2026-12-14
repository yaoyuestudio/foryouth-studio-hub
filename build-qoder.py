#!/usr/bin/env python3
"""构建 Qoder 深空外壳：qoder/shell.html → qoder.shell.html（5 张图标内嵌为 data URL）。

为什么必须内嵌：Qoder 是放进 deck.html 的 iframe（srcdoc）里跑的，srcdoc 没有 base URL，
`./assets/icoN.png` 解析不到；图标已压成 256×256 WebP（5 张共 ~59KB），
内嵌后整个外壳仍在 250KB 量级，base64 进 deck.html 可接受。

事实源：qoder/shell.html（= 交付目录 shell/index.html + 接入适配层）。
本脚本只做图标内嵌，不改任何结构/交互；页脚四个功能按钮原样保留。
"""
import base64
from pathlib import Path

here = Path(__file__).resolve().parent
src = (here / 'qoder' / 'shell.html').read_text(encoding='utf-8')
icons = 0
for i in range(1, 6):
    p = here / 'qoder' / 'assets' / f'ico{i}.webp'
    if not p.exists():
        raise SystemExit(f'缺少图标：{p}')
    b64 = base64.b64encode(p.read_bytes()).decode('ascii')
    icons += len(b64)
    old = f'./assets/ico{i}.png'
    if old not in src:
        raise SystemExit(f'qoder/shell.html 里找不到图标引用 {old}')
    src = src.replace(old, 'data:image/webp;base64,' + b64)

if '/*__QODER_BOOT__*/null' not in src:
    raise SystemExit('qoder/shell.html 缺少 __QODER_BOOT__ 占位符（接入契约断了）')
if 'id="btnSpin"' not in src or 'id="btnFlow"' not in src or 'id="btnTuner"' not in src or 'id="btnReset"' not in src:
    raise SystemExit('qoder/shell.html 左下角功能区四个按钮缺失（禁止交付）')

out = here / 'qoder.shell.html'
out.write_text(src, encoding='utf-8')
print(f'built qoder.shell.html {len(src)} bytes（图标 base64 {icons}）')
