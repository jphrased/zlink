import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text } from 'react-native';
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { markIntroSeen } from '../ui/introFlag';

const SOURCE = require('../../assets/intro.mp4');
const LOAD_TIMEOUT_MS = 4000; // never hold the app behind a video that won't load

// First-launch intro: full screen over the app, any tap skips it, fades out at the end.
export function IntroVideo({ onDone }: { onDone: () => void }) {
  const player = useVideoPlayer(SOURCE, (p) => { p.loop = false; p.play(); });
  const fade = useRef(new Animated.Value(1)).current;
  const [leaving, setLeaving] = useState(false);
  const done = useRef(false);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    setLeaving(true);
    markIntroSeen();
    try { player.pause(); } catch {}
    Animated.timing(fade, { toValue: 0, duration: 380, useNativeDriver: true }).start(() => onDone());
  };

  useEventListener(player, 'playToEnd', finish);
  useEventListener(player, 'statusChange', ({ status }) => { if (status === 'error') finish(); });
  useEffect(() => {
    const t = setTimeout(() => {
      let ok = false;
      try { ok = player.status === 'readyToPlay' || player.playing || player.currentTime > 0; } catch {}
      if (!ok) finish();
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.root, { opacity: fade }]} pointerEvents={leaving ? 'none' : 'auto'}>
      <Pressable style={StyleSheet.absoluteFill} onPress={finish} accessibilityRole="button" accessibilityLabel="Skip intro">
        <VideoView style={StyleSheet.absoluteFill} player={player} contentFit="cover" nativeControls={false} pointerEvents="none" />
        <Text style={s.hint}>TAP TO SKIP</Text>
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  root: { backgroundColor: '#000', zIndex: 100, elevation: 100 },
  hint: { position: 'absolute', bottom: 48, alignSelf: 'center', color: 'rgba(255,255,255,0.55)', fontSize: 11, letterSpacing: 2.4 },
});
