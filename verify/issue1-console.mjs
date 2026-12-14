#!/usr/bin/env node
/**
 * issue #1 回归（页面侧 · 无头 Chrome + 临时快照）：
 *   02 退单不占档/保留历史 · 03 已付全款不提醒收定金 · 04 独立模式刷新失败提示
 *   06 交付日清空（UI） · 07 沟通/拍摄全量统计 · 09 第 90 天归属 · 10 无档期日
 *   11 折线图 12 月 · 13 超额不显示负缺口
 *
 * 不连真实飞书、不写真实缓存：快照由 verify/issue1-fixtures.py 用假数据生成到临时目录；
 * 4 项用本地静态服务 + mock /api；04 项起 standalone/server.mjs 实测 refresh 失败分支。
 *
 * 用法：
 *   node verify/issue1-console.mjs
 *   PSH_ISSUE1_ROOT=<另一份仓库> node verify/issue1-console.mjs   # 负控：旧代码应红
 */
import { createServer } from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, goto, evaluate } from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(process.env.PSH_ISSUE1_ROOT || join(HERE, '..'))
const TMP = mkdtempSync(join(tmpdir(), 'psh-issue1-console-'))
const FIX = join(TMP, 'fixtures')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

const results = []
const ok = (id, name, pass, detail) => {
  results.push({ id, name, pass: !!pass })
  console.log((pass ? '  ✓ ' : '  ✗ ') + id + ' ' + name + (detail === undefined ? '' : ' — ' + detail))
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function loadFixtures() {
  const r = spawnSync('python3', [join(HERE, 'issue1-fixtures.py'), FIX], {
    cwd: ROOT,
    env: { ...process.env, PSH_ISSUE1_ROOT: ROOT },
    encoding: 'utf8',
  })
  if (r.status !== 0) throw new Error('生成临时快照失败：' + (r.stderr || r.stdout))
  const read = (name) => JSON.parse(readFileSync(join(FIX, name + '.json'), 'utf8'))
  return {
    s01: read('s01'), s02: read('s02'), s03: read('s03'), s04: read('s04'),
    s06: read('s06'), s07: read('s07'), s09: read('s09'), s10: read('s10'),
    s11: read('s11'), s13: read('s13'),
  }
}

/* 静态托管 ROOT + mock /api/photo-studio-hub（snapshot 返回当前场景快照） */
function startMockServer() {
  let snap = null
  const server = createServer((req, res) => {
    const send = (code, body, type) => {
      res.writeHead(code, { 'content-type': type || 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(body)
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (req.method === 'POST' && url.pathname === '/api/photo-studio-hub') {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        let body = {}
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') } catch (e) { body = {} }
        const ep = body.endpoint
        if (ep === 'snapshot' || ep === 'refresh') return send(200, JSON.stringify({ ok: true, value: snap }))
        if (ep === 'state') return send(200, JSON.stringify({ ok: true, value: { todos: [], contacts: [] } }))
        if (ep === 'audit') return send(200, JSON.stringify({ ok: true, value: [] }))
        if (ep === 'overrides') return send(200, JSON.stringify({ ok: true, value: null }))
        return send(200, JSON.stringify({ ok: true, value: null }))
      })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'method not allowed', 'text/plain')
    let rel = decodeURIComponent(url.pathname === '/' ? '/console.html' : url.pathname)
    const target = normalize(join(ROOT, rel))
    if (!target.startsWith(ROOT) || !existsSync(target) || statSync(target).isDirectory()) return send(404, 'not found', 'text/plain')
    send(200, readFileSync(target), MIME[extname(target).toLowerCase()] || 'application/octet-stream')
  })
  return new Promise((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => {
      resolvePromise({
        server,
        base: 'http://127.0.0.1:' + server.address().port,
        setSnap: (s) => { snap = s },
      })
    })
  })
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolvePromise(p))
    })
    s.on('error', reject)
  })
}

async function main() {
  const fixtures = loadFixtures()
  const mock = await startMockServer()
  const browser = await launch({ width: 1440, height: 1000 })
  const { cdp } = browser

  async function open(scenario, view, query = '') {
    mock.setSnap(fixtures[scenario])
    const q = view ? ('?workbench=1&view=' + view + query) : ('?' + query.replace(/^\?/, ''))
    await goto(cdp, mock.base + '/console.html' + q, {
      ready: "window.__PSH__ && !!(window.__PSH__.getState().SNAP)",
      timeout: 20000,
    })
    await evaluate(cdp, 'new Promise((r)=>setTimeout(r,250))')
  }
  const snapNow = () => evaluate(cdp, 'window.__PSH__.getState().SNAP')
  const bodyText = (sel = '#app') => evaluate(cdp, `(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`)
  const click = async (sel, wait = 120) => {
    const found = await evaluate(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true })()`)
    if (!found) throw new Error('找不到可点击元素：' + sel)
    await sleep(wait)
  }

  try {
    console.log('— 01 应收扣已收定金（现金页）')
    await open('s01', 'cash')
    let s = await snapNow()
    ok('01-a', '快照应收 7,000', s.core.unsettledAmount === 7000, s.core.unsettledAmount)
    let cells = await evaluate(cdp, `(() => { const r = document.querySelector('#app tr[data-order]'); return r ? [...r.children].map((td) => td.textContent.trim()) : null })()`)
    ok('01-b', '现金队列「未收」列 = ¥7,000', !!cells && cells[2].includes('¥7,000'), cells && cells[2])
    ok('01-c', '成交价单独一列（仍可看到成交价）', !!cells && cells[3].includes('万') && cells[3] !== cells[2], cells && cells[3])

    console.log('— 02 退单保留历史、释放档期')
    await open('s02', 'orders')
    s = await snapNow()
    ok('02-a', '快照未收 0 / 未来 60 天 0 场', s.core.unsettledAmount === 0 && s.core.booked60 === 0,
      `${s.core.unsettledAmount}/${s.core.booked60}`)
    const orderRows = await evaluate(cdp, `document.querySelectorAll('#app tr[data-order]').length`)
    const badgeCount = await evaluate(cdp, `[...document.querySelectorAll('#app tr[data-order] .badge')].filter((b) => b.textContent.trim() === '退单').length`)
    ok('02-b', '订单台账仍保留 2 行历史，并标「退单」', orderRows === 2 && badgeCount === 2, `rows=${orderRows} badge=${badgeCount}`)
    const mods02 = await evaluate(cdp, 'window.__PSH__.deckModules()')
    ok('02-c', '驾驶舱：定档 / 拍摄未来场次都排除退单',
      mods02.booking.kpis[0][0] === '0' && mods02.shoot.kpis[0][0] === '0',
      `booking=${mods02.booking.kpis[0][0]} shoot=${mods02.shoot.kpis[0][0]}`)

    console.log('— 03 已付全款不计未来回款、不提醒收定金')
    await open('s03', 'cash')
    s = await snapNow()
    ok('03-a', '快照无「未来档期但没收定金」提醒', !(s.actions.gaps || []).some((g) => g.kind === 'deposit'), JSON.stringify(s.actions.gaps || []))
    const chartText = await evaluate(cdp, `(() => { const c = [...document.querySelectorAll('#app .card')].find((x) => (x.querySelector('.card-title') || {}).textContent === '未来 8 周回款'); return c ? (c.querySelector('.chart') || {}).textContent : null })()`)
    ok('03-b', '现金页未来 8 周回款图不出现 ¥5,000（只按未收部分）',
      chartText != null && !chartText.includes('5,000') && chartText.includes('¥0'), chartText)
    const mods03 = await evaluate(cdp, 'window.__PSH__.deckModules()')
    ok('03-c', '定档 / 沟通：未收定金 0 场，不再提示先收定金',
      mods03.booking.kpis[2][0] === '0' && mods03.connect.kpis[2][0] === '0'
        && !String(mods03.connect.rows[0] && mods03.connect.rows[0][2]).includes('先收定金'),
      `booking=${mods03.booking.kpis[2][0]} connect=${mods03.connect.kpis[2][0]} row=${mods03.connect.rows[0] && mods03.connect.rows[0][2]}`)
    const today03 = await (async () => { await open('s03', 'today'); return bodyText('#app') })()
    ok('03-d', '今日「定档」待办显示已收而不是未收', today03.includes('定金已收') && !today03.includes('定金未收'), '')

    console.log('— 07 沟通 / 拍摄统计全量 12 场')
    await open('s07', 'today')
    s = await snapNow()
    ok('07-a', '快照 actions.upcoming = 12 场', (s.actions.upcoming || []).length === 12, (s.actions.upcoming || []).length)
    const today07 = await bodyText('#app')
    ok('07-b', '今日待办底部「12 场待确认」', today07.includes('12 场待确认'), '')
    const mods07 = await evaluate(cdp, 'window.__PSH__.deckModules()')
    ok('07-c', '拍摄：12 场 / 2 场未收定金',
      mods07.shoot.kpis[0][0] === '12' && mods07.shoot.alerts[0][1].includes('12 场中 2 场未收定金'),
      mods07.shoot.alerts[0][1])
    ok('07-d', '沟通：12 场 / 2 场未收定金（不再只算前 10 场）',
      mods07.connect.kpis[0][0] === '12' && mods07.connect.kpis[2][0] === '2'
        && mods07.connect.alerts[0][1].includes('12 场中 2 场未收定金'),
      `kpis=${mods07.connect.kpis[0][0]}/${mods07.connect.kpis[2][0]} alert=${mods07.connect.alerts[0][1]}`)

    console.log('— 09 第 90 天归 90+，筛选与汇总一致')
    await open('s09', 'cash')
    s = await snapNow()
    const ag09 = Object.fromEntries((s.aging || []).map((x) => [x.label, x]))
    const ag89 = ag09['61-89天'] || { count: -1, amount: -1 }
    ok('09-a', '快照：61-89 天 0 单，90 天以上 1 单 1500',
      ag89.count === 0 && ag09['90天以上'] && ag09['90天以上'].count === 1 && ag09['90天以上'].amount === 1500,
      JSON.stringify(ag09))
    const agingText09 = await evaluate(cdp, `(() => { const r = [...document.querySelectorAll('#app .aging-row')].find((x) => (x.querySelector('.aging-label') || {}).textContent === '90天以上'); return r ? r.textContent : null })()`)
    ok('09-b', '账龄图 90天以上 行 = 1单 · ¥1,500', agingText09 && agingText09.includes('1单') && agingText09.includes('¥1,500'), agingText09)
    await click('[data-filter="cashMode:90"]')
    let n90 = await evaluate(cdp, `document.querySelectorAll('#app tr[data-order]').length`)
    ok('09-c', '「90+」筛选命中 1 单', n90 === 1, n90)
    await click('[data-filter="cashMode:30"]')
    let n30 = await evaluate(cdp, `document.querySelectorAll('#app tr[data-order]').length`)
    ok('09-d', '「30–90」筛选不包含第 90 天（0 单）', n30 === 0, n30)

    console.log('— 10 无档期日欠款仍在账龄图')
    await open('s10', 'cash')
    s = await snapNow()
    ok('10-a', '快照：应收 2400，无档期日分组 1 单 2400',
      s.core.unsettledAmount === 2400 && (s.aging || []).some((x) => x.label === '无档期日' && x.amount === 2400 && x.count === 1),
      JSON.stringify(s.aging))
    const agingText10 = await evaluate(cdp, `(() => { const r = [...document.querySelectorAll('#app .aging-row')].find((x) => (x.querySelector('.aging-label') || {}).textContent === '无档期日'); return r ? r.textContent : null })()`)
    ok('10-b', '账龄图包含「无档期日 1单 · ¥2,400」', agingText10 && agingText10.includes('1单') && agingText10.includes('¥2,400'), agingText10)

    console.log('— 11 联系人数折线图覆盖 12 月 / 跨年')
    await open('s11', 'today')
    s = await snapNow()
    const todayStr = s.today
    const curYear = Number(todayStr.slice(0, 4))
    const prevYear = curYear - 1
    const curMonth = Number(todayStr.slice(5, 7))
    const curYm = todayStr.slice(0, 7)
    const monthRow = (s.inquiry.months || []).find((m) => m.ym === curYm)
    ok('11-a', '快照本月联系人数 1', !!monthRow && monthRow.persons === 1, JSON.stringify(monthRow))
    const chart11 = await evaluate(cdp, `(() => {
      const card = [...document.querySelectorAll('#app .card')].find((c) => ((c.querySelector('.card-title') || {}).textContent || '').includes('联系人数'));
      if (!card) return null;
      const svg = card.querySelector('svg');
      if (!svg) return null;
      const line = svg.querySelector('path[stroke="var(--teal)"]');
      const texts = [...svg.querySelectorAll('text')];
      return {
        title: (card.querySelector('.card-title') || {}).textContent,
        lineD: line ? line.getAttribute('d') : '',
        lastLabel: texts.length ? texts[texts.length - 1].textContent : '',
      };
    })()`)
    const lCount = chart11 ? (chart11.lineD.match(/L/g) || []).length : -1
    ok('11-b', `本年曲线画到 ${curMonth} 月（${curMonth} 个点），末值 1`,
      !!chart11 && lCount === curMonth - 1 && chart11.lastLabel === '1',
      chart11 && `points=${lCount + 1} last=${chart11.lastLabel}`)
    ok('11-c', `标题按快照年份显示 ${curYear} vs ${prevYear}`,
      !!chart11 && chart11.title.includes(`${curYear} vs ${prevYear}`), chart11 && chart11.title)

    console.log('— 13 超额后不显示负缺口')
    await open('s13', 'today')
    s = await snapNow()
    ok('13-a', '快照 gap60=0 / over60=12', s.core.gap60 === 0 && s.core.over60 === 12, `${s.core.gap60}/${s.core.over60}`)
    const today13 = await bodyText('#app')
    ok('13-b', '今日页不出现「缺 -12」；显示「超额」', !today13.includes('缺 -12') && today13.includes('超额'), '')
    const mods13 = await evaluate(cdp, 'window.__PSH__.deckModules()')
    ok('13-c', '定档模块：超额 12 场 + good 告警（不触发缺口预警）',
      mods13.booking.kpis[1][0] === '12' && mods13.booking.kpis[1][2] === '超额'
        && mods13.booking.alerts[1][0] === 'good' && mods13.booking.alerts[1][1].includes('已超额 12 场'),
      `${mods13.booking.kpis[1].join('/')} | ${mods13.booking.alerts[1].join('/')}`)

    console.log('— 06 交付页清空约定交付日（UI）')
    await open('s06', 'delivery')
    s = await snapNow()
    const retRow = (s.retouchAll || []).find((x) => x.recordId === 'recR06')
    ok('06-ui-a', '临时快照里有带约定交付日的修图记录', !!retRow && retRow.due_source === 'promise', retRow && retRow.due)
    await click('[data-retouch-open]')
    const dueBefore = await evaluate(cdp, `(document.querySelector('#retouchDue') || {}).value`)
    ok('06-ui-b', '打开详情：约定交付日输入框有旧值', typeof dueBefore === 'string' && dueBefore.length === 10, dueBefore)
    await evaluate(cdp, `(() => { const i = document.querySelector('#retouchDue'); i.value = ''; return true })()`)
    await click('[data-save-retouch]')
    const modal = await evaluate(cdp, `(() => { const w = document.querySelector('#modalWrap'); return { open: w.classList.contains('open'), text: (document.querySelector('#modalBody') || {}).textContent || '', toast: (document.querySelector('#toast') || {}).textContent || '' } })()`)
    ok('06-ui-c', '清空后保存：区分「主动清空」，不再提示「没有改动」',
      modal.open && !modal.toast.includes('没有改动'), JSON.stringify({ open: modal.open, toast: modal.toast }))
    ok('06-ui-d', '写回确认框显示 📅约定交付日 → 空',
      modal.text.includes('📅约定交付日') && modal.text.includes('空'), modal.text.slice(0, 120))

    console.log('— 04 独立模式刷新失败：明确提示失败 + 旧快照完整时间')
    const oldBuilt = fixtures.s04.builtAt
    const oldStamp = oldBuilt.slice(0, 10) + ' ' + oldBuilt.slice(11, 16)
    const port = await freePort()
    const snapPath = join(FIX, 's04.json')
    const env = { ...process.env, PSH_CACHE_DIR: join(TMP, 'standalone-cache') }
    delete env.PSH_BASE_TOKEN
    delete env.PSH_FEISHU_CLI
    for (const k of Object.keys(env)) if (k.startsWith('PSH_TABLE_')) delete env[k]
    const srv = spawn(process.execPath, [join(ROOT, 'standalone/server.mjs'), '--port', String(port), '--snap', snapPath, '--dir', ROOT], {
      cwd: ROOT, env, stdio: 'ignore',
    })
    const standaloneBase = 'http://127.0.0.1:' + port
    let up = false
    for (let i = 0; i < 80; i++) {
      try { const r = await fetch(standaloneBase + '/console.html'); if (r.ok) { up = true; break } } catch (e) { /* wait */ }
      await sleep(100)
    }
    try {
      if (!up) throw new Error('standalone 服务未就绪')
      await goto(cdp, standaloneBase + '/console.html', {
        ready: "window.__PSH__ && !!(window.__PSH__.getState().SNAP)",
        timeout: 20000,
      })
      await sleep(300)
      const before = await evaluate(cdp, 'window.__PSH__.getState().SNAP.builtAt')
      await evaluate(cdp, 'window.__PSH__.refreshDeckData()')
      const after = await evaluate(cdp, `(() => ({
        toast: (document.querySelector('#toast') || {}).textContent || '',
        builtAt: window.__PSH__.getState().SNAP.builtAt,
        stale: !!window.__PSH__.getState().SNAP.stale,
      }))()`)
      ok('04-a', '刷新失败提示（含旧快照完整日期时间）',
        after.toast.includes('刷新失败') && after.toast.includes(oldStamp), after.toast)
      ok('04-b', '不再提示「快照已刷新」', !after.toast.includes('快照已刷新'), after.toast)
      ok('04-c', '旧数据保留、builtAt 不变', after.builtAt === before && after.stale === true,
        `before=${before} after=${after.builtAt} stale=${after.stale}`)
    } finally {
      try { srv.kill('SIGTERM') } catch (e) { /* ignore */ }
    }
  } finally {
    try { browser.close() } catch (e) { /* ignore */ }
    await new Promise((r) => mock.server.close(r))
  }

  const failed = results.filter((x) => !x.pass)
  console.log('\n' + (failed.length ? '✗' : '✓') + ' issue1-console：' + (results.length - failed.length) + '/' + results.length + ' 通过')
  return failed.length ? 1 : 0
}

let code = 1
try {
  code = await main()
} catch (e) {
  console.error('✗ issue1-console 执行失败：' + (e && e.message ? e.message : e))
  code = 2
} finally {
  try { rmSync(TMP, { recursive: true, force: true }) } catch (e) { /* ignore */ }
}
process.exit(code)
