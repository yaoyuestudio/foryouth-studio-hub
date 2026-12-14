# 架构说明（ARCHITECTURE）

> 这份文档说明 ForYouth Studio Hub 的三层结构、数据怎么流、哪些字段能写回、缓存放哪、以及怎么把它从「作者本机」隔离开。
> 面向想改造 / 二次开发 / 自己部署的人；普通使用只需看 [README](../README.md) 的快速开始。

## 一、三层结构

| 层 | 文件 | 职责 | 运行在哪 |
|:---|:---|:---|:---|
| **Host** | `index.js` | 注册唯一路由 `POST /api/photo-studio-hub`；读快照、拉飞书、写回白名单字段、记审计；提供 `studio_snapshot` 工具 | DSH 进程（Node） |
| **Host（独立网页模式）** | `standalone/server.mjs` | 同一条 `POST /api/photo-studio-hub` 路由的只读子集：读快照、刷新、本地状态、热补丁、联系结果本地记录；未启用端点明确报错 | 本机 Node 进程（`npm run standalone`） |
| **Client** | `client.js`（构建产物，内嵌 `console.html` / `wechat.html` / `deck.html`） | 工作台 / 客资页 / 3D 驾驶舱；只发 `{endpoint, payload}`，不直接连飞书 | 浏览器 / DSH 内置页 |
| **数据层** | `collect.py`、`todo_state.py` | 用官方飞书 CLI 只读拉取 11 张表 → `snapshot.json`；AI 待办四态写回 | Python 3（标准库） |

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {
  'primaryColor': '#FFB5C2',
  'primaryTextColor': '#5C3D4A',
  'primaryBorderColor': '#E89AAA',
  'lineColor': '#C4B5C4',
  'secondaryColor': '#B5EAD7',
  'tertiaryColor': '#FFF1E6'
}}}%%
flowchart TB
    subgraph DATA["数据层 · Python 3 标准库"]
      A["飞书多维表格<br/>11 表 · 271 字段"]
      B["collect.py<br/>官方 CLI 只读拉取"]
      C["snapshot.json<br/>本地缓存"]
      A -->|只读| B --> C
    end
    subgraph HOST["Host · index.js（DSH 进程）"]
      D["POST /api/photo-studio-hub<br/>snapshot / refresh / write / audit"]
      E["白名单写回<br/>写前读旧值 → 写 → 读回"]
    end
    subgraph CLIENT["Client · client.js（浏览器）"]
      F["工作台<br/>今日 / 增长 / 订单 / 现金 / 交付"]
      G["客资页<br/>飞书客资表，人工填写"]
      H["驾驶舱<br/>椭圆 / Qoder / 横鱼 / 竖鱼"]
    end
    C --> D
    D --> F
    D --> G
    D --> H
    E -.->|写回 + 审计| A
    D --> E
    style A fill:#B8D4E3,stroke:#8BB0C4,color:#3D4A5C
    style B fill:#D5C6E0,stroke:#B5A6C0,color:#4A3D5C
    style C fill:#D5C6E0,stroke:#B5A6C0,color:#4A3D5C
    style D fill:#FFB5C2,stroke:#E89AAA,color:#5C3D4A
    style E fill:#FFB5C2,stroke:#E89AAA,color:#5C3D4A
    style F fill:#B5EAD7,stroke:#8CC4A8,color:#3D5C4A
    style G fill:#B5EAD7,stroke:#8CC4A8,color:#3D5C4A
    style H fill:#B5EAD7,stroke:#8CC4A8,color:#3D5C4A
```

### 两种 Host 形态：DSH 插件与独立网页模式

**独立网页模式与 DSH 插件共用同一套页面与 `/api/photo-studio-hub` 协议。** 前端（`console.html` / `deck.html` / `wechat.html`）只认这条路由，所以换 Host 不用改页面；两种 Host 的差别只在「实现了哪些端点」：

| | DSH 插件（原生） | 独立网页模式 |
|:---|:---|:---|
| Host | `index.js`，跑在 DSH 进程里 | `standalone/server.mjs`，本机 Node 进程 |
| 启动 | 装进 DSH profile 并重启 DSH | `npm run standalone`（可带 `--port` / `--snap` / `--dir`） |
| 静态页面 | 不负责（DSH 侧栏加载 `client.js`） | 直接托管仓库根下的页面 / 样式 / 脚本 / 资源（`/` → `console.html`，防目录穿越） |
| 已实现端点 | 全部 | `snapshot` / `refresh` / `state` / `save-state` / `wechat-state` / `save-wechat-state` / `overrides` / `audit` / `contact-log` |
| 未启用端点 | — | `write` / `save-todo-state` / `asr` → 明确返回 `{ok:false,error:{code, message:'独立网页模式未启用该功能（DSH 插件模式可用）'}}` |
| 写回飞书 / 待办四态 / 语音 | ✅ | ❌ |

独立网页模式只做「看 + 本地状态」：快照直接读 `--snap` 指定的文件；`refresh` 真执行 `python3 collect.py --out <snap>`，失败如实返回错误，不把旧缓存伪装成刷新成功。它不写飞书、不产生写回审计（`audit` 返回空列表）。

## 二、一次读的数据流

1. Client 启动 → `POST /api/photo-studio-hub {endpoint:'snapshot'}`。
2. Host 先看本地 `snapshot.json`：
   - 缓存年龄 < **30 分钟**（`CACHE_TTL_MS`）→ 直接返回缓存；
   - 超过 30 分钟 → 调 `collect.py` 重新拉飞书；
   - 拉取失败 → 返回上一次缓存，并置 `stale=true` + `staleReason`，面板显式提示「这是旧数」，不假装新鲜。
3. `collect.py` 用官方飞书 CLI **只读**读取 11 张表，算成一份 `snapshot.json`：营收 / 应收账龄 / 档期缺口 / 咨询漏斗 / 修图队列 / 客资提醒 / 渠道等。
4. Client 只拿这份快照渲染；驾驶舱与工作台共用同一份快照（同一页 iframe 注入，不二次请求）。
5. 手动刷新：Client 调 `endpoint:'refresh'`，Host 忽略缓存强制重拉（约 7 秒）。
6. 独立网页模式：`snapshot` 直接读 `--snap`（默认 `$PSH_CACHE_DIR/snapshot.json`）；`refresh` 真跑 `collect.py --out <snap>`，子进程失败 / 超时 / 快照不可读都返回错误原因，不假装成功。
7. 刷新失败时（两种模式）：保留旧快照并置 `stale=true`，页面提示「刷新失败 + 旧快照完整日期时间」，不显示「快照已刷新」。

### 算数口径（v1.2.1 起，`collect.py` 一处定义；v1.2.2 起字段名与真实中台统一）

- 应收 / 账龄 / 催款金额 = 成交价 − 已收定金（未收部分）；`orders[].outstanding` 为唯一口径，`orders[].receivedDeposit` 为已收定金（退单 / 免单 / 已结清为 0），界面只展示 / 派生。
- 退单（`订单状态=退单`，`orders[].void=true`）保留在订单历史里，但不计营收、不占档期、不进应收 / 催款 / 渠道统计；退单数单列 `core.voidCount`，`core.totalCount` 保留全部表行数。
- 已付全款 / 免单不计未来回款；只有未来 14 天内、`!void && !settled && !free && receivedDeposit===0 && price>0` 才提醒收定金。
- 快照字段名与真实中台一致：`orders[].void / receivedDeposit / outstanding`、`core.voidCount`、`actions.collectAll[].receivedDeposit`、`actions.upcoming[].receivedDeposit / outstanding`；`console.js` 用 `orderOutstanding()` / `depositPaid()` / `gapLabel()` / `inqYearPair()`。
- 账龄分桶：未到期 / 0-30 / 31-60 / 61-89 / 90 天以上（含第 90 天）/ 无档期日；90+ 筛选与汇总同口径。
- 未来 60 天缺口下限 0；超过目标时另算 `over60`，首屏与驾驶舱显示「超额 N 场」，不触发缺口预警。
- `leadTimeMedian` 偶数样本取中间两项均值；`actions.upcoming` 返回全量未来档期，展示端自行截断。
- 破冰榜的联系状态按客资 `lead_id`，缺省用 `record_id` / 行号兜底，已联系客户不重复上榜。

## 三、一次写的数据流（白名单）

写回只有一条链路：`endpoint:'write'` → Host 校验字段在白名单内 → **写前读旧值** → 调飞书 CLI 更新 → **写后读回核对** → 记一条审计 → 返回结果。

| 表 | 允许写的字段 | 类型 |
|:---|:---|:---|
| 订单（档期表） | `付款状态`、`付款备注`、`费用状态1️⃣`、`流程`、`订单状态`、`📸主拍`、`拍摄人员` | 单选 / 文本 / 多选 |
| 修图进度 | `💯修图进度`、`备注`、`⏰最终完成时间`、`📅约定交付日`、`催片次数` | 单选 / 文本 / 日期 |
| 客资 | `last_outcome`、`last_outcome_at` | 单选 / 日期 |
| 待办 | `status`、`done_at`、`snooze_until`、`note` | 单选 / 日期 / 文本 |

⛔ **金额、公式、附件、关联字段一律不写**；白名单之外的表/字段直接拒绝。

- 审计写入 `$PSH_CACHE_DIR/write-audit.ndjson`，一条一行，含时间、表、记录、旧值、新值、结果。
- 写失败不吞错：返回 `ok:false` + 原因；界面提示「没同步」，不假装已生效。
- 只表示日期的字段（`📅约定交付日` / `snooze_until`）：写前冲突与写后读回都先按北京时间折算日历日再比较（`2026-12-10` 与 `2026-12-10T00:00:00+08:00` 视为同一天）；`null` / 空串表示主动清空。

## 四、本地状态与缓存

| 文件 / 目录 | 默认位置 | 内容 | 谁能改 |
|:---|:---|:---|:---|
| `snapshot.json` | `$PSH_CACHE_DIR` | 飞书快照（面板的唯一数据源） | `collect.py` / Host |
| `panel-state.json` | `$PSH_CACHE_DIR` | 工作台本地状态（待办 / C 端提醒） | Host |
| `wechat-state.json` | `$PSH_CACHE_DIR` | 客资页本地状态（已联系 / 稍后 / 备注） | Host |
| `contact-log.ndjson` | `$PSH_CACHE_DIR` | 联系结果本地记录（一行一条） | Host 追加 |
| `write-audit.ndjson` | `$PSH_CACHE_DIR` | 写回审计 | Host 追加 |
| `daily/YYYY-MM-DD.json` | `$PSH_DAILY_DIR` | 每日总结（可选，没有就显示「今天的日报还没生成」） | 外部生成 |
| `ai-todo.json` / `schedule-gap.json` | `$PSH_CACHE_DIR` | AI 副驾两路数据（可选） | 外部生成 |

> 客资表本身只在**你的飞书 Base**里；本地只存「已联系 / 稍后 / 备注」这类界面状态，不存客资正文。
> 独立网页模式会写 `panel-state.json` / `wechat-state.json` / `contact-log.ndjson`，不写 `write-audit.ndjson`（它没有写回能力）。

## 五、隔离：缓存 / 配置 / 路由都可换

这套代码原本是给作者本机用的，但所有「贴本机」的东西都收到了边界上：

| 项 | 怎么换 | 影响 |
|:---|:---|:---|
| **缓存目录** | `PSH_CACHE_DIR` | 快照 / 状态 / 审计 / 手机号小库全部跟着走；测试时可指向临时目录 |
| **配置目录** | DSH profile 自己的 `package.json` + 环境变量文件（如 `~/.config/photo-studio-hub/env.sh`） | 换 profile / 换机器不用改源码 |
| **飞书 Base** | `PSH_BASE_TOKEN` + `PSH_TABLE_*` | 每个使用者用自己的 Base；代码里没有任何写死的 Base token / 表 ID |
| **界面端点** | 默认 `POST /api/photo-studio-hub`；前端所有请求集中在 `api()`，并支持 `window.__PSH_OVERRIDES_ENDPOINT` 覆盖（调试 / 联调） | 换路由只需改 Host 一处常量 + 前端默认值；`index.js` 与 `standalone/server.mjs` 共用这条路由 |
| **独立网页 Host** | `node standalone/server.mjs`（`--port` / `--snap` / `--dir`） | 不启动 DSH；状态仍写 `PSH_CACHE_DIR`，默认 `--snap` 也指向那里 |
| **热补丁目录** | `PSH_OVERRIDES_DIR` | 改颜色 / 间距 / 文案不重建产物，覆盖层只读、坏 JSON 静默降级 |
| **飞书 CLI** | `PSH_FEISHU_CLI` | 有现成的 `feishu` 包装器就直接复用，不必装第二份登录态 |
| **目标数字** | `PSH_MONTHLY_TARGET` / `PSH_TARGET_TEAM` / `PSH_TARGET_NET` | 默认是示例值，按自己的经营目标改 |

### 换 Base 的最小步骤

1. 按 [tables/README.md](../tables/README.md) 在自己的飞书里建表。
2. 把新 Base token 与表 ID 填进环境变量（不要写进仓库）。
3. 换一个空的 `PSH_CACHE_DIR`（或先挪走旧缓存），再跑 `python3 collect.py`。
4. `./verify/check.sh` 可以跳过（基线是作者数据的）；至少打开页面确认「今天 / 应收 / 客资」三块有数。

## 六、界面与构建边界

- **源码**：`console.template.html` + `console.js` + `deck.template.html` + `deck.css` + `deck.js` + `wechat.template.html` + `wechat.css` + `wechat.js`。
- **产物**：`console.html` / `deck.html` / `wechat.html` / `client.js`（`bash tools/build.sh` 生成，**不要手改**）。
- 构建链：`build-qoder.py` → `build-console.py`（内部串 `build-client.py`）→ `build-wechat.py`。
- 驾驶舱由 Host 把同一份快照算成模块视图模型，通过 iframe `srcdoc` 注入；驾驶舱只把动作 `postMessage` 回宿主，不自己 fetch、不写飞书。

## 七、边界与不做的事

| 不做 | 原因 |
|:---|:---|
| 不做 SaaS / 多租户 / 账号体系 | 定位是「装在自己机器上的工具」 |
| 不写金额 / 公式 / 附件 / 关联 | 写错会直接坏账；只放开状态类字段 |
| 不提供任何自动化取数 | 微信侧只有飞书「客资」表，内容由使用者人工填写 |
| 不做二销 / 加片 | 产品定位是婚礼 + 活动 + 写真，不加片 |
| 不用加密锁代码 | JS 明文交付，约束来自许可证与法律，不来自技术 |
