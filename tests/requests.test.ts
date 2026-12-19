import { expect, it } from 'vitest';
import { defaults } from '@/lib/shop';
import { customerDetails, initialPreferences, validPreferences } from '@/lib/requests';

it('validates ranges against document page counts and shop capabilities', () => {
  const options = initialPreferences(defaults);
  expect(validPreferences({ ...options, pages: '1, 3-5' }, defaults, 5)).toBe(true);
  for (const pages of ['0', '5-3', '1,6', 'a', '1,']) {
    expect(validPreferences({ ...options, pages }, defaults, 5)).toBe(false);
  }
  expect(validPreferences({ ...options, sides: 'double' }, defaults, 5)).toBe(false);
  expect(validPreferences({ ...options, copies: 11 }, defaults, 5)).toBe(false);
});

it('allows anonymous request details with an empty phone number', () => {
  expect(customerDetails.safeParse({ name: 'Customer', mobile: '', instructions: '' }).success).toBe(true);
});

