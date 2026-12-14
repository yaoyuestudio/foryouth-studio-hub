#!/usr/bin/env node
/**
 * 共享 CDP 驱动：起 headless Chrome → 连 DevTools → 执行 JS / 截图 / 关闭。
 * 只负责浏览器，不含任何业务规则；规则在 run.mjs + rules/*.json。
 *
 * 为什么要这个文件：以前每次验收都临时写一份 probe/cdp 脚本（一个会话能写 12 个），
 * 既费 token 又不一致。这里一份就够，两端共用。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CHROME = process.env.PSH_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Conn {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.exceptions = []
    this.consoleErrors = []
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id)
        this.pending.delete(m.id)
        if (m.error) rej(new Error(JSON.stringify(m.error)))
        else res(m.result)
      } else if (m.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(m.params?.exceptionDetails?.text || 'exception')
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
        this.consoleErrors.push((m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '))
      }
    }
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  close() { try { this.ws.close() } catch (e) { /* ignore */ } }
}

/** 起 Chrome 并连上第一个 page target。端口用 0 + DevToolsActivePort，避免抢端口。 */
export async function launch({ width = 1440, height = 1000, scale = 1 } = {}) {
  if (!existsSync(CHROME)) throw new Error('找不到 Chrome：' + CHROME)
  const profile = mkdtempSync(join(tmpdir(), 'psh-cdp-'))
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--mute-audio', '--remote-debugging-port=0', '--disable-features=MacAppCodeSignClone', '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height, '--force-device-scale-factor=' + scale,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  proc.stderr.on('data', (d) => { stderr += d.toString() })

  const portFile = join(profile, 'DevToolsActivePort')
  let port = 0
  for (let i = 0; i < 150; i++) {
    if (existsSync(portFile)) {
      const first = readFileSync(portFile, 'utf8').split('\n')[0].trim()
      port = Number(first)
      if (port) break
    }
    if (proc.exitCode != null) break
    await sleep(100)
  }
  if (!port) {
    try { proc.kill('SIGKILL') } catch (e) { /* ignore */ }
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 }) } catch (e) { /* ignore */ }
    throw new Error('Chrome DevTools 15s 内未就绪' + (stderr ? '：' + stderr.split('\n').slice(-2).join(' ') : ''))
  }
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()
  const target = list.find((t) => t.type === 'page') || list[0]
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  const cdp = new Conn(ws)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  return {
    cdp,
    profile,
    close() {
      cdp.close()
      try { proc.kill('SIGKILL') } catch (e) { /* ignore */ }
      // Chrome 被杀后还会写一会儿 profile，删不掉不算失败
      try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }) } catch (e) { /* ignore */ }
    },
  }
}

export async function setViewport(cdp, width, height, { mobile = false, scale = 1 } = {}) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: scale, mobile,
  })
}

export async function goto(cdp, url, { ready, timeout = 20000 } = {}) {
  await cdp.send('Page.navigate', { url })
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try {
      const r = await cdp.send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true })
      if (r.result && r.result.value === 'complete') {
        if (!ready) return Date.now() - t0
        const ok = await evaluate(cdp, 'Boolean(' + ready + ')')
        if (ok) return Date.now() - t0
      }
    } catch (e) { /* 页面切换中，重试 */ }
    await sleep(100)
  }
  throw new Error('页面就绪超时（' + timeout + 'ms）：' + url + ' ready=' + ready)
}

export async function evaluate(cdp, expression, { awaitPromise = true } = {}) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true })
  if (r.exceptionDetails) {
    throw new Error('页面 JS 执行失败：' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text))
  }
  return r.result ? r.result.value : undefined
}

export async function screenshot(cdp, path) {
  const s = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  writeFileSync(path, Buffer.from(s.data, 'base64'))
  return path
}

const round1 = (n) => Math.round(n * 10) / 10

/**
 * 在页面里量一批 target：选择器 → 数量 / 第一个元素的 rect / 指定 computed style。
 * 一次注入量完所有 target，避免来回通信。
 */
export async function measure(cdp, targets) {
  const spec = JSON.stringify(targets)
  const expr = `(() => {
    const targets = ${spec}
    const out = {}
    for (const t of targets) {
      let root = document
      if (t.frame) {
        const f = document.querySelector(t.frame)
        root = f && f.contentDocument
        if (!root) { out[t.id] = { found: false, count: 0, reason: 'no-frame' }; continue }
      }
      let els = [...root.querySelectorAll(t.selector)]
      if (t.visible) els = els.filter((e) => e.getClientRects().length > 0)
      if (!els.length) { out[t.id] = { found: false, count: 0 }; continue }
      const el = els[0]
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      const style = {}
      for (const p of (t.style || [])) style[p] = cs.getPropertyValue(p.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())).trim()
      out[t.id] = {
        found: true,
        count: els.length,
        rect: { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom },
        style,
      }
    }
    return out
  })()`
  const raw = await evaluate(cdp, expr)
  for (const k of Object.keys(raw || {})) {
    const v = raw[k]
    if (v.rect) for (const p of Object.keys(v.rect)) v.rect[p] = round1(v.rect[p])
  }
  return raw
}
