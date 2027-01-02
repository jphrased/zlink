# Google Drive setup for ZLink (one time, about 10 minutes)

ZLink uploads each finished trip to **My Drive → ZLink → trips** as a `.zlink-trip` file, and ZLink Studio on
your PC reads that folder through Google Drive for Desktop. The phone uses Google's `drive.file` permission:
ZLink can only see files it created itself, never the rest of your Drive.

Google needs to know the app exists before it lets it upload. Only you can do this, from your own Google
account. Nothing secret goes into the app: Google recognises ZLink by its package name plus the fingerprint
(SHA-1) of the key the APK is signed with.

## 1. Create a Google Cloud project

1. Open <https://console.cloud.google.com/> signed in with the Google account whose Drive you want to use.
2. Project picker (top bar) → **New project** → name it `ZLink` → **Create**, then select it.

## 2. Turn on the Drive API

**APIs & Services → Library** → search **Google Drive API** → **Enable**.

## 3. Set up the consent screen (Google Auth Platform)

Open **Google Auth Platform** (the left menu, or search "OAuth consent").

1. **Branding**: app name `ZLink`, your email as the support and developer contact. Save.
2. **Audience**: user type **External**. Under **Test users** add your own Gmail address.
3. **Data access**: **Add or remove scopes** → tick `.../auth/drive.file` ("See, edit, create and delete only the
   specific Google Drive files you use with this app"). Save.

**About "Testing" mode.** While the app is in Testing, Google makes you re-approve it every 7 days: ZLink will
show "Reconnect" under Garage → Cloud & Backup, and trips wait in the phone's outbox until you tap it (nothing
is lost). `drive.file` is a non-sensitive permission, so you can try **Audience → Publish app** to stop the
weekly reconnect. Some personal projects find that button greyed out; if so, just stay in Testing.

## 4. Get the APK's SHA-1 fingerprint

Either:

- **From GitHub**: open the latest run of *Build Android APK* in the repo's Actions tab. The run summary shows
  `Signing certificate SHA-1 for the Google Drive OAuth client: XX:XX:…`.
- **From a PC with the Android SDK build-tools**: `apksigner verify --print-certs ZLink.apk` and copy the
  `SHA-1 digest` (add a colon between each pair of characters). `keytool -printcert -jarfile` does not work on this APK.

The CI build always signs with the same key, so this only has to be done once. (Exception: the move to ZLink's private
key needs a second client with the new SHA-1, see [signing-key.md](signing-key.md).)

## 5. Create the Android OAuth client

**Google Auth Platform → Clients → Create client**

- Application type: **Android**
- Name: `ZLink phone`
- Package name: `com.jay.zlink`
- SHA-1 certificate fingerprint: the value from step 4

**Create**. There is no client ID or secret to copy into the app.

## 6. Connect on the phone

Install the new APK, then **Garage → Cloud & Backup → Google Drive → ZLink Studio → Connect Google Drive**, pick
your account and allow access. Options there:

| Option | Default | What it does |
|---|---|---|
| Upload each trip when it ends | on | each trip is queued when it ends |
| Wi-Fi only (no mobile data used) | **on** | uploads wait for Wi-Fi; flip it to allow mobile data |
| Precise GPS route | off | without it the route and map are left out of the uploaded file |
| Heart rate from the watch | off | watch heart rate |
| CSV copy next to each trip | off | a spreadsheet copy next to each trip; it follows the GPS and heart rate choices above |

**Sync now** uploads immediately (still respects the Wi-Fi-only setting).

## 7. On the PC

1. Install **Google Drive for Desktop** and sign in with the same account. It shows up as a drive (often `G:`).
2. In Drive for Desktop, right-click **My Drive → ZLink** → **Offline access → Available offline** (optional, makes
   Studio faster and lets it read trips without internet).
3. Install ZLink Studio (`ZLink-Studio-Setup.exe` from the repo's **studio-latest** release). It finds
   `G:\My Drive\ZLink\trips` by itself; if not, paste the folder path into the Inbox box.

## If something goes wrong

- **"Google doesn't recognise this app yet"** (error 10 / DEVELOPER_ERROR): the package name or SHA-1 in step 5
  doesn't match the APK. Check both; it can take a few minutes after saving.
- **"Access blocked: ZLink has not completed the Google verification process"**: your account isn't in
  **Audience → Test users** (step 3.2).
- **"Reconnect" keeps coming back weekly**: that is Testing mode (step 3). Publish the app or just reconnect.
- **Studio shows "Checksum mismatch"**: the file was still syncing. Studio retries on its next check (every 10 s).

## How sync behaves (for reference)

- One way: the phone is the source of truth. Studio never writes to Drive.
- Every trip has a permanent UUID, a revision number (goes up when you edit tags/notes or a new AI debrief
  arrives) and a SHA-256 checksum. Re-sending unchanged trips is skipped.
- Uploads run in Android WorkManager, survive reboots, retry with back-off, and use Drive file IDs reserved in
  advance, so an upload cut off half way is resumed or replaced, never duplicated.
- A ZLink Studio sign-in straight to Drive (without Drive for Desktop) can be added later; it would need a
  separate **Desktop** OAuth client in the same project.
