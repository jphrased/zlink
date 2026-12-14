# ZLink Studio: getting trips in

The phone uploads three files per trip to **My Drive → ZLink → trips**:

| File | What Studio does |
|---|---|
| `… 351ba681.zlink-trip` (Drive shows it as `application/json`) | the trip: validated, cached, one row per trip id |
| `… 351ba681-report.md` | Engineer Report tab of that trip |
| `… 351ba681.csv` | "CSV available"; Save to Downloads from the report tab |

Studio can read that folder two ways. Either is enough; both can be on.

## A. Google Drive for Desktop (no setup in Studio)
Install Google Drive for Desktop, sign in with **the same Google account as the phone**. Studio looks in
`G:\My Drive\ZLink\trips`, every other drive letter, `%USERPROFILE%\My Drive`, and translated names of My Drive.
The sidebar lists every path it checked and says if Drive for Desktop isn't installed.
If files show but won't read ("hasn't downloaded this file yet"): make sure Drive for Desktop is running, or
right-click the ZLink folder → **Offline access → Available offline**.

## B. Connect Google Drive (Studio's own sign-in)
One-time Google Cloud step (same project as the phone, `zlink-517416`):
1. console.cloud.google.com → APIs & Services → **Credentials** → Create credentials → OAuth client ID →
   Application type **Desktop app**, name "ZLink Studio".
2. Either paste its Client ID + secret into Studio (**Connect Google Drive…**), or add them as repository secrets
   `ZLINK_GOOGLE_CLIENT_ID` / `ZLINK_GOOGLE_CLIENT_SECRET` so every Studio build has them built in.
3. Click **Connect Google Drive**, pick your account in the browser, allow access. The consent screen is in
   Testing mode, so your account must be a test user (it already is for the phone).

Studio asks only for `drive.file`: it can see the files ZLink made (phone or Studio, same Cloud project) and
nothing else. If the trips folder still doesn't show, use **Folder & account → Reconnect read-only** (read access
to the whole Drive) or paste the trips folder id (the part after `/folders/` in its Drive URL).

## When the inbox is empty
The sidebar says which case it is: no folder/account set up, the folder has no trips, or a file failed (with the
reason). **Import Trip File** always works as a fallback.

## Acceptance test on the installed Windows build
1. **Sync Now** → `351ba681` appears once as a real trip with REPORT (and CSV) badges.
2. Open it, **Play** → timestamp, chart cursor, readouts and map marker move together.
3. Engineer Report → click `09:37` → all views jump there and show the recording gap; scrub back; 2×; pause/resume; end → **Replay**.
4. **Sync Now** again, then **Import Trip File** with the same bundle → still one trip.
5. Quit, go offline, reopen → the trip, report and replay still open; the map shows the route without tiles.
