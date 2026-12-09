// Pretend Nissan Z on a twisty loop (same model as the phone app's demo mode).
// 6MT ratios and final drive from Nissan's published US spec sheet.
export const RT = [3.795, 2.325, 1.625, 1.272, 1.0, 0.795], FD = 3.538, TC = 2.09, REDLINE = 6800;
export const mph = (k) => k * 0.621371, F = (c) => c * 1.8 + 32, psi = (k) => k * 0.145038;

export function Sim(seed, agg = 1, lat0 = 34.0522, lon0 = -118.2437) {
  const N = 900, R = 1400, G = 9.81;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI;
    const r = R * (1 + 0.22 * Math.sin(3 * a + seed) + 0.1 * Math.sin(7 * a + 1 + seed) + 0.05 * Math.sin(13 * a + seed * 2));
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) * 0.7 });
  }
  let S = 0;
  const P = pts.map((p, i) => {
    const a = pts[(i - 1 + N) % N], b = pts[(i + 1) % N];
    if (i) S += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
    let dh = Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x);
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    return { ...p, s: S, k: dh / ((Math.hypot(p.x - a.x, p.y - a.y) + Math.hypot(b.x - p.x, b.y - p.y)) / 2) };
  });
  const L = S + Math.hypot(pts[0].x - pts[N - 1].x, pts[0].y - pts[N - 1].y);
  const at = (s) => { s = ((s % L) + L) % L; let lo = 0, hi = N - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (P[m].s <= s) lo = m; else hi = m - 1; } return P[lo]; };
  let s = 0, v = 0, g = 1, t = 0, la = 0, dp = 'stop', dt2 = 0, dragS = 0, soak = 0, knockT = 0, clutch = 0, clutchR = 0;
  const tt = [24, 24, 24, 24];
  const st = { coolant: 72, oil: 62, iat: 28, fuel: 72, drag: false, speed: 0, rpm: 750, throttle: 0, boost: -70, gLat: 0, gLon: 0, gTot: 0, push: 0, gear: null, heading: 0, alt: 120 };
  st.step = (dt) => {
    t += dt;
    let km = 0;
    for (let d = 0; d < 120; d += 10) km = Math.max(km, Math.abs(at(s + d + v * 0.5).k));
    const ag = (0.75 + 0.35 * Math.sin(t / 40 + seed)) * agg;
    const vt = Math.min(Math.sqrt((0.9 * Math.min(ag, 1.15) * G) / Math.max(km, 1e-4)), 33 * ag);
    let a, th;
    if (st.drag) {
      dt2 += dt;
      if (dp === 'stop') { th = 0; a = -8; if (v > 0.3) dt2 = 0; else if (dt2 > 3) { dp = 'run'; dt2 = 0; } }
      else if (dp === 'run') { th = 100; a = Math.max(1.2, v < 6 ? 6.2 : 8.4 - v * 0.13); if (v > 58) { dp = 'brake'; dt2 = 0; } }
      else { th = 0; a = -9; if (v < 0.5) { dp = 'stop'; dt2 = 0; } }
    } else if (v < vt - 1) { th = Math.min(100, (25 + (vt - v) * 12) * Math.min(1.3, agg)); a = (Math.min(100, th) / 100) * Math.max(2.5, 7.5 - v * 0.09); }
    else if (v > vt + 1) { th = 0; a = -Math.min(10, (v - vt) * 2.2 * agg); }
    else { th = 18; a = 0; }
    th = Math.min(100, th);
    v = Math.max(0, v + a * dt);
    la += (a - la) * Math.min(1, dt * 5);
    s = (s + v * dt) % L;
    const wr = (v / TC) * 60;
    let r = wr * RT[g - 1] * FD;
    const was = g;
    if (r > 6600 && g < 6) g++;
    else if (th < 30 && r > 2800 && g < 6) g++;
    else if (r < (th > 60 ? 3800 : 1500) && g > 1) g--;
    if (g !== was && v > 3) { // human shift: clutch in ~0.3 s; most downshifts blipped well, some not
      clutch = 0.3; const tg = wr * RT[g - 1] * FD, rr = Math.random();
      clutchR = g < was ? (rr < 0.6 ? tg * (0.97 + Math.random() * 0.05) : rr < 0.85 ? tg * 0.9 : r) : tg * (0.96 + Math.random() * 0.06);
    }
    r = Math.max(v < 2 && th > 50 ? 3500 : 750, wr * RT[g - 1] * FD);
    if (clutch > 0) { clutch -= dt; r = clutchR; }
    const p = st.drag ? { ...at(0), k: 0 } : at(s), q = st.drag ? at(3) : at(s + 3);
    if (st.drag) dragS += v * dt;
    const px = st.drag ? P[0].x + dragS : p.x, py = st.drag ? P[0].y : p.y;
    const bo = Math.min(1, Math.max(0, (r - 1600) / 1800));
    const map = th > 20 ? 100 + (th / 100) * 105 * bo : 30 + th * 2.5;
    Object.assign(st, {
      gear: v < 1.2 ? null : g, lat: lat0 + py / 111320, lon: lon0 + px / (111320 * Math.cos((lat0 * Math.PI) / 180)),
      heading: st.drag ? 90 : (90 - (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + 360) % 360,
      speed: v * 3.6, rpm: r + (Math.random() - 0.5) * 20, throttle: th, load: Math.min(100, 15 + th * 0.85), boost: map - 101,
      gLat: (v * v * p.k) / G, gLon: la / G, timing: 25 - (15 + th * 0.85) * 0.18, maf: 3 + (r / 7000) * (map / 100) * 160,
      volt: 14.2 + (Math.random() - 0.5) * 0.1, alt: 120 + 9 * Math.sin(s / 1400) + 2 * Math.sin(s / 300),
    });
    st.coolant += (88 + st.load * 0.06 - st.coolant) * dt * 0.02;
    st.oil += (96 + st.load * 0.12 - st.oil) * dt * 0.01;
    const boosting = map > 130;
    soak = Math.max(0, Math.min(1, soak + (boosting ? dt * 0.03 : -dt * 0.006)));
    st.iat += (30 + bo * th * 0.08 + soak * 24 - st.iat) * dt * 0.1;
    if (boosting && knockT <= 0 && Math.random() < dt * (0.01 + soak * 0.05)) knockT = 0.6;
    if (knockT > 0) { knockT -= dt; st.timing -= 2.5 + soak * 2; }
    const work = Math.abs(st.gLat) + Math.max(0, -st.gLon) * 0.8 + (v > 2 ? 0.08 : 0);
    for (let i = 0; i < 4; i++) tt[i] += (22 + work * (i < 2 ? 70 : 55) - tt[i]) * dt * 0.01;
    const launch = st.drag && dp === 'run' && v < 14 ? Math.max(0, 0.14 - v * 0.01) : 0;
    st.ex = { smode: 0, wgdc: Math.max(0, Math.min(100, (map - 100) * 0.55 + (r > 5500 ? 8 : 0))), ws_rl: st.speed * (1 + launch), ws_rr: st.speed * (1 + launch * 1.05), ws_fl: st.speed, ws_fr: st.speed };
    ['fl', 'fr', 'rl', 'rr'].forEach((k, i) => { st.ex['tt_' + k] = tt[i]; st.ex['tp_' + k] = 230 * ((tt[i] + 273) / 295); });
    st.fuel = Math.max(0, st.fuel - dt * 0.0015 * (1 + th / 30));
    st.gTot = Math.hypot(st.gLat, st.gLon);
    st.push = Math.min(1, Math.max(st.gTot, (th / 100) * (0.35 + 0.65 * Math.min(1, st.rpm / 6800))));
  };
  return st;
}

/** Push score: blend of average and 90th-percentile intensity, so a few hard corners count. */
export function pushScore(vals) {
  const sorted = [...vals].sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
  return Math.round(Math.min(1, 0.45 * mean + 0.75 * p90) * 100);
}
export const pushLabel = (s) => (s >= 60 ? 'ATTACK' : s >= 35 ? 'SPIRITED' : 'CRUISE');

export function record(seed, agg, mins, start) {
  const m = Sim(seed, agg), out = [];
  for (let i = 0; i < mins * 60 * 20; i++) {
    m.step(0.05);
    if (i % 4 === 0) out.push({ t: start + i * 50, lat: m.lat, lon: m.lon, heading: m.heading, alt: m.alt, gear: m.gear, speed: m.speed, rpm: m.rpm, throttle: m.throttle, boost: m.boost, gLat: m.gLat, gLon: m.gLon, gTot: m.gTot, push: m.push, oil: m.oil, coolant: m.coolant, iat: m.iat, v: { timing: m.timing, load: m.load, iat: m.iat, ambient: 22, ...m.ex } });
  }
  let dist = 0, bt = 0, wt = 0, gain = 0, ref = out[0].alt;
  const mx = { speed: 0, rpm: 0, boost: -99, g: 0, lat: 0, brake: 0, oil: 0, coolant: 0, iat: 0 };
  out.forEach((x, i) => {
    if (i) dist += (((x.speed + out[i - 1].speed) / 2) * (x.t - out[i - 1].t)) / 3600000;
    for (const k of ['speed', 'rpm', 'boost', 'oil', 'coolant', 'iat']) mx[k] = Math.max(mx[k], x[k]);
    mx.g = Math.max(mx.g, x.gTot); mx.lat = Math.max(mx.lat, Math.abs(x.gLat)); mx.brake = Math.max(mx.brake, -x.gLon);
    if (x.boost > 3) bt++;
    if (x.throttle > 75) wt++;
    if (x.alt - ref > 3) { gain += x.alt - ref; ref = x.alt; } else if (ref - x.alt > 3) ref = x.alt;
  });
  const ev = [
    ['speed', 'TOP SPEED', '#F5B800', (x) => x.speed, (x) => `${Math.round(mph(x.speed))} MPH`],
    ['boost', 'PEAK BOOST', '#00E5FF', (x) => x.boost, (x) => `${psi(x.boost).toFixed(1)} PSI`],
    ['brake', 'HARDEST BRAKE', '#FF2A3C', (x) => -x.gLon, (x) => `−${(-x.gLon).toFixed(2)}g BRAKE`],
    ['lat', 'PEAK CORNERING', '#B57BFF', (x) => Math.abs(x.gLat), (x) => `${Math.abs(x.gLat).toFixed(2)}g LAT`],
    ['pull', 'HARDEST PULL', '#00E676', (x) => x.gLon, (x) => `+${x.gLon.toFixed(2)}g PULL`],
  ].map(([k, n, c, f, l]) => { let bi = 0; out.forEach((x, i) => { if (f(x) > f(out[bi])) bi = i; }); return { k, n, c, i: bi, l: l(out[bi]) }; }).sort((a, b) => a.i - b.i);
  return { start, mins, s: out, dist, mx, ev, gain, pb: (bt / out.length) * 100, pw: (wt / out.length) * 100, score: pushScore(out.map((x) => x.push)) };
}
