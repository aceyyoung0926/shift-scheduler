import type { IdentityVerifier, SessionClaims, TokenService } from '../app/ports';

const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/**
 * Verifies Google ID tokens with Google's tokeninfo endpoint, which checks the
 * signature and expiry; we additionally require our own client ID as audience.
 */
export class GoogleIdentityVerifier implements IdentityVerifier {
  constructor(private readonly clientId: string) {}

  verify(idToken: string): { email: string; emailVerified: boolean } {
    if (!this.clientId) throw new Error('GOOGLE_CLIENT_ID not configured');
    const res = UrlFetchApp.fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
      { muteHttpExceptions: true },
    );
    if (res.getResponseCode() !== 200) throw new Error('tokeninfo rejected the token');
    const info = JSON.parse(res.getContentText()) as Record<string, string>;
    if (info.aud !== this.clientId) throw new Error('wrong audience');
    if (!GOOGLE_ISSUERS.includes(info.iss)) throw new Error('wrong issuer');
    if (!info.email) throw new Error('no email claim');
    return { email: info.email, emailVerified: info.email_verified === 'true' };
  }
}

const SECRET_PROPERTY = 'SESSION_SECRET';

/**
 * Stateless session tokens: base64url(JSON claims) + "." + HMAC-SHA256. The
 * secret is generated once and kept in Script Properties (never in the repo).
 */
export class HmacTokenService implements TokenService {
  private secretCache: string | null = null;

  issue(claims: SessionClaims): string {
    const payload = Utilities.base64EncodeWebSafe(JSON.stringify(claims), Utilities.Charset.UTF_8);
    return `${payload}.${this.sign(payload)}`;
  }

  read(token: string): SessionClaims | null {
    const [payload, sig, extra] = token.split('.');
    if (!payload || !sig || extra !== undefined || !constantTimeEqual(sig, this.sign(payload))) return null;
    try {
      const json = Utilities.newBlob(Utilities.base64DecodeWebSafe(payload)).getDataAsString('UTF-8');
      const claims = JSON.parse(json) as SessionClaims;
      return typeof claims.sub === 'string' && typeof claims.exp === 'number' ? claims : null;
    } catch {
      return null;
    }
  }

  private sign(payload: string): string {
    return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, this.secret()));
  }

  private secret(): string {
    if (this.secretCache) return this.secretCache;
    const props = PropertiesService.getScriptProperties();
    let secret = props.getProperty(SECRET_PROPERTY);
    if (!secret) {
      const lock = LockService.getScriptLock();
      lock.waitLock(10_000);
      try {
        secret = props.getProperty(SECRET_PROPERTY);
        if (!secret) {
          secret = Utilities.getUuid() + Utilities.getUuid();
          props.setProperty(SECRET_PROPERTY, secret);
        }
      } finally {
        lock.releaseLock();
      }
    }
    return (this.secretCache = secret);
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
