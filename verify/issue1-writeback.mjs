#!/usr/bin/env node
/**
 * issue #1 回归（写回链路）：05 日期同日两种格式、06 日期清空 / 待办复原。
 *
 * 不连真实飞书、不连真实 DSH：用模拟宿主（ctx）+ 假 feishu CLI（临时目录里的可执行脚本）
 * 直接驱动 index.js 的 /api/photo-studio-hub 写回端点。所有缓存都在临时目录。
 *
 * 用法：
 *   node verify/issue1-writeback.mjs
 *   PSH_ISSUE1_ROOT=<另一份仓库> node verify/issue1-writeback.mjs   # 负控：旧代码应红
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(process.env.PSH_ISSUE1_ROOT || join(HERE, '..'))
const TMP = mkdtempSync(join(tmpdir(), 'psh-issue1-wb-'))
const STATE = join(TMP, 'feishu-state.json')
const FAKE_CLI = join(TMP, 'feishu')
const CACHE = join(TMP, 'cache')

const FAKE_SOURCE = `#!/usr/bin/env node
const fs = require('fs');
const statePath = process.env.FAKE_FEISHU_STATE;
const args = process.argv.slice(2);
const read = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));
const save = (s) => fs.writeFileSync(statePath, JSON.stringify(s));
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ ok: true, identities: { user: { status: 'ready', expiresAt: '2099-01-01T00:00:00Z' } } }));
  process.exit(0);
}
if (args[0] === 'base' && args[1] === '+record-get') {
  const rid = args[args.indexOf('--record-id') + 1];
  const st = read();
  const rec = st[rid] || {};
  const fields = args.filter((a, i) => args[i - 1] === '--field-id');
  console.log(JSON.stringify({ ok: true, data: { fields, data: [fields.map((f) => (rec[f] === undefined ? '' : rec[f]))], rev: 1 } }));
  process.exit(0);
}
if (args[0] === 'base' && args[1] === '+record-upsert') {
  const rid = args[args.indexOf('--record-id') + 1];
  const body = JSON.parse(args[args.indexOf('--json') + 1]);
  const st = read();
  const rec = st[rid] || {};
  const back = (k, v) => {
    if (v == null) return '';
    if (k === 'status') return Array.isArray(v) ? v : [v];
    if (typeof v === 'number') return new Date(v).toISOString();
    const s = String(v);
    // 模拟飞书把值规整成另一个日历日：用来验证写后读回不一致仍会报 mismatch
    if (rid === 'recSHIFT' && s === '2026-12-11 00:00') return '2026-12-12T00:00:00+08:00';
    if (/^\\d{4}-\\d{2}-\\d{2} 00:00$/.test(s)) return s.slice(0, 10) + 'T00:00:00+08:00';
    return Array.isArray(v) ? v : s;
  };
  for (const [k, v] of Object.entries(body)) rec[k] = back(k, v);
  st[rid] = rec;
  save(st);
  console.log(JSON.stringify({ ok: true }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: false, error: 'unknown args: ' + args.join(' ') }));
process.exit(1);
`

const results = []
const check = (id, name, pass, detail) => {
  results.push({ id, name, pass })
  console.log((pass ? '  ✓ ' : '  ✗ ') + id + ' ' + name + (detail ? ' — ' + detail : ''))
}

function setState(obj) {
  writeFileSync(STATE, JSON.stringify(obj, null, 2))
}
function getState() {
  return JSON.parse(readFileSync(STATE, 'utf8'))
}

async function main() {
  writeFileSync(FAKE_CLI, FAKE_SOURCE)
  chmodSync(FAKE_CLI, 0o755)
  process.env.PSH_ISSUE1_ROOT = ROOT
  process.env.PSH_CACHE_DIR = CACHE
  process.env.PSH_BASE_TOKEN = 'fake-base-token'
  process.env.PSH_FEISHU_CLI = FAKE_CLI
  process.env.PSH_TABLE_ORDERS = 'tblFAKEORDERS'
  process.env.PSH_TABLE_RETOUCH = 'tblFAKERETOUCH'
  process.env.PSH_TABLE_TODOS = 'tblFAKETODOS'
  process.env.PSH_TABLE_CUSTOMERS = 'tblFAKECUSTOMERS'
  process.env.PSH_OVERRIDES_DIR = join(TMP, 'overrides')
  process.env.FAKE_FEISHU_STATE = STATE

  const indexUrl = pathToFileURL(join(ROOT, 'index.js')).href + '?t=' + Date.now()
  const mod = await import(indexUrl)
  let route = null
  const ctx = {
    effect(fn) { return fn() },
    connection: { fetch: { register(r) { route = r.fetch; return () => {} } } },
    tools: { register() { return () => {} } },
  }
  mod.apply(ctx)
  if (!route) throw new Error('index.js 没有注册 /api/photo-studio-hub 路由')
  const call = async (endpoint, payload) => {
    const res = await route({ json: async () => ({ endpoint, payload }) })
    return res.json()
  }

  console.log('— 05 同一日期两种格式（按北京时间日历日比较）')
  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  let r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '2026-12-10' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('05-a', '旧值 YYYY-MM-DD / 读回 ISO+08:00 同日 → 不 conflict、不 mismatch', r.ok === true, r.ok ? '' : JSON.stringify(r.error))

  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '2026-12-10' },
    expect: { '📅约定交付日': '2026-12-09' },
  })
  check('05-b', '真·不同日历日仍 conflict（负控）', r.ok === false && r.error && r.error.code === 'photo-studio-hub/conflict', r.error && r.error.code)

  setState({ recTEST1: { '📅约定交付日': '2026-12-09T16:00:00Z' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '2026-12-10' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('05-c', 'UTC 16:00 = 北京时间次日 00:00 → 同一日历日', r.ok === true, r.ok ? '' : JSON.stringify(r.error))

  setState({ recSHIFT: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recSHIFT',
    fields: { '📅约定交付日': '2026-12-11' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('05-d', '写回后被规整成另一天 → 读回对比仍能发现不一致（mismatch）', r.ok === false && r.error && r.error.code === 'photo-studio-hub/mismatch', r.error && r.error.code)

  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '2026-12-10T00:00:00+08:00' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('05-e', '写回值本身是 ISO（同一天）也归一成日历日写回', r.ok === true, r.ok ? '' : JSON.stringify(r.error))

  console.log('— 06 日期清空 / 待办复原')
  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': null },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('06-a', '约定交付日传 null → 允许清空并读回一致', r.ok === true && getState().recTEST1['📅约定交付日'] === '', r.ok ? '' : JSON.stringify(r.error))

  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('06-b', '约定交付日传空串 → 同样视为清空', r.ok === true, r.ok ? '' : JSON.stringify(r.error))

  setState({ recTEST1: { '📅约定交付日': '2026-12-10T00:00:00+08:00' } })
  r = await call('write', {
    table: 'retouch', recordId: 'recTEST1',
    fields: { '📅约定交付日': '2026-02-30' },
    expect: { '📅约定交付日': '2026-12-10' },
  })
  check('06-c', '非法日期仍被拒（负控：bad-date）', r.ok === false && r.error && r.error.code === 'photo-studio-hub/bad-date', r.error && r.error.code)

  setState({
    recTODO1: {
      status: ['稍后'],
      snooze_until: '2026-12-18T00:00:00+08:00',
      done_at: '',
      note: '旧备注',
    },
  })
  r = await call('save-todo-state', { recordId: 'recTODO1', status: '待办' })
  const todoState = getState().recTODO1 || {}
  const cleared = r.ok === true && todoState.status && todoState.status[0] === '待办'
    && !todoState.snooze_until && !todoState.done_at
  check('06-d', '待办复原（待办）→ snooze_until / done_at 清空，不再 bad-date', cleared, r.ok ? JSON.stringify(todoState) : JSON.stringify(r.error))

  setState({ recTODO1: { status: ['待办'], snooze_until: '', done_at: '', note: '' } })
  r = await call('save-todo-state', { recordId: 'recTODO1', status: '稍后', days: 3 })
  const afterSnooze = getState().recTODO1 || {}
  check('06-e', '待办稍后 3 天 → 写入 snooze_until 且读回一致', r.ok === true && /^\d{4}-\d{2}-\d{2}T00:00:00\+08:00$/.test(String(afterSnooze.snooze_until || '')), r.ok ? JSON.stringify(afterSnooze) : JSON.stringify(r.error))

  const failed = results.filter((x) => !x.pass)
  console.log('\n' + (failed.length ? '✗' : '✓') + ' issue1-writeback：' + (results.length - failed.length) + '/' + results.length + ' 通过')
  return failed.length ? 1 : 0
}

let code = 1
try {
  code = await main()
} catch (e) {
  console.error('✗ issue1-writeback 执行失败：' + (e && e.message ? e.message : e))
  code = 2
} finally {
  try { rmSync(TMP, { recursive: true, force: true }) } catch (e) { /* ignore */ }
}
process.exit(code)
