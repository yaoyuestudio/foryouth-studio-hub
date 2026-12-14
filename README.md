<p align="center">
  <img src="icon.svg" width="76" height="76" alt="ForYouth Studio Hub">
</p>

<h1 align="center">ForYouth Studio Hub（摄影工作室中台）</h1>

<p align="center">
  把飞书多维表格里的档期、修图、应收、客资，算成「今天该干什么」的一屏数字；<br>
  外加一个 3D 驾驶舱和一张客资页。原生跑在 <a href="https://deepseek.com">DeepSeek Harness</a> 上，也支持独立网页模式（任何能执行命令的 Agent）。
</p>

> - 数据只在**你自己的**飞书 Base 里，本仓库不含任何真实数据
> - **微信侧只有一张飞书「客资」表，由使用者本人人工填写**；本仓库不接入任何自动化取数，也不读取本机聊天记录或通讯录
> - 所有私有配置走环境变量，源码里没有 token、表 ID、本机路径
> - 小团队（≤10 人）自己用免费（含自己工作室经营）；超过 10 人或转售/对外托管需书面授权
> - 运行方式三种：**DSH 原生插件** / **独立网页模式（任何能执行命令 + 开浏览器的 Agent）** / **建表填表交给常用智能体**；见 §四「运行方式（三种）」

---

## 一、先看 6 张图

全部截图用**全假数据**拍摄（人名 `示例·…`、公司 `青禾影像`、金额 1200 / 2600 / 8600 这类示例值）。

| 工作台 · 今日 | 工作台 · 暖砂 |
|:---:|:---:|
| ![今日工作台](docs/images/01-workbench.png) | ![暖砂主题](docs/images/02-workbench-sand.png) |

| 客资页（飞书客资表，人工填写） | 3D 驾驶舱 |
|:---:|:---:|
| ![客资页](docs/images/03-wechat.png) | ![驾驶舱](docs/images/04-deck.png) |

| 驾驶舱 · Qoder 深空 | 工作台 · 雾青 |
|:---:|:---:|
| ![Qoder 深空](docs/images/05-qoder.png) | ![雾青主题](docs/images/06-workbench-mist.png) |

> 每张图「看什么」→ [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md)
> 截图文件名 / 尺寸 / 体积见文末「文档索引」；单张 ≤ 400 KB，六张合计约 1.4 MB。

---

## 二、它能干什么

| 模块 | 回答的问题 | 里面有什么 |
|:---|:---|:---|
| 🟢 今日 | 今天先干哪件 | 营收 / 应收账龄 / 该催的款 / 修图超期 / 未来 14 天档期 / 「今天该做的 5 件事」 |
| 🟢 增长 | 为什么没单 | 沉默渠道（>90 天没出单）/ 内容带单占比 / 未来 60 天档期缺口 / 未来 8 周缺口 |
| 🟢 客资 | 该给谁发消息 | B/C 端提醒队列 / 复制事实卡 / 本地备注；数据来自飞书「客资」表（人工填写） |
| 🟢 订单 | 这单到哪一步 | 逐单档期、金额、付款状态、主拍 / 团队 / 对接 |
| 🟢 现金 | 钱在哪 | 应收（成交价 − 已收定金）、90 天以上账龄（≥90 天）、该催名单、本月营收 |
| 🟢 交付 | 片交了吗 | 修图 / 相册进度、约定交付日、超期天数、催片次数 |
| 🟢 驾驶舱 | 一屏看全局 | 3D 椭圆 / Qoder 深空 / 横鱼 / 竖鱼 / 手动 / 自定义六形态 + 舱窗 |

其他：AI 副驾待办（飞书「待办」表四态）、毛玻璃主题、字体统一入口、导出 CSV。

🔵 **数据源只有一个：飞书多维表格**（官方 CLI 只读读取，11 表 / 271 字段）；飞书拉不到时用本地快照兜底。微信侧只有一张飞书「客资」表，由你人工填写。

**口径（v1.2.1 起，v1.2.2 快照字段名与真实中台统一）**

- **应收 / 账龄 / 催款** = 成交价 − 已收定金（未收部分）；快照字段 `orders[].outstanding` / `orders[].receivedDeposit`，成交价单独展示。
- **退单**（`orders[].void`）保留历史行，但不计营收、不占档期、不进应收 / 催款；退单数见 `core.voidCount`。
- **已付全款 / 免费单** 不再计入未来 8 周回款，也不再提醒收定金。
- **账龄**：「90 天以上」含第 90 天（≥90）；「61-89 天」为 61–89 天；「无档期日」单列在账龄图里，明细合计能与应收总额核对。
- **未来 60 天缺口** 下限 0；超额显示「超额 N 场」，不触发缺口预警。
- **驾驶舱 / 工作台刷新失败** 时保留旧快照，并明确提示刷新失败 + 旧快照的完整日期时间，不会显示「已刷新」。
- **日期写回**：只表示某一天的字段（`📅约定交付日` / `snooze_until`）按北京时间日历日比较，`2026-12-10` 与 `2026-12-10T00:00:00+08:00` 视为同一天；传 `null` 表示主动清空（撤销约定后恢复按品类推算）。

---

## 三、架构（读 / 算 / 显示 / 写回）

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {
  'primaryColor': '#FFB5C2',
  'primaryTextColor': '#5C3D4A',
  'primaryBorderColor': '#E89AAA',
  'lineColor': '#C4B5C4',
  'secondaryColor': '#B5EAD7',
  'tertiaryColor': '#FFF1E6'
}}}%%
flowchart LR
    A["飞书多维表格<br/>11 表 · 271 字段<br/>含客资表（人工填写）"] --> B["collect.py<br/>官方 CLI 只读拉取"]
    B --> D["snapshot.json<br/>本地缓存兜底"]
    D --> E["DSH Host · index.js<br/>POST /api/photo-studio-hub"]
    E --> F["电脑端 client.js<br/>今日 / 增长 / 客资 / 驾驶舱"]
    E --> G["手机端 studio-mobile<br/>独立安装包，不在本仓库"]
    E -.->|白名单写回 + 读回 + 审计| A
    style A fill:#B8D4E3,stroke:#8BB0C4,color:#3D4A5C
    style B fill:#D5C6E0,stroke:#B5A6C0,color:#4A3D5C
    style D fill:#D5C6E0,stroke:#B5A6C0,color:#4A3D5C
    style E fill:#D5C6E0,stroke:#B5A6C0,color:#4A3D5C
    style F fill:#B5EAD7,stroke:#8CC4A8,color:#3D5C4A
    style G fill:#B5EAD7,stroke:#8CC4A8,color:#3D5C4A
```

🔵 实线是读、虚线是写；写只能走**白名单**，写完必须读回核对，全程记审计。

- 三层：**Host**（`index.js` 是 DSH 原生插件；`standalone/server.mjs` 是独立网页模式，两者共用同一条 `/api/photo-studio-hub` 路由与同一套页面）→ **Client**（`client.js` 内嵌工作台 / 客资 / 驾驶舱）→ **数据层**（`collect.py` + `todo_state.py`）。
- 独立网页模式与 DSH 插件共用同一套页面与 `/api/photo-studio-hub` 协议；区别是独立模式只读快照 + 本地状态，写回飞书 / 待办四态 / 语音只在 DSH 插件模式可用（详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)）。
- 写回白名单只放开 **订单 / 修图进度 / 客资** 三张业务表的指定字段（外加「待办」表的状态字段）；金额、公式、附件一律不动。
- 快照缓存默认 `~/.cache/photo-studio-hub/snapshot.json`，可用 `PSH_CACHE_DIR` 改；缓存目录、配置目录、路由都可换，详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 四、快速开始（准备 3 步 + 运行方式三选一）

> 一句话：**连飞书 → 建表 → 填客资表 → 选一种方式运行**。
> 三种运行方式：**① DSH 插件（原生）**、**② 独立网页模式（任何能执行命令 + 开浏览器的 Agent）**、**③ 建表 / 填客资表 / 日常维护（交给常用智能体）**；见本节第 4 步。

### 0. 前置条件

| 依赖 | 要求 | 用在哪 |
|:---|:---|:---|
| **DSH（DeepSeek Harness）** | 能正常启动，知道自己在用哪个 profile | 方式 A：加载本插件（原生插件，唯一支持写回飞书） |
| **Python** | 3.10+（只用标准库，无 pip 依赖） | `collect.py`、构建脚本 |
| **Node.js** | 18+（推荐 22+；`verify/` 验收用到内置 `WebSocket` / `fetch`） | 方式 B：`npm run standalone`；方式 A 不装也能跑；跑 `verify/` 验收需 22+ |
| **Chrome** | 本机 Chrome；非默认路径用 `PSH_CHROME` 指定 | 仅 `verify/` 验收（可选） |
| **飞书 CLI（`lark-cli`）** | 第 1 步安装 | 读 / 写飞书多维表格 |

> 方式 B（独立网页模式）只需要 Python + Node.js，不装 DSH；写回飞书 / 待办四态 / 语音输入仍只在方式 A（DSH 原生插件）可用。
> Node.js 18 没有全局 `WebSocket`，跑 `verify/` 会直接报错；`standalone/server.mjs` 只用标准库，不受此限。

### 1. 连飞书：装 `lark-cli` 并拿到 Base token 和表 ID

官方仓库：<https://github.com/larksuite/cli>；npm 包名 `@larksuite/cli`，命令名 `lark-cli`。

```bash
# 官方一键安装（内部会全局安装 @larksuite/cli、配置应用、走授权向导）
npx @larksuite/cli@latest install

# 确认命令在 PATH 里；找不到就把 npm 全局 bin 加进 PATH（npm prefix -g 可查目录）
command -v lark-cli || echo '把 npm 全局 bin 加进 PATH 后再继续'

# 如果安装向导里跳过了配置/授权，再手动补这两步
lark-cli config init --new
lark-cli auth login --recommend

# 验证：identities.user 可用即可
lark-cli auth status
```

- `config init --new` 会在浏览器里引导你创建或绑定一个飞书自建应用；`auth login --recommend` 会请求各业务域权限（含 Base 读写）。
- 只想给本面板最小权限：`lark-cli auth login --domain base` 也可以；重登前先 `lark-cli auth logout`。
- 授权后 `identities.user.status` 为 `ready` 或 `available: true` 即可；`needs_refresh` 会在下次调用时自动续期。

#### 让本仓库找到它：`feishu` 包装器或 `PSH_FEISHU_CLI`

本仓库代码里调用的命令名是 `feishu`（等价于 `lark-cli`）。两种接法任选其一：

**A. 建一个 `feishu` 包装器（推荐）**

```bash
mkdir -p ~/.local/bin
cat > ~/.local/bin/feishu <<'SH'
#!/usr/bin/env bash
exec lark-cli "$@"
SH
chmod +x ~/.local/bin/feishu
export PATH="$HOME/.local/bin:$PATH"
feishu auth status      # 验证包装器找到同一个登录态
```

> 如果你已经有一个 DSH 自带的 `feishu` 包装器（带独立配置目录），可以直接复用它；
> 但登录 / 授权也要用**同一个包装器**（例如 `feishu auth login`），否则会登到另一个配置目录。

**B. 直接指定 CLI 路径**

```bash
export PSH_FEISHU_CLI="$(command -v lark-cli)"
```

> 查找顺序：`collect.py` 依次查 `PSH_FEISHU_CLI` → `~/.local/bin/feishu` → `PATH` 里的 `feishu` → `/usr/local/bin/feishu` → `/opt/homebrew/bin/feishu`；Host（`index.js`）查 `PSH_FEISHU_CLI` → `~/.local/bin/feishu` → `/usr/local/bin/feishu` → `/opt/homebrew/bin/feishu`。把包装器放 `~/.local/bin/feishu` 或设 `PSH_FEISHU_CLI`，两边都能找到。

拿到两样东西：

- **Base token**：多维表格 URL 里 `/base/<BASE_TOKEN>` 那一段。
- **表 ID**：URL 里 `table=` 后面那一段；也可以一次列全：

```bash
export PSH_BASE_TOKEN="你的 Base token"
feishu base +table-list --base-token "$PSH_BASE_TOKEN"
```

### 2. 建表：照 `tables/` 和 `docs/`

1. 在飞书里新建一个**多维表格**（Base），名字随意。
2. 按 **[tables/README.md](tables/README.md)** 的顺序建表：先建「档期表 + 客资 + 修图 + 店长报告 + 往来 + 待办」6 张，其余 5 张可后补。
   - 每张表的完整字段名 / 类型 / 选项：**[docs/BASE-SCHEMA.md](docs/BASE-SCHEMA.md)**
   - 可直接复制的表头 + 2～3 行全假示例：**`tables/01-档期表.csv` … `tables/11-肖像授权登记.csv`**
   - 机器可读的完整结构（11 表 / 271 字段 / 公式与关联类型）：**`tables/base-schema.json`**
   - 表名可以自取（代码只认表 ID）；**字段名必须逐字一致**。
   - 着急的话最少建 2 张：`档期表`（硬必填）+ 其余任意；想看到完整面板建议把前 6 张都建了。
3. 记下该 Base 的表 ID，填进第 4 步的环境变量（方式 A / B 都要）。

> 不想手工抄字段？飞书支持导入 CSV 建表，导入 `tables/*.csv` 后再核对类型 / 公式列即可。
> 建表顺序、必填字段、公式/关联不能手填的清单，见 [docs/TABLES.md](docs/TABLES.md)。

### 3. 填客资表（人工填写）

客资页的唯一数据源是一张飞书「客资」表，**内容由你自己填写**（可以照 `fixtures/客资表填写模板.csv` 或 `tables/05-客资.csv` 导入后替换）。

- 最少要填：`name` `type` `dq_count` `last_msg` `days_silent` `stage` `priority` `summary` `婚期`
- 提醒口径（B 端 / C 端）与每个字段的含义：见 [docs/BASE-SCHEMA.md](docs/BASE-SCHEMA.md) 的「客资」一节
- 全假示例：`示例·林女士`（进 B 提醒）、`示例·周先生`（进 C 提醒）、`示例·陈女士`（不进提醒）

### 4. 运行方式（三种）

#### 方式 A：DSH 插件（原生 · 一键）

> 这是唯一的**原生插件**模式：左侧栏入口、写回飞书、待办四态、语音输入、写回审计都可用。

1. 找到你正在用的 DSH profile（常见 `desktop` / `web`）：

```bash
ls ~/.dsh/profiles/
```

2. 编辑 `~/.dsh/profiles/<profile>/package.json`：

- 在 `dependencies` 里加一条（`link:` 指向本仓库的**绝对路径**）：
  ```json
  "@local/photo-studio-hub": "link:/绝对路径/开源导出-20261214"
  ```
- 在 `dsh.profile.bundles` 数组里加：
  ```json
  "@local/photo-studio-hub"
  ```

3. 在 profile 目录安装依赖：

```bash
cd ~/.dsh/profiles/<profile>
pnpm install
# 或：dsh plugin --profile <profile> install
```

4. 把环境变量写进 `~/.config/photo-studio-hub/env.sh`，并在启动 DSH 的**同一个终端**里 `source` 它：

```bash
mkdir -p ~/.config/photo-studio-hub
cat > ~/.config/photo-studio-hub/env.sh <<'SH'
# ---- 飞书（硬必填只有前 2 个）----
export PSH_BASE_TOKEN="你的 Base token"
export PSH_TABLE_ORDERS="档期表的表 ID"
# ---- 下面这些表缺了只降级，不崩 ----
export PSH_TABLE_RETOUCH="修图进度表的表 ID"
export PSH_TABLE_LEADS="店长报告表的表 ID"
export PSH_TABLE_PARTNERS="往来表的表 ID"
export PSH_TABLE_CUSTOMERS="客资表的表 ID"
export PSH_TABLE_TODOS="待办表的表 ID"
SH
chmod 600 ~/.config/photo-studio-hub/env.sh
source ~/.config/photo-studio-hub/env.sh
```

> ⚠️ 这些变量是在 **DSH 进程**里读取的：必须在启动 DSH 前生效。
> 只在一个终端里 `export`、然后从 Dock 点开 DSH，DSH 是读不到的。

5. **重启 DSH**（不是只刷新页面）。左侧栏会出现两个入口：**工作室控制台**（工作台 + 驾驶舱）、**微信客资**。

> 本仓库 `package.json` 已带 `dsh.bundle.patch`，注册后会把 `photo-studio-hub` 插入 DSH 插件树。
> 不同 DSH 版本的插件安装入口可能略有差异；核心是让 profile 能解析 `@local/photo-studio-hub` 并在 bundles 里启用它。

#### 方式 B：独立网页模式（不装 DSH，任何能执行命令 + 开浏览器的 Agent）

> 页面和 DSH 插件**共用同一套页面 + `/api/photo-studio-hub` 协议**；`standalone/server.mjs` 当 Host，只用 Node 标准库。
> 适合 WorkBuddy、豆包、千问办公、Codex、Claude Code、Cursor 或任何能执行命令的 Agent（各 Agent 的具体口令见 [docs/AGENTS.md](docs/AGENTS.md)）。

```bash
# 在仓库根目录；先准备好环境变量（见方式 A 第 4 小步的 env.sh，或在当前终端 export 同样变量）
python3 collect.py
npm run standalone
# 浏览器打开 http://127.0.0.1:8787/console.html（工作台 / 驾驶舱）
# 客资页：http://127.0.0.1:8787/wechat.html
```

- 启动参数：`--port`（默认 8787）、`--snap`（默认 `$PSH_CACHE_DIR/snapshot.json`）、`--dir`（默认仓库根）；只绑定 `127.0.0.1`。例如 `npm run standalone -- --port 8788`。
- 已实现端点：`snapshot`、`refresh`（真执行 `collect.py --out <snap>`，失败如实报错）、`state` / `save-state`、`wechat-state` / `save-wechat-state`、`overrides`、`audit`、`contact-log`（本地 NDJSON）。
- 未启用端点：`write`、`save-todo-state`、`asr` —— 返回明确错误 `独立网页模式未启用该功能（DSH 插件模式可用）`，不静默成功。
- 本地状态写到 `$PSH_CACHE_DIR`（默认 `~/.cache/photo-studio-hub`）：`panel-state.json`、`wechat-state.json`、`contact-log.ndjson`。
- 驾驶舱在 `console.html` 里（默认首屏就是驾驶舱；加 `?workbench=1` 直接进工作台）；`deck.html` 需要工作台注入数据，不作为独立入口。

#### 方式 C：建表 / 填客资表 / 日常维护（交给常用智能体）

这一层不绑定 DSH，也不绑定某个 Agent：飞书 App / 网页版，或任何能操作飞书的智能体都能做。完整清单与提示词见 §五「用别的软件也行」；各 Agent 的具体口令见 [docs/AGENTS.md](docs/AGENTS.md)。

> 一句话分工：**① DSH 是唯一原生插件（一键、可写回）；② 其它 Agent 走「执行命令行 + 打开网页」的独立网页模式；③ 建表 / 填表 / 维护交给常用智能体就行。**

### 5. 拉取 + 验收

```bash
# 在仓库根目录；先按第 4 步填好环境变量
python3 collect.py --out ~/.cache/photo-studio-hub/snapshot.json
```

成功时最后一行是 JSON 摘要（`ok: true` + 订单 / 交付 / 未来档期计数），退出码 0；耗时取决于飞书行数，首次通常十几秒。

**先看界面（不打开 DSH、不连飞书）**：

```bash
node verify/serve-hub.mjs --port 18801
# 浏览器打开 http://127.0.0.1:18801/console.html
# 快照不在默认路径时加 --snap /path/to/snapshot.json
```

> `verify/serve-hub.mjs` 是**验收用 mock**（不写状态、`refresh` 只回本机快照）；日常使用请走方式 B 的 `npm run standalone`。

**数值门禁（需要 Node 22+、Chrome、一份快照）**：

```bash
PSH_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ./verify/check.sh
```

> ⚠️ `verify/baselines/` 是作者在**自己的数据快照 + 1440×1000 视口**下锁定的界面尺寸 / 规则基线；换一套数据或环境后出现红项是正常的，不代表界面坏了。
> 想按自己的数据重建基线：
> ```bash
> node verify/serve-hub.mjs --port 18801     # 另一个终端保持运行
> for r in verify/rules/*.json; do
>   node verify/run.mjs --rules "$r" --base http://127.0.0.1:18801 --update
> done
> node verify/fingerprint.mjs --update        # 基线变了必须同步更新指纹，否则 check.sh 会先拦下
> ```
> 更新基线和指纹后，用 `git diff verify/` 复核差异，再与代码一起提交。

**发布前门禁（一条命令：红线 0 + 构建 + 拉取 + 数值验收）**：

```bash
# 前置：已配置好一套测试 Base 环境变量（PSH_BASE_TOKEN / PSH_TABLE_*）+ 一份本地快照
bash tools/verify-publish-gate.sh
```

> 门禁会对整个仓库扫敏感词（必须 0 命中），再跑 `bash tools/build.sh`、`collect.py` 拉取、`./verify/check.sh`；任一失败即退出码 1。脚本不含任何 token / 表 ID，测试库凭据只从环境变量传入，不写进仓库。

---

## 五、用别的软件也行（建表 / 填表 / 维护不绑定 DSH）

**原生插件只有 DSH**；但准备工作（建飞书表、填客资表、日常维护）**不绑定 DSH**，跑页面也可以用任何能执行命令 + 开浏览器的 Agent：

| 要做的事 | 可以用什么 | 说明 |
|:---|:---|:---|
| 建 11 张表、对齐字段名 / 类型 | 飞书多维表格 App / 网页版；WorkBuddy / 千问办公 / 豆包等能操作飞书的智能体 | 把 `tables/README.md` + `tables/base-schema.json` 丢给它们，让它们按结构建表 |
| 填客资表、补备注、更新联系结果 | 飞书 App / 网页版；任意能编辑飞书表格的智能体 | 客资表本来就是人工填写，谁来填都行 |
| 导出现有数据、做月度对账 | 飞书自身的导出 / 视图 / 仪表盘 | 中台只读，不会改你的原始数据 |
| 运行面板 / 驾驶舱 / 客资页 | DSH 原生插件（方式 A）；或任意能执行命令 + 开浏览器的 Agent 跑独立网页模式（方式 B） | 共用同一套页面与 `/api/photo-studio-hub`；写回飞书 / 待办四态 / 语音只有方式 A 支持 |
| 写回飞书 / 待办四态 / 语音输入 | **只有 DSH + 本插件（方式 A）** | 独立网页模式会明确返回「未启用该功能」 |

🔵 准确说法：**原生插件只有 DSH；「建表 / 填表 / 维护」谁都能做；「跑页面」任何能执行命令 + 开浏览器的 Agent 都能做；「写回飞书」只有 DSH 插件模式能做**。给各 Agent 的具体口令见 [docs/AGENTS.md](docs/AGENTS.md)。

> 给智能体的提示词可以直接写：*「按这个仓库的 `tables/base-schema.json` 在飞书建一个 Base，11 张表，字段名逐字一致；客资表照 `tables/05-客资.csv` 的表头建，示例行不要导入。」*

---

## 六、目录结构

```text
photo-studio-hub/
├── index.js                # Host：/api/photo-studio-hub + studio_snapshot 工具
├── standalone/
│   └── server.mjs          # 独立网页模式 Host：同一套页面 + 同一条 /api/photo-studio-hub 协议
├── collect.py              # 飞书 → snapshot.json（只读拉取）
├── todo_state.py           # AI 待办四态：幂等写回 + 状态回读
├── docs/
│   ├── BASE-SCHEMA.md      # 11 张飞书表的字段清单（逐字对齐）
│   ├── TABLES.md           # 建表顺序 + 必填字段 + 示例行
│   ├── ARCHITECTURE.md     # Host / Client / 数据层 + 写回白名单 + 隔离
│   ├── AGENTS.md           # 在 WorkBuddy / 豆包 / 千问办公 / Codex 等 Agent 里怎么跑
│   ├── SCREENSHOTS.md      # 6 张截图与「看什么」
│   ├── OPEN-SOURCE.md      # 公开范围 / 许可 / 商用 / 路线图
│   └── images/             # 6 张假数据截图
├── tables/
│   ├── base-schema.json    # 11 表 × 271 字段（不含任何表 ID）
│   ├── 01-档期表.csv … 11-肖像授权登记.csv
│   └── README.md           # 建表顺序 / CSV 表头复制 / 客资人工填写
├── fixtures/               # 客资表填写模板（CSV，全假示例）
├── build-console.py        # deck/console 构建（内部串 build-client）
├── build-client.py         # console.html + wechat.html → client.js
├── build-wechat.py         # wechat.html
├── build-qoder.py          # qoder/shell.html → qoder.shell.html（图标内嵌）
├── console.template.html   # 工作台模板
├── console.js              # 工作台逻辑 + 自测（?selftest=1）
├── deck.template.html      # 3D 驾驶舱模板
├── deck.css / deck.js      # 驾驶舱样式与交互
├── wechat.template.html    # 客资页模板
├── wechat.css / wechat.js
├── overrides.js            # 热补丁覆盖层（改配置不重建）
├── type-kit.css / .js      # 字体统一入口
├── locale/                 # 侧栏文案 zh / en
├── assets/                 # 商用授权联系二维码（wechat-contact.png）
├── verify/                 # 数值基线门禁（rules / baselines / serve-hub）
├── tools/                  # build.sh / verify-publish-gate.sh / wrap-up.sh / selftest.mjs / claim_check.py
├── console.html            # 构建产物（勿手改）
├── deck.html / wechat.html / client.js  # 构建产物
└── qoder/ + qoder.shell.html            # 驾驶舱 Qoder 外壳
```

> 改界面：只改 `*.template.html` / `*.css` / `*.js` 源码，再 `bash tools/build.sh`。
> 不要手改 `console.html` / `deck.html` / `wechat.html` / `client.js`。

---

## 七、环境变量

### 必填

| 变量 | 说明 |
|:---|:---|
| `PSH_BASE_TOKEN` | 飞书多维表格 Base token（所有表共享） |
| `PSH_TABLE_ORDERS` | 档期表 ID（逐单；营收 / 应收 / 档期都从这里算） |

### 可选表 ID（缺了降级，不崩）

| 变量 | 说明 |
|:---|:---|
| `PSH_TABLE_RETOUCH` | 修图进度表（交付队列） |
| `PSH_TABLE_TODOS` | AI 副驾待办四态表（待办 / 稍后 / 已完成 / 忽略） |
| `PSH_TABLE_LEADS` | 店长报告 / 咨询台账表（咨询漏斗） |
| `PSH_TABLE_PARTNERS` | 往来 / 合作商表（B 端 Top20） |
| `PSH_TABLE_CUSTOMERS` | 客资表（人工填写；客资页 / 提醒 / 按月按年的唯一数据源，另用于消息频次与 `last_outcome` 写回） |

### 本地数据、缓存与运行时

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `PSH_CACHE_DIR` | `~/.cache/photo-studio-hub` | 快照 / 状态 / 审计缓存目录 |
| `PSH_DAILY_DIR` | `$PSH_CACHE_DIR/daily` | 每日总结 JSON 目录（`YYYY-MM-DD.json`） |
| `PSH_FEISHU_CLI` | 自动查找 | `lark-cli` 或 `feishu` 包装器路径 |
| `PSH_PYTHON` | `python3` | Host 调 Python 脚本用的解释器 |
| `PSH_WORKSPACE` | 空 | 只用于面板里「复制命令」的展示 |
| `PSH_MONTHLY_TARGET` | `18` | 月均场次目标（示例值，按自己改） |
| `PSH_TARGET_TEAM` | `700000` | 年度成交价目标（示例值，按自己改） |
| `PSH_TARGET_NET` | `500000` | 年度营业净额目标（示例值，按自己改） |
| `PSH_CHROME` | macOS Chrome 默认路径 | 验收脚本用的 Chrome |
| `PSH_OVERRIDES_DIR` | `~/.config/photo-studio-hub` | 热补丁覆盖层目录（仅调试 / verify） |

> 客资数据源只有 `PSH_TABLE_CUSTOMERS` 指向的飞书「客资」表（人工填写）；没有本地客资数据库，也没有本地通讯录。

### 语音输入（可选，不配就不启用）

| 变量 | 说明 |
|:---|:---|
| `PSH_ASR_API_KEY` | 语音转文字 API key |
| `PSH_ASR_BASE_URL` | API base（默认阿里云百炼公有云 `https://dashscope.aliyuncs.com`） |
| `PSH_ASR_MODEL` | 识别模型（默认 `fun-asr-flash-2026-06-15`） |
| `PSH_ASR_TIMEOUT_MS` | 超时毫秒（默认 `30000`） |
| `PSH_ASR_ENV_FILE` | 默认 `~/.config/photo-studio-hub/asr.env`（里面可放 `COSYVOICE_API_KEY` / `ALIYUN_888R1_API_KEY`） |
| `PSH_ASR_BL` / `PSH_ASR_FFMPEG` / `PSH_ASR_FFPROBE` | 对应命令行工具路径（默认 `/opt/homebrew/bin/...`） |

---

## 八、数据与隐私

- **本仓库不含任何真实数据**：不带真实快照、不带真实客户数据；示例人名（`示例·林女士`）和 `demo_user_*` 这类标识全部是假值；`tables/` 与 `fixtures/` 只是全假模板。
- 运行时数据来自你自己的飞书 Base；缓存写在 `PSH_CACHE_DIR`（默认 `~/.cache/photo-studio-hub`）。
- 写回飞书只走白名单字段，写前读旧值、写后读回、失败不假装成功、全程审计（`write-audit.ndjson`）。
- 微信侧：只有一张飞书「客资」表，由你人工填写；本仓库不接入任何自动化取数，也不读取本机聊天记录或通讯录。客资页只读这张表；已联系 / 稍后 / 备注只存本机缓存。
- 无遥测、无外连（除你配置的飞书与语音 API）。

---

## 九、许可证与商用联系

- 代码：**ForYouth Studio Hub License 1.0**（小团队 ≤10 人免费自用，禁止转售），见 [LICENSE](LICENSE)
- **超过 10 人、转售/再分发、打包进你卖的产品、对外提供 SaaS/代运营** 需**书面授权**，见 [COMMERCIAL.md](COMMERCIAL.md)
- 这是一份 **source-available** 许可（源码公开、允许小团队免费自用），不是 OSI 意义上的开源许可证；名分与公开范围见 [docs/OPEN-SOURCE.md](docs/OPEN-SOURCE.md)
- 商用授权 / 合作咨询：**yaoyuestudio@gmail.com**，邮件主题写 `ForYouth 商用授权`
- 微信：扫描下方二维码（授权一律以邮件确认 + 书面文件为准）

![微信联系](assets/wechat-contact.png)

---

## 十、FAQ（3 条）

**Q1：不装 DSH 能不能用？**
能看页面。走独立网页模式：`python3 collect.py` → `npm run standalone` → 打开 `http://127.0.0.1:8787/console.html`，任何能执行命令 + 开浏览器的 Agent 都行（见 §四 方式 B）。但写回飞书 / 待办四态 / 语音输入需要 DSH 原生插件模式（方式 A）；建表、填客资表、日常维护不需要 DSH（见 §五）。

**Q2：客资数据从哪来？会不会自动读取我的微信？**
不会。客资页只读你在飞书「客资」表里**人工填写**的内容；本仓库不接入任何自动化取数，也不读取本机聊天记录或通讯录。

**Q3：`verify/check.sh` 红了一片，是界面坏了吗？**
不一定。`verify/baselines/` 锁的是作者自己的数据快照 + 1440×1000 视口；换数据 / 换环境后尺寸基线对不上是正常的。先确认不是改坏界面，再按 §四第 5 步用自己的数据重建基线并更新指纹。

> 更多报错处理：`缺少环境变量 PSH_BASE_TOKEN` / `找不到 feishu CLI` / 客资页空态 / 数据一直显示「缓存」等，见各文档的排查表。

---

## 十一、文档索引

| 文档 | 内容 |
|:---|:---|
| [docs/BASE-SCHEMA.md](docs/BASE-SCHEMA.md) | 11 张表逐字段清单（类型 / 必填性 / 面板用途 / 选项） |
| [docs/TABLES.md](docs/TABLES.md) | 建表顺序、必填字段、公式与关联、客资表示例行 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Host / Client / 数据层、数据流、写回白名单、快照缓存、隔离与替换 |
| [docs/AGENTS.md](docs/AGENTS.md) | 在 WorkBuddy / 豆包 / 千问办公 / Codex / Claude Code / Cursor / 任意 Agent 里怎么用 |
| [tables/README.md](tables/README.md) | `tables/` 的用法：CSV 表头复制、建表顺序、客资人工填写 |
| [docs/SCREENSHOTS.md](docs/SCREENSHOTS.md) | 6 张截图与每张「看什么」 |
| [docs/OPEN-SOURCE.md](docs/OPEN-SOURCE.md) | 公开范围、许可、商用授权、已知限制与路线图 |
| [fixtures/README.md](fixtures/README.md) | 客资表填写模板（3 条全假示例） |
| [COMMERCIAL.md](COMMERCIAL.md) | 商用授权范围与流程 |

> 截图均为 1440×1000 PNG：`01-workbench.png` 238 KB · `02-workbench-sand.png` 242 KB · `03-wechat.png` 208 KB · `04-deck.png` 257 KB · `05-qoder.png` 322 KB · `06-workbench-mist.png` 238 KB；合计约 1.4 MB。

---

<p align="center">© 2026 ForYouth · 数据只在你的飞书里</p>
