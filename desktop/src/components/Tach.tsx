/**
 * Tapered motorsport tach bar, linear 0–7,000 rpm (telemetry-core RPM_SCALE_MAX) with numbered ticks 1–7.
 * Lit segments ramp from off-white into the accent over the last 1,500 rpm before the shift target, then
 * turn red past it. The shift target is its own thin marker; the peak-hold marker shows the highest
 * recorded rpm of the last 2 s. Same geometry as the phone's tach (src/screens/cockpit/parts.tsx).
 */
import { RPM_SCALE_MAX, tachSegments } from '@core/cockpit/replayModel';

const N = 42;
export function Tach({ rpm, peak, target, accent }: { rpm: number | null; peak: number | null; target: number; accent: string }) {
  const W = 300, H = 30, top = 2, segs = tachSegments(rpm, N, target);
  const gap = 1.6, sw = (W - gap * (N - 1)) / N;
  const hAt = (x: number) => 6 + (x / W) * 10; // taper: 6 px tall at 0 rpm, 16 px at 7,000
  const X = (r: number) => (Math.max(0, Math.min(RPM_SCALE_MAX, r)) / RPM_SCALE_MAX) * W;
  const base = top + 16;
  return (
    <svg className="tach" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label={`Tach ${rpm == null ? 'no reading' : Math.round(rpm)} rpm, shift marker ${target}`}>
      <rect x={X(6800)} y={top - 1} width={W - X(6800)} height={18} fill="#FF4D4F" opacity={0.08} />
      {segs.map((s, i) => {
        const x = i * (sw + gap), h = hAt(x + sw);
        const fill = !s.lit ? 'rgba(255,255,255,0.07)' : s.zone === 'over' ? '#FF4D4F' : s.zone === 'near' ? accent : '#E6E8EC';
        return <rect key={i} x={x} y={base - h} width={sw} height={h} rx={0.8} fill={fill} opacity={s.lit && s.zone === 'near' ? 0.55 + 0.45 * s.ramp : 1} />;
      })}
      <rect x={X(target) - 1} y={top - 2} width={2} height={20} fill={accent} />
      {peak != null && peak > 300 && <rect x={X(peak) - 0.75} y={base - hAt(X(peak)) - 2} width={1.5} height={hAt(X(peak)) + 2} fill="#fff" opacity={0.9} />}
      {[1, 2, 3, 4, 5, 6, 7].map((k) => (
        <g key={k}>
          <rect x={X(k * 1000) - 0.5} y={base + 1} width={1} height={3} fill="#8E95A2" />
          <text x={Math.min(W - 3, X(k * 1000))} y={H - 1} textAnchor={k === 7 ? 'end' : 'middle'} className="tachnum">{k}</text>
        </g>
      ))}
    </svg>
  );
}
