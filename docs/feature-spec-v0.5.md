# ZLink Feature Specification v0.5 — additions

Dec 10, 2026 · builds on v0.4 (everything in v0.3 and v0.4 is kept as is)

## Summary

v0.5 adds four groups: polling safeguards and verification flags, VR30DDTT protection and performance modules, the AI race engineer, and watch/ecosystem tools. The first three groups are coded in this round (typed, bundled, tested on simulated drives). The watch, the PC viewer, audio sync and 3D replay are specified here and need native or extra work, as noted.

| # | Feature | Status in code | Needs Nissan code? | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Polling budget isolation | Built | No | `ws_*` polled at 10 Hz, Drag mode only |
| 1.2 | PID 0D speed source / PID 0F location flags | Built | No | Garage → Advanced |
| 1.3 | Haptic + spoken cues | Built | No | expo-haptics, expo-speech |
| 2.1 | OPC solenoid watchdog + P06DA suppress | Built | Yes (`oilPress`) | Silent until the slot is found |
| 2.2 | Heat-soak predictor (pulls remaining) | Built | No | Better with `ambient` PID 46 |
| 2.3 | Wastegate drift baseline | Built (per-trip ramp + drift) | No | Needs 3+ trips at similar ambient |
| 2.4 | 6MT virtual dyno | Built (curves, SAE, storage) | No | Before/after overlay UI next |
| 2.5 | Heel-toe window + boost retention | Built | No | Band drawn on the tach |
| 3.1 | Post-drive debrief | Built (Claude + on-device) | No | Cached in `trips.ai_debrief` |
| 3.2 | Longitudinal drift detection | Built (engine) | No | UI card next |
| 3.3 | Ask Your Z chat | Built (engine + tools) | No | Chat screen next |
| 3.4 | Voice race engineer | Partial (end-of-drive recap, cues) | No | Warm-up / sector callouts next |
| 3.5 | AI Mode 22 hex decoder | Built (engine) | No | Scanner capture UI next |
| 4.1 | Galaxy Watch companion | Phone side built | No | Needs native module + Wear OS app |
| 4.2 | View on PC (local Wi-Fi) | Spec only | No | Needs a native HTTP server module |
| 4.3 | Audio sync + 3D elevation ribbon | Spec only | No | Mic needs expo-audio; 3D needs a WebGL map |
| 4.4 | Density altitude, warm-up ETA, turbo cool-down | Built | No | DA uses the car's own baro + ambient |
| 4.4 | Mode 02 / 07 / readiness, mods log | Mods log built; diagnostics next | No | |

## Decisions made

- **Cloud AI: Claude with Jay's own API key** (chosen Dec 10). The key is pasted in Garage → AI Race Engineer and stored in Android's encrypted storage (expo-secure-store). It never enters the database, exports or logs. Model: `claude-opus-5-5` with server-side fallback on. A debrief costs about 1–2 cents. Only trip statistics are sent: no GPS route, no coordinates (the SQL tool refuses `lat`/`lon`). With no key, no signal, or an error, the on-device rules engine writes the debrief instead.
- **On-device LLM (llama.rn / LiteRT) is not used.** It would need a 1–2 GB model download plus a native module, and would be weaker at tool calling and hex decoding. The rules engine covers the offline case.
- **Density altitude needs no weather API.** The car reports barometric pressure (PID 33) and ambient air temperature (PID 46), which is all the dry-air DA formula needs. A weather lookup would only add humidity (worth a few hundred feet on humid days), and it would send the trip's location to a third party, so it stays optional and off.

## 1. Hardware and polling safeguards

### 1.1 Polling budget isolation

- Custom Mode 22 channels whose key starts with `ws_` (wheel speeds) are polled round-robin at about 10 Hz each, **only when the drive mode is Drag**. In every other mode they are not polled at all, and stale values are cleared so slip falls back to PID 0D vs GPS.
- All other Mode 22 channels share about one query per second, as before.
- Fast PIDs (RPM, speed, throttle, MAP, load) are read every cycle with STN batching. On an OBDLink MX+ class adapter that is roughly 15–25 Hz with 4 wheel channels absent. Each extra Mode 22 query costs one round trip (≈25–40 ms), so 4 wheel channels at 10 Hz cost most of the bus. That is why it is Drag-only.
- Optimisation to verify on the car: Nissan ABS modules often return all four wheel speeds in one DID. If so, one query feeds all four slots (formulas can now use reply bytes A–H).

### 1.2 PID verification flags (Garage → Advanced)

| Flag | Options | Effect |
| --- | --- | --- |
| PID 0D speed source | Driven rear wheels / 4-wheel ABS average | Wheel slip from PID 0D vs GPS is ×2 for the ABS average, because the non-driven fronts dilute rear spin by half |
| PID 0F intake temp location | After intercooler (CAT) / Before turbos (ambient) | Intercooler efficiency and heat-soak use 0F as charge air (post-IC) or as the inlet reference (pre-turbo, then `cact` slot is required for charge air) |

How to verify each on the car is shown under the toggles.

### 1.3 Audio and haptic cues

One dispatcher (`src/telemetry/cues.ts`) for phone haptics, short spoken words, and watch wrist patterns. It fires on rising edges only, with per-cue cooldowns and priority: oil pressure / knock (5) > heat soak (3) > shift / reconnect (2) > rev-match (1).

| Cue | Phone haptic | Spoken | Watch |
| --- | --- | --- | --- |
| ▲ SHIFT NOW | Heavy impact | "Shift" | Double tap |
| Rev-match target shown | Selection tick | — | Soft tick |
| Blip landed in window | Success | — | Single tick |
| Heat soak (0 pulls left) | Warning | "Heat soak" | Triple pulse |
| Knock / low oil pressure | Error | "Knock" / "Oil pressure" | Continuous 1.2 s buzz |

Spoken cues use the phone's text-to-speech, which plays through car Bluetooth audio when connected. A real chime sound would need bundled audio files (expo-audio); TTS was chosen so there are no assets to ship.

## 2. VR30DDTT protection and performance

### 2.1 OPC solenoid watchdog (B4 extension)

The VR30DDTT oil pump has a low-pressure stage and a high-pressure stage switched by the oil pressure control (OPC) solenoid. The switch point is not published by Nissan; ~3,500 rpm under load is the community figure, so it is a tunable (`opcRpm`).

- Arm when rpm crosses `opcRpm` upward with load > 50%.
- Expect oil pressure to rise ≥ 80 kPa above the pre-cross value within 400 ms (≥ 40 kPa if the `opcSol` slot reports the command).
- Step after 400 ms → **lag** event. No step within 1.5 s → **noStep** event.
- Always on (also with a delete): pressure below 69 kPa per 1,000 rpm (the 10 psi per 1,000 rpm rule) with warm oil above 1,500 rpm → **low** event, critical cue.
- `opcDelete` toggle: skips the step check and removes P06DA from the trouble-code list.
- Needs the `oilPress` Mode 22 slot. Without it the watchdog is silent.

### 2.2 Ambient-normalised heat-soak predictor (B8 extension)

- Tracks charge-air temp (CAT) minus ambient continuously.
- Learns **rise per pull** (CAT change across each WOT pull, EMA; prior 9 °C stock, 6 °C with `upgradedHx`) and **recovery rate** k (fraction of excess heat shed per second while cruising).
- Limit = the CAT where Knock Guard last saw timing pulled (learned), otherwise the heat-soak setting (57 °C / 135 °F).
- Pulls remaining = ⌊(limit − CAT) / risePerPull⌋. Cruise seconds to earn a pull = risePerPull / (k × (CAT − ambient − 4)), capped at 10 minutes.
- Shown as a Live alert ("About 2 pulls left… ~45 s of cruising earns one back") and fires the heat-soak cue at zero.

### 2.3 Wastegate actuator drift baseline (B7 extension)

- Per trip: on WOT 3rd/4th pulls passing 1,800 → 2,800 rpm, record kPa of boost gained per 1,000 rpm and the rpm where boost first reaches 100 kPa (`TripSummary.spool`), with ambient temp.
- Drift: compare the latest ramp to past trips within ±8 °C ambient (needs 3+). Flag at ≥ 12% slower ramp or ≥ 250 rpm later spool ("watch"), ≥ 20% ("act").
- Candid note: slower spool has several causes (boost leak, sensor, fuel, heat). The flag says "check", not "wastegate".

### 2.4 6MT virtual dyno

Inputs: gear ratios 3.795 / 2.325 / 1.625 / 1.272 / 1.000 / 0.795, final drive 3.538, tire circumference, curb weight (default 1,604 kg) + driver (80 kg), drag area CdA (0.66 m², tunable), GPS road slope, OBD speed, phone longitudinal G, baro and ambient.

- **Pull detection:** throttle > 90% in 3rd or 4th, rpm rising, ≥ 1.5 s and ≥ 1,500 rpm. Covers roll-ons from ~2,500 rpm and through-the-gears runs (3rd starts ~4,500 rpm).
- **Force:** F = m_eff·a + C_rr·m·g + ½ρ·CdA·v² + m·g·sin(slope), with m_eff = m × (1.04 + 0.0025 × overall ratio²) for rotating mass, C_rr = 0.012, ρ from baro and ambient.
- **Power:** P = F × v → WHP, binned per 250 rpm and smoothed. Torque shown as WHP × 5252 / rpm (lb-ft at engine-rpm equivalent).
- **Correction:** SAE J1349, CF = 1.18 × (99 / P_baro) × √((T+273)/298) − 0.18.
- **Quality score** penalises throttle deviation and road slope.
- **Storage:** every clean pull goes into `dyno_runs` with its curve, DA and a label ("before HX"). Before/after overlay: `compareCurves(a, b)` gives Δwhp and % per rpm bin; the Garage overlay screen is next.
- Accuracy: about ±5–8% absolute, mainly from mass, CdA and slope. Good for comparing runs on the same road, gear and similar weather. Not a chassis dyno.

### 2.5 Heel-toe window and upshift boost retention

- While braking with the clutch about to go in (no SynchroRev), the shift HUD already shows the blip target for one gear down. The tachometer now draws the **window**: target ± 4% (min ± 150 rpm) as a band outside the arc. Cyan while waiting, green once engine rpm is inside it. Success haptic when the blip lands.
- **Boost retention:** for 2→3 and 3→4 upshifts under boost (> 60 kPa), time from throttle lift (or clutch-in for flat-foot shifts) to boost back at 90% of the pre-lift value, plus the boost dip. Shown on Trip Detail under the dyno (green < 700 ms, yellow < 1,200 ms).

## 3. AI race engineer

### 3.1 Post-drive debrief

- Trigger: trip ends (RPM 0 for 15 s). Runs in the background, also on first open of Trip Detail if missing.
- Input: `DebriefInput` (shift counts and worst rev-match errors, top corners, knock, pulls, boost retention, thermal peaks, smoothness, runs, DA, heart rate, and a comparison with the last 10 trips). No location data.
- Prompt: 3–4 sentences, plain text; safety items (knock, heat soak) first; one concrete thing to change; driver's units; never invent numbers.
- Cloud: Claude (`claude-opus-5-5`, low effort). On-device: `rulesDebrief()` produces the same shape deterministically.
- Cached in `trips.ai_debrief` + `trips.ai_model`. Regenerate button on Trip Detail.

### 3.2 Cross-trip pattern detection

`analyzeDrift(trips, mods)` over a 30-day window, last 7 days vs baseline:

| Check | Signal | Flag when |
| --- | --- | --- |
| Fuel / octane sensitivity | Knock events per boosted minute, grouped by the last fuel entry before each trip | Worst fuel > 0.2/min and > 2× the best |
| Spool drift | §2.3 ramp vs baseline | ≥ 12% slower or ≥ 250 rpm later |
| Clutch engagement | Mean clutch-in → lock-up time on upshifts, 30-day slope | Rising > 15% of baseline per month |
| Cold-crank battery | Lowest voltage while cranking (5 s pre-roll now recorded) | < 9.6 V, or 0.5 V below baseline |

Numbers always come from the analyzer; the cloud model only rewords them (`explainDrift`). Fuel trims tied to fuel entries are next once fuel-trim PIDs (06/07) are confirmed on the car.

### 3.3 Ask Your Z

- Claude tool-calling loop (`askWithTools`, up to 6 turns) over local read-only tools: `list_trips`, `get_runs`, `get_pulls`, `get_mods`, `get_dyno_runs`, and an advanced `sql_select` (single SELECT only, no location columns).
- Examples: "fastest 3rd-gear pull and its charge-air temp" → `get_pulls` + trip CAT; "0–60 before vs after the heat exchanger" → `get_mods` + `get_runs` split by install date, with DA for context.
- Needs the cloud setting and a key. Chat screen in Trips/Garage is next.

### 3.4 Live voice race engineer

- Built: end-of-drive spoken recap (~10 s) and spoken cues.
- Next: warm-up countdown ("Oil at 112°F, keep revs under 4,000 for about 4 minutes") from `warmupEta`, sector PB callouts on saved routes, heat-soak cool-down advisories. Rule: speak only when lateral G < 0.2 and throttle steady, or at start/park.

### 3.5 AI-assisted Mode 22 hex decoder

1. Capture 15 s of a DID alongside RPM, coolant, speed, throttle.
2. **On the phone:** every byte and big-endian pair (bytes A–H) is correlated against each reference. Fits with |r| ≥ 0.95 get a formula with the scale snapped to standard OBD scalings (e.g. `(C*256+D)/4`, `B-40`). Tested: both planted signals recovered exactly.
3. **Optional cloud step:** the stats and correlations (not raw logs) go to Claude, which names each field, proposes a slot key and confidence, constrained to a JSON schema. Suggested formulas are re-validated by the app's formula parser before they're offered.
4. Jay confirms and assigns slots in the Data tab (capture UI next).

Custom-channel formulas now accept reply bytes A–H (was A–D).

## 4. Watch and ecosystem

### 4.1 Galaxy Watch companion

Phone side built (`src/wear/watchBridge.ts`): message paths, vibration patterns, tile updates (oil temp, push score, gear, max 1/s), heart-rate ingestion (stamped into live samples as `v.hr`, raw rows into `biometrics`, trip max/avg in the summary).

Needs two native pieces that JavaScript can't provide:

1. **Phone native module** `modules/zlink-wear` (Expo module, Kotlin) wrapping Google's Wearable Data Layer (`MessageClient`), exposing `isPaired()`, `sendMessage(path, json)` and a `message` event. Built by the existing GitHub Actions APK build.
2. **Separate Wear OS app** (Kotlin + Compose for Wear OS): Health Services for live heart rate, `VibrationEffect.createWaveform` for the patterns, a Tiles API tile. Same package name (`com.jay.zlink`) and signing key so the Data Layer pairs them. Sideloaded to the watch over Wi-Fi ADB. Galaxy Watch 4 and later run Wear OS.

Until both exist the watch switch is a safe no-op.

### 4.2 View on PC (local Wi-Fi)

- One-tap toggle in Trips starts a local HTTP server on the phone (port 8765), shows the URL (`http://<phone-ip>:8765`) and a 6-digit PIN.
- Serves a single-page viewer (same chart and map code as the web preview) with JSON endpoints for trips, frames, scans. No cloud.
- Needs a native HTTP server module (no Expo module exists). Stops automatically when the app leaves the foreground.

### 4.3 Audio-only telemetry sync and 3D elevation ribbon

- Audio: cabin/exhaust recording via the phone mic (expo-audio, AAC ~1 MB/min), timestamp-aligned to frames, scrubbed with playback. Needs microphone permission.
- 3D ribbon: tilted map, route height scaled by speed or boost, ribbon banked by lateral G. Needs a WebGL map (MapLibre GL JS in the WebView), which replaces Leaflet for this view.

### 4.4 Pre-drive intelligence and diagnostics

- **Density altitude** on every trip and run (`trips.density_altitude`, `TripSummary.densityAltFt`), from the car's baro and ambient. Built.
- **Warm-up countdown**: linear fit of the last ~60 s of oil temp → "~3m 20s" in the oil warm-up alert. Built.
- **Turbo cool-down timer**: weighted boost-seconds from the last minute → recommended idle 0–90 s, shown at idle. Built.
- **Mods, setup and fuel log**: Garage section with one-tap fill-ups (91 / 93 / E30 / E85) and free-text mods. Built. Trend-chart stamps next.
- **Mode 02 freeze frame, Mode 07 pending codes, Mode 01 PID 01 readiness**: next round (ELM commands `02 02 00`, `07`, `01 01`).

## Data model diff (v0.5)

### SQLite migration 1 (`PRAGMA user_version` 0 → 1)

```sql
ALTER TABLE trips ADD COLUMN ai_debrief TEXT;
ALTER TABLE trips ADD COLUMN ai_model TEXT;
ALTER TABLE trips ADD COLUMN density_altitude REAL;
CREATE TABLE mods_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, octane TEXT, notes TEXT);
CREATE TABLE biometrics (trip_id INTEGER, t INTEGER NOT NULL, hr INTEGER NOT NULL, source TEXT);
CREATE TABLE dyno_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, trip_id INTEGER, at INTEGER NOT NULL, gear INTEGER, label TEXT,
  peak_whp REAL, peak_whp_rpm REAL, peak_tq REAL, peak_tq_rpm REAL, density_altitude REAL, corrected INTEGER DEFAULT 1, curve TEXT);
```

Migrations run once, in a transaction, from `src/db/trips.ts` `MIGRATIONS`.

### TypeScript

```ts
// TripSummary (new optional fields; older trips lack them)
pulls?: Pull[]; boostRetention?: BoostRetention[]; spool?: SpoolRamp | null;
crankMinV?: number | null; ambientC?: number | null; densityAltFt?: number | null;
hrMax?: number | null; hrAvg?: number | null;
// ShiftLog gains ms?: number (clutch-in to lock-up)

type ModEntry = { id; at; kind: 'mod' | 'fuel' | 'setup' | 'service'; title; octane?; notes? };
type DynoRun = { id; tripId; at; gear; label; peakWhp; peakWhpRpm; peakTq; peakTqRpm; densityAltFt; corrected; curve: { rpm; whp; tq }[] };
```

### New feature slots

`oilPress` (kPa), `opcSol` (0/1), `clutchSw` (0/1), `brakeSw` (0/1), `fuelPressHi` (MPa), `hxTemp` (°C).

### New settings

`speedSource`, `iatLocation`, `opcDelete`, `upgradedHx`, `curbKg`, `driverKg`, `cdA`, `opcRpm`, `haptics`, `voiceCues`, `watch`, `ai` ('cloud' | 'rules' | 'off').

## Code map (new in v0.5)

| File | What |
| --- | --- |
| `src/telemetry/virtualDyno.ts` | Dyno, SAE/DA, boost retention, spool ramp + drift, OPC watchdog, P06DA filter |
| `src/ai/claude.ts` | Anthropic client, secure key storage, JSON and tool-calling helpers |
| `src/ai/raceEngineer.ts` | Debrief input/prompt/rules, drift analyzer, Ask Your Z tools, hex correlator + cloud decoder, spoken recap |
| `src/wear/watchBridge.ts` | Wear OS protocol, patterns, tile, heart rate |
| `src/telemetry/cues.ts` | Haptic / voice / watch cue dispatcher |
| `src/telemetry/derived.ts` | + HeatSoakPredictor, warmupEta, turboCooldownSec, heel-toe window, new slots |
| `src/screens/GarageAdvanced.tsx` | AI key, mods/fuel log, Advanced flags, cues and watch |
| `src/screens/TripExtras.tsx` | Debrief card, virtual dyno + boost retention card |

## Next build order

1. Ask Your Z chat screen + drift card on Trips.
2. Dyno before/after overlay in Garage.
3. Mode 22 capture UI for the hex decoder.
4. Diagnostics: freeze frame, pending codes, readiness.
5. Voice warm-up and sector callouts.
6. Watch native module + Wear OS app.
7. PC viewer, audio sync, 3D ribbon.
