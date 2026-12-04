import { createAdminBookingUrl } from '../services/telegram.service';

describe('createAdminBookingUrl', () => {
  it('creates an Admin bookings link with the booking ID in the query string', () => {
    const url = new URL(createAdminBookingUrl(
      'https://admin-staging.transconnect.app',
      'cmx97ln5w0003w1x6uzjo3wfm',
    ));

    expect(url.origin).toBe('https://admin-staging.transconnect.app');
    expect(url.pathname).toBe('/bookings');
    expect(url.searchParams.get('bookingId')).toBe('cmx97ln5w0003w1x6uzjo3wfm');
  });

  it('rejects non-HTTP Admin URLs', () => {
    expect(() => createAdminBookingUrl('javascript:alert(1)', 'booking-id'))
      .toThrow('ADMIN_URL must use HTTP or HTTPS');
  });
});
