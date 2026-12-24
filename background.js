const CLIENT_ID = "741824544898-uqm7484c9iiv3b0t31et86rk0csrg4hb.apps.googleusercontent.com";
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

const session = chrome.storage.session || chrome.storage.local;

async function authorize(interactive) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "token",
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPE,
  });
  if (!interactive) params.set("prompt", "none");

  const responseUrl = await chrome.identity.launchWebAuthFlow({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    interactive,
  });
  if (!responseUrl) throw new Error("Google authorization was not completed.");

  const hash = new URLSearchParams(new URL(responseUrl).hash.slice(1));
  const error = hash.get("error");
  if (error) throw new Error(`Google sign-in failed: ${error}`);

  const token = hash.get("access_token");
  if (!token) throw new Error("Google did not return an access token.");

  const expiresIn = Number(hash.get("expires_in") || 3600);
  await session.set({ auth: { token, expiresAt: Date.now() + expiresIn * 1000 } });
  await chrome.storage.local.set({ signedIn: true });
  return token;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "auth") return;
  authorize(Boolean(msg.interactive))
    .then((token) => sendResponse({ ok: true, token }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));
  return true; // keep the channel open for the async response
});
