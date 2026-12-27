// 藍牙連線、示範模式與操作事件。畫面繪製在 ui.js。
(() => {
  const { ui, state, FLAG, render, buildCurve, pushHistory, fillSettingsForm, sliderFill } = window.FV;
  const { t } = window.I18N;
  const UUID = n => `7a1e000${n}-5c2b-4f0a-9d3e-6b8f2a4c9e10`;
  const SERVICE = UUID(1), STATUS = UUID(2), CONTROL = UUID(3), CONFIG = UUID(4), SETTINGS = UUID(5), EXTRA = UUID(6);
  const NO_CMD = 255;
  const M = window.FVMotion;
  const INVALID = -32768;
  const demo = new URLSearchParams(location.search).has('demo');

  let device = null, controlChar = null, settingsChar = null, userDisconnect = false;

  // ---------- 資料解析（格式見韌體開頭註解） ----------
  const t10 = v => (v === INVALID ? null : v / 10);

  function parseStatus(dv) {
    if (dv.byteLength < 20) return;  // 舊版韌體，請重新燒錄
    const wasHeat = state.flags & FLAG.HEAT, wasHr = state.flags & FLAG.HR;
    state.temp = t10(dv.getInt16(0, true));
    const hum = dv.getUint8(2);
    state.hum = hum === 255 ? null : hum;
    state.feels = t10(dv.getInt16(3, true));
    state.upper = dv.getUint8(5);
    state.lower = dv.getUint8(6);
    if (!state.dragging) {  // 拖動中不要被背心回報的舊值蓋掉
      state.auto = dv.getUint8(7) === 1;
      state.manualUpper = dv.getUint8(8);
      state.manualLower = dv.getUint8(9);
    }
    state.mv = dv.getUint16(10, true);
    state.ma = dv.getInt16(12, true);
    const batt = dv.getUint8(14);
    state.batt = batt === 255 ? null : batt;
    state.flags = dv.getUint8(15);
    state.wh = dv.getUint16(16, true) / 100;
    state.uptime = dv.getUint16(18, true);
    onStatusUpdated(wasHeat, wasHr);
  }

  function parseConfig(dv) {
    state.cfg = {
      dmin: dv.getUint8(0), fail: dv.getUint8(1), ocMa: dv.getUint16(2, true),
      emptyMv: dv.getUint16(4, true), fullMv: dv.getUint16(6, true), lowCap: dv.getUint8(8),
    };
  }

  function parseSettings(dv) {
    state.set = {
      t0: dv.getInt16(0, true) / 10, t1: dv.getInt16(2, true) / 10, t2: dv.getInt16(4, true) / 10,
      boost: dv.getUint8(6), heat: dv.getInt16(7, true) / 10, buzzer: dv.getUint8(9) === 1, useFeels: dv.getUint8(10) === 1,
      maxPct: 100, hydFeels: 32, hydMin: 20, learn: true, hrHigh: 150, hrFan: true,
    };
    if (dv.byteLength >= 16) {
      Object.assign(state.set, { maxPct: dv.getUint8(11), hydFeels: dv.getInt16(12, true) / 10,
        hydMin: dv.getUint8(14), learn: dv.getUint8(15) === 1 });
    }
    if (dv.byteLength >= 17) state.set.hrHigh = dv.getUint8(16);
    if (dv.byteLength >= 18) state.set.hrFan = dv.getUint8(17) === 1;
    buildCurve();
    fillSettingsForm();
  }

  function parseExtra(dv) {
    const ma = v => (v === 0xFFFF ? null : v);
    state.extra = {
      has: true, flags: dv.getUint8(0), hotMin: dv.getUint16(1, true), totalHotMin: dv.getUint16(3, true),
      profile: dv.getUint8(5), stUpper: ma(dv.getUint16(6, true)), stLower: ma(dv.getUint16(8, true)),
      fw: `${dv.getUint8(10)}.${dv.getUint8(11)}`, learnShift: dv.getInt16(12, true) / 10, learnCount: dv.getUint8(14),
      // 1.1 版起：心率（舊版韌體沒有，hrState = null）
      hrState: dv.byteLength >= 19 ? dv.getUint8(16) : null, bpm: dv.byteLength >= 19 ? dv.getUint8(17) : 0,
      hrPeak: dv.byteLength >= 19 ? dv.getUint8(18) : 0,
    };
    render();
  }

  function onStatusUpdated(wasHeat, wasHr) {
    // 中暑警示剛出現時讓手機震動（代替震動馬達，需要網頁在前景）
    if ((state.flags & FLAG.HEAT) && !wasHeat && navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    if ((state.flags & FLAG.HR) && !wasHr && navigator.vibrate) navigator.vibrate([150, 100, 150, 100, 150, 100, 400]);
    pushHistory();
    render();
  }

  // ---------- 藍牙 ----------
  async function openGatt() {
    const server = await device.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE);
    const [statusChar, ctrl, cfgChar, setChar] = await Promise.all(
      [STATUS, CONTROL, CONFIG, SETTINGS].map(u => svc.getCharacteristic(u)));
    controlChar = ctrl;
    settingsChar = setChar;
    parseConfig(await cfgChar.readValue());  // 第一次讀取時手機會跳出配對碼輸入
    parseSettings(await setChar.readValue());
    statusChar.addEventListener('characteristicvaluechanged', e => parseStatus(e.target.value));
    await statusChar.startNotifications();
    parseStatus(await statusChar.readValue());
    try {  // 1.0 版以前的韌體沒有 EXTRA，進階功能就不顯示
      const extraChar = await svc.getCharacteristic(EXTRA);
      extraChar.addEventListener('characteristicvaluechanged', e => parseExtra(e.target.value));
      await extraChar.startNotifications();
      parseExtra(await extraChar.readValue());
    } catch (err) {
      state.extra.has = false;
      // 記下原因與手機實際看到的特徵值，顯示在「診斷」方便除錯
      let found = '';
      try { found = (await svc.getCharacteristics()).map(c => c.uuid.slice(4, 8)).join(' '); } catch (_) { /* 略過 */ }
      state.extra.err = `${err.name}: ${err.message}${found ? ` [${found}]` : ''}`;
    }
    state.deviceName = device.name || '';
    setLink('connected');
  }

  async function connect() {
    showError('');
    if (demo) return startDemo();
    try {
      setLink('connecting');
      device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
      device.addEventListener('gattserverdisconnected', onDisconnected);
      userDisconnect = false;
      await openGatt();
    } catch (err) {
      setLink('idle');
      if (err.name === 'NotFoundError') return;  // 使用者取消選擇
      const pairing = /auth|encrypt|insufficient|security/i.test(err.message);
      showError(pairing
        ? t('errPairing')
        : t('errConnect', { msg: err.message }));
    }
  }

  async function onDisconnected() {
    controlChar = settingsChar = null;
    if (userDisconnect) { setLink('idle'); return; }
    setLink('lost');
    for (const wait of [500, 1500, 3000]) {
      await new Promise(r => setTimeout(r, wait));
      try { await openGatt(); return; } catch (_) { /* 再試一次 */ }
    }
    setLink('idle');
    showError(t('errLost'));
  }

  function disconnect() {
    userDisconnect = true;
    if (demo) { stopDemo(); setLink('idle'); return; }
    if (device && device.gatt.connected) device.gatt.disconnect();
    else setLink('idle');
  }

  // 藍牙同一時間只能有一筆寫入，連續操作時排隊送出
  let queue = Promise.resolve();
  function write(char, bytes, what) {
    if (demo) return Promise.resolve(true);
    queue = queue.then(() => writeNow(char, bytes, what));
    return queue;
  }
  async function writeNow(char, bytes, what) {
    if (!char) return false;
    try { await char.writeValueWithResponse(bytes); return true; }
    catch (err) { ui.foot.textContent = t('errWrite', { what: t(what), msg: err.message }); return false; }
  }

  function sendControl(cmd = NO_CMD) {
    if (demo) { demoCommand(cmd); demoApply(); }
    return write(controlChar, new Uint8Array([state.auto ? 1 : 0, state.manualUpper, state.manualLower, cmd]), 'whatCommand');
  }
  // label 有給的話，會回報「傳送中 → 已收到／沒有送出」
  window.FV.sendCommand = (cmd, label) => (label ? M.reply(sendControl(cmd), label) : sendControl(cmd));  // 給 features.js 用：情境模式、自我檢測、OTA、清除學習
  window.FV.demo = demo;

  // ---------- 螢幕保持亮著（避免手機休眠時藍牙斷線） ----------
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) {
        await wakeLock.release();
      }
    } catch (_) { /* 省電模式下可能被系統拒絕，不影響其他功能 */ }
  }
  document.addEventListener('visibilitychange', () => keepAwake(state.link === 'connected'));

  function setLink(s) {
    const was = state.link;
    state.link = s;
    if (s === 'connected' && was !== s) M.tell('ok', t('fbLinked', { name: state.deviceName || 'FanVest' }));
    if (s === 'lost') M.tell('fail', t('fbLost'));
    if (s !== 'connected') state.dragging = false;
    keepAwake(s === 'connected');
    ui.saveBtn.disabled = s !== 'connected';
    render();
  }
  function showError(msg) {
    ui.connectError.hidden = !msg;
    ui.connectErrorText.textContent = msg || '';
  }

  // ---------- 設定表單 ----------
  async function saveSettings(e) {
    e.preventDefault();
    const n = el => parseFloat(el.value);
    const s = { t0: n(ui.setT0), t1: n(ui.setT1), t2: n(ui.setT2), heat: n(ui.setHeat),
      boost: Number(ui.setBoost.value), buzzer: ui.setBuzzer.checked, useFeels: ui.setFeels.checked };
    let err = '';
    if ([s.t0, s.t1, s.t2, s.heat].some(Number.isNaN)) err = t('errNumber');
    else if (!(s.t0 < s.t1 && s.t1 < s.t2)) err = t('errOrder');
    else if (s.t0 < 15 || s.t2 > 45) err = t('errRange');
    else if (s.t1 - s.t0 < 1) err = t('errGap');
    else if (s.heat < 30 || s.heat > 55) err = t('errHeat');
    ui.settingsError.hidden = !err;
    ui.settingsErrorText.textContent = err;
    if (err) { M.tell('fail', err); return; }

    const g = id => document.getElementById(id);
    Object.assign(s, { maxPct: Number(g('setMax').value), hydFeels: n(g('setHydFeels')),
      hydMin: Math.round(n(g('setHydMin'))), learn: g('setLearn').checked, hrHigh: Math.round(n(g('setHrHigh'))), hrFan: g('setHrFan').checked });
    if (Number.isNaN(s.hydFeels) || s.hydFeels < 25 || s.hydFeels > 45) err = t('errHydFeels');
    else if (Number.isNaN(s.hydMin) || s.hydMin < 5 || s.hydMin > 120) err = t('errHydMin');
    else if (Number.isNaN(s.hrHigh) || s.hrHigh < 100 || s.hrHigh > 220) err = t('errHrHigh');
    ui.settingsError.hidden = !err;
    ui.settingsErrorText.textContent = err;
    if (err) { M.tell('fail', err); return; }

    const b = new DataView(new ArrayBuffer(18));
    b.setInt16(0, Math.round(s.t0 * 10), true);
    b.setInt16(2, Math.round(s.t1 * 10), true);
    b.setInt16(4, Math.round(s.t2 * 10), true);
    b.setUint8(6, s.boost);
    b.setInt16(7, Math.round(s.heat * 10), true);
    b.setUint8(9, s.buzzer ? 1 : 0);
    b.setUint8(10, s.useFeels ? 1 : 0);
    b.setUint8(11, s.maxPct);
    b.setInt16(12, Math.round(s.hydFeels * 10), true);
    b.setUint8(14, s.hydMin);
    b.setUint8(15, s.learn ? 1 : 0);
    b.setUint8(16, s.hrHigh);
    b.setUint8(17, s.hrFan ? 1 : 0);
    ui.saveBtn.disabled = true;
    ui.saveBtn.textContent = t('fbSending');
    const ok = await M.reply(write(settingsChar, b.buffer, 'whatSettings'), t('fbSaved'));
    ui.saveBtn.textContent = t('save');
    if (ok && !demo) parseSettings(await settingsChar.readValue());  // 讀回背心實際採用的設定
    if (ok && demo) { state.set = s; state.extra.profile = 0; buildCurve(); }
    ui.saveBtn.disabled = state.link !== 'connected';
    ui.settingsNote.textContent = t(ok ? 'settingsSaved' : 'settingsFailed');
    render();
  }

  // ---------- 示範模式（網址加上 ?demo，不需要硬體） ----------
  let demoTimer = null, demoClock = 0, demoFanOn = false;

  // 熱指數（與韌體 DHT 函式庫相同的 NOAA 公式）
  function heatIndex(tC, h) {
    const T = tC * 9 / 5 + 32;
    let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + h * 0.094);
    if (hi > 79) {
      hi = -42.379 + 2.04901523 * T + 10.14333127 * h - 0.22475541 * T * h - 0.00683783 * T * T
        - 0.05481717 * h * h + 0.00122874 * T * T * h + 0.00085282 * T * h * h - 0.00000199 * T * T * h * h;
      if (h < 13 && T >= 80 && T <= 112) hi -= ((13 - h) * 0.25) * Math.sqrt((17 - Math.abs(T - 95)) / 17);
      else if (h > 85 && T >= 80 && T <= 87) hi += ((h - 85) * 0.1) * ((87 - T) * 0.2);
    }
    return (hi - 32) * 5 / 9;
  }

  // 與韌體 features.ino 的 PRESETS 相同
  const PROFILES = [null,
    { t0: 25, t1: 27, t2: 33, boost: 10, maxPct: 100, buzzer: true },
    { t0: 24, t1: 26, t2: 32, boost: 20, maxPct: 100, buzzer: true },
    { t0: 27, t1: 29, t2: 36, boost: 0, maxPct: 40, buzzer: false },
    { t0: 27, t1: 29, t2: 37, boost: 0, maxPct: 60, buzzer: true }];
  window.FV.PROFILES = PROFILES;
  let demoHot = 0, demoHydrateAt = 0, demoHrHigh = 0;

  function demoCommand(cmd) {
    const x = state.extra;
    x.flags &= ~0x01;  // 任何操作都當作確認喝水提醒
    if (cmd >= 0 && cmd < PROFILES.length) {
      x.profile = cmd;
      if (PROFILES[cmd]) Object.assign(state.set, PROFILES[cmd]);
      buildCurve();
      fillSettingsForm();
    } else if (cmd === 254) {
      x.flags = (x.flags | 0x04) & ~0x38;
      setTimeout(() => { x.flags = (x.flags & ~0x04) | 0x20 | 0x08 | 0x10; x.stUpper = 742; x.stLower = 768; render(); }, 3000);
    } else if (cmd === 252) {
      x.learnShift = 0; x.learnCount = 0;
    }
  }

  function demoExtra() {
    const x = state.extra;
    x.has = true; x.fw = '1.2 (demo)';
    if (state.feels >= state.set.hydFeels) {  // 示範用：每秒當作 1 分鐘
      demoHot += 1; x.totalHotMin += 1;
      if (!demoHydrateAt) demoHydrateAt = state.set.hydMin;
      if (demoHot >= demoHydrateAt) { x.flags |= 0x01; demoHydrateAt = demoHot + state.set.hydMin; }
      if (demoHot >= 60) x.flags |= 0x02;
    }
    x.hotMin = demoHot;
    // 示範用心率：隨體感溫度上升，偶爾超過門檻
    x.hrState = 3;
    x.bpm = Math.round(Math.min(175, 88 + Math.max(0, state.feels - 30) * 4 + 12 * Math.sin(demoClock / 7) + (Math.random() - .5) * 4));
    x.hrPeak = Math.max(x.hrPeak, x.bpm);
    if (x.bpm >= state.set.hrHigh) demoHrHigh += 1; else demoHrHigh = 0;
  }

  function demoApply() {
    const { t0, t1, t2, boost, heat, useFeels, maxPct } = state.set, { dmin, lowCap } = state.cfg;
    const temp = useFeels ? state.feels : state.temp;
    if (!demoFanOn && temp >= t1) demoFanOn = true;
    if (demoFanOn && temp < t0) demoFanOn = false;
    const auto = !demoFanOn ? 0 : temp >= t2 ? 100 : Math.max(dmin, Math.round(dmin + (temp - t1) / (t2 - t1) * (100 - dmin)));
    const low = state.batt < 20;
    const lim = p => { p = Math.min(p, maxPct); p = low ? Math.min(p, lowCap) : p; return p > 0 && p < dmin ? dmin : p; };
    // 心率連動（與韌體相同）：偏快加 20%，心率警報時全速
    const x = state.extra, hrAlert = demoHrHigh >= 10;
    let a = auto, boosting = false;
    if (state.auto && state.set.hrFan && x.bpm) {
      if (hrAlert) { a = 100; boosting = true; }
      else if (x.bpm >= state.set.hrHigh - 20) { a = Math.min(100, Math.max(a, dmin) + 20); boosting = true; }
    }
    x.flags = boosting ? x.flags | 0x80 : x.flags & ~0x80;
    state.upper = lim(state.auto ? a : state.manualUpper);
    state.lower = lim(state.auto ? (a ? Math.min(100, a + boost) : 0) : state.manualLower);
    state.ma = 3 + (state.upper + state.lower) * 8 + (Math.random() - .5) * 30;
    state.mv = 10200 + state.batt / 100 * 2400 - state.ma * .3;
    let f = 0;
    if (state.feels >= heat) f |= FLAG.HEAT;
    if (demoHrHigh >= 10) f |= FLAG.HR;
    if (low) f |= FLAG.LOW_BATT;
    const wasHeat = state.flags & FLAG.HEAT;
    if ((f & (FLAG.HEAT | FLAG.HR)) && (state.flags & FLAG.MUTED)) f |= FLAG.MUTED;
    const wasHr = state.flags & FLAG.HR;
    state.flags = f;
    onStatusUpdated(wasHeat, wasHr);
  }

  function startDemo() {
    buildCurve();
    fillSettingsForm();
    state.batt = 86; state.wh = 0; state.uptime = 0;
    state.temp = 31; state.hum = 60; state.feels = heatIndex(31, 60);
    state.deviceName = 'FanVest-DEMO';
    Object.assign(state.extra, { has: true, flags: 0x20 | 0x08 | 0x10, stUpper: 742, stLower: 768, learnShift: -0.8, learnCount: 4, hrState: 3, bpm: 92, hrPeak: 92 });
    setLink('connected');
    demoApply();
    demoTimer = setInterval(() => {
      demoClock += 1;
      state.temp = 31 + 4.5 * Math.sin(demoClock / 25) + (Math.random() - .5) * .4;
      state.hum = Math.round(62 + 10 * Math.sin(demoClock / 40));
      state.feels = heatIndex(state.temp, state.hum);
      state.batt = Math.max(0, 86 - Math.floor(demoClock / 8));
      state.wh += (state.mv / 1000) * (state.ma / 1000) / 3600 * 60;  // 示範用：時間加速 60 倍
      state.uptime = demoClock;
      demoExtra();
      demoApply();
    }, 1000);
    ui.foot.textContent = t('demoFoot');
  }
  function stopDemo() { clearInterval(demoTimer); ui.foot.textContent = ''; }

  // ---------- 事件 ----------
  ui.connectBtn.addEventListener('click', connect);
  ui.disconnectBtn.addEventListener('click', disconnect);
  ui.modeAuto.addEventListener('click', () => { state.auto = true; stage.sweep(); render(); M.reply(sendControl(), t('fbAuto')); });
  ui.modeManual.addEventListener('click', () => { state.auto = false; render(); M.reply(sendControl(), t('fbManual')); });
  document.getElementById('hrMuteBtn').addEventListener('click', () => ui.muteBtn.click());
  ui.muteBtn.addEventListener('click', () => {
    window.FVMotion.swap(() => {  // 整頁紅色縮成一條
      window.FV.acknowledge();
      state.flags |= FLAG.MUTED;  // 送出任何控制指令，韌體都會把目前的警示視為已確認
      render();
    });
    M.reply(sendControl(), t('fbMuted'));
  });

  // ---------- 在背心上調風量：上下拖動、點箭頭，或用鍵盤與輔助工具操作隱藏的滑桿 ----------
  const KEY = { upper: 'manualUpper', lower: 'manualLower' };
  const $id = id => document.getElementById(id);
  let sendTimer = null, adjustNo = 0, touch = null;
  const shown = zone => (state.dragging ? state[KEY[zone]] : state[zone]) || 0;
  function beginAdjust() {
    adjustNo += 1;
    if (state.dragging) return;
    // 從自動改成手動時，兩區都從現在的實際風量開始，沒調的那一區才不會突然變
    if (state.auto) { state.manualUpper = state.upper || 0; state.manualLower = state.lower || 0; }
    state.auto = false;
    state.dragging = true;
  }
  function setZone(zone, value) {
    const dmin = state.cfg.dmin;
    let v = Math.min(100, Math.max(0, Math.round(value / 5) * 5));
    if (v < dmin) v = v < dmin / 2 ? 0 : dmin;  // 低於最低轉速風扇轉不動：不是停就是最低
    if (state[KEY[zone]] !== v) {
      state[KEY[zone]] = v;
      clearTimeout(sendTimer);
      sendTimer = setTimeout(sendControl, 120);  // 拖曳時節流，避免塞爆藍牙
      if (touch && touch.moved) {
        if (v === 0 || v === 100) M.limit(ui.vest, v ? 1 : -1); else M.buzz('tick');
      }
    }
    if (touch && touch.moved) showDial(zone, v);
    render();
  }
  // 拖動時手指會蓋住背心上的數字，所以在上方放大顯示
  function showDial(zone, v) {
    $id('dialName').textContent = t(zone + 'Zone');
    $id('dialPct').textContent = v;
    $id('dial').style.setProperty('--v', v / 100);
    $id('dial').parentElement.dataset.dial = '';
  }
  const hideDial = () => { delete $id('dial').parentElement.dataset.dial; };
  // 調完後說明結果；若被上限壓低，直接講清楚實際會轉多少
  function resultText(zone) {
    const v = state[KEY[zone]], name = t(zone + 'Zone');
    const cap = Math.min(state.set.maxPct, state.flags & FLAG.LOW_BATT ? state.cfg.lowCap : 100);
    return !v ? t('fbStopped', { zone: name }) : v > cap ? t('fbCapped', { zone: name, cap }) : t('fbSet', { zone: name, pct: v });
  }
  async function endAdjust(zone) {
    const no = adjustNo;
    clearTimeout(sendTimer);
    const ok = await M.reply(sendControl(), resultText(zone));
    if (no !== adjustNo) return;  // 又開始調了，由下一次收尾
    if (ok && !demo) { state.upper = state.manualUpper; state.lower = state.manualLower; }  // 下一次回報前先顯示選的值
    state.dragging = false;
    render();
  }
  for (const [slider, zone] of [[ui.sliderUpper, 'upper'], [ui.sliderLower, 'lower']]) {
    slider.addEventListener('input', () => {
      const up = Number(slider.value) > shown(zone);
      beginAdjust();
      // 鍵盤一次 5%：從停止往上直接到最低轉速，從最低往下直接停
      setZone(zone, up && Number(slider.value) < state.cfg.dmin ? state.cfg.dmin : Number(slider.value) < state.cfg.dmin ? 0 : Number(slider.value));
    });
    slider.addEventListener('change', () => endAdjust(zone));
  }
  const grip = document.getElementById('grip'), { stage } = window.FV;
  grip.addEventListener('pointerdown', e => {
    if (state.link !== 'connected' || touch || !e.isPrimary || e.button) return;
    const box = ui.vest.getBoundingClientRect();
    const zone = (e.clientY - box.top) / box.height < .645 ? 'upper' : 'lower';
    touch = { id: e.pointerId, y: e.clientY, zone, from: shown(zone), range: box.height * .55, nudge: e.target.closest('[data-nudge]'), moved: false };
    grip.setPointerCapture(e.pointerId);
    stage.press(e.clientX, e.clientY);
    M.buzz('press');
  });
  grip.addEventListener('pointermove', e => {
    if (!touch || e.pointerId !== touch.id) return;
    const dy = touch.y - e.clientY;
    stage.press(e.clientX, e.clientY);
    if (!touch.moved && Math.abs(dy) < 8) return;
    if (!touch.moved) { touch.moved = true; ui.vest.dataset.drag = touch.zone; stage.select(touch.zone); beginAdjust(); }
    setZone(touch.zone, touch.from + dy / touch.range * 100);
  });
  const release = e => {
    if (!touch || e.pointerId !== touch.id) return;
    const { moved, nudge, from, zone } = touch;
    touch = null;
    delete ui.vest.dataset.drag;
    stage.select(null);
    stage.lift(!moved);
    hideDial();
    if (moved) { endAdjust(zone); return; }
    if (e.type !== 'pointerup') return;
    if (!nudge) {  // 只碰一下：讓那一區的箭頭動一下，提示可以怎麼操作
      const box = grip.querySelector('.zone.' + zone);
      box.classList.remove('hint'); void box.offsetWidth; box.classList.add('hint');
      M.tell('info', t('fbHow'));
      return;
    }
    const by = Number(nudge.dataset.by), dmin = state.cfg.dmin;
    beginAdjust();
    setZone(nudge.dataset.nudge, by > 0 && from < dmin ? dmin : by < 0 && from <= dmin ? 0 : from + by);
    if (from === state[KEY[nudge.dataset.nudge]]) M.limit(ui.vest, by > 0 ? 1 : -1);  // 已經到頂或到底
    endAdjust(nudge.dataset.nudge);
  };
  grip.addEventListener('pointerup', release);
  grip.addEventListener('pointercancel', release);
  // 還沒連線就碰背心：布料一樣有反應，並指出要先連線
  ui.vest.addEventListener('pointerdown', e => { if (state.link !== 'connected') stage.press(e.clientX, e.clientY); });
  for (const n of ['pointerup', 'pointercancel', 'pointerleave']) ui.vest.addEventListener(n, () => { if (state.link !== 'connected') stage.lift(); });
  ui.vest.addEventListener('click', () => {
    if (state.link !== 'idle') return;
    M.tell('info', t('fbConnectFirst'));
    ui.connectBtn.classList.remove('call'); void ui.connectBtn.offsetWidth; ui.connectBtn.classList.add('call');
  });
  ui.setBoost.addEventListener('input', () => { ui.outBoost.textContent = ui.setBoost.value + '%'; sliderFill(ui.setBoost); });
  ui.settingsForm.addEventListener('submit', saveSettings);

  if (!demo && !navigator.bluetooth) {
    ui.unsupported.hidden = false;
    ui.connectBtn.disabled = true;
    ui.connectText.hidden = true;
  }
  // 語言：套用靜態文字，示範模式改用示範說明，切換語言時重畫
  const applyLang = () => {
    window.I18N.applyStatic();
    if (demo) ui.connectText.textContent = t('connectTextDemo');
    if (demo && state.link === 'connected') ui.foot.textContent = t('demoFoot');
    buildCurve();
    render();
  };
  ui.connectText.dataset.i18n = 'connectText';
  ui.langBtn.addEventListener('click', () => window.I18N.setLang(window.I18N.lang === 'zh' ? 'en' : 'zh'));
  window.I18N.onChange(applyLang);
  applyLang();

  buildCurve();
  fillSettingsForm();
  render();
  if (demo) ui.connectBtn.disabled = false;
  setInterval(() => { if (state.link === 'connected') render(); }, 5000);  // 讓歷史圖的時間軸持續往前

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // 有新版時自動換上並重新整理一次，手機不會卡在舊畫面
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !window.__fvReloaded) { window.__fvReloaded = true; location.reload(); }
    });
  }
})();
