# ForYouth Studio Hub（摄影工作室中台）

一个跑在 [DeepSeek Harness](https://deepseek.com) 上的**摄影工作室经营面板**：
把飞书多维表格里的档期、修图、应收、客资，算成「今天该干什么」的一屏数字，
外加一个 3D 驾驶舱和一张微信客资页。

- 数据只在**你自己的**飞书 Base 里，本仓库不含任何真实数据
- **微信侧只有一张飞书「客资」表，由你人工填写**；不做任何自动化抓取，也不读本机聊天/通讯录
- 所有私有配置走环境变量，源码里没有 token / 表 ID / 本机路径
- 非商业使用免费（PolyForm Noncommercial 1.0.0），商业使用需书面授权

---

## 怎么跑起来（从零开始）

> 一句话：装 `lark-cli` → 建自己的飞书 Base → 填环境变量 → 跑 `collect.py` → 加载进 DSH。
> 不连飞书就无法生成快照：先按第 1–4 步配好 Base 并跑一次拉取；客资表可照 [fixtures 模板](#4-先跑一次拉取客资表先按模板填好) 人工填写。

### 0. 前置条件

| 依赖 | 要求 | 用在哪 |
|:---|:---|:---|
| **DSH（DeepSeek Harness）** | 能正常启动，知道自己在用哪个 profile | 加载本插件 |
| **Python** | 3.10+（只用标准库，无 pip 依赖） | `collect.py`、构建脚本 |
| **Node.js** | 22+（用到内置 `WebSocket` / `fetch`） | 仅 `verify/` 验收脚本；不跑验收可以不装 |
| **Chrome** | 本机 Chrome；非默认路径用 `PSH_CHROME` 指定 | 仅 `verify/` 验收 |
| **飞书 CLI（`lark-cli`）** | 下一步安装 | 读/写飞书多维表格 |

> Node.js 18 没有全局 `WebSocket`，跑 `verify/` 会直接报错；界面本身不需要 Node。

### 1. 安装飞书 CLI（lark-cli）并授权

官方仓库：<https://github.com/larksuite/cli>
npm 包名：`@larksuite/cli`，安装后的命令名是 `lark-cli`。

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

**A. 建一个 `feishu` 包装器（推荐；DSH 的 `feishu-docs` 技能也是这个思路）**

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
> 但登录/授权也要用**同一个包装器**（例如 `feishu auth login`），否则会登到另一个配置目录。

**B. 直接指定 CLI 路径**

```bash
export PSH_FEISHU_CLI="$(command -v lark-cli)"
```

> 查找顺序：`collect.py` 依次查 `PSH_FEISHU_CLI` → `~/.local/bin/feishu` → `PATH` 里的 `feishu` → `/usr/local/bin/feishu` → `/opt/homebrew/bin/feishu`；Host（`index.js`）查 `PSH_FEISHU_CLI` → `~/.local/bin/feishu` → `/usr/local/bin/feishu` → `/opt/homebrew/bin/feishu`。把包装器放 `~/.local/bin/feishu` 或设 `PSH_FEISHU_CLI`，两边都能找到。

### 2. 建自己的飞书多维表格（Base）

1. 在飞书里新建一个**多维表格**（Base），名字随意。
2. 按 **[docs/BASE-SCHEMA.md](./docs/BASE-SCHEMA.md)** 建表和字段：
   - 表名可以自取（代码只认表 ID）；**字段名必须逐字一致**。
   - 着急的话最少建 2 张：`档期表`（硬必填）+ 其余任意；想看到完整面板建议把前 6 张都建了。
   - 后 5 张当前版本不读取，可以先不建。
3. 记下 Base token 和每张表的表 ID：
   - Base token：多维表格 URL 里 `/base/<BASE_TOKEN>` 那一段。
   - 表 ID：URL 里 `table=tbl…` 那一段；也可以一次列全：

```bash
export PSH_BASE_TOKEN="你的 Base token"
feishu base +table-list --base-token "$PSH_BASE_TOKEN"
```

### 3. 填环境变量

> ⚠️ 这些变量是在 **DSH 进程**里读取的：必须在启动 DSH 前生效。
> 建议写进 `~/.config/photo-studio-hub/env.sh`，每次从同一个终端 `source` 后再启动 DSH；
> 只在一个终端里 `export`、然后从 Dock 点开 DSH，DSH 是读不到的。

```bash
mkdir -p ~/.config/photo-studio-hub
cat > ~/.config/photo-studio-hub/env.sh <<'SH'
# ---- 飞书（硬必填只有前 2 个）----
export PSH_BASE_TOKEN="你的 Base token"
export PSH_TABLE_ORDERS="档期表的 tbl…"
# ---- 下面这些表缺了只降级，不崩 ----
export PSH_TABLE_RETOUCH="修图进度表的 tbl…"
export PSH_TABLE_LEADS="店长报告表的 tbl…"
export PSH_TABLE_PARTNERS="往来表的 tbl…"
export PSH_TABLE_CUSTOMERS="客资表的 tbl…"
export PSH_TABLE_TODOS="待办表的 tbl…"
SH
chmod 600 ~/.config/photo-studio-hub/env.sh
source ~/.config/photo-studio-hub/env.sh
```

> `PSH_TABLE_CUSTOMERS` 指向的飞书「客资」表是客资页的唯一数据源，**数据由你人工填写**（填写模板见 §4）。

#### 3.1 硬必填（2 个）

| 变量 | 说明 |
|:---|:---|
| `PSH_BASE_TOKEN` | 飞书多维表格 Base token；缺了 `collect.py` 直接报错退出（exit 1），不会静默显示空数 |
| `PSH_TABLE_ORDERS` | 档期表 ID；缺了 `collect.py` 直接报错退出（exit 1） |

#### 3.2 表 ID（可选，缺了降级）

| 变量 | 缺了会怎样 |
|:---|:---|
| `PSH_TABLE_RETOUCH` | 修图/交付队列为空，快照里标 warn |
| `PSH_TABLE_LEADS` | 咨询漏斗为空，快照里标 warn |
| `PSH_TABLE_PARTNERS` | B 端 Top20 不可用，快照里标 warn |
| `PSH_TABLE_CUSTOMERS` | 客资页空态（`inquiry.ok=false` + 原因），快照里标 warn；客资数据源 = 飞书「客资」表（人工填写） |
| `PSH_TABLE_TODOS` | AI 副驾四态（待办/稍后/已完成/忽略）读写不可用；`index.js` 会明确报 `缺少环境变量 PSH_TABLE_TODOS` |

> 对应表结构见 [docs/BASE-SCHEMA.md](./docs/BASE-SCHEMA.md)。

#### 3.3 本地数据（可选）

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `PSH_CACHE_DIR` | `~/.cache/photo-studio-hub` | 快照 / 状态 / 审计 / 手机号小库的缓存目录 |
| `PSH_DAILY_DIR` | `$PSH_CACHE_DIR/daily` | 每日总结 JSON 目录，文件名 `YYYY-MM-DD.json`；当天没有就显示「今天的日报还没生成」 |
| `PSH_FEISHU_CLI` | 自动查找 | 飞书 CLI 路径（见 §1） |
| `PSH_PYTHON` | `python3` | Host 调 `collect.py` / `todo_state.py` 用的解释器 |

> **客资不在本地数据库**：v1.1 起客资只从飞书「客资」表（`PSH_TABLE_CUSTOMERS`）读取，不再读任何本地 SQLite / 通讯录；B 端渠道识别用「往来」表（`PSH_TABLE_PARTNERS`）。
> **日报是可选本地文件**：`PSH_DAILY_DIR` 里有当天的 `YYYY-MM-DD.json` 就显示，没有就显示「今天的日报还没生成」（正常空态，不影响其它面板）。

#### 3.4 其他可调项

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `PSH_WORKSPACE` | 空 | 只影响面板「复制生成命令」里的路径展示 |
| `PSH_MONTHLY_TARGET` | `18` | 月均场次目标（60 天目标 = 月目标 × 2） |
| `PSH_TARGET_TEAM` | `700000` | 团队年度成交价目标（示例值） |
| `PSH_TARGET_NET` | `500000` | 年度营业净额目标（示例值） |
| `PSH_OVERRIDES_DIR` | `~/.config/photo-studio-hub` | 热补丁覆盖层目录（仅调试/verify 用） |
| `PSH_CHROME` | macOS 默认 Chrome 路径 | `verify/` 用的 Chrome |

### 4. 先跑一次拉取（客资表先按模板填好）

公开版**不带任何预置数据库**；客资数据只来自飞书「客资」表。第一次跑之前，建议先照 `fixtures/客资表填写模板.csv` 在你的飞书「客资」表里填几条示例记录（模板 3 条全假：`示例·林女士` / `示例·周先生` / `示例·陈女士`）。

```bash
# 在仓库根目录；先按 §3 填好 PSH_BASE_TOKEN 和表 ID
python3 collect.py --out ~/.cache/photo-studio-hub/snapshot.json
```

成功时最后一行是 JSON 摘要（`ok: true` + 订单/交付/未来档期计数），退出码 0；耗时取决于飞书行数，首次通常十几秒。

- **客资表没配 / 表为空**：`inquiry.ok=false`，`reason` 写明原因，客资页显示空态，不崩、不编数。
- **提醒口径**：B 端 `dq_count>0` 且 `days_silent>30`；C 端 `stage=未成交_仍在决策` 且 `days_silent≤14`。B 按 `dq_count`↓、同次数按 `days_silent`↓；C 按 `days_silent`↑。
- **按月 / 按年**：按 `last_msg`（最后联系日）归集人数；公开版没有逐条消息明细，`msgs` 记 0。

`fixtures/` 的详细说明见 [fixtures/README.md](./fixtures/README.md)。

### 5. 加载进 DSH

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

4. 确保环境变量对 DSH 进程可见（见 §3 的提醒），然后**重启 DSH**（不是只刷新页面）。
5. 左侧栏会出现两个入口：**工作室控制台**（工作台 + 驾驶舱）、**微信客资**。

> 本仓库 `package.json` 已带 `dsh.bundle.patch`，注册后会把 `photo-studio-hub` 插入 DSH 插件树。
> 不同 DSH 版本的插件安装入口可能略有差异；核心是让 profile 能解析 `@local/photo-studio-hub` 并在 bundles 里启用它。

### 6. 验收（可选）

**先看界面（不打开 DSH、不连飞书）**：

```bash
node verify/serve-hub.mjs --port 18801
# 浏览器打开 http://127.0.0.1:18801/console.html
# 快照不在默认路径时加 --snap /path/to/snapshot.json
```

**数值门禁（需要 Node 22+、Chrome、一份快照）**：

```bash
PSH_CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ./verify/check.sh
```

> ⚠️ `verify/baselines/` 是作者在**自己的数据快照 + 1440×1000 视口**下锁定的界面尺寸/规则基线；换一套数据或环境后出现红项是正常的，不代表界面坏了。
> 想按自己的数据重建基线：
> ```bash
> node verify/serve-hub.mjs --port 18801     # 另一个终端保持运行
> for r in verify/rules/*.json; do
>   node verify/run.mjs --rules "$r" --base http://127.0.0.1:18801 --update
> done
> node verify/fingerprint.mjs --update        # 基线变了必须同步更新指纹，否则 check.sh 会先拦下
> ```
> 更新基线和指纹后，用 `git diff verify/` 复核差异，再与代码一起提交。

**发布前门禁（一条命令：红线词 0 + 构建 + 拉取 + 数值验收）**：

```bash
# 前置：已配置好一套测试 Base 环境变量（PSH_BASE_TOKEN / PSH_TABLE_*）+ 一份本地快照
bash tools/verify-publish-gate.sh
```

> 门禁会对整个仓库扫敏感词（必须 0 命中），再跑 `bash tools/build.sh`、`collect.py` 拉取、`./verify/check.sh`；任一失败即退出码 1。脚本不含任何 token / 表 ID，测试库凭据只从环境变量传入，不写进仓库。

---

## 环境变量

### 必填

| 变量 | 说明 |
|:---|:---|
| `PSH_BASE_TOKEN` | 飞书多维表格 Base token（所有表共享） |
| `PSH_TABLE_ORDERS` | 档期表 ID（逐单；营收/应收/档期都从这里算） |

### 可选表 ID（缺了降级，不崩）

| 变量 | 说明 |
|:---|:---|
| `PSH_TABLE_RETOUCH` | 修图进度表（交付队列） |
| `PSH_TABLE_TODOS` | AI 副驾待办四态表（待办/稍后/已完成/忽略） |
| `PSH_TABLE_LEADS` | 店长报告/咨询台账表（咨询漏斗） |
| `PSH_TABLE_PARTNERS` | 往来/合作商表（B 端 Top20） |
| `PSH_TABLE_CUSTOMERS` | 客资表（人工填写；客资页 / 提醒 / 按月按年的唯一数据源，另用于消息频次与 `last_outcome` 写回） |

### 本地数据、缓存与运行时

| 变量 | 默认 | 说明 |
|:---|:---|:---|
| `PSH_CACHE_DIR` | `~/.cache/photo-studio-hub` | 快照/状态/审计缓存目录 |
| `PSH_DAILY_DIR` | `$PSH_CACHE_DIR/daily` | 每日总结 JSON 目录（`YYYY-MM-DD.json`） |
| `PSH_FEISHU_CLI` | 自动查找 | `lark-cli` 或 `feishu` 包装器路径 |
| `PSH_PYTHON` | `python3` | Host 调 Python 脚本用的解释器 |
| `PSH_WORKSPACE` | 空 | 只用于面板里「复制命令」的展示 |
| `PSH_MONTHLY_TARGET` | `18` | 月均场次目标（示例值，按自己改） |
| `PSH_TARGET_TEAM` | `700000` | 年度成交价目标（示例值，按自己改） |
| `PSH_TARGET_NET` | `500000` | 年度营业净额目标（示例值，按自己改） |
| `PSH_CHROME` | macOS Chrome 默认路径 | 验收脚本用的 Chrome |
| `PSH_OVERRIDES_DIR` | `~/.config/photo-studio-hub` | 热补丁覆盖层目录（仅调试/verify） |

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

## 假数据模板（fixtures/）

| 文件 | 内容 | 用在哪 |
|:---|:---|:---|
| `fixtures/客资表填写模板.csv` | 3 条全假示例（`示例·林女士` / `示例·周先生` / `示例·陈女士`） | 飞书「客资」表填写 / 导入模板 |

- 全假数据：人名、渠道、备注均为示例值，不含手机号 / 身份证号 / 真实表 ID。
- 详细列名、最少字段和提醒口径见 [fixtures/README.md](./fixtures/README.md)。
- 客资只来自你自己飞书 Base 的「客资」表（人工填写）；仓库不带预置快照、不带本地数据库。

---

## 目录结构

```text
photo-studio-hub/
├── index.js              # Host：/api/photo-studio-hub + studio_snapshot 工具
├── collect.py            # 飞书 → snapshot.json（只读读取）
├── todo_state.py         # AI 待办四态：幂等写回 + 状态回读
├── docs/BASE-SCHEMA.md   # 11 张飞书表的建表说明（字段名/类型/选项摘要）
├── fixtures/             # 客资表填写模板（CSV，全假示例）
├── build-console.py      # deck/console 构建（内部串 build-client）
├── build-client.py       # console.html + wechat.html → client.js
├── build-wechat.py       # wechat.html
├── build-qoder.py        # qoder/shell.html → qoder.shell.html（图标内嵌）
├── console.template.html # 工作台模板
├── console.js            # 工作台逻辑 + 自测（?selftest=1）
├── deck.template.html    # 3D 驾驶舱模板
├── deck.css / deck.js    # 驾驶舱样式与交互
├── wechat.template.html  # 微信客资页模板
├── wechat.css / wechat.js
├── overrides.js          # 热补丁覆盖层（改配置不重建）
├── type-kit.css / .js    # 字体统一入口
├── locale/               # 侧栏文案 zh / en
├── assets/               # 商用授权联系二维码（wechat-contact.png）
├── verify/               # 数值基线门禁（rules / baselines / serve-hub）
├── tools/                # build.sh / verify-publish-gate.sh / wrap-up.sh / selftest.mjs / claim_check.py
├── console.html          # 构建产物（勿手改）
├── deck.html / wechat.html / client.js  # 构建产物
└── qoder/ + qoder.shell.html            # 驾驶舱 Qoder 外壳
```

> 改界面：只改 `*.template.html` / `*.css` / `*.js` 源码，再 `bash tools/build.sh`。
> 不要手改 `console.html` / `deck.html` / `wechat.html` / `client.js`。

---

## 数据与隐私

- **本仓库不含任何真实数据**：不带真实快照、不带真实客户数据；示例人名（`示例·林女士`）和 `demo_user_*` 这类标识全部是假值；`fixtures/` 只是全假模板。
- 运行时数据来自你自己的飞书 Base；缓存写在 `PSH_CACHE_DIR`（默认 `~/.cache/photo-studio-hub`）。
- 写回飞书只走白名单字段，写前读旧值、写后读回、失败不假装成功、全程审计（`write-audit.ndjson`）。
- 微信侧：只有一张飞书「客资」表，由你人工填写；本仓库不做任何自动化抓取，也不读取本机聊天记录或通讯录。客资页只读这张表；已联系 / 稍后 / 备注只存本机缓存。
- 无遥测、无外连（除你配置的飞书与语音 API）。

## 许可证

- 代码：**PolyForm Noncommercial License 1.0.0**，见 [LICENSE](./LICENSE)
- 商业使用（含公司/工作室经营、SaaS、外包交付）需**书面授权**，见 [COMMERCIAL.md](./COMMERCIAL.md)
- 这是一份 **source-available** 许可证，不是 OSI 意义上的开源许可证

## 联系与授权

- 商用授权 / 合作咨询：**yaoyuestudio@gmail.com**，邮件主题写 `ForYouth 商用授权`
- 微信：扫描下方二维码（授权一律以邮件确认 + 书面文件为准）

![微信联系](assets/wechat-contact.png)

授权范围、流程与违约整改期见 [COMMERCIAL.md](./COMMERCIAL.md)。

## 常见问题

| 现象 | 原因 / 处理 |
|:---|:---|
| `缺少环境变量 PSH_BASE_TOKEN` | 按 §3 补齐，确认 DSH/终端进程都能读到，再重启 DSH |
| `缺少环境变量 PSH_TABLE_ORDERS` | 档期表 ID 没填；填 `PSH_TABLE_ORDERS` |
| `找不到 feishu CLI` | 装 `@larksuite/cli`，建 `~/.local/bin/feishu` 包装器，或设 `PSH_FEISHU_CLI` |
| `BASE_TOKEN 预检失败` | token 错、无权限，或登录态失效；`feishu auth status` / `feishu auth login --recommend` |
| 数据一直是「缓存 / 过期」 | 飞书权限或表 ID 不对；看 `snapshot.json` 里的 `staleReason` 或 `warnings` |
| 咨询漏斗全是「未填」 | 检查「店长报告」表是否有「咨询状态」字段；旧表里字段名带退格符，导出代码两种名字都兼容 |
| 客资页空态 / 「客资表读不到」 | 检查 `PSH_TABLE_CUSTOMERS` 是否指向飞书「客资」表、表里是否有记录；按 `fixtures/客资表填写模板.csv` 填几条即可 |
| `verify/check.sh` 红一片 | 基线基于作者数据/视口；先确认不是改坏了界面，再按 §6 用 `--update` 重建基线并更新指纹 |
| 改了源码界面没变 | 忘了 `bash tools/build.sh`（产物是独立文件） |
| 日报显示「今天的日报还没生成」 | `PSH_DAILY_DIR`（默认缓存目录下 `daily/`）没有当天的 `YYYY-MM-DD.json`；可选数据，属正常空态 |
