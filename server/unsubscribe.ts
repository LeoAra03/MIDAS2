import crypto from 'node:crypto';

const EMAIL_RE = /^[^\s@]{1,80}@[^\s@]{1,120}\.[^\s@]{2,}$/;

function signingSecret(): string {
  return process.env.DOWNLOAD_SIGNING_SECRET ?? 'local-only-filekit-download-secret-change-this';
}

/** HMAC idéntico a agent/mail.py unsubscribe_signature (base64url sin padding). */
export function unsubscribeSignature(email: string): string {
  return crypto.createHmac('sha256', signingSecret()).update(`midas-unsub:${email.trim().toLowerCase()}`).digest('base64url');
}

export function verifyUnsubscribe(email: string, sig: string): boolean {
  if (!EMAIL_RE.test(email) || !sig) return false;
  const expected = Buffer.from(unsubscribeSignature(email));
  const actual = Buffer.from(sig);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
