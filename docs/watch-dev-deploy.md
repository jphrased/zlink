# Auto-deploy watch builds from your PC (one-time setup)

After this, when Claude Code runs on your PC (terminal or the Claude desktop app) and changes the watch app,
it builds, installs and opens ZLink on the Galaxy Watch by itself (`scripts/deploy-watch.sh`, rule in `CLAUDE.md`).
Cloud sessions can't reach the watch, so they skip this step.

## 1. On the PC
1. **Android SDK + adb.** Easiest: install [Android Studio](https://developer.android.com/studio), open it once so it
   downloads the SDK. Then add the SDK's `platform-tools` folder to your PATH
   (Windows: `%LOCALAPPDATA%\Android\Sdk\platform-tools`; Mac: `~/Library/Android/sdk/platform-tools`).
   Check in a new terminal: `adb version`.
2. **JDK 17.** Android Studio ships one. Set `JAVA_HOME` to it
   (Windows: `C:\Program Files\Android\Android Studio\jbr`; Mac: `/Applications/Android Studio.app/Contents/jbr/Contents/Home`).
3. **Tell the watch build where the SDK is:** create `wear/local.properties` (not committed) with one line, for example
   `sdk.dir=C\:\\Users\\<you>\\AppData\\Local\\Android\\Sdk` (Windows) or `sdk.dir=/Users/<you>/Library/Android/sdk` (Mac).
   Setting `ANDROID_HOME` to the same folder works too.
4. **Signing key.** The watch must be signed with the phone app's key. From the repo root, once:
   `npm install` then `npx expo prebuild -p android --no-install`. This creates `android/app/debug.keystore`.
   Once ZLink is on its private key, `~/.zlink` must hold it on this PC too ([signing-key.md](signing-key.md)).
5. **Windows:** Claude Code runs commands in Git Bash, which the script needs. Nothing extra if Claude Code already works.

## 2. On the watch (once)
1. **Settings → About watch → Software information → Software version**: tap 5 times to turn on developer mode.
2. **Settings → Developer options**: turn on **ADB debugging** and **Wireless debugging**. Join the same Wi-Fi as the PC.
3. **Wireless debugging → Pair new device.** On the PC run `adb pair <ip>:<pairing port>` with the numbers shown,
   and type the 6-digit code. Pairing is remembered, so you only do this once per PC.

## 3. Try it
With Wireless debugging on, from the repo root:

```bash
bash scripts/deploy-watch.sh
```

It finds the watch with `adb mdns services`, builds `wear` in debug, installs with `adb install -r -d` and opens ZLink.
If discovery doesn't find it, take the IP and port from the watch's Wireless debugging screen:
`ZLINK_WATCH=192.168.1.50:38765 bash scripts/deploy-watch.sh`.

The first build downloads Gradle and Android libraries and takes a few minutes; later ones are quick.

## Notes
- The debug build reuses the build number already on the watch, so it installs over a CI release without a
  downgrade error, and the in-app updater still offers the next CI build.
- `INSTALL_FAILED_UPDATE_INCOMPATIBLE` means the watch has a build signed with another key. Uninstalling fixes it
  but deletes watch-only (SOLO) trips that haven't reached the phone, so sync them first.
- Wireless debugging drains the battery; turn it off when you're done. The pairing stays.
- The script also allows "display over other apps" (`appops set com.jay.zlink SYSTEM_ALERT_WINDOW allow`), so ZLink can
  come back by itself when the music player covers a drive, also without the phone. With an APK installed another way,
  run that line once with `adb shell`; until then the phone brings ZLink back.
