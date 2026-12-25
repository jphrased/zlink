/**
 * 30-second system health check (Garage). Measures the four links a drive depends on and grades
 * each pass / warn / fail. Grading is pure so the tests and the screen agree.
 */
export type HealthGrade = 'pass' | 'warn' | 'fail' | 'skip';
export type HealthItem = { id: 'adapter' | 'pidRate' | 'imu' | 'watch'; label: string; value: string; grade: HealthGrade; hint: string };
export type HealthRaw = { adapterMs: number[] | null; hz: number[]; imuLearned: number | null; watchMs: (number | null)[] | null };

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };

export function gradeHealth(r: HealthRaw): HealthItem[] {
  const out: HealthItem[] = [];
  if (!r.adapterMs || !r.adapterMs.length) out.push({ id: 'adapter', label: 'Bluetooth adapter latency', value: '--', grade: 'skip', hint: 'Connect the adapter first.' });
  else {
    const m = median(r.adapterMs);
    out.push({ id: 'adapter', label: 'Bluetooth adapter latency', value: `${Math.round(m)} ms`, grade: m <= 120 ? 'pass' : m <= 250 ? 'warn' : 'fail',
      hint: m <= 120 ? 'Quick replies.' : 'Slow replies: move the phone closer, or use an STN adapter (OBDLink).' });
  }
  const hz = r.hz.filter((x) => x > 0);
  if (!hz.length) out.push({ id: 'pidRate', label: 'Fast-channel update rate', value: '--', grade: 'skip', hint: 'Needs a live connection.' });
  else {
    const m = hz.reduce((a, b) => a + b, 0) / hz.length;
    out.push({ id: 'pidRate', label: 'Fast-channel update rate', value: `${m.toFixed(1)} Hz`, grade: m >= 8 ? 'pass' : m >= 4 ? 'warn' : 'fail',
      hint: m >= 8 ? 'Smooth gauges and shift cues.' : 'Low rate: shift cues and drag timing get coarse. Fewer custom channels help.' });
  }
  if (r.imuLearned == null) out.push({ id: 'imu', label: 'Phone orientation lock', value: '--', grade: 'skip', hint: 'Needs a live connection.' });
  else {
    const p = Math.round(r.imuLearned * 100);
    out.push({ id: 'imu', label: 'Phone orientation lock', value: `${p}%`, grade: p >= 80 ? 'pass' : p >= 40 ? 'warn' : 'fail',
      hint: p >= 80 ? 'Launch timing and phone-only shift detection know which way is forward.' : 'Still learning which way is forward: drive a few speed changes, or zero the G-sensor while parked.' });
  }
  if (!r.watchMs) out.push({ id: 'watch', label: 'Galaxy Watch round trip', value: '--', grade: 'skip', hint: 'Watch companion is off.' });
  else {
    const ok = r.watchMs.filter((x): x is number => x != null);
    if (!ok.length) out.push({ id: 'watch', label: 'Galaxy Watch round trip', value: 'no reply', grade: 'fail', hint: 'The watch app did not answer. Open ZLink on the watch and check the Bluetooth link.' });
    else {
      const m = median(ok), lost = r.watchMs.length - ok.length;
      out.push({ id: 'watch', label: 'Galaxy Watch round trip', value: `${Math.round(m)} ms${lost ? ` · ${lost} lost` : ''}`, grade: m <= 300 && !lost ? 'pass' : m <= 800 ? 'warn' : 'fail',
        hint: m <= 300 ? 'Buzzes land on time.' : 'Slow link: buzzes may arrive late. Keep the phone and watch on the same side of the car.' });
    }
  }
  return out;
}

export type HealthDeps = {
  adapterPing: (() => Promise<number | null>) | null; // one ATRV round trip in ms
  hz: () => number; imuLearned: () => number | null;
  watchPing: (() => Promise<number | null>) | null;
  sleep?: (ms: number) => Promise<void>;
};

/** Runs for about 30 s: an adapter ping every 3 s, rate samples every second, three watch pings. */
export async function runHealthCheck(d: HealthDeps, onProgress?: (frac: number) => void, seconds = 30): Promise<HealthItem[]> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const raw: HealthRaw = { adapterMs: d.adapterPing ? [] : null, hz: [], imuLearned: null, watchMs: d.watchPing ? [] : null };
  for (let s = 0; s < seconds; s++) {
    if (d.adapterPing && s % 3 === 0) { const ms = await d.adapterPing(); if (ms != null) raw.adapterMs!.push(ms); }
    if (d.watchPing && s % 10 === 1) raw.watchMs!.push(await d.watchPing());
    raw.hz.push(d.hz());
    onProgress?.((s + 1) / seconds);
    await sleep(1000);
  }
  raw.imuLearned = d.imuLearned();
  if (raw.adapterMs && !raw.adapterMs.length) raw.adapterMs = null;
  return gradeHealth(raw);
}
