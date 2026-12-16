# Changelog
 
All notable changes to InboxKey OTP are recorded here.
Format based on [Keep a Changelog](https://keepachangelog.com/), versions follow [SemVer](https://semver.org/).
 

 

 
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
 