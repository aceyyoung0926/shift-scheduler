// Google sign-in by full-page redirect (OpenID Connect implicit flow,
// response_type=id_token). One path for every platform: popups are unreliable
// in iOS home-screen apps. Only the openid + email scopes are requested.

const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
const PENDING_KEY = 'googleLoginPending';

/** Must exactly match an "Authorized redirect URI" of the OAuth client. */
export function redirectUri(): string {
  return `${location.origin}${import.meta.env.BASE_URL}`;
}

function randomString(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function startGoogleLogin(): void {
  const pending = { state: randomString(), nonce: randomString() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'id_token',
    scope: 'openid email',
    state: pending.state,
    nonce: pending.nonce,
    prompt: 'select_account',
  }).toString();
  location.assign(url.toString());
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      Array.from(atob(part), (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export type RedirectResult =
  | { kind: 'none' }
  | { kind: 'token'; idToken: string; email: string }
  | { kind: 'error'; message: string };

/**
 * Reads Google's redirect back (#id_token=…&state=…), checks state and nonce
 * against what this tab sent, and strips the fragment from the address bar.
 */
export function consumeRedirect(): RedirectResult {
  if (!location.hash.includes('id_token=') && !location.hash.includes('error=')) return { kind: 'none' };
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);

  const pendingRaw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  if (params.get('error')) return { kind: 'error', message: '已取消 Google 登入' };

  const pending = pendingRaw ? (JSON.parse(pendingRaw) as { state: string; nonce: string }) : null;
  const idToken = params.get('id_token') ?? '';
  const payload = decodeJwtPayload(idToken);
  if (!pending || params.get('state') !== pending.state || payload?.nonce !== pending.nonce) {
    return { kind: 'error', message: '登入驗證失敗，請再試一次' };
  }
  return { kind: 'token', idToken, email: String(payload?.email ?? '') };
}
