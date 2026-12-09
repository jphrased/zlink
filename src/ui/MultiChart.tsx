import React, { useMemo, useRef } from 'react';
import { PanResponder, Text, View } from 'react-native';
import Svg, { Line, Polyline, Rect } from 'react-native-svg';
import { Sample } from '../telemetry/types';
import { C, heat } from './theme';

export type Channel = { key: string; label: string; color: string; get: (s: Sample) => number; fmt: (v: number) => string; min?: number; max?: number };

/**
 * Stacked multi-channel graph with a shared time cursor (RaceChrono style).
 * Shows samples [from, to); drag anywhere to scrub.
 */
export function MultiChart({ samples, channels, from, to, idx, width, laneH = 54, onSeek, events }: {
  samples: Sample[]; channels: Channel[]; from: number; to: number; idx: number; width: number; laneH?: number;
  onSeek: (i: number) => void; events?: { idx: number; color: string }[];
}) {
  const H = laneH * channels.length;
  const span = Math.max(2, to - from);
  const lanes = useMemo(() => {
    const n = Math.min(span, Math.floor(width));
    return channels.map((ch) => {
      const vals: number[] = [];
      for (let i = 0; i < n; i++) vals.push(ch.get(samples[from + Math.floor((i / (n - 1)) * (span - 1))]));
      const lo = ch.min ?? Math.min(...vals), hi = ch.max ?? Math.max(...vals);
      const r = hi - lo || 1;
      return vals.map((v, i) => `${(i / (n - 1)) * width},${laneH - 4 - ((v - lo) / r) * (laneH - 14)}`).join(' ');
    });
  }, [samples, channels, from, to, width, laneH]);
  const heatBar = useMemo(() => {
    const out: { x: number; c: string }[] = [];
    for (let x = 0; x < width; x += 3) out.push({ x, c: heat(samples[from + Math.floor((x / width) * (span - 1))]?.intensity ?? 0) });
    return out;
  }, [samples, from, to, width]);

  const ref = useRef({ from, span, width, onSeek });
  ref.current = { from, span, width, onSeek };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => seek(e.nativeEvent.locationX),
    onPanResponderMove: (e) => seek(e.nativeEvent.locationX),
  })).current;
  function seek(x: number) {
    const r = ref.current;
    r.onSeek(Math.round(r.from + Math.max(0, Math.min(1, x / r.width)) * (r.span - 1)));
  }
  const cx = ((idx - from) / (span - 1)) * width;
  const cur = samples[idx];
  return (
    <View {...pan.panHandlers} style={{ width, backgroundColor: C.panel, borderRadius: 14, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
      <Svg width={width} height={H + 6}>
        {heatBar.map((b, i) => <Rect key={i} x={b.x} y={0} width={3} height={4} fill={b.c} />)}
        {channels.map((ch, k) => (
          <React.Fragment key={ch.key}>
            {k > 0 && <Line x1={0} x2={width} y1={6 + k * laneH} y2={6 + k * laneH} stroke={C.line} />}
            <Polyline points={lanes[k]} stroke={ch.color} strokeWidth={1.6} fill="none" transform={`translate(0 ${6 + k * laneH})`} />
          </React.Fragment>
        ))}
        {events?.filter((e) => e.idx >= from && e.idx < to).map((e, i) => {
          const x = ((e.idx - from) / (span - 1)) * width;
          return <Line key={i} x1={x} x2={x} y1={4} y2={H + 6} stroke={e.color} strokeDasharray="2 3" strokeWidth={1} />;
        })}
        {idx >= from && idx < to && <Line x1={cx} x2={cx} y1={0} y2={H + 6} stroke={C.text} strokeWidth={1.5} />}
      </Svg>
      <View style={{ position: 'absolute', left: 6, top: 8, gap: laneH - 14 }} pointerEvents="none">
        {channels.map((ch) => (
          <Text key={ch.key} style={{ color: ch.color, fontSize: 10, fontWeight: '800', height: 14 }}>
            {ch.label} {cur ? ch.fmt(ch.get(cur)) : ''}
          </Text>
        ))}
      </View>
    </View>
  );
}
