#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""issue #1 回归（collect.py 算数侧）：01/02/03/07/08/09/12/13。

全部用假数据直接调用 collect.build()，不连飞书、不写真实缓存。

用法：
  python3 verify/issue1-collect.py
  PSH_ISSUE1_ROOT=<另一份仓库> python3 verify/issue1-collect.py   # 负控：旧代码应红
"""
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("PSH_ISSUE1_ROOT") or (HERE / "..")).resolve()
sys.path.insert(0, str(ROOT))

os.environ.setdefault("PSH_CACHE_DIR", "/tmp/psh-issue1-cache")
os.environ["PSH_MONTHLY_TARGET"] = "18"  # 固定示例目标：60 天 = 36 场，避免本机 env 影响断言

import collect  # noqa: E402

CST = collect.CST
TODAY = datetime.now(CST).date()
RESULTS = []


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
        # 默认让渠道/来源保持占位，避免污染渠道榜
        "下单|推荐": kw.pop("ref", ""),
        "接单|对接": kw.pop("handler", ""),
    }
    row.update(kw)
    return row


def check(tid, name, cond, detail=""):
    RESULTS.append((tid, name, bool(cond)))
    print(("  ✓ " if cond else "  ✗ ") + tid + " " + name + ((" — " + str(detail)) if detail else ""))


def snap(orders, customers=None, partners=None):
    return collect.build(orders, [], [], [], customers or [], "", partners or [])


def main():
    print("— 01 应收 / 账龄 / 催收都扣已收定金")
    s = snap([order("rec01", d(-40), 10000, "己付定金", deposit=3000)])
    c = s["core"]
    ag = {x["label"]: x for x in s["aging"]}
    col = s["actions"]["collectAll"]
    check("01-a", "应收 = 成交价 − 已收定金（7000）",
          c["unsettledAmount"] == 7000 and c["unsettledCount"] == 1,
          "unsettled=%s/%s" % (c["unsettledAmount"], c["unsettledCount"]))
    check("01-b", "账龄 31-60 天金额 = 7000",
          ag.get("31-60天", {}).get("amount") == 7000,
          ag.get("31-60天"))
    check("01-c", "催收 queue amount=7000，成交价/已收定金单独保留",
          len(col) == 1 and col[0]["amount"] == 7000 and col[0]["price"] == 10000 and col[0]["receivedDeposit"] == 3000,
          col[0] if col else "empty")
    check("01-d", "首屏结论应收 ¥7,000（不是 10,000）",
          "应收 ¥7,000" in s["headline"] and "10,000" not in s["headline"], s["headline"])

    print("— 02 退单保留历史、释放档期、不计营收/催款")
    s = snap([
        order("rec02a", d(-40), 6800, "未付定金", order_status="退单"),
        order("rec02b", d(1), 6800, "未付定金", order_status="退单"),
    ])
    c = s["core"]
    check("02-a", "应收 0 单 / 0 元", c["unsettledAmount"] == 0 and c["unsettledCount"] == 0,
          "%s/%s" % (c["unsettledAmount"], c["unsettledCount"]))
    check("02-b", "未来 60 天已排 0 场（明天的退单不再占档）",
          c["booked60"] == 0 and c["upcomingCount"] == 0,
          "booked60=%s upcoming=%s" % (c["booked60"], c["upcomingCount"]))
    check("02-c", "营收 0 元 / 退单 2 单单列（总单数保留 2）",
          c["totalRevenue"] == 0 and c["voidCount"] == 2 and c["totalCount"] == 2,
          "total=%s/%s" % (c["totalRevenue"], c["totalCount"]))
    check("02-d", "退单历史仍保留 2 行并打 void 标记",
          len(s["orders"]) == 2 and all(x.get("void") for x in s["orders"]),
          len(s["orders"]))
    check("02-e", "不催款 / 无逾期提醒",
          s["actions"]["collectTotal"] == 0 and not any("逾期" in w and "未结清" in w for w in s["warnings"]),
          s["warnings"])

    print("— 03 已付全款不再计未来回款 / 不再提醒收定金")
    s = snap([order("rec03", d(1), 5000, "已付全款", deposit=0)])
    gaps = s["actions"]["gaps"]
    up = s["actions"]["upcoming"]
    check("03-a", "应收 0", s["core"]["unsettledAmount"] == 0, s["core"]["unsettledAmount"])
    check("03-b", "无「未来档期但没收定金」提醒",
          not any(g.get("kind") == "deposit" for g in gaps), gaps)
    check("03-c", "未来档期 outstanding=0 · receivedDeposit=0（无 needsDeposit）",
          bool(up) and up[0].get("outstanding") == 0 and up[0].get("receivedDeposit") == 0
          and "needsDeposit" not in up[0],
          up[0] if up else "empty")
    check("03-d", "未来待收金额 0", s["core"]["upcomingAmount"] == 0, s["core"]["upcomingAmount"])

    print("— 07 沟通 / 拍摄统计全量未来档期，不只前 10 场")
    rows = [order("rec07-%02d" % i, d(i + 1), 5000,
                  "已付定金" if i < 10 else "未付定金",
                  deposit=1000 if i < 10 else 0) for i in range(12)]
    s = snap(rows)
    up = s["actions"]["upcoming"]
    miss = [x for x in up if (x.get("receivedDeposit") or 0) == 0 and (x.get("outstanding") or 0) > 0]
    check("07-a", "actions.upcoming 返回 12 场（不再截断到 10）", len(up) == 12, len(up))
    check("07-b", "其中未收定金 2 场", len(miss) == 2, len(miss))
    check("07-c", "core.upcomingCount 与列表一致 = 12", s["core"]["upcomingCount"] == 12, s["core"]["upcomingCount"])

    print("— 08 无 lead_id 的已联系客户不进破冰榜")
    customers = [
        {"record_id": "recC08A", "lead_id": 11, "name": "示例·甲", "type": "B", "contact": "已联系",
         "dq_count": 2, "days_silent": 55, "last_msg": d(-55), "inquiry_count": 3,
         "stage": "未成交_仍在决策", "priority": "P1"},
        {"record_id": "recC08B", "name": "示例·乙", "type": "B", "contact": "已联系",
         "dq_count": 2, "days_silent": 55, "last_msg": d(-55), "inquiry_count": 3,
         "stage": "未成交_仍在决策", "priority": "P1"},
    ]
    s = snap([], customers=customers)
    inq = s["inquiry"]["all"]
    build_contact_map = getattr(collect, "build_contact_map", lambda rows: {})
    cmap = build_contact_map(customers)
    b2b = collect.build_b2b([], [], inq, contact_map=cmap)
    check("08-a", "两人都没有 lead_id 也能按 record_id 找到联系状态",
          all(l.get("contactKey") in cmap and cmap.get(l.get("contactKey")) == "已联系" for l in inq),
          [(l["name"], l.get("contactKey")) for l in inq])
    check("08-b", "破冰榜 0 人（有 lead_id 的 / 没 lead_id 的都排除）",
          b2b["ice"]["meta"]["total"] == 0 and b2b["ice"]["meta"]["skippedContacted"] == 2,
          b2b["ice"]["meta"])
    # 负控：把联系状态改回待联系，同样两人应重新上榜
    pending = [{**r, "contact": "待联系"} for r in customers]
    s2 = snap([], customers=pending)
    b2b2 = collect.build_b2b([], [], s2["inquiry"]["all"],
                             contact_map=build_contact_map(pending))
    check("08-c", "未联系的同样两人仍在破冰榜（负控）",
          b2b2["ice"]["meta"]["total"] == 2, b2b2["ice"]["meta"])

    print("— 09 第 89 / 90 / 91 天账龄归属一致")
    s = snap([
        order("rec09a", d(-89), 1500, "未付定金"),
        order("rec09b", d(-90), 1500, "未付定金"),
        order("rec09c", d(-91), 1500, "未付定金"),
    ])
    ag = {x["label"]: x for x in s["aging"]}
    check("09-a", "61-89 天 = 1 单 1500", ag.get("61-89天", {}).get("count") == 1 and ag.get("61-89天", {}).get("amount") == 1500,
          ag.get("61-89天"))
    check("09-b", "90 天以上 = 2 单 3000（第 90 天归 90+）",
          ag.get("90天以上", {}).get("count") == 2 and ag.get("90天以上", {}).get("amount") == 3000,
          ag.get("90天以上"))
    check("09-c", "core.overdue90 与分桶一致（2 单 / 3000）",
          s["core"]["overdue90Count"] == 2 and s["core"]["overdue90Amount"] == 3000,
          (s["core"]["overdue90Count"], s["core"]["overdue90Amount"]))
    check("09-d", "旧标签 61-90 天已不存在", "61-90天" not in ag, list(ag))

    print("— 12 偶数样本中位提前期取中间两项均值")
    s = snap([
        order("rec12a", d(10), 1000, "已付全款", **{"￥订单时间￥": d(8)}),
        order("rec12b", d(20), 1000, "已付全款", **{"￥订单时间￥": d(10)}),
    ])
    check("12-a", "提前 2 天 / 10 天 → 中位 6 天（不是 10）",
          s["growth"]["leadTimeMedian"] == 6, s["growth"]["leadTimeMedian"])
    s = snap([
        order("rec12c", d(10), 1000, "已付全款", **{"￥订单时间￥": d(8)}),
        order("rec12d", d(20), 1000, "已付全款", **{"￥订单时间￥": d(10)}),
        order("rec12e", d(40), 1000, "已付全款", **{"￥订单时间￥": d(30)}),
    ])
    check("12-b", "奇数样本仍取中间值（2 / 10 / 10 → 10）",
          s["growth"]["leadTimeMedian"] == 10, s["growth"]["leadTimeMedian"])

    print("— 13 超额后缺口为 0，不再显示负数 / 不触发预警")
    rows = [order("rec13-%02d" % i, d(i + 1), 1000, "已付全款") for i in range(48)]
    s = snap(rows)
    check("13-a", "gap60 下限 0（目标 36 / 已排 48）",
          s["core"]["gap60"] == 0 and s["growth"]["next60"]["gap"] == 0,
          s["core"]["gap60"])
    check("13-b", "over60 = 12", s["core"].get("over60") == 12 and s["growth"]["next60"].get("over") == 12,
          s["core"].get("over60"))
    check("13-c", "首屏写「超额 12 场」，不出现负缺口",
          "超额 12 场" in s["headline"] and "-12" not in s["headline"], s["headline"])
    check("13-d", "不触发缺口预警", not any("缺口" in w for w in s["warnings"]), s["warnings"])

    print("— 14 快照字段名与真实中台 2.21.38 对齐")
    s = snap([
        order("rec14a", d(-40), 10000, "已付定金", deposit=3000),
        order("rec14b", d(1), 5000, "未付定金", deposit=3000),
        order("rec14c", d(2), 6800, "未付定金", order_status="退单"),
        order("rec14d", d(4), 4000, "已付定金", deposit=1000),
    ])
    by_rid = {x["recordId"]: x for x in s["orders"]}
    oa, ob, oc = by_rid["rec14a"], by_rid["rec14b"], by_rid["rec14c"]
    check("14-a", "orders[] 用 void / outstanding / receivedDeposit，不再有 cancelled / balance / needsDeposit",
          all(k in oa for k in ("void", "outstanding", "receivedDeposit"))
          and not any(k in oa for k in ("cancelled", "balance", "needsDeposit")),
          sorted(oa.keys()))
    check("14-b", "已付定金：receivedDeposit=3000 · outstanding=7000",
          oa["receivedDeposit"] == 3000 and oa["outstanding"] == 7000,
          (oa["receivedDeposit"], oa["outstanding"]))
    check("14-c", "付款状态含「未付定金」→ 定金按 0 认，outstanding=成交价",
          ob["receivedDeposit"] == 0 and ob["outstanding"] == 5000,
          (ob["receivedDeposit"], ob["outstanding"]))
    check("14-d", "退单：void=true · receivedDeposit=0 · outstanding=0",
          oc["void"] is True and oc["receivedDeposit"] == 0 and oc["outstanding"] == 0, oc)
    check("14-e", "core.voidCount 取代 cancelledCount；totalCount 保留全部行（含退单）",
          s["core"].get("voidCount") == 1 and s["core"].get("totalCount") == 4
          and "cancelledCount" not in s["core"],
          (s["core"].get("voidCount"), s["core"].get("totalCount")))
    col = s["actions"]["collectAll"]
    check("14-f", "actions.collectAll[] 带 receivedDeposit，无 balance/deposit",
          bool(col) and all("receivedDeposit" in x and "amount" in x and "price" in x for x in col)
          and all("balance" not in x and "deposit" not in x for x in col),
          sorted(col[0].keys()) if col else "empty")
    up = s["actions"]["upcoming"]
    check("14-g", "actions.upcoming[] 带 receivedDeposit/outstanding，无 balance/needsDeposit/settled/free",
          bool(up) and all(k in up[0] for k in ("receivedDeposit", "outstanding"))
          and not any(k in up[0] for k in ("balance", "needsDeposit", "settled", "free")),
          sorted(up[0].keys()) if up else "empty")
    gaps = {g["kind"]: g for g in s["actions"]["gaps"]}
    check("14-h", "no_deposit 用 receivedDeposit===0 && price>0：只命中 rec14b（未付定金），已付定金/退单不入库",
          gaps.get("deposit", {}).get("count") == 1 and gaps.get("deposit", {}).get("amount") == 5000,
          gaps.get("deposit"))

    failed = [r for r in RESULTS if not r[2]]
    print("\n" + ("✗" if failed else "✓") + " issue1-collect：%d/%d 通过" % (len(RESULTS) - len(failed), len(RESULTS)))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
