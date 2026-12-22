import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { C, F, themed } from '../ui/theme';

export type Tab = 'live' | 'coach' | 'data' | 'trips' | 'garage';
const TABS: { key: Tab; label: string; icon: string }[] = [
  // live signal, shift arrow, trace chart, route pins, car
  { key: 'live', label: 'LIVE', icon: 'M12 12h.01M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8' },
  { key: 'coach', label: 'COACH', icon: 'M12 19V6M7 11l5-5 5 5M6 21h12' },
  { key: 'data', label: 'DATA', icon: 'M4 4v16h16M7 15l4-5 3 3 5-7' },
  { key: 'trips', label: 'TRIPS', icon: 'M6 18a2 2 0 1 0 0-.01M18 8a2 2 0 1 0 0-.01M6 16c0-5 12-1 12-6M18 6V4' },
  { key: 'garage', label: 'GARAGE', icon: 'M4 16v-4l2-5h12l2 5v4zM4 16v2h3v-2M17 16v2h3v-2M7.5 13h.01M16.5 13h.01M6 12h12' },
];

/** Only mounted by the explicit Drive screenshot probe; the production app shell is unchanged. */
export function DriveProbeTabs({ tab, tripOpen = false, onTab }: { tab: Tab; tripOpen?: boolean; onTab: (tab: Tab) => void }) {
  const st = useS();
  return (
        <View style={st.bar}>
          {TABS.map((t) => {
            const on = tab === t.key && !tripOpen;
            return (
              <Pressable key={t.key} style={st.tab} onPress={() => onTab(t.key)} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                {on && <View style={st.glow} />}
                <Svg width={24} height={24} viewBox="0 0 24 24">
                  <Path d={t.icon} stroke={on ? C.accent : C.faint} strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
                <Text style={[st.label, on && { color: C.accent }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
  );
}

const useS = themed(() => StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.bg === '#EEF2F7' ? C.panel : 'rgba(13,20,35,0.96)' },
  tab: { flex: 1, alignItems: 'center', paddingTop: 9, paddingBottom: 7 },
  glow: { position: 'absolute', top: -1, left: 6, right: 6, height: 2.5, borderRadius: 2, backgroundColor: C.accent, shadowColor: C.accent, shadowOpacity: 1, shadowRadius: 8, elevation: 4 },
  label: { color: C.faint, fontSize: 10, fontFamily: F.label, letterSpacing: 1.4, marginTop: 3 },
}));
