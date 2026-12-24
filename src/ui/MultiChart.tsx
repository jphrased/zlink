import React, { useMemo, useRef } from 'react';
import { PanResponder, Text, View } from 'react-native';
import { ScrubClicks, sound } from '../audio/sounds';
import Svg, { Defs, Line, LinearGradient, Path, Polyline, Rect, Stop } from 'react-native-svg';
import { Sample } from '../telemetry/types';
import { laneSegments } from './laneSegments';
import { C, F, heat, RADIUS } from './theme';

/** `get` returns null where there was no reading: the lane shows a gap, never a drop to zero. */
export type Channel = { key: string; label: string; color: string; get: (s: Sample) => number | null; fmt: (v: number) => string; min?: number; max?: number };

/**
 * Stacked multi-channel graph with a shared time cursor (RaceChrono style).
 * Shows samples [from, to); drag anywhere to scrub.
 */
export function MultiChart({ samples, channels, from, to, idx, width, laneH = 54, onSeek, events, highlight, range }: {
  samples: Sample[]; channels: Channel[]; from: number; to: number; idx: number; width: number; laneH?: number;
  onSeek: (i: number) => void; events?: { idx: number; color: string; toIdx?: number; strong?: boolean }[];
  /** "Show me this moment": lanes to emphasise (others dim) and the sample range to shade */
  highlight?: string[] | null; range?: [number, number] | null;
}) {
  const dim = (key: string) => (highlight?.length && !highlight.includes(key) ? 0.28 : 1);
  const H = laneH * channels.length;
  const span = Math.max(2, to - from);
  const lanes = useMemo(() => {
    const n = Math.min(span, Math.floor(width));
    return channels.map((ch) => {
      const vals: (number | null)[] = [];
      for (let i = 0; i < n; i++) vals.push(ch.get(samples[from + Math.floor((i / (n - 1)) * (span - 1))]));
      return laneSegments(vals, width, laneH, ch.min, ch.max).map((line) => {
        const p = line.split(' '), x = (q: string) => q.split(',')[0];
        return { line, area: `M${x(p[0])},${laneH} L${p.join(' L')} L${x(p[p.length - 1])},${laneH} Z` };
      });
    });
  }, [samples, channels, from, to, width, laneH]);
  const heatBar = useMemo(() => {
    const out: { x: number; c: string }[] = [];
    for (let x = 0; x < width; x += 3) out.push({ x, c: heat(samples[from + Math.floor((x / width) * (span - 1))]?.intensity ?? 0) });
    return out;
  }, [samples, from, to, width]);

  const ref = useRef({ from, span, width, onSeek });
  ref.current = { from, span, width, onSeek };
  const clicks = useRef(new ScrubClicks());
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { clicks.current.start(e.nativeEvent.locationX / ref.current.width); seek(e.nativeEvent.locationX); },
    onPanResponderMove: (e) => { if (clicks.current.move(e.nativeEvent.locationX / ref.current.width)) sound('detent'); seek(e.nativeEvent.locationX); },
  })).current;
  function seek(x: number) {
    const r = ref.current;
    r.onSeek(Math.round(r.from + Math.max(0, Math.min(1, x / r.width)) * (r.span - 1)));
  }
  const cx = ((idx - from) / (span - 1)) * width;
  const cur = samples[idx];
  const reading = (ch: Channel) => { const v = cur ? ch.get(cur) : undefined; return v === undefined ? '' : v === null ? '--' : ch.fmt(v); };
  return (
    <View {...pan.panHandlers} style={{ width, backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, overflow: 'hidden' }}>
      <Svg width={width} height={H + 6}>
        <Defs>
          {channels.map((ch) => (
            <LinearGradient key={ch.key} id={`f_${ch.key}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={ch.color} stopOpacity="0.32" />
              <Stop offset="1" stopColor={ch.color} stopOpacity="0" />
            </LinearGradient>
          ))}
        </Defs>
        {heatBar.map((b, i) => <Rect key={i} x={b.x} y={0} width={3} height={4} fill={b.c} />)}
        {range && range[1] >= from && range[0] < to && (() => {
          const x0 = Math.max(0, ((range[0] - from) / (span - 1)) * width), x1 = Math.min(width, ((range[1] - from) / (span - 1)) * width);
          return <Rect x={x0} y={4} width={Math.max(2, x1 - x0)} height={H + 2} fill={C.accent} fillOpacity={0.1} stroke={C.accent} strokeOpacity={0.5} strokeDasharray="3 3" />;
        })()}
        {channels.map((ch, k) => (
          <React.Fragment key={ch.key}>
            {k > 0 && <Line x1={0} x2={width} y1={6 + k * laneH} y2={6 + k * laneH} stroke={C.line} />}
            {lanes[k].map((seg, j) => <Path key={`a${j}`} d={seg.area} fill={`url(#f_${ch.key})`} opacity={dim(ch.key)} transform={`translate(0 ${6 + k * laneH})`} />)}
            {lanes[k].map((seg, j) => <Polyline key={`l${j}`} points={seg.line} stroke={ch.color} strokeWidth={highlight?.includes(ch.key) ? 2.4 : 1.6} opacity={dim(ch.key)} fill="none" transform={`translate(0 ${6 + k * laneH})`} />)}
          </React.Fragment>
        ))}
        {events?.filter((e) => (e.toIdx ?? e.idx) >= from && e.idx < to).map((e, i) => {
          const x = ((Math.max(e.idx, from) - from) / (span - 1)) * width;
          if (e.toIdx != null) { // a recording gap: shaded band
            const x2 = ((Math.min(e.toIdx, to - 1) - from) / (span - 1)) * width;
            return <Rect key={i} x={x} y={4} width={Math.max(2, x2 - x)} height={H + 2} fill={e.color} opacity={0.18} />;
          }
          return <Line key={i} x1={x} x2={x} y1={4} y2={H + 6} stroke={e.color} strokeDasharray={e.strong ? undefined : '2 3'} strokeWidth={e.strong ? 2 : 1} />;
        })}
        {idx >= from && idx < to && <>
          <Line x1={cx} x2={cx} y1={0} y2={H + 6} stroke={C.accent} strokeOpacity={0.25} strokeWidth={7} />
          <Line x1={cx} x2={cx} y1={0} y2={H + 6} stroke={C.accent} strokeWidth={1.5} />
        </>}
      </Svg>
      <View style={{ position: 'absolute', left: 6, top: 8, gap: laneH - 14 }} pointerEvents="none">
        {channels.map((ch) => (
          <Text key={ch.key} style={{ color: ch.color, fontSize: 10, fontFamily: F.mono, height: 14 }}>
            {ch.label} {reading(ch)}
          </Text>
        ))}
      </View>
      {cur && idx >= from && idx < to && (() => {
        const sec = (cur.t - samples[0].t) / 1000;
        const label = `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
        const left = Math.max(2, Math.min(width - 58, cx - 28));
        return (
          <View pointerEvents="none" style={{ position: 'absolute', bottom: 4, left, width: 56, paddingVertical: 2, borderRadius: 999, backgroundColor: C.accent, alignItems: 'center', shadowColor: C.accent, shadowOpacity: 0.8, shadowRadius: 8 }}>
            <Text style={{ color: C.bg, fontSize: 10, fontFamily: F.mono }}>{label}</Text>
          </View>
        );
      })()}
    </View>
  );
}
