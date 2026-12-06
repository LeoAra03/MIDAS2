import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, normalizeRef, verifyPassword } from '../../server/password';

test('hash produce formato scrypt y verifica', () => {
  const h = hashPassword('clave-larga-123');
  assert.match(h, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.equal(verifyPassword('clave-larga-123', h), true);
  assert.equal(verifyPassword('otra-clave-999', h), false);
  assert.equal(verifyPassword('clave-larga-123', null), false);
});

test('dos hashes de la misma clave son distintos (sal)', () => {
  assert.notEqual(hashPassword('misma-clave-1'), hashPassword('misma-clave-1'));
});

test('normalizeRef recorta y pasa a mayúsculas', () => {
  assert.equal(normalizeRef('  md-abc123-1a2b '), 'MD-ABC123-1A2B');
});
