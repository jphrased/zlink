import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { C, F, themed } from '../ui/theme';
import { engine } from '../telemetry/engine';
import { ChannelMeta, CONF_COLOR } from '../telemetry/sources';
import { watchLastHeard } from '../wear/watchBridge';
import { fmt, useUnits } from '../ui/units';
import { useEngine } from './useEngine';

/** Tap any gauge or tile → this sheet: exact source, update rate, measured vs estimated. */
export function ChannelSheet({ channel, onClose }: { channel: string | null; onClose: () => void }) {
  const st = useSt();
  const [meta, setMeta] = useState<ChannelMeta | null>(null);
  const u = useUnits();
  const other = channel ? engine.compare(channel) : null;
  useEffect(() => {
    if (!channel) return;
    const upd = () => setMeta(engine.channelInfo(channel));
    upd();
    const t = setInterval(upd, 500);
    return () => clearInterval(t);
  }, [channel]);
  return (
    <Modal visible={!!channel} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose} />
      {meta && (
        <View style={st.sheet}>
          <View style={st.grab} />
          <Text style={st.title}>{meta.label.toUpperCase()}</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginVertical: 10 }}>
            <Badge text={meta.source ?? 'NONE'} color={C.accent2} />
            <Badge text={meta.confidence} color={CONF_COLOR[meta.confidence]} />
          </View>
          <Row k="Source" v={meta.origin} />
          <Row k="Update rate" v={meta.hz != null ? `${meta.hz} Hz` : '--'} />
          <Row k="Last value" v={meta.ageMs != null ? (meta.ageMs < 1000 ? 'just now' : `${(meta.ageMs / 1000).toFixed(1)} s ago`) : '--'} />
          {other && <Row k={channel === 'boost' ? 'Air pressure from' : 'Shown from'} v={other.from} />}
          {other && <Row k={`Compared with ${other.other}`} v={other.value == null ? 'no reading' : `${other.unit === 'kmh' ? `${Math.round(fmt.speed(other.value, u))} ${fmt.speedUnit(u)}` : `${other.value.toFixed(1)} kPa`} · ${other.agree ? 'agrees' : 'DISAGREES'}`} />}
          <Text style={st.how}>{meta.how}</Text>
        </View>
      )}
    </Modal>
  );
}

/** Confidence dot colour for a tile (refreshes with the screen). */
export const confColor = (key: string) => CONF_COLOR[engine.channelInfo(key).confidence];

function Row({ k, v }: { k: string; v: string }) {
  const st = useSt();
  return (
    <View style={st.row}>
      <Text style={st.k}>{k}</Text>
      <Text style={st.v}>{v}</Text>
    </View>
  );
}

export function Badge({ text, color }: { text: string; color: string }) {
  const st = useSt();
  return (
    <View style={[st.badge, { borderColor: color, backgroundColor: color + '22' }]}>
      <Text style={[st.badgeText, { color }]}>{text}</Text>
    </View>
  );
}

/** Live header: OBD / PHONE / SIM, plus WATCH when the watch is talking. */
export function SourceBadge() {
  const s = useEngine();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 2000); return () => clearInterval(t); }, []);
  if (s.status !== 'live') return null;
  const kind = engine.connectKind;
  const main = kind === 'sim' ? 'SIM' : kind === 'phone' ? 'PHONE' : 'OBD';
  const h = watchLastHeard();
  const watch = h != null && Date.now() - h < 30000;
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      <Badge text={main} color={main === 'OBD' ? C.good : main === 'SIM' ? C.violet : C.accent2} />
      {watch && <Badge text="WATCH" color={C.accent2} />}
    </View>
  );
}

const useSt = themed(() => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 18, paddingBottom: 30, borderTopWidth: 1, borderColor: C.line },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: C.line, marginBottom: 12 },
  title: { color: C.text, fontFamily: F.label, fontSize: 16, letterSpacing: 1.5 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, gap: 12 },
  k: { color: C.dim, fontFamily: F.label, fontSize: 12 },
  v: { color: C.text, fontFamily: F.mono, fontSize: 12, flex: 1, textAlign: 'right' },
  how: { color: C.dim, fontSize: 13, marginTop: 12, lineHeight: 19 },
  badge: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { fontFamily: F.label, fontSize: 10, letterSpacing: 1 },
}));
