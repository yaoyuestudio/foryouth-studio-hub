/**
 * @local/photo-studio-hub — Host half.
 * [插件壳 v1.0.0] 版本常量在 client/console.js 顶部（SHELL_VER / PART_VER）；
 * Host 侧不复制版本号，避免两处漂移。
 *
 * 摄影工作室控制台：把飞书 Base 的经营数据，
 * 算成一屏核心数字 + 今天该干什么，喂给左侧栏面板。
 *
 * Host 侧做五件事：
 *   1. 提供 /api/photo-studio-hub 路由（PostMessage 风格：{endpoint, payload}）
 *      - snapshot：读缓存，没有就跑一次拉取
 *      - refresh ：强制重新拉取（飞书实时读取，约 7 秒）
 *   2. 注册 studio_snapshot 工具，让对话里的 agent 也能读到同一份数
 *   3. 数据拉取统一交给同目录的 collect.py（Python 3 标准库，无第三方依赖）
 *   4. 白名单写回飞书：写前读值、写后读回、审计、冲突中止
 *   5. 微信客资页的本地状态（已联系 / 稍后 / 暂不联系 / 备注）：wechat-state / save-wechat-state
 *   6. 语音转文字端点 endpoint:'asr'（AI 副驾语音输入；音频只在本机 /tmp 中转，只发百炼 bl）
 *
 * 数据源策略（主理人 2026-11-27 定）：飞书为主，本地定期缓存兜底。
 * 拉取失败时返回上一次缓存，并标记 stale，面板会显式提示"这是旧数"。
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const COLLECT = join(HERE, 'collect.py')
/* ---------------------------------------------------------------- 配置
 * 开源版：所有私有配置（飞书 Base / 表 ID / CLI 位置 / Python / 缓存目录）一律走环境变量，
 * 源码里不出现任何真实值。变量清单见 README「环境变量」。
 * 缺配置时不静默降级：统一返回 code=photo-studio-hub/config 的明确报错。
 */
const envStr = (name, fallback = '') => {
  const value = process.env[name]
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}
const CACHE_DIR = envStr('PSH_CACHE_DIR') || join(homedir(), '.cache', 'photo-studio-hub')
const CACHE = join(CACHE_DIR, 'snapshot.json')
const STATE = join(CACHE_DIR, 'panel-state.json')
const WECHAT_STATE = join(CACHE_DIR, 'wechat-state.json')
const AUDIT = join(CACHE_DIR, 'write-audit.ndjson')
const CONTACT_LOG = join(CACHE_DIR, 'contact-log.ndjson')
/* 热补丁覆盖层（P1-1）：用户直接编辑的两个文件，构建产物不含它们。
   PSH_OVERRIDES_DIR 只给 verify 用（临时目录），正常运行不设。 */
const OVERRIDES_DIR = process.env.PSH_OVERRIDES_DIR || join(homedir(), '.config', 'photo-studio-hub')
const PYTHON = envStr('PSH_PYTHON', 'python3')
/* feishu CLI：PSH_FEISHU_CLI 优先，其次常见安装位置（不写死某一个绝对路径）。 */
const FEISHU = [envStr('PSH_FEISHU_CLI'), join(homedir(), '.local', 'bin', 'feishu'),
  '/usr/local/bin/feishu', '/opt/homebrew/bin/feishu'].find((p) => p && existsSync(p)) || ''
const BASE_TOKEN = envStr('PSH_BASE_TOKEN')
/* 表 ID：全部由环境变量提供；缺哪个只影响用那张表的功能，且会明确报错。 */
const TABLE = {
  orders: envStr('PSH_TABLE_ORDERS'),
  leads: envStr('PSH_TABLE_LEADS'),
  retouch: envStr('PSH_TABLE_RETOUCH'),
  partners: envStr('PSH_TABLE_PARTNERS'),
  customers: envStr('PSH_TABLE_CUSTOMERS'),
  todos: envStr('PSH_TABLE_TODOS'),
}
const TABLE_ENV = {
  orders: 'PSH_TABLE_ORDERS', leads: 'PSH_TABLE_LEADS', retouch: 'PSH_TABLE_RETOUCH',
  partners: 'PSH_TABLE_PARTNERS', customers: 'PSH_TABLE_CUSTOMERS', todos: 'PSH_TABLE_TODOS',
}
const CONFIG_HINT = '请在环境变量里补齐后重启 DSH；变量清单见 README「环境变量」章节。'
const configError = (message) => ({ ok: false, error: { code: 'photo-studio-hub/config', message } })
/* 年度 / 月度目标：与 collect.py 同一套变量；缺省值是示例，按自己的实际改。 */
const NET_TARGET = Number(envStr('PSH_TARGET_NET', '500000')) || 500000
const TEAM_TARGET = Number(envStr('PSH_TARGET_TEAM', '700000')) || 700000
const ROUTE = '/api/photo-studio-hub'
const COLLECT_TIMEOUT_MS = 180_000
const CACHE_TTL_MS = 30 * 60 * 1000 // 30 分钟内不重复拉飞书
/* 日期型字段（飞书 datetime 但语义是「某一天」）：写时补 00:00，读回只取日期。 */
const DATE_ONLY_FIELDS = new Set(['📅约定交付日', 'due', 'snooze_until'])
const CST_ZONE = 'Asia/Shanghai'
const CST_DAY_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: CST_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})

function cellText(value) {
  if (value == null) return ''
  if (Array.isArray(value)) {
    return value.map((v) => cellText(v)).filter(Boolean).join(' / ')
  }
  if (typeof value === 'object') return String(value.text ?? value.name ?? value.value ?? '')
  return String(value)
}

/**
 * 只表示「某一天」的字段 → 业务时区（北京时间）的 YYYY-MM-DD。
 * 兼容 `2026-12-10`、`2026-12-10 00:00`、`2026-12-10T00:00:00+08:00`、
 * `2026-12-09T16:00:00Z`（同一北京时间日历日）、13 位毫秒数；空值 → ''。
 * 写前冲突比较与写后读回比较都用它（issue #1-05），避免同一天两种格式被判不一致。
 */
export function cstDayKey(value) {
  const s = cellText(value).trim()
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](.*))?$/.exec(s)
  if (m) {
    const literal = `${m[1]}-${m[2]}-${m[3]}`
    const rest = m[4] || ''
    if (!rest || !/(Z|[+-]\d{2}:?\d{2})$/.test(rest)) return literal
    const t = Date.parse(s)
    return Number.isFinite(t) ? CST_DAY_FMT.format(new Date(t)) : literal
  }
  if (/^\d{13}$/.test(s)) {
    const t = Number(s)
    if (Number.isFinite(t)) return CST_DAY_FMT.format(new Date(t))
  }
  // 只对看起来像日期时间的字符串做 Date.parse；避免 "5" 这类值被解析成 2001 年
  if (/^\d{4}[-/]/.test(s) || /\d{1,2}:\d{2}/.test(s)) {
    const t = Date.parse(s)
    if (Number.isFinite(t)) return CST_DAY_FMT.format(new Date(t))
  }
  return s
}

/** 写回值归一（与真实中台同名）：数组 / 对象 / 文本统一成字符串。 */
export function normFeishuValue(value) {
  if (value == null) return ''
  if (Array.isArray(value)) {
    return value.map((v) => {
      if (v && typeof v === 'object') return String(v.text ?? v.name ?? v.id ?? '')
      return String(v ?? '')
    }).filter(Boolean).join(' / ')
  }
  if (typeof value === 'object') return String(value.text ?? value.name ?? value.value ?? '')
  return String(value)
}

/** 写回比较用的字段归一：日期型字段按北京时间日历日；其它 datetime 折成毫秒。 */
export function normWriteField(fieldType, field, value) {
  const n = normFeishuValue(value)
  if (DATE_ONLY_FIELDS.has(field)) return cstDayKey(n)
  if (fieldType === 'datetime') {
    const str = String(n == null ? '' : n).trim()
    if (!str) return ''
    if (/^\d{13}$/.test(str)) return str
    const t = Date.parse(str)
    return Number.isFinite(t) ? String(t) : str
  }
  return n
}

/** 待办表：AI 副驾四态回写（2026-12-13）。只放开下面这 7 个字段。 */
const TODO_STATUSES = ['待办', '稍后', '已完成', '忽略']

/** 待办四态 → 飞书字段（纯函数，便于单测；写回仍走 writeFeishu 白名单）。
 *  已做/忽略 → done_at=毫秒；稍后 → snooze_until=日期；复原 → 两个都清。
 *  备注只追加：`[日期] 状态：备注`，超过 800 字保留尾部。 */
export function buildTodoState({ recordId, status, days, note, prevNote, today = cstDate(0), nowMs = Date.now() }) {
  const rid = String(recordId || '')
  if (!/^rec[A-Za-z0-9]+$/.test(rid)) {
    return { ok: false, error: { code: 'photo-studio-hub/bad-record', message: 'recordId 不合法' } }
  }
  const s = String(status || '')
  if (!TODO_STATUSES.includes(s)) {
    return { ok: false, error: { code: 'photo-studio-hub/bad-status', message: '状态只能是 待办 / 稍后 / 已完成 / 忽略' } }
  }
  let d = Number(days)
  if (!Number.isFinite(d) || d <= 0) d = 3
  d = Math.min(30, Math.max(1, Math.round(d)))
  const fields = { status: s }
  const expect = {}
  if (s === '已完成' || s === '忽略') fields.done_at = nowMs
  if (s === '稍后') {
    const t = new Date(nowMs + d * 86400_000)
    fields.snooze_until = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(t)
  }
  if (s === '待办') {
    // 复原：done_at / snooze_until 一起清，否则会被状态层按旧时间再隐藏一次
    fields.done_at = null
    fields.snooze_until = null
  }
  const text = String(note || '').trim().slice(0, 160)
  if (text) {
    const prev = String(prevNote || '')
    const stamp = '[' + today + '] ' + s + '：' + text
    let merged = prev ? prev + '\n' + stamp : stamp
    if (merged.length > 800) merged = '…' + merged.slice(-799)
    fields.note = merged
    expect.note = prev
  }
  return { ok: true, fields, expect }
}

/** 北京时间的 YYYY-MM-DD（+08，不受宿主机时区影响）。 */
export function cstDate(offsetDays = 0) {
  const t = new Date(Date.now() + offsetDays * 86400_000)
  return CST_DAY_FMT.format(t)
}

export function validDueDate(value) {
  const s = String(value ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return { ok: false, message: '日期必须是 YYYY-MM-DD（例：2026-12-13）' }
  }
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return { ok: false, message: '交付日期不存在：' + s }
  }
  return { ok: true, value: s }
}

/* ---------------- 语音转文字（ASR · AI 副驾语音输入） ----------------
 * 端点：endpoint:'asr'（仍是 POST /api/photo-studio-hub）
 *   入：payload.audioBase64 —— 'data:audio/webm;base64,...' 或裸 base64；payload.mime 可选
 *   出：{ ok:true, value:{ text, provider:'bailian-funasr', model, ms, durationSec } }
 *   限：音频 ≤10MB、≤60s；识别 ≤30s；临时文件只落 /tmp，请求结束即删。
 *   失败：{ ok:false, error:{ code:'photo-studio-hub/asr-*', message } }，不影响其他端点。
 *
 * ★ 换自训模型只改这一层：transcribe(audioPath) —— 输入 16kHz 单声道 wav 路径，返回纯文本。
 *   现状 = 百炼 `bl speech recognize`（FunAudio-ASR Flash，同步，约 2 秒/10 秒音频）。
 *   将来接自训模型（SenseVoice ONNX / Whisper / dsh-ears 常驻服务）时只替换 transcribe() 内部实现，
 *   端点契约、限流、错误码、临时文件清理都不用动。
 */
const ASR_MAX_BYTES = 10 * 1024 * 1024
const ASR_MAX_SECONDS = 60
const ASR_TIMEOUT_MS = Number(process.env.PSH_ASR_TIMEOUT_MS) || 30_000
const ASR_MODEL = process.env.PSH_ASR_MODEL || 'fun-asr-flash-2026-06-15'
const ASR_BL = process.env.PSH_ASR_BL || '/opt/homebrew/bin/bl'
const ASR_FFMPEG = process.env.PSH_ASR_FFMPEG || '/opt/homebrew/bin/ffmpeg'
const ASR_FFPROBE = process.env.PSH_ASR_FFPROBE || '/opt/homebrew/bin/ffprobe'
const ASR_ENV_FILE = process.env.PSH_ASR_ENV_FILE || join(homedir(), '.config', 'photo-studio-hub', 'asr.env')
const ASR_ATTRIBUTION = {
  BAILIAN_CALLER_TYPE: 'agent',
  BAILIAN_CALLER_NAME: 'photo-studio-hub',
  BAILIAN_SKILL_NAME: 'bailian-gen',
  BAILIAN_SKILL_VERSION: '2.5.0',
  NO_COLOR: '1',
}
/* GUI 启动的 Hub 进程 PATH 只有 /usr/bin:/bin（实测 bl 的 `#!/usr/bin/env node` 会找不到 node），
   所以子进程显式补 Homebrew 路径；只作用于本端点，不改全局 env。 */
const ASR_PATH = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  ...String(process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin').split(':'),
].filter(Boolean).join(':')

function asrFail(code, message) {
  return { ok: false, error: { code, message } }
}

function asrErr(code, message) {
  const error = new Error(message)
  error.asrCode = code
  return error
}

/* 读 KEY=VALUE 形式的 .env（只读、不落盘、不进日志）；读取失败按无 key 处理。 */
function readEnvFile(file) {
  const out = {}
  try {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
      if (!m) continue
      const value = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
      if (value) out[m[1]] = value
    }
  } catch {
    /* 没有 .env 就按无 key 处理 */
  }
  return out
}

/* 把 .../api/v1、.../compatible-mode/v1 归一成 bl 认的根地址。 */
function baseRoot(url, fallback) {
  const root = String(url || '')
    .replace(/\/+$/, '')
    .replace(/\/(api\/v1|compatible-mode\/v1|v1)$/, '')
  return root || fallback
}

/* key 来源（按优先级）：PSH_ASR_API_KEY → PSH_ASR_ENV_FILE（默认 ~/.config/photo-studio-hub/asr.env）
   里的 COSYVOICE_* → ALIYUN_888R1_*。
   注意：Token Plan（sk-ws-*）类 key 不能用于本端点（本地文件上传会 401）。 */
function resolveAsrCredentials() {
  /* 公开默认值 = 阿里云百炼公有云；私有部署请用 PSH_ASR_BASE_URL 覆盖。 */
  const fallbackBase = envStr('PSH_ASR_BASE_URL', 'https://dashscope.aliyuncs.com')
  const list = []
  if (process.env.PSH_ASR_API_KEY) {
    list.push({
      apiKey: process.env.PSH_ASR_API_KEY,
      base: baseRoot(process.env.PSH_ASR_BASE_URL, fallbackBase),
      source: 'env:PSH_ASR_API_KEY',
    })
  }
  const env = readEnvFile(ASR_ENV_FILE)
  for (const [keyName, baseName] of [
    ['COSYVOICE_API_KEY', 'COSYVOICE_DASHSCOPE_BASE_URL'],
    ['ALIYUN_888R1_API_KEY', 'ALIYUN_888R1_BASE_URL'],
  ]) {
    if (env[keyName]) {
      list.push({
        apiKey: env[keyName],
        base: baseRoot(env[baseName], fallbackBase),
        source: `asr.env:${keyName}`,
      })
    }
  }
  const seen = new Set()
  return list.filter((c) => (seen.has(c.apiKey) ? false : seen.add(c.apiKey)))
}

/* execFile 异步执行（不阻塞事件循环）；超时由 timeout 杀子进程。 */
function runCommand(command, args, { timeout = ASR_TIMEOUT_MS, env = {} } = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        timeout,
        maxBuffer: 8 * 1024 * 1024,
        env: { ...process.env, HOME: process.env.HOME || homedir(), PATH: ASR_PATH, ...ASR_ATTRIBUTION, ...env },
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          timedOut: Boolean(error && (error.killed || error.signal === 'SIGTERM')),
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error,
        })
      },
    )
  })
}

function parseBlJson(stdout) {
  const raw = String(stdout || '').trim()
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    const start = raw.indexOf('{')
    const end = raw.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(raw.slice(start, end + 1))
    } catch {
      return null
    }
  }
}

/* 兼容 fun-asr（顶层 text / sentence.text）与 qwen3-asr（output.choices[].message.content[].text）。 */
function extractAsrText(data) {
  if (!data || typeof data !== 'object') return ''
  const candidates = [data.text, data.sentence?.text, data.output?.text, data.output?.sentence?.text]
  const choices = data.output?.choices
  if (Array.isArray(choices)) {
    for (const choice of choices) {
      const content = choice?.message?.content
      if (Array.isArray(content)) for (const part of content) candidates.push(part?.text)
      else candidates.push(content)
    }
  }
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

/* bl 的报错可能在 stdout 或 stderr（多行文本 + 行内 JSON）；逐层取出人能看懂的 message。 */
function parseJsonLineMessage(text) {
  for (const line of String(text || '').split('\n').reverse()) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed?.error?.message) return String(parsed.error.message)
      if (parsed?.message) return String(parsed.message)
    } catch {
      /* 该行不是完整 JSON，继续 */
    }
  }
  return ''
}

function extractCommandError(result) {
  const data = parseBlJson(result.stdout)
  const fromJson =
    data?.error?.message || data?.output?.message || parseJsonLineMessage(result.stdout) || parseJsonLineMessage(result.stderr)
  const fromStderr = String(result.stderr || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/UNDICI|trace-warnings|Update available|warning/i.test(line))
    .slice(-2)
    .join(' ')
  return String(fromJson || fromStderr || result.error?.message || 'bl 调用失败').slice(0, 500)
}

const ASR_AUTH_ERROR = /InvalidApiKey|HTTP 401|401;|Unauthorized|invalid api-key/i

/*
 * ★★★ 换自训模型只改这一层 ★★★
 * 入参：已转码的 16kHz 单声道 wav 绝对路径；返回：识别文本（string）。
 * 今天：百炼 `bl speech recognize`（FunAudio-ASR Flash，同步）。
 * 将来：本地 SenseVoice ONNX / Whisper / dsh-ears 常驻 HTTP 服务，只改这个函数体即可。
 */
export async function transcribe(audioPath, { timeoutMs = ASR_TIMEOUT_MS } = {}) {
  const credentials = resolveAsrCredentials()
  if (!credentials.length) {
    throw asrErr(
      'photo-studio-hub/asr-no-key',
      '没有可用的语音识别 key：请在 asr.env（PSH_ASR_ENV_FILE）配 COSYVOICE_API_KEY（或 ALIYUN_888R1_API_KEY），或设 PSH_ASR_API_KEY',
    )
  }
  const deadline = Date.now() + timeoutMs
  let lastError = null
  for (const credential of credentials) {
    const remaining = deadline - Date.now()
    if (remaining <= 1000) throw asrErr('photo-studio-hub/asr-timeout', `语音识别超时（>${Math.round(timeoutMs / 1000)}s）`)
    const result = await runCommand(
      ASR_BL,
      [
        'speech',
        'recognize',
        '--url',
        audioPath,
        '--language',
        'zh',
        '--model',
        ASR_MODEL,
        '--output',
        'json',
        '--api-key',
        credential.apiKey,
        '--base-url',
        credential.base,
        '--biz-from',
        'photo-studio-hub',
      ],
      { timeout: remaining },
    )
    if (result.timedOut) {
      throw asrErr('photo-studio-hub/asr-timeout', `语音识别超时（>${Math.round(timeoutMs / 1000)}s）`)
    }
    if (result.ok) {
      const text = extractAsrText(parseBlJson(result.stdout))
      if (text) return text
      lastError = asrErr('photo-studio-hub/asr-empty', '语音识别没有返回文字（可能是静音、太短或只有环境音）')
      continue
    }
    const message = extractCommandError(result)
    lastError = asrErr('photo-studio-hub/asr-provider', message)
    if (!ASR_AUTH_ERROR.test(message)) break
  }
  throw lastError || asrErr('photo-studio-hub/asr-provider', '语音识别失败')
}

/* ffprobe 读时长（秒）；解析失败按坏音频处理（明确报错，不瞎猜）。 */
async function probeAudioSeconds(audioPath) {
  const result = await runCommand(
    ASR_FFPROBE,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath],
    { timeout: 10_000 },
  )
  const seconds = Number.parseFloat(String(result.stdout).trim())
  if (!result.ok || !Number.isFinite(seconds) || seconds <= 0) {
    throw asrErr('photo-studio-hub/asr-bad-audio', `无法解析音频（ffprobe）：${extractCommandError(result).slice(0, 200)}`)
  }
  return seconds
}

/* 任意浏览器录音格式 → 百炼要的 16k/mono/s16le wav。 */
async function decodeToWav(inputPath, outputPath) {
  const result = await runCommand(
    ASR_FFMPEG,
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vn',
      '-t',
      String(ASR_MAX_SECONDS + 1),
      '-ar',
      '16000',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      '-f',
      'wav',
      outputPath,
    ],
    { timeout: 20_000 },
  )
  if (!result.ok) {
    throw asrErr('photo-studio-hub/asr-decode', `音频转码失败：${extractCommandError(result).slice(0, 300)}`)
  }
}

const ASR_EXT = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

/* provider 字段按模型家族标注（默认 FunAudio-ASR → bailian-funasr，与前端契约一致）。 */
function asrProvider(model) {
  const name = String(model || '')
  if (name.startsWith('qwen')) return 'bailian-qwen-asr'
  if (name.includes('paraformer')) return 'bailian-paraformer'
  return 'bailian-funasr'
}

/**
 * endpoint:'asr' 的完整链路：base64 → 临时文件 → ffprobe / ffmpeg 转码 → transcribe() → 清理。
 * 返回 { ok, value } 或 { ok:false, error }（路由直接 json() 出去；不抛异常、不影响其他端点）。
 */
export async function asrFromPayload(payload) {
  const started = Date.now()
  let inputPath = null
  let wavPath = null
  try {
    const raw = String(payload?.audioBase64 || '')
    if (!raw) return asrFail('photo-studio-hub/asr-no-audio', 'payload.audioBase64 为空')
    let base64 = raw
    let mime = String(payload?.mime || '')
    const dataUri = /^data:([^;,]*)?[^,]*;base64,(.*)$/s.exec(raw)
    if (dataUri) {
      mime = mime || dataUri[1] || ''
      base64 = dataUri[2]
    }
    base64 = base64.replace(/\s+/g, '')
    if (base64.length > Math.ceil((ASR_MAX_BYTES * 4) / 3) + 8) {
      return asrFail('photo-studio-hub/asr-too-large', `音频超过 ${ASR_MAX_BYTES / 1024 / 1024}MB`)
    }
    const audio = Buffer.from(base64, 'base64')
    if (!audio.length) return asrFail('photo-studio-hub/asr-no-audio', '音频为空（base64 解码后 0 字节）')
    if (audio.length > ASR_MAX_BYTES) {
      return asrFail(
        'photo-studio-hub/asr-too-large',
        `音频超过 ${ASR_MAX_BYTES / 1024 / 1024}MB（${(audio.length / 1024 / 1024).toFixed(1)}MB）`,
      )
    }
    const mimeBase = mime.split(';')[0].trim().toLowerCase()
    const ext = ASR_EXT[mimeBase] || (mimeBase.includes('webm') ? 'webm' : 'bin')
    const stem = join(tmpdir(), `photo-studio-hub-asr-${randomUUID()}`)
    inputPath = `${stem}.input.${ext}`
    wavPath = `${stem}.wav`
    writeFileSync(inputPath, audio, { mode: 0o600 })

    const durationSec = await probeAudioSeconds(inputPath)
    if (durationSec > ASR_MAX_SECONDS + 0.05) {
      return asrFail('photo-studio-hub/asr-too-long', `音频超过 ${ASR_MAX_SECONDS} 秒（${durationSec.toFixed(1)}s）`)
    }
    await decodeToWav(inputPath, wavPath)
    const budget = Math.max(1000, ASR_TIMEOUT_MS - (Date.now() - started))
    const text = await transcribe(wavPath, { timeoutMs: budget })
    return {
      ok: true,
      value: {
        text,
        provider: asrProvider(ASR_MODEL),
        model: ASR_MODEL,
        ms: Date.now() - started,
        durationSec: Math.round(durationSec * 10) / 10,
      },
    }
  } catch (error) {
    return asrFail(error?.asrCode || 'photo-studio-hub/asr', String(error?.message ?? error))
  } finally {
    for (const file of [inputPath, wavPath]) {
      if (!file) continue
      try {
        rmSync(file, { force: true })
      } catch {
        /* 临时文件清理失败不影响返回 */
      }
    }
  }
}

export const inject = ['connection', 'tools']

export function apply(ctx) {
  let lastSnapshot = null
  let lastReadAt = 0
  let running = null

  /* ---------------- 缓存 / 拉取 ---------------- */

  function readCache() {
    try {
      if (!existsSync(CACHE)) return null
      const snap = JSON.parse(readFileSync(CACHE, 'utf8'))
      lastSnapshot = snap
      lastReadAt = Date.now()
      return snap
    } catch {
      return null
    }
  }

  function cacheAgeMs() {
    try {
      return Date.now() - statSync(CACHE).mtimeMs
    } catch {
      return Number.POSITIVE_INFINITY
    }
  }

  function runCollector() {
    if (running) return running
    running = new Promise((resolve) => {
      execFile(
        PYTHON,
        [COLLECT, '--quiet'],
        { timeout: COLLECT_TIMEOUT_MS, cwd: HERE, maxBuffer: 4 * 1024 * 1024 },
        (error, stdout, stderr) => {
          running = null
          if (error) {
            /* collect.py 在配置缺失时会输出 {ok:false,fatal:true,reason}，优先透传它 */
            let fatal = null
            try {
              fatal = JSON.parse(String(stdout || '').trim().split('\n').filter(Boolean).pop() || '{}')
            } catch {
              fatal = null
            }
            resolve({
              ok: false,
              reason: String((fatal && fatal.reason) || stderr || stdout || error.message || error).slice(0, 400),
            })
            return
          }
          let parsed = null
          try {
            parsed = JSON.parse(String(stdout).trim().split('\n').filter(Boolean).pop() || '{}')
          } catch {
            parsed = null
          }
          resolve({ ok: true, collector: parsed })
        },
      )
    })
    return running
  }

  async function snapshot({ force = false } = {}) {
    const cached = readCache()
    const fresh = cached && cacheAgeMs() < CACHE_TTL_MS
    if (cached && fresh && !force) return cached

    const result = await runCollector()
    const after = readCache()
    if (after) {
      if (!result.ok) {
        after.stale = true
        after.staleReason = result.reason
      }
      return after
    }
    if (cached) {
      cached.stale = true
      cached.staleReason = result.ok ? '缓存读取失败' : result.reason
      return cached
    }
    return {
      ok: false,
      stale: true,
      headline: '还没有数据：飞书拉取失败，本地也没有缓存',
      staleReason: result.reason || 'unknown',
      core: {},
      annual: { year: new Date().getFullYear(), orders: 0, price: 0, net: 0, netTarget: NET_TARGET, teamTarget: TEAM_TARGET, netPct: 0, teamPct: 0, categories: [], daysLeft: 0, daysTotal: 365, dayIndex: 0, timePct: 0, perDayNeed: 0 },
      actions: { collect: [], retouch: [], upcoming: [], gaps: [] },
      trend: [],
      aging: [],
    }
  }


  /* ---------------- 手填状态：待办 + C 端待联系 ---------------- */

  const str = (v, max) => String(v ?? '').slice(0, max)

  function sanitizeState(input) {
    const rows = (value, max) => (Array.isArray(value) ? value : [])
      .slice(0, max)
      .map((item) => ({
        id: str(item && item.id, 64),
        text: str(item && item.text, 200).trim(),
        done: Boolean(item && item.done),
        created: Number(item && item.created) || 0,
      }))
      .filter((item) => item.id && item.text)
    return { todos: rows(input && input.todos, 60), contacts: rows(input && input.contacts, 60) }
  }

  function readState() {
    try {
      if (!existsSync(STATE)) return { todos: [], contacts: [] }
      return sanitizeState(JSON.parse(readFileSync(STATE, 'utf8')))
    } catch {
      return { todos: [], contacts: [] }
    }
  }

  function writeState(input) {
    const next = sanitizeState(input)
    mkdirSync(dirname(STATE), { recursive: true })
    writeFileSync(STATE, JSON.stringify(next, null, 2), 'utf8')
    return next
  }

  /* ---------------- 微信客资本地状态：已联系 / 稍后 / 备注 ---------------- */

  const EMPTY_WECHAT_STATE = { version: 1, updatedAt: '', leads: {}, history: [] }

  function sanitizeWechatState(input) {
    const state = input && typeof input === 'object' ? input : {}
    const rawLeads = state.leads && typeof state.leads === 'object' && !Array.isArray(state.leads) ? state.leads : {}
    const leads = {}
    let count = 0
    for (const [id, value] of Object.entries(rawLeads)) {
      if (count >= 500) break
      if (!/^\d{1,10}$/.test(String(id))) continue
      const src = value && typeof value === 'object' ? value : {}
      const contactedAt = str(src.contactedAt, 40)
      const snoozeUntil = str(src.snoozeUntil, 10)
      const note = str(src.note, 500).trim()
      if (!contactedAt && !snoozeUntil && !note) continue
      leads[id] = {
        contactedAt: /^\d{4}-\d{2}-\d{2}/.test(contactedAt) ? contactedAt : '',
        snoozeUntil: /^\d{4}-\d{2}-\d{2}$/.test(snoozeUntil) ? snoozeUntil : '',
        note,
        updatedAt: /^\d{4}-\d{2}-\d{2}/.test(str(src.updatedAt, 40)) ? str(src.updatedAt, 40) : '',
      }
      count += 1
    }
    const rawHistory = Array.isArray(state.history) ? state.history : []
    const history = rawHistory
      .slice(-120)
      .map((item) => ({
        leadId: str(item && item.leadId, 12),
        action: str(item && item.action, 40),
        at: str(item && item.at, 40),
        detail: str(item && item.detail, 200),
      }))
      .filter((item) => item.leadId && item.action)
    return { version: 1, updatedAt: new Date().toISOString(), leads, history }
  }

  function readWechatState() {
    if (!existsSync(WECHAT_STATE)) {
      return { state: EMPTY_WECHAT_STATE, corrupt: false, exists: false }
    }
    try {
      const parsed = JSON.parse(readFileSync(WECHAT_STATE, 'utf8'))
      return { state: sanitizeWechatState(parsed), corrupt: false, exists: true }
    } catch (error) {
      // 损坏时先备份原文件，避免下一次保存把它覆盖掉
      let backup = ''
      try {
        // 用文件 mtime 命名：同一份损坏文件重复读取不会堆一摞备份
        const stamp = Math.round(statSync(WECHAT_STATE).mtimeMs).toString(36)
        backup = WECHAT_STATE + '.corrupt-' + stamp
        if (!existsSync(backup)) copyFileSync(WECHAT_STATE, backup)
      } catch {
        backup = ''
      }
      return {
        state: EMPTY_WECHAT_STATE,
        corrupt: true,
        exists: true,
        reason: String(error?.message || error).slice(0, 300),
        backup,
      }
    }
  }

  function writeWechatState(input) {
    const next = sanitizeWechatState(input)
    mkdirSync(dirname(WECHAT_STATE), { recursive: true })
    const tmp = WECHAT_STATE + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, WECHAT_STATE)
    return { ...next, corrupt: false, exists: true }
  }


  /* ---------------- 写回飞书（白名单 + 读回 + 审计） ---------------- */

  const WRITE_ALLOW = {
    orders: {
      fields: {
        '付款状态': 'select',
        '付款备注': 'text',
        '费用状态1️⃣': 'text',
        '流程': 'select',
        '订单状态': 'select',
        '📸主拍': 'select',
        '拍摄人员': 'multi',
      },
    },
    retouch: {
      fields: {
        '💯修图进度': 'select',
        '备注': 'text',
        '⏰最终完成时间': 'text',
        '📅约定交付日': 'datetime',
        '催片次数': 'text',
      },
    },
    // S-01 联系结果反馈：客资表只放开这两个新字段，其余一律不可写
    customers: {
      fields: {
        last_outcome: 'select',
        last_outcome_at: 'datetime',
      },
    },
    // AI 副驾待办四态（2026-12-13）：只允许改状态相关字段，不碰来源/标题以外的东西
    todos: {
      fields: {
        status: 'select',
        done_at: 'datetime',
        snooze_until: 'datetime',
        note: 'text',
      },
    },
  }

  const norm = normFeishuValue

  function runFeishu(args, timeout = 30_000) {
    return new Promise((resolve) => {
      if (!FEISHU) {
        resolve({ ok: false, reason: '找不到 feishu CLI：请设置环境变量 PSH_FEISHU_CLI 指向可执行文件' })
        return
      }
      execFile(FEISHU, args, { timeout, maxBuffer: 8 * 1024 * 1024, cwd: HERE }, (error, stdout, stderr) => {
        if (error) {
          resolve({ ok: false, reason: String(stderr || stdout || error.message || error).slice(0, 500) })
          return
        }
        try { resolve({ ok: true, data: JSON.parse(String(stdout || '{}')) }) }
        catch { resolve({ ok: false, reason: '飞书返回不是 JSON：' + String(stdout).slice(0, 300) }) }
      })
    })
  }

  async function readFeishuRecord(table, recordId, fields) {
    if (!BASE_TOKEN) return { ok: false, reason: '缺少环境变量 PSH_BASE_TOKEN' }
    if (!table) return { ok: false, reason: '缺少表 ID 环境变量（PSH_TABLE_*）' }
    const args = ['base', '+record-get', '--base-token', BASE_TOKEN, '--table-id', table, '--record-id', recordId, '--format', 'json']
    for (const f of fields) args.push('--field-id', f)
    const res = await runFeishu(args)
    if (!res.ok) return { ok: false, reason: res.reason }
    const data = res.data?.data || {}
    const names = data.fields || []
    const row = (data.data || [])[0] || []
    const values = {}
    names.forEach((name, i) => { values[name] = norm(row[i]) })
    return { ok: true, values, rev: data.rev, raw: data }
  }

  function auditLine(entry) {
    try {
      mkdirSync(dirname(AUDIT), { recursive: true })
      appendFileSync(AUDIT, JSON.stringify(entry) + '\n', 'utf8')
    } catch { /* 审计失败不阻断主流程，但会在返回值里标 */ }
  }

  async function writeFeishu(payload) {
    const started = Date.now()
    const tableKey = String(payload?.table || '')
    const spec = WRITE_ALLOW[tableKey]
    if (!spec) return { ok: false, error: { code: 'photo-studio-hub/bad-table', message: '不允许写这张表' } }
    const tableId = TABLE[tableKey] || ''
    if (!BASE_TOKEN) return configError('缺少环境变量 PSH_BASE_TOKEN（飞书 Base token）。' + CONFIG_HINT)
    if (!tableId) return configError(`缺少环境变量 ${TABLE_ENV[tableKey]}（${tableKey} 表 ID）。` + CONFIG_HINT)
    const recordId = String(payload?.recordId || '')
    if (!/^rec[A-Za-z0-9]+$/.test(recordId)) return { ok: false, error: { code: 'photo-studio-hub/bad-record', message: 'recordId 不合法' } }
    const fields = payload?.fields && typeof payload.fields === 'object' ? payload.fields : {}
    const expect = payload?.expect && typeof payload.expect === 'object' ? payload.expect : {}
    const keys = Object.keys(fields)
    if (!keys.length) return { ok: false, error: { code: 'photo-studio-hub/empty', message: '没有要写的字段' } }
    for (const k of keys) {
      if (!spec.fields[k]) return { ok: false, error: { code: 'photo-studio-hub/field', message: '字段不在白名单：' + k } }
      const v = fields[k]
      // datetime 允许 13 位毫秒数（写 done_at）与 null / 空串（复原/清空）；其余一律字符串或数组
      const isMs = spec.fields[k] === 'datetime' && typeof v === 'number' && Number.isFinite(v)
      const isBlank = v === null || (typeof v === 'string' && v.trim() === '')
      const isClear = spec.fields[k] === 'datetime' && isBlank
      if (typeof v !== 'string' && !Array.isArray(v) && !isMs && !isClear) {
        return { ok: false, error: { code: 'photo-studio-hub/type', message: '字段值类型不对：' + k } }
      }
      if (typeof v === 'string' && v.length > 800) return { ok: false, error: { code: 'photo-studio-hub/long', message: '字段太长：' + k } }
      // 主动清空（null / 空串）是合法写回，不再当非法日期拒绝（issue #1-06）
      if (DATE_ONLY_FIELDS.has(k) && !isClear) {
        // ISO / 毫秒数也先折算成北京时间日历日，再校验日期本身是否合法
        const check = validDueDate(cstDayKey(v))
        if (!check.ok) {
          auditLine({ ts: new Date().toISOString(), table: tableKey, recordId, fields: { [k]: v }, result: 'rejected-bad-date', reason: check.message })
          return { ok: false, error: { code: 'photo-studio-hub/bad-date', message: check.message } }
        }
      }
    }
    if (!FEISHU) return configError('找不到 feishu CLI：请设置环境变量 PSH_FEISHU_CLI 指向可执行文件')

    const auth = await runFeishu(['auth', 'status'])
    if (!auth.ok) return { ok: false, error: { code: 'photo-studio-hub/auth', message: '飞书鉴权失败：' + auth.reason } }
    const user = auth.data?.identities?.user
    if (!user || user.status !== 'ready') return { ok: false, error: { code: 'photo-studio-hub/auth', message: '飞书 user 身份不可用' } }
    if (user.expiresAt && new Date(user.expiresAt).getTime() <= Date.now()) {
      return { ok: false, error: { code: 'photo-studio-hub/token', message: '飞书 token 已过期，请重新登录' } }
    }

    const before = await readFeishuRecord(tableId, recordId, keys)
    if (!before.ok) return { ok: false, error: { code: 'photo-studio-hub/read', message: '写前读值失败：' + before.reason } }
    /* 读回比较：datetime 一律折成毫秒再比——写进去的是 13 位毫秒，读回来是 ISO（+08:00），
       直接字符串比会「写成功却报 mismatch」。只表示「某一天」的字段先按北京时间折算日历日
       （YYYY-MM-DD 与 2026-12-10T00:00:00+08:00 视为同一天），再比较（issue #1-05）。 */
    const normField = (k, v) => normWriteField(spec.fields[k], k, v)
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(expect, k) && normField(k, before.values[k]) !== normField(k, expect[k])) {
        return {
          ok: false,
          error: { code: 'photo-studio-hub/conflict', message: '这条刚被改过，请刷新再写：' + k, before: before.values[k], expect: expect[k] },
        }
      }
    }

    const body = {}
    for (const k of keys) {
      const type = spec.fields[k]
      const v = fields[k]
      if (v === null || (DATE_ONLY_FIELDS.has(k) && typeof v === 'string' && v.trim() === '')) {
        body[k] = null
        continue
      }
      body[k] = type === 'select'
        ? [String(v)]
        : (DATE_ONLY_FIELDS.has(k) ? cstDayKey(v) + ' 00:00' : v)
    }
    if (payload?.dryRun) {
      return { ok: true, value: { dryRun: true, before: before.values, body, ms: Date.now() - started } }
    }
    const write = await runFeishu(['base', '+record-upsert', '--base-token', BASE_TOKEN, '--table-id', tableId, '--record-id', recordId, '--json', JSON.stringify(body)])
    if (!write.ok) {
      auditLine({ ts: new Date().toISOString(), table: tableKey, recordId, fields: body, result: 'write-failed', reason: write.reason })
      return { ok: false, error: { code: 'photo-studio-hub/write', message: '写回失败：' + write.reason } }
    }

    // 飞书 Base 写后读有秒级延迟（2026-11-27 实测：写完立刻读仍是旧值，~5s 后才一致）。
    // 读回最多重试 3 次（间隔 1.5s），避免「已经写成功却报失败」导致用户重复写。
    let after = null
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, 1500))
      const got = await readFeishuRecord(tableId, recordId, keys)
      if (!got.ok) {
        if (attempt === 2) {
          auditLine({ ts: new Date().toISOString(), table: tableKey, recordId, fields: body, result: 'readback-failed', reason: got.reason })
          return { ok: false, error: { code: 'photo-studio-hub/readback', message: '写后读回失败：' + got.reason, wrote: true } }
        }
        continue
      }
      after = got
      if (keys.every((k) => normField(k, after.values[k]) === normField(k, fields[k]))) break
    }
    const mismatch = after ? keys.filter((k) => normField(k, after.values[k]) !== normField(k, fields[k])) : keys
    if (mismatch.length) {
      auditLine({ ts: new Date().toISOString(), table: tableKey, recordId, fields: body, before: before.values, after: after?.values, result: 'mismatch', wrote: true })
      return {
        ok: false,
        error: {
          code: 'photo-studio-hub/mismatch',
          message: '已写入，但读回仍不一致（飞书读延迟或字段被规整）：' + mismatch.join(','),
          wrote: true,
          before: before.values,
          after: after?.values,
        },
      }
    }
    const auditId = Date.now().toString(36)
    auditLine({ ts: new Date().toISOString(), auditId, table: tableKey, recordId, fields: body, before: before.values, after: after.values, result: 'ok', ms: Date.now() - started })
    return { ok: true, value: { ok: true, before: before.values, after: after.values, ms: Date.now() - started, auditId } }
  }

  /* AI 副驾待办四态：一条一次写回（status + done_at / snooze_until + 可选备注）。
     备注只追加不覆盖；写失败原样抛错（前端显示失败，本地不假装成功）。 */
  async function writeTodoState(payload) {
    const recordId = String(payload?.recordId || '')
    const status = String(payload?.status || '')
    const rawNote = String(payload?.note || '').replace(/\s+/g, ' ').trim().slice(0, 160)
    let prevNote = ''
    if (rawNote) {
      if (!/^rec[A-Za-z0-9]+$/.test(recordId)) {
        return { ok: false, error: { code: 'photo-studio-hub/bad-record', message: 'recordId 不合法' } }
      }
      if (!BASE_TOKEN || !TABLE.todos) {
        return configError(
          (!BASE_TOKEN ? '缺少环境变量 PSH_BASE_TOKEN。' : '缺少环境变量 PSH_TABLE_TODOS。') + CONFIG_HINT)
      }
      const before = await readFeishuRecord(TABLE.todos, recordId, ['note'])
      if (!before.ok) {
        return { ok: false, error: { code: 'photo-studio-hub/read', message: '写前读备注失败：' + before.reason } }
      }
      prevNote = String(before.values.note || '')
    }
    const built = buildTodoState({ recordId, status, days: payload?.days, note: rawNote, prevNote })
    if (!built.ok) {
      auditLine({
        ts: new Date().toISOString(), table: 'todos', recordId: recordId || '',
        fields: { status }, result: 'rejected', reason: built.error.code,
      })
      return built
    }
    const res = await writeFeishu({ table: 'todos', recordId, fields: built.fields, expect: built.expect })
    if (!res.ok) return res
    const after = (res.value && res.value.after) || {}
    return {
      ok: true,
      value: {
        recordId,
        status: Array.isArray(after.status) ? String(after.status[0] || '') : String(after.status || status),
        snoozeUntil: String(after.snooze_until || '').slice(0, 10),
        doneAt: String(after.done_at || ''),
        note: String(after.note || ''),
        ms: res.value.ms,
        auditId: res.value.auditId,
      },
    }
  }

  function readAudit(limit = 20) {
    try {
      if (!existsSync(AUDIT)) return { items: [] }
      const lines = readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean).slice(-limit).reverse()
      return { items: lines.map((l) => { try { return JSON.parse(l) } catch { return { raw: l } } }) }
    } catch (error) {
      return { items: [], error: String(error?.message || error) }
    }
  }

  /* ---------------- 热补丁覆盖层（P1-1） ---------------- */

  function readOverrides(scope = '') {
    const cssPath = join(OVERRIDES_DIR, 'overrides.css')
    const jsonPath = join(OVERRIDES_DIR, 'overrides.json')
    const value = {
      dir: OVERRIDES_DIR,
      paths: { css: cssPath, json: jsonPath },
      scope,
      css: '',
      json: {},
      exists: false,
      mtime: 0,
    }
    try {
      if (existsSync(cssPath)) {
        value.css = readFileSync(cssPath, 'utf8')
        value.mtime = Math.max(value.mtime, statSync(cssPath).mtimeMs)
        value.exists = true
      }
      if (existsSync(jsonPath)) {
        value.exists = true
        value.mtime = Math.max(value.mtime, statSync(jsonPath).mtimeMs)
        let parsed = {}
        try {
          parsed = JSON.parse(readFileSync(jsonPath, 'utf8')) || {}
        } catch (error) {
          value.error = `overrides.json 不是合法 JSON：${error?.message || error}`
          return value
        }
        const scopes = parsed.scopes && typeof parsed.scopes === 'object' ? parsed.scopes : null
        const extra = scopes && scope && scopes[scope] && typeof scopes[scope] === 'object' ? scopes[scope] : {}
        value.json = {
          ...parsed,
          ...extra,
          vars: { ...(parsed.vars || {}), ...(extra.vars || {}) },
          text: { ...(parsed.text || {}), ...(extra.text || {}) },
          hide: [...(parsed.hide || []), ...(extra.hide || [])],
          show: [...(parsed.show || []), ...(extra.show || [])],
          css: [parsed.css, extra.css].filter(Boolean).join('\n'),
        }
        delete value.json.scopes
      }
    } catch (error) {
      value.error = String(error?.message || error)
    }
    return value
  }

  /* ---------------- HTTP 路由 ---------------- */

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = await request.json()
          } catch {
            body = {}
          }
          const endpoint = String(body?.endpoint ?? 'snapshot')
          try {
            if (endpoint === 'overrides') {
              return json({ ok: true, value: readOverrides(String(body?.payload?.scope || '')) })
            }
            if (endpoint === 'state') {
              return json({ ok: true, value: readState() })
            }
            if (endpoint === 'wechat-state') {
              const { state, ...meta } = readWechatState()
              return json({ ok: true, value: { ...state, ...meta } })
            }
            if (endpoint === 'save-wechat-state') {
              const payload = body?.payload
              if (!payload || typeof payload !== 'object' || !payload.leads || typeof payload.leads !== 'object') {
                return json({
                  ok: false,
                  error: { code: 'photo-studio-hub/bad-wechat-state', message: 'payload 需要 leads 对象' },
                })
              }
              return json({ ok: true, value: writeWechatState(payload) })
            }
            if (endpoint === 'save-todo-state') {
              // 2026-12-13：AI 待办四态（已做 / 稍后 / 忽略 / 复原），写飞书待办表白名单字段。
              return json(await writeTodoState(body?.payload))
            }
            if (endpoint === 'save-state') {
              const payload = body?.payload
              if (!payload || (!Array.isArray(payload.todos) && !Array.isArray(payload.contacts))) {
                return json({
                  ok: false,
                  error: { code: 'photo-studio-hub/bad-state', message: 'payload 需要 todos 或 contacts 数组' },
                })
              }
              return json({ ok: true, value: writeState(payload) })
            }
            if (endpoint === 'write') {
              const result = await writeFeishu(body?.payload)
              return json(result)
            }
            if (endpoint === 'contact-log') {
              // S-01：归档时记一条「这次联系的结果」，落本地 NDJSON（weekly_sync 再进 SQLite）。
              // 不代发微信、不写第三方；飞书字段由 UI 另走 write 端点。
              const pl = body?.payload || {}
              const outcome = String(pl.outcome || '').slice(0, 20)
              const allow = ['未回', '询价', '定金', '成交', '未记录']
              if (!allow.includes(outcome)) {
                return json({ ok: false, error: { code: 'photo-studio-hub/bad-outcome', message: '结果不在允许值内' } })
              }
              const at = String(pl.at || new Date().toISOString()).slice(0, 19).replace('T', ' ')
              const row = {
                partnerId: String(pl.partnerId || ''),
                leadRecordId: String(pl.leadRecordId || ''),
                feishuRecordId: String(pl.feishuRecordId || ''),
                name: String(pl.name || '').slice(0, 60),
                outcome,
                at,
                rank: Number.isFinite(Number(pl.rank)) ? Number(pl.rank) : 0,
                score: Number.isFinite(Number(pl.score)) ? Number(pl.score) : 0,
                source: 'ui-mac',
                ts: new Date().toISOString(),
              }
              try {
                mkdirSync(dirname(CONTACT_LOG), { recursive: true })
                appendFileSync(CONTACT_LOG, JSON.stringify(row) + '\n', 'utf8')
              } catch (error) {
                return json({ ok: false, error: { code: 'photo-studio-hub/contact-log', message: String(error?.message ?? error) } })
              }
              return json({ ok: true, value: row })
            }
            if (endpoint === 'asr') {
              // AI 副驾语音输入：base64 音频 → 百炼转写；失败只影响本请求，不拖慢其他端点。
              return json(await asrFromPayload(body?.payload))
            }
            if (endpoint === 'audit') {
              return json({ ok: true, value: readAudit(Number(body?.payload?.limit) || 20) })
            }
            if (endpoint === 'refresh') {
              const snap = await snapshot({ force: true })
              return json({ ok: true, value: snap })
            }
            const snap = await snapshot()
            return json({ ok: true, value: snap })
          } catch (error) {
            return json({
              ok: false,
              error: { code: 'photo-studio-hub/failed', message: String(error?.message ?? error) },
            })
          }
        },
      }),
    'photo-studio-hub: api route',
  )

  /* ---------------- 给 agent 的工具（和面板共用同一份数） ---------------- */

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'studio_snapshot',
        description:
          '读取摄影工作室经营快照（飞书 Base）：未来 60 天档期缺口、未来 8 周排期、' +
          '沉默渠道（>90 天没出单）、内容带单占比、今年/本月营收、未结清与账龄、该催的款、修图超期；' +
          '另含飞书客资表的「按月联系人数（按年对比）」与「Top 20 该联系的客人」。' +
          '用于回答"这个月怎么样""该催谁的钱""为什么没单""该找谁"这类问题。数据来源为飞书实时拉取 + 本地缓存兜底。' +
          '微信客资页的本地状态（已联系 / 稍后 / 备注）存 ~/.cache/photo-studio-hub/wechat-state.json。',
        parameters: {
          type: 'object',
          properties: {
            refresh: {
              type: 'boolean',
              description: 'true = 强制重新从飞书拉取（约 7 秒）；默认读 30 分钟内缓存。',
            },
          },
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: {
              headline: { type: 'string' },
              stale: { type: 'boolean' },
              snapshot: { type: 'object' },
            },
          },
          render: (_args, value) => [{ type: 'text', text: String(value?.headline ?? '') }],
        },
        execute: async (args) => {
          const snap = await snapshot({ force: Boolean(args?.refresh) })
          return {
            headline: snap.headline ?? '',
            stale: Boolean(snap.stale),
            snapshot: snap,
          }
        },
      }),
    'photo-studio-hub: studio_snapshot tool',
  )
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
