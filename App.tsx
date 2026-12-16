import React, { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { ChakraPetch_600SemiBold } from '@expo-google-fonts/chakra-petch/600SemiBold';
import { ChakraPetch_700Bold } from '@expo-google-fonts/chakra-petch/700Bold';
import { ChakraPetch_700Bold_Italic } from '@expo-google-fonts/chakra-petch/700Bold_Italic';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import Svg, { Path } from 'react-native-svg';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Dashboard } from './src/screens/Dashboard';
import { AllData } from './src/screens/AllData';
import { Trips } from './src/screens/Trips';
import { TripDetail } from './src/screens/TripDetail';
import { Garage } from './src/screens/Garage';
import { Cockpit } from './src/screens/Cockpit';
import { useLandscapeLock } from './src/screens/LandscapeReplay';
import { Coach } from './src/screens/Coach';
import { TripSummary } from './src/db/trips';
import { applyTheme, C, F, themed } from './src/ui/theme';
import { useSettings } from './src/telemetry/settings';
import { UpdateBanner } from './src/screens/Updates';
import { startUpdater } from './src/update/updater';
import { Probe, PROBE_SCHEME } from './src/screens/Probe';

type Tab = 'live' | 'coach' | 'data' | 'trips' | 'garage';
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'live', label: 'LIVE', icon: 'M4 16a8 8 0 0 1 16 0M12 16l4-5' },
  { key: 'coach', label: 'COACH', icon: 'M12 20V5M6 11l6-6 6 6' },
  { key: 'data', label: 'DATA', icon: 'M5 6h14M5 12h14M5 18h9' },
  { key: 'trips', label: 'TRIPS', icon: 'M4 18c4-10 12-2 16-12M4 18h.01M20 6h.01' },
  { key: 'garage', label: 'GARAGE', icon: 'M3 11l9-6 9 6v9H3zM8 20v-5h8v5' },
];

export default function App() {
  const theme = useSettings().theme;
  const [fontsLoaded, fontError] = useFonts({ ChakraPetch_600SemiBold, ChakraPetch_700Bold, ChakraPetch_700Bold_Italic, JetBrainsMono_500Medium, JetBrainsMono_700Bold });
  // CI device probe: only an explicit adb intent carrying a zlinkprobe:// URL opens it (no intent filter, no UI entry)
  const [probe, setProbe] = useState<string | null>(null);
  useEffect(() => { Linking.getInitialURL().then((u) => { if (u?.startsWith(PROBE_SCHEME)) setProbe(u); }).catch(() => undefined); }, []);
  applyTheme(theme);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#07090C' }} />;
  if (probe) return <Probe url={probe} />;
  return <Shell key={theme} theme={theme} />;
}

let lastTab: Tab = 'live'; // survives the remount when the theme changes

function Shell({ theme }: { theme: 'night' | 'day' }) {
  const [tab, setTabState] = useState<Tab>(lastTab);
  const setTab = (t: Tab) => { lastTab = t; setTabState(t); };
  const st = useS();
  const [trip, setTrip] = useState<TripSummary | null>(null);
  const [cockpit, setCockpit] = useState(false);
  const [landscape, setLandscape] = useState(false); // trip replay in the landscape cockpit layout
  useEffect(() => { startUpdater(AppState); }, []);
  useLandscapeLock(landscape && !!trip && !cockpit); // checks GitHub now and whenever ZLink comes back to the front
  if (cockpit) return <Cockpit exit={() => setCockpit(false)} openCoach={() => { setCockpit(false); setTrip(null); setTab('coach'); }} />;
  return (
    <SafeAreaProvider>
      <StatusBar style={theme === 'day' ? 'dark' : 'light'} />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
        <UpdateBanner />
        <View style={{ flex: 1 }}>
          {trip ? (
            <TripDetail key={trip.id} trip={trip} back={() => { setLandscape(false); setTrip(null); }} landscape={landscape} setLandscape={setLandscape} openTrip={setTrip} />
          ) : tab === 'live' ? (
            <Dashboard goGarage={() => setTab('garage')} openCockpit={() => setCockpit(true)} />
          ) : tab === 'coach' ? (
            <Coach />
          ) : tab === 'data' ? (
            <AllData />
          ) : tab === 'trips' ? (
            <Trips open={setTrip} />
          ) : (
            <Garage onConnected={() => setTab('live')} />
          )}
        </View>
        <View style={st.bar}>
          {TABS.map((t) => {
            const on = tab === t.key && !trip;
            return (
              <Pressable key={t.key} style={st.tab} onPress={() => { setTrip(null); setTab(t.key); }}>
                <Svg width={22} height={22} viewBox="0 0 24 24">
                  <Path d={t.icon} stroke={on ? C.accent : C.faint} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
                {on && <View style={st.glow} />}
                <Text style={[st.label, on && { color: C.accent }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const useS = themed(() => StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.panel },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  glow: { position: 'absolute', top: 0, width: 28, height: 2, borderRadius: 1, backgroundColor: C.accent, shadowColor: C.accent, shadowOpacity: 1, shadowRadius: 6, elevation: 4 },
  label: { color: C.faint, fontSize: 10, fontFamily: F.label, letterSpacing: 1.5, marginTop: 2 },
}));
