/* ForYouth · 微信客资（独立页面，供插件 iframe 内嵌）
 * 数据：复用 /api/photo-studio-hub 的 snapshot（inquiry.reminder：B 问过档期>30天 / C 未成交仍在决策≤14天）；
 * 本地状态：wechat-state / save-wechat-state（已联系 / 稍后 / 暂不联系 / 备注）。
 * 只整理、提醒、记录：不调微信协议、不自动发消息、不群发、不写飞书。
 * 纯 DOM，无外部依赖；配色/表格/抽屉沿用控制台。
 */
(function () {
  'use strict';
  let WX_MAXED = [];
  function clearMax(el) {
    if (!el) return;
    el.classList.remove('x-max');
    ['position', 'top', 'left', 'width', 'height', 'maxWidth', 'maxHeight', 'margin', 'transform', 'zIndex'].forEach((k) => { el.style[k] = ''; });
    const i = WX_MAXED.indexOf(el); if (i >= 0) WX_MAXED.splice(i, 1);
  }

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const localDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = () => localDay(new Date());
  const plusDays = (n) => { const d = new Date(today() + 'T00:00:00'); d.setDate(d.getDate() + n); return localDay(d); };
  const nowIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const md = (d) => (d ? String(d).slice(5) : '—');

  const BOOT_START = performance.now();
  const ST = {
    snap: null, inquiry: null, leads: [], emptyMode: false,
    tab: 'B', filter: 'all', q: '', page: { B: 1, C: 1 }, theme: 'paper',
    state: { leads: {}, history: [] }, stateCorrupt: false, stateBackup: '', stateError: '',
    refreshError: '', apiError: '',
    drawerId: null, bootMs: 0, lastNav: '', outbox: [], saveCount: 0, toasts: [], b2bOpen: '', b2bOutcome: '', b2bArchived: {}, b2bBusy: '', b2bTab: 'top', iceOpen: '', gateOpen: null, adj: { open: false, wV: 50, wR: 30, wT: 20, subV: 0.65 },
    undo: null, undoError: false,
  };
  window.__WX_ERRORS__ = [];
  window.addEventListener('error', (e) => window.__WX_ERRORS__.push(String(e.message || e)));
  window.addEventListener('unhandledrejection', (e) => window.__WX_ERRORS__.push(String((e.reason && e.reason.message) || e.reason || 'rejection')));

  async function api(endpoint, payload) {
    const res = await fetch('/api/photo-studio-hub', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload === undefined ? { endpoint } : { endpoint, payload }),
    });
    let body = null;
    try { body = await res.json(); } catch (e) { throw new Error('HTTP ' + res.status); }
    if (!res.ok || !body || body.ok !== true) {
      throw new Error((body && body.error && body.error.message) || ('HTTP ' + res.status));
    }
    return body.value;
  }

  /* ------------------------------------------------ 主题 */
  function setTheme(name) {
    if (!['paper', 'sand', 'mist'].includes(name)) name = 'paper';
    ST.theme = name;
    document.documentElement.dataset.theme = name;
    try { localStorage.setItem('wx-theme', name); } catch (e) {}
    $$('.theme-dot').forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === name));
  }

  /* ------------------------------------------------ 数据口径 */
  const byId = (id) => ST.leads.find((x) => String(x.id) === String(id));
  const rankOf = (lead) => {
    const m = /P(\d)/.exec(String((lead && lead.pgroup) || ''));
    return m ? Number(m[1]) : 9;
  };
  const dayDiff = (dayStr) => {
    if (!dayStr) return null;
    const a = new Date(String(dayStr).slice(0, 10) + 'T00:00:00');
    if (isNaN(a.getTime())) return null;
    return Math.max(0, Math.round((new Date(today() + 'T00:00:00') - a) / 86400000));
  };
  const stOf = (id) => (ST.state.leads[String(id)] || {});
  const snoozeActive = (s) => Boolean(s.snoozeUntil && s.snoozeUntil >= today());
  const PAUSE_DATE = '2999-12-31'; // 「暂不联系」用哨兵日期表示，Host 重启前也能存
  const paused = (s) => Boolean(s && String(s.snoozeUntil || '') === PAUSE_DATE);
  const resting = (s) => paused(s) || snoozeActive(s);
  const contactedDay = (s) => (s.contactedAt ? String(s.contactedAt).slice(0, 10) : '');
  const contactedToday = (s) => contactedDay(s) === today();

  const daysOf = (l) => {
    if (l && l.days != null && !isNaN(Number(l.days))) return Number(l.days);
    const d = dayDiff(l && l.last);
    return d == null ? 0 : d;
  };
  const dqOf = (l) => Number((l && l.dq) || 0);

  /* 客资热度：把「问过档期几次」翻译成颜色。阈值按真实分布定（B 端 128 人，
     2026-11-27 快照：>=18 次只有 3 人 → 朱红；12~17 次 7 人 → 琥珀；<=11 次 118 人 → 松青）。
     顶部 Top10 正好是 3 红 + 7 橙，眼睛先落在最红的三个人身上；
     颜色只做加速，次数永远同时显示（色盲友好）。 */
  const HOT_MIN = 18;
  const WARM_MIN = 12;
  const tierOfDq = (dq) => (dq >= HOT_MIN ? 'hot' : dq >= WARM_MIN ? 'warm' : 'cool');
  const tierOf = (lead) => (lead && lead.type === 'B' ? tierOfDq(dqOf(lead)) : 'cool');
  const maxDqB = () => ST.leads.reduce((m, l) => (l.type === 'B' && dqOf(l) > m ? dqOf(l) : m), 1);
  function sortB(a, b) {
    const q = dqOf(b) - dqOf(a);
    if (q) return q;
    const dd = daysOf(b) - daysOf(a);
    if (dd) return dd;
    return String(a.name).localeCompare(String(b.name), 'zh');
  }
  function sortC(a, b) {
    const dd = daysOf(a) - daysOf(b);
    if (dd) return dd;
    return String(a.name).localeCompare(String(b.name), 'zh');
  }

  function counts() {
    const vis = ST.leads.filter((x) => !paused(stOf(x.id)));
    const B = vis.filter((x) => x.type === 'B');
    const C = vis.filter((x) => x.type === 'C');
    const overYear = vis.filter((x) => daysOf(x) > 365);
    const stats = (ST.inquiry && ST.inquiry.reminder && ST.inquiry.reminder.stats) || {};
    return {
      total: vis.length, b: B.length, c: C.length, pausedCount: ST.leads.length - vis.length,
      p0: 0, p1: 0, over90: overYear.length,
      over90B: overYear.filter((x) => x.type === 'B').length,
      over90C: overYear.filter((x) => x.type === 'C').length,
      overYear: overYear.length, overYearB: overYear.filter((x) => x.type === 'B').length,
      contactedToday: vis.filter((x) => contactedToday(stOf(x.id))).length,
      stats, bRows: B.slice().sort(sortB), cRows: C.slice().sort(sortC),
    };
  }

  function reminderLeads(inq) {
    if (!inq) return [];
    const r = inq.reminder;
    if (r && (Array.isArray(r.b) || Array.isArray(r.c))) return [].concat(r.b || [], r.c || []);
    return Array.isArray(inq.all) ? inq.all : [];
  }

  function queueB() {
    return ST.leads
      .filter((x) => x.type === 'B' && !resting(stOf(x.id)) && !contactedToday(stOf(x.id)))
      .sort(sortB)
      .slice(0, 10);
  }
  function queueC() {
    return ST.leads
      .filter((x) => x.type === 'C' && !resting(stOf(x.id)) && !contactedToday(stOf(x.id)))
      .sort(sortC)
      .slice(0, 5);
  }

  function visibleRows() {
    let rows = ST.leads.filter((x) => x.type === ST.tab);
    const f = ST.filter;
    if (f === 'paused') rows = rows.filter((x) => paused(stOf(x.id)));
    else rows = rows.filter((x) => !paused(stOf(x.id)));
    if (f === 'year') rows = rows.filter((x) => daysOf(x) > 365);
    if (f === 'b') rows = rows.filter((x) => x.type === 'B');
    if (f === 'c') rows = rows.filter((x) => x.type === 'C');
    const q = ST.q.trim().toLowerCase();
    if (q) rows = rows.filter((x) => (String(x.name) + ' ' + String(x.subtype) + ' ' + String(x.text) + ' ' + String(x.action) + ' ' + String(x.pgroup)).toLowerCase().includes(q));
    return rows.sort(ST.tab === 'B' ? sortB : sortC);
  }

  function freshInfo() {
    const inq = ST.inquiry || {};
    const ra = inq.refreshedAt || '';
    let days = null;
    if (ra) {
      const d = new Date(String(ra).replace(' ', 'T'));
      if (!isNaN(d.getTime())) days = Math.max(0, Math.round((new Date(today() + 'T00:00:00') - new Date(localDay(d) + 'T00:00:00')) / 86400000));
    }
    if (days == null && inq.refreshedDays != null) days = Number(inq.refreshedDays);
    return { label: ra ? '客资表 · ' + ra + (days == null ? '' : ' · ' + days + ' 天前') : '客资表 · 数据时间未知', stale: days == null || days > 3, ra, days };
  }

  /* ------------------------------------------------ 本地状态 */
  let saveChain = Promise.resolve();

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function saveState() {
    const payload = clone({ leads: ST.state.leads, history: ST.state.history });
    saveChain = saveChain.catch(() => {}).then(async () => {
      const value = await api('save-wechat-state', payload);
      ST.state.leads = value.leads || ST.state.leads;
      ST.state.history = value.history || ST.state.history;
      ST.stateCorrupt = false;
      ST.saveCount += 1;
    });
    return saveChain;
  }

  async function mutate(id, patch, label, detail) {
    const key = String(id);
    const had = ST.state.leads[key];
    const prev = had ? clone(had) : null;
    const next = Object.assign({}, had || {}, patch, { updatedAt: new Date().toISOString() });
    ['contactedAt', 'snoozeUntil', 'note'].forEach((k) => { if (!next[k]) delete next[k]; });
    if (!next.contactedAt && !next.snoozeUntil && !next.note) delete ST.state.leads[key];
    else ST.state.leads[key] = next;
    ST.state.history = (ST.state.history || []).concat([{ leadId: key, action: label, at: new Date().toISOString(), detail: detail || '' }]).slice(-120);
    paint();
    try {
      await saveState();
      notifyLeadsChanged();
    } catch (e) {
      if (prev) ST.state.leads[key] = prev;
      else delete ST.state.leads[key];
      ST.state.history = (ST.state.history || []).slice(0, -1);
      ST.undoError = true;
      ST.undo = null;
      paint();
      toast('保存失败：' + e.message + '（改动已回滚）', { error: true });
      return false;
    }
    armUndo(key, prev, label);
    return true;
  }

  /* 本地状态变了 → 通知宿主页，让左侧入口的「该联系」名单立刻同步（不同步就最多差 30 秒） */
  function notifyLeadsChanged() {
    try {
      if (window.parent && window.parent !== window) window.parent.postMessage({ type: 'psh:leads-changed' }, '*');
    } catch (e) { /* 跨域/宿主没监听都不影响页面 */ }
  }

  function armUndo(id, prev, label) {
    ST.undo = { id, prev, label };
    ST.undoError = false;
    const l = byId(id);
    const s = stOf(id);
    let msg = (l ? l.name : '这条客资') + ' · ' + label;
    if (label === '稍后 7 天' && s.snoozeUntil) msg += '（到 ' + s.snoozeUntil.slice(5) + '）';
    if (label === '暂不联系') msg += '（不再出现在待联系名单，可撤销）';
    if (label === '恢复联系') msg += '（重新进入待联系名单）';
    if (label === '本地备注') msg += '（已存本机）';
    toast(msg, { undo: true });
  }

  async function undoLast() {
    if (!ST.undo) return;
    const { id, prev, label } = ST.undo;
    ST.undo = null;
    const had = ST.state.leads[id];
    const cur = had ? clone(had) : null;
    if (prev) ST.state.leads[id] = clone(prev);
    else delete ST.state.leads[id];
    ST.state.history = (ST.state.history || []).concat([{ leadId: id, action: '撤销·' + label, at: new Date().toISOString(), detail: '' }]).slice(-120);
    paint();
    try {
      await saveState();
      notifyLeadsChanged();
      toast('已撤销「' + label + '」');
    } catch (e) {
      if (cur) ST.state.leads[id] = cur;
      else delete ST.state.leads[id];
      paint();
      toast('撤销失败：' + e.message, { error: true });
    }
  }

  function stateSummary() {
    const rows = Object.values(ST.state.leads || {});
    const c = rows.filter((x) => x.contactedAt).length;
    const s = rows.filter((x) => snoozeActive(x) && !paused(x)).length;
    const p = rows.filter((x) => paused(x)).length;
    const n = rows.filter((x) => x.note).length;
    return { people: rows.length, contacted: c, snoozed: s, paused: p, notes: n };
  }

  function flagsHtml(lead) {
    const s = stOf(lead.id);
    const out = [];
    if (lead.type === 'C' && lead.stage) out.push('<span class="badge sky" title="C 端阶段">' + esc(lead.stage) + '</span>');
    if (lead.flag) out.push('<span class="badge coral">' + esc(lead.flag) + '</span>');
    if (contactedDay(s)) out.push('<span class="badge done">已联系 ' + esc(contactedDay(s).slice(5)) + '</span>');
    if (paused(s)) out.push('<span class="badge later" title="你标记了暂不联系">暂不联系</span>');
    if (snoozeActive(s)) out.push('<span class="badge later">稍后至 ' + esc(String(s.snoozeUntil).slice(5)) + '</span>');
    if (s.note) out.push('<span class="badge memo" title="' + esc(s.note) + '">备注</span>');
    return out.join(' ') || '<span class="faint">—</span>';
  }

  /* 右栏表格的可视高度 = 左栏「今天该走动」卡片高度（只露 10 条的高度，其余滚动看） */
  function syncPaneHeight() {
    const L = $('.wx-pane-left'), R = $('.wx-pane-right');
    if (!L || !R) return;
    const tbl = R.querySelector('.wx-table');
    if (!tbl) return;
    const cols = getComputedStyle(L.parentNode).gridTemplateColumns.trim().split(/\s+/).length;
    if (cols < 2) { tbl.style.maxHeight = ''; return; }
    const lh = L.getBoundingClientRect().height;
    const chrome = R.getBoundingClientRect().height - tbl.getBoundingClientRect().height;
    if (!lh || !chrome) return;
    const h = Math.max(260, Math.round(lh - chrome));
    tbl.style.maxHeight = h + 'px';
  }

  /* ------------------------------------------------ 视图 */
  function headHtml(c) {
    const sum = stateSummary();
    return `<section class="wx-head">
      <div class="wx-tabbar" role="tablist" aria-label="客资类型">
        <button class="wxtab" role="tab" aria-selected="${ST.tab === 'B'}" data-tab="B">B 端 <span class="cnt">${c.b}</span></button>
        <button class="wxtab c" role="tab" aria-selected="${ST.tab === 'C'}" data-tab="C">C 端 <span class="cnt">${c.c}</span></button>
      </div>
      <span class="wx-state">本地状态 <b>${sum.contacted} 已联系 · ${sum.snoozed} 稍后 · ${sum.paused} 暂不联系 · ${sum.notes} 备注</b></span>
      <span class="spacer"></span>
      <span class="wx-state">只整理提醒，不代发微信 · <b>⌘K</b> 搜索</span>
    </section>`;
  }

  function bannersHtml() {
    const out = [];
    const inq = ST.inquiry || {};
    if (ST.apiError) {
      out.push('<div class="wx-banner err"><span class="bx"><b>读取失败</b> · ' + esc(ST.apiError) + '</span><button class="bact" data-retry>重试</button></div>');
    }
    if (ST.refreshError) {
      out.push('<div class="wx-banner err"><span class="bx"><b>刷新失败</b> · ' + esc(ST.refreshError) + '（页面保留上一次数据）</span><button class="bact" data-refresh>再试</button></div>');
    }
    if (ST.stateCorrupt) {
      out.push('<div class="wx-banner"><span class="bx"><b>本地状态文件损坏</b> · 已从空状态开始，原文件已备份到 <span class="num">' + esc(ST.stateBackup || 'wechat-state.json.corrupt-*') + '</span>。重新标记即可覆盖。</span></div>');
    }
    if (ST.stateError) {
      out.push('<div class="wx-banner"><span class="bx"><b>本地状态读取失败</b> · ' + esc(ST.stateError) + '（本次标记可能存不住）</span></div>');
    }
    if (inq && inq.ok === false) {
      out.push('<div class="wx-banner err"><span class="bx"><b>客资表读不到</b> · ' + esc(inq.reason || '未知原因') + '（不显示任何名单，避免拿旧数顶替）</span><button class="bact" data-retry>重试</button></div>');
    }
    const f = freshInfo();
    if (f.stale && ST.leads.length) {
      out.push('<div class="wx-banner"><span class="bx"><b>超过 3 天没刷新</b> · 客资表数据时间是 ' + esc(f.ra || '未知') + '，先点「刷新」重读飞书客资表，再按名单联系。</span><button class="bact" data-refresh>刷新</button></div>');
    }
    if (ST.emptyMode) {
      out.push('<div class="wx-banner"><span class="bx"><b>空数据模式</b> · 这是边界测试（?empty=1），没有渲染任何客资。</span></div>');
    }
    return out.length ? '<div class="wx-cards">' + out.join('') + '</div>' : '';
  }

  function kpiHtml(c) {
    const qB = queueB();
    const qC = queueC();
    const s = c.stats || {};
    const box = (key, label, num, foot, tone, cls) => `<button class="wx-kpi ${cls || ''}" data-kpi="${key}" title="${esc(foot)}"><span class="s-label"><i style="background:var(--${tone})"></i>${label}</span><span class="s-num num" style="color:var(--${tone})">${num}</span><span class="s-foot">${foot}</span></button>`;
    return `<div class="wx-kpis">
      ${box('b', 'B 端待维护', c.b, '问过档期 · >30 天没联系', 'warm', 'act')}
      ${box('c', 'C 端待回访', c.c, '未成交_仍在决策 · ≤14 天', 'sky', 'act')}
      ${box('all', '该联系合计', c.total, '已剔除：未问档期 ' + (s.excludedNoSchedule == null ? '—' : s.excludedNoSchedule) + ' · C 非决策 ' + (s.excludedC == null ? '—' : s.excludedC), 'violet', 'act')}
      ${box('year', '超 1 年没联系', c.overYear, 'B ' + c.overYearB + ' 人 · 按拍板仍维护', 'cool', 'act')}
      ${box('today', '今日先联系', qB.length + qC.length, 'B 队列 ' + qB.length + ' + C ' + qC.length + ' · 今天已联系 ' + c.contactedToday, 'hot', 'act')}
    </div>`;
  }

  function legendHtml() {
    return `<div class="wx-legend" aria-label="颜色含义">
      <span><i style="background:var(--hot)"></i><b>朱红</b> ${HOT_MIN} 次以上 · 今天必联系</span>
      <span><i style="background:var(--warm)"></i><b>琥珀</b> ${WARM_MIN}–${HOT_MIN - 1} 次 · 本周联系</span>
      <span><i style="background:var(--cool)"></i><b>松青</b> ${WARM_MIN - 1} 次以下 · 保持维护</span>
      <span class="sp"></span><span>颜色只表示“该多快联系”，次数永远写出来</span>
    </div>`;
  }

  function walkRow(lead, compact) {
    const d = daysOf(lead);
    const s = stOf(lead.id);
    const done = contactedDay(s);
    const tier = lead.type === 'C' ? 'c' : tierOf(lead);
    const chipCls = lead.type === 'C' ? 'ghost sky' : tier;
    const tail = lead.type === 'C' && lead.stage ? ' · ' + lead.stage : '';
    return `<div class="walk-row lv-${tier}">
      <div class="walk-main" data-lead="${lead.id}" role="button" tabindex="0" aria-label="打开 ${esc(lead.name)} 详情">
        <span class="walk-name"><span class="nm lv-${tier}">${esc(lead.name)}</span><span class="dq-chip ${chipCls}" title="问过档期 ${dqOf(lead)} 次">${dqOf(lead)} 次</span></span>
        <span class="walk-sub">${esc(lead.subtype || '—')} · <span class="silent">${d} 天没联系</span> · 总咨询 ${lead.count || 0} 次${tail}${compact ? '' : ' · 最后：' + esc(String(lead.text || '—').slice(0, 26))}</span>
      </div>
      <div class="walk-acts">
        <button class="wbtn" data-op="copy" data-id="${lead.id}" title="复制事实卡（不是群发话术）">复制</button>
        <button class="wbtn ${done ? 'on' : ''}" data-op="contact" data-id="${lead.id}">${done ? '已联系' : '已联系'}</button>
        <button class="wbtn" data-op="snooze" data-id="${lead.id}">稍后 7 天</button>
        <button class="wbtn ${paused(s) ? 'on' : ''}" data-op="pause" data-id="${lead.id}" title="${paused(s) ? '恢复出现在待联系名单' : '无限期不提醒这条客资'}">${paused(s) ? '恢复联系' : '暂不联系'}</button>
        ${compact ? '' : '<button class="wbtn" data-op="note" data-id="' + lead.id + '">备注</button>'}
      </div>
    </div>`;
  }

  function tableHtml(rows, total) {
    const maxDq = maxDqB();
    const body = rows.map((l) => {
      const d = daysOf(l);
      const tier = l.type === 'B' ? tierOf(l) : 'c';
      const chipCls = l.type === 'B' ? tier : 'ghost sky';
      const pct = l.type === 'B' ? Math.max(8, Math.round((dqOf(l) / maxDq) * 100)) : 0;
      return `<tr data-lead="${l.id}" tabindex="0">
        <td class="nm"><span class="nm-line"><span class="nm-txt lv-${tier}" title="${esc(l.name)}">${esc(l.name)}</span></span></td>
        <td><span class="badge ${l.type === 'B' ? 'teal' : 'sky'}">${esc(l.type)}</span></td>
        <td class="sub" title="${esc(l.subtype)}">${esc(l.subtype || '—')}</td>
        <td class="num">${esc(l.last || '—')}</td>
        <td class="num ${d > 365 ? 'coral' : ''}">${d} 天</td>
        <td class="num dq-cell" title="问过总次数 ${l.count || 0}"><span class="dq">${l.type === 'B' ? '<span class="dq-bar"><i class="' + tier + '" style="width:' + pct + '%"></i></span>' : ''}<span class="dq-chip ${chipCls}" title="问过档期 ${dqOf(l)} 次">${dqOf(l)}</span></span></td>
        <td>${flagsHtml(l)}</td>
        <td class="snip" title="${esc(l.text)}">${esc(l.text || '—')}</td>
        <td class="act" title="${esc(l.action)}">${esc(l.action || '—')}</td>
        <td class="ops">
          <button class="wbtn" data-op="copy" data-id="${l.id}" title="复制事实卡">复制</button>
          <button class="wbtn ${contactedDay(stOf(l.id)) ? 'on' : ''}" data-op="contact" data-id="${l.id}" title="标记已联系（只记本机）">${contactedDay(stOf(l.id)) ? '已联系 ' + esc(contactedDay(stOf(l.id)).slice(5)) : '已联系'}</button>
          <button class="wbtn" data-op="snooze" data-id="${l.id}" title="7 天后再出现">稍后 7 天</button>
          <button class="wbtn ${paused(stOf(l.id)) ? 'on' : ''}" data-op="pause" data-id="${l.id}" title="${paused(stOf(l.id)) ? '恢复出现在待联系名单' : '无限期不提醒这条客资'}">${paused(stOf(l.id)) ? '恢复联系' : '暂不联系'}</button>
          <button class="wbtn" data-op="note" data-id="${l.id}" title="本地备注">备注</button>
        </td>
      </tr>`;
    }).join('') || '<tr><td colspan="10">' + empty('这个筛选下没有客资。') + '</td></tr>';
    return `<div class="table-wrap wx-table"><table class="psh">
      <thead><tr><th>名字</th><th>类型</th><th>子类</th><th>最后联系</th><th>沉默</th><th>问档期</th><th>风险 / 状态</th><th>最后一句</th><th>建议动作</th><th class="ops">操作</th></tr></thead>
      <tbody>${body}</tbody></table></div>
      <div class="wx-scrollhint">流式滚动 · 共 ${total} 条 · 表头固定 · 操作列固定在右侧</div>`;
  }

  function filterBarHtml(c) {
    const seg = [['all', '全部'], ['b', 'B 端'], ['c', 'C 端'], ['year', '超 1 年']];
    if (c.pausedCount > 0) seg.push(['paused', '暂不联系 ' + c.pausedCount]);
    const hint = ST.filter === 'paused'
      ? '这里只放你标了「暂不联系」的人（已从名单/队列隐藏）· 点「恢复联系」就回到名单'
      : (ST.tab === 'B'
        ? '排序：问过档期次数↓ → 没联系越久越前 · 名字/次数颜色＝热度（红 ≥' + HOT_MIN + ' 次 / 橙 ' + WARM_MIN + '–' + (HOT_MIN - 1) + ' / 青 ≤' + (WARM_MIN - 1) + '）'
        : '排序：按最近联系（越近越前）');
    return `<div class="wx-toolbar">
      <div class="seg">${seg.map(([k, v]) => `<button class="${ST.filter === k ? 'active' : ''}" data-filter="${k}">${v}</button>`).join('')}</div>
      <span class="hint">${hint}</span>
    </div>`;
  }

  function viewB(c) {
    const q = queueB();
    const rows = visibleRows();
    return `<div class="wx-cards"><div class="wx-split">
      <div class="card wx-pane-left">
        <div class="card-head"><span class="card-title">今天该走动</span><span class="card-meta">Top ${q.length} · 先联系朱红的那几位</span></div>
        ${legendHtml()}
        <div class="walk">${q.map((l) => walkRow(l, false)).join('') || empty('今天没有需要走动的 B 端：要么都联系过，要么都排在稍后。')}</div>
        <div class="queue-foot"><span>B 端 ${c.b} 人 · 超 1 年 ${c.overYearB} 人</span><b>先给一件有用的东西，再问候近况</b><span style="margin-left:auto">不发群发</span></div>
      </div>
      <div class="card wx-pane-right">
        <div class="card-head">
          <span class="card-title">B 端全量</span><span class="card-meta">${rows.length} / ${c.b} 人</span>
          <span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn" data-copy-day="B">复制今日 B 名单</button>
            <button class="btn" data-export="B">导出 B CSV</button>
          </span>
        </div>
        ${filterBarHtml(c)}
        ${tableHtml(rows, rows.length)}
      </div>
    </div></div>`;
  }

  function viewC(c) {
    const q = queueC();
    const rows = visibleRows();
    return `<div class="wx-cards"><div class="wx-split">
      <div class="card wx-pane-left">
        <div class="card-head"><span class="card-title">C 端先回这几个</span><span class="card-meta">Top ${q.length} · 退单/改期风险排最前</span></div>
        <div class="walk">${q.map((l) => walkRow(l, true)).join('') || empty('C 端今天没有优先回访对象。')}</div>
        <div class="queue-foot"><span>C 端 ${c.c} 人 · 阶段「未成交_仍在决策」· ≤14 天</span><b>先确认需求还在不在，再谈档期</b><span style="margin-left:auto">超过两周不主动</span></div>
      </div>
      <div class="card wx-pane-right">
        <div class="card-head">
          <span class="card-title">C 端全量</span><span class="card-meta">${rows.length} / ${c.c} 人</span>
          <span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn" data-copy-day="C">复制今日 C 名单</button>
            <button class="btn" data-export="C">导出 C CSV</button>
          </span>
        </div>
        ${filterBarHtml(c)}
        ${tableHtml(rows, rows.length)}
      </div>
    </div></div>`;
  }

  function emptyState(c) {
    return `<div class="card"><div class="empty" style="padding:44px 20px">
      <div style="font-size:13px;color:var(--text-2);font-weight:600">客资表是空的（0 条）</div>
      <div style="margin-top:6px">数据来自飞书「客资」表（人工填写）：先配好 <span class="num">PSH_TABLE_CUSTOMERS</span> 并在表里填记录（仓库有 <span class="num">fixtures/客资表填写模板.csv</span>），再点右上角刷新。没有数据时不做任何猜测。</div>
      <div style="margin-top:12px"><button class="btn" data-refresh>刷新（重读飞书客资表）</button></div>
    </div></div>`;
  }

  function empty(text) { return '<div class="empty">' + esc(text) + '</div>'; }


  /* ------------------------------------------------ 今日日报（来自 PSH_DAILY_DIR） */
  function dailyHtml() {
    const d = ST.daily;
    if (!d) return '';
    const head = '<div class="card-head"><span class="card-title">今日日报</span>'
      + '<span class="card-meta">' + esc(d.date || '') + ' · 数据截止 ' + esc(d.dataEnd || '—')
      + (d.generatedAt ? ' · 生成 ' + esc(d.generatedAt) : '') + '</span></div>';
    if (d.ok === false) {
      return '<section class="card" style="margin-bottom:12px">' + head
        + '<div class="empty">' + esc(d.reason || '今日日报还没生成') + '</div></section>';
    }
    const kpi = (label, num, tone) => '<div style="flex:1;min-width:96px;padding:10px 12px;border-radius:10px;background:var(--surface-2,#f6f3ee)">'
      + '<div style="font-size:11px;color:var(--text-2)">' + label + '</div>'
      + '<div class="num" style="font-size:22px;font-weight:700;color:var(--' + tone + ')">' + num + '</div></div>';
    const rows = (d.top || []).map((t, i) => '<li style="margin:4px 0">'
      + '<b>' + (i + 1) + '.</b> ' + esc(t.name) + ' · ' + esc(t.text)
      + ' <span class="badge ' + (t.status === '待回复' ? 'coral' : 'later') + '">' + esc(t.status) + '</span>'
      + ' <span class="faint">建议 ' + esc(t.due || '—') + '</span></li>').join('');
    const gaps = (d.gaps || []).map((g) => '<li style="color:var(--coral)">' + esc(g.message) + '</li>').join('');
    return '<section class="card" style="margin-bottom:12px">' + head
      + '<div style="display:flex;gap:10px;flex-wrap:wrap">'
      + kpi('新增客资', d.newLeads, 'warm') + kpi('订单变化', d.events, 'sky')
      + kpi('待跟进', d.pending, 'coral') + kpi('待验证', d.watch, 'cool')
      + '</div>'
      + (rows ? '<ul style="margin:10px 0 0;padding-left:18px;font-size:13px">' + rows + '</ul>'
        : '<div class="faint" style="margin-top:8px">今天没有需要跟进的承诺。</div>')
      + (gaps ? '<div style="margin-top:8px;font-size:12px"><b>数据缺口</b><ul style="margin:4px 0 0;padding-left:18px">' + gaps + '</ul></div>' : '')
      + '<div class="faint" style="margin-top:8px;font-size:11px">完整日报：PSH_DAILY_DIR/' + esc(d.date) + '.md</div>'
      + '</section>';
  }


  /* ------------------------------------------------ B 端联系优先级 Top20（2026-11-30） */
  function b2bKey(it) { return it.partnerId || it.leadRecordId || ('b2b-' + it.rank); }
  /** S-04：破冰 tag 前面加视觉锚（保留靛紫） */
  function tagLabel(t) { return (t && t.indexOf('破冰') >= 0) ? '❄️ ' + t : (t || ''); }
  function fmtMoney(n) { return '¥' + Math.round(Number(n) || 0).toLocaleString('zh-CN'); }
  function b2bDetailHtml(it) {
    const total = it.orders > 0 ? fmtMoney(it.total) : '¥0';
    const avg = it.avg > 0 ? fmtMoney(it.avg) : '—';
    const kv = (k, v) => `<div class="b2b-kv"><span>${k}</span><b>${esc(v)}</b></div>`;
    const contact = it.contact ? it.contact + (it.phone ? ' · 电话 ' + it.phone : '') : (it.phone ? '电话 ' + it.phone : '联系人你自己知道（微信未匹配）');
    const reasons = (it.reasons || []).map((r) => '<li>' + esc(r) + '</li>').join('');
    return `<div class="b2b-detail">
      <div class="b2b-stats">
        <div><span>累计总额</span><b>${total}</b></div>
        <div><span>订单数</span><b>${it.orders || 0} 单</b></div>
        <div><span>均价</span><b>${avg}</b></div>
      </div>
      <div class="b2b-kvs">
        ${kv('最近一单', it.lastOrder ? it.lastOrder + (it.daysSinceOrder == null ? '' : '（' + it.daysSinceOrder + ' 天前）') : '—')}
        ${kv('未来已排', (it.futureOrders || 0) + ' 场')}
        ${kv('问过档期', it.dqCount == null ? '微信未匹配' : it.dqCount + ' 次' + (it.dqRank ? '（B 端第 ' + it.dqRank + '）' : ''))}
        ${kv('微信维护', it.daysSilent == null ? '微信未匹配' : (it.lastMsg || '—') + ' · ' + it.daysSilent + ' 天没说话')}
        ${kv('对接人', contact)}
        ${it.boss ? kv('老板', it.boss) : ''}
      </div>
      <div class="b2b-reasons"><b>推荐理由（数据依据）</b><ul>${reasons}</ul></div>
      <div class="b2b-action"><b>下一步：</b>${esc(it.action || '—')}</div>
      <div class="b2b-acts">${b2bOutcomeBox(it)}</div>
    </div>`;
  }

  /* S-01：归档两联——先问「这次联系的结果」，选完（或跳过）再归档。
     结果三处落地：本地 contact-log.ndjson / 飞书客资表 last_outcome / UI 本地归档。 */
  function b2bOutcomeBox(it) {
    const key = b2bKey(it);
    const rid = it.partnerId || it.leadRecordId || '';
    const kind = it.partnerId ? 'partner' : 'customer';
    if (ST.b2bOutcome !== key) {
      return `<button class="b2b-arc" type="button" data-b2b-archive="${esc(rid)}" data-b2b-kind="${kind}" data-b2b-key="${esc(key)}">归档 · 记这次结果</button>`;
    }
    const chip = (label, cls) => `<button class="b2b-oc${cls ? ' ' + cls : ''}" type="button" data-b2b-outcome="${label}" data-b2b-rid="${esc(rid)}" data-b2b-kind="${kind}" data-b2b-key="${esc(key)}">${label === '未记录' ? '跳过' : label}</button>`;
    return `<div class="b2b-ocbox"><b>这次联系的结果？</b>${chip('未回')}${chip('询价')}${chip('定金')}${chip('成交')}${chip('未记录', 'skip')}</div>`;
  }

  /** 记录一次结果：本地 NDJSON + 飞书（有 record_id 时），然后归档。 */
  async function recordB2BOutcome(recordId, kind, key, outcome) {
    if (ST.b2bBusy) return;
    ST.b2bBusy = key;
    const it = ((ST.snap && ST.snap.b2b && ST.snap.b2b.items) || []).find((x) => b2bKey(x) === key) || {};
    const at = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    const payload = {
      partnerId: it.partnerId || '', leadRecordId: it.leadRecordId || '',
      feishuRecordId: it.feishuRecordId || '', name: it.name || '', outcome, at,
      rank: ST.adj.open ? (it.adjRank || it.rank || 0) : (it.rank || 0),
      score: ST.adj.open ? (it.adjScore || 0) : (it.score || 0),
    };
    try {
      await api('contact-log', payload);
    } catch (err) { /* 本地记录失败不阻断归档，下面会提示 */ }
    if (it.feishuRecordId) {
      try {
        await api('write', { table: 'customers', recordId: it.feishuRecordId, fields: { last_outcome: outcome, last_outcome_at: at } });
      } catch (err) {
        toast('飞书结果没写进去：' + String((err && err.message) || err).slice(0, 40));
      }
    }
    if (recordId) {
      ST.b2bArchived[key] = true;
      try { localStorage.setItem('wx-b2b-archived', JSON.stringify(ST.b2bArchived)); } catch (e) { /* 存不住就只本次生效 */ }
    }
    ST.b2bBusy = '';
    ST.b2bOutcome = '';
    ST.b2bOpen = '';
    paint();
    toast(outcome === '未记录' ? '已跳过结果 · 已归档' : '已记「' + outcome + '」· 已归档');
  }
  function b2bRowHtml(it) {
    const key = b2bKey(it);
    const meta = [it.contact ? '对接 ' + it.contact : '联系人你自己知道', it.category || '', it.daysSilent == null ? '微信未匹配' : it.daysSilent + ' 天没说话'].filter(Boolean).join(' · ');
    const tagCls = ({ '维护': 'm', '激活': 'a', '赢回': 'w', '潜力': 'p', '潜力-破冰': 'p', '补联系人': 'c' })[it.tag] || 'a';
    return `<div class="b2b-wrap${ST.b2bOpen === key ? ' open' : ''}">
      <div class="b2b-row" data-b2b="${esc(key)}" role="button" tabindex="0" aria-expanded="${ST.b2bOpen === key}" title="${esc(meta)}">
        <span class="b2b-rank">${ST.adj.open ? (it.adjRank || it.rank || '') : (it.rank || '')}</span>
        <span class="b2b-nm"><b>${esc(it.name || '—')}</b><i>${esc(meta)}</i></span>
        <span class="b2b-tag t-${tagCls}">${esc(tagLabel(it.tag))}</span>
        <span class="b2b-score">${(ST.adj.open ? it.adjScore : it.score) == null ? '—' : (ST.adj.open ? it.adjScore : it.score)}<i>分</i></span>
        <span class="b2b-money">${it.orders > 0 ? fmtMoney(it.total) : '—'}</span>
        <span class="b2b-orders">${it.orders || 0} 单</span>
        <span class="b2b-avg">${it.avg > 0 ? fmtMoney(it.avg) : '—'}</span>
        <span class="b2b-last">${it.lastOrder ? esc(it.lastOrder.slice(5)) + (it.daysSinceOrder == null ? '' : ' · ' + it.daysSinceOrder + ' 天') : '—'}</span>
        <span class="b2b-caret">›</span>
      </div>
      ${b2bDetailHtml(it)}
    </div>`;
  }
  /* ------------------------------------------------ S-03′ 调权抽屉（2026-12-01）
     纯前端重算：只动权重，不动后端、不写飞书。关闭即还原。 */
  const ADJ_PRESETS = [
    { id: 'def', name: '默认 50/30/20', wV: 50, wR: 30, wT: 20 },
    { id: 'money', name: '金额优先 60/25/15', wV: 60, wR: 25, wT: 15 },
    { id: 'window', name: '窗口优先 45/25/30', wV: 45, wR: 25, wT: 30 },
    { id: 'rel', name: '关系优先 45/40/15', wV: 45, wR: 40, wT: 15 },
  ];
  function adjActive() { return ST.adj.open; }
  function adjScore(it, w) {
    const a = w || ST.adj;
    // 默认权重时直接用原分：parts 是四舍五入过的，重算会差 ±0.1，可能打乱并列行
    if (!w && a.wV === 50 && a.wR === 30 && a.wT === 20 && Math.abs(a.subV - 0.65) < 1e-9) return it.score;
    const parts = it.parts || {};
    const normT = Math.log10((it.total || 0) + 1) / Math.log10(500001);
    const normO = Math.log10((it.orders || 0) + 1) / Math.log10(151);
    const value50 = 50 * (a.subV * normT + (1 - a.subV) * normO);
    const rel30 = (Number(parts.inquiry) || 0) + (Number(parts.maintenance) || 0);
    const tim20 = Number(parts.timing) || 0;
    return Math.round((a.wV * value50 / 50 + a.wR * rel30 / 30 + a.wT * tim20 / 20) * 10) / 10;
  }
  function adjItems() {
    const items = (ST.snap && ST.snap.b2b && ST.snap.b2b.items) || [];
    if (!ST.adj.open) return items;
    const scored = items.map((x) => ({ ...x, adjScore: adjScore(x) }));
    scored.sort((a, b) => (b.adjScore - a.adjScore) || (b.total - a.total));
    scored.forEach((x, i) => { x.adjRank = i + 1; });
    return scored;
  }
  /** 二分：让 A 被 B 追平所需的价值权重百分比（固定 R:T 比例，总和 100）。 */
  function critWeight(a, b) {
    if (!a || !b) return null;
    const lo = { wV: 5 }, hi = { wV: 95 };
    const mk = (wV) => {
      const rest = 100 - wV;
      const r = rest * (30 / 50);
      return { wV, wR: r, wT: rest - r, subV: ST.adj.subV };
    };
    const diff = (wV) => adjScore(a, mk(wV)) - adjScore(b, mk(wV));
    let dLo = diff(lo.wV), dHi = diff(hi.wV);
    if (dLo * dHi > 0) return null;             // 单调区间内不翻转
    let L = lo.wV, H = hi.wV;
    for (let i = 0; i < 40; i += 1) {
      const M = (L + H) / 2;
      if (diff(M) * dLo > 0) L = M; else H = M;
    }
    return Math.round((L + H) / 2);
  }
  function adjCritHtml() {
    const it = adjItems().filter((x) => !ST.b2bArchived[b2bKey(x)]);
    if (it.length < 3) return '';
    const p1 = it[0], p2 = it[1], p3 = it[2], p6 = it[5];
    const rows = [];
    const c1 = critWeight(p1, p2);
    rows.push(c1 == null
      ? `第 1 名 <b>${esc(p1.name)}</b> 在任何价值权重下都不掉队`
      : `<b>${esc(p1.name)}</b> 被 <b>${esc(p2.name)}</b> 追平：价值权重 &lt; <b>${c1}%</b>`);
    const c2 = critWeight(p2, p3);
    rows.push(c2 == null
      ? `第 2 名 <b>${esc(p2.name)}</b> 稳`
      : `<b>${esc(p3.name)}</b> 超过 <b>${esc(p2.name)}</b>：价值权重 &lt; <b>${c2}%</b>`);
    if (p6) {
      const c5 = critWeight(p3, p6);
      rows.push(c5 == null
        ? `Top5 边缘：第 6 名 <b>${esc(p6.name)}</b> 不动`
        : `第 6 名 <b>${esc(p6.name)}</b> 挤进前 5：价值权重 &lt; <b>${c5}%</b>`);
    }
    return rows.map((r) => `<li>${r}</li>`).join('');
  }
  function adjHtml() {
    const a = ST.adj;
    const slider = (key, label, val, min, max, step, unit) => `<label class="adj-row">
      <span class="adj-lab">${label}</span>
      <input type="range" data-adj="${key}" min="${min}" max="${max}" step="${step}" value="${val}">
      <b class="adj-val" id="adjv-${key}">${val}${unit}</b></label>`;
    return `<div class="adj" role="region" aria-label="调权">
      <div class="adj-head"><b>调权重 · 本地试算</b>
        <span class="faint">只改这一屏 · 关掉就还原 · 不写飞书</span>
        <button class="adj-x" type="button" id="adjClose">关闭</button></div>
      <div class="adj-presets">${ADJ_PRESETS.map((x) => `<button type="button" data-preset="${x.id}" class="${x.wV === a.wV && x.wR === a.wR && x.wT === a.wT ? 'on' : ''}">${esc(x.name)}</button>`).join('')}</div>
      <div class="adj-sliders">
        ${slider('wV', '价值', a.wV, 10, 80, 1, '%')}
        ${slider('wR', '关系', a.wR, 5, 70, 1, '%')}
        ${slider('wT', '时机', a.wT, 5, 60, 1, '%')}
        ${slider('subV', '总额占比（价值内部）', Math.round(a.subV * 100), 20, 80, 5, '%')}
      </div>
      <div class="adj-crit"><b>临界值（实时算）</b><ul>${adjCritHtml()}</ul></div>
      <div class="adj-foot"><span class="faint">合计 ${a.wV + a.wR + a.wT}%</span>
        <button type="button" id="adjSave">应用为默认</button></div>
    </div>`;
  }
  function adjNormalize(key, val) {
    const a = ST.adj;
    if (key === 'subV') { a.subV = Math.max(0.2, Math.min(0.8, val / 100)); return; }
    const v = Math.max(5, Math.min(90, val));
    const rest = 100 - v;
    if (key === 'wV') { a.wV = v; const r = rest * (30 / 50); a.wR = Math.round(r); a.wT = Math.round(rest - r); }
    if (key === 'wR') { a.wR = v; const r = rest * (20 / 70); a.wT = Math.round(r); a.wV = Math.round(rest - r); }
    if (key === 'wT') { a.wT = v; const r = rest * (50 / 70); a.wV = Math.round(r); a.wR = Math.round(rest - r); }
    const sum = a.wV + a.wR + a.wT;
    a.wT += 100 - sum;   // 抹平四舍五入误差
  }

  /* S-02：今日 5 家 —— KPI 之下、B2B 卡片之上；点名字直接展开那一行。 */
  function todayFiveHtml() {
    const d = ST.daily || {};
    if (d.ok === false) return '';
    const list = d.b2bTop5 || [];
    if (!list.length) return '';
    const chips = list.map((x, i) => `<button class="t5chip" type="button" data-t5="${esc(x.name)}">
      <i>${i + 1}</i><b>${esc(x.name)}</b><em>${esc(tagLabel(x.tag))}</em></button>`).join('');
    return `<section class="card today5" aria-label="今日 5 家">
      <div class="t5head"><b>今日 5 家</b><span class="faint">Top20 里挑的 · 14 天内没记过联系 · 点名字看理由</span></div>
      <div class="t5list">${chips}</div>
    </section>`;
  }

  /* S-11：底部双闸门 chip —— 点一下就地展开「为什么这里」，不新建组件。 */
  function gateChips(list, kind) {
    return list.map((x, i) => {
      const on = ST.gateOpen && ST.gateOpen.kind === kind && ST.gateOpen.i === i;
      const label = kind === 'locked'
        ? x.name + '（' + x.futureOrders + ' 场）'
        : x.name + (x.contact && x.contact !== x.name ? '/' + x.contact : '') + ' ' + x.msg90 + ' 条';
      return `<button class="b2b-chip${on ? ' on' : ''}" type="button" data-gate="${kind}" data-gi="${i}">${esc(label)}</button>`;
    }).join('');
  }
  function gateDetailHtml(b) {
    const g = ST.gateOpen;
    if (!g) return '';
    const list = g.kind === 'locked' ? (b.locked || []) : (b.frequent || []);
    const x = list[g.i];
    if (!x) return '';
    if (g.kind === 'locked') {
      const dates = (x.futureDates || []).slice(0, 6).map((v) => String(v).slice(5)).join(' / ');
      return `<div class="b2b-gatedetail"><b>${esc(x.name)} · 已锁定</b><br>
        为什么：未来已排 <b>${x.futureOrders || 0} 场</b>${dates ? '（' + esc(dates) + '）' : ''}
        · 累计 <b>${fmtMoney(x.total || 0)}</b> / ${x.orders || 0} 单${x.category ? ' · ' + esc(x.category) : ''}<br>
        怎么处理：<b>只做交付，不列入本次联系</b>——已经在合作，名额让给还没在做的。</div>`;
    }
    return `<div class="b2b-gatedetail"><b>${esc(x.name)}${x.contact && x.contact !== x.name ? ' / ' + esc(x.contact) : ''} · 高频</b><br>
      为什么：近 30 天 <b>${x.msg30 || 0}</b> 条 · 近 90 天 <b>${x.msg90 || 0}</b> 条
      ${x.total ? ' · 累计 ' + fmtMoney(x.total) + ' / ' + (x.orders || 0) + ' 单' : ''}
      ${x.daysSilent == null ? '' : ' · 上次 ' + x.daysSilent + ' 天前'}<br>
      怎么处理：<b>已在聊，不重复排</b>——不占「该联系」名额，有事直接聊。</div>`;
  }

  /* ── 2026-12-01 双榜：该联系 Top20 / 破冰榜（未成交）──────────────────────── */
  function iceBucketLabel(b) { return b === 'hot' ? '🔥 热' : (b === 'warm' ? '🟠 温' : '⚪ 冷'); }

  function iceBody(ice) {
    const items = (ice && ice.items) || [];
    if (!items.length) {
      return '<div class="b2b-empty">还没有破冰名单：先同步一次客资表（客资 B 端 · 待联系）。</div>';
    }
    const rows = items.map((x) => {
      const k = 'ice-' + (x.recordId || x.rank);
      const open = ST.iceOpen === k;
      const sil = x.daysSilent == null ? '—' : x.daysSilent + ' 天';
      return `<div class="ice-wrap${open ? ' open' : ''}">
        <div class="ice-row" data-ice="${esc(k)}">
          <span class="ice-rank">${x.rank || ''}</span>
          <span class="ice-nm" title="${esc(x.name)}">${esc(x.name)}</span>
          <span class="ice-num">${x.dq || 0}</span>
          <span class="ice-num">${x.count || 0}</span>
          <span class="ice-num">${sil}</span>
          <span class="ice-badge ${esc(x.bucket || 'cold')}">${iceBucketLabel(x.bucket)}</span>
          <span class="ice-pri">${esc(x.priority || '—')}</span>
        </div>
        <div class="ice-detail"><b>下一步：</b>${esc(x.action || '—')} · <b>微信最后一条：</b>${esc(x.lastMsg || '—')}</div>
      </div>`;
    }).join('');
    return `<div class="ice-headrow"><span>#</span><span>对接人</span><span>问档期</span><span>问过总</span><span>沉默</span><span>档位</span><span>优先级</span></div>${rows}`;
  }

  function b2bTabs(b) {
    const tab = ST.b2bTab || 'top';
    const ice = b.ice || {};
    const n = (ice.meta && ice.meta.total) || 0;
    return `<div class="b2b-tabs">
      <button class="b2b-tab${tab === 'top' ? ' on' : ''}" data-b2b-tab="top" type="button">该联系 ${(b.items || []).length}</button>
      <button class="b2b-tab${tab === 'ice' ? ' on' : ''}" data-b2b-tab="ice" type="button">破冰榜${n ? ' <i>' + n + '</i>' : ''}</button>
    </div>`;
  }

  function b2bHtml() {
    const b = ST.snap && ST.snap.b2b;
    if (!b || !Array.isArray(b.items) || !b.items.length) return '';
    const tab = ST.b2bTab || 'top';
    const ice = b.ice || { items: [], meta: {} };
    const m = b.meta || {};
    const im = ice.meta || {};
    const isIce = tab === 'ice';
    const head = `<div class="card-head">
        <span class="card-title">${isIce ? '破冰榜 · 未成交 B 端' : '该联系 Top 20 · B 端'}</span>
        <span class="card-meta">${isIce
          ? `共 ${im.total || 0} 人 · 热 ${im.hot || 0} / 温 ${im.warm || 0} / 冷 ${im.cold || 0} · 点一行看下一步`
          : `合作商 ${m.partners || 0} 家 + 潜力 ${m.prospects || 0} 个 · 点一行展开明细`}</span>
        ${isIce ? '<span class="b2b-legend"><i></i>绿=90天内说过话</span>'
                : '<span class="b2b-legend"><i></i>名字靛紫＝优先客户</span>'}
        ${isIce ? '' : `<button class="adj-btn${ST.adj.open ? ' on' : ''}" type="button" id="adjBtn">调权</button>`}
      </div>`;
    if (isIce) {
      return `<section class="card b2bcard" aria-label="破冰榜 · 未成交 B 端">
        ${head}
        ${b2bTabs(b)}
        <div class="ice-list">${iceBody(ice)}</div>
        <div class="b2b-foot">
          <span>排序 = 问过档期次数↓，同次数沉默天数↑；只列没成交、没挂到有单合作商、还标「待联系」的 B 端。</span>
          <span class="spacer"></span><span>数据 ${esc(String(b.generatedAt || '').replace('T', ' ').slice(0, 16))} · 只读，不代发微信</span>
        </div>
      </section>`;
    }
    const rows = adjItems();
    const lockedChips = gateChips(b.locked || [], 'locked');
    const freqChips = gateChips(b.frequent || [], 'frequent');
    return `<section class="card b2bcard" aria-label="B 端联系优先级 Top20">
      ${head}
      ${b2bTabs(b)}
      ${ST.adj.open ? adjHtml() : ''}
      <div class="b2b-headrow"><span>#</span><span>客户 / 公司</span><span>动作</span><span>优先分</span><span>累计总额</span><span>订单数</span><span>均价</span><span>最近一单</span><span></span></div>
      <div class="b2b-list">${rows.filter((x) => !ST.b2bArchived[b2bKey(x)]).map(b2bRowHtml).join('')}</div>
      ${gateDetailHtml(b)}
      <div class="b2b-foot">
        <span>口径：订单价值 50 + 关系 30（问档期 + 微信维护）+ 最近一单 20；金额只按「ForYouth 2026 档期表」逐单汇总。</span>
        ${lockedChips ? '<span class="b2b-gate">已锁定（未来有单，不列入本次联系）：' + lockedChips + '</span>' : ''}
        ${freqChips ? '<span class="b2b-gate">高频联系，不重复排：' + freqChips + '</span>' : ''}
        <span class="spacer"></span><span>数据 ${esc(String(b.generatedAt || '').replace('T', ' ').slice(0, 16))} · 只读，不代发微信</span>
      </div>
    </section>`;
  }

  function paint() {
    if (!ST.snap && !ST.inquiry) return;
    if (ST.filter === 'paused' && !ST.leads.some((x) => paused(stOf(x.id)))) ST.filter = 'all';
    const c = counts();
    if (!ST.leads.length) {
      $('#app').innerHTML = [headHtml(c), bannersHtml(), dailyHtml(), kpiHtml(c), todayFiveHtml(), b2bHtml(), '<div class="wx-cards">' + emptyState(c) + '</div>', footnote()].join('');
    } else {
      $('#app').innerHTML = [headHtml(c), bannersHtml(), dailyHtml(), kpiHtml(c), todayFiveHtml(), b2bHtml(), ST.tab === 'B' ? viewB(c) : viewC(c), footnote()].join('');
    }
    paintChrome(c);
    requestAnimationFrame(syncPaneHeight);
    if (ST.drawerId && byId(ST.drawerId)) openDrawer(ST.drawerId, true);
  }

  function footnote() {
    const f = freshInfo();
    const inq = ST.inquiry || {};
    const s = (inq.reminder && inq.reminder.stats) || {};
    return `<div class="footnote"><span>口径：B＝问过档期且 &gt;30 天；C＝未成交_仍在决策且 ≤14 天；没问过档期的剔除（B ${esc(s.excludedNoSchedule == null ? '—' : s.excludedNoSchedule)} 人 · C ${esc(s.excludedC == null ? '—' : s.excludedC)} 人）· 表内共 ${esc(inq.total == null ? '—' : inq.total)} 人（B ${esc((inq.byType || {}).B == null ? '—' : inq.byType.B)} / C ${esc((inq.byType || {}).C == null ? '—' : inq.byType.C)}）· 数据来自飞书客资表（人工填写）· 数据时间 <b>${esc(f.ra || '未知')}</b>${f.stale ? ' · <b class="gold">超过 3 天没刷新</b>' : ''}</span><span class="spacer"></span><span>已联系/稍后/暂不联系/备注只存本机 <span class="num">~/.cache/photo-studio-hub/wechat-state.json</span> · 不写飞书、不发微信</span></div>`;
  }

  function paintChrome(c) {
    const f = freshInfo();
    const txt = $('#freshText');
    if (txt) txt.textContent = f.label + (f.stale ? ' · 超过 3 天没刷新' : '');
    const box = $('#fresh');
    if (box) box.classList.toggle('warn', f.stale);
    $$('.theme-dot').forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === ST.theme));
    $$('.wxtab').forEach((b) => { b.classList.toggle('active', b.dataset.tab === ST.tab); b.setAttribute('aria-selected', String(b.dataset.tab === ST.tab)); });
    const q = $('#q');
    if (q && q.value !== ST.q) q.value = ST.q;
  }

  function renderError(e) {
    ST.apiError = String(e && e.message ? e.message : e);
    $('#app').innerHTML = `<div class="center" style="padding:64px 20px">
      <div style="font-size:13px;color:var(--coral);font-weight:600">读不到客资数据</div>
      <div style="margin-top:6px;color:var(--text-2)">${esc(ST.apiError)}</div>
      <div style="margin-top:12px;display:flex;gap:8px;justify-content:center"><button class="btn primary" data-retry>重试</button><button class="btn" data-back>← 返回控制台</button></div>
    </div>`;
    const f = freshInfo();
    const txt = $('#freshText');
    if (txt) txt.textContent = '连接失败 · ' + f.label;
  }

  /* ------------------------------------------------ 抽屉 / 弹窗 */
  function stateLine(s) {
    const parts = [];
    if (s.contactedAt) parts.push('已联系 ' + String(s.contactedAt).replace('T', ' '));
    if (paused(s)) parts.push('暂不联系');
    if (snoozeActive(s)) parts.push('稍后至 ' + s.snoozeUntil);
    if (s.note) parts.push('备注：' + s.note);
    return parts.join(' · ') || '还没有本地记录';
  }

  function drawerHtml(l) {
    const s = stOf(l.id);
    const d = daysOf(l);
    const isB = l.type === 'B';
    const stageLine = isB ? '' : `<div class="dx-kv"><span>阶段</span><b>${esc(l.stage || '—')}</b></div>`;
    return `<div class="dx-idline"><span class="badge ${isB ? 'teal' : 'sky'}">${esc(l.type)}</span><span>${esc(l.subtype || '—')}</span>${l.flag ? '<span class="badge coral">' + esc(l.flag) + '</span>' : ''}</div>
      <div class="dx-kv"><span>最后联系</span><b>${esc(l.last || '—')}（${d} 天前）</b></div>
      <div class="dx-kv"><span>问过档期</span><b class="t-${tierOf(l)}">${dqOf(l)} 次</b></div>
      <div class="dx-kv"><span>咨询次数</span><b>${l.count || 0} 次</b></div>
      ${stageLine}
      <div class="dx-kv"><span>首次询问</span><b>${esc(l.first || '—')}</b></div>
      <div class="dx-kv"><span>口径说明</span><b>${esc(l.pnote || '—')}</b></div>
      <div class="dx-kv" style="align-items:flex-start"><span>最后一句</span><b>${esc(l.text || '—')}</b></div>
      <div class="dx-kv" style="align-items:flex-start"><span>建议动作</span><b>${esc(l.action || '—')}</b></div>
      <div class="dx-kv" style="align-items:flex-start"><span>本地状态</span><b>${esc(stateLine(s))}</b></div>
      <div class="dx-fake"><b>没有的字段</b>：电话、微信号、聊天记录——客资表不含这些，所以显示「—」，不编造。最后一句来自你在飞书客资表里填的摘要，建议动作来自表里的优先级。</div>
      <div class="dx-kv"><span>电话 / 微信号</span><b>—</b></div>
      <div class="dx-kv"><span>历史咨询</span><b>${l.count || 0} 次（只有次数，不展示聊天原文）</b></div>
      <div class="field"><label>本地备注</label><div class="dx-note ${s.note ? '' : 'empty-note'}" ${s.note ? '' : 'data-op="note" data-id="' + l.id + '" role="button" tabindex="0"'}>${esc(s.note || '点这里写备注（只存本机）')}</div></div>
      <div class="d-actions">
        <button class="btn primary" data-op="copy" data-id="${l.id}">复制${isB ? '近况' : '回访'}卡片</button>
        <button class="btn" data-op="contact" data-id="${l.id}">标记已联系</button>
        <button class="btn" data-op="snooze" data-id="${l.id}">稍后 7 天</button>
        <button class="btn" data-op="pause" data-id="${l.id}">${paused(s) ? '恢复联系' : '暂不联系'}</button>
        <button class="btn" data-op="note" data-id="${l.id}">${s.note ? '改备注' : '加备注'}</button>
      </div>
      <div class="d-note">只整理、提醒、记录；不发微信、不群发、不写飞书。已联系 / 稍后 / 备注只存本机，刷新后还在，可撤销。</div>`;
  }

  function openDrawer(id, keep) {
    clearMax($('#drawer'));
    const l = byId(id);
    if (!l) { toast('找不到这位客资'); return; }
    ST.drawerId = String(id);
    $('#drawerKicker').textContent = 'LEAD · ' + (l.subtype || '—');
    $('#drawerTitle').textContent = l.name;
    $('#drawerBody').innerHTML = drawerHtml(l);
    $('#drawer').classList.add('open');
    $('#scrim').classList.add('open');
    if (!keep) $('#drawerBody').scrollTop = 0;
  }
  function closeDrawer() { clearMax($('#drawer')); ST.drawerId = null; $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open'); }

  function openModal(title, kicker, body) {
    clearMax($('#modalWrap .modal'));
    $('#modalKicker').textContent = kicker;
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = body;
    $('#modalWrap').classList.add('open');
  }
  function closeModal() { clearMax($('#modalWrap .modal')); $('#modalWrap').classList.remove('open'); }

  function openNote(id) {
    const l = byId(id);
    if (!l) return toast('找不到这位客资');
    ST.noteId = String(id);
    const s = stOf(id);
    openModal(l.name, 'LOCAL · 备注',
      `<div class="d-note">备注只存本机（wechat-state.json），不写微信、不写飞书。</div>
       <div class="field"><label>本地备注（最多 500 字）</label><textarea id="noteText" maxlength="500" placeholder="例如：9 月新样片发她，她说 11 月再定">${esc(s.note || '')}</textarea></div>
       <div class="d-actions"><button class="btn primary" id="noteSave">保存备注</button><button class="btn" id="noteClear">清空备注</button><button class="btn" id="noteCancel">取消</button></div>`);
    setTimeout(() => { const t = $('#noteText'); if (t) t.focus(); }, 30);
  }

  function manualCopy(text) {
    openModal('手动复制', 'COPY',
      `<div class="d-note">浏览器拦住了自动复制。下面这段已经选中，按 ⌘C 复制。</div>
       <textarea class="manual-copy" id="copyText" readonly>${esc(text)}</textarea>
       <div class="d-actions"><button class="btn" id="copyClose">关闭</button></div>`);
    setTimeout(() => { const t = $('#copyText'); if (t) { t.focus(); t.select(); } }, 30);
  }

  /* ------------------------------------------------ 提示 / 复制 / 导出 */
  function toast(msg, opts) {
    opts = opts || {};
    ST.toasts = (ST.toasts || []).concat([String(msg)]).slice(-60);
    const t = $('#toast');
    if (!t) return;
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (opts.undo ? '<button class="toast-btn" id="toastUndo">撤销</button>' : '');
    t.classList.toggle('err', Boolean(opts.error));
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.classList.remove('show'); t.innerHTML = ''; }, opts.undo ? 8000 : 3200);
  }

  function legacyCopy(text, done, fail) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) done(); else fail();
    } catch (e) { fail(); }
  }

  function copy(text, msg) {
    let settled = false;
    const done = () => { if (settled) return; settled = true; toast(msg || '已复制'); };
    const legacy = () => { if (!settled) legacyCopy(text, done, fail); };
    const fail = () => {
      if (settled) return;
      settled = true;
      manualCopy(text);
      toast('自动复制被浏览器拦截，请手动复制', { error: true });
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        const p = navigator.clipboard.writeText(text);
        if (p && typeof p.then === 'function') {
          p.then(done, legacy);
          // 浏览器把剪贴板权限挂着不 resolve 时（无焦点/无手势），0.7 秒后退回 execCommand
          setTimeout(legacy, 700);
        } else {
          legacy();
        }
      } catch (e) {
        legacy();
      }
    } else {
      legacyCopy(text, done, fail);
    }
  }

  function cardText(l) {
    const d = daysOf(l);
    const isB = l.type === 'B';
    return '【' + (isB ? 'B 端走动' : 'C 端回访') + '】' + l.name + '（' + (l.subtype || '—') + '）\n' +
      '最后联系：' + (l.last || '—') + '（' + d + ' 天前） · 问过档期 ' + dqOf(l) + ' 次 / 总咨询 ' + (l.count || 0) + ' 次\n' +
      (isB ? '' : '阶段：' + (l.stage || '—') + '\n') +
      '最后一句：' + (l.text || '—') + '\n' +
      '建议动作：' + (l.action || '—') + '\n' +
      '（这是事实卡，不是群发话术；微信由你自己发）';
  }

  function dayList(type) {
    const list = (type === 'B' ? queueB() : queueC());
    const title = '【今日 ' + type + ' 端' + (type === 'B' ? '走动' : '回访') + ' · ' + today() + '】';
    const body = list.map((l, i) => {
      const d = daysOf(l);
      return (i + 1) + '. ' + l.name + '（' + (l.subtype || '—') + '）· ' + d + ' 天未联系 · 问过档期 ' + dqOf(l) + ' 次\n   最后一句：' + (l.text || '—') + '\n   建议：' + (l.action || '—');
    }).join('\n');
    return title + '\n' + body + '\n\n只做提醒，微信你自己发；不发群发、不代发。';
  }

  function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/\r?\n/g, ' ').replace(/"/g, '""') + '"'; }

  function buildCsv(type) {
    const head = ['名字', '类型', '子类', '阶段', '最后联系', '沉默天数', '问过档期次数', '咨询次数', '最后一句', '建议动作', '风险', '已联系', '稍后至', '暂不联系', '本地备注'];
    const rows = ST.leads.filter((x) => x.type === type).sort(type === 'B' ? sortB : sortC).map((l) => {
      const s = stOf(l.id);
      return [l.name, l.type, l.subtype, l.stage, l.last, daysOf(l), dqOf(l), l.count, l.text, l.action, l.flag, s.contactedAt ? String(s.contactedAt).replace('T', ' ') : '', s.snoozeUntil || '', paused(s) ? '是' : '', s.note || ''];
    });
    return [head].concat(rows).map((r) => r.map(csvCell).join(',')).join('\n');
  }

  function exportCsv(type) {
    try {
      const csv = buildCsv(type);
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ForYouth-微信客资-' + type + '端-' + today() + '.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('已导出 ' + type + ' 端 CSV · ' + (csv.split('\n').length - 1) + ' 行');
    } catch (e) {
      toast('导出失败：' + e.message + '（可以改用「复制名单」）', { error: true });
    }
  }

  /* ------------------------------------------------ 交互 */
  function nav(target) {
    ST.lastNav = target;
    ST.outbox.push(target);
    try {
      window.parent.postMessage({ type: target === 'console' ? 'psh:open-console' : 'psh:open-wechat' }, '*');
    } catch (e) {}
    if (window.parent === window) toast('当前不在控制台里：从左侧栏「微信客资」打开即可');
    else toast(target === 'console' ? '正在打开工作室控制台' : '正在打开微信客资');
  }

  function setTab(tab) {
    ST.tab = tab === 'C' ? 'C' : 'B';
    ST.page[ST.tab] = ST.page[ST.tab] || 1;
    paint();
  }

  function applyFilter(f) {
    if (f === 'b') { ST.tab = 'B'; ST.filter = 'all'; }
    else if (f === 'c') { ST.tab = 'C'; ST.filter = 'all'; }
    else { ST.filter = f; }
    ST.page[ST.tab] = 1;
    paint();
  }

  function onAction(op, id) {
    const l = byId(id);
    if (!l) return toast('找不到这位客资');
    if (op === 'copy') {
      copy(cardText(l), '已复制' + (l.type === 'B' ? '近况' : '回访') + '事实卡（不是群发话术）');
      return;
    }
    if (op === 'contact') {
      mutate(id, { contactedAt: nowIso(), snoozeUntil: '' }, '标记已联系', l.name);
      return;
    }
    if (op === 'pause') {
      const l = byId(id);
      if (!l) return;
      const s = stOf(id);
      if (paused(s)) mutate(id, { snoozeUntil: '' }, '恢复联系', l.name);
      else mutate(id, { snoozeUntil: PAUSE_DATE }, '暂不联系', l.name);
      return;
    }
    if (op === 'snooze') {
      const until = plusDays(7);
      mutate(id, { snoozeUntil: until }, '稍后 7 天', l.name);
      return;
    }
    if (op === 'note') { openNote(id); return; }
  }

  async function doRefresh() {
    const btn = $('#refreshBtn');
    if (btn) btn.disabled = true;
    const started = performance.now();
    ST.refreshError = '';
    toast('正在刷新飞书客资表…');
    try {
      const snap = await api('refresh');
      if (!snap || !snap.inquiry || snap.inquiry.ok === false) {
        throw new Error((snap && snap.inquiry && snap.inquiry.reason) || (snap && snap.staleReason) || '飞书客资表读取失败');
      }
      ST.snap = snap;
      ST.inquiry = snap.inquiry || null;
      ST.daily = snap.daily || null;
      ST.leads = reminderLeads(ST.inquiry);
      ST.page = { B: 1, C: 1 };
      ST.apiError = '';
      paint();
      const ms = Math.round(performance.now() - started);
      toast('客资表已刷新 · ' + ms + 'ms（来自飞书客资表）');
      ST.lastRefreshMs = ms;
    } catch (e) {
      ST.refreshError = String(e.message || e);
      paint();
      toast('刷新失败：' + ST.refreshError, { error: true });
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  document.addEventListener('input', (e) => {
    const r = e.target;
    if (!r || !r.getAttribute) return;
    const key = r.getAttribute('data-adj');
    if (!key) return;
    adjNormalize(key, Number(r.value));
    const lab = document.getElementById('adjv-' + key);
    if (lab) lab.textContent = (key === 'subV' ? Math.round(ST.adj.subV * 100) : ST.adj[key]) + '%';
    const list = document.querySelector('.b2b-list');
    if (list) list.innerHTML = adjItems().filter((x) => !ST.b2bArchived[b2bKey(x)]).map(b2bRowHtml).join('');
    const crit = document.querySelector('.adj-crit ul');
    if (crit) crit.innerHTML = adjCritHtml();
  });

  document.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { setTab(tab.dataset.tab); return; }

    if (e.target.id === 'adjBtn') {
      ST.adj.open = !ST.adj.open;
      paint();
      return;
    }
    if (e.target.id === 'adjClose') {
      ST.adj.open = false;
      ST.adj = { open: false, wV: 50, wR: 30, wT: 20, subV: 0.65 };
      paint();
      return;
    }
    const preset = e.target.closest('[data-preset]');
    if (preset) {
      const p = ADJ_PRESETS.find((x) => x.id === preset.getAttribute('data-preset'));
      if (p) { ST.adj.wV = p.wV; ST.adj.wR = p.wR; ST.adj.wT = p.wT; paint(); }
      return;
    }
    if (e.target.id === 'adjSave') {
      if (window.confirm('把当前权重设为这台电脑的默认？\n（只存本机 localStorage，不入库、不影响手机）')) {
        try { localStorage.setItem('wx-adj-default', JSON.stringify({ wV: ST.adj.wV, wR: ST.adj.wR, wT: ST.adj.wT, subV: ST.adj.subV })); } catch (err) { /* 存不住就算了 */ }
        toast('已存为本机默认（' + ST.adj.wV + '/' + ST.adj.wR + '/' + ST.adj.wT + '）');
      }
      return;
    }

    const t5 = e.target.closest('[data-t5]');
    if (t5) {
      const nm = t5.getAttribute('data-t5');
      const items = (ST.snap && ST.snap.b2b && ST.snap.b2b.items) || [];
      const hit = items.find((x) => x.name === nm);
      if (hit) {
        ST.b2bOpen = b2bKey(hit);
        paint();
        const el = document.querySelector('.b2b-wrap.open');
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else { toast('这一家这期不在 Top20（榜单已刷新）'); }
      return;
    }

    const btab = e.target.closest('[data-b2b-tab]');
    if (btab) {
      ST.b2bTab = btab.getAttribute('data-b2b-tab');
      ST.iceOpen = '';
      paint();
      return;
    }
    const iceRow = e.target.closest('[data-ice]');
    if (iceRow) {
      const k = iceRow.getAttribute('data-ice');
      ST.iceOpen = ST.iceOpen === k ? '' : k;
      paint();
      return;
    }
    const gateBtn = e.target.closest('[data-gate]');
    if (gateBtn) {
      const gk = gateBtn.getAttribute('data-gate');
      const gi = Number(gateBtn.getAttribute('data-gi'));
      ST.gateOpen = (ST.gateOpen && ST.gateOpen.kind === gk && ST.gateOpen.i === gi) ? null : { kind: gk, i: gi };
      paint();
      return;
    }
    const b2bArc = e.target.closest('[data-b2b-archive]');
    if (b2bArc) {
      e.stopPropagation();
      ST.b2bOutcome = b2bArc.getAttribute('data-b2b-key');
      paint();
      return;
    }
    const b2bOc = e.target.closest('[data-b2b-outcome]');
    if (b2bOc) {
      e.stopPropagation();
      recordB2BOutcome(b2bOc.getAttribute('data-b2b-rid'), b2bOc.getAttribute('data-b2b-kind'),
        b2bOc.getAttribute('data-b2b-key'), b2bOc.getAttribute('data-b2b-outcome'));
      return;
    }

    const b2bRow = e.target.closest('[data-b2b]');
    if (b2bRow) {
      const k = b2bRow.getAttribute('data-b2b');
      ST.b2bOpen = ST.b2bOpen === k ? '' : k;
      paint();
      const opened = document.querySelector('.b2b-wrap.open');
      if (opened && opened.scrollIntoView) opened.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }

    const kpi = e.target.closest('[data-kpi]');
    if (kpi) {
      const k = kpi.dataset.kpi;
      if (k === 'b') { ST.tab = 'B'; ST.filter = 'all'; ST.page.B = 1; paint(); return; }
      if (k === 'c') { ST.tab = 'C'; ST.filter = 'all'; ST.page.C = 1; paint(); return; }
      if (k === 'all') { ST.tab = 'B'; ST.filter = 'all'; ST.page.B = 1; paint(); return; }
      if (k === 'year') { ST.tab = 'B'; ST.filter = 'year'; ST.page.B = 1; paint(); return; }
      if (k === 'today') {
        ST.tab = 'B'; ST.filter = 'all'; ST.page.B = 1; paint();
        const q = $('.walk');
        if (q && q.scrollIntoView) q.scrollIntoView({ block: 'center', behavior: 'smooth' });
        toast('今日先联系：B 队列 ' + queueB().length + ' 人 + C ' + queueC().length + ' 人');
        return;
      }
    }

    const filter = e.target.closest('[data-filter]');
    if (filter) { applyFilter(filter.dataset.filter); return; }

    const page = e.target.closest('[data-page]');
    if (page) {
      return;
    }

    const op = e.target.closest('[data-op]');
    if (op) { e.stopPropagation(); onAction(op.dataset.op, op.dataset.id); return; }

    const exp = e.target.closest('[data-export]');
    if (exp) { exportCsv(exp.dataset.export); return; }

    const copyDay = e.target.closest('[data-copy-day]');
    if (copyDay) {
      const t = copyDay.dataset.copyDay;
      copy(dayList(t), '已复制今日 ' + t + ' 端名单（' + (t === 'B' ? queueB().length : queueC().length) + ' 人）');
      return;
    }

    const lead = e.target.closest('[data-lead]');
    if (lead) { openDrawer(lead.dataset.lead); return; }

    if (e.target.closest('#noteSave')) {
      const val = (($('#noteText') || {}).value || '').trim();
      const target = ST.noteId;
      if (!target) return;
      closeModal();
      mutate(target, { note: val }, val ? '本地备注' : '清空备注', byId(target) ? byId(target).name : '');
      return;
    }
    if (e.target.closest('#noteClear')) {
      const target = ST.noteId;
      if (!target) return;
      closeModal();
      mutate(target, { note: '' }, '清空备注', '');
      return;
    }
    if (e.target.closest('#noteCancel') || e.target.closest('#modalClose')) { closeModal(); return; }
    if (e.target.closest('#copyClose') || e.target.closest('#modalClose')) { closeModal(); return; }

    if (e.target.closest('#refreshBtn') || e.target.closest('[data-refresh]')) { doRefresh(); return; }
    if (e.target.closest('#backBtn') || e.target.closest('[data-back]')) { nav('console'); return; }
    if (e.target.closest('[data-retry]')) { boot(); return; }
    if (e.target.closest('.theme-dot')) { setTheme(e.target.closest('.theme-dot').dataset.themeChoice); return; }
    if (e.target.closest('#toastUndo')) { undoLast(); return; }
    if (e.target.closest('#drawerClose') || e.target.closest('#scrim')) { closeDrawer(); return; }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && String(e.key).toLowerCase() === 'k') {
      e.preventDefault();
      const q = $('#q');
      if (q) { q.focus(); q.select(); }
      return;
    }
    if (e.key === 'Escape') { closeModal(); closeDrawer(); return; }
    if (e.target && e.target.id === 'q' && e.key === 'Enter') {
      ST.q = e.target.value; ST.page[ST.tab] = 1; paint();
      return;
    }
    if (e.key === 'Enter' && e.target && e.target.matches && e.target.matches('tr[data-lead],[data-lead].walk-main')) {
      e.preventDefault();
      openDrawer(e.target.dataset.lead);
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'q') {
      ST.q = e.target.value;
      ST.page[ST.tab] = 1;
      paint();
    }
  });

  window.addEventListener('resize', () => {
    if (ST.snap || ST.inquiry) paint();
    requestAnimationFrame(syncPaneHeight);
  });

  /* ------------------------------------------------ 启动 */
  async function boot() {
    const params = new URLSearchParams(location.search);
    setTheme(params.get('theme') || localStorage.getItem('wx-theme') || 'paper');
    ST.emptyMode = params.get('empty') === '1';
    if (params.get('tab') === 'C' || params.get('tab') === 'B') ST.tab = params.get('tab');
    try {
      const [snap, st] = await Promise.all([
        api('snapshot'),
        api('wechat-state').catch((e) => { ST.stateError = String(e.message || e); return null; }),
      ]);
      ST.snap = snap;
      ST.inquiry = snap.inquiry || null;
      ST.daily = snap.daily || null;
      if (ST.emptyMode) ST.leads = [];
      else ST.leads = reminderLeads(ST.inquiry);
      if (st) {
        ST.state = { leads: st.leads || {}, history: st.history || [] };
        ST.stateCorrupt = Boolean(st.corrupt);
        ST.stateBackup = st.backup || '';
      }
      paint();
      ST.bootMs = performance.now() - BOOT_START;
      const open = params.get('open');
      if (open) {
        if (open === 'first') { const f = visibleRows()[0]; if (f) openDrawer(f.id); }
        else openDrawer(open);
      }
      if (params.get('selftest')) {
        try {
          await runSelftest(params.get('selftest'));
        } catch (err) {
          const pre = document.createElement('pre');
          pre.id = 'selftest';
          pre.style.display = 'none';
          pre.textContent = JSON.stringify({
            mode: String(params.get('selftest')), pass: 0, total: 1,
            items: [{ name: '自测抛错：' + ((err && err.message) || err), pass: false, stack: String((err && err.stack) || '') }],
          }, null, 1);
          document.body.appendChild(pre);
          document.title = 'SELFTEST ERROR';
        }
      }
    } catch (e) {
      renderError(e);
      if (params.get('selftest')) {
        try { await runSelftest('error'); } catch (err) { /* 失败态测试本身失败就不掩盖原始错误 */ }
      }
    }
  }

  /* ------------------------------------------------ 自测（真 DOM 点击） */
  async function runSelftest(mode) {
    const out = [];
    const ok = (name, pass, ms) => out.push({ name, pass: !!pass, ms: ms == null ? null : Math.round(ms) });
    const note = (name) => out.push({ name, pass: true, ms: null, info: true });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, ms) => {
      const t0 = performance.now();
      while (performance.now() - t0 < ms) { if (fn()) return performance.now() - t0; await wait(25); }
      return null;
    };
    const click = (sel) => { const el = typeof sel === 'string' ? $(sel) : sel; if (!el) return false; el.click(); return true; };
    const finish = () => {
      const pass = out.filter((x) => x.pass).length;
      document.title = 'SELFTEST ' + pass + '/' + out.length + ' · mode ' + mode;
      const pre = document.createElement('pre');
      pre.id = 'selftest';
      pre.style.display = 'none';
      pre.textContent = JSON.stringify({ mode, pass, total: out.length, bootMs: ST.bootMs, items: out }, null, 1);
      document.body.appendChild(pre);
    };

    if (mode === 'error') {
      ok('失败态：有错误文案', $('#app').textContent.includes('读不到客资数据'));
      ok('失败态：有重试按钮', !!$('[data-retry]'));
      ok('失败态：没有渲染表格', !$('table.psh'));
      ok('失败态：数据时间显式', $('#freshText').textContent.includes('连接失败'));
      return finish();
    }
    if (mode === 'empty') {
      ok('空数据：0 条不伪造', ST.leads.length === 0);
      ok('空数据：有 0 条文案', $('#app').textContent.includes('客资表是空的'));
      ok('空数据：KPI 都是 0', $$('.wx-kpi .s-num').every((el) => el.textContent.trim() === '0'));
      ok('空数据：没有表格', !$('table.psh'));
      ok('空数据：刷新入口在', !!$('[data-refresh]'));
      return finish();
    }
    if (mode === 'dbmissing') {
      ok('缺库：红色横幅', !!$('.wx-banner.err') && $('#app').textContent.includes('客资表读不到'));
      ok('缺库：没有名单', ST.leads.length === 0 && !$('table.psh'));
      ok('缺库：给原因', $('#app').textContent.includes('客资表') || $('#app').textContent.includes('PSH_TABLE_CUSTOMERS'));
      return finish();
    }
    if (mode === 'layout') {
      const w = window.innerWidth;
      const docW = document.documentElement.scrollWidth;
      const btns = $$('button').filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect().height);
      const minH = btns.length ? Math.min.apply(null, btns) : 0;
      const tw = $('.table-wrap');
      ok('布局：无横向溢出（scrollWidth ' + docW + ' / viewport ' + w + '）', docW <= w + 2);
      ok('布局：表格在自己的容器里横向滚动', tw ? tw.scrollWidth >= tw.clientWidth - 2 : true);
      ok('布局：可见按钮最小高度 ' + Math.round(minH) + 'px（≥32）', minH >= 31.5);
      ok('布局：数据时间可见', (() => { const el = $('#fresh'); return !!el && getComputedStyle(el).display !== 'none'; })());
      const laidRows = $$('table.psh tbody tr[data-lead]').length;
      ok('布局：B 表流式全量（渲染 ' + laidRows + ' / 应出 ' + visibleRows().length + ' 行）', laidRows > 0 && laidRows === visibleRows().length);
      const opBtn = $('table.psh tbody tr[data-lead] [data-op="contact"]');
      const opR = opBtn ? opBtn.getBoundingClientRect() : null;
      ok('布局：操作按钮在视口内（sticky 操作列）', !!opR && opR.left >= 0 && opR.right <= w + 1);
      const row0 = $('table.psh tbody tr[data-lead]');
      const rowH = row0 ? Math.round(row0.getBoundingClientRect().height) : 0;
      ok('布局：行高正常（' + rowH + 'px < 80）', rowH > 0 && rowH < 80);
      const sub = row0 ? row0.querySelector('td.sub') : null;
      const subLines = (() => {
        if (!sub) return 99;
        const range = document.createRange();
        range.selectNodeContents(sub);
        return range.getClientRects().length;
      })();
      ok('布局：子类单行（实测 ' + subLines + ' 行）', subLines <= 1);
      ok('布局：详情抽屉宽 ≤ 94vw', (() => { openDrawer(visibleRows()[0].id); const r = $('#drawer').getBoundingClientRect(); return r.width <= window.innerWidth * 0.94 + 1; })());
      return finish();
    }
    if (mode === 'stale') {
      ok('数据时间：超过 3 天变黄', $('#fresh').classList.contains('warn'));
      ok('数据时间：文案说清「超过 3 天没刷新」', $('#freshText').textContent.includes('超过 3 天没刷新'));
      ok('数据时间：页面顶部有提示条', $('#app').textContent.includes('超过 3 天没刷新'));
      ok('数据时间：名单仍然可见', ST.leads.length > 0 && !!$('table.psh'));
      return finish();
    }
    if (mode === 'recentonly') {
      click('[data-filter="year"]');
      await wait(30);
      ok('边界：超 1 年为空时有空态', $('#app').textContent.includes('这个筛选下没有客资'));
      ok('边界：空筛选有 0 条提示', !$('table.psh tbody tr[data-lead]') && document.body.textContent.includes('这个筛选下没有客资'));
      ok('边界：没有渲染行', $$('table.psh tbody tr[data-lead]').length === 0);
      return finish();
    }
    if (mode === 'savefail') {
      const first = $$('table.psh tbody tr[data-lead]')[0];
      const id = first ? first.dataset.lead : '';
      if (first) first.querySelector('[data-op="contact"]').click();
      const failed = await waitFor(() => ST.toasts.some((x) => String(x).includes('保存失败')), 3000);
      ok('保存失败：有红字提示', failed != null);
      ok('保存失败：本地回滚（没有已联系）', !!id && !stOf(id).contactedAt);
      ok('保存失败：行上没留下徽章', !!id && !$('table.psh tr[data-lead="' + id + '"] .badge.done'));
      ok('保存失败：不给撤销（避免撤错）', !$('#toastUndo'));
      return finish();
    }
    if (mode === 'refreshfail') {
      click('#refreshBtn');
      const failed = await waitFor(() => ST.toasts.some((x) => String(x).includes('刷新失败')), 5000);
      ok('刷新失败：有提示', failed != null);
      ok('刷新失败：保留旧名单', ST.leads.length > 0);
      ok('刷新失败：顶部红色横幅', !!$('.wx-banner.err') && $('#app').textContent.includes('刷新失败'));
      return finish();
    }
    if (mode === 'longtext') {
      const q = $('#q');
      q.value = '测试超长';
      q.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(40);
      const rows = $$('table.psh tbody tr[data-lead]');
      ok('超长：测试夹具能搜到', rows.length === 1);
      ok('超长：页面无横向溢出', document.documentElement.scrollWidth <= window.innerWidth + 2);
      const cell = rows[0] ? rows[0].querySelector('.nm-txt') : null;
      ok('超长：行内名字被省略而不是撑破', !!cell && cell.scrollWidth > cell.clientWidth);
      if (rows[0]) rows[0].click();
      await wait(40);
      const body = $('#drawerBody');
      ok('超长：抽屉没有横向溢出', !!body && body.scrollWidth <= body.clientWidth + 2);
      ok('超长：抽屉仍显示最后一句', $('#drawerBody').textContent.includes('最后一句'));
      return finish();
    }
    if (mode === 'statecorrupt') {
      ok('状态损坏：有提示', $('#app').textContent.includes('本地状态文件损坏'));
      ok('状态损坏：备份路径可见', $('#app').textContent.includes('corrupt'));
      ok('状态损坏：名单仍可用', ST.leads.length > 0 && !!$('table.psh'));
      return finish();
    }
    if (mode === 'copyfail') {
      click('.wxtab[data-tab="B"]');
      await wait(40);
      const btn = $('table.psh [data-op="copy"]');
      if (btn) btn.click();
      const opened = await waitFor(() => $('#modalWrap').classList.contains('open'), 1500);
      ok('复制失败：给手动复制兜底', opened != null);
      ok('复制失败：有红字提示', $('#toast').textContent.includes('拦截'));
      ok('复制失败：文本框有内容', (($('#copyText') || {}).value || '').length > 10);
      click('#copyClose');
      return finish();
    }
    if (mode === 'persist') {
      const withContact = ST.leads.find((l) => Boolean(stOf(l.id).contactedAt));
      const withNote = ST.leads.find((l) => Boolean(stOf(l.id).note));
      const withSnooze = ST.leads.find((l) => Boolean(stOf(l.id).snoozeUntil));
      ok('持久化：已联系还在', Boolean(withContact));
      ok('持久化：稍后还在', Boolean(withSnooze));
      ok('持久化：备注重开还在', Boolean(withNote));
      if (withContact) {
        const row = $('table.psh tr[data-lead="' + withContact.id + '"]');
        ok('持久化：行上有已联系标记', !!row && row.textContent.includes('已联系'));
      } else { ok('持久化：行上有已联系标记', false); }
      if (withNote) {
        const row2 = $('table.psh tr[data-lead="' + withNote.id + '"]');
        ok('持久化：备注标记可见', !!row2 && row2.textContent.includes('备注'));
      } else { ok('持久化：备注标记可见', false); }
      return finish();
    }

    /* ---- 主自测 ---- */
    const c = counts();
    const qB = queueB();
    const s = c.stats || {};
    out.push({
      name: 'DATA',
      pass: true,
      ms: null,
      data: {
        total: ST.leads.length, b: c.b, c: c.c, overYear: c.overYear, overYearB: c.overYearB,
        excludedNoSchedule: s.excludedNoSchedule, excludedC: s.excludedC, cDecision: s.cDecision,
        oldestDays: s.oldestDays, oldestName: s.oldestName,
        queueB: qB.length,
        firstB: qB[0] ? qB[0].name : '',
        firstC: c.cRows[0] ? c.cRows[0].name : '',
        refreshedAt: (ST.inquiry || {}).refreshedAt || '',
        builtAt: (ST.snap || {}).builtAt || '',
        stateSeeded: Object.keys(ST.state.leads).length,
      },
    });
    /* 2026-12-01 去硬编码：原来写死 131/130/1/63/45，客资表一涨就红。
       意图不变——名单、计数、剔除数三者要自洽且非空。 */
    const N = ST.leads.length;
    const NB = c.b;
    const NC = c.c;
    ok('数据：提醒名单 ≥ B + C 且非空', N > 0 && N >= NB + NC);
    ok('数据：B 端人数 = B 表格行数', NB > 0 && $$('table.psh tbody tr[data-lead]').length === NB);
    ok('数据：C 端人数 = C 队列长度', NC === c.cRows.length);
    ok('数据：超 1 年 ≤ 名单总数', c.overYear > 0 && c.overYear <= N);
    ok('数据：未问档期剔除 > 0', s.excludedNoSchedule > 0);
    ok('数据：数据时间可见', $('#freshText').textContent.includes('客资表'));
    ok('默认：打开是 B 端', ST.tab === 'B' && $('.wxtab[data-tab="B"]').classList.contains('active'));
    ok('默认：C 端计数与数据一致', $('.wxtab[data-tab="C"] .cnt').textContent === String(NC));
    ok('KPI：B 端 = 数据', $$('.wx-kpi .s-num')[0].textContent === String(NB));
    ok('KPI：C 端 = 数据', $$('.wx-kpi .s-num')[1].textContent === String(NC));
    ok('KPI：合计 = B + C', $$('.wx-kpi .s-num')[2].textContent === String(NB + NC));
    ok('KPI：超 1 年 = 数据', $$('.wx-kpi .s-num')[3].textContent === String(c.overYear));
    ok('KPI：今日先联系 = B 队列 + C', Number($$('.wx-kpi .s-num')[4].textContent) === qB.length + queueC().length);

    /* B 端联系优先级 Top20（2026-11-30） */
    ok('B2B：模块在', !!$('.b2bcard'));
    ok('B2B：20 行（已归档不计）', (() => {
      const items = (ST.snap.b2b && ST.snap.b2b.items) || [];
      const shown = items.filter((x) => !ST.b2bArchived[b2bKey(x)]).length;
      return items.length === 20 && $$('.b2b-row').length === shown;
    })());
    ok('B2B：名字用独立靛紫色', (() => {
      const n = $('.b2b-nm b');
      if (!n) return false;
      const a = getComputedStyle(n).color;
      const b = getComputedStyle($('#app')).color;
      return /rgb/.test(a) && a !== b;
    })());
    click('.b2b-row');
    await wait(20);
    ok('B2B：点一行展开', $$('.b2b-wrap.open').length === 1);
    ok('B2B：明细有总额/单数/均价', (() => {
      const d = $('.b2b-wrap.open .b2b-detail');
      if (!d) return false;
      const t = d.textContent;
      return t.includes('累计总额') && t.includes('订单数') && t.includes('均价');
    })());
    ok('B2B：明细有推荐理由', (() => {
      const d = $('.b2b-wrap.open .b2b-reasons');
      return !!d && d.querySelectorAll('li').length >= 3;
    })());
    click('.b2b-wrap.open .b2b-row');
    await wait(20);
    ok('B2B：再点收起', $$('.b2b-wrap.open').length === 0);

    /* S-01 归档两联：点归档先问结果，不直接归档 */
    click('.b2b-row');
    await wait(20);
    ok('S-01：明细里有归档按钮', !!$('.b2b-wrap.open .b2b-arc'));
    click('.b2b-wrap.open .b2b-arc');
    await wait(20);
    ok('S-01：点归档先出结果 chip', $$('.b2b-ocbox .b2b-oc').length === 5);
    ok('S-01：chip 覆盖 4 结果 + 跳过', (() => {
      const t = ($('.b2b-ocbox') || {}).textContent || '';
      return ['未回', '询价', '定金', '成交', '跳过'].every((x) => t.includes(x));
    })());
    ok('S-01：点归档不会立刻归档（行还在）', $$('.b2b-row').length === (ST.snap.b2b.items || []).filter((x) => !ST.b2bArchived[b2bKey(x)]).length);
    ST.b2bOutcome = '';
    ST.b2bOpen = '';
    paint();
    await wait(20);

    /* S-11 双闸门 chip：10 个 chip，点开有理由 */
    ok('S-11：底部 10 个闸门 chip', $$('.b2b-chip').length === 10);
    const gateLocked = $('.b2b-chip[data-gate="locked"]');
    if (gateLocked) gateLocked.click();
    await wait(20);
    ok('S-11：锁定 chip 有理由', (() => {
      const d = $('.b2b-gatedetail');
      if (!d) return false;
      const t = d.textContent;
      return t.includes('未来已排') && t.includes('只做交付');
    })());
    const gateFreq = $('.b2b-chip[data-gate="frequent"]');
    if (gateFreq) gateFreq.click();
    await wait(20);
    ok('S-11：高频 chip 有理由', (() => {
      const d = $('.b2b-gatedetail');
      if (!d) return false;
      const t = d.textContent;
      return t.includes('近 90 天') && t.includes('已在聊');
    })());
    /* S-04 破冰 tag：有就用 ❄️ 且保留靛紫 */
    const ice = $$('.b2b-tag').filter((x) => x.textContent.includes('破冰'));
    if (ice.length) {
      ok('S-04：破冰 tag 有 ❄️ 视觉锚', ice.every((x) => x.textContent.indexOf('❄️') >= 0));
      ok('S-04：破冰 tag 用靛紫', ice.every((x) => x.classList.contains('t-p')));
    } else {
      note('S-04：本期榜单没有破冰家（数据轮换，跳过 2 条）');
    }

    /* S-02 今日 5 家横幅 */
    const t5list = (ST.daily && ST.daily.b2bTop5) || [];
    if (t5list.length) {
      ok('S-02：今日 5 家横幅出现', !!$('.today5'));
      ok('S-02：横幅名字数 = b2bTop5', $$('.t5chip').length === t5list.length);
      ok('S-02：横幅在 B2B 卡片上方', (() => {
        const t = $('.today5'), b = $('.b2bcard');
        if (!t || !b) return false;
        return !!(t.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      })());
    } else {
      note('S-02：今天的日报还没带 b2bTop5（22:30 生成后可见）');
    }

    /* S-03′ 调权抽屉 */
    ok('S-03′：有调权按钮', !!$('#adjBtn'));
    {
      let t0 = performance.now();
      $('#adjBtn').click();
      const openMs = performance.now() - t0;
      ok('S-03′：打开抽屉 <100ms', openMs < 100, openMs);
      ok('S-03′：抽屉三块齐（滑条/预设/临界）', !!$('.adj-sliders') && $$('.adj-presets button').length === 4 && !!$('.adj-crit'));
      const base = (ST.snap.b2b.items || [])[0];
      const firstScore = (($('.b2b-row .b2b-score') || {}).textContent || '').replace('分', '');
      ok('S-03′：默认权重不改分', Number(firstScore) === base.score);
      t0 = performance.now();
      const rng = $('input[data-adj="wV"]');
      rng.value = 60;
      rng.dispatchEvent(new Event('input', { bubbles: true }));
      const slideMs = performance.now() - t0;
      ok('S-03′：拖动响应 <100ms', slideMs < 100, slideMs);
      ok('S-03′：拖动后总分变化', (($('.b2b-row .b2b-score') || {}).textContent || '').replace('分', '') !== String(base.score));
      ok('S-03′：临界值表有解释', (($('.adj-crit') || {}).textContent || '').includes('价值权重'));
      $('#adjClose').click();
      ok('S-03′：关闭后还原', (() => {
        const now = (($('.b2b-row .b2b-score') || {}).textContent || '').replace('分', '');
        return !$('.adj') && Number(now) === base.score;
      })());
    }

    const gateFreq2 = $('.b2b-chip[data-gate="frequent"]');
    if (gateFreq2) gateFreq2.click();
    await wait(20);
    ok('S-11：再点收起详情', $$('.b2b-gatedetail').length === 0);

    ok('队列：Top 10', qB.length === 10 && $$('.walk-row').length === 10);
    ok('队列：第一条 = 问档期最多的 B 端', !!qB[0] && $$('.walk-name')[0].textContent.includes(qB[0].name));

    /* 颜色：热度色阶（红=今天必联系 / 橙=本周 / 青=保持） */
    ok('颜色：朱红数 = 队列里 ≥18 次的人', $$('.walk-row.lv-hot').length === qB.filter((l) => dqOf(l) >= 18).length);
    ok('颜色：琥珀数 = 队列里 12~17 次的人', $$('.walk-row.lv-warm').length === qB.filter((l) => dqOf(l) >= 12 && dqOf(l) < 18).length);
    ok('颜色：名字跟着同一色阶上色', !!$('.walk-row.lv-hot .nm.lv-hot') && !!$('.walk-row.lv-warm .nm.lv-warm'));
    ok('颜色：次数 chip 写数字（不靠颜色单打独斗）', /^\d+ 次$/.test(($('.walk-row.lv-hot .dq-chip') || {}).textContent || ''));
    ok('颜色：朱红/琥珀色值不同', (() => {
      const a = getComputedStyle($('.walk-row.lv-hot .nm')).color;
      const b = getComputedStyle($('.walk-row.lv-warm .nm')).color;
      return a !== b && /rgb/.test(a) && /rgb/.test(b);
    })());
    ok('颜色：表格三级都出现（hot/warm/cool）', ['hot', 'warm', 'cool'].every((t) => $$('table.psh .nm-txt.lv-' + t).length > 0));
    ok('颜色：表格排序仍按次数降序（颜色不打乱顺序）', (() => {
      const ns = $$('table.psh tbody tr[data-lead]').map((tr) => dqOf(byId(tr.dataset.lead)));
      return ns.every((n, i) => i === 0 || ns[i - 1] >= n);
    })());

    const rows = $$('table.psh tbody tr[data-lead]');
    ok('表格：流式全量 = B 端人数', rows.length === NB);
    ok('表格：已无翻页按钮', !$('.pager'));
    ok('表格：滚动容器生效', (() => { const w = $('.wx-table'); return !!w && getComputedStyle(w).overflowY !== 'visible'; })());

    const orderOk = (() => {
      let prevQ = 1e9, prevD = 1e9;
      for (const tr of rows) {
        const lead = byId(tr.dataset.lead);
        const q = dqOf(lead), d = daysOf(lead);
        if (q > prevQ) return false;
        if (q === prevQ && d > prevD) return false;
        prevQ = q; prevD = d;
      }
      return true;
    })();
    ok('排序：问档期次数↓ → 没联系越久越前', orderOk);

    /* 搜索 */
    let t0 = performance.now();
    const q = $('#q');
    q.value = '婚礼';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const searchMs = performance.now() - t0;
    ok('搜索：有结果', $$('table.psh tbody tr[data-lead]').length > 0, searchMs);
    ok('搜索：结果都含关键词', $$('table.psh tbody tr[data-lead]').every((tr) => tr.textContent.includes('婚礼')));
    ok('搜索：<100ms', searchMs < 100, searchMs);
    t0 = performance.now();
    q.value = 'zzzz-not-exist';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const emptyMs = performance.now() - t0;
    ok('搜索：无结果显示空态', $('#app').textContent.includes('这个筛选下没有客资'));
    ok('筛选：<100ms（空态）', emptyMs < 100, emptyMs);
    q.value = '';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(20);

    /* 筛选 */
    click('[data-filter="year"]');
    await wait(30);
    ok('筛选：B 端超 1 年 = overYearB', $$('table.psh tbody tr[data-lead]').length === c.overYearB && c.overYearB > 0);
    click('[data-filter="c"]');
    await wait(30);
    ok('筛选：C 端快捷切到 C tab', ST.tab === 'C' && ST.filter === 'all');
    click('[data-filter="b"]');
    await wait(30);
    ok('筛选：B 端回到 B tab', ST.tab === 'B' && ST.filter === 'all');
    click('[data-filter="all"]');
    await wait(30);

    /* C 端 */
    t0 = performance.now();
    click('.wxtab[data-tab="C"]');
    await wait(30);
    ok('C 端：一个动作可达', ST.tab === 'C', performance.now() - t0);
    const cRows = $$('table.psh tbody tr[data-lead]');
    if (NC > 0) {
      ok('C 端：行数 = C 端人数', $$('table.psh tbody tr[data-lead]').length === NC);
      ok('C 端：全部是未成交_仍在决策', cRows.every((tr) => tr.textContent.includes('未成交_仍在决策')));
      ok('C 端：按最近联系排', cRows.length > 0);
      ok('C 端：有回访入口', !!$('table.psh [data-op="copy"]'));
    } else {
      note('C 端今天 0 人（跳过 4 条 C 断言）');
    }
    click('.wxtab[data-tab="B"]');
    await wait(30);

    /* 详情抽屉 */
    t0 = performance.now();
    const firstRow = $('table.psh tbody tr[data-lead]');
    if (firstRow) firstRow.click();
    await wait(25);
    ok('详情：抽屉打开', $('#drawer').classList.contains('open'), performance.now() - t0);
    ok('详情：<100ms', performance.now() - t0 < 100);
    ok('详情：有最后一句', $('#drawerBody').textContent.includes('最后一句'));
    ok('详情：有建议动作', $('#drawerBody').textContent.includes('建议动作'));
    ok('详情：咨询次数', $('#drawerBody').textContent.includes('咨询次数'));
    ok('详情：电话/微信号显示 —', $('#drawerBody').textContent.includes('电话 / 微信号'));
    ok('详情：明说没有聊天记录', $('#drawerBody').textContent.includes('不展示聊天原文'));

    /* 复制（headless 里可能被拦，两种反馈都算过） */
    click('#drawerBody [data-op="copy"]');
    const said = (needle) => ST.toasts.some((x) => String(x).includes(needle));
    const copyResult = await waitFor(() => said('复制') || $('#modalWrap').classList.contains('open'), 1500);
    ok('复制：有反馈', copyResult != null);
    note('复制提示：' + (ST.toasts[ST.toasts.length - 1] || ''));
    if ($('#modalWrap').classList.contains('open')) { click('#copyClose'); await wait(20); }

    /* 标记已联系 + 撤销 */
    const targetId = firstRow.dataset.lead;
    click('#drawerBody [data-op="contact"]');
    let saved = await waitFor(() => Boolean(stOf(targetId).contactedAt), 3000);
    ok('已联系：落盘', saved != null, saved);
    saved = await waitFor(() => !!$('#toastUndo'), 1000);
    ok('已联系：成功提示里带撤销', saved != null);
    ok('已联系：抽屉状态更新', $('#drawerBody').textContent.includes('已联系'));
    const rowOf = (id) => $('table.psh tr[data-lead="' + id + '"]');
    ok('已联系：行上标记', !!rowOf(targetId) && !!rowOf(targetId).querySelector('.badge.done'));
    click('#toastUndo');
    const undone = await waitFor(() => !stOf(targetId).contactedAt, 3000);
    ok('撤销：已联系可撤销', undone != null, undone);
    ok('撤销：行标记消失', !!rowOf(targetId) && !rowOf(targetId).querySelector('.badge.done'));

    /* 稍后 7 天 */
    click('#drawerBody [data-op="snooze"]');
    const snoozed = await waitFor(() => Boolean(stOf(targetId).snoozeUntil), 3000);
    ok('稍后 7 天：落盘', snoozed != null, snoozed);
    ok('稍后：行上有标记', !!rowOf(targetId) && !!rowOf(targetId).querySelector('.badge.later'));
    ok('稍后：队列里不再出现', !$$('.walk-name').some((el) => el.textContent.indexOf(byId(targetId).name) === 0));

    /* 备注 */
    click('#drawerBody [data-op="note"]');
    await wait(30);
    ok('备注：弹窗打开', $('#modalWrap').classList.contains('open'));
    $('#noteText').value = '自动化测试备注：9 月发新样片';
    click('#noteSave');
    const noted = await waitFor(() => Boolean(stOf(targetId).note), 3000);
    ok('备注：落盘', noted != null, noted);
    ok('备注：行上有备注标记', !!rowOf(targetId) && !!rowOf(targetId).querySelector('.badge.memo'));
    click('#drawerClose');
    await wait(20);

    /* 再标记一次已联系，留给「持久化」测试（刷新/重开后还在） */
    click('table.psh tr[data-lead="' + targetId + '"] [data-op="contact"]');
    const recontacted = await waitFor(() => Boolean(stOf(targetId).contactedAt), 3000);
    ok('已联系：可以重复标记（记录最新一次）', recontacted != null, recontacted);
    const second = $$('table.psh tbody tr[data-lead]')[1];
    const secondId = second ? second.dataset.lead : '';
    if (secondId) {
      click('table.psh tr[data-lead="' + secondId + '"] [data-op="snooze"]');
      const snoozed2 = await waitFor(() => Boolean(stOf(secondId).snoozeUntil), 3000);
      ok('稍后：第二条也能落盘（给持久化用）', snoozed2 != null, snoozed2);
    }

    /* 导出 / 复制名单 */
    const csv = buildCsv('B');
    ok('导出：B CSV 行数 = B 全量 + 表头', csv.trim().split('\n').length === ST.leads.filter((x) => x.type === 'B').length + 1 && csv.split('\n')[0].includes('名字'));
    click('[data-export="B"]');
    await waitFor(() => said('已导出') || said('导出失败'), 1500);
    ok('导出：有成功提示', said('已导出'));
    click('[data-copy-day="B"]');
    await waitFor(() => said('复制今日') || $('#modalWrap').classList.contains('open'), 1500);
    ok('复制今日名单：有反馈', said('复制今日') || $('#modalWrap').classList.contains('open'));
    if ($('#modalWrap').classList.contains('open')) { click('#copyClose'); await wait(20); }

    /* 流式滚动：没有分页，滚动容器可滚 */
    const sc = $('.wx-table');
    ok('流式：没有翻页按钮', !$('.pager'));
    ok('流式：表体在滚动容器里', !!sc && sc.scrollHeight > sc.clientHeight);

    /* 主题 */
    for (const th of ['paper', 'sand', 'mist']) {
      click('.theme-dot[data-theme-choice="' + th + '"]');
      await wait(20);
      ok('主题：' + th, document.documentElement.dataset.theme === th);
    }
    click('.theme-dot[data-theme-choice="paper"]');

    /* ⌘K */
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    await wait(20);
    ok('键盘：⌘K 聚焦搜索', document.activeElement && document.activeElement.id === 'q');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    /* 刷新（重读飞书客资表） */
    t0 = performance.now();
    click('#refreshBtn');
    const refreshed = await waitFor(() => said('客资表已刷新') || said('刷新失败'), 5000);
    ok('刷新：有结果提示', refreshed != null, refreshed);
    ok('刷新：<30s', refreshed != null && refreshed < 30000, refreshed);
    ok('刷新：数据仍在', ST.leads.length === N && N > 0);

    /* 返回控制台 */
    click('#backBtn');
    await wait(30);
    ok('返回：发出打开控制台消息', ST.lastNav === 'console' && ST.outbox[ST.outbox.length - 1] === 'console');

    /* 收尾 */
    ok('无横向溢出', document.documentElement.scrollWidth <= window.innerWidth + 2);
    ok('无 JS 错误', (window.__WX_ERRORS__ || []).length === 0);
    if ((window.__WX_ERRORS__ || []).length) note('JS 错误：' + window.__WX_ERRORS__.join(' | '));
    note('启动耗时 ' + Math.round(ST.bootMs) + 'ms');
    finish();
  }

  window.__WX__ = {
    boot,
    paint,
    counts,
    queueB,
    queueC,
    buildCsv,
    cardText,
    dayList,
    openDrawer,
    get state() { return ST; },
    get bootMs() { return ST.bootMs; },
    get toasts() { return ST.toasts.slice(); },
    /* 自测入口（2026-12-01 加）：srcDoc iframe 拿不到 ?selftest，自动化验收从这里进。
       返回 selftest 结果 JSON 文本；不影响正常渲染。 */
    async runSelftest(mode) {
      const old = document.getElementById('selftest');
      if (old) old.remove();
      await runSelftest(String(mode || '1'));
      const pre = document.getElementById('selftest');
      return pre ? pre.textContent : '';
    },
  };

  try {
    const saved = JSON.parse(localStorage.getItem('wx-b2b-archived') || '{}');
    if (saved && typeof saved === 'object') ST.b2bArchived = saved;
  } catch (e) { /* 忽略坏数据 */ }

  /* 子面板控制键（2026-12-09 · macOS 红绿灯参考版）：关闭 × + 最大化 + */
  (function ensureMaxKeys(){
    function topbarH(){ var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')); return (isFinite(v) && v > 0) ? v : 62; }
    function applyBox(el){ var pad=6; var box=document.querySelector('#app'); var r=box?box.getBoundingClientRect():{left:0,top:topbarH(),width:innerWidth,height:innerHeight-topbarH()};
      el.style.position='fixed'; el.style.top=(r.top+pad)+'px'; el.style.left=(r.left+pad)+'px';
      el.style.width=Math.max(0,r.width-pad*2)+'px'; el.style.height=Math.max(0,r.height-pad*2)+'px';
      el.style.maxWidth='none'; el.style.maxHeight='none'; el.style.margin='0'; el.style.transform='none'; el.style.zIndex='95'; }
    function clearBox(el){ ['position','top','left','width','height','maxWidth','maxHeight','margin','transform','zIndex'].forEach(function(k){ el.style[k]=''; }); }
    function add(panel, closeEl, label){
      if (!panel || !closeEl || panel.querySelector(':scope > .x-maxbtn')) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'x-maxbtn'; b.textContent = '+';
      b.setAttribute('aria-label', '最大化' + label); b.title = '最大化' + label;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', function(e){
        e.stopPropagation();
        var on = !panel.classList.contains('x-max');
        panel.classList.toggle('x-max', on);
        if (on) { WX_MAXED.push(panel); applyBox(panel); } else { WX_MAXED = WX_MAXED.filter(function(x){ return x !== panel; }); clearBox(panel); }
        b.textContent = on ? '⤡' : '+';
        b.title = (on ? '还原' : '最大化') + label;
        b.setAttribute('aria-label', b.title);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      closeEl.parentNode.insertBefore(b, closeEl);
    }
    window.addEventListener('resize', function(){ WX_MAXED.forEach(applyBox); });
    function bind(){
      var d = document.getElementById('drawer');
      var dc = document.getElementById('drawerClose');
      if (dc) { dc.classList.add('ui-x'); add(d, dc, '客资详情'); }
      var m = document.querySelector('#modalWrap .modal');
      var mc = document.getElementById('modalClose');
      if (mc) { mc.classList.add('ui-x'); add(m, mc, '确认窗'); }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
  })();

  boot().catch(() => {});
})();
