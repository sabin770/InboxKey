# Savin770 OTP — Chrome Extension

A small Chrome Manifest V3 extension that searches recent Gmail messages for likely verification codes and displays them in its popup. It uses the official Gmail API with **read-only** permission. It does not send, delete, archive, or modify email. Email content and detected codes are processed locally in the extension; there is no third-party server.

## Setup (one-time Google OAuth configuration)

Google requires each extension to identify itself before Gmail access can be authorized.

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `savin770-otp` folder.
4. Copy the extension ID shown on its card.
5. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project.
6. Enable **Gmail API** for that project.
7. Configure the OAuth consent screen. For personal use, choose External if required, add your Google account as a test user, and complete the required app details.
8. Create an OAuth client ID. Choose **Chrome Extension** as the application type and enter the extension ID copied in step 4. If the console does not offer that application type, use Google's current Chrome Extension OAuth instructions for your account/project.
9. Copy the client ID and replace `YOUR_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com` in `manifest.json`.
10. Return to `chrome://extensions` and click Reload on Savin770 OTP.

## Use

Click the extension icon, then **Scan recent emails**. It checks up to 30 messages from the last 7 days and shows likely 4–8 digit codes. Click **Copy** to copy a code.

## Privacy and limitations

- The only Gmail scope requested is `https://www.googleapis.com/auth/gmail.readonly`.
- Google will show an authorization/consent step. Do not share your OAuth client secret or Google password; this extension does not need either.
- It scans recent email text, so codes in image-only emails or unusual HTML-only layouts may not be detected.
- The code matcher is heuristic and may occasionally identify an unrelated number. Always check the sender and subject.
- This is a local, unpacked extension source project, not a Chrome Web Store listing.
- You can revoke access at any time in your Google Account's third-party connections/security settings.
"# InboxKey" 
