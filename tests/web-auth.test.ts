import { describe, expect, it } from 'vitest';
import { createSessionToken, verifySessionToken } from '../src/server/web-auth';

describe('Admin Web Session Auth', () => {
  const secret = 'test-secret-key-12345';

  it('creates and verifies a valid session token', () => {
    const token = createSessionToken(secret, Date.now() + 60_000);
    expect(verifySessionToken(secret, token)).toBe(true);
  });

  it('rejects expired or tampered tokens', () => {
    const expired = createSessionToken(secret, Date.now() - 1000);
    expect(verifySessionToken(secret, expired)).toBe(false);

    const valid = createSessionToken(secret, Date.now() + 60_000);
    expect(verifySessionToken(secret, `${valid}tamper`)).toBe(false);
    expect(verifySessionToken('wrong-secret', valid)).toBe(false);
  });
});
