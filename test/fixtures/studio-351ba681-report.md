# ZLink drive report: trip 351ba681

- Car: 2025 Nissan Z (RZ34), VR30DDTT
- Started: 12/13/2026, 6:55:16 PM · duration 21:14 · mode daily · source obd
- 9.0 mi · max 6188 rpm · max boost 17.1 psi · max oil 190 °F · max coolant 196 °F · push score 22
- ZLink 0.9.0

> For the AI reading this: this is the black-box log of one drive. Times are mm:ss from the trip start. Please say what most likely went wrong (car, OBD adapter, Bluetooth, watch, or the app), what the driver marks line up with, and what to check or change first. Location data is deliberately not included.

## Diagnostics & Data Gaps

**Summary:** 0 driver marks · 69 OBD command failures · 0 adapter dropouts · 0 watch drops · 1 missed shift cue · 7 data gaps · 0 stalled values · 2 spikes · 0 app errors.

**Adapter:** STN2255 v5.13.1 via OBDLink MX+ 71802, protocol A6, 6-PID batching, 61 standard PIDs advertised.
**Fast loop rate:** 2.4 Hz (last measured).

### Timeline (mm:ss from trip start)

- `-01:00` obdError: Connect failed: java.io.IOException: read failed, socket might closed or timeout, read ret: -1
- `00:00` obdConnect: Connected: STN2255 v5.13.1, 6-PID batching, protocol A6, 36 PIDs
- `08:09` shiftCueMissed: 4→5 at 3113 rpm: no SHIFT cue (target 3200; rpm reading 42 ms old, loop 6.1 Hz)
- `09:37` gap: No samples for 2.4 s (recording gap)
- `09:37` gap: Engine load: no new reading for 2.4 s
- `09:37` gap: Manifold pressure: no new reading for 2.4 s
- `09:37` gap: Accelerator pedal: no new reading for 2.4 s
- `09:37` gap: Engine RPM: no new reading for 2.4 s
- `09:37` gap: Speed: no new reading for 2.4 s
- `09:37` gap: Throttle: no new reading for 2.4 s
- `10:51` spike: Throttle spike: 12.5 → 81.6 → 24.3
