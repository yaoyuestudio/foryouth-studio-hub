#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把中台里的硬编码字号/字重换成可调令牌（一次性迁移，幂等）。

规则：
  font-size:Npx            -> calc(Npx * var(--fs,1))
  font-size:<10px          -> max(<base>, calc(<base> * var(--fs,1)))   # 小字只放大不缩小
  font-size:calc/clamp(...) -> calc((<原值>) * var(--fs,1))             # 首个小字号同样只放大
  font-weight:N            -> clamp(300, calc(N + var(--fw-shift,0)), 800)
  line-height: 本仓库全是无单位值，不处理。
  font-size:0 / inherit / 百分比 / 已含 var(--fs 的，一律跳过。

用法：
  python3 build-type-tokens.py --dry-run   # 只报计数，不写盘
  python3 build-type-tokens.py             # 落盘
  python3 build-type-tokens.py --check     # 已迁移则退出 0，有残留退出 1
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
FILES = ["console.template.html", "deck.css", "wechat.css", "console.js"]

FS_PAT = re.compile(r"font-size\s*:")
PW_PAT = re.compile(r"font-weight\s*:\s*(\d{3})(?!\d)")
VAL_STOP = ';}"\''
LOCKED = (".ui-x", ".drawer-close", ".dlg-close", ".tp-close", ".x-maxbtn")


def selector_of(text, idx):
    """返回当前声明所在规则的 selector 文本（跨行也能取到）。"""
    brace = text.rfind("{", 0, idx)
    if brace < 0:
        return ""
    prev = text.rfind("}", 0, brace)
    return text[prev + 1: brace]


def _wrap_font_size(value: str):
    """返回替换后的值；None 表示这条不该动。"""
    v = value.strip()
    if not v or "var(--fs" in v:
        return None
    if v.lower().startswith(("inherit", "initial", "unset", "revert")):
        return None
    if re.fullmatch(r"0(?:\.0+)?", v):
        return None
    m_px = re.fullmatch(r"([\d.]+)px", v)
    if m_px:
        num = float(m_px.group(1))
        if num < 10:
            return "max(%s, calc(%s * var(--fs,1)))" % (v, v)
        return "calc(%s * var(--fs,1))" % v
    if "px" in v and re.match(r"^(calc|clamp|min|max)\(", v):
        first = re.search(r"([\d.]+)px", v)
        small = bool(first) and float(first.group(1)) < 10
        if small:
            return "max((%s), calc((%s) * var(--fs,1)))" % (v, v)
        return "calc((%s) * var(--fs,1))" % v
    return None


def convert_font_sizes(text: str):
    out, i, n = [], 0, 0
    while True:
        m = FS_PAT.search(text, i)
        if not m:
            out.append(text[i:])
            break
        out.append(text[i:m.end()])
        j = m.end()
        while j < len(text) and text[j] in " \t":
            j += 1
        start = j
        depth = 0
        while j < len(text):
            c = text[j]
            if depth == 0 and c in VAL_STOP:
                break
            if c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
            j += 1
        raw = text[start:j]
        if any(sel in selector_of(text, m.start()) for sel in LOCKED):
            out.append(raw)
            i = j
            continue
        stripped = raw.strip()
        important = ""
        mm = re.search(r"\s*!important\s*$", stripped)
        body = stripped
        if mm:
            body = stripped[: mm.start()]
            important = " !important"
        new = _wrap_font_size(body)
        if new is None:
            out.append(raw)
        else:
            lead = raw[: len(raw) - len(raw.lstrip())]
            trail = raw[len(raw.rstrip()):]
            out.append(lead + new + important + trail)
            n += 1
        i = j
    return "".join(out), n


def convert_font_weights(text: str):
    n = 0

    def repl(m):
        nonlocal n
        if any(sel in selector_of(text, m.start()) for sel in LOCKED):
            return m.group(0)
        n += 1
        return "font-weight:clamp(300,calc(%s + var(--fw-shift,0)),800)" % m.group(1)

    return PW_PAT.sub(repl, text), n


def process(path: Path, dry: bool):
    src = path.read_text(encoding="utf-8")
    new, fs_n = convert_font_sizes(src)
    new, fw_n = convert_font_weights(new)
    if not dry and new != src:
        path.write_text(new, encoding="utf-8")
    return fs_n, fw_n, new != src


def residual(path: Path):
    """统计还没带 var(--fs) 的 font-size，以及纯数字 font-weight。"""
    src = path.read_text(encoding="utf-8")
    fs = 0
    i = 0
    while True:
        m = FS_PAT.search(src, i)
        if not m:
            break
        j = m.end()
        while j < len(src) and src[j] in " \t":
            j += 1
        start = j
        depth = 0
        while j < len(src):
            c = src[j]
            if depth == 0 and c in VAL_STOP:
                break
            if c == "(":
                depth += 1
            elif c == ")":
                depth -= 1
            j += 1
        val = src[start:j].strip()
        if any(sel in selector_of(src, m.start()) for sel in LOCKED):
            pass
        elif not re.fullmatch(r"0(?:\.0+)?", val) and "var(--fs" not in val:
            fs += 1
        i = j
    fw = sum(
        1 for m in re.finditer(r"font-weight\s*:\s*\d{3}(?!\d)", src)
        if not any(sel in selector_of(src, m.start()) for sel in LOCKED)
    )
    return fs, fw


def main():
    dry = "--dry-run" in sys.argv
    check = "--check" in sys.argv
    total_fs = total_fw = 0
    bad = 0
    for name in FILES:
        p = HERE / name
        if not p.exists():
            print("skip missing %s" % name)
            continue
        if check:
            fs, fw = residual(p)
            total_fs += fs
            total_fw += fw
            if fs or fw:
                bad += 1
                print("残留 %-22s font-size %-3d font-weight %-3d" % (name, fs, fw))
            else:
                print("OK   %-22s 已全部令牌化" % name)
            continue
        fs, fw, changed = process(p, dry)
        total_fs += fs
        total_fw += fw
        print("%-22s font-size %-3d  font-weight %-3d  %s" %
              (name, fs, fw, "待写" if dry and changed else ("已写" if changed else "无变化")))
    if check:
        print("\n合计残留：font-size %d / font-weight %d" % (total_fs, total_fw))
        return 1 if bad else 0
    print("\n合计：font-size %d / font-weight %d%s" %
          (total_fs, total_fw, "（dry-run，未写盘）" if dry else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
