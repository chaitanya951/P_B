import { describe, expect, it } from 'vitest';
import { authInput, password } from '@/lib/model';

describe('owner credentials', () => {
  it('enforces password length and complexity', () => {
    expect(password.safeParse('PrintBridge123').success).toBe(true);
    expect(password.safeParse('printbridge123').success).toBe(false);
    expect(password.safeParse('Short1').success).toBe(false);
  });
  it('validates sign-in without challenge fields', () => {
    const input = { action: 'login', email: 'owner@example.test', password: 'PrintBridge123' };
    expect(authInput.safeParse(input).success).toBe(true);
    expect(authInput.safeParse({ ...input, extra: 'ignored' }).success).toBe(false);
  });
});

