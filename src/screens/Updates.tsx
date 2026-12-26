import React, { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { Button, SectionTitle } from '../ui/components';
import { C, F, themed } from '../ui/theme';
import { setSettings, UPDATE_DEFAULTS, useSettings } from '../telemetry/settings';
import { checkForUpdates, dismiss, dismissWatch, installPhoneUpdate, sendWatchUpdate, useUpdate } from '../update/updater';

const mb = (b: number) => `${(b / 1048576).toFixed(1)} MB`;
const firstLine = (s: string) => s.split('\n')[0].slice(0, 90);

/** Slim banner above every tab when a newer phone build is waiting: one tap to install. */
export function UpdateBanner() {
  const u = useUpdate();
  const g = useS();
  const busy = u.phase === 'downloading' || u.phase === 'installing';
  if (!u.phone && u.watch && u.dismissedWatch !== u.watch.build) return <WatchBanner />;
  if (!u.phone || (u.dismissedBuild === u.phone.build && !busy)) return null;
  const pct = u.progress && u.progress.total > 0 ? Math.round((100 * u.progress.bytes) / u.progress.total) : null;
  return (
    <View style={g.banner}>
      <View style={{ flex: 1 }}>
        <Text style={g.bTitle}>ZLINK UPDATE · BUILD {u.phone.build}</Text>
        <Text style={g.bText} numberOfLines={2}>
          {u.phase === 'downloading' ? `Downloading… ${pct ?? 0}%` : u.phase === 'installing' ? 'Confirm in Android’s “Update ZLink?” sheet' : u.error ?? firstLine(u.manifest?.message ?? '')}
        </Text>
      </View>
      {!busy && <Button small kind="ghost" title="LATER" onPress={dismiss} />}
      <Button small title={busy ? '…' : 'INSTALL'} onPress={() => { if (!busy) void installPhoneUpdate(); }} />
    </View>
  );
}

/** The watch app is behind the phone's release. It only ever updates after a confirm on the watch, so say so here. */
function WatchBanner() {
  const u = useUpdate();
  const g = useS();
  return (
    <View style={g.banner}>
      <View style={{ flex: 1 }}>
        <Text style={g.bTitle}>WATCH APP IS OLD · BUILD {u.watchBuild} → {u.watch!.build}</Text>
        <Text style={g.bText} numberOfLines={3}>{u.watchNote ?? 'Send it, then open ZLink on the watch and confirm the install.'}</Text>
      </View>
      <Button small kind="ghost" title="LATER" onPress={dismissWatch} />
      <Button small title="SEND" onPress={() => void sendWatchUpdate()} />
    </View>
  );
}

/** Garage → App updates: current builds, manual check, watch push, toggles. */
export function UpdatesSection() {
  const u = useUpdate();
  const set = useSettings();
  const up = { ...UPDATE_DEFAULTS, ...set.updates };
  const g = useS();
  const [help, setHelp] = useState(false);
  if (u.phase === 'unsupported') return null;
  const busy = u.phase === 'checking' || u.phase === 'downloading' || u.phase === 'installing';
  const status = u.phase === 'checking' ? 'Checking GitHub…'
    : u.phase === 'current' ? `Up to date${u.checkedAt ? ` · checked ${new Date(u.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}`
    : u.phase === 'available' && u.phone ? `Build ${u.phone.build} is ready (${mb(u.phone.size)})`
    : u.phase === 'downloading' ? `Downloading… ${u.progress ? mb(u.progress.bytes) : ''}`
    : u.phase === 'installing' ? 'Waiting for Android’s install prompt'
    : u.error ?? '';
  return (
    <>
      <SectionTitle>APP UPDATES</SectionTitle>
      <View style={g.card}>
        <Text style={g.mono}>Phone  build {u.installed?.build ?? '–'}{u.installed?.version ? ` · v${u.installed.version}` : ''}</Text>
        <Text style={g.mono}>Watch  {u.watchBuild > 0 ? `build ${u.watchBuild}` : 'not seen yet (or older than 0.8: sideload once)'}</Text>
        {u.manifest && <Text style={g.mono}>GitHub build {u.manifest.build} · {u.manifest.commit.slice(0, 7)}</Text>}
        <Text style={[g.hint, u.phase === 'error' && { color: C.warn }]}>{status}</Text>
        {u.manifest?.message ? <Text style={g.hint}>“{firstLine(u.manifest.message)}”</Text> : null}

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <Button small kind="ghost" title={u.phase === 'checking' ? 'CHECKING…' : 'CHECK NOW'} onPress={() => { if (!busy) void checkForUpdates({ force: true }); }} />
          {u.phone && <Button small title={`INSTALL BUILD ${u.phone.build}`} onPress={() => { if (!busy) void installPhoneUpdate(); }} />}
          {u.watch && <Button small title={`SEND BUILD ${u.watch.build} TO WATCH`} onPress={() => void sendWatchUpdate()} />}
        </View>
        {u.watchNote && <Text style={g.hint}>{u.watchNote}</Text>}

        <Row label="Check every time ZLink opens"><Switch value={up.auto} onValueChange={(v) => setSettings({ updates: { ...up, auto: v } })} /></Row>
        <Row label="Send watch updates automatically"><Switch value={up.autoWatch} onValueChange={(v) => setSettings({ updates: { ...up, autoWatch: v } })} /></Row>

        <Button small kind="ghost" title={help ? 'HIDE HELP' : 'HELP: FIRST-TIME SETUP'} onPress={() => setHelp(!help)} style={{ marginTop: 6 }} />
        {help && (
          <>
            <Text style={g.hint}>Phone: the first Install asks once to “Allow from this source” for ZLink. After that every update is one tap on Android’s “Update ZLink?” sheet.</Text>
            <Text style={g.hint}>Watch: the phone sends the new watch app over Bluetooth; open ZLink on the watch and confirm. If the watch can’t show the “unknown apps” switch, run once from a computer: adb shell appops set com.jay.zlink REQUEST_INSTALL_PACKAGES allow</Text>
          </>
        )}
      </View>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  const g = useS();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6, gap: 10 }}>
      <Text style={[g.row, { flex: 1 }]}>{label}</Text>
      {children}
    </View>
  );
}

const useS = themed(() => StyleSheet.create({
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: C.panel, borderBottomWidth: 1, borderBottomColor: C.accent },
  bTitle: { color: C.accent, fontFamily: F.label, fontSize: 12, letterSpacing: 1 },
  bText: { color: C.dim, fontSize: 12, marginTop: 2 },
  card: { backgroundColor: C.panel, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: C.line, marginTop: 10 },
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  mono: { color: C.text, fontFamily: F.mono, fontSize: 12, marginTop: 2 },
  row: { color: C.text, fontSize: 14 },
}));
