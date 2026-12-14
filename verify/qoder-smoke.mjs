#!/usr/bin/env node
/**
 * Qoder 深空舱冒烟：真实 console.html → deck iframe → 切到 Qoder 模式
 * 检查：模式 chip、iframe 数据注入、六个模块展示值、左下角四按钮交互与位置、
 *       舱窗回调、shell 自测 71/71。
 *
 *   node verify/serve-hub.mjs --port 18801 &
 *   node verify/qoder-smoke.mjs [--base http://127.0.0.1:18801] [--shot /tmp/qoder.png] [--json /tmp/qoder.json]
 */
import { launch, goto, evaluate, screenshot, setViewport } from './lib.mjs'
import { writeFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d }
const base = (arg('--base', 'http://127.0.0.1:18801')).replace(/\/$/, '')
const shot = arg('--shot', '')
const jsonPath = arg('--json', '')
const out = { ok: false, checks: [] }
const check = (id, pass, detail) => { out.checks.push({ id, pass: !!pass, detail }); if (!pass) out.ok = false }

const browser = await launch({ width: 1440, height: 1000 })
const { cdp } = browser
try {
  await setViewport(cdp, 1440, 1000)
  await goto(cdp, base + '/console.html?deck=1', {
    ready: `(()=>{const f=document.querySelector('#cdFrame');return !!(f&&f.contentDocument&&f.contentDocument.querySelectorAll('.node').length>=6)})()`,
    timeout: 20000,
  })
  await evaluate(cdp, 'new Promise(r=>setTimeout(r,600))')

  /* 1. 布局模式条：椭圆/手动/鱼骨/竖向鱼/Qoder 并列 */
  const chips = await evaluate(cdp, `(()=>{const d=document.querySelector('#cdFrame').contentDocument;return [...d.querySelectorAll('#modeBar .mchip')].map(b=>b.dataset.mode+':'+b.textContent.trim())})()`)
  check('mode-chips', chips.join('|').includes('qoder:Qoder') && chips.join('|').includes('ellipse:椭圆'), chips)

  /* 2. 点 Qoder → iframe 注入真实数据 */
  const entered = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const b=d.querySelector('#modeBar .mchip[data-mode="qoder"]');
    if(!b) return 'no-chip';
    b.click();
    return d.body.dataset.mode;
  })()`)
  check('enter-qoder', entered === 'qoder', entered)

  const booted = await evaluate(cdp, `new Promise(r=>{
    const t0=Date.now();
    (function w(){
      const d=document.querySelector('#cdFrame').contentDocument;
      const q=d&&d.querySelector('#qoderFrame');
      const c=q&&q.contentDocument;
      const ok=c&&c.documentElement&&c.documentElement.getAttribute('data-qoder-data')==='on';
      if(ok) return r(true);
      if(Date.now()-t0>10000) return r(false);
      setTimeout(w,100);
    })();
  })`)
  check('qoder-boot', booted === true, booted)

  /* 3. 读外壳 DOM（六个模块 + 状态灯 + 页脚四个按钮） */
  const read = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const q=d.querySelector('#qoderFrame');
    const c=q.contentDocument, w=q.contentWindow;
    const $=s=>c.querySelector(s);
    const txt=el=>el?el.textContent.trim():'';
    const vis=el=>!!(el&&!el.hidden);
    const nodes=[...c.querySelectorAll('.node')].map(n=>({key:n.dataset.key,aria:n.getAttribute('aria-label')}));
    const cards=[...c.querySelectorAll('.card')].map(ch=>({
      id:ch.dataset.id||'',
      en:txt(ch.querySelector('.en')),
      idx:txt(ch.querySelector('.idx')),
      nm:txt(ch.querySelector('.nm')),
      kpi:txt(ch.querySelector('.kpi')),
      sub:vis(ch.querySelector('.dline'))?txt(ch.querySelector('.dline')):'',
      dot:(ch.querySelector('.dot')||{}).className||'',
      ws:getComputedStyle(ch.querySelector('.dline')).whiteSpace,
      plain:!/[·（）()，,、：:；;¥￥]/.test(ch.querySelector('.dline').textContent),
      w:ch.offsetWidth, h:ch.offsetHeight
    }));
    const metricShown=[...c.querySelectorAll('.node .metric')].filter(m=>getComputedStyle(m).display!=='none').length;
    const rp=c.querySelector('#actionPanel').getBoundingClientRect(), pp=c.querySelector('#pillarPanel').getBoundingClientRect();
    const sig=c.querySelector('.sigil').getBoundingClientRect(), rail=c.querySelector('.rail').getBoundingClientRect();
    const vw=c.defaultView.innerWidth;
    const st=c.querySelector('#statusPill').getBoundingClientRect(), nt=c.querySelector('#statusNote').getBoundingClientRect();
    const panels={
      left:!!c.querySelector('#pillarPanel'), right:!!c.querySelector('#actionPanel'),
      pillarVisible:getComputedStyle(c.querySelector('#pillarPanel')).display!=='none', actionVisible:getComputedStyle(c.querySelector('#actionPanel')).display!=='none',
      rightTop:+rp.top.toFixed(1), statusBottom:+Math.max(st.bottom,nt.bottom).toFixed(1),
      pillars:[...c.querySelectorAll('.sp-item span')].map(e=>e.textContent.trim()),
      acts:[...c.querySelectorAll('.sp-act')].map(e=>[e.querySelector('b').textContent.trim(),e.querySelector('span').textContent.trim(),e.querySelector('strong').textContent.trim()].join('|')),
      pillar:{top:+pp.top.toFixed(0),bottom:+pp.bottom.toFixed(0),w:c.querySelector('#pillarPanel').offsetWidth,left:+pp.left.toFixed(0)},
      action:{top:+rp.top.toFixed(0),bottom:+rp.bottom.toFixed(0),w:c.querySelector('#actionPanel').offsetWidth,left:+rp.left.toFixed(0)},
      sigil:{top:+sig.top.toFixed(0),bottom:+sig.bottom.toFixed(0),right:+sig.right.toFixed(0)}, rail:{bottom:+rail.bottom.toFixed(0)}, vw,
      panelBg:getComputedStyle(c.querySelector('#actionPanel')).backgroundImage,
      sigilBg:getComputedStyle(c.querySelector('.sigil')).backgroundImage
    };
    const f=$('footer.hud-bottom');
    const fr=f.getBoundingClientRect();
    const btns=[...f.querySelectorAll('button')].map(b=>{
      const r=b.getBoundingClientRect();
      return {id:b.id,text:txt(b),x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1),pressed:b.getAttribute('aria-pressed')};
    });
    return {
      nodes, cards, metricShown, panels,
      coreMoney:vis($('#coreMoney'))?txt($('#coreMoney')):'',
      coreMetric:txt($('#coreMetric')),   /* 已隐藏但文本仍在，仍校验数据口径 */
      coreMetricHidden:getComputedStyle($('#coreMetric')).display === 'none',
      coreMetricStyle:(()=>{const e=$('#coreMetric');const c=getComputedStyle(e);return {color:c.color,weight:c.fontWeight,anim:c.animationName,iter:c.animationIterationCount}})(),
      status:{state:$('#statusPill').getAttribute('data-state'),text:txt($('#statusText')),note:$('#statusNote').innerHTML},
      osbar:txt($('.osbar')),
      footer:{x:+fr.x.toFixed(1),y:+fr.y.toFixed(1),w:+fr.width.toFixed(1),h:+fr.height.toFixed(1),btns},
      viewport:{w:w.innerWidth,h:w.innerHeight},
      view:w.CreationOS.getView(),
      backdropFilter: (()=>{let n=0;c.querySelectorAll('*').forEach(e=>{const v=getComputedStyle(e).backdropFilter;if(v&&v!=='none')n++});return n})(),
      dom:{nodes:c.querySelectorAll('.node').length,beams:c.querySelectorAll('.beam .pkt').length,peds:c.querySelectorAll('.ped .sweep').length,cards:c.querySelectorAll('.card').length,tuner:c.querySelectorAll('#tunerRows input[type=range]').length}
    };
  })()`)
  out.ui = read

  /* 3.1 逐字段核对：快照 → deckModules → 外壳 DOM 必须逐字一致（卡内 kpi/sub/dot） */
  const map = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const W=d.defaultView; const MOD=W.__chainDeck.MODULES;
    const c=d.querySelector('#qoderFrame').contentDocument;
    const TRACK=['create','ops','booking','shoot','post'];
    const DOT={danger:'bad',warn:'warn'};
    const cards=[...c.querySelectorAll('.card')], nodes=[...c.querySelectorAll('.node')];
    const rows=TRACK.map((id,i)=>{
      const m=MOD[id], ch=cards[i];
      const k=(m.kpis||[])[0]||['','',''];
      const kpiTxt=[k[0],k[1],k[2]].map(x=>x==null?'':String(x)).join('').replace(/\s+/g,'');
      const dl=ch.querySelector('.dline');
      return {
        id,
        kpiOk: ch.querySelector('.kpi').textContent.replace(/\s+/g,'')===kpiTxt,
        dotOk: (ch.querySelector('.dot').className||'')===('dot'+(DOT[m.sev]?' '+DOT[m.sev]:'')),
        dataOk: !dl.hidden && dl.textContent===String(m.sub||'').slice(0,60),
        dataTruncated: String(m.sub||'').length>60,
        nameOk: ch.querySelector('.nm').textContent===m.name && ch.querySelector('.idx').textContent===m.idx && ch.querySelector('.en').textContent===m.en,
        ariaOk: (nodes[i].getAttribute('aria-label')||'').indexOf(m.pill)>=0,
        shown: ch.querySelector('.kpi').textContent.trim(), expect: kpiTxt
      };
    });
    const f=MOD.fund, k=(f.kpis||[])[0]||[];
    const cm=c.querySelector('#coreMoney'), cmet=c.querySelector('#coreMetric');
    return {
      rows,
      coreMoney:{ok:cm.hidden===true, shown:cm.hidden?'(hidden)':cm.textContent, expect:'hidden'},
      coreMetric:{ok:cmet.textContent===f.sub, shown:cmet.textContent, expect:f.sub},
      meta: W.__chainDeck.meta
    };
  })()`)
  out.mapping = map

  check('nodes-5', read.nodes.length === 5, read.nodes.map(n => n.key))
  check('cards-5', read.cards.length === 5, read.cards.length)
  check('cards-same-size', read.cards.every(x => x.w === read.cards[0].w && x.h === read.cards[0].h) && read.cards[0].w === 110 && read.cards[0].h === 71, read.cards.map(x => x.w + 'x' + x.h))
  check('card-names', read.cards.map(c => c.idx + c.nm).join('|') === '01创作|02运营|03定档|04拍摄|05后期', read.cards.map(c => c.idx + c.nm))
  check('card-kpi', read.cards.every(c => /\d/.test(c.kpi)), read.cards.map(c => c.kpi))
  check('card-sub', read.cards.every(c => c.sub.length > 0), read.cards.map(c => c.sub))
  check('card-dline-single-line', read.cards.every(c => c.ws === 'nowrap'), read.cards.map(c => c.ws))
  check('card-dline-plain', read.cards.every(c => c.plain), read.cards.map(c => c.sub))
  check('metric-hidden', read.metricShown === 0, read.metricShown)
  check('panels-present', read.panels.left && read.panels.right && !read.panels.pillarVisible && read.panels.actionVisible && read.panels.acts.length === 5, { pillarVisible: read.panels.pillarVisible, actionVisible: read.panels.actionVisible, acts: read.panels.acts.length })
  check('panels-values', read.panels.acts.every(x => x.indexOf('—') < 0), read.panels.acts)
  check('panels-width-112', read.panels.action.w === 112, read.panels.action.w)
  check('panels-new-layout', read.panels.action.top > read.panels.rail.bottom && read.panels.action.left < read.panels.vw / 2, { action: read.panels.action, rail: read.panels.rail })
  check('panels-no-cover-status', read.panels.action.top >= read.panels.statusBottom + 8, { actionTop: read.panels.action.top, statusBottom: read.panels.statusBottom })
  check('panels-glass-like-sigil', read.panels.panelBg.indexOf('rgba(12, 32, 56, 0.55)') >= 0 && read.panels.sigilBg.indexOf('rgba(12, 32, 56, 0.55)') >= 0, { panelBg: read.panels.panelBg.slice(0,80), sigilBg: read.panels.sigilBg.slice(0,80) })
  check('map-kpi', map.rows.every(r => r.kpiOk), map.rows.map(r => r.shown + ' vs ' + r.expect))
  check('map-dot', map.rows.every(r => r.dotOk), map.rows.map(r => r.id))
  check('map-dline', map.rows.every(r => r.dataOk), map.rows.map(r => r.id))
  check('map-no-truncation', map.rows.every(r => !r.dataTruncated), map.rows.filter(r => r.dataTruncated).map(r => r.id))
  check('map-name-idx-en', map.rows.every(r => r.nameOk), map.rows.map(r => r.id))
  check('map-aria', map.rows.every(r => r.ariaOk), map.rows.map(r => r.id))
  check('map-core-money-hidden', map.coreMoney.ok, map.coreMoney)
  check('map-core-metric', map.coreMetric.ok, map.coreMetric)
  check('map-status-builtAt', read.status.note.indexOf(String(map.meta.builtAt || '').slice(11, 16)) >= 0, { note: read.status.note, builtAt: map.meta.builtAt })
  check('map-status-tables', map.meta.tables && read.status.note.indexOf(String(map.meta.tables.orders)) >= 0 && read.status.note.indexOf(String(map.meta.tables.leads)) >= 0, { note: read.status.note, tables: map.meta.tables })
  check('core-money-hidden', read.coreMoney === '', read.coreMoney)
  /* 节点卡只留节点名：en / idx / kpi / dline 全隐藏，nm 可见 */
  const onlyName = await evaluate(cdp, `(()=>{
    const c=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentDocument;
    const cards=[...c.querySelectorAll('.card')];
    const hidden=(el)=>!el || getComputedStyle(el).display==='none';
    return cards.map(card=>{
      const nm=card.querySelector('.nm');
      return { name:nm?nm.textContent.trim():'', nmVisible:!!nm && !hidden(nm),
               en:hidden(card.querySelector('.en')), idx:hidden(card.querySelector('.idx')),
               kpi:hidden(card.querySelector('.kpi')), dline:hidden(card.querySelector('.dline')) };
    });
  })()`)
  check('card-only-name', onlyName.length===5 && onlyName.every(x=>x.nmVisible && x.name && x.en && x.idx && x.kpi && x.dline), onlyName)

  check('core-metric', read.coreMetric.length > 0, read.coreMetric)
  check('core-metric-hidden', read.coreMetricHidden === true, read.coreMetricHidden)
  /* 悬停（lit 等价）时卡片边缘也要发光（等过渡结束再读） */
  const edge = await evaluate(cdp, `new Promise(r=>{
    const c=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentDocument;
    const card=c.querySelectorAll('.card')[2];
    const before={border:getComputedStyle(card).borderColor, shadow:getComputedStyle(card).boxShadow};
    c.querySelectorAll('.node')[2].classList.add('lit');
    setTimeout(()=>{
      const a=getComputedStyle(card);
      const out={before, lit:{border:a.borderColor, shadow:a.boxShadow}};
      c.querySelectorAll('.node')[2].classList.remove('lit');
      r(out);
    }, 320);
  })`)
  check('card-edge-glow', edge.lit.shadow !== 'none' && edge.lit.border !== edge.before.border, edge)

  /* 默认白色；悬停（lit 等价）时才带模块色并发光 */
  const glow = await evaluate(cdp, `(()=>{
    const c=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentDocument;
    const nm=c.querySelectorAll('.card')[2].querySelector('.nm');
    const def=getComputedStyle(nm).color;
    const n=c.querySelectorAll('.node')[2]; n.classList.add('lit');
    const cs=getComputedStyle(nm);
    const r={def, lit:cs.color, shadow:cs.textShadow};
    n.classList.remove('lit');
    return r;
  })()`)
  check('card-name-default-white', glow.def === 'rgb(255, 255, 255)', glow.def)
  check('card-name-glow', glow.lit !== 'rgb(255, 255, 255)' && glow.shadow !== 'none' && glow.shadow.indexOf('rgb') >= 0, glow)

  /* 流光只能单向朝 $ 流，不能 alternate 来回 */
  const flowDir = await evaluate(cdp, `(()=>{
    const c=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentDocument;
    const p=c.querySelector('.beam .pkt'), cs=getComputedStyle(p);
    return { dir: cs.animationDirection, name: cs.animationName, iter: cs.animationIterationCount };
  })()`)
  check('beam-one-way', flowDir.dir === 'normal' && flowDir.name === 'flowIn' && flowDir.iter === 'infinite', flowDir)

  check('core-metric-plain', !/[·（）()，,、：:；;¥￥]/.test(read.coreMetric), read.coreMetric)
  check('core-metric-style', read.coreMetricStyle.weight === '700' && read.coreMetricStyle.anim === 'corePulse' && read.coreMetricStyle.iter === 'infinite', read.coreMetricStyle)
  const kf = await evaluate(cdp, `(()=>{
    const c=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentDocument;
    let txt='';
    [...c.styleSheets].forEach(sh=>{ try{ [...sh.cssRules].forEach(r=>{ if(r.cssText && r.cssText.indexOf('corePulse')>=0) txt+=r.cssText; }); }catch(e){} });
    return txt;
  })()`)
  check('core-pulse-keyframes', /corePulse/.test(kf) && /rgb\(124, 240, 193\)/.test(kf) && /rgb\(255, 154, 176\)/.test(kf), kf.slice(0, 400))
  check('status-on', read.status.state === 'on' && /LIVE/.test(read.status.text), read.status)
  check('osbar-connected', /FEISHU SNAPSHOT/.test(read.osbar), read.osbar)
  check('no-backdrop-filter', read.backdropFilter === 0, read.backdropFilter)
  check('dom-skeleton', read.dom.nodes === 5 && read.dom.beams === 5 && read.dom.peds === 5 && read.dom.cards === 5, read.dom)

  /* 4. 左下角四个按钮：位置在左下 + 交互可用 */
  const ids = read.footer.btns.map(b => b.id)
  const LEFT=['btnSpin','btnReset','btnAngle','btnFlow','btnTuner'];
  const leftIds=ids.filter(id=>LEFT.indexOf(id)>=0);
  const leftTexts=read.footer.btns.filter(b=>LEFT.indexOf(b.id)>=0).map(b=>b.text);
  check('footer-buttons', leftIds.join(',') === LEFT.join(','), leftIds)
  const left = Math.min(...read.footer.btns.map(b => b.x))
  const bottom = Math.max(...read.footer.btns.map(b => b.y + b.h))
  check('footer-bottom-left', left < 80 && bottom > read.viewport.h - 80, { left, bottom, vh: read.viewport.h })
  check('footer-order', leftTexts.join('|') === '自动环绕|复位视角|自定义角度|数据流|调参', leftTexts)

  const act = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const w=d.querySelector('#qoderFrame').contentWindow, c=w.document, $=s=>c.querySelector(s);
    const r={};
    /* 自动环绕：进 Qoder 默认就是开的 */
    r.spinDefault={pressed:$('button#btnSpin').getAttribute('aria-pressed'), spinning:w.CreationOS.debug.isSpinning(), anim:w.CreationOS.debug.isAnimating()};
    $('button#btnSpin').click();
    r.spinOff={pressed:$('button#btnSpin').getAttribute('aria-pressed'), spinning:w.CreationOS.debug.isSpinning()};
    $('button#btnSpin').click();
    r.spinOn={pressed:$('button#btnSpin').getAttribute('aria-pressed'), spinning:w.CreationOS.debug.isSpinning(), anim:w.CreationOS.debug.isAnimating()};
    /* 数据流 */
    $('button#btnFlow').click();
    r.flowOff={pressed:$('button#btnFlow').getAttribute('aria-pressed'), attr:c.body.getAttribute('data-flow'), anim:getComputedStyle(c.querySelector('.beam .pkt')).animationName};
    $('button#btnFlow').click();
    r.flowOn={pressed:$('button#btnFlow').getAttribute('aria-pressed'), attr:c.body.getAttribute('data-flow'), anim:getComputedStyle(c.querySelector('.beam .pkt')).animationName};
    /* 复位视角：先转走再复位 */
    w.CreationOS.rotateTo(72,-40,-20);
    $('button#btnReset').click();
    r.reset=w.CreationOS.getView();
    /* 调参：展开 → 21 滑块 → 收起 */
    $('button#btnTuner').click();
    r.tunerOpen={hidden:$('#tuner').hidden, ranges:c.querySelectorAll('#tunerRows input[type=range]').length, json:(()=>{try{return JSON.parse($('#tunerJson').value).nodes.length}catch(e){return -1}})()};
    $('button#btnTuner').click();
    r.tunerClosed={hidden:$('#tuner').hidden};
    /* 缩放/全屏由 deck 右下角 dock 统一驱动（与其他形态同一套） */
    d.querySelector('#zoomInBtn').click(); d.querySelector('#zoomInBtn').click();
    r.zoom110={label:d.querySelector('#zoomLabel').textContent, shell:w.CreationOS.getZoom()};
    for(let i=0;i<12;i++) d.querySelector('#zoomOutBtn').click();
    r.zoom80={label:d.querySelector('#zoomLabel').textContent, shell:w.CreationOS.getZoom()};
    d.querySelector('#resetViewBtn').click();
    r.zoomReset={label:d.querySelector('#zoomLabel').textContent, shell:w.CreationOS.getZoom(), view:w.CreationOS.getView()};
    const fb=$('#btnFullInline'), ab=$('button#btnSpin');
    const fbr=fb?fb.getBoundingClientRect():null, abr=ab.getBoundingClientRect();
    const qb=$('#quickbar');
    r.full={ inline:!!fb, text:fb?fb.textContent.trim():'', left:+fbr.left.toFixed(1), autoLeft:+abr.left.toFixed(1), top:+fbr.top.toFixed(1), autoTop:+abr.top.toFixed(1), right:+fbr.right.toFixed(1), dockFullHidden:getComputedStyle(d.querySelector('.stage-chrome')).display==='none', first:qb?qb.firstElementChild.id:'', inFooter:!!qb.closest('footer.hud-bottom'), row:qb.parentElement?qb.parentElement.id:'', group:[...qb.children].map(e=>e.id||e.className) };
    /* 自定义角度 */
    $('button#btnAngle').click();
    r.angleOpen={hidden:$('#anglePanel').hidden, yaw:$('#aYaw').value, pitch:$('#aPitch').value, roll:$('#aRoll').value};
    $('#aYaw').value='40'; $('#aPitch').value='-30'; $('#aRoll').value='-12';
    $('#angleApply').click();
    r.angleView=w.CreationOS.getView();
    $('#angleClose').click();
    r.angleClosed={hidden:$('#anglePanel').hidden};
    return r;
  })()`)
  out.actions = act
  /* 全局「数据」开关：所有形态隐藏/显示真实数据，Qoder 同步 */
  const dataTog = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const q=d.querySelector('#qoderFrame').contentDocument;
    const btn=d.querySelector('#dataBtn');
    if(!btn){ r({btn:false}); return; }
    const cm=q.querySelector('#coreMetric');
    const snap=()=>({ data:d.body.dataset.data, q:q.body.getAttribute('data-data'), kpi:getComputedStyle(q.querySelector('.card .kpi')).display, cm:getComputedStyle(cm).display });
    const s0=snap();
    btn.click();
    setTimeout(()=>{
      const s1=snap();
      btn.click();
      setTimeout(()=>{ r({btn:true, s0, s1, s2:snap()}); }, 300);
    }, 300);
  })`)
  check('data-toggle', dataTog.btn &&
    dataTog.s0.data !== dataTog.s1.data && dataTog.s1.q === dataTog.s1.data &&
    (dataTog.s1.data === 'off' ? dataTog.s1.kpi === 'none' : dataTog.s1.kpi === 'flex') &&
    (dataTog.s1.data === 'off' ? dataTog.s1.cm === 'none' : dataTog.s1.cm !== 'none') &&
    dataTog.s2.data === dataTog.s0.data && dataTog.s2.q === dataTog.s0.data &&
    (dataTog.s2.data === 'off' ? dataTog.s2.kpi === 'none' : dataTog.s2.kpi === 'flex') &&
    (dataTog.s2.data === 'off' ? dataTog.s2.cm === 'none' : dataTog.s2.cm !== 'none'), dataTog)

  /* 舱窗：驾驶舱内无最大化/放大键，默认居中，右上只留关闭 */
  const dlgChk = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const q=d.querySelector('#qoderFrame').contentDocument;
    q.querySelectorAll('.node')[2].click();
    setTimeout(()=>{
      const dlg=d.querySelector('#dialog');
      if(!dlg || !dlg.classList.contains('on')){ r({open:false}); return; }
      const mb=dlg.querySelector('.x-maxbtn'), fsb=dlg.querySelector('#fsBtn');
      const rect=dlg.getBoundingClientRect(), vw=innerWidth, vh=innerHeight;
      const out={open:true, maxHidden: !mb || getComputedStyle(mb).display==='none', fsHidden: !fsb || getComputedStyle(fsb).display==='none', cx:Math.round(rect.left+rect.width/2-vw/2), cy:Math.round(rect.top+rect.height/2-vh/2)};
      const cb=dlg.querySelector('#closeBtn'); if(cb) cb.click();
      r(out);
    },600);
  })`)
  check('dialog-no-max-center', dlgChk.open && dlgChk.maxHidden && dlgChk.fsHidden && Math.abs(dlgChk.cx) <= 2 && Math.abs(dlgChk.cy) <= 2, dlgChk)

  /* 进 Qoder 默认就在转：0.7s 内 ry 必须变化，且按钮为按下态 */
  /* 自转三档：鼠标动→0.12；静止→0.06；满 1 分钟→0.03 */
  const spinTiers = await evaluate(cdp, `(()=>{
    const w=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentWindow;
    const d=w.CreationOS.debug;
    const base=d.spinSpeed();
    w.dispatchEvent(new PointerEvent('pointermove', { clientX: 10, clientY: 10 }));
    w.dispatchEvent(new PointerEvent('pointermove', { clientX: 900, clientY: 600 }));
    return { base, fast:d.spinSpeed(), deep:d.spinSpeedAt(61000) };
  })()`)
  check('spin-speed-tiers', Math.abs(spinTiers.base - 0.072) < 1e-9 && Math.abs(spinTiers.fast - 0.12) < 1e-9 && Math.abs(spinTiers.deep - 0.03) < 1e-9, spinTiers)

  const spinDelta = await evaluate(cdp, `new Promise(r=>{
    const w=document.querySelector('#cdFrame').contentDocument.querySelector('#qoderFrame').contentWindow;
    const sp=w.document.querySelector('#btnSpin');
    if(w.CreationOS.debug.isSpinning() === false) sp.click();
    const a=w.CreationOS.getView().ry;
    setTimeout(()=>{ r({a, b:w.CreationOS.getView().ry, pressed:sp.getAttribute('aria-pressed')}); }, 700);
  })`)
  check('auto-spin-default', spinDelta.a !== spinDelta.b && spinDelta.pressed === 'true', spinDelta)

  check('btn-spin', act.spinDefault.pressed === 'true' && act.spinDefault.spinning === true && act.spinDefault.anim === true && act.spinOff.pressed === 'false' && act.spinOff.spinning === false && act.spinOn.pressed === 'true' && act.spinOn.spinning === true && act.spinOn.anim === true, { def: act.spinDefault, off: act.spinOff, on: act.spinOn })
  check('btn-flow', act.flowOff.pressed === 'false' && act.flowOff.attr === 'off' && act.flowOff.anim === 'none' && act.flowOn.pressed === 'true' && act.flowOn.attr === 'on' && act.flowOn.anim !== 'none', { off: act.flowOff, on: act.flowOn })
  check('btn-reset', Math.round(act.reset.ry) === 0 && Math.round(act.reset.rx) === -45 && Math.round(act.reset.rz) === -3, act.reset)
  check('btn-tuner', act.tunerOpen.hidden === false && act.tunerOpen.ranges === 21 && act.tunerOpen.json === 5 && act.tunerClosed.hidden === true, act.tunerOpen)
  check('zoom-range', act.zoom110.label === '110%' && act.zoom110.shell === 110 && act.zoom80.label === '80%' && act.zoom80.shell === 80 && act.zoomReset.label === '100%' && act.zoomReset.shell === 100, { z110: act.zoom110, z80: act.zoom80, reset: act.zoomReset })
  check('fullscreen-inline', act.full.inline && /全屏/.test(act.full.text) && act.full.inFooter && act.full.row === 'ctrlRow' && act.full.first === 'btnFullInline' && act.full.right < act.full.autoLeft && Math.abs(act.full.top - act.full.autoTop) < 4 && act.full.dockFullHidden, act.full)
  check('reset-view-default', Math.round(act.zoomReset.view.ry) === 0 && Math.round(act.zoomReset.view.rx) === -45 && Math.round(act.zoomReset.view.rz) === -3, act.zoomReset.view)
  check('angle-module', act.angleOpen.hidden === false && act.angleOpen.yaw !== '' && Math.round(act.angleView.ry) === 40 && Math.round(act.angleView.rx) === -30 && Math.round(act.angleView.rz) === -12 && act.angleClosed.hidden === true, { open: act.angleOpen, view: act.angleView })

  /* 4.5 浮雕与 $ 任意俯仰都竖直；底座/中心台阶必须躺平（透视下是椭圆，不是竖直圆盘） */
  const upright = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const w=d.querySelector('#qoderFrame').contentWindow, c=w.document;
    const M=(el)=>{let e=el,ch=[];while(e&&e.id!=='viewport'){ch.unshift(e);e=e.parentElement}let m=new DOMMatrixReadOnly();ch.forEach(x=>{const t=getComputedStyle(x).transform;if(t&&t!=='none')m=m.multiply(new DOMMatrixReadOnly(t))});return m};
    const a=(m)=>+Math.abs(Math.atan2(m.m12,m.m11)*180/Math.PI).toFixed(2);
    const ratio=(sel)=>{const r=c.querySelector(sel).getBoundingClientRect();return +(r.width/Math.max(1,r.height)).toFixed(2)};
    const snap=()=>({ico:a(M(c.querySelector('.ico'))),card:a(M(c.querySelector('.card'))),dollar:a(M(c.querySelector('.dollar.top')))});
    w.CreationOS.rotateTo(0,-25,-3);
    const r25=Object.assign(snap(),{ped:ratio('.ped .top'),podium:ratio('.podium.k1')});
    w.CreationOS.rotateTo(0,-60,0);
    const r60=Object.assign(snap(),{ped:ratio('.ped .top')});
    w.CreationOS.rotateTo(0,20,0);
    const r20=snap();
    /* 缩放 80 / 130 后也必须竖直 */
    w.CreationOS.setZoom(130);
    const z130=Object.assign(snap(),{ped:ratio('.ped .top')});
    w.CreationOS.rotateTo(0,-60,0);
    const z130p=snap();
    w.CreationOS.setZoom(80);
    w.CreationOS.rotateTo(0,-25,-3);
    const z80=snap();
    w.CreationOS.setZoom(100);
    w.CreationOS.rotateTo(0,w.CreationOS.debug.defaultPitch(),w.CreationOS.debug.defaultRoll());
    return {r25,r60,r20,z130,z130p,z80};
  })()`)
  const up=(o)=>o.ico < 1 && o.card < 1 && o.dollar < 1;
  check('upright-at-any-pitch', up(upright.r25) && up(upright.r60) && up(upright.r20), upright.r25)
  check('upright-after-zoom', up(upright.z130) && up(upright.z130p) && up(upright.z80), { z130: upright.z130, z130p: upright.z130p, z80: upright.z80 })
  check('pedestal-ellipse', upright.r25.ped > 1.8 && upright.r25.podium > 1.8 && upright.r60.ped > 1.0, upright)

  /* 5. 点节点 → 开既有舱窗 */
  const dlg = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const q=d.querySelector('#qoderFrame').contentWindow, c=q.document;
    c.querySelectorAll('.node')[2].click();
    setTimeout(()=>{
      const open=d.querySelector('#dialog') && d.querySelector('#dialog').classList.contains('on');
      const name=d.querySelector('#dlgName') ? d.querySelector('#dlgName').textContent : '';
      r({open, name});
    }, 260);
  })`)
  out.dialog = dlg
  check('node-opens-dialog', dlg.open === true && dlg.name === '定档', dlg)
  await evaluate(cdp, `(()=>{const d=document.querySelector('#cdFrame').contentDocument;const b=d.querySelector('#closeBtn');if(b)b.click()})()`)

  /* 5.1 模式往返：Qoder ↔ 椭圆 互不打架（2D 三栏回来、Qoder 舞台退场、再进不出错） */
  const round = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    d.querySelector('.mchip[data-mode="ellipse"]').click();
    setTimeout(()=>{
      const d2=document.querySelector('#cdFrame').contentDocument;
      const stage=d2.querySelector('#qoderStage'), cockpit=d2.querySelector('.cockpit');
      const out={mode:d2.body.dataset.mode, cockpitVisible:cockpit.getBoundingClientRect().height>100, qoderHidden:stage.getBoundingClientRect().height<2, nodes:d2.querySelectorAll('.node').length};
      d2.querySelector('.mchip[data-mode="qoder"]').click();
      setTimeout(()=>r(out),320);
    },420);
  })`)
  check('mode-roundtrip', round.mode === 'ellipse' && round.cockpitVisible && round.qoderHidden && round.nodes >= 6, round)

  /* 其他形态缩放范围也必须是 80–130% */
  const other = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    d.querySelector('.mchip[data-mode="ellipse"]').click();
    setTimeout(()=>{
      const d2=document.querySelector('#cdFrame').contentDocument;
      for(let i=0;i<12;i++) d2.querySelector('#zoomInBtn').click();
      const hi=d2.querySelector('#zoomLabel').textContent;
      for(let i=0;i<14;i++) d2.querySelector('#zoomOutBtn').click();
      const lo=d2.querySelector('#zoomLabel').textContent;
      d2.querySelector('#resetViewBtn').click();
      const reset=d2.querySelector('#zoomLabel').textContent;
      d2.querySelector('.mchip[data-mode="qoder"]').click();
      setTimeout(()=>r({hi,lo,reset}),320);
    },420);
  })`)
  check('other-modes-zoom-range', other.hi === '130%' && other.lo === '80%' && other.reset === '100%', other)

  /* 其他形态的节点副行文字同样去标点/符号 */
  const subs = await evaluate(cdp, `new Promise(r=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    d.querySelector('.mchip[data-mode="ellipse"]').click();
    setTimeout(()=>{
      const d2=document.querySelector('#cdFrame').contentDocument;
      const t=[...d2.querySelectorAll('#nodes .node .sub')].map(e=>e.textContent.trim());
      d2.querySelector('.mchip[data-mode="qoder"]').click();
      setTimeout(()=>r(t),320);
    },500);
  })`)
  check('other-modes-sub-plain', subs.length >= 5 && subs.every(t=>t && !/[·（）()，,、：:；;¥￥]/.test(t)), subs)

  /* 5.2 缩放：1200×800 下不横向溢出，左下角功能区仍在左下 */
  await setViewport(cdp, 1200, 800)
  await evaluate(cdp, 'new Promise(r=>setTimeout(r,700))')
  const small = await evaluate(cdp, `(()=>{
    const d=document.querySelector('#cdFrame').contentDocument;
    const q=d.querySelector('#qoderFrame'), c=q.contentDocument, w=q.contentWindow;
    const f=c.querySelector('footer.hud-bottom').getBoundingClientRect();
    return {vw:w.innerWidth,vh:w.innerHeight,overflowX:c.documentElement.scrollWidth>w.innerWidth+1,
      footerLeft:+f.left.toFixed(1),footerBottom:+(f.bottom).toFixed(1),nodes:c.querySelectorAll('.node').length}
  })()`)
  check('resize-1200', !small.overflowX && small.footerLeft < 80 && small.footerBottom > small.vh - 80 && small.nodes === 5, small)
  await setViewport(cdp, 1440, 1000)
  await evaluate(cdp, 'new Promise(r=>setTimeout(r,500))')

  /* 6. 截图（先等 toast 消失，别让「布局 · Qoder 深空」盖住页脚） */
  if (shot) {
    await evaluate(cdp, 'new Promise(r=>setTimeout(r,2600))')
    await screenshot(cdp, shot); out.shot = shot
  }

  /* 7. 外壳自测 71/71（同一份 qoder.shell.html，未注入数据） */
  await goto(cdp, base + '/qoder.shell.html?selftest=1', {
    ready: `!!(document.querySelector('#stx') && document.querySelector('#stx').classList.contains('on'))`,
    timeout: 20000,
  })
  const st = await evaluate(cdp, `document.getElementById('stx').textContent`)
  out.selftest = st
  const stm = /^SELFTEST (\d+)\/(\d+)/.exec(st);
  check('shell-selftest', !!stm && stm[1] === stm[2] && +stm[1] >= 71, st)

  /* 8. 左下角按钮位置与「零依赖原版」逐像素一致（同视口） */
  const vp = read.viewport
  await setViewport(cdp, vp.w, vp.h)
  await goto(cdp, base + '/qoder.shell.html', { ready: `!!document.querySelector('footer.hud-bottom button')`, timeout: 15000 })
  const bare = await evaluate(cdp, `(()=>{
    const f=document.querySelector('footer.hud-bottom');const r=f.getBoundingClientRect();
    return {viewport:{w:innerWidth,h:innerHeight},footer:{x:+r.x.toFixed(1),y:+r.y.toFixed(1),w:+r.width.toFixed(1),h:+r.height.toFixed(1)},
      btns:[...f.querySelectorAll('button')].map(b=>{const q=b.getBoundingClientRect();return {id:b.id,x:+q.x.toFixed(1),y:+q.y.toFixed(1),w:+q.width.toFixed(1),h:+q.height.toFixed(1)}})}
  })()`)
  out.bare = bare
  const same = JSON.stringify(bare.btns) === JSON.stringify(read.footer.btns.map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h }))) &&
    JSON.stringify(bare.footer) === JSON.stringify({x:read.footer.x,y:read.footer.y,w:read.footer.w,h:read.footer.h})
  check('footer-identical', same, { integrated: read.footer.btns, bare: bare.btns })
} catch (e) {
  out.error = String(e && e.stack || e)
  out.ok = false
} finally {
  try { await browser.close() } catch (e) { /* ignore */ }
}

const fails = out.checks.filter(c => !c.pass)
out.ok = !out.error && fails.length === 0
console.log(JSON.stringify(out, null, 2))
console.log('\n' + (out.ok ? '✓ QODER SMOKE ' + out.checks.length + '/' + out.checks.length : '✗ QODER SMOKE ' + (out.checks.length - fails.length) + '/' + out.checks.length + ' · ' + fails.map(f => f.id).join(', ')))
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(out, null, 2))
process.exit(out.ok ? 0 : 1)
