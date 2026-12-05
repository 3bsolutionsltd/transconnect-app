import { describe, expect, it } from '@jest/globals';
import { formatBookedAt } from './dateFormatting';

describe('formatBookedAt', () => {
  it('formats booking timestamps in Uganda time regardless of browser timezone', () => {
    expect(formatBookedAt('2026-12-04T14:48:19.000Z')).toBe('04 Dec 2026, 17:48:19 EAT');
  });

  it('returns an empty string when the timestamp is absent or invalid', () => {
    expect(formatBookedAt(null)).toBe('');
    expect(formatBookedAt('not-a-date')).toBe('');
  });
});
