// 畫面：背心、狀態、電源、圖表的繪製。藍牙與事件在 app.js。
window.FV = (() => {
  const $ = id => document.getElementById(id);
  const t = (key, vars) => window.I18N.t(key, vars);
  const ids = ['langBtn', 'link', 'linkText', 'connectPanel', 'connectText', 'connectBtn', 'connectBtnText', 'unsupported',
    'connectError', 'connectErrorText', 'heatAlert', 'heatAlertTitle', 'heatAlertText', 'muteBtn', 'temp',
    'say', 'ecg', 'winds', 'facts', 'homeBatt', 'miniTemp', 'miniHr', 'pageTitle', 'pctUpper', 'pctLower', 'hum', 'feels', 'sensorError', 'sensorErrorText', 'hint',
    'modeAuto', 'modeManual', 'sliderUpper', 'sliderLower',
    'battPct', 'battFill', 'amps', 'volts', 'watts', 'usage', 'powerGrid', 'powerNote', 'overcurrent',
    'overcurrentText', 'fanLow', 'fanLowText', 'lowBatt', 'lowBattText', 'historyChart', 'hrChart', 'historyNote',
    'chart', 'curveSub', 'settingsForm', 'setT0', 'setT1', 'setT2', 'setHeat', 'setBoost', 'outBoost',
    'setFeels', 'setBuzzer', 'saveBtn', 'settingsError', 'settingsErrorText', 'settingsNote',
    'disconnectBtn', 'foot'];
  const ui = Object.fromEntries(ids.map(id => [id, $(id)]));

  // 與韌體 FLAG_* 相同
  const FLAG = { POWER_MISSING: 0x01, OVERCURRENT: 0x02, FAN_LOW: 0x04, HEAT: 0x08, LOW_BATT: 0x10, MUTED: 0x20, HR: 0x40 };

  const state = {
    link: 'idle',  // idle | connecting | connected | lost
    temp: null, hum: null, feels: null,
    upper: null, lower: null, auto: true, manualUpper: 50, manualLower: 50,
    mv: null, ma: null, batt: null, flags: FLAG.POWER_MISSING, wh: 0, uptime: 0,
    cfg: { dmin: 30, fail: 70, ocMa: 3000, emptyMv: 10200, fullMv: 12600, lowCap: 70 },
    set: { t0: 26, t1: 28, t2: 35, boost: 10, heat: 40, buzzer: true, useFeels: true,
      maxPct: 100, hydFeels: 32, hydMin: 20, learn: true, hrHigh: 150, hrFan: true },
    // EXTRA 特徵值（features.ino）：舊版韌體沒有，hasExtra = false
    extra: { has: false, flags: 0, hotMin: 0, totalHotMin: 0, profile: 0, stUpper: null, stLower: null,
      fw: '', learnShift: 0, learnCount: 0, hrState: null, bpm: 0, hrPeak: 0 },
    deviceName: '',
    dragging: false,
    history: [],  // 最近 10 分鐘：{ t, temp, feels, pct }
    log: [],      // 連線後的完整紀錄（匯出 CSV 用，最多 2 小時）
  };
  const { roll } = window.FVMotion;
  // 背景的山景：地面對齊風速滑桿，太陽在讀數下方活動
  const pageY = (node, edge) => node.getBoundingClientRect()[edge] + scrollY;
  const stage = window.Landscape($('scene'), {
    winds: [...document.querySelectorAll('.wind')], watch: document.querySelector('main'),
    anchor: () => (state.link === 'connected' ? ui.winds : ui.connectBtn),
    top: () => (state.link === 'connected' ? pageY(ui.facts, 'bottom') : pageY(ui.connectText, 'bottom')),
  });
  new ResizeObserver(e => document.documentElement.style.setProperty('--notes', (e[0].contentRect.height ? e[0].contentRect.height + 14 : 0) + 'px')).observe($('notices'));
  const beat = window.FVMotion.heartbeat(ui.ecg);
  const hooks = [];  // features.js 的額外繪製

  const live = () => state.link === 'connected';
  const ctrlTemp = () => (state.set.useFeels && state.feels !== null ? state.feels : state.temp);
  const fmt1 = v => (Math.round(v * 10) / 10).toFixed(1);

  // 溫度分級：顏色給圖表，文字由 sayText 說明
  function level(temp) {
    const { t1, t2 } = state.set;
    if (temp === null) return { id: 'none', color: 'var(--idle)' };
    if (temp < t1) return { id: 'cool', color: 'var(--cool)' };
    if (temp < (t1 + t2) / 2) return { id: 'warm', color: 'var(--warm)' };
    if (temp < t2) return { id: 'hot', color: 'var(--hot)' };
    return { id: 'peak', color: 'var(--peak)' };
  }
  const basisText = () => t(state.set.useFeels ? 'basisFeels' : 'basisTemp');

  // ---------- SVG 小工具 ----------
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };

  // ---------- 溫度－風速曲線 ----------
  const C = { x0: 34, x1: 326, y0: 160, y1: 14, tmin: 20, tmax: 45 };
  const sx = t => C.x0 + (Math.min(Math.max(t, C.tmin), C.tmax) - C.tmin) / (C.tmax - C.tmin) * (C.x1 - C.x0);
  const sy = p => C.y0 - p / 100 * (C.y0 - C.y1);
  let curve = null;

  function buildCurve() {
    const svg = ui.chart, { t0, t1, t2 } = state.set, { dmin } = state.cfg;
    svg.textContent = '';
    el('rect', { class: 'band', x: sx(t0), y: C.y1, width: sx(t1) - sx(t0), height: C.y0 - C.y1 }, svg);
    for (const p of [0, 50, 100]) {
      el('line', { class: 'axis', x1: C.x0, x2: C.x1, y1: sy(p), y2: sy(p) }, svg);
      el('text', { class: 'tick', x: C.x0 - 6, y: sy(p) + 4, 'text-anchor': 'end' }, svg).textContent = p + '%';
    }
    for (const deg of [20, 25, 30, 35, 40, 45]) {
      el('text', { class: 'tick', x: sx(deg), y: C.y0 + 18, 'text-anchor': 'middle' }, svg).textContent = deg + '°';
    }
    const path = el('path', { class: 'path', d: `M${sx(C.tmin)} ${sy(0)} H${sx(t1)} V${sy(dmin)} L${sx(t2)} ${sy(100)} H${sx(C.tmax)}` }, svg);
    const manualLine = el('line', { class: 'manual-line', x1: C.x0, x2: C.x1, y1: sy(50), y2: sy(50), opacity: 0 }, svg);
    const marker = el('g', { class: 'marker', opacity: 0 }, svg);
    const guide = el('line', { class: 'marker-guide', x1: 0, x2: 0, y1: 0, y2: 0 }, marker);
    el('circle', { class: 'ring', r: 13 }, marker);
    el('circle', { class: 'core', r: 6.5 }, marker);
    curve = { path, manualLine, marker, guide };
  }

  function drawCurve() {
    const { path, manualLine, marker, guide } = curve, on = live(), temp = ctrlTemp();
    path.classList.toggle('dim', on && !state.auto);
    manualLine.setAttribute('opacity', on && !state.auto ? 1 : 0);
    manualLine.setAttribute('y1', sy(state.manualUpper));
    manualLine.setAttribute('y2', sy(state.manualUpper));
    if (on && temp !== null && state.upper !== null) {
      const x = sx(temp), y = sy(state.upper);
      marker.setAttribute('opacity', 1);
      marker.style.transform = `translate(${x}px, ${y}px)`;
      guide.setAttribute('y2', C.y0 - y);
    } else {
      marker.setAttribute('opacity', 0);
    }
    ui.curveSub.textContent = state.auto || !on
      ? t('curveAuto', { basis: basisText(), basisName: t(state.set.useFeels ? 'axisFeels' : 'axisTemp'), boost: state.set.boost, t0: state.set.t0 })
      : t('curveManual');
  }

  // ---------- 最近 10 分鐘 ----------
  const H = { x0: 30, x1: 312, y0: 140, y1: 10, span: 600000 };
  function pushHistory() {
    const now = Date.now(), h = state.history;
    if (h.length && now - h[h.length - 1].t < 900) return;
    const bpm = state.extra.hrState === 3 && state.extra.bpm ? state.extra.bpm : null;
    h.push({ t: now, temp: state.temp, feels: state.feels, pct: Math.max(state.upper || 0, state.lower || 0), bpm });
    while (h.length && now - h[0].t > H.span) h.shift();
    const s = state;
    s.log.push({ t: now, temp: s.temp, hum: s.hum, feels: s.feels, upper: s.upper, lower: s.lower, auto: s.auto,
      mv: s.mv, ma: s.ma, batt: s.batt, flags: s.flags, profile: s.extra.profile, bpm: s.extra.bpm || null });
    if (s.log.length > 7200) s.log.shift();
  }

  function drawHistory() {
    const svg = ui.historyChart, h = state.history, now = Date.now();
    svg.textContent = '';
    const vals = h.flatMap(p => [p.temp, p.feels]).filter(v => v !== null);
    const lo = Math.floor((vals.length ? Math.min(...vals) : 24) - 1), hi = Math.ceil((vals.length ? Math.max(...vals) : 36) + 1);
    const tx = time => H.x0 + (1 - (now - time) / H.span) * (H.x1 - H.x0);
    const ty = v => H.y0 - (v - lo) / (hi - lo) * (H.y0 - H.y1);
    const py = p => H.y0 - p / 100 * (H.y0 - H.y1);
    for (const v of [lo, (lo + hi) / 2, hi]) {
      el('line', { class: 'axis', x1: H.x0, x2: H.x1, y1: ty(v), y2: ty(v) }, svg);
      el('text', { class: 'tick', x: H.x0 - 6, y: ty(v) + 4, 'text-anchor': 'end' }, svg).textContent = Math.round(v) + '°';
    }
    for (const p of [0, 100]) el('text', { class: 'tick', x: H.x1 + 6, y: py(p) + 4 }, svg).textContent = p + '%';
    for (const m of [10, 5, 0]) {
      el('text', { class: 'tick', x: tx(now - m * 60000), y: H.y0 + 18, 'text-anchor': 'middle' }, svg).textContent = m ? t('minAgo', { m }) : t('now');
    }
    if (state.set.heat > lo && state.set.heat < hi) {
      el('line', { class: 'h-alert', x1: H.x0, x2: H.x1, y1: ty(state.set.heat), y2: ty(state.set.heat) }, svg);
    }
    if (h.length < 2) return;
    const fan = h.map(p => `${tx(p.t)},${py(p.pct)}`);
    el('polygon', { class: 'h-fan', points: `${tx(h[0].t)},${H.y0} ${fan.join(' ')} ${tx(h[h.length - 1].t)},${H.y0}` }, svg);
    const line = key => h.filter(p => p[key] !== null).map(p => `${tx(p.t)},${ty(p[key])}`).join(' ');
    el('polyline', { class: 'h-feels', points: line('feels') }, svg);
    el('polyline', { class: 'h-temp', points: line('temp') }, svg);
    const end = h[h.length - 1];
    if (end.feels !== null) el('circle', { class: 'h-now', cx: tx(end.t), cy: ty(end.feels), r: 4, fill: 'var(--hot)' }, svg);
  }

  // 心率圖：和上面的溫度圖共用時間軸
  const HR = { y0: 80, y1: 8 };
  function drawHrHistory() {
    const svg = ui.hrChart, h = state.history, now = Date.now(), high = state.set.hrHigh;
    svg.textContent = '';
    const vals = h.map(p => p.bpm).filter(v => v);
    const lo = Math.max(40, Math.floor(((vals.length ? Math.min(...vals) : 70) - 10) / 10) * 10);
    const hi = Math.max(high + 10, Math.ceil(((vals.length ? Math.max(...vals) : 120) + 10) / 10) * 10);
    const tx = time => H.x0 + (1 - (now - time) / H.span) * (H.x1 - H.x0);
    const ty = v => HR.y0 - (v - lo) / (hi - lo) * (HR.y0 - HR.y1);
    for (const v of [lo, hi]) {
      el('line', { class: 'axis', x1: H.x0, x2: H.x1, y1: ty(v), y2: ty(v) }, svg);
      el('text', { class: 'tick', x: H.x0 - 6, y: ty(v) + 4, 'text-anchor': 'end' }, svg).textContent = v;
    }
    el('line', { class: 'h-alert', x1: H.x0, x2: H.x1, y1: ty(high), y2: ty(high) }, svg);
    el('text', { class: 'tick', x: H.x1 + 6, y: ty(high) + 4 }, svg).textContent = high;
    if (!vals.length) {
      el('text', { class: 'tick', x: (H.x0 + H.x1) / 2, y: (HR.y0 + HR.y1) / 2 + 4, 'text-anchor': 'middle' }, svg).textContent = t('hrChartEmpty');
      return;
    }
    // 沒讀值的時段斷開，不要畫成直線連過去
    let seg = [];
    const flush = () => { if (seg.length > 1) el('polyline', { class: 'h-hr', points: seg.join(' ') }, svg); seg = []; };
    for (const p of h) { if (p.bpm) seg.push(tx(p.t) + ',' + ty(p.bpm)); else flush(); }
    flush();
    const end = h[h.length - 1];
    if (end.bpm) el('circle', { class: 'h-now', cx: tx(end.t), cy: ty(end.bpm), r: 4, fill: 'var(--peak)' }, svg);
  }

  // ---------- 主畫面 ----------
  // 每種警示各自記錄是否確認過。韌體只有一個共用的「已靜音」旗標，
  // 若直接拿來用，中暑確認後才發生的心率警報就不會跳出來
  const ack = { heat: false, hr: false };
  let wasMuted = false;
  const alertsOn = () => ({ heat: live() && !!(state.flags & FLAG.HEAT), hr: live() && !!(state.flags & FLAG.HR) });
  function acknowledge() { Object.assign(ack, alertsOn()); }
  function updateAck() {
    const now = alertsOn(), muted = live() && !!(state.flags & FLAG.MUTED);
    if (muted && !wasMuted) acknowledge();  // 在背心上按了按鈕
    for (const k in ack) if (!now[k]) ack[k] = false;
    wasMuted = muted;
  }
  // 顯示一則警示：未確認時整頁變紅並把焦點移到按鈕，確認後縮成一條
  function showAlert(box, button, active, acked) {
    const full = active && !acked, opening = full && (box.hidden || box.classList.contains('muted'));
    box.hidden = !active;
    box.classList.toggle('muted', acked);
    box.setAttribute('role', full ? 'alertdialog' : 'status');
    button.hidden = acked;
    if (opening) button.focus({ preventScroll: true });
  }


  // 這一區現在的風量：拖動時先顯示手指選的值，其他時候顯示背心回報的實際值
  function zonePct(z) {
    if (state.dragging) return z === 'upper' ? state.manualUpper : state.manualLower;
    return (z === 'upper' ? state.upper : state.lower) || 0;
  }

  // 一句話說明現在的狀況與風扇在做什麼
  function sayText(on, pct) {
    const s = state;
    if (!on) return t('hintIdle');
    if (s.flags & FLAG.OVERCURRENT) return t('sayTripped');
    if (!s.auto) return t(pct ? 'sayManual' : 'sayManualOff');
    if (ctrlTemp() === null) return t('sayNoTemp');
    if (!pct) return t('sayCool');
    return t({ cool: 'sayEase', warm: 'sayWarm', hot: 'sayHot', peak: 'sayPeak' }[level(ctrlTemp()).id]);
  }

  const LINK_KEY = { idle: 'linkIdle', connecting: 'linkConnecting', connected: 'linkConnected', lost: 'linkLost' };
  const sliderFill = s => s.style.setProperty('--fill', (s.value / s.max * 100) + '%');

  function render() {
    const on = live(), s = state, f = s.flags;
    const root = document.documentElement;
    ui.link.dataset.state = root.dataset.link = s.link;
    ui.linkText.textContent = t(LINK_KEY[s.link]);
    ui.connectPanel.hidden = on;
    ui.disconnectBtn.hidden = !on;
    ui.connectBtn.disabled = s.link === 'connecting' || s.link === 'lost';
    ui.connectBtnText.textContent = t(s.link === 'connecting' || s.link === 'lost' ? LINK_KEY[s.link] : 'connectBtn');

    const lv = level(on ? ctrlTemp() : null);
    const pct = on ? Math.max(zonePct('upper'), zonePct('lower')) : 0;
    root.style.setProperty('--tc', lv.color);
    root.dataset.level = lv.id;
    roll(ui.temp, on && s.temp !== null ? fmt1(s.temp) : '—');
    const say = sayText(on, pct);
    if (ui.say.textContent !== say) {  // 狀況改變時重播淡入
      ui.say.textContent = say;
      ui.say.classList.remove('fresh'); void ui.say.offsetWidth; ui.say.classList.add('fresh');
    }
    // 太陽高度：從「開始送風」前 5 度到「中暑警示」
    const lo = s.set.t1 - 5, scaleOf = v => (v - lo) / Math.max(4, s.set.heat - lo), key = s.set.useFeels ? 'feels' : 'temp';
    stage.set({ on, upper: on ? zonePct('upper') : 0, lower: on ? zonePct('lower') : 0,
      heat: on && ctrlTemp() !== null ? scaleOf(ctrlTemp()) : 0, bpm: on && s.extra.hrState === 3 ? s.extra.bpm : 0,
      hum: s.hum ?? 50, rain: on && s.extra.has && !!(s.extra.flags & 0x01),
      trail: s.history.filter(p => p[key] !== null).map(p => ({ t: p.t, v: Math.min(1.1, Math.max(0, scaleOf(p[key]))) })) });
    beat(on && s.extra.hrState === 3 ? s.extra.bpm : 0);
    ui.pctUpper.textContent = on && s.upper !== null ? zonePct('upper') : '—';
    ui.pctLower.textContent = on && s.lower !== null ? zonePct('lower') : '—';
    for (const z of ['upper', 'lower']) ui.winds.querySelector(`[data-pct="${z}"]`).textContent = ui[z === 'upper' ? 'pctUpper' : 'pctLower'].textContent;
    ui.miniTemp.textContent = on && s.temp !== null ? fmt1(s.temp) + '°' : '—';
    ui.miniHr.textContent = on && s.extra.hrState === 3 && s.extra.bpm ? s.extra.bpm : '—';
    ui.pageTitle.textContent = t(root.dataset.tab === 'settings' ? 'navSettings' : 'navLog');
    ui.hum.textContent = on && s.hum !== null ? s.hum : '—';
    ui.feels.textContent = on && s.feels !== null ? fmt1(s.feels) : '—';
    ui.homeBatt.textContent = on && s.batt !== null && !(f & FLAG.POWER_MISSING) ? s.batt + '%' : '—';
    ui.sensorError.hidden = !(on && s.temp === null);
    ui.sensorErrorText.textContent = t('sensorError', { fail: s.cfg.fail });
    ui.hint.hidden = !on;
    ui.hint.textContent = s.auto ? t('hintAuto', { basis: basisText(), t1: s.set.t1, t2: s.set.t2 }) : t('hintManual', { dmin: s.cfg.dmin });


    // 中暑警示
    updateAck();
    const strain = s.extra.has && (s.extra.flags & 0x40);  // 體感溫度偏高＋心率偏快
    const feelsTxt = s.feels !== null ? fmt1(s.feels) : '—';
    ui.heatAlertTitle.textContent = strain ? t('strainTitle', { feels: feelsTxt, bpm: s.extra.bpm || '—' }) : t('heatTitle', { feels: feelsTxt });
    ui.heatAlertText.textContent = t(strain ? 'strainText' : 'heatText');
    showAlert(ui.heatAlert, ui.muteBtn, alertsOn().heat, ack.heat);
    const urgent = (alertsOn().heat && !ack.heat) || (alertsOn().hr && !ack.hr);
    document.querySelector('meta[name="theme-color"]').content = urgent ? '#b3201c' : stage.skyTop();

    // 控制
    ui.modeAuto.disabled = ui.modeManual.disabled = !on;
    ui.modeAuto.setAttribute('aria-pressed', s.auto);
    ui.modeManual.setAttribute('aria-pressed', !s.auto);
    for (const [slider, z] of [[ui.sliderUpper, 'upper'], [ui.sliderLower, 'lower']]) {
      slider.disabled = !on;
      slider.value = zonePct(z);
    }

    renderPower(on);
    drawCurve();
    drawHistory();
    drawHrHistory();
    hooks.forEach(fn => fn(on));
  }

  function renderPower(on) {
    const s = state, f = s.flags;
    const missing = on && (f & FLAG.POWER_MISSING);
    const has = on && !missing && s.mv !== null;
    const v = has ? s.mv / 1000 : 0, a = has ? Math.max(0, s.ma) / 1000 : 0;
    ui.volts.textContent = has ? v.toFixed(1) : '—';
    ui.amps.textContent = has ? a.toFixed(2) : '—';
    ui.watts.textContent = has ? (v * a).toFixed(1) : '—';
    const batt = has && s.batt !== null ? s.batt : null;
    ui.battPct.textContent = batt !== null ? batt + '%' : '—';
    ui.battFill.style.width = (batt || 0) + '%';
    ui.battFill.style.backgroundColor = batt !== null && batt < 20 ? 'var(--peak)' : 'var(--ok)';
    const h = Math.floor(s.uptime / 60), m = s.uptime % 60;
    const time = (h ? t('hours', { h }) : '') + t('minutes', { m });
    ui.usage.textContent = on ? t('usage', { time, wh: s.wh.toFixed(2) }) : '—';
    ui.powerGrid.style.opacity = missing ? .4 : 1;
    ui.powerNote.hidden = !missing;
    ui.overcurrent.hidden = !(on && (f & FLAG.OVERCURRENT));
    ui.overcurrentText.textContent = t('overcurrent', { amps: (s.cfg.ocMa / 1000).toFixed(1) });
    ui.fanLow.hidden = !(on && (f & FLAG.FAN_LOW));
    ui.fanLowText.textContent = t('fanLow', { ma: has ? Math.round(s.ma) : '—' });
    ui.lowBatt.hidden = !(on && (f & FLAG.LOW_BATT));
    ui.lowBattText.textContent = t('lowBatt', { cap: s.cfg.lowCap });
  }

  function fillSettingsForm() {
    const s = state.set;
    ui.setT0.value = s.t0; ui.setT1.value = s.t1; ui.setT2.value = s.t2; ui.setHeat.value = s.heat;
    ui.setBoost.value = s.boost; ui.outBoost.textContent = s.boost + '%'; sliderFill(ui.setBoost);
    ui.setFeels.checked = s.useFeels; ui.setBuzzer.checked = s.buzzer;
    hooks.forEach(fn => fn.fillSettings && fn.fillSettings());
  }

  return { ui, state, FLAG, stage, ack, alertsOn, acknowledge, showAlert, render, buildCurve, pushHistory, fillSettingsForm, sliderFill, fmt1, hooks, el, $ };
})();
