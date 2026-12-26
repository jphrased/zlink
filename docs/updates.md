# In-app updates (phone, watch, ZLink Studio)

Every ZLink app checks GitHub for a newer build each time it opens and installs it with one tap. No more downloading APKs by hand.

## One-time setup (about 5 minutes)

### 1. Make a read-only GitHub token

The repo is private, so the apps need a token that can only *read* it.

1. Open https://github.com/settings/personal-access-tokens/new (GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token).
2. **Token name:** `ZLink updates`. **Expiration:** the longest it offers. ZLink tells you when it stops working.
3. **Repository access:** *Only select repositories* → `jphrased/zlink`.
4. **Permissions → Repository permissions → Contents:** *Read-only*. Leave everything else at *No access*. (GitHub adds *Metadata: Read-only* by itself.)
5. **Generate token** and copy it (`github_pat_…`). GitHub shows it only once.

The same token works on the phone and in Studio. It can't change anything in the repo.

### 2. Install the updater builds by hand one last time

Builds from before this change don't have the updater, so they can't update themselves:

- **Phone:** install `ZLink.apk` from the `latest` release as usual.
- **Watch:** sideload `ZLink-Wear.apk` once more (docs/watch-sideload.md).
- **Studio:** run `ZLink-Studio-Setup.exe` from `studio-latest`. Use the Setup.exe, not the .msi, because the updater installs over the Setup.exe install. If you installed the .msi before, uninstall it first.

### 3. Paste the token

- **Phone:** Garage → App updates → paste → Save. It's stored in Android's encrypted storage (Keystore).
- **Studio:** click the build pill at the top right → paste → Save. It's stored in Windows Credential Manager.

### 4. First phone install: allow "Install unknown apps" for ZLink

The first time you tap **Install**, Android opens *Install unknown apps → ZLink*. Switch on **Allow from this source**, go back, and tap Install again. Android remembers this setting. From then on every update is the normal **"Do you want to update this app?" → Update** sheet. When it finishes you get a "ZLink updated" notification you can tap to reopen.

## How it works

- CI already runs tests → release builds → R8 checks before it publishes anything. That gate hasn't changed. On top of it, CI now:
  - stamps the **build number** (the workflow's run number) into both APKs' `versionCode` and into the Studio binary, and
  - publishes a small manifest next to the files: `zlink-version.json` on `latest`, `studio-version.json` on `studio-latest`. It holds the build number, commit, commit title, and each file's SHA-256 and size.
- When an app opens, it fetches the release by tag (`/releases/tags/latest`, because `/releases/latest` skips pre-releases), reads the manifest and compares build numbers. It checks again when you return to it after 15 minutes (Studio: every 6 hours while open).
- **Install:** the app downloads the file, then checks its size, its SHA-256 and (on Android) that it's `com.jay.zlink` with the expected build. Only then does it hand the file to the system installer. The token is only ever sent to `api.github.com`. GitHub redirects downloads to a signed storage link, and the token is never sent there.
- **Phone:** Android's PackageInstaller shows its own confirmation screen. Android only accepts an update with the same signing key and a higher versionCode.
- **Watch:** when the phone sees a newer watch build, it downloads `ZLink-Wear.apk` and streams it to the watch over Bluetooth (Wearable Data Layer). It does this on its own unless you switch that off in Garage. The watch keeps the file and shows **"ZLink update ready"**. Open ZLink on the watch and Android asks there before installing. Wear OS never installs silently. The watch reports back, so Garage shows "Watch updated to build N".
  - The watch needs "Install unknown apps" for ZLink once, too. If your watch shows that switch, ZLink opens it for you. If it doesn't, run this once from your computer over Wi-Fi ADB, the same way you sideload: `adb shell appops set com.jay.zlink REQUEST_INSTALL_PACKAGES allow`
- **Studio:** downloads `ZLink-Studio-Setup.exe`, checks it, runs it in passive mode (a small progress window) and closes. The installer reopens Studio when it's done. The installer is still unsigned, so Windows SmartScreen may ask the first time.

## If something goes wrong

| Message | Fix |
|---|---|
| GitHub token rejected | Token expired or mistyped. Make a new one (step 1) and paste it again. |
| Token can't see the zlink repo | The token is missing `jphrased/zlink` or Contents: Read-only. |
| Download didn't match the release manifest | CI was publishing at that moment. Try again in a few minutes. |
| INSTALL_FAILED_UPDATE_INCOMPATIBLE | The installed app was signed with a different key. Uninstall once and install the new APK by hand. |
| "Watch update stopped at: sending to the watch" | Open ZLink on the watch, keep it near the phone, and tap SEND again. The rest of the message says what the watch answered. |
| "Watch not reachable" (phone builds up to 320) | A ZLink bug: the published watch app was missing the label the phone looks for. Install a newer phone build; it also finds older watch builds. |
| Watch: "Allow installs: see phone" | Run the `adb shell appops …` command above once. |

Note: don't rename `.github/workflows/android-apk.yml` or `studio-windows.yml`. The build number is the workflow's run number, so a rename would restart the count, and Android refuses an update with a lower number.
