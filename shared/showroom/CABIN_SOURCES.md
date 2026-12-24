# Sources for the rebuilt cabin

Nothing here is a factory drawing. PUBLISHED means Nissan states the figure. MEASURED FROM PHOTO and ESTIMATE are not factory specifications.

Dimensions are millimetres: x towards the driver, y up, z towards the nose. Photo keys link to their pages in the last section. No photo is stored in this repository.

Points were marked by hand in photos and solved together with the cameras, scaled by the published 9.0 in and 12.3 in screens. Expect about +/-2 to 5 mm between nearby parts, +/-25 mm in the car, and up to 5 % in scale.

## Dimensions: 2 PUBLISHED, 42 MEASURED FROM PHOTO, 32 ESTIMATE

| Part | Value used | Source and notes | Status |
|---|---|---|---|
| Screen, visible size | 199.2 x 112.1 mm | 9.0 in diagonal is published; the 16:9 shape is an assumption | PUBLISHED |
| Cluster, visible size | 292.6 x 109.7 mm | 12.3 in diagonal is published; the 1920 x 720 shape is an assumption. Solved width 292.8 mm | PUBLISHED |
| Screen centre height | 775 mm | from solved glass corners (+/-158, y 724; top y 827-832) | MEASURED FROM PHOTO |
| Glossy face width, top / bottom | 310 / 320 mm | photos P1 P2 P3 P4 P6 P8 P9 P10, Nissan diagram D, owner's manual drawing M, solved together | MEASURED FROM PHOTO |
| VOL / TUNE position | x +/-130.5, 30 mm below centre | solved x +130 / -131, y 750 / 749 | MEASURED FROM PHOTO |
| VOL / TUNE diameter | 32 mm | measured 31-33 | MEASURED FROM PHOTO |
| VOL / TUNE depth | 11 mm | side views only | ESTIMATE |
| Screen lean | 31 deg | solved 36.9 deg, but that value broke the fit to the vents and climate panel, so it was reduced | ESTIMATE |
| Key strip | 8 keys, 233 mm | P8, P3, T07 | MEASURED FROM PHOTO |
| Hazard button | 19.5 x 26.5 mm at y 886 | photos P1 P2 P3 P4 P6 P8 P9 P10, Nissan diagram D, owner's manual drawing M, solved together | MEASURED FROM PHOTO |
| Vent openings | y 866-909, x 16.8 to 142.5 (top) / 168 (bottom) | photos P1 P2 P3 P4 P6 P8 P9 P10, Nissan diagram D, owner's manual drawing M, solved together | MEASURED FROM PHOTO |
| Slat count, tilt and tabs | 4 per side | shape read from P8, P3; spacing fitted | ESTIMATE |
| Corner vents, position | x +/-588, y 855 | jal_08 | MEASURED FROM PHOTO |
| Label positions, symbols and lettering | sizes in cabin_surfaces.py | jal_10, slash_17, slash_12, yank_28, yank_30, yank_31, jal_04; redrawn, letter heights by eye | ESTIMATE |
| Gauge scales | boost -15 to 20 psi, turbo 0 to 25 x10k rpm, volt 8 to 16; 225 deg sweep | slash_12, yank_31 | MEASURED FROM PHOTO |
| Corner vents, size | 52 x 39 mm | manual drawing shows about 82 x 57; reduced to fit the end of the dash | ESTIMATE |
| Climate dials, position | x +/-67.2 and 0, y 630.6 | photos P1 P2 P3 P4 P6 P8 P9 P10, Nissan diagram D, owner's manual drawing M, solved together | MEASURED FROM PHOTO |
| Climate dials, outer / face diameter | 52.4 / 41.4 mm | P1, P4 | MEASURED FROM PHOTO |
| Climate dials, depth | 20 mm | P1 | ESTIMATE |
| Climate panel | 227 x 86 mm | P1, P2, D | MEASURED FROM PHOTO |
| Gauge positions, across | +87, -7, -100 mm | solved +87.4, -7.8, -100.2 | MEASURED FROM PHOTO |
| Gauge heights | 938 / 940 / 942 mm | solved 936 / 940 / 945 | MEASURED FROM PHOTO |
| Gauge depths and row angle | z 495 / 455 / 415; 23 deg | solved z 515 / 462 / 416 and 27.8 deg; flattened to clear the windscreen base | ESTIMATE |
| Gauge ring / glass diameter | 78 / 61 mm | measured 76-85 / 60-65 in P9, T05 | MEASURED FROM PHOTO |
| Gauge hood overhang | 40 mm | P9, P8 | MEASURED FROM PHOTO |
| Gauge face recess | 12 mm | no view shows it cleanly | ESTIMATE |
| Hollow in front of the gauges | 45 mm | fitted so the dials clear the dash as in P2 | ESTIMATE |
| Red band, edges and corner | edge points in cabin.py; seam at (-118.6, 713) | solved from P2, P3, P8, P10, D | MEASURED FROM PHOTO |
| Red band, bulge | 9.5 mm | no usable view | ESTIMATE |
| Cluster position | x 368, y 880, z 335 | solved with the wheel; depth kept | MEASURED FROM PHOTO |
| Cluster hood and tail | outline points in cabin.py | P2, P6, P8; tail length fitted | ESTIMATE |
| START and S-MODE | x +/-78.5, z 96.5 | solved (77.8, 551.6), (-78.6, 551.1) | MEASURED FROM PHOTO |
| START and S-MODE diameter | cap 31.4 mm | measured 31.5, ring 35.4 (P4) | MEASURED FROM PHOTO |
| Console top slope | 4.4 deg | measured 4.6 | MEASURED FROM PHOTO |
| Shift boot ring | 174 x 183 mm outline | P4, wuwm_10 | MEASURED FROM PHOTO |
| Shift knob diameter | 52.8 mm | P4, jal_07. The existing 35 mm cap is kept; the photo shows 37.4 | MEASURED FROM PHOTO |
| Shift knob top height | 669 mm | photos P1 P2 P3 P4 P6 P8 P9 P10, Nissan diagram D, owner's manual drawing M, solved together | MEASURED FROM PHOTO |
| Boot folds | by eye | T03, slash_13; appearance only | ESTIMATE |
| Cup holder, position and size | (-56, -235), 100 mm mouth, 92 mm wall | P3, P8, wuwm_10 | MEASURED FROM PHOTO |
| Cup holder, depth | 75 mm | no usable view | ESTIMATE |
| Switch pad | corners in cabin.py | P2, P3, wuwm_10 | MEASURED FROM PHOTO |
| Handbrake lever, tip | (87, 571, -93) | P3, P8, wuwm_10 | MEASURED FROM PHOTO |
| Handbrake lever, slope and thickness | by eye | jal_08, tfl_26, wuwm_15 disagree by up to 35 mm; fitted between them | ESTIMATE |
| Armrest and rear deck | by eye | wuwm_10, P3; fitted between the existing seats | ESTIMATE |
| USB panel and tray | 20 mm deep | P1, slash_18, jal_10; port positions solved, housing and depth fitted | ESTIMATE |
| Glovebox lower edge | y 577 | P8, D | MEASURED FROM PHOTO |
| Side pads, outline and tip | tip (123, 522, -53) | jal_08, P3, P8 | MEASURED FROM PHOTO |
| Side pads, thickness | by eye | P8; fitted | ESTIMATE |
| Stability button | (555, 734, 345) | jal_08 | MEASURED FROM PHOTO |
| Seat-heater and traction keys | 3 side by side, one slot open | yank_30 (automatic, same switch bank), P3, wuwm_10 | MEASURED FROM PHOTO |
| Steering wheel centre | (376, 838, 45) | ellipse fit gave (376, 843, 43) | MEASURED FROM PHOTO |
| Steering wheel, outer diameter | 370 mm | jal_08, wuwm_15, tfl_26 | MEASURED FROM PHOTO |
| Steering wheel, tilt | 12 deg | fit gave 4.8 deg with little certainty; the existing tilt is kept | ESTIMATE |
| Steering wheel, hub, spokes, stalks | by eye | jal_08, P5, P10; proportions by eye | ESTIMATE |
| Clutch pad centre | x 526 used | measured (506, 413, 649) in jal_08, tfl_26 | MEASURED FROM PHOTO |
| Brake pad centre | x 424 used | measured (407, 440, 584) in jal_08, tfl_26 | MEASURED FROM PHOTO |
| Throttle pad | x 294 used | lower end measured x 246 to 309, y 233 to 252 in jal_08, tfl_26 | MEASURED FROM PHOTO |
| Pedal arms, pad thickness, grooves | by eye | jal_08, cexp_12 | ESTIMATE |
| Dead pedal | (602, 352, 578) used | jal_08, yank_27 show it further out and lower; the footwell was widened as far as the car body allows | ESTIMATE |
| Floor mats, heel pad, badge | by eye | jal_08, wuwm_15; outline fitted to the existing floor | ESTIMATE |
| Door vent | (621, 879, 125) | jal_08, wuwm_15 | MEASURED FROM PHOTO |
| Door handle | (611, 881, -14) | jal_08, wuwm_15 | MEASURED FROM PHOTO |
| Door pod outline | y 836 to 926, z -69 to 177 | jal_08, wuwm_15 | MEASURED FROM PHOTO |
| Door red band | edge heights at five stations in cabin_body.py | jal_08, tfl_26 | MEASURED FROM PHOTO |
| Map pocket lip | y 486 to 555 | jal_08 | MEASURED FROM PHOTO |
| Door reflector | y 530, z -415 | jal_08 | MEASURED FROM PHOTO |
| Window switch panel | by eye | jal_04, jal_08; keys and spacing fitted | ESTIMATE |
| Speaker grille, size and outline | by eye | jal_04; fitted to the door card | ESTIMATE |
| Door thickness and card curvature | by eye | fitted to the existing door shell | ESTIMATE |
| Seat position and overall width | by eye | fitted to the existing seat position; photos show seats at different settings | ESTIMATE |
| Seat shape, separate headrest, seams | S-curved cushion seam and front tongue | jal_08, yank_27, P12, wuwm_15, tfl_26; proportions by eye | ESTIMATE |
| Seat controls, two wheels and a lever | by eye | wuwm_15 | ESTIMATE |
| Seat belts, buckles, rails | by eye | jal_08, wuwm_15; by eye | ESTIMATE |
| Rear bar | single bar, z -930 | jal_09, cexp_15; size fitted | ESTIMATE |
| Cargo floor and bulkhead | by eye | cexp_15; fitted to the existing shell | ESTIMATE |
| Visors, overhead console, mirror | by eye | P2, jal_08; by eye | ESTIMATE |

Published figures given in the brief and not used to size a part: wheelbase 100.4 in, length 172.4 in, width 72.6 in, headroom 38.2 in, legroom 42.9 in, shoulder room 54.2 in, hip room 54.6 in. The cabin was not checked against them.

## Materials

Colours, roughness and grain sizes are ESTIMATES matched by eye to the photos. All textures are generated.

| Part | Material | Reference |
|---|---|---|
| Dash skin, door tops | Mat_Interior_Soft_Touch: matte, about 1.7 mm pebble grain | slash_12, yank_11 |
| Bolsters, band, side pads | Mat_Interior_Nappa_Red: about 1 mm grain | jal_08, jal_07; red is the user's colourway |
| Wheel rim, boot, armrest lid | Mat_Interior_Nappa_Black | jal_07, slash_14 |
| Seat centres | Mat_Interior_Perforated_Suede: holes 4.2 mm apart | jal_08, yank_27 |
| Door inserts | Mat_Interior_Micro_Suede | jal_04 |
| Floor, mats, cargo | Mat_Interior_Carpet: short pile | jal_08, jal_09 |
| Vents, dial rings, wheel spokes | Mat_Interior_Brushed_Gunmetal, Mat_Interior_Brushed_Satin | yank_11, jal_10, slash_10 |
| Pedals, rear bar, badges | Mat_Interior_Brushed_Aluminium | jal_08, jal_09 |
| Screen face, cluster frame, START, S-MODE, wheel switch plates, knob cap | Mat_Interior_Piano_Black | slash_17, yank_28, jal_07 |
| Stitching | Mat_Interior_Stitch | user's colourway |

## Where the photos and the brief differ

- Cup holder: no photo shows a sliding cover on the front holder. It was built open. The owner's manual describes the console lid sliding back over a rear holder.
- Vents: the brief mentions round or rectangular outer vents. The dash corners carry small oval vents; the large round ones are in the doors.
- Piano black: the brief limits it to the screen surround. The model also uses it on the thin cluster frame and the START and S-MODE buttons.
- Side pads: photos of Performance cars show the red or tan trim on the band and the pads, as in the model.

- Left of the wheel the photos show no red band, so the model's is plain black there.
- The old model had two rear bars; the photos show one.
- The old mats had pink stripes and a large oval Z; the photos show a plain dark mat. The model keeps one small badge.

## Known differences

- Dead pedal: still further in than in the photos.
- Handbrake: the real lever stands steeper.
- The dash end face has only part of the depth of the real outer panel.
- The shift light bar on the wheel is not a factory part. It belongs to this app.

## Photos

- P2: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P7: 2027 Performance, automatic. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P10: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- T01: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-1.jpg>
- T02: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-2.jpg>
- T07: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-7.jpg>
- T12: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-12.jpg>
- I20: 2023, 6MT (Autocar India). <https://cdn-s3.autocarindia.com/legacy/cdni/Galleries/20210818110254_2023_Nissan_Z_Couype_20.jpg?w=728&q=75&fm=auto>
- atlas_11: 2023 Performance. <https://assets.newatlas.com/dims4/default/8ba4c5b/2147483647/strip/true/crop/6000x4000+0+0/resize/440x293!/format/webp/quality/85/?url=https%3A%2F%2Fnewatlas-brightspot.s3.ap-southeast-2.amazonaws.com%2F96%2F76%2Fca26a4314169b5da50942c55786c%2F2023-nissan-z-14.JPG>
- slash_10: Performance 6MT. <https://www.slashgear.com/img/gallery/2023-nissan-z-review-paying-the-price-for-heritage/a-welcome-engine-upgrade-1684780830.webp>
- slash_14: Performance 6MT. <https://www.slashgear.com/img/uploads/embed/it-l8OSfU-1684778256.jpg>
- slash_17: Performance 6MT. <https://www.slashgear.com/img/uploads/embed/it-1VmlpO-1684778317.jpg>
- tfl_14: wheel; trim/gearbox not established. <https://cdn-ilecilb.nitrocdn.com/dNTmoPetMCiIvnXaqTlCkDPzHbDkFKpz/assets/images/optimized/rev-d64b0d3/tflstudios.wpenginepowered.com/wp-content/uploads/2022/09/2023-Nissan-Z-Rev-12.jpg>
- tfl_24: trim/gearbox not established. <https://cdn-ilecilb.nitrocdn.com/dNTmoPetMCiIvnXaqTlCkDPzHbDkFKpz/assets/images/optimized/rev-d64b0d3/tflstudios.wpenginepowered.com/wp-content/uploads/2022/09/2023-Nissan-Z_O-8-scaled.jpg>
- cexp_10: Australian car, 6MT, right-hand drive. <https://images.carexpert.com.au/crop/800/533/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-57.jpg>
- yank_29: automatic. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_28.jpg>
- P3: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P6: 2027 Performance, automatic. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P8: 2026 Heritage Edition 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P9: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- T05: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-5.jpg>
- T06: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-6.jpg>
- T08: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-8.jpg>
- jal_04: Performance 6MT. <https://www.jalopnik.com/jalopnik/images/7ad8fd1cbee04003c81577a32fa7e1f6.jpg>
- jal_08: Performance 6MT. <https://www.jalopnik.com/jalopnik/images/1bd0779e38939d48b6175c1fc8f10325.jpg>
- atlas_10: 2023 Performance. <https://assets.newatlas.com/dims4/default/873c0c6/2147483647/strip/true/crop/6000x4000+0+0/resize/440x293!/format/webp/quality/85/?url=https%3A%2F%2Fnewatlas-brightspot.s3.ap-southeast-2.amazonaws.com%2F20%2Fe1%2F793b5a7f4aad8703a401f57003f3%2F2023-nissan-z-13.JPG>
- slash_12: Performance 6MT. <https://www.slashgear.com/img/uploads/embed/it-QZdQ0X-1684778236.jpg>
- tfl_18: trim/gearbox not established. <https://cdn-ilecilb.nitrocdn.com/dNTmoPetMCiIvnXaqTlCkDPzHbDkFKpz/assets/images/optimized/rev-d64b0d3/tflstudios.wpenginepowered.com/wp-content/uploads/2022/09/2023-Nissan-Z-Rev-13.jpg>
- yank_08: automatic. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_24.jpg>
- yank_11: automatic. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_29.jpg>
- yank_31: automatic. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_31.jpg>
- P1: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P4: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P5: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- T03: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-3.jpg>
- T04: 2023 Performance 6MT. <https://tractionlife.com/wp-content/uploads/2021/08/2023-Nissan-Z-interior-4.jpg>
- jal_07: Performance 6MT. <https://www.jalopnik.com/jalopnik/images/66831d4abddbd468c84d9b755e112b91.jpg>
- jal_10: Performance 6MT. <https://www.jalopnik.com/jalopnik/images/55edace7eaf738a42afa37fd51834465.jpg>
- slash_13: Performance 6MT. <https://www.slashgear.com/img/gallery/2023-nissan-z-review-paying-the-price-for-heritage/powerful-yes-but-fun-is-the-main-feature-1684780830.jpg>
- slash_18: Performance 6MT. <https://www.slashgear.com/img/uploads/embed/it-5JmXeN-1684778273.jpg>
- wuwm_10: Performance 6MT. <https://npr.brightspotcdn.com/dims4/default/424c59c/2147483647/strip/true/crop/2352x3960+0+0/resize/840x1414!/format/webp/quality/90/?url=https%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F9a%2Fb2%2Fa83787f04225a08228325d7f006b%2Fnis5b.jpg>
- cexp_11: Australian car, 6MT, right-hand drive. <https://images.carexpert.com.au/crop/800/533/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-54.jpg>
- P11: 2027 NISMO 6MT. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- P12: 2027 Performance, automatic. <https://usa.nissannews.com/en-US/releases/release-516526520b4d1e632d3652676403d7a8>
- cexp_05: Australian car, 6MT. <https://images.carexpert.com.au/crop/640/427/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-67.jpg>
- cexp_12: Australian car, 6MT. <https://images.carexpert.com.au/crop/800/533/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-72.jpg>
- slash_15: Performance 6MT. <https://www.slashgear.com/img/gallery/2023-nissan-z-review-paying-the-price-for-heritage/big-changes-inside-1684780830.webp>
- inv_02: trim/gearbox not established. <https://imgix.bustle.com/uploads/image/2022/5/17/e113be8b-52a0-4301-a7f0-5dd9cbcd9494-2023-nissan-z_s-11.jpg?w=1400&h=629&fit=crop&crop=faces&dpr=2>
- wuwm_15: Performance 6MT. <https://npr.brightspotcdn.com/dims4/default/33e330a/2147483647/strip/true/crop/3384x2784+0+0/resize/840x692!/format/webp/quality/90/?url=https%3A%2F%2Fnpr-brightspot.s3.amazonaws.com%2F88%2F4a%2F55469d5a49dd971cf232659ed9da%2Fnis4.jpg>
- tfl_26: red interior; trim/gearbox not established. <https://cdn-ilecilb.nitrocdn.com/dNTmoPetMCiIvnXaqTlCkDPzHbDkFKpz/assets/images/optimized/rev-d64b0d3/tflstudios.wpenginepowered.com/wp-content/uploads/2022/09/2023-Nissan-Z_Boulder-Gray-8-scaled.jpg>
- cexp_09: Australian car, 6MT. <https://images.carexpert.com.au/crop/800/533/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-67.jpg>
- cexp_15: Australian car, 6MT. <https://images.carexpert.com.au/crop/1600/1067/cms/v1/media/2022-11-221011nissan-z-coupe-manual-bluestill-25.jpg>
- jal_09: Performance 6MT. <https://www.jalopnik.com/jalopnik/images/4f3d8a41b96cc79a6b0518a2d1af5e8e.jpg>
- yank_09: trim/gearbox not established. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_23.jpg>
- yank_27: trim/gearbox not established. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_25.jpg>
- yank_28: trim/gearbox not established. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_27.jpg>
- yank_30: automatic. <https://www.yankodesign.com/images/design_news/2022/10/nissan-z/2022_Nissan-Z_Review_yankodesign_30.jpg>
- D: Nissan instrument panel diagram, P: Nissan newsroom pictures (releases 516526520b4d1e632d3652676403d7a8 and 188b9642556cc04bcd014c3fc910a402), M: Nissan Japan RZ34 owner's manual.
