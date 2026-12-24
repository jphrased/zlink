/* ZLink signature sounds: original synthesis in Tone.js, no samples.
 * Three characters (titanium, midnight, machine) x nine sounds. All melodic ones share the ZLink motif D-A-E
 * (two stacked fifths). render.mjs plays this offline in Chromium; master.py trims, levels and checks. */
const D3 = 146.83, D4 = 293.66, A4 = 440, D5 = 587.33, Fs5 = 739.99, A5 = 880, D6 = 1174.66, E6 = 1318.51;

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/* ---- building blocks ---- */
const gain = (o, g) => new Tone.Gain(g).connect(o);
const filt = (o, type, f, q = 0.8) => new Tone.Filter({ type, frequency: f, Q: q, rolloff: -12 }).connect(o);

// one enveloped oscillator; `to` glides the pitch over `glide` seconds
function tone(o, t, f, len, amp, { type = 'sine', attack = 0.002, to, glide = len, hold = 0, detune = 0, pan = 0 } = {}) {
  const g = new Tone.Gain(0).connect(pan ? new Tone.Panner(pan).connect(o) : o);
  const osc = new Tone.Oscillator({ type, frequency: f, detune }).connect(g);
  if (to) { osc.frequency.setValueAtTime(f, t); osc.frequency.exponentialRampToValueAtTime(to, t + glide); }
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + attack);
  if (hold) g.gain.setValueAtTime(amp, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(amp * 0.001, t + attack + hold + len);
  osc.start(t).stop(t + attack + hold + len + 0.02);
}
// struck metal bar: inharmonic partials of a free bar, upper ones die first
function bar(o, t, f, len, amp, bright = 1, pan = 0) {
  [[1, 1, 1], [2.756, 0.34 * bright, 0.5], [5.404, 0.16 * bright, 0.25], [8.933, 0.06 * bright, 0.12]]
    .forEach(([r, a, d]) => f * r < 15000 && tone(o, t, f * r, len * d, amp * a, { attack: 0.0012, pan }));
}
// warm electric key: sine carrier with a soft FM bite
function key(o, t, f, len, amp, idx = 2.2, pan = 0) {
  const g = new Tone.Gain(0).connect(pan ? new Tone.Panner(pan).connect(o) : o);
  const s = new Tone.FMOscillator({ frequency: f, type: 'sine', modulationType: 'sine', harmonicity: 1, modulationIndex: idx }).connect(g);
  s.modulationIndex.setValueAtTime(idx, t); s.modulationIndex.exponentialRampToValueAtTime(0.12, t + len * 0.55);
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.006); g.gain.exponentialRampToValueAtTime(amp * 0.001, t + len);
  s.start(t).stop(t + len + 0.02);
}
// filtered noise with an envelope; band can sweep
function hiss(o, t, len, amp, { type = 'bandpass', f = 2000, to, q = 1, attack = 0.001, color = 'white', swell = false } = {}) {
  const g = new Tone.Gain(0).connect(o), fl = new Tone.Filter({ type, frequency: f, Q: q }).connect(g);
  const n = new Tone.Noise({ type: color, playbackRate: 0.9 + rnd() * 0.2 }).connect(fl);
  if (to) { fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(to, t + len); }
  g.gain.setValueAtTime(0.0001, t);
  if (swell) { g.gain.setValueAtTime(amp * 0.03, t); g.gain.exponentialRampToValueAtTime(amp, t + len * 0.94); g.gain.linearRampToValueAtTime(0, t + len); }
  else { g.gain.linearRampToValueAtTime(amp, t + attack); g.gain.exponentialRampToValueAtTime(amp * 0.001, t + len); }
  n.start(t).stop(t + len + 0.01);
}
// machined click: noise tick ringing two body resonances
function click(o, t, f, amp, len = 0.02, body = 0.5) {
  hiss(o, t, 0.007, amp * 0.32, { type: 'highpass', f: 3000, attack: 0.0006 });
  hiss(o, t, len, amp * 1.6, { f, q: 6, attack: 0.0005 });
  tone(o, t, f * 0.52, len * 1.3, amp * body, { attack: 0.0006, to: f * 0.42 });
}
// small deterministic room, returned as a send
function room(o, secs, wet, bright = 6000) {
  const sr = Tone.getContext().sampleRate, n = Math.floor(sr * secs), ch = [0, 1].map(() => {
    const a = new Float32Array(n); let lp = 0; const k = Math.exp(-2 * Math.PI * bright / sr);
    for (let i = 0; i < n; i++) { lp = lp * k + (rnd() * 2 - 1) * (1 - k); a[i] = lp * Math.pow(1 - i / n, 2) * Math.exp(-4.5 * i / n); }
    return a;
  });
  const c = new Tone.Convolver({ url: Tone.ToneAudioBuffer.fromArray(ch), normalize: true }).connect(gain(o, wet));
  const bus = new Tone.Gain(1).connect(o); bus.connect(c); return bus;
}
// analog-style stack through one closing/opening low-pass
function stack(o, t, freqs, amp, { attack, hold = 0, rel, f0, f1, sweep = attack, type = 'sawtooth', glideFrom, q = 1.2 }) {
  const g = new Tone.Gain(0).connect(o), fl = new Tone.Filter({ type: 'lowpass', frequency: f0, Q: q, rolloff: -24 }).connect(g);
  fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(f1, t + sweep);
  fl.frequency.exponentialRampToValueAtTime(Math.max(200, f0), t + sweep + rel);
  g.gain.setValueAtTime(amp * 0.04, t); g.gain.exponentialRampToValueAtTime(amp, t + attack);
  g.gain.setValueAtTime(amp, t + attack + hold); g.gain.exponentialRampToValueAtTime(amp * 0.001, t + attack + hold + rel);
  for (const f of freqs) for (const d of [-7, 6]) {
    const os = new Tone.Oscillator({ type, frequency: f, detune: d }).connect(new Tone.Panner(d / 14).connect(fl));
    if (glideFrom) { os.frequency.setValueAtTime(f * glideFrom, t); os.frequency.exponentialRampToValueAtTime(f, t + attack); }
    os.start(t).stop(t + attack + hold + rel + 0.02);
  }
}

/* ---- lengths in seconds (inside the ranges in Jay's spec, section 23) ---- */
const LEN = { ignition: 1.5, handshake: 0.4, precision: 0.05, selector: 0.17, shift: 0.14, resolution: 1.9, reveal: 0.7, detent: 0.02, attention: 0.95, sync: 0.6 };

const SETS = {
  titanium: {
    sync(o) { const r = room(o, 0.4, 0.45, 7000); bar(r, 0, A5 / 2, 0.4, 0.22, 0.35, -0.2); bar(r, 0.13, D5, 0.44, 0.24, 0.3, 0.2); },
    ignition(o) {
      const r = room(o, 0.7, 0.5, 9000);
      stack(gain(r, 0.5), 0, [D4, A4], 0.16, { attack: 0.82, rel: 0.25, f0: 300, f1: 5200, glideFrom: 0.5, type: 'triangle' });
      hiss(r, 0.1, 0.76, 0.12, { f: 1500, to: 9000, q: 1.4, swell: true });
      tone(r, 0.86, D3, 0.5, 0.4); tone(r, 0.86, D4, 0.5, 0.2);
      bar(r, 0.86, D5, 0.62, 0.34, 0.9, -0.25); bar(r, 0.90, A5, 0.58, 0.26, 0.8, 0.25); bar(r, 0.94, E6, 0.52, 0.2, 0.6);
    },
    handshake(o) { const r = room(o, 0.25, 0.3, 9000); bar(r, 0, D5, 0.2, 0.4, 0.7, -0.15); bar(r, 0.09, A5, 0.2, 0.38, 0.6, 0.15); bar(r, 0.18, E6, 0.22, 0.34, 0.5); },
    precision(o) { hiss(o, 0, 0.006, 0.18, { type: 'highpass', f: 5000, attack: 0.0004 }); bar(o, 0, 1760, 0.045, 0.4, 0.7); },
    selector(o) { bar(o, 0, 1174, 0.06, 0.3, 1); hiss(o, 0, 0.008, 0.2, { type: 'highpass', f: 4500 }); bar(o, 0.06, 1760, 0.11, 0.42, 1); hiss(o, 0.06, 0.008, 0.25, { type: 'highpass', f: 4500 }); },
    shift(o) { tone(o, 0, 220, 0.1, 0.5, { to: 165 }); bar(o, 0, A5, 0.12, 0.34, 1.1); },
    resolution(o) {
      const r = room(o, 1.1, 0.55, 7000);
      [[0, D4, -0.3], [0.16, A4, 0.3], [0.32, E6 / 2, -0.15], [0.5, Fs5, 0.2]].forEach(([t, f, p]) => bar(r, t, f, 1.15, 0.27, 0.5, p));
      tone(r, 0.5, D3, 1.2, 0.17, { attack: 0.02 }); bar(r, 0.68, D6, 1.0, 0.12, 0.3);
    },
    reveal(o) { const r = room(o, 0.35, 0.4, 9000); hiss(r, 0, 0.5, 0.3, { f: 700, to: 6500, q: 2.2, swell: true }); tone(r, 0, D4, 0.3, 0.14, { attack: 0.25, to: D5, glide: 0.48 }); bar(r, 0.48, A5, 0.2, 0.2, 0.8); },
    detent(o) { bar(o, 0, 2637, 0.016, 0.4, 0.5); hiss(o, 0, 0.004, 0.16, { type: 'highpass', f: 6000, attack: 0.0004 }); },
    attention(o) { const r = room(o, 0.2, 0.18, 8000); for (const t of [0, 0.44]) { for (const [d, f] of [[0, E6], [0.15, 987.77]]) { tone(r, t + d, f, 0.07, 0.34, { attack: 0.004, hold: 0.09 }); tone(r, t + d, f * 2.756, 0.08, 0.1, { attack: 0.003, hold: 0.04 }); tone(r, t + d, f / 2, 0.07, 0.18, { attack: 0.004, hold: 0.09 }); } } },
  },
  midnight: {
    sync(o) { const r = room(o, 0.4, 0.45, 4000); key(r, 0, A4, 0.4, 0.26, 1.2, -0.2); key(r, 0.13, D5, 0.44, 0.26, 1, 0.2); },
    ignition(o) {
      const r = room(o, 0.8, 0.5, 4500);
      stack(r, 0, [D3, D4, A4], 0.17, { attack: 0.85, hold: 0.04, rel: 0.6, f0: 220, f1: 4200, glideFrom: 0.75 });
      tone(r, 0, D3 / 2, 0.6, 0.12, { attack: 0.8 });
      key(r, 0.84, D5, 0.62, 0.24, 1.8, -0.3); key(r, 0.90, A5, 0.58, 0.19, 1.4, 0.3); key(r, 0.96, E6, 0.52, 0.14, 1);
    },
    handshake(o) { const r = room(o, 0.25, 0.3, 4500); key(r, 0, D4, 0.22, 0.45, 2.4, -0.2); key(r, 0.1, A4, 0.22, 0.42, 2.2, 0.2); key(r, 0.2, E6 / 2, 0.2, 0.42, 2); },
    precision(o) { tone(o, 0, 720, 0.045, 0.5, { to: 520, attack: 0.0015 }); hiss(o, 0, 0.012, 0.12, { f: 2200, q: 0.8 }); },
    selector(o) { key(o, 0, 330, 0.08, 0.4, 3); tone(o, 0, 150, 0.06, 0.4, { to: 95 }); key(o, 0.07, 494, 0.1, 0.45, 3); },
    shift(o) { tone(o, 0, 180, 0.12, 0.3, { to: 90 }); key(o, 0, D5, 0.13, 0.45, 3.5); },
    resolution(o) {
      const r = room(o, 1.2, 0.55, 4500);
      stack(r, 0, [D3, A4 / 2, Fs5 / 2], 0.13, { attack: 0.3, hold: 0.45, rel: 1.05, f0: 260, f1: 1700, sweep: 0.5 });
      [[0, D4, -0.25], [0.18, A4, 0.25], [0.36, E6 / 2, -0.1], [0.56, Fs5, 0.1]].forEach(([t, f, p]) => key(r, t, f, 1.25, 0.25, 1.8, p));
    },
    reveal(o) { const r = room(o, 0.35, 0.4, 4500); stack(r, 0, [D3, D4], 0.22, { attack: 0.34, rel: 0.3, f0: 180, f1: 2600, glideFrom: 0.75 }); hiss(r, 0, 0.6, 0.16, { f: 400, to: 2400, q: 1, attack: 0.3, color: 'pink' }); },
    detent(o) { tone(o, 0, 980, 0.016, 0.5, { to: 700, attack: 0.001 }); },
    attention(o) { const r = room(o, 0.2, 0.18, 5000); for (const t of [0, 0.44]) stack(r, t, [D5, A5], 0.3, { attack: 0.012, hold: 0.16, rel: 0.1, f0: 1800, f1: 4200, type: 'square' }), tone(r, t, D4, 0.1, 0.25, { attack: 0.01, hold: 0.16 }); },
  },
  machine: {
    sync(o) { const r = room(o, 0.3, 0.35, 6000); hiss(r, 0, 0.2, 0.16, { f: 900, to: 2600, q: 5, swell: true }); click(r, 0.19, 1500, 0.16, 0.02, 0.3); bar(r, 0.2, D5, 0.36, 0.22, 0.6); bar(r, 0.2, A5, 0.3, 0.1, 0.5); },
    ignition(o) {
      const r = room(o, 0.5, 0.35, 7000);
      click(r, 0, 1500, 0.22, 0.03); // relay, then a turbine spooling
      hiss(r, 0.06, 0.86, 0.34, { f: 380, to: 4200, q: 5, swell: true });
      hiss(r, 0.06, 0.86, 0.12, { f: 1100, to: 9500, q: 9, swell: true });
      stack(r, 0.05, [D3 * 2], 0.12, { attack: 0.8, rel: 0.12, f0: 400, f1: 3500, glideFrom: 0.25 });
      click(r, 0.93, 900, 0.5, 0.05, 1); tone(r, 0.93, 146, 0.3, 0.34, { to: 73.4 });
      bar(r, 0.95, D5, 0.5, 0.34, 1.1, -0.2); bar(r, 0.95, A5, 0.5, 0.28, 1, 0.2); bar(r, 0.95, E6, 0.45, 0.18, 0.8);
    },
    handshake(o) { const r = room(o, 0.18, 0.2, 7000); click(r, 0, 1700, 0.4, 0.025); bar(r, 0.012, D5, 0.16, 0.26, 1.2); click(r, 0.11, 2100, 0.4, 0.025); bar(r, 0.122, A5, 0.2, 0.28, 1.2); bar(r, 0.2, E6, 0.18, 0.2, 0.8); },
    precision(o) { click(o, 0, 2300, 0.5, 0.018, 0.4); click(o, 0.022, 3000, 0.16, 0.012, 0.2); },
    selector(o) { click(o, 0, 1300, 0.4, 0.03, 0.7); hiss(o, 0.02, 0.05, 0.1, { f: 2600, to: 1500, q: 3 }); click(o, 0.075, 850, 0.7, 0.05, 1.1); tone(o, 0.075, 150, 0.08, 0.5, { to: 80 }); },
    shift(o) { click(o, 0, 700, 0.6, 0.04, 1); tone(o, 0, 150, 0.11, 0.45, { to: 75 }); bar(o, 0, A5, 0.09, 0.22, 1); click(o, 0.045, 1600, 0.35, 0.025); },
    resolution(o) {
      const r = room(o, 0.9, 0.45, 5500);
      hiss(r, 0, 0.7, 0.24, { f: 3200, to: 260, q: 4, attack: 0.05 }); // turbine winding down
      click(r, 0.42, 900, 0.3, 0.04, 0.9); tone(r, 0.42, D3, 1.2, 0.18, { attack: 0.01 });
      [[0.42, D4], [0.54, A4], [0.66, E6 / 2], [0.8, Fs5]].forEach(([t, f], i) => bar(r, t, f, 1.05, 0.25, 0.7, i % 2 ? 0.25 : -0.25));
    },
    reveal(o) { const r = room(o, 0.25, 0.3, 7000); hiss(r, 0, 0.52, 0.4, { f: 500, to: 3000, q: 5, swell: true }); for (let i = 0; i < 7; i++) click(r, 0.05 + i * 0.062, 1500 + i * 170, 0.07 + i * 0.012, 0.012, 0.3); click(r, 0.53, 1000, 0.4, 0.05, 1); },
    detent(o) { click(o, 0, 3200, 0.5, 0.01, 0.3); },
    attention(o) { const r = room(o, 0.15, 0.15, 7000); for (const t of [0, 0.42]) for (const d of [0, 0.12, 0.24].slice(0, 2)) { stack(r, t + d, [A5, A5 * 1.5], 0.3, { attack: 0.005, hold: 0.05, rel: 0.05, f0: 2500, f1: 5200, sweep: 0.02, type: 'square' }); click(r, t + d, 1500, 0.2, 0.02); } },
  },
};

window.renderOne = async (set, name) => {
  seed = 7 + name.length * 31 + set.length;
  const buf = await Tone.Offline(() => { SETS[set][name](new Tone.Gain(1).toDestination()); }, LEN[name] + 0.02, 2, 48000);
  const l = buf.getChannelData(0), r = buf.getChannelData(1), out = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { out[2 * i] = l[i]; out[2 * i + 1] = r[i]; }
  let s = ''; const b = new Uint8Array(out.buffer); for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
};
window.LIST = Object.keys(SETS).flatMap((s) => Object.keys(LEN).map((n) => [s, n, LEN[n]]));
