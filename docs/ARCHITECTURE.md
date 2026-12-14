# 架构说明（ARCHITECTURE）

> 这份文档说明 ForYouth Studio Hub 的三层结构、数据怎么流、哪些字段能写回、缓存放哪、以及怎么把它从「作者本机」隔离开。
> 面向想改造 / 二次开发 / 自己部署的人；普通使用只需看 [README](../README.md) 的快速开始。

## 一、三层结构

| 层 | 文件 | 职责 | 运行在哪 |
|:---|:---|:---|:---|
| **Host** | `index.js` | 注册唯一路由 `POST /api/photo-studio-hub`；读快照、拉飞书、写回白名单字段、记审计；提供 `studio_snapshot` 工具 | DSH 进程（Node） |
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

## 二、一次读的数据流

1. Client 启动 → `POST /api/photo-studio-hub {endpoint:'snapshot'}`。
2. Host 先看本地 `snapshot.json`：
   - 缓存年龄 < **30 分钟**（`CACHE_TTL_MS`）→ 直接返回缓存；
   - 超过 30 分钟 → 调 `collect.py` 重新拉飞书；
   - 拉取失败 → 返回上一次缓存，并置 `stale=true` + `staleReason`，面板显式提示「这是旧数」，不假装新鲜。
3. `collect.py` 用官方飞书 CLI **只读**读取 11 张表，算成一份 `snapshot.json`：营收 / 应收账龄 / 档期缺口 / 咨询漏斗 / 修图队列 / 客资提醒 / 渠道等。
4. Client 只拿这份快照渲染；驾驶舱与工作台共用同一份快照（同一页 iframe 注入，不二次请求）。
5. 手动刷新：Client 调 `endpoint:'refresh'`，Host 忽略缓存强制重拉（约 7 秒）。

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

## 四、本地状态与缓存

| 文件 / 目录 | 默认位置 | 内容 | 谁能改 |
|:---|:---|:---|:---|
| `snapshot.json` | `$PSH_CACHE_DIR` | 飞书快照（面板的唯一数据源） | `collect.py` / Host |
| `state.json` | `$PSH_CACHE_DIR` | 工作台本地状态（已读 / 稍后等） | Host |
| `wechat-state.json` | `$PSH_CACHE_DIR` | 客资页本地状态（已联系 / 稍后 / 备注） | Host |
| `write-audit.ndjson` | `$PSH_CACHE_DIR` | 写回审计 | Host 追加 |
| `daily/YYYY-MM-DD.json` | `$PSH_DAILY_DIR` | 每日总结（可选，没有就显示「今天的日报还没生成」） | 外部生成 |
| `ai-todo.json` / `schedule-gap.json` | `$PSH_CACHE_DIR` | AI 副驾两路数据（可选） | 外部生成 |

> 客资表本身只在**你的飞书 Base**里；本地只存「已联系 / 稍后 / 备注」这类界面状态，不存客资正文。

## 五、隔离：缓存 / 配置 / 路由都可换

这套代码原本是给作者本机用的，但所有「贴本机」的东西都收到了边界上：

| 项 | 怎么换 | 影响 |
|:---|:---|:---|
| **缓存目录** | `PSH_CACHE_DIR` | 快照 / 状态 / 审计 / 手机号小库全部跟着走；测试时可指向临时目录 |
| **配置目录** | DSH profile 自己的 `package.json` + 环境变量文件（如 `~/.config/photo-studio-hub/env.sh`） | 换 profile / 换机器不用改源码 |
| **飞书 Base** | `PSH_BASE_TOKEN` + `PSH_TABLE_*` | 每个使用者用自己的 Base；代码里没有任何写死的 Base token / 表 ID |
| **界面端点** | 默认 `POST /api/photo-studio-hub`；前端所有请求集中在 `api()`，并支持 `window.__PSH_OVERRIDES_ENDPOINT` 覆盖（调试 / 联调） | 换路由只需改 Host 一处常量 + 前端默认值 |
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
