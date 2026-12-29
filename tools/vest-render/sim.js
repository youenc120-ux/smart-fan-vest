// 背心照片第一步：布料充氣模擬（XPBD）。node sim.js [細度]   輸出 out/mesh0–12.bin（13 種風量的三角網格）
const fs = require('fs');
const S01 = v => v < 0 ? 0 : v > 1 ? 1 : v, mix = (a, b, k) => a + (b - a) * k, smooth = (a, b, v) => { const t = S01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const SHOULDER = 0, ARM = 1, SIDE = 2, HEM = 3, NECK = 4, BELT = 252;
function bez(o, p, k) { let px = p[0], py = p[1]; for (let i = 1; i <= 24; i++) { const t = i / 24, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t, x = a * p[0] + b * p[2] + c * p[4] + d * p[6], y = a * p[1] + b * p[3] + c * p[5] + d * p[7]; o.push([px, py, x, y, k]); px = x; py = y; } }
function outline(front) {
  const o = [];
  if (front) { bez(o, [122, 27, 126, 74, 150, 88, 170, 88], NECK); bez(o, [170, 88, 190, 88, 214, 74, 218, 27], NECK); } else bez(o, [122, 27, 140, 42, 200, 42, 218, 27], NECK);
  o.push([218, 27, 264, 45, SHOULDER]); bez(o, [264, 45, 258, 90, 270, 122, 300, 138], ARM);
  o.push([300, 138, 303, 352, SIDE], [303, 352, 37, 352, HEM], [37, 352, 40, 138, SIDE]);
  bez(o, [40, 138, 70, 122, 82, 90, 76, 45], ARM); o.push([76, 45, 122, 27, SHOULDER]); return o;
}
const inside = (o, x, y) => { let c = false; for (const s of o) if ((s[1] > y) !== (s[3] > y) && x < (s[2] - s[0]) * (y - s[1]) / (s[3] - s[1]) + s[0]) c = !c; return c; };
function nearest(o, x, y) { let b = 1e9, r; for (const s of o) { const dx = s[2] - s[0], dy = s[3] - s[1], t = S01(((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy)), X = s[0] + dx * t, Y = s[1] + dy * t, d = Math.hypot(x - X, y - Y); if (d < b) { b = d; r = [X, Y, s[4]]; } } return r; }
const DISC = [[108, 196], [232, 196], [108, 304], [232, 304]], DR = 25;
const slope = x => 27 + Math.max(0, Math.abs(x - 170) - 48) * .4;
function place(x, y, side) { const hw = Math.max(20, y < 138 ? mix(94, 130, smooth(45, 138, y)) : 131), R = hw * .64, th = (x - 170) / hw * 1.5708, f = Math.sqrt(S01((y - slope(x)) / 80)); return [170 + R * Math.sin(th) * mix(1.35, 1, f), y, (side ? -1 : 1) * R * Math.max(0, Math.cos(th)) * f * .95]; }
const O = [outline(true), outline(false)];
function build(s, prev) {
  const nx = 2 * Math.floor(150 / s) + 3, ny = Math.floor(350 / s) + 3, ox = 170 - (nx - 1) / 2 * s, oy = 20, N = nx * ny, X = i => ox + i * s, Y = j => oy + j * s;
  const cell = [], id = [new Int32Array(N).fill(-1), new Int32Array(N).fill(-1)], p = [], rest = [], side = [], edge = [];
  for (let k = 0; k < 2; k++) { cell[k] = new Uint8Array(N); for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) cell[k][j * nx + i] = inside(O[k], X(i) + s / 2, Y(j) + s / 2) ? 1 : 0; }
  for (let k = 0; k < 2; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let n = 0; for (let dj = -1; dj <= 0; dj++) for (let di = -1; di <= 0; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && cell[k][b * nx + a]) n++; }
    if (!n) continue;
    let x = X(i), y = Y(j), e = -1; if (n < 4) [x, y, e] = nearest(O[k], x, y);
    const g = j * nx + i;
    if (k && (e === SIDE || e === SHOULDER) && id[0][g] >= 0 && edge[id[0][g]] === e) { id[1][g] = id[0][g]; continue; }
    id[k][g] = side.length; rest.push(x, y); side.push(k); edge.push(e);
    let P = place(x, y, k); if (e === SIDE || e === SHOULDER) P[2] = 0;
    if (prev) {
      const fx = (x - (170 - (prev.nx - 1) / 2 * prev.s)) / prev.s, fy = (y - oy) / prev.s, a = Math.floor(fx), b = Math.floor(fy); let q = [0, 0, 0], w = 0;
      for (let g = 0; g < 4; g++) { const A = a + (g & 1), B = b + (g >> 1); if (A < 0 || B < 0 || A >= prev.nx || B >= prev.ny) continue; const m = prev.id[k][B * prev.nx + A]; if (m < 0) continue; const ww = (g & 1 ? fx - a : 1 - fx + a) * (g >> 1 ? fy - b : 1 - fy + b) + 1e-4; q[0] += (prev.p[m * 3] - prev.rest[m * 2]) * ww; q[1] += (prev.p[m * 3 + 1] - prev.rest[m * 2 + 1]) * ww; q[2] += prev.p[m * 3 + 2] * ww; w += ww; }
      if (w) P = [x + q[0] / w, y + q[1] / w, q[2] / w];
    }
    for (let a = 0; a < 3; a++) p.push(P[a] + (rnd() * 2 - 1) * s * .06);
  }
  const con = [], quads = [], qs = [];
  const add = (a, b, k, c) => { if (a < 0 || b < 0 || a === b) return; con.push([a, b, Math.max(s * .15, Math.hypot(rest[a * 2] - rest[b * 2], rest[a * 2 + 1] - rest[b * 2 + 1])) * k, c]); };
  const near = (v, t, w) => Math.abs(v - t) < Math.max(w, s * .55);
  for (let k = 0; k < 2; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const G = (a, b) => a < 0 || b < 0 || a >= nx || b >= ny ? -1 : id[k][b * nx + a], a = G(i, j); if (a < 0) continue;
    const x = X(i), y = Y(j), r = G(i + 1, j), d = G(i, j + 1), ea = edge[a]; let hx = 1, vy = 1;
    if (near(y, BELT, 4)) hx = .7; if (y > 343) hx = .72;                                   // 腰繩、下襬鬆緊帶
    if (r >= 0 && ea === edge[r] && (ea === ARM || ea === NECK)) hx = .92; if (d >= 0 && ea === edge[d]) { if (ea === ARM || ea === NECK) vy = .92; if (ea === SIDE) vy = .94; }
    if (!k && near(x, 170, 2)) vy = .95; if (near(y, 128, 1)) hx = .955;                    // 拉鍊、肩部剪接線
    add(a, r, hx, 0); add(a, d, vy, 0); add(a, G(i + 1, j + 1), 1, 2e-6); add(a, G(i - 1, j + 1), 1, 2e-6);
    if (r >= 0) add(a, G(i + 2, j), hx, 2e-5); if (d >= 0) add(a, G(i, j + 2), vy, 2e-5);
    if (i < nx - 1 && j < ny - 1 && cell[k][j * nx + i]) { quads.push(a, r, G(i + 1, j + 1), d); qs.push(k); }
  }
  // 區塊內打散順序，避免固定方向的條紋
  for (const c of con) c[4] = Math.floor(c[0] / 64) + rnd() * .99; con.sort((a, b) => a[4] - b[4]);
  const n = side.length, c = { s, nx, ny, id, n, p: Float64Array.from(p), v: new Float64Array(n * 3), rest: Float64Array.from(rest), side, edge, q: Int32Array.from(quads), qs, ci: new Int32Array(con.length * 2), cl: new Float64Array(con.length), cc: new Float64Array(con.length) };
  con.forEach((k, i) => { c.ci[i * 2] = k[0]; c.ci[i * 2 + 1] = k[1]; c.cl[i] = k[2]; c.cc[i] = k[3]; });
  c.disc = DISC.map(D => { const m = []; for (let i = 0; i < n; i++) { const x = rest[i * 2] - D[0], y = rest[i * 2 + 1] - D[1]; if (!side[i] && Math.hypot(x, y) < DR) m.push([i, x, y]); } return m; });
  return c;
}
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function frame(c, m) { const o = [0, 0, 0], p = c.p; for (const [i] of m) for (let a = 0; a < 3; a++) o[a] += p[i * 3 + a] / m.length; let x = [0, 0, 0], y = [0, 0, 0]; for (const [i, u, v] of m) for (let a = 0; a < 3; a++) { const r = p[i * 3 + a] - o[a]; x[a] += r * u; y[a] += r * v; } x = norm(x); const k = x[0] * y[0] + x[1] * y[1] + x[2] * y[2]; y = norm(y.map((v, a) => v - x[a] * k)); return [o, x, y, cross(x, y)]; }
function normals(c) { const { q, p, n } = c, N = new Float64Array(n * 3); for (let i = 0, k = 0; i < q.length; i += 4, k++) { const a = q[i] * 3, b = q[i + 1] * 3, d = q[i + 2] * 3, e = q[i + 3] * 3, ux = p[d] - p[a], uy = p[d + 1] - p[a + 1], uz = p[d + 2] - p[a + 2], vx = p[e] - p[b], vy = p[e + 1] - p[b + 1], vz = p[e + 2] - p[b + 2], g = c.qs[k] ? -1 : 1, x = (uy * vz - uz * vy) * g, y = (uz * vx - ux * vz) * g, z = (ux * vy - uy * vx) * g; for (const m of [a, b, d, e]) { N[m] += x; N[m + 1] += y; N[m + 2] += z; } } for (let i = 0; i < n * 3; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } return N; }
function sim(c, pr, steps) {
  const dt = .004, { p, v, n, ci, cl, cc, edge } = c, old = new Float64Array(n * 3), C = cl.length, al = cc.map(k => k / (dt * dt)); let N;
  for (let it = 0; it < steps; it++) {
    if (it % 3 === 0) N = normals(c);
    const damp = it > steps * .66 ? .965 : .985; old.set(p);
    for (let i = 0; i < n; i++) { const g = edge[i] >= 0 ? .6 : 1; for (let a = 0; a < 3; a++) { const k = i * 3 + a; v[k] = (v[k] + (N[k] * pr + (a === 1 ? 260 : 0)) * g * dt) * damp; p[k] += v[k] * dt; } }
    for (let r = 0; r < 2; r++) for (let k = 0; k < C; k++) { const a = ci[k * 2] * 3, b = ci[k * 2 + 1] * 3; let x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2]; const l = Math.sqrt(x * x + y * y + z * z); if (l < 1e-6) continue; const g = (l - cl[k]) / (l * (2 + al[k])); x *= g; y *= g; z *= g; p[a] += x; p[a + 1] += y; p[a + 2] += z; p[b] -= x; p[b + 1] -= y; p[b + 2] -= z; }
    for (let i = 0; i < n; i++) if (edge[i] === SHOULDER) { const k = i * 3; p[k] = old[k] + (p[k] - old[k]) * .5; p[k + 1] = c.rest[i * 2 + 1]; p[k + 2] = 0; }  // 肩線像掛在隱形的人台上
    for (const m of c.disc) { const [o, x, y] = frame(c, m); for (const [i, u, w] of m) for (let a = 0; a < 3; a++) p[i * 3 + a] = o[a] + x[a] * u + y[a] * w; }
    for (let i = 0; i < n; i++) {
      const k = i * 3, dx = p[k] - 170, y = p[k + 1], y0 = slope(p[k]), b = 46 * Math.sqrt(S01((y - y0 - 1) / 75)), a = (y < 130 ? mix(100, 86, smooth(40, 130, y)) : 86) * mix(1, .93, smooth(140, 250, y));
      if (b > 1) { const e = dx * dx / (a * a) + p[k + 2] ** 2 / (b * b); if (e < 1 && e > 1e-6) { const q = Math.min(1.6, 1 / Math.sqrt(e)); p[k + 2] *= q; if (Math.abs(dx) > a * .75) p[k] = 170 + dx * q; p[k] -= (p[k] - old[k]) * .3; p[k + 1] -= (p[k + 1] - old[k + 1]) * .3; } }
      if (p[k + 1] < y0 - 2) p[k + 1] = y0 - 2;
      let x = (p[k] - old[k]) / dt, w = (p[k + 1] - old[k + 1]) / dt, z = (p[k + 2] - old[k + 2]) / dt; const l = Math.hypot(x, w, z), g = l > 400 ? 400 / l : 1; v[k] = x * g; v[k + 1] = w * g; v[k + 2] = z * g;
    }
  }
}
// ---------- 做成三角網格：每個三角形 28 個數（3 頂點、3 法線、3 紙樣座標、材質） ----------
function mesh(c) {
  const T = [], N = normals(c), { p, rest, id, nx, ny, s } = c, at = (A, i) => [A[i * 3], A[i * 3 + 1], A[i * 3 + 2]];
  const quad = (P, M, U, m) => { for (const [a, b, d] of [[0, 1, 2], [0, 2, 3]]) T.push(...P[a], ...P[b], ...P[d], ...M[a], ...M[b], ...M[d], ...U[a], ...U[b], ...U[d], m); };
  const plus = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  for (let i = 0, k = 0; i < c.q.length; i += 4, k++) { const v = [0, 1, 2, 3].map(a => c.q[i + a]); quad(v.map(a => at(p, a)), v.map(a => at(N, a)), v.map(a => [rest[a * 2], rest[a * 2 + 1], c.qs[k]]), 0); }
  const tube = (L, r, m, loop, K = 10) => { const n = L.length, P = [], M = []; let up = [0, 0, 1]; for (let i = 0; i < n; i++) { const d = norm(plus(L[loop ? (i + 1) % n : Math.min(n - 1, i + 1)], L[loop ? (i + n - 1) % n : Math.max(0, i - 1)], -1)), k = up[0] * d[0] + up[1] * d[1] + up[2] * d[2], u = norm(plus(up, d, -k)), w = cross(d, u); up = u; P[i] = []; M[i] = []; for (let j = 0; j < K; j++) { const a = Math.PI * 2 * j / K, q = [0, 1, 2].map(z => u[z] * Math.cos(a) + w[z] * Math.sin(a)); M[i][j] = q; P[i][j] = plus(L[i], q, r); } }
    for (let i = 0; i + (loop ? 0 : 1) < n; i++) for (let j = 0; j < K; j++) { const a = (i + 1) % n, b = (j + 1) % K, t = [i, j, 0]; quad([P[i][j], P[i][b], P[a][b], P[a][j]], [M[i][j], M[i][b], M[a][b], M[a][j]], [t, t, t, t], m); } };
  const on = (k, x, y) => { const fx = (x - (170 - (nx - 1) / 2 * s)) / s, fy = (y - 20) / s, q = [0, 0, 0]; let w = 0; for (let j = Math.max(0, Math.floor(fy) - 2); j <= Math.min(ny - 1, Math.floor(fy) + 3); j++) for (let i = Math.max(0, Math.floor(fx) - 2); i <= Math.min(nx - 1, Math.floor(fx) + 3); i++) { const m = id[k][j * nx + i]; if (m < 0 || c.edge[m] < 0) continue; const g = Math.exp(-((rest[m * 2] - x) ** 2 + (rest[m * 2 + 1] - y) ** 2) / (s * s * 1.1)); for (let a = 0; a < 3; a++) q[a] += p[m * 3 + a] * g; w += g; } return w > 1e-9 ? q.map(v => v / w) : null; };
  for (let k = 0; k < 2; k++) { const lines = { neck: [], a: [], b: [] }; for (const g of O[k]) { const L = g[4] === NECK ? lines.neck : g[4] === ARM ? (g[0] > 170 ? lines.a : lines.b) : null; if (!L) continue; const m = Math.max(1, Math.floor(Math.hypot(g[2] - g[0], g[3] - g[1]) / 1.6)); for (let i = 0; i < m; i++) { const q = on(k, mix(g[0], g[2], i / m), mix(g[1], g[3], i / m)); if (q) L.push(q); } } for (const L of Object.values(lines)) tube(L, 2.8, 1, false); const h = []; for (let x = 38; x <= 302; x += 1.6) { const q = on(k, x, 352); if (q) h.push(q); } tube(h, 3.2, 1, false); }
  let z = []; for (let j = 0; j < ny; j++) { const m = id[0][j * nx + (nx - 1) / 2]; if (m >= 0) z.push(plus(at(p, m), at(N, m))); } for (let r = 0; r < 4; r++) for (let i = 1; i < z.length - 1; i++) z[i] = z[i].map((v, a) => (z[i - 1][a] + v * 2 + z[i + 1][a]) / 4); tube(z, 2.1, 4, false);
  const a = plus(z[Math.floor(14 / s)], [0, 0, 3]); tube([a, plus(a, [.3, 7, .8]), plus(a, [.4, 15, .6])], 2, 5, false);
  for (const m of c.disc) { let [o, x, y, n] = frame(c, m); if (n[2] < 0) n = n.map(v => -v); const pt = (R, a, h) => [0, 1, 2].map(k => o[k] + x[k] * R * Math.cos(a) + y[k] * R * Math.sin(a) + n[k] * h), ring = (R, h, r) => tube(Array.from({ length: 72 }, (_, i) => pt(R, Math.PI * 2 * i / 72, h)), r, 2, true, 8), H = R => 3 + (18.6 - Math.min(R, 18.6)) * .1;
    tube(Array.from({ length: 72 }, (_, i) => pt(23.5, Math.PI * 2 * i / 72, 1.6)), 3, 2, true, 12); for (const R of [18.6, 15.2, 11.8, 8.4]) ring(R, H(R), .62);
    for (let i = 0; i < 20; i++) tube(Array.from({ length: 9 }, (_, k) => { const R = mix(5, 22, k / 8); return pt(R, Math.PI * 2 * i / 20 + k * .045, H(R)); }), .55, 2, false, 6);
    for (const cap of [0, 1]) for (let i = 0; i < 48; i++) { const A = Math.PI * 2 * i / 48, B = Math.PI * 2 * (i + 1) / 48, R = cap ? 6 : 22, h = cap ? 4.3 : .5, C = pt(0, 0, cap ? 5.4 : .5), P = pt(R, A, h), Q = pt(R, B, h), f = v => cap ? norm(plus(n, plus(v, C, -1), .12)) : n; T.push(...C, ...P, ...Q, ...n, ...f(P), ...f(Q), 0, 0, 0, 0, 0, 0, 0, 0, 0, cap ? 2 : 3); } }
  return Float32Array.from(T);
}
const fine = +(process.argv[2] || 1); let c = build(6); sim(c, 300, 900); c = build(3, c); sim(c, 120, 600); if (fine > 0) { c = build(2, c); sim(c, 60, 400); } if (fine > 1) { c = build(1.4, c); sim(c, 30, 400); }
fs.mkdirSync('out', { recursive: true });
// 13 種風量，一路慢慢加壓，皺褶才會連續變化
[120, 150, 185, 220, 260, 300, 340, 395, 455, 520, 610, 710, 820].forEach((pr, i) => { sim(c, pr, i ? 220 : 500); const m = mesh(c); fs.writeFileSync(`out/mesh${i}.bin`, Buffer.from(m.buffer)); console.log(i, c.n, m.length / 28); });
