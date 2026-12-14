#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""issue #1 前端回归用临时快照：用假数据驱动 collect.build()，写到指定目录。

只写调用方给的临时目录，不碰任何真实缓存。
用法：python3 verify/issue1-fixtures.py <输出目录>
"""
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("PSH_ISSUE1_ROOT") or (HERE / "..")).resolve()
sys.path.insert(0, str(ROOT))
os.environ.setdefault("PSH_CACHE_DIR", "/tmp/psh-issue1-cache")
os.environ["PSH_MONTHLY_TARGET"] = "18"

import collect  # noqa: E402

CST = collect.CST
TODAY = datetime.now(CST).date()


def d(offset):
    return (TODAY + timedelta(days=offset)).isoformat()


def order(rid, day, price, status, order_status="自己+", deposit=0, **kw):
    row = {
        "record_id": rid,
        "⏰档期": day,
        "💰成交价": price,
        "🆘营业净额": round(price * 0.7, 2),
        "付款状态": status,
        "订单状态": order_status,
        "类别": kw.pop("category", "婚礼"),
        "定金": deposit,
        "📸主拍": "示例·摄影师",
        "👰🤵新人信息": "示例·客户",
        "下单|推荐": kw.pop("ref", ""),
        "接单|对接": kw.pop("handler", ""),
    }
    row.update(kw)
    return row


def retouch(rid, day, due, **kw):
    row = {
        "record_id": rid,
        "⏰档期": day,
        "类别": kw.pop("category", "婚礼"),
        "📸主拍": "示例·摄影师",
        "💯修图进度": kw.pop("progress", "3.精修中"),
        "备注": kw.pop("note", "示例备注"),
        "📅约定交付日": due,
        "催片次数": kw.pop("urge", ""),
        "⏰最终完成时间": "",
        "archived": False,
    }
    row.update(kw)
    return row


def build(orders=None, customers=None, retouch_rows=None):
    return collect.build(orders or [], [], retouch_rows or [], [],
                         customers or [], "", [])


def main(outdir):
    out = Path(outdir)
    out.mkdir(parents=True, exist_ok=True)

    def write(name, snap):
        (out / (name + ".json")).write_text(
            json.dumps(snap, ensure_ascii=False, indent=2), encoding="utf-8")

    # 01：成交 10000 / 定金 3000 / 己付定金，40 天前
    write("s01", build([order("rec01", d(-40), 10000, "己付定金", deposit=3000)]))
    # 02：两笔退单（40 天前 / 明天），各 6800 未付定金
    write("s02", build([
        order("rec02a", d(-40), 6800, "未付定金", order_status="退单"),
        order("rec02b", d(1), 6800, "未付定金", order_status="退单"),
    ]))
    # 03：明天 5000 已付全款，定金栏 0
    write("s03", build([order("rec03", d(1), 5000, "已付全款", deposit=0)]))
    # 07：明天起连续 12 天各 1 场；前 10 场已付定金，最后 2 场未付定金
    write("s07", build([
        order("rec07-%02d" % i, d(i + 1), 5000,
              "已付定金" if i < 10 else "未付定金",
              deposit=1000 if i < 10 else 0)
        for i in range(12)
    ]))
    # 09：账龄恰好 90 天的一笔 1500 欠款
    write("s09", build([order("rec09", d(-90), 1500, "未付定金")]))
    # 10：没有档期日的未结订单 2400
    write("s10", build([order("rec10", "", 2400, "未付定金")]))
    # 11：本月唯一一名客资（最后联系日=今天）
    write("s11", build(customers=[{
        "record_id": "recC11", "lead_id": 1, "name": "示例·林女士", "type": "B",
        "contact": "待联系", "dq_count": 2, "days_silent": 4, "last_msg": d(0),
        "inquiry_count": 2, "stage": "未成交_仍在决策", "priority": "P1",
    }]))
    # 13：未来 60 天排 48 场（目标 36）
    write("s13", build([
        order("rec13-%02d" % i, d(i + 1), 1000, "已付全款") for i in range(48)
    ]))
    # 04：保留旧快照（昨天 12:34），刷新失败时不应假装成功
    s04 = build([order("rec04", d(1), 5000, "已付全款")])
    yesterday = (TODAY - timedelta(days=1)).isoformat()
    s04["builtAt"] = yesterday + "T12:34:00+08:00"
    write("s04", s04)
    # 06：交付页有一条带约定日期（已过期）的修图记录，用来测试清空日期
    write("s06", build(
        [order("rec06", d(-10), 5000, "已付定金", deposit=1000)],
        retouch_rows=[retouch("recR06", d(-10), d(-2))],
    ))
    print("已生成 issue1 临时快照：" + str(out))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("用法：python3 verify/issue1-fixtures.py <输出目录>", file=sys.stderr)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
