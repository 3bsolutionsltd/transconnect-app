import {
  getBookingTicketValidationError,
  getTicketQrTokenValidationError,
} from '../services/booking-ticket-validation.service';

describe('booking ticket validation', () => {
  it('rejects a stale or missing QR token after ownership changes', () => {
    expect(getTicketQrTokenValidationError('current-token', 'previous-token')).toMatch(/QR code has been replaced/);
    expect(getTicketQrTokenValidationError('current-token', undefined)).toMatch(/QR code has been replaced/);
    expect(getTicketQrTokenValidationError('current-token', 'current-token')).toBeNull();
    expect(getTicketQrTokenValidationError(null, undefined)).toBeNull();
  });

  it('allows a confirmed, fully paid order', () => {
    expect(getBookingTicketValidationError({
      status: 'CONFIRMED',
      bookingOrder: { paymentStatus: 'COMPLETED', reservationStatus: 'ACTIVE' },
    })).toBeNull();
  });

  it('allows a confirmed standalone booking with completed payment', () => {
    expect(getBookingTicketValidationError({
      status: 'CONFIRMED',
      payment: { status: 'COMPLETED' },
    })).toBeNull();
  });

  it('rejects pending reservations even if a payment record is completed', () => {
    expect(getBookingTicketValidationError({
      status: 'PENDING',
      payment: { status: 'COMPLETED' },
    })).toMatch(/Only confirmed bookings/);
  });

  it('rejects a confirmed booking whose order payment is still pending', () => {
    expect(getBookingTicketValidationError({
      status: 'CONFIRMED',
      payment: { status: 'COMPLETED' },
      bookingOrder: { paymentStatus: 'PENDING', reservationStatus: 'ACTIVE' },
    })).toMatch(/Payment is not confirmed/);
  });

  it('rejects expired reservations before considering payment state', () => {
    expect(getBookingTicketValidationError({
      status: 'EXPIRED',
      bookingOrder: { paymentStatus: 'COMPLETED', reservationStatus: 'EXPIRED' },
    })).toMatch(/booking has expired/);
  });
});
