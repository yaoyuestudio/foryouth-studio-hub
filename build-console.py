#!/usr/bin/env python3
"""构建 console.html（工作台 + 三维链路舱宿主），并串起 client.js。

链路舱是一个独立文档（独立 CSS 作用域），内嵌进 console.html 的 iframe srcdoc：
  deck.template.html + deck.css + deck.js → deck.html
  deck.html 再作为 JS 字符串注入 console.js 的 __DECK_HTML__ 占位符
  console.html → 再由 build-client.py 内嵌进 client.js（DSH 侧栏真正加载的就是 client.js）

⚠️ 历史事故（2026-12-08）：只跑本脚本、没跑 build-client.py，
   client.js 里还是旧 console → App 里看不到新功能（模式条）。所以这里自动串一步。
"""
import json
import re
import subprocess
import sys
import base64
from pathlib import Path

here = Path(__file__).parent
tpl = (here / 'console.template.html').read_text(encoding='utf-8')
js = (here / 'console.js').read_text(encoding='utf-8')
deck_tpl = (here / 'deck.template.html').read_text(encoding='utf-8')
deck_css = (here / 'deck.css').read_text(encoding='utf-8')
deck_js = (here / 'deck.js').read_text(encoding='utf-8')
type_css = (here / 'type-kit.css').read_text(encoding='utf-8')
type_js = (here / 'type-kit.js').read_text(encoding='utf-8')
overrides_js = (here / 'overrides.js').read_text(encoding='utf-8')
# Qoder 深空外壳：独立单文件 → base64 内嵌进 deck.html，运行时再解码给 iframe srcdoc
# 先跑 build-qoder.py（把 5 张图标内嵌），保证「一条命令构建」不会漏步
subprocess.run([sys.executable, str(here / 'build-qoder.py')], cwd=here, check=True)
qoder_shell_path = here / 'qoder.shell.html'
if not qoder_shell_path.exists():
    raise SystemExit('缺少 qoder.shell.html：先跑 python3 build-qoder.py')
qoder_shell = qoder_shell_path.read_text(encoding='utf-8')
qoder_b64 = base64.b64encode(qoder_shell.encode('utf-8')).decode('ascii')

if '</script>' in js:
    raise SystemExit('console.js contains </script>; escape it before inlining')
if '</script>' in type_js:
    raise SystemExit('type-kit.js contains </script>; escape it before inlining')
if '</script>' in overrides_js:
    raise SystemExit('overrides.js contains </script>; escape it before inlining')
if '/*__TYPE_CSS__*/' not in tpl:
    raise SystemExit('console.template.html is missing the /*__TYPE_CSS__*/ placeholder')
for name, src in (('console.template.html', tpl), ('deck.template.html', deck_tpl)):
    if '/*__OVERRIDES_JS__*/' not in src:
        raise SystemExit(name + ' is missing the overrides placeholder')
if '/*__QODER_B64__*/' not in deck_tpl:
    raise SystemExit('deck.template.html is missing the /*__QODER_B64__*/ placeholder')
deck_tpl = deck_tpl.replace('/*__QODER_B64__*/', qoder_b64)

deck_html = (deck_tpl.replace('/*__DECK_CSS__*/', deck_css + '\n' + type_css)
                    .replace('/*__DECK_JS__*/', type_js + '\n' + deck_js)
                    .replace('/*__OVERRIDES_JS__*/', overrides_js))
if '__DECK_HTML__' not in js:
    raise SystemExit('console.js is missing the __DECK_HTML__ placeholder')
deck_literal = json.dumps(deck_html, ensure_ascii=False).replace('</script>', '<\\/script>')
js = js.replace('__DECK_HTML__', deck_literal)

html = (tpl.replace('/*__TYPE_CSS__*/', type_css)
            .replace('/*__OVERRIDES_JS__*/', overrides_js)
            .replace('__APP_JS__', type_js + '\n' + js))
(here / 'deck.html').write_text(deck_html, encoding='utf-8')
(here / 'console.html').write_text(html, encoding='utf-8')
print('built deck.html', len(deck_html), 'bytes')
print('built console.html', len(html), 'bytes')

# 关键一步：console.html 变了就必须重建 client.js，否则 App 侧永远加载旧页面
subprocess.run([sys.executable, str(here / 'build-client.py')], cwd=here, check=True)

# 硬校验：把 client.js 里内嵌的 CONSOLE_HTML 抽回来，必须与刚写的 console.html 逐字节一致。
# 不解这一条，就等于又给了「构建产物过期」一次复活机会。
client = (here / 'client.js').read_text(encoding='utf-8')
m = re.search(r'const CONSOLE_HTML = ("(?:[^"\\]|\\.)*")', client)
if not m:
    raise SystemExit('client.js 里找不到 CONSOLE_HTML 字面量')
if json.loads(m.group(1)) != html:
    raise SystemExit('client.js 内嵌的 console.html 与刚构建的不一致——App 会加载旧页面')
print('verified client.js embeds the fresh console.html', len(html), 'chars')
