// 風景：整個畫面都是即時資料。
//   太陽高度與天色 = 體感溫度（升到最高就是中暑警示）　　最前面的稜線 = 最近 10 分鐘的溫度，人站在「現在」
//   鳥拍翅一次 = 一下心跳（沒有讀到心率就沒有鳥）　　　　雲 = 上方風速　　草 = 下方風速　　霧 = 濕度　　雨 = 該喝水了
// 天空、山、雲、霧用著色器畫（WebGL2）；鳥、草、人、雨畫在上層的 2D 畫布。減少動態時只畫靜止的一張。
window.Landscape = (box, opt = {}) => {
  const [glCanvas, airCanvas] = box.querySelectorAll('canvas'), g = airCanvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)'), root = document.documentElement;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, k) => a + (b - a) * k;
  const mix3 = (a, b, k) => a.map((v, i) => mix(v, b[i], k)), css = (c, a = 1) => `rgba(${c.map(v => Math.round(clamp(v, 0, 1) * 255))},${a})`;
  const hash = n => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
  const noise = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return mix(hash(i), hash(i + 1), u); };
  const fbm = x => noise(x) * .6 + noise(x * 2.3 + 7) * .28 + noise(x * 5.1 + 3) * .12;
  const peaks = x => (1 - Math.abs(noise(x) * 2 - 1)) * .42 + noise(x * .7 + 11) * .3 + (1 - Math.abs(noise(x * 2.7 + 5) * 2 - 1)) * .16 + noise(x * 6 + 2) * .08 + noise(x * 15) * .035;
  const STEP = 3;  // 山形高度的取樣間隔（px）

  // 天色：[天頂, 中段, 地平線, 山的暗面, 陽光]，依溫度在幾組之間漸變
  const SKY = [
    [-.12, [.045, .085, .16], [.15, .25, .37], [.50, .60, .68], [.030, .060, .100], [.86, .90, .95]],  // 未連線：天亮前
    [.15, [.085, .21, .37], [.25, .44, .61], [.72, .82, .87], [.035, .085, .135], [1, .97, .90]],      // 涼爽
    [.45, [.115, .185, .35], [.46, .42, .50], [.97, .80, .60], [.060, .070, .125], [1, .86, .62]],     // 開始熱
    [.72, [.170, .115, .23], [.62, .29, .25], [.99, .62, .34], [.085, .045, .080], [1, .70, .38]],     // 很熱
    [1, [.185, .045, .085], [.60, .115, .105], [.98, .40, .22], [.090, .025, .040], [1, .50, .30]],    // 接近中暑
  ];
  function palette(v) {
    let i = 1; while (i < SKY.length - 1 && v > SKY[i][0]) i++;
    const a = SKY[i - 1], b = SKY[i], k = clamp((v - a[0]) / (b[0] - a[0]), 0, 1);
    return a.slice(1).map((c, n) => mix3(c, b[n + 1], k));
  }
  const HILLS = [[.43, .17, .0058, 3], [.33, .16, .0074, 21], [.225, .13, .0095, 47], [.125, .11, .0120, 83]];  // 位置、高低、疏密、種子

  const data = { on: false, upper: 0, lower: 0, heat: 0, bpm: 0, hum: 50, rain: false, trail: [] };
  const now = { heat: -.12, up: 0, low: 0, gust: 0, mist: .55, rain: 0, birds: 0, cloud: 0, sel: [0, 0] };
  let w = 0, h = 0, d = 1, G = null, ridge = null, want = null, zone = null, press = null, dirty = true;
  let raf = 0, last = 0, clock = 0, beat = 0, quality = 1, slow = [];
  const leaves = Array.from({ length: 18 }, (_, i) => ({ x: hash(i + 60), y: hash(i + 80), z: .5 + hash(i + 90) * .6, r: hash(i) * 6 }));

  // ---------- 著色器 ----------
  const FRAG = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uHills, uRidge; uniform vec3 uTop, uMid, uHor, uDark, uSunC; uniform vec4 uGeo; uniform vec4 uAir; uniform vec4 uSun; uniform float uT, uK, uPx;
out vec4 o;   // uGeo = 地面高度, 範圍, 文字下緣, 太陽半徑；uAir = 雲的位移, 上方風, 霧, 雨；uSun = x, y, 強度
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6. - 15.) + 10.); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= .5; } return s; }
vec4 row(sampler2D s, float x) { float f = max(x, 0.) / ${STEP}.; int i = int(f), n = textureSize(s, 0).x - 1; return mix(texelFetch(s, ivec2(min(i, n), 0), 0), texelFetch(s, ivec2(min(i + 1, n), 0), 0), fract(f)); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, uPx - gl_FragCoord.y) / uK;
  float v = clamp((p.y - uGeo.z) / (uGeo.x - uGeo.z), 0., 1.), ds = length(p - uSun.xy), r = uGeo.w;
  // 文字範圍內維持深色，地平線的亮光從文字下面才開始
  vec3 sky = mix(mix(uTop, uMid, smoothstep(0., 1., p.y / uGeo.z) * .72 + .28 * smoothstep(0., .4, v)), uHor, smoothstep(.02, .92, v));
  float glow = exp(-ds / (r * 1.5)) * .55 + exp(-ds / (r * 5.)) * .34;
  sky += uSunC * glow * uSun.z * smoothstep(uGeo.z - 130., uGeo.z + 30., p.y);
  // 太陽：邊緣柔和，中心幾乎是白的
  float disc = smoothstep(r + 1.2, r - 1.2, ds);
  sky = mix(sky, mix(uSunC, vec3(1., .985, .95), .55 + .35 * smoothstep(r, 0., ds)), disc * uSun.z);
  // 雲：被風拉長，向著太陽的一側比較亮
  vec2 q = vec2(p.x * .0052 / (1. + uAir.y * .9) - uAir.x, p.y * .0165);
  q += .35 * vec2(noise(q * 1.7 + uT * .01), noise(q * 1.7 + 9.));
  float n = fbm(q), n2 = fbm(q + normalize(uSun.xy - p + .01) * vec2(.07, .10));
  float dens = smoothstep(.46, .78, n) * smoothstep(uGeo.z - 50., uGeo.z + 70., p.y);
  vec3 cloud = mix(mix(uMid, uHor, .72), uHor * 1.04 + uSunC * .10, clamp(.5 + (n - n2) * 5., 0., 1.)) + uSunC * exp(-ds / (r * 3.5)) * .3;
  vec3 col = mix(sky, cloud, dens * .62);
  // 遠山：越遠越接近天色
  vec4 H = row(uHills, p.x);
  float toward = clamp((uSun.x - p.x) / 130., -1., 1.);
  for (int i = 0; i < 4; i++) {
    float fi = float(i), dd = p.y - H[i], a = clamp(dd * uK + .5, 0., 1.);
    if (a <= 0.) continue;
    float sx = p.x + (noise(vec2(p.x * .03, dd * .05 + fi * 9.)) - .5) * 26. - dd * .35, slope = (row(uHills, sx + 13.)[i] - row(uHills, sx - 13.)[i]) / 26., far = .56 - fi * .155;
    float fold = fbm(vec2(p.x * .020 + fi * 7.3 + dd * .010, dd * .026 + fi * 3.));
    vec3 base = mix(uDark * 1.5, mix(uMid, uHor, .45), far);
    vec3 c = base * (.90 + slope * toward * .80 * exp(-max(dd, 0.) / 40.) + (fold - .47) * (.5 - far * .35));
    c += uSunC * exp(-max(dd, 0.) * .16) * exp(-abs(p.x - uSun.x) / 95.) * .30 * uSun.z * (1. - fi * .18);
    float drift = .65 + .7 * noise(vec2(p.x * .009 - uT * .035 * (1. + fi * .4), fi * 5. + dd * .015));
    c = mix(c, mix(uMid, uHor, .74), clamp(smoothstep(uGeo.y * .015, uGeo.y * .20, dd) * uAir.z * drift * (.88 - fi * .13), 0., .92));
    col = mix(col, c, a);
  }
  // 最前面的稜線與地面
  float hr = row(uRidge, p.x).r, dd = p.y - hr, a = clamp(dd * uK + .5, 0., 1.);
  if (a > 0.) {
    float slope = (row(uRidge, p.x + 6.).r - row(uRidge, p.x - 6.).r) / 12., fold = fbm(vec2(p.x * .013 + dd * .009, dd * .017));
    vec3 low = mix(uDark, uMid, .30);
    vec3 c = low * (.92 + slope * toward * .7 * exp(-max(dd, 0.) / 30.) + (fold - .47) * .5);
    c += uSunC * exp(-max(dd, 0.) * .07) * exp(-abs(p.x - uSun.x) / 130.) * .15 * uSun.z;
    c = mix(c, mix(uMid, uHor, .3), smoothstep(6., 62., dd) * .20 * (.4 + uAir.z));
    // 近處還有三道丘陵，一道比一道暗，邊緣帶一點天光
    for (int j = 0; j < 3; j++) {
      float fj = float(j), y = uGeo.x + 46. + fj * 78. + (noise(vec2(p.x * (.0062 - fj * .001) + fj * 13.7, 4.)) - .5) * (62. + fj * 20.), e = p.y - y;
      vec3 k = low * (.86 - fj * .19) * (1. + (fbm(vec2(p.x * .012 + fj * 5., e * .02)) - .47) * .45);
      k += mix(uMid, uSunC, .4) * exp(-max(e, 0.) * .055) * (.085 - fj * .018) * (.5 + uSun.z * .5) + mix(uMid, uHor, .2) * smoothstep(20., 90., e) * .05;
      c = mix(c, k, smoothstep(-.8, .8, e));
    }
    col = mix(col, c, a);
  }
  col = mix(col, vec3(dot(col, vec3(.3, .55, .15))) * vec3(.80, .88, .96), uAir.w * .5);
  o = vec4(col + (hash(gl_FragCoord.xy + fract(uT)) - .5) / 180., 1.);
}`;
  let gl = null, U = null, texH = null, texR = null;
  function initGl() {
    gl = glCanvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) return;
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram();
    gl.attachShader(pr, make(gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }'));
    gl.attachShader(pr, make(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    U = Object.fromEntries(['uHills', 'uRidge', 'uTop', 'uMid', 'uHor', 'uDark', 'uSunC', 'uGeo', 'uAir', 'uSun', 'uT', 'uK', 'uPx'].map(n => [n, gl.getUniformLocation(pr, n)]));
    const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); return t; };
    texH = tex(); texR = tex();
    gl.uniform1i(U.uHills, 0); gl.uniform1i(U.uRidge, 1);
  }
  function start() { try { initGl(); } catch (e) { console.warn(e); gl = null; } box.toggleAttribute('data-flat', !gl); }
  start();
  glCanvas.addEventListener('webglcontextlost', e => { e.preventDefault(); gl = null; });
  glCanvas.addEventListener('webglcontextrestored', () => { start(); G = null; measure(); wake(); });

  // ---------- 尺寸：地面對齊頁面上的控制區 ----------
  const dimmed = () => opt.dim || root.dataset.tab !== 'home';
  function measure() {
    const cw = box.clientWidth, ch = box.clientHeight, at = !dimmed() && opt.anchor && opt.anchor();
    if (!cw) return;
    const ground = at ? Math.max(300, at.getBoundingClientRect().top + scrollY - 22) : ch * .56, dim = dimmed();
    const top = Math.min(opt.top && !dim ? opt.top() : 200, ground - 130), key = [cw, ch, Math.round(ground), Math.round(top), dim, quality].join();
    if (G && G.key === key) return;
    const col = Math.min(cw, 520), left = (cw - col) / 2, span = ground - top;
    G = { key, dim, ground, top, span, col, left, nowX: left + col * .80, rise: span * .25, sunX: left + col * .5, sunR: clamp(span * .115, 20, 34) };
    G.sunHi = top + G.sunR + 12; G.sunLo = ground - span * .30;
    w = cw; h = ch; d = Math.min(2, devicePixelRatio || 1, Math.sqrt(2.6e6 / (w * h)));
    airCanvas.width = Math.round(w * d); airCanvas.height = Math.round(h * d);
    G.k = Math.min(1.5, devicePixelRatio || 1, Math.sqrt(1e6 / (w * h))) * quality * (dim ? .4 : 1);  // 其他頁只當背景，解析度低一點，自然變柔
    glCanvas.width = Math.round(w * G.k); glCanvas.height = Math.round(h * G.k);
    if (gl) {
      const n = Math.ceil(w / STEP) + 4, buf = new Float32Array(n * 4), f = 390 / Math.max(col, 330);
      HILLS.forEach(([pos, amp, freq, seed], i) => { for (let j = 0; j < n; j++) buf[j * 4 + i] = ground - span * pos - (peaks((j * STEP - left) * freq * f + seed + 40) * 1.9 - .62) * span * amp; });
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texH); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, n, 1, 0, gl.RGBA, gl.FLOAT, buf);
    }
    ridge = null; trail();
  }

  // ---------- 稜線：由最近 10 分鐘的溫度決定 ----------
  function trail() {
    if (!G) return;
    const n = Math.ceil(w / STEP) + 4, x0 = G.left, t = data.trail, end = Date.now(), v = new Array(n);
    const first = t.length ? t[0].v : .25;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const x = i * STEP, at = end - (1 - (x - x0) / (G.nowX - x0)) * 600000;
      while (k < t.length - 1 && t[k + 1].t <= at) k++;
      v[i] = !t.length ? first : x >= G.nowX ? t[t.length - 1].v : at >= t[0].t ? t[k].v : first;  // 還沒有紀錄的時段維持平緩
    }
    want = v.map((_, i) => {
      let s = 0, c = 0;
      for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) { s += v[j]; c++; }
      const x = i * STEP, past = x - G.nowX, y = G.ground - 6 - s / c * G.rise - (fbm(Math.min(x, G.nowX) * .017 + 5) - .5) * 12;
      return past > 0 ? Math.min(G.ground + 6, y + past ** 1.25 * .20) : y;
    });
    if (!ridge || ridge.length !== n) ridge = want.slice();
    dirty = true;
  }
  const ridgeAt = x => { const f = clamp(x / STEP, 0, ridge.length - 1.001), k = Math.floor(f); return mix(ridge[k], ridge[k + 1], f - k); };

  function ease(dt) {
    const k = s => 1 - Math.exp(-dt * s);
    now.heat = mix(now.heat, data.on ? clamp(data.heat, 0, 1) : -.12, k(.9));
    now.up = mix(now.up, data.on ? data.upper / 100 : 0, k(2.4));
    now.low = mix(now.low, data.on ? data.lower / 100 : 0, k(2.4));
    now.mist = mix(now.mist, data.on ? clamp(.22 + (data.hum - 30) / 90, .2, .85) : .8, k(.8));
    now.rain = mix(now.rain, data.rain ? 1 : 0, k(1.4));
    now.birds = mix(now.birds, data.bpm ? 1 : 0, k(1.2));
    now.sel = now.sel.map((s, i) => mix(s, zone === ['upper', 'lower'][i] ? 1 : 0, k(8)));
    now.gust *= Math.exp(-dt * .8);
    now.cloud += dt * (.006 + (now.up + now.gust) * .16);
    if (ridge && want) {
      let moved = 0;
      for (let i = 0; i < ridge.length; i++) { const s = (want[i] - ridge[i]) * k(1.8); ridge[i] += s; moved = Math.max(moved, Math.abs(s)); }
      if (moved > .01) dirty = true;
    }
    if (data.bpm) beat = (beat + dt * data.bpm / 60) % 1;
  }

  // ---------- 畫一格 ----------
  function draw() {
    const pal = palette(now.heat), heat = now.heat, scroll = G.dim ? 0 : scrollY, sy = mix(G.sunLo, G.sunHi, clamp(heat, -.12, 1)) + Math.min(scroll * .12, 40);
    root.style.setProperty('--sun-x', G.sunX.toFixed(0) + 'px'); root.style.setProperty('--sun-y', sy.toFixed(0) + 'px');
    box.style.setProperty('--dim', G.dim ? .66 : clamp(scroll / 240, 0, 1) * .68);
    if (gl) {
      gl.viewport(0, 0, glCanvas.width, glCanvas.height);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texR);
      if (dirty) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, ridge.length, 1, 0, gl.RED, gl.FLOAT, new Float32Array(ridge)); dirty = false; }
      ['uTop', 'uMid', 'uHor', 'uDark', 'uSunC'].forEach((n, i) => gl.uniform3f(U[n], ...pal[i]));
      gl.uniform4f(U.uGeo, G.ground, G.span, G.top, G.sunR);
      gl.uniform4f(U.uAir, now.cloud, now.up + now.gust, now.mist, now.rain);
      gl.uniform4f(U.uSun, G.sunX, sy, (heat < 0 ? .45 : .75 + .25 * Math.min(1, heat * 3)) * (1 - now.rain * .6), 0);
      gl.uniform1f(U.uT, clock % 1000); gl.uniform1f(U.uK, G.k); gl.uniform1f(U.uPx, glCanvas.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
    if (G.dim) return;
    const up = now.up + now.gust, low = now.low + now.gust, t = clock, ink = css(mix3(pal[3], [0, 0, 0], .45));
    if (!gl) { g.fillStyle = ink; g.beginPath(); g.moveTo(0, h); ridge.forEach((y, i) => g.lineTo(i * STEP, y)); g.lineTo(w, h); g.fill(); }

    // 鳥：心跳的瞬間拍翅，之後滑翔
    if (now.birds > .02) {
      g.strokeStyle = css(mix3(pal[3], [0, 0, 0], .3), .9 * now.birds); g.lineCap = g.lineJoin = 'round'; g.lineWidth = 1.6;
      const bx = G.sunX + 62, by = mix(G.sunHi, G.sunLo, .34);
      for (const [ox, oy, s, off] of [[0, 8, .92, 0], [34, -6, .7, .07], [-26, -14, .56, .14]]) {
        const p = (beat + 1 - off) % 1, f = p < .3 ? Math.sin(p / .3 * Math.PI) : -.3 * Math.sin((p - .3) / .7 * Math.PI);
        const x = bx + ox + Math.sin(t * .31 + off * 22) * 15 + (1 - now.birds) * 170, y = by + oy + Math.cos(t * .44 + off * 22) * 6 - f * 3, W = 14 * s;
        g.beginPath(); g.moveTo(x - W, y + (f * 9 - 4) * s); g.quadraticCurveTo(x - W * .5, y - (6.5 - f * 4) * s, x, y); g.quadraticCurveTo(x + W * .5, y - (6.5 - f * 4) * s, x + W, y + (f * 9 - 4) * s); g.stroke();
      }
    }
    // 草：下方風速越高，壓得越低。靠近太陽的草尖帶一點光
    const blade = g.createLinearGradient(G.sunX - 170, 0, G.sunX + 170, 0), edge = css(mix3(pal[3], [0, 0, 0], .2));
    blade.addColorStop(0, edge); blade.addColorStop(.5, css(mix3(pal[3], pal[4], .20))); blade.addColorStop(1, edge);
    g.strokeStyle = blade; g.lineWidth = .9; g.lineCap = 'round'; g.beginPath();
    for (let x = 1; x < w; x += 2.6) {
      const y = ridgeAt(x), k = hash(x), wave = Math.sin(t * (1.4 + low * 5.5) - x * .032 + k * .8), b = (low * 8 + wave * (.8 + low * 3.2)) * (.6 + k * .7), tall = 3 + k * k * 9;
      g.moveTo(x, y + 2); g.quadraticCurveTo(x + b * .2, y - tall * .7, x + b, y - tall * (1 - Math.min(.5, low * .32)));
    }
    g.stroke();
    person(t, low, up, pal);
    // 風大時才有葉子飄過
    const some = clamp((now.up + now.low) * .8 + now.gust * 1.3 - .35, 0, 1);
    if (some > .02) {
      g.fillStyle = css(mix3(pal[3], [0, 0, 0], .2), .75 * some);
      for (const l of leaves) {
        const x = l.x * (w + 60) - 30, y = G.ground - G.span * (.05 + l.y * .5) + Math.sin(t * 1.7 + l.r) * 11;
        g.save(); g.translate(x, y); g.rotate(l.r + t * (1.5 + l.z * 2)); g.scale(1, .35 + .3 * Math.sin(t * 5 + l.r)); g.beginPath(); g.ellipse(0, 0, 3 * l.z, 1.6 * l.z, 0, 0, 7); g.fill(); g.restore();
      }
    }
    if (now.rain > .02) {
      const slant = 3 + up * 8;
      g.strokeStyle = `rgba(225,236,245,${.30 * now.rain})`; g.lineWidth = .9; g.beginPath();
      for (let i = 0; i < w / 5; i++) {
        const p = (hash(i) + t * (1.05 + hash(i + 300) * .5)) % 1, x = hash(i + 100) * (w + 80) - 60 + p * slant * 6, y = p * (G.ground + 10);
        g.moveTo(x, y); g.lineTo(x + slant * .8, y + 14);
      }
      g.stroke();
    }
  }

  // 站在「現在」的人：背心依上、下兩區的風速各自鼓起，正在調的那一區會亮起來
  function person(t, low, up, pal) {
    const x = G.nowX, y = ridgeAt(x) + 1.5, puff = v => v * 2.6 + Math.sin(t * 11) * v * .45, a = puff(Math.min(1.2, up)), b = puff(Math.min(1.2, low));
    const ink = css(mix3(pal[3], [0, 0, 0], .55)), glow = mix3(pal[3], mix3(pal[2], [1, 1, 1], .5), .80);
    g.save(); g.translate(x, y); g.scale(.74, .86); g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = ink; g.lineWidth = 2.8;
    g.beginPath(); g.moveTo(-2.3, -15); g.lineTo(-2.9, 0); g.moveTo(2.3, -15); g.lineTo(3.2, 0); g.stroke();
    g.lineWidth = 2.1; g.beginPath(); g.moveTo(-4.6, -33.4); g.quadraticCurveTo(-7.4 - a * .9, -27, -6.6 - b * .8, -16.5); g.moveTo(4.6, -33.4); g.quadraticCurveTo(7.4 + a * .9, -27, 6.6 + b * .8, -16.5); g.stroke();
    const cloth = k => { const q = g.createLinearGradient(-9, 0, 9, 0), c = mix3(glow, [1, 1, 1], k * .8); q.addColorStop(0, css(c)); q.addColorStop(1, css(c.map(v => v * mix(.42, .9, k)))); return q; };
    g.fillStyle = cloth(now.sel[0]); g.beginPath(); g.moveTo(-2.4, -36); g.lineTo(-5, -35); g.quadraticCurveTo(-6.6 - a, -30, -6 - a * .35, -24.6); g.lineTo(6 + a * .35, -24.6); g.quadraticCurveTo(6.6 + a, -30, 5, -35); g.lineTo(2.4, -36); g.quadraticCurveTo(0, -34.4, -2.4, -36); g.fill();
    g.fillStyle = cloth(now.sel[1]); g.beginPath(); g.moveTo(-6 - a * .35, -24.6); g.quadraticCurveTo(-7.2 - b, -19, -5.8, -13); g.quadraticCurveTo(0, -11.9, 5.8, -13); g.quadraticCurveTo(7.2 + b, -19, 6 + a * .35, -24.6); g.fill();
    g.fillStyle = ink; g.fillRect(-6.2 - a * .35, -25, 12.4 + a * .7, .9);
    g.beginPath(); g.ellipse(.3, -40.2, 3.5, 3.9, 0, 0, 7); g.fill(); g.fillRect(-1.3, -38, 2.6, 3.4);
    g.restore();
  }

  // ---------- 風速滑桿：填滿的部分有風在流動，手指按住的地方會起波 ----------
  const lines = (opt.winds || []).map(el => ({ el, zone: el.dataset.wind, svg: el.querySelector('.stream'), paths: [...el.querySelectorAll('.stream path')], v: 0, amp: 0, phase: 0 }));
  function drawLines(dt) {
    for (const l of lines) {
      const W = l.svg.clientWidth; if (!W) continue;
      const held = zone === l.zone, goal = data.on ? data[l.zone] / 100 : 0;
      l.v = mix(l.v, goal, 1 - Math.exp(-dt * (held ? 24 : 6)));
      l.amp = mix(l.amp, press && press.zone === l.zone ? 1 : 0, 1 - Math.exp(-dt * 7));
      l.phase += dt * (1.2 + l.v * 8);
      l.el.style.setProperty('--v', l.v.toFixed(4));
      const end = l.v * W, H = l.svg.clientHeight / 2, px = press ? press.x : end;
      l.paths.forEach((path, n) => {
        const s = n - 1, f = .040 - Math.abs(s) * .006;
        let p = '';
        for (let x = 0; x <= end; x += 4) {
          const bump = l.amp * 12 * Math.exp(-(((x - px) / 46) ** 2));
          p += `${x ? 'L' : 'M'}${x} ${(H + s * (9 - bump * .5) + Math.sin(x * f - l.phase + n * 1.1) * (1.5 + l.v * 6 + bump)).toFixed(1)}`;
        }
        path.setAttribute('d', p);
      });
    }
  }

  function step(ms) {
    raf = 0;
    if (document.hidden) return;
    const gap = ms - last;
    if (gap < 24) { raf = requestAnimationFrame(step); return; }  // 約 30 格，省電
    const dt = Math.min(.08, gap / 1000);
    last = ms; clock += dt;
    // 手機跑不動時降低山景解析度
    slow.push(gap);
    if (slow.length >= 45) { const mid = slow.sort((a, b) => a - b)[22]; slow = []; if (mid > 46 && mid < 95 && quality > .5) { quality *= .75; measure(); } }
    for (const l of leaves) { l.x += dt * (18 + (now.up + now.low + now.gust * 2) * 120) * l.z / (w + 60); if (l.x > 1) l.x -= 1; }
    ease(dt); drawLines(dt);
    if (G) draw();
    raf = requestAnimationFrame(step);
  }
  function wake() {
    if (still.matches) { ease(99); drawLines(99); if (G) draw(); return; }  // 減少動態：直接跳到結果
    if (!raf && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(step); }
  }
  document.addEventListener('visibilitychange', () => { slow = []; wake(); });
  still.addEventListener('change', wake);
  addEventListener('scroll', () => { if (still.matches && G) draw(); }, { passive: true });
  const refit = () => { measure(); if (G) draw(); wake(); };
  addEventListener('resize', refit);
  if (opt.watch) new ResizeObserver(refit).observe(opt.watch);

  return {
    set(v) { Object.assign(data, v); measure(); trail(); wake(); },
    refit,
    skyTop: () => (dimmed() ? '#10161d' : css(palette(data.on ? clamp(data.heat, 0, 1) : -.12)[0])),
    press(z, clientX) { const l = lines.find(o => o.zone === z); press = { zone: z, x: clientX - l.svg.getBoundingClientRect().left }; wake(); },
    lift() { press = null; wake(); },
    select(z) { zone = z; wake(); },
    gust() { now.gust = 1; wake(); },  // 吹過一陣風：換模式、背心收到指令時
  };
};
