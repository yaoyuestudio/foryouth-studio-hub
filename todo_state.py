#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Photo Studio Hub — AI 待办状态层（2026-12-13）

把 ai-todo.json + schedule-gap.json 的条目按 stableKey 幂等写进飞书「待办表」
（表 ID 由环境变量 PSH_TABLE_TODOS 提供），并把人工点过的状态读回来：

  待办 / 稍后 / 已完成 / 忽略 四态；稍后用 snooze_until（日期）。
  - 已完成：done_at 之后没有新证据 → 不再出现；有新证据 → 自动重开（复现）。
  - 稍后：到 snooze_until 之前不出现，到点自动回「待办」。
  - 忽略：done_at 起 30 天内不出现，之后自动回「待办」。
  - 入库只写 title / due / priority / status / source / source_id / created_at（新行）；
    已有行永不覆盖 status / done_at / note（复现与到期回原态除外，且写审计）。

为什么单独一个文件、而不是塞进 collect.py：
  collect.py 的契约是「只读拉取」；写飞书只走白名单。状态层要读要写，
  放在这里由数据链的 step_ai_todo 显式调用。

用法
  python3 todo_state.py                 # 读 JSON → 同步飞书 → 写 state 文件
  python3 todo_state.py --dry-run       # 只算不写（负控/预演）
  python3 todo_state.py --no-write      # 不写飞书，也不写 state 文件（只打印）
  python3 todo_state.py --now 2026-12-20T10:00   # 模拟时间（验收「稍后到点」）
"""

from __future__ import annotations  # 兼容 /usr/bin/python3 3.9：允许 str | None 注解

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

# ---------------------------------------------------------------- 配置（全部走环境变量）
# 开源版不写死任何私有 ID / 路径。变量清单见 README「环境变量」。


def _env(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    return value.strip() if isinstance(value, str) and value.strip() else default


BASE_TOKEN = _env("PSH_BASE_TOKEN")
TODOS_TABLE = _env("PSH_TABLE_TODOS")  # AI 待办四态表
FEISHU_CLI = _env("PSH_FEISHU_CLI")
CST = timezone(timedelta(hours=8))

CACHE = Path(os.path.expanduser(_env("PSH_CACHE_DIR", "~/.cache/photo-studio-hub")))
AI_JSON = CACHE / "ai-todo.json"
GAP_JSON = CACHE / "schedule-gap.json"
STATE_OUT = CACHE / "ai-todo-state.json"
AUDIT = CACHE / "todo-state-audit.ndjson"

STATUSES = ("待办", "稍后", "已完成", "忽略")
SNOOZE_DEFAULT_DAYS = 3
IGNORE_DAYS = 30


# ---------------------------------------------------------------- 基础工具

def now_cst(fixed: str | None = None) -> datetime:
    if fixed:
        d = datetime.fromisoformat(fixed)
        return d if d.tzinfo else d.replace(tzinfo=CST)
    return datetime.now(CST)


def find_feishu() -> str:
    import shutil
    for candidate in (FEISHU_CLI, os.path.expanduser("~/.local/bin/feishu"), shutil.which("feishu") or "",
                      "/usr/local/bin/feishu", "/opt/homebrew/bin/feishu"):
        if candidate and os.path.exists(candidate):
            return candidate
    raise SystemExit("找不到 feishu CLI：请安装飞书命令行，或用环境变量 PSH_FEISHU_CLI 指向可执行文件。")


def require_config() -> None:
    """缺环境变量时给明确报错（不静默、不拿空 ID 去请求飞书）。"""
    missing = [name for name, value in (
        ("PSH_BASE_TOKEN", BASE_TOKEN),
        ("PSH_TABLE_TODOS", TODOS_TABLE),
    ) if not value]
    if missing:
        raise SystemExit(
            "缺少环境变量 " + "、".join(missing) +
            "（AI 待办状态层需要飞书 Base token + 待办表 ID）。"
            "请先设置后重试；全部变量见 README「环境变量」章节。")


def run_feishu(feishu: str, args: list, timeout: int = 120) -> dict:
    proc = subprocess.run([feishu] + args, capture_output=True, text=True, timeout=timeout)
    raw = (proc.stdout or "").strip()
    try:
        data = json.loads(raw) if raw else {}
    except json.JSONDecodeError:
        data = {}
    if proc.returncode != 0 or (isinstance(data, dict) and data.get("ok") is False):
        err = (data.get("error") or {}) if isinstance(data, dict) else {}
        msg = f"{err.get('code', '')} {err.get('message', '')}".strip() or (proc.stderr or raw)[:300]
        raise RuntimeError(f"feishu {' '.join(args[:2])} 失败：{msg}")
    return data


def first(v):
    if isinstance(v, list):
        return first(v[0]) if v else None
    if isinstance(v, dict):
        return v.get("text") or v.get("name") or v.get("id")
    return v


def iso_date(v) -> str:
    s = str(first(v) or "")
    return s[:10] if len(s) >= 10 else ""


def iso_ms(v) -> int:
    s = str(first(v) or "")
    if not s:
        return 0
    try:
        return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def atomic_write(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=".todo-state-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.unlink(tmp)
            except OSError:
                pass


def audit(entry: dict) -> None:
    try:
        AUDIT.parent.mkdir(parents=True, exist_ok=True)
        with open(AUDIT, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------- 条目

def stable_key(item: dict) -> str:
    """与 build_ai_todo.py / build_schedule_gap.py 同一算法（兜底用）。"""
    import hashlib
    cat = str(item.get("category") or "")
    refs = item.get("refs") or {}
    entity = str(refs.get("username") or "")
    if not entity:
        entity = str(refs.get("retouchId") or refs.get("orderId") or "")
    if not entity:
        entity = str(item.get("who") or "")
    rid = str(refs.get("retouchId") or "")
    oid = str(refs.get("orderId") or "")
    raw = f"{cat}|{entity}|{rid}|{oid}|{item.get('due')}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def priority_code(item: dict) -> str:
    try:
        p = int(item.get("priority") or 0)
    except (TypeError, ValueError):
        p = 0
    return "P1" if p >= 90 else ("P2" if p >= 75 else "P3")


_TIME_RE = re.compile(r"^(\d{2})-(\d{2}) (\d{2}):(\d{2})$")


def evidence_ms(item: dict, today: date) -> int:
    """证据里的时间只有 MM-DD HH:MM（无年份）：按今年推，月份大于今天则算去年。"""
    best = 0
    for ev in (item.get("evidence") or []):
        m = _TIME_RE.match(str((ev or {}).get("time") or ""))
        if not m:
            continue
        mo, dd, hh, mi = (int(x) for x in m.groups())
        year = today.year if mo <= today.month else today.year - 1
        try:
            dt = datetime(year, mo, dd, hh, mi, tzinfo=CST)
        except ValueError:
            continue
        best = max(best, int(dt.timestamp() * 1000))
    return best


def desired(item: dict) -> dict:
    """要写进飞书的新行字段（不含 status/done_at：新行才写 status=待办）。"""
    out = {
        "title": str(item.get("title") or "")[:80],
        "source": "ai_todo",
        "source_id": item["stableKey"],
        "priority": [priority_code(item)],
    }
    due = str(item.get("due") or "")[:10]
    if due:
        out["due"] = due + " 00:00"
    return out


# ---------------------------------------------------------------- 读表

def pull_rows(feishu: str) -> list:
    # 注意：feishu CLI 只允许写 ndjson 到 CWD / /tmp / ~/files；/var/folders 会被拒
    with tempfile.TemporaryDirectory(prefix="todo-state-", dir="/tmp") as tmp:
        out = Path(tmp) / "todos.ndjson"
        run_feishu(feishu, ["base", "+record-list", "--base-token", BASE_TOKEN,
                            "--table-id", TODOS_TABLE, "--format", "ndjson",
                            "--output", str(out), "--overwrite", "--limit", "2000"])
        rows = []
        for line in out.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        return rows


def normalize_row(r: dict) -> dict:
    return {
        "recordId": r.get("record_id") or "",
        "key": str(first(r.get("source_id")) or ""),
        "title": str(first(r.get("title")) or ""),
        "status": str(first(r.get("status")) or ""),
        "source": str(first(r.get("source")) or ""),
        "priority": str(first(r.get("priority")) or ""),
        "due": iso_date(r.get("due")),
        "snoozeUntil": iso_date(r.get("snooze_until")),
        "doneAt": iso_ms(r.get("done_at")),
        "note": str(first(r.get("note")) or ""),
    }


# ---------------------------------------------------------------- 决策

def decide(row: dict, item: dict, now: datetime) -> dict:
    """返回 {visible, reason, patch(要写回飞书的字段), reopened}。"""
    ev_ms = evidence_ms(item, now.date())
    status = row["status"] or "待办"
    if status == "已完成":
        done = row["doneAt"]
        if ev_ms and done and ev_ms > done:
            return {"visible": True, "reason": "reopened-evidence", "reopened": True,
                    "patch": {"status": ["待办"], "done_at": None}}
        return {"visible": False, "reason": "done", "reopened": False, "patch": None}
    if status == "忽略":
        done = row["doneAt"]
        if not done:  # 旧数据没有 done_at：从今天起算 30 天，补写时间戳（自愈）
            return {"visible": False, "reason": "ignored-old", "reopened": False,
                    "patch": {"done_at": int(now.timestamp() * 1000)}}
        if (now.timestamp() * 1000) - done >= IGNORE_DAYS * 86400_000:
            return {"visible": True, "reason": "ignored-expired", "reopened": True,
                    "patch": {"status": ["待办"], "done_at": None}}
        return {"visible": False, "reason": "ignore", "reopened": False, "patch": None}
    if status == "稍后":
        until = row["snoozeUntil"]
        if not until:
            until = (now.date() + timedelta(days=SNOOZE_DEFAULT_DAYS)).isoformat()
            return {"visible": False, "reason": "snoozed-new", "reopened": False,
                    "patch": {"snooze_until": until + " 00:00"}}
        if now.date().isoformat() < until:
            return {"visible": False, "reason": "snoozed", "reopened": False, "patch": None}
        return {"visible": True, "reason": "snooze-due", "reopened": True,
                "patch": {"status": ["待办"], "snooze_until": None}}
    return {"visible": True, "reason": "open", "reopened": False, "patch": None}


# ---------------------------------------------------------------- 主流程

def main() -> int:
    ap = argparse.ArgumentParser(description="AI 待办状态层：stableKey 幂等入库 + 四态回读")
    ap.add_argument("--dry-run", action="store_true", help="只算不写飞书")
    ap.add_argument("--no-write", action="store_true", help="不写飞书、不写 state 文件")
    ap.add_argument("--now", default=None, help="模拟当前时间 YYYY-MM-DDTHH:MM（验收用）")
    ap.add_argument("--limit", type=int, default=0, help="只处理前 N 条（调试用）")
    ap.add_argument("--out", default=str(STATE_OUT))
    args = ap.parse_args()

    if not args.no_write:
        require_config()

    now = now_cst(args.now)
    ai, gap = read_json(AI_JSON), read_json(GAP_JSON)
    items = []
    for src in (gap, ai):
        for it in (src.get("items") or []):
            if isinstance(it, dict):
                items.append(it)
    if args.limit:
        items = items[:args.limit]

    for it in items:
        it["stableKey"] = str(it.get("stableKey") or stable_key(it))

    state = {
        "ok": True,
        "generatedAt": now.isoformat(timespec="seconds"),
        "table": TODOS_TABLE,
        "dryRun": bool(args.dry_run or args.no_write),
        "counts": {"items": len(items), "new": 0, "updated": 0, "written": 0,
                   "visible": 0, "hiddenDone": 0, "hiddenSnooze": 0, "hiddenIgnore": 0,
                   "reopened": 0},
        "reopened": [],
        "records": {},
        "errors": [],
    }

    if args.no_write:
        # 纯预演：不连飞书
        for it in items:
            state["records"][it["stableKey"]] = {"recordId": "", "status": "待办", "snoozeUntil": "",
                                                 "doneAt": 0, "note": "", "hidden": "", "reopened": False}
        state["counts"]["visible"] = len(items)
        print(json.dumps({"ok": True, "noWrite": True, "items": len(items)}, ensure_ascii=False))
        return 0

    feishu = find_feishu()
    rows = [normalize_row(r) for r in pull_rows(feishu)]
    by_key = {}
    for r in rows:
        if r["key"]:
            by_key.setdefault(r["key"], r)

    writes = []  # (recordId|'', fields, why, key)
    for it in items:
        key = it["stableKey"]
        row = by_key.get(key)
        want = desired(it)
        if not row:
            if args.dry_run:
                state["records"][key] = {"recordId": "", "status": "待办", "snoozeUntil": "",
                                         "doneAt": 0, "note": "", "hidden": "", "reopened": False}
                state["counts"]["new"] += 1
                state["counts"]["visible"] += 1
                continue
            writes.append(("", dict(want, status=["待办"], created_at=int(now.timestamp() * 1000)),
                           "insert", key))
            state["records"][key] = {"recordId": "", "status": "待办", "snoozeUntil": "",
                                     "doneAt": 0, "note": "", "hidden": "", "reopened": False}
            state["counts"]["new"] += 1
            state["counts"]["visible"] += 1
            continue

        # 已有行：只补 title/due/priority 的漂移，绝不碰 status/done_at/note
        drift = {}
        if row["title"] != want["title"]:
            drift["title"] = want["title"]
        if row["due"] != want.get("due", "")[:10]:
            drift["due"] = want.get("due") or None
        if row["priority"] != want["priority"][0]:
            drift["priority"] = want["priority"]
        d = decide(row, it, now)
        patch = dict(drift)
        if d["patch"]:
            patch.update(d["patch"])
        hidden = "" if d["visible"] else {"done": "done", "ignore": "ignore",
                                         "snoozed": "snooze", "ignored-old": "ignore",
                                         "snoozed-new": "snooze"}.get(d["reason"], "done")
        state["records"][key] = {
            "recordId": row["recordId"], "status": ("待办" if d["patch"] and d["patch"].get("status") else row["status"]),
            "snoozeUntil": row["snoozeUntil"], "doneAt": row["doneAt"], "note": row["note"],
            "hidden": hidden, "reopened": d["reopened"],
        }
        if d["patch"] and "snooze_until" in d["patch"]:
            state["records"][key]["snoozeUntil"] = str(d["patch"].get("snooze_until") or "")[:10]
        if d["reopened"]:
            state["reopened"].append(key)
            state["counts"]["reopened"] += 1
        if hidden == "done":
            state["counts"]["hiddenDone"] += 1
        elif hidden == "snooze":
            state["counts"]["hiddenSnooze"] += 1
            if not state["records"][key]["snoozeUntil"]:
                state["records"][key]["snoozeUntil"] = str(patch.get("snooze_until") or "")[:10]
        elif hidden == "ignore":
            state["counts"]["hiddenIgnore"] += 1
        else:
            state["counts"]["visible"] += 1
        if patch:
            writes.append((row["recordId"], patch, d["reason"], key))
            state["counts"]["updated"] += 1

    if args.dry_run:
        state["records"] = state["records"]
        print(json.dumps({"ok": True, "dryRun": True, "counts": state["counts"],
                          "writes": len(writes)}, ensure_ascii=False))
        return 0

    # 落库（一条一条写；失败即停，state 标 ok=false，UI 不假装成功）
    for record_id, fields, why, key in writes:
        cmd = ["base", "+record-upsert", "--base-token", BASE_TOKEN, "--table-id", TODOS_TABLE,
               "--json", json.dumps(fields, ensure_ascii=False)]
        if record_id:
            cmd += ["--record-id", record_id]
        try:
            res = run_feishu(feishu, cmd)
        except Exception as exc:  # noqa: BLE001
            state["ok"] = False
            state["errors"].append({"key": key, "recordId": record_id, "why": why, "error": str(exc)[:300]})
            audit({"ts": now.isoformat(timespec="seconds"), "key": key, "recordId": record_id,
                   "why": why, "fields": fields, "result": "write-failed", "error": str(exc)[:300]})
            break
        rid = ""
        try:
            rid = ((res.get("data") or {}).get("record") or {}).get("record_id_list", [""])[0]
        except (AttributeError, IndexError, TypeError):
            rid = ""
        if rid and not record_id:
            state["records"][key]["recordId"] = rid
        state["counts"]["written"] += 1
        audit({"ts": now.isoformat(timespec="seconds"), "key": key, "recordId": record_id or rid,
               "why": why, "fields": fields, "result": "ok"})

    # 写后读回：只核对本次动过的行（飞书写后读有秒级延迟，重试 2 次）
    touched = {}
    for _rid, _f, _why, k in writes:
        rec = state["records"].get(k) or {}
        if rec.get("recordId"):
            touched[k] = rec
    if touched and state["ok"]:
        mismatch = []
        for attempt in range(2):
            rows2 = {normalize_row(r)["key"]: normalize_row(r) for r in pull_rows(feishu)}
            mismatch = []
            for key, rec in touched.items():
                row2 = rows2.get(key)
                if not row2:
                    mismatch.append({"key": key, "field": "row", "expect": "存在", "actual": "缺失"})
                    continue
                if row2["status"] != rec["status"]:
                    mismatch.append({"key": key, "field": "status", "expect": rec["status"], "actual": row2["status"]})
                if rec["snoozeUntil"] and row2["snoozeUntil"] != rec["snoozeUntil"]:
                    mismatch.append({"key": key, "field": "snooze_until", "expect": rec["snoozeUntil"],
                                     "actual": row2["snoozeUntil"]})
            if not mismatch:
                break
            time.sleep(1.5)
        state["verify"] = {"checked": len(touched), "mismatch": mismatch[:10]}
        if mismatch:
            state["ok"] = False
            state["errors"].append({"where": "readback", "mismatch": mismatch[:10]})

    atomic_write(Path(args.out).expanduser(), state)
    print(json.dumps({"ok": state["ok"], "generatedAt": state["generatedAt"],
                      "counts": state["counts"], "errors": state["errors"][:3],
                      "stateFile": str(Path(args.out).expanduser())}, ensure_ascii=False))
    return 0 if state["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
