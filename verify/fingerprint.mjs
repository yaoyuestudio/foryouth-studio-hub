#!/usr/bin/env node
/**
 * R3 基线指纹（T-H，2026-12-10）
 *
 * 为什么要它：P1-2 的根因是「改断言 = 改标准，但基线文件没有哈希锁定，改了也没人知道」。
 * 这里把 verify/rules/*.json + verify/baselines/*.json 的 sha256 存进 FINGERPRINT.json；
 * check.sh 第一步比对，不一致直接 exit 1。
 *
 * 用法：
 *   node verify/fingerprint.mjs            # 校验（一致 exit 0 / 不一致 exit 1）
 *   node verify/fingerprint.mjs --check    # 同上（显式）
 *   node verify/fingerprint.mjs --update    # 确认新数值有意义后重写指纹（与代码同一次 commit）
 *   node verify/fingerprint.mjs --json      # 机器可读输出
 *
 * 注意：更新基线（run.mjs --update）之后**必须**跑 --update，否则门禁会红——这是保护，不是故障。
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = dirname(here)
const FP = join(here, 'FINGERPRINT.json')
const DIRS = ['verify/rules', 'verify/baselines']

const args = process.argv.slice(2)
const update = args.includes('--update')
const asJson = args.includes('--json')

function listFiles() {
  const out = []
  for (const d of DIRS) {
    const abs = join(repo, d)
    if (!existsSync(abs)) continue
    for (const f of readdirSync(abs)) {
      if (f.endsWith('.json')) out.push(join(d, f))
    }
  }
  return out.sort()
}
function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}
function scan() {
  const files = listFiles()
  const map = {}
  for (const f of files) map[f] = sha256(readFileSync(join(repo, f)))
  return map
}

const now = scan()

if (update) {
  const prev = existsSync(FP) ? JSON.parse(readFileSync(FP, 'utf8')) : null
  const doc = {
    _note: 'R3 基线指纹：verify/rules/*.json + verify/baselines/*.json 的 sha256。改基线必须同步 node verify/fingerprint.mjs --update，并与代码同一次 commit。',
    generatedAt: new Date().toISOString(),
    previousGeneratedAt: prev ? prev.generatedAt : null,
    files: now,
  }
  writeFileSync(FP, JSON.stringify(doc, null, 2) + '\n')
  console.log(`✓ 已写入 ${relative(repo, FP)}（${Object.keys(now).length} 个文件）`)
  process.exit(0)
}

if (!existsSync(FP)) {
  const msg = '✗ 缺 verify/FINGERPRINT.json：先跑 node verify/fingerprint.mjs --update 建立指纹'
  if (asJson) console.log(JSON.stringify({ ok: false, error: 'missing-fingerprint', detail: msg }, null, 2))
  else console.error(msg)
  process.exit(1)
}

const doc = JSON.parse(readFileSync(FP, 'utf8'))
const want = doc.files || {}
const diffs = []
for (const f of new Set([...Object.keys(want), ...Object.keys(now)])) {
  if (!(f in now)) diffs.push({ file: f, kind: 'missing', recorded: want[f], actual: null })
  else if (!(f in want)) diffs.push({ file: f, kind: 'new', recorded: null, actual: now[f] })
  else if (want[f] !== now[f]) diffs.push({ file: f, kind: 'changed', recorded: want[f], actual: now[f] })
}

if (diffs.length === 0) {
  if (asJson) console.log(JSON.stringify({ ok: true, files: Object.keys(now).length, generatedAt: doc.generatedAt }, null, 2))
  else console.log(`✓ 基线指纹一致（${Object.keys(now).length} 个文件 · 指纹生成 ${doc.generatedAt}）`)
  process.exit(0)
}

if (asJson) {
  console.log(JSON.stringify({ ok: false, diffs }, null, 2))
} else {
  console.error(`✗ 基线指纹不一致（${diffs.length} 处）——rules/baselines 变过：`)
  for (const d of diffs) console.error(`  ✗ ${d.file}（${d.kind}）`)
  console.error('  先 `git diff verify/` 复核新数值是有意的，再跑：node verify/fingerprint.mjs --update')
  console.error('  ⛔ 不许改小阈值让门禁变绿；改基线必须与代码同一次 commit')
}
process.exit(1)
