import {
  calculateCashHoldDeadline,
  calculateOnlineHoldDeadline,
  DEFAULT_BOOKING_HOLD_TIERS,
  getScheduledDeparture,
  parseBookingHoldTiers,
} from '../services/booking-hold-policy.service';

describe('parseBookingHoldTiers', () => {
  it('accepts increasing thresholds with one final unlimited tier', () => {
    expect(parseBookingHoldTiers(DEFAULT_BOOKING_HOLD_TIERS)).toEqual(DEFAULT_BOOKING_HOLD_TIERS);
  });

  it('rejects unsorted thresholds and a missing unlimited tier', () => {
    expect(parseBookingHoldTiers([
      { departureWithinMinutes: 1440, holdMinutes: 15 },
      { departureWithinMinutes: 120, holdMinutes: 5 },
      { departureWithinMinutes: null, holdMinutes: 30 },
    ])).toBeNull();
    expect(parseBookingHoldTiers([
      { departureWithinMinutes: 120, holdMinutes: 5 },
    ])).toBeNull();
  });

  it('rejects invalid hold durations and misplaced unlimited tiers', () => {
    expect(parseBookingHoldTiers([
      { departureWithinMinutes: null, holdMinutes: 30 },
      { departureWithinMinutes: 120, holdMinutes: 5 },
    ])).toBeNull();
    expect(parseBookingHoldTiers([
      { departureWithinMinutes: 120, holdMinutes: 0 },
      { departureWithinMinutes: null, holdMinutes: 30 },
    ])).toBeNull();
  });

  it('calculates Kampala departure time and caps online holds at departure', () => {
    const departure = getScheduledDeparture(new Date('2026-12-10T00:00:00.000Z'), '08:00');
    expect(departure.toISOString()).toBe('2026-12-10T05:00:00.000Z');
    expect(calculateOnlineHoldDeadline(
      new Date('2026-12-10T04:58:00.000Z'),
      departure,
      DEFAULT_BOOKING_HOLD_TIERS
    )).toEqual(departure);
    expect(calculateCashHoldDeadline(departure, new Date('2026-12-10T04:00:00.000Z'))).toEqual(departure);
  });

  it('uses the tier matching remaining time until departure', () => {
    const now = new Date('2026-12-10T00:00:00.000Z');
    const departure = new Date('2026-12-11T00:00:00.000Z');
    expect(calculateOnlineHoldDeadline(now, departure, DEFAULT_BOOKING_HOLD_TIERS))
      .toEqual(new Date('2026-12-10T00:15:00.000Z'));
  });

  it('rejects departures that have already passed', () => {
    expect(() => calculateOnlineHoldDeadline(
      new Date('2026-12-10T05:00:00.000Z'),
      new Date('2026-12-10T04:59:00.000Z'),
      DEFAULT_BOOKING_HOLD_TIERS
    )).toThrow('Scheduled departure has passed');
  });
});
