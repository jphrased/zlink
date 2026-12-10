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
- **Heat**: slow, heavy pulses if oil is over 245 °F, coolant over 225 °F or intake air over 135 °F (at most every 90 s).
- **Knock or wheelspin**: a sharp triple buzz.
- **Turbo cool-down**: at a full stop after a hot or boosted run, the watch shows a 60-second countdown and buzzes gently when it's done.

Lower your wrist and the watch switches to a dim, low-power view. Buzzes keep working, even with the watch app closed.

**Galaxy Watch Ultra tip:** set the orange **Quick button** to open ZLink (Settings → Advanced features → Customise buttons → Quick button), so one press brings up the cockpit.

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
