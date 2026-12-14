#!/usr/bin/env node
/**
 * 覆盖层联调（P1-1）：证明「改配置文件 + 刷新即生效，且主包字节不变」。
 *
 *   node verify/overrides-smoke.mjs
 *
 * 做的事：
 *   1. 起本地服务，带 --overrides-dir 指向临时目录（不碰 ~/.config 里的真配置）
 *   2. 打开 console.html → 校验 vars / text / hide 三类覆盖真的生效
 *   3. 改一条覆盖 → 重新加载 → 新值生效（这就是「刷新即生效」）
 *   4. enabled:false → 整层撤销，页面回原样
 *   5. 全程 console.html 的 md5 不变（证明没有偷偷跑构建）
 *
 * 判定：任何一项不符 → exit 1。check.sh 会把它排在数值基线之后。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, goto, evaluate } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const PORT = Number(process.env.OVERRIDES_SMOKE_PORT || 18803)
const HTML = join(ROOT, 'console.html')
const md5 = (p) => createHash('md5').update(readFileSync(p)).digest('hex')

const results = []
const check = (id, ok, detail) => {
  results.push({ id, ok, detail })
  console.log((ok ? '✓ ' : '✗ ') + id + (detail ? '  ' + detail : ''))
}

const dir = mkdtempSync(join(tmpdir(), 'psh-overrides-'))
const jsonPath = join(dir, 'overrides.json')
const before = md5(HTML)

const writeJson = (obj) => writeFileSync(jsonPath, JSON.stringify(obj, null, 2), 'utf8')

const waitServer = async () => {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/console.html`)
      if (r.ok) return
    } catch (e) { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error('本地服务 12s 内没起来')
}

const server = spawn(process.execPath, [join(HERE, 'serve-hub.mjs'), '--port', String(PORT), '--overrides-dir', dir], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverErr = ''
server.stderr.on('data', (d) => { serverErr += d.toString() })

const READY = "window.__PSH_OVERRIDES_STATE && window.__PSH_OVERRIDES_STATE.loaded === true"
let browser = null
let failed = false
try {
  await waitServer()
  writeJson({
    enabled: true,
    vars: { '--hot': '#111111' },
    text: { title: '覆盖层·第一版' },
    hide: ['#toast'],
  })
  browser = await launch({ width: 1440, height: 1000 })
  const { cdp } = browser
  await goto(cdp, `http://127.0.0.1:${PORT}/console.html`, { ready: READY })

  const s1 = await evaluate(cdp, `(() => {
    const st = window.__PSH_OVERRIDES_STATE || {}
    return {
      active: st.active, enabled: st.enabled, error: st.error || '',
      hot: document.documentElement.style.getPropertyValue('--hot'),
      title: document.title,
      toast: getComputedStyle(document.querySelector('#toast')).display,
      styleTag: !!document.getElementById('psh-overrides-style'),
    }
  })()`)
  check('overrides 已加载并生效', s1.active === true && s1.enabled === true, JSON.stringify(s1))
  check('vars 写入 :root', s1.hot === '#111111', '--hot=' + s1.hot)
  check('text 文案替换', s1.title === '覆盖层·第一版', 'title=' + s1.title)
  check('hide 显隐', s1.toast === 'none', 'display=' + s1.toast)
  check('注入样式表存在', s1.styleTag === true)
  check('console.html 字节不变（改覆盖不触发构建）', md5(HTML) === before, before + ' → ' + md5(HTML))

  // 改一条 → 刷新 → 新值生效
  writeJson({
    enabled: true,
    vars: { '--hot': '#222222' },
    text: { title: '覆盖层·第二版' },
    hide: ['#toast'],
  })
  await goto(cdp, `http://127.0.0.1:${PORT}/console.html?ov=2`, { ready: READY })
  const s2 = await evaluate(cdp, `({
    hot: document.documentElement.style.getPropertyValue('--hot'),
    title: document.title,
    toast: getComputedStyle(document.querySelector('#toast')).display,
  })`)
  check('改一条 + 刷新即生效', s2.hot === '#222222' && s2.title === '覆盖层·第二版', JSON.stringify(s2))

  // 关闭整层 → 回原样
  writeJson({ enabled: false, vars: { '--hot': '#333333' }, text: { title: '不应该出现' }, hide: ['#toast'] })
  await goto(cdp, `http://127.0.0.1:${PORT}/console.html?ov=3`, { ready: READY })
  const s3 = await evaluate(cdp, `({
    active: window.__PSH_OVERRIDES_STATE.active,
    enabled: window.__PSH_OVERRIDES_STATE.enabled,
    hot: document.documentElement.style.getPropertyValue('--hot'),
    title: document.title,
    toast: getComputedStyle(document.querySelector('#toast')).display,
  })`)
  check('enabled:false 整层关闭', s3.active === false && s3.enabled === false, JSON.stringify(s3))
  check('关闭后 vars 不再注入', s3.hot === '', '--hot=' + s3.hot)
  check('关闭后文案回原样', s3.title !== '不应该出现' && s3.title !== '覆盖层·第二版', 'title=' + s3.title)
  check('关闭后显隐回原样', s3.toast !== 'none', 'display=' + s3.toast)

  // 坏 JSON：静默降级，不打断页面
  writeFileSync(jsonPath, '{ 这不是 JSON', 'utf8')
  await goto(cdp, `http://127.0.0.1:${PORT}/console.html?ov=4`, { ready: READY })
  const s4 = await evaluate(cdp, `({ error: window.__PSH_OVERRIDES_STATE.error, title: document.title })`)
  check('坏 JSON 静默降级（页面照常）', !!s4.error && s4.title.indexOf('ForYouth') === 0, JSON.stringify(s4))
} catch (e) {
  failed = true
  console.log('✗ 联调异常：' + (e && e.message ? e.message : e))
  if (serverErr) console.log(serverErr.split('\n').slice(-3).join('\n'))
} finally {
  if (browser) browser.close()
  try { server.kill('SIGTERM') } catch (e) { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true }) } catch (e) { /* ignore */ }
}

const ok = !failed && results.length >= 9 && results.every((r) => r.ok)
console.log(`\n覆盖层联调：${results.filter((r) => r.ok).length}/${results.length} 通过`)
process.exit(ok ? 0 : 1)
