import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function newJobToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashJobToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function tokenMatches(token: string, hash: string): boolean {
  const actual = Buffer.from(hashJobToken(token), 'hex');
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function signDownload(jobId: string, expires: number, secret: string): string {
  return createHmac('sha256', secret).update(`${jobId}.${expires}`).digest('base64url');
}

export function validDownloadSignature(jobId: string, expires: number, signature: string, secret: string): boolean {
  if (!Number.isSafeInteger(expires) || expires <= Math.floor(Date.now() / 1000) || expires > Math.floor(Date.now() / 1000) + 60) return false;
  const expected = Buffer.from(signDownload(jobId, expires, secret));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function safePdfName(name: string): string {
  const basename = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const clean = basename.normalize('NFKC').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '').slice(0, 80);
  const stem = clean.replace(/\.pdf$/i, '') || 'document';
  return `${stem}-compressed.pdf`;
}
