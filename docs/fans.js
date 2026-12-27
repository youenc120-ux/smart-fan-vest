// 首頁的兩顆風扇。金屬、反光與陰影事先算好存成圖（tools/fan-render），這裡只負責播放與上色，手機才跑得順。
//   fan-body.webp   外框與轉軸：左半是白光、右半是側燈
//   fan-blades.webp 葉片 32 格 × 2 種燈，剛好轉過一片葉子的角度，所以可以一直循環
// 轉速 = 實際風速　　側燈顏色 = 離中暑警示多近（冷白 → 橘 → 紅）　　側燈微微跳動 = 心跳
window.Fans = opt => {
  const still = matchMedia('(prefers-reduced-motion: reduce)'), root = document.documentElement;
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' });
  canvas.className = 'fans'; canvas.setAttribute('aria-hidden', 'true');
  const mix = (a, b, k) => a + (b - a) * k, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const FRAMES = 32, STEP = Math.PI * 2 / 7 / FRAMES, TOP = 17;  // TOP：全速時畫面上每秒轉的弧度
  const LAMP = [[0, .70, .85, 1], [.35, 1, .86, .68], [.7, 1, .50, .20], [1, 1, .17, .08]];
  const data = { on: false, upper: 0, lower: 0, heat: 0, bpm: 0 };
  const fan = { upper: { a: 0, w: 0, x: 0, y: 0, r: 0, lit: 0, press: 0 }, lower: { a: 8, w: 0, x: 0, y: 0, r: 0, lit: 0, press: 0 } };
  let home = null, solo = false, zone = null, held = null, heat = 0, beat = 0, gust = 0, ready = 0, raf = 0, last = 0, seen = true, U = null, d = 1, slow = 0;

  const FS = `#version 300 es
precision highp float;
uniform sampler2D uBody, uBlades;
uniform vec2 uSize; uniform vec3 uPos; uniform vec4 uSpin;  // 位置與半徑；格數、模糊格數、亮度、側燈亮度
uniform vec3 uLamp;
out vec4 o;
float lin(float v) { return v * v * (.35 + .65 * v); }
vec2 blade(vec2 q, float f) {
  f = mod(f, 32.);
  float i = floor(f), k = f - i; vec2 s = vec2(0.);
  for (int j = 0; j < 2; j++) {
    float n = mod(i + float(j), 32.) * 2.;
    vec2 c = vec2(mod(n, 8.), floor(n / 8.));
    vec2 v = vec2(texture(uBlades, (c + q) / 8.).r, texture(uBlades, (c + vec2(1., 0.) + q) / 8.).r);
    s += v * (j == 0 ? 1. - k : k);
  }
  return s;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y), q = (p - uPos.xy) / uPos.z;
  vec2 b = q / 1.04 * .5 + .5, L = vec2(0.);
  if (b.x < 0. || b.x > 1. || b.y < 0. || b.y > 1.) discard;
  vec2 e = vec2(texture(uBody, vec2(b.x * .5, b.y)).r, texture(uBody, vec2(b.x * .5 + .5, b.y)).r);
  L = vec2(lin(e.x), lin(e.y));
  vec2 t = q / .84 * .5 + .5;
  if (dot(q, q) < .7 && t.x > .002 && t.x < .998 && t.y > .002 && t.y < .998) {
    float n = clamp(ceil(uSpin.y), 1., 9.); vec2 s = vec2(0.);
    for (float i = 0.; i < 9.; i++) { if (i >= n) break; vec2 v = blade(t, uSpin.x + uSpin.y * ((i + .5) / n - .5)); s += vec2(lin(v.x), lin(v.y)); }
    L += s / n;
  }
  vec3 c = 2.6 * (L.x * uSpin.z * vec3(1., .985, .965) + L.y * uSpin.w * uLamp);
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`;

  async function load() {
    const get = async src => createImageBitmap(await (await fetch(src)).blob());
    const [body, blades] = await Promise.all([get('fan-body.webp'), get('fan-blades.webp')]);
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, `#version 300 es
uniform vec2 uSize; uniform vec3 uPos;
void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1., p = uPos.xy + c * uPos.z * 1.04; gl_Position = vec4(p.x / uSize.x * 2. - 1., 1. - p.y / uSize.y * 2., 0., 1.); }`));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    U = Object.fromEntries(['uBody', 'uBlades', 'uSize', 'uPos', 'uSpin', 'uLamp'].map(n => [n, gl.getUniformLocation(pr, n)]));
    [[body, true], [blades, false]].forEach(([img, mip], i) => {
      gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, img);
      if (mip) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      img.close();
    });
    gl.uniform1i(U.uBody, 0); gl.uniform1i(U.uBlades, 1);
    refit(); wake();
  }

  // ---------- 位置：連線前一顆大的，連線後上下各一顆，對齊各自的那一列 ----------
  function mount() {
    const to = data.on ? opt.winds : opt.hero;
    if (home === to) return;
    home = to; solo = !data.on; to.prepend(canvas);
    for (const f of Object.values(fan)) f.lit = 0;  // 換場時燈光重新亮起
    ro.disconnect(); ro.observe(to); refit();
  }
  function refit() {
    if (!home) return;
    const w = home.clientWidth, h = home.clientHeight;
    if (!w || !h) return;
    d = Math.min(3, devicePixelRatio || 1) * (slow > 40 ? .6 : 1);
    const W = Math.round(w * d), H = Math.round(h * d);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    if (solo) {
      const r = Math.min(w * .47, h * .48);
      Object.assign(fan.upper, { x: w / 2, y: h / 2, r }); fan.lower.r = 0;
    } else {
      for (const el of opt.winds.querySelectorAll('.wind')) {
        const r = Math.min(el.offsetHeight * .485, w * .298);
        Object.assign(fan[el.dataset.wind], { x: w - r * .96, y: el.offsetTop + el.offsetHeight / 2, r });
      }
    }
    const b = home.getBoundingClientRect();
    root.style.setProperty('--hub-x', b.left + fan.upper.x + 'px'); root.style.setProperty('--hub-y', b.top + fan.upper.y + 'px');
    draw(); wake();
  }
  const ro = new ResizeObserver(refit);

  // ---------- 每一格 ----------
  function advance(dt) {
    const k = r => 1 - Math.exp(-dt * r);
    ready = Math.min(1, ready + dt);
    heat = mix(heat, clamp(data.heat, 0, 1.05), k(1.5));
    gust *= Math.exp(-dt * 1.4);
    if (data.bpm) beat = (beat + dt * data.bpm / 60) % 1;
    for (const z of ['upper', 'lower']) {
      const f = fan[z], want = solo ? (root.dataset.link === 'connecting' || root.dataset.link === 'lost' ? .55 : .035) : data[z] / 100;
      const to = (want + (want > .05 ? gust * .25 : 0)) * TOP;
      f.w = mix(f.w, to, k(to > f.w ? 1.9 : 1.1));  // 有慣性：加速快、停下來慢
      if (f.w < .02 && !to) f.w = 0;
      f.a = (f.a + f.w * dt / STEP) % FRAMES;
      f.press = mix(f.press, held === z ? 1 : 0, k(held === z ? 14 : 4));
      f.lit = mix(f.lit, zone && zone !== z ? .28 : solo ? .8 : want ? 1 : .5, k(zone ? 7 : 2.2));  // 停轉時燈光轉暗
    }
  }
  function lamp(v) {
    for (let i = 1; i < LAMP.length; i++) if (v <= LAMP[i][0] || i === LAMP.length - 1) {
      const a = LAMP[i - 1], b = LAMP[i], t = clamp((v - a[0]) / (b[0] - a[0]));
      return [1, 2, 3].map(n => mix(a[n], b[n], t));
    }
  }
  function draw() {
    if (!U) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.uSize, canvas.width, canvas.height);
    gl.uniform3f(U.uLamp, ...lamp(data.on ? heat : 0));
    const pulse = data.bpm ? Math.exp(-beat * 5) * .22 : 0;
    for (const f of Object.values(fan)) {
      if (!f.r) continue;
      gl.uniform3f(U.uPos, f.x * d, f.y * d, f.r * d);
      gl.uniform4f(U.uSpin, f.a, f.w * .024 / STEP, f.lit * (1 + f.press * .35), f.lit * (1 + f.press * .9 + pulse + gust * .5));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }
  function frame(now) {
    raf = 0;
    if (document.hidden || !seen || !home || !home.clientWidth) return;
    raf = requestAnimationFrame(frame);
    const dt = (now - last) / 1000;
    if (dt < .014) return;
    last = now;
    if (dt > .045 && dt < .2) { if (++slow === 41) refit(); } else if (slow < 41 && slow > 0) slow -= .5;  // 手機跟不上時降解析度
    advance(Math.min(.06, dt)); draw();
  }
  function wake() {
    if (!U || raf) return;
    if (still.matches) { for (let i = 0; i < 90; i++) advance(.05); for (const f of Object.values(fan)) { f.w = 0; f.a = 0; } draw(); return; }
    last = performance.now() - 16; raf = requestAnimationFrame(frame);
  }
  new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; if (seen) wake(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  if (gl) load().catch(() => { root.dataset.flat = ''; }); else root.dataset.flat = '';

  return {
    set(v) { Object.assign(data, v); mount(); wake(); },
    refit,
    press(z) { held = z; wake(); }, lift() { held = null; },
    select(z) { zone = z; wake(); },
    gust() { gust = 1; wake(); },
  };
};
