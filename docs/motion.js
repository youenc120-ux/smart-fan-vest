// 頁面動態：滾動數字、心電波形、換頁與確認警示的過場。全部用瀏覽器內建功能，系統設定「減少動態」時直接顯示結果。
window.FVMotion = (() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ---------- 滾動數字：每一位各自捲到新的數字 ----------
  function roll(el, text) {
    if (el.dataset.roll === text) return;
    el.dataset.roll = text;
    if (!el._cols) {
      el.textContent = '';
      el._say = document.createElement('span'); el._say.className = 'sr';
      el._cols = document.createElement('span'); el._cols.className = 'roll'; el._cols.setAttribute('aria-hidden', 'true');
      el.append(el._say, el._cols);
    }
    el._say.textContent = text;
    const chars = [...text], cols = el._cols;
    while (cols.children.length > chars.length) cols.firstChild.remove();
    while (cols.children.length < chars.length) cols.prepend(document.createElement('i'));
    chars.forEach((ch, n) => {
      const col = cols.children[n], digit = /\d/.test(ch);
      if (!digit) { col.className = ''; col.textContent = ch; return; }
      if (col.className !== 'digit') { col.className = 'digit'; col.innerHTML = `<b>${[...'0123456789'].map(d => `<s>${d}</s>`).join('')}</b>`; }
      col.firstChild.style.transform = `translateY(${-ch * 10}%)`;
    });
  }

  // ---------- 心電波形：一格 = 真實的一下心跳 ----------
  const bump = (x, at, w, h) => h * Math.exp(-(((x - at) / w) ** 2));
  const wave = x => bump(x, .2, .035, .13) + bump(x, .355, .014, -.14) + bump(x, .39, .014, 1) + bump(x, .428, .016, -.28) + bump(x, .66, .06, .24);
  function heartbeat(canvas) {
    const g = canvas.getContext('2d');
    let bpm = 0, raf = 0, last = 0, phase = 0, points = [], shown = true, held = 0;
    function frame(now) {
      raf = 0;
      if (!shown || document.hidden) return;
      if (now - last < 30) { raf = requestAnimationFrame(frame); return; }
      const dt = Math.min(.1, (now - last) / 1000), w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(2, devicePixelRatio || 1);
      last = now;
      if (!w) return;
      if (canvas.width !== Math.round(w * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
      const speed = 46, n = Math.max(1, Math.round(speed * dt / 1.2));
      for (let i = 0; i < n; i++) {
        phase = (phase + dt / n * bpm / 60) % 1;
        points.push(bpm ? wave(phase) : 0);
      }
      points = points.slice(-Math.ceil(w / 1.2));
      held = bpm ? 0 : held + dt;
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
      g.lineWidth = 1.3; g.lineJoin = g.lineCap = 'round';
      const y = v => h * .72 - v * h * .62, x0 = w - 4 - (points.length - 1) * 1.2;
      const fade = g.createLinearGradient(0, 0, w, 0);
      const ink = getComputedStyle(canvas).color.match(/[\d.]+/g).slice(0, 3).join();
      fade.addColorStop(0, `rgba(${ink},0)`); fade.addColorStop(.75, `rgba(${ink},.9)`); fade.addColorStop(1, `rgb(${ink})`);
      g.strokeStyle = fade; g.beginPath();
      points.forEach((v, i) => g.lineTo(x0 + i * 1.2, y(v))); g.stroke();
      g.fillStyle = `rgb(${ink})`; g.beginPath(); g.arc(w - 4, y(points[points.length - 1] || 0), 2.2, 0, 7); g.fill();
      if (held < 4) raf = requestAnimationFrame(frame);
    }
    const wake = () => { if (!raf && !still.matches) { last = performance.now() - 33; raf = requestAnimationFrame(frame); } };
    new IntersectionObserver(e => { shown = e[e.length - 1].isIntersecting; if (shown) wake(); }).observe(canvas);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
    return v => { if (v !== bpm) { bpm = v; held = 0; } if (bpm) wake(); };
  }

  // ---------- 過場：不支援或減少動態時直接換 ----------
  function swap(change, kind = '') {
    if (!document.startViewTransition || still.matches || document.hidden) { change(); return; }
    document.documentElement.dataset.swap = kind;
    const vt = document.startViewTransition(change);
    vt.ready.catch(() => {});
    vt.finished.finally(() => { if (document.documentElement.dataset.swap === kind) delete document.documentElement.dataset.swap; });
  }

  // 喝水提醒：按下後水位退掉再收起來
  function drain(el) {
    if (still.matches || !el.animate) return Promise.resolve();
    const h = el.offsetHeight;
    el.dataset.drain = '';
    const a = el.animate([{ height: h + 'px', opacity: 1 }, { height: h + 'px', opacity: 1, offset: .6 }, { height: 0, opacity: 0, paddingBlock: 0, marginBottom: '-14px' }],
      { duration: 1100, easing: 'cubic-bezier(.4, 0, .2, 1)' });
    return a.finished.catch(() => {}).then(() => { delete el.dataset.drain; });
  }

  // ---------- 震動（Android；iPhone 的瀏覽器不支援，所以畫面上一定也有回饋） ----------
  const BUZZ = { tick: 6, press: 12, edge: 28, ok: [10, 50, 16], fail: [50, 50, 50, 50, 80] };
  function buzz(kind) {
    const touched = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    if (navigator.vibrate && touched) navigator.vibrate(BUZZ[kind]);
  }
  document.addEventListener('pointerdown', e => {
    if (e.target.closest('button:not(:disabled), summary, .toggle, a, [data-nudge]')) buzz('press');
  }, { passive: true });

  // ---------- 回報：傳送中 → 背心已收到／沒有送出 ----------
  const box = document.getElementById('reply');
  let turn = 0, hide = 0;
  function show(kind, text, ms) {
    clearTimeout(hide);
    box.querySelector('p').textContent = text;
    box.dataset.kind = kind;
    box.dataset.on = '';
    if (ms) hide = setTimeout(() => { delete box.dataset.on; }, ms);
  }
  async function reply(work, text) {
    const T = window.I18N.t, no = ++turn;
    const slow = setTimeout(() => { if (no === turn) show('wait', T('fbSending')); }, 180);  // 很快就完成的不閃「傳送中」
    const ok = await work;
    clearTimeout(slow);
    if (no !== turn) return ok;  // 又有新的操作，只回報最後一個
    show(ok ? 'ok' : 'fail', ok ? text : T('fbFail'), ok ? 2200 : 5000);
    buzz(ok ? 'ok' : 'fail');
    return ok;
  }
  const tell = (kind, text) => { turn++; show(kind, text, kind === 'fail' ? 5000 : 2600); buzz(kind === 'fail' ? 'fail' : 'press'); };

  // 到頂或到底：輕輕頂一下，讓手感覺到盡頭
  function limit(el, dir) {
    buzz('edge');
    if (!still.matches && el.animate) el.animate([{ translate: '0 0' }, { translate: `0 ${dir * -7}px` }, { translate: '0 0' }], { duration: 420, easing: 'cubic-bezier(.2, .8, .3, 1)' });
  }

  return { roll, heartbeat, swap, drain, buzz, reply, tell, limit };
})();
