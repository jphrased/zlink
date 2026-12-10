# ZLink Feature Specification v0.6 — additions

Dec 10, 2026 · builds on v0.4 and v0.5 (everything there is kept)

## Summary

| # | Feature | Status in code | Notes |
| --- | --- | --- | --- |
| 1 | Mode-aware shift coach (phone + watch haptics) | Built | Learns daily habits in `shift_habits`; watch needs the native pieces from v0.5 §4.1 |
| 2 | "Show me this moment" deep-links | Built | Insight cards on Trip Detail, cloud or on-device |
| 3 | Time-in-range histograms + excursions | Built | Tap thermal / boost / RPM / throttle tiles |
| 4 | Weather fusion (Open-Meteo) | Built | On by default, can be turned off; sends the rounded start location |

Tested on simulated drives only (drag, daily, backroad), plus a mocked Open-Meteo response.

## 1. Mode-aware shift coach

Code: `src/telemetry/shiftCoach.ts`, wired in `engine.ts`; cues through `cues.ts` → phone haptics, spoken word, watch.

| Mode | Shift point | Suppression | Haptic |
| --- | --- | --- | --- |
| Daily | Your learned upshift rpm for (gear, throttle band, grade band); before 5 trips: 2,400 + 15 × throttle% + 60 × uphill grade%, max 3,200 | Throttle < 5% | Single crisp tap (watch amplitude 190, 35 ms) |
| Backroad | 5,200 + 12 × throttle%, +200 if throttle rising > 150 %/s, +250 if boost still building > 25 kPa/s, capped at the race optimum | \|gLat\| > 0.35 g, throttle < 50% | Firm double pulse (230, 2 × 70 ms) |
| Circuit / Drag | Race optimum per gear, minus reaction lead × current rpm rise rate (lead default 250 ms, tunable 0–600) | Throttle < 80% | Urgent triple burst (255, 3 × 60 ms) |

- **Learning (daily only).** Every completed upshift records the rpm just before the clutch, the throttle in gear, and the road grade (GPS altitude over the last 60–150 m). Cells: throttle bands < 15 / 15–30 / 30–50 / 50+ %, grade bands < −3 / ±3 / > +3 %. Running mean (capped at 40 samples so it drifts with you). Needs 5 trips and 3 shifts in a cell; otherwise the nearest cell for that gear, ±150 rpm for hills.
- **Race optimum.** Upshift when wheel torque in the next gear at the landing rpm beats wheel torque in this gear (6MT ratios 3.795 / 2.325 / 1.625 / 1.272 / 1.000 / 0.795). Uses the stock VR30DDTT torque shape (350 lb-ft 1,600–5,600 rpm, falling to ~300 at 6,800) or your latest virtual-dyno curve. Candid: with this flat turbo torque, the answer is at the limiter in every gear (6,700 rpm), so the value of this mode is the reaction lead, not a clever shift point.
- One cue per gear stint. The Live HUD's ▲ SHIFT NOW now follows the coach.
- Garage → Shift coach shows learning progress and the reaction-lead stepper.

Watch patterns now carry amplitudes for `VibrationEffect.createWaveform(timings, amplitudes, -1)`: single, double, triple, heat, critical, revMatch, soft.

## 2. "Show me this moment"

```ts
interface EngineerInsight {
  id: string;
  category: 'shift' | 'corner' | 'thermal' | 'boost' | 'knock';
  summary: string;
  startTimeMs: number;
  endTimeMs: number;
  focusChannels: ('rpm' | 'boost' | 'speed' | 'throttle' | 'gLat' | 'cat' | 'oil')[];
  momentId?: string;
}
```

- **Moments.** At trip end ZLink builds up to 60 time-stamped moments from its own analysis: non-smooth shifts, upshift boost recovery, every corner, knock segments, the longest heat-soak stretch, dyno pulls, hardest braking and peak cornering. Each moment has start/end time and index, distance into the trip, a factual label and focus channels (`TripSummary.moments`).
- **Insights cite moments.** The cloud model gets the moments list and returns `{ debrief, insights: [{ momentId, summary }] }` under a JSON schema. ZLink maps each momentId to the moment's own times, so the model can never invent a timestamp, and unknown ids are dropped. On-device rules pick the most telling moment per category. Order: knock, thermal, shift, boost, corner. Max 5.
- Sentences say where: "Your 3→4 upshift at mile 4.2 took 680 ms to recover full boost."
- **Tap "Show me this moment →".** Trip Detail scrolls to the playback chart, zooms to 16× if the window fits (else 4×), centres the cursor on the window, shades the window, highlights the focus lanes (others dim, extra lanes for lateral G / charge air / oil appear when needed) and pans the map to that spot. "✕ Clear" removes the focus.
- Cached in `trips.ai_insights` next to `ai_debrief`.

## 3. Time-in-range histograms

Code: `src/telemetry/histogram.ts`, drawer `src/screens/TimeInRange.tsx`. Opened by tapping Oil / Coolant / Charge air (thermal strip) or Peak boost / Max RPM / >75% throttle tiles; tabs switch metric inside the drawer.

- **Gap-safe math.** Each interval dt = t[i+1] − t[i] is credited to the bucket of the value at its start. Intervals over 500 ms are excluded and their total is shown ("0:10 of dropouts excluded"). Sample counts are kept separately for the Samples view.
- **Views:** Time (mm:ss), % of active time, Samples.
- **Buckets (stored metric, shown in your units):**

| Metric | Buckets |
| --- | --- |
| Oil | Cold < 80 °C (176 °F) · Optimal 80–104 (176–220 °F) · Hot 104–118 (220–245 °F) · Critical > 118 (245 °F) |
| Charge air | Cool < 40 °C · Warm 40–57 · Heat soak 57–70 (135–158 °F) · Critical > 70 |
| Coolant | Cold < 75 · Normal 75–100 · Hot 100–108 · Critical > 108 |
| Boost | Vacuum · 0–55 kPa (0–8 psi) · 55–90 (8–13 psi) · 90+ (13+ psi) |
| RPM | < 2k · 2–4k · 4–5.6k · 5.6–6.5k · 6.5k+ |
| Throttle | Off < 10 · Light 10–40 · Medium 40–75 · WOT 75+ |

- **Longest continuous excursion** for each upper bucket: longest stretch at or above the bucket's lower bound, broken by a value below it or a gap over 500 ms. Gives duration, start/end, peak. "Jump to excursion →" uses the same focus action as §2.

## 4. Weather and environmental fusion

Code: `src/telemetry/weather.ts`.

- **When:** first GPS fix after a trip starts (real drives only, not the demo). One request per trip, 8 s timeout, silent on failure.
- **Request:** `api.open-meteo.com/v1/forecast` with `current=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,precipitation,weather_code`, `hourly=precipitation`, `past_hours=3`, `forecast_hours=1`.
- **Privacy:** the trip-start location is sent to open-meteo.com, rounded to 2 decimals (about 1 km). Nothing else is sent. Garage → Weather turns it off. Open-Meteo is free for non-commercial use with no key.
- **Stored:** `trips.weather_json` (temp, RH, surface pressure, wind, precipitation now and last 3 h, weather code, dew point, density altitude, surface).
- **Surface:** wet if precipitation now ≥ 0.2 mm; damp if ≥ 0.5 mm in the last 3 h (or any rain with RH > 90%); else dry.
- **Uses:**
  - Density altitude with humidity (dew point), shown as a badge in the Trip header and on run rows.
  - Virtual dyno SAE J1349 now subtracts water vapour pressure (dry-air pressure); pulls are recomputed at trip end with the weather's dew point.
  - Heat-soak predictor falls back to weather ambient when the car doesn't report PID 46.
  - Grip context: wet, damp or < 10 °C pavement sets `TripSummary.grip.lowGrip`; shown as LOW GRIP in the header, and the race engineer is told not to grade lower G as timid.
  - Race engineer prompt gets temperature, humidity, surface, wind and DA.

## Data model diff (v0.6)

SQLite migration 2:

```sql
ALTER TABLE trips ADD COLUMN weather_json TEXT;
ALTER TABLE trips ADD COLUMN ai_insights TEXT;
CREATE TABLE shift_habits (key TEXT PRIMARY KEY, gear INTEGER NOT NULL, thr_bucket INTEGER NOT NULL, grade_bucket INTEGER NOT NULL,
  n INTEGER NOT NULL, mean_rpm REAL NOT NULL, m2 REAL NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT); -- habit_trips counter
```

TripSummary adds `moments?: Moment[]`, `weather?: Weather | null`, `grip?: { lowGrip; reason }`. New types `Moment`, `EngineerInsight`, `Weather`, `HabitCell`. Settings add `shiftLeadMs` (250) and `weather` (true).

## Code map (new in v0.6)

| File | What |
| --- | --- |
| `src/telemetry/shiftCoach.ts` | Coach modes, learned habits, race optimum, torque model |
| `src/telemetry/histogram.ts` | Gap-safe time-in-range, buckets, excursions |
| `src/telemetry/weather.ts` | Open-Meteo fetch, dew point, surface state, badge |
| `src/screens/TimeInRange.tsx` | Histogram drawer |
| `src/db/trips.ts` | + moments, migration 2, habits, weather, insights |
| `src/ai/raceEngineer.ts` | + insights (cloud JSON + rules), weather-aware prompt |
| `src/screens/TripDetail.tsx` | Focus action, insight pills, tappable tiles, weather/DA badges |
