// 首頁的背心。布料的皺褶、反光條與影子事先模擬並算好（tools/vest-render），這裡負責混合與播放，手機才跑得順。
//   vest.webp：13 張由上往下排，從沒有風到全速。上、下兩區各取相鄰兩張混合，所以可以一區鼓、一區垂
// 充氣程度 = 實際風速　　布料抖動與領口、袖口的氣流 = 風在吹　　整頁底色由灰白轉暖 = 離中暑警示多近
window.Vest = opt => {
  const still = matchMedia('(prefers-reduced-motion: reduce)'), root = document.documentElement;
  const FRAMES = 13, FW = 720, FH = 835, AS = FH / FW, BASE = [235, 233, 228], WARM = [1.015, .962, .905];
  const cv = document.createElement('canvas'), ac = document.createElement('canvas');
  cv.className = 'vest'; ac.className = 'vest'; cv.setAttribute('aria-hidden', 'true'); ac.setAttribute('aria-hidden', 'true');
  const gl = cv.getContext('webgl', { alpha: true, antialias: false, powerPreference: 'low-power' }), ax = ac.getContext('2d');
  const mix = (a, b, k) => a + (b - a) * k, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const data = { on: false, upper: 0, lower: 0, heat: 0 }, air = { upper: 0, lower: 0, dimUpper: 0, dimLower: 0 }, tex = [], loc = {};
  let home = null, zone = null, held = false, heat = 0, gust = 0, box = null, bg = BASE, ready = false, raf = 0, last = 0, seen = true, slow = 0, prog;
  const U = n => loc[n] ??= gl.getUniformLocation(prog, n);

  const FS = `precision highp float;
varying vec2 v; uniform sampler2D t0, t1, t2, t3; uniform vec2 uAir, uDim, uMix; uniform float uTime, uShow; uniform vec4 uBox; uniform vec3 uBg;
void main() {
  vec2 u = (v - uBox.xy) / uBox.zw; float k = smoothstep(.635, .685, u.y), s = mix(uAir.x, uAir.y, k);
  u += vec2(sin(u.y * 46. + uTime * 23.) * cos(u.x * 31. - uTime * 17.), sin(u.x * 52. - uTime * 19. + u.y * 21.)) * s * .0011;
  vec3 wall = texture2D(t0, vec2(.07)).rgb, c = mix(mix(texture2D(t0, u).rgb, texture2D(t1, u).rgb, uMix.x), mix(texture2D(t2, u).rgb, texture2D(t3, u).rgb, uMix.y), k);
  float e = smoothstep(0., .13, u.x) * smoothstep(1., .82, u.x) * smoothstep(0., .05, u.y) * smoothstep(1., .92, u.y) * uShow;
  c = mix(wall, c, e * (1. - .34 * mix(uDim.x, uDim.y, k)));
  gl_FragColor = vec4(min(c / wall * uBg, 1.), 1.);
}`;

  async function load() {
    const blob = await (await fetch('vest.webp')).blob();
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); };
    prog = gl.createProgram();
    sh(gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 v; void main() { v = vec2(a.x * .5 + .5, .5 - a.y * .5); gl_Position = vec4(a, 0., 1.); }');
    sh(gl.FRAGMENT_SHADER, FS); gl.bindAttribLocation(prog, 0, 'a'); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const strip = await createImageBitmap(blob);
    const cell = document.createElement('canvas'), g = cell.getContext('2d'); cell.width = FW; cell.height = FH;
    for (let i = 0; i < FRAMES; i++) {
      g.drawImage(strip, 0, -i * FH);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[i] = gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, cell);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    strip.close();
    for (let i = 0; i < 4; i++) gl.uniform1i(U('t' + i), i);
    ready = true; fade = 0; refit();
  }
  let fade = 0;

  // ---------- 位置：連線前放在中間；連線後靠左，右邊留給兩區的風速 ----------
  function mount() {
    const to = data.on ? opt.winds : opt.hero;
    if (home === to) return;
    home = to; fade = 0; to.prepend(cv, ac); ro.disconnect(); ro.observe(to); refit();
  }
  function refit() {
    if (!home) return;
    const W = cv.clientWidth, H = home.clientHeight;
    if (!W || !H) return;
    const d = Math.min(2.5, devicePixelRatio || 1) * (slow > 40 ? .6 : 1), w = Math.min(W * (data.on ? 1.08 : 1.14), H / AS), h = w * AS;
    const x = data.on ? Math.max(W * .385 - w * .5, 6 - w * .165) : (W - w) / 2, y = (H - h) / 2;
    for (const c of [cv, ac]) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
    ax.setTransform(d, 0, 0, d, 0, 0); box = { x, y, w, h, W, H };
    if (data.on) {
      const at = [y + h * .08, y + h * .66, Math.min(H, y + h * .94)];
      opt.winds.querySelectorAll('.wind').forEach((el, i) => { el.style.top = Math.max(0, at[i]) + 'px'; el.style.height = at[i + 1] - Math.max(0, at[i]) + 'px'; el.style.setProperty('--tag', (i ? h * .12 : h * .47 + y - Math.max(0, at[0])) + 'px'); });
    }
    const b = cv.getBoundingClientRect();
    root.style.setProperty('--hub-x', b.left + x + w * .5 + 'px'); root.style.setProperty('--hub-y', b.top + H * .5 + 'px');
    draw(); wake();
  }
  const ro = new ResizeObserver(refit);

  // ---------- 氣流：從領口和袖口柔柔地散出來 ----------
  const OUTS = [[.42, .17, -1.57, .13], [.115, .27, -2.6, .05], [.80, .27, -.5, .05]];
  const born = p => Object.assign(p, { t: 0, s: .7 + Math.random() * .6, o: Math.random() * 6.283, c: Math.random() - .5, g: OUTS[Math.random() < .6 ? 0 : 1 + (Math.random() * 2 | 0)] });
  const wisps = Array.from({ length: 16 }, () => { const p = born({}); p.t = Math.random(); return p; });
  function where(p, t) {
    const l = box.w * .30 * t, a = p.g[2] + p.c * .8 + Math.sin(t * 5 + p.o) * .16;
    return [box.x + (p.g[0] + p.c * p.g[3] * 1.6) * box.w + Math.cos(a) * l, box.y + p.g[1] * box.h + Math.sin(a) * l];
  }
  function blow(dt) {
    ax.clearRect(0, 0, box.W, box.H);
    const v = air.upper * .7 + air.lower * .3; if (v < .03) return;
    for (const p of wisps) {
      p.t += dt * p.s * (.12 + v * .5 + gust * .5); if (p.t > 1.45) born(p);
      for (let i = 0; i < 18; i++) {
        const t0 = p.t - .025 * i, t1 = t0 - .025; if (t0 > 1 || t1 < 0) continue;
        const a = Math.sin(3.1416 * (i + .5) / 18) * Math.sin(3.1416 * t0) * Math.min(1, v * 1.6) * fade, A = where(p, t0), B = where(p, t1);
        for (const [w, o] of [[7, .10], [2, .34]]) { ax.lineWidth = w; ax.strokeStyle = `rgba(255,255,255,${(a * o).toFixed(3)})`; ax.beginPath(); ax.moveTo(...A); ax.lineTo(...B); ax.stroke(); }
      }
    }
  }

  // ---------- 每一格 ----------
  function advance(dt) {
    const k = r => 1 - Math.exp(-dt * r), busy = root.dataset.link === 'connecting' || root.dataset.link === 'lost';
    fade = Math.min(1, fade + dt * 2); gust *= Math.exp(-dt * 1.4); heat = mix(heat, data.on ? clamp(data.heat) : 0, k(1.4));
    for (const z of ['upper', 'lower']) {
      const D = z === 'upper' ? 'dimUpper' : 'dimLower', to = data.on ? data[z] / 100 : busy ? .45 + .3 * Math.sin(last / 420) : .16;
      air[z] = mix(air[z], clamp(to + (to > .05 ? gust * .2 : 0)), k(held ? 9 : to > air[z] ? 3 : 1.8));  // 鼓起來快、消下去慢
      air[D] = mix(air[D], data.on && zone && zone !== z ? 1 : 0, k(8));
    }
    const c = BASE.map((v, i) => Math.min(255, v * mix(1, WARM[i], heat * .7)));
    if (c.some((v, i) => Math.abs(v - bg[i]) > .4) || bg === BASE) { bg = c; root.style.setProperty('--bg', `rgb(${c.map(v => v.toFixed(1)).join(' ')})`); }
  }
  function draw() {
    if (!ready || !box) return;
    gl.viewport(0, 0, cv.width, cv.height);
    const f = ['upper', 'lower'].map((z, n) => {
      const p = clamp(air[z] * (FRAMES - 1), 0, FRAMES - 1.001), i = Math.floor(p);
      for (const k of [0, 1]) { gl.activeTexture(gl.TEXTURE0 + n * 2 + k); gl.bindTexture(gl.TEXTURE_2D, tex[i + k]); }
      return p - i;
    });
    gl.uniform2f(U('uMix'), ...f); gl.uniform2f(U('uAir'), air.upper, air.lower); gl.uniform2f(U('uDim'), air.dimUpper, air.dimLower);
    gl.uniform1f(U('uTime'), still.matches ? 0 : last / 1000 % 600); gl.uniform1f(U('uShow'), fade); gl.uniform3f(U('uBg'), ...bg.map(v => v / 255));
    gl.uniform4f(U('uBox'), box.x / box.W, box.y / box.H, box.w / box.W, box.h / box.H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function frame(now) {
    raf = 0;
    if (document.hidden || !seen || !home || !home.clientWidth) return;
    raf = requestAnimationFrame(frame);
    const dt = (now - last) / 1000;
    if (dt < .014) return;
    last = now;
    if (dt > .045 && dt < .2) { if (++slow === 41) refit(); } else if (slow < 41 && slow > 0) slow -= .5;  // 手機跟不上時降解析度
    advance(Math.min(.06, dt)); draw(); blow(Math.min(.06, dt));
  }
  function wake() {
    if (raf) return;
    if (still.matches) { for (let i = 0; i < 90; i++) advance(.05); draw(); return; }
    last = performance.now() - 16; raf = requestAnimationFrame(frame);
  }
  new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; if (seen) wake(); }).observe(cv);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  const flat = () => { root.dataset.flat = ''; };  // 沒有 WebGL：改用樣式表放一張靜態照片
  if (gl) load().catch(flat); else flat();

  return {
    set(v) { Object.assign(data, v); mount(); wake(); },
    refit,
    hold(v) { held = v; wake(); },
    select(z) { zone = z; wake(); },
    gust() { gust = 1; wake(); },
  };
};
