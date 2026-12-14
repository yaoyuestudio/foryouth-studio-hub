#!/usr/bin/env node
/**
 * [插件壳 v1.0.0] 自测跑手：起 mock（或复用 --base）→ 打开 console.html?selftest=1
 * → 读 #selftest 的 JSON → 打印 SELFTEST n/m 与失败项 → 可选落盘。
 *
 * 用法：
 *   node tools/selftest.mjs                         # 自起 18811 端口
 *   node tools/selftest.mjs --port 18812            # 指定端口
 *   node tools/selftest.mjs --base http://127.0.0.1:18801   # 复用已有 mock
 *   node tools/selftest.mjs --json /tmp/selftest.json
 *   node tools/selftest.mjs --strict                # 有红项则 exit 1（默认 exit 0，红项交人判）
 *
 * 注意：本项目自测基线并非全绿（存量 5 条红，见内部问题记录）。
 * 门禁请用 ./verify/check.sh；本脚本用于看「红项集合是否变化」。
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, goto, evaluate } from '../verify/lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const argv = process.argv.slice(2)
const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback }
const has = (name) => argv.includes(name)
const port = Number(arg('--port', 18811))
const baseArg = arg('--base', '')
const jsonPath = arg('--json', '')
const strict = has('--strict')

let server = null
let base = baseArg
if (!base) {
  server = spawn(process.execPath, [join(ROOT, 'verify', 'serve-hub.mjs'), '--port', String(port)], { cwd: ROOT, stdio: 'ignore' })
  base = 'http://127.0.0.1:' + port
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/console.html'); if (r.ok) break } catch (e) { /* not up */ }
    await new Promise((r) => setTimeout(r, 100))
  }
}

const browser = await launch({ width: 1440, height: 1000 })
let code = 0
try {
  await goto(browser.cdp, base + '/console.html?selftest=1', { timeout: 30000 })
  let title = ''
  for (let i = 0; i < 300; i++) {
    title = await evaluate(browser.cdp, 'document.title')
    if (/^SELFTEST /.test(title)) break
    await evaluate(browser.cdp, 'new Promise(r=>setTimeout(r,200))')
  }
  const results = await evaluate(browser.cdp, "JSON.parse(document.querySelector('#selftest').textContent)")
  const fails = results.filter((x) => !x.pass).map((x) => x.name)
  console.log(title)
  console.log('FAILS(' + fails.length + '):')
  for (const f of fails) console.log('- ' + f)
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify({ title, results }, null, 2))
  if (strict && fails.length) code = 1
} catch (e) {
  console.error('SELFTEST RUNNER ERROR:', e && e.message ? e.message : e)
  code = 2
} finally {
  browser.close()
  if (server) server.kill('SIGTERM')
}
process.exit(code)
