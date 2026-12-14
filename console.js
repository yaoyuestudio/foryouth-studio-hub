/* ForYouth · 工作室控制台（独立页面，供插件 iframe 内嵌）
 * 数据：/api/photo-studio-hub；写回：同一接口 write。
 * 纯 DOM，无外部依赖；所有图表手写 SVG。
 */
(function () {
  'use strict';

  /* [插件壳 v1.0.0] 双轴版本（2026-12-13 整理）：壳 + 各面板各自独立，改哪升哪。
     版本号集中在本表；设置页「版本」和自测口 window.__PSH_VER__ 同源。
     面板 key 固定为 workbench / cockpit / ai-copilot / overview / settings / desktop-deck。 */
  const SHELL_VER = '1.0.0';
  const PART_VER = Object.freeze({
    'workbench': '1.0.0',    /* [workbench v1.0.0] 工作台：左栏 + 业务流程页 */
    'cockpit': '1.0.0',      /* [cockpit v1.0.0] 驾驶舱：deck.html（console 内 iframe） */
    'ai-copilot': '1.0.0',   /* [ai-copilot v1.0.0] AI 副驾：抽屉 + 悬浮球 */
    'overview': '1.0.0',     /* [overview v1.0.0] 今日概览 */
    'settings': '1.0.0',     /* [settings v1.0.0] 设置（含版本子页） */
    'desktop-deck': '1.0.0'  /* [desktop-deck v1.0.0] 桌面舱（Swift 壁纸层，独立工程） */
  });
  const PART_LABEL = Object.freeze({
    'workbench': ['工作台', '左栏 + 业务流程页'],
    'cockpit': ['驾驶舱', 'deck.html · 六形态 3D 舱'],
    'ai-copilot': ['AI 副驾', '今日待办抽屉 + 悬浮球'],
    'overview': ['今日概览', 'P0 条 + 四块仪表盘'],
    'settings': ['设置', '数据源 / 数据健康 / 版本'],
    'desktop-deck': ['桌面舱', 'macOS 桌面壁纸层（独立工程）']
  });
  window.__PSH_VER__ = { shell: SHELL_VER, parts: { ...PART_VER } };
  const DECK_HTML = __DECK_HTML__;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 100000) return '¥' + (v / 10000).toFixed(2).replace(/\.?0+$/, '') + ' 万';
    return '¥' + v.toLocaleString('zh-CN');
  };
  const moneyExact = (n) => '¥' + (Number(n) || 0).toLocaleString('zh-CN');
  const moneyW = (n) => {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 10000) return '¥' + (v / 10000).toFixed(v >= 100000 ? 1 : 2).replace(/\.0+$/, '') + ' 万';
    return '¥' + v.toLocaleString('zh-CN');
  };
  const md = (d) => (d ? String(d).slice(5) : '—');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const days = (from, to) => {
    if (!from || !to) return null;
    const a = new Date(from + 'T00:00:00');
    const b = new Date(to + 'T00:00:00');
    return Math.round((b - a) / 86400000);
  };
  const localDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

  const BOOT_START = performance.now();
  window.__PSH_ERRORS__ = [];
  window.addEventListener('error', (e) => window.__PSH_ERRORS__.push(String(e.message || e)));
  window.addEventListener('unhandledrejection', (e) => window.__PSH_ERRORS__.push(String((e.reason && e.reason.message) || e.reason || 'rejection')));
  let SNAP = null;
  let MANUAL = { todos: [], contacts: [] };
  let AI_ITEMS = [];
  let VIEW = 'stage';
  const SELFTEST_MODE = new URLSearchParams(location.search).get('selftest') === '1';
  let THEME = 'paper';
  let TYPE = (window.TypeKit && TypeKit.read()) || { size: 100, weight: 0, font: 'system' };
  let PENDING = null;
  const PAGE = { orders: 1, leads: 1, cash: 1, delivery: 1, growth: 1 };
  const PSIZE = { orders: 25, leads: 25, cash: 25, delivery: 20, growth: 20 };
  const FILTER = {
    ordersQ: '', ordersCat: 'all',
    leadsType: 'all', leadsQ: '',
    cashMode: 'all', cashQ: '',
    deliveryMode: 'overdue', deliveryQ: '',
    growthType: 'all', growthQ: '',
    moreTab: 'content'
  };

  /* [settings v1.0.0] 设置 ›「版本」是否已点开子页；离开设置/切页时复位。 */
  let VERSION_PAGE = false;

  /* ============ 工作流导航（一级 + 二级，全部展开） + 单面板工作区（同一时间只显示一个） ============ */
  /* 2026-12-10 主理人：工作流 6 节点 = 创作 / 运营 / 定档 / 拍摄 / 后期（含素材）/ 资金。
     今日与更多不是工作流节点，但仍留在左栏（今日=入口，更多=设置）。
     旧 id（content/intake/deliver/assets）一律走 GROUP_ALIAS，深链与自测不断。 */
  const NAV = [
    { id: 'today', label: '今日', icon: '☀', leaves: [{ id: 'now', label: '今日概览' }] },
    { id: 'create', label: '创作', icon: '✎', leaves: [{ id: 'plan', label: '本周计划' }, { id: 'reuse', label: '客片复用' }, { id: 'published', label: '已发布' }] },
    { id: 'ops', label: '运营', icon: '◍', leaves: [{ id: 'b', label: 'B 端渠道' }, { id: 'c', label: 'C 端客资' }, { id: 'silent', label: '沉默预警' }] },
    { id: 'booking', label: '定档', icon: '✦', leaves: [{ id: 'pending', label: '待定档' }, { id: 'quote', label: '报价参考' }, { id: 'funnel', label: '漏斗' }] },
    { id: 'shoot', label: '拍摄', icon: '◉', leaves: [{ id: 'week', label: '本周档期' }, { id: 'prep', label: '准备清单' }, { id: 'conflict', label: '冲突检查' }] },
    { id: 'post', label: '后期', icon: '▤', leaves: [{ id: 'queue', label: '修图队列' }, { id: 'overdue', label: '超期' }, { id: 'archive', label: '归档检查' }, { id: 'backup', label: '备份' }, { id: 'reuse', label: '可复用' }] },
    { id: 'fund', label: '资金', icon: '¥', leaves: [{ id: 'collect', label: '催款' }, { id: 'aging', label: '应收账龄' }, { id: 'income', label: '本月营收' }] },
    { id: 'more', label: '更多', icon: '⚙', leaves: [{ id: 'review', label: '复盘' }, { id: 'settings', label: '设置' }, { id: 'sources', label: '数据源' }] }
  ];
  const GROUP_ALIAS = { content: 'create', intake: 'booking', deliver: 'post', assets: 'post' };
  const LEGACY_LABEL = { today: '今日', growth: '增长', leads: '客资', orders: '订单', cash: '现金', delivery: '后期', more: '更多' };
  const LEGACY = {
    today: { g: 'today', l: 'now' }, growth: { g: 'ops', l: 'b' }, leads: { g: 'ops', l: 'c' },
    orders: { g: 'booking', l: 'pending' }, cash: { g: 'fund', l: 'collect' },
    delivery: { g: 'post', l: 'queue' }, more: { g: 'more', l: 'settings' }
  };
  let ST = { g: 'today', l: 'now' };
  /* 2026-12-11：面板内容宽度分档（min(80%, 上限)）。宽表页给大上限、设置页给小上限；
     只影响 CSS 变量 --panel-w，实际宽度仍被 80% 夹住，不会因分档占满整屏。 */
  const PANEL_W = {
    'today/now': 980, 'today/preview': 940,
    'create/plan': 960, 'create/reuse': 960, 'create/published': 960,
    'ops/b': 1040, 'ops/c': 980, 'ops/silent': 900,
    'booking/pending': 1180, 'booking/quote': 920, 'booking/funnel': 900,
    'shoot/week': 1120, 'shoot/prep': 940, 'shoot/conflict': 900,
    'post/queue': 1240, 'post/overdue': 1040, 'post/archive': 920, 'post/backup': 900, 'post/reuse': 960,
    'fund/collect': 1240, 'fund/aging': 1040, 'fund/income': 960,
    'more/review': 980, 'more/settings': 820, 'more/sources': 860,
    'L:orders': 1280, 'L:cash': 1220, 'L:delivery': 1160, 'L:leads': 1120, 'L:growth': 1040, 'L:today': 980, 'L:more': 880
  };
  function panelWidthFor(k) { return PANEL_W[k] || 1100; }
  const SIZES_KEY = 'psh-panel-sizes-v2';
  let SIZES = {};
  try { SIZES = JSON.parse(localStorage.getItem(SIZES_KEY) || '{}') || {}; } catch (e) { SIZES = {}; }
  let PANELS = [];
  let ACTIVE = '';
  const isMobile = () => window.innerWidth < 900;
  const keyOf = (g, l) => g + '/' + l;
  const isLegacyKey = (k) => String(k).slice(0, 2) === 'L:';
  const normG = (g) => GROUP_ALIAS[g] || g;
  function navGroup(id) { const k = normG(id); return NAV.find((n) => n.id === k) || NAV[0]; }
  function activeGroup() {
    if (!ACTIVE) return 'today';
    if (isLegacyKey(ACTIVE)) { const m = LEGACY[ACTIVE.slice(2)]; return m ? m.g : 'today'; }
    return normG(ACTIVE.split('/')[0]);
  }
  /* 旧深链（deliver/queue）打开时 ACTIVE 保留旧 id，高亮要按归一化后的键比 */
  function activeKeyNorm() {
    if (!ACTIVE) return '';
    if (isLegacyKey(ACTIVE)) return ACTIVE;
    const p = String(ACTIVE).split('/');
    return normG(p[0]) + '/' + (p[1] || '');
  }
  function addDay(day, n) { const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); return localDay(d); }
  function railCount(id) {
    if (id === 'ops') { const r = (INQ().reminder && INQ().reminder.stats) || {}; const n = (r.b || 0) + (r.c || 0); return n ? String(n) : ''; }
    if (id === 'booking') { const n = O().filter((x) => !x.void && !depositPaid(x) && x.day && x.day < TODAY()).length; return n ? String(n) : ''; }
    if (id === 'shoot') { const lim = addDay(TODAY(), 14); const n = O().filter((x) => !x.void && x.day && x.day >= TODAY() && x.day <= lim).length; return n ? String(n) : ''; }
    if (id === 'post') return RET().length ? String(RET().length) : '';
    if (id === 'fund') return COLLECT().length ? String(COLLECT().length) : '';
    if (id === 'create') { const n = RET().filter((x) => /完成/.test(String(x.progress || ''))).length; return n ? String(n) : ''; }
    return '';
  }
  function panelTitle(k) {
    if (isLegacyKey(k)) { const v = k.slice(2); return '旧版明细 · ' + (LEGACY_LABEL[v] || v); }
    const parts = k.split('/'), grp = navGroup(parts[0]);
    const lf = grp.leaves.find((x) => x.id === parts[1]) || grp.leaves[0];
    return grp.label + ' › ' + lf.label;
  }
  function panelBodyFor(k) {
    if (isLegacyKey(k)) {
      const v = k.slice(2);
      const map = { today: viewToday, growth: viewGrowth, leads: viewLeads, orders: viewOrders, cash: viewCash, delivery: viewDelivery, more: viewMore };
      return (map[v] || viewToday)();
    }
    const parts = k.split('/');
    ST = { g: normG(parts[0]), l: parts[1] };
    return pageHtml();
  }
  function renderSide() {
    const el = $('#side'); if (!el) return;
    const cg = activeGroup();
    const ak = activeKeyNorm();
    el.innerHTML = '<div class="side-hd"><b>工作流</b><span>' + NAV.length + ' 段 · ' + NAV.reduce((a, n) => a + n.leaves.length, 0) + ' 项</span></div><div class="side-body">' + NAV.map((n) => {
      const subs = n.leaves.map((l) => {
        const k = keyOf(n.id, l.id);
        return '<button class="nav-l' + (k === ak ? ' on' : '') + '" data-open-key="' + k + '" type="button" title="' + esc(n.label + ' › ' + l.label) + '"><span class="lb">' + esc(l.label) + '</span><span class="dot"></span></button>';
      }).join('');
      return '<div class="nav-g' + (n.id === cg ? ' cur' : '') + '" data-grp="' + n.id + '">'
        + '<button class="g-t" data-open-key="' + keyOf(n.id, n.leaves[0].id) + '" type="button" title="' + esc(n.label) + '">'
        + '<span class="ic">' + n.icon + '</span><span>' + esc(n.label) + '</span><span class="n">' + railCount(n.id) + '</span></button>'
        + '<div class="nav-sub" role="group" aria-label="' + esc(n.label) + ' 子菜单">' + subs + '</div></div>';
    }).join('') + '</div>'
      + '<div class="side-foot"><button class="side-reload" id="reloadBtn" type="button" title="刷新页面：重载中台最新页面 / 快照；Host 代码更新仍需重载插件（Alt+R）" aria-label="刷新页面">⟳ 刷新页面</button></div>';
  }
  /* 2026-12-08 主理人：点菜单只留一个面板——上一个必须隐藏，禁止左右并排。
     以前是 deck 多面板（最多 3 个并列），点新菜单会把新面板挤到旁边，
     两个页面同时出现，注意力被分走。现在进来前先清空，只装当前这一个。 */
  function openPanel(k) {
    if (!k) return;
    VERSION_PAGE = false;
    try { resetAllMax(); } catch (e) { /* 早期调用忽略 */ }
    PANELS = [k];
    ACTIVE = k;
    VIEW = isLegacyKey(k) ? k.slice(2) : 'stage';
    if (!isLegacyKey(k)) { const p = k.split('/'); ST = { g: normG(p[0]), l: p[1] }; }
    closeDrawer(); closeSide();
    render();
    try { history.replaceState(null, '', '#/' + k); } catch (e) { /* file:// 下可能受限 */ }
  }
  function closePanel(k) {
    try { resetAllMax(); } catch (e) { /* 早期调用忽略 */ }
    const idx = PANELS.indexOf(k);
    if (idx === -1) return;
    PANELS.splice(idx, 1);
    if (!PANELS.length) PANELS.push(keyOf('today', 'now'));
    if (ACTIVE === k) ACTIVE = PANELS[PANELS.length - 1];
    render();
  }
  function resetPanel(k) { delete SIZES[k]; try { localStorage.setItem(SIZES_KEY, JSON.stringify(SIZES)); } catch (e) { } render(); }
  function layoutDeck() {
    const deck = $('#deck'); if (!deck) return;
    const panels = $$('#deck .panel'); if (!panels.length) return;
    /* 2026-12-09 主理人：子面板（今日预览等）宽高都必须随整个中台自适应，不再用固定 px。
       宽度交给 CSS 的 .panel{width:100%;max-width:100%;min-width:0}；
       高度默认交给 CSS 的 align-items:stretch（自动铺满工作区），
       只有用户拖过高度（SIZES[key].h）才写内联 px。
       好处：宿主侧栏展开/收起、窗口缩放、iframe 变宽，面板都实时跟着变，
       也不会再出现「面板算出来的高度比自己所在的容器还高 → 多一条竖向滚动条」。 */
    panels.forEach((p) => {
      const s = SIZES[p.dataset.key] || {};
      /* 2026-12-11 改口径：宽度=min(80%, 页型上限)，由 CSS 算；这里只写页型上限变量。 */
      p.style.setProperty('--panel-w', panelWidthFor(p.dataset.key) + 'px');
      if (p.style.width) p.style.width = '';
      /* 默认高度内容化且 ≤80vh；用户手动拖过高度的面板解除上限，拖拽功能不因 80vh 失效 */
      const maxH = Math.round(innerHeight * 0.8);
      if (s.h) { p.style.height = Math.max(220, Math.min(s.h, 2000)) + 'px'; p.style.maxHeight = 'none'; }
      else { if (p.style.height) p.style.height = ''; p.style.maxHeight = ''; }
    });
  }
  function renderDeck() {
    const deck = $('#deck'); if (!deck) return;
    if (!PANELS.length) PANELS.push(keyOf('today', 'now'));
    if (!ACTIVE || PANELS.indexOf(ACTIVE) === -1) ACTIVE = PANELS[PANELS.length - 1];
    deck.innerHTML = PANELS.map((k) => {
      return '<article class="panel' + (k === ACTIVE ? ' on' : '') + '" data-key="' + esc(k) + '" tabindex="0">'
        + '<header class="panel-h"><span class="t">' + esc(panelTitle(k)).replace(' › ', ' <i>›</i> ') + '</span><span class="sp"></span>'
        + '<button class="hb" data-reset="' + esc(k) + '" type="button" title="复位高度">复位</button>'
        + '</header><div class="panel-b">' + panelBodyFor(k) + '</div>'
        + '<span class="rz rz-s" title="拖动调高"></span>'
        + '</article>';
    }).join('');
    layoutDeck();
    try {
      requestAnimationFrame(() => {
        const dk = $('#deck'), ap = $('#deck .panel.on');
        if (!dk || !ap) return;
        const prev = dk.style.scrollBehavior;
        dk.style.scrollBehavior = 'auto';
        const delta = ap.getBoundingClientRect().left - dk.getBoundingClientRect().left;
        if (Math.abs(delta) > 4) dk.scrollLeft = Math.max(0, dk.scrollLeft + delta - 8);
        dk.style.scrollBehavior = prev;
      });
    } catch (e) { }
    $$('#deck .panel').forEach((p) => p.addEventListener('focus', () => { if (ACTIVE !== p.dataset.key) { ACTIVE = p.dataset.key; renderSide(); $$('#deck .panel').forEach((x) => x.classList.toggle('on', x.dataset.key === ACTIVE)); } }));
    $$('table.psh tr[data-order], table.psh tr[data-retouch], table.psh tr[data-lead], table.psh tr[data-channel]').forEach((tr) => tr.tabIndex = 0);
  }
  function closeSide() { const s = $('#side'), sc = $('#sideScrim'); if (s) unmax(s); if (s) s.classList.remove('open'); if (sc) sc.classList.remove('open'); }
  function toggleSide() { const s = $('#side'), sc = $('#sideScrim'); if (!s) return; s.classList.toggle('open'); if (sc) sc.classList.toggle('open'); }
  function crumbHtml() {
    if (!ACTIVE) return '<span>工作流</span>';
    const parts = isLegacyKey(ACTIVE) ? ['旧版明细', LEGACY_LABEL[ACTIVE.slice(2)] || ACTIVE.slice(2)] : (function () { const p = ACTIVE.split('/'), g = navGroup(p[0]); const lf = g.leaves.find((x) => x.id === p[1]) || g.leaves[0]; return [g.label, lf.label]; })();
    return '<span>工作流</span><span class="sep">›</span><b>' + esc(parts[0]) + '</b><span class="sep">›</span><span>' + esc(parts[1]) + '</span>'
      + (isLegacyKey(ACTIVE) ? '<button class="back" data-back type="button">← 返回</button>' : '');
  }

  function navGo(g, l) {
    const grp = navGroup(g);
    openPanel(keyOf(grp.id, grp.leaves.some((x) => x.id === l) ? l : grp.leaves[0].id));
  }

  /* ---------------- 阶段页四段式组件 ---------------- */
  function stagePage(title, q, cards) {
    return '<div class="view-head"><h1>' + esc(title) + '</h1><p>' + esc(q) + '</p></div><div class="stg-grid">' + cards.join('') + '</div>';
  }
  function sc(no, title, sub, cnt, cls, body) {
    return '<section class="stg-card ' + (cls || '') + '"><div class="h"><span class="no">' + no + '</span><span class="t">' + esc(title) + '</span><span class="s">' + esc(sub) + '</span><span class="c' + (cls === 'gap' ? ' hot' : '') + '">' + (cnt == null ? '' : cnt) + '</span></div>' + body + '</section>';
  }
  function srow(tag, tagCls, title, sub, attrs) {
    return '<button class="q-row" ' + (attrs || '') + ' type="button"><span class="q-tag ' + tagCls + '">' + tag + '</span><span style="min-width:0"><span class="q-title">' + title + '</span><span class="q-sub">' + sub + '</span></span><span class="q-go">›</span></button>';
  }
  function gapRow(k, v) { return '<div class="list-row"><span class="name">' + esc(k) + '</span><span class="note">' + esc(v) + '</span></div>'; }
  function jumpBar(items) { return '<div class="d-actions" style="margin-top:10px">' + items.map((x) => '<button class="btn" data-view="' + x[1] + '" type="button">' + esc(x[0]) + '</button>').join('') + '</div>'; }


  const O = () => (SNAP && SNAP.orders) || [];
  const CH = () => (SNAP && SNAP.growth && SNAP.growth.channels) || [];
  const LEADS = () => (SNAP && SNAP.inquiry && SNAP.inquiry.all) || [];
  const RET = () => (SNAP && SNAP.retouchAll) || [];
  /* 交付日：约定优先；没约定按档期+品类推算。完成/归档不再进超期。 */
  const retActive = (x) => !!(x && x.active !== false && x.retouchApplicable !== false && !x.pendingShoot && !x.done && !x.archived);
  const retDueText = (x) => {
    if (!x || !x.due) return '交付日未定';
    return (x.due_source === 'promise' ? '约定 ' : '推算 ') + md(x.due);
  };
  const retLeftText = (x) => {
    const d = x && x.due_in_days;
    if (d == null) return '—';
    if (d < 0) return '已过 ' + Math.abs(d) + ' 天';
    if (d === 0) return '今天到期';
    return '还有 ' + d + ' 天';
  };
  const retTone = (x) => {
    const d = x && x.due_in_days;
    if (d == null) return '';
    return d < 0 ? 'coral' : (d <= 7 ? 'gold' : '');
  };
  /* 渠道欠款：口径见独立复算文档
     已过档期 + 未结清 + 成交价；按订单「下单/推荐」原文精确匹配，不合并别名（别名合并另算）。
     ⚠ 表头必须标「估算 · 未对账」：自由文本可能漏/重，打电话前先核一单。 */
  function channelDebt(limit) {
    const t = TODAY();
    const map = {};
    O().forEach((x) => {
      if (x.void || !x.day || x.day >= t || x.free) return;
      const bal = orderOutstanding(x);
      if (!(bal > 0)) return;
      const k = String(x.ref || '').trim();
      if (!k) return;
      if (!map[k]) map[k] = { name: k, n: 0, amount: 0 };
      map[k].n += 1;
      map[k].amount += bal;
    });
    const all = Object.keys(map).map((k) => map[k]).sort((a, b) => b.amount - a.amount);
    const rows = all.slice(0, limit || 5);
    return { all: all, rows: rows, total: all.reduce((s, x) => s + x.amount, 0), n: all.reduce((s, x) => s + x.n, 0), top: rows.reduce((s, x) => s + x.amount, 0), topN: rows.reduce((s, x) => s + x.n, 0) };
  }
  const COLLECT = () => (SNAP && SNAP.actions && (SNAP.actions.collectAll || SNAP.actions.collect)) || [];
  const CORE = () => (SNAP && SNAP.core) || {};
  const GROW = () => (SNAP && SNAP.growth) || {};
  const INQ = () => (SNAP && SNAP.inquiry) || {};
  const TODAY = () => (SNAP && SNAP.today) || new Date().toISOString().slice(0, 10);
  const byId = (arr, id) => arr.find((x) => String(x.id) === String(id) || String(x.recordId) === String(id));
  /* 应收口径唯一真源在 collect.py：orders[].outstanding = 成交价 − 已收定金（退单/免单/已结清=0）。
     这里只做旧快照兼容兜底，不另立一套业务规则（issue #1-01/02/03）。 */
  const orderOutstanding = (o) => {
    if (!o || o.void || o.free || o.settled) return 0;
    if (o.outstanding != null) return Math.max(0, Number(o.outstanding) || 0);
    if (String(o.pay || '').indexOf('未付定金') >= 0) return Math.max(0, Number(o.price) || 0);
    return Math.max(0, (Number(o.price) || 0) - (Number(o.deposit) || 0));
  };
  const depositPaid = (o) => {
    if (!o) return false;
    if (o.void) return false;
    if (o.free) return true;
    if (o.settled) return true;
    /* 已付全款：未收部分 0（upcoming 行不一定带 settled，但带 outstanding） */
    if (o.outstanding != null) return Number(o.outstanding) <= 0 || Number(o.receivedDeposit) > 0;
    if (o.receivedDeposit != null) return Number(o.receivedDeposit) > 0;
    return (Number(o.deposit) || 0) > 0;
  };
  /* 咨询人数按快照当天推导本年/上年，跨年不写死年份（issue #1-11）。 */
  const inqYearPair = () => {
    const y = Number(String(TODAY()).slice(0, 4)) || new Date().getFullYear();
    return { cur: String(y), prev: String(y - 1) };
  };
  /* 缺口文案：永远不出现负数（issue #1-13）。 */
  const gapLabel = (gap, over) => {
    const g = Math.max(0, Number(gap) || 0);
    const o = Math.max(0, Number(over) || 0);
    if (g) return '缺 ' + g + ' 场';
    if (o) return '超额 ' + o + ' 场';
    return '刚好达标';
  };
  /* 完整日期 + 时间（旧快照提示用，issue #1-04）。 */
  const stampFull = (v) => {
    const s = String(v || '');
    const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(s);
    return m ? (m[1] + ' ' + m[2]) : (s ? s.slice(0, 16) : '未知时间');
  };

  /* ------------------------------------------------ 催图 / 催款（两个独立端口）
     ⚠️ 开源版：下面是**演示数据**（人名 / wxid / 订单号全部是假值，示例·X 开头），
     只用来让面板有东西可点。真实数据由 collect.py 从你自己的飞书 Base 拉取。
       · 催图 = 聊天里还在等他交图 / 等他重传的人；只列真待办，不代写话术
       · 催款 = 这几位对应的飞书订单还没结清的余额；金额实时从快照算，
                订单结清或付款状态一变，这里自动减人，不会留旧账。 */
  const CHASE = {
    at: '示例数据',
    photos: [
      {
        name: '示例·周先生（新郎）',
        wxid: 'demo_user_0002',
        orderId: 'demo-order-1',
        sub: '示例婚礼 · 金额见订单',
        todo: '示例：精修还没挑；挑完先发他看一眼',
        last: '示例：他说「挑完麻烦给我看一下」'
      },
      {
        name: '示例·林女士（新娘）',
        wxid: 'demo_user_0001',
        orderId: 'demo-order-2',
        sub: '示例婚礼 · 金额见订单',
        todo: '示例：网盘已发，答应换一个网盘重传',
        last: '示例：她问「可以换网盘吗」，你答「我重新传一下」'
      }
    ],
    money: [
      {
        name: '示例·赵先生',
        wxid: 'demo_user_0003',
        orderId: 'demo-order-3',
        todo: '示例：飞书还是「未付定金 · 拍完结款」；先核一句结了没'
      },
      {
        name: '示例·周先生（新郎）',
        wxid: 'demo_user_0002',
        orderId: 'demo-order-1',
        todo: '示例：婚礼余款，交片时一起收'
      },
      {
        name: '示例·林女士（新娘）',
        wxid: 'demo_user_0001',
        orderId: 'demo-order-2',
        todo: '示例：付款状态没填，先确认付了没有'
      }
    ]
  };

  function chasePhotoRows() {
    return CHASE.photos.filter((x) => !x.done);
  }

  function chaseMoneyRows() {
    return CHASE.money
      .map((x) => {
        const o = byId(O(), x.orderId) || {};
        const outstanding = orderOutstanding(o);
        return Object.assign({}, x, { order: o, outstanding });
      })
      .filter((x) => x.order.id && !x.order.void && !x.order.settled && x.outstanding > 0);
  }

  function chaseCopyText(kind, i) {
    if (kind === 'photo') {
      const x = chasePhotoRows()[i];
      if (!x) return '';
      const o = byId(O(), x.orderId) || {};
      const age = days(o.day || '', TODAY());
      return '催图 · ' + x.name + '（' + x.wxid + '）· ' + (x.sub || '') +
        (age == null ? '' : ' · 已 ' + age + ' 天') + '\n要做：' + x.todo + '\n最后：' + x.last;
    }
    const x = chaseMoneyRows()[i];
    if (!x) return '';
    const o = x.order;
    return '催款 · ' + x.name + '（' + x.wxid + '）· 余款 ' + moneyExact(x.outstanding) +
      '\n订单：' + (o.day || '') + ' ' + (o.category || '') + ' · 成交 ' + moneyExact(o.price) +
      ' · 定金 ' + moneyExact(o.deposit) + ' · ' + (o.pay || '付款状态未填') +
      '\n要做：' + x.todo;
  }

  function openChase(kind) {
    const isPhoto = kind === 'photo';
    const photos = chasePhotoRows();
    const money = chaseMoneyRows();
    const title = (isPhoto ? '催图 · ' : '催款 · ') + (isPhoto ? photos.length + ' 人' : money.length + ' 单');
    const body = `<div class="d-note">截至 ${esc(CHASE.at)} · ${isPhoto ? '微信聊天里还在等你图的人' : '这几位对应的飞书订单还没结清（余款 = 成交价 − 定金）'}</div>
      <div class="chase-list">${
        isPhoto
          ? photos.map((x, i) => {
              const o = byId(O(), x.orderId) || {};
              const age = days(o.day || '', TODAY());
              return `<div class="chase-item">
                <div class="ci-top"><span class="ci-name">${esc(x.name)}</span><span class="ci-id">${esc(x.wxid)}</span><span class="ci-age">${age == null ? '—' : '已 ' + age + ' 天'}</span></div>
                <div class="ci-sub">${esc(x.sub || '')}${o.pay ? ' · ' + esc(o.pay) : ''}</div>
                <div class="ci-do">要做：${esc(x.todo)}</div>
                <div class="ci-last">最后：${esc(x.last)}</div>
                <div class="ci-acts"><button class="btn" data-order="${esc(x.orderId)}">看订单</button><button class="btn" data-chase-copy="photo:${i}">复制待办</button><button class="btn" data-copy-wx="${esc(x.wxid)}">复制微信号</button></div>
              </div>`;
            }).join('')
          : money.map((x, i) => {
              const o = x.order;
              const age = days(o.day || '', TODAY());
              return `<div class="chase-item">
                <div class="ci-top"><span class="ci-name">${esc(x.name)}</span><span class="ci-id">${esc(x.wxid)}</span><span class="ci-age">${age == null ? '—' : '已 ' + age + ' 天'}</span></div>
                <div class="ci-money">${moneyExact(x.outstanding)}</div>
                <div class="ci-sub">${esc(o.day || '')} · ${esc(o.category || '')} · 成交 ${moneyExact(o.price)} · 定金 ${moneyExact(o.deposit)} · ${esc(o.pay || '付款状态未填')}</div>
                <div class="ci-do">要做：${esc(x.todo)}</div>
                <div class="ci-acts"><button class="btn" data-order="${esc(o.id)}">看订单</button><button class="btn" data-chase-copy="money:${i}">复制待办</button><button class="btn" data-copy-wx="${esc(x.wxid)}">复制微信号</button></div>
              </div>`;
            }).join('')
      }${(isPhoto ? photos : money).length ? '' : empty(isPhoto ? '没有人在等图' : '没有未结清的')}</div>
      <div class="d-note">这里只列待办，不代发微信；发不发、怎么说由你定。</div>`;
    openDrawer(title, isPhoto ? 'CHASE · PHOTO' : 'CHASE · MONEY', body);
  }

  /* ------------------------------------------------ P0 级目标（示例占位）
     示例占位，开源版不含个人目标 / 法务 / 财务信息。
     想换成自己的目标：直接改这段（或把整块 UI 删掉）。
     倒计时终点只是示例日期，与任何真实期限无关。 */
  const P0 = {
    goalStart: '2027-01-01',
    goalEnd: '2027-12-31',
    steps: [
      { when: '示例', what: '把年度目标拆成季度进度', small: '示例步骤：按自己的经营节奏改这里' },
      { when: '示例', what: '每月核对一次完成度', small: '示例步骤：占位文案，不含真实目标' },
      { when: '示例', what: '年底复盘并调整下一年', small: '示例步骤：占位文案' }
    ]
  };

  function p0Days() {
    return days(TODAY(), P0.goalEnd);
  }

  function openP0() {
    const d = p0Days();
    const steps = P0.steps.map((s) => `<div class="p0-step"><span class="when">${esc(s.when)}</span><span class="what">${esc(s.what)}<small>${esc(s.small)}</small></span></div>`).join('');
    const body = `<div class="d-big" style="font-size:calc(22px * var(--fs,1));color:var(--hot)">距 2027-12-31 ${d == null ? '—' : d + ' 天'}</div>
      <div class="d-note">示例目标：年度净额 50 万 · 距 2027-12-31 还有 ${d == null ? '—' : d} 天</div>
      <div class="kv"><span>P0 级目标</span><b>示例：年度净额目标</b></div>
      <div class="kv"><span>期限</span><b>2027-12-31（示例日期）</b></div>
      <div class="p0-steps">${steps}</div>
      <div class="d-note">示例占位：开源版不含个人目标；换成你自己的目标改 P0 这一段。</div>`;
    openDrawer('P0 级目标（示例）', 'P0 · 示例', body);
  }

  async function api(endpoint, payload) {
    const res = await fetch('/api/photo-studio-hub', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload === undefined ? { endpoint } : { endpoint, payload })
    });
    let body = null;
    try { body = await res.json(); } catch (e) { throw new Error('HTTP ' + res.status); }
    if (!res.ok || !body || body.ok !== true) {
      throw new Error((body && body.error && body.error.message) || ('HTTP ' + res.status));
    }
    return body.value;
  }

  /* ------------------------------------------------ 跳到微信客资页（同一插件的第二个 main） */
  function openWechat() {
    try { window.parent.postMessage({ type: 'psh:open-wechat' }, '*'); } catch (e) {}
    if (window.parent === window) toast('当前不在控制台里：从左侧栏「微信客资」打开');
  }

  /* ------------------------------------------------ 主题 */
  /* 毛玻璃参数：与主题分开存，glass 主题共用；由 deck 的滑杆经 postMessage 写回 */
  const GLASS_KEY = 'psh-glass:v2'; /* v2：2026-12-09 重置为主理人原来的 4%/40px（v1 被误触成 46%） */
  const GLASS_DEFAULTS = { alpha: 4, blur: 2 }; /* 主理人的驾驶舱玻璃：4% 透明度 / 2px 模糊 */
  function readGlass() {
    try {
      const raw = localStorage.getItem(GLASS_KEY);
      if (!raw) return { ...GLASS_DEFAULTS };
      const v = JSON.parse(raw) || {};
      const a = Number(v.alpha), b = Number(v.blur);
      return {
        alpha: Math.round(Math.min(100, Math.max(0, Number.isFinite(a) ? a : GLASS_DEFAULTS.alpha))),
        blur: Math.round(Math.min(60, Math.max(0, Number.isFinite(b) ? b : GLASS_DEFAULTS.blur))),
      };
    } catch (e) { return { ...GLASS_DEFAULTS }; }
  }
  let GLASS = readGlass();

  /* 玻璃特效开关：关掉后整页去掉 backdrop-filter 与固定背景图（只留纯色底）。
     目的：A/B 验证毛玻璃主题对 GPU 的贡献；主题色、布局、数据都不变。 */
  const GLASS_OFF_KEY = 'psh-glass-off';
  let GLASS_OFF = false;
  try { GLASS_OFF = localStorage.getItem(GLASS_OFF_KEY) === '1'; } catch (e) { }
  function applyGlassOff() {
    document.documentElement.classList.toggle('glass-off', GLASS_OFF);
    const b = document.getElementById('glassBtn');
    if (b) {
      b.setAttribute('aria-pressed', GLASS_OFF ? 'false' : 'true');
      b.innerHTML = GLASS_OFF ? '<span>◑</span>玻璃已关' : '<span>◐</span>玻璃';
    }
  }
  function setGlassOff(v) {
    GLASS_OFF = !!v;
    try { localStorage.setItem(GLASS_OFF_KEY, GLASS_OFF ? '1' : '0'); } catch (e) { }
    applyGlassOff();
  }
  function setGlass(patch) {
    const a = Number(patch && patch.alpha), b = Number(patch && patch.blur);
    GLASS = {
      alpha: Math.round(Math.min(100, Math.max(0, Number.isFinite(a) ? a : GLASS.alpha))),
      blur: Math.round(Math.min(60, Math.max(0, Number.isFinite(b) ? b : GLASS.blur))),
    };
    try { localStorage.setItem(GLASS_KEY, JSON.stringify(GLASS)); } catch (e) {}
  }
  function setTheme(name) {
    if (DECK_THEME_IDS.indexOf(name) < 0) name = DECK_THEME_DEFAULT;
    THEME = name;
    document.documentElement.dataset.theme = name;
    try { localStorage.setItem('psh-theme', name); } catch (e) {}
    $$('.theme-dot').forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === name));
    syncDeckTheme(name);
  }
  function syncDeckType(next) {
    const f = deckFrame();
    if (f && DECK_READY && f.contentWindow) {
      try { f.contentWindow.postMessage({ __pshHost: true, type: 'type', state: next || TYPE }, '*'); } catch (e) {}
    }
  }
  function setType(next) {
    TYPE = TypeKit.normalize(next);
    if (!SELFTEST_MODE) TypeKit.save(TYPE);
    TypeKit.apply(TYPE, true);
    syncDeckType(TYPE);
  }

  /* ============================================================
     三维链路舱 · 宿主（同一页面、同一快照、同一主题）
     挂载点：#cdHost / #cdFrame（iframe，独立 CSS 作用域，srcdoc 内嵌）
     入口：控制台顶栏「链路舱」；默认首屏就是链路舱
     状态同步：主页面算好模块 → 注入 iframe；iframe 只把动作 postMessage 回来
     ============================================================ */
  let MODE = 'deck';
  let DECK_ROUTE = { node: '', tab: '' };
  let LAST_DECK = { node: '', tab: '' };
  let DECK_READY = false;

  function deckDocument() {
    const boot = {
      modules: deckModules(),
      meta: deckMeta(),
      theme: THEME,
      defaultTheme: DECK_THEME_DEFAULT,
      glass: GLASS,
      type: TYPE,
      route: DECK_ROUTE,
    };
    const json = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return String(DECK_HTML).replace('/*__DECK_BOOT__*/null', json);
  }
  function deckFrame() { return $('#cdFrame'); }
  function syncDeckTheme(name) {
    const f = deckFrame();
    if (f && DECK_READY && f.contentWindow) {
      try { f.contentWindow.postMessage({ __pshHost: true, type: 'theme', theme: name }, '*'); } catch (e) {}
    }
  }
  function syncUrlDeck() {
    if (new URLSearchParams(location.search).get('selftest') === '1') return;
    try {
      const u = new URL(location.href);
      if (MODE === 'deck') {
        u.searchParams.set('deck', '1');
        if (DECK_ROUTE.node) u.searchParams.set('node', DECK_ROUTE.node); else u.searchParams.delete('node');
        if (DECK_ROUTE.tab) u.searchParams.set('tab', DECK_ROUTE.tab); else u.searchParams.delete('tab');
      } else {
        u.searchParams.delete('deck'); u.searchParams.delete('node'); u.searchParams.delete('tab');
      }
      history.replaceState(null, '', u);
    } catch (e) {}
  }
  /* ---------------- 右上统一动作组（2026-12-11） ----------------
     父文档固定按钮组：工作台与三维驾驶舱（iframe）共用，z-index 93 > cdHost 60。
     主题走旧 .theme-dot 委托；AI 走 #aiBtn；刷新走 doRefresh()；
     只有「模式切换 / 主题面板开合」需要这几行新增逻辑。 */
  function syncActMode() {
    const btn = $('#actModeBtn');
    if (!btn) return;
    const deck = MODE === 'deck';
    btn.classList.toggle('on', deck);
    btn.setAttribute('aria-pressed', deck ? 'true' : 'false');
    btn.setAttribute('aria-label', deck ? '回到工作台' : '打开三维驾驶舱');
    btn.title = deck ? '回到工作台（当前：三维驾驶舱）' : '打开三维驾驶舱（当前：工作台）';
    const ico = btn.querySelector('.act-mode-ico');
    if (ico) ico.textContent = deck ? '▣' : '◈';
  }
  function toggleDeckMode() {
    if (MODE === 'deck') leaveDeck('', '');
    else enterDeck('', '');
  }
  /* ---------------- AI 光球拖动（2026-12-11） ----------------
     主理人：浮在上面的只留 AI 光球，而且光球要能随便移动。规则：
     pointer 拖动 ≥4px 才算拖；拖动后不触发 click（有抑制标志）；位置夹在视口内（边距 16px），
     resize 自动夹回；位置存 localStorage；双击/右键复位到右下角；键盘 focus / 点击打开抽屉不变。 */
  const FAB_POS_KEY = 'psh-ai-fab-pos';
  let FAB_DRAG = null, FAB_JUST_DRAGGED = false;
  /* 2026-12-11 主理人：电脑端长按 Agent 光球语音输入（手机端已有；桌面更轻）。
     550ms 长按 → 录音；>4px 仍是拖动；短按仍开抽屉；长按后 700ms 吞 click。 */
  const FAB_LONGPRESS_MS = 550, FAB_CLICK_SWALLOW_MS = 700, ASR_ENDPOINT = 'asr', ASR_TIMEOUT_MS = 15000;
  let FAB_LONGPRESS_TIMER = null, FAB_VOICE = null, FAB_CLICK_BLOCK_UNTIL = 0;

  /* 2026-12-11 主理人：⌘R 在 DSH 宿主里没反应 → 顶栏「刷新页面」按钮 + Alt+R。
     防连点；location.reload 被拦则 cache-bust 跳转兜底；测试用 __PSH_TEST_RELOAD__ 打桩。 */
  let RELOADING = false;
  function reloadPage() {
    if (RELOADING) { toast('正在刷新中台页面…'); return; }
    RELOADING = true;
    const btn = $('#reloadBtn'); if (btn) btn.disabled = true;
    if (typeof window.__PSH_TEST_RELOAD__ === 'function') {
      window.__PSH_RELOAD_COUNT__ = (window.__PSH_RELOAD_COUNT__ || 0) + 1;
      window.__PSH_TEST_RELOAD__();
      toast('刷新页面（测试桩）');
      setTimeout(() => { RELOADING = false; if (btn) btn.disabled = false; }, 450);
      return;
    }
    toast('正在刷新中台页面…（Host 代码更新仍需重载插件）');
    setTimeout(() => {
      try { location.reload(); } catch (e) { /* 被拦走兜底 */ }
      setTimeout(() => {
        try {
          const u = new URL(location.href);
          u.searchParams.set('reload', String(Date.now()));
          location.replace(u.toString());
        } catch (e) { /* file:// 等场景忽略 */ }
        setTimeout(() => {
          RELOADING = false; if (btn) btn.disabled = false;
          toast('刷新被拦住了：请手动按 ⌘R，或在插件页重载', { error: true });
        }, 1500);
      }, 1000);
    }, 260);
  }
  /* 驾驶舱 HUD 也加一个「刷新页面」：只由工作台父文档注入，不改 deck.js/deck.css。
     srcdoc 同源可直接改 contentDocument；load 事件兜底重复注入。 */
  function ensureDeckReloadBtn() {
    try {
      const f = deckFrame(); const d = f && f.contentDocument;
      if (!d) return;
      const tools = d.querySelector('.tools');
      if (!tools || tools.querySelector('#deckReloadBtn')) return;
      const b = d.createElement('button');
      b.type = 'button'; b.id = 'deckReloadBtn'; b.className = 'tbtn';
      b.title = '刷新页面：重载中台最新 console.html / 快照；Host 代码更新仍需重载插件（Alt+R）';
      b.setAttribute('aria-label', '刷新页面');
      b.textContent = '⟳';
      b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); reloadPage(); });
      tools.appendChild(b);
    } catch (e) { /* 跨域/未就绪忽略 */ }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
      fr.onerror = () => reject(new Error('音频编码失败'));
      fr.readAsDataURL(blob);
    });
  }
  function withTimeout(p, ms) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('ASR 超时（' + Math.round(ms / 1000) + 's）')), ms);
      p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }
  function voiceReset() {
    const p = $('#voicePop'); if (p) p.hidden = true;
    ['#voiceSayWrap', '#voiceActs', '#voiceErr'].forEach((sel) => { const el = $(sel); if (el) el.hidden = true; });
    const retry = $('[data-voice-act="retry"]'); if (retry) retry.hidden = true;
    const copy = $('[data-voice-act="copy"]'), search = $('[data-voice-act="search"]');
    if (copy) copy.hidden = false; if (search) search.hidden = false;
    const st = $('#voiceStatus'); if (st) st.textContent = '正在听…（松手结束）';
  }
  function voiceListening() { voiceReset(); const p = $('#voicePop'); if (p) p.hidden = false; }
  function voiceBusy(t) { const p = $('#voicePop'); if (p) p.hidden = false; const st = $('#voiceStatus'); if (st) st.textContent = t; const acts = $('#voiceActs'); if (acts) acts.hidden = true; const err = $('#voiceErr'); if (err) err.hidden = true; }
  function voiceResult(text) {
    const p = $('#voicePop'); if (p) p.hidden = false;
    const st = $('#voiceStatus'); if (st) st.textContent = '识别完成';
    const say = $('#voiceSay'); if (say) say.textContent = text;
    const wrap = $('#voiceSayWrap'); if (wrap) wrap.hidden = false;
    const acts = $('#voiceActs'); if (acts) acts.hidden = false;
    const err = $('#voiceErr'); if (err) err.hidden = true;
    const retry = $('[data-voice-act="retry"]'); if (retry) retry.hidden = true;
    const copy = $('[data-voice-act="copy"]'), search = $('[data-voice-act="search"]');
    if (copy) copy.hidden = false; if (search) search.hidden = false;
  }
  function voiceError(msg) {
    const p = $('#voicePop'); if (p) p.hidden = false;
    const say = $('#voiceSay'); if (say) say.textContent = '';
    const st = $('#voiceStatus'); if (st) st.textContent = '语音输入失败';
    const err = $('#voiceErr'); if (err) { err.hidden = false; err.textContent = msg; }
    const wrap = $('#voiceSayWrap'); if (wrap) wrap.hidden = true;
    const acts = $('#voiceActs'); if (acts) acts.hidden = false;
    const retry = $('[data-voice-act="retry"]'); if (retry) retry.hidden = false;
    const copy = $('[data-voice-act="copy"]'), search = $('[data-voice-act="search"]');
    if (copy) copy.hidden = true; if (search) search.hidden = true;
  }
  function startVoiceCapture() {
    if (FAB_VOICE) return;
    FAB_CLICK_BLOCK_UNTIL = Date.now() + FAB_CLICK_SWALLOW_MS;
    voiceListening();
    if (window.__PSH_TEST_ASR__) { FAB_VOICE = { test: true }; return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      voiceError('当前环境不支持录音（需要麦克风权限 + MediaRecorder）'); return;
    }
    FAB_VOICE = { test: false, chunks: [], rec: null, stream: null };
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      if (!FAB_VOICE) { stream.getTracks().forEach((t) => t.stop()); return; }
      FAB_VOICE.stream = stream;
      let mime = '';
      ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].forEach((m) => { if (!mime && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) mime = m; });
      let rec;
      try { rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream); } catch (e) { stream.getTracks().forEach((t) => t.stop()); FAB_VOICE = null; voiceError('录音启动失败：' + e.message); return; }
      FAB_VOICE.rec = rec;
      rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) FAB_VOICE.chunks.push(ev.data); };
      rec.start();
    }).catch((err) => { FAB_VOICE = null; voiceError('麦克风不可用或权限被拒：' + ((err && err.message) || err)); });
  }
  function stopVoiceCapture() {
    const v = FAB_VOICE; if (!v) return;
    if (v.test) {
      FAB_VOICE = null; voiceBusy('识别中…');
      Promise.resolve().then(() => window.__PSH_TEST_ASR__())
        .then((r) => { if (!r || !r.text) throw new Error('ASR 无结果'); voiceResult(r.text); })
        .catch((e) => voiceError('识别失败：' + ((e && e.message) || e)));
      return;
    }
    FAB_VOICE = null;
    const finish = () => { if (v.stream) v.stream.getTracks().forEach((t) => t.stop()); };
    if (!v.rec || v.rec.state === 'inactive') { finish(); voiceError('录音未开始，请重试'); return; }
    v.rec.onstop = async () => {
      try {
        const blob = new Blob(v.chunks, { type: v.rec.mimeType || 'audio/webm' });
        voiceBusy('识别中…');
        const b64 = await blobToBase64(blob);
        const res = await withTimeout(api(ASR_ENDPOINT, { audioBase64: b64, mime: blob.type || 'audio/webm' }), ASR_TIMEOUT_MS);
        if (!res || !res.text) throw new Error('ASR 无结果');
        voiceResult(res.text);
      } catch (e) { voiceError('识别失败：' + ((e && e.message) || e)); } finally { finish(); }
    };
    try { v.rec.stop(); } catch (e) { finish(); voiceError('停止录音失败：' + e.message); }
  }
  function fabClamp(x, y) {
    const fab = $('#aiFab');
    if (!fab) return { x: x, y: y };
    const r = fab.getBoundingClientRect();
    const w = r.width || 72, h = r.height || 72, M = 16;
    return { x: Math.round(Math.min(Math.max(x, M), Math.max(M, innerWidth - w - M))), y: Math.round(Math.min(Math.max(y, M), Math.max(M, innerHeight - h - M))) };
  }
  function fabApply(x, y) {
    const fab = $('#aiFab');
    if (!fab) return;
    const p = fabClamp(x, y);
    fab.style.left = p.x + 'px'; fab.style.top = p.y + 'px';
    fab.style.right = 'auto'; fab.style.bottom = 'auto';
    return p;
  }
  function fabSave() {
    const fab = $('#aiFab');
    if (!fab || !fab.style.left) return;
    try { localStorage.setItem(FAB_POS_KEY, JSON.stringify({ x: parseFloat(fab.style.left) || 0, y: parseFloat(fab.style.top) || 0 })); } catch (e) { /* ignore */ }
  }
  function fabReset() {
    const fab = $('#aiFab');
    if (!fab) return;
    fab.style.left = ''; fab.style.top = ''; fab.style.right = ''; fab.style.bottom = '';
    try { localStorage.removeItem(FAB_POS_KEY); } catch (e) { /* ignore */ }
  }
  function initAiFabDrag() {
    const fab = $('#aiFab');
    if (!fab) return;
    try { const saved = JSON.parse(localStorage.getItem(FAB_POS_KEY) || 'null'); if (saved && isFinite(saved.x) && isFinite(saved.y)) fabApply(saved.x, saved.y); } catch (e) { /* ignore */ }
    window.addEventListener('resize', () => { if (fab.style.left) fabApply(parseFloat(fab.style.left) || 0, parseFloat(fab.style.top) || 0); });
    fab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = fab.getBoundingClientRect();
      FAB_DRAG = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top, moved: false };
      clearTimeout(FAB_LONGPRESS_TIMER);
      FAB_LONGPRESS_TIMER = setTimeout(() => { if (FAB_DRAG && !FAB_DRAG.moved) startVoiceCapture(); }, FAB_LONGPRESS_MS);
      try { fab.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
    });
    window.addEventListener('pointermove', (e) => {
      if (!FAB_DRAG || e.pointerId !== FAB_DRAG.id) return;
      if (FAB_VOICE) return;
      const dx = e.clientX - FAB_DRAG.sx, dy = e.clientY - FAB_DRAG.sy;
      if (!FAB_DRAG.moved && Math.hypot(dx, dy) < 4) return;
      clearTimeout(FAB_LONGPRESS_TIMER); FAB_LONGPRESS_TIMER = null;
      FAB_DRAG.moved = true;
      fab.classList.add('dragging');
      fabApply(FAB_DRAG.ox + dx, FAB_DRAG.oy + dy);
    });
    const endDrag = (e) => {
      if (!FAB_DRAG || e.pointerId !== FAB_DRAG.id) return;
      clearTimeout(FAB_LONGPRESS_TIMER); FAB_LONGPRESS_TIMER = null;
      const moved = FAB_DRAG.moved;
      FAB_DRAG = null;
      fab.classList.remove('dragging');
      if (FAB_VOICE) { FAB_CLICK_BLOCK_UNTIL = Date.now() + FAB_CLICK_SWALLOW_MS; stopVoiceCapture(); return; }
      if (moved) { FAB_JUST_DRAGGED = true; setTimeout(() => { FAB_JUST_DRAGGED = false; }, 400); fabSave(); }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    fab.addEventListener('dblclick', (e) => { e.preventDefault(); fabReset(); toast('AI 光球已复位到右下角'); });
    fab.addEventListener('contextmenu', (e) => { e.preventDefault(); fabReset(); toast('AI 光球已复位到右下角'); });
  }

  function enterDeck(node, tab) {
    try { resetAllMax(); } catch (e) { /* ignore */ }
    const host = $('#cdHost'), frame = deckFrame();
    if (!host || !frame) return;
    DECK_ROUTE = { node: node || '', tab: tab || '' };
    MODE = 'deck';
    document.body.classList.add('cd-mode');
    host.hidden = false;
    DECK_READY = true;
    frame.srcdoc = deckDocument();
    setTimeout(ensureDeckReloadBtn, 80);
    syncUrlDeck();
    try { ensureCloseButtons(); } catch (e) { /* ignore */ }
    syncActMode();
  }
  function leaveDeck(node, tab) {
    try { resetAllMax(); } catch (e) { /* ignore */ }
    LAST_DECK = { node: node || '', tab: tab || '' };
    MODE = 'work';
    const host = $('#cdHost');
    if (host) host.hidden = true;
    document.body.classList.remove('cd-mode');
    const key = DECK_PANEL[node] || 'today/now';
    DECK_ROUTE = { node: '', tab: tab || '' };
    syncUrlDeck();
    openPanel(key);
    toast('已切到工作台 · 「' + panelTitle(key) + '」可写回');
    syncActMode();
  }
  async function refreshDeckData() {
    toast('正在重拉飞书快照…');
    let fresh = null;
    let reason = '';
    try {
      fresh = await api('refresh');
      if (fresh && fresh.stale) { reason = fresh.staleReason || '拉取失败，返回了旧快照'; fresh = null; }
    } catch (e) {
      reason = (e && e.message) || String(e);
    }
    if (fresh) {
      SNAP = fresh;
      render();
      if (MODE === 'deck') { const f = deckFrame(); if (f) { DECK_READY = true; f.srcdoc = deckDocument(); setTimeout(ensureDeckReloadBtn, 80); } }
      toast('快照已刷新 · ' + stampFull(SNAP && SNAP.builtAt));
      return;
    }
    /* 失败不假装成功：保留旧快照，明确提示失败 + 旧快照完整日期时间（issue #1-04）。 */
    if (!SNAP) {
      try { const old = await api('snapshot'); if (old) SNAP = old; } catch (e) { /* 读不到就保持空 */ }
    }
    if (SNAP) SNAP = { ...SNAP, stale: true, staleReason: reason };
    render();
    if (MODE === 'deck') { const f = deckFrame(); if (f) { DECK_READY = true; f.srcdoc = deckDocument(); setTimeout(ensureDeckReloadBtn, 80); } }
    toast('刷新失败：' + (reason || '未知原因') + ' · 仍显示旧快照 ' + stampFull(SNAP && SNAP.builtAt));
  }
  window.addEventListener('message', (event) => {
    const d = event && event.data;
    if (!d || !d.__pshDeck) return;
    if (d.action === 'workbench') leaveDeck(d.node, d.tab);
    else if (d.action === 'route') { DECK_ROUTE = { node: d.node || '', tab: d.tab || '' }; syncUrlDeck(); }
    else if (d.action === 'theme') setTheme(d.theme);
    else if (d.action === 'type') setType(d.type);
    else if (d.action === 'glass') setGlass(d);
    else if (d.action === 'realtime') { try { parent.postMessage({ type: 'psh:realtime', on: !!d.on }, '*'); } catch (e) {} }
    else if (d.action === 'refresh') refreshDeckData();
    else if (d.action === 'open-ai') openAI();
    else if (d.action === 'open-debao') {
      /* 2026-12-10：驾驶舱「填入文字剪视频」暂借德宝自媒体助手；由 client.js 桥给宿主切面板 */
      try { parent.postMessage({ type: 'psh:open-debao' }, '*'); } catch (e) {}
      toast('正在打开德宝自媒体助手 · 填入文字剪视频');
    }
  });

  /* ------------------------------------------------ 小部件 */
  function sparkline(values, color, id) {
    const w = 116, h = 30;
    const vals = values.length ? values : [0];
    const max = Math.max.apply(null, vals.concat([1]));
    const min = Math.min.apply(null, vals.concat([0]));
    const dx = w / Math.max(1, vals.length - 1);
    const pts = vals.map((v, i) => [i * dx, h - 3 - ((v - min) / Math.max(1, max - min)) * (h - 8)]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
    const area = line + ' L ' + w + ' ' + h + ' L 0 ' + h + ' Z';
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="sp${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#sp${id})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  function heroBars(weeks) {
    const W = 178, H = 46, max = Math.max(1, ...weeks.map((w) => w.booked));
    const bw = 14, gap = (W - bw * weeks.length) / Math.max(1, weeks.length - 1);
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${weeks.map((w, i) => { const bh = Math.max(2, w.booked / max * (H - 4)); return `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${(H - bh).toFixed(1)}" width="${bw}" height="${bh.toFixed(1)}" rx="2" fill="${w.booked ? 'var(--teal)' : 'var(--coral)'}" opacity="${w.booked ? .8 : .45}"/>`; }).join('')}</svg>`;
  }

  function weekBars(weeks) {
    const W = 560, H = 176, left = 8, bottom = 136, top = 16, max = Math.max(5, ...weeks.map((w) => w.booked));
    const bw = 36, gap = (W - left * 2 - bw * weeks.length) / Math.max(1, weeks.length - 1);
    const target = weeks[0] ? weeks[0].target || 4.2 : 4.2;
    const y = (v) => bottom - (v / max) * (bottom - top);
    const bars = weeks.map((d, i) => {
      const x = left + i * (bw + gap);
      const bh = Math.max(2, (d.booked / max) * (bottom - top));
      const yy = bottom - bh;
      const zero = d.booked === 0;
      return `<g><rect x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${bw}" height="${bh.toFixed(1)}" rx="2" fill="${zero ? 'var(--coral)' : 'var(--teal)'}" opacity="${zero ? .28 : .78}"/>
        <text x="${(x + bw / 2).toFixed(1)}" y="${(yy - 6).toFixed(1)}" text-anchor="middle" font-family="var(--mono)" font-size="10.5" fill="${zero ? 'var(--coral)' : 'var(--text-2)'}">${d.booked}</text>
        <text x="${(x + bw / 2).toFixed(1)}" y="${bottom + 17}" text-anchor="middle" font-family="var(--mono)" font-size="9" fill="var(--text-3)">${esc(d.label)}</text></g>`;
    }).join('');
    const ty = y(target).toFixed(1);
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <line x1="${left}" y1="${ty}" x2="${W - left}" y2="${ty}" stroke="var(--text-3)" stroke-width="1" stroke-dasharray="3 4" opacity=".55"/>
      ${bars}</svg>`;
  }

  function inquiryChart() {
    const months = INQ().months || [];
    const by = {};
    months.forEach((m) => { const y = m.ym.slice(0, 4); by[y] = by[y] || {}; by[y][Number(m.ym.slice(5, 7))] = m; });
    /* 年份从快照日期推导；上年画满 12 个月，本年画到当前月份（12 月快照就是 12 个点，
       跨年自动切到去年 / 今年，不再写死 2026 / 2025、也不再漏掉 12 月）（issue #1-11）。 */
    const yr = inqYearPair();
    const yPrev = by[yr.prev] || {}, yCur = by[yr.cur] || {};
    const curMonth = Math.min(12, Math.max(1, Number(String(TODAY()).slice(5, 7)) || 12));
    const a = Array.from({ length: 12 }, (_, i) => (yPrev[i + 1] ? yPrev[i + 1].persons : 0));
    const b = Array.from({ length: curMonth }, (_, i) => (yCur[i + 1] ? yCur[i + 1].persons : 0));
    const W = 430, H = 168, left = 22, right = 8, top = 12, bottom = 138, max = 55;
    const x = (i) => left + (i / 11) * (W - left - right);
    const y = (v) => bottom - (v / max) * (bottom - top);
    const path = (arr) => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
    const grid = [0, 20, 40].map((v) => `<line x1="${left}" y1="${y(v)}" x2="${W - right}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${left - 5}" y="${y(v) + 3}" text-anchor="end" font-family="var(--mono)" font-size="8" fill="var(--text-3)">${v}</text>`).join('');
    const labels = [0, 2, 4, 6, 8, 10].map((i) => `<text x="${x(i)}" y="${bottom + 16}" text-anchor="middle" font-family="var(--mono)" font-size="8" fill="var(--text-3)">${i + 1}月</text>`).join('');
    const last = b.length - 1;
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="inqFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--teal)" stop-opacity=".2"/><stop offset="1" stop-color="var(--teal)" stop-opacity="0"/></linearGradient></defs>
      ${grid}${labels}<path d="${path(a)}" fill="none" stroke="var(--text-3)" stroke-width="1.3" stroke-dasharray="3 4" opacity=".7"/><path d="${path(b)} L ${x(last)} ${bottom} L ${left} ${bottom} Z" fill="url(#inqFill)"/><path d="${path(b)}" fill="none" stroke="var(--teal)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(last)}" cy="${y(b[last] || 0)}" r="3" fill="var(--teal)"/><text x="${x(last) - 4}" y="${y(b[last] || 0) - 8}" text-anchor="end" font-family="var(--mono)" font-size="9" fill="var(--teal)">${b[last] || 0}</text></svg>`;
  }

  function ring(active, total) {
    const pctv = total ? active / total : 0;
    const dash = (pctv * 2 * Math.PI * 48).toFixed(1);
    return `<div class="donut"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="48" fill="none" stroke="var(--surface-2)" stroke-width="9"/><circle cx="60" cy="60" r="48" fill="none" stroke="var(--teal)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${dash} 302"/></svg><div class="donut-center"><b class="num">${active}</b><span>90 天活跃</span></div></div>`;
  }

  function agingRows(aging) {
    /* 无档期日也画出来，账龄明细合计才能和应收总额对上（issue #1-10）。 */
    const rows = (aging || []).slice();
    const max = Math.max.apply(null, rows.map((r) => r.amount).concat([1]));
    return rows.map((r) => `<div class="aging-row"><span class="aging-label">${esc(r.label)}</span><span class="aging-track"><span class="aging-fill" style="width:${Math.max(2, (r.amount / max) * 100).toFixed(1)}%;background:${r.label === '90天以上' ? 'var(--coral)' : r.label === '未到期' ? 'var(--sky)' : r.label === '0-30天' ? 'var(--teal)' : r.label === '无档期日' ? 'var(--text-3)' : 'var(--gold)'}"></span></span><span class="aging-amt">${r.count}单 · ${moneyW(r.amount)}</span></div>`).join('');
  }

  function statBox(label, num, foot, tone) {
    return `<div class="stat-box"><div class="s-label"><i style="background:var(--${tone || 'teal'})"></i>${esc(label)}</div><div class="s-num" style="color:var(--${tone || 'teal'})">${num}</div><div class="s-foot">${foot || ''}</div></div>`;
  }

  function pager(key, total, size) {
    const pages = Math.max(1, Math.ceil(total / size));
    const p = Math.min(PAGE[key] || 1, pages);
    return `<div class="pager"><button data-page="${key}:${p - 1}" ${p <= 1 ? 'disabled' : ''}>‹</button><span class="pinfo">${p} / ${pages} · ${total} 条</span><button data-page="${key}:${p + 1}" ${p >= pages ? 'disabled' : ''}>›</button></div>`;
  }

  function empty(text) { return `<div class="empty">${esc(text)}</div>`; }

  /* ------------------------------------------------ 视图：今日 */
  const ANNUAL = () => (SNAP && SNAP.annual) || {};

  /* 倒计时：节点与飞书「仪表盘 · 2026 倒计时」一致 = 当年 12-31 00:00（本地时区），
     飞书按「月=30 天」拆 月/天/时/分/秒，这里复刻同一拆法，保证两处读数一致。 */
  function countdownParts(year) {
    const y = Number(year) || new Date().getFullYear();
    const target = new Date(y, 11, 31, 0, 0, 0, 0);
    let sec = Math.max(0, Math.floor((target.getTime() - Date.now()) / 1000));
    const mon = Math.floor(sec / (30 * 86400)); sec -= mon * 30 * 86400;
    const day = Math.floor(sec / 86400); sec -= day * 86400;
    const h = Math.floor(sec / 3600); sec -= h * 3600;
    const m = Math.floor(sec / 60); sec -= m * 60;
    return { vals: [mon, day, h, m, sec], over: target.getTime() <= Date.now() };
  }

  let CD_TIMER = 0;
  function startCountdown() {
    if (CD_TIMER) { clearInterval(CD_TIMER); CD_TIMER = 0; }
    const nodes = $$('#app [data-cd]');
    if (!nodes.length) return;
    const tick = () => {
      const p = countdownParts(ANNUAL().year);
      p.vals.forEach((v, i) => { if (nodes[i]) nodes[i].textContent = String(v).padStart(2, '0'); });
    };
    tick();
    CD_TIMER = setInterval(tick, 1000);
  }

  function gauge(pctv, color, label) {
    const p = Math.max(0, Math.min(100, Number(pctv) || 0));
    const c = 2 * Math.PI * 46;
    const dash = ((p / 100) * c).toFixed(1);
    return `<div class="gauge" aria-hidden="true"><svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="46" fill="none" stroke="var(--surface-2)" stroke-width="9"/><circle cx="55" cy="55" r="46" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${dash} ${c.toFixed(1)}"/></svg><div class="gauge-c"><b class="num" style="color:${color}">${p}%</b><span>${label}</span></div></div>`;
  }

  function cdBlocks(vals) {
    const units = ['月', '天', '时', '分', '秒'];
    return vals.map((v, i) => `<span class="cd-unit"><b class="num" data-cd="${i}">${String(v).padStart(2, '0')}</b><span>${units[i]}</span></span>`).join('<span class="cd-sep">:</span>');
  }

  function catList(cats) {
    const rows = (cats || []).slice(0, 8);
    if (!rows.length) return empty('今年还没有订单类别');
    const max = Math.max.apply(null, rows.map((x) => x.count || 0).concat([1]));
    const total = (cats || []).reduce((s, x) => s + (x.count || 0), 0);
    const colors = ['var(--teal)', 'var(--gold)', 'var(--sky)', 'var(--violet)', 'var(--coral)', 'var(--green)'];
    return `<div class="cat-list">${rows.map((x, i) => `<div class="cat-row"><span class="cat-name">${esc(x.name)}</span><span class="cat-track"><i style="width:${Math.max(3, ((x.count || 0) / max) * 100).toFixed(1)}%;background:${colors[i % colors.length]}"></i></span><span class="cat-num">${x.count || 0}<i> · ${pct(x.count || 0, total)}%</i></span></div>`).join('')}</div>`;
  }


  function pgContentPlan() {
    const ret = RET().slice().sort((a, b) => b.aged - a.aged);
    return stagePage('创作 · 本周计划', '这周发什么？先有素材，再有选题。', [
      sc('①', '待办', '本周内容计划', '0 条', '', empty('还没有内容计划表。先从下面 3 场已拍完的单里挑 1 场。') + ret.slice(0, 3).map((r) => srow('可拍', 'book', esc(md(r.day)) + ' ' + esc(r.category || '') + ' · ' + esc(r.photo || ''), '已 ' + (r.aged || 0) + ' 天 · 进度 ' + esc(r.progress || '未填'), 'data-retouch="' + esc(r.id) + '"')).join('') + jumpBar([['去交付列表', 'delivery']])),
      sc('②', '在制', '在写 / 在剪', '—', '', empty('没有内容制作记录，骨架先留位。')),
      sc('③', '闸门', '发之前必须过', '2 项', 'gate', gapRow('肖像 / 版权授权', '无记录（重要）') + gapRow('平台合规（不导流、不极限词）', '需人工确认') + '<div class="stg-note">闸门是骨架：没有这两个，宁可不发。</div>'),
      sc('④', '缺口', '这页依赖但没记录', '3', 'gap', gapRow('内容计划表', '选题 / 平台 / 状态 / 截止') + gapRow('发布记录', '链接 / 曝光 / 咨询') + gapRow('内容→咨询归因', '客资 source 太薄'))
    ]);
  }
  function pgContentReuse() {
    const ret = RET().slice().sort((a, b) => b.aged - a.aged);
    return stagePage('创作 · 客片复用', '哪些已交付的场次能做内容？', [
      sc('①', '待办', '可复用场次', ret.length + ' 场', '', ret.slice(0, 8).map((r) => srow('复用', 'book', esc(md(r.day)) + ' ' + esc(r.category || ''), '已 ' + (r.aged || 0) + ' 天 · 进度 ' + esc(r.progress || '未填'), 'data-retouch="' + esc(r.id) + '"')).join('') || empty('没有可复用的场次')),
      sc('②', '在制', '已选进内容', '—', '', empty('还没有把某场选进内容的记录。')),
      sc('③', '闸门', '复用前必须过', '1 项', 'gate', gapRow('客户是否同意公开', '无字段 → 逐个确认')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('素材标签', '场景 / 光线 / 可用平台') + gapRow('复用记录', '哪场进了哪条内容'))
    ]);
  }
  function pgContentPublished() {
    const g = GROW();
    return stagePage('创作 · 已发布', '发出去的东西有没有带单？', [
      sc('①', '待办', '待复盘内容', '—', '', empty('没有发布记录，无法复盘。')),
      sc('②', '在制', '已发布', '—', '', '<div class="list-row"><span class="name">内容带单</span><span class="note">' + (g.contentOrders || 0) + ' 单</span></div>'),
      sc('③', '闸门', '发布后要记', '1 项', 'gate', gapRow('发布链接 + 7 天数据', '无记录')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('发布记录表', '飞书或本地，二选一'))
    ]);
  }
  function pgOpsB() {
    const silent = (GROW().silent || []).slice(0, 6);
    const bch = CH().filter((x) => x.type === 'B');
    const debt = channelDebt(5);
    const debtRows = debt.rows.map((x) => srow('欠', 'cash', esc(x.name), x.n + ' 单 · ' + moneyW(x.amount), 'data-channel="' + esc(x.name) + '"')).join('');
    return stagePage('运营 · B 端渠道', '谁该走动？先动沉默最久、历史最多的。', [
      sc('①', '待办', '沉默渠道', (GROW().silentCount || silent.length) + ' 家', '', silent.map((x) => srow('B', 'lead', esc(x.name), '沉默 ' + x.silentDays + ' 天 · 历史 ' + x.n + ' 单 · ' + moneyW(x.amount), 'data-channel="' + esc(x.name) + '"')).join('') || empty('没有沉默渠道')),
      sc('②', '在制', '渠道欠款（估）', moneyW(debt.top), '', '<div class="stg-note">Top5 合计 / 估算未对账 · 按订单「下单/推荐」原文聚合 · 已过档期未结清 · 未收部分（成交价 − 已收定金）</div>' + (debtRows || empty('没有已过档期未结清的渠道单')) + '<div class="list-row"><span class="name">Top5 合计</span><span class="note">' + debt.topN + ' 单 / ' + moneyW(debt.top) + ' · 全渠道 ' + debt.n + ' 单 / ' + moneyW(debt.total) + '（还有 ' + (debt.all.length - debt.rows.length) + ' 家）</span></div><div class="list-row"><span class="name">B 端 / 渠道</span><span class="note">' + bch.length + ' 家 / 共 ' + CH().length + ' 家 · 90 天内派单 ' + (GROW().activeChannels90 || 0) + ' 家</span></div>' + jumpBar([['渠道台账', 'growth']])),
      sc('③', '闸门', '本周必须动', '2 家', 'gate', gapRow('本周计划接触', '2 家（未记录）') + gapRow('接触结果', 'last_outcome 0/' + LEADS().length)),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('合作商字段', '只有名字/类型/老板/电话') + gapRow('返点 / 结算周期', '无字段'))
    ]);
  }
  function pgOpsC() {
    const inq = INQ();
    const yr = inqYearPair();
    const rem = (inq.reminder && inq.reminder.stats) || {};
    const bs = LEADS().filter((x) => x.type === 'B').sort((a, b) => (b.days || 0) - (a.days || 0)).slice(0, 6);
    const today = TODAY(), thisYm = today.slice(0, 7);
    const months = inq.months || [];
    const monthPersons = ((months.find((m) => m.ym === thisYm)) || {}).persons || 0;
    const prevYm = (() => { const d = new Date(today + 'T00:00:00'); d.setMonth(d.getMonth() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
    const prevPersons = ((months.find((m) => m.ym === prevYm)) || {}).persons || 0;
    return stagePage('运营 · C 端客资', '谁该联系？微信客资这周是什么样？', [
      sc('①', '待办', '该联系 B 端', (rem.b || 0) + ' 人', '', bs.map((l) => srow(l.type || 'B', 'lead', esc(l.name), (l.days == null ? '—' : l.days + ' 天前') + ' · 问过 ' + (l.count || 0) + ' 次', 'data-lead="' + esc(l.id) + '"')).join('') || empty('还没有该联系的客资')),
      sc('②', '客资速览', '微信客资 · 截至今日', (rem.total || 0) + ' 人待联系', '', '<div class="stat-grid">' + statBox('客资总库', String(inq.total || 0), '飞书客资表', 'sky') + statBox('B 端待联系', String(rem.b || 0), '>30 天未联系', 'teal') + statBox('C 端待联系', String(rem.c || 0), '≤14 天未定档', 'gold') + statBox('本月联系', String(monthPersons), '上月 ' + prevPersons + ' 人 · 截至今日', 'coral') + '</div><div class="chart" style="height:150px;margin-top:8px">' + (months.length ? inquiryChart() : empty('还没有按月联系数据')) + '</div><div class="legend"><span><i class="dash"></i>' + esc(yr.prev) + '</span><span><i class="solid"></i>' + esc(yr.cur) + '</span></div>'),
      sc('③', '闸门', '线索不能漏', '2 项', 'gate', gapRow('24h 内首次响应', '无响应时间字段') + gapRow('联系要有结果', '当前 0 条')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('线索 ↔ 订单外键', '漏斗断，转化率算不出') + gapRow('首次响应时间', '无字段'))
    ]);
  }
  function pgOpsSilent() {
    const ch = CH().filter((x) => (x.silentDays || 0) > 90).sort((a, b) => b.silentDays - a.silentDays).slice(0, 10);
    return stagePage('运营 · 沉默预警', '超过 90 天没动静的渠道。', [
      sc('①', '待办', '按沉默天数', ch.length + ' 家', '', ch.map((x) => srow(x.type || 'B', 'lead', esc(x.name), '沉默 ' + x.silentDays + ' 天 · ' + x.n + ' 单 · ' + moneyW(x.amount), 'data-channel="' + esc(x.name) + '"')).join('') || empty('没有沉默渠道')),
      sc('②', '在制', '—', '—', '', empty('预警没有中间态，只有「联系了/没联系」。')),
      sc('③', '闸门', '预警要落地', '1 项', 'gate', gapRow('每周至少 2 家', '未记录')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('沉默原因', '无字段（搬走 / 不合作 / 忘了）'))
    ]);
  }

  function pgIntakePending() {
    const un = O().filter((x) => !x.void && !depositPaid(x) && x.day && x.day < TODAY()).sort((a, b) => String(a.day).localeCompare(String(b.day)));
    const c = CORE();
    const target60 = c.target60 || 36, booked60 = c.booked60 || 0;
    const gap60 = c.gap60 == null ? Math.max(0, target60 - booked60) : c.gap60;
    const over60 = c.over60 == null ? Math.max(0, booked60 - target60) : c.over60;
    return stagePage('定档 · 待定档', '这单怎么锁档？', [
      sc('①', '待办', '已拍未付定金', un.length + ' 单', '', un.slice(0, 6).map((o) => srow('待收', 'cash', esc(md(o.day)) + ' ' + esc(o.category || '') + ' · ' + moneyW(o.price), '定金 ' + moneyW(o.deposit || 0) + ' · ' + esc(o.pay || ''), 'data-order="' + esc(o.id) + '"')).join('') || empty('没有未付定金单')) + jumpBar([['订单台账', 'orders']]),
      sc('②', '在制', '未来 60 天已锁档', booked60 + ' 场', '', '<div class="list-row"><span class="name">目标</span><span class="note">' + target60 + ' 场 · ' + gapLabel(gap60, over60) + '</span></div><div class="list-row"><span class="name">可售空档</span><span class="note">' + gap60 + ' 个</span></div>' + jumpBar([['拍摄档期', 'shoot']])),
      sc('③', '闸门', '不过不许锁档', '1 项', 'gate', gapRow('定金到账 + 合同签', '当前无校验（未收定金也能锁档）')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('报价单结构', '套餐 / 精修 / 交付 / 定金') + gapRow('合同状态', '无字段'))
    ]);
  }
  function pgIntakeQuote() {
    const cats = ((ANNUAL().categories) || []).filter((c) => c.count > 0).sort((a, b) => b.amount - a.amount);
    return stagePage('定档 · 报价参考', '同类别别人成交多少？', [
      sc('①', '待办', '报价参考', '按类别', '', '<div class="table-wrap"><table class="psh"><thead><tr><th>类别</th><th>单数</th><th>均价</th></tr></thead><tbody>' + cats.map((c) => '<tr><td>' + esc(c.name) + '</td><td class="num">' + c.count + '</td><td class="num">' + moneyW(Math.round(c.amount / Math.max(1, c.count))) + '</td></tr>').join('') + '</tbody></table></div>'),
      sc('②', '在制', '报价中', '—', '', empty('没有「已报价」状态，报价单也没模板。')),
      sc('③', '闸门', '报价必须人批', '1 项', 'gate', gapRow('报价由本人确认', '闸门 1（旧流程已有）')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('报价单模板', '三档 + 加购') + gapRow('报价历史', '同类别客户成交价区间'))
    ]);
  }
  function pgIntakeFunnel() {
    const y = INQ().years || [];
    const yr = inqYearPair();
    const y26 = (y.find((x) => x.year === yr.cur) || {}).persons || 0;
    const y25 = (y.find((x) => x.year === yr.prev) || {}).persons || 0;
    return stagePage('定档 · 漏斗', '联系到成交，掉在哪？', [
      sc('①', '待办', '漏斗', '3 段', '', '<div class="list-row"><span class="name">' + esc(yr.cur) + ' 联系（人）</span><span class="note">' + y26 + ' 人</span></div><div class="list-row"><span class="name">' + esc(yr.cur) + ' 成交（单）</span><span class="note">' + (CORE().yearCount || 0) + ' 单</span></div><div class="list-row"><span class="name">' + esc(yr.prev) + ' 联系（人）</span><span class="note">' + y25 + ' 人</span></div>'),
      sc('②', '在制', '已报价待定', '—', '', empty('无「已报价」状态，漏斗第二段是空的。')),
      sc('③', '闸门', '漏斗要可信', '1 项', 'gate', gapRow('线索 ↔ 订单外键', '没有 → 以上三段不能相除')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('报价 / 定金 / 锁档时间点', '无字段') + gapRow('流失原因', '无字段'))
    ]);
  }
  function pgShootWeek() {
    const lim = addDay(TODAY(), 14);
    const up = O().filter((x) => !x.void && x.day && x.day >= TODAY() && x.day <= lim).sort((a, b) => String(a.day).localeCompare(String(b.day)));
    return stagePage('拍摄 · 本周档期', '这周拍什么、准备什么、谁去？', [
      sc('①', '待办', '未来 14 天', up.length + ' 场', '', up.map((o) => srow(md(o.day).slice(3), 'book', esc(o.category || '') + ' · ' + esc(o.client || o.ref || ''), moneyW(o.price) + ' · 定金' + (depositPaid(o) ? '已收' : '未收') + ' · ' + esc(o.photographer || '主拍未填'), 'data-order="' + esc(o.id) + '"')).join('') || empty('未来 14 天没有拍摄')),
      sc('②', '在制', '准备中', '—', '', empty('没有准备状态字段，先列缺口。')),
      sc('③', '闸门', '拍完才算过', '2 项', 'gate', gapRow('素材交接（卡 → Mac）', '无记录') + gapRow('双备份完成', '无记录')),
      sc('④', '缺口', '这页依赖但没记录', '3', 'gap', gapRow('地点 / 联系人 / 到场时间', '档期表无') + gapRow('主拍 / 机位', '22.8% 空') + gapRow('加时 / 变更', '影响尾款'))
    ]);
  }
  function pgShootPrep() {
    const lim = addDay(TODAY(), 7);
    const up = O().filter((x) => !x.void && x.day && x.day >= TODAY() && x.day <= lim);
    const need = up.filter((o) => !depositPaid(o));
    return stagePage('拍摄 · 准备清单', '每场开拍前，缺什么？', [
      sc('①', '待办', '待准备场次', up.length + ' 场', '', up.map((o) => srow('准备', 'book', esc(md(o.day)) + ' ' + esc(o.category || ''), '地点/联系人/风格参考 未记录', 'data-order="' + esc(o.id) + '"')).join('') || empty('未来 7 天没有拍摄')),
      sc('②', '沟通清单', '拍前要谈定的 5 件事', (up.length - need.length) + ' / ' + up.length + ' 场已收定金或已结清', '', '<div class="list-row"><span class="name">① 钱：定金 + 尾款时间 + 改期规则</span><span class="note">' + (need.length ? need.length + ' 场还没收定金' : '全部已收 / 已结清') + '</span></div>' + gapRow('② 地点 / 联系人 / 集合时间', '档期表无字段') + gapRow('③ 流程 / 时间表（几点到、拍多久）', '无字段') + gapRow('④ 服装 / 造型 / 特殊要求', '无字段') + gapRow('⑤ 器材 / 卡 / 电池 / 搭档', '无字段')),
      sc('③', '闸门', '开拍前必须过', '1 项', 'gate', gapRow('确认到场时间', '无记录')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('准备清单表', '飞书加列或本地模板'))
    ]);
  }
  function pgShootConflict() {
    const lim = addDay(TODAY(), 60);
    const byDay = {};
    O().filter((x) => !x.void && x.day && x.day >= TODAY() && x.day <= lim).forEach((o) => { (byDay[o.day] = byDay[o.day] || []).push(o); });
    const days = Object.keys(byDay).filter((d) => byDay[d].length > 1).sort();
    return stagePage('拍摄 · 冲突检查', '同一天有没有撞场？', [
      sc('①', '待办', '冲突天数', days.length + ' 天', '', days.map((d) => srow('冲突', 'deliver', esc(md(d)) + ' · ' + byDay[d].length + ' 场', byDay[d].map((o) => esc(o.category || '')).join(' / '), 'data-order="' + esc(byDay[d][0].id) + '"')).join('') || empty('未来 60 天没有同日多场')),
      sc('②', '在制', '—', '—', '', empty('冲突检查只看已排档期，未排不检查。')),
      sc('③', '闸门', '锁档前必须过', '1 项', 'gate', gapRow('同日机位/人手够不够', '需人工确认')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('机位 / 搭档字段', '部分空'))
    ]);
  }

  function pgDeliverQueue() {
    const ret = RET().filter(retActive).sort((a, b) => (a.due_in_days == null ? 9999 : a.due_in_days) - (b.due_in_days == null ? 9999 : b.due_in_days) || (b.aged || 0) - (a.aged || 0));
    const filled = ret.filter((x) => x.progress && x.progress !== '未填').length;
    return stagePage('后期 · 修图队列', '谁在等图？', [
      sc('①', '待办', '按交付日倒序', ret.length + ' 单', '', ret.slice(0, 8).map((r) => srow(md(r.day).slice(3), 'deliver', esc(r.category || '') + ' · ' + esc(r.photo || ''), retDueText(r) + ' · ' + retLeftText(r), 'data-retouch="' + esc(r.id) + '"')).join('') || empty('没有在管交付')) + jumpBar([['交付明细', 'delivery']]),
      sc('②', '在制', '进度填写率', pct(filled, ret.length || 1) + '%', '', '<div class="list-row"><span class="name">有进度</span><span class="note">' + filled + ' / ' + ret.length + ' 单</span></div><div class="list-row"><span class="name">未填</span><span class="note">' + (ret.length - filled) + ' 单</span></div><div class="stg-note">有约定用约定，没约定按品类周期推算；已完成的单不再计入。</div>'),
      sc('③', '闸门', '不过不许发片', '2 项', 'gate', gapRow('质检（色彩/瑕疵/一致性）', '无清单') + gapRow('尾款触发', '交付即催（未接）')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('交付链接 / 有效期', '百度云盘字段全空'))
    ]);
  }
  function pgDeliverOverdue() {
    const over = RET().filter((r) => retActive(r) && r.due_in_days != null && r.due_in_days < 0).sort((a, b) => a.due_in_days - b.due_in_days);
    const promise = over.filter((r) => r.due_source === 'promise').length;
    const infer = over.length - promise;
    return stagePage('后期 · 超期', '已过约定/推算交付日还没交的。', [
      sc('①', '待办', '已过交付日', over.length + ' 条', '', over.slice(0, 10).map((r) => srow('超期', 'deliver', esc(md(r.day)) + ' ' + esc(r.category || ''), retDueText(r) + ' · ' + retLeftText(r) + ' · ' + esc(r.progress || '未填'), 'data-retouch="' + esc(r.id) + '"')).join('') || empty('没有超期')),
      sc('②', '在制', '来源', promise + ' 约定 / ' + infer + ' 推算', '', '<div class="list-row"><span class="name">约定</span><span class="note">' + promise + ' 单</span></div><div class="list-row"><span class="name">推算</span><span class="note">' + infer + ' 单</span></div><div class="stg-note">推算=档期+品类默认周期；填了约定日期就按约定算。</div>'),
      sc('③', '闸门', '超期要解释', '1 项', 'gate', gapRow('超期原因', '无字段（等客户 / 等修图 / 忘了）')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('约定交付日', '已建列；未填的按品类推算'))
    ]);
  }
  /* ------------------------------------------------ 资金（2026-12-10 新增：从「后期›回款」独立出来） */
  function pgFundCollect() {
    const col = COLLECT(), c = CORE();
    return stagePage('资金 · 催款', '哪单该收尾款？先打最老的三笔。', [
      sc('①', '待办', '按账龄', col.length + ' 单', '', col.slice(0, 8).map((x) => srow('催', 'cash', esc(md(x.day)) + ' ' + esc(x.category || ''), moneyW(x.amount) + ' · 逾期 ' + x.aged + ' 天', 'data-order="' + esc(x.id) + '"')).join('') || empty('没有待催')) + jumpBar([['应收账龄', 'fund/aging'], ['本月营收', 'fund/income']]),
      sc('②', '在制', '应收总额', moneyW(c.unsettledAmount), '', '<div class="list-row"><span class="name">未结清</span><span class="note">' + (c.unsettledCount || 0) + ' 单</span></div><div class="list-row"><span class="name">逾期 90+</span><span class="note">' + moneyW(c.overdue90Amount) + ' · ' + (c.overdue90Count || 0) + ' 单</span></div><div class="stg-note">口径：成交价 − 已收定金（未收部分）；已结清 / 免单 / 退单不计应收。</div>'),
      sc('③', '闸门', '收款要能对上', '1 项', 'gate', gapRow('合同额 = 到账 + 应收', '无付款日期字段，对不上')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('付款日期', '「本月到账」算不出') + gapRow('收款方式 / 凭证', '无字段'))
    ]);
  }
  function pgFundAging() {
    const c = CORE(), ag = SNAP.aging || [];
    return stagePage('资金 · 应收账龄', '钱压在哪个账龄里？90 天以上是硬伤。', [
      sc('①', '待办', '按账龄分层', (c.unsettledCount || 0) + ' 单', '', agingRows(ag) || empty('没有账龄数据')),
      sc('②', '在制', '应收总额', moneyW(c.unsettledAmount), '', '<div class="list-row"><span class="name">逾期 90+</span><span class="note">' + moneyW(c.overdue90Amount) + ' · ' + (c.overdue90Count || 0) + ' 单</span></div><div class="list-row"><span class="name">90+ 占比</span><span class="note">' + pct(c.overdue90Amount, c.unsettledAmount) + '%</span></div><div class="stg-note">账龄按档期日算，不是开票日；没有开票字段。</div>'),
      sc('③', '闸门', '90 天以上单独走', '1 项', 'gate', gapRow('90+ 逐笔电话确认', '无通话记录字段')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('开票日 / 约定付款日', '无字段') + gapRow('分期计划', '无字段'))
    ]);
  }
  function pgFundIncome() {
    const c = CORE(), a = ANNUAL(), ag = SNAP.aging || [];
    const trend = SNAP.trend || [];
    const max = Math.max.apply(null, trend.map((t) => t.price).concat([1]));
    const bars = trend.map((t) => '<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px"><span style="font:9px var(--mono);color:var(--text-3)">' + (t.price ? moneyW(t.price) : '') + '</span><div style="width:70%;height:' + Math.max(2, (t.price / max) * 120) + 'px;background:var(--teal);opacity:.65;border-radius:2px"></div><span style="font:8px var(--mono);color:var(--text-3)">' + esc(t.label.slice(5)) + '月</span></div>').join('');
    return stagePage('资金 · 本月营收', '这个月收了多少钱？和年度目标差多少？', [
      sc('①', '待办', '本月营收', moneyW(c.monthRevenue), '', '<div class="list-row"><span class="name">本月单量</span><span class="note">' + (c.monthCount || 0) + ' 单</span></div><div class="list-row"><span class="name">今年累计</span><span class="note">' + moneyW(c.yearRevenue) + ' · ' + (c.yearCount || 0) + ' 单</span></div>'),
      sc('②', '在制', '年度净额目标', pct(a.netPct, 100) + '%', '', '<div class="list-row"><span class="name">已达成</span><span class="note">' + moneyW(a.net) + ' / ' + moneyW(a.netTarget) + '</span></div><div class="list-row"><span class="name">还差</span><span class="note">' + moneyW(a.netRemaining) + ' · 剩 ' + (a.daysLeft == null ? '—' : a.daysLeft) + ' 天</span></div><div class="stg-note">净额是上限不是利润；公式列在飞书。</div>'),
      sc('③', '预警', '90 天以上应收', moneyW(c.overdue90Amount), 'gate', gapRow('占应收', pct(c.overdue90Amount, c.unsettledAmount) + '% · ' + (c.overdue90Count || 0) + ' 单')),
      sc('④', '趋势', '按档期日', '', '', '<div style="display:flex;align-items:flex-end;gap:6px;height:150px;margin-top:6px">' + bars + '</div>')
    ]);
  }
  function pgAssetsArchive() {
    const settled = O().filter((x) => !x.void && x.settled).length;
    return stagePage('后期 · 归档检查', '哪场没归档？', [
      sc('①', '待办', '归档检查', '未接入', '', empty('还没有归档状态。骨架先立位置：每场拍摄 7 天内应确认「命名 + 备份 + 交付」三件事。') + gapRow('已结清单数', settled + ' 单（不等于已归档）')),
      sc('②', '在制', '命名规范', '—', '', gapRow('命名', '日期_客户_类型_机位') + gapRow('现状', '命名不一致')),
      sc('③', '闸门', '归档不过不算完成', '1 项', 'gate', gapRow('三处备份齐', '见「备份」页')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('归档状态', '需扫盘脚本生成') + gapRow('交付状态', '修图表云盘字段全空'))
    ]);
  }
  function pgAssetsBackup() {
    return stagePage('后期 · 备份', '3-2-1 现在成不成立？', [
      sc('①', '待办', '备份检测', '未接入', '', empty('本页还没有接入磁盘检测，不能自称「已备份」。') + gapRow('Mac 本机', '未检测') + gapRow('外置盘 / NAS', '未检测') + gapRow('云', '未检测')),
      sc('②', '在制', '—', '—', '', empty('检测接入后这里显示最近一次备份时间。')),
      sc('③', '闸门', '备份不齐不算存', '1 项', 'gate', gapRow('三处齐才允许删卡 / 交付', '未接入')),
      sc('④', '缺口', '这页依赖但没记录', '2', 'gap', gapRow('扫盘脚本', '未写') + gapRow('磁盘余量', '未接入'))
    ]);
  }
  function pgAssetsReuse() {
    const ret = RET().slice().sort((a, b) => (b.aged || 0) - (a.aged || 0));
    return stagePage('后期 · 可复用', '哪些素材能再变成内容？', [
      sc('①', '待办', '候选', ret.length + ' 场', '', ret.slice(0, 8).map((r) => srow('复用', 'book', esc(md(r.day)) + ' ' + esc(r.category || ''), '已 ' + (r.aged || 0) + ' 天 · ' + esc(r.progress || '未填'), 'data-retouch="' + esc(r.id) + '"')).join('') || empty('没有候选')),
      sc('②', '在制', '—', '—', '', empty('复用没有中间态，只有「选了/没选」。')),
      sc('③', '闸门', '复用前必须过', '1 项', 'gate', gapRow('客户授权', '无字段')),
      sc('④', '缺口', '这页依赖但没记录', '1', 'gap', gapRow('素材标签', '场景 / 光线 / 平台'))
    ]);
  }
  function pageHtml() {
    const g = ST.g, l = ST.l;
    if (g === 'today') return viewToday();
    if (g === 'create') return l === 'reuse' ? pgContentReuse() : l === 'published' ? pgContentPublished() : pgContentPlan();
    if (g === 'ops') return l === 'c' ? pgOpsC() : l === 'silent' ? pgOpsSilent() : pgOpsB();
    if (g === 'booking') return l === 'quote' ? pgIntakeQuote() : l === 'funnel' ? pgIntakeFunnel() : pgIntakePending();
    if (g === 'shoot') return l === 'prep' ? pgShootPrep() : l === 'conflict' ? pgShootConflict() : pgShootWeek();
    if (g === 'post') return l === 'overdue' ? pgDeliverOverdue() : l === 'archive' ? pgAssetsArchive() : l === 'backup' ? pgAssetsBackup() : l === 'reuse' ? pgAssetsReuse() : pgDeliverQueue();
    if (g === 'fund') return l === 'aging' ? pgFundAging() : l === 'income' ? pgFundIncome() : pgFundCollect();
    if (g === 'more') return l === 'review' ? viewReview() : viewSettings();
    return viewToday();
  }

  /* [overview v1.0.0] 今日概览：P0 条 + 催图/催款 + 四块仪表盘。 */
  function viewToday() {
    const c = CORE(), g = GROW(), inq = INQ(), a = ANNUAL();
    const years = inq.years || [];
    const yr = inqYearPair();
    const y26 = (years.find((y) => y.year === yr.cur) || {}).persons || 0;
    const y25 = (years.find((y) => y.year === yr.prev) || {}).persons || 0;
    const target = c.target60 || 36, booked = c.booked60 || 0;
    const gap = c.gap60 == null ? Math.max(0, target - booked) : c.gap60;
    const over = c.over60 == null ? Math.max(0, booked - target) : c.over60;
    const weeks = g.weeks || [];
    const collect = COLLECT(), ret = RET(), up = (SNAP.actions && SNAP.actions.upcoming) || [], leads = LEADS();
    const retA = ret.filter(retActive);
    const retPromised = retA.filter((x) => x.due_source === 'promise').length;
    const retKnown = retA.filter((x) => x.progress && x.progress !== '未填').length;
    const todayShoots = O().filter((x) => !x.void && x.day === TODAY()).length;
    const rem = (inq.reminder && inq.reminder.stats) || {};
    const remB = rem.b || 0, remC = rem.c || 0, remTotal = rem.total || 0;
    const cd = countdownParts(a.year);
    const netPct = a.netPct || 0, teamPct = a.teamPct || 0, timePct = a.timePct || 0;
    const behind = timePct - netPct;
    /* 色彩心理学：目标跑在时间前面=绿（安全/成长），落后=红（损失/紧迫）；
       金额一律金（钱/价值），计数保持中性，别让屏幕变成彩虹。 */
    const netTone = netPct >= timePct ? 'var(--green)' : 'var(--coral)';
    const teamTone = teamPct >= timePct ? 'var(--green)' : 'var(--coral)';
    const year = a.year || new Date().getFullYear();
    const tv = (v) => (v == null ? '—' : moneyW(v));
    const perDayBook = (target / 60).toFixed(1);
    const leadMid = g.leadTimeMedian == null ? '—' : g.leadTimeMedian;
    /* 今日面板「一个数只出现一次」：每块只负责自己的口径，
       钱的去向按 模块(聚合) / 图表(细节) 分工，不再在两张卡上同时报同一个数。 */
    const q = [
      ...collect.slice(0, 2).map((x) => ({ tag: '资金', cls: 'cash', title: '催：' + md(x.day) + ' 尾款', sub: moneyW(x.amount) + ' · 逾期 ' + x.aged + ' 天 · ' + (x.pay || '未填'), kind: 'order', id: x.id })),
      ...retA.slice(0, 1).map((x) => ({ tag: '后期', cls: 'deliver', title: '派修：' + md(x.day) + ' ' + x.category, sub: retDueText(x) + ' · ' + retLeftText(x) + ' · 主拍 ' + x.photo, kind: 'retouch', id: x.id })),
      ...up.slice(0, 1).map((x) => ({ tag: '定档', cls: 'book', title: '确认：' + md(x.day) + ' ' + x.category, sub: '+' + x.inDays + ' 天 · ' + moneyW(x.amount) + ' · 定金' + (depositPaid(x) ? '已收' : '未收'), kind: 'order', id: x.id })),
      ...leads.filter((l) => l.type === 'B').slice(0, 1).map((l) => ({ tag: '运营', cls: 'lead', title: '回访：' + l.name, sub: (l.days == null ? '—' : l.days + ' 天前') + ' · 合作 ' + l.count + ' 次', kind: 'lead', id: l.id }))
    ].slice(0, 5);
    return `
      <div class="head-line">
        <div class="eyebrow">TODAY · ${esc(TODAY())} · 第 ${weekNo(TODAY())} 周</div>
        <span class="head-shoot">${todayShoots ? '今天 ' + todayShoots + ' 场拍摄' : '今天没有拍摄'}</span>
        <span class="head-spacer"></span>
        <button class="btn chase-btn" data-chase="photo" title="谁还在等我交图"><i class="chase-badge photo"></i>催图<b>${chasePhotoRows().length}</b></button>
        <button class="btn chase-btn" data-chase="money" title="谁还欠我钱"><i class="chase-badge money"></i>催款<b>${chaseMoneyRows().length}</b></button>
        <button class="btn" data-open-ai>AI 副驾</button>
        <button class="btn primary" data-view="cash">看今日 5 件事</button>
      </div>

      <button class="p0" data-p0 title="P0 级目标（示例）：年度净额目标，期限 2027-12-31">
        <span class="p0-tag">P0 · 示例</span>
        <span class="p0-main"><b>示例：年度净额目标</b><span>期限 2027-12-31（示例日期）</span></span>
        <span class="p0-cd"><span>距 2027-12-31</span><b>${p0Days() == null ? '—' : p0Days()}</b><i>天</i></span>
        <span class="p0-go">步骤 ›</span>
      </button>

      <section class="head-dash" aria-label="年度数据 · 对齐飞书仪表盘">
        <div class="card dash-card" data-view="more" role="button" tabindex="0" title="年度目标完成度 · 营业净额口径">
          <div class="dash-head"><span class="dash-title">年度目标完成度</span><span class="dash-meta">净额</span></div>
          <div class="dash-goal">
            ${gauge(netPct, netTone, '完成度')}
            <div class="dash-figs">
              <div class="dash-fig"><span>已回</span><b class="num money">${moneyExact(a.net)}</b></div>
              <div class="dash-fig"><span>目标</span><b class="num money">${moneyExact(a.netTarget)}</b></div>
            </div>
          </div>
          <div class="dash-foot">时间进度 <b>${timePct}%</b>${behind > 0 ? ` · 落后 <b class="coral">${behind} 个点</b>` : ' · 领先时间'}</div>
        </div>

        <div class="card dash-card dash-cd">
          <div class="dash-head"><span class="dash-title">${year} 倒计时</span><span class="dash-meta">至 12-31 · 年度目标截止</span></div>
          <div class="cd-row" role="timer" aria-label="${year} 年倒计时">${cdBlocks(cd.vals)}</div>
          <div class="dash-foot">净额还差 <b class="money">${tv(a.netRemaining)}</b> · 日均 <b class="money">${tv(a.perDayNeed)}</b></div>
        </div>

        <div class="card dash-card dash-cat" data-view="orders" role="button" tabindex="0" title="${year} 各类别订单数（全年档期）">
          <div class="dash-head"><span class="dash-title">${year} 各类别订单数</span><span class="dash-meta">${a.orders || 0} 单</span></div>
          ${catList(a.categories)}
          <div class="dash-foot">按「类别」计数 · 单量占比</div>
        </div>

        <div class="card dash-card" data-view="more" role="button" tabindex="0" title="团队年度目标 · 成交价口径">
          <div class="dash-head"><span class="dash-title">团队年度目标</span><span class="dash-meta">成交价</span></div>
          <div class="dash-goal">
            ${gauge(teamPct, teamTone, '团队')}
            <div class="dash-figs">
              <div class="dash-fig"><span>已回</span><b class="num money">${moneyExact(a.price)}</b></div>
              <div class="dash-fig"><span>目标</span><b class="num money">${moneyExact(a.teamTarget)}</b></div>
            </div>
          </div>
          <div class="dash-foot">成交价还差 <b class="money">${tv(a.teamRemaining)}</b></div>
        </div>
      </section>

      <div class="mods" aria-label="今日结论">
        <div class="mod mod-teal" data-view="growth" role="button" tabindex="0"><span class="mod-k">未来 60 天档期</span><span class="mod-v"><b>${booked}</b><i>/ ${target} 场</i></span><span class="mod-s">已排 / 目标</span></div>
        <div class="mod mod-coral" data-view="growth" role="button" tabindex="0"><span class="mod-k">${over > 0 ? '超额' : '缺口'}</span><span class="mod-v"><b>${over > 0 ? over : gap}</b><i>场</i></span><span class="mod-s">${over > 0 ? '已超目标，不需补缺口' : '日均需 ' + perDayBook + ' 场'}</span></div>
        <div class="mod mod-sky" data-view="growth" role="button" tabindex="0"><span class="mod-k">下月档期</span><span class="mod-v"><b>${c.nextMonthCount || 0}</b><i>场</i></span><span class="mod-s">中位提前期 ${leadMid} 天</span></div>
        <div class="mod mod-gold" data-view="cash" role="button" tabindex="0"><span class="mod-k">应收</span><span class="mod-v">${moneyExact(c.unsettledAmount)}</span><span class="mod-s">${c.unsettledCount || 0} 单未结清</span></div>
        <div class="mod mod-coral" data-view="cash" role="button" tabindex="0"><span class="mod-k">逾期 90 天以上</span><span class="mod-v"><b>${c.overdue90Count || 0}</b><i>单</i></span><span class="mod-s">${moneyW(c.overdue90Amount)} · 占应收 ${pct(c.overdue90Amount, c.unsettledAmount)}%</span></div>
        <div class="mod mod-violet"><span class="mod-k">本周战略重点</span><span class="mod-v">增长</span><span class="mod-s">先钱 → 再交付 → 再档期</span></div>
        <div class="mod mod-gold" data-view="orders" role="button" tabindex="0"><span class="mod-k">本月营收</span><span class="mod-v">${moneyW(c.monthRevenue)}</span><span class="mod-s">${c.monthCount || 0} 单</span></div>
        <div class="mod mod-sky" data-open-wechat role="button" tabindex="0"><span class="mod-k">客资 · 该联系</span><span class="mod-v"><b>${remTotal}</b><i>人</i></span><span class="mod-s">B ${remB} · C ${remC}</span></div>
      </div>

      <div class="bento">
        <div class="card row-card span-6" data-view="growth" role="button" tabindex="0"><div class="card-head"><span class="card-title">未来 8 周 · 档期缺口</span><span class="card-meta">目标 ${g.weekTarget || 4.2} 场/周</span><span class="card-link">明细 ›</span></div><div class="chart">${weekBars(weeks)}</div><div class="legend"><span><i class="solid"></i>已排</span><span><i class="dash"></i>周目标</span></div></div>
        <div class="card row-card span-6" data-view="growth" role="button" tabindex="0"><div class="card-head"><span class="card-title">渠道活跃</span><span class="card-meta">${g.channelsTotal || 0} 家</span></div><div class="channel-wrap">${ring(g.activeChannels90 || 0, g.channelsTotal || 1)}<div class="ch-list">${(g.topChannels || []).slice(0, 3).map((x) => `<div class="ch-row"><span class="ch-name"><b>${esc(x.name)}</b> · ${x.n} 场</span><span class="ch-amt">${moneyW(x.amount)}</span><span class="ch-track"><span class="ch-fill" style="width:${Math.min(100, (x.amount / Math.max(1, (g.topChannels[0] || {}).amount)) * 100)}%"></span></span></div>`).join('')}</div></div><div class="ch-note">今年新合作 <b class="teal">${g.newChannelsYear || 0}</b> 家 · 沉默 B 端 <b>${g.silentCount || 0}</b> 位</div></div>

        <div class="card row-card span-5"><div class="card-head"><span class="card-title">今天该做的 5 件事</span><span class="card-meta">按「钱 → 交付 → 档期」排序</span></div><div class="queue">${q.map((x) => `<button class="q-row" data-${x.kind}="${x.id}"><span class="q-tag ${x.cls}">${x.tag}</span><span style="min-width:0"><span class="q-title">${esc(x.title)}</span><span class="q-sub">${esc(x.sub)}</span></span><span class="q-go">›</span></button>`).join('') || empty('今天没有待办')}</div><div class="queue-foot"><span>全部队列</span><b>${COLLECT().length} 单该催 · ${up.length} 场待确认</b><span style="margin-left:auto">⌘K 搜人</span></div></div>
        <div class="card row-card span-4" data-view="growth" role="button" tabindex="0"><div class="card-head"><span class="card-title">联系人数 · ${yr.cur} vs ${yr.prev}</span><span class="card-meta">今年 ${y26} · 去年 ${y25}</span></div><div class="chart">${inquiryChart()}</div><div class="legend"><span><i class="solid"></i>${yr.cur}</span><span><i class="dash"></i>${yr.prev}</span><span style="margin-left:auto" class="${y26 < y25 ? 'coral' : 'teal'}">${y25 ? (y26 >= y25 ? '+' : '') + Math.round((y26 - y25) / y25 * 100) + '% YoY' : ''}</span></div></div>
        <div class="card row-card span-3" data-view="delivery" role="button" tabindex="0"><div class="card-head"><span class="card-title">交付管道</span><span class="card-meta">${retA.length} 条在管</span></div><div class="deliver-top"><b>${(SNAP.actions && SNAP.actions.retouchTotal) || 0}</b><span>单已过交付日</span></div><div class="deliver-line">${['拍摄', '初修', '选片', '精修', '交付'].map((s, i) => `<div class="deliver-step ${i === 0 ? 'on' : ''}"><i></i>${s}</div>`).join('')}</div><div class="muted" style="font-size:calc(10.5px * var(--fs,1))">在管 婚礼 ${retA.filter((x) => x.category === '婚礼').length} · 活动 ${retA.filter((x) => x.category === '活动').length} · 其他 ${retA.filter((x) => x.category !== '婚礼' && x.category !== '活动').length}</div><div class="warnbox"><b>交付日</b>：约定 ${retPromised}/${retA.length}，其余按品类推算；进度填了 ${retKnown} 条。</div></div>
      </div>
      <div class="footnote"><span>口径：飞书 Base· ${(SNAP.tables && SNAP.tables.orders) || 0} 单 · 客资表 ${(INQ().total) || 0} 人 · 快照 <b>${esc(SNAP.builtAt || '')}</b>${SNAP.stale ? ' · <b class="coral">缓存</b>' : ''}</span><span class="spacer"></span><span>${esc(SNAP.source || 'feishu')} · 写回白名单已启用</span></div>`;
  }

  function headlineHtml(text) {
    const s = esc(text || '');
    return s.replace(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(场|单|万|人|天|%)/g, (m, n, u) => `<span class="num ${u === '场' ? 'teal' : u === '万' ? 'gold' : u === '单' ? 'gold' : 'teal'}">${n}${u}</span>`);
  }

  function weekNo(day) {
    try {
      const d = new Date(day + 'T00:00:00');
      const start = new Date(d.getFullYear(), 0, 1);
      return Math.ceil((((d - start) / 86400000) + start.getDay() + 1) / 7);
    } catch (e) { return '—'; }
  }

  /* ------------------------------------------------ 视图：增长 */
  function viewGrowth() {
    const g = GROW(), c = CORE();
    let rows = CH().slice();
    if (FILTER.growthType === 'B') rows = rows.filter((x) => x.type === 'B');
    if (FILTER.growthType === 'personal') rows = rows.filter((x) => x.type !== 'B');
    if (FILTER.growthType === 'silent') rows = rows.filter((x) => x.type === 'B' && (x.silentDays || 0) > 90);
    if (FILTER.growthQ) {
      const q = FILTER.growthQ.toLowerCase();
      rows = rows.filter((x) => String(x.name).toLowerCase().includes(q));
    }
    const total = rows.length;
    const page = Math.min(PAGE.growth, Math.max(1, Math.ceil(total / PSIZE.growth)));
    rows = rows.slice((page - 1) * PSIZE.growth, page * PSIZE.growth);
    const yr = inqYearPair();
    const target60 = c.target60 || 36, booked60 = c.booked60 || 0;
    const gap60 = c.gap60 == null ? Math.max(0, target60 - booked60) : c.gap60;
    const over60 = c.over60 == null ? Math.max(0, booked60 - target60) : c.over60;
    return `<div class="view-head"><h1>增长</h1><p>下个月有没有活 · 渠道是伙伴，不是背指标的下属</p><span class="spacer"></span><button class="btn" data-copy-prompt="growth">复制走动话术</button></div>
      <div class="stat-grid">
        ${statBox('未来 60 天', `${booked60} / ${target60}`, gapLabel(gap60, over60), 'teal')}
        ${statBox('本周', `${(g.weeks[0] || {}).booked || 0} / ${g.weekTarget || 4.2}`, '目标 4.2 场/周', 'gold')}
        ${statBox('今年新合作', `${g.newChannelsYear || 0} 家`, '近 90 天活跃 ' + (g.activeChannels90 || 0) + ' 家', 'sky')}
        ${statBox('沉默 B 端', `${g.silentCount || 0} 位`, `历史 ${g.silentOrders || 0} 单 / ${moneyW(g.silentAmount || 0)}`, 'coral')}
      </div>
      <div class="two-col" style="margin-top:12px">
        <div class="card"><div class="card-head"><span class="card-title">未来 8 周</span><span class="card-meta">目标 ${g.weekTarget || 4.2}/周</span></div><div class="chart" style="height:180px">${weekBars(g.weeks || [])}</div><div class="legend"><span><i class="solid"></i>已排</span><span><i class="dash"></i>周目标</span></div></div>
        <div class="card"><div class="card-head"><span class="card-title">渠道结构</span><span class="card-meta">${g.channelsTotal || 0} 家</span></div><div class="channel-wrap" style="min-height:150px">${ring(g.activeChannels90 || 0, g.channelsTotal || 1)}<div class="ch-list">${(g.topChannels || []).slice(0, 3).map((x) => `<div class="ch-row"><span class="ch-name"><b>${esc(x.name)}</b> · ${x.n} 场</span><span class="ch-amt">${moneyW(x.amount)}</span></div>`).join('')}</div></div><div class="ch-note">活跃率 ${pct(g.activeChannels90 || 0, g.channelsTotal || 1)}% · 沉默 >90 天 ${g.silentCount || 0} 位</div></div>
      </div>
      <div class="card" style="margin-top:12px">
        <div class="card-head"><span class="card-title">渠道台账</span><span class="card-meta">${total} 家</span></div>
        <div class="toolbar"><div class="seg">${[['all', '全部'], ['B', 'B 端'], ['personal', '个人'], ['silent', '沉默']].map(([k, v]) => `<button class="${FILTER.growthType === k ? 'active' : ''}" data-filter="growthType:${k}">${v}</button>`).join('')}</div><input id="growthQ" placeholder="搜渠道名，回车" value="${esc(FILTER.growthQ)}"><button class="btn" data-apply="growthQ">搜索</button><span class="faint" style="font-size:calc(10px * var(--fs,1))">按「多久没走动」排，不按金额</span></div>
        <div class="table-wrap"><table class="psh"><thead><tr><th>渠道</th><th>类型</th><th>单量</th><th>金额</th><th>最近</th><th>沉默</th></tr></thead><tbody>${rows.map((x) => `<tr data-channel="${esc(x.name)}"><td class="strong">${esc(x.name)}</td><td>${x.type === 'B' ? '<span class="badge teal">B 端</span>' : '<span class="badge">个人</span>'}</td><td class="num">${x.n}</td><td class="num">${moneyW(x.amount)}</td><td>${esc(x.last || '—')}</td><td class="num ${(x.silentDays || 0) > 90 ? 'coral' : ''}">${x.silentDays == null ? '—' : x.silentDays + ' 天'}</td></tr>`).join('') || '<tr><td colspan="6">' + empty('没有匹配的渠道') + '</td></tr>'}</tbody></table></div>
        ${pager('growth', total, PSIZE.growth)}
      </div>
      <div class="two-col" style="margin-top:12px">
        <div class="card"><div class="card-head"><span class="card-title">今年新合作</span><span class="card-meta">${(g.newPartners || []).length} 位</span></div><div class="list">${(g.newPartners || []).map((x) => `<div class="list-row"><span class="name">${esc(x.name)}</span><span class="note">首单 ${esc(x.first || '—')} · ${x.n} 场</span></div>`).join('') || empty('今年还没有新合作')}</div></div>
        <div class="card"><div class="card-head"><span class="card-title">久没走动</span><span class="card-meta">${g.silentCount || 0} 位</span></div><div class="list">${(g.silent || []).map((x) => `<div class="list-row"><span class="name">${esc(x.name)}</span><span class="note">${x.silentDays} 天 · ${x.n} 场</span><button class="act" data-copy-prompt="silent:${esc(x.name)}">话术</button></div>`).join('') || empty('没有沉默 B 端')}</div></div>
      </div>
      <div class="two-col" style="margin-top:12px">
        <div class="card"><div class="card-head"><span class="card-title">联系人数 · ${yr.cur} vs ${yr.prev}</span><span class="card-meta">${((INQ().years || []).find((y) => y.year === yr.cur) || {}).persons || 0} / ${((INQ().years || []).find((y) => y.year === yr.prev) || {}).persons || 0}</span></div><div class="chart" style="height:180px">${inquiryChart()}</div></div>
        <div class="card"><div class="card-head"><span class="card-title">内容带单</span><span class="card-meta">${g.contentOrders || 0} 单</span></div><div class="d-big" style="color:var(--gold)">${g.contentOrders || 0}</div><div class="d-note">内容归因目前只有 ${g.contentOrders || 0} 单。来源字段、笔记链接、曝光数据都还没结构化——先补埋点，再谈内容 ROI。</div><div class="warnbox" style="margin-top:8px"><b>缺口</b>：平台曝光 / 笔记咨询 / 到店转化，三项都没有数。</div></div>
      </div>`;
  }

  /* ------------------------------------------------ 视图：客资 */
  function viewLeads() {
    const all = LEADS();
    let rows = all.slice();
    if (FILTER.leadsType === 'B') rows = rows.filter((x) => x.type === 'B');
    if (FILTER.leadsType === 'C') rows = rows.filter((x) => x.type === 'C');
    if (FILTER.leadsType === 'P0') rows = rows.filter((x) => String(x.pgroup || '').includes('P0'));
    if (FILTER.leadsQ) {
      const q = FILTER.leadsQ.toLowerCase();
      rows = rows.filter((x) => (String(x.name) + ' ' + String(x.text) + ' ' + String(x.action)).toLowerCase().includes(q));
    }
    const total = rows.length;
    const page = Math.min(PAGE.leads, Math.max(1, Math.ceil(total / PSIZE.leads)));
    rows = rows.slice((page - 1) * PSIZE.leads, page * PSIZE.leads);
    const b = all.filter((x) => x.type === 'B').length, c = all.filter((x) => x.type === 'C').length;
    const p0 = all.filter((x) => String(x.pgroup || '').includes('P0')).length;
    const flagged = all.filter((x) => x.flag).length;
    return `<div class="view-head"><h1>客资</h1><p>谁在等我回 · B 端走动，C 端跟咨询</p><span class="spacer"></span><button class="btn" data-copy-prompt="leads">复制今日回访清单</button></div>
      <div class="stat-grid">${statBox('客资总数', all.length, '来自飞书客资表', 'sky')}${statBox('B 端', b, '合作方 / 渠道', 'teal')}${statBox('C 端', c, '新人 / 客户', 'gold')}${statBox('P0 风险', p0, `标记 ${flagged} 条`, 'coral')}</div>
      <div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">客资台账</span><span class="card-meta">${total} 人</span></div>
        <div class="toolbar"><div class="seg">${[['all', '全部'], ['B', 'B 端'], ['C', 'C 端'], ['P0', 'P0 风险']].map(([k, v]) => `<button class="${FILTER.leadsType === k ? 'active' : ''}" data-filter="leadsType:${k}">${v}</button>`).join('')}</div><input id="leadsQ" placeholder="搜名字 / 原话 / 动作，回车" value="${esc(FILTER.leadsQ)}"><button class="btn" data-apply="leadsQ">搜索</button></div>
        <div class="table-wrap"><table class="psh"><thead><tr><th>优先级</th><th>名字</th><th>类型</th><th>最后联系</th><th>天数</th><th>次数</th><th>建议动作</th></tr></thead><tbody>${rows.map((x) => `<tr data-lead="${x.id}"><td>${esc(x.pgroup || '—')}</td><td class="strong">${esc(x.name)}</td><td><span class="badge ${x.type === 'B' ? 'teal' : 'sky'}">${x.type}</span></td><td>${esc(x.last || '—')}</td><td class="num ${x.days > 90 ? 'coral' : ''}">${x.days == null ? '—' : x.days + ' 天'}</td><td class="num">${x.count || 0}</td><td>${esc(x.action || '—')}</td></tr>`).join('') || '<tr><td colspan="7">' + empty('没有匹配的客资') + '</td></tr>'}</tbody></table></div>${pager('leads', total, PSIZE.leads)}</div>
      <div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">C 端待联系（手填）</span><span class="card-meta">${MANUAL.contacts.filter((x) => !x.done).length} 件</span></div><div class="quick"><input id="manualInput" placeholder="姓名或备注，回车添加"><button class="btn" data-manual-add="contacts">＋ 添加</button></div><div style="margin-top:6px">${MANUAL.contacts.slice(0, 10).map((x) => `<div class="manual-row ${x.done ? 'done' : ''}"><button class="chk" data-manual-toggle="contacts:${x.id}">${x.done ? '✓' : ''}</button><span class="txt">${esc(x.text)}</span><button class="del" data-manual-del="contacts:${x.id}">×</button></div>`).join('') || empty('还没有，自己加')}</div></div>`;
  }

  /* ------------------------------------------------ 视图：订单 */
  function viewOrders() {
    const all = O();
    let rows = all.slice();
    if (FILTER.ordersCat !== 'all') rows = rows.filter((x) => x.category === FILTER.ordersCat);
    if (FILTER.ordersQ) {
      const q = FILTER.ordersQ.toLowerCase();
      rows = rows.filter((x) => (String(x.client) + ' ' + String(x.day) + ' ' + String(x.category) + ' ' + String(x.ref) + ' ' + String(x.id)).toLowerCase().includes(q));
    }
    const total = rows.length;
    const page = Math.min(PAGE.orders, Math.max(1, Math.ceil(total / PSIZE.orders)));
    rows = rows.slice((page - 1) * PSIZE.orders, page * PSIZE.orders);
    const c = CORE();
    const cats = Array.from(new Set(all.map((x) => x.category).filter(Boolean))).sort();
    return `<div class="view-head"><h1>订单</h1><p>这单到哪了 · ${all.length} 单可查</p><span class="spacer"></span><button class="btn" data-export="orders">导出 CSV</button></div>
      <div class="stat-grid">${statBox('累计订单', all.length, `今年 ${c.yearCount || 0} 单`, 'sky')}${statBox('今年营收', moneyW(c.yearRevenue), `${c.yearCount || 0} 单`, 'teal')}${statBox('本月', `${c.monthCount || 0} 单`, moneyW(c.monthRevenue), 'gold')}${statBox('客单价', moneyW(c.avgTicket), '全量均值', 'coral')}</div>
      <div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">订单台账</span><span class="card-meta">${total} 条</span></div><div class="toolbar"><input id="ordersQ" placeholder="搜客户 / 日期 / 渠道 / 单号" value="${esc(FILTER.ordersQ)}"><button class="btn" data-apply="ordersQ">搜索</button><select id="ordersCat"><option value="all">全部类别</option>${cats.map((x) => `<option value="${esc(x)}" ${FILTER.ordersCat === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select><span class="faint" style="font-size:calc(10px * var(--fs,1))">点行看详情 / 收款 / 写回</span></div>
      <div class="table-wrap"><table class="psh"><thead><tr><th>档期</th><th>类别</th><th>客户 / 推荐</th><th>金额</th><th>付款</th><th>流程</th><th>主拍</th><th>推荐</th></tr></thead><tbody>${rows.map((x) => `<tr data-order="${esc(x.id)}"><td>${esc(x.day || '—')}</td><td>${esc(x.category || '—')}</td><td class="strong">${esc(x.client || x.ref || '—')}</td><td class="num">${moneyExact(x.price)}</td><td><span class="badge ${x.settled && !x.void ? 'teal' : 'coral'}">${esc(x.pay || '未填')}</span>${x.void ? ' <span class="badge coral" title="退单保留历史，不计营收 / 应收 / 档期">退单</span>' : ''}</td><td>${esc(x.flow && x.flow !== '流程' ? x.flow : '—')}</td><td>${esc(x.photographer || '—')}</td><td>${esc(x.ref || '—')}</td></tr>`).join('') || '<tr><td colspan="8">' + empty('没有匹配的订单') + '</td></tr>'}</tbody></table></div>${pager('orders', total, PSIZE.orders)}</div>`;
  }

  /* ------------------------------------------------ 视图：现金 */
  function viewCash() {
    const c = CORE(), all = COLLECT();
    let rows = all.slice();
    if (FILTER.cashMode === '90') rows = rows.filter((x) => x.aged >= 90);
    if (FILTER.cashMode === '30') rows = rows.filter((x) => x.aged >= 30 && x.aged < 90);
    if (FILTER.cashQ) {
      const q = FILTER.cashQ.toLowerCase();
      rows = rows.filter((x) => (String(x.client) + ' ' + String(x.day) + ' ' + String(x.category) + ' ' + String(x.pay)).toLowerCase().includes(q));
    }
    const total = rows.length;
    const page = Math.min(PAGE.cash, Math.max(1, Math.ceil(total / PSIZE.cash)));
    rows = rows.slice((page - 1) * PSIZE.cash, page * PSIZE.cash);
    const weeks = cashWeeks();
    const todayMD = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
    const markedToday = all.filter((x) => String(x.payNote || '').includes(todayMD)).length;
    return `<div class="view-head"><h1>现金</h1><p>谁欠我钱 · 先打 3 个电话，再谈增长</p><span class="spacer"></span><small style="color:var(--green);font-weight:clamp(300,calc(600 + var(--fw-shift,0)),800)">今天已记 ${markedToday} 单</small><button class="btn" data-copy-prompt="cash">复制催收清单</button></div>
      <div class="stat-grid">${statBox('应收', moneyW(c.unsettledAmount), `${c.unsettledCount || 0} 单`, 'gold')}${statBox('超 90 天', moneyW(c.overdue90Amount), `${c.overdue90Count || 0} 单 · ${pct(c.overdue90Amount, c.unsettledAmount)}%`, 'coral')}${statBox('该催', `${all.length} 单`, moneyW(all.reduce((s, x) => s + (x.amount || 0), 0)), 'teal')}${statBox('客单价', moneyW(c.avgTicket), '全量均值', 'sky')}</div>
      <div class="two-col" style="margin-top:12px"><div class="card"><div class="card-head"><span class="card-title">应收账龄</span><span class="card-meta">${c.unsettledCount || 0} 单</span></div><div class="aging">${agingRows(SNAP.aging || [])}</div><div class="aging-note"><span>口径：成交价 − 已收定金；90 天以上含第 90 天 · 无档期日单列</span><b>${moneyW(c.overdue90Amount)} · ${pct(c.overdue90Amount, c.unsettledAmount)}%</b></div></div><div class="card"><div class="card-head"><span class="card-title">未来 8 周回款</span><span class="card-meta">按档期日估算</span></div><div class="chart" style="height:150px">${cashBars(weeks)}</div><div class="legend"><span><i class="solid"></i>未来档期未收部分</span><span style="margin-left:auto">按未收部分</span></div></div></div>
      <div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">催收队列</span><span class="card-meta">${total} 单</span></div><div class="toolbar"><div class="seg">${[['all', '全部'], ['90', '90+'], ['30', '30–90']].map(([k, v]) => `<button class="${FILTER.cashMode === k ? 'active' : ''}" data-filter="cashMode:${k}">${v}</button>`).join('')}</div><input id="cashQ" placeholder="搜客户 / 日期 / 类别" value="${esc(FILTER.cashQ)}"><button class="btn" data-apply="cashQ">搜索</button></div><div class="table-wrap"><table class="psh"><thead><tr><th>档期</th><th>逾期</th><th>未收</th><th>成交价</th><th>类别</th><th>付款</th><th>备注</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr data-order="${esc(x.id)}"><td>${esc(x.day || '—')}</td><td class="num ${x.aged >= 90 ? 'coral' : ''}">${x.aged} 天</td><td class="num">${moneyW(x.amount)}</td><td class="num">${moneyW(x.price == null ? x.amount : x.price)}</td><td>${esc(x.category || '—')}</td><td><span class="badge coral">${esc(x.pay || '未填')}</span></td><td>${esc(x.payNote || '—')}</td><td><button class="btn" data-mark-call="${esc(x.id)}">标记已催</button></td></tr>`).join('') || '<tr><td colspan="8">' + empty('没有匹配的欠款') + '</td></tr>'}</tbody></table></div>${pager('cash', total, PSIZE.cash)}</div>`;
  }

  function cashWeeks() {
    const t = TODAY();
    const out = [];
    for (let i = 0; i < 8; i++) {
      const start = new Date(t + 'T00:00:00'); start.setDate(start.getDate() + i * 7);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      const s = localDay(start), e = localDay(end);
      const rows = O().filter((x) => !x.void && x.day && x.day >= s && x.day <= e && x.day >= t);
      // 只画未收部分：已付全款 / 免单 / 退单余额 0，不再显示未来回款（issue #1-03）。
      out.push({ label: (start.getMonth() + 1) + '/' + start.getDate(), amount: rows.reduce((a, b) => a + orderOutstanding(b), 0), n: rows.length });
    }
    return out;
  }

  function cashBars(weeks) {
    const W = 520, H = 150, left = 8, bottom = 112, top = 12, max = Math.max(1, ...weeks.map((w) => w.amount));
    const bw = 44, gap = (W - left * 2 - bw * weeks.length) / Math.max(1, weeks.length - 1);
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${weeks.map((d, i) => { const x = left + i * (bw + gap); const bh = Math.max(2, d.amount / max * (bottom - top)); const y = bottom - bh; return `<g><rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="2" fill="var(--teal)" opacity=".7"/><text x="${x + bw / 2}" y="${y - 5}" text-anchor="middle" font-family="var(--mono)" font-size="8" fill="var(--text-3)">${moneyW(d.amount)}</text><text x="${x + bw / 2}" y="${bottom + 15}" text-anchor="middle" font-family="var(--mono)" font-size="8" fill="var(--text-3)">${d.label}</text></g>`; }).join('')}</svg>`;
  }

  /* ------------------------------------------------ 视图：交付 */
  function viewDelivery() {
    const all = RET();
    const active = all.filter(retActive);
    let rows = all.slice();
    if (FILTER.deliveryMode === 'overdue') rows = rows.filter((x) => retActive(x) && x.due_in_days != null && x.due_in_days < 0);
    if (FILTER.deliveryQ) {
      const q = FILTER.deliveryQ.toLowerCase();
      rows = rows.filter((x) => (String(x.category) + ' ' + String(x.photo) + ' ' + String(x.note) + ' ' + String(x.progress) + ' ' + String(x.due || '') + ' ' + String(x.due_source || '')).toLowerCase().includes(q));
    }
    const total = rows.length;
    const page = Math.min(PAGE.delivery, Math.max(1, Math.ceil(total / PSIZE.delivery)));
    rows = rows.slice((page - 1) * PSIZE.delivery, page * PSIZE.delivery);
    const overdueRows = active.filter((x) => x.due_in_days != null && x.due_in_days < 0);
    const overdue = overdueRows.length;
    const oldest = overdueRows.reduce((m, x) => Math.max(m, Math.abs(x.due_in_days || 0)), 0);
    const known = active.filter((x) => x.progress && x.progress !== '未填').length;
    const promised = active.filter((x) => x.due_source === 'promise').length;
    return `<div class="view-head"><h1>交付</h1><p>约定优先 · 没约定按品类推算</p><span class="spacer"></span><button class="btn" data-copy-prompt="delivery">复制派修指令</button></div>
      <div class="stat-grid">${statBox('在管修图', active.length, '未完成 / 未归档', 'sky')}${statBox('超期', overdue, oldest ? `最久 ${oldest} 天` : '没有超期', 'coral')}${statBox('约定日期', `${promised}/${active.length}`, `其余 ${Math.max(0, active.length - promised)} 单按品类推算`, 'gold')}${statBox('进度已填', `${known}/${active.length}`, `填写率 ${pct(known, active.length)}%`, 'teal')}</div>
      <div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">交付队列</span><span class="card-meta">${total} 条</span></div><div class="toolbar"><div class="seg">${[['overdue', '超期'], ['all', '全部']].map(([k, v]) => `<button class="${FILTER.deliveryMode === k ? 'active' : ''}" data-filter="deliveryMode:${k}">${v}</button>`).join('')}</div><input id="deliveryQ" placeholder="搜类别 / 主拍 / 备注 / 日期" value="${esc(FILTER.deliveryQ)}"><button class="btn" data-apply="deliveryQ">搜索</button></div><div class="table-wrap"><table class="psh"><thead><tr><th>拍摄日</th><th>交付日</th><th>剩余</th><th>来源</th><th>类别</th><th>进度</th><th>备注</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr data-retouch="${esc(x.id)}"><td>${esc(x.day || '—')}</td><td>${esc(x.retouchApplicable === false ? '—' : (x.due || '—'))}</td><td class="num ${x.done || x.archived || x.retouchApplicable === false || x.pendingShoot ? '' : retTone(x)}">${esc(x.retouchApplicable === false ? '不修图' : (x.pendingShoot ? '待拍' : (x.done ? '已完成' : (x.archived ? '已归档' : retLeftText(x)))))}</td><td><span class="badge ${x.due_source === 'promise' ? 'teal' : ''}">${esc(x.retouchApplicable === false ? '不修图' : (x.pendingShoot ? '待拍' : (x.done ? '完成' : (x.archived ? '归档' : (x.due_source === 'promise' ? '约定' : '推算')))))}</span></td><td>${esc(x.category)}</td><td><span class="badge ${x.progress === '未填' ? '' : 'teal'}">${esc(x.progress)}</span></td><td>${esc(x.note || '—')}</td><td><button class="btn" data-retouch-open="${esc(x.id)}">处理</button></td></tr>`).join('') || '<tr><td colspan="8">' + empty('没有匹配的交付') + '</td></tr>'}</tbody></table></div>${pager('delivery', total, PSIZE.delivery)}</div>`;
  }
  /* ------------------------------------------------ 视图：更多 */
  function viewMore() {
    const tabs = [['content', '内容'], ['review', '复盘'], ['settings', '设置']];
    return `<div class="view-head"><h1>更多</h1><p>内容 / 复盘 / 设置</p></div><div class="toolbar"><div class="seg">${tabs.map(([k, v]) => `<button class="${FILTER.moreTab === k ? 'active' : ''}" data-more="${k}">${v}</button>`).join('')}</div></div>${FILTER.moreTab === 'content' ? viewContent() : FILTER.moreTab === 'review' ? viewReview() : viewSettings()}`;
  }

  function viewContent() {
    const g = GROW();
    return `<div class="two-col"><div class="card"><div class="card-head"><span class="card-title">内容带单</span><span class="card-meta">${g.contentOrders || 0} 单</span></div><div class="d-big" style="color:var(--gold)">${g.contentOrders || 0}</div><div class="d-note">内容带单目前只有 ${g.contentOrders || 0} 单。笔记链接、曝光、咨询来源都没有结构化，暂不能算内容 ROI。</div></div><div class="card"><div class="card-head"><span class="card-title">先补哪三个字段</span></div><div class="list"><div class="list-row"><span class="name">笔记 / 朋友圈链接</span><span class="note">发布记录</span></div><div class="list-row"><span class="name">咨询来源</span><span class="note">私域 / 公域 / B 端</span></div><div class="list-row"><span class="name">首次触达内容</span><span class="note">归因</span></div></div></div></div><div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">内容日历</span><span class="card-meta">P2</span></div>${empty('内容日历还没接数据源。先在飞书补「发布记录」表，再回来。')}</div>`;
  }

  function viewReview() {
    const trend = (SNAP.trend || []).slice(-12);
    const max = Math.max(1, ...trend.map((t) => t.price));
    const months = (SNAP.inquiry.months || []).slice(-12);
    const yr = inqYearPair();
    return `<div class="two-col"><div class="card"><div class="card-head"><span class="card-title">近 12 个月营收</span><span class="card-meta">按档期日</span></div><div class="chart" style="height:190px">${trend.map((t, i) => { const h = Math.max(2, t.price / max * 150); return `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:3px"><span style="font:9px var(--mono);color:var(--text-3)">${t.price ? moneyW(t.price) : ''}</span><div style="width:70%;height:${h}px;background:var(--teal);opacity:.65;border-radius:2px"></div><span style="font:8px var(--mono);color:var(--text-3)">${t.label.slice(2)}</span></div>`; }).join('')}</div></div><div class="card"><div class="card-head"><span class="card-title">月度汇总</span><span class="card-meta">导出可用</span></div><div class="table-wrap" style="max-height:210px"><table class="psh"><thead><tr><th>月份</th><th>单量</th><th>营收</th></tr></thead><tbody>${trend.map((t) => `<tr><td>${t.label}</td><td class="num">${t.count}</td><td class="num">${moneyW(t.price)}</td></tr>`).join('')}</tbody></table></div></div></div><div class="card" style="margin-top:12px"><div class="card-head"><span class="card-title">经营结论</span><span class="card-meta">只读</span></div><div class="list"><div class="list-row"><span class="name">今年营收</span><span class="note">${moneyW(CORE().yearRevenue)} · ${CORE().yearCount} 单</span></div><div class="list-row"><span class="name">应收 / 超 90 天</span><span class="note">${moneyW(CORE().unsettledAmount)} / ${moneyW(CORE().overdue90Amount)}</span></div><div class="list-row"><span class="name">联系同比</span><span class="note">${((INQ().years || []).find((y) => y.year === yr.cur) || {}).persons || 0} vs ${((INQ().years || []).find((y) => y.year === yr.prev) || {}).persons || 0}</span></div><div class="list-row"><span class="name">交付超期</span><span class="note">${(SNAP.actions && SNAP.actions.retouchTotal) || 0} 单</span></div></div><div class="d-actions"><button class="btn" data-export="orders">导出订单 CSV</button><button class="btn" data-export="channels">导出渠道 CSV</button></div></div>`;
  }

  /* [settings v1.0.0] 设置页：数据源 / 数据健康 / 版本（一行入口 → 子页）。 */
  function viewSettings() {
    if (VERSION_PAGE) return viewVersions();
    const t = SNAP.tables || {};
    const versionCard = `<div class="card" style="margin-top:10px"><div class="card-head"><span class="card-title">版本</span><span class="card-meta">插件壳 v${SHELL_VER}</span></div>
      <button class="ver-row" type="button" data-ver-open aria-label="打开版本子页：插件壳 + 各面板版本"><span class="name">壳 + 各面板版本</span><span class="note">${Object.keys(PART_VER).length} 个面板</span><span class="chev" aria-hidden="true">›</span></button>
    </div>`;
    return `<div class="two-col"><div class="card"><div class="card-head"><span class="card-title">数据源</span><span class="card-meta">${SNAP.stale ? '缓存' : '实时'}</span></div><div class="kv"><span>来源</span><b>飞书 Base</b></div><div class="kv"><span>快照时间</span><b>${esc(SNAP.builtAt || '—')}</b></div><div class="kv"><span>订单 / 咨询</span><b>${t.orders || 0} / ${t.leads || 0}</b></div><div class="kv"><span>修图</span><b>${t.retouch || 0}</b></div><div class="kv"><span>抓取耗时</span><b>${SNAP.fetchSeconds || '—'} 秒</b></div><div class="d-actions"><button class="btn" data-refresh>重新拉飞书</button><button class="btn" data-audit>写回审计</button></div></div><div class="card"><div class="card-head"><span class="card-title">数据健康</span><span class="card-meta">${(SNAP.warnings || []).length} 条提醒</span></div><div class="list">${(SNAP.warnings || []).map((w) => `<div class="list-row"><span class="name">${esc(w)}</span></div>`).join('') || empty('没有提醒')}</div><div class="warnbox" style="margin-top:8px"><b>写回边界</b>：只写付款状态/备注、修图进度/备注、派拍；金额/公式/附件不动。</div></div></div>${versionCard}`;
  }

  /* [settings v1.0.0] 版本子页：壳 + 6 个面板，版本值与顶部 SHELL_VER / PART_VER 同源。 */
  function viewVersions() {
    const rows = Object.keys(PART_VER).map((k) => {
      const lb = PART_LABEL[k] || [k, ''];
      return `<div class="list-row"><span class="name">${esc(lb[0])} · ${esc(k)}</span><span class="note">v${esc(PART_VER[k])} · ${esc(lb[1])}</span></div>`;
    }).join('');
    return `<div class="view-head"><h1>版本</h1><p>插件壳 + 各面板独立 · 改哪升哪</p></div>
      <div class="two-col">
        <div class="card"><div class="card-head"><span class="card-title">插件壳</span><span class="card-meta">hub shell</span></div>
          <div class="kv"><span>版本</span><b>v${esc(SHELL_VER)}</b></div>
          <div class="kv"><span>规则</span><b>改哪升哪</b></div>
          <div class="kv"><span>版本记录</span><b>本插件内版本表</b></div>
          <div class="kv"><span>自测口</span><b>window.__PSH_VER__</b></div>
        </div>
        <div class="card"><div class="card-head"><span class="card-title">面板</span><span class="card-meta">${Object.keys(PART_VER).length} 个</span></div>
          <div class="list">${rows}</div>
        </div>
      </div>
      <div class="d-actions" style="margin-top:10px"><button class="btn" data-ver-back>‹ 返回设置</button></div>`;
  }

  /* ------------------------------------------------ 抽屉 */
  function openDrawer(title, kicker, body) {
    unmax($('#drawer'));
    $('#drawer').classList.remove('drawer-ai');
    $('#drawerKicker').textContent = kicker;
    $('#drawerTitle').textContent = title;
    $('#drawerBody').innerHTML = body;
    $('#drawer').classList.add('open');
    $('#scrim').classList.add('open');
    $('#drawerBody').scrollTop = 0;
  }
  function closeDrawer() {
    unmax($('#drawer'));
    $('#drawer').classList.remove('open');
    $('#scrim').classList.remove('open');
  }

  function orderDrawer(id) {
    const o = byId(O(), id);
    if (!o) return toast('找不到这单');
    const settled = !!o.settled;
    const body = `<div class="d-big" style="color:${settled ? 'var(--teal)' : 'var(--gold)'}">${moneyW(o.price)}</div>
      <div class="d-note">${esc(o.day || '—')} · ${esc(o.category || '—')} · <span class="badge ${settled ? 'teal' : 'coral'}">${esc(o.pay || '未填')}</span></div>
      <div class="kv"><span>客户</span><b>${esc(o.client || '—')}</b></div><div class="kv"><span>流程 / 状态</span><b>${esc(o.flow || '—')} / ${esc(o.orderStatus || '—')}</b></div><div class="kv"><span>主拍 / 团队</span><b>${esc(o.photographer || '—')} / ${esc((o.team || []).join('、') || '—')}</b></div><div class="kv"><span>推荐 / 对接</span><b>${esc(o.ref || '—')} / ${esc(o.handler || '—')}</b></div><div class="kv"><span>成交价 / 已收定金 / 未收</span><b>${moneyW(o.price)} / ${moneyW(o.receivedDeposit != null ? o.receivedDeposit : o.deposit)} / ${moneyW(orderOutstanding(o))}</b></div><div class="kv"><span>拍摄备注</span><b>${esc(o.note || '—')}</b></div><div class="kv"><span>付款备注</span><b>${esc(o.payNote || '—')}</b></div>
      <div class="d-actions"><button class="btn primary" data-write-call="${esc(o.id)}" ${settled ? 'disabled' : ''}>标记已催</button><button class="btn" data-write-paid="${esc(o.id)}" ${settled ? 'disabled' : ''}>标记已结清</button><button class="btn" data-copy-order="${esc(o.id)}">复制摘要</button></div>
      <div class="d-note">写回只改「付款状态 / 付款备注」，不碰金额。写前会读值，写后读回。</div>`;
    openDrawer('订单 · ' + (o.client || o.day || o.id), 'ORDER · ' + (o.day || ''), body);
  }

  function retouchDrawer(id) {
    const r = byId(RET(), id);
    if (!r) return toast('找不到这条修图');
    const opts = ['0.未开始', '1.已发预告', '2.调色中', '3.精修中', '4.待检查', '5.完成', '6.返修中'];
    if (r.progress === '未填') opts.unshift('未填');
    const isPromise = r.due_source === 'promise';
    const oldDue = isPromise ? String(r.due_raw || r.due || '').slice(0, 10) : '';
    const dueNote = isPromise ? '约定' : ('推算 · 默认 ' + (r.defaultDays || '—') + ' 天');
    const left = r.retouchApplicable === false ? '活动拍完即交付' : (r.pendingShoot ? '待拍 · ' + r.day : (r.done ? '已完成' : (r.archived ? '已归档' : retLeftText(r))));
    const body = `<div class="d-big" style="color:var(--gold)">${esc(r.category)}</div><div class="d-note">${esc(r.day)} · 已拍 ${r.aged == null ? '—' : r.aged + ' 天'} · 主拍 ${esc(r.photo)}</div>
      <div class="field"><label>修图进度</label><select id="retouchProgress">${opts.map((x) => `<option value="${x}" ${x === r.progress ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="field"><label>约定交付日（空着按品类推算）</label><input id="retouchDue" type="date" value="${esc(oldDue)}"></div>
      <div class="field"><label>备注</label><textarea id="retouchNote">${esc(r.note || '')}</textarea></div>
      <div class="kv"><span>交付日</span><b>${esc(r.due || '—')} · ${esc(dueNote)}</b></div><div class="kv"><span>剩余</span><b>${esc(left)}</b></div><div class="kv"><span>实际完成</span><b>${esc(r.doneAt || '—')}</b></div><div class="kv"><span>催片次数</span><b>${esc(r.urge || '—')}</b></div><div class="kv"><span>云盘 / 服务器</span><b>${esc(r.baidu || '—')} / ${esc(r.server || '—')}</b></div>
      <div class="d-actions"><button class="btn primary" data-save-retouch="${esc(r.id)}">保存</button><button class="btn" data-copy-retouch="${esc(r.id)}">复制派修话术</button></div><div class="d-note">${r.retouchApplicable === false ? '活动拍完即交付，不进修图队列；这一行只留档。' : (r.pendingShoot ? '未拍，等拍摄后再算交付日；现在不催。' : '只写改过的字段：进度 / 备注 / 约定交付日；写前读值、写后读回。')}</div>`;
    openDrawer('修图 · ' + r.category, 'DELIVERY · ' + r.day, body);
  }
  function leadDrawer(id) {
    const l = byId(LEADS(), id);
    if (!l) return toast('找不到这位客资');
    const body = `<div class="d-big" style="font-size:calc(24px * var(--fs,1))">${esc(l.name)}</div><div class="d-note"><span class="badge ${l.type === 'B' ? 'teal' : 'sky'}">${l.type}</span> ${esc(l.pgroup || '')} · ${esc(l.subtype || '')}</div>
      <div class="kv"><span>最后联系</span><b>${esc(l.last || '—')}（${l.days == null ? '—' : l.days + ' 天前'}）</b></div><div class="kv"><span>咨询次数</span><b>${l.count || 0}</b></div><div class="kv"><span>最后一句</span><b>${esc(l.text || '—')}</b></div><div class="kv"><span>建议动作</span><b>${esc(l.action || '—')}</b></div><div class="kv"><span>备注</span><b>${esc(l.pnote || '—')}</b></div>
      <div class="d-actions"><button class="btn primary" data-copy-lead="${esc(l.id)}">复制回访话术</button><button class="btn" data-local-note="${esc(l.id)}">加本地备注</button></div><div class="d-note">客资只做提醒，不代发微信；B 端走动、C 端跟咨询。</div>`;
    openDrawer('客资 · ' + l.name, 'LEAD · ' + (l.pgroup || ''), body);
  }

  function channelDrawer(name) {
    const c = CH().find((x) => x.name === name);
    if (!c) return toast('找不到渠道');
    const recent = O().filter((x) => x.ref === name).slice(0, 5);
    const body = `<div class="d-big" style="font-size:calc(24px * var(--fs,1))">${esc(c.name)}</div><div class="d-note"><span class="badge ${c.type === 'B' ? 'teal' : ''}">${c.type === 'B' ? 'B 端' : '个人'}</span> ${c.n} 场 · ${moneyW(c.amount)}</div>
      <div class="kv"><span>首单</span><b>${esc(c.first || '—')}</b></div><div class="kv"><span>最近</span><b>${esc(c.last || '—')}</b></div><div class="kv"><span>沉默</span><b>${c.silentDays == null ? '—' : c.silentDays + ' 天'}</b></div>
      <div class="d-actions"><button class="btn primary" data-copy-prompt="channel:${esc(c.name)}">复制近况话术</button></div><div class="d-note">渠道按「多久没走动」排，不按历史金额派指标。</div><div class="card-head" style="margin-top:8px"><span class="card-title">最近订单</span></div><div class="list">${recent.map((x) => srow('单', 'book', esc(x.day || '—') + ' · ' + esc(x.category || '—'), moneyW(x.price), 'data-order="' + esc(x.id) + '"')).join('') || empty('没有订单')}</div>`;
    openDrawer('渠道 · ' + c.name, 'CHANNEL · ' + (c.type === 'B' ? 'B 端' : '个人'), body);
  }

  function openAudit() {
    openDrawer('写回审计', 'AUDIT', '<div class="center">正在读审计…</div>');
    api('audit').then((rows) => {
      const list = (rows && rows.items) || [];
      $('#drawerBody').innerHTML = `<div class="d-note">最近 ${list.length} 条写回记录，落在本机 <code>write-audit.ndjson</code>。</div><div class="list">${list.map((x) => `<div class="list-row"><span class="name">${esc(x.table)} · ${esc(x.recordId)}</span><span class="note">${esc((x.fields && Object.keys(x.fields).join(',')) || '')} · ${esc(x.result || '')}</span></div>`).join('') || empty('还没有写回记录')}</div>`;
    }).catch((e) => { $('#drawerBody').innerHTML = `<div class="d-note">读审计失败：${esc(e.message)}</div>`; });
  }

  /* [ai-copilot v1.0.0] ------------------------------------------------ AI 副驾：今日待办（2026-12-10）
     数据：snapshot.aiTodo = collect.py 合并的 ai-todo.json + schedule-gap.json。
     规则（task-3 rev3）：
       · schedule_gap status=open 永远置顶、不可折叠、写「已 N 天」+「去补录」；
       · ambiguous →「档期待核对」组（可折叠，默认展开）；
       · pending →「待确认档期」组（默认折叠，14 条噪音不盖真漏记）；
       · 顶部结论只统计 open，不把 pending 算成漏记。
     只列事实、不代发微信、不生成话术；所有数据来自 snapshot，不写死。 */
  const AI_CAT = {
    schedule_gap: { label: '档期漏记', badge: 'coral', goto: ['booking/pending', '去补录'] },
    chase_photo: { label: '催图', badge: 'gold', goto: ['post/queue', '去交付队列'] },
    chase_money: { label: '催款', badge: 'coral', goto: ['fund/collect', '催款'] },
    promise: { label: '答应过', badge: 'teal', goto: ['post/queue', '去交付队列'] },
    retouch: { label: '该修图', badge: 'violet', goto: ['post/queue', '去交付队列'] },
    reply: { label: '待回复', badge: 'sky', goto: ['ops/c', '客资'] },
    shoot_prep: { label: '拍摄准备', badge: 'gold', goto: ['shoot/prep', '准备清单'] }
  };
  const AI_GROUP_DEFS = {
    schedule_open: { label: '档期漏记（已确认 · 必须补录）', fixed: true },
    schedule_ambiguous: { label: '档期待核对（姓名 / 单号对不上）', open: true },
    schedule_pending: { label: '待确认档期（只问过，还没定）', open: false },
    chase_customer: { label: '客人催我', open: true },
    chase_peer: { label: '同行 · 合作方催我', open: false },
    promise: { label: '我答应过的', open: false },
    retouch: { label: '该修的图', open: false },
    reply: { label: '待回复', open: false },
    shoot_prep: { label: '拍摄准备', open: false },
    other: { label: '其他', open: false }
  };
  const AI_GROUP_ORDER = ['schedule_open', 'schedule_ambiguous', 'schedule_pending', 'chase_customer', 'chase_peer', 'promise', 'retouch', 'reply', 'shoot_prep', 'other'];

  function aiGroupOf(it) {
    const c = String((it && it.category) || '');
    if (c === 'schedule_gap') {
      if (it.status === 'ambiguous') return 'schedule_ambiguous';
      if (it.status === 'pending') return 'schedule_pending';
      return 'schedule_open'; // open 或不认识的状态一律按真漏记置顶，宁可多提醒
    }
    if (c === 'chase_photo' || c === 'chase_money') {
      return (it.whoType === 'peer' || it.whoType === 'coworker') ? 'chase_peer' : 'chase_customer';
    }
    return AI_GROUP_DEFS[c] ? c : 'other';
  }
  function aiMetaOf(ai) {
    const m = (ai && ai.meta) || {};
    return { ai: m.aiTodo || {}, gap: m.scheduleGap || {} };
  }
  function aiSourceLine(ai) {
    const { ai: am, gap: gm } = aiMetaOf(ai);
    const fmt = (m, label) => {
      if (!m || !m.ok) return label + ' 未生成';
      const when = (m.generatedAt || m.dataEnd || '').replace('T', ' ').slice(5, 16);
      return label + ' ' + (m.count || 0) + ' 条' + (when ? '（' + when + (m.stale ? ' · 已过期' : '') + '）' : '');
    };
    const dataEnd = (ai && ai.dataEnd) || am.dataEnd || gm.dataEnd || '';
    return '数据截至 ' + (dataEnd || '—') + ' · ' + fmt(am, '微信待办') + ' · ' + fmt(gm, '档期对账');
  }
  function aiStaleHtml(ai) {
    const { ai: am, gap: gm } = aiMetaOf(ai);
    const rs = [];
    if (am.ok && am.stale) rs.push('微信待办：' + (am.reason || '已过期'));
    if (gm.ok && gm.stale) rs.push('档期对账：' + (gm.reason || '已过期'));
    if (!rs.length) return '';
    return '<div class="warnbox" style="border-left-color:var(--coral);background:var(--coral-soft)"><b>数据已过期</b>：' + rs.map((x) => esc(x)).join('；') + '。先跑 15 分钟链路或手动生成，别按旧清单做。</div>';
  }
  function aiMissingHtml(ai) {
    const { ai: am, gap: gm } = aiMetaOf(ai);
    const cmd = (ai && ai.commands) || {};
    const miss = [];
    if (!am.ok) miss.push({ label: '微信待办', reason: am.reason || '', cmd: cmd.aiTodo || '见数据链 step_ai_todo' });
    if (!gm.ok) miss.push({ label: '档期漏记对账', reason: gm.reason || '', cmd: cmd.scheduleGap || '见数据链 step_ai_todo' });
    if (!miss.length) return '';
    return '<div class="warnbox" style="border-left-color:var(--coral);background:var(--coral-soft)"><b>还没生成</b>：' + miss.map((x) => esc(x.label)).join(' / ') + '。这里不编数据，先跑生成命令：</div>'
      + miss.map((x) => '<div class="d-note"><b>' + esc(x.label) + '</b>' + (x.reason ? ' · ' + esc(x.reason) : '') + '<br><code style="word-break:break-all;font-size:calc(9.5px*var(--fs,1))">' + esc(x.cmd) + '</code></div>').join('');
  }
  function aiEvidenceHtml(it) {
    const ev = Array.isArray(it.evidence) ? it.evidence.filter(Boolean) : [];
    const reason = it.match && it.match.reason ? String(it.match.reason) : '';
    if (!ev.length && !reason) return '';
    const rows = [];
    if (reason) rows.push('<div style="font-size:calc(10px*var(--fs,1));color:var(--text-3);line-height:1.45">对账：' + esc(reason) + '</div>');
    ev.forEach((e) => {
      rows.push('<div style="display:flex;gap:6px;font-size:calc(10.5px*var(--fs,1));color:var(--text-2);line-height:1.45"><span style="flex:0 0 auto;color:var(--text-3);font-family:var(--mono)">' + esc(e.time || '—') + ' · ' + esc(e.direction || '—') + '</span><span>' + esc(e.text || '') + (e.hit ? ' <span class="badge">命中 ' + esc(e.hit) + '</span>' : '') + '</span></div>');
    });
    return '<details style="margin-top:4px"><summary style="cursor:pointer;font-size:calc(10px*var(--fs,1));color:var(--teal)">' + (reason ? '为什么这么说 · ' : '') + '证据 ' + ev.length + ' 条（时间 / 方向 / 原话）</summary><div style="display:flex;flex-direction:column;gap:3px;margin-top:5px">' + rows.join('') + '</div></details>';
  }
  function aiItemHtml(it, idx) {
    const c = String(it.category || '');
    const cat = AI_CAT[c] || { label: c || '待办', badge: '', goto: ['booking/pending', '看档期'] };
    const isGap = c === 'schedule_gap';
    const who = it.who || it.display || it.name || (c === 'retouch' ? '修图' : '未标姓名');
    let want = String(it.title || '');
    if (who && want.indexOf(who) === 0) want = want.slice(who.length).replace(/^[\s·:：-]+/, '');
    if (isGap) want = it.status === 'ambiguous' ? '档期表未见名字，去核对' : it.status === 'pending' ? '只问过档期，还没定' : '档期表未录入，去补录';
    const p = Number(it.priority);
    const pr = Number.isFinite(p) ? p : (isGap ? 100 : 0);
    const bar = isGap ? 'var(--coral)' : pr >= 90 ? 'var(--coral)' : pr >= 75 ? 'var(--gold)' : pr >= 60 ? 'var(--sky)' : 'var(--text-3)';
    const badge = isGap
      ? (it.status === 'ambiguous' ? '<span class="badge gold">待核对</span>' : it.status === 'pending' ? '<span class="badge">待确认</span>' : '<span class="badge coral">档期漏记</span>')
      : '<span class="badge ' + (cat.badge || '') + '">' + esc(cat.label) + '</span>';
    const prioBadge = pr ? '<span class="badge ' + (pr >= 90 ? 'coral' : pr >= 75 ? 'gold' : 'sky') + '">P' + esc(String(pr)) + '</span>' : '';
    const reBadge = it.reopened ? '<span class="badge gold">复现</span>' : '';
    const line1 = '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:calc(11.5px*var(--fs,1))">' + badge + prioBadge + reBadge + '<b>' + esc(who) + '</b>' + (want ? '<span style="color:var(--text-2)">' + esc(want) + '</span>' : '') + '</div>';
    const bits = [];
    if (isGap) {
      if (it.dueText) bits.push('日期 ' + it.dueText);
      if (it.daysOpen != null) bits.push('已 ' + it.daysOpen + ' 天');
      if (it.firstSeen) bits.push('首次 ' + it.firstSeen);
      if (it.channel) bits.push(it.channel === 'confirmed' ? '已确认档期' : '只问过档期');
    } else {
      if (it.dueText) bits.push('期限 ' + it.dueText);
      if (it.confidence) bits.push(it.confidence === 'high' ? '高置信' : it.confidence === 'medium' ? '中置信' : '待核');
      if (it.source) bits.push(it.source === 'wechat' ? '来自微信' : it.source === 'feishu' ? '来自飞书' : String(it.source));
    }
    const meta = bits.length ? '<div style="font-size:calc(10.5px*var(--fs,1));color:var(--text-3);margin-top:2px">' + bits.map((x) => esc(x)).join(' · ') + '</div>' : '';
    const action = it.action ? '<div style="font-size:calc(10.5px*var(--fs,1));color:var(--text-2);margin-top:2px">要做：' + esc(it.action) + '</div>' : '';
    const refs = it.refs || {};
    const goLabel = isGap ? (it.status === 'pending' ? '去确认' : it.status === 'ambiguous' ? '去核对' : '去补录') : cat.goto[1];
    const btns = ['<button class="btn primary" data-view="' + esc(cat.goto[0]) + '">' + esc(goLabel) + '</button>'];
    if (refs.orderId) btns.push('<button class="btn" data-order="' + esc(refs.orderId) + '">看订单</button>');
    if (refs.retouchId) btns.push('<button class="btn" data-retouch="' + esc(refs.retouchId) + '">看修图</button>');
    btns.push('<button class="btn" data-ai-copy="' + idx + '">复制待办</button>');
    /* 四态回写（2026-12-13）：有飞书 recordId 才给按钮；没有就明说状态层没同步，不假装能点 */
    const recId = String(it.recordId || '');
    const noteVal = it.note ? String(it.note) : '';
    const stateRow = recId
      ? '<div class="d-actions" style="margin-top:4px" data-ai-state-row="' + idx + '">'
        + '<button class="btn" data-ai-state="done" data-ai-idx="' + idx + '">已做</button>'
        + '<button class="btn" data-ai-state="snooze" data-ai-idx="' + idx + '" title="默认稍后 3 天；按住 Shift 点 = 7 天">稍后 3 天</button>'
        + '<button class="btn" data-ai-state="ignore" data-ai-idx="' + idx + '">忽略</button>'
        + '</div><input type="text" data-ai-note="' + idx + '" maxlength="160" placeholder="备注（可选，随状态写进飞书）" value="" '
        + 'style="width:100%;box-sizing:border-box;margin-top:4px;padding:3px 6px;border:1px solid var(--line);border-radius:4px;background:transparent;color:var(--text);font-size:calc(10.5px*var(--fs,1))">'
      : '<div class="d-note" style="margin-top:3px;color:var(--text-3)">状态层未同步：先跑 todo_state.py 才能点「已做 / 稍后 / 忽略」</div>';
    const noteLine = noteVal
      ? '<div style="font-size:calc(10px*var(--fs,1));color:var(--text-3);margin-top:3px">备注：' + esc(noteVal.slice(0, 120)) + '</div>'
      : '';
    return '<div data-ai-id="' + esc(it.id || '') + '" data-ai-key="' + esc(it.stableKey || '') + '" style="border-left:3px solid ' + bar + ';padding:7px 9px;border-radius:4px;background:color-mix(in srgb,var(--surface-2) 40%,transparent)">'
      + line1 + meta + action + noteLine + '<div class="d-actions" style="margin-top:5px">' + btns.join('') + '</div>'
      + stateRow + aiEvidenceHtml(it) + '</div>';
  }
  function aiGroupHtml(key, items) {
    const def = AI_GROUP_DEFS[key] || AI_GROUP_DEFS.other;
    const rows = items.map(aiItemHtml).join('');
    if (key === 'schedule_open') {
      return '<section data-ai-group="schedule_open" style="border:1px solid color-mix(in srgb,var(--coral) 35%,var(--line));border-left:3px solid var(--coral);border-radius:6px;padding:10px;background:color-mix(in srgb,var(--coral-soft) 55%,transparent)">'
        + '<div class="card-head" style="padding:0 0 6px"><span class="card-title" style="color:var(--coral)">' + esc(def.label) + ' · ' + items.length + ' 件</span><span class="card-meta">不补录就一直提醒</span></div>'
        + '<div style="display:flex;flex-direction:column;gap:8px">' + rows + '</div></section>';
    }
    return '<details data-ai-group="' + key + '"' + (def.open ? ' open' : '') + ' style="border:1px solid var(--line);border-radius:6px;padding:8px 10px">'
      + '<summary style="cursor:pointer;font-size:calc(11.5px*var(--fs,1));font-weight:clamp(300,calc(600 + var(--fw-shift,0)),800)">' + esc(def.label) + ' <span class="badge">' + items.length + '</span></summary>'
      + '<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">' + rows + '</div></details>';
  }
  function aiCashFallbackHtml() {
    const collect = COLLECT().slice(0, 3);
    const total = collect.reduce((s, x) => s + (x.amount || 0), 0);
    return '<div class="card-head" style="margin-top:4px"><span class="card-title">旧版兜底 · 只催收</span><span class="card-meta">微信待办恢复后自动替换</span></div>'
      + (collect.length
        ? '<div class="d-big" style="color:var(--gold)">' + moneyW(total) + '</div><div class="d-note">' + collect.length + ' 笔最老的欠款合计 ' + moneyW(total) + '，都是 90 天以上、金额明确、可以电话触达的单（旧版 AI 副驾口径）。</div>'
          + collect.map((x) => '<div class="kv"><span>' + esc(md(x.day)) + ' · ' + esc(x.category) + '</span><b>' + moneyW(x.amount) + ' · ' + (x.aged == null ? '—' : x.aged) + ' 天</b></div>').join('')
        : '<div class="d-note">本地快照里没有未结清单；先刷新飞书快照。</div>')
      + '<div class="d-actions"><button class="btn primary" data-view="fund/collect">去催款</button><button class="btn" data-view="cash">看全部 ' + COLLECT().length + ' 单</button></div>';
  }
  function aiTodoText(it) {
    const cat = AI_CAT[it.category] || {};
    const who = it.who || it.display || '未标姓名';
    const lines = ['【' + (cat.label || it.category || '待办') + '】' + who + (it.title ? ' · ' + it.title : '')];
    if (it.dueText) lines.push('期限：' + it.dueText);
    if (it.category === 'schedule_gap') {
      if (it.daysOpen != null) lines.push('已拖 ' + it.daysOpen + ' 天' + (it.firstSeen ? '（首次 ' + it.firstSeen + '）' : ''));
      if (it.channel) lines.push(it.channel === 'confirmed' ? '渠道：微信已确认档期' : '渠道：微信只问过档期');
      if (it.match && it.match.reason) lines.push('对账：' + it.match.reason);
    }
    if (it.action) lines.push('动作：' + it.action);
    (Array.isArray(it.evidence) ? it.evidence : []).slice(0, 3).forEach((e) => lines.push((e.time || '') + ' ' + (e.direction || '') + '：' + (e.text || '')));
    return lines.join('\n');
  }

  function aiStateWarnHtml(ai) {
    const st = (ai && ai.state) || null;
    if (!st || (st.ok !== false && !st.stale)) return '';
    return '<div class="warnbox" style="border-left-color:var(--coral);background:var(--coral-soft)"><b>状态层没同步</b>：'
      + esc(st.reason || '已完成 / 稍后 / 忽略 这次没有生效，先跑 todo_state.py。') + '</div>';
  }
  function aiHiddenHtml(ai) {
    const h = (ai && ai.counts && ai.counts.hidden) || null;
    const total = h ? Number((h['已完成'] || 0) + (h['稍后'] || 0) + (h['忽略'] || 0)) : 0;
    if (!total) return '';
    return '<div class="d-note">已隐藏 ' + total + ' 条：已完成 ' + (h['已完成'] || 0) + ' · 稍后 ' + (h['稍后'] || 0)
      + ' · 忽略 ' + (h['忽略'] || 0) + '（点过的不再重复出现；到点或有新证据会自动回来）。</div>';
  }

  /** 四态回写：已做 / 稍后（默认 3 天，Shift 7 天）/ 忽略；可带一句备注同写。 */
  async function aiSetState(idx, action, shift) {
    const it = AI_ITEMS[idx];
    if (!it) return toast('这条待办已更新，重开抽屉再点');
    if (!it.recordId) return toast('这条没有飞书记录：先跑 todo_state.py 同步状态层');
    const map = { done: '已完成', snooze: '稍后', ignore: '忽略', reopen: '待办' };
    const status = map[action];
    if (!status) return;
    const days = action === 'snooze' ? (shift ? 7 : 3) : undefined;
    const input = document.querySelector('[data-ai-note="' + idx + '"]');
    const note = input ? String(input.value || '').trim() : '';
    const label = action === 'done' ? '已做' : action === 'snooze' ? ('稍后 ' + days + ' 天') : action === 'ignore' ? '忽略' : '复原';
    toast(label + '：写入飞书…');
    try {
      await api('save-todo-state', { recordId: it.recordId, status, days, note });
      /* 服务端读回一致后才从本地清单移除（不是假装成功）；下一次 15 分钟链会再对一遍。 */
      applyLocalTodoState(it, status);
      toast(label + ' 已写回飞书');
      openAI();
    } catch (err) {
      toast(label + ' 失败：' + ((err && err.message) || err));
    }
  }

  /** 写回成功后本地即时生效：非「待办」从清单移除并计入「已隐藏」，避免要等 15 分钟。 */
  function applyLocalTodoState(it, status) {
    const ai = SNAP && SNAP.aiTodo;
    if (!ai || !Array.isArray(ai.items)) return;
    if (status === '待办') { it.todoStatus = '待办'; it.reopened = false; return; }
    const i = ai.items.indexOf(it);
    if (i >= 0) ai.items.splice(i, 1);
    const c = ai.counts || (ai.counts = {});
    const h = c.hidden || (c.hidden = { '已完成': 0, '稍后': 0, '忽略': 0 });
    h[status] = (h[status] || 0) + 1;
    c.hiddenTotal = (c.hiddenTotal || 0) + 1;
    c.total = Math.max(0, (c.total || ai.items.length + 1) - 1);
  }

  function openAI() {
    const ai = (SNAP && SNAP.aiTodo) || null;
    const items = (ai && Array.isArray(ai.items)) ? ai.items : [];
    AI_ITEMS = items;
    const buckets = {};
    items.forEach((it) => { const g = aiGroupOf(it); (buckets[g] = buckets[g] || []).push(it); });
    const { ai: am } = aiMetaOf(ai);
    const gapOpen = (buckets.schedule_open || []).length;
    const gapAmb = (buckets.schedule_ambiguous || []).length;
    const gapPend = (buckets.schedule_pending || []).length;
    const byCat = {};
    items.forEach((it) => { const c = String(it.category || 'other'); byCat[c] = (byCat[c] || 0) + 1; });
    const actionable = [].concat(
      buckets.schedule_open || [], buckets.chase_customer || [], buckets.chase_peer || [],
      buckets.promise || [], buckets.retouch || [], buckets.reply || [], buckets.shoot_prep || [], buckets.other || []
    );
    actionable.sort((a, b) => items.indexOf(a) - items.indexOf(b));
    const total = actionable.length;
    const parts = [];
    if (gapOpen) parts.push(gapOpen + ' 件档期漏记');
    if (byCat.chase_photo) parts.push(byCat.chase_photo + ' 件催图');
    if (byCat.chase_money) parts.push(byCat.chase_money + ' 件催款');
    if (byCat.promise) parts.push(byCat.promise + ' 件答应过');
    if (byCat.retouch) parts.push(byCat.retouch + ' 件该修的图');
    if (byCat.reply) parts.push(byCat.reply + ' 件待回复');
    if (byCat.shoot_prep) parts.push(byCat.shoot_prep + ' 件拍摄准备');
    const anyData = !!(ai && (ai.ok || items.length));
    const head = !anyData ? '今日待办还没生成'
      : total ? '今天先做 ' + total + ' 件：' + (parts.length ? parts.join('、') : '待办 ' + total + ' 件')
        : '今天没有要你动手的';
    const note = (gapAmb + gapPend)
      ? '<div class="d-note">另有 ' + (gapAmb + gapPend) + ' 条档期不算漏记：待核对 ' + gapAmb + ' 条、只问过待确认 ' + gapPend + ' 条（见下方分组，避免 14 条噪音盖住真漏记）。</div>'
      : '';
    let body = '<div class="d-big" style="font-size:calc(21px*var(--fs,1));line-height:1.3;color:' + (anyData ? 'var(--gold)' : 'var(--coral)') + '">' + esc(head) + '</div>'
      + '<div class="d-note">' + esc(aiSourceLine(ai)) + '</div>'
      + note + aiHiddenHtml(ai) + aiStateWarnHtml(ai) + aiStaleHtml(ai) + aiMissingHtml(ai);

    const top = actionable.slice(0, 5);
    if (top.length) {
      body += '<div class="card-head" style="margin-top:2px"><span class="card-title">先做这 ' + top.length + ' 件</span><span class="card-meta">按「档期漏记 → 优先级」排</span></div>'
        + '<ol data-ai-top style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:calc(11px*var(--fs,1));line-height:1.45">'
        + top.map((it) => {
          const w = it.who || it.display || '未标姓名';
          const t = String(it.title || '');
          const w2 = (w && t.indexOf(w) === 0) ? t.slice(w.length).replace(/^[\s·:：-]+/, '') : t;
          return '<li>' + esc(w) + (w2 ? ' · ' + esc(w2) : '') + '</li>';
        }).join('') + '</ol>';
    }

    AI_GROUP_ORDER.forEach((k) => { if ((buckets[k] || []).length) body += aiGroupHtml(k, buckets[k]); });
    Object.keys(buckets).forEach((k) => { if (AI_GROUP_ORDER.indexOf(k) < 0) body += aiGroupHtml(k, buckets[k]); });

    if (!am.ok) body += aiCashFallbackHtml(); // 旧「催收 3 笔」：只在微信待办缺失时兜底
    body += '<div class="d-note">只列事实：不代发微信、不生成话术。已确认漏记在补录前会天天提醒；待核对 / 待确认不算漏记，先去核。</div>';
    /* 2026-12-11 主理人：顶部 kicker「AI · 今日待办」与标题「AI 副驾 · 今日待办」重复，
       只留主标题；kicker 改成不重复的短标记 AGENT（保留原占位高度，关闭键/头部不跳）。 */
    openDrawer('AI 副驾 · 今日待办', 'AGENT', body);
    $('#drawer').classList.add('drawer-ai'); // 默认 75% 屏高（其他抽屉维持原样）
  }

  /* ------------------------------------------------ 写回 */
  function openWrite(opts) {
    unmax($('#modalWrap .modal'));
    PENDING = opts;
    const showVal = (v) => (v == null || v === '' ? '空' : String(v));
    const rows = Object.keys(opts.fields).map((k) => `<div class="write-field"><div class="wf-label">${esc(k)}</div><div class="wf-values"><span class="old">${esc(showVal(opts.expect[k]))}</span> → <span class="new">${esc(showVal(opts.fields[k]))}</span></div></div>`).join('');
    $('#modalKicker').textContent = 'WRITE · ' + (opts.kicker || '');
    $('#modalTitle').textContent = opts.title || '确认写回';
    $('#modalBody').innerHTML = `<div class="d-note">${esc(opts.hint || '确认后写回飞书；写前读值，写后读回，记审计。')}</div><div class="write-diff">${rows}</div><div class="d-actions"><button class="btn primary" id="modalConfirm">确认写回</button><button class="btn" id="modalCancel">取消</button></div><div class="d-note" id="modalStatus"></div>`;
    $('#modalWrap').classList.add('open');
  }
  function closeModal() { unmax($('#modalWrap .modal')); $('#modalWrap').classList.remove('open'); PENDING = null; }

  async function doWrite() {
    if (!PENDING) return;
    const opts = PENDING;
    const status = $('#modalStatus');
    status.textContent = '写入中…';
    try {
      const res = await api('write', { table: opts.table, recordId: opts.recordId, fields: opts.fields, expect: opts.expect });
      status.textContent = `已写回 · ${res.ms || 0}ms · ${res.auditId || ''}`;
      toast('已写回飞书 · 读回一致');
      closeModal();
      await reloadSnapshot();
      if (opts.after) opts.after(res);
      render();
    } catch (e) {
      status.textContent = '写回失败：' + e.message;
      toast('写回失败：' + e.message);
    }
  }

  function markCall(id) {
    const o = byId(O(), id);
    if (!o) return toast('找不到订单');
    const old = o.payNote || '';
    const stamp = '[控制台] ' + TODAY() + ' 已催，待回';
    openWrite({ table: 'orders', recordId: o.recordId, kicker: '订单', title: '标记已催', fields: { '付款备注': old ? old + '\n' + stamp : stamp }, expect: { '付款备注': old }, hint: '只追加付款备注，不改金额、不改付款状态。', after: () => openDrawer('订单 · ' + (o.client || o.day), 'ORDER', '<div class="d-note">已写回。刷新后看备注。</div>') });
  }
  function markPaid(id) {
    const o = byId(O(), id);
    if (!o) return toast('找不到订单');
    openWrite({ table: 'orders', recordId: o.recordId, kicker: '订单', title: '标记已结清', fields: { '付款状态': '已付余款' }, expect: { '付款状态': o.pay || '' }, hint: '只改付款状态，不改金额。若客户只付了部分，请先手动核对。' });
  }

  function saveRetouch(id) {
    const r = byId(RET(), id);
    if (!r) return toast('找不到修图');
    const progress = ($('#retouchProgress') || {}).value || '';
    const note = ($('#retouchNote') || {}).value || '';
    const due = String(($('#retouchDue') || {}).value || '').trim();
    const oldProgress = r.progress === '未填' ? '' : r.progress;
    const oldDue = r.due_source === 'promise' ? String(r.due_raw || r.due || '').slice(0, 10) : '';
    const fields = {}, expect = {};
    if (progress && progress !== '未填' && progress !== oldProgress) {
      fields['💯修图进度'] = progress; expect['💯修图进度'] = oldProgress;
    }
    if (note !== (r.note || '')) { fields['备注'] = note; expect['备注'] = r.note || ''; }
    if (due !== oldDue) {
      // 区分「没改」和「主动清空」：清空发 null，让飞书列恢复空值、按品类推算（issue #1-06）。
      if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return toast('交付日期要 YYYY-MM-DD');
      fields['📅约定交付日'] = due || null; expect['📅约定交付日'] = oldDue;
    }
    if (!Object.keys(fields).length) return toast('没有改动');
    openWrite({ table: 'retouch', recordId: r.recordId, kicker: '修图', title: '保存修图', fields, expect, hint: '写回修图进度 / 备注 / 约定交付日；不改拍摄日、金额。' });
  }

  /* ------------------------------------------------ 搜索 */
  function paletteItems(q) {
    const s = (q || '').trim().toLowerCase();
    const items = [];
    O().filter((x) => !s || (String(x.client) + ' ' + String(x.day) + ' ' + String(x.category) + ' ' + String(x.ref) + ' ' + String(x.id)).toLowerCase().includes(s)).slice(0, 8).forEach((x) => items.push({ type: 'order', id: x.id, label: (x.day || '—') + ' · ' + (x.client || x.category || '订单'), hint: moneyW(x.price), icon: '单' }));
    LEADS().filter((x) => !s || (String(x.name) + ' ' + String(x.text) + ' ' + String(x.action)).toLowerCase().includes(s)).slice(0, 8).forEach((x) => items.push({ type: 'lead', id: x.id, label: x.name, hint: x.type + ' · ' + (x.days == null ? '—' : x.days + ' 天'), icon: '客' }));
    CH().filter((x) => !s || String(x.name).toLowerCase().includes(s)).slice(0, 6).forEach((x) => items.push({ type: 'channel', id: x.name, label: x.name, hint: x.n + ' 场', icon: '渠' }));
    if (!s) {
      items.push({ type: 'view', id: 'cash', label: '去现金：催收队列', hint: '导航', icon: '→' });
      items.push({ type: 'view', id: 'delivery', label: '去交付：修图进度', hint: '导航', icon: '→' });
      items.push({ type: 'view', id: 'leads', label: '去客资：今日回访', hint: '导航', icon: '→' });
    }
    return items.slice(0, 16);
  }
  function renderPalette(q) {
    const list = paletteItems(q);
    $('#paletteList').innerHTML = list.length ? list.map((x, i) => `<button class="p-item ${i === 0 ? 'sel' : ''}" data-palette="${x.type}:${esc(x.id)}"><span class="p-icon">${x.icon}</span>${esc(x.label)}<span>${esc(x.hint)}</span></button>`).join('') : `<div style="padding:18px;color:var(--text-3);font-size:calc(11.5px * var(--fs,1))">没有匹配。</div>`;
  }
  function openPalette() { unmax($('#paletteWrap .palette')); $('#paletteWrap').classList.add('open'); $('#paletteInput').value = ''; renderPalette(''); setTimeout(() => $('#paletteInput').focus(), 20); }
  function closePalette() { unmax($('#paletteWrap .palette')); $('#paletteWrap').classList.remove('open'); }

  /* ------------------------------------------------ 手动状态 */
  async function saveManual() {
    try { await api('save-state', MANUAL); } catch (e) { toast('本地保存失败：' + e.message); }
  }
  function addManual(key, text) {
    const v = String(text || '').trim();
    if (!v) return;
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: v.slice(0, 200), done: false, created: Date.now() };
    MANUAL[key] = [item].concat(MANUAL[key] || []);
    saveManual(); render();
  }
  function toggleManual(key, id) {
    MANUAL[key] = (MANUAL[key] || []).map((x) => x.id === id ? { ...x, done: !x.done } : x);
    saveManual(); render();
  }
  function removeManual(key, id) {
    MANUAL[key] = (MANUAL[key] || []).filter((x) => x.id !== id);
    saveManual(); render();
  }

  /* ------------------------------------------------ 提示 */
  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------ 复制/导出 */
  function copy(text, msg) {
    let settled = false;
    const done = () => { if (settled) return; settled = true; toast(msg || '已复制'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      // 无焦点/被策略拦截时 clipboard 的 promise 可能永不 settle，给一次兜底提示，别让按钮看起来没反应
      navigator.clipboard.writeText(text).then(done, done);
      setTimeout(done, 250);
    } else { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(ta); done(); }
  }
  function promptFor(kind) {
    const c = CORE();
    if (kind === 'cash') return '帮我处理催款。以下是逾期 30 天以上还没结清的单：\n' + COLLECT().slice(0, 20).map((x) => `- ${x.day}｜${money(x.amount)}｜${x.category}｜${x.pay}｜逾期 ${x.aged} 天`).join('\n') + `\n合计 ${COLLECT().length} 单 / ${money(COLLECT().reduce((s, x) => s + x.amount, 0))}。请按逾期天数分组，每单起草一条微信催款消息，标出该走线下的。`;
    if (kind === 'delivery') return '帮我排交付。以下是已过约定/推算交付日的单：\n' + RET().filter((x) => retActive(x) && x.due_in_days != null && x.due_in_days < 0).map((x) => `- ${x.day}｜${x.due_source === 'promise' ? '约定' : '推算'} ${x.due}｜已过 ${Math.abs(x.due_in_days)} 天｜${x.category}｜主拍 ${x.photo}｜进度 ${x.progress}`).join('\n') + '\n请按「婚礼先于活动、客户催过优先」排一个两周能清完的期。';
    if (kind === 'growth') return '帮我给久没走动的 B 端伙伴发一轮近况：\n' + (GROW().silent || []).map((x) => `- ${x.name}｜上次一起干活 ${x.last || '—'}｜合作 ${x.n} 场`).join('\n') + '\n先给对方一件有用的东西（客片/场地照/好评截图），再问候近况。不要提下单、不要问档期。';
    if (kind === 'leads') return '帮我排今天的客资回访：\n' + LEADS().filter((x) => String(x.pgroup || '').includes('P0')).slice(0, 10).map((x) => `- ${x.name}｜${x.type}｜${x.days} 天前｜${x.text || ''}`).join('\n') + '\n先处理 P0 退单/改期风险，再处理 B 端走动。';
    return '';
  }
  function exportCsv(kind) {
    let rows = [], name = 'export.csv';
    if (kind === 'orders') { rows = [['档期', '类别', '客户', '金额', '付款', '流程', '主拍', '推荐']].concat(O().map((x) => [x.day, x.category, x.client, x.price, x.pay, x.flow, x.photographer, x.ref])); name = 'ForYouth-订单.csv'; }
    if (kind === 'channels') { rows = [['渠道', '类型', '单量', '金额', '最近', '沉默天数']].concat(CH().map((x) => [x.name, x.type, x.n, x.amount, x.last, x.silentDays])); name = 'ForYouth-渠道.csv'; }
    const csv = rows.map((r) => r.map((v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); toast('已导出 ' + name);
  }

  /* ------------------------------------------------ 渲染 */

  function render() {
    if (!SNAP) return;
    const age = SNAP.builtAt ? Math.max(0, Math.round((Date.now() - new Date(SNAP.builtAt).getTime()) / 60000)) : null;
    const dot = age == null ? 'var(--coral)' : age <= 30 ? 'var(--green)' : age <= 120 ? 'var(--gold)' : 'var(--coral)';
    const stampText = SNAP.stale ? stampFull(SNAP.builtAt) : esc((SNAP.builtAt || '').slice(11, 16));
    $('#sync').innerHTML = '<i class="pulse" style="background:' + dot + ';box-shadow:0 0 0 3px color-mix(in srgb, ' + dot + ' 18%, transparent)"></i><span>飞书 · ' + stampText + ' · ' + (SNAP.stale ? '缓存' : '可写') + (age == null ? '' : ' · ' + age + ' 分钟前') + '</span>';
    renderSide();
    const crumb = $('#crumb');
    if (crumb) crumb.innerHTML = crumbHtml();
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === VIEW));
    renderDeck();
    startCountdown();
  }

  function renderError(e) {
    $('#app').innerHTML = `<div class="center">读取失败：${esc(e.message || e)}<div style="margin-top:10px"><button class="btn primary" data-retry>重试</button></div></div>`;
  }

  async function reloadSnapshot() {
    SNAP = await api('snapshot');
    render();
  }


  /* ---------------- 面板拖拽调宽高 ---------------- */
  /* ---------------- 面板拖拽调高度（单面板：宽度内容化，只调高） ---------------- */
  document.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.rz'); if (!h) return;
    const panel = h.closest('.panel'); if (!panel) return;
    const key = panel.dataset.key;
    const startY = e.clientY;
    const r0 = panel.getBoundingClientRect();
    const h0 = r0.height;
    SIZES[key] = SIZES[key] || {};
    let moved = false;
    const move = (ev) => {
      moved = true;
      /* 一旦用户拖高度，解除默认 80vh 上限（默认仍内容化 ≤80vh），否则拖不动 */
      panel.style.maxHeight = 'none';
      const hh = Math.max(220, Math.min(h0 + (ev.clientY - startY), 2400));
      panel.style.height = hh + 'px'; SIZES[key].h = Math.round(hh);
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (moved) { try { localStorage.setItem(SIZES_KEY, JSON.stringify(SIZES)); } catch (err) { } }
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    e.preventDefault();
  });

  /* 顶栏实际高度 → CSS 变量 --topbar-h。
     ≤1180px 顶栏会 flex-wrap 成两行（62px → ~93px），旧代码把 .side / .side-scrim
     的 top 写死 62px，抽屉上半截会被顶栏盖住；.shell 也按 62px 算高度，
     多出的 31px 撑出整页竖向滚动条。这里用真实高度喂给两处 CSS。 */
  function syncTopbarH() {
    const tb = document.querySelector('.topbar');
    if (!tb) return;
    const h = Math.round(tb.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty('--topbar-h', h + 'px');
  }
  syncTopbarH();
  try {
    if (window.ResizeObserver) new ResizeObserver(syncTopbarH).observe(document.querySelector('.topbar'));
  } catch (e) { /* 老引擎忽略：resize 兜底 */ }

  let __rzT = 0;
  window.addEventListener('resize', () => {
    clearTimeout(__rzT);
    __rzT = setTimeout(() => { syncTopbarH(); layoutDeck(); renderSide(); }, 120);
  });

  async function boot() {
    const params = new URLSearchParams(location.search);
    setTheme(params.get('theme') || localStorage.getItem('psh-theme') || DECK_THEME_DEFAULT);
    const typeDefault = { size: 100, weight: 0, font: 'system' };
    if (window.TypeKit) {
      TypeKit.init({
        buttonId: 'typeBtn',
        initial: SELFTEST_MODE ? typeDefault : TYPE,
        persist: !SELFTEST_MODE,
        onChange: (next) => { TYPE = next; syncDeckType(next); }
      });
      TYPE = TypeKit.state;
    }
    applyGlassOff();
    let wantKey = decodeURIComponent((location.hash || '').replace(/^#\/?/, ''));
    if (!wantKey && ['today','growth','leads','orders','cash','delivery','more'].includes(params.get('view'))) wantKey = 'L:' + params.get('view');
    if (['content','review','settings'].includes(params.get('more'))) FILTER.moreTab = params.get('more');
    const forceWork = params.get('workbench') === '1' || params.get('selftest') === '1' || !!wantKey || !!params.get('view') || !!params.get('chase') || params.get('p0') === '1' || params.get('demo') === 'write';
    MODE = forceWork ? 'work' : 'deck';
    document.body.classList.toggle('cd-mode', MODE === 'deck');
    syncActMode();
    initAiFabDrag();
    try { const df = deckFrame(); if (df) df.addEventListener('load', ensureDeckReloadBtn); } catch (e) { /* ignore */ }
    try {
      const [snap, st] = await Promise.all([api('snapshot'), api('state').catch(() => null)]);
      SNAP = snap;
      if (st) MANUAL = { todos: st.todos || [], contacts: st.contacts || [] };
      if (snap.stale) toast('飞书拉取失败，显示上次缓存');
      render();
      if (!forceWork) {
        enterDeck(params.get('node') || '', params.get('tab') || '');
        window.__PSH__.bootMs = performance.now() - BOOT_START;
        return;
      }
      if (wantKey) openPanel(wantKey); else render();
      if (params.get('demo') === 'write') { setTimeout(() => { const m = $('#app [data-mark-call]'); if (m) m.click(); }, 500); }
      if (['photo', 'money'].includes(params.get('chase'))) { openPanel(keyOf('today', 'now')); openChase(params.get('chase')); }
      if (params.get('p0') === '1') { openPanel(keyOf('today', 'now')); openP0(); }
    } catch (e) { renderError(e); }
  }

  window.addEventListener('hashchange', () => {
    const hv = decodeURIComponent((location.hash || '').replace(/^#\/?/, ''));
    if (MODE === 'deck') { MODE = 'work'; const h = $('#cdHost'); if (h) h.hidden = true; document.body.classList.remove('cd-mode'); }
    if (hv) openPanel(hv); else openPanel(keyOf('today', 'now'));
  });

  /* ------------------------------------------------ 事件 */
  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-open-wechat]')) { openWechat(); return; }

    const back = e.target.closest('[data-back]');
    if (back) { if (ACTIVE && isLegacyKey(ACTIVE)) { closePanel(ACTIVE); } else { openPanel(keyOf('today', 'now')); } return; }
    const openKey = e.target.closest('[data-open-key]');
    if (openKey) { openPanel(openKey.dataset.openKey); return; }
    const closeBtn = e.target.closest('[data-close]');
    if (closeBtn) { e.stopPropagation(); closePanel(closeBtn.dataset.close); return; }
    const resetBtn = e.target.closest('[data-reset]');
    if (resetBtn) { e.stopPropagation(); resetPanel(resetBtn.dataset.reset); return; }
    if (e.target.closest('#actModeBtn')) { toggleDeckMode(); return; }
    if (e.target.closest('#deckBtn')) { enterDeck(LAST_DECK.node, LAST_DECK.tab); return; }
    if (e.target.closest('#navBtn')) { toggleSide(); return; }
    if (e.target.closest('#sideScrim')) { closeSide(); return; }

    const nav = e.target.closest('[data-view]');
    if (nav) {
      const v = nav.dataset.view;
      if (v.includes('/')) { openPanel(v); return; }
      const grp = NAV.find((n) => n.id === v);
      openPanel(grp ? keyOf(grp.id, grp.leaves[0].id) : 'L:' + v);
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) { FILTER.moreTab = more.dataset.more; VERSION_PAGE = false; render(); return; }
    /* [settings v1.0.0] 版本子页：一行入口点开 / 返回 */
    if (e.target.closest('[data-ver-open]')) { VERSION_PAGE = true; render(); return; }
    if (e.target.closest('[data-ver-back]')) { VERSION_PAGE = false; render(); return; }
    const filter = e.target.closest('[data-filter]');
    if (filter) { const [k, v] = filter.dataset.filter.split(':'); FILTER[k] = v; PAGE[k.replace(/Type|Mode/, '')] = 1; render(); return; }
    const apply = e.target.closest('[data-apply]');
    if (apply) { FILTER[apply.dataset.apply] = ($('#' + apply.dataset.apply) || {}).value || ''; PAGE[apply.dataset.apply.replace('Q', '')] = 1; render(); return; }
    const page = e.target.closest('[data-page]');
    if (page) { const [k, v] = page.dataset.page.split(':'); PAGE[k] = Number(v); render(); return; }
    const mark = e.target.closest('[data-mark-call]');
    if (mark) { e.stopPropagation(); markCall(mark.dataset.markCall); return; }
    const order = e.target.closest('[data-order]');
    if (order) { orderDrawer(order.dataset.order); return; }
    const ret = e.target.closest('[data-retouch]');
    if (ret) { retouchDrawer(ret.dataset.retouch); return; }
    const lead = e.target.closest('[data-lead]');
    if (lead) { leadDrawer(lead.dataset.lead); return; }
    const ch = e.target.closest('[data-channel]');
    if (ch) { channelDrawer(ch.dataset.channel); return; }
    const call = e.target.closest('[data-write-call]');
    if (call) { markCall(call.dataset.writeCall); return; }
    const paid = e.target.closest('[data-write-paid]');
    if (paid) { markPaid(paid.dataset.writePaid); return; }
    const save = e.target.closest('[data-save-retouch]');
    if (save) { saveRetouch(save.dataset.saveRetouch); return; }
    const copyBtn = e.target.closest('[data-copy-prompt]');
    if (copyBtn) { const k = copyBtn.dataset.copyPrompt.split(':')[0]; copy(promptFor(k === 'silent' || k === 'channel' ? 'growth' : k), '已复制话术'); return; }
    const copyOrder = e.target.closest('[data-copy-order]');
    if (copyOrder) { const o = byId(O(), copyOrder.dataset.copyOrder); if (o) copy(`【订单】${o.day} ${o.category} ${money(o.price)} ${o.pay} ${o.client || ''}`, '已复制订单摘要'); return; }
    const copyLead = e.target.closest('[data-copy-lead]');
    if (copyLead) { const l = byId(LEADS(), copyLead.dataset.copyLead); if (l) copy(`【客资】${l.name}（${l.type}）最后联系 ${l.last}，${l.days} 天前。建议：${l.action}`, '已复制回访话术'); return; }
    const copyRet = e.target.closest('[data-copy-retouch]');
    if (copyRet) { const r = byId(RET(), copyRet.dataset.copyRetouch); if (r) copy(`【派修】${r.day} ${r.category} 主拍 ${r.photo} 已 ${r.aged} 天，进度 ${r.progress}。请优先安排。`, '已复制派修话术'); return; }
    const aiCopy = e.target.closest('[data-ai-copy]');
    if (aiCopy) { const it = AI_ITEMS[Number(aiCopy.dataset.aiCopy)]; if (it) copy(aiTodoText(it), '已复制待办'); else toast('这条待办已更新，重开抽屉再复制'); return; }
    const aiState = e.target.closest('[data-ai-state]');
    if (aiState) { aiSetState(Number(aiState.dataset.aiIdx), aiState.dataset.aiState, e.shiftKey); return; }
    const localNote = e.target.closest('[data-local-note]');
    if (localNote) { const l = byId(LEADS(), localNote.dataset.localNote); if (l) { addManual('contacts', l.name + ' · ' + (l.action || '回访')); toast('已加到 C 端待联系'); } return; }
    const manualAdd = e.target.closest('[data-manual-add]');
    if (manualAdd) { const input = $('#manualInput'); addManual(manualAdd.dataset.manualAdd, input ? input.value : ''); return; }
    const manualToggle = e.target.closest('[data-manual-toggle]');
    if (manualToggle) { const [k, id] = manualToggle.dataset.manualToggle.split(':'); toggleManual(k, id); return; }
    const manualDel = e.target.closest('[data-manual-del]');
    if (manualDel) { const [k, id] = manualDel.dataset.manualDel.split(':'); removeManual(k, id); return; }
    const exportBtn = e.target.closest('[data-export]');
    if (exportBtn) { exportCsv(exportBtn.dataset.export); return; }
    const chaseBtn = e.target.closest('[data-chase]');
    if (chaseBtn) { openChase(chaseBtn.dataset.chase); return; }
    if (e.target.closest('[data-p0]')) { openP0(); return; }
    const chaseCopy = e.target.closest('[data-chase-copy]');
    if (chaseCopy) { const [k, i] = chaseCopy.dataset.chaseCopy.split(':'); const t = chaseCopyText(k, Number(i)); if (t) copy(t, '已复制待办'); return; }
    const copyWx = e.target.closest('[data-copy-wx]');
    if (copyWx) { copy(copyWx.dataset.copyWx, '已复制微信号'); return; }
    const audit = e.target.closest('[data-audit]');
    if (audit) { openAudit(); return; }
    const refresh = e.target.closest('[data-refresh]');
    if (refresh) { await doRefresh(); return; }
    const retry = e.target.closest('[data-retry]');
    if (retry) { boot(); return; }
    const ai = e.target.closest('[data-open-ai]');
    if (ai) {
      if (FAB_JUST_DRAGGED || Date.now() < FAB_CLICK_BLOCK_UNTIL) { FAB_JUST_DRAGGED = false; return; }
      openAI(); return;
    }
    const vact = e.target.closest('[data-voice-act]');
    if (vact) {
      const act = vact.dataset.voiceAct;
      const text = (($('#voiceSay') && $('#voiceSay').textContent) || '').trim();
      if (act === 'copy') { if (text) copy(text, '已复制语音文本'); }
      else if (act === 'search') {
        if (text) {
          voiceReset(); openPalette();
          const pi = $('#paletteInput');
          if (pi) { pi.value = text; pi.dispatchEvent(new Event('input', { bubbles: true })); pi.focus(); }
          toast('已填进搜索（未自动发送）');
        }
      }
      else if (act === 'retry') { voiceReset(); startVoiceCapture(); }
      else if (act === 'cancel') { voiceReset(); }
      return;
    }
    const palette = e.target.closest('[data-palette]');
    if (palette) {
      const [type, id] = palette.dataset.palette.split(':');
      closePalette();
      if (type === 'order') orderDrawer(id);
      else if (type === 'lead') leadDrawer(id);
      else if (type === 'channel') channelDrawer(id);
      else if (type === 'view') { VIEW = id; render(); }
      return;
    }
    if (e.target.closest('#modalConfirm')) { doWrite(); return; }
    if (e.target.closest('#modalCancel') || e.target.closest('#modalClose')) { closeModal(); return; }
    if (e.target.closest('#drawerClose') || e.target.closest('#scrim')) { closeDrawer(); return; }
    if (e.target.closest('#reloadBtn')) { reloadPage(); return; }
    if (e.target.closest('#searchBtn')) { openPalette(); return; }
    if (e.target.closest('#aiBtn')) { openAI(); return; }
    if (e.target.closest('#refreshBtn')) { await doRefresh(); return; }
    if (e.target.closest('#glassBtn')) { setGlassOff(!GLASS_OFF); return; }
    if (e.target.closest('.theme-dot')) { setTheme(e.target.closest('.theme-dot').dataset.themeChoice); return; }
    if (e.target.id === 'paletteWrap') { closePalette(); return; }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (!e.metaKey && !e.ctrlKey && e.altKey && String(e.key).toLowerCase() === 'r') { e.preventDefault(); reloadPage(); return; }
    if (e.key === 'Escape') { closePalette(); closeDrawer(); closeModal(); voiceReset(); return; }
    const input = e.target;
    if (input && input.id === 'paletteInput' && e.key === 'Enter') {
      const first = $('#paletteList .p-item');
      if (first) first.click();
      return;
    }
    if (input && input.id === 'manualInput' && e.key === 'Enter') { addManual('contacts', input.value); return; }
    if (input && ['ordersQ', 'leadsQ', 'cashQ', 'deliveryQ', 'growthQ'].includes(input.id) && e.key === 'Enter') {
      FILTER[input.id] = input.value; PAGE[input.id.replace('Q', '')] = 1; render();
    }
  });

  document.addEventListener('change', (e) => {
    if (e.target.id === 'ordersCat') { FILTER.ordersCat = e.target.value; PAGE.orders = 1; render(); }
  });

  $('#paletteInput').addEventListener('input', (e) => renderPalette(e.target.value));

  async function doRefresh() {
    const btn = $('#refreshBtn');
    if (btn) { btn.disabled = true; btn.classList.add('spin'); }
    if (MODE === 'deck') {
      /* 驾驶舱里刷新要同时重渲染 iframe 内的 deck（父文档动作组统一入口） */
      try { await refreshDeckData(); }
      finally { if (btn) { btn.disabled = false; btn.classList.remove('spin'); } }
      return;
    }
    toast('正在拉飞书…');
    try {
      const fresh = await api('refresh');
      if (fresh && fresh.stale) throw new Error(fresh.staleReason || '拉取失败，返回了旧快照');
      SNAP = fresh;
      MANUAL = await api('state').catch(() => MANUAL);
      toast('飞书已刷新 · ' + stampFull(SNAP && SNAP.builtAt));
      render();
    } catch (e) {
      if (SNAP) SNAP = { ...SNAP, stale: true, staleReason: (e && e.message) || String(e) };
      try { render(); } catch (err) { /* 旧快照不可渲染时不覆盖当前页 */ }
      toast('刷新失败：' + ((e && e.message) || e) + ' · 仍显示旧快照 ' + stampFull(SNAP && SNAP.builtAt));
    }
    finally { if (btn) { btn.disabled = false; btn.classList.remove('spin'); } }
  }

  /* ============================================================
     三维链路舱 · 真实快照 → 模块视图模型（唯一数据源）
     链路舱只读：不 fetch、不写飞书；所有数字来自与本控制台同一份 SNAP。
     ============================================================ */
  const DECK_THEME_DEFAULT = 'paper';
  const DECK_THEME_IDS = ['paper', 'sand', 'mist', 'gray18', 'cyber', 'glass-day', 'glass-night', 'glass-white', 'glass-cream', 'glass-photo', 'glass-photo-night'];
  /* 6 节点 → 工作台面板；后 6 行是旧 id 别名（深链 / 书签 / 手机会话不断） */
  const DECK_PANEL = {
    create: 'create/plan', ops: 'ops/c', booking: 'booking/pending', shoot: 'shoot/week',
    post: 'post/queue', fund: 'fund/collect', connect: 'shoot/week',
    leads: 'ops/c', retouch: 'post/queue', delivery: 'post/queue',
    cash: 'fund/collect', repeat: 'ops/c', growth: 'ops/b',
  };

  function deckMonths(n) {
    const base = new Date(TODAY() + 'T00:00:00');
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      out.push({ ym: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), label: (d.getMonth() + 1) + '月' });
    }
    return out;
  }
  function deckMonthSeries(rows, getDay, months, getValue) {
    const map = {};
    (rows || []).forEach((x) => {
      const d = String((getDay || ((y) => y.day))(x) || '').slice(0, 7);
      if (!d) return;
      map[d] = (map[d] || 0) + (getValue ? Number(getValue(x)) || 0 : 1);
    });
    return months.map((m) => map[m.ym] || 0);
  }
  function deckWeeks(offset, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const start = addDay(TODAY(), offset + i * 7);
      const end = addDay(start, 6);
      const rows = O().filter((o) => !o.void && o.day && o.day >= start && o.day <= end);
      const d = new Date(start + 'T00:00:00');
      // 金额按未收部分（成交价 − 已收定金）算：已结清 / 免单 / 退单为 0（issue #1-01/02/03）。
      out.push({ label: (d.getMonth() + 1) + '/' + d.getDate(), days: rows.length, amount: rows.reduce((a, b) => a + orderOutstanding(b), 0) });
    }
    return out;
  }
  function deckRowStatus(v) {
    const s = String(v == null ? '' : v);
    if (!s || s === '—') return '—';
    return s;
  }
  /* 2026-12-10 主理人：节点模块副行文字不加标点/符号，只留纯文字（所有形态/Qoder 同源） */
  function plainSub(v) {
    return String(v == null ? '' : v)
      .replace(/（[^）]*）/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[·•]/g, ' ')
      .replace(/[¥￥]/g, ' ')
      .replace(/[，,、：:；;。！!？?]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function deckModules() {
    const c = CORE(), g = GROW(), inq = INQ(), a = ANNUAL();
    const rem = (inq.reminder || {}), rs = rem.stats || {};
    const bList = (rem.b || []).slice();
    const cList = (rem.c || []).slice();
    const orders = O().filter((x) => !x.void), ret = RET(), collect = COLLECT();
    const today = TODAY();
    const months = deckMonths(8);
    const labels = months.map((m) => m.label);
    const up = (SNAP.actions && SNAP.actions.upcoming) || [];
    const shootToday = orders.filter((o) => o.day === today).length;
    const shootWeek = orders.filter((o) => o.day && o.day >= today && o.day <= addDay(today, 6)).length;

    /* 本月 / 上月联系（飞书客资表核心指标） */
    const thisMonth = today.slice(0, 7);
    const monthPersons = ((inq.months || []).find((x) => x.ym === thisMonth) || {}).persons || 0;
    const prevYm = (() => { const d = new Date(today + 'T00:00:00'); d.setMonth(d.getMonth() - 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); })();
    const prevPersons = ((inq.months || []).find((x) => x.ym === prevYm) || {}).persons || 0;

    /* 01 创作（内容 → 客资的入口；飞书还没有内容表，先用「已完成」的单做可复用客片） */
    const retDone = ret.filter((x) => /完成/.test(String(x.progress || '')));
    const createMonths = deckMonthSeries(ret, (x) => x.day, months);
    const create = {
      idx: '01', name: '创作', en: 'CREATE', tone: 'amber', sev: 'ok',
      pill: '可做内容 ' + retDone.length + ' 单',
      sub: plainSub('已交片 ' + retDone.length + ' 单 · 在修 ' + (ret.length - retDone.length) + ' 单'),
      kpis: [
        [String(retDone.length), '单', '可做内容', '已交片 · 进度=完成'],
        [String(ret.length - retDone.length), '单', '在修（下批素材）', '交片后进候选'],
        [String(g.contentOrders || 0), '单', '内容带单', '归因未结构化'],
      ],
      cols: ['类别', '主拍', '交片', '能做什么'],
      rows: retDone.slice(0, 8).map((x) => [esc(x.category || '—'), esc(x.photo || '—'), esc(String(x.doneAt || x.due || x.day || '').slice(5)), '客片 / 花絮 / 好评截图']),
      chart: createMonths, chartLabels: labels, unit: '单', chartLabel: '近 8 个月已交付（可做内容的素材量）',
      src: '飞书 · 修图进度（进度=完成）',
      alerts: [
        ['warn', '内容计划表未接入', '选题 / 平台 / 截止三项都没有数，创作目前只剩「可复用客片」。', '看缺口'],
        ['warn', '发布记录 0 条', '没有发布记录就算不出「内容 → 咨询」归因，只能看总量。', '看口径'],
        ['good', '可复用客片 ' + retDone.length + ' 单', '只拿已标完成的单做内容，避免半成品外发。', '看候选'],
      ],
    };

    /* 02 运营（微信客资为主；B 端渠道 / 沉默预警挂在异常里） */
    const prio = cList.concat(bList);
    const cDecision = rs.cDecision || 0;
    const ops = {
      idx: '02', name: '运营', en: 'OPS', tone: 'cyan', sev: (rs.b || rs.c) ? 'warn' : 'ok',
      pill: '待跟进 ' + (rs.total || 0) + ' 人',
      sub: plainSub('本月（截至今日）' + monthPersons + ' 人 · 上月 ' + prevPersons + ' 人'),
      kpis: [
        [String(inq.total || 0), '人', '客资总库', 'B ' + ((inq.byType || {}).B || 0) + ' / C ' + ((inq.byType || {}).C || 0)],
        [String(rs.total || 0), '人', '待跟进', 'B ' + (rs.b || 0) + ' · C ' + (rs.c || 0)],
        [String(monthPersons), '人', '本月联系', '上月 ' + prevPersons + ' 人'],
      ],
      cols: ['客户', '类型', '最近联系', '状态'],
      rows: prio.slice(0, 8).map((x) => [esc(x.name || '—'), (x.type === 'C' ? 'C 端' : 'B 端') + (x.subtype ? ' · ' + esc(x.subtype) : ''), esc(x.last || '—'), (x.days == null ? '—' : x.days + ' 天没联系')]),
      chart: deckMonthSeries(inq.months || [], (x) => x.ym + '-01', months, (x) => x.persons), chartLabels: labels, unit: '人', chartLabel: '飞书客资表 · 近 8 个月联系人数',
      side: {
        title: '飞书客资表 · 本月速览',
        rows: [
          ['本月联系', monthPersons + ' 人'],
          ['上月联系', prevPersons + ' 人'],
          ['B 端待联系', (rs.b || 0) + ' 人'],
          ['C 端待联系', (rs.c || 0) + ' 人'],
          ['最久未联系', (rs.oldestDays == null ? '—' : rs.oldestDays) + ' 天'],
        ],
        note: '最久未联系：' + (rs.oldestName || '—') + '。数据来自飞书客资表（人工填写）。口径：只有「问过档期」才算客资；B >30 天、C ≤14 天才进提醒，已剔除未问档期 ' + (rs.excludedNoSchedule || 0) + ' 人。',
      },
      src: '飞书客资表 · 人工填写 ' + (inq.total || 0) + ' 条',
      alerts: [
        [(rs.c || 0) ? 'bad' : 'good', 'C 端待联系 ' + (rs.c || 0) + ' 人', '问过档期且 ≤14 天未定档，优先级最高。', '去联系'],
        [(rs.b || 0) ? 'warn' : 'good', 'B 端待联系 ' + (rs.b || 0) + ' 人', '>30 天没联系；按问档期次数↓、同次数按沉默天数↓。', '看名单'],
        [(g.silentCount || 0) ? 'warn' : 'good', '沉默渠道 ' + (g.silentCount || 0) + ' 家（>90 天没出单）', '历史 ' + (g.silentOrders || 0) + ' 单 / ' + moneyW(g.silentAmount || 0) + '。', '看渠道'],
      ],
    };

    /* 03 定档（原「接单」：报价 → 收定金 → 锁档） */
    const bookRows = orders.filter((o) => o.day && o.day >= today && o.day <= addDay(today, 60)).sort((x, y) => (x.day < y.day ? -1 : 1));
    const booked60 = c.booked60 == null ? bookRows.length : c.booked60;
    const target60 = c.target60 || 36;
    const gap60 = c.gap60 == null ? Math.max(0, target60 - booked60) : c.gap60;
    const over60 = c.over60 == null ? Math.max(0, booked60 - target60) : c.over60;
    const depositMiss = bookRows.filter((o) => !depositPaid(o)).length;
    const weeksBook = deckWeeks(0, 8);
    const booking = {
      idx: '03', name: '定档', en: 'BOOKING', tone: 'amber', sev: depositMiss ? 'danger' : 'warn',
      pill: '未来 60 天 ' + booked60 + ' 场',
      sub: plainSub('目标 ' + target60 + ' 场 · ' + gapLabel(gap60, over60)),
      kpis: [
        [String(booked60), '场', '未来 60 天', '目标 ' + target60],
        [String(over60 > 0 ? over60 : gap60), '场', over60 > 0 ? '超额' : '缺口', over60 > 0 ? '已超目标，不需补缺口' : '日均需 ' + (target60 / 60).toFixed(1) + ' 场'],
        [String(depositMiss), '场', '未收定金', '排了档没收钱 = 跳单风险'],
      ],
      cols: ['日期', '类别', '金额', '状态'],
      rows: bookRows.slice(0, 8).map((o) => [esc(String(o.day || '').slice(5)), esc(o.category || '—'), esc(moneyW(o.price)), deckRowStatus(o.pay || '未填')]),
      chart: weeksBook.map((w) => w.booked || w.days || 0), chartLabels: weeksBook.map((w) => w.label), unit: '场', chartLabel: '未来 8 周已排场次',
      src: '飞书 · 档期表',
      alerts: [
        [depositMiss ? 'bad' : 'good', '未来 60 天 ' + bookRows.length + ' 场中 ' + depositMiss + ' 场未收定金', '已排日期但没付定金，存在跳单风险。', '去催款'],
        over60 > 0
          ? ['good', '未来 60 天已超额 ' + over60 + ' 场', '目标 ' + target60 + ' 场，已排 ' + booked60 + ' 场；不再触发缺口预警。', '看档期']
          : [gap60 ? 'warn' : 'good', '未来 60 天还缺 ' + gap60 + ' 场', '目标 ' + target60 + ' 场，已排 ' + booked60 + ' 场。', '看档期'],
        ['warn', '本周已排 ' + (((g.weeks || [])[0] || {}).booked || 0) + ' / ' + (g.weekTarget || 4.2) + ' 场', '按周目标看，不是按天。', '看明细'],
      ],
    };

    /* 04 拍摄 */
    const shoot14 = orders.filter((o) => o.day && o.day >= today && o.day <= addDay(today, 14)).sort((x, y) => (x.day < y.day ? -1 : 1));
    const shootMiss = shoot14.filter((o) => !depositPaid(o)).length;
    const byDay = {};
    shoot14.forEach((o) => { (byDay[o.day] = byDay[o.day] || []).push(o); });
    const clash = Object.keys(byDay).filter((d) => byDay[d].length > 1).length;
    const shoot = {
      idx: '04', name: '拍摄', en: 'SHOOT', tone: 'cyan', sev: shootMiss ? 'warn' : 'ok',
      pill: '未来 14 天 ' + shoot14.length + ' 场',
      sub: plainSub('本周 ' + shootWeek + ' 场 · 今天 ' + shootToday + ' 场'),
      kpis: [
        [String(shoot14.length), '场', '未来 14 天', '本周 ' + shootWeek + ' 场'],
        [String(shootToday), '场', '今天', shootToday ? '已排今天' : '今天无拍摄'],
        [String(clash), '天', '同日多场', '需确认机位 / 人手'],
      ],
      cols: ['日期', '类别', '主拍', '状态'],
      rows: shoot14.slice(0, 8).map((o) => [esc(String(o.day || '').slice(5)), esc(o.category || '—'), esc(o.photographer || '—'), deckRowStatus(o.pay || '未填')]),
      chart: deckWeeks(0, 8).map((w) => w.days), chartLabels: deckWeeks(0, 8).map((w) => w.label), unit: '场', chartLabel: '未来 8 周拍摄场次',
      src: '飞书 · 档期表',
      alerts: [
        [shootMiss ? 'bad' : 'good', '14 天内 ' + shoot14.length + ' 场中 ' + shootMiss + ' 场未收定金', '拍摄前先确认付款状态。', '去催款'],
        ['warn', '准备清单未接入', '地点 / 联系人 / 风格参考 / 集合时间都没有字段，靠微信口头确认。', '去沟通'],
        ['warn', '拍摄清单 / 器材 / 助理字段未接入', '这里不猜；先按档期日排序。', '看档期'],
      ],
    };

    /* 05 后期（原「交付」+ 素材：修图 → 交片 → 归档） */
    const retActiveRows = ret.filter(retActive);
    const retOverdueRows = retActiveRows.filter((x) => x.due_in_days != null && x.due_in_days < 0)
      .sort((a, b) => a.due_in_days - b.due_in_days);
    const retOverdue = retOverdueRows.length;
    const retFilled = retActiveRows.filter((x) => x.progress && x.progress !== '未填').length;
    const retPromisedRows = retActiveRows.filter((x) => x.due_source === 'promise').length;
    const retNext = retOverdueRows[0] || retActiveRows[0] || {};
    const retNextLeft = retNext.due_in_days == null ? '—' : (retNext.due_in_days < 0 ? '已过 ' + Math.abs(retNext.due_in_days) + ' 天' : '还有 ' + retNext.due_in_days + ' 天');
    const retMonths = deckMonthSeries(ret, (x) => x.day, months);
    const post = {
      idx: '05', name: '后期', en: 'POST', tone: 'amber', sev: retOverdue ? 'danger' : 'ok',
      pill: retOverdue ? retOverdue + ' 单已过交付日' : '在管 ' + retActiveRows.length + ' 单',
      sub: plainSub('已过交付日 ' + retOverdue + ' 单 · 约定 ' + retPromisedRows + '/' + retActiveRows.length),
      kpis: [
        [String(retActiveRows.length), '单', '在管修图', '已完成 ' + retDone.length],
        [String(retOverdue), '单', '已过交付日', '最久 ' + (retNext.due_in_days == null ? '—' : Math.abs(retNext.due_in_days)) + ' 天'],
        [String(retActiveRows.length - retFilled), '单', '进度未填', '填写率 ' + pct(retFilled, retActiveRows.length) + '%'],
      ],
      cols: ['类别', '主拍', '拍摄日', '状态'],
      rows: retActiveRows.slice(0, 8).map((x) => [esc(x.category || '—'), esc(x.photo || '—'), esc(String(x.day || '').slice(5)), x.progress === '未填' ? '待补进度' : deckRowStatus(x.progress)]),
      chart: retMonths, chartLabels: labels, unit: '单', chartLabel: '近 8 个月进入后期的单量',
      src: '飞书 · 修图进度（含归档 / 备份字段）',
      alerts: [
        [retNext.due_in_days != null && retNext.due_in_days < 0 ? 'bad' : 'warn', (retNext.category || '—') + ' · ' + (retNext.due || '交付日未定'), '拍摄日 ' + (retNext.day || '—') + '，' + retNextLeft + '，主拍 ' + (retNext.photo || '—') + '。', '去催图'],
        ['warn', '进度填写率 ' + pct(retFilled, retActiveRows.length) + '%（' + retFilled + '/' + retActiveRows.length + '）', '没填进度就排不了期，先把在修的进度补上。', '去工作台'],
        ['warn', '归档 / 备份状态未接入', '云盘 / 磁盘字段全空，不能自称「已归档」。', '看缺口'],
      ],
    };

    /* 06 资金（原「回款」独立成节点） */
    const collectSorted = collect.slice().sort((x, y) => (y.aged || 0) - (x.aged || 0));
    const collectSum = collect.reduce((s, x) => s + (Number(x.amount) || 0), 0);
    const cashW = deckWeeks(0, 8).map((w) => Math.round(w.amount / 1000) / 10);
    const fund = {
      idx: '06', name: '资金', en: 'FUND', tone: 'red', sev: 'danger',
      pill: '逾期 90+ ' + (c.overdue90Count || 0) + ' 单',
      sub: plainSub('应收 ' + moneyW(c.unsettledAmount) + ' · 该催 ' + collect.length + ' 单'),
      kpis: [
        [(c.unsettledAmount / 10000).toFixed(1), '万', '应收（未结清）', (c.unsettledCount || 0) + ' 单 · 含未到档期'],
        [(c.overdue90Amount / 10000).toFixed(1), '万', '逾期 90+', (c.overdue90Count || 0) + ' 单'],
        [(collectSum / 10000).toFixed(1), '万', '该催（已过档期）', collect.length + ' 单'],
      ],
      cols: ['客户', '金额', '账龄', '状态'],
      rows: collectSorted.slice(0, 8).map((x) => [esc(x.client || x.category || '—'), esc(moneyW(x.amount)), (x.aged == null ? '—' : x.aged + ' 天'), deckRowStatus(x.pay || '未填')]),
      chart: cashW, chartLabels: deckWeeks(0, 8).map((w) => w.label), unit: '万', chartLabel: '未来 8 周回款（按未收部分估算）',
      src: '飞书 · 店长报告 / 应收明细',
      alerts: [
        ['bad', (c.overdue90Count || 0) + ' 单逾期 90+，合计 ' + moneyW(c.overdue90Amount), '占应收 ' + pct(c.overdue90Amount, c.unsettledAmount) + '%，现金流第一优先级。', '看名单'],
        ['bad', '最老一笔 ' + (collectSorted[0] ? collectSorted[0].aged + ' 天 · ' + moneyW(collectSorted[0].amount) : '—'), '按账龄排序，先打最老的三笔。', '看单笔'],
        ['warn', '本月营收 ' + moneyW(c.monthRevenue) + ' · ' + (c.monthCount || 0) + ' 单', '按档期日统计；到账口径没有付款日期字段。', '看营收'],
      ],
    };

    /* 07 沟通（不是节点：挂在「定档」与「拍摄」上的动作浮标） */
    const upMiss = up.filter((x) => !depositPaid(x)).length;
    const connect = {
      idx: 'C', name: '沟通', en: 'OUTREACH', tone: 'cyan', sev: upMiss ? 'warn' : 'ok',
      pill: '15 天内 ' + up.length + ' 场',
      sub: plainSub('定档要谈钱 · 拍摄前要谈流程'),
      kpis: [
        [String(up.length), '场', '15 天内待拍摄', '需拍前确认'],
        [String(shootToday), '场', '今天', shootToday ? '最高优先级' : '今天无拍摄'],
        [String(upMiss), '场', '未收定金', '先确认付款再谈流程'],
      ],
      cols: ['日期', '类别', '这一场该沟通什么', '状态'],
      rows: up.slice(0, 8).map((x) => [esc(String(x.day || '').slice(5)), esc(x.category || '—'), (depositPaid(x) ? '拍前 7 天：地点 / 流程 / 服装 / 集合时间' : '先收定金，再排流程'), deckRowStatus(x.pay || '未填')]),
      chart: deckWeeks(0, 8).map((w) => w.days), chartLabels: deckWeeks(0, 8).map((w) => w.label), unit: '场', chartLabel: '未来 8 周拍摄场次（沟通节奏）',
      src: '飞书 · 档期表（未来 15 天）',
      alerts: [
        [upMiss ? 'bad' : 'good', '15 天内 ' + up.length + ' 场中 ' + upMiss + ' 场未收定金', '定档期先谈钱：定金 / 尾款时间 / 改期规则。', '去催款'],
        ['warn', '拍摄前沟通没有字段', '地点 / 联系人 / 风格参考 / 集合时间全靠微信，容易漏。', '去准备清单'],
        ['warn', '客户微信 / 电话不在飞书里', '沟通只能去微信客资页看事实，中台不代发。', '去客资'],
      ],
    };

    return { create, ops, booking, shoot, post, fund, connect };
  }

  function deckMeta() {
    const c = CORE(), a = ANNUAL(), g = GROW(), inq = INQ();
    const ret = RET();
    return {
      builtAt: SNAP && SNAP.builtAt ? SNAP.builtAt : '',
      stale: !!(SNAP && SNAP.stale),
      source: (SNAP && SNAP.source) || 'feishu',
      today: TODAY(),
      p0Days: p0Days(),
      netPct: a.netPct == null ? null : a.netPct,
      endDate: a.endDate || '2026-12-31',
      tables: (SNAP && SNAP.tables) || {},
      totalOrders: O().length,
      leadsTotal: inq.total || 0,
      overdue90Count: c.overdue90Count || 0,
      retouchOverdue: ret.filter((x) => retActive(x) && x.due_in_days != null && x.due_in_days < 0).length,
      silentB: g.silentCount || 0,
    };
  }

  window.__PSH__ = { boot, render, getState: () => ({ SNAP, VIEW, FILTER, MANUAL, THEME, GLASS: { ...GLASS }, ST, PANELS: PANELS.slice(), ACTIVE, MODE, DECK_ROUTE, SIZES: JSON.parse(JSON.stringify(SIZES)) }), _setSnap: (x) => { SNAP = x; }, openPanel, closePanel, resetPanel, layoutDeck, enterDeck, leaveDeck, refreshDeckData, reloadPage, deckModules, deckMeta, showWorkbench: () => leaveDeck('', '') };

  async function runSelfTest() {
    const out = [];
    const ok = (name, pass, ms) => out.push({ name, pass: !!pass, ms: ms == null ? null : Math.round(ms) });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, ms = 3000) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (fn()) return performance.now() - t0; await wait(25); } return null; };
    const click = (sel) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) return false; el.click(); return true; };
    const clickView = (v) => { window.__PSH__.openPanel('L:' + v); };
    const state = () => window.__PSH__.getState();
    const snap = state().SNAP;

    ok('快照加载', !!snap);
    if (!snap) return finish();
    /* 开源版：只要求「有数据」，不写死作者的规模阈值 */
    ok('订单 ≥1（当前 ' + (snap.orders || []).length + '）', (snap.orders || []).length >= 1);
    ok('客资 ≥1（当前 ' + ((snap.inquiry || {}).all || []).length + '）', ((snap.inquiry || {}).all || []).length >= 1);
    ok('渠道 ≥1（当前 ' + ((snap.growth || {}).channels || []).length + '）', ((snap.growth || {}).channels || []).length >= 1);
    ok('修图 ≥1（当前 ' + (snap.retouchAll || []).length + '）', (snap.retouchAll || []).length >= 1);
    const retDueNow = snap.retouchAll || [];
    ok('修图交付日非空且 YYYY-MM-DD（当前 ' + retDueNow.filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.due || '')).length + '/' + retDueNow.length + '）', retDueNow.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.due || '')));
    ok('修图 due_source 合法', retDueNow.every((x) => x.due_source === 'promise' || x.due_source === '推算'));
    ok('超期不含完成/归档', ((snap.actions || {}).retouch || []).every((x) => !x.done && !x.archived));
    ok('头部仪表盘 4 块', $$('#app .head-dash .dash-card').length === 4);
    ok('年度数据已注入', !!(snap.annual && snap.annual.teamTarget > 0 && snap.annual.netTarget > 0));
    ok('2026 类别单数非空', ((snap.annual || {}).categories || []).length > 0);
    ok('8 个结论小模块', $$('#app .mods .mod').length === 8);
    ok('5 张 Bento', $$('#app .row-card').length === 5);
    // 今日面板：一个数只出现一次（去重门禁）——数字从快照算，别写死，否则明天数据一变就误报
    const S = state().SNAP || {};
    const SC = S.core || {}, SA = S.annual || {};
    const SInq = S.inquiry || {};
    const curYear = String((S.today || '').slice(0, 4) || new Date().getFullYear());
    const y26Now = ((SInq.years || []).find((y) => y.year === curYear) || {}).persons || 0;
    const retNow = S.retouchAll || [];
    const dedupe = (label, needle, n) => {
      const re = new RegExp(String(needle).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      const hits = ($('#app').textContent.match(re) || []).length;
      ok('去重：' + label + ' ×' + hits, hits === n);
    };
    dedupe('应收金额', moneyExact(SC.unsettledAmount), 1);
    dedupe('逾期金额', moneyW(SC.overdue90Amount), 1);
    dedupe('逾期单数', String(SC.overdue90Count) + '单', 1);
    dedupe('时间进度', String(SA.timePct) + '%', 1);
    dedupe('团队完成度', String(SA.teamPct) + '%', 1);
    dedupe('今年咨询', '今年 ' + y26Now, 1);
    dedupe('60 天档期', String(SC.booked60) + '/ ' + String(SC.target60), 1);
    dedupe('剩余天数', String(SA.daysLeft) + ' 天', 0);
    dedupe('账龄卡（已移出今日）', '未到期', 0);
    const retActiveNow = retNow.filter((x) => x.active !== false && !x.done && !x.archived);
    const retPromisedNow = retActiveNow.filter((x) => x.due_source === 'promise').length;
    dedupe('约定日期覆盖', retPromisedNow + '/' + retActiveNow.length, 1);
    dedupe('已过 91%（倒计时副行已删）', '已过 91', 0);
    const cdBefore = $$('#app [data-cd]').map((x) => x.textContent).join(':');
    await wait(1150);
    const cdAfter = $$('#app [data-cd]').map((x) => x.textContent).join(':');
    ok('倒计时在走', cdBefore !== cdAfter, null);
    ok('倒计时 5 段', $$('#app [data-cd]').length === 5);

    const navTimes = [];
    for (const [v, label] of [['growth','增长'],['leads','客资'],['orders','订单'],['cash','现金'],['delivery','交付'],['more','更多'],['today','今日']]) {
      const t = performance.now();
      clickView(v);
      await wait(35);
      const ms = performance.now() - t;
      navTimes.push(ms);
      ok('导航 · ' + label, $('#app').textContent.includes(label), ms);
    }

    clickView('orders'); await wait(35);
    const orderRow = $('#app tr[data-order]');
    let t = performance.now();
    if (orderRow) orderRow.click();
    await wait(25);
    ok('订单详情可达', $('#drawer').classList.contains('open'), performance.now() - t);
    click('#drawerClose'); await wait(20);

    clickView('delivery'); await wait(35);
    const retRow = $('#app tr[data-retouch]');
    t = performance.now();
    if (retRow) retRow.click();
    await wait(25);
    ok('修图详情可达', $('#drawer').classList.contains('open') && !!$('#retouchProgress'), performance.now() - t);
    click('#drawerClose'); await wait(20);

    clickView('leads'); await wait(35);
    const leadRow = $('#app tr[data-lead]');
    if (leadRow) leadRow.click(); await wait(20);
    ok('客资详情可达', $('#drawer').classList.contains('open'));
    click('#drawerClose'); await wait(20);

    clickView('growth'); await wait(35);
    const chRow = $('#app tr[data-channel]');
    if (chRow) chRow.click(); await wait(20);
    ok('渠道详情可达', $('#drawer').classList.contains('open'));
    click('#drawerClose'); await wait(20);

    clickView('cash'); await wait(35);
    const mark = $('#app [data-mark-call]');
    if (mark) mark.click(); await wait(20);
    ok('写回确认可达', $('#modalWrap').classList.contains('open'));
    click('#modalCancel'); await wait(20);

    if (mark) mark.click(); await wait(20);
    click('#modalConfirm');
    const writeMs = await waitFor(() => $('#toast').textContent.includes('已写回'), 3000);
    ok('写回往返', writeMs != null, writeMs);
    out.push({ name: '写回提示：' + $('#toast').textContent, pass: true, ms: null });
    ok('写回 <3s', writeMs != null && writeMs < 3000, writeMs);

    t = performance.now();
    click('#searchBtn'); await wait(20);
    ok('搜索打开', $('#paletteWrap').classList.contains('open'), performance.now() - t);
    $('#paletteInput').value = '婚'; $('#paletteInput').dispatchEvent(new Event('input', { bubbles: true })); await wait(20);
    ok('搜索过滤', $$('#paletteList .p-item').length > 0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(20);

    for (const th of ['paper','sand','mist','cyber']) {
      click('.theme-dot[data-theme-choice="' + th + '"]'); await wait(20);
      ok('主题 · ' + th, document.documentElement.dataset.theme === th);
    }
    click('.theme-dot[data-theme-choice="paper"]');

    // 赛博灰：关键色对卡片底的对比度必须 ≥ AA 4.5（用运行时 CSS 变量算，不写死色值）
    const lum = (hex) => {
      const h = String(hex).trim().replace('#', '');
      if (!/^[0-9a-f]{6}$/i.test(h)) return null;
      const v = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    };
    const cr = (a, b) => {
      const la = lum(a), lb = lum(b);
      if (la == null || lb == null) return null;
      const hi = Math.max(la, lb), lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    };
    click('.theme-dot[data-theme-choice="cyber"]');
    await wait(30);
    ok('主题 · cyber', document.documentElement.dataset.theme === 'cyber');
    ok('8 个主题点（4 中台 + 4 毛玻璃）', $$('.theme-dot').length === 8);
    ok('三按钮嵌在顶栏（非浮层）', !document.querySelector('body > .act-group') && getComputedStyle($('#actModeBtn')).position !== 'fixed' && !!$('.topbar #aiBtn') && !!$('.topbar #refreshBtn') && !!$('.topbar #actModeBtn'));
    ok('AI 光球是唯一 fixed 浮层（z≥92）', getComputedStyle($('#aiFab')).position === 'fixed' && parseInt(getComputedStyle($('#aiFab')).zIndex, 10) >= 92);
    ok('AI 光球 48×48（±2）', (() => { const r=$('#aiFab').getBoundingClientRect(); return Math.abs(r.width-48)<=2 && Math.abs(r.height-48)<=2 })());
    ok('浮球标签为 Agent（抽屉标题仍 AI 副驾）', $('#aiFab .ai-fab-label').textContent.trim() === 'Agent' && $('#aiFab').getAttribute('aria-label') === 'AI 副驾');
    ok('文字与星芒同色、星芒放大到 16px', (() => { const st=$('#aiFab .ai-fab-star'); const lb=$('#aiFab .ai-fab-label'); const sc=getComputedStyle(st).color, lc=getComputedStyle(lb).color; const cw=parseFloat(getComputedStyle(st).width); return sc === lc && cw >= 15 && cw <= 17 })());
    /* 2026-12-11 刷新页面按钮：点击触发 reload（连点只算一次），Alt+R 同效 */
    window.__PSH_TEST_RELOAD__ = () => {};
    window.__PSH_RELOAD_COUNT__ = 0;
    $('#reloadBtn').click(); await wait(30); $('#reloadBtn').click();
    ok('刷新页面按钮：点击触发 reload（连点只算一次）', window.__PSH_RELOAD_COUNT__ === 1);
    await wait(500);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', altKey: true, bubbles: true }));
    await wait(30);
    ok('Alt+R 触发刷新页面', window.__PSH_RELOAD_COUNT__ === 2);
    delete window.__PSH_TEST_RELOAD__;
    await wait(30);
    /* 2026-12-11 长按语音（用 __PSH_TEST_ASR__ 走 mock，不碰真麦克风） */
    const fabEl = $('#aiFab'), fabRect = fabEl.getBoundingClientRect();
    const fabPointer = (type, id) => new PointerEvent(type, { bubbles: true, pointerId: id, clientX: fabRect.left + fabRect.width / 2, clientY: fabRect.top + fabRect.height / 2, button: 0 });
    window.__PSH_TEST_ASR__ = () => Promise.resolve({ text: '明天婚礼改到十点', provider: 'mock', ms: 8 });
    fabEl.dispatchEvent(fabPointer('pointerdown', 91));
    await wait(620);
    ok('长按 550ms 进入语音态', !$('#voicePop').hidden && $('#voiceStatus').textContent.indexOf('正在听') >= 0 && !$('#drawer').classList.contains('open'));
    window.dispatchEvent(fabPointer('pointerup', 91));
    await wait(160);
    ok('松手识别出「你说：」结果（可复制/填搜索/取消）', $('#voiceSay').textContent.indexOf('明天婚礼改到十点') >= 0 && !$('#voiceActs').hidden && !!$('[data-voice-act="copy"]') && !!$('[data-voice-act="search"]'));
    fabEl.click(); await wait(40);
    ok('长按后 700ms 吞 click（不误开抽屉）', !$('#drawer').classList.contains('open'));
    $('#voicePop [data-voice-act="cancel"]').click(); await wait(20);
    window.__PSH_TEST_ASR__ = () => Promise.reject(new Error('mock ASR 失败'));
    fabEl.dispatchEvent(fabPointer('pointerdown', 92));
    await wait(620);
    window.dispatchEvent(fabPointer('pointerup', 92));
    await wait(160);
    ok('语音失败显示错误 + 可重试', !$('#voiceErr').hidden && $('#voiceErr').textContent.indexOf('识别失败') >= 0 && !$('[data-voice-act="retry"]').hidden);
    $('#voicePop [data-voice-act="cancel"]').click(); delete window.__PSH_TEST_ASR__; await wait(20);
    {
      const cs = getComputedStyle(document.documentElement);
      const surf = cs.getPropertyValue('--surface');
      const picks = ['--text', '--text-2', '--text-3', '--teal', '--gold', '--coral', '--sky', '--violet', '--hot', '--warm', '--cool'];
      const bad = picks.filter((k) => { const r = cr(cs.getPropertyValue(k), surf); return r == null || r < 4.5; });
      const ratios = picks.map((k) => k.replace('--', '') + ' ' + (cr(cs.getPropertyValue(k), surf) || 0).toFixed(1)).join(' · ');
      out.push({ name: '赛博灰对比度：' + ratios, pass: true, ms: null });
      ok('赛博灰·关键色 ≥AA 4.5', bad.length === 0);
      if (bad.length) out.push({ name: '不达标色：' + bad.join(', '), pass: true, ms: null });
    }
    click('.theme-dot[data-theme-choice="paper"]');

    // 色彩语义门禁：倒计时必须红、核心金额必须金，且都要 ≥ AA 4.5（四套主题逐个验）
    clickView('today'); await wait(30);
    const toRGB = (t) => {
      const s = String(t).trim();
      const m = s.match(/^rgba?\(([^)]+)\)$/i);
      if (m) { const p = m[1].split(',').map(Number); return [p[0], p[1], p[2]]; }
      const c = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i);
      if (c) { return [c[1], c[2], c[3]].map((v) => Math.round(Number(v) * 255)); }
      const h = s.replace('#', '');
      return /^[0-9a-f]{6}$/i.test(h) ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) : null;
    };
    const rl = ([r, g, b]) => {
      const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const rr = (a, b) => { const la = rl(a), lb = rl(b); const hi = Math.max(la, lb), lo = Math.min(la, lb); return (hi + 0.05) / (lo + 0.05); };
    for (const th of ['paper', 'sand', 'mist', 'cyber']) {
      click('.theme-dot[data-theme-choice="' + th + '"]'); await wait(30);
      const cs = getComputedStyle(document.documentElement);
      const clock = toRGB(cs.getPropertyValue('--clock'));
      const gold = toRGB(cs.getPropertyValue('--gold'));
      const clockEl = $('#app .cd-unit b');
      const moneyEls = $$('#app .money');
      const clockColor = clockEl ? toRGB(getComputedStyle(clockEl).color) : null;
      ok('倒计时红 · ' + th, !!(clockEl && clockColor && clock && clockColor.join() === clock.join()));
      ok('金额金 · ' + th, moneyEls.length >= 6 && moneyEls.every((el) => { const c = toRGB(getComputedStyle(el).color); return !!(c && gold && c.join() === gold.join()); }));
      const boxBG = clockEl ? toRGB(getComputedStyle(clockEl).backgroundColor) : null;
      ok('倒计时对比 ≥4.5 · ' + th, !!(clockColor && boxBG) && rr(clockColor, boxBG) >= 4.5);
    }
    click('.theme-dot[data-theme-choice="paper"]'); await wait(30);

    /* AI 副驾：有 aiTodo → 结论 / 真漏记置顶 / 分组 / 证据 / 复制；缺失 → 空态 + 生成命令 + 旧催收兜底 */
    const keepAI = state().SNAP.aiTodo;
    const aiFixture = {
      ok: true, stale: false, reason: '', generatedAt: '2026-12-10T23:38:05+08:00', dataEnd: '2026-12-10 21:25',
      state: { ok: true, stale: false, reason: '', generatedAt: '2026-12-10T23:38:00+08:00' },
      counts: { total: 6, hidden: { '已完成': 2, '稍后': 1, '忽略': 1 }, hiddenTotal: 4 },
      commands: { aiTodo: 'python3 scripts/ai_todo/build_ai_todo.py', scheduleGap: 'python3 scripts/schedule_gap/build_schedule_gap.py' },
      meta: {
        aiTodo: { ok: true, stale: false, reason: '', generatedAt: '2026-12-10T23:35:51+08:00', dataEnd: '2026-12-10 21:25', gaps: [], count: 3, file: 'ai-todo.json' },
        scheduleGap: { ok: true, stale: false, reason: '', generatedAt: '2026-12-10T23:38:05+08:00', dataEnd: '', gaps: [], count: 3, file: 'schedule-gap.json' }
      },
      items: [
        { id: 'sg-open', stableKey: 'sk-sg-open', recordId: 'recTEST0001', todoStatus: '待办', reopened: true, note: '已打过电话，等回电', category: 'schedule_gap', status: 'open', priority: 95, title: '示例·林女士 · 2026-12-24 婚礼 档期表未录入（已 3 天）', who: '示例·林女士', whoType: 'customer', due: '2026-12-24', dueText: '12月24日（周四）· 婚礼', channel: 'confirmed', daysOpen: 3, firstSeen: '2026-12-08', dateApprox: false, match: { checked: 100, hit: false, reason: '查 100 单：2026-12-24 无单，姓名也没对上' }, evidence: [{ time: '12-08 20:11', direction: '对方', text: '12月24号婚礼定了哈', hit: '定了' }], refs: { username: 'demo_user_0004' }, action: '去飞书档期表补录' },
        { id: 'sg-amb', stableKey: 'sk-sg-amb', recordId: 'recTEST0002', todoStatus: '待办', note: '', category: 'schedule_gap', status: 'ambiguous', priority: 90, title: '示例·周先生 · 2027-01-01 婚礼 档期表未见名字（待人工核对）', who: '示例·周先生', whoType: 'customer', due: '2027-01-01', dueText: '1月1日（周五）· 婚礼', channel: 'confirmed', daysOpen: 2, firstSeen: '2026-12-09', match: { checked: 100, hit: false, reason: '查 100 单：当天有单但姓名对不上' }, evidence: [], refs: {}, action: '去飞书档期表核对是否已录' },
        { id: 'sg-pend', category: 'schedule_gap', status: 'pending', priority: 70, title: '示例·陈女士 · 2026-12-20 婚礼 档期表未见（待确认）', who: '示例·陈女士', whoType: 'customer', due: '2026-12-20', dueText: '12月20日（周日）· 婚礼', channel: 'asked', daysOpen: 1, firstSeen: '2026-12-10', match: { checked: 100, hit: false, reason: '查 100 单：未命中' }, evidence: [], refs: {}, action: '先确认是否已定' },
        { id: 'cp-1', category: 'chase_photo', priority: 94, title: '示例·王女士 催照片（逾期9天）', who: '示例·王女士', whoType: 'customer', dueText: '逾期9天', confidence: 'high', source: 'wechat', evidence: [{ time: '11-29 18:12', direction: '对方', text: '照片大概什么时候好', hit: '什么时候好' }], refs: { username: 'demo_user_0005' }, action: '去交付队列看进度' },
        { id: 'cm-1', category: 'chase_money', priority: 88, title: '示例·赵先生 催余款（逾期40天）', who: '示例·赵先生', whoType: 'customer', dueText: '逾期40天', confidence: 'high', source: 'wechat', evidence: [], refs: { orderId: 'rec_order_1' }, action: '对账后催款' },
        { id: 'rt-1', category: 'retouch', priority: 63, title: '修图 10-23 婚礼：已48天未完成', who: '', dueText: '已48天未完成', confidence: 'high', source: 'feishu', evidence: [], refs: { retouchId: 'rec_retouch_1' }, action: '排进本周修图' }
      ]
    };
    state().SNAP.aiTodo = aiFixture;
    click('#aiBtn'); await wait(350); // 等抽屉滑入动画（.26s）结束再量几何，否则右缘还在屏外
    const aiBody = $('#drawerBody');
    const aiGroups = $$('#drawerBody [data-ai-group]');
    ok('AI 副驾 · 有 aiTodo 时抽屉可达', $('#drawer').classList.contains('open') && !!aiBody);
    ok('AI 副驾 · 默认高度 = 屏幕 75%（贴右居中）', (() => {
      const r = $('#drawer').getBoundingClientRect();
      return Math.abs(r.height - innerHeight * 0.75) <= 2 && Math.abs(r.top - innerHeight * 0.125) <= 2 && Math.abs(innerWidth - r.right) <= 1;
    })());
    ok('AI 副驾 · 内容在抽屉内滚动、不撑出屏幕', (() => {
      const r = $('#drawer').getBoundingClientRect();
      const b = $('#drawerBody');
      return r.bottom <= innerHeight + 1 && getComputedStyle(b).overflowY === 'auto' && b.scrollHeight > b.clientHeight;
    })());
    ok('AI 副驾 · 放大键 = 屏幕 70% 居中（不是全屏）', (() => {
      const mb = $('#drawer .x-maxbtn'); if (!mb) return false;
      mb.click();
      const r = $('#drawer').getBoundingClientRect();
      const okMax = Math.abs(r.width - innerWidth * 0.7) <= 2 && Math.abs(r.height - innerHeight * 0.7) <= 2
        && Math.abs(r.left - innerWidth * 0.15) <= 2 && Math.abs(r.top - innerHeight * 0.15) <= 2
        && r.width < innerWidth * 0.9 && r.height < innerHeight * 0.9;
      mb.click();
      return okMax;
    })());
    ok('AI 副驾 · 还原回 75%', (() => {
      const r = $('#drawer').getBoundingClientRect();
      return Math.abs(r.height - innerHeight * 0.75) <= 2 && !$('#drawer').classList.contains('x-max');
    })());
    ok('AI 抽屉头部只出现一次「今日待办」', (() => { const head = document.querySelector('#drawer .drawer-head').textContent; const t = $('#drawerTitle').textContent; const k = $('#drawerKicker').textContent; return (head.match(/今日待办/g) || []).length === 1 && t.includes('AI 副驾 · 今日待办') && k.indexOf('今日待办') < 0 })());
    ok('AI 副驾 · 头部结论只算真漏记（今天先做 4 件：1 件档期漏记）', aiBody.textContent.indexOf('今天先做 4 件：1 件档期漏记') >= 0);
    ok('AI 副驾 · 数据截至时间可见', aiBody.textContent.indexOf('数据截至 2026-12-10 21:25') >= 0);
    ok('AI 副驾 · 档期漏记置顶且不可折叠', !!aiGroups[0] && aiGroups[0].dataset.aiGroup === 'schedule_open' && aiGroups[0].tagName === 'SECTION' && aiGroups[0].getBoundingClientRect().height > 0);
    ok('AI 副驾 · 待核对默认展开 / 待确认默认折叠', !!aiGroups[1] && aiGroups[1].dataset.aiGroup === 'schedule_ambiguous' && aiGroups[1].hasAttribute('open') && !!aiGroups[2] && aiGroups[2].dataset.aiGroup === 'schedule_pending' && !aiGroups[2].hasAttribute('open'));
    ok('AI 副驾 · 漏记条「姓名 · 日期 · 已 N 天」+ 去补录', aiBody.textContent.indexOf('示例·林女士') >= 0 && aiBody.textContent.indexOf('日期 12月24日') >= 0 && aiBody.textContent.indexOf('已 3 天') >= 0 && !!aiBody.querySelector('[data-view="booking/pending"]'));
    ok('AI 副驾 · Top5 清单 = 可动手 4 件', $$('#drawerBody [data-ai-top] li').length === 4 && $('#drawerBody [data-ai-top] li').textContent.indexOf('示例·林女士') >= 0);
    ok('AI 副驾 · 证据可展开且带对账理由', aiBody.textContent.indexOf('为什么这么说') >= 0 && aiBody.textContent.indexOf('查 100 单') >= 0 && aiBody.textContent.indexOf('12-08 20:11') >= 0);
    ok('AI 副驾 · 动作按钮（档期/交付/催款/订单/修图）', !!aiBody.querySelector('[data-view="booking/pending"]') && !!aiBody.querySelector('[data-view="post/queue"]') && !!aiBody.querySelector('[data-view="fund/collect"]') && !!aiBody.querySelector('[data-order="rec_order_1"]') && !!aiBody.querySelector('[data-retouch="rec_retouch_1"]'));
    ok('AI 副驾 · 每条都有复制待办', $$('#drawerBody [data-ai-copy]').length === 6);
    ok('AI 副驾 · 有 recordId 的条目出现三态按钮（2 条）', $$('#drawerBody [data-ai-state="done"]').length === 2 && $$('#drawerBody [data-ai-state="snooze"]').length === 2 && $$('#drawerBody [data-ai-state="ignore"]').length === 2);
    ok('AI 副驾 · 无 recordId 的条目不假装能点（写清状态层未同步）', aiBody.textContent.indexOf('状态层未同步') >= 0 && $$('#drawerBody [data-ai-note]').length === 2);
    ok('AI 副驾 · 复现徽标 + 已有备注可见', aiBody.textContent.indexOf('复现') >= 0 && aiBody.textContent.indexOf('已打过电话') >= 0);
    ok('AI 副驾 · 已隐藏条数明示（4 条：完成 2 / 稍后 1 / 忽略 1）', aiBody.textContent.indexOf('已隐藏 4 条') >= 0 && aiBody.textContent.indexOf('已完成 2') >= 0);
    {
      /* 点「稍后 3 天」：拦截 fetch 后必须真发 save-todo-state，成功才本地移除（不是假装成功） */
      const beforeN = $$('#drawerBody [data-ai-key]').length;
      const origFetch = window.fetch;
      let sent = null;
      window.fetch = async (url, opts) => {
        const b = JSON.parse((opts && opts.body) || '{}');
        if (String(url).indexOf('/api/photo-studio-hub') >= 0 && b.endpoint === 'save-todo-state') {
          sent = b.payload;
          return new Response(JSON.stringify({ ok: true, value: { recordId: b.payload.recordId, status: b.payload.status } }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return origFetch(url, opts);
      };
      try {
        click('#drawerBody [data-ai-state="snooze"]'); await wait(180);
        ok('AI 副驾 · 点稍后发出 save-todo-state（status/天数/备注）', !!sent && sent.status === '稍后' && sent.days === 3 && !!sent.recordId);
        ok('AI 副驾 · 写回成功后本地立即移除（不等 15 分钟）', $$('#drawerBody [data-ai-key]').length === beforeN - 1 && $('#drawerBody').textContent.indexOf('已隐藏 5 条') >= 0);
      } finally { window.fetch = origFetch; }
    }
    click('#drawerBody [data-ai-copy="0"]'); await wait(350);
    ok('AI 副驾 · 复制待办有反馈', $('#toast').textContent.indexOf('复制') >= 0);
    click('#drawerClose'); await wait(20);

    /* 数据过期：可读但 >24h → 明确标过期，不装新鲜 */
    state().SNAP.aiTodo = Object.assign({}, aiFixture, { stale: true, meta: { aiTodo: Object.assign({}, aiFixture.meta.aiTodo, { stale: true, reason: '生成于 2026-12-08，已超过 49 小时' }), scheduleGap: aiFixture.meta.scheduleGap } });
    click('#aiBtn'); await wait(20);
    ok('AI 副驾 · 数据过期有警示', $('#drawerBody').textContent.indexOf('数据已过期') >= 0);
    click('#drawerClose'); await wait(20);

    /* 状态层失败：明确说「没同步」，不假装已生效 */
    state().SNAP.aiTodo = Object.assign({}, aiFixture, { state: { ok: false, stale: true, reason: '状态层写飞书失败：测试' } });
    click('#aiBtn'); await wait(20);
    ok('AI 副驾 · 状态层失败有警示（不假装已生效）', $('#drawerBody').textContent.indexOf('状态层没同步') >= 0);
    click('#drawerClose'); await wait(20);

    /* 空态：两路都没生成 → 写清没生成 + 生成命令 + 旧催收兜底，不编数据 */
    state().SNAP.aiTodo = Object.assign({}, aiFixture, { ok: false, stale: true, reason: '两路都没生成', items: [], meta: { aiTodo: { ok: false, stale: true, reason: '微信待办还没生成（ai-todo.json 不存在）', count: 0 }, scheduleGap: { ok: false, stale: true, reason: '档期对账还没生成（schedule-gap.json 不存在）', count: 0 } } });
    click('#aiBtn'); await wait(20);
    const aiMissing = $('#drawerBody').textContent;
    ok('AI 副驾 · 空态：写清「还没生成」', aiMissing.indexOf('还没生成') >= 0 && aiMissing.indexOf('今天先做 0 件') < 0);
    ok('AI 副驾 · 空态：给两路生成命令', aiMissing.indexOf('build_ai_todo.py') >= 0 && aiMissing.indexOf('build_schedule_gap.py') >= 0);
    ok('AI 副驾 · 空态：旧「催收 3 笔」兜底', aiMissing.indexOf('旧版兜底') >= 0 && (aiMissing.indexOf('最老的欠款') >= 0 || aiMissing.indexOf('没有未结清单') >= 0));
    click('#drawerClose'); await wait(20);

    /* 旧快照没有 aiTodo 字段：不崩，走兜底 */
    state().SNAP.aiTodo = null;
    click('#aiBtn'); await wait(20);
    ok('AI 副驾 · 旧快照无 aiTodo 不崩', $('#drawer').classList.contains('open') && $('#drawerBody').textContent.indexOf('旧版兜底') >= 0 && $('#drawerBody').textContent.indexOf('NaN') < 0);
    click('#drawerClose'); await wait(20);
    state().SNAP.aiTodo = keepAI;

    clickView('leads'); await wait(35);
    const beforeManual = (state().MANUAL.contacts || []).length;
    const mi = $('#manualInput');
    out.push({ name: '手动诊断 input=' + !!mi + ' btn=' + !!$('[data-manual-add="contacts"]') + ' before=' + beforeManual, pass: true, ms: null });
    if (mi) { mi.value = '测试客资'; click('[data-manual-add="contacts"]'); await waitFor(() => (state().MANUAL.contacts || []).length > beforeManual, 1000); }
    out.push({ name: '手动诊断 after=' + $$('#app .manual-row').length + ' contacts=' + (state().MANUAL.contacts || []).length, pass: true, ms: null });
    ok('手动 C 端可写', (state().MANUAL.contacts || []).length > beforeManual);

    clickView('orders'); await wait(35);
    const pageBtn = $('[data-page="orders:2"]');
    if (pageBtn) pageBtn.click(); await wait(35);
    ok('翻页可达', !!$('#deck .panel.on .pager .pinfo') && $('#deck .panel.on .pager .pinfo').textContent.includes('2 /'));
    clickView('leads'); await wait(35);
    click('[data-filter="leadsType:B"]'); await wait(35);
    ok('筛选可达', state().FILTER.leadsType === 'B');

    clickView('more'); await wait(35);
    click('[data-more="settings"]'); await wait(35);
    click('[data-audit]'); await wait(400);
    ok('写回审计可达', $('#drawerBody').textContent.includes('写回审计') || $('#drawerBody').textContent.includes('写回记录'));
    click('#drawerClose'); await wait(20);

    click('#refreshBtn');
    const refreshMs = await waitFor(() => $('#toast').textContent.includes('刷新'), 3000);
    ok('刷新可达', refreshMs != null, refreshMs);
    out.push({ name: '刷新提示：' + $('#toast').textContent, pass: true, ms: null });

    const maxNav = Math.max(...navTimes);
    ok('导航 <500ms', maxNav < 500, maxNav);
    ok('启动 <5s', (window.__PSH__.bootMs || 0) > 0 && window.__PSH__.bootMs < 5000, window.__PSH__.bootMs);
    ok('数据新鲜 <30min', Math.abs(Date.now() - new Date(snap.builtAt).getTime()) < 30 * 60 * 1000);
    // 渠道欠款：金额必须与订单独立重算一致（不是写死数字），Top5 行可下钻
    openPanel(keyOf('ops', 'b')); await wait(80);
    const debtTxt = $('#app').textContent;
    const debtExpect = (function () {
      const t0 = snap.today; const agg = {};
      (snap.orders || []).forEach((x) => {
        if (!x.day || x.day >= t0 || x.free || x.void) return;
        if (x.pay === '已付余款' || x.pay === '已付全款' || x.settled) return;
        // 独立复算未收部分：成交价 − 已收定金（状态写明未付定金 → 定金未收）；不读 x.outstanding
        const recv = String(x.pay || '').indexOf('未付定金') >= 0 ? 0 : Math.min(Number(x.price) || 0, Number(x.deposit) || 0);
        const bal = Math.max(0, (Number(x.price) || 0) - recv);
        if (bal <= 0) return;
        const k = String(x.ref || '').trim(); if (!k) return;
        agg[k] = (agg[k] || 0) + bal;
      });
      return Object.keys(agg).map((k) => agg[k]).sort((a, b) => b - a).slice(0, 5).reduce((s2, v) => s2 + v, 0);
    })();
    ok('渠道欠款块存在并标估算', debtTxt.includes('渠道欠款（估）') && debtTxt.includes('估算未对账'));
    ok('渠道欠款 Top5 合计与订单重算一致（' + moneyW(debtExpect) + '）', debtTxt.includes(moneyW(debtExpect)));
    const drow = $('#app [data-channel]');
    if (drow) drow.click(); await wait(40);
    ok('渠道欠款/沉默渠道可下钻', $('#drawer').classList.contains('open') && $('#drawerTitle').textContent.includes('渠道'));
    const ordRow = $('#drawerBody [data-order]');
    if (ordRow) ordRow.click(); await wait(40);
    ok('渠道抽屉可跳订单', $('#drawerTitle').textContent.includes('订单'));
    click('#drawerClose'); await wait(20);
    openPanel(keyOf('today', 'now')); await wait(30);
    ok('无横向溢出（' + document.documentElement.scrollWidth + ' vs ' + window.innerWidth + '）', document.documentElement.scrollWidth <= window.innerWidth + 2);
    clickView('orders'); await wait(30);
    ok('导出入口', !!$('[data-export]'));

    clickView('today'); await wait(30);
    const dashLink = $('.head-dash .dash-card[data-view="more"]');
    if (dashLink) dashLink.click(); await wait(30);
    ok('头部卡片下钻', String(state().ACTIVE || '').startsWith('more'));
    clickView('today'); await wait(30);

    clickView('more'); await wait(30);
    click('[data-more="content"]'); await wait(30);
    ok('内容页可达', $('#app').textContent.includes('内容带单'));
    click('[data-more="review"]'); await wait(30);
    ok('复盘页可达', $('#app').textContent.includes('月度汇总'));
    click('[data-more="settings"]'); await wait(30);
    ok('设置页可达', $('#app').textContent.includes('数据源'));

    clickView('growth'); await wait(30);
    click('[data-filter="growthType:B"]'); await wait(30);
    ok('增长 B 端筛选', state().FILTER.growthType === 'B');
    click('[data-filter="growthType:silent"]'); await wait(30);
    ok('增长沉默筛选', state().FILTER.growthType === 'silent');
    click('[data-filter="growthType:all"]'); await wait(30);

    clickView('cash'); await wait(30);
    click('[data-filter="cashMode:90"]'); await wait(30);
    ok('现金 90+ 筛选', state().FILTER.cashMode === '90');
    click('[data-filter="cashMode:30"]'); await wait(30);
    ok('现金 30–90 筛选', state().FILTER.cashMode === '30');
    click('[data-filter="cashMode:all"]'); await wait(30);

    clickView('delivery'); await wait(30);
    click('[data-filter="deliveryMode:all"]'); await wait(30);
    ok('交付全部筛选', state().FILTER.deliveryMode === 'all');
    click('[data-filter="deliveryMode:overdue"]'); await wait(30);

    clickView('orders'); await wait(30);
    const cat = $('#ordersCat');
    if (cat) { cat.value = '婚礼'; cat.dispatchEvent(new Event('change', { bubbles: true })); await wait(30); }
    ok('订单类别筛选', FILTER.ordersCat === '婚礼');
    FILTER.ordersCat = 'all'; render(); await wait(20);

    clickView('leads'); await wait(30);
    const lp = $('[data-page="leads:2"]');
    if (lp) lp.click(); await wait(30);
    ok('客资翻页', !!$('#deck .panel.on .pager .pinfo') && $('#deck .panel.on .pager .pinfo').textContent.includes('2 /'));

    click('#searchBtn'); await wait(20);
    $('#paletteInput').value = '婚'; $('#paletteInput').dispatchEvent(new Event('input', { bubbles: true })); await wait(30);
    const pitem = $('#paletteList .p-item');
    if (pitem) pitem.click(); await wait(40);
    ok('搜索结果可打开', $('#drawer').classList.contains('open'));
    click('#drawerClose'); await wait(20);

    clickView('growth'); await wait(30);
    const copyBtn = $('[data-copy-prompt]');
    if (copyBtn) copyBtn.click(); await wait(450); // 剪贴板在无焦点时可能 250ms 才兜底提示
    out.push({ name: '复制诊断 btn=' + !!copyBtn + ' toast=' + $('#toast').textContent, pass: true, ms: null });
    ok('复制话术', $('#toast').textContent.includes('复制'));

    clickView('leads'); await wait(30);
    const chk = $('#app .manual-row .chk');
    if (chk) chk.click(); await wait(150);
    ok('手动项可勾选', (state().MANUAL.contacts || []).some((x) => x.done));

    clickView('more'); await wait(30);
    click('[data-more="settings"]'); await wait(30);
    click('[data-refresh]'); await wait(500);
    ok('设置页刷新', $('#toast').textContent.includes('刷新'));

    /* [插件壳 v1.0.0][settings v1.0.0] 版本：常量可读 + 设置页一行入口 + 子页壳/6 面板 + 可返回 */
    const V = window.__PSH_VER__ || {};
    ok('版本：自测口可读壳 v1.0.0', V.shell === '1.0.0');
    ok('版本：自测口有 6 个面板且都合法', Object.keys(V.parts || {}).length === 6 && Object.values(V.parts || {}).every((x) => /^\d+\.\d+\.\d+$/.test(String(x))));
    ok('版本：设置页有一行入口（折叠）', !!$('[data-ver-open]') && $('#app').textContent.includes('壳 + 各面板版本'));
    $('[data-ver-open]').click(); await wait(30);
    ok('版本：子页显示插件壳版本', $('#app').textContent.includes('插件壳') && $('#app').textContent.includes('v1.0.0'));
    const vText = $('#app').textContent;
    ok('版本：子页显示 6 个面板', ['工作台', '驾驶舱', 'AI 副驾', '今日概览', '设置', '桌面舱'].every((n) => vText.includes(n)));
    click('[data-ver-back]'); await wait(30);
    ok('版本：子页可返回设置', !!$('[data-refresh]') && !$('[data-ver-back]'));

    // 空态：飞书那边没有年度数据时，头部四块不能崩，要出「还没有」的空态
    clickView('today'); await wait(30);
    const keepAnnual = state().SNAP.annual;
    state().SNAP.annual = undefined;
    render(); await wait(30);
    ok('空态：年度数据缺失不崩', $$('#app .head-dash .dash-card').length === 4 && $('#app .dash-cat').textContent.includes('还没有订单类别'));
    ok('空态：金额显示 — 而不是 NaN', !$('#app').textContent.includes('NaN') && !$('#app').textContent.includes('undefined'));
    state().SNAP.annual = keepAnnual;
    render(); await wait(30);
    ok('恢复：年度数据回来', $$('#app .dash-cat .cat-row').length > 0);

    // 催图 / 催款：两个独立端口，按钮在今日、点开有清单、复制有反馈
    clickView('today'); await wait(30);
    ok('一级任务卡存在', !!$('#app [data-p0]'));
    click('#app [data-p0]'); await wait(30);
    const p0Body = $('#drawerBody').textContent;
    ok('一级任务可达', $('#drawer').classList.contains('open') && p0Body.includes('2027-12-31'));
    ok('P0 卡是示例占位', p0Body.includes('示例') && $('#app [data-p0]').textContent.includes('示例'));
    click('#drawerClose'); await wait(20);
    ok('催图按钮存在', !!$('#app [data-chase="photo"]'));
    ok('催款按钮存在', !!$('#app [data-chase="money"]'));
    click('#app [data-chase="photo"]'); await wait(30);
    ok('催图清单可达', $('#drawer').classList.contains('open') && $('#drawerBody').textContent.includes('示例·林女士'));
    click('#drawerBody [data-chase-copy]'); await wait(300);
    ok('催图复制待办有反馈', $('#toast').textContent.includes('复制'));
    click('#drawerClose'); await wait(20);
    click('#app [data-chase="money"]'); await wait(30);
    ok('催款清单可达', $('#drawer').classList.contains('open') && $('#drawerBody').textContent.includes('成交') && !$('#drawerBody').textContent.includes('没有未结清'));
    click('#drawerBody [data-chase-copy]'); await wait(300);
    ok('催款复制待办有反馈', $('#toast').textContent.includes('复制'));
    click('#drawerBody [data-order]'); await wait(30);
    ok('催款清单可跳订单', $('#drawerTitle').textContent.includes('订单'));
    click('#drawerClose'); await wait(20);


    // ---------------- 新布局：左侧全展开菜单 + 右侧单面板 ----------------
    VIEW = 'stage';
    const sideGroups = $$('#side .nav-g');
    const sideLeaves = $$('#side .nav-l');
    ok('左侧一级 8 组', sideGroups.length === 8);
    ok('左侧二级 24 项全部展开', sideLeaves.length === 24);
    ok('没有折叠控件', !$('#side [aria-expanded]') && $$('#side .cv').length === 0);
    const gFontSize = parseFloat(getComputedStyle($('#side .g-t')).fontSize);
    const lFontSize = parseFloat(getComputedStyle($('#side .nav-l')).fontSize);
    ok('主菜单字号大于子菜单（差 ' + (gFontSize - lFontSize).toFixed(1) + 'px）', gFontSize - lFontSize >= 1.5);
    const gWeight = Number(getComputedStyle($('#side .g-t')).fontWeight) || 400;
    const lWeight = Number(getComputedStyle($('#side .nav-l')).fontWeight) || 400;
    ok('主菜单字重更重', gWeight > lWeight, gWeight + '>' + lWeight);
    for (const grp of NAV) {
      for (const lf of grp.leaves) {
        const k = grp.id + '/' + lf.id;
        const btn = $('.nav-l[data-open-key="' + k + '"]');
        if (!btn) { ok('二级按钮存在 ' + k, false); continue; }
        btn.click(); await wait(25);
        const stt = window.__PSH__.getState();
        const bodyLen = ($('#app').textContent || '').replace(/\s+/g, '').length;
        ok('点击可开面板 ' + k, stt.ACTIVE === k && bodyLen > 30);
      }
    }
    ok('二级高亮唯一', $$('#side .nav-l.on').length === 1);
    ok('当前一级高亮唯一', $$('#side .nav-g.cur').length === 1);
    // 单面板：点菜单只留一个，上一个必须消失，禁止左右并排（2026-12-08 主理人要求）
    const deckPanels = $$('#deck .panel');
    ok('同一时间只有 1 个面板', deckPanels.length === 1, deckPanels.length);
    /* 2026-12-11 口径覆盖旧「铺满」：面板=min(80%, 页型上限)，居中；单面板规则不变 */
    const deckW = $('#deck').clientWidth;
    const noTransition = document.createElement('style');
    noTransition.textContent = '#deck .panel{transition:none!important}';
    document.head.appendChild(noTransition);
    const widthOf = (key) => { openPanel(key); render(); const p = $('#deck .panel'); return p ? p.getBoundingClientRect().width : 0 };
    const wToday = widthOf(keyOf('today', 'now'));
    const wOrders = widthOf('L:orders');
    const wSettings = widthOf('more/settings');
    openPanel(keyOf('today', 'now')); render(); await wait(30);
    noTransition.remove();
    ok('面板不铺满工作区（≤80% 且不贴满）', wToday <= deckW * 0.8 + 2 && wToday < deckW - 40);
    ok('宽表页比常规页宽、设置页更窄（内容分档）', wOrders > wToday - 2 && wSettings < wToday - 60);
    ok('每页宽度在分档区间（不写死单一值）', (() => {
      const inRange = (w, lo, hi) => w >= lo && w <= hi;
      return inRange(wToday, 800, Math.min(deckW * 0.8 + 2, 1140)) && inRange(wOrders, 800, Math.min(deckW * 0.8 + 2, 1300)) && inRange(wSettings, 700, Math.min(deckW * 0.8 + 2, 860));
    })());
    ok('DOM 里的面板 = 当前选中项', (() => {
      const keys = $$('#deck .panel').map((p) => p.dataset.key);
      return keys.length === 1 && keys[0] === window.__PSH__.getState().ACTIVE;
    })());
    // 来回切：A → B → A，每次都只剩当前那一个
    const keyA = keyOf('today', 'now'), keyB = keyOf('deliver', 'queue');
    openPanel(keyA); await wait(30);
    openPanel(keyB); await wait(30);
    ok('切到 B 后只剩 B（旧面板已隐藏）', $$('#deck .panel').length === 1 && $('#deck .panel').dataset.key === keyB && !$('#deck .panel[data-key="' + keyA + '"]'));
    ok('B 面板真实可见（宽 > 200）', $('#deck .panel').getBoundingClientRect().width > 200);
    openPanel(keyA); await wait(30);
    ok('切回 A 也不叠加', $$('#deck .panel').length === 1 && $('#deck .panel').dataset.key === keyA && !$('#deck .panel[data-key="' + keyB + '"]'));
    // 高度可拖 + 持久化 + 复位（宽度锁定，不再调宽）
    const dragPanel = $('#deck .panel');
    const dragKey = dragPanel.dataset.key;
    const h0 = dragPanel.getBoundingClientRect().height;
    ok('宽度手柄已移除（只剩调高）', !dragPanel.querySelector('.rz-e') && !dragPanel.querySelector('.rz-se') && !!dragPanel.querySelector('.rz-s'));
    const handle = dragPanel.querySelector('.rz-s');
    const hb = handle.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: hb.left + 40, clientY: hb.top + 2, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: hb.left + 40, clientY: hb.top + 82, pointerId: 1 }));
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: hb.left + 40, clientY: hb.top + 82, pointerId: 1 }));
    await wait(40);
    const h1 = dragPanel.getBoundingClientRect().height;
    ok('拖拽可调高（+' + Math.round(h1 - h0) + 'px）', h1 > h0 + 40);
    ok('高度被持久化', !!(window.__PSH__.getState().SIZES[dragKey] && window.__PSH__.getState().SIZES[dragKey].h));
    const resetBtn = dragPanel.querySelector('[data-reset]');
    if (resetBtn) resetBtn.click(); await wait(40);
    ok('复位可还原默认高', !window.__PSH__.getState().SIZES[dragKey]);
    // 折叠禁止：点一级标题后子项仍在
    const beforeSubs = $$('#side .nav-l').length;
    $('#side .g-t').click(); await wait(30);
    ok('点一级不会折叠子项', $$('#side .nav-l').length === beforeSubs && $$('#side .nav-l').length === 24);
    // 深链
    location.hash = '#/deliver/overdue'; await wait(120);
    ok('深链打开面板', window.__PSH__.getState().ACTIVE === 'deliver/overdue');
    location.hash = '#/nope/nope'; await wait(120);
    const weirdTxt = ($('#app').textContent || '').replace(/\s+/g, '');
    ok('未知深链不崩', window.__PSH__.getState().ACTIVE === 'nope/nope' && weirdTxt.length > 20 && weirdTxt.indexOf('NaN') < 0);
    openPanel(keyOf('today', 'now')); await wait(30);
    // 旧版明细面板 + 返回
    openPanel(keyOf('intake', 'pending')); await wait(30);
    const jumpBtn = $('#app [data-view="orders"]');
    ok('阶段页有跳明细入口', !!jumpBtn);
    if (jumpBtn) { jumpBtn.click(); await wait(50); }
    ok('跳旧版明细面板', window.__PSH__.getState().ACTIVE === 'L:orders' && window.__PSH__.getState().VIEW === 'orders');
    ok('旧版面板有返回', !!$('#crumb [data-back]'));
    if ($('#crumb [data-back]')) { $('#crumb [data-back]').click(); await wait(50); }
    ok('返回后关闭旧版面板', window.__PSH__.getState().ACTIVE !== 'L:orders');
    // 空态
    const keepRet2 = state().SNAP.retouchAll; state().SNAP.retouchAll = [];
    openPanel(keyOf('deliver', 'queue')); await wait(50);
    const emptyTxt = ($('#app').textContent || '').replace(/\s+/g, '');
    ok('空态：交付队列不崩', emptyTxt.indexOf('没有在管交付') >= 0 && emptyTxt.indexOf('NaN') < 0);
    state().SNAP.retouchAll = keepRet2;
    openPanel(keyOf('today', 'now')); await wait(30);
    // 异常：快照为空不抛错
    let layoutThrew = false;
    const keepSnap2 = state().SNAP;
    try { window.__PSH__._setSnap(null); render(); } catch (er) { layoutThrew = true; }
    window.__PSH__._setSnap(keepSnap2);
    ok('异常：快照为空不抛错', !layoutThrew);
    render(); await wait(30);

    /* 字体统一入口：五档 / 三字重 / 四字体 / 重置 / 弹层开关（2026-12-09） */
    const tkBtn = $('#typeBtn');
    ok('字体：入口存在', !!tkBtn);
    ok('字体：默认 100 / 标准 / 系统', window.TypeKit.state.size === 100 && window.TypeKit.state.weight === 0 && window.TypeKit.state.font === 'system');
    ok('字体：根变量初始 1', String(document.documentElement.style.getPropertyValue('--fs')) === '1');
    if (tkBtn) tkBtn.click();
    await wait(30);
    ok('字体：弹层打开', !!$('#typePop') && $('#typePop').classList.contains('on'));
    click('#typePop [data-tk-size="130"]'); await wait(30);
    ok('字体：130% 生效（--fs=1.3）', window.TypeKit.state.size === 130 && document.documentElement.style.getPropertyValue('--fs') === '1.3');
    ok('字体：正文实际变大', parseFloat(getComputedStyle($('#app')).fontSize) > 13.5);
    ok('字体：130% 无横向溢出', document.documentElement.scrollWidth <= window.innerWidth + 2);
    const fwEl = $('#app .card-title') || $('.card-title');
    const fw0 = fwEl ? parseInt(getComputedStyle(fwEl).fontWeight, 10) : 600;
    click('#typePop [data-tk-weight="100"]'); await wait(30);
    const fw1 = fwEl ? parseInt(getComputedStyle(fwEl).fontWeight, 10) : 0;
    ok('字体：显式字重 +100（' + fw0 + ' → ' + fw1 + '）', fw1 === Math.min(800, fw0 + 100));
    ok('字体：--fw-shift=100', document.documentElement.style.getPropertyValue('--fw-shift') === '100');
    const uix = $('#deck .ui-x') || $('.ui-x');
    ok('字体：控制键锁死 7.5px/400（不随 130% / 粗）', !!uix && getComputedStyle(uix).fontSize === '7.5px' && getComputedStyle(uix).fontWeight === '400');
    ok('字体：✕ 让位内距 52/52/56', getComputedStyle($('.panel-h')).paddingRight === '52px' && getComputedStyle($('.side-hd')).paddingRight === '52px' && getComputedStyle($('.palette-input')).paddingRight === '56px');
    click('#typePop [data-tk-font="song"]'); await wait(30);
    ok('字体：宋体生效', /Songti|STSong/i.test(getComputedStyle(document.body).fontFamily));
    click('#typePop [data-tk-size="90"]'); await wait(30);
    const tiny = $('.side-hd span');
    ok('字体：90% 小字不缩', !!tiny && parseFloat(getComputedStyle(tiny).fontSize) >= 7.5);
    click('#tkReset'); await wait(30);
    ok('字体：恢复默认', window.TypeKit.state.size === 100 && window.TypeKit.state.weight === 0 && window.TypeKit.state.font === 'system' && String(document.documentElement.style.getPropertyValue('--fs')) === '1' && !document.documentElement.hasAttribute('data-type-font'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await wait(20);
    ok('字体：Esc 关闭弹层', !$('#typePop').classList.contains('on'));

    /* 三维链路舱：入口 → 深链舱窗 → 数据同源 → 主题同源 → 切回工作台 */
    window.__PSH__.enterDeck('fund', 'alert');
    await waitFor(() => { const f = $('#cdFrame'); return !!(f && f.contentDocument && f.contentDocument.querySelector('#dialog.on')); }, 8000);
    await wait(120);
    const dframe = $('#cdFrame');
    const ddoc = dframe && dframe.contentDocument;
    const dk = ddoc && ddoc.defaultView && ddoc.defaultView.__chainDeck;
    ok('链路舱入口可打开（iframe 有 DOM）', !!ddoc && !!ddoc.querySelector('#nodes .node'));
    ok('链路舱深链舱窗打开（资金 · 异常）', !!ddoc && !!ddoc.querySelector('#dialog.on') && ddoc.getElementById('dlgName').textContent === '资金');
    ok('链路舱 6 主节点（创作/运营/定档/拍摄/后期/资金）', !!ddoc && ddoc.querySelectorAll('#nodes .node').length === 6);
    ok('驾驶舱 HUD 有刷新页面按钮（父文档注入，不改 deck）', !!ddoc && !!ddoc.getElementById('deckReloadBtn'));
    ok('链路舱数据来自同一快照', !!dk && dk.MODULES.fund.kpis[0][0] === (CORE().unsettledAmount / 10000).toFixed(1) && dk.MODULES.fund.kpis[0][1] === '万');
    ok('链路舱主题与控制台一致（' + THEME + '）', !!ddoc && ddoc.documentElement.dataset.theme === document.documentElement.dataset.theme);
    ok('链路舱页脚标明只读快照', !!ddoc && ddoc.getElementById('dlgFoot').textContent.indexOf('只读快照') >= 0);
    ok('字体：驾驶舱同步 100%', !!ddoc && String(ddoc.documentElement.style.getPropertyValue('--fs')) === '1');
    if (ddoc && ddoc.defaultView && ddoc.defaultView.TypeKit) {
      ddoc.defaultView.TypeKit.commit({ size: 120 });
      const synced = await waitFor(() => window.TypeKit.state.size === 120, 3000);
      ok('字体：驾驶舱改动回传工作台', synced != null);
      ok('字体：回传后宿主 --fs=1.2', document.documentElement.style.getPropertyValue('--fs') === '1.2');
      window.TypeKit.commit({ size: 100 });
      const back = await waitFor(() => String(ddoc.documentElement.style.getPropertyValue('--fs')) === '1', 3000);
      ok('字体：回传后再同步回驾驶舱', back != null && window.TypeKit.state.size === 100);
    } else {
      ok('字体：驾驶舱改动回传工作台', false);
    }
    window.__PSH__.leaveDeck('fund', 'alert');
    await wait(80);
    ok('工作台切回对应面板（资金 → 催款）', window.__PSH__.getState().ACTIVE === 'fund/collect');
    ok('链路舱 iframe 已隐藏', $('#cdHost').hidden === true);
    document.body.classList.remove('cd-mode');

    ok('无 JS 错误', (window.__PSH_ERRORS__ || []).length === 0);
    if ((window.__PSH_ERRORS__ || []).length) out.push({ name: 'JS 错误：' + window.__PSH_ERRORS__.join(' | '), pass: true, ms: null });
    finish();

    function finish() {
      const pass = out.filter((x) => x.pass).length;
      document.title = 'SELFTEST ' + pass + '/' + out.length + ' · max ' + Math.max(0, ...out.map((x) => x.ms || 0)) + 'ms';
      const pre = document.createElement('pre');
      pre.id = 'selftest'; pre.style.display = 'none';
      pre.textContent = JSON.stringify(out, null, 1);
      document.body.appendChild(pre);
    }
  }

  /* ---------------- 子面板控制键（2026-12-09 · macOS 红绿灯参考版） ----------------
     右上角两枚：关闭（浅珊瑚 ×）+ 最大化/还原（浅薄荷 +）；不设最小化。
     尺寸比上一版整体减半：热区 22×22、圆圈 15×15、图标 7.5px、间距 6px。
     覆盖：工作台面板 / 搜索面板 / 详情抽屉 / 确认窗 / 侧栏菜单 / 驾驶舱全屏。
     最大化 = 当前面板铺满视口（.x-max），再点还原；已在全屏的侧栏/驾驶舱只给关闭。 */
  function mkBtn(cls, label, text, handler) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = text;
    b.setAttribute('aria-label', label); b.title = label;
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); handler(e); });
    return b;
  }
  function mkX(label, handler) { return mkBtn('ui-x', label, '✕', handler); }
  /* 最大化 = 只在「顶栏下方的模块区」里铺满，绝不盖住顶部菜单栏 */
  const MAXED = new Set();
  function topbarH() {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h'));
    return Number.isFinite(v) && v > 0 ? v : 62;
  }
  function applyDrawerMaxBox(el) {
    /* AI 副驾放大：整个驾驶舱屏幕的 70%（70vw × 70vh）居中浮层，不是全屏；
       高度不再用 #app 模块区（驾驶舱里 #app 被隐藏，会算成 0/异常）。 */
    const w = Math.round(innerWidth * 0.7);
    const h = Math.round(innerHeight * 0.7);
    el.style.position = 'fixed';
    el.style.top = Math.round((innerHeight - h) / 2) + 'px';
    el.style.left = Math.round((innerWidth - w) / 2) + 'px';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    el.style.maxWidth = 'none'; el.style.maxHeight = 'none';
    el.style.margin = '0'; el.style.transform = 'none'; el.style.zIndex = '97';
  }
  function applyMaxBox(el) {
    if (el && el.id === 'drawer' && el.classList.contains('drawer-ai')) return applyDrawerMaxBox(el);
    /* 模块区 = #app（顶栏之下、左侧菜单之右）；找不到才退回视口减顶栏 */
    const pad = 6;
    const box = document.querySelector('#app') || document.querySelector('#deck');
    const r = box ? box.getBoundingClientRect() : { left: 0, top: topbarH(), width: innerWidth, height: innerHeight - topbarH() };
    el.style.position = 'fixed';
    el.style.top = (r.top + pad) + 'px';
    el.style.left = (r.left + pad) + 'px';
    el.style.width = Math.max(0, r.width - pad * 2) + 'px';
    el.style.height = Math.max(0, r.height - pad * 2) + 'px';
    el.style.maxWidth = 'none'; el.style.maxHeight = 'none';
    el.style.margin = '0'; el.style.transform = 'none'; el.style.zIndex = '95';
  }
  function clearMaxBox(el) {
    ['position', 'top', 'left', 'width', 'height', 'maxWidth', 'maxHeight', 'margin', 'transform', 'zIndex']
      .forEach((k) => { el.style[k] = ''; });
  }
  function setMax(el, on) {
    el.classList.toggle('x-max', !!on);
    if (on) { MAXED.add(el); applyMaxBox(el); } else { MAXED.delete(el); clearMaxBox(el); }
  }
  function unmax(el) { if (el) setMax(el, false); }
  function resetAllMax() {
    Array.from(MAXED).forEach((el) => setMax(el, false));
    $$('.x-max').forEach((el) => setMax(el, false));
  }
  window.addEventListener('resize', () => { MAXED.forEach((el) => applyMaxBox(el)); });
  function toggleMax(target, b) {
    const on = !target.classList.contains('x-max');
    setMax(target, on);
    b.textContent = on ? '⤡' : '+';
    b.title = on ? '还原面板' : '最大化面板';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function mkMax(target) {
    const b = mkBtn('x-maxbtn', '最大化面板', '+', () => toggleMax(target, b));
    b.setAttribute('aria-pressed', 'false');
    target.__pshMaxBtn = b;
    return b;
  }
  function ensureMax(target, host) {
    if (!target || !host) return;
    if (host.querySelector(':scope > .x-maxbtn')) return;
    host.appendChild(mkMax(target));
  }
  function ensureCloseButtons() {
    $$('#deck .panel').forEach((p) => {
      if (!p.querySelector(':scope > .ui-x')) {
        p.appendChild(mkX('关闭面板，回驾驶舱', () => { unmax(p); enterDeck(LAST_DECK.node, LAST_DECK.tab); }));
      }
      ensureMax(p, p);
    });
    const pw = $('#paletteWrap');
    if (pw) {
      const box = $('.palette', pw);
      if (box && !box.querySelector(':scope > .ui-x')) {
        box.appendChild(mkX('关闭搜索', () => { unmax(box); closePalette(); }));
      }
      ensureMax(box, box);
    }
    const side = $('#side');
    if (side && !side.querySelector(':scope > .ui-x')) side.appendChild(mkX('关闭菜单', () => closeSide()));
    const host = $('#cdHost');
    if (host && host.hidden === false && !host.querySelector(':scope > .ui-x')) {
      host.appendChild(mkX('关闭驾驶舱，回工作台', () => leaveDeck(LAST_DECK.node, LAST_DECK.tab)));
    }
    const drawer = $('#drawer');
    const dc = $('#drawerClose');
    if (drawer && dc) {
      dc.classList.add('ui-x');
      if (!dc.__pshBound) {
        dc.__pshBound = true;
        dc.addEventListener('click', () => unmax(drawer));
      }
      ensureMax(drawer, $('.drawer-head', drawer));
    }
    const modal = $('#modalWrap .modal');
    const mc = $('#modalClose');
    if (modal && mc) {
      mc.classList.add('ui-x');
      if (!mc.__pshBound) {
        mc.__pshBound = true;
        mc.addEventListener('click', () => unmax(modal));
      }
      ensureMax(modal, $('.drawer-head', modal));
    }
  }
  ensureCloseButtons();
  try {
    const deckEl = $('#deck');
    if (deckEl && window.MutationObserver) new MutationObserver(() => ensureCloseButtons()).observe(deckEl, { childList: true });
    const sideEl = $('#side');
    if (sideEl && window.MutationObserver) new MutationObserver(() => ensureCloseButtons()).observe(sideEl, { childList: true });
    const hostEl = $('#cdHost');
    if (hostEl && window.MutationObserver) new MutationObserver(() => ensureCloseButtons()).observe(hostEl, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  } catch (e) { /* 老引擎忽略：进入面板/驾驶舱时也会补一次 */ }

  const bootP = boot();
  if (new URLSearchParams(location.search).get('selftest') === '1') bootP.then(runSelfTest);
  window.__PSH__.bootMs = 0;
  bootP.then(() => { window.__PSH__.bootMs = performance.now() - BOOT_START; });
})();
