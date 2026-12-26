/**
 * AI Coach across every drive: ask without opening a trip. Drives the answer names are links (date and time) that open
 * the trip, at the moment it mentions. Reached from Trips and from the coach card on Live.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { parseDriveTags } from '../../packages/telemetry-core/src/askAll';
import { clock } from '../../packages/telemetry-core/src/askZ';
import { askCoach, clearCoachChat, useCoachChat } from '../ai/coachChat';
import { cloudReady, modelBadge, PROVIDER_LABEL } from '../ai/llm';
import { allDrivesChatPrompt } from '../ai/raceEngineer';
import { listMods, listTrips, type TripSummary } from '../db/trips';
import type { DriveMoment } from '../telemetry/lastDrive';
import { useSettings } from '../telemetry/settings';
import { ScreenHeader } from '../ui/components';
import { C, F, RADIUS, themed } from '../ui/theme';

export const driveLabel = (t: { startedAt: number }) => {
  const d = new Date(t.startedAt);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};

export function AskCoach({ back, openTrip }: { back: () => void; openTrip: (t: TripSummary, m?: DriveMoment) => void }) {
  const x = useS(), set = useSettings(), chat = useCoachChat();
  const [trips, setTrips] = useState<TripSummary[] | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [q, setQ] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { listTrips().then(setTrips).catch(() => setTrips([])); }, [chat.turns.length]);
  useEffect(() => { cloudReady().then(setReady).catch(() => setReady(false)); }, [set.ai, set.aiProvider]);
  useEffect(() => { if (chat.failed) setQ((cur) => cur || chat.failed!); }, [chat.failed]);
  useEffect(() => { const s = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; }); return () => s.remove(); }, [back]);

  const byRef = new Map((trips ?? []).map((t) => [String(t.id), t]));
  const real = (trips ?? []).filter((t) => t.source !== 'sim' && !t.short).length;
  const send = () => { const text = q.trim(); if (!text || chat.busy || !ready) return; setQ(''); void askCoach(text); };
  const open = (t: TripSummary, sec: number | null) => openTrip(t, sec == null ? undefined
    : { id: `coach-${t.id}-${sec}`, kind: 'bookmark', label: `Coach: moment at ${clock(sec)}`, t: t.startedAt + sec * 1000 });
  const share = async () => {
    try {
      const prompt = await allDrivesChatPrompt(await listTrips(), await listMods(), q);
      await Clipboard.setStringAsync(prompt);
      setNote('Copied. Pick ChatGPT, Gemini or Claude in the share sheet, or paste it there.');
      await Share.share({ message: prompt, title: 'ZLink drives' }, { dialogTitle: 'Send to AI app' });
    } catch (e) { setNote(`Could not share: ${e instanceof Error ? e.message : String(e)}`); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 20 }} keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => chat.turns.length && scroll.current?.scrollToEnd({ animated: true })}>
        <Pressable onPress={back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back"><Text style={x.link}>‹ BACK</Text></Pressable>
        <ScreenHeader title="AI COACH" sub={trips ? `${real} DRIVE${real === 1 ? '' : 'S'} TO COMPARE` : ' '} />
        {!chat.turns.length && (
          <Text style={x.hint}>{trips && !real ? 'No real drives recorded yet. Record one, then ask me anything about it.'
            : 'Ask about any drive, or compare several: your last five against the five before, two dates, two modes, before and after a mod.'}</Text>
        )}
        {ready === false && <Text style={x.hint}>Turn on Cloud AI and add your free Gemini key in Garage → Advanced & Privacy → AI Race Engineer to ask here. Send to AI App works without a key.</Text>}
        {chat.turns.map((t, i) => (
          <View key={i} style={{ marginTop: 10 }}>
            {t.role === 'user' ? <View style={x.me}><Text style={[x.body, { fontSize: 14 }]}>{t.text}</Text></View> : (
              <View style={x.bot}>
                <Text style={x.body}>
                  {parseDriveTags(t.text, (r) => byRef.has(r)).map((p, k) => {
                    if ('text' in p) return <Text key={k}>{p.text}</Text>;
                    const trip = byRef.get(p.ref)!;
                    return <Text key={k} style={x.tag} accessibilityRole="link" onPress={() => open(trip, p.sec)}>{driveLabel(trip)}{p.sec != null ? ` at ${clock(p.sec)}` : ''}</Text>;
                  })}
                </Text>
              </View>
            )}
            {t.role === 'assistant' && t.model ? <Text style={x.meta}>{modelBadge(t.model)}</Text> : null}
          </View>
        ))}
        {chat.busy && <ActivityIndicator color={C.accent} style={{ marginTop: 14, alignSelf: 'flex-start' }} />}
        {chat.err && <Text style={[x.hint, { color: C.warn }]}>{chat.err}</Text>}
      </ScrollView>
      <View style={x.foot}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <TextInput value={q} onChangeText={setQ} placeholder="Ask about any of your drives" placeholderTextColor={C.faint} style={x.input} multiline accessibilityLabel="Ask AI Coach a question" />
          <Pressable onPress={send} disabled={!q.trim() || chat.busy || !ready} style={[x.pill, (!q.trim() || chat.busy || !ready) && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="Send question"><Text style={x.pillT}>ASK</Text></Pressable>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 }}>
          <Text style={x.link} onPress={share}>SEND TO AI APP ↗</Text>
          {chat.turns.length > 0 && <Text style={[x.link, { color: C.dim }]} onPress={clearCoachChat}>CLEAR CHAT</Text>}
        </View>
        <Text style={x.hint}>{note ?? `Sends drive stats, never GPS${ready ? `, to ${PROVIDER_LABEL[set.aiProvider ?? 'gemini']}` : ''}.`}</Text>
      </View>
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  body: { color: C.text, fontSize: 15, lineHeight: 22 },
  me: { alignSelf: 'flex-end', maxWidth: '88%', backgroundColor: 'rgba(56,189,248,0.22)', borderWidth: 1, borderColor: 'rgba(56,189,248,0.5)', borderRadius: 14, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 7 },
  bot: { alignSelf: 'flex-start', maxWidth: '96%', backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 14, borderTopLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  tag: { color: C.accent, textDecorationLine: 'underline' },
  meta: { color: C.faint, fontFamily: F.label, fontSize: 11, letterSpacing: 1, marginTop: 4 },
  link: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 1 },
  hint: { color: C.dim, fontSize: 12, lineHeight: 17, marginTop: 6 },
  foot: { borderTopWidth: 1, borderTopColor: C.line, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 },
  input: { flex: 1, color: C.text, fontSize: 15, lineHeight: 20, minHeight: 44, maxHeight: 120, paddingHorizontal: 12, paddingVertical: 11, borderRadius: RADIUS, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  pill: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, backgroundColor: 'rgba(56,189,248,0.12)', borderWidth: 1, borderColor: C.accent },
  pillT: { color: C.accent, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5 },
}));
