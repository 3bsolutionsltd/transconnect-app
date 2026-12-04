import { createBookingPaymentUrl } from '../../src/lib/bookingPaymentNavigation';

describe('createBookingPaymentUrl', () => {
  it('navigates with a single booking ID instead of serialized booking data', () => {
    const url = createBookingPaymentUrl(['return-outbound-id']);
    const params = new URLSearchParams(url.split('?')[1]);

    expect(params.get('bookingId')).toBe('return-outbound-id');
    expect(params.has('booking')).toBe(false);
  });

  it('passes all selected booking IDs and preserves return navigation', () => {
    const url = createBookingPaymentUrl(['ticket-1', 'ticket-2', 'ticket-1'], '/operator/demo');
    const params = new URLSearchParams(url.split('?')[1]);

    expect(params.get('bookingIds')).toBe('ticket-1,ticket-2');
    expect(params.get('returnTo')).toBe('/operator/demo');
    expect(params.has('booking')).toBe(false);
  });
});
