import { describe, expect, it } from '@jest/globals';
import { canCancelBooking, canRequestTransfer, canTransferTicket, isFutureOrToday } from './bookingUtils';

const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

describe('booking action eligibility', () => {
  it('allows cancellation only for pending or confirmed future bookings', () => {
    const travelDate = tomorrow();

    expect(canCancelBooking({ status: 'PENDING', travelDate })).toBe(true);
    expect(canCancelBooking({ status: 'CONFIRMED', travelDate })).toBe(true);
    expect(canCancelBooking({ status: 'CANCELLED', travelDate })).toBe(false);
    expect(canCancelBooking({ status: 'PENDING', travelDate: '2000-01-01' })).toBe(false);
  });

  it('allows transfer requests only for confirmed future bookings', () => {
    const travelDate = tomorrow();

    expect(canRequestTransfer({ status: 'CONFIRMED', travelDate })).toBe(true);
    expect(canRequestTransfer({ status: 'PENDING', travelDate })).toBe(false);
  });

  it('allows passenger ownership transfer only for paid confirmed future tickets', () => {
    const travelDate = tomorrow();

    expect(canTransferTicket({
      status: 'CONFIRMED',
      travelDate,
      bookingOrder: { paymentStatus: 'COMPLETED' },
    })).toBe(true);
    expect(canTransferTicket({
      status: 'CONFIRMED',
      travelDate,
      bookingOrder: { paymentStatus: 'PENDING' },
    })).toBe(false);
    expect(canTransferTicket({
      status: 'PENDING',
      travelDate,
      payment: { status: 'COMPLETED' },
    })).toBe(false);
  });

  it('rejects missing and invalid travel dates', () => {
    expect(isFutureOrToday()).toBe(false);
    expect(isFutureOrToday('not-a-date')).toBe(false);
  });
});
