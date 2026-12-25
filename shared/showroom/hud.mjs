// The readouts over the car in Live View: grip on the left, boost, gas and braking on the right.
// Drawn from the same numbers that move the car. A missing reading shows "--".
const ICE = "#38bdf8", AMBER = "#f59e0b", RED = "#ff3b4a", TEXT = "#eaf4fb", DIM = "#8a9bb0", LINE = "rgba(148,163,184,.26)";
const W = 112, H = 132;

export function createHud() {
  const make = (side) => {
    const c = document.createElement("canvas");
    const ratio = Math.min(3, devicePixelRatio || 1);
    c.width = W * ratio;
    c.height = H * ratio;
    c.style.cssText = `position:fixed;top:10px;${side}:10px;width:${W}px;height:${H}px;pointer-events:none;z-index:2;border-radius:14px;background:rgba(9,15,26,.62);border:1px solid ${LINE};box-sizing:content-box`;
    c.hidden = true;
    document.body.append(c);
    const x = c.getContext("2d");
    x.scale(ratio, ratio);
    return [c, x];
  };
  const [left, a] = make("left"),
    [right, b] = make("right");
  const trail = [];
  let peak = 0, last = 0;
  const label = (x, text, px, py, size, color, align = "center", weight = 700) => {
    x.font = `${weight} ${size}px system-ui, sans-serif`;
    x.textAlign = align;
    x.textBaseline = "alphabetic";
    x.fillStyle = color;
    x.fillText(text, px, py);
  };
  function grip(m) {
    const cx = W / 2, cy = 56, r = 40, k = r / 0.8;
    a.clearRect(0, 0, W, H);
    a.lineWidth = 1;
    a.strokeStyle = LINE;
    for (const g of [0.4, 0.8]) {
      a.beginPath();
      a.arc(cx, cy, g * k, 0, 7);
      a.stroke();
    }
    a.beginPath();
    a.moveTo(cx - r, cy);
    a.lineTo(cx + r, cy);
    a.moveTo(cx, cy - r);
    a.lineTo(cx, cy + r);
    a.stroke();
    // same way round as the app's other G circles: gas up, braking down, right-hand turn to the right
    const total = Math.hypot(m.turnG, m.accelG), fit = total > 0.8 ? 0.8 / total : 1;
    const px = cx + m.turnG * fit * k, py = cy - m.accelG * fit * k;
    trail.push([px, py]);
    if (trail.length > 26) trail.shift();
    peak = Math.max(peak, total);
    a.strokeStyle = "rgba(245,158,11,.45)";
    a.beginPath();
    a.arc(cx, cy, Math.min(0.8, peak) * k, 0, 7);
    a.stroke();
    const color = total > 0.55 ? AMBER : ICE;
    a.strokeStyle = color;
    a.lineWidth = 2.5;
    a.lineCap = "round";
    for (let i = 1; i < trail.length; i++) {
      a.globalAlpha = (i / trail.length) * 0.65;
      a.beginPath();
      a.moveTo(...trail[i - 1]);
      a.lineTo(...trail[i]);
      a.stroke();
    }
    a.globalAlpha = 1;
    a.shadowColor = color;
    a.shadowBlur = 12;
    a.fillStyle = "#fff";
    a.beginPath();
    a.arc(px, py, 5, 0, 7);
    a.fill();
    a.shadowBlur = 0;
    label(a, total.toFixed(2), cx + 7, H - 12, 17, TEXT, "right");
    label(a, "G", cx + 11, H - 12, 11, DIM, "left");
  }
  function power(m, p, metric) {
    const cx = 40, cy = 50, r = 30, from = Math.PI * 0.75, sweep = Math.PI * 1.5;
    b.clearRect(0, 0, W, H);
    const known = Number.isFinite(p.boostPsi), f = known ? Math.min(1, Math.max(0, m.boost / 18)) : 0;
    b.lineCap = "round";
    b.lineWidth = 6;
    b.strokeStyle = "rgba(148,163,184,.18)";
    b.beginPath();
    b.arc(cx, cy, r, from, from + sweep);
    b.stroke();
    if (f > 0.01) {
      b.strokeStyle = f > 0.75 ? AMBER : ICE;
      b.shadowColor = b.strokeStyle;
      b.shadowBlur = 10;
      b.beginPath();
      b.arc(cx, cy, r, from, from + sweep * f);
      b.stroke();
      b.shadowBlur = 0;
    }
    const shown = metric ? m.boost * 0.0689476 : m.boost;
    label(b, known ? shown.toFixed(1).replace(/^-0\.0$/, "0.0") : "--", cx, cy + 6, 17, TEXT);
    label(b, metric ? "BAR" : "PSI", cx, cy + 20, 9, DIM);
    label(b, "BOOST", cx, 96, 10, DIM);
    const bar = (x, value, color, name) => {
      const top = 16, h = 66;
      b.fillStyle = "rgba(148,163,184,.16)";
      b.beginPath();
      b.roundRect(x, top, 7, h, 3.5);
      b.fill();
      if (value > 0.02) {
        b.fillStyle = b.shadowColor = color;
        b.shadowBlur = 8;
        b.beginPath();
        b.roundRect(x, top + h * (1 - value), 7, h * value, 3.5);
        b.fill();
        b.shadowBlur = 0;
      }
      label(b, name, x + 3.5, 96, 7.5, DIM);
    };
    bar(82, Number.isFinite(p.throttle) ? m.throttle : 0, ICE, "GAS");
    bar(100, m.brake ? Math.min(1, Math.max(0, -m.accelG)) : 0, RED, "BRK");
    const word = m.braking ? "BRAKING" : m.throttle > 0.05 ? (m.boost > 1 ? "ON BOOST" : "ON GAS") : m.moving ? "COASTING" : "STOPPED";
    label(b, word, W / 2, H - 13, 12, m.braking ? RED : m.throttle > 0.05 ? (m.boost > 1 ? AMBER : ICE) : DIM);
  }
  return {
    draw(show, m, shown, metric, now, low) {
      if (left.hidden === show) {
        left.hidden = right.hidden = !show;
        trail.length = 0;
        peak = 0;
      }
      if (!show || now - last < 33) return;
      last = now;
      right.style.top = low ? "46px" : "10px"; // the host's X-Ray button sits in this corner
      grip(m);
      power(m, shown, metric);
    },
  };
}
