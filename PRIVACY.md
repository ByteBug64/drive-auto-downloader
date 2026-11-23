# Privacy Policy for Drive Auto Downloader

**Last updated: November 23, 2026**

Drive Auto Downloader ("the extension") is a Chrome extension that watches one Google Drive folder chosen by the user and automatically downloads new files from it to the user's computer. This policy explains what information the extension accesses, how it is used, and the choices you have.

## The short version

- The extension has **read-only** access to your Google Drive. It cannot change, move or delete anything.
- It runs **entirely inside your browser**. We do not operate any servers, and we never receive your data.
- Your files go **directly from Google Drive to your computer**.
- We do **not** sell, share, or use your data for advertising, analytics or tracking.

## Information the extension accesses

| Information | Why it is needed |
| --- | --- |
| **Google account name and email address** | Shown in the extension's popup so you can see which account is connected. |
| **Google sign-in (authentication) token** | Issued and managed by Chrome. Used to call the Google Drive API on your behalf. It is never sent anywhere except to Google. |
| **Google Drive folder and file information** (names, folder structure, file types, modification times, checksums) | Used to find your chosen folder, detect new or changed files, and save them with the same folder structure and file names. |
| **File content** | Downloaded from Google Drive straight to your computer's Downloads folder, only for files inside the folder you chose. The extension does not open, read or analyze what is inside your files. |

The extension requests only one Google permission: `https://www.googleapis.com/auth/drive.readonly` (see and download your Google Drive files). It uses this solely to provide the folder-watching and downloading feature.

## Information stored on your device

The following is stored locally in Chrome's extension storage on your own device and is never uploaded:

- The Drive folder you chose (its name and ID)
- Your connected account's name and email
- Your settings (export formats and notification preferences)
- A record of files already handled (file ID, name, path, checksum, status, and time), so that nothing is downloaded twice
- Technical state, such as the position of the last Drive check

## How we use information

We use this information only to provide the extension's single purpose: automatically downloading new files from the Drive folder you chose, keeping the same folder structure. We do not use it for any other purpose.

## Sharing and sale of data

We do not sell your data. We do not transfer your data to third parties. The extension communicates only with Google's servers (the Google Drive API and Google sign-in) to do its job. We do not use your data for advertising, to determine creditworthiness or for lending purposes, and humans never read your data.

## Google API Services User Data Policy

Drive Auto Downloader's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements.

## Permissions the extension uses

| Chrome permission | Purpose |
| --- | --- |
| identity | Sign in with the Google account already signed in to Chrome. |
| downloads | Save files from your chosen Drive folder into your Downloads folder. |
| storage | Keep your settings and the list of downloaded files on your device. |
| notifications | Tell you when a download fails or a file is skipped. Optional and can be turned off. |
| alarms | Restart the background check if Chrome stops it. |
| offscreen | Run a hidden 20-second timer for checking Drive. |
| Access to googleapis.com | Call the Google Drive API to list, detect and download files. |
| Access to oauth2.googleapis.com | Revoke access when you switch accounts. |

## Data retention and your choices

- **Remove local data:** Uninstalling the extension removes everything it stored on your device. Changing the watch folder also clears the saved tracking list.
- **Remove access:** You can revoke the extension's access to your Google account at any time at <https://myaccount.google.com/permissions>.
- **Downloaded files:** Files already saved to your computer are yours and stay there. The extension does not delete them.
- **Notifications:** You can turn all notifications, or each type, off in the extension's Settings.

## Security

Sign-in is handled by Chrome and Google. Requests to Google use encrypted connections (HTTPS). Because the extension has no servers of its own, your data is not stored in any location we control.

## Children's privacy

The extension is not directed at children under 13, and we do not knowingly collect information from children.

## Changes to this policy

If this policy changes, we will update the date at the top of this page. Significant changes will also be described in the extension's listing or release notes.

## Contact

Questions about this policy? Open an issue at <https://github.com/ByteBug64/drive-auto-downloader/issues> or email **[your email]**.

---

*Drive Auto Downloader is an independent tool and is not affiliated with or endorsed by Google. Google Drive is a trademark of Google LLC.*
