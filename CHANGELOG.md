# Changelog
 
All notable changes to InboxKey OTP are recorded here.
Format based on [Keep a Changelog](https://keepachangelog.com/)
 

## [Unreleased]

### Added
- Light and dark themes for the popup, with system-preference detection and a saved theme choice.
- Open a detected code's matching email in Gmail to review the full message.

### Fixed
- Ignore four-digit years as verification codes.
- Recognize alphanumeric codes (e.g. `7BCED4`), not just all-digit ones. Previously any
  email whose code mixed letters and numbers was silently skipped, which made it look
  like recent codes from the last 24 hours were missing entirely rather than just
  unrecognized.
- Fix a case where a code with filler words between it and "code"/"is" (e.g. "Enter this
  code on your device: 482913") would be cut off mid-code or missed entirely because the
  search window around the keyword was too short.
- Read HTML email bodies (not just plain-text ones) when looking for a code. Previously
  an HTML-only email fell back to Gmail's short snippet, which could cut off before the
  code appeared at all.


## [1.1.0] - 2026-12-18

### Added
- Background service worker (`background.js`) that owns the Google sign-in flow via `chrome.identity.launchWebAuthFlow`, replacing the old `chrome.identity.getAuthToken` call made directly from the popup.
- Results are now kept in `chrome.storage.session` and auto-refreshed on open if the saved scan is older than 30 seconds, so they survive closing the popup instead of clearing every time.
- App icon and logo: new transparent PNG mark used in the popup header, toolbar icon, and extension listing (16/32/48/128px).
- Gmail-inbox-styled UI: Google Sans/Roboto font stack, Gmail blue (`#1a73e8`) and red (`#d93025`) accents, light-gray result cards, and a red pill Scan button matching Gmail's Compose button.

### Changed
- `manifest.json` now declares a fixed extension `key`, so the extension ID no longer changes when the project folder moves.
- `minimum_chrome_version` set to `106`.
- New OAuth client ID issued for the `launchWebAuthFlow`-based sign-in.

### Fixed
- Extension ID no longer shifts on folder move, which previously broke the OAuth client match.
- Sign-in token is now requested once per scan instead of twice.

### Known limitations
- Sign-in still depends on Google's OAuth consent screen; broader Chromium-browser support (e.g. Brave) has not been separately verified against the new flow.
 
---
 
## [1.0.0] - 2026-12-16
 
First version, currently pushed to the repository.
 
### Added
- InboxKey OTP, a Chrome extension (Manifest V3) that finds verification codes in recent Gmail messages.
- Read-only Gmail access (`gmail.readonly` scope) through the Gmail API.
- Scan of up to 30 emails from the last 7 days.
- Code detection with text patterns for 4 to 8 digit codes.
- Popup showing sender, subject, date and code, with a **Copy** button.
- Google sign-in using `chrome.identity.getAuthToken` with a Chrome Extension OAuth client.
- README with install and OAuth setup instructions.
 
### Known limitations
- Sign-in works only in Google Chrome. Other Chromium browsers such as Brave show `Error 400: invalid_request - Custom URI scheme is not supported on Chrome apps`.
- Scan results are cleared every time the popup is closed, so you have to scan again.
- The extension ID can change when the folder is moved, which breaks the OAuth client match.
- Each scan calls `getToken` twice (the first token is unused).
 
[Unreleased]: ../../compare/v1.0.0...HEAD
[1.0.0]: ../../releases/tag/v1.0.0
 