import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Dashboard } from './src/screens/Dashboard';
import { AllData } from './src/screens/AllData';
import { Trips } from './src/screens/Trips';
import { TripDetail } from './src/screens/TripDetail';
import { Garage } from './src/screens/Garage';
import { TripSummary } from './src/db/trips';
import { C } from './src/ui/theme';

type Tab = 'live' | 'data' | 'trips' | 'garage';
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'live', label: 'Live', icon: '◉' },
  { key: 'data', label: 'Data', icon: '≡' },
  { key: 'trips', label: 'Trips', icon: '⌁' },
  { key: 'garage', label: 'Garage', icon: '⚙' },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('live');
  const [trip, setTrip] = useState<TripSummary | null>(null);
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={['top', 'bottom']}>
        <View style={{ flex: 1 }}>
          {trip ? (
            <TripDetail trip={trip} back={() => setTrip(null)} />
          ) : tab === 'live' ? (
            <Dashboard goGarage={() => setTab('garage')} />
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
                <Text style={[st.icon, on && { color: C.accent }]}>{t.icon}</Text>
                <Text style={[st.label, on && { color: C.accent }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const st = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.panel },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  icon: { color: C.faint, fontSize: 20 },
  label: { color: C.faint, fontSize: 11, fontWeight: '700', marginTop: 2 },
});
