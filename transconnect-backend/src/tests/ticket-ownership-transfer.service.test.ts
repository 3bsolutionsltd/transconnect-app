import { isTicketOwnershipTransferEligible } from '../services/ticketOwnershipTransfer.service';

describe('ticket ownership transfer eligibility', () => {
  const now = new Date('2026-08-12T10:00:00.000Z');

  it('allows only paid confirmed bookings with a future travel date', () => {
    expect(isTicketOwnershipTransferEligible({
      status: 'CONFIRMED',
      travelDate: new Date('2026-08-13T10:00:00.000Z'),
      bookingOrder: { paymentStatus: 'COMPLETED' },
      payment: null,
    }, now)).toBe(true);

    expect(isTicketOwnershipTransferEligible({
      status: 'CONFIRMED',
      travelDate: new Date('2026-08-13T10:00:00.000Z'),
      bookingOrder: { paymentStatus: 'PENDING' },
      payment: { status: 'COMPLETED' },
    }, now)).toBe(false);

    expect(isTicketOwnershipTransferEligible({
      status: 'PENDING',
      travelDate: new Date('2026-08-13T10:00:00.000Z'),
      bookingOrder: { paymentStatus: 'COMPLETED' },
      payment: null,
    }, now)).toBe(false);

    expect(isTicketOwnershipTransferEligible({
      status: 'CONFIRMED',
      travelDate: new Date('2026-08-12T09:59:59.000Z'),
      bookingOrder: null,
      payment: { status: 'COMPLETED' },
    }, now)).toBe(false);
  });
});
