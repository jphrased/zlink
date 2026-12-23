# Showroom V4

Build with Node 24 and Blender 4.3.2. From the repository root run these commands in order.

```sh
node shared/showroom/geometry.mjs
node shared/showroom/inspect.mjs
python -m http.server 8090 --bind 127.0.0.1 --directory shared/showroom/dist
```

Open http://127.0.0.1:8090/zlink-viewer.html?embed=1 and switch between Exterior, Cockpit, Drivetrain X-Ray and Wheel. The filter panel appears only in X-Ray. Drag to orbit or pinch to zoom. Exercise Demo Pull, return to Exterior and check the cockpit displays and the gear lever.

The GLB contains the V3 geometry. The V4 module adds geometry and materials at runtime. It draws the tire designations from the [2025 US Z brochure](https://www.nissanusa.com/content/dam/Nissan/us/vehicle-brochures/2025/2025-nissan-z-brochure-en.pdf) for the Performance trim. These do not identify the owner's installed tires. The shift pattern is attached to the original pivot. Wheel trim and sidewall graphics use the existing spin pivots.

The 21,344 additional cutaway triangles illustrate component locations and relationships. Engine includes intake and exhaust, Driveline follows the gearbox to the rear wheels and Chassis highlights suspension components. The schematic has no sensor bindings of its own. Its colors do not indicate temperature or component health. Existing telemetry animations and the simulation remain in the original viewer. The illustration is unsuitable for repair, clearance or fitment decisions.

The scene-graph test uses a canvas stub and the GLB hierarchy to check visibility, attachment points, finite geometry and protection from the viewer's ghost material pass. Profile the actual Android WebView before release.

## Underlying V3 geometry

With Blender 4.3.2 on PATH, run `node shared/showroom/geometry.mjs` from the project root. It builds and checks the original preview, refines only the disposable GLB and validates the rig. Serve the resulting dist directory with the command below. Running check.mjs alone resets dist to V2 geometry.

The V3 pass uses a pinned GLB digest and a single subdivision pass on the paint mesh. Midpoint offsets are limited to 2.5 mm with fixed open edges and a fold check. Body triangles increase from 3,962 to 15,848. The complete vehicle increases from 78,708 to 108,974 triangles. Added details include rounded red calipers, rotor edges, sidewall ribs, projector bezels and radiator fins. These are visual approximations fitted to the existing geometry, not OEM CAD. Brake mounts stay outside spin pivots. Front cover triangles are separated from the dark rear lens material while retaining the same UVs. The thermal core is shown in X-Ray only.

## Baseline comparison

Run `node shared/showroom/check.mjs` from the project root, then
`python -m http.server 8090 --bind 127.0.0.1 --directory shared/showroom/dist`.
Open http://127.0.0.1:8090/zlink-viewer.html?embed=1 in a WebGL2 browser.
Drag to orbit, pinch or scroll to zoom. Check Exterior, Drivetrain X-Ray,
Cockpit and Demo Pull, then return to Exterior. To compare, serve
`shared/viewer` on another port with the same URL suffix.

The build works only on an ignored copy. It fails if any insertion point
changes or is ambiguous. No change to the production asset bundle or native
app is required. Do not ship the generated directory as a second asset bundle.

## What this experiment tests

The existing GLB contains 97 meshes and 78,708 indexed triangles. The body
already uses clear coat. Blender reported 3,962 smooth triangles for the main
GunMetallic mesh. Wheel centers come from the four tire transforms.
The shadow mask assumes the stock vehicle remains centered on its platform.
Softboxes are baked into a filtered environment on startup. The overhead
fixture is a separate visible mesh. The platform glow and underbody shadows
are approximations. Material colors are visual tuning, not measured paint data.

Stationary exterior rendering falls back to 2 fps after 800 ms without input.
Controls, incoming packets and camera changes wake it. The simulation loop
continues. This does not establish a hardware frame rate or thermal budget.

## Before integration

Review panel edges, grille, wheel wells, lights and tire detail at close range.
Verify the same framing at phone portrait, landscape and desktop widths.
Profile frame time, memory, battery, thermal throttling and telemetry latency
on the target Android WebView. Keep the original viewer as fallback until
visual review and device testing are complete.
