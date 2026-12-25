# Install ZLink on your Galaxy Watch (from a Windows or Mac computer)

About 10 minutes the first time. You need: the watch, your phone, and a computer, all on the **same Wi-Fi network**.

## 1. Update the phone app
On the phone, download and install the newest **ZLink.apk** (it now includes the watch link):
https://github.com/jphrased/zlink/releases/download/latest/ZLink.apk

## 2. On the computer: get the watch app and Google's install tool
1. Download **ZLink-Wear.apk**: https://github.com/jphrased/zlink/releases/download/latest/ZLink-Wear.apk
2. Download Google's **SDK Platform-Tools** for your computer: https://developer.android.com/tools/releases/platform-tools
   (Windows: "Download SDK Platform-Tools for Windows". Mac: "for Mac", or `brew install android-platform-tools` if you use Homebrew.)
3. Unzip it. You get a folder called `platform-tools`. Move **ZLink-Wear.apk** into that folder.
4. Open a terminal **in that folder**:
   - **Windows:** open the `platform-tools` folder in File Explorer, click the address bar, type `cmd`, press Enter.
   - **Mac:** open Terminal and type `cd ` (with a space), drag the `platform-tools` folder onto the window, press Enter.

In the commands below, Windows uses `adb`, Mac uses `./adb`.

## 3. On the watch: turn on developer mode and wireless debugging
1. Make sure the watch is on Wi-Fi: **Settings → Connections → Wi-Fi**, turn it on and join the same network as the computer.
2. **Settings → About watch → Software information → Software version**: tap it **5 times** until it says developer mode is on.
3. **Settings → Developer options**: turn on **ADB debugging**, then turn on **Wireless debugging** (tap OK/Allow).
4. Tap **Wireless debugging → Pair new device**. The watch shows an **IP address:port** and a **6-digit code**. Leave this screen open.

## 4. Pair, connect, install
In the terminal (replace the numbers with what your watch shows):

```
adb pair 192.168.1.50:41235
```
Type the 6-digit code when asked. You should see "Successfully paired".

Go back one screen on the watch. The main **Wireless debugging** screen shows the IP address with a **different port** (not the pairing one). Connect to that:

```
adb connect 192.168.1.50:38765
adb devices
```
Your watch should be listed as "device". (If it says "unauthorized", look at the watch and tap **Allow**.)

Install:
```
adb install ZLink-Wear.apk
```
"Success" means it's on the watch. Find **ZLink** in the watch's app list.

## 5. Test it
1. Open ZLink on the watch and allow the **sensors** permission (heart rate). You land on the **gate screen**:
   - **✓ Linked: (phone)**: the Bluetooth link is fine.
   - **✓ ZLink installed on phone**: Google's watch link can see the phone app.
   - **✓ Phone app replied**: the phone answered the handshake (works even with ZLink in the background). Tap **PING PHONE** to retry.
2. Tap **TEST BUZZ**: it plays the selected shift mode's pattern on the watch itself. No buzz means Do Not Disturb, Bedtime or Theatre mode is on.
3. On the phone, connect to the car or start the simulator. The watch unlocks into the **cockpit** by itself, and goes back to the gate when the session stops.

### The cockpit
- **RPM ring** around the edge: green, then amber near the shift point, red past it. The white tick is the shift point, the amber tick the pre-shift warning.
- **Centre**: gear, RPM, mode and shift point, speed and heart rate.
- **Turn the bezel** (or scroll) to the five shift modes. Tap one to switch, and you feel its pattern:
  - **Street / Cruise**: one soft tick at about 3,200 rpm (later when you're heavy on the throttle).
  - **Spirited / Canyon**: double-tap warning at 5,800, firm pulse at 6,400.
  - **Track / Redline**: urgent triple pulse at 6,750, before fuel cut.
  - **Auto-Smart**: Street until the oil reaches 175 °F, Spirited when you push. Silent when stopped.
  - **Stealth / Mute**: no shift buzzes. Heat, knock and oil-pressure alerts stay on.
- **Thermal & Boost**: oil (COLD / READY / HOT), coolant, intake air, and boost with peak hold. Swipe right to go back.
- **Bookmark**: double-press the **Back** button (or tap BOOKMARK). It marks that moment in the trip with a light tick, and the drive debrief comments on it.

### Buzzes you'll feel without looking
- **Oil warm-up**: a double tap, once per drive, when the oil passes 175 °F.
- **Heat**: slow, heavy pulses if oil is over 245 °F, coolant over 226 °F or intake air over 135 °F (at most every 90 s).
- **Knock or wheelspin**: a sharp triple buzz.
- **Turbo cool-down**: at a full stop after a hot or boosted run, the watch shows a 60-second countdown and buzzes gently when it's done.

Lower your wrist and the watch switches to a dim, low-power view. Buzzes keep working, even with the watch app closed.

**Galaxy Watch Ultra tip:** set the orange **Quick button** to open ZLink (Settings → Advanced features → Customise buttons → Quick button), so one press brings up the cockpit.

## What's new in watch 0.7 (shift-light ring)

- A ring around the watch face mirrors the phone's shift light: green arc fills as you approach the shift point,
  amber + one tap about 300 rpm before it, red/white flash + big "↑ 4TH" + double tap at the shift point, fast red
  pulse + urgent buzz if you over-rev, then a 1 s tint for the shift grade (teal = on the light, amber = late).
- Always-On shows a thin outline only. Settings → ring brightness: Auto (night from 7 pm to 7 am), Full, Night (dimmer, red instead of white flash).
- Settings → **SHIFT LIGHT PREVIEW** runs a 14 s demo pull on the watch alone. On the phone, Garage → Demo Drive
  drives every stage with the watch linked.
- Stealth mode: no ring, no buzz. Street mode: no "get ready" tap.

## What's new in watch 0.4 / phone Passes 1–3

### How the pieces connect (six setups)
ZLink picks the setup by itself in **AUTO** (Garage → Advanced on the phone, Settings on the watch). **MANUAL** waits for you.

| Setup | What you get |
|---|---|
| Phone + watch + OBD-II | Everything: engine data, wrist cues, heart rate, wrist shift timing |
| Phone + OBD-II | Full engine data, no wrist |
| Phone + watch (no adapter) | GPS speed, estimated gear, G-force shift detection, wrist cues and shift timing |
| Phone only | Same as above, voice callouts instead of buzzes |
| Watch only (**SOLO**) | Watch GPS + heart rate + wrist shift timing, saved on the watch and sent to the phone later |
| Watch + BLE adapter (**DIRECT OBD**, experimental) | Solo plus rpm/speed and shift buzzes straight from the car |

If the phone doesn't answer within 5 seconds, the watch goes **SOLO** by itself (AUTO) and starts recording once you're above about 10 mph. When the phone is back, the trip is sent to it and shows up in Trips as a watch trip.

### Phone without an adapter
- **PHONE ONLY (NO ADAPTER)** on the Live tab, or let it start by itself: Garage → Advanced → **Car auto-start**, pick your car's Bluetooth (anything with NISSAN or MY-CAR in the name is found automatically). Allow **Display over other apps** so ZLink can open itself; otherwise you get a notification to tap.
- Shifts are found from the G-force dip when you clutch in, the gear from speed and the FS6R31A ratios. 0–60, 1/8 and 1/4 mile, 60–0 braking, road grade from the barometer, and an optional cabin noise level (the microphone level is measured in memory only; no sound is ever recorded or saved).
- When an adapter is connected later, the trip carries on with engine data.

### Wrist shift timing (right wrist)
While a drive is running the watch keeps measuring your shifting hand in the background, screen off: how long each throw takes and how smooth it was (a ✋ line on the cockpit). If you rest your hand on the shifter for more than 10 seconds above 25 mph, you get a gentle double nudge.
For better accuracy, run **Settings → GATE CALIBRATION** once while parked: hand on the wheel, then on 1 to 6 and R, tap CAPTURE and hold still for 1.5 s at each.

### Launch timer
Pick **Track** mode and stop the car: a **LAUNCH TIMER** card appears. Tap **ARM LAUNCH**, feel buzz, buzz, GO, and launch. It shows reaction time, peak G, 1→2 shift time and 0–60. With the phone, the phone measures it (G from the phone, so reaction time includes a little Bluetooth delay); watch-only uses GPS, so reaction time is rough (about 1 second steps).

### Direct OBD on the watch (experimental)
Settings → **DIRECT OBD**. Only for Bluetooth LE adapters (Vgate iCar Pro BLE, Veepeak BLE, vLinker in BLE mode). The **OBDLink MX+ can't connect to a watch** (it's Classic Bluetooth). Only one device can use the adapter at a time, so leave the phone disconnected from it.

### Debrief
Every trip now gets one combined debrief: engine numbers (if any), your shift timing, launches, heart rate at the hardest moments, and your bookmarks.

## 6. Clean up
Turn **Wireless debugging** and **ADB debugging** off again on the watch (they drain the battery). Updating later is the same steps 2–4 with `adb install -r ZLink-Wear.apk`. You don't need to turn on developer mode again.

## If something goes wrong
- **`adb` isn't recognized / command not found:** the terminal isn't in the `platform-tools` folder. Redo step 2.4. On Mac remember the `./`.
- **Pairing fails or times out:** the watch and computer aren't on the same Wi-Fi, or the watch dropped Wi-Fi to save power. Reopen Wi-Fi on the watch, then **Pair new device** again (the code changes each time).
- **`INSTALL_FAILED_UPDATE_INCOMPATIBLE`:** an older ZLink build with a different signature is on the watch. Run `adb uninstall com.jay.zlink` and install again (this only touches the watch).
- **No buzz from the phone's test:** first tap **TEST BUZZ** on the watch's own ZLink screen. If that doesn't buzz either, the watch is in Do Not Disturb, Bedtime or Theatre mode, or vibration is off in Settings → Sounds and vibration. If the watch buzzes on its own but not from the phone, look at the "Phone:" line on the watch screen and the message under the phone's test button; they show whether the message left the phone and whether it arrived.
- **Updating the watch app:** same steps 3–4, then `adb install -r ZLink-Wear.apk`.
- **Test buzz says "no watch found":** the phone isn't connected to the watch in the Galaxy Wearable app, or the phone ZLink is an old build. Update the phone app (step 1).
- **Buzz works but the screen says "Waiting for the phone":** live data only flows while ZLink on the phone is connected to the car or running the simulator, with the watch toggle on.

## How it works
The phone and watch apps share the app ID `com.jay.zlink` and the same signing key, so Google Play services lets them message each other over the existing phone–watch Bluetooth link. Shift and alert buzzes reach the watch even when the watch app is closed. Live gauges and heart rate run while the watch app is open (the screen stays on while it's open). Heart rate goes only to your phone and is stored with the trip; nothing goes to the internet.
