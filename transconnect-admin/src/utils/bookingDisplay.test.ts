import { describe, expect, it } from '@jest/globals';
import { getBookingPassengerName, getBookingPayment, getTicketAmount } from './bookingDisplay';

describe('booking display values', () => {
  it('prefers the passenger name entered for the ticket', () => {
    expect(getBookingPassengerName({
      passengerFirstName: 'Alex',
      passengerLastName: 'Rider',
      user: { firstName: 'Account', lastName: 'Owner' },
    })).toBe('Alex Rider');
  });

  it('uses the account name when legacy bookings have no passenger name', () => {
    expect(getBookingPassengerName({
      user: { firstName: 'Account', lastName: 'Owner' },
    })).toBe('Account Owner');
  });

  it('uses the order payment for each ticket but returns that ticket amount', () => {
    const booking = {
      totalAmount: 26000,
      bookingOrder: {
        payment: { amount: 52000, status: 'PENDING', method: 'CASH' },
      },
    };

    expect(getBookingPayment(booking)?.amount).toBe(52000);
    expect(getTicketAmount(booking)).toBe(26000);
  });
});
