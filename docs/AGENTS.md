# 在各类 Agent 里运行（AGENTS）

> 给第一次用本仓库的人：怎么让 **WorkBuddy、豆包、千问办公、Codex、Claude Code、Cursor 或任何能执行命令的 Agent** 把中台跑起来。
> 先看 [README](../README.md) 的 §四「运行方式（三种）」；这里只讲「在每个 Agent 里具体怎么做」。

## 一、先记一句话

**原生插件只有 DSH；其它 Agent 走「命令行 + 浏览器」的独立网页模式。**

- **DSH（DeepSeek Harness）**：唯一的**原生插件**——装进 profile 后侧栏直接出现入口；写回飞书 / 待办四态 / 语音输入 / 写回审计都可用，一键。
- **其它 Agent**：不是原生插件。它们只做两件事：在仓库目录**执行两条命令**（`python3 collect.py`、`npm run standalone`），然后**打开浏览器**访问 `http://127.0.0.1:8787/console.html`。
- 所有 Agent 共用**同一套页面**与 **`/api/photo-studio-hub`** 协议；独立网页模式能看快照、刷新飞书、读写本地状态，但**写回飞书 / 待办四态 / 语音输入**会明确提示「独立网页模式未启用该功能（DSH 插件模式可用）」。

## 二、一张表：每个 Agent 怎么用

| Agent | 是原生插件吗 | 怎么用（一句话） |
|:---|:---:|:---|
| **DSH（DeepSeek Harness）** | ✅ 是（唯一） | 按 README §四 方式 A 装插件、重启 DSH；左侧栏直接出现入口 |
| **WorkBuddy** | ❌ 否（命令行 + 浏览器） | 在支持本机命令执行的会话里，让它进入仓库目录执行 `python3 collect.py` 和 `npm run standalone`，再打开它给出的本地地址 |
| **豆包** | ❌ 否（命令行 + 浏览器） | 选带本机命令执行能力的入口，把「两条命令 + 浏览器地址」交给它；纯对话版不能执行命令，让它帮你写命令，你复制到本机终端跑 |
| **千问办公** | ❌ 否（命令行 + 浏览器） | 让它在本地执行两条命令并打开网页；打不开浏览器时让它把 `http://127.0.0.1:8787/console.html` 给你，你自己打开 |
| **Codex** | ❌ 否（命令行 + 浏览器） | 在仓库目录里直接跑命令（`python3 collect.py` → `npm run standalone`），再打开本地地址；需要是本机可执行命令的环境 |
| **Claude Code** | ❌ 否（命令行 + 浏览器） | 在仓库里让它用终端工具执行两条命令，并打开 / 给出本地地址 |
| **Cursor** | ❌ 否（命令行 + 浏览器） | 在集成终端里跑两条命令，浏览器打开地址；或让 Cursor 的 Agent 直接执行 |
| **任意 Agent** | ❌ 否（命令行 + 浏览器） | 只要能①在仓库目录执行命令、②开浏览器（或把地址给你），就能用 |

> 「不是原生插件」不是缺点：独立网页模式不用装 DSH，页面、驾驶舱、客资页、本地状态都能用；只是写回飞书这类能力留在 DSH 原生插件模式。

## 三、统一套路：三步（所有非 DSH Agent 都一样）

### 第 0 步：先把环境变量准备好（一次）

按 README §四 第 1 步拿到 Base token 和表 ID，写进 `~/.config/photo-studio-hub/env.sh`（文件内容见 README §四 方式 A 第 4 小步），然后在**执行命令的同一个终端 / Agent 会话**里：

```bash
source ~/.config/photo-studio-hub/env.sh
```

> 环境变量必须让**真正执行命令的那个 shell** 读到。换一个终端、换一个 Agent，都要重新 `source`，或在它的终端环境里配置同样变量。

### 第 1 步：拉取快照

```bash
cd <本仓库目录>
python3 collect.py
```

默认写到 `$PSH_CACHE_DIR/snapshot.json`（不设 `PSH_CACHE_DIR` 时是 `~/.cache/photo-studio-hub/snapshot.json`）。成功时最后一行是 `ok: true` 的 JSON 摘要，退出码 0。

### 第 2 步：起独立网页服务

```bash
npm run standalone
# 等价于：node standalone/server.mjs
```

启动后会打印：

```text
ForYouth Studio Hub · 独立网页模式
  工作台 / 驾驶舱  http://127.0.0.1:8787/console.html
  客资页           http://127.0.0.1:8787/wechat.html
  快照    ~/.cache/photo-studio-hub/snapshot.json（已存在）
```

### 第 3 步：打开浏览器

- 工作台 / 驾驶舱：`http://127.0.0.1:8787/console.html`（默认首屏是驾驶舱；加 `?workbench=1` 直接看今日工作台）
- 客资页：`http://127.0.0.1:8787/wechat.html`

> 服务只绑定 `127.0.0.1`，所以**浏览器必须和命令在同一台机器上**。如果 Agent 跑在云端 / 远端容器，你的本机浏览器打不开它的 `127.0.0.1`；这时让它改在本机终端运行，或只让它帮你准备命令与配置。

### 直接抄给 Agent 的提示词

```text
请在这个仓库目录（<仓库路径>）下帮我跑起 ForYouth Studio Hub 的独立网页模式：
1) 先确认当前 shell 已 source ~/.config/photo-studio-hub/env.sh；
2) 执行 python3 collect.py；
3) 执行 npm run standalone（需要 Node 18+，只用标准库，不用装依赖）；
4) 把启动提示里的浏览器地址告诉我，并在本机打开 http://127.0.0.1:8787/console.html 。
注意：这是独立网页模式，写回飞书 / 待办四态 / 语音不可用；不要替我改飞书数据。
```

## 四、逐家差异（步骤同上，只写差异）

### DSH（DeepSeek Harness）—— 原生插件

唯一原生方式：按 README §四 方式 A 把本仓库 link 进 DSH profile、装依赖、重启 DSH；左侧栏出现「工作室控制台」「微信客资」。写回飞书、待办四态、语音、审计都在这一种方式里。

### WorkBuddy

让它**在本机执行命令**：把上面的提示词发给它，要求它在仓库目录跑 `python3 collect.py` 与 `npm run standalone`，再用它自己的浏览器能力打开 `http://127.0.0.1:8787/console.html`。如果当前会话没有本机命令执行能力，就让它只生成命令，你复制到本机终端执行。

### 豆包

选**支持本机命令执行**的入口，让它在仓库目录执行两条命令并打开网页；纯对话版不能代你执行命令，只让它帮你写命令与检查配置，由你在本机终端跑。

### 千问办公

让它在本地执行 `python3 collect.py` 和 `npm run standalone`，然后打开 `http://127.0.0.1:8787/console.html`；如果它不能开浏览器，让它把地址和启动提示贴给你，你自己打开。

### Codex

在**仓库目录**里直接跑命令：`python3 collect.py` → `npm run standalone`，然后打开本地地址。若在云端沙箱里运行，它碰不到你本机的 `127.0.0.1`，请把仓库放到本机、在本机终端执行。

### Claude Code

在仓库里让它用终端 / Bash 工具执行两条命令，并打开或给出本地地址；它同样属于「命令行 + 浏览器」模式，不是插件。

### Cursor

在集成终端里跑两条命令，浏览器打开地址；也可以让 Cursor 的 Agent 直接执行。若它只给出命令，复制到终端即可。

### 任意 Agent

判断标准只有两条：**能在仓库目录执行命令** + **能打开浏览器（或把地址给你）**。满足这两条就能用独立网页模式；不需要为每个 Agent 单独适配。

## 五、能力边界（独立网页模式 vs DSH 原生插件）

| 能力 | 独立网页模式（其它 Agent） | DSH 原生插件 |
|:---|:---:|:---:|
| 看工作台 / 驾驶舱 / 客资页 | ✅ | ✅ |
| 刷新快照（`refresh` 真执行 `collect.py`） | ✅ | ✅ |
| 本地状态（C 端提醒 / 已联系 / 稍后 / 备注） | ✅ | ✅ |
| 联系结果本地记录（`contact-log`） | ✅ | ✅ |
| 热补丁覆盖层（`overrides`） | ✅ | ✅ |
| 写回飞书（`write`） | ❌ 明确报错 | ✅ |
| AI 待办四态写回（`save-todo-state`） | ❌ 明确报错 | ✅ |
| 语音转文字（`asr`） | ❌ 明确报错 | ✅ |
| 写回审计（`audit`） | 返回空列表（独立模式不产生写回） | ✅ |

独立网页模式对未启用端点的统一返回：

```json
{ "ok": false, "error": { "code": "photo-studio-hub/standalone-no-write", "message": "独立网页模式未启用该功能（DSH 插件模式可用）" } }
```

## 六、常见问题

| 现象 | 原因 | 怎么办 |
|:---|:---|:---|
| 页面提示「快照不存在，请先运行 python3 collect.py」 | 还没拉过快照，或 `--snap` 指错了路径 | 在仓库根目录跑 `python3 collect.py`；或用 `--snap` 指向已有快照 |
| 启动报「端口 8787 已被占用」 | 端口被别的进程占了 | 换端口：`npm run standalone -- --port 8788`，浏览器地址改成 `8788` |
| 刷新报「缺少环境变量 PSH_BASE_TOKEN」 | 执行命令的 shell 没加载 env | 在同一 shell 里 `source ~/.config/photo-studio-hub/env.sh` 后重启服务 |
| 浏览器打不开 `127.0.0.1` | 服务在另一台机器 / 云端，或服务没起来 | 确认服务终端还在跑；浏览器必须和命令在同一台机器 |
| 点写回提示「独立网页模式未启用该功能」 | 独立模式只读快照 | 这是预期行为；要写回飞书请用 DSH 原生插件模式（README §四 方式 A） |
| 在独立模式里点顶部「微信」没反应 | 独立模式没有 DSH 侧栏 | 直接打开 `http://127.0.0.1:8787/wechat.html` |

## 七、一条硬规矩（数据边界）

微信侧只有一张飞书「客资」表，由使用者自己填写；本仓库不接入任何自动化取数，也不读取本机聊天记录或通讯录。公开版不含任何真实客户数据；所有私有配置走环境变量。

> 返回：[README](../README.md) · [架构说明](ARCHITECTURE.md) · [公开说明](OPEN-SOURCE.md)
