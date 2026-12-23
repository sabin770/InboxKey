# InboxKey OTP

A small, personal-use Chrome extension that helps you find verification codes in your Gmail inbox without having to open Gmail every time.

> Built by **@sabin770**. Built for my own workflow, shared in case it's useful to someone else.

## Preview

| Light theme | Dark theme |
| --- | --- |
| <img src="icons/theme-light.png" alt="InboxKey OTP popup in the light theme, with the code redacted" width="300"> | <img src="icons/theme-dark.png" alt="InboxKey OTP popup in the dark theme, with the code redacted" width="300"> |

The verification code is obscured in these screenshots.

## What it does

InboxKey OTP checks recent messages in your Gmail inbox and looks for likely one-time passwords (OTPs) and verification codes. When it finds one, it shows the code in the extension popup with the sender, email subject, and message date.

- Scan up to 25 recent emails from the last 24 hours.
- Spot likely 4–8 digit verification codes.
- Copy a code with one click.
- Open the matching email in Gmail to review the full message.
- See which sender and email the code came from.

The code detector uses simple text patterns. It is a convenience tool, so it can miss codes in image-only or unusual emails, and it can occasionally mistake another number for a code. Check the sender and subject before using a result.

## How it works

1. You click **Scan recent emails** in the extension.
2. A Google sign-in window opens (via `chrome.identity.launchWebAuthFlow`), so it works in Chrome, Brave, Edge and other Chromium browsers.
3. The extension uses Google's official Gmail API to list recent messages and read their contents.
4. A small code matcher checks the email text for common verification-code patterns.
5. Possible codes are displayed in the popup, where you can copy one or open its email in Gmail.

### Access and data handling

- The extension requests only the Gmail `gmail.readonly` permission.
- It can read messages, but it cannot send, delete, archive, or edit emails.
- Email content is fetched directly from Google's Gmail API and processed in the extension.
- There is no backend and no third-party server receiving your inbox content.
- Detected codes (sender, subject, code) are kept only in `chrome.storage.session`, so they survive closing the popup but are cleared when you close the browser or click **Sign out & clear**. Email bodies are never stored.
- Google handles the sign-in and authorization flow.

You can revoke the extension's Google account access from your Google Account security settings.

## Why I made it

Honestly, I wanted a quick way to grab verification codes without switching between my phone, Gmail, and whatever I was signing into.

I also wasn't comfortable handing inbox access to random extensions I hadn't looked into or didn't trust. So I made a small one for myself, with the source available for anyone who wants to inspect how it works.

It's a personal project. No subscriptions, no paid features, no weird extras. Just a simple tool that does one job.

If you get it, you get it. YKYK.

## Install it locally

This project is currently distributed as unpacked Chrome extension source.

1. Download or clone this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode**.
4. Click **Load unpacked**.
5. Select the project folder containing `manifest.json`.

You must complete the Google OAuth setup below before Gmail access will work.

## Google OAuth setup

The extension ID is pinned by the `key` in `manifest.json`, so it is always:

```
efagfopekpkccohfbfmcpmpmeoeflfcg
```

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Gmail API**.
3. Configure the OAuth consent screen. While in testing mode, add your Google account under **Test users**.
4. Create an OAuth client ID with application type **Web application**.
5. Under **Authorized redirect URIs**, add exactly:
   ```
   https://efagfopekpkccohfbfmcpmpmeoeflfcg.chromiumapp.org/
   ```
6. Copy the client ID and paste it into `CLIENT_ID` at the top of `background.js`.
7. Reload the extension at `chrome://extensions` (or your browser's equivalent), click its icon, and scan.

If you fork this project, generate your own `key` for `manifest.json` so your extension ID (and redirect URI) are yours.

**Important:** Never publish OAuth client secrets, passwords, access tokens, or private credentials. This flow uses only a public client ID and no client secret. Keep any `.pem` key file private.

## Permissions

| Permission | Why it is used |
| --- | --- |
| `identity` | Lets the browser run Google's OAuth sign-in flow. |
| `storage` | Keeps your last scan results and sign-in token for the current browser session. |
| `clipboardWrite` | Allows the Copy button to put the selected code on your clipboard. |
| Gmail `gmail.readonly` OAuth scope | Allows the extension to read Gmail messages so it can find codes. |

The extension also needs access to `https://gmail.googleapis.com/*` to call the official Gmail API.

## Limitations

- It scans up to 25 messages from the last 24 hours. It refreshes when you open the popup or click Refresh.
- It does not continuously monitor Gmail in the background.
- It may not detect codes contained only in images or unsupported email layouts.
- Detection is heuristic; always verify the sender and subject.
- This is not a security product or a guarantee that every code will be found.

## Contributing

Issues and pull requests are welcome. If you fork the project, use your own Google Cloud project and OAuth client ID.

## License

No license has been added yet. Until a license is included, normal copyright applies; please don't assume the code is open for unrestricted reuse.
