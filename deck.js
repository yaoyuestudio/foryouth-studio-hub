/* ============================================================================
   ForYouth · 三维驾驶舱 COCKPIT — 布局 / 交互 / 数据渲染
   [cockpit v1.0.0] 面板版本由工作台 console.js 顶部 PART_VER 统一登记；
   本文件只放 cockpit 自己的实现与改动戳，升级时同步改 PART_VER['cockpit']。
   ----------------------------------------------------------------------------
   技术栈：原生 ES2020 + CSS 3D（transform / perspective），零框架、零 WebGL。
   自适应：ResizeObserver + requestAnimationFrame 合批；几何写进 CSS 变量
   （--x / --y / --u / --core），只改 transform，不触发文档流重排。
   数据：宿主（控制台）把同一份 snapshot 算成 modules 后通过
   window.__DECK_BOOT__ 注入；本页不 fetch、不写飞书、不写主题到 localStorage。
   ========================================================================== */
const BOOT = window.__DECK_BOOT__ || {};
const MODULES = BOOT.modules || {};
const META = BOOT.meta || {};
const DEFAULT_THEME = BOOT.defaultTheme || 'paper';
const ROUTE = BOOT.route || {};
const TYPE0 = BOOT.type || {};
function postHost(payload){
  try{ parent.postMessage(Object.assign({__pshDeck:true}, payload), '*'); }catch(e){}
}

/* ================= 模块与几何常量 ================= */
/* 2026-12-10 主理人：工作流 6 节点（创作/运营/定档/拍摄/后期/资金）。
   沟通不是节点，是挂在「定档+拍摄」上的动作浮标，只在舱窗里出现。
   2026-12-10 晚 · 鱼骨/椭圆改版：资金从轨道节点变成「中心块」——
   轨道只跑 5 个业务节点（创作/运营/定档/拍摄/后期），资金中心块是第 6 个 .node
   （class="node node-center" + data-node="fund"，DOM 排在轨道卡之后），
   常量 --os-* 的深空线绘皮肤见 deck.css。 */
const TRACK_IDS = ['create','ops','booking','shoot','post'];
const FUND_ID = 'fund';
const ORBIT_IDS = TRACK_IDS.slice();
const MAIN = TRACK_IDS.concat(FUND_ID);   /* DOM 顺序：5 张轨道卡 → 资金中心块 */
const ALL_IDS = MAIN.concat('connect');
const BASE_W = 164, BASE_H = 106, SAT_W = 150, SAT_H = 86;
const esc = (s) => String(s == null ? '' : s);
/* 只给属性值用（title=...）：esc 是恒等函数，引号/尖括号会截断属性 */
const escAttr = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  .replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const scene = document.getElementById('world');
const world3d = document.getElementById('world3d');
const nodesEl = document.getElementById('nodes');
const edgesEl = document.getElementById('edges');
const centerEl = document.getElementById('nodes');   /* 资金中心块在 #nodes 内、排最后 */

const geo = {};                 /* id → {x,y,w,h,a} */
let orbit = {cx:0, cy:0, rx:0, ry:0};
let zoom = 1;
let layoutW = 0, layoutH = 0;
let layoutCount = 0;

/* ================= 节点渲染 ================= */
/* 同一个 .node 承担两种形态，保证 #nodes 里恒为「5 张轨道卡 + 资金中心块 = 6 个 .node」：
   · 2D 卡（鱼骨 / 竖向鱼）：.nbody 里是文字
   · 3D 线绘板（椭圆）：.nbody 变成 front 面 + 4 条板厚侧棱 + 线绘图标
   3D 几何参数：perspective 1500px · R 345 · depth 13 · 6 槽 base=-30+i*60。 */
const NODE_ICON = {create:'ic-create', ops:'ic-op', booking:'ic-sched', shoot:'ic-shoot', post:'ic-post'};
const OS3D_BASES = [18, 90, 162, 234, 306];   /* 等角 72°（相位 +18°：初始左右对称，不出 3 右 2 左） */

/* ============================================================================
   2.13.6 几何（2026-12-10 · 分支 fix/3d-round4）
   ⛔ 先算后写：参数与几何校验脚本同源。
   模型：舞台 #world（1440×900 视口下实测 964×729）· 透视 1500 · 俯视 20°
        slot 局部 (x,y,z) = (R cosβ, 0, R sinβ)，父层 rotateX(-20) rotateY(yaw)
        屏幕 X = cx + R cosθ·k，Y = cy + R sinθ·sin20°·k，k = 1500/(1500 - z2)
        板 billboard、底边贴锚点 → rect = [X - w·k/2, Y - h·k] ~ [X + w·k/2, Y]
   比例目标（参考图）：D ≈ 0.84×舞台宽 · 板宽 ≈ 0.105D · $ 高 ≈ 0.26D · $ : 板 ≈ 3 : 1
   （舞台只有 964 宽：0.84×1440 装不下，见交付说明「比例取舍」）
   ========================================================================== */
const OS_REF_W = 964, OS_REF_H = 729;
const OS_PERSP = 1500, OS_PITCH = 20, OS_CY_RATIO = 0.52, OS_MARGIN = 24;
const OS_BOARD_W = 110, OS_BOARD_H = 82;          /* 设计尺寸（3 档 × 1440 舞台） */
const OS_DOLLAR_D_RATIO = 0.26;                    /* $ 高 = 0.26 × 环外径 D（主理人 2026-12-10 18:40 定） */
const OS_CENTER_GAP = 30, OS_SLOGAN_PX = 11, OS_MONEY_PX = 16;   /* 标语与 $ 间距（设计 30 → 实测 ≥24） */
const OS_ICON_STEPS = [0.85, 0.92, 1.00, 1.06, 1.12, 1.18];   /* 图标档：板 + 板内图标 + $ */
const OS_TEXT_STEPS = [0.85, 0.92, 1.00, 1.06, 1.12, 1.18];   /* 文字档：只改字号 */
const OS_RING_STEPS = [0.68, 0.74, 0.80, 0.82, 0.83, 0.84];   /* 环档：D / 舞台宽 */
const OS_FONTS = { nm: 11, kpi: 17, en: 9, idx: 9, slogan: 11, money: 16 };
const OS_TRIM_KEY = { icon: 'psh-deck-icon-scale', text: 'psh-deck-text-scale', ring: 'psh-deck-ring-scale' };
const OS_TRIM_DEFAULT = 3;
let osTrim = { icon: OS_TRIM_DEFAULT, text: OS_TRIM_DEFAULT, ring: OS_TRIM_DEFAULT };
let osTrimResolved = { icon: OS_TRIM_DEFAULT, ring: OS_TRIM_DEFAULT, clamped: false };
const OS_RAD = Math.PI / 180;
function osUnit(w, h){ return clamp(0.55, Math.min(w / OS_REF_W, h / OS_REF_H), 1.15); }
/* 中心区：$ 底边在环心，左右两句 + 金额；返宽高与 $ 尺寸（D = 环外径） */
function osCenterMetrics(dEff, textFactor, u){
  const dH = OS_DOLLAR_D_RATIO * dEff, dW = dH * 0.55;
  const sloganW = 4 * OS_SLOGAN_PX * textFactor * u * 1.14;
  const moneyW = 6 * OS_MONEY_PX * textFactor * u * 0.60;
  const half = dW / 2 + OS_CENTER_GAP + Math.max(sloganW, moneyW);   /* 间距固定 24px，不随舞台缩 */
  return { dH, dW, w: 2 * (half + 10 * u) };
}
/* 所有旋转角都不出界的最大环半径（单调 → 二分；与计算脚本 maxRadius 同源） */
function osMaxRadius(w, h, cx, cy, bw, bh){
  const ok = (R) => {
    for(let a = 0; a < 360; a += 3){
      const th = a * OS_RAD;
      const z2 = R * Math.sin(th) * Math.cos(OS_PITCH * OS_RAD);
      const y2 = R * Math.sin(th) * Math.sin(OS_PITCH * OS_RAD);
      const k = OS_PERSP / Math.max(1, OS_PERSP - z2);
      const X = cx + R * Math.cos(th) * k, Y = cy + y2 * k;
      if(X - bw * k / 2 < OS_MARGIN || X + bw * k / 2 > w - OS_MARGIN) return false;
      if(Y - bh * k < OS_MARGIN || Y > h - OS_MARGIN) return false;
    }
    return true;
  };
  let lo = 0, hi = w / 2;
  for(let i = 0; i < 36; i++){ const mid = (lo + hi) / 2; if(ok(mid)) lo = mid; else hi = mid; }
  return lo;
}
function osBoardRect(R, bw, bh, cx, cy, thDeg){
  const th = thDeg * OS_RAD;
  const z2 = R * Math.sin(th) * Math.cos(OS_PITCH * OS_RAD);
  const y2 = R * Math.sin(th) * Math.sin(OS_PITCH * OS_RAD);
  const k = OS_PERSP / Math.max(1, OS_PERSP - z2);
  const X = cx + R * Math.cos(th) * k, Y = cy + y2 * k;
  return { x: X - bw * k / 2, y: Y - bh * k, r: X + bw * k / 2, b: Y, z: z2, k };
}
const osOverlap = (a, b) => !(a.r <= b.x || b.r <= a.x || a.b <= b.y || b.b <= a.y);
/* 某组档位是否可行：24 角度 × 5 板；前弧板不得压中心区、不得出界（背弧板在 $ 之后，允许被遮挡） */
function osFeasible(w, h, u, cx, cy, ringLv, iconLv, textLv){
  const icon = OS_ICON_STEPS[iconLv - 1], text = OS_TEXT_STEPS[textLv - 1];
  const bw = OS_BOARD_W * icon * u, bh = OS_BOARD_H * icon * u;
  const dReq = OS_RING_STEPS[ringLv - 1] * w;
  const R = Math.min(dReq / 2, osMaxRadius(w, h, cx, cy, bw, bh));
  if(R <= 0) return false;
  const dEff = 2 * R;
  const M = osCenterMetrics(dEff, text, u);
  const center = { x: cx - M.w / 2, y: cy - M.dH - 8, r: cx + M.w / 2, b: cy + 8 };
  for(let a = 0; a < 360; a += 15){
    for(let i = 0; i < 5; i++){
      const b = osBoardRect(R, bw, bh, cx, cy, i * 72 + a);
      if(b.x < OS_MARGIN || b.y < OS_MARGIN || b.r > w - OS_MARGIN || b.b > h - OS_MARGIN) return false;
      if(b.z >= 0 && osOverlap(b, center)) return false;
    }
  }
  return true;
}
/* 档位解算：环太小放不下大板时自动抬环档；抬到 6 还不行就降图标档（⛔ 不允许叠） */
function osResolveTrim(w, h, u, cx, cy){
  const req = osTrim;
  for(let icon = req.icon; icon >= 1; icon--){
    for(let ring = Math.max(1, req.ring); ring <= 6; ring++){
      if(osFeasible(w, h, u, cx, cy, ring, icon, req.text)){
        return { icon, ring, clamped: icon !== req.icon || ring !== req.ring };
      }
    }
  }
  return { icon: 1, ring: 1, clamped: true };
}
function osLoadTrim(){
  const load = (k) => { const v = Number(storageGet(OS_TRIM_KEY[k])); return v >= 1 && v <= 6 ? Math.round(v) : OS_TRIM_DEFAULT; };
  osTrim = { icon: load('icon'), text: load('text'), ring: load('ring') };
}
function osSaveTrim(){
  Object.keys(OS_TRIM_KEY).forEach(k => { try{ storageSet(OS_TRIM_KEY[k], osTrim[k]); }catch(e){} });
}
function osSyncTrimUI(){
  document.querySelectorAll('.tg-chip').forEach(b => {
    const on = osTrim[b.dataset.trim] === Number(b.dataset.lv);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function osMarkTrimLimits(w, h){
  const u = osUnit(w, h), cx = w / 2, cy = h * OS_CY_RATIO;
  document.querySelectorAll('.tg-chip').forEach(b => {
    const k = b.dataset.trim, lv = Number(b.dataset.lv);
    let ok;
    if(k === 'ring') ok = osFeasible(w, h, u, cx, cy, lv, osTrim.icon, osTrim.text);
    else if(k === 'icon') ok = osFeasible(w, h, u, cx, cy, osTrim.ring, lv, osTrim.text);
    else ok = true;
    b.classList.toggle('na', !ok);
    b.setAttribute('aria-disabled', ok ? 'false' : 'true');
  });
}
function osTrimHint(text){
  const bar = document.getElementById('trimBar');
  if(!bar) return;
  bar.dataset.hint = text || '';
  bar.title = text || '';
}
function osSetTrim(k, lv){
  lv = clamp(Math.round(Number(lv) || OS_TRIM_DEFAULT), 1, 6);
  if(!OS_TRIM_KEY[k]) return;
  osTrim[k] = lv;
  osSaveTrim();
  layout();
  osSyncTrimUI();
  if(osTrimResolved.clamped){
    const fixed = k === 'icon' ? '环' : '图标';
    osTrimHint(`该档放不下：已自动夹到 图标${osTrimResolved.icon} / 环${osTrimResolved.ring}（${fixed}让位）`);
  } else osTrimHint('');
}

function nodeHTML(m, id){
  const dotCls = m.tone === 'red' ? 'bad' : m.tone === 'amber' ? 'warn' : '';
  const kc = m.tone === 'red' ? 'var(--red-soft)' : m.tone === 'amber' ? 'var(--amber-soft)' : 'var(--os-gold)';
  const k0 = (m.kpis && m.kpis[0]) || ['—','',''];
  const subTxt = m.sub || '';
  return `
    <span class="nframe" aria-hidden="true"></span>
    <span class="ico" aria-hidden="true" data-ico="${esc(id)}"></span>
    <span class="os3d-side side-l" aria-hidden="true"></span>
    <span class="os3d-side side-r" aria-hidden="true"></span>
    <span class="os3d-side side-t" aria-hidden="true"></span>
    <span class="os3d-side side-b" aria-hidden="true"></span>
    <span class="nbody">
      <span class="idx">${esc(m.idx)}</span>
      <span class="en">${esc(m.en)}</span>
      <span class="nm">${esc(m.name)}</span>
      <span class="kpi"><b style="--kc:${kc}">${esc(k0[0])}</b><span class="ku">${esc(k0[1])}</span><span class="ks">${esc(k0[2])}</span></span>
      <span class="sub" title="${escAttr(subTxt)}">${esc(subTxt)}</span>
      <span class="dot ${dotCls}"></span>
      <i class="halo" aria-hidden="true"></i>
    </span>`;
}

TRACK_IDS.forEach((id, i) => {
  const m = MODULES[id];
  if(!m) return;
  const b = document.createElement('button');
  const hasBad = (m.alerts || []).some(a => a[0] === 'bad');
  b.className = 'node' + (hasBad ? (m.sev === 'danger' ? ' critical' : ' warn') : '');
  b.dataset.id = id;
  b.dataset.base = OS3D_BASES[i] + 'deg';
  b.style.setProperty('--i', i);
  b.style.setProperty('--sway-d', (6.1 + (i % 4) * 0.45).toFixed(2) + 's');
  b.setAttribute('aria-haspopup','dialog');
  const sevNote = hasBad ? (m.sev === 'danger' ? '，有严重问题需注意' : '，有待处理异常') : '';
  const k0 = (m.kpis && m.kpis[0]) || ['—','',''];
  b.setAttribute('aria-label', `${m.name}，${k0[0]}${k0[1]}${k0[2]}${sevNote}，打开舱窗`);
  b.innerHTML = nodeHTML(m, id);
  b.addEventListener('click', () => openCard(id));
  const slot = document.createElement('div');
  slot.className = 'os3d-slot';
  slot.style.setProperty('--base', OS3D_BASES[i] + 'deg');
  slot.appendChild(b);
  nodesEl.appendChild(slot);
});

const ALL_OS3D_BASES = OS3D_BASES.concat(270);
/* 3D 轨道：SVG 渐变描边环 + 刻度 + beam 数据线（仅椭圆模式显示） */
(function build3DTrack(){
  const NS = 'http://www.w3.org/2000/svg';
  const wrap = document.createElement('div');
  wrap.className = 'os3d-track';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `<svg viewBox="0 0 100 100">
    <defs>
      <linearGradient id="os-orbit" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#d8fbff" stop-opacity="0"/><stop offset=".16" stop-color="#d8fbff" stop-opacity=".8"/>
        <stop offset=".44" stop-color="#4aa8ff" stop-opacity=".32"/><stop offset=".70" stop-color="#b49cff" stop-opacity=".72"/>
        <stop offset="1" stop-color="#d8fbff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="os-orbit-2" x1="1" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#b49cff" stop-opacity="0"/><stop offset=".28" stop-color="#b49cff" stop-opacity=".6"/>
        <stop offset=".60" stop-color="#7ee8ff" stop-opacity=".85"/><stop offset="1" stop-color="#7ee8ff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="os-beam" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#7ee8ff" stop-opacity="0"/><stop offset=".55" stop-color="#7ee8ff" stop-opacity=".22"/>
        <stop offset="1" stop-color="#7ee8ff" stop-opacity=".7"/>
      </linearGradient>
    </defs>
    <circle class="ring ring-grad" cx="50" cy="50" r="48.4"/>
    <circle class="ring ring-dash" cx="50" cy="50" r="49.4"/>
    <circle class="ring ring-grad" cx="50" cy="50" r="44.6" stroke-width="1.4"/>
    <circle class="ring ring-soft" cx="50" cy="50" r="45.4"/>
    <circle class="ring ring-grad-2" cx="50" cy="50" r="41.6"/>
    <circle class="ring ring-soft" cx="50" cy="50" r="38.6"/>
    <circle class="ring ring-strong flow-a" cx="50" cy="50" r="44.6" stroke-width="1.6" stroke-dasharray="10 270"/>
    <circle class="ring flow-b" cx="50" cy="50" r="41.6" stroke="#b49cff" stroke-width="1.2" stroke-dasharray="5 256" opacity=".8"/>
    <circle class="ring flow-c" cx="50" cy="50" r="38.6" stroke="#7ee8ff" stroke-width="1" stroke-dasharray="14 228" opacity=".55"/>
    <g class="os3d-ticks"></g><g class="os3d-beams"></g>
  </svg>`;
  nodesEl.appendChild(wrap);
  const ticks = wrap.querySelector('.os3d-ticks');
  for(let i = 0; i < 36; i++){
    const a = i * 10 * Math.PI / 180, long = (i % 3 === 0);
    const r1 = 49.1, r2 = long ? 51.3 : 50.3;
    const ln = document.createElementNS(NS, 'line');
    ln.setAttribute('x1', (50 + r1 * Math.cos(a)).toFixed(3));
    ln.setAttribute('y1', (50 + r1 * Math.sin(a)).toFixed(3));
    ln.setAttribute('x2', (50 + r2 * Math.cos(a)).toFixed(3));
    ln.setAttribute('y2', (50 + r2 * Math.sin(a)).toFixed(3));
    ln.setAttribute('class', 'tickline');
    ticks.appendChild(ln);
  }
  const beams = wrap.querySelector('.os3d-beams');
  /* 2026-12-10 2.13.4：板→中心的流光（往 $ 收，不是从 $ 射出去）
     · 5 条线对准 5 块板的槽位角（板位 = 前弧等 X 间距 → 角度由 0.9R*u 反推，与 R 无关）
     · 路径从「外（板）」画到「内（$ 边缘）」，dashoffset 0→-70 就让亮段朝中心跑
     · 内端 r=11 ≈ $ 硬币边缘，不穿过 $ 字
     · 5 条错峰 0.4s，3.6s 一轮 */
  OS3D_BASES.forEach((phi, i) => {
    const a = phi * OS_RAD;                       /* 2.13.6：板位改成 (R cosβ, R sinβ) */
    const r1 = 8, r2 = 44.6;                      /* 内端 ≈ $ 边缘，外端 ≈ 环 */
    const xo = (50 + r2 * Math.cos(a)).toFixed(3), yo = (50 + r2 * Math.sin(a)).toFixed(3);  /* 外端=板 */
    const xi = (50 + r1 * Math.cos(a)).toFixed(3), yi = (50 + r1 * Math.sin(a)).toFixed(3);  /* 内端=$ 边缘 */
    const baseLn = document.createElementNS(NS, 'line');
    baseLn.setAttribute('x1', xo); baseLn.setAttribute('y1', yo);
    baseLn.setAttribute('x2', xi); baseLn.setAttribute('y2', yi);
    baseLn.setAttribute('class', 'beam-base');
    baseLn.setAttribute('data-i', i);
    beams.appendChild(baseLn);
    const pulse = document.createElementNS(NS, 'line');
    pulse.setAttribute('x1', xo); pulse.setAttribute('y1', yo);
    pulse.setAttribute('x2', xi); pulse.setAttribute('y2', yi);
    pulse.setAttribute('class', 'beam-pulse');
    pulse.setAttribute('data-i', i);
    pulse.style.animationDelay = (-i * 0.4).toFixed(2) + 's';
    beams.appendChild(pulse);
    const dot = document.createElementNS(NS, 'circle');
    dot.setAttribute('cx', xi); dot.setAttribute('cy', yi);
    dot.setAttribute('r', '0.6');
    dot.setAttribute('class', 'beam-dot');
    dot.setAttribute('data-i', i);
    beams.appendChild(dot);
  });
})();
/* 3D 平台：双空心环（仅椭圆模式显示） */
(function build3DPlatforms(){
  ['os3d-platform', 'os3d-platform p2', 'os3d-platform p3'].forEach(cls => {
    const d = document.createElement('div');
    d.className = cls;
    d.setAttribute('aria-hidden', 'true');
    nodesEl.insertBefore(d, nodesEl.querySelector('.os3d-track').nextSibling);
  });
})();

/* 资金中心块 = 第 6 个 .node（DOM 排在 5 张轨道卡之后）。
   椭圆：金色 $ 5 层 Z 叠 + 资金金额 + 阶梯口号（3D）
   鱼骨 / 竖向鱼：线绘金币 + 资金金额 +（竖向鱼保留）阶梯口号 */
function coinHTML(){
  /* 线绘金币：5 层轮廓线（后脸 / 3 层厚度环 / 前脸），不再用 7 层实心圆片 */
  const zs = [-2, -1, 0, 1, 2];
  return `<span class="coin-wrap" aria-hidden="true"><span class="coin">` + zs.map(z => {
    const face = z !== 0;
    const glyph = z > 0 ? '$' : '';
    return `<i class="${face ? 'face ' + (z > 0 ? 'front' : 'back') : 'edge'}" style="--z:${z}">${glyph}</i>`;
  }).join('') + `</span></span>`;
}
/* 金色 $ 5 层：Z 步距 -4/-3/-2/-1/0 ×depth，后层略大、越后越淡（原型参数） */
function dollarHTML(){
  const conf = [[-4, .10, 1.0327], [-3, .17, 1.0234], [-2, .27, 1.0164], [-1, .42, 1.0084], [0, 1, 1]];
  return `<span class="os3d-dollar-stack" aria-hidden="true">` + conf.map(([mz, o, r], i) =>
    `<span class="os3d-dollar${mz === 0 ? ' top' : ''}" style="--z-mul:${mz};--o:${o};--fsr:${r}">$</span>`).join('') + `</span>`;
}
function centerNodeHTML(){
  const fm = MODULES[FUND_ID] || {};
  const k0 = (fm.kpis && fm.kpis[0]) || ['—','',''];
  const money = String(k0[0] == null ? '—' : k0[0]);
  const unit = String(k0[1] || '');
  /* 2026-12-10 2.13.4 椭圆模式：一行三组 —— 想是问题（左）｜金色 $ 硬币 + 右侧 24.2 万｜做是答案（右）
     2D 模式（鱼骨/竖向鱼）仍用原来的 coin + money + 竖排 slogan 结构（.cm-row 里的子项在 2D 下 display:none） */
  return `<span class="cm-sl cm-sl-l" aria-hidden="true">想是问题</span>` +
    `<span class="cm-core">` + dollarHTML() +
      `<span class="cm-tag">BECOME YOUR OWN SINGULARITY</span>` + `</span>` +
    `<span class="cm-right">` +
      `<b class="cm-money"><span class="cm-k">资金</span><span class="cm-v">${esc(money)}<span class="cm-u">${esc(unit)}</span></span></b>` +
      `<span class="cm-sl cm-sl-r" aria-hidden="true">做是答案</span>` +
    `</span>` +
    coinHTML() +
    `<span class="cm-slogan"><span>想是问题</span><span>做是答案</span></span>`;
}
(function buildCenterNode(){
  const fm = MODULES[FUND_ID];
  if(!fm) return;
  const b = document.createElement('button');
  b.className = 'node node-center';
  b.dataset.node = FUND_ID;
  b.dataset.id = FUND_ID;
  b.dataset.base = '0deg';
  b.setAttribute('aria-haspopup','dialog');
  const k0 = (fm.kpis && fm.kpis[0]) || ['—','',''];
  b.setAttribute('aria-label', `资金，应收 ${k0[0]}${k0[1]}，打开舱窗`);
  b.innerHTML = centerNodeHTML();
  b.addEventListener('click', () => openCard(FUND_ID));
  /* 鱼骨：热区=鱼头大小，鼠标靠近鱼头时鱼头边线发光（离开即灭） */
  b.addEventListener('mouseenter', () => document.body.classList.add('fish-head-hover'));
  b.addEventListener('mouseleave', () => document.body.classList.remove('fish-head-hover'));
  /* 鼠标移出 iframe / 窗口失焦 / 换模式时兜底清掉，避免鱼头一直亮着 */
  document.addEventListener('mouseleave', () => document.body.classList.remove('fish-head-hover'));
  window.addEventListener('blur', () => document.body.classList.remove('fish-head-hover'));
  nodesEl.appendChild(b);
})();

/* 鱼骨第 6 张卡：从空白卡改成「想是问题 / 做是答案」阶梯口号卡（不计入 .node） */
(function buildFishSloganCard(){
  const d = document.createElement('div');
  d.className = 'fish-slogan-card';
  d.setAttribute('aria-hidden', 'true');
  d.innerHTML = `<span class="nframe" aria-hidden="true"></span>
    <span class="fsc-in"><span>想是问题</span><span>做是答案</span></span>`;
  nodesEl.appendChild(d);
})();

/* ================= 今日动作（右栏 / 窄屏底栏同一份 DOM） ================= */
/* 5 个动作 → 6 个节点：发布(创作) / 运营(运营) / 沟通(定档+拍摄) / 催图(后期) / 催款(资金) */
const ACTIONS = [
  {id:'create',  label:'发布', icon:'✎', tone:'',      node:'create'},
  {id:'ops',     label:'运营', icon:'运', tone:'',      node:'ops'},
  {id:'connect', label:'沟通', icon:'C',  tone:'amber', node:'booking'},
  {id:'post',    label:'催图', icon:'R',  tone:'amber', node:'post'},
  {id:'fund',    label:'催款', icon:'¥',  tone:'red',   node:'fund'}
];
function actionCount(a){
  if(a.id === 'post' && META.retouchOverdue != null) return META.retouchOverdue + '单';
  if(a.id === 'fund' && META.overdue90Count != null) return META.overdue90Count + '单';
  const m = MODULES[a.id];
  if(a.id === 'connect' && m && m.kpis && m.kpis[0]) return m.kpis[0][0] + (m.kpis[0][1] || '');
  if(m && m.kpis && m.kpis[0]) return m.kpis[0][0] + (m.kpis[0][1] || '');
  return '—';
}
function actionText(a){
  const m = MODULES[a.id];
  if(a.id === 'create') return '可复用客片 ' + ((m && m.kpis && m.kpis[0] && m.kpis[0][0]) || '—') + ' 单';
  if(a.id === 'connect') return '15 天内要沟通 ' + ((m && m.kpis && m.kpis[0] && m.kpis[0][0]) || '—') + ' 场';
  if(a.id === 'post') return '超 30 天未完成';
  if(a.id === 'fund') return '逾期 90+ 名单';
  return (m && m.pill) || (m && m.kpis && m.kpis[0] ? m.kpis[0][1] + m.kpis[0][2] : '—');
}
const actionsEl = document.getElementById('actions');
ACTIONS.forEach(a => {
  if(!MODULES[a.id]) return;
  const el = document.createElement('button');
  el.className = 'act' + (a.tone ? ' ' + a.tone : '');
  el.dataset.act = a.id;
  el.setAttribute('aria-haspopup','dialog');
  el.setAttribute('aria-label', `${a.label}：${actionText(a)}，打开舱窗`);
  el.title = `${a.label} · ${actionText(a)}`;
  el.innerHTML = `<span class="ai">${a.icon}</span><span class="txt"><b>${a.label}</b><em>${esc(actionText(a))}</em></span><strong>${esc(actionCount(a))}</strong>`;
  el.addEventListener('click', () => openDialog(a.id));
  actionsEl.appendChild(el);
});

/* ================= 布局模式：椭圆 / 手动 / 自定义 / 鱼骨 / S 型 / 竖形 ================= */
const LAYOUT_MODES = ['ellipse', 'manual', 'custom', 'fishbone', 'vertical', 'qoder'];
const MODE_LABEL = {ellipse:'椭圆', manual:'手动', custom:'自定义', fishbone:'横鱼', vertical:'竖鱼', qoder:'Qoder'};
const MODE_DESC  = {ellipse:'椭圆轨道', manual:'手动调整', custom:'自定义布局', fishbone:'横鱼图', vertical:'竖鱼', qoder:'Qoder 深空'};
const MODE_KEY = 'psh-deck-mode-v1';
const CUSTOM_KEY = 'psh-deck-custom-v1';
let mode = 'ellipse';
let manualPts = null;      /* 手动/未保存：{id:{nx,ny}} 归一化坐标 */
let customPts = null;      /* 已保存的自定义布局 */
let dragState = null;
let dragEndedAt = 0;
let layoutU = 1;

function storageGet(k){ try{ return JSON.parse(localStorage.getItem(k) || 'null'); }catch(e){ return null; } }
function storageSet(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }

/* ---------- 通用几何 ---------- */
function sizesFor(u){
  return {w: BASE_W * u, h: BASE_H * u, satW: SAT_W * u, satH: SAT_H * u};
}
function sizeOf(id, s){
  return id === 'growth' ? {w: s.satW, h: s.satH} : {w: s.w, h: s.h};
}
function marginFor(w, h){
  return Math.max(10, Math.min(w, h) * 0.045);
}
function overlapCount(pts, gap){
  const list = Object.keys(pts).map(k => pts[k]);
  let n = 0;
  for(let i = 0; i < list.length; i++){
    for(let j = i + 1; j < list.length; j++){
      const A = list[i], B = list[j];
      if(Math.abs(A.x - B.x) < (A.w + B.w) / 2 + gap &&
         Math.abs(A.y - B.y) < (A.h + B.h) / 2 + gap) n++;
    }
  }
  return n;
}
function minGapOf(pts){
  const list = Object.keys(pts).map(k => pts[k]);
  let best = 1e9;
  for(let i = 0; i < list.length; i++){
    for(let j = i + 1; j < list.length; j++){
      const A = list[i], B = list[j];
      const aw = A.w * 1.03, ah = A.h * 1.03, bw = B.w * 1.03, bh = B.h * 1.03;   /* 预留景深缩放 ±2.5% */
      const gx = Math.max(0, Math.max(A.x - (B.x + bw), B.x - (A.x + aw)));
      const gy = Math.max(0, Math.max(A.y - (B.y + bh), B.y - (A.y + ah)));
      best = Math.min(best, Math.hypot(gx, gy));
    }
  }
  return best;
}
/* Catmull-Rom → 三次贝塞尔；返回逐段 d，可直接拼成整条曲线 */
function smoothSegs(pts, closed){
  const n = pts.length, segs = [];
  if(n < 2) return segs;
  const at = i => closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  const count = closed ? n : n - 1;
  for(let i = 0; i < count; i++){
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    segs.push(`M ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)}, ${c2[0].toFixed(1)} ${c2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`);
  }
  return segs;
}

/* ---------- 椭圆：容器自适应 + 扁率封顶 + 等弧长均分 ---------- */
function ellipseFrame(w, h, s){
  const m = marginFor(w, h);
  let rx = Math.max(40, w / 2 - s.w / 2 - m);
  let ry = Math.max(36, h / 2 - s.h / 2 - m);
  const portrait = h > w * 1.05;
  const cap = portrait ? 2.05 : 1.75;   /* 扁率上限：再扁就只是两条平行线 */
  if(rx / ry > cap) rx = ry * cap;
  if(ry / rx > cap) ry = rx * cap;
  return {cx: w / 2, cy: h / 2, rx: rx, ry: ry};
}
/* 椭圆弧长表：从 t=π（左极点）起顺时针（屏幕坐标）走一圈的累计弧长。
   用 1440 段线性积分，误差 < 0.07% 周长——足够 8 点等分。 */
function ellipseArcTable(g, N){
  const n = N || 1440;
  const cum = new Float64Array(n + 1);
  let px = g.cx + g.rx * Math.cos(Math.PI), py = g.cy + g.ry * Math.sin(Math.PI);
  for(let i = 1; i <= n; i++){
    const t = Math.PI + i / n * Math.PI * 2;
    const x = g.cx + g.rx * Math.cos(t), y = g.cy + g.ry * Math.sin(t);
    cum[i] = cum[i - 1] + Math.hypot(x - px, y - py);
    px = x; py = y;
  }
  return {cum, n, total: cum[n] || 1};
}
/* 给定弧长 s，反解参数角 t（表内线性插值） */
function tAtArc(table, s){
  const {cum, n, total} = table;
  const target = Math.max(0, Math.min(total, s));
  let lo = 0, hi = n;
  while(lo < hi){ const mid = (lo + hi) >> 1; if(cum[mid] < target) lo = mid + 1; else hi = mid; }
  const i = Math.max(1, lo);
  const s0 = cum[i - 1], s1 = cum[i];
  const f = s1 > s0 ? (target - s0) / (s1 - s0) : 0;
  return Math.PI + ((i - 1) + f) / n * Math.PI * 2;
}
/* 椭圆上的 8 点：弧长等分 + 关于长短轴严格镜像。
   做法：只解「左极点 → 下一个点」的角增量 d，其余 7 点由 d 镜像生成，
   于是 左/上/右/下 四个节点正好落在椭圆极点上——这才是视觉上的「标准椭圆」。 */
function arcPositions(g){
  const n = ORBIT_IDS.length;
  const table = ellipseArcTable(g);
  let ts;
  if(n === 5){
    /* 5 个业务节点从「上极点」起顺时针等弧长：
       创作(上) → 运营(右上) → 定档(右下) → 拍摄(左下) → 后期(左上)，资金在中心 */
    ts = [];
    for(let k = 0; k < n; k++) ts.push(tAtArc(table, table.total * (0.25 + k / n)));
  }else{
    ts = [];
    for(let k = 0; k < n; k++) ts.push(tAtArc(table, table.total * k / n));
  }
  return ts.map(t => {
    const tt = ((t % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return {x: g.cx + g.rx * Math.cos(tt), y: g.cy + g.ry * Math.sin(tt), t: tt};
  });
}
function coreSizeFor(w, h){
  return Math.round(clamp(Math.min(w, h * 1.32) * 0.26, 84, 320));
}

function computeEllipse(w, h, s){
  const g = ellipseFrame(w, h, s);
  const pos = arcPositions(g);
  const pts = {};
  ORBIT_IDS.forEach((id, i) => {
    const sz = sizeOf(id, s);
    pts[id] = {x: pos[i].x, y: pos[i].y, w: sz.w, h: sz.h, a: Math.atan2(pos[i].y - g.cy, pos[i].x - g.cx)};
  });
  /* 连线不吃弦：相邻两点之间直接画椭圆弧（A 命令，sweep=1 顺时针），
     整条链路就是那条椭圆本身——环是圆的、点也在环上，才叫标准椭圆。 */
  const links = [];
  for(let i = 0; i < ORBIT_IDS.length; i++){
    const A = pts[ORBIT_IDS[i]], B = pts[ORBIT_IDS[(i + 1) % ORBIT_IDS.length]];
    links.push(`M ${A.x.toFixed(1)} ${A.y.toFixed(1)} A ${g.rx.toFixed(1)} ${g.ry.toFixed(1)} 0 0 1 ${B.x.toFixed(1)} ${B.y.toFixed(1)}`);
  }
  let core = coreSizeFor(w, h);
  core = Math.min(core, Math.max(84, (g.ry - s.h / 2 - 12) * 2));
  return {
    pts, coreX: g.cx, coreY: g.cy, coreSize: core, links,
    guide: `<ellipse class="orbit" data-gpu-anim="ring" cx="${g.cx.toFixed(1)}" cy="${g.cy.toFixed(1)}" rx="${g.rx.toFixed(1)}" ry="${g.ry.toFixed(1)}"/>`,
    closed: true, frame: g
  };
}

/* ---------- 手动 / 自定义：归一化坐标，任意形态 ---------- */
function ptFromNorm(id, w, h, s, src){
  const p = src[id];
  const sz = sizeOf(id, s);
  const m = marginFor(w, h) * 0.4;
  return {
    x: clamp(p.nx * w, sz.w / 2 + m, w - sz.w / 2 - m),
    y: clamp(p.ny * h, sz.h / 2 + m, h - sz.h / 2 - m),
    w: sz.w, h: sz.h, a: 0
  };
}
function relaxPts(pts, w, h, pin){
  const ids = Object.keys(pts), m = marginFor(w, h) * 0.4;
  for(let it = 0; it < 40; it++){
    let moved = false;
    for(let i = 0; i < ids.length; i++){
      for(let j = i + 1; j < ids.length; j++){
        const A = pts[ids[i]], B = pts[ids[j]];
        const dx = B.x - A.x, dy = B.y - A.y;
        const ox = (A.w + B.w) / 2 + 6 - Math.abs(dx);
        const oy = (A.h + B.h) / 2 + 6 - Math.abs(dy);
        if(ox <= 0 || oy <= 0) continue;
        const wa = ids[i] === pin ? 0 : 1, wb = ids[j] === pin ? 0 : 1;
        const tot = (wa + wb) || 0.5;
        if(ox < oy){
          const sgn = dx >= 0 ? 1 : -1;
          A.x -= sgn * ox * (wa / tot);
          B.x += sgn * ox * (wb / tot);
        }else{
          const sgn = dy >= 0 ? 1 : -1;
          A.y -= sgn * oy * (wa / tot);
          B.y += sgn * oy * (wb / tot);
        }
        moved = true;
      }
    }
    ids.forEach(id => {
      const q = pts[id];
      q.x = clamp(q.x, q.w / 2 + m, w - q.w / 2 - m);
      q.y = clamp(q.y, q.h / 2 + m, h - q.h / 2 - m);
    });
    if(!moved) break;
  }
}
/* 自定义默认布局（2.13.38）：与椭圆形态同一套椭圆比例（参考环线 805×289），
   5 个节点落在椭圆上，基角与椭圆形态 5 块板一致（18 / 90 / 162 / 234 / 306）；
   环心略低于中心块底部（rx×0.114），上弧藏在中心块后面。 */
function customRingGeo(g, s){
  /* 参考椭圆形态环线 805×289（rx:ry ≈ 2.79:1）；比 ellipseFrame 再放宽 9%，
     让上弧两侧的卡片避开中心块与「24.2 万」，同时不顶出舞台。 */
  const cap = (g.cx - s.w / 2 - 4) / 0.951;   /* 18°/162° 卡片右/左边缘留 4px */
  const rx = Math.min(g.rx * 1.09, cap);
  return {cx: g.cx, cy: g.cy + rx * 0.114, rx, ry: rx * 0.359};
}
function defaultCustomPts(w, h, s){
  const g = ellipseFrame(w, h, s);
  const r = customRingGeo(g, s);
  const pts = {};
  ORBIT_IDS.forEach((id, i) => {
    const a = (18 + i * 72) * Math.PI / 180;
    pts[id] = {nx: (r.cx + r.rx * Math.cos(a)) / w, ny: (r.cy + r.ry * Math.sin(a)) / h};
  });
  return pts;
}
function computeManual(w, h, s){
  const src = (mode === 'manual') ? manualPts : customPts;
  const g = ellipseFrame(w, h, s);
  /* 手动「复位」/ 无保存时：回到与自定义同一套椭圆默认布局（不再退回旧的圆润椭圆） */
  const fallback = defaultCustomPts(w, h, s);
  const use = src || fallback;
  const pts = {};
  ORBIT_IDS.forEach(id => { pts[id] = ptFromNorm(id, w, h, s, use[id] ? use : fallback); });
  relaxPts(pts, w, h, dragState ? dragState.id : '');
  const ring = ORBIT_IDS.map(id => [pts[id].x, pts[id].y]);
  let links, guide;
  if(mode === 'custom'){
    /* 自定义形态：中间环线 = 与椭圆形态同比例的完整椭圆（按节点参数角切弧，永远闭合） */
    const r = customRingGeo(g, s);
    const ringPts = ORBIT_IDS.map(id => {
      const p = pts[id];
      const a = Math.atan2((p.y - r.cy) / r.ry, (p.x - r.cx) / r.rx);
      return {a, x: r.cx + r.rx * Math.cos(a), y: r.cy + r.ry * Math.sin(a)};
    });
    links = ringPts.map((A, i) => {
      const B = ringPts[(i + 1) % ringPts.length];
      let d = B.a - A.a;
      while(d <= 0) d += Math.PI * 2;
      const large = d > Math.PI ? 1 : 0;
      return `M ${A.x.toFixed(1)} ${A.y.toFixed(1)} A ${r.rx.toFixed(1)} ${r.ry.toFixed(1)} 0 ${large} 1 ${B.x.toFixed(1)} ${B.y.toFixed(1)}`;
    });
    guide = `<ellipse class="orbit" data-gpu-anim="ring" cx="${r.cx.toFixed(1)}" cy="${r.cy.toFixed(1)}" rx="${r.rx.toFixed(1)}" ry="${r.ry.toFixed(1)}"/>`;
  }else{
    links = smoothSegs(ring, true);
    guide = `<path class="orbit" data-gpu-anim="ring" d="${links.join(' ')}"/>`;
  }
  return {
    pts, coreX: g.cx, coreY: g.cy, coreSize: coreSizeFor(w, h) * 0.8,
    links, guide,
    closed: true, frame: g
  };
}

/* ---------- 鱼骨（横向）：鱼头在左 · 6 个骨位沿中线等距交错 · 鱼尾在右 ----------
   定稿原型几何：
   · 头尾各留 ≥90px；6 个骨位等距（step）、上/下交错（72°）；
   · 卡片整卡旋转 72°，文字反向转回 0°（「文字严格水平」）；
   · 肋骨沿卡片长边（卡边贴线、不穿卡），越过卡片一小段后收一个圆点；
   · 第 6 位是空白卡，尾柄挂 T 占位。 */
function fishCardDims(step, yBudget){
  const aspect = BASE_H / BASE_W;
  let cw = clamp(step * 1.70, 60, BASE_W);
  let ch = cw * aspect;
  if(ch > yBudget){ ch = yBudget; cw = ch / aspect; }
  return {w: cw, h: ch};
}
function fishboneGeo(w, h){
  const m = marginFor(w, h);
  const HS = clamp(Math.min(w * 0.16, h * 0.30), 108, 236);   /* 鱼头直径 */
  const TL = clamp(w * 0.10, 64, 168);                        /* 鱼尾长 */
  const cy = h / 2;
  const headCx = m + HS / 2;
  const headRight = headCx + HS / 2 - 8;
  /* 2.21.30：中骨线（头右缘 → 尾根）再短 1/10；尾根/骨位/卡片/剪辑都按新的 span 重新均分 */
  const tailStartFull = w - m - TL;
  const spanFull = Math.max(180, tailStartFull - headRight);
  const span = spanFull * 0.9;
  const tailStart = headRight + span;
  const TW = clamp(span * 0.16, 52, 104);                     /* 尾柄 T 宽 */
  /* 定稿要求「头尾各留 ≥90px」：宽场景按 90px 硬保，窄场景按比例缩，避免挤爆骨位 */
  const gapH = span >= 560 ? 90 : clamp(span * 0.14, 34, 90);
  const gapT = span >= 560 ? 90 : clamp(span * 0.10, 20, 90);
  const step = Math.max(22, (span - gapH - gapT - TW - 18) / 5);
  const dims = fishCardDims(step, Math.max(52, (h / 2 - m) / 1.78));
  return {m, HS, TL, cy, headCx, headRight, tailStart, span, TW, gapH, gapT, step,
    cardW: dims.w, cardH: dims.h};
}
function computeFishbone(w, h){
  const g = fishboneGeo(w, h);
  const A = 72 * Math.PI / 180, cosA = Math.cos(A), sinA = Math.sin(A);
  const D = g.cardW * 1.13;
  const first = g.headRight + g.gapH;
  const pts = {};
  const sx = v => v.toFixed(1);
  const parts = [];
  /* 鱼头 / 鱼尾：逐字抄原型 deck-dark.html 的 fish-head / fish-tail 三条 path
     （fo 外轮廓 + fi1 / fi2 内轮廓），只做 translate+scale，不改曲线。 */
  const HEAD_PATHS = [
    ['os-fish fo', 'M 90.00,450.00 C 106.00,392.00 154.00,350.00 222.00,348.00 C 266.00,347.00 300.00,380.00 300.00,450.00 C 300.00,520.00 266.00,553.00 222.00,552.00 C 154.00,550.00 106.00,508.00 90.00,450.00 Z'],
    ['os-fish-in fi1', 'M 106.80,450.00 C 120.24,401.28 160.56,366.00 217.68,364.32 C 254.64,363.48 283.20,391.20 283.20,450.00 C 283.20,508.80 254.64,536.52 217.68,535.68 C 160.56,534.00 120.24,498.72 106.80,450.00 Z'],
    ['os-fish-in fi2', 'M 125.70,450.00 C 136.26,411.72 167.94,384.00 212.82,382.68 C 241.86,382.02 264.30,403.80 264.30,450.00 C 264.30,496.20 241.86,517.98 212.82,517.32 C 167.94,516.00 136.26,488.28 125.70,450.00 Z']
  ];
  const TAIL_PATHS = [
    ['os-fish fo', 'M 1185.00,420.00 C 1235.00,392.00 1290.00,362.00 1330.00,350.00 C 1350.00,344.00 1362.00,352.00 1356.00,374.00 C 1342.00,404.00 1322.00,424.00 1306.00,436.00 C 1294.00,441.00 1284.00,443.00 1280.00,450.00 C 1284.00,457.00 1294.00,459.00 1306.00,464.00 C 1322.00,476.00 1342.00,496.00 1356.00,526.00 C 1362.00,548.00 1350.00,556.00 1330.00,550.00 C 1290.00,538.00 1235.00,508.00 1185.00,480.00 Z'],
    ['os-fish-in fi1', 'M 1200.93,425.40 C 1241.93,402.44 1287.03,377.84 1319.83,368.00 C 1336.23,363.08 1346.07,369.64 1341.15,387.68 C 1329.67,412.28 1313.27,428.68 1300.15,438.52 C 1290.31,442.62 1282.11,444.26 1278.83,450.00 C 1282.11,455.74 1290.31,457.38 1300.15,461.48 C 1313.27,471.32 1329.67,487.72 1341.15,512.32 C 1346.07,530.36 1336.23,536.92 1319.83,532.00 C 1287.03,522.16 1241.93,497.56 1200.93,474.60 Z'],
    ['os-fish-in fi2', 'M 1218.63,431.40 C 1249.63,414.04 1283.73,395.44 1308.53,388.00 C 1320.93,384.28 1328.37,389.24 1324.65,402.88 C 1315.97,421.48 1303.57,433.88 1293.65,441.32 C 1286.21,444.42 1280.01,445.66 1277.53,450.00 C 1280.01,454.34 1286.21,455.58 1293.65,458.68 C 1303.57,466.12 1315.97,478.52 1324.65,497.12 C 1328.37,510.76 1320.93,515.72 1308.53,512.00 C 1283.73,504.56 1249.63,485.96 1218.63,468.60 Z']
  ];
  const hk = (g.HS / 210).toFixed(4);
  parts.push(`<g class="os-fish-head" transform="translate(${sx(g.headCx)} ${sx(g.cy)}) scale(${hk}) translate(-195 -450)">` +
    HEAD_PATHS.map(([cls, d]) => `<path class="${cls}" d="${d}"/>`).join('') +
    `<path class="os-fish-flow" d="${HEAD_PATHS[0][1]}"/>` + `</g>`);   /* 2.13.14：鱼头轮廓一圈流光 */
  const tk = (g.TL / 171).toFixed(4);
  const tailSpread = (arguments[2] && arguments[2].tailSpread) || 1;   /* 只放大张角，不改形状 */
  const tailInner = TAIL_PATHS.map(([cls, d]) => `<path class="${cls}" d="${d}"/>`).join('') +
    `<path class="os-fish-flow" d="${TAIL_PATHS[0][1]}"/>`;               /* 2.13.14：鱼尾轮廓一圈流光 */
  const tailWrap = tailSpread === 1 ? tailInner :
    `<g transform="translate(0 450) scale(1 ${tailSpread.toFixed(3)}) translate(0 -450)">${tailInner}</g>`;
  parts.push(`<g class="os-fish-tail"${tailSpread !== 1 ? ' data-spread="90"' : ''} transform="translate(${sx(g.tailStart)} ${sx(g.cy)}) scale(${tk}) translate(-1185 -450)">` + tailWrap + `</g>`);
  /* 脊骨：粗一号 + 青发光 + 流光段 */
  const spineD = `M ${sx(g.headRight)} ${sx(g.cy)} H ${sx(g.tailStart)}`;
  parts.push(`<path class="os-spine" d="${spineD}"/>`);
  parts.push(`<path class="os-spine-flow" d="${spineD}"/>`);
  /* 6 根肋骨 + 圆点 */
  for(let k = 0; k < 6; k++){
    const slot = first + k * g.step;
    const sy = (k % 2) === 0 ? -1 : 1;
    const dl = D + g.cardW / 2 + g.cardW * 0.24;
    const ex = slot + dl * cosA, ey = g.cy + sy * dl * sinA;
    const ribD = `M ${sx(slot)} ${sx(g.cy)} L ${sx(ex)} ${sx(ey)}`;
    parts.push(`<path class="os-rib" d="${ribD}"/>`);
    parts.push(`<path class="os-rib-flow" d="${ribD}" style="animation-delay:${(-(k * 0.6)).toFixed(2)}s"/>`);
    parts.push(`<circle class="os-dot" cx="${sx(ex)}" cy="${sx(ey)}" r="2.6"/>`);
  }
  /* 5 张业务卡：卡中心 = 肋骨线上 D + 半卡高的垂距 → 卡边贴线 */
  TRACK_IDS.forEach((id, k) => {
    const slot = first + k * g.step;
    const up = (k % 2) === 0;
    const sy = up ? -1 : 1;
    pts[id] = {
      x: slot + D * cosA - (g.cardH / 2) * sinA,
      y: g.cy + sy * (D * sinA + (g.cardH / 2) * cosA),
      w: g.cardW, h: g.cardH, a: 0, rot: up ? -72 : 72
    };
  });
  /* 第 6 位：口号卡（DOM 装饰卡，不算 .node；卡边同样贴线） */
  const blankSlot = first + 5 * g.step;
  const bx = blankSlot + D * cosA - (g.cardH / 2) * sinA;
  const by = g.cy + (D * sinA + (g.cardH / 2) * cosA);
  /* 尾柄占位（装饰）：2.13.10 改 1:2 竖长方形（宽:高=1:2），「剪辑」竖排 */
  const TW = g.TW;
  const boxW = Math.max(40, Math.round(TW * 0.54));
  const boxH = boxW * 2;
  const fsClip = boxW * (0.62 * 2 / 3);          /* 2.13.12：字号再缩 1/3（原 0.62×boxW） */
  const tx = blankSlot + (g.tailStart - blankSlot) * 0.5 + boxW / 2;  /* 2.13.12：整体右移半个框宽 */
  parts.push(`<g class="os-t" transform="translate(${sx(tx)} ${sx(g.cy)})">` +
    `<rect class="os-t-ghost" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxW * 0.16))}" transform="translate(2 2)"/>` +
    `<rect class="os-t-box" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxW * 0.16))}"/>` +
    `<rect class="os-t-flow" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxW * 0.16))}"/>` +
    `<text class="os-t-glyph" x="0" y="${sx(-boxH / 4)}" font-size="${sx(fsClip)}">剪</text>` +
    `<text class="os-t-glyph" x="0" y="${sx(boxH / 4)}" font-size="${sx(fsClip)}">辑</text>` +
    `</g>`);
  return {
    pts, coreX: g.headCx, coreY: g.cy, coreSize: Math.round(g.HS * 0.96),
    links: [], guide: parts.join(''), closed: false,
    cardW: g.cardW, cardH: g.cardH, fish: true,
    sloganCard: {x: bx, y: by, w: g.cardW, h: g.cardH, rot: 72},
    clip: {x: tx, y: g.cy, w: boxW, h: boxH},
    tailBase: {x: g.tailStart, y: g.cy, len: g.TL}
  };
}

/* ---------- 竖向鱼（窄屏 / 390）：头在上、尾在下，5 张卡左右交替 ----------
   取代旧「竖形方形网格」：一屏能看全，结构跟鱼骨同源（头 / 脊 / 肋骨 / 尾柄 T / 尾鳍）。 */
/* ---------- 竖向鱼 = 横向鱼骨整盘转 90°（2.13.17 主理人：删掉自写竖版，直接旋转横版） ----------
   在 (h×w) 的横向坐标系里算鱼骨，再把坐标 (x,y) 映射到 (w−y, x)；SVG 用 <g rotate(90)> 整组转。
   卡/口号/文字都靠各自的 --rot/--ctr 反向转回水平；剪辑框单独按竖排重画（不跟着转，避免「辑剪」反序）。 */
function computeVerticalFish(w, h){
  const L = computeFishbone(h, w, {tailSpread: 1.71});   /* 原尾形状不变，只把张角放到 90° */
  const map = (x, y) => ({x: w - y, y: x});
  const pts = {};
  Object.keys(L.pts).forEach(id => {
    const p = L.pts[id], m = map(p.x, p.y);
    pts[id] = {x: m.x, y: m.y, w: p.w, h: p.h, a: (p.a || 0) + Math.PI / 2, rot: (p.rot || 0) + 90};
  });
  const c = map(L.coreX, L.coreY);
  const guide = L.guide.replace(/<g class="os-t"[\s\S]*?<\/g>/, '');   /* 只摘剪辑框，尾巴保留原形状 */
  const cp = L.clip ? map(L.clip.x, L.clip.y) : {x: c.x, y: c.y};
  /* 2.18：竖向鱼的剪辑改横排 —— 剪左、辑右（2:1 横框） */
  const boxH = L.clip ? L.clip.w : 56, boxW = boxH * 2;
  const fsClip = boxH * 0.62;
  const sx = v => v.toFixed(1);
  const clip = `<g class="os-t" transform="translate(${sx(cp.x)} ${sx(cp.y)})">` +
    `<rect class="os-t-ghost" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxH * 0.22))}" transform="translate(2 2)"/>` +
    `<rect class="os-t-box" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxH * 0.22))}"/>` +
    `<rect class="os-t-flow" x="${sx(-boxW / 2)}" y="${sx(-boxH / 2)}" width="${sx(boxW)}" height="${sx(boxH)}" rx="${sx(Math.round(boxH * 0.22))}"/>` +
    `<text class="os-t-glyph" x="${sx(-boxW / 4)}" y="0" font-size="${sx(fsClip)}">剪</text>` +
    `<text class="os-t-glyph" x="${sx(boxW / 4)}" y="0" font-size="${sx(fsClip)}">辑</text>` +
    `</g>`;
  const sg = L.sloganCard ? Object.assign(map(L.sloganCard.x, L.sloganCard.y), {w: L.sloganCard.w, h: L.sloganCard.h, rot: L.sloganCard.rot + 90}) : null;
  return {
    pts, coreX: c.x, coreY: c.y, coreSize: L.coreSize,
    links: [], guide: `<g transform="translate(${sx(w)} 0) rotate(90)">${guide}</g>` + clip,
    closed: false, cardW: L.cardW, cardH: L.cardH, fish: true,
    sloganCard: sg, verticalFish: true, height: h
  };
}
function computeLayout(w, h, u){
  const s = sizesFor(u);
  const m = mode === 'custom' && !customPts ? 'ellipse' : mode;
  if(m === 'fishbone') return computeFishbone(w, h);
  if(m === 'vertical') return computeVerticalFish(w, h);
  if(m === 'manual' || m === 'custom') return computeManual(w, h, s);
  return computeEllipse(w, h, s);
}

/* ---------- 椭圆 = 线绘 3D 环形面板（2026-12-10 原型 line3d.html 移植） ----------
   几何：perspective 1500px · --R 345 · --depth 13 · 6 槽 base=-30+i*60 · rotateX -26°。
   缩放：k = clamp(0.6, min(w/900, h/640), 1.25)，所有 px 参数按 k 走，容器一变整盘等比缩。 */
let osRy = 0, osRx = -20;   /* 2.13.6：默认俯视 -20°（billboard 反抵消用同一值） */
/* 2.13.4 几何参数（调试钩子可改，便于一次性调平衡） */

/* 2026-12-10 2.13.4：顺时针自转（72s/圈，5°/s）；左下「旋转」开关默认开；
   2.21.5：悬停不再暂停（鼠标压在节点面板上仍可点、仍转），只有拖拽旋转时才暂停。 */
let osSpin = 0, spinOn = true, spinRaf = 0, spinLast = 0;
const SPIN_DEG_PER_SEC = 5;
function spinStep(ts){
  spinRaf = 0;
  /* Qoder 模式：2D 自转停表——Qoder 有自己的外壳环绕开关（#btnSpin），
     两套动画同时跑等于白烧 GPU。切回其他模式时由 setMode 重新点火。 */
  if(mode === 'qoder') return;
  /* 只暂停「正在拖拽旋转」；悬停节点/舱窗打开都不停 */
  if(!spinOn || (typeof osDrag !== 'undefined' && osDrag && osDrag.moved)){
    spinLast = ts; if(spinOn) spinRaf = requestAnimationFrame(spinStep); return;
  }
  if(!spinLast) spinLast = ts;
  const dt = Math.min(120, ts - spinLast);
  spinLast = ts;
  /* 顺时针：前弧的板往左走 = 角度递减 */
  osSpin -= SPIN_DEG_PER_SEC * dt / 1000;
  if(osSpin <= -360) osSpin += 360;
  applyOsView();
  spinRaf = requestAnimationFrame(spinStep);
}
document.addEventListener('visibilitychange', function(){
  if(document.hidden){
    if(spinRaf){ cancelAnimationFrame(spinRaf); spinRaf = 0; }
  }else if(spinOn && !spinRaf){ spinLast = 0; spinRaf = requestAnimationFrame(spinStep); }
});
/* 2.13.35：流光开关（默认开；localStorage 记忆；只影响鱼骨/竖向鱼的流光） */
let flowOn = true;
const FLOW_KEY = 'photoStudioDeckFlow';
try{ const v = storageGet(FLOW_KEY); if(v === '0') flowOn = false; }catch(e){}
function setFlow(on){
  flowOn = !!on;
  document.body.classList.toggle('flow-off', !flowOn);
  try{ storageSet(FLOW_KEY, flowOn ? '1' : '0'); }catch(e){}
  const btn = document.getElementById('flowBtn');
  if(btn){
    btn.classList.toggle('on', flowOn);
    btn.setAttribute('aria-pressed', flowOn ? 'true' : 'false');
    btn.textContent = flowOn ? '✦ 流光' : '○ 流光';
    btn.title = flowOn ? '流光开（鱼头 / 脊骨 / 肋骨 / 剪辑 / 口号卡）· 点一下关闭' : '流光已关 · 点一下打开';
  }
}
function setSpin(on){
  spinOn = !!on;
  try{ if(spinOn && !spinRaf) spinLast = 0, spinRaf = requestAnimationFrame(spinStep); }catch(e){}
  const btn = document.getElementById('spinBtn');
  if(btn){
    btn.classList.toggle('on', spinOn);
    btn.setAttribute('aria-pressed', spinOn ? 'true' : 'false');
    btn.textContent = spinOn ? '⟳ 旋转' : '⏸ 已暂停';
    btn.title = spinOn ? '顺时针自转中（72 秒/圈）· 点一下暂停' : '已暂停自转 · 点一下继续';
  }
  applyOsView();
}
/* 视角自适应：环转任意 ry/rx 后，用解析投影算「环+板」在屏幕上的最大占位，
   写 --os-scale 等比缩到容器内 —— 拖到 45° / -40° 也不会把板甩出画面。
   （取样 36 个环上点：先 Ry(ry) 再 Rx(rx)，再按 perspective 4200 做透视放大。） */
function osFitScale(w, h){
  const R = parseFloat(scene.style.getPropertyValue('--os-r')) || 0;
  if(!R || !w || !h) return 1;
  const RX = R, RZ = R, D = 4200;   /* 2.13.4：圆环（旋转不变形），俯视 13° 自然呈椭圆环带 */
  const cr = Math.cos(osRy * Math.PI / 180), sr = Math.sin(osRy * Math.PI / 180);
  const cp = Math.cos(osRx * Math.PI / 180), sp = Math.sin(osRx * Math.PI / 180);
  const cw = parseFloat(scene.style.getPropertyValue('--os-nw')) || 176;
  const ch = parseFloat(scene.style.getPropertyValue('--os-nh')) || 184;
  let maxX = 0, maxY = 0;
  for(let i = 0; i < 36; i++){
    const th = i * 10 * Math.PI / 180;
    const x0 = RX * Math.sin(th), z0 = RZ * Math.cos(th);
    const x1 = x0 * cr + z0 * sr, z1 = -x0 * sr + z0 * cr;
    const y2 = -z1 * sp, z2 = z1 * cp;
    const mag = D / Math.max(1, D - z2);
    maxX = Math.max(maxX, Math.abs(x1 * mag) + cw * mag / 2);
    maxY = Math.max(maxY, Math.abs(y2 * mag) + ch * mag / 2);
  }
  /* 6% 安全边（板面是矩形，环上取样点到板的角还有距离）*/
  const mx = maxX * 1.06, my = maxY * 1.06;
  const fit = Math.min(1, (w - 16) / (2 * mx), (h * 0.485 - 8) / Math.max(1, my), (h * 0.515 - 8) / Math.max(1, my));
  /* 中心三组（想是问题 | $ + 24.2 万 | 做是答案）总宽也要能放下 */
  const rowNeed = 2 * (214 + 2 * 150) * (R / 520);   /* 约 = 中心行宽（按 R 比例） */
  return Math.min(fit, Math.max(0.4, (w - 24) / Math.max(1, rowNeed)));
}
/* 板面深度衰减：转到背面时不消失，只淡到 45% + 轻微缩小（仍 billboard、仍可读） */
/* 2.13.8 性能：节点与 beam 只查一次；深度淡出每 3 帧算一次（自转 5°/s，肉眼看不出跳） */
let osNodeCache = null, osBeamCache = null, osFadeTick = 0;
function osDepthFade(force){
  if(!osNodeCache){
    osNodeCache = ORBIT_IDS.map(id => nodesEl.querySelector('.node[data-id="' + id + '"]'));
    osBeamCache = ORBIT_IDS.map((_, i) => Array.from(nodesEl.querySelectorAll('.os3d-beams [data-i="' + i + '"]')));
  }
  if(!force && (osFadeTick++ % 3) !== 0) return;
  const yaw = osRy + osSpin;
  const w = layoutW || scene.clientWidth, h = layoutH || scene.clientHeight;
  const cw = parseFloat(scene.style.getPropertyValue('--os-center-w')) || 0;
  const bw = parseFloat(scene.style.getPropertyValue('--os-nw')) || 0;
  const R = parseFloat(scene.style.getPropertyValue('--os-r')) || 0;
  for(let i = 0; i < ORBIT_IDS.length; i++){
    const el = osNodeCache[i];
    if(!el) continue;
    const th = (OS3D_BASES[i] - yaw) * OS_RAD;
    const t = Math.sin(th);
    let a = 0.50 + 0.50 * ((t + 1) / 2);
    const sc = 0.92 + 0.08 * ((t + 1) / 2);
    if(t < 0 && Math.abs(R * Math.cos(th)) < (cw + bw) / 2) a *= 0.75;
    el.style.setProperty('--os-o', a.toFixed(3));
    el.style.setProperty('--os-dn', sc.toFixed(3));
    (osBeamCache[i] || []).forEach(g => { g.style.opacity = a.toFixed(3); });
  }
}
function applyOsView(){
  const yaw = osRy + osSpin;                   /* 用户拖拽角 + 自动自转角 = 世界偏航 */
  nodesEl.style.setProperty('--os-ry', yaw.toFixed(2) + 'deg');
  nodesEl.style.setProperty('--os-tilt', osRx.toFixed(2) + 'deg');
  /* billboard 需要反抵消 pitch —— 单独的 --os-rx 给板/中心块用 */
  nodesEl.style.setProperty('--os-rx', osRx.toFixed(2) + 'deg');
  /* 2.13.8：dataset 只在不相等时写，避免每帧触发属性变更观察者与样式重算 */
  const ds = document.documentElement.dataset;
  const ryS = osRy.toFixed(2), spS = osSpin.toFixed(2);
  if(ds.osRy !== ryS) ds.osRy = ryS;
  if(ds.osSpin !== spS) ds.osSpin = spS;
  osDepthFade(false);
  scene.style.setProperty('--os-scale', '1');   /* 2.13.6：不再整盘自动缩（缩了 R 就白改），装不下由档位解算夹住 */
}
function resetOsView(){ osRy = 0; osRx = -OS_PITCH; osSpin = 0; applyOsView(); }
function layout3D(w, h){
  /* 2.13.6：所有尺寸由「舞台 + 三组档位」解算；不再自动整盘缩放（那会让改 R 等于没改）。
     单位 u 跟舞台走（1440×900 实测舞台 964×729 = 设计基准，u=1）。 */
  const u = osUnit(w, h);
  const cx = w / 2, cy = h * OS_CY_RATIO;
  const res = osResolveTrim(w, h, u, cx, cy);
  osTrimResolved = res;
  const icon = OS_ICON_STEPS[res.icon - 1], text = OS_TEXT_STEPS[osTrim.text - 1];
  const bw = OS_BOARD_W * icon * u, bh = OS_BOARD_H * icon * u;
  const dReq = OS_RING_STEPS[res.ring - 1] * w;
  const R = Math.min(dReq / 2, osMaxRadius(w, h, cx, cy, bw, bh));
  const dEff = 2 * R;
  const M = osCenterMetrics(dEff, text, u);
  const fs = (v) => (v * text * u).toFixed(1) + 'px';
  const set = (n, v) => scene.style.setProperty(n, v);
  set('--os-k', u.toFixed(3));
  set('--os-r', R.toFixed(1) + 'px');
  set('--os-ring', R.toFixed(1) + 'px');          /* 基座外环半径（轨道/平台同源） */
  set('--os-nw', bw.toFixed(1) + 'px');
  set('--os-nh', bh.toFixed(1) + 'px');
  set('--os-depth', (10 * u).toFixed(1) + 'px');
  set('--os-ico', (30 * icon * u).toFixed(1) + 'px');
  set('--os-tilt', (-OS_PITCH).toFixed(2) + 'deg');
  set('--os-rx', (-OS_PITCH).toFixed(2) + 'deg');
  set('--os-cy', cy.toFixed(1) + 'px');
  set('--os-core-h', M.dH.toFixed(1) + 'px');
  set('--os-core-w', M.dW.toFixed(1) + 'px');
  set('--os-center-w', M.w.toFixed(1) + 'px');
  set('--os-center-gap', OS_CENTER_GAP.toFixed(1) + 'px');
  set('--os-fs-core', M.dH.toFixed(1) + 'px');
  set('--os-fs-label', fs(OS_FONTS.nm));
  set('--os-fs-value', fs(OS_FONTS.kpi));
  set('--os-fs-idx', fs(OS_FONTS.idx));
  set('--os-fs-sub', fs(OS_FONTS.en));
  set('--os-fs-slogan', fs(OS_FONTS.slogan));
  set('--os-fs-amount', fs(OS_FONTS.money));
  set('--os-fs-center-label', fs(9));
  set('--u', u.toFixed(3));
  set('--core', (220 * u * icon).toFixed(1) + 'px');
  set('--core-x', cx.toFixed(1) + 'px');
  set('--core-y', cy.toFixed(1) + 'px');
  /* 板位：等角 72° 落在环上，(x,z) = R(cosβ, sinβ)，y=0（板底边贴环面） */
  const slots = nodesEl.querySelectorAll('.os3d-slot');
  slots.forEach((slot, i) => {
    const b = OS3D_BASES[i] * OS_RAD;
    slot.style.setProperty('--os-x', (R * Math.cos(b)).toFixed(2) + 'px');
    slot.style.setProperty('--os-z', (R * Math.sin(b)).toFixed(2) + 'px');
    slot.style.setProperty('--os-sl-y', '0px');
  });
  set('--os-rz', R.toFixed(1) + 'px');
  scene.style.removeProperty('--nw');
  scene.style.removeProperty('--nh');
  applyOsView();
  osSyncTrimUI();
  osMarkTrimLimits(w, h);
  /* 近似 2D 坐标：手动模式从这里起拖 / 深链定位有落点（真位置由 CSS 3D transform 决定） */
  const pts = {};
  ORBIT_IDS.forEach((id, i) => {
    const b = OS3D_BASES[i] * OS_RAD;
    pts[id] = {x: cx + R * Math.cos(b), y: cy + R * Math.sin(b) * Math.sin(OS_PITCH * OS_RAD), w: bw, h: bh, a: 0, rot: 0};
  });
  return {pts, coreX: cx, coreY: cy, coreSize: M.dH, links: [], guide: '',
    closed: false, is3d: true, frame: {cx, cy, rx: w / 2, ry: h / 2}};
}

/* 自定义模式：中间资金块沿用椭圆同一套尺寸 / 字号 / 间距（2.13.33）
   同一视口下 --os-* 与 layout3D 算出的一致，所以「$ + 想是问题/做是答案 + ¥金额 + 金标」
   和椭圆完全一样；这里只写变量，不碰自定义的卡片坐标。 */
function osCenterVars(w, h){
  const u = osUnit(w, h), cx = w / 2, cy = h * OS_CY_RATIO;
  const res = osResolveTrim(w, h, u, cx, cy);
  const icon = OS_ICON_STEPS[res.icon - 1], text = OS_TEXT_STEPS[osTrim.text - 1];
  const bw = OS_BOARD_W * icon * u, bh = OS_BOARD_H * icon * u;
  const dReq = OS_RING_STEPS[res.ring - 1] * w;
  const R = Math.min(dReq / 2, osMaxRadius(w, h, cx, cy, bw, bh));
  const M = osCenterMetrics(2 * R, text, u);
  const fs = (v) => (v * text * u).toFixed(1) + 'px';
  const set = (n, v) => scene.style.setProperty(n, v);
  set('--os-k', u.toFixed(3));
  set('--os-depth', (10 * u).toFixed(1) + 'px');
  set('--os-fs-core', M.dH.toFixed(1) + 'px');
  set('--os-core-w', M.dW.toFixed(1) + 'px');
  set('--os-core-h', M.dH.toFixed(1) + 'px');
  set('--os-center-w', M.w.toFixed(1) + 'px');
  set('--os-center-gap', OS_CENTER_GAP.toFixed(1) + 'px');
  set('--os-fs-slogan', fs(OS_FONTS.slogan));
  set('--os-fs-amount', fs(OS_FONTS.money));
  set('--os-fs-value', fs(OS_FONTS.kpi));
}

/* ---------- 渲染：位置 → CSS 变量、核心、连线 ---------- */
function renderEdges(res){
  /* 2026-12-09 03:50 外环修复：引导环 .orbit（虚线流动）必须画在实线底 .edge.base 之上，
     否则 1px/16% 的虚线被 1.2px/30% 的实线完全冲淡（实测环带对比 0.07/255 ≈ 看不见）。
     顺序：glow → base → guide(.orbit) → flow(亮色流动点) → act-dot。 */
  let under = '';
  let flow = '';
  res.links.forEach((d, i) => {
    under += `<path class="edge glow" data-i="${i}" d="${d}"/><path class="edge base" data-i="${i}" d="${d}"/>`;
    flow += `<path class="edge flow" data-i="${i}" d="${d}"/>`;
    const A = res.pts[ORBIT_IDS[i]];
    if(A) flow += `<circle class="act-dot" data-ad="${i}" r="2.2" cx="${A.x.toFixed(1)}" cy="${A.y.toFixed(1)}"/>`;
  });
  edgesEl.innerHTML = under + (res.guide || '') + flow;
}
function layout(){
  layoutCount++;
  /* Qoder：整块舞台交给独立 iframe，2D 几何一行都不算（避免在 0 尺寸场景上做无意义布局） */
  if(mode === 'qoder'){
    ensureQoder(); updateBadge(); centerModeBar();
    /* 重新进入 Qoder 也默认自动环绕（iframe 未就绪时重试几次） */
    (function spinOn(tries){
      const w = qoderWin();
      qoderDataMsg(dataOn);
      if(w && w.CreationOS && w.CreationOS.setSpin){ try{ w.CreationOS.setSpin(true); }catch(e){} return; }
      if(tries > 0) setTimeout(function(){ spinOn(tries - 1); }, 250);
    })(12);
    return;
  }
  const w = scene.clientWidth, h = scene.clientHeight;
  if(!w || !h) return;
  layoutW = w; layoutH = h;

  /* 1) 基准 UI 单位：跟短边走，限制在可读区间；zoom 只做轻微推拉 */
  let u = clamp(0.74, Math.min(w / 1000, h / 560), 1.9) * zoom;
  const geoMode = mode === 'fishbone' || mode === 'vertical';
  if(geoMode){
    /* 鱼骨 / 竖向鱼：卡片尺寸由几何预算反推（骨位 step / 两列宽度 / 高度预算），
       字号只跟卡片走；zoom 仍可微调。 */
    const probe = mode === 'fishbone' ? computeFishbone(w, h) : computeVerticalFish(w, h);
    u = clamp(0.62, Math.min(probe.cardW / BASE_W, probe.cardH / BASE_H) * 1.04, 1.25) * zoom;
    u = clamp(0.62, u, 1.35);
  }

  /* 2) 碰撞收敛：椭圆(3D) / 鱼骨 / 竖向鱼的坐标由几何决定，数学上不重叠，跳过 */
  let res = null;
  const is3d = mode === 'ellipse';
  if(is3d){
    res = layout3D(w, h);
    u = parseFloat(scene.style.getPropertyValue('--u')) || u;
  }else if(mode === 'manual' || mode === 'custom'){
    /* 手动 / 自定义：卡片尺寸沿用椭圆自适应结果，拖拽过程不再缩卡 */
    let uu = u;
    for(let i = 0; i < 22; i++){
      if(minGapOf(computeEllipse(w, h, sizesFor(uu)).pts) >= 9 || uu <= 0.52) break;
      uu *= 0.955;
    }
    u = uu;
    res = computeLayout(w, h, u);
    /* 自定义：中间块与椭圆同一套尺寸/字号（2.13.33） */
    if(mode === 'custom' || mode === 'manual') osCenterVars(w, h);
  }else if(geoMode){
    res = computeLayout(w, h, u);
  }else{
    for(let i = 0; i < 22; i++){
      res = computeLayout(w, h, u);
      if(minGapOf(res.pts) >= 9) break;
      if(u <= 0.52) break;
      u *= 0.955;
    }
  }
  if(!res) return;
  layoutU = u;
  world3d.style.height = '';
  const frame = res.frame || {cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2};
  orbit = {cx: frame.cx, cy: frame.cy, rx: frame.rx, ry: frame.ry};

  /* 3) 一次性写入 CSS 变量（只改 compositor 属性） */
  scene.style.setProperty('--u', u.toFixed(4));
  /* 2.13.26：关键字统一字号 —— 按横向鱼骨的 u 算 16.8px 基数（原 21px 的 80%），横向/竖向同值 */
  let kwU = u;
  if(mode === 'fishbone' || mode === 'vertical'){
    const fb = computeFishbone(w, h);
    kwU = clamp(0.62, Math.min(fb.cardW / BASE_W, fb.cardH / BASE_H) * 1.04, 1.25) * zoom;
  }
  const KW_PX = 16.8 * kwU;
  scene.style.setProperty('--kw', KW_PX.toFixed(2) + 'px');
  scene.style.setProperty('--core', res.coreSize + 'px');
  scene.style.setProperty('--core-x', res.coreX.toFixed(1) + 'px');
  scene.style.setProperty('--core-y', res.coreY.toFixed(1) + 'px');
  if(res.cardW){
    scene.style.setProperty('--nw', res.cardW.toFixed(2) + 'px');
    scene.style.setProperty('--nh', res.cardH.toFixed(2) + 'px');
  }else{
    scene.style.removeProperty('--nw');
    scene.style.removeProperty('--nh');
  }

  const ys = Object.keys(res.pts).map(k => res.pts[k].y);
  const minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
  Object.keys(res.pts).forEach(id => {
    const p = res.pts[id];
    geo[id] = {x: p.x, y: p.y, w: p.w, h: p.h, a: p.a || 0, rot: p.rot || 0};
    const el = nodesEl.querySelector(`[data-id="${id}"]`);
    if(!el) return;
    if(is3d){ el.dataset.depth = '0.5'; return; }   /* 3D 位置由 slot transform 决定 */
    const t = maxY > minY ? (p.y - minY) / (maxY - minY) : 0.5;
    el.style.setProperty('--x', p.x.toFixed(2) + 'px');
    el.style.setProperty('--y', p.y.toFixed(2) + 'px');
    el.style.setProperty('--rot', (p.rot || 0) + 'deg');
    el.style.setProperty('--ctr', (-(p.rot || 0)) + 'deg');
    /* 2.13.27：竖向鱼 5 张卡的文字向脊骨中线偏移半个字（屏幕水平方向） */
    if(mode === 'vertical'){
      /* 2.13.30：文字整体再向上移 15%（按卡高），同时保留向中线半字 */
      const sgn = (p.x < res.coreX) ? 1 : -1;
      const sx = sgn * (KW_PX / 2);
      const sy = -0.15 * (res.cardH || 0);
      const rad = (p.rot || 0) * Math.PI / 180;
      el.style.setProperty('--tsx', (sx * Math.cos(rad) + sy * Math.sin(rad)).toFixed(2) + 'px');
      el.style.setProperty('--tsy', (-sx * Math.sin(rad) + sy * Math.cos(rad)).toFixed(2) + 'px');
    }else{
      el.style.removeProperty('--tsx'); el.style.removeProperty('--tsy');
    }
    el.style.setProperty('--sc', '1');
    el.style.zIndex = String(6 + Math.round(t * 6));
    el.dataset.depth = t.toFixed(2);
  });
  /* 鱼骨第 6 张口号卡：位置 / 旋转跟其他卡同一套（贴线、文字水平） */
  const fsc = nodesEl.querySelector('.fish-slogan-card');
  if(fsc){
    if(res.sloganCard){
      fsc.dataset.on = '1';
      fsc.style.setProperty('--x', res.sloganCard.x.toFixed(2) + 'px');
      fsc.style.setProperty('--y', res.sloganCard.y.toFixed(2) + 'px');
      fsc.style.setProperty('--rot', res.sloganCard.rot + 'deg');
      fsc.style.setProperty('--ctr', (-res.sloganCard.rot) + 'deg');
    }else{
      fsc.dataset.on = '0';
    }
  }
  edgesEl.setAttribute('viewBox', `0 0 ${w} ${res.height || h}`);
  renderEdges(res);
  centerModeBar();
  document.body.classList.toggle('compact', w < 760 || h < 500);
  document.body.classList.toggle('tiny', w < 600 || h < 420);
  document.body.classList.toggle('portrait', h > w * 1.05);
  updateBadge();
  updateModeTag();
}

/* 合批：一次 rAF 只量一次、写一次，缩放过程不抖动 */
let rafId = 0;
function scheduleLayout(){
  if(rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; layout(); });
}
const ro = new ResizeObserver(scheduleLayout);
ro.observe(scene);

/* ================= 视口徽标 / 全屏 ================= */
const viewportText = document.getElementById('viewportText');
const viewportTag = document.getElementById('viewportTag');
function modeName(){
  if(document.body.classList.contains('list-mode')) return '列表';
  if(window.innerWidth < 980) return '紧凑';
  if(window.innerWidth < 1120) return '双栏';
  return '三栏';
}
function centerModeBar(){
  const bar = document.getElementById('modeBar');
  if(!bar) return;
  const cockpit = document.querySelector('.cockpit');
  const qstage = document.querySelector('.qoder-stage');
  const stage = document.querySelector('.stage');
  let target = null;
  if(cockpit && cockpit.getClientRects().length && cockpit.clientWidth > 0) target = cockpit;
  else if(qstage && qstage.getClientRects().length && qstage.clientWidth > 0) target = qstage;
  else target = stage;
  if(!target) return;
  const r = target.getBoundingClientRect();
  if(!r.width || !r.height) return;
  /* 2.21.19：所有形态固定同一位置——左右按驾驶舱居中；上下 = 左栏「数据底座」栏头线。
     2D 形态直接量 .rail-head 并缓存偏移；Qoder 栏隐藏时用同一偏移，保证位置不跳。 */
  const railHead = cockpit && cockpit.clientWidth > 0 ? cockpit.querySelector('.rail-left .rail-head') : null;
  let cy;
  if(railHead && railHead.getClientRects().length){
    const rh = railHead.getBoundingClientRect();
    cy = rh.top + rh.height / 2;
    window.__railLineOffset = cy - r.top;
  }else if(typeof window.__railLineOffset === 'number'){
    cy = r.top + window.__railLineOffset;
  }else{
    cy = r.top + 37;
  }
  /* 2.21.22：在 2.21.20「顶部贴住上边框」的基础上，再下移一个形态条自身的高度 */
  bar.style.left = (r.left + r.width / 2).toFixed(1) + 'px';
  bar.style.top = (r.top + 2).toFixed(1) + 'px';
}
window.addEventListener('resize', centerModeBar);
function updateBadge(){
  if(!viewportText) return;
  const w = window.innerWidth, h = window.innerHeight;
  const density = document.body.classList.contains('compact') ? ' · 紧凑卡' : '';
  /* [cockpit v1.0.0] 顶栏产品版本：与 package.json 同步，避免界面停在旧版本号 */
  viewportText.textContent = `自适应 · ${w}×${h} · ${modeName()} · ${MODE_LABEL[mode]}${density} · v2.21.31`;
  if(viewportTag){
    viewportTag.classList.toggle('compact', document.body.classList.contains('compact'));
    viewportTag.classList.toggle('list', document.body.classList.contains('list-mode'));
  }
}
function toggleStageFullscreen(){
  const d = document;
  if(!d.fullscreenElement){
    const p = d.documentElement.requestFullscreen ? d.documentElement.requestFullscreen() : null;
    if(p && p.catch) p.catch(() => toast('全屏被浏览器拦截；请直接按 F11 / ⌃⌘F'));
  }else{
    if(d.exitFullscreen) d.exitFullscreen();
  }
}
const fsStageBtn = document.getElementById('fsStageBtn');
if(fsStageBtn) fsStageBtn.addEventListener('click', () => {
  if(mode === 'qoder'){
    const w = qoderWin();
    if(w && w.CreationOS && w.CreationOS.toggleFullscreen) w.CreationOS.toggleFullscreen();
    return;
  }
  toggleStageFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  if(fsStageBtn) fsStageBtn.textContent = document.fullscreenElement ? '⛶ 退出' : '⛶ 全屏';
  /* 全屏状态回传 Qoder 外壳，让左下「全屏」按钮文案同步 */
  try {
    const f = document.getElementById('qoderFrame');
    if(f && f.contentWindow) f.contentWindow.postMessage({ __qoderHost: true, type: 'fullscreen', on: !!document.fullscreenElement }, '*');
  } catch(e) {}
  scheduleLayout();
  setTimeout(updateBadge, 60);
});

/* ================= 缩放 / 复位 ================= */
const zoomLabel = document.getElementById('zoomLabel');
function qoderWin(){
  const f = document.getElementById('qoderFrame');
  return f && f.contentWindow;
}
function setZoom(v){
  /* 2026-12-10 主理人：所有形态统一 80%–130%（原 85–115 只在 Qoder 外） */
  zoom = clamp(0.80, Math.round(v * 100) / 100, 1.30);
  if(zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + '%';
  if(mode === 'qoder'){
    const w = qoderWin();
    if(w && w.CreationOS && w.CreationOS.setZoom){
      const p = w.CreationOS.setZoom(zoom * 100);
      if(typeof p === 'number' && isFinite(p)){
        zoom = p / 100;
        if(zoomLabel) zoomLabel.textContent = p + '%';
      }
    }
    return;
  }
  layout();
}
document.getElementById('zoomOutBtn').addEventListener('click', () => setZoom(zoom - 0.05));
document.getElementById('zoomInBtn').addEventListener('click', () => setZoom(zoom + 0.05));
document.getElementById('resetViewBtn').addEventListener('click', () => {
  setZoom(1);
  if(mode === 'qoder'){
    const w = qoderWin();
    if(w && w.CreationOS && w.CreationOS.resetView) w.CreationOS.resetView();
    toast('已复位视角 · 100%');
    return;
  }
  resetOsView();
  if(dialog.classList.contains('on')) closeDialog();
  toast('已复位视角 · 100%');
});

/* ================= 舱窗（沿用 2.4 的 4 标签结构） ================= */
const dialog = document.getElementById('dialog');
const backdrop = document.getElementById('backdrop');
const bodyEl = document.getElementById('dlgBody');
let current = null, currentTab = 'overview', lastFocus = null;
let statusFilter = 'all';
let query = '';

function pillClass(t){ return t === 'red' ? 'red' : t === 'amber' ? 'amber' : t === 'green' ? 'green' : 'cyan'; }
function tagFor(s){
  if(/逾期|超期|超\s*\d|沉默|冲突|缺|限流|未/.test(s)) return 'red';
  if(/待|等|空档|排队/.test(s)) return 'amber';
  if(/已|完成|达标|定|交付/.test(s)) return 'green';
  return 'muted';
}
function visibleRows(m){
  return (m.rows || []).map((r, i) => ({r, i})).filter(({r}) => {
    if(query && !r.some(c => String(c).toLowerCase().includes(query))) return false;
    if(statusFilter !== 'all' && tagFor(r[r.length - 1]) !== statusFilter) return false;
    return true;
  });
}
function filtersHTML(m){
  const counts = {red:0, amber:0, green:0};
  (m.rows || []).forEach(r => { const t = tagFor(r[r.length - 1]); if(t in counts) counts[t]++; });
  const total = (m.rows || []).length, shown = visibleRows(m).length;
  const defs = [['all','全部',total],['red','需处理',counts.red],['amber','待定',counts.amber],['green','正常',counts.green]];
  return `<div class="filters">
    ${defs.map(([f, label, n]) => `<button class="fchip ${statusFilter === f ? 'on' : ''}" data-f="${f}" aria-pressed="${statusFilter === f}"><span class="d"></span>${label}<b>${n}</b></button>`).join('')}
    <span class="rcount" id="rcount">显示 ${shown} / ${total} 条</span>
  </div>`;
}
function tableHTML(m, limit, withAct){
  const all = visibleRows(m);
  const rows = limit ? all.slice(0, limit) : all;
  const cols = (m.cols || []).length + (withAct ? 1 : 0);
  const head = (m.cols || []).map((c, i) => `<th class="${i === 1 || i === 2 ? 'num' : ''}">${c}</th>`).join('') + (withAct ? `<th class="col-act">处理</th>` : '');
  if(!rows.length) return `<table><thead><tr>${head}</tr></thead><tbody><tr><td colspan="${cols}"><div class="empty">当前筛选下没有记录</div></td></tr></tbody></table>`;
  return `<table><thead><tr>${head}</tr></thead>
  <tbody>${rows.map(({r, i}) => {
    const cells = r.map((c, j) => j === r.length - 1
      ? `<td><span class="tag ${tagFor(c)}">${c}</span></td>`
      : `<td class="${j === 1 || j === 2 ? 'num' : ''}">${c}</td>`).join('');
    const act = withAct ? `<td class="col-act"><button class="rowact" data-row="${i}" title="打开工作台对应面板处理（驾驶舱只读）">处理</button></td>` : '';
    return `<tr>${cells}${act}</tr>`;
  }).join('')}</tbody></table>`;
}
function chartHTML(values, unit, kind, labelsIn){
  const W = 360, H = 190, padL = 6, padR = 6, padT = 12, padB = 24;
  const max = Math.max(...values, 1);
  const n = values.length;
  const bw = (W - padL - padR) / Math.max(1, n);
  let g = '';
  for(let i = 0; i <= 3; i++){
    const y = padT + (H - padT - padB) * i / 3;
    g += `<line class="grid" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"/>`;
  }
  if(kind === 'line'){
    const pts = values.map((v, i) => [padL + bw * (i + .5), padT + (H - padT - padB) * (1 - v / max)]);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const area = `M ${pts[0][0]} ${H - padB} ` + pts.map(p => `L ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ') + ` L ${pts[n - 1][0]} ${H - padB} Z`;
    g += `<defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--cyan)" stop-opacity=".28"/><stop offset="1" stop-color="var(--cyan)" stop-opacity="0"/></linearGradient></defs>`;
    g += `<path d="${area}" fill="url(#ag)"/><path d="${d}" class="chart-line"/>`;
    pts.forEach(p => { g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.2" class="chart-dot"/>`; });
  }else{
    values.forEach((v, i) => {
      const hh = (H - padT - padB) * (v / max);
      const x = padL + bw * i + bw * .22, y = H - padB - hh, ww = bw * .56;
      g += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${ww.toFixed(1)}" height="${hh.toFixed(1)}" rx="1.5" class="chart-bar"/>`;
      g += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${ww.toFixed(1)}" height="1.5" class="chart-bar-top"/>`;
    });
  }
  const labels = (labelsIn && labelsIn.length ? labelsIn : ['1','2','3','4','5','6','7','8']);
  labels.forEach((l, i) => { g += `<text x="${padL + bw * (i + .5)}" y="${H - 8}" text-anchor="middle">${l}</text>`; });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${unit ? unit + ' ' : ''}近 8 期趋势">${g}</svg>`;
}
function kpisHTML(m){
  return (m.kpis || []).map(k => `<div class="kpi-cell"><label>${k[2]}</label><div class="v"><b>${k[0]}</b><i>${k[1]}</i></div><div class="m">${k[3] || ''}</div></div>`).join('');
}
function tabHTML(tab){
  const m = MODULES[current];
  const shown = visibleRows(m).length;
  const vals = (m.chart && m.chart.length) ? m.chart : [0];
  if(tab === 'overview'){
    /* 附加面板（目前只有「运营」的微信客资速览）：全宽放在两栏下面，不改两栏结构 */
    const side = m.side ? `<section class="pane pane-side">
      <h4>${esc(m.side.title || '速览')} <span>实时</span><span class="line"></span></h4>
      <div class="mini-stats">${(m.side.rows || []).map((r) => `<div class="mini"><label>${esc(r[0])}</label><b>${esc(r[1])}</b></div>`).join('')}</div>
      <div class="pane-foot">${esc(m.side.note || '')}</div>
    </section>` : '';
    return side + `<div class="pane-grid">
      <section class="pane"><h4>明细 <span>优先 6 条</span><span class="line"></span></h4>${filtersHTML(m)}${tableHTML(m, 6, false)}<div class="pane-foot">共 ${(m.rows || []).length} 条 · 真实快照 · 完整列表见「明细」</div></section>
      <section class="pane"><h4>${m.chartLabel || '趋势'} <span>8 期</span><span class="line"></span></h4>${chartHTML(vals, m.unit, 'bar', m.chartLabels)}<div class="pane-foot">峰值 ${Math.max(...vals)} ${m.unit || ''} · 期均 ${(vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)} ${m.unit || ''}</div></section>
    </div>` + side;
  }
  if(tab === 'detail'){
    return `<section class="pane"><h4>全量明细 <span>${shown} / ${(m.rows || []).length} 条</span><span class="line"></span></h4>${filtersHTML(m)}${tableHTML(m, null, true)}<div class="pane-foot">只读快照；写回 / 催款 / 催图请点「处理」去工作台，驾驶舱不假装完成。</div></section>`;
  }
  if(tab === 'trend'){
    const sum = vals.reduce((a, b) => a + b, 0);
    return `<section class="pane">
      <div class="trend-head"><b>${m.chartLabel || '趋势'}</b><span>近 8 期 · 单位 ${m.unit || ''}</span></div>
      ${chartHTML(vals, m.unit, 'line', m.chartLabels)}
      <div class="mini-stats">
        <div class="mini"><label>8 期合计</label><b>${sum.toFixed(sum % 1 ? 1 : 0)} ${m.unit || ''}</b></div>
        <div class="mini"><label>期均</label><b>${(sum / vals.length).toFixed(1)} ${m.unit || ''}</b></div>
        <div class="mini"><label>峰值</label><b>${Math.max(...vals)} ${m.unit || ''}</b></div>
      </div>
    </section>`;
  }
  return `<section class="pane"><h4>异常与待办 <span>${(m.alerts || []).length} 条</span><span class="line"></span></h4>
    ${(m.alerts || []).map(a => `<div class="alert ${a[0]}"><span class="sev"></span><div><b>${a[1]}</b><span>${a[2]}</span></div><span class="a-act">${a[3]}</span></div>`).join('')}
  </section>`;
}
function bindBodyActions(){
  bodyEl.querySelectorAll('.fchip').forEach(btn => btn.addEventListener('click', () => {
    statusFilter = btn.dataset.f; render();
  }));
  bodyEl.querySelectorAll('.rowact[data-row]').forEach(btn => btn.addEventListener('click', () => {
    if(!current) return;
    postHost({action:'workbench', node:current, tab:currentTab});
    toast(`已打开工作台 · ${MODULES[current].name}（可写回）`);
  }));
}
function render(){
  const m = MODULES[current];
  if(!m) return;
  document.getElementById('dlgIdx').textContent = m.idx;
  document.getElementById('dlgName').textContent = m.name;
  document.getElementById('dlgEn').textContent = m.en;
  const pill = document.getElementById('dlgPill');
  pill.textContent = m.pill; pill.className = 'pill ' + pillClass(m.tone);
  /* 「填入文字剪视频」只在创作节点出现（2026-12-10：暂借德宝自媒体助手） */
  const dlgToolEl = document.getElementById('dlgTool');
  if(dlgToolEl) dlgToolEl.dataset.on = current === 'create' ? '1' : '0';
  document.getElementById('dlgKpis').innerHTML = kpisHTML(m);
  document.getElementById('dlgSrc').textContent = '来源：' + String(m.src || '').split(' · ')[0];
  const built = META.builtAt ? String(META.builtAt).replace('T', ' ').slice(5, 16) : '—';
  document.getElementById('dlgFoot').textContent = `数据截至 ${built} · 来源：${m.src || '—'} · 只读快照`;
  const jump = document.getElementById('dlgJump'); if(jump) jump.value = current;
  document.querySelectorAll('.tab').forEach(t => {
    const on = t.dataset.tab === currentTab;
    t.classList.toggle('on', on); t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  bodyEl.innerHTML = tabHTML(currentTab);
  bindBodyActions();
}
function openDialog(id, tab = 'overview'){
  if(!MODULES[id]) return;
  if(themeOpen) closeThemePanel(true);
  current = id; currentTab = tab; statusFilter = 'all';
  if(!dialog.classList.contains('on')) lastFocus = document.activeElement;
  render();
  dialog.classList.add('on'); backdrop.classList.add('on');
  document.body.classList.add('dialog-open');
  document.querySelectorAll('.node,.sat').forEach(n => n.classList.toggle('active', n.dataset.id === id));
  postHost({action:'route', node:id, tab});
  setTimeout(() => { const b = document.getElementById('closeBtn'); if(b) b.focus(); }, 60);
}
function closeDialog(){
  dialog.classList.remove('on', 'fs');
  backdrop.classList.remove('on');
  const fs = document.getElementById('fsBtn'); if(fs) fs.setAttribute('aria-pressed', 'false');
  document.body.classList.remove('dialog-open');
  document.querySelectorAll('.node.active,.sat.active').forEach(n => n.classList.remove('active'));
  postHost({action:'route', node:'', tab:''});
  if(lastFocus && lastFocus.focus) lastFocus.focus();
  current = null;
}
const dlgJump = document.getElementById('dlgJump');
dlgJump.innerHTML = ALL_IDS.filter(id => MODULES[id]).map(id => {
  const m = MODULES[id]; return `<option value="${id}">${m.idx} · ${m.name}</option>`;
}).join('');
dlgJump.addEventListener('change', () => { if(MODULES[dlgJump.value]) openDialog(dlgJump.value, currentTab); });
document.getElementById('fsBtn').addEventListener('click', () => {
  const on = !dialog.classList.contains('fs');
  dialog.classList.toggle('fs', on);
  document.getElementById('fsBtn').setAttribute('aria-pressed', String(on));
  toast(on ? '舱窗已放大' : '舱窗已还原');
});
document.getElementById('closeBtn').addEventListener('click', closeDialog);
const dlgToolBtn = document.getElementById('dlgTool');
if(dlgToolBtn) dlgToolBtn.addEventListener('click', () => {
  /* 2026-12-10：填入文字剪视频还没接，暂时打开德宝自媒体助手（@local/debao-media） */
  postHost({action:'open-debao', node:'create', tab: currentTab});
  toast('正在打开德宝自媒体助手 · 填入文字剪视频');
});
backdrop.addEventListener('click', closeDialog);
document.querySelectorAll('.tab').forEach(t => {
  t.addEventListener('click', () => { currentTab = t.dataset.tab; render(); });
});
document.addEventListener('keydown', e => {
  const tag = (e.target && e.target.tagName || '').toLowerCase();
  if(tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if(themeOpen){
    if(e.key === 'Escape' || e.key === 't' || e.key === 'T'){ closeThemePanel(true); e.preventDefault(); return; }
    if(e.key === 'Tab') return;
    if(e.key === 'Enter' || e.key === ' '){
      const el = document.activeElement;
      if(el && el.classList && el.classList.contains('tp-card')){ e.preventDefault(); el.click(); }
      return;
    }
    if(['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','Home','End'].includes(e.key)){ moveThemeFocus(e.key); e.preventDefault(); return; }
    return;
  }
  if(e.key === 't' || e.key === 'T'){ toggleThemePanel(); e.preventDefault(); return; }
  if(e.key === 'Escape' && dialog.classList.contains('on')){ closeDialog(); return; }
  if(e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')){
    e.preventDefault(); const q = document.getElementById('q'); if(q){ q.focus(); q.select(); } return;
  }
  if(e.key === 'r' || e.key === 'R'){ setZoom(1); toast('已复位视角 · 100%'); return; }
  if(/^[1-6]$/.test(e.key)){ const id = ORBIT_IDS[Number(e.key) - 1]; if(id){ openDialog(id, 'overview'); e.preventDefault(); } return; }
  if(!dialog.classList.contains('on')) return;
  if(e.key === 'ArrowRight' || e.key === 'ArrowLeft'){
    const i = ALL_IDS.indexOf(current);
    const next = ALL_IDS[(i + (e.key === 'ArrowRight' ? 1 : -1) + ALL_IDS.length) % ALL_IDS.length];
    openDialog(next, currentTab); e.preventDefault();
  }
  if(e.key === 'Tab'){
    const f = [...dialog.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])')]
      .filter(x => !x.disabled && x.offsetParent !== null);
    if(!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if(e.shiftKey && document.activeElement === first){ last.focus(); e.preventDefault(); }
    else if(!e.shiftKey && document.activeElement === last){ first.focus(); e.preventDefault(); }
  }
});

/* ================= toast / 舱窗底栏动作 ================= */
const note = document.getElementById('note');
let noteTimer;
function toast(msg){
  note.textContent = msg; note.classList.add('on');
  clearTimeout(noteTimer); noteTimer = setTimeout(() => note.classList.remove('on'), 2200);
}
document.getElementById('feishuBtn').addEventListener('click', () => {
  if(!current) return;
  postHost({action:'workbench', node:current, tab:currentTab});
  toast(`已打开工作台 · ${MODULES[current].name}`);
});
document.getElementById('csvBtn').addEventListener('click', () => {
  if(!current) return;
  const m = MODULES[current];
  const csv = [m.cols, ...(m.rows || [])].map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['\ufeff' + csv], {type:'text/csv;charset=utf-8'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `ForYouth-${m.name}-明细.csv`; a.click(); URL.revokeObjectURL(a.href);
  toast(`已导出 CSV · 真实快照 ${META.today || ''}`);
});

/* ================= 顶栏 HUD / 搜索 / 刷新 / 列表 ================= */
const countdownEl = document.getElementById('countdown');
const DEADLINE = Date.parse(((META.endDate || '2026-12-31') + 'T23:59:59+08:00'));
function tickCountdown(){
  const ms = Math.max(0, DEADLINE - Date.now());
  const d = Math.floor(ms / 864e5), hh = Math.floor(ms % 864e5 / 36e5), mm = Math.floor(ms % 36e5 / 6e4), ss = Math.floor(ms % 6e4 / 1000);
  countdownEl.textContent = `${String(d).padStart(2,'0')}d : ${String(hh).padStart(2,'0')}h : ${String(mm).padStart(2,'0')}m : ${String(ss).padStart(2,'0')}s`;
}
tickCountdown(); setInterval(tickCountdown, 1000);
(function initHud(){
  const set = (id, txt) => { const el = document.getElementById(id); if(el) el.textContent = txt; };
  set('hudP0', (META.p0Days == null ? '—' : META.p0Days) + ' 天');
  set('hudNet', (META.netPct == null ? '—' : META.netPct) + '%');
  set('stamp', META.builtAt ? String(META.builtAt).slice(11, 16) : '—');
  const tag = document.getElementById('srcTag');
  if(tag){
    tag.textContent = (META.stale ? '缓存快照 · 只读' : '飞书快照 · 只读');
    tag.classList.toggle('warn', !!META.stale);
    tag.title = '同一份 /api/photo-studio-hub 快照 · 驾驶舱只读，写回在工作台';
  }
  const todayTag = document.getElementById('todayTag');
  if(todayTag && META.today) todayTag.textContent = META.today;
  const tb = (META.tables || {});
  const setP = (k, txt) => { const el = document.querySelector('[data-pillar="' + k + '"] span:last-child'); if(el) el.textContent = txt; };
  setP('leads', (META.leadsTotal == null ? '—' : META.leadsTotal) + ' 人 · 只读');
  setP('orders', (tb.orders == null ? '—' : tb.orders) + ' 单 · 实时');
  setP('retouch', (tb.retouch == null ? '—' : tb.retouch) + ' 单 · 实时');
  setP('books', (tb.orders == null ? '—' : tb.orders) + ' 单 · 实时');
})();
document.getElementById('aiBtn').addEventListener('click', () => {
  postHost({ action: 'open-ai' });
  toast('正在打开 AI 副驾');
});
document.getElementById('wbBtn').addEventListener('click', () => {
  postHost({action:'workbench', node:current || '', tab:currentTab});
  toast('已打开工作台（22 个面板 · 可写回）');
});

function moduleHit(id){
  if(!query) return true;
  const m = MODULES[id];
  if(!m) return false;
  const hay = [m.name, m.en, m.pill, m.src, ...(m.kpis || []).map(k => k.join(' ')), ...(m.rows || []).flat(), ...(m.alerts || []).map(a => a.join(' '))].join(' ').toLowerCase();
  return hay.includes(query);
}
function applySearch(){
  document.querySelectorAll('.node,.sat').forEach(el => {
    const hit = moduleHit(el.dataset.id);
    el.classList.toggle('dim', !!query && !hit);
    el.classList.toggle('hit', !!query && hit);
  });
  document.querySelectorAll('.lrow').forEach(el => {
    el.style.display = (!query || moduleHit(el.dataset.id)) ? '' : 'none';
  });
  const qc = document.getElementById('qcount');
  if(query){ qc.hidden = false; qc.textContent = ALL_IDS.filter(moduleHit).length; }
  else qc.hidden = true;
}
const qInput = document.getElementById('q');
qInput.addEventListener('input', () => {
  query = qInput.value.trim().toLowerCase();
  applySearch();
  if(current) render();
});
qInput.addEventListener('keydown', e => {
  if(e.key === 'Enter'){
    const hits = ALL_IDS.filter(moduleHit);
    if(hits.length){ openDialog(hits[0]); qInput.blur(); }
    e.preventDefault();
  }
  if(e.key === 'Escape'){
    qInput.value = ''; query = ''; applySearch(); if(current) render(); qInput.blur();
    e.preventDefault();
  }
});

const refreshBtn = document.getElementById('refreshBtn');
refreshBtn.addEventListener('click', () => {
  if(refreshBtn.dataset.busy === '1') return;
  refreshBtn.dataset.busy = '1';
  refreshBtn.classList.add('spin');
  postHost({action:'refresh'});
  toast('正在重新拉飞书快照…');
  setTimeout(() => { refreshBtn.dataset.busy = ''; refreshBtn.classList.remove('spin'); }, 12000);
});

const listview = document.getElementById('listview');
const listBtn = document.getElementById('listBtn');
let listOn = false, autoListOn = false;
function buildList(){
  document.getElementById('listRows').innerHTML = ALL_IDS.filter(id => MODULES[id]).map(id => {
    const m = MODULES[id];
    const k = (i) => { const x = (m.kpis || [])[i] || ['—','','']; return `<span class="k k${i + 1}"><b>${x[0]} ${x[1]}</b><span>${x[2]}</span></span>`; };
    return `<button class="lrow" data-id="${id}" aria-haspopup="dialog">
      <span class="i">${m.idx}</span>
      <span class="n"><b>${m.name}</b><span>${m.en}</span></span>
      ${k(0)}${k(1)}${k(2)}
      <span class="pill ${pillClass(m.tone)}">${m.pill}</span>
    </button>`;
  }).join('');
  document.querySelectorAll('.lrow').forEach(r => r.addEventListener('click', () => openDialog(r.dataset.id)));
}
function setList(on){
  listOn = !!on;
  listview.classList.toggle('on', listOn);
  document.getElementById('stage').style.display = listOn ? 'none' : '';
  listBtn.textContent = listOn ? '驾驶舱' : '列表';
  listBtn.setAttribute('aria-pressed', listOn ? 'true' : 'false');
  document.body.classList.toggle('list-mode', listOn);
  if(!listOn) requestAnimationFrame(layout);
  applySearch();
  updateBadge();
}
/* 列表视图右上角 ✕（2026-12-09）：与舱窗 / 主题面板同一规格，点它切回驾驶舱 */
(function ensureListX(){
  var lv = document.getElementById('listview');
  if (!lv || lv.querySelector(':scope > .ui-x')) return;
  var b = document.createElement('button');
  b.type = 'button'; b.className = 'ui-x'; b.textContent = '✕';
  b.setAttribute('aria-label', '关闭列表，回驾驶舱');
  b.title = '关闭列表，回驾驶舱';
  b.addEventListener('click', function(){ if (listOn) listBtn.click(); });
  lv.appendChild(b);
})();
/* 舱窗 / 主题面板的控制键：在自带关闭键左侧补一枚「最大化」 */
(function ensureMaxKeys(){
  function add(panel, closeEl, label){
    if (!panel || !closeEl || panel.querySelector(':scope > .x-maxbtn')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'x-maxbtn'; b.textContent = '+';
    b.setAttribute('aria-label', '最大化' + label); b.title = '最大化' + label;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function(e){
      e.stopPropagation();
      var on = panel.classList.toggle('x-max');
      b.textContent = on ? '⤡' : '+';
      b.title = (on ? '还原' : '最大化') + label;
      b.setAttribute('aria-label', b.title);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    closeEl.parentNode.insertBefore(b, closeEl);
  }
  add(document.getElementById('dialog'), document.getElementById('closeBtn'), '舱窗');
  add(document.getElementById('themePop'), document.getElementById('themeClose'), '主题面板');
})();
listBtn.addEventListener('click', () => {
  /* 竖形本身就是为窄屏准备的：在窄窗里也允许从列表切回竖形驾驶舱 */
  if(listOn && (window.innerWidth < 340 || window.innerHeight < 440) && mode !== 'vertical'){ toast('窗口过小，已保持列表视图；放大窗口后再切驾驶舱'); return; }
  autoListOn = false; setList(!listOn);
});
buildList();

/* 极端窗口回退到列表，恢复后自动回驾驶舱（用户手动切换优先） */
function checkAutoList(){
  /* Qoder 是整块 iframe 舞台，没有「场景太小」这回事；自动列表必须让路 */
  if(mode === 'qoder'){
    if(autoListOn && listOn){ autoListOn = false; setList(false); }
    return;
  }
  /* 竖形不退回列表：它的使命就是在窄屏里替代列表；
     但只撤销「自动」列表，不抢用户手动点开的列表。 */
  if(mode === 'vertical'){
    if(autoListOn && listOn){ autoListOn = false; setList(false); }
    return;
  }
  /* 以「场景真尺寸」为准：场景小到排不下卡片就退列表；回切加滞后，避免来回抖 */
  let small;
  if(!listOn && scene.clientWidth > 0){
    small = scene.clientWidth < 330 || scene.clientHeight < 360;
  }else if(autoListOn){
    small = window.innerWidth < 420 && window.innerHeight < 700;
  }else{
    small = window.innerWidth < 340 || window.innerHeight < 440;
  }
  if(small && !listOn){ setList(true); autoListOn = true; }
  else if(!small && autoListOn){ autoListOn = false; setList(false); }
}

/* ================= 鼠标跟随 / 视差：已删除（2026-12-10 2.13.3） =================
   主理人原话：「鼠标移动时整个基座和驾驶舱都在跟着移动」→ 必须删掉。
   现在鼠标移动只允许「该节点自身发光」（纯 CSS :hover），
   不写任何 transform，也就不会改变 ry / rx / 布局。 */
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function resetWorldParallax(){ if(world3d && world3d.style.transform) world3d.style.transform = ''; }

/* ================= 主题系统：8 套预设 / 悬停预览 / 由宿主统一持久化 ================= */
const THEME_KEY = 'psh-theme';
const THEMES = [
  {id:'cyber',name:'赛博·灰',en:'CYBER',family:'中台主题',tag:'默认 · 深色科技',
   scope:'默认 / 夜间 / 大屏演示',desc:'深空底 + 青色光晕 + 雾面玻璃，信息密度最高；驾驶舱原版。'},
  {id:'paper',name:'米白·纸',en:'PAPER',family:'中台主题',tag:'日光 · 哑光',
   scope:'白天 / 打印校对',desc:'米白纸面、细线软阴影，去掉发光与扫描线，状态色换成深色墨。'},
  {id:'sand',name:'暖砂·奶油',en:'SAND',family:'中台主题',tag:'暖底 · 低对比',
   scope:'午后 / 长时间阅读',desc:'暖砂底 + 冷青强调，柔和但保留金额金与逾期红。'},
  {id:'mist',name:'雾青·瓷',en:'MIST',family:'中台主题',tag:'冷调 · 低饱和',
   scope:'白天 / 冷静复盘',desc:'雾青瓷面，状态色低饱和，适合密集阅读与长表格。'},
  {id:'gray18',name:'十八度灰',en:'GRAY 18',family:'中台主题',tag:'中性灰 · 面板同灰',
   scope:'驾驶舱 / 长时间',desc:'18% 中性灰底，点开的面板同为灰色面板，去蓝去青。'},
  {id:'glass-day',name:'毛玻璃·彩虹白天',en:'GLASS DAY',family:'毛玻璃背景',tag:'玻璃 · 柔和 bokeh',
   scope:'展示 / 白天',desc:'暖色柔光 bokeh + 米白 10% 玻璃。'},
  {id:'glass-night',name:'毛玻璃·夜晚',en:'GLASS NIGHT',family:'毛玻璃背景',tag:'玻璃 · 深底白字',
   scope:'夜间 / 长时间',desc:'深灰底 + 蓝紫微光，白色 10% 玻璃、纯白字。'},
  {id:'glass-white',name:'毛玻璃·纯白',en:'GLASS WHITE',family:'毛玻璃背景',tag:'玻璃 · 无渐变',
   scope:'录屏 / 办公',desc:'纯白无渐变，玻璃靠白丝边与软阴影分层。'},
  {id:'glass-cream',name:'毛玻璃·米白',en:'GLASS CREAM',family:'毛玻璃背景',tag:'玻璃 · 无彩虹',
   scope:'暖净 / 录屏',desc:'#F5F0E6 米白底，去掉彩虹只留暖净背景。'},
  {id:'glass-photo',name:'毛玻璃·照片',en:'GLASS PHOTO',family:'毛玻璃背景',tag:'上传 · 照片底',
   scope:'自定义 / 录屏',desc:'上传自己的照片做背景，白玻璃托底；透明度与强度共用下方滑杆，只存本机。'},
  {id:'glass-photo-night',name:'毛玻璃·夜照片',en:'GLASS PHOTO NIGHT',family:'毛玻璃背景',tag:'上传 · 夜玻璃',
   scope:'夜间 / 自定义',desc:'同一张背景图上换深色玻璃、白字；与「毛玻璃·照片」共用背景图和透明度，只存本机。'}
];
const THEME_BY_ID = Object.fromEntries(THEMES.map(t => [t.id, t]));
const THEME_IDS = THEMES.map(t => t.id);
const themeBtn = document.getElementById('themeBtn');
const themeBtnLabel = document.getElementById('themeBtnLabel');
const themePop = document.getElementById('themePop');
const tpCurrent = document.getElementById('tpCurrent');
let activeTheme = document.documentElement.getAttribute('data-theme') || DEFAULT_THEME;
if(!THEME_BY_ID[activeTheme]) activeTheme = DEFAULT_THEME;
let previewTheme = null, themeOpen = false, themeReturnFocus = null;

/* ================= 毛玻璃参数：透明度 / 强度（glass 主题共用，宿主持久化） ================= */
const GLASS_DEFAULTS = { alpha: 4, blur: 2 }; /* 主理人的驾驶舱玻璃：4% / 2px */
const GLASS_PRESETS = {
  clear:   { alpha: 46,  blur: 24 },
  soft:    { alpha: 72,  blur: 34 },
  default: { alpha: 100, blur: 40 }
};
const glassControls = document.getElementById('glassControls');
const glassAlphaEl = document.getElementById('glassAlpha');
const glassBlurEl = document.getElementById('glassBlur');
const glassAlphaVal = document.getElementById('glassAlphaVal');
const glassBlurVal = document.getElementById('glassBlurVal');
const glassPreviewVal = document.getElementById('glassPreviewVal');
let glassPostTimer = 0;

function normGlass(v){
  const src = v || {};
  const a = Number(src.alpha), b = Number(src.blur);
  return {
    alpha: Math.round(Math.min(100, Math.max(0, isFinite(a) ? a : GLASS_DEFAULTS.alpha))),
    blur: Math.round(Math.min(60, Math.max(0, isFinite(b) ? b : GLASS_DEFAULTS.blur)))
  };
}
const GLASS_ALPHA_KEY = 'psh-glass-alpha:v2'; /* v2：丢弃误触的 46% */
const GLASS_LITE_KEY = 'psh-glass-lite';
const GLASS_FREEZE_KEY = 'psh-glass-freeze';
let glass = normGlass(BOOT.glass);
if(!glass.alpha) glass.alpha = GLASS_DEFAULTS.alpha; /* 0% 不是有效设定，回落到 4% */
/* 不透明度默认值：把上次调好的值固定为默认（首屏已由 head 脚本写入，这里同步内存态，避免重算/漂移） */
try{
  const rawA = localStorage.getItem(GLASS_ALPHA_KEY);
  const savedA = rawA == null ? NaN : Number(rawA); /* Number(null)=0 会误判成 0% */
  if(isFinite(savedA) && savedA > 0){ glass.alpha = Math.round(Math.min(100, Math.max(0, savedA))); GLASS_DEFAULTS.alpha = glass.alpha; }
}catch(e){}
/* 面板视差开关：已删除（2026-12-10 2.13.3，见上方「鼠标跟随 / 视差」说明）。
   保留同名空函数，避免旧调用点（主题面板 / 调试钩子）报错。 */
function parallaxOn(){ return false; }
function syncParallaxBtn(){}
function setParallax(){ return false; }
function isGlassTheme(id){ return /^glass-/.test(String(id || '')); }
function syncGlassPresets(){
  themePop.querySelectorAll('[data-glass-preset]').forEach(btn => {
    const p = GLASS_PRESETS[btn.dataset.glassPreset];
    const on = !!p && p.alpha === glass.alpha && p.blur === glass.blur;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}
function applyGlass(v){
  glass = normGlass(v);
  const root = document.documentElement;
  root.style.setProperty('--glass-alpha', String(glass.alpha / 100));
  root.style.setProperty('--glass-blur', glass.blur + 'px');
  if(glassAlphaEl) glassAlphaEl.value = String(glass.alpha);
  if(glassBlurEl) glassBlurEl.value = String(glass.blur);
  if(glassAlphaEl) glassAlphaEl.style.setProperty('--p', glass.alpha + '%');
  if(glassBlurEl) glassBlurEl.style.setProperty('--p', Math.round(glass.blur / 60 * 100) + '%');
  if(glassAlphaVal) glassAlphaVal.textContent = glass.alpha + '%';
  if(glassBlurVal) glassBlurVal.textContent = glass.blur + 'px';
  if(glassPreviewVal) glassPreviewVal.textContent = glass.alpha + '% · ' + glass.blur + 'px';
  syncGlassPresets();
  try{ localStorage.setItem(GLASS_ALPHA_KEY, String(glass.alpha)); }catch(e){}
  const note = document.getElementById('alphaDefaultNote');
  if(note) note.textContent = '当前 ' + glass.alpha + '% · 已记住为默认';
}
function postGlassSoon(){
  clearTimeout(glassPostTimer);
  glassPostTimer = setTimeout(() => postHost({ action: 'glass', alpha: glass.alpha, blur: glass.blur }), 120);
}
if(glassAlphaEl){
  glassAlphaEl.addEventListener('input', () => { applyGlass({ alpha: glassAlphaEl.value, blur: glass.blur }); postGlassSoon(); });
  glassBlurEl.addEventListener('input', () => { applyGlass({ alpha: glass.alpha, blur: glassBlurEl.value }); postGlassSoon(); });
}
themePop.querySelectorAll('[data-glass-preset]').forEach(btn => {
  btn.addEventListener('click', () => {
    const p = GLASS_PRESETS[btn.dataset.glassPreset];
    if(!p) return;
    applyGlass(p);
    postGlassSoon();
  });
});
applyGlass(glass);

/* ================= 玻璃性能三件套：模糊降级 / 冻结动画（默认关闭，持久化） ================= */
const blurLiteBtn = document.getElementById('blurLiteToggle');
const glassFreezeBtn = document.getElementById('glassFreezeToggle');
function attrOn(el, name){ return el.getAttribute(name) === '1'; }
function setAttrFlag(name, on){
  document.documentElement.setAttribute(name, on ? '1' : '0');
}
function syncPerfBtns(){
  const lite = attrOn(document.documentElement, 'data-glass-lite');
  const froze = attrOn(document.documentElement, 'data-glass-freeze');
  if(blurLiteBtn){ blurLiteBtn.textContent = lite ? '关闭' : '开启'; blurLiteBtn.setAttribute('aria-pressed', lite ? 'true' : 'false'); blurLiteBtn.classList.toggle('on', lite); }
  if(glassFreezeBtn){ glassFreezeBtn.textContent = froze ? '关闭' : '开启'; glassFreezeBtn.setAttribute('aria-pressed', froze ? 'true' : 'false'); glassFreezeBtn.classList.toggle('on', froze); }
}
function setGlassLite(on){
  setAttrFlag('data-glass-lite', !!on);
  try{ localStorage.setItem(GLASS_LITE_KEY, on ? '1' : '0'); }catch(e){}
  syncPerfBtns();
  return !!on;
}
function setGlassFreeze(on){
  setAttrFlag('data-glass-freeze', !!on);
  try{ localStorage.setItem(GLASS_FREEZE_KEY, on ? '1' : '0'); }catch(e){}
  syncPerfBtns();
  return !!on;
}
if(blurLiteBtn){ syncPerfBtns(); blurLiteBtn.addEventListener('click', () => setGlassLite(!attrOn(document.documentElement, 'data-glass-lite'))); }
if(glassFreezeBtn){ glassFreezeBtn.addEventListener('click', () => setGlassFreeze(!attrOn(document.documentElement, 'data-glass-freeze'))); }
/* 快捷键：Alt+1 模糊降级、Alt+2 冻结玻璃动画（录屏/排查时免开面板） */
document.addEventListener('keydown', function(e){
  if(!e.altKey || e.metaKey || e.ctrlKey) return;
  if(e.key === '1'){ e.preventDefault(); setGlassLite(!attrOn(document.documentElement, 'data-glass-lite')); }
  else if(e.key === '2'){ e.preventDefault(); setGlassFreeze(!attrOn(document.documentElement, 'data-glass-freeze')); }
});

/* ================= 动效与性能：总开关 + 分层开关（本机持久化） =================
   默认全开（= 现在的观感）。关闭只暂停动画 / 去掉实时毛玻璃，不改布局与数据。
   - 实时渲染：本页 21 层 backdrop-filter 归零，并 postHost 让宿主把外壳同源 iframe
     一起关（client.js 的实时渲染总开关）。
   - 动画总开关：所有循环动画暂停（优先于分层开关）。
   - 分层：外环流动 / 中心环旋转 / 边缘流光 / 光晕呼吸+卡片脉冲。
   ─────────────────────────────────────────────────────────────────────────── */
const FX_KEY = 'psh-fx-v3'; /* v3：重置到全开默认（旧的 AB 测试把实时渲染存成关闭了，导致按钮看着像反的） */
const FX_DEFAULTS = { realtime: true, anim: true, orbit: true, core: true, flow: true, halo: true };
const FX_KEYS = ['realtime', 'anim', 'orbit', 'core', 'flow', 'halo'];
const FX_ATTR = { realtime: 'data-fx-realtime', anim: 'data-fx-anim', orbit: 'data-fx-orbit', core: 'data-fx-core', flow: 'data-fx-flow', halo: 'data-fx-halo' };
const FX_BTN = { realtime: 'fxRealtime', anim: 'fxAnim', orbit: 'fxOrbit', core: 'fxCore', flow: 'fxFlow', halo: 'fxHalo' };
let FX = (function(){
  const o = Object.assign({}, FX_DEFAULTS);
  try{
    const s = JSON.parse(localStorage.getItem(FX_KEY) || '{}') || {};
    FX_KEYS.forEach(k => { if(typeof s[k] === 'boolean') o[k] = s[k]; });
  }catch(e){}
  return o;
})();
function syncFx(){
  const root = document.documentElement;
  FX_KEYS.forEach(k => {
    root.setAttribute(FX_ATTR[k], FX[k] ? 'on' : 'off');
    const b = document.getElementById(FX_BTN[k]);
    if(b){
      /* 按钮显示「点了会怎样」，不是「当前是什么」——正在开就写关闭，停了就写开启 */
      b.textContent = FX[k] ? '关闭' : '开启';
      b.title = FX[k] ? '当前：开启 · 点击关闭' : '当前：关闭 · 点击开启';
      b.setAttribute('aria-pressed', FX[k] ? 'true' : 'false');
      b.classList.toggle('on', FX[k]);
    }
  });
  try{ localStorage.setItem(FX_KEY, JSON.stringify(FX)); }catch(e){}
  /* 实时渲染是跨层总开关：告诉宿主（外壳 + 所有同源 iframe）一起关/开 */
  postHost({ action: 'realtime', on: FX.realtime });
}
function setFx(k, v){
  if(FX_KEYS.indexOf(k) < 0) return;
  FX[k] = !!v;
  syncFx();
}
FX_KEYS.forEach(k => {
  const b = document.getElementById(FX_BTN[k]);
  if(b) b.addEventListener('click', () => setFx(k, !FX[k]));
});
syncFx();

/* ================= 毛玻璃·照片：自定义背景图（只存本机，压缩后进 localStorage） ================= */
const PHOTO_KEY = 'psh-glass-photo';
const PHOTO_OP_KEY = 'psh-glass-photo-op';
const photoControls = document.getElementById('photoControls');
const photoThumb = document.getElementById('photoThumb');
const photoPick = document.getElementById('photoPick');
const photoClear = document.getElementById('photoClear');
const photoFile = document.getElementById('photoFile');
const photoOpacityEl = document.getElementById('photoOpacity');
const photoOpacityVal = document.getElementById('photoOpacityVal');
let photoData = '';
let photoOpacity = 100;
function isPhotoTheme(id){ const v = String(id || ''); return v === 'glass-photo' || v === 'glass-photo-night'; }
function readSavedPhoto(){
  try{
    const s = localStorage.getItem(PHOTO_KEY);
    if(s && /^data:image\//.test(s)) return s;
  }catch(e){}
  return '';
}
function readSavedPhotoOp(){
  try{
    const raw = localStorage.getItem(PHOTO_OP_KEY);
    if(raw == null || raw === '') return 100;
    const v = Number(raw);
    if(isFinite(v)) return Math.round(Math.min(100, Math.max(0, v)));
  }catch(e){}
  return 100;
}
function applyPhotoOpacity(v, persist){
  const n = Number(v);
  photoOpacity = Math.round(Math.min(100, Math.max(0, isFinite(n) ? n : 100)));
  document.documentElement.style.setProperty('--bg-photo-op', String(photoOpacity / 100));
  if(photoOpacityEl){
    photoOpacityEl.value = String(photoOpacity);
    photoOpacityEl.style.setProperty('--p', photoOpacity + '%');
  }
  if(photoOpacityVal) photoOpacityVal.textContent = photoOpacity + '%';
  if(persist){
    try{ localStorage.setItem(PHOTO_OP_KEY, String(photoOpacity)); }catch(e){}
  }
}
function updatePhotoThumb(){
  if(!photoThumb) return;
  const label = photoThumb.querySelector('span');
  photoThumb.style.backgroundImage = photoData ? 'url("' + photoData + '")' : '';
  photoThumb.classList.toggle('has', !!photoData);
  if(label) label.textContent = photoData ? '' : '未上传';
}
function setPhoto(dataUrl, persist){
  photoData = dataUrl || '';
  const root = document.documentElement;
  if(photoData) root.style.setProperty('--bg-photo-image', 'url("' + photoData + '")');
  else root.style.removeProperty('--bg-photo-image');
  updatePhotoThumb();
  if(!persist) return;
  try{
    if(photoData) localStorage.setItem(PHOTO_KEY, photoData);
    else localStorage.removeItem(PHOTO_KEY);
  }catch(e){
    if(photoData) toast('背景图已应用，但本机存储已满：刷新后可能丢失', { error: true });
  }
}
function compressPhoto(file){
  return new Promise((resolve, reject) => {
    if(!file || !/^image\//.test(file.type || '')){ reject(new Error('请选择 JPG / PNG / WebP 图片')); return; }
    if(file.size > 25 * 1024 * 1024){ reject(new Error('图片超过 25MB，请先压缩')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try{
        const max = 1600;
        let w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
        const sc = Math.min(1, max / Math.max(w, h));
        w = Math.max(1, Math.round(w * sc)); h = Math.max(1, Math.round(h * sc));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        let data = c.toDataURL('image/webp', .82);
        if(!/^data:image\/webp/.test(data)) data = c.toDataURL('image/jpeg', .82);
        if(data.length > 2.2 * 1024 * 1024){
          const c2 = document.createElement('canvas');
          const sc2 = Math.min(1, 1200 / Math.max(w, h));
          c2.width = Math.max(1, Math.round(w * sc2));
          c2.height = Math.max(1, Math.round(h * sc2));
          c2.getContext('2d').drawImage(c, 0, 0, c2.width, c2.height);
          data = c2.toDataURL('image/jpeg', .70);
        }
        if(data.length > 2.8 * 1024 * 1024){ reject(new Error('压缩后仍超过 2.8MB，请换一张小一点的图')); return; }
        resolve(data);
      }catch(e){ reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败')); };
    img.src = url;
  });
}
async function handlePhotoFile(file){
  if(!file) return;
  toast('正在处理背景图…');
  try{
    const data = await compressPhoto(file);
    setPhoto(data, true);
    toast('背景图已应用 · 可在下方调透明度 / 毛玻璃强度');
  }catch(e){
    toast('上传失败：' + (e && e.message ? e.message : e), { error: true });
  }
}
if(photoPick) photoPick.addEventListener('click', () => { if(photoFile) photoFile.click(); });
if(photoThumb) photoThumb.addEventListener('click', () => { if(photoFile) photoFile.click(); });
if(photoClear) photoClear.addEventListener('click', () => {
  if(!photoData){ toast('还没有背景图'); return; }
  setPhoto('', true);
  applyPhotoOpacity(100, false);
  try{ localStorage.removeItem(PHOTO_OP_KEY); }catch(e){}
  toast('已清除背景图 · 回到' + (activeTheme === 'glass-photo-night' ? '默认深色底' : '默认白底'));
});
if(photoOpacityEl) photoOpacityEl.addEventListener('input', () => applyPhotoOpacity(photoOpacityEl.value, true));
if(photoFile) photoFile.addEventListener('change', () => {
  const f = photoFile.files && photoFile.files[0];
  if(f) handlePhotoFile(f);
  photoFile.value = '';
});
if(photoThumb){
  ['dragenter', 'dragover'].forEach(ev => photoThumb.addEventListener(ev, e => { e.preventDefault(); photoThumb.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => photoThumb.addEventListener(ev, e => { e.preventDefault(); photoThumb.classList.remove('drag'); }));
  photoThumb.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(f) handlePhotoFile(f);
  });
}
setPhoto(readSavedPhoto(), false);
applyPhotoOpacity(readSavedPhotoOp(), false);

/* ===== 夜照片独立背景图（可选，留空回退共用图） ===== */
const PHOTO_N_KEY = 'psh-glass-photo-night';
const photoThumbN = document.getElementById('photoThumbN');
const photoPickN = document.getElementById('photoPickN');
const photoClearN = document.getElementById('photoClearN');
const photoFileN = document.getElementById('photoFileN');
let photoNData = '';
function readSavedPhotoN(){
  try{ const v = localStorage.getItem(PHOTO_N_KEY); if(v && /^data:image\//.test(v)) return v; }catch(e){}
  return '';
}
function updatePhotoThumbN(){
  if(!photoThumbN) return;
  const label = photoThumbN.querySelector('span');
  photoThumbN.style.backgroundImage = photoNData ? 'url("' + photoNData + '")' : '';
  photoThumbN.classList.toggle('has', !!photoNData);
  if(label) label.textContent = photoNData ? '' : '未上传';
}
function setPhotoN(dataUrl, persist){
  photoNData = dataUrl || '';
  const root = document.documentElement;
  if(photoNData) root.style.setProperty('--bg-photo-image-night', 'url("' + photoNData + '")');
  else root.style.removeProperty('--bg-photo-image-night');
  updatePhotoThumbN();
  if(!persist) return;
  try{
    if(photoNData) localStorage.setItem(PHOTO_N_KEY, photoNData);
    else localStorage.removeItem(PHOTO_N_KEY);
  }catch(e){ if(photoNData) toast('夜照片已应用，但本机存储已满：刷新后可能丢失', { error: true }); }
}
async function handlePhotoFileN(file){
  if(!file) return;
  toast('正在处理夜照片…');
  try{
    const data = await compressPhoto(file);
    setPhotoN(data, true);
    toast('夜照片已应用 · 只影响「毛玻璃·夜照片」');
  }catch(e){ toast('上传失败：' + (e && e.message ? e.message : e), { error: true }); }
}
if(photoPickN) photoPickN.addEventListener('click', () => { if(photoFileN) photoFileN.click(); });
if(photoThumbN) photoThumbN.addEventListener('click', () => { if(photoFileN) photoFileN.click(); });
if(photoClearN) photoClearN.addEventListener('click', () => {
  if(!photoNData){ toast('夜照片还没有单独上传过'); return; }
  setPhotoN('', true);
  toast('已清除夜照片 · 回到与「毛玻璃·照片」共用同一张');
});
if(photoFileN) photoFileN.addEventListener('change', () => {
  const f = photoFileN.files && photoFileN.files[0];
  if(f) handlePhotoFileN(f);
  photoFileN.value = '';
});
if(photoThumbN){
  ['dragenter','dragover'].forEach(ev => photoThumbN.addEventListener(ev, e => { e.preventDefault(); photoThumbN.classList.add('drag'); }));
  ['dragleave','drop'].forEach(ev => photoThumbN.addEventListener(ev, e => { e.preventDefault(); photoThumbN.classList.remove('drag'); }));
  photoThumbN.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if(f) handlePhotoFileN(f);
  });
}
setPhotoN(readSavedPhotoN(), false);

function buildThemeCards(){
  THEMES.forEach(t => {
    const grid = themePop.querySelector(`.tp-grid[data-family="${t.family}"]`);
    if(!grid) return;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'tp-card';
    card.dataset.themeCard = t.id;
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', 'false');
    card.setAttribute('title', `${t.name} · ${t.scope} · ${t.desc}`);
    card.innerHTML = `
      <span class="tp-preview" data-theme="${t.id}" aria-hidden="true">
        <span class="pv-bg"></span><span class="pv-grid"></span><span class="pv-line"></span>
        <span class="pv-node a"><i></i><b></b><em></em></span>
        <span class="pv-node b"><i></i><b></b><em></em></span>
      </span>
      <span class="tp-now" aria-hidden="true">当前</span>
      <span class="tp-meta"><b>${t.name}</b><span>${t.tag}</span></span>`;
    /* 2026-12-09 主理人要求：只有点击才应用主题。
       以前 mouseenter/focus 会 previewTo() 立刻换主题，鼠标扫过一排主题卡
       等于连续切 8 次主题，整套玻璃面每帧重建，屏幕狂闪。
       现在悬停/聚焦只做焦点提示，不碰 data-theme；点击或 Enter/空格才提交。 */
    card.addEventListener('click', () => commitTheme(t.id));
    grid.appendChild(card);
  });
}
function syncThemeUI(){
  const shown = previewTheme || activeTheme, t = THEME_BY_ID[shown];
  const isPreview = !!previewTheme && previewTheme !== activeTheme;
  /* 切到玻璃主题时立刻清掉上一套主题留下的内容层位移，避免切完还带着 3D 层的偏移。 */
  if(isGlassTheme(shown)) resetWorldParallax();
  themeBtnLabel.textContent = t.name + (isPreview ? ' · 预览' : '');
  themeBtn.classList.toggle('previewing', isPreview);
  themeBtn.setAttribute('aria-label', `界面主题：${THEME_BY_ID[activeTheme].name}，按 T 打开切换器`);
  themeBtn.setAttribute('title', `切换界面主题（T）· 当前：${THEME_BY_ID[activeTheme].name}`);
  themePop.querySelectorAll('.tp-card').forEach(c => {
    const on = c.dataset.themeCard === activeTheme;
    c.setAttribute('aria-checked', on ? 'true' : 'false');
    c.classList.toggle('previewing', isPreview && c.dataset.themeCard === previewTheme);
  });
  if(glassControls) glassControls.hidden = !isGlassTheme(shown);
  if(photoControls) photoControls.hidden = !isPhotoTheme(shown);
  if(isGlassTheme(shown)) applyGlass(glass);
  if(tpCurrent) tpCurrent.textContent = isPreview ? `预览：${t.name}（未保存）` : `当前：${t.name}`;
}
function previewTo(id){
  if(!themeOpen || !THEME_BY_ID[id]) return;
  previewTheme = id;
  document.documentElement.setAttribute('data-theme', id);
  document.documentElement.setAttribute('data-theme-source', 'preview');
  syncThemeUI();
}
function commitTheme(id){
  if(!THEME_BY_ID[id]) return;
  activeTheme = id; previewTheme = null;
  document.documentElement.setAttribute('data-theme', id);
  document.documentElement.setAttribute('data-theme-source', 'user');
  postHost({action:'theme', theme:id});
  syncThemeUI();
  /* 照片主题选中后保持面板打开：上传背景图和调玻璃强度都在这里完成（白照片 / 夜照片同一套控件） */
  if(isPhotoTheme(id)){
    toast(photoData ? `已切到${THEME_BY_ID[id].name} · 可继续调背景图透明度 / 毛玻璃强度` : `已切到${THEME_BY_ID[id].name} · 在面板里上传一张背景图`);
    return;
  }
  closeThemePanel(false);
  toast(`主题已切换：${THEME_BY_ID[id].name} · 下次打开仍是这套`);
}
function openThemePanel(){
  if(themeOpen) return;
  themeOpen = true; themeReturnFocus = document.activeElement;
  themePop.classList.add('on'); themePop.setAttribute('aria-hidden', 'false');
  themeBtn.classList.add('on'); themeBtn.setAttribute('aria-expanded', 'true');
  document.body.classList.add('theme-open');
  syncThemeUI();
  const cur = themePop.querySelector('.tp-card[aria-checked="true"]') || themePop.querySelector('.tp-card');
  if(cur) requestAnimationFrame(() => cur.focus({preventScroll:true}));
}
function closeThemePanel(revert = true){
  if(!themeOpen) return;
  themeOpen = false;
  themePop.classList.remove('on'); themePop.setAttribute('aria-hidden', 'true');
  themeBtn.classList.remove('on'); themeBtn.setAttribute('aria-expanded', 'false');
  document.body.classList.remove('theme-open');
  if(revert && previewTheme){
    previewTheme = null;
    document.documentElement.setAttribute('data-theme', activeTheme);
    document.documentElement.setAttribute('data-theme-source', 'user');
  }
  syncThemeUI();
  if(themeReturnFocus && themeReturnFocus.focus) themeReturnFocus.focus();
  themeReturnFocus = null;
}
function toggleThemePanel(){ themeOpen ? closeThemePanel(true) : openThemePanel(); }
function moveThemeFocus(key){
  const cards = [...themePop.querySelectorAll('.tp-card')];
  if(!cards.length) return;
  const i = cards.indexOf(document.activeElement);
  let n = i < 0 ? 0 : i;
  if(key === 'ArrowRight' || key === 'ArrowDown') n = (i + 1 + cards.length) % cards.length;
  else if(key === 'ArrowLeft' || key === 'ArrowUp') n = (i - 1 + cards.length) % cards.length;
  else if(key === 'Home') n = 0;
  else if(key === 'End') n = cards.length - 1;
  cards[n].focus();
}
buildThemeCards();
syncThemeUI();
themeBtn.addEventListener('click', e => { e.stopPropagation(); toggleThemePanel(); });
document.getElementById('themeClose').addEventListener('click', () => closeThemePanel(true));
document.getElementById('themeReset').addEventListener('click', () => {
  applyGlass(GLASS_DEFAULTS);
  postHost({ action: 'glass', alpha: GLASS_DEFAULTS.alpha, blur: GLASS_DEFAULTS.blur });
  commitTheme(DEFAULT_THEME);
});
themePop.addEventListener('mouseleave', () => {
  /* 正在拖滑杆时不撤销预览：指针拖出面板边缘是常见操作，不能把玻璃调节区一起收掉 */
  const ae = document.activeElement;
  if(themeOpen && ae && themePop.contains(ae) && ae.matches && ae.matches('input[type="range"]')) return;
  if(previewTheme){
    previewTheme = null;
    document.documentElement.setAttribute('data-theme', activeTheme);
    document.documentElement.setAttribute('data-theme-source', 'user');
    syncThemeUI();
  }
});
document.addEventListener('pointerdown', e => {
  if(!themeOpen) return;
  if(themePop.contains(e.target) || themeBtn.contains(e.target)) return;
  closeThemePanel(true);
}, true);
window.addEventListener('message', e => {
  const d = e.data || {};
  if(d.__pshHost && d.type === 'theme' && THEME_BY_ID[d.theme]){
    activeTheme = d.theme; previewTheme = null;
    document.documentElement.setAttribute('data-theme', d.theme);
    document.documentElement.setAttribute('data-theme-source', 'host');
    syncThemeUI();
  }
  if(d.__pshHost && d.type === 'glass'){
    applyGlass(d);
    syncThemeUI();
  }
  if(d.__pshHost && d.type === 'type' && window.TypeKit){
    TypeKit.apply(d.state, true);
  }
});

/* ================= 窗口尺寸：唯一入口 ================= */
let resizeTimer = 0;
function onViewportChange(){
  document.body.classList.add('resizing');
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => document.body.classList.remove('resizing'), 180);
  checkAutoList();
  scheduleLayout();
  updateBadge();
}
window.addEventListener('resize', onViewportChange);
window.addEventListener('orientationchange', onViewportChange);
if(window.visualViewport) window.visualViewport.addEventListener('resize', onViewportChange);

/* ================= 布局模式：切换 / 拖拽 / 保存复用 ================= */
const modeBar = document.getElementById('modeBar');
const modeTagEl = document.getElementById('modeTag');
const saveModeBtn = document.getElementById('saveModeBtn');
const resetModeBtn = document.getElementById('resetModeBtn');

function updateModeTag(){
  if(!modeTagEl) return;
  modeTagEl.textContent = MODE_DESC[mode];
}
function syncModeUI(){
  document.body.dataset.mode = mode;
  if(modeBar){
    modeBar.querySelectorAll('.mchip').forEach(b => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const chip = modeBar.querySelector('.mchip[data-mode="custom"]');
    if(chip) chip.hidden = !customPts;
  }
  if(saveModeBtn) saveModeBtn.hidden = mode !== 'manual';
  if(resetModeBtn) resetModeBtn.hidden = mode !== 'manual';
  updateModeTag();
}
function seedManualDefault(){
  const w = layoutW || scene.clientWidth || 1, h = layoutH || scene.clientHeight || 1;
  manualPts = defaultCustomPts(w, h, sizesFor(layoutU || 1));
}
function setMode(next){
  if(LAYOUT_MODES.indexOf(next) < 0) return;
  if(next === 'custom' && !customPts){ toast('还没有自定义布局：先在「手动」里拖好，再点保存'); return; }
  if(next === mode && next !== 'manual') return;
  if(next === 'manual'){
    if(customPts) manualPts = JSON.parse(JSON.stringify(customPts));
    else if(!manualPts) seedManualDefault();
  }
  mode = next;
  document.body.classList.remove('fish-head-hover');
  storageSet(MODE_KEY, mode);
  /* 进 Qoder：列表视图让路；停掉 2D 自转（Qoder 有自己的环绕开关） */
  if(mode === 'qoder'){
    if(listOn) setList(false);
    if(spinRaf){ cancelAnimationFrame(spinRaf); spinRaf = 0; }
    zoom = 1;
    if(zoomLabel) zoomLabel.textContent = '100%';
  }
  syncModeUI();
  layout();
  /* 出 Qoder：恢复 2D 自转（只有用户没关过「旋转」才恢复） */
  if(mode !== 'qoder' && spinOn && !spinRaf){
    spinLast = 0;
    try{ spinRaf = requestAnimationFrame(spinStep); }catch(e){}
  }
  /* 切出竖形后发现窗口已小到该退列表，立刻走同一条回退判定（竖形本身不退） */
  checkAutoList();
  /* 切进竖形从链首开始看；切出后也把场景滚回原点，避免下一次模式继承滚动位置 */
  scene.scrollTop = 0;
  if(next !== 'manual') toast('布局 · ' + MODE_DESC[next]);
}
function saveCustom(){
  if(mode !== 'manual' || !manualPts){ toast('先拖动节点调整，再保存'); return; }
  customPts = JSON.parse(JSON.stringify(manualPts));
  storageSet(CUSTOM_KEY, {pts: customPts, savedAt: Date.now()});
  mode = 'custom';
  storageSet(MODE_KEY, mode);
  syncModeUI(); layout();
  toast('已保存为「自定义」布局 · 刷新后仍在');
}
function resetManual(){
  manualPts = null;
  layout();
  toast('已复位到椭圆轨道 · 未保存的手动调整已清除');
}
/* 2.13.37：自定义左下角「复位」—— 回到默认圆形布局（完整圆 + 5 节点等角 72° + 100% 视角） */
function resetCustom(){
  const w = scene.clientWidth || layoutW || 1, h = scene.clientHeight || layoutH || 1;
  customPts = defaultCustomPts(w, h, sizesFor(layoutU || 1));
  manualPts = JSON.parse(JSON.stringify(customPts));
  storageSet(CUSTOM_KEY, {pts: customPts, savedAt: Date.now()});
  mode = 'custom';
  storageSet(MODE_KEY, mode);
  setZoom(1);
  syncModeUI();
  layout();
  toast('已复位：完整圆 + 默认布局');
}

/* ================= Qoder 深空舱（2026-12-10 新增布局模式） =================
   外壳是一份独立单文件（完整 CSS 3D + 自己的页脚功能区），这里把它放进 iframe：
   · 独立文档 = 独立 CSS / ID 作用域，10 套主题与椭圆 / 鱼骨模式零污染；
   · 数据只注入同一份 MODULES / META（不另算一套口径）；
   · 点节点 / 中心 $ → postMessage 回来 → openDialog 开既有舱窗。
   srcdoc 只在首次进入 Qoder 时生成（不进就不解码这 ~220KB 字符串）。 */
let qoderReady = false, qoderHtml = '';
function qoderDocument(){
  const el = document.getElementById('qoderShellB64');
  if(!el) return '';
  if(!qoderHtml){
    const b64 = String(el.textContent || '').trim();
    if(!b64) return '';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    qoderHtml = new TextDecoder('utf-8').decode(bytes);
  }
  const boot = { modules: MODULES, meta: META };
  const json = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  /* 用函数返回值替换：JSON 里的 $ 序列不能被 String.replace 当成替换模式 */
  return qoderHtml.replace('/*__QODER_BOOT__*/null', () => json);
}
function ensureQoder(){
  const frame = document.getElementById('qoderFrame');
  if(!frame || qoderReady) return;
  const html = qoderDocument();
  if(!html) return;
  frame.srcdoc = html;
  qoderReady = true;
}
/* 外壳里点节点 / 中心 $ → 开 deck 既有舱窗（0-4 = 五轨道，-1 = 资金） */
window.addEventListener('message', (e) => {
  const d = e.data;
  if(!d || !d.__qoder) return;
  if(d.action === 'select'){
    const id = d.i === -1 ? FUND_ID : TRACK_IDS[d.i];
    if(id) openDialog(id);
  } else if(d.action === 'refresh'){
    postHost({ action: 'refresh' });
  } else if(d.action === 'fullscreen'){
    if(fsStageBtn){
      fsStageBtn.textContent = d.on ? '⛶ 退出' : '⛶ 全屏';
      fsStageBtn.setAttribute('aria-pressed', d.on ? 'true' : 'false');
    }
  } else if(d.action === 'fullscreenRequest'){
    toggleStageFullscreen();
  }
});

function openCard(id){
  if(mode === 'manual' && Date.now() - dragEndedAt < 320) return;
  if(Date.now() < osClickSuppressUntil) return;   /* 3D 拖拽刚结束：这次 click 是拖出来的，不开舱窗 */
  openDialog(id);
}
function nodeNormFromEvent(e){
  const r = scene.getBoundingClientRect();
  const sz = sizeOf(dragState.id, sizesFor(layoutU));
  const m = marginFor(r.width, r.height) * 0.4;
  const mx = (sz.w / 2 + m) / Math.max(1, r.width), my = (sz.h / 2 + m) / Math.max(1, r.height);
  return {
    nx: clamp((e.clientX - r.left) / Math.max(1, r.width), mx, 1 - mx),
    ny: clamp((e.clientY - r.top) / Math.max(1, r.height), my, 1 - my)
  };
}
function onCardDown(e){
  if(mode !== 'manual') return;
  if(e.button != null && e.button !== 0) return;
  const el = e.currentTarget;
  /* 资金中心块固定不动：手动模式只拖 5 张轨道卡 */
  if(el.classList.contains('node-center')) return;
  if(!manualPts) seedManualDefault();
  dragState = {id: el.dataset.id, pid: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, el};
  try{ el.setPointerCapture(e.pointerId); }catch(err){}
  el.classList.add('dragging');
}
function onCardMove(e){
  if(!dragState || e.pointerId !== dragState.pid) return;
  if(!dragState.moved && Math.hypot(e.clientX - dragState.sx, e.clientY - dragState.sy) < 3) return;
  dragState.moved = true;
  if(!manualPts) seedManualDefault();
  manualPts[dragState.id] = nodeNormFromEvent(e);
  scheduleLayout();
}
function onCardUp(e){
  if(!dragState || (e.pointerId != null && e.pointerId !== dragState.pid)) return;
  if(dragState.moved) dragEndedAt = Date.now();
  dragState.el.classList.remove('dragging');
  try{ dragState.el.releasePointerCapture(dragState.pid); }catch(err){}
  dragState = null;
}
nodesEl.querySelectorAll('.node,.sat').forEach(el => {
  el.addEventListener('pointerdown', onCardDown);
  el.addEventListener('pointermove', onCardMove);
  el.addEventListener('pointerup', onCardUp);
  el.addEventListener('pointercancel', onCardUp);
});
if(modeBar) modeBar.querySelectorAll('.mchip').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

/* 2026-12-11 主理人：全局「真实数据」开关——所有形态生效，Qoder 通过消息同步，选择记 localStorage */
const DATA_KEY = 'chaindeck.data.v1';
let dataOn = (function(){ try { return (localStorage.getItem(DATA_KEY) || 'off') === 'on'; } catch(e) { return false; } })();
function qoderDataMsg(on){
  try {
    const f = document.getElementById('qoderFrame');
    if(f && f.contentWindow) f.contentWindow.postMessage({ __qoderHost: true, type: 'data', on: !!on }, '*');
  } catch(e) {}
}
function applyDataMode(on){
  dataOn = !!on;
  document.body.dataset.data = dataOn ? 'on' : 'off';
  try { localStorage.setItem(DATA_KEY, dataOn ? 'on' : 'off'); } catch(e) {}
  const b = document.getElementById('dataBtn');
  if(b){ b.setAttribute('aria-pressed', String(dataOn)); b.textContent = dataOn ? '数据 开' : '数据 关'; }
  qoderDataMsg(dataOn);
}
(function ensureDataBtn(){
  if(!modeBar || document.getElementById('dataBtn')) return;
  const b = document.createElement('button');
  b.id = 'dataBtn'; b.type = 'button';
  b.className = 'mchip data-chip';
  b.title = '显示 / 隐藏真实数据（所有形态，含 Qoder）';
  modeBar.appendChild(b);
  b.addEventListener('click', () => applyDataMode(!dataOn));
  applyDataMode(dataOn);
})();

/* ================= 椭圆 3D：拖拽旋转 + 原型接口（CreationOS 等价物） ================= */
/* 2026-12-10 2.13.3 拖拽重写（主理人：「之前不能转动」）：
   · 旧逻辑一按到卡就 return —— 板面铺满视口时几乎找不到能拖的空白 → 手感=转不动。
     现在整个 3D 视口（含板面）都能起拖；拖动超过 4px 才算拖，松手后 350ms 内屏蔽卡的 click，
     所以「点卡开舱窗」「按住拖动转视角」两件事不打架。
   · setPointerCapture 到 scene：拖出视口/拖到侧栏上也不会丢事件。 */
let osDrag = null;
let osClickSuppressUntil = 0;
const OS_DRAG_THRESHOLD = 4;
function osEndDrag(e){
  if(!osDrag) return;
  const moved = osDrag.moved;
  if(moved) osClickSuppressUntil = Date.now() + 350;
  if(e && e.pointerId != null && scene.hasPointerCapture && scene.hasPointerCapture(e.pointerId)){
    try{ scene.releasePointerCapture(e.pointerId); }catch(err){}
  }
  osDrag = null;
  scene.classList.remove('os-dragging');
}
scene.addEventListener('pointerdown', e => {
  if(mode !== 'ellipse') return;
  if(e.button != null && e.button !== 0) return;
  if(document.querySelector('#dialog.on')) return;           /* 舱窗打开时不抢拖拽 */
  osDrag = {x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, moved: false};
  scene.classList.add('os-dragging');
  /* ⛔ 这里不能立刻 setPointerCapture：一旦捕获，click 会被重定向到 scene，板点不开舱窗。
     等真的拖动（超过阈值）再捕获。 */
});
scene.addEventListener('pointermove', e => {
  if(!osDrag || (e.pointerId != null && e.pointerId !== osDrag.pid)) return;
  if(!osDrag.moved && Math.hypot(e.clientX - osDrag.x0, e.clientY - osDrag.y0) < OS_DRAG_THRESHOLD) return;
  if(!osDrag.moved){
    osDrag.moved = true;
    try{ scene.setPointerCapture(osDrag.pid); }catch(err){}
  }
  const dx = e.clientX - osDrag.x, dy = e.clientY - osDrag.y;
  osDrag.x = e.clientX; osDrag.y = e.clientY;
  osRy += dx * 0.34;
  osRx = clamp(osRx - dy * 0.26, -78, 78);
  applyOsView();
});
scene.addEventListener('pointerup', osEndDrag);
scene.addEventListener('pointercancel', osEndDrag);

/* ================= 三组尺寸档位（图标 / 文字 / 环，1–6 档） =================
   2026-12-10 2.13.6：图标档整盘等比缩放「板 + 板内图标 + 中心 $」；文字档只改字号；
   环档只改基座半径（板沿环外移/内收）。冲突时自动夹住并提示，⛔ 不允许叠。 */
(function initTrimBar(){
  osLoadTrim();
  const bar = document.getElementById('trimBar');
  if(!bar) return;
  bar.querySelectorAll('.tg-chip').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const k = btn.dataset.trim, lv = Number(btn.dataset.lv);
      if(!k || !lv) return;
      if(btn.classList.contains('na')){
        osTrimHint('该档在当前组合下放不下（会叠板/出界），已禁用');
        return;
      }
      osSetTrim(k, lv);
    });
  });
  osSyncTrimUI();
})();

/* 自转开关：左下角按钮 + 启动（悬停不暂停，只有拖拽暂停，见 spinStep） */
(function initSpin(){
  const btn = document.getElementById('spinBtn');
  if(btn) btn.addEventListener('click', () => setSpin(!spinOn));
  const fbtn = document.getElementById('flowBtn');
  if(fbtn) fbtn.addEventListener('click', () => setFlow(!flowOn));
  setFlow(flowOn);
  setSpin(true);
})();
(function exposeCreationOS(){
  const osNodes = TRACK_IDS.map(id => nodesEl.querySelector(`.node[data-id="${id}"]`)).filter(Boolean);
  const hooks = [];
  function setActive(i){
    osNodes.forEach(n => n.classList.remove('active'));
    if(osNodes[i]) osNodes[i].classList.add('active');
  }
  osNodes.forEach((node, i) => node.addEventListener('click', () => {
    setActive(i);
    hooks.forEach(fn => { try { fn(i, osNodes[i]); } catch(e){} });
  }));
  window.CreationOS = {
    nodes: osNodes,
    setNode(i, cfg){
      const el = osNodes[i];
      if(!el || !cfg) return false;
      const q = sel => el.querySelector(sel);
      if(cfg.name && q('.nm')) q('.nm').textContent = cfg.name;
      if(cfg.sub && q('.en')) q('.en').textContent = cfg.sub;
      if(cfg.idx && q('.idx')) q('.idx').textContent = cfg.idx;
      if(cfg.val !== undefined && q('.kpi b')) q('.kpi b').textContent = String(cfg.val);
      if(cfg.unit !== undefined && q('.kpi span')) q('.kpi span').textContent = String(cfg.unit);
      if(cfg.key) el.dataset.id = cfg.key;
      return true;
    },
    select(i){ if(!osNodes[i]) return false; setActive(i); hooks.forEach(fn => { try { fn(i, osNodes[i]); } catch(e){} }); return true; },
    rotateTo(yaw, pitch){
      if(typeof yaw === 'number') osRy = yaw;
      if(typeof pitch === 'number') osRx = clamp(pitch, -78, 78);
      applyOsView();
    },
    getView(){ return {ry: osRy, rx: osRx, spin: osSpin, spinOn}; },
    setSpin(on){ setSpin(on); return spinOn; },
    setSpinAngle(deg){ osSpin = Number(deg) || 0; applyOsView(); return osSpin; },
    getTrim(){ return Object.assign({}, osTrim, { resolved: Object.assign({}, osTrimResolved) }); },
    setTrim(k, lv){ if(!OS_TRIM_KEY[k]) return null; osSetTrim(k, lv); return Object.assign({}, osTrim, { resolved: Object.assign({}, osTrimResolved) }); },
    layout(){ layout(); return Object.assign({}, osTrim, { resolved: Object.assign({}, osTrimResolved) }); },
    onSelect(fn){ if(typeof fn === 'function') hooks.push(fn); }
  };
})();
if(saveModeBtn) saveModeBtn.addEventListener('click', saveCustom);
const resetCustomBtn = document.getElementById('resetCustomBtn');
if(resetCustomBtn) resetCustomBtn.addEventListener('click', resetCustom);
if(resetModeBtn) resetModeBtn.addEventListener('click', resetManual);
document.addEventListener('keydown', e => {
  const tag = (e.target && e.target.tagName || '').toLowerCase();
  if(tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if(e.metaKey || e.ctrlKey || e.altKey) return;
  if(e.key === 'm' || e.key === 'M'){
    const list = customPts ? LAYOUT_MODES : LAYOUT_MODES.filter(m => m !== 'custom');
    const i = list.indexOf(mode);
    setMode(list[(i + 1) % list.length]);
    e.preventDefault();
    return;
  }
  /* 2.13.6：三组档位键盘 [ ]（图标）/ , .（文字）/ - =（环） */
  if(e.key === '['){ osSetTrim('icon', osTrim.icon - 1); e.preventDefault(); }
  else if(e.key === ']'){ osSetTrim('icon', osTrim.icon + 1); e.preventDefault(); }
  else if(e.key === ','){ osSetTrim('text', osTrim.text - 1); e.preventDefault(); }
  else if(e.key === '.'){ osSetTrim('text', osTrim.text + 1); e.preventDefault(); }
  else if(e.key === '-'){ osSetTrim('ring', osTrim.ring - 1); e.preventDefault(); }
  else if(e.key === '='){ osSetTrim('ring', osTrim.ring + 1); e.preventDefault(); }
});
/* 2026-12-10：8 节点换成 6 节点，旧自定义布局里存的是 leads/retouch/delivery… 的坐标。
   这些 id 已经不存在，留着会让新节点挤在默认位、和旧点重叠 —— 检测到就整层丢掉，回椭圆。 */
const LEGACY_DECK_IDS = ['leads','retouch','delivery','cash','repeat','growth','booking','shoot','ops'];
const hasLegacyPts = (pts) => !!pts && Object.keys(pts).some((k) => LEGACY_DECK_IDS.indexOf(k) >= 0);
(function initModes(){
  let savedMode = storageGet(MODE_KEY);
  let savedCustom = storageGet(CUSTOM_KEY);
  if(hasLegacyPts(savedCustom && savedCustom.pts)){
    savedCustom = null; savedMode = 'ellipse';
    try { localStorage.removeItem(CUSTOM_KEY); localStorage.removeItem(MODE_KEY); } catch(e){}
  }
  if(savedCustom && savedCustom.pts) customPts = savedCustom.pts;
  if(typeof savedMode === 'string' && LAYOUT_MODES.indexOf(savedMode) >= 0) mode = savedMode;
  if(mode === 'custom' && !customPts) mode = 'ellipse';
  if(mode === 'manual') manualPts = customPts ? JSON.parse(JSON.stringify(customPts)) : null;
  syncModeUI();
})();

/* ================= 启动 ================= */
layout();
checkAutoList();
updateBadge();
applySearch();
setTimeout(layout, 80);
setTimeout(layout, 400);
if(ROUTE && ROUTE.node && MODULES[ROUTE.node]) openDialog(ROUTE.node, ROUTE.tab || 'overview');

/* ================= 测试/调试钩子（只读） ================= */
window.__chainDeck = {
  MODULES, ALL_IDS, ORBIT_IDS, ACTIONS,
  openDialog, closeDialog, setList, openThemePanel, commitTheme,
  setZoom, layout,
  setMode, saveCustom, resetManual,
  get mode(){ return mode; },
  get custom(){ return customPts; },
  LAYOUT_MODES, MODE_LABEL,
  THEMES, THEME_KEY, DEFAULT_THEME, THEME_IDS,
  get meta(){ return META; },
  get glassLite(){ return attrOn(document.documentElement,'data-glass-lite'); },
  get glassFreeze(){ return attrOn(document.documentElement,'data-glass-freeze'); },
  setGlassLite, setGlassFreeze,
  get parallax(){ return parallaxOn(); },
  setParallax,
  get theme(){ return activeTheme; },
  get previewTheme(){ return previewTheme; },
  get current(){ return current; },
  get zoom(){ return zoom; },
  get geo(){ return geo; },
  get orbit(){ return orbit; },
  get qoderReady(){ return qoderReady; },
  get layoutCount(){ return layoutCount; }
};

/* ============================================================
   性能：空闲冻结（2026-12-09）
   3 秒无输入 / 窗口失焦 / 页面隐藏 → body.is-idle，暂停常驻动画；
   任何输入立即恢复。仅动动画，不改静态渲染。
   ============================================================ */
(function(){
  var IDLE_MS = 3000, timer = 0, idle = false;
  function setIdle(v){
    if (v === idle) return;
    idle = v;
    document.body.classList.toggle('is-idle', v);
  }
  function wake(){
    setIdle(false);
    clearTimeout(timer);
    timer = setTimeout(function(){ setIdle(true); }, IDLE_MS);
  }
  ['pointermove','pointerdown','keydown','wheel','touchstart','focus'].forEach(function(ev){
    window.addEventListener(ev, wake, { passive: true });
  });
  window.addEventListener('blur', function(){ setIdle(true); });
  document.addEventListener('visibilitychange', function(){
    if (document.hidden) setIdle(true); else wake();
  });
  wake();
})();

/* ===== 按面板不透明度（2026-12-09 主理人要求：每块面板一个滑杆 + 一个「实/透」按钮） ===== */
(function(){
  var KEY = 'psh-panel-alpha:v1';
  var KEYS = ['node','rail','pillar','act','topbar','dock','modes'];
  var DEF = { node:92, rail:92, pillar:92, act:92, topbar:92, dock:92, modes:92 }; /* 与赛博灰同档：面 95/92 */
  var PA = Object.assign({}, DEF);
  try{
    var saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    KEYS.forEach(function(k){ if(typeof saved[k] === 'number') PA[k] = Math.round(Math.min(100, Math.max(0, saved[k]))); });
  }catch(e){}
  function sync(){
    KEYS.forEach(function(k){
      document.documentElement.style.setProperty('--pa-' + k, String(PA[k] / 100));
      var inp = document.querySelector('[data-pa="' + k + '"]');
      if(inp){ inp.value = String(PA[k]); inp.style.setProperty('--p', PA[k] + '%'); }
      var out = document.querySelector('[data-pa-out="' + k + '"]');
      if(out) out.textContent = PA[k] + '%';
      var btn = document.querySelector('[data-pa-toggle="' + k + '"]');
      if(btn){ btn.textContent = PA[k] >= 50 ? '实' : '透'; btn.classList.toggle('on', PA[k] >= 50); }
    });
    try{ localStorage.setItem(KEY, JSON.stringify(PA)); }catch(e){}
  }
  /* 白色系毛玻璃主题（纯白 / 米白 / 彩虹白天）：面板背景固定 100% 不透明（2026-12-09 主理人要求） */
  var WHITE_THEMES = { 'glass-white':1, 'glass-cream':1, 'glass-day':1 };
  var lastTheme = null;
  function applyWhitePreset(){
    var t = document.documentElement.getAttribute('data-theme') || '';
    if(t === lastTheme) return;
    lastTheme = t;
    if(WHITE_THEMES[t]){ KEYS.forEach(function(k){ PA[k] = 92; }); sync(); }
  }
  try{
    new MutationObserver(applyWhitePreset)
      .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }catch(e){}
  applyWhitePreset();

  document.querySelectorAll('[data-pa]').forEach(function(inp){
    inp.addEventListener('input', function(){ PA[inp.getAttribute('data-pa')] = Number(inp.value); sync(); });
  });
  document.querySelectorAll('[data-pa-toggle]').forEach(function(btn){
    btn.addEventListener('click', function(){
      var k = btn.getAttribute('data-pa-toggle');
      PA[k] = PA[k] >= 50 ? 0 : 100;
      sync();
    });
  });
  sync();
})();

/* ================= 字体统一入口（宿主注入 / 回传宿主） ================= */
if(window.TypeKit){
  TypeKit.init({
    buttonId: 'typeBtn',
    initial: BOOT.type,
    persist: false,
    onChange: (next) => postHost({ action: 'type', type: next })
  });
}
