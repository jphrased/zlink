# Showroom V5 reference preview

Use Node 24 and Blender 5.3. From the repository root run

```sh
node shared/showroom/geometry.mjs
node shared/showroom/inspect.mjs
python -m http.server 8090 --bind 127.0.0.1 --directory shared/showroom/dist
```

Open http://127.0.0.1:8090/zlink-viewer.html?embed=1&start=xray with WebGL2.
Select Engine to focus on the intake and engine bay. The Air boxes, Turbos and Charge coolers buttons identify each pair in vehicle coordinates. Return to All for the full drivetrain. Cockpit and Console share the same interior. The controls are visual references. They cannot operate the car.

## Evidence and limits

- [2025 US Z owner's manual](https://www.nissanusa.com/content/dam/Nissan/us/manuals-and-guides/nissan-z/2025/2025-nissan-z-owner-manual.pdf), PDF pages 18–20 and 177. WAA0399X locates vents, hazard, media and climate controls. WAA0406X sets the left-to-right triple meter order. SAA2277 identifies the three climate dials and push functions. WAA0400X locates the two factory air cleaners at the front corners. Only the lateral fractions of that illustration are used in Blender.
- [Nissan turbo catalog](https://parts.nissanusa.com/v/2025/nissan/z/fuel-system--turbo-charger?assembly=2) and [turbocharger exploded view 2](https://www.nissanpartsdeal.com/parts-list/2025-nissan-z/turbocharger-components.html) show left and right assemblies, integrated manifolds, inlet and outlet orientation. [Intake exploded view](https://www.nissanpartsdeal.com/parts-list/2025-nissan-z/air-intake.html) shows air cleaner clips, sensor and flexible duct.
- [Z1 intake removal, step 5](https://cdn.z1motorsports.com/upload/Install_Z1_New_Z_VR30_Cold_Air_Intake.pdf) and [stock intercooler removal, figure 27](https://cdn.z1motorsports.com/upload/Install_Z1_Z_Air_to_Air_Intercooler_Kit.pdf) provide context for the original equipment before conversion. No aftermarket kit is presumed installed.
- [2025 Z US brochure](https://www.nissanusa.com/content/dam/Nissan/us/vehicle-brochures/2025/2025-nissan-z-brochure-en.pdf) identifies Performance leather and synthetic-suede trim. Roughness, lighting and metallic values are artistic settings. The original cabin has shared textured surfaces and some hard seams remain.

These sources lack assembled 3D mounting coordinates. Turbo centers remain at the original rig anchors. Heights, depths, pipe bends, controls and component envelopes are approximations. Pins mark modeled components. Do not use this for fitment, service or diagnosis. The turbo speed needle is intentionally blank without a sensor channel. Boost and voltage use available display data or Demo Pull.

The production viewer and original GLB remain untouched. Rebuilding check.mjs alone resets the disposable GLB. Run geometry.mjs again before inspecting V5.
## Standalone review build

With esbuild available to Node, run `node shared/showroom/offline.cjs` after the geometry build. The offline HTML opens in X-Ray without external downloads. This separate review file does not change the installed mobile app. It includes the local Three.js and repository license notices.

The V5 GLB has 151,100 indexed triangles including hidden cabin and engine parts. The X-Ray layer adds 19,952 runtime triangles. The node test checks the engine filters, console visibility, simulated missing gauge data and restore path. It is not a GPU benchmark.

## Underlying V3 geometry

With Blender 5.3 on PATH, run `node shared/showroom/geometry.mjs` from the project root. It builds and checks the original preview, refines only the disposable GLB and validates the rig. Serve the resulting dist directory with the command below. Running check.mjs alone resets dist to V2 geometry.

The V3 pass uses a pinned GLB digest and a single subdivision pass on the paint mesh. Midpoint offsets are limited to 2.5 mm with fixed open edges and a fold check. Body triangles increase from 3,962 to 15,848. The complete vehicle increases from 78,708 to 108,974 triangles. Added details include rounded red calipers, rotor edges, sidewall ribs, projector bezels and radiator fins. These are visual approximations fitted to the existing geometry, not OEM CAD. Brake mounts stay outside spin pivots. Front cover triangles are separated from the dark rear lens material while retaining the same UVs. The thermal core is shown in X-Ray only.

The build works only on an ignored copy. It fails if any insertion point
changes or is ambiguous. No change to the production asset bundle or native
app is required. Do not ship the generated directory as a second asset bundle.

## What this experiment tests

The existing GLB contains 97 meshes and 78,708 indexed triangles. The body
already uses clear coat. Blender reported 3,962 smooth triangles for the main
GunMetallic mesh. Wheel centers come from the four tire transforms.
The shadow mask assumes the stock vehicle remains centered on its platform.
Softboxes are baked into a filtered environment on startup. There is no
visible overhead fixture. The platform glow and underbody shadows
are approximations. Material colors are visual tuning, not measured paint data.

Stationary exterior rendering falls back to 2 fps after 800 ms without input.
Controls, incoming packets and camera changes wake it. The simulation loop
continues. This does not establish a hardware frame rate or thermal budget.

## What moves the car, and what each effect means

`motion.mjs` (pure maths, tested in test/car-motion.test.ts) turns the packets into motion; `drive.mjs` draws it; `hud.mjs` draws the two
readouts. shared/viewer still poses the car first, then `studio.pose()` has the last word: the old viewer dipped the nose when speeding up and
rolled the wheels backwards. Every effect needs a reading behind it and fades out without one. There are no random effects.

| You see | It comes from | Measured? |
| --- | --- | --- |
| Road speed, wheels, driveshaft, lines of air over the body | road speed | measured |
| Nose dive and squat, the glow behind or ahead of the car | change of road speed; the phone's G may only sharpen it by 0.15 g | worked out |
| Brake lights, red glow, BRAKING | slowing harder than the car coasts in that gear with the foot off the gas, or `brakeSw` once it is mapped | worked out |
| Glowing brake discs | speed taken off by braking, cooling with time and airflow | estimate |
| Lean, front-wheel angle, bend in the road, glow at the loaded tyres | gyro yaw rate x speed (`turnG`), else lateral G | lean and load exaggerated so they can be seen |
| Ring on the ground | rpm of 7,000, red from 6,800; the amber mark is the shift light's own target | measured |
| Exhaust glow | rpm x manifold pressure x gas, colour from the catalyst temperature | measured inputs |
| X-Ray: points in the intake, charge and exhaust pipes, warm turbos | rpm x manifold pressure | illustration of measured inputs |
| X-Ray: points along the driveline | torque and gear; they run backwards when the engine is holding the car back | illustration of measured inputs |

In X-Ray, the engine, turbos, air boxes, exhaust and gearbox can be tapped. The part lights up and its readings replace the caption in the
bottom bar; tapping it again or beside it closes them. `parts.mjs` lists the readings. Parts the car sends nothing for (charge coolers, brakes,
suspension, wheels, driveshaft) can't be tapped, and a reading that is missing is left out. This needs V2; the first cutaway has no tapping.

Packet options from the host: `hud` (readouts and the number on the road), `metric`, `fx: false` (motion only), `follow` (the camera goes
behind the car once it moves, unless the person picked a view). `Demo Pull` is `demoDrive()`: scripted, and every number fits the others.

`ghost.mjs` draws ZLink Studio's ghost: `packet.ghost = { aheadM }` puts a see-through Z in the next lane (+ = in front) and widens the outside
views to fit it. It is to scale when the cars are close and stops at the edge of the view when they are not; the host prints the real gap. It
is only built when a host first asks for it, and the phone app doesn't.

## In the apps

The phone app and ZLink Studio (desktop) ship this studio since 2026-12-23. `release.mjs` combines shared/viewer, the studio modules and the
committed `model.glb` into the ignored `app/` directory, and Gradle (plugins/withViewer.js) and Vite (desktop/vite.config.ts)
package that as their only viewer bundle. It needs plain Node, not Blender.

X-Ray opens the V2 model from `shared/xray-v2` (`xray.mjs`, `xray.glb`), loaded the first time X-Ray is used. Until it has loaded, or if it
can't load, the first cutaway from `details.mjs` is shown. **To bring the first X-Ray back, set `XRAY_V2` to `false` in `studio.mjs`.**
To rebuild `xray.glb`, run `build.py` and then `npm run pack:app` in `shared/xray-v2`. V2 uses the published track width, so its wheels stand
6 to 7 cm further out than the exterior car's; X-Ray hides the exterior car's wheels.

`cabin.py` builds the cabin: dash and console itself, seats in `cabin_seat.py`, doors, floor, pedals, rear and roof in `cabin_body.py`, the
steering wheel in `cabin_wheel.py`, mesh helpers in `cabin_kit.py`. Named dimensions stand at the top of each file. It starts from the `model.glb`
in commit e04d107 (digest pinned), removes the old parts it lists, adds the new ones and drops data nothing uses. geometry.mjs runs it after
refine.py and fails if anything outside its named list of cabin parts differs from that commit. The dimensions were measured from
photographs, scaled by the published 9.0 in and 12.3 in screens. They are not factory data; those marked "estimate" were fitted by eye.

- `Dash`, `Console`, `ControlPanel`, `CabinShell`, `CabinSeat_*`, `CabinDoor_*` and `CabinDetail_*` are drawn in Cockpit and Console only. `Cabin_Far` is the light stand-in for other views.
- Seats and doors are one mesh each, mirrored for the other side. The cabin stays under 65,000 triangles.
- `Face_*` nodes mark where cockpit.mjs puts the three gauge needles.
- `cabin_surfaces.py` lists the cabin materials (`Mat_Interior_*`) and the size of every printed label. `cabin_textures.py` draws the tiling grain, suede, pile and brushed-metal textures from random numbers; no photograph is used.
- `labels.mjs` paints all lettering and symbols once into one 2048 x 1024 sheet. `CabinLabels`, `WheelLabels` and `ShiftLabel` show cells of it.
- `textures/light.webp` holds baked light on a second UV set: red is open sky, green the light from the screens, blue the light from the map lamps. After changing cabin shapes run `cabin.py`, `cabin_light.py` (about ten minutes), then `cabin.py` again. cockpit.mjs reads it in the shader; there are no real-time shadows.
- `cabin-view.mjs` keeps the Cockpit and Console camera inside boxes of free space, so check them when shapes change. It also draws the cabin at up to pixel ratio 2 and returns to the normal ratio for the rest of the session if frames take more than 22 ms.
- [CABIN_SOURCES.md](CABIN_SOURCES.md) lists where each dimension and material came from.
- In Cockpit, details.mjs skips exterior parts that cannot be seen from the seats, and only while the camera is inside the cabin.

After changing cabin.py, run geometry.mjs and inspect.mjs, then copy `dist/zlink_nissan_z.glb` to `model.glb`. A change to refine.py does
not reach `model.glb` by itself, because cabin.py starts from the pinned commit; move that pin first.
To go back to the old viewer, use `../shared/viewer` in plugins/withViewer.js and desktop/vite.config.ts again and restore the previous
src/ui/Showroom.tsx and stageGeometry.ts, which framed and lit the old scene.

## Device review checklist

Review panel edges, grille, wheel wells, lights and tire detail at close range.
Verify the same framing at phone portrait, landscape and desktop widths.
Profile frame time, memory, battery, thermal throttling and telemetry latency
on the target Android WebView. Keep the original viewer as fallback until
visual review and device testing are complete.
