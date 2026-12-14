#!/usr/bin/env node
/**
 * 数值验收：把「界面应该长什么样」变成可比较的数字，不再靠肉眼看截图。
 *
 * 两种模式：
 *   --update   量当前页面，把结果写成基线（首次建基线 / 有意改版后重置基线）
 *   默认       量当前页面，和基线逐项比；任何一项超差 → exit 1
 *
 * 用法：
 *   node verify/run.mjs --rules verify/rules/hub-console.json --base http://127.0.0.1:18801 --update
 *   node verify/run.mjs --rules verify/rules/hub-console.json --base http://127.0.0.1:18801
 *   node verify/run.mjs ... --shot /tmp/x.png --json /tmp/x.json
 *
 * 规则文件字段见 verify/README.md；基线落在 verify/baselines/<规则名>.json。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, goto, evaluate, measure, screenshot, setViewport } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : fallback
}
const has = (name) => argv.includes(name)

const rulesPath = resolve(arg('--rules', join(HERE, 'rules', 'hub-console.json')))
const base = arg('--base', 'http://127.0.0.1:18801').replace(/\/$/, '')
const doUpdate = has('--update')
const shotPath = arg('--shot', '')
const jsonPath = arg('--json', '')
const timeout = Number(arg('--timeout', 20000))

if (!existsSync(rulesPath)) { console.error('规则文件不存在：' + rulesPath); process.exit(2) }
const rules = JSON.parse(readFileSync(rulesPath, 'utf8'))
const ruleName = rules.name || rulesPath.split('/').pop().replace(/\.json$/, '')
const baselinePath = join(HERE, 'baselines', ruleName + '.json')
const viewport = rules.viewport || [1440, 1000]
const tolerance = rules.tolerance ?? 1
const url = base + (rules.url || '/')
const targets = (rules.targets || []).map((t) => ({ ...t, style: t.style || [] }))

const results = []
const fail = (id, msg, detail) => results.push({ id, pass: false, msg, detail })
const pass = (id, msg) => results.push({ id, pass: true, msg })

let browser
try {
  browser = await launch({ width: viewport[0], height: viewport[1] })
  const { cdp } = browser
  await setViewport(cdp, viewport[0], viewport[1], { mobile: !!rules.mobile })
  const ms = await goto(cdp, url, { ready: rules.ready, timeout })
  if (rules.setup) await evaluate(cdp, rules.setup)
  if (rules.settle) await evaluate(cdp, 'new Promise((r)=>setTimeout(r,' + Number(rules.settle) + '))')
  const now = await measure(cdp, targets)

  if (doUpdate) {
    mkdirSync(join(HERE, 'baselines'), { recursive: true })
    const baseline = {
      name: ruleName,
      generatedAt: new Date().toISOString(),
      url,
      viewport,
      note: rules.note || '',
      targets: {},
    }
    for (const t of targets) {
      const m = now[t.id]
      if (!m || !m.found) { console.error('✗ 基线取样失败：选择器没命中 ' + t.id + ' → ' + t.selector); process.exit(1) }
      baseline.targets[t.id] = { selector: t.selector, count: m.count, rect: m.rect, style: m.style }
    }
    writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + '\n')
    console.log('已写基线：' + baselinePath + '（' + targets.length + ' 项，页面 ' + ms + 'ms）')
  } else {
    if (!existsSync(baselinePath)) { console.error('没有基线：' + baselinePath + '，先跑一次 --update'); process.exit(2) }
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
    for (const t of targets) {
      const exp = baseline.targets[t.id]
      const cur = now[t.id]
      if (!exp) { fail(t.id, '基线里没有这一项'); continue }
      if (!cur || !cur.found) { fail(t.id, '选择器没命中：' + t.selector); continue }
      if (t.count !== false && cur.count !== exp.count) fail(t.id, '数量变了', { expect: exp.count, actual: cur.count })
      else pass(t.id, '数量 ' + cur.count)
      const rectKeys = t.rect || ['width', 'height']
      for (const k of rectKeys) {
        const d = Math.abs((cur.rect?.[k] ?? 0) - (exp.rect?.[k] ?? 0))
        if (d > tolerance) fail(t.id + '.' + k, '位置/尺寸偏差 ' + d + ' > 容差 ' + tolerance, { expect: exp.rect?.[k], actual: cur.rect?.[k] })
      }
      for (const s of Object.keys(exp.style || {})) {
        const e = String(exp.style[s]).replace(/\s+/g, ' ')
        const a = String(cur.style?.[s] ?? '').replace(/\s+/g, ' ')
        if (e !== a) fail(t.id + '.' + s, '样式不一致', { expect: e, actual: a })
        else pass(t.id + '.' + s, e)
      }
    }
  }

  for (const inv of rules.invariants || []) {
    const expr = inv.frame
      ? `(() => { const f = document.querySelector(${JSON.stringify(inv.frame)}); const d = f && f.contentDocument; if (!d) return 'NO_FRAME'; return (function (document, window) { return (${inv.js}); })(d, d.defaultView) })()`
      : inv.js
    const v = await evaluate(cdp, expr)
    const want = inv.expect === undefined ? true : inv.expect
    if (v === want) pass('invariant:' + inv.id, inv.desc || String(v))
    else fail('invariant:' + inv.id, inv.desc || '不成立', { expect: want, actual: v })
  }

  if (shotPath) { await screenshot(cdp, shotPath); console.log('截图：' + shotPath) }

  const ex = [...(cdp.exceptions || []), ...(cdp.consoleErrors || [])]
  if (ex.length) fail('page-errors', '页面报错 ' + ex.length + ' 条', ex.slice(0, 5))
} catch (e) {
  fail('runner', e.message)
} finally {
  if (browser) browser.close()
}

const failed = results.filter((r) => !r.pass)
if (jsonPath) writeFileSync(jsonPath, JSON.stringify({ name: ruleName, url, ok: failed.length === 0, results }, null, 2) + '\n')
if (doUpdate) process.exit(0)

const total = results.length
console.log('\n' + (failed.length ? '✗' : '✓') + ' ' + ruleName + '：' + (total - failed.length) + '/' + total + ' 通过')
for (const r of failed) console.log('  ✗ ' + r.id + '：' + r.msg + (r.detail ? ' ' + JSON.stringify(r.detail) : ''))
process.exit(failed.length ? 1 : 0)
