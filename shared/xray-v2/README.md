# X-Ray Powertrain V2

A new drivetrain model for X-Ray: VR30DDTT, FS6R31A 6MT, carbon driveshaft, differential, the dual-single-dual exhaust, and the full running gear: wheels, brakes, steering and suspension.
The phone app and ZLink Studio show it behind the X-Ray button (`shared/showroom/xray.mjs`). `shared/viewer/` is only read (its copy of three.js).

## Look at it

```bash
cd shared/xray-v2
npm install
npm run serve      # http://localhost:4187/xray-v2/lab.html
npm run preview    # build/ZLink-XRay-V2.html, one offline file for a phone; Spin test shows its real frame rate
npm run check      # renders the 8 audit views and close-ups to build/views
```

The default look is translucent ice-blue X-ray. Add `?look=metal` to the served page (or `-- --metal` to the check) for the solid materials.

`powertrain.glb` is committed. To rebuild it (Blender 4.3, or Python 3.11 with `bpy==4.3.0` and `numpy<2`):

```bash
blender -b -P build.py     # or: python build.py   (--audit stops after the geometry checks)
npm run pack       # powertrain.glb for the lab page
npm run pack:app   # ../showroom/xray.glb for the phone app and ZLink Studio
```

| File | Job |
| --- | --- |
| `kit.py` | Closed-shell modelling helpers |
| `chassis.py` | Wheels, tyres, brakes, steering rack, front and rear suspension |
| `powertrain.py` | The parts, in the car's glTF axes (metres, +X car left, +Y up, +Z nose) |
| `audit.py` | Fails the build on open, inside-out, floating or clipping parts, then drops faces sealed inside other parts |
| `textures.py` | Procedural cast, grain, fin, dimple, brush and twill maps |
| `build.py` | Model, audit, unwrap, bake occlusion and floor shadow |
| `pack.mjs` | Materials, KTX2 textures, Meshopt geometry |
| `pack-app.mjs` | The apps' version: one mesh per system, crease lines prepared, no decoder needed |
| `glass.mjs` | The ice-blue X-ray look, shared by the lab page and the apps |
| `lab.html`, `lab.mjs` | Viewer: X-ray and metal looks, 8 views, highlights for air boxes, turbos and charge coolers |

## What each source supports

| Area | Source | Used for |
| --- | --- | --- |
| Exhaust | [Nissan parts list, 2024 Z exhaust](https://www.nissanpartsdeal.com/parts-list/2024-nissan-z/exhaust-components.html) | Catalyst and converter pipe per side, one front pipe, one centre pipe, one muffler, heat shields |
| Exhaust | [PLM Y-pipe for the RZ34](https://privatelabelmfg.com/products/plm-y-pipe-exhaust-2023-nissan-z-rz34) | The Y-pipe bolts to both factory catalysts and feeds one mid-pipe |
| Charge cooling | [Nissan parts list, 2025 Z intercooler](https://www.nissanpartsdeal.com/parts-list/2025-nissan-z/intercooler.html) | Left and right coolers, inlet and outlet hoses, water hoses, brackets, boost sensor |
| Turbos | [Nissan parts list, 2025 Z turbocharger](https://www.nissanpartsdeal.com/parts-list/2025-nissan-z/turbocharger-components.html) | Heat shields per side, oil feed and return, water pipes |
| Engine | [Infiniti introduces all-new V6 engine range](https://www.automotivepowertraintechnologyinternational.com/features/infiniti-introduces-all-new-v6-engine-range.html) | Aluminium block, exhaust manifold cast into the head, water-cooled intercoolers, two coolant pumps on the 400 hp version |
| Engine | [Nissan VR engine](https://en.wikipedia.org/wiki/Nissan_VR_engine) | 60 degree V6, turbos mounted directly to the heads, electronic wastegates |
| Gearbox | [FS6R31A service section](https://www.slideshare.net/rlarnsdk/tm-31814613) | Case, adapter plate, rear extension with the control lever housing |
| Gearbox | [Nissan bulletin on NHTSA, 2023 Z manual](https://static.nhtsa.gov/odi/tsbs/2023/MC-10231535-0001.pdf) | Shifter plate held by three bolts, shaft slides out of the gearbox, four-bolt flange at the differential, starter, crossmember |
| Engine top | Two engine-bay photos Jay supplied on 2026-12-23 | Two-piece cover outline, V6 and Nissan badges, recessed panels, oil filler on the car-left side, strut tower bar with three-stud brackets |
| Chassis | [2024 Z specifications](https://zcca.org/wp-content/uploads/2025/10/Specifications-2024-Nissan-Z.pdf) | Performance trim: front double wishbone on an aluminium subframe, multi-link rear, monotube dampers, electric rack, 14.0 x 1.3 in and 13.8 x 0.8 in vented rotors, 4-piston and 2-piston fixed calipers, 19 x 9.5 and 19 x 10 wheels, 255/40R19 and 275/35R19 tyres, track, wheelbase |
| Chassis | [MotoIQ on the 370Z suspension](https://motoiq.com/project-nissan-370z-suspension-basics/5) and an [Ohlins kit sold for both the Z34 and RZ34](https://www.ohlins.eu/en/products/automotive/nissan-370z-z34-fairlady-z--6043/) | Rear spring separate from the damper; shared layout between the two cars |
| Car | [2023 Z specifications](https://zcca.org/wp-content/uploads/2025/10/Specifications-2023-Nissan-Z.pdf) | Carbon composite driveshaft on the manual, dual exhaust, ground clearance |

## Simplified or not confirmed

The sources above are parts lists and text. No factory drawing with dimensions was available, so sizes and exact positions are fitted to the existing car model.

- **Belt routing:** the pulleys are the ones Nissan lists for this engine family (crank, alternator, A/C compressor, water pump, two idlers, automatic tensioner on one belt). Their positions are not.
- **Flex bellows and centre resonator:** included because the V2 spec asks for them. No source confirmed either on the factory RZ34 system.
- **Side of the single pipe:** drawn on the passenger side of the driveshaft. Not confirmed.
- **Hoses, brackets, bolt counts, pump and heat exchanger positions:** plausible routing, not traced from a drawing.
- **Engine cover and strut bar:** shape and proportions follow the photos; sizes are estimated from them. The honeycomb texture is drawn as ribs.
- **Shifter:** the lever, knob, boot and ball socket are left out at Jay's request. The control lever housing stays because it is part of the gearbox.
- **Suspension:** the layout, track, tyre, wheel and rotor sizes are published. Arm shapes, pivot points, the steering rack position, both subframes, anti-roll bar routes and the brake hoses are fitted to the space available. The rear lower link that carries the spring and the single upper arm follow the Z34 platform. No RZ34 drawing was found.
- **Track:** the wheels use the published track, so they stand 6 to 7 cm further out than the wheels of the app's car model. In the apps, X-Ray shows this model's wheels and hides the car's.
- **Calipers:** placed behind the axle, as on the app's car. Pad and piston shapes are generic.
- **Wheels:** five spoke pairs, matching the app's car, not traced from the RAYS wheel.
- **Dampers and upper arms** end where the body would hold them, since the body is not modelled.
- Wiring, fuel lines, the radiator, brake pipes, parking brake and the steering shaft are left out.
