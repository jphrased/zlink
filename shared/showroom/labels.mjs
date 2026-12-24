import * as T from "three";
// Every printed mark in the cabin on one sheet: dial faces, keys, stalks, shift pattern. cabin.py places the pieces and stores each
// cell's box on the CabinLabels node; here they are painted, in millimetres from the middle of the cell. Drawn by us, no photo pixels.
const WHITE = "#e9eef0",
  RED = "#ff3b2a",
  AMBER = "#ffa526";
const TAU = Math.PI * 2;

/** Drawing helpers for one cell. y runs down. */
function pen(c) {
  const p = {
    c,
    text(t, x, y, size, { color = WHITE, weight = 600, width, align = "center" } = {}) {
      c.fillStyle = color;
      c.font = `${weight} ${size}px Arial, Helvetica, sans-serif`;
      c.textAlign = align;
      c.textBaseline = "alphabetic";
      c.fillText(t, x, y + size * 0.36, width);
    },
    line(points, width = 0.4, color = WHITE, close = false) {
      c.beginPath();
      for (const [x, y] of points) c.lineTo(x, y);
      if (close) c.closePath();
      c.strokeStyle = color;
      c.lineWidth = width;
      c.lineJoin = c.lineCap = "round";
      c.stroke();
    },
    fill(points, color = WHITE) {
      c.beginPath();
      for (const [x, y] of points) c.lineTo(x, y);
      c.fillStyle = color;
      c.fill();
    },
    arc(x, y, r, a = 0, b = TAU, width = 0.4, color = WHITE) {
      c.beginPath();
      c.arc(x, y, r, a, b);
      c.strokeStyle = color;
      c.lineWidth = width;
      c.stroke();
    },
    dot(x, y, r, color = WHITE) {
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fillStyle = color;
      c.fill();
    },
    rays(x, y, r0, r1) {
      for (let k = 0; k < 8; k++) {
        const u = Math.cos((k * TAU) / 8),
          v = Math.sin((k * TAU) / 8);
        p.line([[x + u * r0, y + v * r0], [x + u * r1, y + v * r1]], 0.35);
      }
    },
    /** Triangle pointing right (s = 1) or left (-1). */
    play(x, y, r, s = 1, color) {
      p.fill([[x - s * r * 0.6, y - r], [x - s * r * 0.6, y + r], [x + s * r * 0.8, y]], color);
    },
    seat(x, y, k = 1) {
      p.line([[x - 2.6 * k, y - 4 * k], [x - 1.2 * k, y + 1.6 * k], [x + 3 * k, y + 2.4 * k]], 1.5 * k);
      for (const u of [0.6, 2.2]) p.line([[x + u * k, y + 0.4 * k], [x + (u + 0.5) * k, y - 1 * k], [x + (u - 0.2) * k, y - 2.2 * k], [x + (u + 0.4) * k, y - 3.6 * k]], 0.45 * k);
    },
    car(x, y, k = 1) {
      p.line([[x - 2.4 * k, y], [x - 1.7 * k, y - 1.9 * k], [x + 1.7 * k, y - 1.9 * k], [x + 2.4 * k, y], [x + 2.4 * k, y + 1.5 * k], [x - 2.4 * k, y + 1.5 * k]], 0.5 * k, WHITE, true);
      for (const s of [-1, 1]) p.line([[x + s * 1.2 * k, y + 2.4 * k], [x + s * 2.2 * k, y + 3.2 * k], [x + s * 1 * k, y + 4.1 * k], [x + s * 2 * k, y + 4.9 * k]], 0.45 * k);
    },
    person(x, y, k = 1) {
      p.dot(x + 0.3 * k, y - 2.3 * k, 0.85 * k);
      p.line([[x, y - 0.9 * k], [x + 0.2 * k, y + 1.2 * k], [x + 2.1 * k, y + 1.3 * k], [x + 2.5 * k, y + 3 * k]], 0.9 * k);
    },
    arrow(x0, y0, x1, y1, k = 0.4) {
      p.line([[x0, y0], [x1, y1]], k);
      const a = Math.atan2(y1 - y0, x1 - x0);
      p.fill([0, 2.5, -2.5].map((d) => [x1 + (d ? Math.cos(a + d) : Math.cos(a)) * k * 2.6, y1 + (d ? Math.sin(a + d) : Math.sin(a)) * k * 2.6]));
    },
  };
  return p;
}

// Gauge scales. The needles use the same angles: the first mark is at the lower left, the last at the right.
export const DIALS = {
  Boost: { from: -15, to: 20, marks: { "-15": -15, "-10": -10, 0: 0, 10: 10, 20: 20 }, step: 1, big: 5 },
  TurboSpeed: { from: 0, to: 25, marks: { 0: 0, 5: 5, 10: 10, 15: 15, 20: 20, 25: 25 }, step: 1, big: 5 },
  Volt: { from: 8, to: 16, marks: { 8: 8, 10: 10, 12: 12, 14: 14, 16: 16 }, step: 0.5, big: 1 },
};
const START = (222 * Math.PI) / 180,
  SWEEP = (225 * Math.PI) / 180;
/** Angle of a value, counter-clockwise from the right, in radians. */
export const dialAngle = (name, v) => START - (Math.min(1, Math.max(0, (v - DIALS[name].from) / (DIALS[name].to - DIALS[name].from)))) * SWEEP;

function gauge(name, p) {
  const { from, to, marks, step, big } = DIALS[name];
  const at = (v, r) => [Math.cos(dialAngle(name, v)) * r, -Math.sin(dialAngle(name, v)) * r];
  for (let v = from; v <= to + 1e-6; v += step) {
    const main = Math.abs(v / big - Math.round(v / big)) < 1e-6;
    p.line([at(v, main ? 22.6 : 24.2), at(v, 27)], main ? 0.75 : 0.35);
  }
  for (const [t, v] of Object.entries(marks)) {
    const [x, y] = at(v, 18.2);
    p.text(t.replace("-", "−"), x, y, 5.2, { weight: 500 });
  }
}

const knobRing = (p) => {
  for (let j = 0; j <= 10; j++) {
    const a = (0.75 + (j / 10) * 1.5) * Math.PI;
    p.line([[Math.cos(a) * 18.4, Math.sin(a) * 18.4], [Math.cos(a) * 19.6, Math.sin(a) * 19.6]], j % 5 ? 0.3 : 0.55);
  }
};

const draw = {
  Boost(p) {
    gauge("Boost", p);
    p.text("psi", 0, -9.5, 4, { weight: 500 });
    p.text("BOOST", 12, 16.5, 3, { weight: 500 });
  },
  TurboSpeed(p) {
    gauge("TurboSpeed", p);
    p.text("x10kRPM", 0, -9.5, 3, { weight: 500 });
    p.text("TURBO", 12, 14.6, 3, { weight: 500 });
    p.text("SPEED", 12, 18, 3, { weight: 500 });
  },
  Volt(p) {
    gauge("Volt", p);
    p.text("V", 0, -9.5, 4, { weight: 500 });
    p.line([[9.6, -2], [14.4, -2], [14.4, 1.6], [9.6, 1.6]], 0.4, WHITE, true);
    for (const x of [10.6, 13.4]) p.line([[x, -2], [x, -2.8]], 0.7);
    p.line([[10.2, -0.2], [11.2, -0.2]], 0.35);
    p.line([[12.8, -0.2], [13.8, -0.2]], 0.35), p.line([[13.3, -0.7], [13.3, 0.3]], 0.35);
    p.text("VOLT", 12, 16.5, 3, { weight: 500 });
  },
  Fan(p) {
    knobRing(p);
    for (let k = 0; k < 4; k++) {
      const a = (k * TAU) / 4 + 0.4;
      p.c.beginPath();
      p.c.ellipse(Math.cos(a) * 1.6, -10.4 + Math.sin(a) * 1.6, 1.5, 0.75, a + 0.5, 0, TAU);
      p.c.fillStyle = WHITE;
      p.c.fill();
    }
    p.text("PUSH", 0, -4.9, 2.3);
    p.text("A/C", 0, -1, 4.6);
    p.dot(0, 5, 0.9, AMBER);
    p.text("−", -13.4, 1.5, 4.4);
    p.text("+", 13.4, 1.5, 4.4);
    p.text("AUTO", -8.6, 9, 3.2);
    p.text("OFF", -6.4, 13.4, 3.2);
    p.dot(-14.6, 11.4, 0.75, RED);
  },
  Temp(p) {
    knobRing(p);
    p.text("75", 0, -14, 3.4);
    p.text("TEMP", 0, -8.7, 2.9);
    p.text("PUSH", 0, -4.6, 2.3);
    p.text("60", -12.4, 10.4, 3.4);
    p.text("90", 12.4, 10.4, 3.4);
    for (const s of [-1, 1]) {
      const x = s * 5.2;
      p.line([[x - 3.6, 2.6], [x - 3, 0.4], [x - 1.6, -1.6], [x + 1.4, -1.6], [x + 3, 0.6], [x + 3.6, 2.6]], 0.45);
      p.arc(x, 1, 1.1, 0.6, 5.4, 0.45);
    }
    p.dot(5.2, 7.4, 0.9, AMBER);
    p.dot(-14.4, 13, 0.75, "#58b2ff");
    p.dot(14.4, 13, 0.75, RED);
  },
  Mode(p) {
    knobRing(p);
    for (const [a, k] of [[-2.75, 0], [-2.0, 1], [-1.15, 2], [-0.4, 3]]) {
      const x = Math.cos(a) * 13,
        y = Math.sin(a) * 13;
      p.person(x - 1, y, 0.85);
      if (k < 2) p.arrow(x - 4.4, y - 1.6, x - 2.2, y - 1.6, 0.35);
      if (k > 0) p.arrow(x + 3.4, y - 1, x + 3.4, y + 2.4, 0.35);
    }
    p.line([[-3.4, -1.6], [3.4, -1.6], [2.7, 2.8], [-2.7, 2.8]], 0.45, WHITE, true);
    for (const x of [-1.5, 0, 1.5]) p.line([[x, 4], [x - 0.4, 2.8], [x + 0.4, 1.6], [x, 0.2]], 0.35);
    p.text("PUSH", 0, -4.4, 2.3);
    p.dot(0, 7.2, 0.9, AMBER);
    p.text("AUTO", -8.4, 12, 3);
  },
  Shift(p) {
    const y = 4.4;
    for (const [k, x] of [-7.8, -2.6, 2.6].entries()) {
      p.line([[x, -y], [x, y]], 0.75);
      p.text(String(2 * k + 1), x, -7.6, 4.6);
      p.text(String(2 * k + 2), x, 7.7, 4.6);
    }
    p.line([[-7.8, 0], [7.8, 0], [7.8, y]], 0.75);
    p.text("R", 7.8, 7.7, 4.6);
  },
  Start(p) {
    p.text("START", 0, -4.2, 5);
    p.text("ENGINE", 0, 0, 2.7);
    p.text("STOP", 0, 4.4, 5);
  },
  Sport(p) {
    for (const x of [-3.2, 3.2]) {
      p.line([[x - 1.8, -6.4], [x - 1.8, 1.2]], 1);
      p.line([[x + 1.8, -6.4], [x + 1.8, 1.2]], 1);
      p.line([[x - 1.8, -2.6], [x + 1.8, -2.6]], 1);
    }
    p.text("S-MODE", 0, 6, 3.2);
  },
  Hazard(p) {
    p.line([[0, -5.6], [6, 4.8], [-6, 4.8]], 0.9, RED, true);
    p.line([[0, -2.4], [3, 2.9], [-3, 2.9]], 0.6, RED, true);
  },
  Volume(p) {
    p.arc(-11, 0, 1.6, -0.95, 4.1, 0.5);
    p.line([[-11, -2.2], [-11, -0.2]], 0.5);
    p.text("VOL", 11, 0, 3);
  },
  Tune(p) {
    p.text("TUNE·", -12, -1.8, 2.7);
    p.text("SCROLL", -12, 1.6, 2.7);
    p.text("PUSH", 12, -1.8, 2.7);
    p.text("SOUND", 12, 1.6, 2.7);
  },
  Key0(p) {
    p.dot(-3.4, 0, 1);
    p.rays(-3.4, 0, 1.5, 2);
    p.line([[-0.9, 1.8], [0.9, -1.8]], 0.35);
    p.arc(3.4, 0, 1.4, 0.7, 5, 0.6);
  },
  Key1(p) {
    p.line([[-2.6, -1.3], [-2.6, 1.3]], 0.6), p.play(-0.6, 0, 1.4, -1), p.play(1.7, 0, 1.4, -1);
  },
  Key2(p) {
    p.play(-1.7, 0, 1.4), p.play(0.6, 0, 1.4), p.line([[2.6, -1.3], [2.6, 1.3]], 0.6);
  },
  Key3: (p) => p.text("AUDIO", 0, 0, 3.1),
  Key4: (p) => p.text("MENU", 0, 0, 3.1),
  Key5: (p) => p.text("MAP", 0, 0, 3.1),
  Key6: (p) => p.text("CAMERA", 0, 0, 3.1),
  Key7(p) {
    p.text("BACK", 2.4, 0, 3.1);
    p.line([[-6.6, -1.1], [-4.4, -1.1], [-3.8, 0], [-4.4, 1.2], [-6, 1.2]], 0.45);
    p.play(-7, -1.1, 0.8, -1);
  },
  HeatL: (p) => heater(p, -1),
  HeatR: (p) => heater(p, 1),
  Traction(p) {
    p.car(0, -1.6, 1.15);
  },
  USB(p) {
    for (const [x, t] of [[-15.6, "1"], [16, "2"]]) {
      p.text(t, x + 4.6, 0, 3.4);
      p.line([[x - 3, 0], [x + 2, 0]], 0.4);
      p.play(x + 2, 0, 0.8), p.dot(x - 3, 0, 0.75);
      p.line([[x - 1.6, 0], [x - 0.6, -1.4], [x + 0.6, -1.4]], 0.35), p.line([[x - 1, 0], [x, 1.4], [x + 0.9, 1.4]], 0.35);
    }
  },
  Esc(p) {
    p.car(0, -4.6, 1);
    p.text("OFF", 0, 6, 3.8);
  },
  Trunk(p) {
    p.line([[-4.6, 2.4], [-4, 0], [-1.6, -0.6], [0, -2.4], [2.6, -2.4], [4.4, -0.4], [4.6, 2.4]], 0.6);
    p.line([[2.6, -2.4], [5.2, -4.2]], 0.6);
    for (const x of [-2.6, 2.6]) p.arc(x, 2.6, 0.9, 0, TAU, 0.5);
  },
  Window(p) {
    p.line([[-4, 3], [-4, 0], [-1.4, -3.4], [3.6, -3.4], [3.6, 3]], 0.6, WHITE, true);
    p.line([[-0.2, -2], [-0.2, 1.8]], 0.4);
    p.fill([[-1.2, 1], [0.8, 1], [-0.2, 2.3]]), p.fill([[-1.2, -1.2], [0.8, -1.2], [-0.2, -2.5]]);
  },
  Lock(p) {
    for (const x of [-3.6, 3.6]) {
      p.fill([[x - 1.6, -0.3], [x + 1.6, -0.3], [x + 1.6, 2.4], [x - 1.6, 2.4]]);
      p.line(x < 0 ? [[x - 1, -0.3], [x - 1, -2], [x + 1, -2], [x + 1, -0.3]] : [[x - 1, -0.3], [x - 1, -2], [x + 1, -2.4], [x + 1.5, -1.6]], 0.5);
    }
  },
  Mirror(p) {
    p.line([[-3.4, -1.6], [2.6, -2], [2.6, 1.4], [-2.6, 1.8]], 0.55, WHITE, true);
  },
  Lights(p) {
    for (const [x, on] of [[-9.6, 0], [-3, 1], [3.6, 2]]) {
      p.dot(x, 0, 0.95);
      p.rays(x, 0, 1.5, 2.2);
      if (on === 0) p.text("OFF", x, 4.2, 2.3);
      if (on === 1) p.text("AUTO", x, 4.2, 2.3);
      if (on === 2) p.text("ON", x, 4.2, 2.3);
    }
    p.text("○", 10.4, 0, 3.4);
  },
  Wipers(p) {
    for (const [k, t] of ["MIST", "OFF", "AUTO", "LO", "HI"].entries()) p.text(t, -12.2 + k * 6.2, 3, 2.3);
    p.line([[-4, 0.6], [0.8, -4.2]], 0.5);
    p.arc(-4, 0.6, 5.6, -1.5, -0.15, 0.4);
  },
  // Printed around the rocker pads that cabin_wheel.py models at the middle of the cell
  WheelL(p) {
    frame(p, -1);
    p.text("−", -13.5, -13.6, 5.4);
    p.fill([[-3.6, -15], [-1.6, -15], [1, -17], [1, -10.4], [-1.6, -12.4], [-3.6, -12.4]]);
    p.text("+", 13.5, -13.6, 5.4);
    p.text("OK", 0, -8.8, 3.4);
    p.line([[-20.4, 13], [-20.4, 16.4]], 0.6), p.play(-18, 14.7, 1.8, -1), p.play(-15, 14.7, 1.8, -1);
    p.play(-2, 14.7, 1.8), p.play(1, 14.7, 1.8), p.line([[3.4, 13], [3.4, 16.4]], 0.6);
    for (const y of [12.8, 14.7, 16.6]) p.line([[13, y], [18, y]], 0.6), p.dot(11.4, y, 0.45);
  },
  WheelR(p) {
    frame(p, 1);
    p.car(16.5, -14.6, 0.95);
    p.text("RES+", 0, -11, 3.4);
    p.text("CANCEL", 0, 0, 2.5, { width: 12 });
    p.text("SET−", 0, 11.2, 3.4);
    p.arc(-16, 14.6, 1.1, 0, TAU, 0.8), p.line([[-13.6, 13], [-12.8, 14.6], [-13.6, 16.2]], 0.45), p.line([[-12, 12.4], [-11, 14.6], [-12, 16.8]], 0.45);
    p.arc(2, 15.4, 4, 1.75, 2.95, 1);
    p.dot(-1.7, 15.8, 0.95), p.dot(1.5, 19.1, 0.95);
    p.car(16, 14, 0.75);
  },
};
function heater(p, s) {
  p.text("HI", 0, -14, 3.6, { weight: 500 });
  p.seat(0, 0, 1.15);
  p.play(s * 8, 0, 1.3, s);
  p.text("LO", 0, 14, 3.6, { weight: 500 });
  p.line([[-1.8, -10.6], [1.8, -10.6]], 0.5, AMBER);
  p.line([[-1.8, 10.6], [1.8, 10.6]], 0.5, "#454b50");
}
/** Fine line around the switch field, as on the real gloss panel. */
function frame(p, s) {
  p.line([[-s * 26, -18], [s * 20, -18.6], [s * 26, 8], [s * 23, 19.4], [-s * 24, 19.4]], 0.18, "#7d878d");
}

/** Paints the sheet and gives the label nodes one unlit material. Returns a dispose function. */
export function labels(root, renderer) {
  const home = root.getObjectByName("CabinLabels");
  const { sheet, cells } = home.userData;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = sheet;
  const c = canvas.getContext("2d");
  for (const [name, [x, y, w, h, scale]] of Object.entries(cells)) {
    c.save();
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
    c.translate(x + w / 2, y + h / 2);
    c.scale(scale, scale);
    draw[name](pen(c));
    c.restore();
  }
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.premultiplyAlpha = true;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const material = new T.MeshBasicMaterial({
    name: "Mat_Interior_Labels",
    map,
    color: 0xd2d2d2,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const nodes = ["CabinLabels", "WheelLabels", "ShiftLabel"].map((n) => root.getObjectByName(n));
  for (const o of nodes) {
    o.material.dispose();
    o.material = material;
  }
  return {
    nodes,
    dispose() {
      map.dispose();
      material.dispose();
    },
  };
}
