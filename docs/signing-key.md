# ZLink's private signing key

Until now every ZLink build was signed with the debug key that ships with every Expo project. Anyone can sign an app with
it, so it can't prove that ZLink is yours. This moves ZLink to a key only you have, as a normal update: trips and settings
stay. Android Developer Verification ties `com.jay.zlink` to the SHA-256 of that key.

**The key can't be replaced.** If every copy is lost, no new build can update ZLink on your phone or watch, and Google
won't accept a registration for it. Anyone who has both the key and its password can sign an app as ZLink.

## 1. Make the key (once, on your PC)

In Git Bash (any folder):

```bash
curl -fsSL https://raw.githubusercontent.com/jphrased/zlink/claude/project-thread-7t24hp/scripts/make-signing-key.sh -o make-signing-key.sh && bash make-signing-key.sh
```

It writes four files to `.zlink` in your user folder and shows two fingerprints. The fingerprints are public.

| File | What it is |
|---|---|
| `zlink-release.p12` | the key, locked with the password |
| `password.txt` | the password |
| `github-secret.txt` | the key as text, for step 3 |
| `fingerprints.txt` | SHA-256 for Google's verification, SHA-1 for Google Drive |

Never put these files in the repo, a chat or a GitHub release.

## 2. Back it up before anything else

- Save the password in your password manager.
- Copy `zlink-release.p12` to two places that aren't this PC, such as a USB stick and your own Google Drive. Keep the
  password out of both.

## 3. Give it to GitHub

Repo → **Settings → Secrets and variables → Actions → New repository secret**, twice:

- `ZLINK_KEYSTORE_BASE64`: everything in `github-secret.txt`
- `ZLINK_KEYSTORE_PASSWORD`: everything in `password.txt`

In Git Bash, `clip < ~/.zlink/github-secret.txt` copies the first one and `clip < ~/.zlink/password.txt` the second.

GitHub never shows a secret again and hides it in logs. Then delete `github-secret.txt`. Without both secrets the
release build stops and nothing is published.

## 4. Tell Google Drive sign-in about it

In [Google Cloud → Clients](https://console.cloud.google.com/auth/clients), in the same ZLink project, create a **second**
Android client: package `com.jay.zlink` and the SHA-1 from `fingerprints.txt`. Keep the old client.

## 5. The first build with the new key

1. Let the watch send its trips to the phone. On the phone, export a full backup
   (Garage → Advanced & Privacy → Backup & restore).
2. **Watch first:** with the phone still on the old build, send the watch its update and confirm it on the watch.
3. **Then the phone:** install the update as usual.
4. Check that the watch still connects and that a trip still uploads to Drive.

The watch goes first because the phone delivers its update, and the two may not talk while their keys differ. If the phone
went first and they don't, the watch update has to go over ADB.

After this, Android refuses any build signed with the old key, including older ZLink builds.

## 6. Register with Google

In the [Android Developer Console](https://developer.android.com/developer-verification/guides/android-developer-console)
register `com.jay.zlink` with the SHA-256 from `fingerprints.txt`. Google asks for an APK signed with the key and holding
a snippet it gives you. If it only offers the old key (`FA:C6:17:45:…:3B:9C`) because that is the one it has seen
installed, register that one first, then use **Add key** for the new one.

## How it works

`scripts/sign-release.sh` signs each APK with both keys: the old one vouches for the new one (APK signature v3.1, "proof of
rotation"). Android 13 and later then use only the new key. CI runs it for the phone and the watch, and
`scripts/deploy-watch.sh` runs it on your PC when `~/.zlink` has the key.
