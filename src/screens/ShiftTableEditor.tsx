/** Garage → Shift Coach: the shift points in use, by mode and gear. Tap one to change it (confirmed), or restore the locked table. */
import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { activeShiftPoints, SHIFT_EDIT, SHIFT_POINTS, shiftEditProblem, type ShiftRow } from '../../packages/telemetry-core/src/shiftPoints';
import { engine } from '../telemetry/engine';
import { editShiftPoint, restoreLockedShiftPoints, useShiftCalib } from '../telemetry/shiftCalib';
import { Button } from '../ui/components';
import { C, F, themed } from '../ui/theme';

const ROWS: [ShiftRow, string][] = [['dailyLight', 'Daily, light gas'], ['dailyFull', 'Daily, full gas'], ['spiritedLight', 'Spirited, light gas'], ['spiritedFull', 'Spirited, full gas'], ['backroad', 'Backroad'], ['circuit', 'Circuit'], ['drag', 'Drag']];
const NAME = Object.fromEntries(ROWS) as Record<ShiftRow, string>;
const n = (x: number) => x.toLocaleString('en-US');
const spot = (row: ShiftRow, i: number) => `${NAME[row]} ${i + 1}→${i + 2}`;
const moving = () => (engine.state.sample?.speed ?? 0) > 3;

export function ShiftTableEditor() {
  const g = useS();
  const calib = useShiftCalib();
  const table = activeShiftPoints().table;
  const [pick, setPick] = useState<{ row: ShiftRow; i: number; rpm: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const edited = Object.keys(calib.edits).length;
  const problem = pick && shiftEditProblem(table, pick.row, pick.i, pick.rpm);
  const run = (f: () => string | null | void) => {
    if (moving()) { setMsg('Stop the car first.'); return; }
    try { const why = f(); setMsg(why ?? null); if (!why) setPick(null); } catch { setMsg('Could not save. Nothing changed.'); }
  };
  const save = () => {
    if (!pick || problem) return;
    const { row, i, rpm } = pick;
    Alert.alert(`Change ${spot(row, i)}?`, `From ${n(table[row][i])} to ${n(rpm)} rpm. Coach uses it right away. The locked number is ${n(SHIFT_POINTS[row][i])}.`, [
      { text: 'Cancel', style: 'cancel' }, { text: 'Change it', onPress: () => run(() => editShiftPoint(row, i, rpm)) },
    ]);
  };
  return (
    <>
      <Text style={g.hint}>Coach's upshift rpm for each driving mode and gear. Tap a number to change it. Only your own confirmed change moves one.</Text>
      <View style={[g.line, { marginTop: 10 }]}>
        <Text style={[g.head, { flex: 1.7 }]}>MODE</Text>
        {[1, 2, 3, 4, 5].map((k) => <Text key={k} style={[g.head, g.cell]}>{`${k}→${k + 1}`}</Text>)}
      </View>
      {ROWS.map(([row, label]) => (
        <View key={row} style={g.line}>
          <Text style={[g.text, { flex: 1.7 }]}>{label}</Text>
          {table[row].map((rpm, i) => {
            const on = pick?.row === row && pick.i === i, mine = rpm !== SHIFT_POINTS[row][i];
            return (
              <Pressable key={i} accessibilityRole="button" accessibilityLabel={`${spot(row, i)}, ${n(rpm)} rpm${mine ? ', changed' : ''}`} style={[g.tap, on && g.on]} onPress={() => { setMsg(null); setPick(on ? null : { row, i, rpm }); }}>
                <Text style={[g.text, { textAlign: 'right' }, mine && { color: C.accent }]}>{n(rpm)}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
      {pick && (
        <View style={g.edit}>
          <Text style={g.text}>{spot(pick.row, pick.i)} · locked {n(SHIFT_POINTS[pick.row][pick.i])}</Text>
          <View style={g.step}>
            <Button small kind="ghost" title="−" onPress={() => setPick({ ...pick, rpm: Math.max(SHIFT_EDIT.min, pick.rpm - SHIFT_EDIT.step) })} />
            <Text style={g.rpm}>{n(pick.rpm)}</Text>
            <Button small kind="ghost" title="+" onPress={() => setPick({ ...pick, rpm: Math.min(SHIFT_EDIT.max, pick.rpm + SHIFT_EDIT.step) })} />
            <View style={{ flex: 1 }} />
            {!problem && pick.rpm !== table[pick.row][pick.i] && <Button small title="CHANGE" onPress={save} />}
          </View>
          <Text style={[g.hint, !!problem && { color: C.hot }]}>{problem ?? `Steps of ${SHIFT_EDIT.step}, from ${n(SHIFT_EDIT.min)} to ${n(SHIFT_EDIT.max)}.`}</Text>
        </View>
      )}
      {msg && <Text style={[g.hint, { color: C.hot }]}>{msg}</Text>}
      <Text style={g.hint}>{edited ? `${edited} changed (highlighted). The rest are your locked numbers.` : 'All your locked numbers.'} The watch without the phone always uses the locked ones.</Text>
      {edited > 0 && <Button small kind="ghost" title="RESTORE LOCKED TABLE" onPress={() => run(() => restoreLockedShiftPoints())} style={{ marginTop: 8 }} />}
      {calib.history.slice(0, 5).map((h) => (
        <Text key={h.n} style={g.hint}>{new Date(h.at).toLocaleDateString()} · {h.row ? `${spot(h.row, h.i)}: ${n(h.from)} to ${n(h.to)}` : 'Locked table restored'}</Text>
      ))}
    </>
  );
}

const useS = themed(() => StyleSheet.create({
  hint: { color: C.faint, fontSize: 12, lineHeight: 17, marginTop: 6 },
  head: { color: C.text, fontFamily: F.label, fontSize: 13, letterSpacing: 0.5 },
  text: { color: C.text, fontSize: 14 },
  line: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  cell: { flex: 1, textAlign: 'right', paddingRight: 4 },
  tap: { flex: 1, minHeight: 40, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: 'transparent', paddingRight: 4 },
  on: { borderColor: C.accent },
  edit: { marginTop: 8, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: C.line },
  step: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  rpm: { color: C.text, fontFamily: F.mono, fontSize: 20, minWidth: 72, textAlign: 'center' },
}));
