#!/usr/bin/env python3
import json
from pathlib import Path

here = Path(__file__).parent
console_html = (here / 'console.html').read_text(encoding='utf-8')
wechat_html = (here / 'wechat.html').read_text(encoding='utf-8')

console_str = json.dumps(console_html, ensure_ascii=False).replace('</script>', '<\\/script>')
wechat_str = json.dumps(wechat_html, ensure_ascii=False).replace('</script>', '<\\/script>')

client = '''/**
 * @local/photo-studio-hub — Client half（浏览器侧）
 *
 * 两个入口、两个整页，各自装在一个 iframe 里（srcDoc 内嵌单文件 HTML）：
 *   - photo-studio-hub  工作室控制台（侧栏 order 42）
 *   - wechat-leads      微信客资    （侧栏 order 41）
 * 这样 CSS/JS 完全隔离，三套米白主题不会污染 DSH 对话页；
 * 面板只负责入口和容器，数据/写回全部走 Host 的 /api/photo-studio-hub。
 * 控制台顶部的「微信」快捷入口通过 postMessage 让宿主切到 wechat-leads。
 */
window.__ModuleLoader__.load({
  id: '@local/photo-studio-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const PANEL_ID = 'photo-studio-hub'
    const WECHAT_ID = 'wechat-leads'
    /* 2026-12-10：驾驶舱「填入文字剪视频」暂借德宝自媒体助手（@local/debao-media 的 main key） */
    const DEBAO_ID = 'debao-media'
    const CONSOLE_HTML = __CONSOLE_HTML__
    const WECHAT_HTML = __WECHAT_HTML__

    /* ── GPU 省电：动效总闸（2026-12-09） ─────────────────────────────────
       实测：DSH 桌面窗是「全透明 + 原生 vibrancy」。窗口可见时，只要页面还在
       持续出帧，每帧就要付一次固定合成费（≈7ms）；冻结渲染进程 GPU 立刻 0%。
       宿主页里的持续动画（思考动效、呼吸点、旋转）就是唯一帧源。
       这里注入「动画 1ms 跑完、只跑一次」：
         · 不用 animation:none —— 那会让 animationend/iteration 事件完全不触发
         · 用 1ms + iteration-count:1 —— 事件照常触发一次，逻辑不受影响
         · 帧源消失 → 窗口不再持续重合成
       开关：Cmd+Shift+G（Mac）/ Ctrl+Shift+G，状态存 localStorage。
       ─────────────────────────────────────────────────────────────────── */
    const GPU_SAVER_KEY = 'dsh-gpu-saver-v2'
    const GPU_SAVER_STYLE_ID = 'dsh-gpu-saver-style'
    const GPU_SAVER_CSS = [
      /* 环：带 data-gpu-anim 的元素不在下面 *:not([data-gpu-anim]) 的命中集里，
         本来就不受 1ms 压制，所以不需要 allow 规则。旧 allow 块（03:17）强行写
         animation-name/duration，导致：
           ① .core-ring.r2 15s / r3 9s 被统一压成 22s（三环同速，速度回归）；
           ② .orbit 是否拿到 orbitFlow 取决于两条规则的特异性/顺序（脆弱）。
         2026-12-09 03:50 删掉 allow 块：白名单元素保留 deck.css 原生动画。 */
      /* 其余元素：动画 1ms 跑完不循环 */
      'html.dsh-gpu-saver *:not([data-gpu-anim]),',
      'html.dsh-gpu-saver *::before,',
      'html.dsh-gpu-saver *::after {',
      '  animation-duration: 1ms !important;',
      '  animation-delay: 0s !important;',
      '  animation-iteration-count: 1 !important;',
      '  transition-duration: 60ms !important;',
      '  transition-delay: 0s !important;',
      '  scroll-behavior: auto !important;',
      '  background-attachment: scroll !important;',
      '}',
    ].join('\\n')

    function gpuSaverInject(doc) {
      if (!doc || doc.getElementById(GPU_SAVER_STYLE_ID)) return
      const style = doc.createElement('style')
      style.id = GPU_SAVER_STYLE_ID
      style.textContent = GPU_SAVER_CSS
      ;(doc.head || doc.documentElement).appendChild(style)
    }

    /* 驾驶舱 iframe 不归总闸管：它的动画由舱内「动效与性能」开关自己控制（2026-12-09 03:58） */
    function isDeckDoc(doc) {
      try { return !!(doc && doc.getElementById('world') && doc.getElementById('edges')) } catch (err) { return false }
    }

    function gpuSaverSet(on, doc) {
      const target = doc || document
      try {
        target.documentElement.classList.toggle('dsh-gpu-saver', !!on)
      } catch (err) { /* noop */ }
      if (!doc) {
        try {
          document.querySelectorAll('iframe').forEach((frame) => {
            try {
              const d = frame.contentDocument
              if (!d || isDeckDoc(d)) return
              gpuSaverInject(d)
              d.documentElement.classList.toggle('dsh-gpu-saver', !!on)
            } catch (err) { /* noop */ }
          })
        } catch (err) { /* noop */ }
      }
      try {
        localStorage.setItem(GPU_SAVER_KEY, on ? 'on' : 'off')
      } catch (err) { /* noop */ }
    }

    function gpuSaverSyncFrame(frame) {
      try {
        const doc = frame && frame.contentDocument
        if (!doc) return
        gpuSaverInject(doc)
        try { rafSaverPatch(frame.contentWindow) } catch (err) { /* noop */ }
        try { pauseLoopAnimations(doc) } catch (err) { /* noop */ }
        gpuSaverSet(
          document.documentElement.classList.contains('dsh-gpu-saver'),
          doc,
        )
      } catch (err) { /* 跨域 iframe 忽略 */ }
    }

    /* ── 第二档：rAF 限帧 ────────────────────────────────────────────────
       第一档只压 CSS 动画；实测思考动效（小女孩）由 JS/framer-motion 驱动，
       走 requestAnimationFrame，CSS 管不到。这里把 rAF 包一层：
       省电开启时每 100ms 才推进一帧（10fps），动画变成「幻灯片」但极便宜。
       关闭省电后逐帧恢复原生 rAF。 */
    const rafNative = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null
    const cafNative = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : null
    const rafPending = new Map()
    let rafSeq = 1000000
    /* 自适应限帧：页面有 DOM 变化（流式输出/切换）时 10fps，安静下来 4fps。
       DOM 变化比「挂件自己在动」更能代表「有输出」，而且观察成本极低。 */
    const RAF_ACTIVE_MS = 100   /* 有输出：10fps */
    const RAF_IDLE_MS = 250     /* 空闲：4fps */
    let lastDomActivity = 0
    function noteDomActivity() { lastDomActivity = Date.now() }
    function rafDelay() { return (Date.now() - lastDomActivity) < 900 ? RAF_ACTIVE_MS : RAF_IDLE_MS }

    /* ── 第三刀：Web Animations（WAAPI）──
       CSS 闸只管 CSSAnimation；实测「小女孩」等挂件走 Element.animate()，
       CSS 拦不住、rAF 也拦不住。这里把「无限循环」的 WAAPI 动画直接 pause：
       一次性动画（进场/切换）保持原样，只停常驻循环 → 帧源消失。 */
    function pauseLoopAnimations(doc) {
      if (!doc || typeof doc.getAnimations !== 'function') return 0
      let stopped = 0
      let list
      try { list = doc.getAnimations() } catch (err) { return 0 }
      for (const a of list) {
        try {
          const name = a.constructor && a.constructor.name
          if (name === 'CSSAnimation' || name === 'CSSTransition') continue
          const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : null
          if (t && t.iterations === Infinity && a.playState === 'running') {
            a.pause()
            stopped += 1
          }
        } catch (err) { /* noop */ }
      }
      return stopped
    }

    function rafSaverPatch(win) {
      if (!win || win.__dshRafPatched) return
      const nativeRaf = win.requestAnimationFrame ? win.requestAnimationFrame.bind(win) : null
      const nativeCaf = win.cancelAnimationFrame ? win.cancelAnimationFrame.bind(win) : null
      if (!nativeRaf) return
      const pending = new Map()
      let seq = 1000000
      win.requestAnimationFrame = function (cb) {
        if (!win.document || !win.document.documentElement.classList.contains('dsh-gpu-saver')) {
          return nativeRaf(cb)
        }
        const id = ++seq
        const timer = setTimeout(() => {
          pending.delete(id)
          try { cb(win.performance.now()) } catch (err) { /* noop */ }
        }, rafDelay())
        pending.set(id, timer)
        return id
      }
      win.cancelAnimationFrame = function (id) {
        if (pending.has(id)) { clearTimeout(pending.get(id)); pending.delete(id); return }
        if (nativeCaf) nativeCaf(id)
      }
      win.__dshRafPatched = true
    }

    /* ── 实时渲染总开关（外壳 + 所有同源 iframe） ──────────────────────
       舱内「动效与性能 → 实时渲染」关闭时，通过 postMessage 打到这里：
       给顶层与每个同源 iframe 注入一条 `html.psh-no-realtime * { backdrop-filter:none }`，
       等价于全局关掉实时毛玻璃（含 glass-only 外壳）。默认开。 */
    const REALTIME_KEY = 'psh-no-realtime'
    const REALTIME_STYLE_ID = 'psh-no-realtime-style'
    const REALTIME_CSS = [
      /* 双保险：变量置 none + 高特异性 !important（压过 glass-only 的 html body [role] / [class*=material] !important） */
      'html.psh-no-realtime { --glass-fx: none !important; }',
      'html.psh-no-realtime.psh-no-realtime, html.psh-no-realtime.psh-no-realtime * {',
      '  backdrop-filter: none !important;',
      '  -webkit-backdrop-filter: none !important;',
      '}',
    ].join('\\n')

    function realtimeDoc(doc, off) {
      if (!doc) return
      try {
        if (!doc.getElementById(REALTIME_STYLE_ID)) {
          const st = doc.createElement('style')
          st.id = REALTIME_STYLE_ID
          st.textContent = REALTIME_CSS
          ;(doc.head || doc.documentElement).appendChild(st)
        }
        doc.documentElement.classList.toggle('psh-no-realtime', !!off)
      } catch (err) { /* noop */ }
    }

    function realtimeTree(doc, off, depth) {
      if (!doc || depth > 4) return
      realtimeDoc(doc, off)
      try {
        doc.querySelectorAll('iframe').forEach((frame) => {
          let sub = null
          try { sub = frame.contentDocument } catch (err) { /* cross-origin */ }
          if (sub) realtimeTree(sub, off, depth + 1)
        })
      } catch (err) { /* noop */ }
    }

    /* on = 开关语义（true=开）；内部 off = !on。
       2026-12-09 04:05 修复：之前把 message 里的 on 直接当 off 传，导致宿主侧开关反了。 */
    function realtimeApply(on) {
      const off = !on
      realtimeTree(document, off, 0)
      try { localStorage.setItem(REALTIME_KEY, off ? 'off' : 'on') } catch (err) { /* noop */ }
      console.info('[photo-studio-hub] 实时渲染：' + (off ? '关' : '开'))
    }

    function realtimeInstall() {
      let off = false
      try { off = localStorage.getItem(REALTIME_KEY) === 'off' } catch (err) { /* noop */ }
      realtimeApply(!off)
      setInterval(() => {
        try {
          if (document.documentElement.classList.contains('psh-no-realtime')) realtimeTree(document, true, 0)
        } catch (err) { /* noop */ }
      }, 1000)
    }

    function gpuSaverInstall() {
      rafSaverPatch(window)
      gpuSaverInject(document)
      let on = true
      try {
        on = localStorage.getItem(GPU_SAVER_KEY) !== 'off'
      } catch (err) { /* noop */ }
      gpuSaverSet(on)
      document.addEventListener('keydown', (event) => {
        if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return
        if (String(event.key).toLowerCase() !== 'g') return
        event.preventDefault()
        const next = !document.documentElement.classList.contains('dsh-gpu-saver')
        gpuSaverSet(next)
        console.info('[photo-studio-hub] GPU 省电：' + (next ? '开' : '关'))
      }, true)
      window.__dshGpuSaver = (value) => gpuSaverSet(!!value)
      try {
        const mo = new MutationObserver(noteDomActivity)
        mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true })
      } catch (err) { /* noop */ }
      window.__dshGpuSaverPauseLoops = () => pauseLoopAnimations(document)
      /* 递归穿透：中台面板 iframe 里还套着三维驾驶舱 iframe（#cdFrame），
         只改第一层管不到最里层的模糊与循环动画。这里每秒下钻一次所有同源 iframe。 */
      function gpuSaverApplyTree(doc, depth) {
        if (!doc || depth > 4) return
        if (isDeckDoc(doc)) return /* 驾驶舱自己管动画，总闸不进去 */
        const on = document.documentElement.classList.contains('dsh-gpu-saver')
        try {
          gpuSaverInject(doc)
          doc.documentElement.classList.toggle('dsh-gpu-saver', on)
        } catch (err) { /* noop */ }
        try { pauseLoopAnimations(doc) } catch (err) { /* noop */ }
        try { rafSaverPatch(doc.defaultView) } catch (err) { /* noop */ }
        try {
          doc.querySelectorAll('iframe').forEach((frame) => {
            let sub = null
            try { sub = frame.contentDocument } catch (err) { /* cross-origin */ }
            if (sub) gpuSaverApplyTree(sub, depth + 1)
          })
        } catch (err) { /* noop */ }
      }
      window.__dshGpuSaverApplyTree = () => gpuSaverApplyTree(document, 0)
      setInterval(() => {
        if (!document.documentElement.classList.contains('dsh-gpu-saver')) return
        gpuSaverApplyTree(document, 0)
      }, 800)
      console.info('[photo-studio-hub] GPU 省电已启用（Cmd+Shift+G 切换）')
    }

    function HubIcon(props) {
      const size = (props && props.size) || 20
      const active = !!(props && props.active)
      const color = active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      return h(
        'svg',
        { viewBox: '0 0 64 64', width: size, height: size, 'aria-hidden': true, style: { display: 'block', color } },
        h('rect', { x: 5, y: 15, width: 54, height: 38, rx: 9, fill: 'none', stroke: 'currentColor', strokeWidth: 3 }),
        h('circle', { cx: 32, cy: 34, r: 10, fill: 'none', stroke: 'currentColor', strokeWidth: 3 }),
        h('circle', { cx: 32, cy: 34, r: 3.5, fill: 'currentColor' }),
        h('path', { d: 'M23 15l4-6h10l4 6', fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinejoin: 'round' }),
      )
    }

    /* ── 左侧入口「微信客资」：红点 + 悬停就展开「该联系 B 端」名单 ──────────────
       需求：在左侧入口就能用高亮色看到该联系的 B 端姓名 + 问档期次数。
       侧栏入口只有一个图标位，放不下名单，所以做成「红点常驻 + 悬停卡片」：
         · 有该联系的 B 端 → 图标右上角朱红点（颜色=最高级紧迫色）
         · 悬停/聚焦入口 → 右侧弹出卡片：名字按热度上色 + 问档期次数 + 沉默天数
         · 卡片来自同一份 /api/photo-studio-hub 快照，5 分钟缓存，失败静默（不弹错）
       颜色与页面同一套心理色阶：朱红今天必联系 / 琥珀本周 / 松青保持。 */
    const HOT_MIN = 18
    const WARM_MIN = 12
    const TIER_COLOR = { hot: '#AE2A20', warm: '#8E5607', cool: '#17624F' }
    const WX = { at: 0, total: 0, hot: 0, rows: [], loading: false, error: '' }
    let openWeChat = () => {}
    let popEl = null
    let popRow = null
    let showTimer = 0
    let hideTimer = 0

    function tierOfDq(dq) {
      return dq >= HOT_MIN ? 'hot' : dq >= WARM_MIN ? 'warm' : 'cool'
    }

    function loadWxLeads(force) {
      const fresh = WX.at && Date.now() - WX.at < 30 * 1000
      if (!force && fresh) return Promise.resolve(WX)
      if (WX.loading) return Promise.resolve(WX)
      WX.loading = true
      const call = (endpoint) =>
        fetch('/api/photo-studio-hub', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ endpoint: endpoint }),
        })
          .then((res) => res.json())
          .then((body) => {
            if (!body || body.ok !== true) throw new Error(endpoint + ' 读取失败')
            return body.value || {}
          })
      // 同时读本地状态：今天已联系 / 稍后 7 天的人不该再出现在侧栏名单里（和页面对齐）
      return Promise.all([call('snapshot'), call('wechat-state').catch(() => ({}))])
        .then((results) => {
          const snap = results[0] || {}
          const local = results[1] || {}
          const inq = snap.inquiry || {}
          const rem = inq.reminder || {}
          const today = new Date()
          const todayStr =
            today.getFullYear() +
            '-' +
            String(today.getMonth() + 1).padStart(2, '0') +
            '-' +
            String(today.getDate()).padStart(2, '0')
          const state = local.leads || {}
          const rows = (Array.isArray(rem.b) ? rem.b : [])
            .filter((x) => {
              const s = state[String(x.id)] || {}
              if (s.contactedAt && String(s.contactedAt).slice(0, 10) === todayStr) return false
              if (s.snoozeUntil && String(s.snoozeUntil) >= todayStr) return false
              return true
            })
            .slice()
            .sort((a, b) => (b.dq || 0) - (a.dq || 0) || (b.days || 0) - (a.days || 0))
          WX.rows = rows.slice(0, 6)
          WX.total = rows.length
          WX.hot = rows.filter((x) => (x.dq || 0) >= HOT_MIN).length
          WX.at = Date.now()
          WX.error = ''
          return WX
        })
        .catch((err) => {
          WX.error = String((err && err.message) || err)
          WX.at = Date.now() - 4 * 60 * 1000 // 失败 1 分钟后再试
          return WX
        })
        .finally(() => {
          WX.loading = false
        })
    }

    function ensurePopStyle() {
      if (document.getElementById('psh-wx-pop-style')) return
      const style = document.createElement('style')
      style.id = 'psh-wx-pop-style'
      style.textContent = [
        '.psh-wx-pop{position:fixed;z-index:2147483000;width:318px;border-radius:10px;border:1px solid #DED5C5;background:#FFFDF8;',
        'box-shadow:0 20px 52px rgba(23,28,34,.20);color:#171C22;overflow:hidden;',
        'font-family:"SF Pro Display","PingFang SC","Hiragino Sans GB",system-ui,sans-serif}',
        '.psh-wx-pop[hidden]{display:none}',
        '.psh-wx-pop-head{display:flex;align-items:center;gap:8px;padding:9px 12px;border-bottom:1px solid #EDE6D9;',
        'background:linear-gradient(90deg,rgba(174,42,32,.09),transparent 72%)}',
        '.psh-wx-pop-head b{font-size:12px;font-weight:600;letter-spacing:.01em}',
        '.psh-wx-pop-head em{font-style:normal;margin-left:auto;font-family:ui-monospace,"SF Mono",monospace;font-size:10.5px;color:#59636E}',
        '.psh-wx-pop-list{padding:4px;max-height:290px;overflow:auto}',
        '.psh-wx-pop-row{display:grid;grid-template-columns:15px minmax(0,1fr) auto auto;gap:8px;align-items:center;width:100%;',
        'padding:6px 8px;border:0;border-radius:6px;background:none;text-align:left;cursor:pointer;font:inherit}',
        '.psh-wx-pop-row:hover,.psh-wx-pop-row:focus-visible{background:#F4EEE3;outline:none}',
        '.psh-wx-pop-rank{font-family:ui-monospace,"SF Mono",monospace;font-size:9.5px;color:#8B8578;text-align:right}',
        '.psh-wx-pop-name{font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.psh-wx-pop-name.hot{color:#AE2A20} .psh-wx-pop-name.warm{color:#8E5607} .psh-wx-pop-name.cool{color:#17624F}',
        '.psh-wx-pop-dq{display:inline-flex;align-items:center;justify-content:center;min-width:25px;height:18px;padding:0 6px;border-radius:4px;',
        'color:#fff;font-family:ui-monospace,"SF Mono",monospace;font-size:9.5px;font-weight:700}',
        '.psh-wx-pop-days{font-family:ui-monospace,"SF Mono",monospace;font-size:9.5px;color:#59636E;white-space:nowrap}',
        '.psh-wx-pop-foot{display:flex;align-items:center;gap:8px;padding:7px 12px;border-top:1px solid #EDE6D9;font-size:9.5px;color:#59636E}',
        '.psh-wx-pop-foot b{color:#171C22;font-weight:600}',
        '.psh-wx-pop-empty{padding:18px 12px;text-align:center;font-size:11px;color:#59636E;line-height:1.5}',
      ].join('')
      document.head.appendChild(style)
    }

    function ensurePop() {
      ensurePopStyle()
      if (popEl) return popEl
      popEl = document.createElement('div')
      popEl.className = 'psh-wx-pop'
      popEl.hidden = true
      popEl.setAttribute('role', 'dialog')
      popEl.setAttribute('aria-label', '该联系 B 端名单')
      popEl.addEventListener('mouseenter', () => clearTimeout(hideTimer))
      popEl.addEventListener('mouseleave', () => hidePop())
      document.body.appendChild(popEl)
      return popEl
    }

    function escHtml(v) {
      return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
    }

    function renderPop() {
      const el = ensurePop()
      if (!WX.rows.length) {
        el.innerHTML =
          '<div class="psh-wx-pop-head"><b>该联系 · B 端</b><em>' + escHtml(WX.error ? '读取失败' : '0 人') + '</em></div>' +
          '<div class="psh-wx-pop-empty">' +
          (WX.error
            ? '客资快照读不到：' + escHtml(WX.error) + '<br>点开「微信客资」页再点刷新重试。'
            : '现在没有需要走动的 B 端。') +
          '</div>'
        return el
      }
      const rows = WX.rows
        .map((x, i) => {
          const dq = Number(x.dq || 0)
          const tier = tierOfDq(dq)
          return (
            '<button type="button" class="psh-wx-pop-row" data-wx-row="' + escHtml(x.id) + '">' +
            '<span class="psh-wx-pop-rank">' + (i + 1) + '</span>' +
            '<span class="psh-wx-pop-name ' + tier + '" title="' + escHtml(x.name) + '">' + escHtml(x.name) + '</span>' +
            '<span class="psh-wx-pop-dq" style="background:' + TIER_COLOR[tier] + '">' + dq + ' 次</span>' +
            '<span class="psh-wx-pop-days">' + (x.days == null ? '—' : escHtml(x.days) + ' 天') + '</span>' +
            '</button>'
          )
        })
        .join('')
      el.innerHTML =
        '<div class="psh-wx-pop-head"><b>该联系 · B 端</b><em>' + WX.total + ' 人 · 朱红 ' + WX.hot + ' 人</em></div>' +
        '<div class="psh-wx-pop-list">' + rows + '</div>' +
        '<div class="psh-wx-pop-foot"><span><b>' +
        HOT_MIN +
        ' 次以上</b>的先联系 · 次数＝问过档期次数</span><span style="margin-left:auto">点开看全部 →</span></div>'
      Array.prototype.forEach.call(el.querySelectorAll('[data-wx-row]'), (btn) => {
        btn.addEventListener('click', () => {
          hidePop()
          openWeChat()
        })
      })
      return el
    }

    function placePop(anchor) {
      const el = popEl
      if (!el) return
      const r = anchor.getBoundingClientRect()
      const w = 318
      const h = el.offsetHeight || 260
      let left = r.right + 10
      if (left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 10)
      let top = r.top - 6
      top = Math.max(8, Math.min(top, window.innerHeight - h - 10))
      el.style.left = Math.round(left) + 'px'
      el.style.top = Math.round(top) + 'px'
    }

    function showPop(anchor) {
      clearTimeout(hideTimer)
      clearTimeout(showTimer)
      if (popRow === anchor && popEl && !popEl.hidden) return
      showTimer = setTimeout(() => {
        popRow = anchor
        renderPop()
        popEl.hidden = false
        placePop(anchor)
        loadWxLeads(Date.now() - WX.at > 30 * 1000).then(() => {
          if (!popEl || popEl.hidden) return
          renderPop()
          placePop(anchor)
        })
      }, 90)
    }

    function hidePop() {
      clearTimeout(showTimer)
      clearTimeout(hideTimer)
      hideTimer = setTimeout(() => {
        if (popEl) popEl.hidden = true
        popRow = null
      }, 160)
    }

    // 细线对话气泡：不用 emoji，跟侧栏其他图标同一套线条
    function WeChatIcon(props) {
      const size = (props && props.size) || 20
      const active = !!(props && props.active)
      const color = active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      const ref = React.useRef(null)
      const [total, setTotal] = React.useState(WX.total)
      React.useEffect(() => {
        let alive = true
        loadWxLeads().then(() => {
          if (alive) setTotal(WX.total)
        })
        return () => {
          alive = false
          if (popEl) popEl.hidden = true
        }
      }, [])
      React.useEffect(() => {
        const node = ref.current
        if (!node) return undefined
        const row = node.closest('button') || node.parentElement || node
        const enter = () => showPop(row)
        const leave = () => hidePop()
        const onScroll = () => {
          if (popRow) placePop(popRow)
        }
        row.addEventListener('mouseenter', enter)
        row.addEventListener('mouseleave', leave)
        row.addEventListener('focusin', enter)
        row.addEventListener('focusout', leave)
        window.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', onScroll)
        const onKey = (e) => {
          if (e.key === 'Escape') hidePop()
        }
        window.addEventListener('keydown', onKey)
        return () => {
          row.removeEventListener('mouseenter', enter)
          row.removeEventListener('mouseleave', leave)
          row.removeEventListener('focusin', enter)
          row.removeEventListener('focusout', leave)
          window.removeEventListener('scroll', onScroll, true)
          window.removeEventListener('resize', onScroll)
          window.removeEventListener('keydown', onKey)
        }
      }, [])
      const dot = total > 0
      return h(
        'svg',
        { ref: ref, viewBox: '0 0 64 64', width: size, height: size, fill: 'none', 'aria-hidden': true, style: { display: 'block', color, overflow: 'visible' } },
        h('path', {
          d: 'M11 13h42a4 4 0 0 1 4 4v22a4 4 0 0 1-4 4H31l-13 9v-9h-7a4 4 0 0 1-4-4V17a4 4 0 0 1 4-4Z',
          stroke: 'currentColor', strokeWidth: 3, strokeLinejoin: 'round',
        }),
        h('path', { d: 'M20 24h24M20 33h15', stroke: 'currentColor', strokeWidth: 2.8, strokeLinecap: 'round' }),
        dot &&
          h('circle', {
            cx: 56, cy: 8, r: 10, fill: '#AE2A20', stroke: '#FFFDF8', strokeWidth: 3,
          }),
      )
    }

    function ConsolePanel() {
      return h('iframe', {
        title: '工作室控制台',
        srcDoc: CONSOLE_HTML,
        onLoad: (event) => gpuSaverSyncFrame(event.currentTarget),
        allow: 'clipboard-write',
        style: { width: '100%', height: '100%', border: 0, display: 'block', background: '#F1ECE2', colorScheme: 'light' },
      })
    }

    function WeChatPanel() {
      return h('iframe', {
        title: '微信客资',
        srcDoc: WECHAT_HTML,
        onLoad: (event) => gpuSaverSyncFrame(event.currentTarget),
        allow: 'clipboard-write',
        style: { width: '100%', height: '100%', border: 0, display: 'block', background: '#F1ECE2', colorScheme: 'light' },
      })
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        realtimeInstall()
        gpuSaverInstall()
        openWeChat = () => {
          try {
            ctx.layout.selectPanel(WECHAT_ID)
          } catch (err) {
            /* 面板切换失败不影响侧栏 */
          }
        }
        // 两个侧栏入口：微信客资 41（在左/上），工作室控制台 42（原有）
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: WECHAT_ID, order: 41, label: () => '微信客资' },
            WeChatIcon,
          ),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 42, label: () => '工作室控制台' },
            HubIcon,
          ),
        )
        // 两个主面板，各用各的 key
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: WECHAT_ID }, WeChatPanel),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, ConsolePanel),
        )
        // iframe 里的页面不会直接拿到 ctx.layout，用 postMessage 桥一下
        ctx.effect(() => {
          const onMessage = (event) => {
            const type = event && event.data && event.data.type
            if (type === 'psh:open-wechat') ctx.layout.selectPanel(WECHAT_ID)
            else if (type === 'psh:open-console') ctx.layout.selectPanel(PANEL_ID)
            else if (type === 'psh:open-debao') ctx.layout.selectPanel(DEBAO_ID)
            else if (type === 'psh:realtime') realtimeApply(!!(event.data && event.data.on))
            else if (type === 'psh:leads-changed') {
              // 页面里标记了已联系/稍后/备注 → 左侧入口名单立刻重读，避免显示已经处理过的人
              WX.at = 0
              loadWxLeads(true).then(() => {
                if (popEl && !popEl.hidden && popRow) {
                  renderPop()
                  placePop(popRow)
                }
              })
            }
          }
          window.addEventListener('message', onMessage)
          return () => window.removeEventListener('message', onMessage)
        }, 'photo-studio-hub: panel bridge')
      },
    }
  },
})
'''

client = client.replace('__CONSOLE_HTML__', console_str).replace('__WECHAT_HTML__', wechat_str)
(here / 'client.js').write_text(client, encoding='utf-8')
print('built client.js', len(client), 'bytes')
