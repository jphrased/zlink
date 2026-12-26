import React, { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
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
import { Garage, type GaragePage } from './src/screens/Garage';
import { Cockpit } from './src/screens/Cockpit';
import { useLandscapeLock } from './src/screens/LandscapeReplay';
import { Coach } from './src/screens/Coach';
import { AskCoach } from './src/screens/AskCoach';
import type { TripSummary } from './src/db/trips';
import type { DriveMoment } from './src/telemetry/lastDrive';
import { applyTheme, C, F, themed } from './src/ui/theme';
import { useSettings } from './src/telemetry/settings';
import { RecordingBanner } from './src/screens/RecordingBanner';
import { engine } from './src/telemetry/engine';
import { UpdateBanner } from './src/screens/Updates';
import { startUpdater } from './src/update/updater';
import { Probe, PROBE_SCHEME } from './src/screens/Probe';
import { IntroVideo } from './src/screens/IntroVideo';
import { prepareSounds, sound } from './src/audio/sounds';

type Tab = 'live' | 'coach' | 'data' | 'trips' | 'garage';
const TABS: { key: Tab; label: string; icon: string }[] = [
  // live signal, shift arrow, trace chart, route pins, car
  { key: 'live', label: 'LIVE', icon: 'M12 12h.01M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8' },
  { key: 'coach', label: 'COACH', icon: 'M12 19V6M7 11l5-5 5 5M6 21h12' },
  { key: 'data', label: 'DATA', icon: 'M4 4v16h16M7 15l4-5 3 3 5-7' },
  { key: 'trips', label: 'TRIPS', icon: 'M6 18a2 2 0 1 0 0-.01M18 8a2 2 0 1 0 0-.01M6 16c0-5 12-1 12-6M18 6V4' },
  { key: 'garage', label: 'GARAGE', icon: 'M4 16v-4l2-5h12l2 5v4zM4 16v2h3v-2M17 16v2h3v-2M7.5 13h.01M16.5 13h.01M6 12h12' },
];

export default function App() {
  const theme = useSettings().theme;
  const [fontsLoaded, fontError] = useFonts({ ChakraPetch_600SemiBold, ChakraPetch_700Bold, ChakraPetch_700Bold_Italic, JetBrainsMono_500Medium, JetBrainsMono_700Bold });
  // CI device probe: only an explicit adb intent carrying a zlinkprobe:// URL opens it (no intent filter, no UI entry)
  const [probe, setProbe] = useState<string | null>(null);
  // Plays every time the app starts fresh (not when it comes back from the background); a tap skips it.
  const [intro, setIntro] = useState(true);
  useEffect(() => { Linking.getInitialURL().then((u) => { if (u?.startsWith(PROBE_SCHEME)) setProbe(u); }).catch(() => undefined); }, []);
  useEffect(() => { void engine.recover(); prepareSounds(); }, []);
  applyTheme(theme);
  if (!fontsLoaded && !fontError) return <View style={{ flex: 1, backgroundColor: '#0B111E' }} />;
  if (probe) return <Probe url={probe} />;
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <Shell key={theme} theme={theme} />
      {intro && <IntroVideo onDone={() => setIntro(false)} />}
    </View>
  );
}

let lastTab: Tab = 'live'; // survives the remount when the theme changes

function Shell({ theme }: { theme: 'night' | 'day' }) {
  const [tab, setTabState] = useState<Tab>(lastTab);
  const setTab = (t: Tab) => { lastTab = t; setTabState(t); };
  const st = useS();
  const [garageEntry, setGarageEntry] = useState<GaragePage>('home');
  const [trip, setTrip] = useState<TripSummary | null>(null);
  const [moment, setMoment] = useState<DriveMoment | null>(null); // Trips → Last Drive: seek here once the trip loads
  const [cockpit, setCockpit] = useState(false);
  const [landscape, setLandscape] = useState(false); // trip replay in the landscape cockpit layout
  const [coachChat, setCoachChat] = useState(false); // AI Coach across all drives; a trip it opens comes back to it
  useEffect(() => { startUpdater(AppState); }, []);
  useLandscapeLock(landscape && !!trip && !cockpit); // checks GitHub now and whenever ZLink comes back to the front
  if (cockpit) return <Cockpit exit={() => setCockpit(false)} openCoach={() => { setCockpit(false); setTrip(null); setTab('coach'); }} />;
  return (
    <SafeAreaProvider>
      <StatusBar style={theme === 'day' ? 'dark' : 'light'} />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
        <UpdateBanner />
        <RecordingBanner />
        {/* Edge-to-edge Android: the window no longer resizes for the keyboard, so composers pad up themselves. */}
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {trip ? (
            <TripDetail key={trip.id} trip={trip} moment={moment} back={() => { setLandscape(false); setTrip(null); setMoment(null); }} landscape={landscape} setLandscape={setLandscape} openTrip={(t) => { setMoment(null); setTrip(t); }} />
          ) : coachChat ? (
            <AskCoach back={() => setCoachChat(false)} openTrip={(t, m) => { setMoment(m ?? null); setTrip(t); }} />
          ) : tab === 'live' ? (
            <Dashboard goGarage={() => { setGarageEntry('connections'); setTab('garage'); }} openCockpit={() => setCockpit(true)} askCoach={() => setCoachChat(true)} openCoach={() => setTab('coach')} openTrips={() => setTab('trips')} openTrip={(t, m) => { setMoment(m ?? null); setTrip(t); }} />
          ) : tab === 'coach' ? (
            <Coach />
          ) : tab === 'data' ? (
            <AllData />
          ) : tab === 'trips' ? (
            <Trips askCoach={() => setCoachChat(true)} open={(t, m) => { setMoment(m ?? null); setTrip(t); }} />
          ) : (
            <Garage key={garageEntry} initialPage={garageEntry} onConnected={() => setTab('live')} />
          )}
        </KeyboardAvoidingView>
        <View style={st.bar}>
          {TABS.map((t) => {
            const on = tab === t.key && !trip && !coachChat;
            return (
              <Pressable key={t.key} style={st.tab} onPress={() => { sound('precision'); setTrip(null); setCoachChat(false); setMoment(null); if (t.key === 'garage') setGarageEntry('home'); setTab(t.key); }} accessibilityRole="tab" accessibilityState={{ selected: on }}>
                {on && <View style={st.glow} />}
                <Svg width={24} height={24} viewBox="0 0 24 24">
                  <Path d={t.icon} stroke={on ? C.accent : C.faint} strokeWidth={1.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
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
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.bg === '#EEF2F7' ? C.panel : 'rgba(13,20,35,0.96)' },
  tab: { flex: 1, alignItems: 'center', paddingTop: 9, paddingBottom: 7 },
  glow: { position: 'absolute', top: -1, left: 6, right: 6, height: 2.5, borderRadius: 2, backgroundColor: C.accent, shadowColor: C.accent, shadowOpacity: 1, shadowRadius: 8, elevation: 4 },
  label: { color: C.faint, fontSize: 10, fontFamily: F.label, letterSpacing: 1.4, marginTop: 3 },
}));
