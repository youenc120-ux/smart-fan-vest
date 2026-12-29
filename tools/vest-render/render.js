// 背心照片第二步：路徑追蹤。node render.js <每點取樣數> <寬> [哪幾張，例如 0,2,4]   輸出 out/vestN.pfm
const { Worker, isMainThread, workerData: D, parentPort } = require('worker_threads'), fs = require('fs'), os = require('os');
if (isMainThread) {
  const spp = +(process.argv[2] || 16), W = +(process.argv[3] || 300), H = Math.round(W * 1.16), ids = (process.argv[4] || '0,1,2,3,4,5,6,7,8,9,10,11,12').split(',');
  (async () => { for (const id of ids) {
    const raw = fs.readFileSync(`out/mesh${id}.bin`), T = new Float32Array(new SharedArrayBuffer(raw.length)); new Uint8Array(T.buffer).set(raw);
    const n = T.length / 28, ord = new Uint32Array(new SharedArrayBuffer(n * 4)), box = new Float32Array(new SharedArrayBuffer(n * 2 * 24)), kid = new Int32Array(new SharedArrayBuffer(n * 2 * 8)); let m = 0;
    const cen = [0, 1, 2].map(a => Float32Array.from({ length: n }, (_, i) => T[i * 28 + a] + T[i * 28 + 3 + a] + T[i * 28 + 6 + a])), idx = Array.from({ length: n }, (_, i) => i);
    (function make(b, e, I) { const k = m++; let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const i of I) for (let v = 0; v < 9; v++) { const q = T[i * 28 + v], a = v % 3; if (q < lo[a]) lo[a] = q; if (q > hi[a]) hi[a] = q; } box.set([...lo, ...hi], k * 6);
      if (I.length <= 4) { ord.set(I, b); kid[k * 2] = b; kid[k * 2 + 1] = -I.length; return k; } const s = hi.map((v, a) => v - lo[a]), ax = s.indexOf(Math.max(...s)); I.sort((p, q) => cen[ax][p] - cen[ax][q]); const h = I.length >> 1; make(b, b + h, I.slice(0, h)); kid[k * 2] = 0; kid[k * 2 + 1] = make(b + h, e, I.slice(h)); return k; })(0, n, idx);
    const im = new Float32Array(new SharedArrayBuffer(W * H * 12)), next = new Int32Array(new SharedArrayBuffer(4)), t0 = Date.now();
    await Promise.all(Array.from({ length: Math.max(2, os.cpus().length - 2) }, () => new Promise((ok, no) => new Worker(__filename, { workerData: { T, ord, box, kid, im, next, W, H, spp } }).on('exit', ok).on('error', no))));
    fs.writeFileSync(`out/vest${id}.pfm`, Buffer.concat([Buffer.from(`PF\n${W} ${H}\n-1\n`), Buffer.from(im.buffer)])); console.log(id, n, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  } })();
} else {
  const { T, ord, box, kid, im, next, W, H, spp } = D, PI2 = Math.PI * 2, st = new Int32Array(64);
  let s = 1; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
  let hT, hI, hU, hV;
  function hit(ox, oy, oz, dx, dy, dz, any) {
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz; let sp = 0; st[sp++] = 0; hT = 1e9; hI = -1;
    while (sp) { const k = st[--sp], b = k * 6; let x0 = (box[b] - ox) * ix, x1 = (box[b + 3] - ox) * ix, t; if (x0 > x1) { t = x0; x0 = x1; x1 = t; } let y0 = (box[b + 1] - oy) * iy, y1 = (box[b + 4] - oy) * iy; if (y0 > y1) { t = y0; y0 = y1; y1 = t; } if (y0 > x0) x0 = y0; if (y1 < x1) x1 = y1; let z0 = (box[b + 2] - oz) * iz, z1 = (box[b + 5] - oz) * iz; if (z0 > z1) { t = z0; z0 = z1; z1 = t; } if (z0 > x0) x0 = z0; if (z1 < x1) x1 = z1; if (x0 > x1 || x1 < 0 || x0 > hT) continue;
      const c = kid[k * 2 + 1];
      if (c < 0) { for (let j = kid[k * 2], e = j - c; j < e; j++) { const i = ord[j] * 28, ax = T[i], ay = T[i + 1], az = T[i + 2], ex = T[i + 3] - ax, ey = T[i + 4] - ay, ez = T[i + 5] - az, fx = T[i + 6] - ax, fy = T[i + 7] - ay, fz = T[i + 8] - az, px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx, det = ex * px + ey * py + ez * pz; if (det < 1e-9 && det > -1e-9) continue; const f = 1 / det, sx = ox - ax, sy = oy - ay, sz = oz - az, u = (sx * px + sy * py + sz * pz) * f; if (u < 0 || u > 1) continue; const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (dx * qx + dy * qy + dz * qz) * f; if (v < 0 || u + v > 1) continue; const tt = (fx * qx + fy * qy + fz * qz) * f; if (tt > .02 && tt < hT) { hT = tt; hI = i; hU = u; hV = v; if (any) return true; } } }
      else { const l = k + 1; if ((box[l * 6] + box[l * 6 + 3] - box[c * 6] - box[c * 6 + 3]) * dx + (box[l * 6 + 1] + box[l * 6 + 4] - box[c * 6 + 1] - box[c * 6 + 4]) * dy + (box[l * 6 + 2] + box[l * 6 + 5] - box[c * 6 + 2] - box[c * 6 + 5]) * dz < 0) { st[sp++] = c; st[sp++] = l; } else { st[sp++] = l; st[sp++] = c; } } }
    return hI >= 0;
  }
  const h2 = (x, y) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) & 0xffffff) / 16777216; };
  const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); const a = h2(i, j), b = h2(i, j + 1); return (a + (h2(i + 1, j) - a) * u) * (1 - v) + (b + (h2(i + 1, j + 1) - b) * u) * v; };
  const N3 = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; }, S01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  // 主燈：左上方的大柔光箱；另有右後方輪廓光與柔和環境光
  const KEY = N3(-.62, -.62, .62), KC = .86, KE = [4.3, 4.1, 3.8], SOLID = 2 * (1 - KC), RIM = N3(.93, -.1, -.05), WALL = [.86, .835, .79], WZ = -105;
  const env = (dx, dy, dz, k) => { const u = .45 + .6 * S01(.5 - dy * .5), q = S01((dx * RIM[0] + dy * RIM[1] + dz * RIM[2] - .8) / .17), r = q * q * (3 - 2 * q); return [.42, .435, .46][k] * u + [1.5, 1.45, 1.4][k] * r; };
  const o3 = [0, 0, 0];
  function around(nx, ny, nz, z) { const q = Math.sqrt(Math.max(0, 1 - z * z)), p = PI2 * rnd(), a = q * Math.cos(p), b = q * Math.sin(p); let ux, uy, uz; if (Math.abs(nx) < .8) { ux = 0; uy = nz; uz = -ny; } else { ux = -nz; uy = 0; uz = nx; } const l = 1 / Math.hypot(ux, uy, uz); ux *= l; uy *= l; uz *= l; const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux; o3[0] = ux * a + wx * b + nx * z; o3[1] = uy * a + wy * b + ny * z; o3[2] = uz * a + wz * b + nz * z; }
  const key = () => around(KEY[0], KEY[1], KEY[2], 1 - rnd() * (1 - KC)), cosine = (x, y, z) => around(x, y, z, Math.sqrt(1 - rnd()));
  const M = [null, [.30, .295, .285, .03, 12], [.80, .79, .77, .05, 60], [.035, .035, .036, .03, 20], [.36, .355, .35, .25, 70], [.80, .22, .10, .05, 30]];
  const A = new Float64Array(5), set = (r, g, b, sp, gl) => { A[0] = r; A[1] = g; A[2] = b; A[3] = sp; A[4] = gl; };
  function cloth(x, y, back) {
    const d1 = Math.abs(y - 143), d2 = Math.abs(y - 252); if (d1 < 6 || d2 < 6) { const e = 6 - Math.min(d1, d2); if (e < .9) set(.5, .49, .47, .16, 26); else set(.56, .565, .57, .16, 26); if (back) { A[0] *= .8; A[1] *= .8; A[2] *= .8; } return; }
    let r = .745, g = .725, b = .685; if (y < 128 && !back) { r = .62; g = .6; b = .565; } let k = back ? .8 : 1;
    if (Math.abs(((x + 5000) % 5) - 2.5) < .2 || Math.abs(((y + 5000) % 5) - 2.5) < .2) k *= .955; if (Math.abs(y - 128) < .35 || Math.abs(y - 130) < .3 || Math.abs(Math.abs(x - 170) - 7) < .35) k *= .72; set(r * k, g * k, b * k, .045, 22);
  }
  const L = [0, 0, 0]; let wall, num, den;
  function trace(ox, oy, oz, dx, dy, dz) {
    L[0] = L[1] = L[2] = 0; let t0 = 1, t1 = 1, t2 = 1; wall = false;
    for (let b = 0; b < 4; b++) {
      if (!hit(ox, oy, oz, dx, dy, dz, false)) {
        if (!b) { wall = true; const k = (WZ - oz) / dz, x = ox + dx * k, y = oy + dy * k; key(); const [a, c, e] = o3, un = e * KE[0] * SOLID; if (!hit(x, y, WZ, a, c, e, true)) num += un; cosine(0, 0, 1); const f = o3.slice(), en = env(f[0], f[1], f[2], 0); num += hit(x, y, WZ, f[0], f[1], f[2], true) ? en * .12 : en; den += un + en; return; }
        if (dz < -.05 && dy > -.9) { L[0] += t0 * WALL[0] * 1.05; L[1] += t1 * WALL[1] * 1.05; L[2] += t2 * WALL[2] * 1.05; } else { L[0] += t0 * env(dx, dy, dz, 0); L[1] += t1 * env(dx, dy, dz, 1); L[2] += t2 * env(dx, dy, dz, 2); } return;
      }
      const i = hI, t = hT, u = hU, v = hV, w = 1 - u - v, m = T[i + 27];
      let nx = T[i + 9] * w + T[i + 12] * u + T[i + 15] * v, ny = T[i + 10] * w + T[i + 13] * u + T[i + 16] * v, nz = T[i + 11] * w + T[i + 14] * u + T[i + 17] * v;
      const ex = T[i + 3] - T[i], ey = T[i + 4] - T[i + 1], ez = T[i + 5] - T[i + 2], fx = T[i + 6] - T[i], fy = T[i + 7] - T[i + 1], fz = T[i + 8] - T[i + 2]; let gx = ey * fz - ez * fy, gy = ez * fx - ex * fz, gz = ex * fy - ey * fx, l = 1 / Math.hypot(gx, gy, gz); if (gx * dx + gy * dy + gz * dz > 0) l = -l; gx *= l; gy *= l; gz *= l;
      if (m === 0) { const x = T[i + 18] * w + T[i + 21] * u + T[i + 24] * v, y = T[i + 19] * w + T[i + 22] * u + T[i + 25] * v; cloth(x, y, T[i + 20] > .5); nx += (noise(x * 3.1, y * 3.1) - .5) * .055; ny += (noise(x * 3.1 + 40, y * 3.1 + 9) - .5) * .055; } else set(...M[m]);
      l = 1 / Math.hypot(nx, ny, nz); if (nx * gx + ny * gy + nz * gz < 0) l = -l; nx *= l; ny *= l; nz *= l;
      const hx = ox + dx * t, hy = oy + dy * t, hz = oz + dz * t; ox = hx + gx * .05; oy = hy + gy * .05; oz = hz + gz * .05;
      key(); const kx = o3[0], ky = o3[1], kz = o3[2], c = nx * kx + ny * ky + nz * kz;
      if (c > 0 && gx * kx + gy * ky + gz * kz > 0 && !hit(ox, oy, oz, kx, ky, kz, true)) { let ax = kx - dx, ay = ky - dy, az = kz - dz; const q = 1 / Math.hypot(ax, ay, az); ax *= q; ay *= q; az *= q; const vh = S01(-(ax * dx + ay * dy + az * dz)), fr = A[3] + (1 - A[3]) * (1 - vh) ** 5 * .4, sp = fr * (A[4] + 8) / 25.1 * Math.pow(S01(nx * ax + ny * ay + nz * az), A[4]) * Math.PI, g = c * SOLID; L[0] += t0 * (A[0] + sp) * KE[0] * g; L[1] += t1 * (A[1] + sp) * KE[1] * g; L[2] += t2 * (A[2] + sp) * KE[2] * g; }
      if (m === 0 && rnd() < .1) { nx = -nx; ny = -ny; nz = -nz; ox = hx - gx * .05; oy = hy - gy * .05; oz = hz - gz * .05; }  // 薄布會透一點光
      t0 *= A[0]; t1 *= A[1]; t2 *= A[2]; if (b === 3) return; cosine(nx, ny, nz); dx = o3[0]; dy = o3[1]; dz = o3[2];
    }
  }
  const cy = Math.cos(-.2), sy = Math.sin(-.2), OX = 1500 * sy + 170, OY = 136, OZ = 1500 * cy;
  for (let j; (j = Atomics.add(next, 0, 1)) < H;) for (let i = 0; i < W; i++) {
    s = (Math.imul(j * W + i + 1, 2654435761) | 1); rnd(); rnd(); let r = 0, g = 0, b = 0, nw = 0; num = den = 0;
    for (let k = 0; k < spp; k++) { const px = ((i + rnd()) / W - .5) * 330, py = ((j + rnd()) / H - .5) * 1.16 * 330, d = N3(px, py + 60, -1500); trace(OX, OY, OZ, d[0] * cy + d[2] * sy, d[1], -d[0] * sy + d[2] * cy); if (wall) nw++; else { const m = Math.max(L[0], L[1], L[2]), f = m > 6 ? 6 / m : 1; r += L[0] * f; g += L[1] * f; b += L[2] * f; } }
    const q = den > 0 ? Math.min(1, num / den) * nw : 0, o = (j * W + i) * 3; im[o] = (r + q * WALL[0]) / spp; im[o + 1] = (g + q * WALL[1]) / spp; im[o + 2] = (b + q * WALL[2]) / spp;
  }
}
