import { describe, expect, it } from '@jest/globals';
import { getWhatsAppUrl } from '@/lib/customerCommunications';

describe('getWhatsAppUrl', () => {
  it('normalizes an international support number and encodes the message', () => {
    expect(getWhatsAppUrl('+256 700 123 456', 'Hello & help')).toBe(
      'https://wa.me/256700123456?text=Hello%20%26%20help',
    );
  });

  it('does not create links for invalid numbers', () => {
    expect(getWhatsAppUrl('12345', 'Help')).toBeNull();
    expect(getWhatsAppUrl('1234567890123456', 'Help')).toBeNull();
  });
});
