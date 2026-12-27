// 會充氣的立體背心：WebGL 畫布料與風扇，2D 畫布畫氣流。座標單位是 340×392，和頁面上的標籤一致。
// 充氣形狀不是畫出來的，是解「被壓線固定的薄膜受氣壓」得到的高度，所以風越大鼓得越自然。
window.VestStage = (stage, glCanvas, airCanvas) => {
  const W = 340, H = 392, CELL = 2;
  const FANS = { upper: [[88, 194], [252, 194]], lower: [[88, 312], [252, 312]] };
  const OUTLINE = 'M122 27C140 41 200 41 218 27L262 45C258 86 268 114 300 134L303 349Q303 361 290 363C222 371 118 371 50 363Q37 361 37 349L40 134C72 114 82 86 78 45Z';
  const TAPES = 'M20 130Q170 141 320 130V139Q170 150 20 139ZM20 249Q170 261 320 249V258Q170 270 20 258ZM99 20H108V134H99ZM232 20H241V134H232Z';
  const SEAMS = 'M126 33C142 47 198 47 214 33M42 351C120 361 220 361 298 351M84 50C80 90 72 114 46 132M256 50C260 90 268 114 294 132';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const zones = ['upper', 'lower'];
  const s = {
    on: false, shown: true, sweep: 9, glint: 0,
    upper: { target: 0, p: 0, v: 0, spin: 0, ang: 0, sel: 0, want: 0 },
    lower: { target: 0, p: 0, v: 0, spin: 0, ang: 0, sel: 0, want: 0 },
  };

  // ---------- 形狀資料 ----------
  function mask() {
    const k = 2, c = document.createElement('canvas');
    c.width = W * k; c.height = H * k;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.scale(k, k);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f00'; g.fill(new Path2D(OUTLINE));
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = '#0f0'; g.fill(new Path2D(TAPES));
    g.strokeStyle = '#00f'; g.lineWidth = .8; g.setLineDash([2.6, 1.7]); g.stroke(new Path2D(SEAMS));
    return c;
  }
  // 薄膜方程式 ∇²h = −壓力，邊界高度 0；結果取平方根讓邊緣更圓
  function inflate(inside, nx, ny) {
    const h = new Float32Array(nx * ny), w = 1.93;
    for (let it = 0; it < 130; it++) {
      for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
        const i = y * nx + x;
        if (inside[i]) h[i] += w * ((h[i - 1] + h[i + 1] + h[i - nx] + h[i + nx] + 1) / 4 - h[i]);
      }
    }
    let top = 0;
    for (const v of h) top = Math.max(top, v);
    return h.map(v => Math.sqrt(Math.max(0, v) / top));
  }
  function heights(img) {
    const nx = W / CELL, ny = H / CELL, px = img.getContext('2d').getImageData(0, 0, W * 2, H * 2).data;
    const vest = new Uint8Array(nx * ny), up = new Uint8Array(nx * ny), low = new Uint8Array(nx * ny);
    let soft = new Float32Array(nx * ny);
    // 壓線斜斜穿過格子會有階梯，抹平一點
    const smooth = a => { for (let n = 0; n < 2; n++) { const b = a.slice(); for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; b[i] = (a[i] * 2 + a[i - 1] + a[i + 1] + a[i - nx] + a[i + nx]) / 6; } a = b; } return a; };
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const i = y * nx + x, j = (y * CELL * 2 * W * 2 + x * CELL * 2) * 4;
      if (px[j] < 128) continue;
      vest[i] = 1; soft[i] = 1;
      if (px[j + 1] < 128) (y * CELL < 252 ? up : low)[i] = 1;
    }
    for (let pass = 0; pass < 14; pass++) {  // 模糊的輪廓給落影用
      const b = new Float32Array(nx * ny);
      for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = y * nx + x; b[i] = (soft[i] * 2 + soft[i - 1] + soft[i + 1] + soft[i - nx] + soft[i + nx]) / 6; }
      soft = b;
    }
    const a = smooth(inflate(vest, nx, ny)), u = smooth(inflate(up, nx, ny)), l = smooth(inflate(low, nx, ny)), out = new Float32Array(nx * ny * 4);
    for (let i = 0; i < nx * ny; i++) { out[i * 4] = a[i]; out[i * 4 + 1] = u[i]; out[i * 4 + 2] = l[i]; out[i * 4 + 3] = soft[i]; }
    return { nx, ny, out };
  }

  const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uH, uM; uniform vec2 uOff; uniform float uK, uT, uSweep, uGlint, uLive;
uniform vec3 uRim, uTouch, uWave;  // uTouch = 手指位置與力道；uWave = 波紋中心與已過秒數
uniform vec2 uP, uAng, uBlur, uSel;  // x = 上方、y = 下方
out vec4 o;
const vec2 S = vec2(340., 392.);
float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float zoneMix(float y) { return smoothstep(238., 268., y); }
// 布料高度：整件的弧度＋各區鼓起＋皺褶。沒風時是直向垂墜，有風時變成車縫邊的小皺褶
float height(vec2 p) {
  vec4 t = texture(uH, p / S);
  float z = zoneMix(p.y), P = mix(uP.x, uP.y, z), pillow = mix(t.g, t.b, z);
  float edge = 1. - smoothstep(.0, .62, pillow);
  float n = noise(p * vec2(.05, .02) + 7.);
  float drape = noise(vec2(p.x * .05 + n * 1.6, p.y * .009 + n)) * 22. * (1. - .95 * P);
  float pucker = sin(p.x * .62 + n * 8.) * edge * pillow * 5.5 * (.25 + .75 * P);
  float crease = (noise(p * .028 + vec2(0., -uT * .35 * P)) - .5) * 7. * (1. - .5 * P);
  float flutter = sin(p.y * .16 - uT * 9. + p.x * .05) * P * P * .3;
  float d1 = distance(p, uTouch.xy), dent = uTouch.z * 44. * exp(-d1 * d1 / 1100.);
  float d2 = distance(p, uWave.xy) - uWave.z * 210., ripple = sin(d2 * .23) * exp(-d2 * d2 / 420.) * 10. * exp(-uWave.z * 2.6);
  return ripple - dent + t.r * (13. + 16. * P) + pillow * (3. + 37. * P) + drape + pucker + crease + flutter;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, 0.) / uK; p.y = S.y - gl_FragCoord.y / uK; p.x -= uOff.x;
  float z0 = zoneMix(p.y), P0 = mix(uP.x, uP.y, z0);
  vec2 q0 = p;
  p.x += sin(uT * .8 + p.y * .012) * 1.1 * (1. - P0) * p.y / S.y;           // 沒風時輕輕晃
  float bu = smoothstep(143., 175., p.y) * smoothstep(248., 214., p.y), bl2 = smoothstep(262., 294., p.y) * smoothstep(372., 330., p.y);
  p.x = 170. + (p.x - 170.) / (1. + .066 * (uP.x * bu + uP.y * bl2) - .02 * (1. - P0));
  vec4 M = texture(uM, p / S);
  float a = clamp((M.r - .5) / max(fwidth(M.r), .02) + .5, 0., 1.);
  float sh = texture(uH, clamp((q0 - vec2(0., 13.)) / S, 0., 1.)).a;
  float shadow = sh * sh * .42;
  if (a < .003) { o = vec4(vec3(.05, .09, .13) * shadow, shadow); return; }

  float e = 1.6, h = height(p);
  vec3 n = normalize(vec3(h - height(p + vec2(e, 0)), h - height(p + vec2(0, e)), e));
  vec3 L = normalize(vec3(-.5, -.72, .62)), V = vec3(0, 0, 1), R = normalize(L + V);
  vec4 T = texture(uH, p / S);
  float pillow = mix(T.g, T.b, z0), ao = mix(.62, 1., smoothstep(0., .5, pillow + M.g)) * mix(.55, 1., smoothstep(0., .34, T.r));
  float dif = dot(n, L) * .5 + .5; dif *= dif;
  float grain = (hash(floor(gl_FragCoord.xy)) - .5) * .022;
  // 布料：深灰藍，向光面偏冷、背光面偏深
  vec3 cloth = mix(vec3(.008, .009, .011), vec3(.215, .225, .235), pow(dif, 1.35)) * ao;
  vec2 rip = abs(fract(p / 5.5) - .5) * 5.5, rw = fwidth(p) * 1.2; cloth += (smoothstep(rw.x + .18, .18, 2.75 - rip.x) + smoothstep(rw.y + .18, .18, 2.75 - rip.y)) * .0045 * dif;
  float box = smoothstep(.30, .0, abs(dot(n, normalize(vec3(-.42, -.30, .86))) - 1.));
  cloth += pow(box, 5.) * vec3(.075, .08, .085) * ao + grain * .6;
  cloth += mix(uSel.x * (1. - z0), uSel.y, z0) * vec3(.035);
  float td = distance(p, uTouch.xy); cloth += uTouch.z * vec3(.17, .175, .18) * exp(-td * td / 2600.);
  cloth += uTouch.z * vec3(.12, .125, .13) * exp(-(td - 30.) * (td - 30.) / 70.);
  float wr = distance(p, uWave.xy) - uWave.z * 210.; cloth += vec3(.30, .31, .32) * exp(-wr * wr / 60.) * exp(-uWave.z * 2.4);
  float rim = pow(1. - smoothstep(.0, .62, T.r), 1.7);
  cloth += uRim * rim * (.35 + .9 * smoothstep(-.2, .8, abs(n.x)) + .5 * max(-n.y, 0.)) * .36;
  // 反光條：細小菱格，光斑慢慢掃過
  float tape = smoothstep(.4, .6, M.g) * a;
  vec2 d = vec2(p.x + p.y, p.x - p.y) * .55; float cells = .93 + .07 * step(.5, fract(d.x)) * step(.5, fract(d.y));
  float glint = exp(-pow((p.x + p.y * .35 - uGlint) / 38., 2.));
  vec3 refl = vec3(.115, .12, .125) * (.5 + .9 * dif) * cells + glint * cells * vec3(.78, .80, .82) + uRim * rim * .25;
  vec3 c = mix(cloth, refl, tape);
  c = mix(c, vec3(.42, .43, .44), M.b * .55 * (1. - tape));

  // 風扇（左右鏡射）
  vec2 f = vec2(abs(p.x - 170.) - 82., p.y - (p.y < 253. ? 194. : 312.));
  float r = length(f), px = 1. / uK, up = p.y < 253. ? 1. : 0.;
  c *= mix(.42, 1., smoothstep(39., 52., r + (f.x + f.y) * -.06));
  if (r < 40.5) {
    vec2 dir = f / max(r, .001); if (p.x < 170.) dir.x = -dir.x;
    float ang = mix(uAng.y, uAng.x, up), bl = mix(uBlur.y, uBlur.x, up);
    float s = fract((atan(f.y, f.x) + ang + r * .042) * 7. / 6.28318);
    float w = max(.05, bl), blade = smoothstep(0., w, s) * (1. - smoothstep(.66 - w * .3, .66 + w * .7, s));
    blade = mix(blade, .62, smoothstep(.3, .62, bl));
    vec3 inside = mix(vec3(.006, .007, .008), mix(vec3(.045, .048, .052), vec3(.33, .345, .36), mix(s, .38, smoothstep(.2, .6, bl))) * (.55 + .5 * dot(dir, L.xy) * -.6 + r * .009), blade);
    inside *= 1. - .34 * smoothstep(.3, .6, bl) * (1. - pow(abs(cos(atan(f.y, f.x) - .85)), 5.) * 2.6);
    inside *= smoothstep(34.5, 28., r) * .75 + .25;
    // 防護網：細鋼線
    float g = 9.; for (int i = 0; i < 4; i++) g = min(g, abs(r - (13.5 + float(i) * 5.8)));
    float a3 = atan(f.y, f.x); float sp = abs(fract(a3 / 6.28318 * 6.) - .5) * 6.28318 / 6. * r;
    float wire = max(1. - smoothstep(.35, .35 + px * 1.6, g - .25), (1. - smoothstep(.4, .4 + px * 1.6, sp - .25)) * step(8., r));
    inside = mix(inside, vec3(.20, .21, .22) * (.55 + 1.5 * max(dot(dir, L.xy), 0.)), wire * .9);
    // 中心蓋與外框（圓環受光）
    vec3 hub = mix(vec3(.02, .022, .024), vec3(.46, .475, .49), smoothstep(-.5, 1.2, dot(dir, L.xy) * (r / 9.) + .1));
    inside = mix(hub, inside, smoothstep(9., 9. + px * 1.5, r));
    float k = clamp((r - 36.6) / 3.8, -1., 1.); vec3 rn = normalize(vec3(dir * k, sqrt(max(0., 1. - k * k)) + .15));
    vec3 ring = vec3(.018, .02, .022) + max(dot(rn, L), 0.) * vec3(.085, .09, .095) + pow(max(dot(rn, R), 0.), 60.) * .75;
    ring += (smoothstep(.55, .0, abs(r - 34.2)) * (.10 + .55 * max(dot(-dir, L.xy), 0.)) + smoothstep(.5, .0, abs(r - 39.6)) * (.05 + .5 * max(dot(dir, L.xy), 0.)));
    inside = mix(inside, ring, smoothstep(33., 33. + px * 1.5, r));
    c = mix(inside, c, smoothstep(40.2 - px * 1.5, 40.2, r));
  }
  c += exp(-pow((p.y - uSweep * 400.) / 20., 2.)) * vec3(.30, .31, .32) * (.4 + tape * 2.);
  c = mix(vec3(dot(c, vec3(.3, .55, .15))) * .9 + .03, c, uLive);           // 沒連線：褪色
  c = pow(max(c, 0.), vec3(.9));
  o = vec4(c * a + vec3(.05, .09, .13) * shadow * (1. - a), a + shadow * (1. - a));
}`;

  // ---------- WebGL ----------
  const gl = glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
  let U = null, liveness = 0;
  const press = { x: 170, y: 200, f: 0, want: 0 }, wave = { x: 170, y: 200, t: 9 };
  const rim = [.55, .58, .6], rimTo = [.55, .58, .6];  // 輪廓光顏色，慢慢變到目標
  function setup() {
    const img = mask(), data = heights(img), prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'], [gl.FRAGMENT_SHADER, FRAG]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    U = Object.fromEntries(['uH', 'uM', 'uOff', 'uK', 'uT', 'uSweep', 'uGlint', 'uLive', 'uRim', 'uTouch', 'uWave', 'uP', 'uAng', 'uBlur', 'uSel'].map(n => [n, gl.getUniformLocation(prog, n)]));
    const tex = (unit, put) => {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); put();
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    };
    tex(0, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, data.nx, data.ny, 0, gl.RGBA, gl.FLOAT, data.out));
    tex(1, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img));
    gl.uniform1i(U.uH, 0); gl.uniform1i(U.uM, 1);
  }
  function drawCloth(t) {
    if (!U) return;
    gl.viewport(0, 0, glCanvas.width, glCanvas.height);
    gl.uniform2f(U.uOff, off, 0); gl.uniform1f(U.uK, k * quality); gl.uniform1f(U.uT, t % 1000);
    gl.uniform1f(U.uSweep, s.sweep); gl.uniform1f(U.uGlint, s.glint); gl.uniform1f(U.uLive, liveness); gl.uniform3f(U.uRim, ...rim);
    gl.uniform3f(U.uTouch, press.x, press.y, press.f); gl.uniform3f(U.uWave, wave.x, wave.y, wave.t);
    const two = (u, fn) => gl.uniform2f(u, fn(s.upper), fn(s.lower));
    two(U.uP, z => z.p); two(U.uAng, z => z.ang % (Math.PI * 2)); two(U.uSel, z => z.sel);
    two(U.uBlur, z => Math.min(.66, z.spin * .03));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ---------- 氣流：吸進風扇，從領口與袖口出去 ----------
  const air = airCanvas.getContext('2d'), specks = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  function spawn(zone) {
    if (Math.random() < .56) {
      const f = FANS[zone][Math.random() < .5 ? 0 : 1], a = rnd(0, Math.PI * 2), r = rnd(58, 92);
      specks.push({ in: f, a, r, life: 0, max: 9, dir: f[0] < 170 ? 1 : -1, trail: [] });
    } else {
      const side = Math.random();
      const o = side < .5 ? [rnd(134, 206), 26, 0, -1] : side < .75 ? [rnd(60, 76), rnd(72, 122), -1, -.35] : [rnd(264, 280), rnd(72, 122), 1, -.35];
      specks.push({ x: o[0], y: o[1], vx: o[2] * rnd(40, 95) + rnd(-12, 12), vy: o[3] * rnd(60, 130), seed: rnd(0, 99), life: 0, max: rnd(.8, 1.7), trail: [] });
    }
  }
  function drawAir(dt, t) {
    air.setTransform(k * dpr, 0, 0, k * dpr, off * k * dpr, 0);
    air.clearRect(-off - 5, -5, W + off * 2 + 10, H + 10);
    if (still.matches) return;
    for (const z of zones) if (s.on) {
      s[z].debt = (s[z].debt || 0) + dt * s[z].p * 26;
      while (s[z].debt > 1) { s[z].debt -= 1; if (specks.length < 130) spawn(z); }
    }
    air.lineCap = 'round';
    for (let i = specks.length - 1; i >= 0; i--) {
      const p = specks[i];
      p.life += dt;
      let x, y, alpha, onVest = false;
      if (p.in) {
        p.r -= dt * (46 + (95 - p.r) * 1.5); p.a += dt * p.dir * (1 + (95 - p.r) * .035);
        x = p.in[0] + Math.cos(p.a) * p.r; y = p.in[1] + Math.sin(p.a) * p.r;
        alpha = Math.min(1, p.life * 3) * Math.min(1, (p.r - 36) / 9);
        if (p.r < 37) { specks.splice(i, 1); continue; }
        onVest = x > 40 && x < 300 && y > 134;
      } else {
        const w = Math.sin(p.y * .03 + t * 1.7 + p.seed) * 60;
        p.vx += w * dt; p.vy -= 22 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; x = p.x; y = p.y;
        alpha = Math.sin(Math.min(1, p.life / p.max) * Math.PI) * .9;
        if (p.life > p.max) { specks.splice(i, 1); continue; }
      }
      p.trail.push(x, y); if (p.trail.length > 44) p.trail.splice(0, 2);
      const n = p.trail.length / 2;
      for (let j = 1; j < n; j++) {
        air.strokeStyle = onVest ? `rgba(255,255,255,${alpha * j / n * .4})` : `rgba(30,34,38,${alpha * j / n * .34})`;
        air.lineWidth = .4 + .7 * j / n;
        air.beginPath(); air.moveTo(p.trail[j * 2 - 2], p.trail[j * 2 - 1]); air.lineTo(p.trail[j * 2], p.trail[j * 2 + 1]); air.stroke();
      }
    }
  }

  // ---------- 動作 ----------
  let k = 1, off = 0, dpr = 1, quality = 1, raf = 0, last = 0, busyUntil = 0, slow = 0, broken = !gl;
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    k = h / H; off = (w / k - W) / 2;
    dpr = Math.min(2, devicePixelRatio || 1);
    quality = Math.min(1.7, dpr) * (slow > 1 ? .55 : slow ? .75 : 1);
    glCanvas.width = Math.round(w * quality); glCanvas.height = Math.round(h * quality);
    airCanvas.width = Math.round(w * dpr); airCanvas.height = Math.round(h * dpr);
    wake();
  }
  function step(dt) {
    let moving = false;
    liveness += ((s.on ? 1 : 0) - liveness) * Math.min(1, dt * 3.5);
    for (const name of zones) {
      const z = s[name], want = s.on ? z.target / 100 : 0;
      // 充氣用彈簧：會稍微過頭再穩定；改目標時接著目前的速度走
      z.v += ((want - z.p) * 16 - z.v * 7.2) * dt; z.p = Math.max(0, z.p + z.v * dt);
      z.spin += (want * 21 - z.spin) * Math.min(1, dt * (want * 21 > z.spin ? 2.4 : 1.1));
      if (z.spin < .02 && !want) z.spin = 0;
      z.ang += z.spin * dt;
      z.sel += (z.want - z.sel) * Math.min(1, dt * 10);
      if (z.spin || Math.abs(want - z.p) > .002 || Math.abs(z.v) > .002 || Math.abs(z.want - z.sel) > .01) moving = true;
    }
    press.f += (press.want - press.f) * Math.min(1, dt * (press.want ? 16 : 7));
    if (press.want || press.f > .01) moving = true;
    if (wave.t < 2.2) { wave.t += dt; moving = true; }
    if (s.sweep < 1.2) { s.sweep += dt * 1.15; moving = true; }
    s.glint = (s.glint + dt * 70) % 1300;
    for (let i = 0; i < 3; i++) { const d = rimTo[i] - rim[i]; rim[i] += d * Math.min(1, dt * 1.1); if (Math.abs(d) > .01) moving = true; }
    return moving || specks.length > 0 || Math.abs((s.on ? 1 : 0) - liveness) > .01;
  }
  let costs = [];
  function frame(now) {
    raf = 0;
    if (!s.shown || document.hidden) return;
    const gap = now - last;
    // 沒在操作時降到 30fps，省手機的電
    if (now > busyUntil && gap < 30) { raf = requestAnimationFrame(frame); return; }
    const dt = Math.min(.05, gap / 1000);
    last = now;
    const moving = step(dt);
    const t = now / 1000;
    drawCloth(t); drawAir(dt, t);
    if (now < busyUntil && gap < 90) {  // 更慢的多半是瀏覽器自己降速，不是畫不完
      costs.push(gap);
      if (costs.length === 40) { const mid = costs.sort((a, b) => a - b)[20]; costs = []; if (mid > 40 && slow < 2) { slow++; resize(); } }
    }
    if (moving) raf = requestAnimationFrame(frame);
  }
  function wake(ms = 0) {
    if (ms) busyUntil = Math.max(busyUntil, performance.now() + ms);
    if (still.matches) {  // 減少動態：直接畫出結果
      for (const n of zones) { const z = s[n], w = s.on ? z.target / 100 : 0; Object.assign(z, { p: w, v: 0, spin: 0, sel: z.want }); }
      s.sweep = 9; liveness = s.on ? 1 : 0; rimTo.forEach((v, i) => { rim[i] = v; });
      drawCloth(0); drawAir(0, 0);
      return;
    }
    if (!raf && s.shown) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  if (gl) {
    try { setup(); } catch (e) { broken = true; console.warn('背心立體圖無法使用，改用平面圖', e); }
    glCanvas.addEventListener('webglcontextlost', e => { e.preventDefault(); U = null; });
    glCanvas.addEventListener('webglcontextrestored', () => { setup(); wake(); });
  }
  stage.toggleAttribute('data-flat', broken);
  new ResizeObserver(resize).observe(stage);
  new IntersectionObserver(es => { s.shown = es[es.length - 1].isIntersecting; if (s.shown) wake(); }).observe(stage);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  resize();

  return {
    state: s, OUTLINE,
    set(on, upper, lower) {
      if (on && !s.on) { s.sweep = -.1; wake(2500); }
      const changed = on !== s.on || upper !== s.upper.target || lower !== s.lower.target;
      s.on = on; s.upper.target = upper; s.lower.target = lower;
      if (changed) wake(1500);
    },
    // 手指位置用畫面座標傳進來，換成背心的座標
    press(cx, cy) { const b = stage.getBoundingClientRect(); press.x = (cx - b.left) / k - off; press.y = (cy - b.top) / k; press.want = 1; wake(1500); },
    lift(ripple = true) { if (press.want && ripple) { wave.x = press.x; wave.y = press.y; wave.t = 0; } press.want = 0; wake(1500); },
    light(r, g, b) { if (rimTo[0] !== r || rimTo[1] !== g || rimTo[2] !== b) { rimTo[0] = r; rimTo[1] = g; rimTo[2] = b; wake(); } },
    select(zone) { for (const n of zones) s[n].want = n === zone ? 1 : 0; wake(1500); },
    sweep() { s.sweep = -.1; wake(1500); },
  };
};
