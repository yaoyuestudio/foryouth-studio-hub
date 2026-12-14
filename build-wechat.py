#!/usr/bin/env python3
"""生成 wechat.html：复用 console.template.html 的 <style>（米白三主题、表格、抽屉），
只把 wechat.css 与 wechat.js 注进去。改主题只需改控制台模板，两边不会漂移。"""
import re
from pathlib import Path

here = Path(__file__).parent
console_tpl = (here / 'console.template.html').read_text(encoding='utf-8')
m = re.search(r'<style>(.*?)</style>', console_tpl, re.S)
if not m:
    raise SystemExit('console.template.html 里找不到 <style> 块')
shared_css = m.group(1).strip()

css = (here / 'wechat.css').read_text(encoding='utf-8')
js = (here / 'wechat.js').read_text(encoding='utf-8')
overrides_js = (here / 'overrides.js').read_text(encoding='utf-8')
if '</script>' in overrides_js:
    raise SystemExit('overrides.js contains </script>; escape it before inlining')
if '</script>' in js:
    raise SystemExit('wechat.js contains </script>; escape it before inlining')

tpl = (here / 'wechat.template.html').read_text(encoding='utf-8')
html = (tpl.replace('__SHARED_CSS__', shared_css)
           .replace('__WECHAT_CSS__', css)
           .replace('__OVERRIDES_JS__', overrides_js)
           .replace('__APP_JS__', js))
(here / 'wechat.html').write_text(html, encoding='utf-8')
print('built wechat.html', len(html), 'bytes')
