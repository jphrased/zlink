import React, { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Linking, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { ChakraPetch_600SemiBold } from '@expo-google-fonts/chakra-petch/600SemiBold';
import { ChakraPetch_700Bold } from '@expo-google-fonts/chakra-petch/700Bold';
import { ChakraPetch_700Bold_Italic } from '@expo-google-fonts/chakra-petch/700Bold_Italic';
import { JetBrainsMono_500Medium } from '@expo-google-fonts/jetbrains-mono/500Medium';
import { JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono/700Bold';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Dashboard } from './src/screens/Dashboard';
import { AllData } from './src/screens/AllData';
import { Trips } from './src/screens/Trips';
import { TripDetail } from './src/screens/TripDetail';
import { Garage } from './src/screens/Garage';
import { Cockpit } from './src/screens/Cockpit';
import { useLandscapeLock } from './src/screens/LandscapeReplay';
import { Coach } from './src/screens/Coach';
import { listTrips, TripSummary } from './src/db/trips';
import type { DriveMoment } from './src/telemetry/lastDrive';
import { applyTheme, C } from './src/ui/theme';
import { useSettings } from './src/telemetry/settings';
import { UpdateBanner } from './src/screens/Updates';
import { startUpdater } from './src/update/updater';
import { Probe, PROBE_SCHEME } from './src/screens/Probe';
import { IntroVideo } from './src/screens/IntroVideo';
import { shouldShowIntro } from './src/ui/introFlag';
import { AppTabs, type Tab } from './src/screens/AppTabs';

export default function App() {
  const theme = useSettings().theme;
  const [fontsLoaded, fontError] = useFonts({ ChakraPetch_600SemiBold, ChakraPetch_700Bold, ChakraPetch_700Bold_Italic, JetBrainsMono_500Medium, JetBrainsMono_700Bold });
  // CI device probe: only an explicit adb intent carrying a zlinkprobe:// URL opens it (no intent filter, no UI entry)
  const [probe, setProbe] = useState<string | null>(null);
  const [intro, setIntro] = useState(shouldShowIntro); // first launch only; a tap skips it
  useEffect(() => { Linking.getInitialURL().then((u) => { if (u?.startsWith(PROBE_SCHEME)) setProbe(u); }).catch(() => undefined); }, []);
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
  const [trip, setTrip] = useState<TripSummary | null>(null);
  const [moment, setMoment] = useState<DriveMoment | null>(null); // Trips → Last Drive: seek here once the trip loads
  const [cockpit, setCockpit] = useState(false);
  const [landscape, setLandscape] = useState(false); // trip replay in the landscape cockpit layout
  const [ask, setAsk] = useState<{ q?: string } | null>(null); // Live → "Ask AI Coach" on the latest drive
  const askCoach = (q?: string) => {
    listTrips(false).then((t) => { if (t[0]) { setAsk({ q }); setLandscape(false); setTrip(t[0]); } }).catch(() => undefined);
  };
  useEffect(() => { startUpdater(AppState); }, []);
  useLandscapeLock(landscape && !!trip && !cockpit); // checks GitHub now and whenever ZLink comes back to the front
  if (cockpit) return <Cockpit exit={() => setCockpit(false)} openCoach={() => { setCockpit(false); setTrip(null); setTab('coach'); }} />;
  return (
    <SafeAreaProvider>
      <StatusBar style={theme === 'day' ? 'dark' : 'light'} />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
        <UpdateBanner />
        {/* Edge-to-edge Android: the window no longer resizes for the keyboard, so composers pad up themselves. */}
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          {trip ? (
            <TripDetail key={trip.id} trip={trip} moment={moment} back={() => { setLandscape(false); setTrip(null); setAsk(null); setMoment(null); }} landscape={landscape} setLandscape={setLandscape} openTrip={(t) => { setAsk(null); setMoment(null); setTrip(t); }} ask={ask} />
          ) : tab === 'live' ? (
            <Dashboard goGarage={() => setTab('garage')} openCockpit={() => setCockpit(true)} askCoach={askCoach} openCoach={() => setTab('coach')} openTrips={() => setTab('trips')} />
          ) : tab === 'coach' ? (
            <Coach />
          ) : tab === 'data' ? (
            <AllData />
          ) : tab === 'trips' ? (
            <Trips open={(t, m) => { setMoment(m ?? null); setTrip(t); }} />
          ) : (
            <Garage onConnected={() => setTab('live')} />
          )}
        </KeyboardAvoidingView>
        <AppTabs tab={tab} tripOpen={!!trip} onTab={(t) => { setTrip(null); setAsk(null); setMoment(null); setTab(t); }} />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
