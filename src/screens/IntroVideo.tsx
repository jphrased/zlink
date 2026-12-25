import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { introAudible, setIntroPlaying, sound } from '../audio/sounds';

const SOURCE = require('../../assets/intro.mp4');
const BURST_S = 4.72; // the light burst in intro.mp4
const STRIKE_S = 0.86; // the strike inside zl_ignition.ogg
/** ms from this point of the video until the startup sound must start (null = already past it) */
export const startupDelayMs = (videoS: number) => { const w = (BURST_S - STRIKE_S - videoS) * 1000; return w >= 0 ? Math.round(w) : null; };
const LOAD_TIMEOUT_MS = 4000; // never hold the app behind a video that won't load

// Intro on every fresh start: full screen over the app, any tap skips it, fades out at the end.
export function IntroVideo({ onDone }: { onDone: () => void }) {
  const player = useVideoPlayer(SOURCE, (p) => {
    p.loop = false;
    p.audioMixingMode = 'mixWithOthers'; // the default ('auto') takes audio focus and stops Spotify on every app start
    p.muted = !introAudible();
    p.play();
  });
  const hit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fade = useRef(new Animated.Value(1)).current;
  const [leaving, setLeaving] = useState(false);
  const done = useRef(false);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    if (hit.current) clearTimeout(hit.current);
    setLeaving(true);
    try { player.muted = true; player.pause(); } catch {} // skipping silences the clip at once
    Animated.timing(fade, { toValue: 0, duration: 380, useNativeDriver: true }).start(() => onDone());
  };

  useEventListener(player, 'playToEnd', finish);
  // the startup sound's strike lands on the light burst; skipping before that skips the sound too
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (hit.current) clearTimeout(hit.current);
    if (!isPlaying || done.current) return;
    const wait = startupDelayMs(player.currentTime);
    if (wait != null) hit.current = setTimeout(() => sound('ignition'), wait);
  });
  useEventListener(player, 'statusChange', ({ status }) => { if (status === 'error') finish(); });
  useEffect(() => {
    const t = setTimeout(() => {
      let ok = false;
      try { ok = player.status === 'readyToPlay' || player.playing || player.currentTime > 0; } catch {}
      if (!ok) finish();
    }, LOAD_TIMEOUT_MS);
    setIntroPlaying(true);
    return () => { clearTimeout(t); if (hit.current) clearTimeout(hit.current); setIntroPlaying(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.root, { opacity: fade }]} pointerEvents={leaving ? 'none' : 'auto'}>
      <VideoView style={StyleSheet.absoluteFill} player={player} contentFit="cover" nativeControls={false} pointerEvents="none" />
      {/* Android: expo-video's native view swallows touches (a Pressable around it never fired), so the tap target is a
          plain view stacked ABOVE the video, and the skip happens on finger-down rather than waiting for a clean release. */}
      <View
        style={StyleSheet.absoluteFill}
        collapsable={false}
        onStartShouldSetResponder={() => true}
        onResponderGrant={finish}
        accessible
        accessibilityRole="button"
        accessibilityLabel="Skip intro"
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={finish}
        testID="intro-skip"
      >
        <Text style={s.hint}>TAP TO SKIP</Text>
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  root: { backgroundColor: '#000', zIndex: 100, elevation: 100 },
  hint: { position: 'absolute', bottom: 48, alignSelf: 'center', color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 2.4 },
});
