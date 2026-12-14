/**
 * 热补丁覆盖层（P1-1）—— 加载时读 overrides.css / overrides.json，页内生效。
 *
 * 设计目标（2026-12-09 诊断 §6 P1-1）：
 *   · 颜色 / 间距 / 圆角 / 文案 / 显隐 这类小改，改配置文件 + 刷新即可；
 *   · 不跑 build-console.py / build-client.py，不重装包，console.html 字节不变；
 *   · 覆盖层只读，不写任何文件；缺文件、坏 JSON、接口 404 一律静默降级（页面照常）。
 *
 * 配置位置（Host 读盘后经 api 下发；文件由主理人 / agent 直接编辑）：
 *   Mac    ~/.config/photo-studio-hub/overrides.css + overrides.json
 *   手机   ~/.config/studio-mobile/overrides.css + overrides.json
 *
 * overrides.json 结构：
 *   {
 *     "enabled": true,                     // false = 整层关闭（默认关闭，避免误伤）
 *     "vars": { "--hot": "#AE2A20" },      // 写 documentElement 内联，优先级最高
 *     "css": "…",                          // 追加 CSS
 *     "text": { "h1": "新文案" },           // 文案替换（静态元素）
 *     "hide": ["#someOverlay"],            // display:none !important
 *     "show": [".hiddenThing"],            // display:revert !important
 *     "scopes": {                          // 只对某个面生效（console / deck / wechat / mobile）
 *       "deck": { "css": "…" }
 *     }
 *   }
 *
 * 调试：window.__PSH_OVERRIDES_STATE 看是否生效；window.__pshApplyOverrides() 重新拉取。
 */
;(function () {
  'use strict'

  var cfg = window.__PSH_OVERRIDES || {}
  var el = document.currentScript
  var scope = cfg.scope || (el && el.getAttribute('data-psh-scope')) || 'default'
  var endpoint =
    cfg.endpoint ||
    window.__PSH_OVERRIDES_ENDPOINT ||
    (window.parent !== window && window.parent.__PSH_OVERRIDES_ENDPOINT) ||
    '/api/photo-studio-hub'

  var STATE = {
    scope: scope,
    endpoint: endpoint,
    loaded: false,
    active: false,
    enabled: false,
    error: '',
    appliedAt: 0,
    vars: 0,
    text: 0,
    hide: 0,
    show: 0,
    cssBytes: 0,
    paths: null,
  }
  window.__PSH_OVERRIDES_STATE = STATE

  var timer = 0
  var textRules = {}
  var observer = null

  function fail(msg) {
    STATE.error = String(msg || 'unknown')
    return null
  }

  function load() {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
    var t = setTimeout(function () { if (ctrl) ctrl.abort() }, 4000)
    return fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: 'overrides', payload: { scope: scope } }),
      signal: ctrl ? ctrl.signal : undefined,
    })
      .then(function (res) { return res.json() })
      .then(function (body) {
        clearTimeout(t)
        if (!body || body.ok !== true) throw new Error((body && body.error && body.error.message) || 'overrides 接口失败')
        return body.value
      })
      .catch(function (e) {
        clearTimeout(t)
        return fail(e && e.message ? e.message : e)
      })
  }

  var appliedVars = []
  function clearVars() {
    var root = document.documentElement
    appliedVars.forEach(function (k) { try { root.style.removeProperty(k) } catch (e) { /* ignore */ } })
    appliedVars = []
    STATE.vars = 0
  }
  function setVars(vars) {
    clearVars()
    var root = document.documentElement
    var n = 0
    Object.keys(vars || {}).forEach(function (k) {
      if (k.indexOf('--') !== 0) return
      try {
        root.style.setProperty(k, String(vars[k]))
        appliedVars.push(k)
        n++
      } catch (e) { /* 非法变量名忽略 */ }
    })
    STATE.vars = n
  }

  function buildCss(value, json) {
    var parts = []
    var hide = json.hide || []
    var show = json.show || []
    if (json.css) parts.push(String(json.css))
    hide.forEach(function (sel) { if (sel) parts.push(String(sel) + '{display:none!important}') })
    show.forEach(function (sel) { if (sel) parts.push(String(sel) + '{display:revert!important}') })
    if (value && value.css) parts.push(String(value.css))
    STATE.hide = hide.length
    STATE.show = show.length
    var text = parts.join('\n')
    STATE.cssBytes = text.length
    return text
  }

  function applyText() {
    var n = 0
    Object.keys(textRules).forEach(function (sel) {
      var want = String(textRules[sel])
      var els
      try { els = document.querySelectorAll(sel) } catch (e) { return }
      for (var i = 0; i < els.length; i++) {
        if (els[i].textContent !== want) {
          els[i].textContent = want
          n++
        }
      }
    })
    return n
  }

  /* 文案重放：只对写了 text 的层生效；MutationObserver 防抖 300ms。
     静态文案不会形成循环（值相同就不写）；每秒刷新的元素最多多跑一次查询。 */
  function watchText() {
    if (observer || typeof MutationObserver === 'undefined') return
    if (!document.body) return
    observer = new MutationObserver(function () {
      clearTimeout(timer)
      timer = setTimeout(function () { applyText() }, 300)
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }

  function apply(value) {
    STATE.loaded = true
    if (!value) return null
    if (value.paths) STATE.paths = value.paths
    if (value.error) {
      STATE.error = String(value.error)
      return null
    }
    var json = value.json || {}
    if (json.enabled === false) {
      var old = document.getElementById('psh-overrides-style')
      if (old && old.parentNode) old.parentNode.removeChild(old)
      clearVars()
      textRules = {}
      clearTimeout(timer)
      if (observer) { observer.disconnect(); observer = null }
      STATE.enabled = false
      STATE.active = false
      STATE.appliedAt = Date.now()
      return json
    }
    STATE.enabled = true

    var css = buildCss(value, json)
    if (css) {
      var st = document.getElementById('psh-overrides-style')
      if (!st) {
        st = document.createElement('style')
        st.id = 'psh-overrides-style'
        st.setAttribute('data-plugin-css', '@local/overrides')
        ;(document.head || document.documentElement).appendChild(st)
      }
      st.textContent = css
    }

    setVars(json.vars)
    textRules = json.text && typeof json.text === 'object' ? json.text : {}
    if (Object.keys(textRules).length) {
      STATE.text = applyText()
      watchText()
    }

    STATE.active = true
    STATE.appliedAt = Date.now()
    return json
  }

  function boot() {
    load().then(apply)
  }

  window.__pshApplyOverrides = function () {
    STATE.loaded = false
    return load().then(apply)
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})()
