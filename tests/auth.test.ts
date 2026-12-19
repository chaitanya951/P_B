import { describe, expect, it } from 'vitest';
import { authInput, password } from '@/lib/model';

describe('owner credentials', () => {
  it('enforces password length and complexity', () => {
    expect(password.safeParse('PrintBridge123').success).toBe(true);
    expect(password.safeParse('printbridge123').success).toBe(false);
    expect(password.safeParse('Short1').success).toBe(false);
  });
  it('requires CAPTCHA on public owner auth operations', () => {
    for (const action of ['login', 'register', 'forgot']) {
      expect(authInput.safeParse({ action, email: 'owner@example.test', password: 'PrintBridge123' }).success).toBe(false);
    }
  });
});

