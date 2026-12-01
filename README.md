# Drive Auto Downloader

![Drive Auto Downloader](icons/icon128.png)

A Chrome extension that watches the **Google Drive folders and files you choose** and automatically downloads new files to your computer, keeping the **same folder structure and file names** as in Drive.

Add your folders or files, decide what to download, switch it on, and you're done. New files, including those in subfolders, are downloaded automatically.

> Drive Auto Downloader is an independent tool and is not affiliated with or endorsed by Google. Google Drive is a trademark of Google LLC.

---

## Features

- **Automatic downloads**: new files are detected and downloaded without any clicking.
- **Many folders and files**: watch as many folders and single files as you like, all at once.
- **You decide what downloads**: when you add a folder, you are asked whether to download everything. Choose No and tick only the files you want. Files added later are still downloaded automatically.
- **You set the timing**: check every second, every few minutes, once a day or longer, or only when you press **Check now**.
- **Same folder structure**: `Drive/Project/Photos/trip1.jpg` is saved as `Downloads/Project/Photos/trip1.jpg`.
- **Subfolders included**: new subfolders are picked up automatically, at any depth.
- **Any file type**: photos, videos, PDFs, Word files, ZIPs, audio and more.
- **Google Docs, Sheets and Slides are exported** for you (PDF, DOCX, XLSX, CSV or PPTX, chosen in Settings).
- **No duplicates**: files you already downloaded are skipped.
- **Updated files**: if a file changes in Drive, the new version is downloaded and you're told.
- **Notifications** for failed downloads and skipped files, each with its own on/off switch.
- **Retry and cancel** controls, plus a history of recent activity.
- **Uses the Google account you're already signed in with in Chrome.**
- **Add things your way**: paste a folder or file link, or type a name and pick it from the list ("My Drive" and "Shared with me" both work).

---

## Install

### From the Chrome Web Store
*Link coming soon.*

### Manually (load unpacked)
1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the extension folder (the one containing `manifest.json`).
5. Pin the extension from the puzzle-piece menu in the toolbar.

> A manual install needs its own Google OAuth client ID. See [For developers](#for-developers) below.

---

## How to use

1. Make sure Chrome is signed in to your Google account.
2. Click the extension icon and press **Connect**. Approve the read-only Google Drive permission.
3. In the **Add a folder or file…** box, paste a Drive link or type a name, then pick it from the list.
4. The extension asks: *Download everything in this folder?* Choose **Yes, download all**, or **No, let me choose** and tick only the files you want, then press **Continue**.
5. Find your files in `Downloads/<folder name>/...` (single files go to `Downloads/Drive files/`).
6. Open **Settings** (gear icon) to change how often it checks, the export formats and the notifications.

Only the folders and files you chose (and the subfolders of those folders) are ever downloaded. Nothing else in your Drive is touched.

### Reading the popup

| Item | Meaning |
| --- | --- |
| **On/Off toggle** | Starts or stops monitoring. Your choice is remembered after restarting Chrome. |
| **Downloaded / Failed / Next check** | Totals, plus a countdown to the next check. |
| **All / Failed / Skipped** | Filters for the activity list. |
| **Retry** | Tries a failed download again. |
| **Check now** | Looks for new files right away. |
| **List icon on a folder** | Opens the file picker again so you can download more files from it. |
| **Hover the green check** | Shows a button to download that file again (useful if you deleted the local copy). |
| **Bell switch** | Turns all notifications on or off. |
| **Gear icon** | Opens Settings (export formats and notification options). |

---

## Settings

**Export formats for Google files**

| Google file | Choices |
| --- | --- |
| Docs | PDF or Word (.docx) |
| Sheets | Excel (.xlsx) or CSV (first sheet only) |
| Slides | PowerPoint (.pptx) or PDF |

**Notifications:** all notifications, failed downloads, already downloaded or skipped, updated files, download success, and an option to combine successes into one summary such as "5 new files downloaded".

---

## How it works

- A hidden page ticks every 20 seconds and asks the background service to check Drive. A 30-second backup alarm restarts it if it stops.
- The first check scans the whole folder. After that, the Drive **Changes API** returns only what changed, and a full rescan runs every 10 minutes as a safety net.
- Each file is tracked by its Drive ID, so renaming or moving a file in Drive does **not** download it again.
- Downloads are handed to Chrome's built-in downloader and stream straight to disk, so large files aren't held in memory.
- A failed download is retried automatically 3 times (after 20 seconds, 1 minute and 3 minutes), then shown as **Failed** with a notification.
- Two files with the same name in one folder are saved as `name (1).ext`.

---

## Privacy

- **Read-only access.** The extension requests only `drive.readonly`. It can never change, move or delete anything in your Drive.
- **No servers.** Everything runs inside your browser. Files go directly from Google Drive to your computer.
- **No tracking.** No analytics, no ads, and your data is never sold or shared.
- **Stored locally.** Your chosen folder, settings and the list of downloaded files are kept in Chrome's local extension storage on your device.

You can revoke access at any time at <https://myaccount.google.com/permissions>.

A full privacy policy is available at: *[add your privacy policy link here]*

---

## Limitations

- **Chrome must be open** for the extension to check for new files.
- Files can only be saved inside your browser's **Downloads** folder.
- Works best on **Google Chrome** signed in to a Google account.
- Files whose owner has **disabled downloading** can't be downloaded and are reported as "Blocked by owner".
- Google limits exports of Docs, Sheets and Slides to about **10 MB**.
- The extension can't see your local disk. If you delete a downloaded file, use the re-download button.
- Changing the watch folder resets the tracking list and cancels downloads in progress.
- Changes inside "Shared with me" folders owned by others can appear a little slower. The 10-minute rescan catches them.

---

## Troubleshooting

| Problem | What to try |
| --- | --- |
| "Not connected" or `bad client id` | The extension has no valid Google client ID. See [For developers](#for-developers). |
| Google says the app isn't verified | While the app is in testing, only approved test users can sign in. Click **Advanced** to continue if you're a listed test user. |
| Asks you to reconnect about once a week | Google expires sign-in for apps in testing mode. Press **Connect** again. |
| Nothing downloads | Check the toggle is **On**, Chrome is open, and the folder link is a folder (not a single file). |
| A file shows **Failed** | Press **Retry**. If it keeps failing, the owner may have disabled downloading, or a Google file is over the 10 MB export limit. |
| Notifications don't appear | Check the bell switch and the Settings page, and make sure Chrome and your system allow notifications. |

To see technical errors, open `chrome://extensions`, find the extension, and click **service worker** to open its console.

---

## For developers

### Project structure

```
manifest.json        Extension configuration (Manifest V3)
background.js        Service worker: the 20-second check, Drive scanning, messages
drive-api.js         Google Drive v3 client with auth and retry/backoff
downloader.js        Queue, downloads, retries and results
tracker.js           Saved settings, state and the downloaded-files list
notifications.js     Notification helper
offscreen.html/js    Hidden page that runs the 20-second timer
popup.html/css/js    The popup interface
options.html/css/js  The Settings page
icons/               Extension icons (16, 32, 48, 128)
```

### Google Cloud setup

1. Create a project at <https://console.cloud.google.com/> and enable the **Google Drive API**.
2. Set up the **OAuth consent screen** (External), add the scope `https://www.googleapis.com/auth/drive.readonly`, and add your Google account as a **test user**.
3. Load the extension unpacked and copy its **extension ID** from `chrome://extensions`.
4. Create an **OAuth client ID** of type **Chrome extension** using that ID.
5. Put the client ID in `manifest.json` under `oauth2.client_id`, then reload the extension.

To keep the extension ID the same on every machine, add a `"key"` field to `manifest.json`. Keep the matching private key out of the repository.

### Testing checklist

1. Pick a small test folder and confirm the files download to `Downloads/<folder>/`.
2. Add a subfolder with a file and check the mirrored path.
3. Add a Google Doc and a Sheet, and confirm the export formats.
4. Upload two files with the same name; the second becomes `name (1).ext`.
5. Add a file with downloading disabled and confirm the Failed row and notification.
6. Rename a file in Drive; it should not download again.
7. Edit a file's content; the new version downloads with an "updated" notification.
8. Turn notifications on and off, and try each switch.
9. Go offline for a minute, then back online; monitoring should resume.

---

## Support

Found a bug or have a question? Please open an issue on this repository's **Issues** page, or email *[your email]*.

## License

*[Choose a license, for example MIT, and add a LICENSE file.]*
