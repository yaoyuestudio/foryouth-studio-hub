# fixtures/ — 客资表填写模板（全假数据）

> 这里的每一行都是**合成示例**，用于说明飞书「客资」表怎么填。
> 不含任何真实客户、员工、合作商信息，也不含手机号、身份证号、真实表 ID。

## 文件

| 文件 | 内容 | 用在哪 |
|:---|:---|:---|
| `客资表填写模板.csv` | 3 条全假示例（`示例·林女士` / `示例·周先生` / `示例·陈女士`） | 飞书「客资」表的填写 / 导入模板 |

## 数据从哪来

公开版的客资数据**只来自一张飞书表**：`客资`（表 ID 通过 `PSH_TABLE_CUSTOMERS` 配置），**由你人工填写**。
不读取本机聊天记录或通讯录，也不接入任何自动化抓取。没有这张表 / 表里为空时，客资页显示空态与原因，不编数据。

## 怎么填

1. 在飞书多维表格里建 `客资` 表，字段名照下面「列名」逐字对齐（详细字段说明见 `docs/BASE-SCHEMA.md` 的「客资」一节）。
2. 可以直接照着 `客资表填写模板.csv` 填，或先导入这份 CSV 再改（导入前把示例行替换成你自己的记录）。
3. 把表 URL 里的 `table=tbl…` 填进环境变量 `PSH_TABLE_CUSTOMERS`，再跑 `python3 collect.py`。

## 列名（与飞书「客资」表字段一致）

`name, type, contact, summary, increment, note, last_msg, days_silent, stage, priority, lead_id, username, updated_at, inquiry_count, dq_count, msg_count_90d, msg_count_30d, last_outcome_at, last_outcome, archived_at, archived, order_source, source_channel, 婚期`

最少要有的列：`name, type, dq_count, last_msg, days_silent, stage, priority, summary, 婚期`。
`lead_id` 请填唯一数字；`username` 用于和消息频次 / 回写匹配，填一个稳定的占位标识即可。

## 提醒口径（面板按表字段算）

| 队列 | 条件 | 排序 |
|:---|:---|:---|
| B 端待联系 | `type = B` 且 `dq_count > 0` 且 `days_silent > 30` | 问档期次数↓，同次数按沉默天数↓ |
| C 端待回访 | `type = C` 且 `stage = 未成交_仍在决策` 且 `days_silent ≤ 14` | 沉默天数↑ |

- 「按月 / 按年」统计按 `last_msg`（最后联系日）归集人数。
- 没填 `days_silent` 的记录不进提醒；`days_silent` 请按填表当天自己算（示例按 2026-12-14 算）。
- 示例里的 `type/stage/dq_count/days_silent` 故意做成：林女士进 B 提醒、周先生进 C 提醒、陈女士不进提醒。

## 说明

- 模板里的日期示例以 **2026-12-14** 为基准；你自己用时按当天重算 `days_silent`。
- 模板里没有任何 .db / SQLite / 本地数据库依赖：客资只存在你自己的飞书 Base 里。
- 真实数据请只填在你自己的飞书 Base，不要把真实客户信息提交回本仓库。
