/* ============================================================================
   ForYouth 中台 · 字体统一入口（一份实现，工作台 + 驾驶舱共用）
   ----------------------------------------------------------------------------
   - 状态：{ size: 90|100|110|120|130, weight: -100|0|100, font: system|pingfang|song|hei }
   - 应用：写 <html> 的 --fs / --fw-shift / data-type-font；CSS 端负责缩放文字
   - 持久化：只在宿主（工作台）写 localStorage `psh-type`
   - 同步：宿主 postMessage {__pshHost:true,type:'type',type} 给驾驶舱；
           驾驶舱改动 postMessage {__pshDeck:true,action:'type',type} 回宿主
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'psh-type';
  var SIZES = [90, 100, 110, 120, 130];
  var WEIGHTS = [{ v: -100, label: '细' }, { v: 0, label: '标准' }, { v: 100, label: '粗' }];
  var FONTS = [
    { id: 'system', label: '系统默认' },
    { id: 'pingfang', label: '苹方' },
    { id: 'song', label: '宋体' },
    { id: 'hei', label: '黑体' }
  ];
  var DEFAULTS = { size: 100, weight: 0, font: 'system' };

  var state = { size: 100, weight: 0, font: 'system' };
  var opts = {};
  var pop = null, btn = null;

  function normalize(s) {
    s = s || {};
    var size = Number(s.size);
    if (SIZES.indexOf(size) < 0) size = DEFAULTS.size;
    var weight = Number(s.weight);
    if (weight !== -100 && weight !== 0 && weight !== 100) weight = DEFAULTS.weight;
    var font = String(s.font || DEFAULTS.font);
    var okFont = FONTS.some(function (f) { return f.id === font; });
    if (!okFont) font = DEFAULTS.font;
    return { size: size, weight: weight, font: font };
  }

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      return normalize(raw ? JSON.parse(raw) : null);
    } catch (e) { return normalize(null); }
  }

  function save(s) {
    try { localStorage.setItem(KEY, JSON.stringify(normalize(s))); } catch (e) { /* 存不住不阻断 */ }
  }

  function weightLabel(v) {
    for (var i = 0; i < WEIGHTS.length; i++) if (WEIGHTS[i].v === v) return WEIGHTS[i].label;
    return '标准';
  }

  function apply(next, silent) {
    state = normalize(next);
    var root = document.documentElement;
    root.style.setProperty('--fs', String(state.size / 100));
    root.style.setProperty('--fw-shift', String(state.weight));
    if (state.font === 'system') root.removeAttribute('data-type-font');
    else root.setAttribute('data-type-font', state.font);
    paint();
    if (!silent && typeof opts.onChange === 'function') opts.onChange(state);
  }

  function commit(patch) {
    var next = normalize({
      size: patch && patch.size != null ? patch.size : state.size,
      weight: patch && patch.weight != null ? patch.weight : state.weight,
      font: patch && patch.font != null ? patch.font : state.font
    });
    apply(next, true);
    if (opts.persist) save(next);
    if (typeof opts.onChange === 'function') opts.onChange(next);
  }

  function step(dir) {
    var i = SIZES.indexOf(state.size);
    if (i < 0) i = SIZES.indexOf(DEFAULTS.size);
    i = Math.max(0, Math.min(SIZES.length - 1, i + dir));
    commit({ size: SIZES[i] });
  }

  function paint() {
    if (btn) {
      btn.setAttribute('aria-expanded', pop && pop.classList.contains('on') ? 'true' : 'false');
      btn.title = '字体（' + state.size + '% · ' + weightLabel(state.weight) + '）';
    }
    if (!pop) return;
    var pct = pop.querySelector('#tkPct');
    if (pct) pct.textContent = state.size + '%';
    pop.querySelectorAll('[data-tk-size]').forEach(function (b) {
      var on = Number(b.getAttribute('data-tk-size')) === state.size;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    pop.querySelectorAll('[data-tk-weight]').forEach(function (b) {
      var on = Number(b.getAttribute('data-tk-weight')) === state.weight;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    pop.querySelectorAll('[data-tk-font]').forEach(function (b) {
      var on = b.getAttribute('data-tk-font') === state.font;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function place() {
    if (!pop || !btn) return;
    var r = btn.getBoundingClientRect();
    var w = Math.min(320, window.innerWidth - 24);
    var left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
    var top = r.bottom + 8;
    pop.style.width = w + 'px';
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  function open() {
    if (!pop) return;
    pop.classList.add('on');
    pop.setAttribute('aria-hidden', 'false');
    place();
    paint();
    var first = pop.querySelector('.tk-dot.on') || pop.querySelector('.tk-dot');
    if (first) setTimeout(function () { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }, 20);
  }

  function close() {
    if (!pop) return;
    pop.classList.remove('on');
    pop.setAttribute('aria-hidden', 'true');
    paint();
    if (btn && btn.focus) btn.focus({ preventScroll: true });
  }

  function toggle() { pop && pop.classList.contains('on') ? close() : open(); }

  function build() {
    if (pop) return;
    pop = document.createElement('div');
    pop.className = 'tk-pop';
    pop.id = 'typePop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '字体设置');
    pop.setAttribute('aria-hidden', 'true');

    var dots = SIZES.map(function (v) {
      return '<button type="button" class="tk-dot" data-tk-size="' + v + '" aria-label="字号 ' + v + '%">' + v + '</button>';
    }).join('');
    var seg = WEIGHTS.map(function (w) {
      return '<button type="button" data-tk-weight="' + w.v + '">' + w.label + '</button>';
    }).join('');
    var fonts = FONTS.map(function (f) {
      return '<button type="button" class="tk-font-' + f.id + '" data-tk-font="' + f.id + '">' + f.label + '</button>';
    }).join('');

    pop.innerHTML =
      '<div class="tk-hd"><b>Aa 字体</b><button type="button" class="tk-x" aria-label="关闭">✕</button></div>' +
      '<div class="tk-sec"><div class="tk-lab"><span>字号</span><b id="tkPct">100%</b></div>' +
        '<div class="tk-sizebar"><button type="button" class="tk-step" data-tk-step="-1" aria-label="减小字号">A−</button>' +
        '<div class="tk-dots">' + dots + '</div>' +
        '<button type="button" class="tk-step" data-tk-step="1" aria-label="增大字号">A+</button></div></div>' +
      '<div class="tk-sec"><div class="tk-lab"><span>字重</span><em>细 → 粗</em></div><div class="tk-seg">' + seg + '</div></div>' +
      '<div class="tk-sec"><div class="tk-lab"><span>字体</span><em>只换正文，数字保持等宽</em></div><div class="tk-fonts">' + fonts + '</div></div>' +
      '<div class="tk-ft"><button type="button" class="tk-reset" id="tkReset">恢复默认</button><span>工作台 ↔ 驾驶舱同步</span></div>';

    document.body.appendChild(pop);

    pop.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('.tk-x')) { close(); return; }
      if (t.closest('#tkReset')) { commit({ size: DEFAULTS.size, weight: DEFAULTS.weight, font: DEFAULTS.font }); return; }
      var sz = t.closest('[data-tk-size]');
      if (sz) { commit({ size: Number(sz.getAttribute('data-tk-size')) }); return; }
      var st = t.closest('[data-tk-step]');
      if (st) { step(Number(st.getAttribute('data-tk-step'))); return; }
      var wt = t.closest('[data-tk-weight]');
      if (wt) { commit({ weight: Number(wt.getAttribute('data-tk-weight')) }); return; }
      var ft = t.closest('[data-tk-font]');
      if (ft) { commit({ font: ft.getAttribute('data-tk-font') }); return; }
    });

    pop.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var cur = document.activeElement;
      if (!cur || !cur.getAttribute || !cur.getAttribute('data-tk-size')) return;
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
      var on = pop.querySelector('.tk-dot.on');
      if (on) on.focus({ preventScroll: true });
    });

    document.addEventListener('click', function (e) {
      if (!pop.classList.contains('on')) return;
      if (pop.contains(e.target) || (btn && btn.contains(e.target))) return;
      close();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && pop.classList.contains('on')) { e.preventDefault(); close(); }
    });

    window.addEventListener('resize', function () { if (pop.classList.contains('on')) place(); });
    window.addEventListener('scroll', function () { if (pop.classList.contains('on')) place(); }, true);
  }

  function init(o) {
    opts = o || {};
    btn = document.getElementById(opts.buttonId || 'typeBtn');
    if (!btn) return;
    build();
    var initial = opts.initial != null ? opts.initial : (opts.persist ? read() : DEFAULTS);
    apply(initial, true);
    paint();
    btn.addEventListener('click', function (e) { e.preventDefault(); toggle(); });
  }

  window.TypeKit = {
    init: init,
    apply: apply,
    commit: commit,
    read: read,
    save: save,
    normalize: normalize,
    get state() { return normalize(state); },
    SIZES: SIZES,
    DEFAULTS: DEFAULTS
  };
})();
