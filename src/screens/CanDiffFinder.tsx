/**
 * CAN Diff Finder (Data → Enhanced PID Scanner): listens to what the car broadcasts with the clutch pedal up, half way
 * and on the floor, and lists the bits that followed the pedal. Tapping one saves it as the clutch switch and checks it
 * live. Listening sends nothing to the car. Rules: telemetry-core/canDiff.ts.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { candidateChange, candidateFormula, candidateName, CanCandidate, canIdHex, CanSnapshot, diffSnapshots, isSingleBit } from '../../packages/telemetry-core/src/canDiff';
import { engine } from '../telemetry/engine';
import type { PedalPos } from '../telemetry/simModel';
import type { CustomChannel } from '../telemetry/custom';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { useEngineSel } from './useEngine';

const SNAP_MS = 3000, SHOWN = 6;
type Step = 'up' | 'half' | 'floor' | 'again';
const STEPS: { key: Step; pos: PedalPos; title: string; say: string; optional?: boolean }[] = [
  { key: 'up', pos: 'up', title: 'Pedal up', say: 'Foot off the clutch. Touch nothing for 3 seconds.' },
  { key: 'half', pos: 'half', title: 'Half press', say: 'Hold the clutch about half way down. Finds the upper switch, which trips first and times shifts best.', optional: true },
  { key: 'floor', pos: 'floor', title: 'On the floor', say: 'Hold the clutch all the way down.' },
  { key: 'again', pos: 'up', title: 'Pedal up again', say: 'Let go of the clutch. Removes anything that only changed by chance.', optional: true },
];

export function CanDiffFinder({ bound, onBind, onRemove }: { bound: CustomChannel | undefined; onBind: (c: CustomChannel) => void; onRemove: () => void }) {
  const a = useS();
  const sim = engine.connectKind === 'sim';
  const running = useEngineSel((e) => (e.sample?.rpm ?? 0) > 300, 1000);
  const [snaps, setSnaps] = useState<Partial<Record<Step, CanSnapshot>>>({});
  const [skipped, setSkipped] = useState<Step[]>([]);
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<CanCandidate | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; engine.simPedal(null); }; }, []);

  const step = STEPS.find((s) => !snaps[s.key] && !skipped.includes(s.key));
  const found = snaps.up && snaps.floor ? diffSnapshots(snaps.up, snaps.floor, snaps.half, snaps.again) : null;

  const capture = async (s: (typeof STEPS)[number]) => {
    setMsg(null); setPicked(null); setBusy(0);
    if (sim) engine.simPedal(s.pos);
    try {
      const r = await engine.pause((elm) => elm.captureBus(SNAP_MS, (f) => alive.current && setBusy(f)));
      if (!alive.current) return;
      if (r.end === 'unsupported') setMsg('This adapter can’t listen to the CAN bus (it refused AT MA), so the clutch stays N/A. An OBDLink adapter can.');
      else if (r.end === 'silent') setMsg('The adapter listened but the car broadcast nothing at the OBD port. Check that the ignition is on. If it is, a gateway is holding this data back and the clutch can’t be read this way: it stays N/A, and the Mode 22 scan is the other place to look.');
      else {
        setSnaps((x) => ({ ...x, [s.key]: r.snap }));
        if (r.sliced) setMsg('Busy bus: read in eight parts so nothing was missed.');
      }
    } catch (e: any) { if (alive.current) setMsg(e?.message ?? 'Listening failed'); }
    if (alive.current) setBusy(null);
  };
  const restart = () => { setSnaps({}); setSkipped([]); setMsg(null); setPicked(null); setAll(false); };
  const pick = (c: CanCandidate) => {
    setPicked(c);
    if (!sim) onBind({ key: 'clutchSw', name: `Clutch pedal switch${c.at === 'half' ? ' (upper)' : c.at === 'floor' ? ' (lower)' : ''}`, header: canIdHex(c.id), did: 0, formula: candidateFormula(c), unit: '', can: true });
  };

  return (
    <View style={a.card}>
      <Text style={a.p}>Finds the clutch pedal switch in the data the car broadcasts by itself. Park, engine off, ignition on. Live readings pause for a few seconds at each step.</Text>
      {bound && !picked && <View style={a.line}><Text style={[a.small, { flex: 1, marginTop: 0 }]}>In use now: {bound.can ? `CAN ${bound.header}` : `Mode 22 ${bound.header}:${bound.did.toString(16).toUpperCase()}`} · {bound.formula}</Text><Button small kind="ghost" title="REMOVE" onPress={onRemove} /></View>}
      {bound?.can && !sim && !engine.canStream && <Text style={[a.small, { color: C.warn }]}>This adapter can find the switch but can’t follow it while driving, so Coach shows N/A. That needs an OBDLink adapter (LX, MX+, CX).</Text>}
      {sim && <Text style={[a.small, { color: C.accent }]}>Demo Drive: made-up frames and a simulated pedal. Nothing you pick here is saved.</Text>}
      {running && !sim && <Text style={[a.small, { color: C.warn }]}>The engine is running. Switch it off (ignition on) for a cleaner result.</Text>}

      {STEPS.map((s, i) => {
        const on = step?.key === s.key, snap = snaps[s.key];
        return (
          <View key={s.key} style={[a.step, !on && !snap && { opacity: 0.45 }]}>
            <Text style={[a.num, snap && { color: C.good }]}>{snap ? '✓' : i + 1}</Text>
            <View style={{ flex: 1 }}>
              <Text style={a.title}>{s.title}{s.optional ? ' · optional' : ''}</Text>
              <Text style={[a.small, { marginTop: 2 }]}>{snap ? `${snap.ids.size} different frames, ${snap.frames} readings` : skipped.includes(s.key) ? 'Skipped' : s.say}</Text>
              {on && busy != null && <View style={a.bar}><View style={[a.fill, { width: `${Math.round(busy * 100)}%` }]} /></View>}
              {on && busy == null && (
                <View style={a.btns}>
                  <Button small title="LISTEN 3 S" onPress={() => capture(s)} />
                  {s.optional && <Button small kind="ghost" title="SKIP" onPress={() => setSkipped((x) => [...x, s.key])} />}
                </View>
              )}
            </View>
          </View>
        );
      })}
      {msg && <Text style={[a.small, { color: C.warn }]}>{msg}</Text>}

      {found && busy == null && <>
        <Text style={[a.title, { marginTop: 12 }]}>{found.length ? `${found.length} ${found.length === 1 ? 'match' : 'matches'}` : 'Nothing followed the pedal'}</Text>
        <Text style={a.small}>{found.length ? 'Best first. Tap one to use it as the clutch switch, then press the pedal to check it.' : 'Start over and hold the pedal still for the whole 3 seconds. If it stays empty, this car doesn’t broadcast the switch at the OBD port and the clutch stays N/A.'}</Text>
        {(all ? found : found.slice(0, SHOWN)).map((c) => {
          const me = picked === c || (!!picked && picked.id === c.id && picked.byte === c.byte && picked.mask === c.mask);
          return (
            <View key={`${c.id}.${c.byte}.${c.mask}`}>
              <Pressable onPress={() => pick(c)} style={[a.cand, me && { borderColor: C.accent }]} accessibilityRole="button" accessibilityLabel={`Use ${candidateName(c)} as the clutch switch`}>
                <View style={{ flex: 1 }}>
                  <Text style={a.id}>{candidateName(c)}</Text>
                  <Text style={a.chg}>{candidateChange(c)}</Text>
                  {(c.hint || c.noisy) && <Text style={a.small2}>{[c.hint && `Same place as the ${c.hint}`.replace('Same place as the 370Z gear', '370Z gear'), c.noisy && 'shares its byte with changing data'].filter(Boolean).join(' · ')}</Text>}
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Tag t={isSingleBit(c) ? 'ONE BIT' : 'SEVERAL BITS'} good={isSingleBit(c)} />
                  {c.at && <Tag t={c.at === 'half' ? 'UPPER' : 'LOWER'} good={c.at === 'half'} />}
                </View>
              </Pressable>
              {me && <LiveCheck c={c} sim={sim} onRemove={() => { setPicked(null); onRemove(); }} />}
            </View>
          );
        })}
        {found.length > SHOWN && !all && <Button small kind="ghost" title={`SHOW ALL ${found.length}`} onPress={() => setAll(true)} />}
      </>}
      {(snaps.up || skipped.length > 0) && busy == null && <View style={a.btns}><Button small kind="ghost" title="START OVER" onPress={restart} /></View>}
    </View>
  );
}

function Tag({ t, good }: { t: string; good: boolean }) {
  const a = useS();
  return <Text style={[a.tag, { color: good ? C.good : C.dim, borderColor: good ? C.good : C.line }]}>{t}</Text>;
}

/** Follows the picked bit on the bus: OUT / IN as the pedal moves. */
function LiveCheck({ c, sim, onRemove }: { c: CanCandidate; sim: boolean; onRemove: () => void }) {
  const a = useS();
  const [down, setDown] = useState<boolean | null>(null);
  const [turns, setTurns] = useState(0);
  const [hz, setHz] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [run, setRun] = useState(0); // CHECK AGAIN
  const [on, setOn] = useState(true);
  const [pos, setPos] = useState<PedalPos>('up');
  useEffect(() => { if (sim) engine.simPedal(pos); }, [sim, pos]);
  useEffect(() => {
    let stop = false, last: boolean | null = null, n = 0;
    const t0 = Date.now();
    setOn(true); setErr(null); setDown(null); setTurns(0); setHz(null);
    // two minutes at most: live readings are paused while this runs
    engine.pause((elm) => elm.watchFrame(c.id, () => stop || Date.now() - t0 > 120_000, (f) => {
      const v = (f.bytes[c.byte] & c.mask) === (c.down & c.mask);
      if (++n % 25 === 0) setHz(Math.round((n * 1000) / (Date.now() - t0)));
      if (v !== last) { if (last != null) setTurns((x) => x + 1); last = v; setDown(v); }
    })).then((end) => { if (!stop) { setOn(false); if (end !== 'ok') setErr('The frame stopped coming. Is the ignition still on?'); } })
      .catch((e) => { if (!stop) { setOn(false); setErr(e?.message ?? 'Check failed'); } });
    return () => { stop = true; };
  }, [c.id, c.byte, c.mask, c.down, run]);
  return (
    <View style={a.live}>
      <View style={a.line}>
        <Text style={[a.pill, down ? { backgroundColor: C.accent, color: C.bg } : { color: C.accent }]}>{down == null ? '--' : down ? 'IN' : 'OUT'}</Text>
        <Text style={[a.small, { flex: 1, marginTop: 0 }]}>{err ?? (!on ? 'Check finished.' : turns >= 4 ? 'Follows the pedal.' : 'Press and release the clutch a few times.')}{hz ? ` ${hz} readings a second.` : ''}</Text>
      </View>
      {sim && <View style={a.btns}>{(['up', 'half', 'floor'] as const).map((p) => <Button key={p} small kind={p === pos ? 'primary' : 'ghost'} title={p.toUpperCase()} onPress={() => setPos(p)} />)}</View>}
      <Text style={a.small}>{sim ? 'Demo: not saved.' : 'Saved as the clutch switch. If OUT / IN doesn’t follow your foot, remove it and tap the next one.'}</Text>
      <View style={a.btns}>
        {!on && <Button small kind="ghost" title="CHECK AGAIN" onPress={() => setRun((x) => x + 1)} />}
        <Button small kind="ghost" title={sim ? 'CLOSE' : 'REMOVE'} onPress={onRemove} />
      </View>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  p: { color: C.dim, fontSize: 14, lineHeight: 20, marginBottom: 6 },
  small: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 6 },
  small2: { color: C.dim, fontSize: 11, marginTop: 3 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  step: { flexDirection: 'row', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.line },
  num: { color: C.dim, fontFamily: F.head, fontSize: 15, width: 18, textAlign: 'center' },
  title: { color: C.text, fontFamily: F.label, fontSize: 14 },
  btns: { flexDirection: 'row', gap: 8, marginTop: 8 },
  bar: { height: 6, borderRadius: 3, backgroundColor: C.line, marginTop: 10, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: C.accent },
  cand: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 10, marginTop: 8 },
  id: { color: C.accent, fontFamily: F.label, fontSize: 14 },
  chg: { color: C.text, fontFamily: F.mono, fontSize: 12, marginTop: 2, fontVariant: ['tabular-nums'] },
  tag: { fontFamily: F.label, fontSize: 9, letterSpacing: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  live: { borderLeftWidth: 2, borderLeftColor: C.accent, paddingLeft: 10, marginTop: 8, marginLeft: 4 },
  pill: { width: 58, textAlign: 'center', fontFamily: F.head, fontSize: 16, lineHeight: 28, borderWidth: 1.5, borderColor: C.accent, borderRadius: 15, overflow: 'hidden' },
}));
