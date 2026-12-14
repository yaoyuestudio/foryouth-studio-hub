#!/usr/bin/env node
/**
 * 本地验收服务：静态托管 hub 插件目录 + 用本机快照模拟 /api/photo-studio-hub。
 * 目的：不打开 DSH、不连飞书，也能把 console.html / wechat.html 真跑起来做数值验收。
 *
 *   node verify/serve-hub.mjs [--port 18801] [--snap ~/.cache/photo-studio-hub/snapshot.json]
 *
 * 路由：
 *   GET  /*                       静态文件（console.html / deck.html / wechat.html …）
 *   POST /api/photo-studio-hub    {endpoint:'snapshot'|'state'|…} → {ok:true,value}
 */
import { createServer } from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const argv = process.argv.slice(2)
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d }
const port = Number(arg('--port', 18801))
const snapPath = arg('--snap', join(homedir(), '.cache', 'photo-studio-hub', 'snapshot.json'))
/* 覆盖层联调：--overrides-dir / PSH_OVERRIDES_DIR 指向临时目录；不传则永远返回 null，
   保证 ./verify/check.sh 永远量的是「主包基线」，不会被本机个人覆盖影响。 */
const overridesDir = arg('--overrides-dir', process.env.PSH_OVERRIDES_DIR || '')
const SNAP = existsSync(snapPath) ? JSON.parse(readFileSync(snapPath, 'utf8')) : null

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.tgz': 'application/gzip',
}

const send = (res, code, body, type) => {
  res.writeHead(code, { 'content-type': type || 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/api/photo-studio-hub')) {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      let ep = ''
      try { ep = JSON.parse(raw || '{}').endpoint || '' } catch (e) { /* ignore */ }
      if (ep === 'snapshot' || ep === 'refresh') {
        /* refresh：真实 Host 会强拉飞书后回传快照；mock 没有飞书，直接把本机快照当刷新结果回，
           否则 console.js 的 doRefresh() 会拿到 null → 自测/页面在 mock 里必然崩（2026-12-11 修）。 */
        if (!SNAP) return send(res, 500, JSON.stringify({ ok: false, error: { message: '没有本机快照：' + snapPath } }))
        return send(res, 200, JSON.stringify({ ok: true, value: SNAP }))
      }
      if (ep === 'overrides') {
        if (!overridesDir) return send(res, 200, JSON.stringify({ ok: true, value: null }))
        const value = { dir: overridesDir, paths: { css: join(overridesDir, 'overrides.css'), json: join(overridesDir, 'overrides.json') }, css: '', json: {}, exists: false }
        const cssPath = join(overridesDir, 'overrides.css')
        const jsonPath = join(overridesDir, 'overrides.json')
        if (existsSync(cssPath)) { value.css = readFileSync(cssPath, 'utf8'); value.exists = true }
        if (existsSync(jsonPath)) {
          value.exists = true
          let parsed = {}
          try { parsed = JSON.parse(readFileSync(jsonPath, 'utf8')) || {} } catch (e) { value.error = 'overrides.json 不是合法 JSON：' + e.message }
          if (!value.error) {
            let scope = ''
            try { scope = JSON.parse(raw || '{}').payload?.scope || '' } catch (e) { /* ignore */ }
            const scopes = parsed.scopes || {}
            const extra = (scope && scopes[scope]) || {}
            value.json = {
              ...parsed, ...extra,
              vars: { ...(parsed.vars || {}), ...(extra.vars || {}) },
              text: { ...(parsed.text || {}), ...(extra.text || {}) },
              hide: [...(parsed.hide || []), ...(extra.hide || [])],
              show: [...(parsed.show || []), ...(extra.show || [])],
              css: [parsed.css, extra.css].filter(Boolean).join('\n'),
            }
            delete value.json.scopes
          }
        }
        return send(res, 200, JSON.stringify({ ok: true, value }))
      }
      if (ep === 'state') return send(res, 200, JSON.stringify({ ok: true, value: { todos: [], contacts: [] } }))
      if (ep === 'audit') return send(res, 200, JSON.stringify({ ok: true, value: [] }))
      return send(res, 200, JSON.stringify({ ok: true, value: null }))
    })
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain')
  const url = decodeURIComponent((req.url || '/').split('?')[0])
  let file = normalize(join(ROOT, url === '/' ? '/console.html' : url))
  if (!file.startsWith(ROOT)) return send(res, 403, 'forbidden', 'text/plain')
  if (!existsSync(file) || statSync(file).isDirectory()) return send(res, 404, 'not found', 'text/plain')
  const type = TYPES[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream'
  send(res, 200, readFileSync(file), type)
}).listen(port, '127.0.0.1', () => {
  console.log('serve-hub http://127.0.0.1:' + port + '  root=' + ROOT)
  console.log('snapshot=' + (SNAP ? snapPath : '缺失（snapshot 接口会 500）'))
})
