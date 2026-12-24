import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Svg, { Path, Line, Text as SvgText } from 'react-native-svg';
import { EngineerInsight, getPastedDebrief, listMods, listTrips, setPastedDebrief, TripSummary } from '../db/trips';
import { askYourZ, debriefTrip } from '../ai/raceEngineer';
import { cloudReady } from '../ai/llm';
import { parseCitations } from '../../packages/telemetry-core/src/askZ';
import type { ChatTurn } from '../../packages/telemetry-core/src/llm';
import { modelBadge, PROVIDER_LABEL } from '../ai/llm';
import { buildSharePrompt } from '../ai/sharePrompt';
import { withRevMatch } from '../telemetry/driverDna';
import { settings, useSettings } from '../telemetry/settings';
import { SectionTitle } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';

/** Race-engineer debrief (cached in trips.ai_debrief; generated on first open if missing). */
const CAT_COLOR: Record<EngineerInsight['category'], string> = { knock: '#8B5CF6', thermal: '#FF7A1A', shift: '#F5B800', boost: '#00E5FF', corner: '#10B981', bookmark: '#F5F5F5' };

export function DebriefCard({ trip, onShowMoment, max = 3, ask, onAskLayout }: { trip: TripSummary; onShowMoment?: (i: EngineerInsight) => void; max?: number; ask?: { q?: string }; onAskLayout?: (y: number) => void }) {
  const set = useSettings();
  const x = useS();
  const [d, setD] = useState<{ text: string; insights: EngineerInsight[]; model: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = (force = false) => {
    setBusy(true);
    listTrips(false).then((recent) => debriefTrip(trip, recent, force)).then(setD).catch(() => undefined).finally(() => setBusy(false));
  };
  useEffect(() => { if (set.ai !== 'off' && !trip.short) run(); }, [trip.id]);
  if (set.ai === 'off' || trip.short) return null;
  return (
    <>
      <SectionTitle>AI DEBRIEF</SectionTitle>
      <View style={x.card}>
        {busy && !d ? <ActivityIndicator color={C.accent} /> : <Text style={x.body}>{d?.text ?? ''}</Text>}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
          <Text style={x.meta}>{d ? modelBadge(d.model) : ''}{d?.error ? ` · ${PROVIDER_LABEL[set.aiProvider ?? 'gemini']} failed, used on-device` : ''}</Text>
          {set.ai === 'cloud' && <Text style={x.link} onPress={() => run(true)}>{busy ? '…' : 'REGENERATE'}</Text>}
        </View>
        {d?.error ? <Text style={x.hint}>{d.error}</Text> : null}
      </View>
      <View onLayout={(e) => onAskLayout?.(e.nativeEvent.layout.y)}>
        <AskZCard trip={trip} debrief={d?.text ?? null} onShowMoment={onShowMoment} initial={ask} />
      </View>
      <AiAppCard trip={trip} debrief={d?.text ?? null} />
      {(d?.insights ?? []).slice(0, max).map((ins) => (
        <View key={ins.id} style={[x.ins, { borderLeftColor: CAT_COLOR[ins.category] }]}>
          <Text style={[x.insCat, { color: CAT_COLOR[ins.category] }]}>{ins.category.toUpperCase()}</Text>
          <Text style={x.insT}>{ins.summary}</Text>
          {onShowMoment && (
            <Pressable onPress={() => onShowMoment(ins)} style={x.pill} hitSlop={6}>
              <Text style={x.pillT}>Show me this moment →</Text>
            </Pressable>
          )}
        </View>
      ))}
    </>
  );
}

const SUGGEST = ['Which upshift cost me the most boost?', 'Am I getting better than my recent drives?', 'Is heat soak costing me power?'];

/**
 * Ask Your Z: follow-up questions about this drive with the chosen provider (free Gemini key by default).
 * The model sees the trip stats, the debrief, time-stamped moments and trends; never GPS. Times it cites
 * ([12:34]) are tappable and jump the replay to that moment.
 */
function AskZCard({ trip, debrief, onShowMoment, initial }: { trip: TripSummary; debrief: string | null; onShowMoment?: (i: EngineerInsight) => void; initial?: { q?: string } }) {
  const x = useS();
  const set = useSettings();
  const [turns, setTurns] = useState<(ChatTurn & { model?: string })[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => { cloudReady().then(setReady).catch(() => setReady(false)); }, [set.ai, set.aiProvider]);
  useEffect(() => { setTurns([]); setErr(null); }, [trip.id]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (!text || busy) return;
    const next: ChatTurn[] = [...turns.map(({ role, text: t }) => ({ role, text: t })), { role: 'user', text }];
    setTurns(next); setQ(''); setBusy(true); setErr(null);
    try {
      const [recent, mods] = await Promise.all([listTrips(false), listMods()]);
      const r = await askYourZ(trip, next, { recent, debrief, mods });
      setTurns([...next, { role: 'assistant', text: r.text, model: r.model }]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  // opened from Live's AI Coach card: send its quick prompt once the provider is ready, or focus the composer
  const asked = useRef(false);
  useEffect(() => {
    if (!initial || asked.current || ready !== true) return;
    asked.current = true;
    if (initial.q) ask(initial.q);
  }, [ready, initial]);
  const jump = (sec: number) => {
    if (!onShowMoment) return;
    const t = trip.startedAt + sec * 1000;
    const m = (trip.moments ?? []).reduce<NonNullable<TripSummary['moments']>[number] | null>((a, b) => (Math.abs(b.startTimeMs - t) < Math.abs((a?.startTimeMs ?? Infinity) - t) ? b : a), null);
    const near = m && Math.abs(m.startTimeMs - t) <= 5000 ? m : null;
    onShowMoment({ id: `ask-${sec}`, category: near?.category ?? 'bookmark', summary: near?.label ?? `Moment at ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
      startTimeMs: near?.startTimeMs ?? t - 4000, endTimeMs: near?.endTimeMs ?? t + 4000, focusChannels: near?.focusChannels ?? ['rpm', 'boost', 'speed'], momentId: near?.id });
  };

  return (
    <View style={[x.card, { marginTop: 8 }]}>
      <Text style={x.label}>ASK YOUR Z</Text>
      {ready === false && <Text style={x.hint}>Turn on Cloud AI and add your free Gemini key in Garage → Advanced & Privacy → AI Race Engineer to ask questions about this drive.</Text>}
      {turns.map((t, i) => (
        <View key={i} style={{ marginTop: 10 }}>
          {t.role === 'user' ? <View style={x.userB}><Text style={[x.body, { fontSize: 14 }]}>{t.text}</Text></View> : (
            <Text style={[x.body, x.botB]}>
              {parseCitations(t.text).map((p, k) => ('cite' in p
                ? <Text key={k} style={{ color: C.accent, textDecorationLine: onShowMoment ? 'underline' : 'none' }} onPress={() => jump(p.cite)}>{p.label}</Text>
                : <Text key={k}>{p.text}</Text>))}
            </Text>
          )}
          {t.role === 'assistant' && t.model ? <Text style={x.meta}>{modelBadge(t.model)}</Text> : null}
        </View>
      ))}
      {busy && <ActivityIndicator color={C.accent} style={{ marginTop: 10 }} />}
      {err && <Text style={x.hint}>{err}</Text>}
      {ready && !turns.length && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {SUGGEST.map((s) => <Pressable key={s} onPress={() => ask(s)} style={[x.pill, { marginTop: 0, backgroundColor: 'transparent', borderColor: C.line }]} hitSlop={4}><Text style={[x.pillT, { color: C.text }]}>{s}</Text></Pressable>)}
        </View>
      )}
      {ready && (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'flex-end' }}>
          <TextInput value={q} onChangeText={setQ} placeholder="Ask about this drive…" placeholderTextColor={C.faint} style={[x.input, { flex: 1, marginTop: 0 }]} multiline onSubmitEditing={() => ask(q)} autoFocus={!!initial && !initial.q} />
          <Pressable onPress={() => ask(q)} style={[x.pill, { marginTop: 0 }]} hitSlop={6}><Text style={x.pillT}>{busy ? '…' : 'ASK'}</Text></Pressable>
        </View>
      )}
      {turns.length > 0 && <Text style={[x.link, { marginTop: 8, color: C.dim }]} onPress={() => { setTurns([]); setErr(null); }}>CLEAR CHAT</Text>}
      <Text style={x.hint}>Sends this drive's stats, debrief, moments and trends to {PROVIDER_LABEL[set.aiProvider ?? 'gemini']}. Never GPS.</Text>
    </View>
  );
}

/**
 * "Send to AI App": copies a structured prompt (trip stats + car setup, never GPS) and opens the Android
 * share sheet so it can go straight into the owner's Claude or Gemini app. "Paste Debrief" saves the reply
 * from that conversation back onto the trip.
 */
function AiAppCard({ trip, debrief }: { trip: TripSummary; debrief: string | null }) {
  const x = useS();
  const [pasted, setPasted] = useState<{ text: string; at: number } | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { getPastedDebrief(trip.id).then(setPasted).catch(() => undefined); }, [trip.id]);

  const send = async () => {
    try {
      const [all, mods] = await Promise.all([listTrips(false), listMods()]);
      const [fair, recent] = await withRevMatch(trip, all);
      const prompt = buildSharePrompt(fair, settings(), { recent, mods, debrief });
      await Clipboard.setStringAsync(prompt);
      setNote('Prompt copied. Pick ChatGPT, Gemini or Claude in the share sheet (or paste it there).');
      await Share.share({ message: prompt, title: 'ZLink drive debrief' }, { dialogTitle: 'Send to AI app' });
    } catch (e) {
      setNote(`Could not share: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const paste = async () => {
    const clip = (await Clipboard.getStringAsync().catch(() => '')).trim();
    setEdit(clip || pasted?.text || '');
    setNote(clip ? 'Check the pasted reply, then save.' : 'Clipboard is empty. Copy the reply in your AI app, or type it here.');
  };
  const save = async () => {
    if (edit == null) return;
    await setPastedDebrief(trip.id, edit);
    setPasted(edit.trim() ? { text: edit.trim(), at: Date.now() } : null);
    setEdit(null); setNote(null);
  };
  const clear = () => Alert.alert('Remove the pasted debrief?', 'The in-app debrief is not affected.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: async () => { await setPastedDebrief(trip.id, null); setPasted(null); } },
  ]);

  return (
    <View style={[x.card, { marginTop: 8 }]}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={send} style={[x.pill, { marginTop: 0 }]} hitSlop={6}><Text style={x.pillT}>Send to AI App ↗</Text></Pressable>
        <Pressable onPress={paste} style={[x.pill, { marginTop: 0, backgroundColor: 'transparent', borderColor: C.line }]} hitSlop={6}><Text style={[x.pillT, { color: C.text }]}>Paste Debrief</Text></Pressable>
      </View>
      <Text style={x.hint}>Opens ChatGPT, Gemini or Claude with this drive's shifts, boost recovery, IAT rise, trends vs your recent drives, key moments, Push Score and car setup. No GPS.</Text>
      {note ? <Text style={x.hint}>{note}</Text> : null}
      {edit != null && (
        <>
          <TextInput value={edit} onChangeText={setEdit} multiline placeholder="Paste the reply from your AI app" placeholderTextColor={C.faint} style={x.input} />
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 18, marginTop: 8 }}>
            <Text style={[x.link, { color: C.dim }]} onPress={() => { setEdit(null); setNote(null); }}>CANCEL</Text>
            <Text style={x.link} onPress={save}>SAVE TO TRIP</Text>
          </View>
        </>
      )}
      {pasted && edit == null && (
        <>
          <Text style={[x.label, { marginTop: 12 }]}>FROM YOUR AI APP · {new Date(pasted.at).toLocaleDateString()}</Text>
          <Text style={x.body}>{pasted.text}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 18, marginTop: 8 }}>
            <Text style={[x.link, { color: C.dim }]} onPress={clear}>REMOVE</Text>
            <Text style={x.link} onPress={() => setEdit(pasted.text)}>EDIT</Text>
          </View>
        </>
      )}
    </View>
  );
}

/** Virtual dyno curves from clean 3rd/4th-gear pulls + upshift boost retention. */
export function DynoCard({ trip, width }: { trip: TripSummary; width: number }) {
  const x = useS();
  const u = useSettings().units;
  const pulls = (trip.pulls ?? []).filter((p) => p.curve.length >= 3);
  const br = trip.boostRetention ?? [];
  if (!pulls.length && !br.length) return null;
  const best = pulls.reduce<typeof pulls[number] | null>((a, p) => (!a || p.peakWhp > a.peakWhp ? p : a), null);
  const W = width - 28, H = 150;
  let paths: { whp: string; tq: string } | null = null;
  if (best) {
    const r0 = best.curve[0].rpm, r1 = best.curve[best.curve.length - 1].rpm;
    const max = Math.max(...best.curve.map((c) => Math.max(c.whp, c.tq))) * 1.1;
    const px = (r: number) => ((r - r0) / Math.max(1, r1 - r0)) * W, py = (v: number) => H - (v / max) * H;
    const mk = (k: 'whp' | 'tq') => best.curve.map((c, i) => `${i ? 'L' : 'M'}${px(c.rpm).toFixed(1)},${py(c[k]).toFixed(1)}`).join(' ');
    paths = { whp: mk('whp'), tq: mk('tq') };
  }
  const tqU = u === 'imperial' ? 'lb-ft' : 'Nm', tq = (v: number) => (u === 'imperial' ? v : Math.round(v / 0.737562));
  return (
    <>
      <SectionTitle>VIRTUAL DYNO</SectionTitle>
      <View style={x.card}>
        {best && paths ? (
          <>
            <Text style={x.big}>{best.peakWhp} <Text style={x.unit}>WHP @ {best.peakWhpRpm}</Text>   {tq(best.peakTq)} <Text style={x.unit}>{tqU} @ {best.peakTqRpm}</Text></Text>
            <Svg width={W} height={H + 16} style={{ marginTop: 8 }}>
              <Line x1={0} y1={H} x2={W} y2={H} stroke={C.line} />
              <Path d={paths.whp} stroke={C.accent} strokeWidth={2.5} fill="none" />
              <Path d={paths.tq} stroke={C.accent2} strokeWidth={2} fill="none" />
              <SvgText x={0} y={H + 14} fill={C.faint} fontSize={10}>{best.curve[0].rpm}</SvgText>
              <SvgText x={W} y={H + 14} fill={C.faint} fontSize={10} textAnchor="end">{best.curve[best.curve.length - 1].rpm} rpm</SvgText>
            </Svg>
            <Text style={x.meta}>{best.gear === 3 ? '3RD' : '4TH'} GEAR · {best.rpmFrom}–{best.rpmTo} RPM · QUALITY {Math.round(best.quality * 100)}%{best.corrected ? ' · SAE CORRECTED' : ''}</Text>
            <Text style={x.hint}>Road-dyno estimate (±5–8%). Compare runs on the same road and gear; label before/after mods in Garage.</Text>
          </>
        ) : <Text style={x.hint}>No clean 3rd/4th-gear full-throttle pull on this drive.</Text>}
        {br.length > 0 && (
          <View style={{ marginTop: 10 }}>
            <Text style={x.label}>UPSHIFT BOOST RETENTION</Text>
            {br.slice(0, 6).map((b, i) => (
              <Text key={i} style={x.row}>{b.from}→{b.to}   <Text style={{ color: b.ms < 700 ? C.good : b.ms < 1200 ? C.accent : C.hot }}>{b.ms} ms</Text>   dip {u === 'imperial' ? (b.dipKpa * 0.145).toFixed(1) + ' psi' : Math.round(b.dipKpa) + ' kPa'}</Text>
            ))}
          </View>
        )}
      </View>
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  card: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderTopColor: C.highlight, padding: 14 },
  body: { color: C.text, fontSize: 15, lineHeight: 22 },
  userB: { alignSelf: 'flex-end', maxWidth: '88%', backgroundColor: 'rgba(56,189,248,0.22)', borderWidth: 1, borderColor: 'rgba(56,189,248,0.5)', borderRadius: 14, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 7 },
  botB: { alignSelf: 'flex-start', maxWidth: '94%', backgroundColor: 'rgba(30,41,64,0.85)', borderRadius: 14, borderTopLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 8, overflow: 'hidden' },
  meta: { color: C.faint, fontFamily: F.label, fontSize: 11, letterSpacing: 1, marginTop: 6 },
  link: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 1 },
  big: { color: C.text, fontFamily: F.head, fontSize: 22 },
  unit: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  label: { color: C.dim, fontFamily: F.label, fontSize: 11, letterSpacing: 1, marginBottom: 4 },
  row: { color: C.text, fontFamily: F.mono, fontSize: 13, paddingVertical: 2 },
  input: { color: C.text, fontSize: 14, lineHeight: 20, minHeight: 120, maxHeight: 320, textAlignVertical: 'top', marginTop: 10, padding: 10, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(0,0,0,0.25)' },
  ins: { backgroundColor: C.panel, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, borderLeftWidth: 3, padding: 12, marginTop: 8 },
  insCat: { fontFamily: F.label, fontSize: 10, letterSpacing: 1.5 },
  insT: { color: C.text, fontSize: 14, lineHeight: 20, marginTop: 4 },
  pill: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(56,189,248,0.12)', borderWidth: 1, borderColor: C.accent },
  pillT: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 0.5 },
}));
