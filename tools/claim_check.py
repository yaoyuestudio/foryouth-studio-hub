#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""R4 声明校验（T-H，2026-12-10）

为什么要它：P1-3 / P1-4 / P2-1 的根因是「archidx、selftest、exit、更新时间全靠手抄，抄错无人核」。
这里只校 4 类声明，且要求数字能在 evidence/ 里找到出处：

  1. archidx  x 条 · y 错 · z 警         （或「x 错 z 警」写法）
  2. selftest n/m                        （或「n/m（…红）」）
  3. exit N / EXIT=N / REAL_EXIT=N
  4. 文档「更新 YYYY-MM-DD HH:MM」       （不许晚于当前时间）

用法：
  python3 tools/claim_check.py <md ...> [--evidence DIR] [--json]

退出码：0 全过 / 1 有假声明 / 2 用法错
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

CLAIM_ARCHIDX = re.compile(r"(\d+)\s*条记录[^\n]{0,20}?(\d+)\s*(?:个)?错误[^\n]{0,12}?(\d+)\s*(?:条)?警告")
CLAIM_ARCHIDX2 = re.compile(r"archidx[^\n]{0,40}?(\d+)\s*错\s*(\d+)\s*警")
CLAIM_ARCHIDX_SLASH = re.compile(r"archidx[^\n]{0,40}?\b(\d+)/(\d+)\b")
CLAIM_SELFTEST = re.compile(r"(?:selftest|自测)[^\n]{0,20}?(\d+)\s*/\s*(\d+)", re.I)
CLAIM_EXIT = re.compile(r"(?:REAL_)?(?:EXIT|exit)\s*[=:：]\s*(\d+)")
CLAIM_UPDATE = re.compile(r"更新\s*(20\d{2}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})")


def evidence_blob(ev_dir: Path) -> str:
    if not ev_dir.exists():
        return ""
    parts = []
    for p in sorted(ev_dir.rglob("*")):
        if p.is_file() and p.suffix.lower() in {".txt", ".md", ".json", ".log", ".jsonl", ".csv"}:
            try:
                parts.append(p.read_text(encoding="utf-8", errors="replace"))
            except Exception:  # noqa: BLE001
                pass
    return "\n".join(parts)


SKIP_MARKERS = ("负控", "反例", "注入", "假数字", "counterexample", "期望 exit", "必须 exit")


def check_file(path: Path, blob: str, now: datetime):
    """只校「声明」；负控/反例行（含 SKIP_MARKERS）是测试描述，不是对外声明，跳过。"""
    raw_lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    text = "\n".join(l for l in raw_lines if not any(m in l for m in SKIP_MARKERS))
    fails, passes = [], []

    for m in CLAIM_ARCHIDX_SLASH.finditer(text):
        fails.append(f"archidx 用「x/y」记数（{m.group(0).strip()}）——P1-3 的写法，改成「N 条 · 0 错 0 警」并给 evidence 出处")

    for m in CLAIM_ARCHIDX.finditer(text):
        total, err = m.group(1), m.group(2)
        needles = [f"检查 {total} 条记录", f"{err} 错误"]
        if all(n in blob for n in needles):
            passes.append(f"archidx 声明 {total} 条 / {err} 错（evidence 有出处）")
        else:
            fails.append(f"archidx 声明「{m.group(0)}」在 evidence 里找不到出处")

    for m in CLAIM_ARCHIDX2.finditer(text):
        e, w = m.group(1), m.group(2)
        needles = [f"{e} 错误 · {w} 警告", f"{e} 错 {w} 警", f"{e} 错误"]
        if all(n in blob for n in needles):
            passes.append(f"archidx 声明 {e} 错 {w} 警（evidence 有出处）")
        else:
            fails.append(f"archidx 声明「{m.group(0)}」在 evidence 里找不到出处")

    for m in CLAIM_SELFTEST.finditer(text):
        n, total = m.group(1), m.group(2)
        structured = re.search(r'"pass"\s*:\s*' + re.escape(n) + r'\b', blob) or re.search(
            r'"total"\s*:\s*' + re.escape(total) + r'\b[^}]{0,80}?"pass"\s*:\s*' + re.escape(n) + r'\b', blob)
        if structured:
            passes.append(f"selftest 声明 {n}/{total}（evidence 有出处）")
        else:
            fails.append(f"selftest 声明 {n}/{total} 在 evidence 里找不到出处")

    exit_seen = 0
    for m in CLAIM_EXIT.finditer(text):
        v = m.group(1)
        exit_seen += 1
        needles = [f"EXIT={v}", f"EXIT = {v}", f"REAL_EXIT={v}", f"exit {v}", f"exit {v} ", f"EXIT：{v}", f"EXIT={v}（"]
        if any(x in blob for x in needles):
            passes.append(f"exit 声明 {v}（evidence 有出处）")
        else:
            fails.append(f"exit 声明「{m.group(0)}」在 evidence 里找不到出处")
    if exit_seen == 0:
        passes.append("无 exit 声明")

    for m in CLAIM_UPDATE.finditer(text):
        try:
            dt = datetime(int(m.group(1)[:4]), int(m.group(1)[5:7]), int(m.group(1)[8:10]),
                          int(m.group(2)), int(m.group(3)))
        except ValueError:
            fails.append(f"更新 时间非法：{m.group(0)}")
            continue
        if dt > now + timedelta(minutes=10):
            fails.append(f"更新 时间在未来：{dt:%Y-%m-%d %H:%M} > 现在 {now:%Y-%m-%d %H:%M}")
        else:
            passes.append(f"更新 时间 {dt:%Y-%m-%d %H:%M} 不晚于现在")

    return passes, fails


def main() -> int:
    ap = argparse.ArgumentParser(prog="claim_check", description="R4 声明校验（4 类：archidx / selftest / exit / 更新时间）")
    ap.add_argument("files", nargs="+", help="要校验的 md 文件")
    ap.add_argument("--evidence", default="evidence", help="证据目录（默认当前目录下 evidence/）")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--quiet", action="store_true", help="只报失败")
    a = ap.parse_args()

    ev = Path(a.evidence)
    blob = evidence_blob(ev)
    if not blob:
        print(f"✗ 证据目录为空或不存在：{ev.resolve()}", file=sys.stderr)
        return 1

    now = datetime.now()
    all_pass, all_fail = [], []
    for f in a.files:
        p = Path(f)
        if not p.exists():
            all_fail.append(f"{f}：文件不存在")
            continue
        ps, fs = check_file(p, blob, now)
        all_pass += [f"{p.name}: " + x for x in ps]
        all_fail += [f"{p.name}: " + x for x in fs]

    if a.json:
        print(json.dumps({"ok": not all_fail, "pass": len(all_pass), "fail": all_fail}, ensure_ascii=False, indent=2))
    else:
        if not a.quiet:
            for x in all_pass:
                print("  ✓ " + x)
        for x in all_fail:
            print("  ✗ " + x)
        print(f"声明校验：{len(all_pass)} 条有出处 · {len(all_fail)} 条无出处")
    return 0 if not all_fail else 1


if __name__ == "__main__":
    raise SystemExit(main())
