#!/usr/bin/env node
/**
 * ForYouth Studio Hub · 独立网页模式（standalone）
 *
 * 不打开 DSH，也能把 console.html / deck.html / wechat.html 真跑起来：
 *   - GET  /*                       静态托管仓库根下的页面 / 样式 / 脚本 / 资源（防目录穿越）
 *   - POST /api/photo-studio-hub    {endpoint, payload} → {ok, value}（与 DSH 插件同一套协议）
 *
 * 启动：
 *   node standalone/server.mjs [--port 8787] [--snap PATH] [--dir 仓库根]
 *   npm run standalone
 *
 * 端点：
 *   已实现：snapshot / refresh / state / save-state / wechat-state / save-wechat-state
 *           / overrides / audit / contact-log（本地记录）
 *   未启用：write / save-todo-state / asr（需要 DSH 插件模式；返回明确错误，不静默成功）
 *
 * 只用 Node 标准库（与仓库一致，不引入依赖）。
 */
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = resolve(HERE, '..')
const ROUTE = '/api/photo-studio-hub'
const COLLECT_TIMEOUT_MS = 180_000
const BODY_LIMIT_BYTES = 10 * 1024 * 1024
const UNSUPPORTED_MESSAGE = '独立网页模式未启用该功能（DSH 插件模式可用）'
const UNSUPPORTED_CODES = {
  write: 'photo-studio-hub/standalone-no-write',
  'save-todo-state': 'photo-studio-hub/standalone-no-todo-state',
  asr: 'photo-studio-hub/standalone-no-asr',
}

const USAGE = `ForYouth Studio Hub · 独立网页模式

用法：
  node standalone/server.mjs [选项]
  npm run standalone

选项：
  --port <端口>   监听端口，默认 8787（只绑定 127.0.0.1）
  --snap <路径>   快照文件，默认 $PSH_CACHE_DIR/snapshot.json
                  （PSH_CACHE_DIR 默认 ~/.cache/photo-studio-hub）
  --dir <目录>    静态托管根 + collect.py 所在目录，默认仓库根
  -h, --help      显示本帮助

环境变量：PSH_CACHE_DIR / PSH_PYTHON / PSH_OVERRIDES_DIR 等，见 README「环境变量」。
`

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}

const envStr = (name, fallback = '') => {
  const value = process.env[name]
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

const expandHome = (p) => {
  const s = String(p ?? '')
  return s === '~' ? homedir() : s.startsWith('~/') ? join(homedir(), s.slice(2)) : s
}

function arg(name, fallback) {
  const eq = argv.find((item) => item.startsWith(name + '='))
  if (eq) return eq.slice(name.length + 1)
  const i = argv.indexOf(name)
  if (i < 0) return fallback
  const value = argv[i + 1]
  if (value === undefined || value.startsWith('--')) {
    console.error(`✗ ${name} 缺少参数值`)
    process.exit(2)
  }
  return value
}

const CACHE_DIR = resolve(expandHome(envStr('PSH_CACHE_DIR') || join(homedir(), '.cache', 'photo-studio-hub')))
const ROOT = resolve(process.cwd(), expandHome(arg('--dir', DEFAULT_ROOT)))
const SNAP = resolve(process.cwd(), expandHome(arg('--snap', join(CACHE_DIR, 'snapshot.json'))))
const PYTHON = envStr('PSH_PYTHON', 'python3')
const COLLECT = join(ROOT, 'collect.py')
const STATE = join(CACHE_DIR, 'panel-state.json')
const WECHAT_STATE = join(CACHE_DIR, 'wechat-state.json')
const CONTACT_LOG = join(CACHE_DIR, 'contact-log.ndjson')
const OVERRIDES_DIR = resolve(expandHome(process.env.PSH_OVERRIDES_DIR || join(homedir(), '.config', 'photo-studio-hub')))

const portRaw = arg('--port', '8787')
const PORT = Number(portRaw)
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`✗ --port 不合法：${portRaw}（需要 1–65535 的整数）`)
  process.exit(2)
}
if (!existsSync(ROOT) || !statSync(ROOT).isDirectory()) {
  console.error(`✗ --dir 不是目录：${ROOT}`)
  process.exit(2)
}
const ROOT_REAL = realpathSync(ROOT)

/* ---------------------------------------------------------------- 通用响应 */

const send = (res, status, body, type, extraHeaders = {}) => {
  res.writeHead(status, {
    'content-type': type || 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  })
  res.end(body)
}

const sendJson = (res, status, body) => send(res, status, JSON.stringify(body), 'application/json; charset=utf-8')
const sendText = (res, status, text, extraHeaders = {}) =>
  send(res, status, text, 'text/plain; charset=utf-8', extraHeaders)

const ok = (value) => ({ ok: true, value })
const fail = (code, message) => ({ ok: false, error: { code, message } })
const unsupported = (endpoint) => fail(UNSUPPORTED_CODES[endpoint] || 'photo-studio-hub/standalone-unsupported', UNSUPPORTED_MESSAGE)

/* ---------------------------------------------------------------- 快照 */

function readSnapshot() {
  if (!existsSync(SNAP)) {
    return fail('photo-studio-hub/no-snapshot', '快照不存在，请先运行 python3 collect.py')
  }
  try {
    const value = JSON.parse(readFileSync(SNAP, 'utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return fail('photo-studio-hub/bad-snapshot', '快照文件不是 JSON 对象，请重新运行 python3 collect.py')
    }
    return ok(value)
  } catch (error) {
    return fail(
      'photo-studio-hub/bad-snapshot',
      `快照读取失败：${String(error?.message ?? error).slice(0, 300)}；请重新运行 python3 collect.py`,
    )
  }
}

/* 同一时间只跑一次 collect.py：并发 refresh 复用同一个 Promise。 */
let refreshing = null

function runCollect() {
  return new Promise((resolvePromise) => {
    if (!existsSync(COLLECT)) {
      resolvePromise(fail('photo-studio-hub/refresh-failed', `找不到 collect.py：${COLLECT}（确认 --dir 指向仓库根）`))
      return
    }
    execFile(
      PYTHON,
      [COLLECT, '--out', SNAP],
      { cwd: ROOT, env: process.env, timeout: COLLECT_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const outText = String(stdout || '')
        const errText = String(stderr || '')
        let summary = null
        try {
          summary = JSON.parse(outText.trim().split('\n').filter(Boolean).pop() || '{}')
        } catch {
          summary = null
        }
        if (error) {
          const timedOut = Boolean(error.killed || error.signal === 'SIGTERM')
          const reason = String(
            (summary && (summary.reason || summary.message)) ||
              errText.trim().split('\n').slice(-3).join(' ').trim() ||
              error.message ||
              error,
          ).slice(0, 500)
          console.error(`[refresh] 失败：${reason}`)
          resolvePromise(fail(
            'photo-studio-hub/refresh-failed',
            `${timedOut ? `collect.py 超时（${Math.round(COLLECT_TIMEOUT_MS / 1000)} 秒）` : 'collect.py 失败'}：${reason}`,
          ))
          return
        }
        if (summary && summary.ok === false) {
          const reason = String(summary.reason || summary.message || '未知原因').slice(0, 500)
          console.error(`[refresh] 失败：${reason}`)
          resolvePromise(fail('photo-studio-hub/refresh-failed', `collect.py 失败：${reason}`))
          return
        }
        const snap = readSnapshot()
        if (!snap.ok) {
          console.error(`[refresh] collect.py 退出 0，但快照不可读：${snap.error.message}`)
          resolvePromise(fail('photo-studio-hub/refresh-failed', `collect.py 退出 0，但快照不可读：${snap.error.message}`))
          return
        }
        console.log(`[refresh] 完成：${SNAP}${summary && summary.orders != null ? ` · orders=${summary.orders}` : ''}`)
        resolvePromise(ok(snap.value))
      },
    )
  })
}

function refreshSnapshot() {
  if (refreshing) return refreshing
  refreshing = runCollect().finally(() => { refreshing = null })
  return refreshing
}

/* ---------------------------------------------------------------- 本地状态（与 index.js 同结构） */

const str = (value, max) => String(value ?? '').slice(0, max)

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
  const tmp = STATE + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
  renameSync(tmp, STATE)
  return next
}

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

/* ---------------------------------------------------------------- 联系结果本地记录（与 index.js 同结构） */

function contactLog(payload) {
  const pl = payload && typeof payload === 'object' ? payload : {}
  const outcome = String(pl.outcome || '').slice(0, 20)
  const allow = ['未回', '询价', '定金', '成交', '未记录']
  if (!allow.includes(outcome)) return fail('photo-studio-hub/bad-outcome', '结果不在允许值内')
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
    return fail('photo-studio-hub/contact-log', String(error?.message ?? error))
  }
  return ok(row)
}

/* ---------------------------------------------------------------- 热补丁覆盖层（只读，同 index.js 约定） */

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

/* ---------------------------------------------------------------- API 分发 */

async function apiCall(endpoint, payload) {
  switch (endpoint) {
    case 'snapshot':
      return readSnapshot()
    case 'refresh':
      return refreshSnapshot()
    case 'state':
      return ok(readState())
    case 'save-state': {
      const pl = payload
      if (!pl || typeof pl !== 'object' || (!Array.isArray(pl.todos) && !Array.isArray(pl.contacts))) {
        return fail('photo-studio-hub/bad-state', 'payload 需要 todos 或 contacts 数组')
      }
      return ok(writeState(pl))
    }
    case 'wechat-state': {
      const { state, ...meta } = readWechatState()
      return ok({ ...state, ...meta })
    }
    case 'save-wechat-state': {
      const pl = payload
      if (!pl || typeof pl !== 'object' || !pl.leads || typeof pl.leads !== 'object' || Array.isArray(pl.leads)) {
        return fail('photo-studio-hub/bad-wechat-state', 'payload 需要 leads 对象')
      }
      return ok(writeWechatState(pl))
    }
    case 'overrides':
      return ok(readOverrides(String(payload?.scope || '')))
    case 'audit':
      return ok([])
    case 'contact-log':
      return contactLog(payload)
    case 'write':
    case 'save-todo-state':
    case 'asr':
      return unsupported(endpoint)
    default:
      return fail('photo-studio-hub/standalone-unsupported', UNSUPPORTED_MESSAGE)
  }
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false
    req.on('data', (chunk) => {
      if (tooLarge) return
      size += chunk.length
      if (size > BODY_LIMIT_BYTES) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) reject(Object.assign(new Error('请求体过大'), { code: 'photo-studio-hub/body-too-large' }))
      else resolvePromise(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', reject)
  })
}

async function handleApiRequest(req, res) {
  let raw = ''
  try {
    raw = await readBody(req)
  } catch (error) {
    return sendJson(res, 413, fail('photo-studio-hub/body-too-large', '请求体过大（上限 10MB）'))
  }
  let body = {}
  try {
    body = JSON.parse(raw || '{}')
  } catch {
    body = {}
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {}
  const endpoint = String(body?.endpoint ?? 'snapshot')
  let result
  try {
    result = await apiCall(endpoint, body?.payload)
  } catch (error) {
    result = fail('photo-studio-hub/failed', String(error?.message ?? error))
  }
  return sendJson(res, 200, result)
}

/* ---------------------------------------------------------------- 静态托管 */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.csv': 'text/csv; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function serveStatic(req, res, pathname) {
  /* 先挡原始 URL 里的 .. / %2e%2e：URL 解析会把它们钳回根目录，但这类请求本身就不该放行。 */
  const rawPath = String(req.url || '/').split('?')[0]
  if (/(^|[\\/])\.\.([\\/]|$)/.test(rawPath) || /%2e%2e/i.test(rawPath)) {
    return sendText(res, 403, 'forbidden')
  }
  let decoded = ''
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return sendText(res, 400, 'bad request')
  }
  if (decoded.includes('\0')) return sendText(res, 400, 'bad request')
  const rel = decoded.replace(/^\/+/, '') || 'console.html'
  const parts = rel.split('/')
  if (parts.some((p) => p === '..' || p === '.git' || p.startsWith('.'))) {
    return sendText(res, 403, 'forbidden')
  }
  const target = resolve(ROOT, rel)
  const rootPrefix = ROOT.endsWith(sep) ? ROOT : ROOT + sep
  if (target !== ROOT && !target.startsWith(rootPrefix)) return sendText(res, 403, 'forbidden')
  let real = ''
  try {
    if (!existsSync(target)) return sendText(res, 404, 'not found')
    real = realpathSync(target)
  } catch {
    return sendText(res, 404, 'not found')
  }
  const realRootPrefix = ROOT_REAL.endsWith(sep) ? ROOT_REAL : ROOT_REAL + sep
  if (real !== ROOT_REAL && !real.startsWith(realRootPrefix)) return sendText(res, 403, 'forbidden')
  let info = null
  try {
    info = statSync(real)
  } catch {
    return sendText(res, 404, 'not found')
  }
  if (!info.isFile()) return sendText(res, 404, 'not found')
  let data = null
  try {
    data = readFileSync(real)
  } catch {
    return sendText(res, 500, 'read failed')
  }
  const headers = {
    'content-type': MIME[extname(real).toLowerCase()] || 'application/octet-stream',
    'content-length': data.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : data)
}

/* ---------------------------------------------------------------- HTTP 入口 */

const server = createServer((req, res) => {
  const method = req.method || 'GET'
  let url = null
  try {
    url = new URL(req.url || '/', 'http://127.0.0.1')
  } catch {
    return sendText(res, 400, 'bad request')
  }
  if (url.pathname === ROUTE) {
    if (method !== 'POST') {
      return sendJson(res, 405, fail('photo-studio-hub/method', '该接口只支持 POST'))
    }
    return handleApiRequest(req, res)
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return sendText(res, 405, 'method not allowed', { allow: 'GET, HEAD' })
  }
  return serveStatic(req, res, url.pathname)
})

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`✗ 端口 ${PORT} 已被占用：换一个端口再试，例如 --port ${PORT + 1}`)
  } else {
    console.error(`✗ 启动失败：${error?.message || error}`)
  }
  process.exit(1)
})

server.listen(PORT, '127.0.0.1', () => {
  const snapReady = existsSync(SNAP)
  console.log('ForYouth Studio Hub · 独立网页模式')
  console.log(`  工作台 / 驾驶舱  http://127.0.0.1:${PORT}/console.html`)
  console.log(`  客资页           http://127.0.0.1:${PORT}/wechat.html`)
  console.log(`  快照    ${SNAP}（${snapReady ? '已存在' : '缺失'}）`)
  console.log(`  缓存    ${CACHE_DIR}`)
  console.log(`  仓库根  ${ROOT}`)
  if (!snapReady) {
    console.log(`  提示：快照还没生成，先运行 python3 collect.py --out "${SNAP}"，或在页面点刷新`)
  }
  if (!existsSync(COLLECT)) {
    console.log(`  提示：仓库根下没找到 collect.py，refresh 端点会报错（确认 --dir）`)
  }
})
