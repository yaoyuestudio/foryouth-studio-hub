#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Photo Studio Hub — 飞书快照拉取器（只读读取；写回由 Host 白名单处理）

给 DSH 控制台面板供数。定位是「一屏集中核心数据 + 今天该干什么」，
不是 BI 大屏：只留主理人决策需要的数字，其余不显示。

只读读取、不写飞书；写回由 Host 的 write 端点按白名单处理。飞书为主，本地缓存兜底。

用法
  python3 collect.py
  python3 collect.py --out PATH --quiet
"""

import argparse
import json
import math
import re
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

# ---------------------------------------------------------------- 常量

# ---------------------------------------------------------------- 配置（全部走环境变量）
# 开源版不写死任何私有 ID / 路径。变量清单见 README「环境变量」。
# 缺配置时抛 FatalPullError（硬失败 + 明确文案），禁止静默回落旧缓存。


def _env(name, default=""):
    value = os.environ.get(name)
    return value.strip() if isinstance(value, str) and value.strip() else default


CACHE_DIR = Path(os.path.expanduser(_env("PSH_CACHE_DIR", "~/.cache/photo-studio-hub")))

BASE_TOKEN = _env("PSH_BASE_TOKEN")
TABLES = {
    "orders": _env("PSH_TABLE_ORDERS"),      # 档期表（逐单，钱都在这）— 必填
    "leads": _env("PSH_TABLE_LEADS"),        # 咨询漏斗（可选，缺省跳过）
    "retouch": _env("PSH_TABLE_RETOUCH"),    # 修图进度 — 必填
    "partners": _env("PSH_TABLE_PARTNERS"),  # 往来/合作商（可选）
    "customers": _env("PSH_TABLE_CUSTOMERS"),# 客资（可选）
}
TODOS_TABLE = _env("PSH_TABLE_TODOS")        # AI 待办四态（可选）
TABLE_ENV = {
    "orders": "PSH_TABLE_ORDERS",
    "leads": "PSH_TABLE_LEADS",
    "retouch": "PSH_TABLE_RETOUCH",
    "partners": "PSH_TABLE_PARTNERS",
    "customers": "PSH_TABLE_CUSTOMERS",
    "todos": "PSH_TABLE_TODOS",
}

# 工作区 / Python 解释器：只给「复制命令」用；不设也能跑，只是命令里带占位符。
WORKSPACE = _env("PSH_WORKSPACE")
PYTHON = _env("PSH_PYTHON", "python3")
FEISHU_CLI = _env("PSH_FEISHU_CLI")

ORDER_FIELDS = [
    "⏰档期", "💰成交价", "🆘营业净额", "付款状态", "类别", "订单状态",
    "📸主拍", "品牌.机位", "定金", "余款💰", "📝签约.费", "￥订单时间￥",
    "下单|推荐", "接单|对接", "流程", "拍摄人员", "拍摄备注", "付款备注",
    "费用状态1️⃣", "费用状态2️⃣", "👰🤵新人信息", "❤️合作商GB",
]
PARTNER_FIELDS = ["❤️合作商", "类型", "老板", "电话"]
# 咨询状态：历史表字段名里夹着三个退格符（\x08），新表难以复刻；这里两种名字都请求，
# lark-cli 会忽略不存在的列，因此旧表（带退格）和新表（「咨询状态」）都能取到值。
LEAD_FIELDS = ["咨询状态", "咨询\x08\x08\x08状态", "填表日期", "来源类别", "咨询人", "沟通渠道", "咨询档位", "最后活动时间"]
RETOUCH_FIELDS = ["⏰档期", "类别", "📸主拍", "💯修图进度", "备注", "⏰最终完成时间", "📅约定交付日", "催片次数", "🆘A.B盘", "🆘百度云盘", "🆘服务器", "archived"]

DEFAULT_OUT = CACHE_DIR / "snapshot.json"
CST = timezone(timedelta(hours=8))

PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
# 只在这些「可能夹带手机号」的文本字段里打码；username/wxid 绝不能动，否则跨表匹配会坏
PHONE_TEXT_FIELDS = {"phone", "client", "name", "contact", "lastMsg", "note", "summary", "boss", "title"}


def _atomic_write_json(path, payload, mode=0o600):
    """快照原子写：先写同目录 tmp，再 os.replace；避免读到半份 JSON。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".tmp-{os.getpid()}")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(payload, ensure_ascii=False, indent=2))
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def mask_phones(snap, store_path):
    """全量手机号挪到本机 600 小库；快照里所有字符串中的 11 位号一律打码（A2）。

    不只处理 phone 字段：客户备注名、订单 client 字段里也会夹带手机号。
    """
    store = {
        "updatedAt": datetime.now(CST).isoformat(timespec="seconds"),
        "items": [],
        "byName": {},
        "byRecordId": {},
    }
    seen = {}

    def record(num, node):
        if num in seen:
            return
        name = str((node or {}).get("name") or "")
        rid = str((node or {}).get("feishuRecordId") or (node or {}).get("recordId")
                  or (node or {}).get("partnerId") or "")
        seen[num] = True
        store["items"].append({"name": name, "recordId": rid, "phone": num})
        if name and name not in store["byName"]:
            store["byName"][name] = num
        if rid and rid not in store["byRecordId"]:
            store["byRecordId"][rid] = num

    def mask_one(num):
        return num[:3] + "****" + num[-4:]

    def walk(node):
        if isinstance(node, dict):
            for k, v in list(node.items()):
                if isinstance(v, str) and k in PHONE_TEXT_FIELDS:
                    hits = PHONE_RE.findall(v)
                    if hits:
                        for h in hits:
                            record(h, node)
                        node[k] = PHONE_RE.sub(lambda m: mask_one(m.group(0)), v)
                else:
                    walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(snap)
    snap["privacy"] = {
        "phonesMasked": True,
        "phoneStore": store_path.name if isinstance(store_path, Path) else str(store_path),
        "maskedCount": len(seen),
    }
    _atomic_write_json(store_path, store, mode=0o600)
    return len(seen)


SETTLED_STATUS = {"已付余款", "已付全款"}
FREE_STATUS = {"友情赞助"}
# 退单：保留历史行，但不占档期、不计营收、不进应收/催款（issue #1-02）
VOID_ORDER_STATUS = {"退单"}
# 付款状态写明「未付定金」→ 定金未收；其余未结清单按「定金」字段视为已收（封顶成交价）
UNPAID_DEPOSIT_STATUS = "未付定金"

# 主理人口径：婚庆/活动为主，二销（加片/打印）不适用，所以不计算、不展示
UPCOMING_DAYS = 14
COLLECT_AGED = 30      # 未结清超过几天算「该催」
RETOUCH_AGED = 30      # 品类未知/无约定时的最后兜底周期；不再作为所有单的超期线
# 各品类默认交付周期（无约定日期时用；按自己的业务改）
RETOUCH_DUE_DEFAULTS = {
    "婚礼": 45,
    "场布": 7,
    "活动": 7,
    "亲子": 15, "孕宴": 15, "亲子.孕宴": 15,
    "求婚": 7, "领证": 7, "订婚": 7,
    "婚纱照": 30, "写真": 30,
}
RETOUCH_SOON_DAYS = 7  # 到期前多少天进「即将到期」提醒
# 活动拍完即交付，不进修图队列（2026-12-11 主理人定）；婚纱.旅拍同理，已完成的不计缺行
RETOUCH_SKIP_CATEGORIES = {"活动"}

# 增长口径：月均场次目标。下面是**示例默认值**，请按自己的实际目标改，
# 或用环境变量 PSH_MONTHLY_TARGET 覆盖（60 天目标 = 月目标 × 2）。
MONTHLY_TARGET = int(_env("PSH_MONTHLY_TARGET", "18"))
TARGET_60D = MONTHLY_TARGET * 2

# 年度口径（示例默认值，可用 PSH_TARGET_TEAM / PSH_TARGET_NET 覆盖）：
#   ① 团队年度目标 = 进度块「团队年度目标」，target 700000，口径是当年「💰成交价」合计（SUM）。
#   ② 年度目标完成度 = 环形块，target 500000，口径是当年「🆘营业净额」合计（净额，非成交价）。
#   ③ 倒计时 = 同盘「2026 倒计时」块，节点 2026-12-31 00:00（飞书按月=30天拆「月/天/时/分/秒」）。
ANNUAL_TARGET_TEAM = int(_env("PSH_TARGET_TEAM", "700000"))
ANNUAL_TARGET_NET = int(_env("PSH_TARGET_NET", "500000"))
SILENT_DAYS = 90       # 渠道多久没出单算「沉默」
SILENT_MIN_ORDERS = 3  # 历史至少几单才值得维护
PLATFORM_KEYS = ("小红书", "抖音", "视频号", "大众点评", "美团", "微博", "B站", "快手")
PLACEHOLDER_REFS = {"1", "", "无", "—", "朋友推荐"}  # 占位/无法归因，不进渠道榜

# ---------------------------------------------------------------- 工具

class FatalPullError(RuntimeError):
    """配置类错误（BASE_TOKEN/表 ID/权限）：必须硬失败，禁止回落旧缓存。"""


class MissingConfigError(FatalPullError):
    """缺少环境变量。可选表可以降级跳过；必填表（orders）照样硬失败。"""


FATAL_PULL_RE = re.compile(
    r"NOTEXIST|NOT_FOUND|not found|invalid.*token|token.*invalid|91402|1004|1254|"
    r"permission denied|forbidden|unauthorized", re.I)


def validate_base(feishu):
    """拉表前先验证 BASE_TOKEN；错误必须明确报出，不能静默用旧缓存。"""
    if not BASE_TOKEN:
        raise FatalPullError(
            "缺少环境变量 PSH_BASE_TOKEN（飞书多维表格 Base token）。"
            "请先设置该变量后重试；全部变量见 README「环境变量」章节。")
    proc = subprocess.run(
        [feishu, "base", "+base-get", "--base-token", BASE_TOKEN, "--format", "json"],
        capture_output=True, text=True, timeout=60)
    raw = (proc.stdout or proc.stderr or "").strip()
    data = None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        pass
    if proc.returncode == 0 and isinstance(data, dict) and data.get("ok") is not False:
        return
    err = (data or {}).get("error") or {} if isinstance(data, dict) else {}
    msg = f"{err.get('code', '')} {err.get('message', '')}".strip() or raw[:300] or f"exit {proc.returncode}"
    raise FatalPullError(f"BASE_TOKEN 预检失败（{BASE_TOKEN[:6]}…）：{msg}")


def find_feishu():
    for candidate in (
        FEISHU_CLI,
        os.path.expanduser("~/.local/bin/feishu"),
        shutil.which("feishu") or "",
        "/usr/local/bin/feishu",
        "/opt/homebrew/bin/feishu",
    ):
        if candidate and os.path.exists(candidate):
            return candidate
    raise FatalPullError(
        "找不到 feishu CLI。请安装飞书命令行，或用环境变量 PSH_FEISHU_CLI 指向可执行文件。")


def pull_table(feishu, table_id, fields, tmpdir, alias):
    if not table_id:
        env_name = TABLE_ENV.get(alias, "PSH_TABLE_" + alias.upper())
        raise MissingConfigError(
            f"缺少环境变量 {env_name}（{alias} 表 ID）。"
            f"请先设置该变量后重试；全部变量见 README「环境变量」章节。")
    out_path = Path(tmpdir) / f"{alias}.ndjson"
    cmd = [feishu, "base", "+record-list",
           "--base-token", BASE_TOKEN, "--table-id", table_id,
           "--format", "ndjson", "--output", str(out_path),
           "--overwrite", "--limit", "2000"]
    for f in fields:
        cmd += ["--field-id", f]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0 or not out_path.exists():
        msg = (proc.stderr or proc.stdout or "").strip()
        if FATAL_PULL_RE.search(msg):
            raise FatalPullError(f"{alias} 拉取失败（BASE_TOKEN/表 ID 可能无效）：{msg[:300]}")
        raise RuntimeError(f"{alias} 拉取失败: {msg[:400]}")
    rows = []
    for line in out_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return rows


def cell_list(v):
    if isinstance(v, list):
        out = []
        for x in v:
            c = cell(x)
            if c:
                out.append(str(c))
        return out
    c = cell(v)
    return [str(c)] if c else []


def cell(v):
    if v is None:
        return None
    if isinstance(v, list):
        if not v:
            return None
        first = v[0]
        if isinstance(first, dict):
            return first.get("text") or first.get("name") or first.get("id")
        return str(first)
    if isinstance(v, dict):
        return v.get("text") or v.get("name") or v.get("value")
    return v


def num(v):
    v = cell(v)
    if v is None or v == "":
        return 0.0
    try:
        return float(str(v).replace(",", "").replace("¥", "").strip())
    except ValueError:
        return 0.0


def day(v):
    v = cell(v)
    if not v:
        return None
    s = str(v)
    return s[:10] if len(s) >= 10 else None


def order_void(raw):
    """订单状态=退单 → True。历史行保留，但不参与经营统计。"""
    return str(cell(raw.get("订单状态")) or "").strip() in VOID_ORDER_STATUS


def received_deposit(o):
    """已收定金：退单/免单/已结清不参与；状态含「未付定金」→ 0；其余按「定金」字段。"""
    if o.get("void") or o.get("free") or o.get("settled"):
        return 0.0
    if UNPAID_DEPOSIT_STATUS in str(o.get("pay") or ""):
        return 0.0
    return max(0.0, min(float(o.get("price") or 0), float(o.get("deposit") or 0)))


def outstanding_amount(o):
    """应收 = 成交价 − 已收定金（唯一口径；issue #1-01）。退单/免单/已结清 → 0。"""
    if o.get("void") or o.get("free") or o.get("settled"):
        return 0.0
    return max(0.0, float(o.get("price") or 0) - received_deposit(o))


def money(x):
    return int(round(x))


def pct(a, b):
    return round(a / b, 4) if b else 0.0


def median(values):
    """中位数：偶数样本取中间两项均值（issue #1-12）。"""
    s = sorted(values or [])
    n = len(s)
    if not n:
        return None
    if n % 2:
        return s[n // 2]
    m = (s[n // 2 - 1] + s[n // 2]) / 2
    return int(m) if float(m).is_integer() else m


def days_between(a, b):
    try:
        return (datetime.fromisoformat(b).date() - datetime.fromisoformat(a).date()).days
    except (ValueError, TypeError):
        return None


def top(counter, limit=12):
    return [{"label": k, "value": v} for k, v in
            sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))[:limit]]


def short_id(rid):
    """record_id 取尾部 6 位，用于在面板上区分同一天同金额的单，不暴露完整 id。"""
    return (rid or "")[-6:]


# ---------------------------------------------------------------- 聚合

DUE_RE = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$"
)


def truthy(v):
    if isinstance(v, bool):
        return v
    return str(v or "").strip().lower() in ("1", "true", "yes", "y", "是", "已归档")


def is_done_progress(progress):
    """5.* / 完成 = 已完成；6.返修中 不算完成。"""
    p = str(progress or "").strip()
    if not p or p == "未填":
        return False
    return p.startswith("5") or ("完成" in p and "未完成" not in p)


def parse_due(raw):
    """严格解析交付日期：只认 YYYY-MM-DD（允许飞书 datetime 的 ISO 带时刻）。
    返回 (YYYY-MM-DD, "") 或 (None, 错误原因)。非法值绝不静默当空。"""
    s = str(raw or "").strip()
    if not s:
        return None, ""
    m = DUE_RE.match(s)
    if not m:
        return None, f"日期格式非法：{s}（只认 YYYY-MM-DD）"
    try:
        d = datetime.strptime(f"{m.group(1)}-{m.group(2)}-{m.group(3)}", "%Y-%m-%d").date()
    except ValueError:
        return None, f"日期不存在：{s}"
    return d.isoformat(), ""


def compute_retouch(retouch_raw, orders, today):
    """修图交付日：约定优先；无约定=档期+品类默认；排除已完成(5.*)与已归档。
    返回 (all, overdue, soon, invalid)。overdue 只含 active 且 due < today。"""
    today_s = today.isoformat()
    # 同日订单类别唯一时，补修图表里空着的类别（10-11/10-29/11-15 实测可补）
    day_cats = {}
    for o in orders or []:
        if o.get("day") and o.get("category") and o["category"] != "—":
            day_cats.setdefault(o["day"], set()).add(o["category"])

    all_rows, invalid = [], []
    for r in retouch_raw or []:
        d = day(r.get("⏰档期"))
        if not d:
            continue
        aged = days_between(d, today_s)
        cat = cell(r.get("类别")) or ""
        if not cat or cat == "—":
            cats = day_cats.get(d) or set()
            if len(cats) == 1:
                cat = next(iter(cats))
        cat = cat or "—"
        default_days = RETOUCH_DUE_DEFAULTS.get(cat, RETOUCH_AGED)

        raw_due = cell(r.get("📅约定交付日")) or ""
        promise, err = parse_due(raw_due)
        if err:
            invalid.append({
                "recordId": r.get("record_id"), "day": d, "category": cat,
                "raw": raw_due, "error": err,
            })
        if promise:
            due_s, due_source = promise, "promise"
        else:
            try:
                due_s = (datetime.strptime(d, "%Y-%m-%d").date()
                         + timedelta(days=default_days)).isoformat()
            except ValueError:
                due_s = ""
            due_source = "推算"
        due_in_days = days_between(today_s, due_s) if due_s else None

        progress = cell(r.get("💯修图进度")) or "未填"
        done = is_done_progress(progress)
        archived = truthy(r.get("archived"))
        applicable = cat not in RETOUCH_SKIP_CATEGORIES
        pending_shoot = d > today_s
        active = applicable and not done and not archived and not pending_shoot
        all_rows.append({
            "id": short_id(r.get("record_id")),
            "recordId": r.get("record_id"),
            "day": d,
            "aged": aged,
            "category": cat,
            "photo": cell(r.get("📸主拍")) or "—",
            "progress": progress,
            "note": cell(r.get("备注")) or "",
            # due 是「约定/推算交付日」，不是实际完成时间；实际完成在 doneAt
            "due": due_s,
            "due_source": due_source,
            "due_in_days": due_in_days,
            "due_invalid": bool(err),
            "due_raw": raw_due,
            "due_error": err,
            "defaultDays": default_days,
            "done": done,
            "archived": archived,
            "retouchApplicable": applicable,
            "pendingShoot": pending_shoot,
            "active": active,
            "doneAt": cell(r.get("⏰最终完成时间")) or "",
            "urge": cell(r.get("催片次数")) or "",
            "baidu": cell(r.get("🆘百度云盘")) or "",
            "server": cell(r.get("🆘服务器")) or "",
        })

    all_rows.sort(key=lambda x: (
        0 if x["active"] else 1,
        x["due_in_days"] if x["due_in_days"] is not None else 9999,
        -(x["aged"] or -9999),
        x["day"],
    ))
    overdue = [x for x in all_rows
               if x["active"] and x["due_in_days"] is not None and x["due_in_days"] < 0]
    soon = [x for x in all_rows
            if x["active"] and x["due_in_days"] is not None
            and 0 <= x["due_in_days"] <= RETOUCH_SOON_DAYS]
    invalid_active = [x for x in all_rows if x["active"] and x["due_invalid"]]
    return all_rows, overdue, soon, invalid_active


def build(orders_raw, leads_raw, retouch_raw, warn,
          customers_raw=None, customers_reason="", partners_raw=None):
    today = datetime.now(CST).date()
    today_s = today.isoformat()

    orders = []
    for r in orders_raw:
        d = day(r.get("⏰档期"))
        status = cell(r.get("付款状态"))
        order_status = cell(r.get("订单状态"))
        price = num(r.get("💰成交价"))
        deposit = num(r.get("定金"))
        settled = status in SETTLED_STATUS if status else False
        free = status in FREE_STATUS
        orders.append({
            "id": short_id(r.get("record_id")),
            "recordId": r.get("record_id"),
            "day": d,
            "year": int(d[:4]) if d else None,
            "month": d[:7] if d else None,
            "price": price,
            "net": num(r.get("🆘营业净额")),
            "pay": status,
            "settled": settled,
            "free": free,
            "category": cell(r.get("类别")),
            "orderStatus": order_status,
            "void": order_status in VOID_ORDER_STATUS,
            "photographer": cell(r.get("📸主拍")),
            "rig": cell(r.get("品牌.机位")),
            "deposit": deposit,
            "ref": cell(r.get("下单|推荐")),
            "handler": cell(r.get("接单|对接")),
            "orderDay": day(r.get("￥订单时间￥")),
            "flow": cell(r.get("流程")),
            "team": cell_list(r.get("拍摄人员")),
            "note": cell(r.get("拍摄备注")) or "",
            "payNote": cell(r.get("付款备注")) or "",
            "feeState": cell(r.get("费用状态1️⃣")) or "",
            "feeState2": cell(r.get("费用状态2️⃣")) or "",
            "client": cell(r.get("👰🤵新人信息")) or "",
        })

    # 已收定金 / 未收金额：所有金额口径（营收、应收、账龄、催款、回款预测）都从这里取
    for o in orders:
        o["receivedDeposit"] = money(received_deposit(o))
        o["outstanding"] = money(outstanding_amount(o))

    # 退单保留在 orders 历史里，但经营统计（营收 / 档期 / 应收 / 渠道）只看有效单。
    active_orders = [o for o in orders if not o["void"]]

    total_price = sum(o["price"] for o in active_orders)
    total_net = sum(o["net"] for o in active_orders)
    this_month = today_s[:7]
    this_year = today_s[:4]

    # 今年 / 本月
    y_orders = [o for o in active_orders if o["year"] and str(o["year"]) == this_year]
    m_orders = [o for o in active_orders if o["month"] == this_month]
    y_rev = sum(o["price"] for o in y_orders)
    y_net = sum(o["net"] for o in y_orders)
    m_rev = sum(o["price"] for o in m_orders)

    # 应收：未结清、非免单、非退单，且未收部分 > 0（成交价 − 已收定金）
    unsettled = [o for o in active_orders
                 if not o["settled"] and not o["free"] and o["outstanding"] > 0]
    unsettled_amount = sum(o["outstanding"] for o in unsettled)

    def aged(o):
        if not o["day"]:
            return None
        return days_between(o["day"], today_s)

    # 账龄分桶
    buckets = {"未到期": [0, 0.0], "0-30天": [0, 0.0], "31-60天": [0, 0.0],
               "61-89天": [0, 0.0], "90天以上": [0, 0.0], "无档期日": [0, 0.0]}
    for o in unsettled:
        d = aged(o)
        if d is None:
            k = "无档期日"
        elif d < 0:
            k = "未到期"
        elif d <= 30:
            k = "0-30天"
        elif d <= 60:
            k = "31-60天"
        elif d < 90:
            k = "61-89天"
        else:
            # 第 90 天起统一归「90天以上」，与现金页「90+」筛选（aged >= 90）一致（issue #1-09）。
            k = "90天以上"
        buckets[k][0] += 1
        buckets[k][1] += o["outstanding"]

    # ---- 行动 1：该催的款（已过档期 30 天以上且未结清），按金额倒序
    collect = []
    for o in unsettled:
        d = aged(o)
        if d is None or d <= COLLECT_AGED:
            continue
        collect.append({
            "id": o["id"], "recordId": o["recordId"], "day": o["day"], "aged": d,
            "amount": money(o["outstanding"]), "price": money(o["price"]),
            "receivedDeposit": o["receivedDeposit"], "category": o["category"],
            "pay": o["pay"] or "未填", "photo": o["photographer"] or "—",
            "payNote": o["payNote"], "client": o["client"],
        })
    collect.sort(key=lambda x: (-x["amount"], -x["aged"]))
    collect_amount = sum(c["amount"] for c in collect)

    # ---- 行动 2：修图交付（约定日期优先；无约定按品类默认推算）
    retouch_all, retouch, retouch_soon, retouch_invalid = compute_retouch(
        retouch_raw, active_orders, today)

    # ---- 行动 3：未来档期
    upcoming = []
    for o in active_orders:
        if not o["day"] or o["day"] < today_s:
            continue
        nd = days_between(today_s, o["day"])
        if nd is None or nd > UPCOMING_DAYS:
            continue
        upcoming.append({
            "id": o["id"], "recordId": o["recordId"], "day": o["day"], "inDays": nd,
            "amount": money(o["price"]), "category": o["category"],
            "photo": o["photographer"] or "—", "pay": o["pay"] or "未填",
            "deposit": money(o["deposit"]),
            "receivedDeposit": o["receivedDeposit"], "outstanding": money(o["outstanding"]),
        })
    upcoming.sort(key=lambda x: x["inDays"])

    # ---- 行动 4：漏网检查（三件套一链 / 相对时间轴的断点）
    gaps = []
    # 已付全款/已结清、免单、退单不提醒收定金（issue #1-03）
    no_deposit = [o for o in orders
                  if not o["void"] and not o["settled"] and not o["free"]
                  and o["day"] and today_s <= o["day"] <= (today + timedelta(days=UPCOMING_DAYS)).isoformat()
                  and o["receivedDeposit"] == 0 and o["price"] > 0]
    if no_deposit:
        gaps.append({"kind": "deposit", "label": "未来档期但没收定金",
                     "count": len(no_deposit), "amount": money(sum(o["outstanding"] for o in no_deposit))})
    shot_unpaid = [o for o in unsettled if o["day"] and o["day"] < today_s]
    if shot_unpaid:
        gaps.append({"kind": "unpaid", "label": "已拍完但没结清",
                     "count": len(shot_unpaid), "amount": money(sum(o["outstanding"] for o in shot_unpaid))})
    no_date = [o for o in unsettled if not o["day"]]
    if no_date:
        gaps.append({"kind": "nodate", "label": "未结清但没档期日",
                     "count": len(no_date), "amount": money(sum(o["outstanding"] for o in no_date))})

    # ---- 趋势：近 12 个月（连续，空月补 0）
    by_month = {}
    for o in active_orders:
        if not o["month"]:
            continue
        b = by_month.setdefault(o["month"], {"count": 0, "price": 0.0})
        b["count"] += 1
        b["price"] += o["price"]
    trend = []
    y, m = today.year, today.month
    for _ in range(12):
        key = f"{y:04d}-{m:02d}"
        v = by_month.get(key)
        trend.append({"label": key, "count": v["count"] if v else 0,
                      "price": money(v["price"]) if v else 0})
        m -= 1
        if m == 0:
            m, y = 12, y - 1
    trend.reverse()

    # ---- 咨询漏斗（2026-11-27 起已合并微信询档，不再写死"停用"）
    lead_status, converted = {}, 0
    last_lead_day = None
    for r in leads_raw:
        st = cell(r.get("咨询状态")) or cell(r.get("咨询\x08\x08\x08状态")) or "未填"
        lead_status[st] = lead_status.get(st, 0) + 1
        if "成交" in str(st):
            converted += 1
        d = day(r.get("填表日期"))
        if d and (last_lead_day is None or d > last_lead_day):
            last_lead_day = d
    if last_lead_day and last_lead_day >= "2026-01-01":
        lead_note = "店长报告已合并微信询档：最新记录 %s，共 %d 行（含微信回填）" % (last_lead_day, len(leads_raw))
    else:
        lead_note = "店长报告 2025-05 后停用，只作历史参考，不进行动区"

    # ---- 增长：缺口 / 新单速度 / 渠道（订单的增量从哪来）
    week_start = today - timedelta(days=today.weekday())
    week_target = MONTHLY_TARGET * 7 / 30
    weeks = []
    for i in range(8):
        ws = week_start + timedelta(days=7 * i)
        we = ws + timedelta(days=6)
        booked = sum(1 for o in active_orders if o["day"] and ws.isoformat() <= o["day"] <= we.isoformat())
        weeks.append({"start": ws.isoformat(), "label": f"{ws.month}/{ws.day}",
                      "booked": booked, "target": round(week_target, 1)})
    horizon60 = (today + timedelta(days=60)).isoformat()
    booked60 = sum(1 for o in active_orders if o["day"] and today_s <= o["day"] <= horizon60)

    # 近 90 天下单量会被「补录」污染（实测 36 单里 27 单档期已在过去），
    # 所以只保留未来 90 天的已排场次做增长信号，不用「新单数」。
    horizon90 = (today + timedelta(days=90)).isoformat()
    booked90 = sum(1 for o in active_orders if o["day"] and today_s <= o["day"] <= horizon90)

    handlers = {o["handler"] for o in active_orders if o["handler"]}
    by_ref = {}
    for o in active_orders:
        ref = o["ref"]
        if not ref or ref in PLACEHOLDER_REFS or ref in handlers:
            continue
        c = by_ref.setdefault(ref, {"name": ref, "n": 0, "amount": 0.0, "last": None, "first": None})
        c["n"] += 1
        c["amount"] += o["price"]
        if o["day"]:
            if not c["last"] or o["day"] > c["last"]:
                c["last"] = o["day"]
            if not c["first"] or o["day"] < c["first"]:
                c["first"] = o["day"]
    channel_rows = []
    for c in by_ref.values():
        silent_days = days_between(c["last"], today_s) if c["last"] else None
        channel_rows.append({**c, "amount": money(c["amount"]), "silentDays": silent_days})
    # 关系口径：按「多久没一起干活」排，不按历史金额/单量 —— 渠道不是背指标的下属
    # B 端判定：渠道名与「往来」表里的合作商名对上即为 B 端；不再读任何本地通讯录。
    partner_names = set()
    for pr in partners_raw or []:
        n = _norm_name(cell(pr.get("❤️合作商")))
        if len(n) >= 2:
            partner_names.add(n)
    for c in channel_rows:
        c["type"] = "B" if _channel_is_partner(c["name"], partner_names) else "个人"
    # 只维护 B 端：个人推荐人不进「该走动」名单（2026-11-27 主理人定）
    silent = sorted(
        [c for c in channel_rows
         if c["type"] == "B" and c["silentDays"] is not None
         and c["silentDays"] > SILENT_DAYS and c["n"] >= SILENT_MIN_ORDERS],
        key=lambda c: (-c["silentDays"], -c["n"]))
    personal_quiet = [c for c in channel_rows
                      if c["type"] != "B" and c["silentDays"] is not None
                      and c["silentDays"] > SILENT_DAYS and c["n"] >= SILENT_MIN_ORDERS]
    active90 = [c for c in channel_rows if c["silentDays"] is not None and c["silentDays"] <= 90]
    new_year = sorted([c for c in channel_rows if c["first"] and c["first"].startswith(this_year)],
                      key=lambda c: c["first"], reverse=True)
    top_channels = sorted(channel_rows, key=lambda c: (-c["n"], -c["amount"]))[:6]
    content_orders = sum(
        1 for o in active_orders if o["ref"] and any(k in str(o["ref"]) for k in PLATFORM_KEYS))
    lead_days = []
    for o in active_orders:
        if o["day"] and o["orderDay"]:
            v = days_between(o["orderDay"], o["day"])
            if v is not None and 0 <= v < 900:
                lead_days.append(v)
    lead_median = median(lead_days)

    # ---- 年度（对齐飞书「仪表盘」的四个头部模块）
    # 团队年度目标=成交价 SUM / 70 万；年度目标完成度=营业净额 SUM / 50 万；
    # 26 类别单数=当年按「类别」计数；倒计时节点=当年 12-31 00:00。
    year_start = today.replace(month=1, day=1)
    year_end = today.replace(month=12, day=31)
    day_index = (today - year_start).days + 1
    days_total = (year_end - year_start).days + 1
    days_left = (year_end - today).days
    cat_rows = {}
    for o in y_orders:
        k = o["category"] or "未填"
        r = cat_rows.setdefault(k, {"name": k, "count": 0, "amount": 0.0})
        r["count"] += 1
        r["amount"] += o["price"]
    category_rows = sorted(cat_rows.values(), key=lambda r: (-r["count"], -r["amount"]))
    for r in category_rows:
        r["amount"] = money(r["amount"])
    net_pct = pct(y_net, ANNUAL_TARGET_NET)
    team_pct = pct(y_rev, ANNUAL_TARGET_TEAM)
    remaining_net = max(0.0, ANNUAL_TARGET_NET - y_net)
    remaining_team = max(0.0, ANNUAL_TARGET_TEAM - y_rev)
    annual = {
        "year": int(this_year),
        "orders": len(y_orders),
        "price": money(y_rev),
        "net": money(y_net),
        "netTarget": ANNUAL_TARGET_NET,
        "teamTarget": ANNUAL_TARGET_TEAM,
        "netPct": round(net_pct * 100),
        "teamPct": round(team_pct * 100),
        "netRemaining": money(remaining_net),
        "teamRemaining": money(remaining_team),
        "perDayNeed": money(remaining_net / days_left) if days_left > 0 else money(remaining_net),
        "daysLeft": days_left,
        "daysTotal": days_total,
        "dayIndex": day_index,
        "timePct": round(day_index / days_total * 100),
        "endDate": year_end.isoformat(),
        "categories": category_rows,
    }

    # ---- 一句话结论（首屏那句，自动生成）：先说缺口，再说钱
    overdue90 = buckets["90天以上"][0]
    next_month = (today.replace(day=1) + timedelta(days=32)).strftime("%Y-%m")
    next_month_count = sum(1 for o in active_orders if o["month"] == next_month)
    # 缺口下限 0；超过目标单列「超额」，不触发缺口预警（issue #1-13）。
    gap60 = max(0, TARGET_60D - booked60)
    over60 = max(0, booked60 - TARGET_60D)
    if over60 > 0:
        parts = [f"未来 60 天已排 {booked60} 场（目标 {TARGET_60D}），超额 {over60} 场"]
    elif gap60 > 0:
        parts = [f"未来 60 天只排了 {booked60} 场（目标 {TARGET_60D}），缺 {gap60} 场"]
    else:
        parts = [f"未来 60 天已排 {booked60} 场（目标 {TARGET_60D}），刚好达标"]
    if next_month_count:
        parts.append(f"下月 {next_month_count} 场")
    if unsettled:
        parts.append(f"应收 ¥{money(unsettled_amount):,}（{len(unsettled)} 单）")
    headline = "；".join(parts) + "。"
    if overdue90:
        headline += f" 其中 {overdue90} 单逾期 90 天以上。"
    if gap60 > 0:
        headline += " 增长是本周的战略重点。"

    if gap60 > 0:
        warn.append(f"未来 60 天缺口 {gap60} 场（目标 {TARGET_60D}，已排 {booked60}）")
    if silent:
        warn.append(f"{len(silent)} 个渠道沉默超过 {SILENT_DAYS} 天，历史贡献 {sum(c['n'] for c in silent)} 单")

    if collect:
        warn.append(f"{len(collect)} 单逾期 30 天以上未结清，共 ¥{money(collect_amount):,}")
    if retouch:
        promise_over = [x for x in retouch if x["due_source"] == "promise"]
        infer_over = [x for x in retouch if x["due_source"] == "推算"]
        if promise_over:
            warn.append(f"{len(promise_over)} 单已过约定交付日还没交付")
        if infer_over:
            warn.append(f"{len(infer_over)} 单按品类周期推算已到期（未约定日期）")
    if retouch_soon:
        warn.append(f"{len(retouch_soon)} 单 {RETOUCH_SOON_DAYS} 天内到期")
    if retouch_invalid:
        sample = "；".join(f"{x['day']} {x['category']}：{x['error']}" for x in retouch_invalid[:3])
        more = f" 等 {len(retouch_invalid)} 行" if len(retouch_invalid) > 3 else ""
        warn.append(f"交付日期格式非法：{sample}{more}")

    return {
        "builtAt": datetime.now(CST).isoformat(timespec="seconds"),
        "today": today_s,
        "source": "feishu",
        "stale": False,
        "headline": headline,
        "tables": {"orders": len(orders_raw), "leads": len(leads_raw), "retouch": len(retouch_raw)},
        "core": {
            "yearRevenue": money(y_rev),
            "yearCount": len(y_orders),
            "monthRevenue": money(m_rev),
            "monthCount": len(m_orders),
            "unsettledAmount": money(unsettled_amount),
            "unsettledCount": len(unsettled),
            "overdue90Amount": money(buckets["90天以上"][1]),
            "overdue90Count": buckets["90天以上"][0],
            "upcomingCount": len(upcoming),
            "upcomingAmount": money(sum(u["outstanding"] for u in upcoming)),
            "avgTicket": money(total_price / sum(1 for o in active_orders if o["price"] > 0))
            if any(o["price"] > 0 for o in active_orders) else 0,
            "totalRevenue": money(total_price),
            "totalCount": len(orders),
            "voidCount": len(orders) - len(active_orders),
            "totalNet": money(total_net),
            "booked60": booked60,
            "target60": TARGET_60D,
            "gap60": gap60,
            "over60": over60,
            "nextMonthCount": next_month_count,
        },
        "growth": {
            "monthlyTarget": MONTHLY_TARGET,
            "weekTarget": round(week_target, 1),
            "next60": {"booked": booked60, "target": TARGET_60D, "gap": gap60, "over": over60},
            "weeks": weeks,
            "booked90": booked90,
            "leadTimeMedian": lead_median,
            "silent": silent[:8],
            "silentCount": len(silent),
            "silentOrders": sum(c["n"] for c in silent),
            "silentAmount": money(sum(c["amount"] for c in silent)),
            "channelsTotal": len(channel_rows),
            "activeChannels90": len(active90),
            "newChannelsYear": len(new_year),
            "personalQuietCount": len(personal_quiet),
            "newPartners": [{"name": c["name"], "first": c["first"], "n": c["n"]} for c in new_year[:8]],
            "topChannels": top_channels,
            "channels": sorted(channel_rows, key=lambda c: (-(c["silentDays"] if c["silentDays"] is not None else 9999), c["name"])),
            "contentOrders": content_orders,
        },
        "inquiry": build_inquiry(customers_raw or [], unavailable_reason=customers_reason),
        "annual": annual,
        "trend": trend,
        "aging": [{"label": k, "count": v[0], "amount": money(v[1])} for k, v in buckets.items()],
        "orders": sorted(orders, key=lambda o: (o["day"] or "", o["id"]), reverse=True),
        "retouchAll": retouch_all,
        "actions": {
            "collectAll": collect,
            "collect": collect[:8],
            "collectTotal": len(collect),
            "collectAmount": money(collect_amount),
            "retouch": retouch[:8],
            "retouchTotal": len(retouch),
            "retouchSoon": retouch_soon[:8],
            "retouchSoonTotal": len(retouch_soon),
            # 全量未来档期（统计用）；展示端自己截断（issue #1-07）。
            "upcoming": upcoming,
            "gaps": gaps,
        },
        "leads": {
            "total": len(leads_raw), "converted": converted,
            "rate": pct(converted, len(leads_raw)),
            "lastRecord": last_lead_day,
            "note": lead_note,
            "byStatus": top(lead_status, 6),
        },
        "warnings": warn,
    }


# ---------------------------------------------------------------- B 端联系优先级 Top20
# 口径与手机端 week.mjs 完全一致（2026-11-30 主理人拍板）：
#   候选 = 有订单的合作商（排除类别词/纯数字）+ 没下过单但问过档期≥3次的 B 端；
#   评分 = 订单价值 50 + 关系 30（问档期 15 + 微信维护 15）+ 最近一单 20；
#   未来已排单的合作商标「已锁定」，不进 Top20；固定留 3 席潜力渠道。
B2B_GENERIC = {"主持人", "摄像", "摄影", "司仪", "婚庆", "公关", "平台", "\u5176\u5b83", "婚纱礼服", "管家", "摄像师", "摄影师"}
B2B_TOP_N = 20
B2B_PROSPECT_SLOTS = 3
B2B_PROSPECT_MIN_DQ = 3
# 2026-12-01 双榜：破冰榜（未成交的 B 端），与手机 week.mjs 同口径
B2B_ICE_MIN_DQ = 1
B2B_ICE_HOT_DAYS = 90
B2B_ICE_WARM_DAYS = 365
_LOG_TOTAL = math.log10(500001)
_LOG_ORDERS = math.log10(151)
_LOG_DQ = math.log10(201)


def _norm_name(s):
    s = re.sub(r"^[㊗\ufe0f]+", "", str(s or ""))
    return re.sub(r"[㊗\ufe0f\u200b❤💰🚘😍⏰🎁➡\s\-–—_／/|·、,，.。()（）\[\]【】]", "", s)


def _channel_is_partner(name, partner_names):
    """渠道名与「往来」表合作商名对上即算 B 端（规范化后包含关系，至少 2 字）。"""
    n = _norm_name(name)
    if len(n) < 2 or not partner_names:
        return False
    return any(n in p or (len(p) >= 3 and p in n) for p in partner_names)


def _alias_tokens(raw):
    s = re.sub(r"<[^>]+>", " ", str(raw or ""))
    return [x for x in re.split(r"[\s,，、/|;；:：]+", s) if x]


def _clean_partner_name(s):
    return re.sub(r"^[㊗\ufe0f\s]+", "", str(s or ""))


def _b2b_timing(days, future):
    if future > 0:
        return 3, "未来已排单，已锁定（只做交付，不列入本次联系）"
    if days is None:
        return 16, "没有历史单，属未成交潜力渠道"
    if days <= 14:
        return 11, "刚合作完（0-14 天），先做交付维护"
    if days <= 30:
        return 16, "合作后 15-30 天，关系还热"
    if days <= 90:
        return 18, "正处下一轮询价窗口（31-90 天）"
    if days <= 180:
        return 13, "90-180 天，开始变冷"
    return 11, "超过 180 天，属赢回"


def _b2b_wechat(days):
    if days is None:
        return 5, "微信未匹配（数据不足，按 1/3 补）"
    if days <= 7:
        return 15, "7 天内联系过"
    if days <= 30:
        return 10, "8-30 天没说话"
    if days <= 90:
        return 6, "31-90 天没说话"
    return 3, "超过 90 天没说话"


def _ice_bucket(days):
    if days is None:
        return "cold"
    if days <= B2B_ICE_HOT_DAYS:
        return "hot"
    if days <= B2B_ICE_WARM_DAYS:
        return "warm"
    return "cold"


def _ice_action(bucket):
    if bucket == "hot":
        return "90 天内还说过话：直接破冰，发最近客片 + 未来 60 天空档，先别报价"
    if bucket == "warm":
        return "3–12 个月没说话：先问候，附一组同类型客片，问一句最近有没有要排的"
    return "超过 1 年没说话：只发一条不带询价的问候 + 客片，不追问、不推销"


def _b2b_action(item):
    if item["kind"] == "prospect":
        # S-04：潜力里沉默 >90 天的单独标「破冰」——话术是合作重启，不是询价窗口
        if (item.get("daysSilent") or 0) > 90:
            return "潜力-破冰", "发一条不带询价的合作重启（问候 + 最近一组客片/案例），先别报价"
        return "潜力", "先确认需求还在不在，再给档期/价格；不要一上来报价"
    if item["daysSilent"] is not None and item["daysSilent"] <= 7:
        return "激活", "最近刚聊过：直接问有没有待定单/要排的档期，别绕"
    if item["daysSinceOrder"] is None:
        return "维护", "先问候近况，发一份最新档期/客片，保持排期互推"
    if item["daysSilent"] is not None and item["daysSilent"] > 90 and item["daysSinceOrder"] <= 30:
        return "维护", "刚有单但微信很久没说话：借交付/客片重新接上，先不主动谈下一单"
    if item["daysSinceOrder"] <= 14:
        return "维护", "刚合作完：先把交付做好，顺带发一组新客片"
    if item["daysSinceOrder"] <= 30:
        return "维护", "关系还热：发新客片/档期表，问一句下一单有没有要排的"
    if item["daysSinceOrder"] <= 90:
        return "激活", "进入下一轮询价窗口：发未来 60 天空档 + 合作价，问有没有待定单"
    return "赢回", "先问候近况 + 发最近客片，不急着报价；确认是否还在用你"


# 高频联系：近 30 天 >=60 条或近 90 天 >=90 条（约每天都有往来）
def _b2b_frequent(lead):
    if not lead:
        return False
    return (lead.get("msg30") or 0) >= 60 or (lead.get("msg90") or 0) >= 90


def _b2b_score(partner, lead, today):
    days_since = None
    future = 0
    last_order = ""
    value = 0.0
    if partner:
        value = 50 * (
            0.65 * math.log10(partner["total"] + 1) / _LOG_TOTAL
            + 0.35 * math.log10(partner["orders"] + 1) / _LOG_ORDERS
        )
        last_order = partner["lastOrder"]
        future = partner["futureOrders"]
        if last_order:
            try:
                days_since = (today - datetime.strptime(last_order, "%Y-%m-%d").date()).days
            except Exception:
                days_since = None
    t_score, t_label = _b2b_timing(days_since, future)
    dq = lead.get("dq") if lead else None
    inquiry = 7.5 if dq is None else 15 * min(1.0, math.log10((dq or 0) + 1) / _LOG_DQ)
    wx_score, wx_label = _b2b_wechat(lead.get("daysMsg") if lead else None)
    score = round(value + inquiry + wx_score + t_score, 1)
    kind = "partner" if partner else "prospect"
    contact_name = (lead.get("name") or "") if lead else ""
    item = {
        "kind": kind,
        "partnerId": (partner.get("recordId") if partner else ""),
        "leadRecordId": ((lead.get("recordId") or lead.get("id")) if lead else ""),
        # 2026-12-01 S-01：写回飞书客资表要 record_id，客资库里的 id 是 lead_id，不能直接用；
        # 这里带 username，main() 再用客资表 username→record_id 映射补 feishuRecordId。
        "username": (lead.get("username") or "") if lead else "",
        "feishuRecordId": "",
        # 合作商行以公司名为主（主理人 2026-11-30：合作商名字有了，联系人他自己知道）
        "name": (_clean_partner_name(partner["name"]) if partner else contact_name),
        "contact": contact_name,
        "company": _clean_partner_name(partner["name"]) if partner else "",
        "msg30": (lead.get("msg30") if lead else None),
        "msg90": (lead.get("msg90") if lead else None),
        "category": (cell(partner.get("cat")) if partner else (lead.get("group") if lead else "未成交渠道")) or "",
        "phone": (partner.get("phone") or "") if partner else "",
        "boss": (partner.get("boss") or "") if partner else "",
        "orders": partner["orders"] if partner else 0,
        "total": int(round(partner["total"])) if partner else 0,
        "avg": int(round(partner["total"] / partner["orders"])) if partner and partner["orders"] else 0,
        "lastOrder": last_order,
        "daysSinceOrder": days_since,
        "futureOrders": future,
        "dqCount": dq,
        "inquiryCount": (lead.get("count") if lead else None),
        "lastMsg": str(lead.get("lastMsg") or "")[:10] if lead else "",
        "daysSilent": (lead.get("daysMsg") if lead and lead.get("daysMsg") is not None else None),
        "score": score,
        "parts": {
            "value": round(value, 1),
            "inquiry": round(inquiry, 1),
            "maintenance": wx_score,
            "timing": t_score,
        },
        "timingLabel": t_label,
        "wechatLabel": wx_label,
        "totalRank": 0,
        "ordersRank": 0,
        "dqRank": 0,
        "contactCount": (partner.get("contactCount") or 0) if partner else 0,
    }
    tag, action = _b2b_action(item)
    item["tag"] = tag
    item["action"] = action
    item["reasons"] = []
    if partner:
        item["reasons"].append("订单量：累计 ¥%s / %d 单，均价 ¥%s" % (
            f"{item['total']:,}", item["orders"], f"{item['avg']:,}"))
        item["reasons"].append("最近一单：%s%s → %s" % (
            last_order or "—",
            "" if days_since is None else "（%d 天前）" % days_since,
            t_label))
    else:
        item["reasons"].append("订单量：暂无成交（未下过单）")
        item["reasons"].append("最近一单：无 → 未成交潜力渠道，先验证需求")
    if dq is None:
        item["reasons"].append("咨询次数：微信未匹配（按中位补，标数据不足；联系人你自己知道）")
    else:
        item["reasons"].append("咨询次数：问过档期 %d 次；问过总次数 %d 次" % (dq, item["inquiryCount"] or 0))
    if item["daysSilent"] is None:
        item["reasons"].append("B 端维护：微信未匹配（联系人你自己知道；按窗口直接联系）")
    else:
        item["reasons"].append("B 端维护：微信最后一条 %s（%d 天没说话）→ %s" % (
            item["lastMsg"] or "—", item["daysSilent"], wx_label))
    if item["msg90"] is not None:
        item["reasons"].append("联系频次：近 30 天 %d 条 / 近 90 天 %d 条" % (
            item["msg30"] or 0, item["msg90"] or 0))
    return item


def _lead_contact_state(contact_map, lead):
    """取客资联系状态：contactKey（lead_id / record_id / 行号兜底）→ id → recordId。

    只认到「待联系」或没记录时不视为已联系；兼容旧调用只传 {lead_id: contact}。
    """
    if not contact_map:
        return None
    for key in (lead.get("contactKey"), lead.get("id"), lead.get("recordId")):
        if key is None or key == "":
            continue
        if key in contact_map:
            return contact_map[key]
    return None


def build_b2b(orders_raw, partners_raw, inquiry_all, today=None, contact_map=None):
    """按档期表 + 往来表 + 客资库算 Top20 + 破冰榜。只读，不写飞书。

    contact_map: {客资标识: 客资表 contact}，只用于破冰榜「已联系的不重复排」；
    标识优先 lead_id，缺省用 record_id / 行号兜底（见 build_contact_map）。
    不传就不过滤（旧调用不受影响）。
    """
    today = today or datetime.now(CST).date()
    today_s = today.isoformat()
    pm = {r.get("record_id"): r for r in (partners_raw or []) if r.get("record_id")}

    stats = {}
    for r in orders_raw or []:
        if order_void(r):
            continue
        link = r.get("❤️合作商GB") or []
        pid = link[0].get("id") if link and isinstance(link[0], dict) else None
        if not pid:
            continue
        d = day(r.get("⏰档期"))
        amt = num(r.get("💰成交价"))
        s = stats.setdefault(pid, {"orders": 0, "total": 0.0, "last": "", "future": 0, "futureDates": []})
        s["orders"] += 1
        s["total"] += amt
        if d:
            if d <= today_s:
                if not s["last"] or d > s["last"]:
                    s["last"] = d
            else:
                s["future"] += 1
                s["futureDates"].append(d)

    partners = []
    for pid, st in stats.items():
        p = pm.get(pid)
        if not p:
            continue
        partners.append({
            "recordId": pid,
            "name": p.get("❤️合作商") or "",
            "cat": p.get("类型"),
            "boss": p.get("老板") or "",
            "phone": p.get("电话") or "",
            "orders": st["orders"],
            "total": st["total"],
            "lastOrder": st["last"],
            "futureOrders": st["future"],
            "futureDates": sorted(st.get("futureDates") or []),
        })

    base_idx = {}
    alias_idx = {}
    for p in partners:
        n = _norm_name(p["name"])
        if len(n) < 2 or n.isdigit() or n in B2B_GENERIC:
            continue
        base_idx.setdefault(n, []).append(p)
        for raw in [p["name"], p["boss"]] + _alias_tokens(p.get("core") or ""):
            for tok in _alias_tokens(raw):
                a = _norm_name(tok)
                if len(a) < 2 or a.isdigit() or a in B2B_GENERIC:
                    continue
                lst = alias_idx.setdefault(a, [])
                if not any(x["recordId"] == p["recordId"] for x in lst):
                    lst.append(p)

    b_leads = [l for l in (inquiry_all or []) if l.get("type") == "B"]

    def match(name):
        c = _norm_name(name)
        if not c:
            return None
        c2 = re.sub(r"^HQ", "", c, flags=re.I)
        toks = [_norm_name(x) for x in re.split(r"[\s,，、/|;；:：]+", str(name or "")) if _norm_name(x)]
        best = None
        for n, lst in base_idx.items():
            if n not in c2:
                continue
            if not c2.startswith(n) and len(n) < 3:
                continue
            for p in lst:
                if not best or len(n) > best[0]:
                    best = (len(n), p)
        if best:
            return best[1]
        for a, lst in alias_idx.items():
            if not (a == c2 or (len(a) >= 3 and a in c2) or (len(a) == 2 and (a in toks or c2.startswith(a)))):
                continue
            for p in lst:
                if not best or len(a) > best[0]:
                    best = (len(a), p)
        return best[1] if best else None

    by_pid = {}
    matched_ids = set()
    for l in b_leads:
        p = match(l.get("name"))
        if not p:
            continue
        matched_ids.add(l.get("id"))
        by_pid.setdefault(p["recordId"], []).append(l)

    def pick_contact(lst):
        return sorted(lst, key=lambda x: (
            -(x.get("dq") or 0),
            (x.get("daysMsg") if x.get("daysMsg") is not None else 9999),
        ))[0]

    partner_rows = []
    locked = []
    frequent = []
    for p in partners:
        if not p["orders"]:
            continue
        n = _norm_name(p["name"])
        if len(n) < 2 or n.isdigit() or n in B2B_GENERIC:
            continue
        if p["futureOrders"] > 0:
            locked.append({
                "partnerId": p["recordId"], "name": _clean_partner_name(p["name"]),
                "category": cell(p.get("cat")) or "", "orders": p["orders"],
                "total": int(round(p["total"])), "futureOrders": p["futureOrders"],
                "futureDates": p.get("futureDates") or [],
                "lastOrder": p["lastOrder"],
            })
            continue
        contacts = by_pid.get(p["recordId"]) or []
        lead = pick_contact(contacts) if contacts else None
        if lead and _b2b_frequent(lead):
            frequent.append({
                "partnerId": p["recordId"], "name": _clean_partner_name(p["name"]),
                "contact": lead.get("name") or "", "msg30": lead.get("msg30") or 0,
                "msg90": lead.get("msg90") or 0, "total": int(round(p["total"])),
                "orders": p["orders"], "lastMsg": str(lead.get("lastMsg") or "")[:10],
                "daysSilent": lead.get("daysMsg"),
            })
            continue
        p = dict(p)
        p["contactCount"] = len(contacts)
        partner_rows.append(_b2b_score(p, lead, today))

    prospect_rows = []
    for l in b_leads:
        if l.get("id") in matched_ids or (l.get("dq") or 0) < B2B_PROSPECT_MIN_DQ:
            continue
        if _b2b_frequent(l):
            frequent.append({
                "partnerId": "", "name": l.get("name") or "", "contact": l.get("name") or "",
                "msg30": l.get("msg30") or 0, "msg90": l.get("msg90") or 0,
                "total": 0, "orders": 0, "lastMsg": str(l.get("lastMsg") or "")[:10],
                "daysSilent": l.get("daysMsg"),
            })
            continue
        prospect_rows.append(_b2b_score(None, l, today))

    # 破冰榜：没成交、也没挂到有单合作商、且还没标已联系的 B 端（不加 dq 门槛）
    ice_rows = []
    ice_skipped_frequent = 0
    ice_skipped_contacted = 0
    for l in b_leads:
        if l.get("id") in matched_ids:
            continue
        state = _lead_contact_state(contact_map, l)
        if state is not None and state != "待联系":
            ice_skipped_contacted += 1
            continue
        if (l.get("dq") or 0) < B2B_ICE_MIN_DQ:
            continue
        if _b2b_frequent(l):
            ice_skipped_frequent += 1
            continue
        ds = l.get("daysMsg")
        ds = None if ds is None else int(ds)
        bucket = _ice_bucket(ds)
        ice_rows.append({
            "kind": "ice",
            "name": l.get("name") or "",
            "recordId": l.get("recordId") or "",
            "leadId": l.get("id"),
            "username": l.get("username") or "",
            "dq": l.get("dq") or 0,
            "count": l.get("count") or 0,
            "msg30": l.get("msg30") or 0,
            "msg90": l.get("msg90") or 0,
            "daysSilent": ds,
            "lastMsg": str(l.get("lastMsg") or "")[:10],
            "priority": l.get("pgroup") or "",
            "category": l.get("group") or "",
            "bucket": bucket,
            "action": _ice_action(bucket),
        })
    ice_rows.sort(key=lambda x: (-x["dq"], x["daysSilent"] if x["daysSilent"] is not None else 9999,
                                 -x["count"], x["name"]))
    for i, x in enumerate(ice_rows, 1):
        x["rank"] = i

    by_total = sorted(partner_rows, key=lambda x: -x["total"])
    for i, x in enumerate(by_total, 1):
        x["totalRank"] = i
    by_orders = sorted(partner_rows, key=lambda x: -x["orders"])
    for i, x in enumerate(by_orders, 1):
        x["ordersRank"] = i
    by_dq = sorted(b_leads, key=lambda x: -(x.get("dq") or 0))
    dq_rank = {x.get("id"): i for i, x in enumerate(by_dq, 1)}
    for x in partner_rows + prospect_rows:
        if x["leadRecordId"]:
            x["dqRank"] = dq_rank.get(x["leadRecordId"], 0)

    def refresh(it):
        if it["kind"] == "partner":
            it["reasons"][0] = "订单量：累计 ¥%s / %d 单，均价 ¥%s；合作商里总额第 %d、单数第 %d" % (
                f"{it['total']:,}", it["orders"], f"{it['avg']:,}", it["totalRank"], it["ordersRank"])
        if it["dqCount"] is not None:
            it["reasons"][2] = "咨询次数：问过档期 %d 次%s；问过总次数 %d 次" % (
                it["dqCount"], ("（B 端第 %d）" % it["dqRank"]) if it["dqRank"] else "",
                it["inquiryCount"] or 0)

    for x in partner_rows + prospect_rows:
        refresh(x)

    partner_rows.sort(key=lambda x: -x["score"])
    prospect_rows.sort(key=lambda x: -x["score"])
    p_slots = max(0, B2B_TOP_N - min(B2B_PROSPECT_SLOTS, len(prospect_rows)))
    items = partner_rows[:p_slots] + prospect_rows[:B2B_PROSPECT_SLOTS]
    items.sort(key=lambda x: -x["score"])
    for i, x in enumerate(items, 1):
        x["rank"] = i
    locked.sort(key=lambda x: -x["total"])
    frequent.sort(key=lambda x: -x["msg90"])
    return {
        "ok": True,
        "today": today_s,
        "generatedAt": datetime.now(CST).isoformat(timespec="seconds"),
        "items": items,
        "pool": partner_rows + prospect_rows,
        "locked": locked,
        "frequent": frequent,
        "ice": {
            "ok": True,
            "items": ice_rows,
            "meta": {
                "total": len(ice_rows),
                "hot": sum(1 for x in ice_rows if x["bucket"] == "hot"),
                "warm": sum(1 for x in ice_rows if x["bucket"] == "warm"),
                "cold": sum(1 for x in ice_rows if x["bucket"] == "cold"),
                "skippedFrequent": ice_skipped_frequent,
                "skippedContacted": ice_skipped_contacted,
                "minDq": B2B_ICE_MIN_DQ,
                "hotDays": B2B_ICE_HOT_DAYS,
                "warmDays": B2B_ICE_WARM_DAYS,
            },
        },
        "meta": {
            "partners": len(partner_rows),
            "prospects": len(prospect_rows),
            "locked": len(locked),
            "frequent": len(frequent),
            "partnersWithContact": sum(1 for x in partner_rows if x["contact"]),
        },
    }


# ---------------------------------------------------------------- 客资（飞书「客资」表，人工填写）
# 公开版不读任何本地数据库：客资全部来自飞书「客资」表（PSH_TABLE_CUSTOMERS）。
# 提醒口径（沿用旧版）：
#   B = 问过档期（dq_count > 0）且 >30 天没联系
#   C = 未成交_仍在决策 且 ≤14 天
# 排序：B 按问档期次数↓、同次数按沉默天数↓；C 按沉默天数↑。
# 按月/按年：按客资表的 last_msg（最后联系日）归月/归年统计人数。
INQUIRY_REMINDER_B_DAYS = 30
INQUIRY_REMINDER_C_DAYS = 14
INQUIRY_C_STAGE = "未成交_仍在决策"
INQUIRY_RULE = "B=问过档期且>30天；C=未成交_仍在决策且≤14天；没问过档期的剔除"
INQUIRY_SOURCE = "飞书客资表（人工填写）"


def _int_or_none(v):
    v = cell(v)
    if v is None or v == "":
        return None
    try:
        return int(round(float(str(v).replace(",", "").strip())))
    except (TypeError, ValueError):
        return None


def _priority_rank(priority):
    m = re.search(r"P(\d)", str(priority or ""))
    return int(m.group(1)) if m else 9


def _inquiry_base(l):
    return {
        "id": l["id"], "recordId": l.get("recordId") or "",
        "username": l.get("username") or "", "name": l["name"],
        "type": l["type"], "subtype": l.get("subtype") or "",
        "group": l.get("group") or "", "first": l.get("first") or "",
        "last": l.get("last"), "days": l.get("days"), "count": l.get("count") or 0,
        "dq": l.get("dq") or 0, "asked": l.get("asked") or 0,
        "stage": l.get("stage") or "", "text": l.get("text") or "",
        "action": l.get("action") or "", "pgroup": l.get("pgroup") or "",
        "pnote": l.get("pnote") or "", "flag": l.get("flag") or "",
    }


def _inquiry_empty(reason, today_s):
    return {
        "ok": False, "reason": reason,
        "total": 0, "byType": {"B": 0, "C": 0},
        "months": [], "years": [], "yearPersons": {},
        "monthPersons": None, "monthMsgs": None,
        "top": [], "topB": [], "all": [],
        "reminder": {
            "b": [], "c": [],
            "stats": {
                "b": 0, "c": 0, "total": 0,
                "excludedNoSchedule": 0, "excludedC": 0,
                "cDecision": 0, "cWithin14": 0,
                "oldestDays": None, "oldestName": None,
                "asOf": today_s, "rule": INQUIRY_RULE,
            },
        },
        "flagCount": 0, "source": INQUIRY_SOURCE,
    }


def _inquiry_month_key(date_s):
    s = str(date_s or "")
    return s[:7] if re.match(r"^\d{4}-\d{2}", s) else ""


def _inquiry_year_key(date_s):
    s = str(date_s or "")
    return s[:4] if re.match(r"^\d{4}", s) else ""


def build_inquiry(customers_raw, unavailable_reason=""):
    """用飞书「客资」表构建 inquiry 节点（提醒/按月/按年/全量/Top）。

    字段：name / type / contact / summary / last_msg / days_silent / stage / priority /
          lead_id / username / inquiry_count / dq_count / msg_count_30d / msg_count_90d /
          order_source / source_channel / note。
    空表或未配置 → ok=False + reason，不编造。只读内存，不写本地数据库。
    """
    today = datetime.now(CST).date()
    today_s = today.isoformat()
    if unavailable_reason:
        return _inquiry_empty(unavailable_reason, today_s)
    rows = customers_raw or []
    if not rows:
        return _inquiry_empty(
            "飞书「客资」表为空：请先在飞书「客资」表填写记录（可用 fixtures/客资表填写模板.csv 作模板）",
            today_s,
        )

    leads = []
    for idx, r in enumerate(rows, 1):
        ltype = cell(r.get("type")) or ""
        dq = _int_or_none(r.get("dq_count")) or 0
        days = _int_or_none(r.get("days_silent"))
        count = _int_or_none(r.get("inquiry_count")) or 0
        lid = _int_or_none(r.get("lead_id"))
        rid = str(r.get("record_id") or "")
        priority = cell(r.get("priority")) or ""
        last = day(r.get("last_msg")) or day(r.get("updated_at"))
        if last is None and days is not None:
            # last_msg 缺填时按 days_silent 反推最后联系日，保证按月统计不丢人
            last = (today - timedelta(days=days)).isoformat()
        notes = cell(r.get("note")) or ""
        l = {
            "id": lid if lid is not None else (rid or idx),
            # 联系状态（contact 字段）按这个 key 对齐：lead_id 优先，缺省用 record_id / 行号兜底
            "contactKey": ("lead:" + str(lid)) if lid is not None
            else (("rec:" + rid) if rid else ("row:" + str(idx))),
            "recordId": rid,
            "username": cell(r.get("username")) or "",
            "name": cell(r.get("name")) or "未命名",
            "type": ltype,
            "subtype": cell(r.get("source_channel")) or "",
            "group": cell(r.get("order_source")) or "",
            "first": "",
            "last": last,
            "count": count,
            "text": (cell(r.get("summary")) or "")[:120],
            "action": priority,
            "days": days,
            "rank": 0,
            "pgroup": priority,
            "pnote": notes or "数据来自飞书客资表（人工填写）",
            "flag": "",
            "dq": dq,
            "lastMsg": last,
            "daysMsg": days,
            "asked": 1 if dq > 0 else 0,
            "stage": cell(r.get("stage")) or "",
            "msg30": _int_or_none(r.get("msg_count_30d")) or 0,
            "msg90": _int_or_none(r.get("msg_count_90d")) or 0,
            "_prank": _priority_rank(priority),
        }
        leads.append(l)

    # 排序：优先级 P0→P3（无优先级的排最后），同档按最后联系日近→远，再按名字
    leads.sort(key=lambda x: str(x["name"]))
    leads.sort(key=lambda x: x["last"] or "", reverse=True)
    leads.sort(key=lambda x: x["_prank"])
    for i, l in enumerate(leads, 1):
        l["rank"] = i
        l.pop("_prank", None)

    by_type = {}
    for l in leads:
        t = l["type"] or "未填"
        by_type[t] = by_type.get(t, 0) + 1
    by_type.setdefault("B", 0)
    by_type.setdefault("C", 0)
    by_type = {k: by_type[k] for k in sorted(by_type, key=lambda k: (k not in ("B", "C"), k))}

    # ---- 提醒口径：只在内存按表字段算 ----
    excluded_no_schedule = sum(1 for l in leads if l["type"] == "B" and not l["asked"])
    rb, rc = [], []
    excluded_c = 0
    c_decision = 0
    for l in leads:
        if l["days"] is None:
            continue
        if l["type"] == "B":
            if not l["asked"]:
                continue
            if l["days"] > INQUIRY_REMINDER_B_DAYS:
                rb.append(_inquiry_base(l))
        elif l["type"] == "C":
            if l["stage"] == INQUIRY_C_STAGE:
                c_decision += 1
                if l["days"] <= INQUIRY_REMINDER_C_DAYS:
                    rc.append(_inquiry_base(l))
                else:
                    excluded_c += 1
            else:
                excluded_c += 1
    rb.sort(key=lambda x: (-(x.get("dq") or 0), -(x.get("days") or 0)))
    rc.sort(key=lambda x: (x["days"] if x["days"] is not None else 9999))
    oldest = max(rb + rc, key=lambda x: (x["days"] or 0)) if (rb or rc) else None
    reminder = {
        "b": rb, "c": rc,
        "stats": {
            "b": len(rb), "c": len(rc), "total": len(rb) + len(rc),
            "excludedNoSchedule": excluded_no_schedule,
            "excludedC": excluded_c, "cDecision": c_decision, "cWithin14": len(rc),
            "oldestDays": (oldest or {}).get("days"),
            "oldestName": (oldest or {}).get("name"),
            "asOf": today_s, "rule": INQUIRY_RULE,
        },
    }

    # ---- 按月 / 按年（按 last_msg 最后联系日归集；公开版无逐条消息明细，msgs 记 0）----
    month_buckets, year_buckets = {}, {}
    for l in leads:
        ym = _inquiry_month_key(l["last"])
        if ym:
            b = month_buckets.setdefault(ym, {"ym": ym, "persons": 0, "msgs": 0, "dq": 0, "zx": 0})
            b["persons"] += 1
            b["dq"] += l["dq"]
            b["zx"] += l["count"]
        y = _inquiry_year_key(l["last"])
        if y:
            b = year_buckets.setdefault(y, {"year": y, "persons": 0, "msgs": 0})
            b["persons"] += 1
    months = [month_buckets[k] for k in sorted(month_buckets)]
    years = [year_buckets[k] for k in sorted(year_buckets)]

    ym_now = today.strftime("%Y-%m")
    cur = next((m for m in months if m["ym"] == ym_now), None)

    def top_row(l):
        return {
            "rank": l["rank"], "group": l["pgroup"], "type": l["type"], "name": l["name"],
            "subtype": l["subtype"], "last": l["last"], "days": l["days"], "count": l["count"],
            "text": l["text"][:60], "action": l["action"], "flag": l["flag"],
        }

    now_s = datetime.now(CST).strftime("%Y-%m-%d %H:%M")
    return {
        "ok": True,
        "refreshedAt": now_s,
        "refreshedDays": 0,
        "asOf": today_s,
        "importedAt": now_s,
        "total": len(leads),
        "byType": by_type,
        "months": months,
        "years": years,
        "yearPersons": {y["year"]: y["persons"] for y in years},
        "monthPersons": cur["persons"] if cur else None,
        "monthMsgs": cur["msgs"] if cur else None,
        "top": [top_row(l) for l in leads[:20]],
        "topB": [top_row(l) for l in [x for x in leads if x["type"] == "B"][:20]],
        "all": leads,
        "reminder": reminder,
        "flagCount": 0,
        "source": INQUIRY_SOURCE,
        "basis": "按月/按年按客资表 last_msg（最后联系日）统计；提醒按 dq_count / days_silent / stage 计算",
    }


def build_contact_map(customers_raw):
    """客资表 → 联系状态映射。

    同时写多种 key：lead_id 优先，record_id / 行号兜底（与 build_inquiry 的
    contactKey / id 规则一致）。没有 lead_id 的已联系客户也能在破冰榜被排除（issue #1-08）。
    """
    contacts = {}
    fallback = []
    for idx, r in enumerate(customers_raw or [], 1):
        state = cell(r.get("contact")) or "待联系"
        lid = _int_or_none(r.get("lead_id"))
        rid = str(r.get("record_id") or "")
        if lid is not None:
            contacts["lead:" + str(lid)] = state
            contacts.setdefault(lid, state)
        if rid:
            contacts["rec:" + rid] = state
            contacts.setdefault(rid, state)
        if lid is None and not rid:
            fallback.append((idx, state))
    for idx, state in fallback:
        contacts["row:" + str(idx)] = state
        # 纯数字行号兜底只在没有同号 lead_id 时生效，避免串人
        contacts.setdefault(idx, state)
    return contacts


# ---------------------------------------------------------------- 主流程


# ---------------------------------------------------------------- 每日日报（只读本地文件）

DAILY_DIR = Path(os.path.expanduser(_env("PSH_DAILY_DIR", str(CACHE_DIR / "daily"))))


def read_daily():
    """读当天日报 JSON，压成面板要的几个数；没有就返回 ok=False，不编造。"""
    today = datetime.now(CST).strftime("%Y-%m-%d")
    p = DAILY_DIR / f"{today}.json"
    if not p.exists():
        return {"ok": False, "date": today, "reason": "今天的日报还没生成（22:30 自动跑）"}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "date": today, "reason": f"日报读取失败：{exc}"}
    meta = raw.get("meta") or {}
    todos = raw.get("todos") or []
    replies = raw.get("replies") or []
    def _main_todo(t):
        cd = t.get("carry_days") or 0
        return cd <= 2 or any("追问" in b for b in (t.get("basis") or []))

    pend = [t for t in todos + replies
            if t.get("status") in ("待跟进", "待回复") and _main_todo(t)]
    watch = [t for t in todos + replies if t.get("status") in ("观察", "待验证")] + \
            [t for t in todos + replies
             if t.get("status") in ("待跟进", "待回复") and not _main_todo(t)]
    gaps = [g for g in (raw.get("gaps") or []) if g.get("level") in ("high", "medium")][:3]
    return {
        "ok": True,
        # S-02：日报里带的「今日 5 家」（daily_brief.py 生成）
        "b2bTop5": raw.get("b2bTop5") or [],
        "date": meta.get("date", today),
        "generatedAt": meta.get("generated_at", ""),
        "dataEnd": meta.get("data_end", ""),
        "msgCount": meta.get("msg_count", 0),
        "convCount": meta.get("conv_count", 0),
        "newLeads": len(raw.get("new_leads") or []),
        "events": len(raw.get("order_events") or []),
        "pending": len(pend),
        "watch": len(watch),
        "top": [
            {
                "name": t.get("name", ""),
                "text": (t.get("promise_text") or "")[:60],
                "status": t.get("status", ""),
                "due": t.get("suggested_due", ""),
                "confidence": t.get("confidence", ""),
                "id": t.get("id", ""),
            }
            for t in pend[:3]
        ],
        "gaps": [{"level": g.get("level"), "message": g.get("message")} for g in gaps],
    }



# ---------------------------------------------------------------- AI 副驾：微信待办 + 档期漏记
# 两路数据由独立 builder 生成（15 分钟链在 step_ai_todo 里先跑 builder，再跑 collect.py）：
#   ~/.cache/photo-studio-hub/ai-todo.json      微信催图/催款/待回复/承诺/修图
#   ~/.cache/photo-studio-hub/schedule-gap.json 档期漏记对账（category=schedule_gap，永远置顶）
# 缺文件 / ok=false / 生成超过 24h 一律标 stale+reason，不编数据；items 原样透传，不改字段名。

AI_CACHE_DIR = CACHE_DIR
AI_TODO_FILE = AI_CACHE_DIR / "ai-todo.json"
SCHEDULE_GAP_FILE = AI_CACHE_DIR / "schedule-gap.json"
AI_STATE_FILE = AI_CACHE_DIR / "ai-todo-state.json"
AI_TODO_MAX_AGE_H = 24
AI_STATE_MAX_AGE_H = 48

def _build_cmd(script):
    """给面板「空态」展示的复制命令。工作区/解释器未配置时用占位符，绝不写死本机路径。"""
    ws = WORKSPACE or "<你的工作区>"
    return f'cd "{ws}" && "{PYTHON}" {script}'


AI_TODO_BUILD_CMD = _build_cmd("scripts/ai_todo/build_ai_todo.py")
SCHEDULE_GAP_BUILD_CMD = _build_cmd("scripts/schedule_gap/build_schedule_gap.py")
AI_STATE_BUILD_CMD = f'"{PYTHON}" todo_state.py'


def _ai_parse_dt(value):
    """ISO / 'YYYY-MM-DD HH:MM' → 带时区 datetime（没时区按 CST）；解析不了返回 None。"""
    s = str(value or "").strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.fromisoformat(s.replace(" ", "T", 1))
        return dt.replace(tzinfo=CST) if dt.tzinfo is None else dt.astimezone(CST)
    except (TypeError, ValueError):
        return None


def _ai_freshness(raw):
    """返回 (stale, reason)。以 generatedAt 为准，没有再退回 dataEnd；超过 24h 即 stale。"""
    gen = _ai_parse_dt(raw.get("generatedAt")) or _ai_parse_dt(raw.get("dataEnd"))
    if gen is None:
        return True, "文件里没有 generatedAt / dataEnd，无法判断新鲜度"
    age_h = (datetime.now(CST) - gen).total_seconds() / 3600.0
    if age_h > AI_TODO_MAX_AGE_H:
        stamp = raw.get("generatedAt") or raw.get("dataEnd")
        return True, f"生成于 {stamp}，已超过 {int(age_h)} 小时"
    return False, ""


def _read_ai_source(path, label, cache_name):
    """读一路 builder 输出。只透传 items，不改字段；失败时 items=[]，绝不编造。"""
    meta = {
        "file": cache_name,
        "path": str(path),
        "ok": False,
        "stale": True,
        "reason": "",
        "generatedAt": "",
        "dataEnd": "",
        "gaps": [],
        "count": 0,
    }
    if not path.exists():
        meta["reason"] = f"{label}还没生成（{cache_name} 不存在）"
        return meta
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        meta["reason"] = f"{label}读取失败：{exc}"
        return meta
    if not isinstance(raw, dict):
        meta["reason"] = f"{label}格式不对（不是 JSON 对象）"
        return meta

    meta["generatedAt"] = str(raw.get("generatedAt") or "")
    meta["dataEnd"] = str(raw.get("dataEnd") or "")
    gaps = raw.get("gaps")
    meta["gaps"] = gaps if isinstance(gaps, list) else []
    items = raw.get("items")
    meta["items"] = items if isinstance(items, list) else []
    meta["count"] = len(meta["items"])

    if raw.get("ok") is False:
        meta["items"] = []  # 生成器自报失败：不信任半份结果
        meta["count"] = 0
        meta["reason"] = f"{label}生成器报告失败：{raw.get('reason') or 'ok=false'}"
        return meta

    stale, why = _ai_freshness(raw)
    meta["ok"] = True
    meta["stale"] = stale
    meta["reason"] = why
    return meta


def read_ai_todo():
    """读微信 AI 待办（ai-todo.json）。返回 meta + items；缺文件/失败不编数据。"""
    return _read_ai_source(AI_TODO_FILE, "微信待办", "ai-todo.json")


def read_schedule_gap():
    """读档期漏记对账（schedule-gap.json，category=schedule_gap，最高优先级）。"""
    return _read_ai_source(SCHEDULE_GAP_FILE, "档期漏记对账", "schedule-gap.json")


def _ai_prio(item):
    try:
        return int(item.get("priority") or 0)
    except (AttributeError, TypeError, ValueError):
        return 0


def read_ai_state():
    """读待办状态层（todo_state.py 产出）：人工点过的 已完成/稍后/忽略 与 recordId。

    这里只读，不写飞书（写回仍归 Host 白名单 + todo_state.py）。
    缺文件 / 解析失败 / 超过 48h → 仍返回 ok=False 但 records 可为空：
    宁可多显示几条待办，也不因为状态层坏了把整份清单藏起来。
    """
    meta = {"ok": False, "stale": True, "reason": "", "generatedAt": "", "file": str(AI_STATE_FILE),
            "counts": {}, "records": {}}
    if not AI_STATE_FILE.exists():
        meta["reason"] = "状态层还没跑（ai-todo-state.json 不存在）"
        return meta
    try:
        raw = json.loads(AI_STATE_FILE.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        meta["reason"] = f"状态层文件解析失败：{exc}"
        return meta
    if not isinstance(raw, dict):
        meta["reason"] = "状态层文件不是对象"
        return meta
    recs = raw.get("records") if isinstance(raw.get("records"), dict) else {}
    meta["records"] = recs
    meta["counts"] = raw.get("counts") or {}
    meta["generatedAt"] = str(raw.get("generatedAt") or "")
    meta["ok"] = raw.get("ok") is not False
    meta["stale"] = False
    if not meta["ok"]:
        errs = raw.get("errors") or []
        meta["reason"] = "状态层写飞书失败：" + (str(errs[0].get("error") or errs[0])[:160] if errs else "见审计")
    if meta["generatedAt"]:
        try:
            age = (datetime.now(CST) - datetime.fromisoformat(meta["generatedAt"])).total_seconds() / 3600
            if age > AI_STATE_MAX_AGE_H:
                meta["stale"] = True
                meta["reason"] = f"状态层生成于 {meta['generatedAt'][:16]}，已超过 {int(age)} 小时（15 分钟链可能没跑）"
        except ValueError:
            pass
    return meta


def build_ai_todo():
    """合并两路 → snapshot.aiTodo：schedule_gap 永远排最前，其余按 priority 降序，同 stableKey 去重。

    2026-12-13：状态层介入——已完成/稍后未到点/忽略未过期的条目直接不出现在清单里；
    每条带 recordId / todoStatus / snoozeUntil / note / reopened，供 Mac 抽屉三按钮回写。
    去重键从 id 改成 stableKey：id 含 title，标题里「已 N 天」每天都会变。
    """
    ai = read_ai_todo()
    gap = read_schedule_gap()
    state = read_ai_state()
    records = state["records"]
    hidden = {"已完成": 0, "稍后": 0, "忽略": 0}
    merged, seen = [], set()
    ordered = []
    if gap["ok"]:
        ordered.extend(gap["items"])              # 档期漏记：保持 builder 自己的顺序，永远最前
    if ai["ok"]:
        ordered.extend(sorted(ai["items"], key=_ai_prio, reverse=True))
    for item in ordered:
        if not isinstance(item, dict):
            continue
        sk = str(item.get("stableKey") or "")
        dedupe = sk or str(item.get("id") or "")
        if dedupe:
            if dedupe in seen:
                continue
            seen.add(dedupe)
        rec = records.get(sk) if sk else None
        if rec:
            if rec.get("hidden") in ("done", "snooze", "ignore"):
                key = "已完成" if rec.get("hidden") == "done" else ("稍后" if rec.get("hidden") == "snooze" else "忽略")
                hidden[key] += 1
                continue
            item["recordId"] = str(rec.get("recordId") or "")
            item["todoStatus"] = str(rec.get("status") or "待办")
            item["snoozeUntil"] = str(rec.get("snoozeUntil") or "")
            item["note"] = str(rec.get("note") or "")
            item["reopened"] = bool(rec.get("reopened"))
        else:
            item["recordId"] = ""
            item["todoStatus"] = "待办"
            item["snoozeUntil"] = ""
            item["reopened"] = False
        merged.append(item)

    counts = {"total": len(merged), "hidden": hidden,
              "hiddenTotal": hidden["已完成"] + hidden["稍后"] + hidden["忽略"]}
    for cat, key in (("schedule_gap", "scheduleGap"), ("chase_photo", "chasePhoto"),
                     ("chase_money", "chaseMoney"), ("promise", "promise"),
                     ("retouch", "retouch"), ("reply", "reply"), ("shoot_prep", "shootPrep")):
        counts[key] = sum(1 for x in merged if x.get("category") == cat)

    def _meta(src):
        return {k: src.get(k) for k in
                ("file", "path", "ok", "stale", "reason", "generatedAt", "dataEnd", "gaps", "count")}

    ok = bool(ai["ok"] or gap["ok"])
    reasons = [r for r in (ai["reason"], gap["reason"]) if r]
    gens = [x for x in (ai["generatedAt"], gap["generatedAt"]) if x]
    ends = [x for x in (ai["dataEnd"], gap["dataEnd"]) if x]
    return {
        "ok": ok,
        # 状态层单独报，不把「状态层没跑」伪装成「待办数据过期」
        "stale": bool((not ok) or ai["stale"] or gap["stale"]),
        "reason": "；".join(reasons),
        "state": {"ok": state["ok"], "stale": state["stale"], "reason": state["reason"],
                  "generatedAt": state["generatedAt"]},
        "generatedAt": max(gens) if gens else "",
        "dataEnd": max(ends) if ends else "",
        "items": merged,
        "counts": counts,
        "meta": {"aiTodo": _meta(ai), "scheduleGap": _meta(gap), "state": _meta(state)},
        "commands": {"aiTodo": AI_TODO_BUILD_CMD, "scheduleGap": SCHEDULE_GAP_BUILD_CMD,
                     "state": AI_STATE_BUILD_CMD},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    out = Path(args.out).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)
    started = time.time()
    warn = []
    customers_reason = ""

    try:
        feishu = find_feishu()
        validate_base(feishu)
        # feishu CLI 只允许写 ndjson 到 CWD / /tmp / ~/files，macOS 的 /var/folders 会被拒
        with tempfile.TemporaryDirectory(prefix="psh-", dir="/tmp") as tmp:
            orders_raw = pull_table(feishu, TABLES["orders"], ORDER_FIELDS, tmp, "orders")
            try:
                leads_raw = pull_table(feishu, TABLES["leads"], LEAD_FIELDS, tmp, "leads")
            except MissingConfigError:
                leads_raw = []
                warn.append("未配置 PSH_TABLE_LEADS：咨询漏斗暂不可用")
            try:
                retouch_raw = pull_table(feishu, TABLES["retouch"], RETOUCH_FIELDS, tmp, "retouch")
            except MissingConfigError:
                retouch_raw = []
                warn.append("未配置 PSH_TABLE_RETOUCH：修图/交付队列暂不可用")
            try:
                partners_raw = pull_table(feishu, TABLES["partners"], PARTNER_FIELDS, tmp, "partners")
            except MissingConfigError:
                partners_raw = []
                warn.append("未配置 PSH_TABLE_PARTNERS：B 端 Top20 暂不可用")
            except FatalPullError:
                raise
            except Exception as exc:  # 往来表失败不拖垮整页
                partners_raw = []
                warn.append("往来表读取失败，B 端 Top20 暂不可用：" + str(exc)[:120])
            try:
                customers_raw = pull_table(feishu, TABLES["customers"], [], tmp, "customers")
            except MissingConfigError:
                customers_raw = []
                customers_reason = "未配置 PSH_TABLE_CUSTOMERS：飞书「客资」表未接入，客资页无法显示"
                warn.append("未配置 PSH_TABLE_CUSTOMERS：客资页空态（客资表未接入）")
            except FatalPullError:
                raise
            except Exception as exc:  # 客资表失败只让客资页空态，不拖垮整页
                customers_raw = []
                customers_reason = "飞书「客资」表读取失败：" + str(exc)[:120]
                warn.append("客资表读取失败，客资页暂不可用：" + str(exc)[:120])
        snap = build(orders_raw, leads_raw, retouch_raw, warn,
                     customers_raw, customers_reason, partners_raw)
        # 客资表里的消息频次（近 30/90 天）→ 给 inquiry.all 补上，用于排除「高频联系/朋友」
        msg_map = {}
        for r in customers_raw:
            u = cell(r.get("username"))
            if u:
                msg_map[u] = (int(num(r.get("msg_count_30d"))), int(num(r.get("msg_count_90d"))))
        inquiry_all = (snap.get("inquiry") or {}).get("all") or []
        for l in inquiry_all:
            pair = msg_map.get(l.get("username")) or (0, 0)
            l["msg30"], l["msg90"] = pair
        contact_map = build_contact_map(customers_raw)
        snap["b2b"] = build_b2b(orders_raw, partners_raw, inquiry_all,
                                today=datetime.now(CST).date(), contact_map=contact_map)
        # S-01：客资表 username → record_id，供 UI 写 last_outcome 用
        rec_by_user = {}
        for r in customers_raw:
            u = cell(r.get("username"))
            if u and r.get("record_id"):
                rec_by_user[u] = r.get("record_id")
        for x in (snap["b2b"].get("pool") or []) + (snap["b2b"].get("items") or []):
            x["feishuRecordId"] = rec_by_user.get(x.get("username") or "") or ""
        for x in ((snap["b2b"].get("ice") or {}).get("items") or []):
            if not x.get("recordId"):
                x["recordId"] = rec_by_user.get(x.get("username") or "") or "";
        snap["fetchSeconds"] = round(time.time() - started, 1)
        snap["daily"] = read_daily()
        snap["aiTodo"] = build_ai_todo()
        # A2：快照只留手机号后四位，全量号进 600 的本机 phones.json
        mask_phones(snap, out.parent / "phones.json")
    except FatalPullError as exc:
        # 配置/权限类错误：硬失败，不写旧缓存，避免「看起来有数」
        # 即使 --quiet 也打印：缺环境变量必须让调用方（Host / 面板）看到明确原因。
        msg = str(exc)[:400]
        print(json.dumps({"ok": False, "stale": False, "fatal": True, "reason": msg},
                         ensure_ascii=False))
        return 1
    except Exception as exc:  # noqa: BLE001
        if out.exists():
            snap = json.loads(out.read_text(encoding="utf-8"))
            snap["stale"] = True
            snap["staleReason"] = f"{type(exc).__name__}: {exc}"[:300]
            snap["staleAt"] = datetime.now(CST).isoformat(timespec="seconds")
            _atomic_write_json(out, snap, mode=0o600)
            if not args.quiet:
                print(json.dumps({"ok": False, "stale": True, "reason": snap["staleReason"]},
                                 ensure_ascii=False))
            return 2
        print(json.dumps({"ok": False, "stale": False, "reason": str(exc)[:400]}, ensure_ascii=False))
        return 1

    _atomic_write_json(out, snap, mode=0o600)
    if not args.quiet:
        print(json.dumps({
            "ok": True, "out": str(out),
            "orders": snap["tables"]["orders"],
            "headline": snap["headline"],
            "collect": snap["actions"]["collectTotal"],
            "retouch": snap["actions"]["retouchTotal"],
            "upcoming": snap["core"]["upcomingCount"],
            "fetchSeconds": snap["fetchSeconds"],
        }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
