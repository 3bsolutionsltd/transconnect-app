import {
  getNextPesapalCheckAt,
  getPesapalReviewReason,
  PesapalStatusIdentity,
} from '../services/payment-reconciliation.utils';

const startedAt = new Date('2026-12-10T00:00:00.000Z');
const validStatus: PesapalStatusIdentity = {
  orderTrackingId: 'tracking-123',
  merchantReference: 'PAY-123',
  paymentStatus: 'COMPLETED',
  amount: 15000,
  currency: 'UGX',
};

describe('PesaPal reconciliation utilities', () => {
  it('schedules provider checks at 2, 5, 15, and 30 minutes, then every 30 minutes', () => {
    const now = new Date('2026-12-10T02:00:00.000Z');
    expect(getNextPesapalCheckAt(startedAt, 0, now)).toEqual(new Date('2026-12-10T00:02:00.000Z'));
    expect(getNextPesapalCheckAt(startedAt, 1, now)).toEqual(new Date('2026-12-10T00:05:00.000Z'));
    expect(getNextPesapalCheckAt(startedAt, 2, now)).toEqual(new Date('2026-12-10T00:15:00.000Z'));
    expect(getNextPesapalCheckAt(startedAt, 3, now)).toEqual(new Date('2026-12-10T00:30:00.000Z'));
    expect(getNextPesapalCheckAt(startedAt, 4, now)).toEqual(new Date('2026-12-10T02:30:00.000Z'));
  });

  it('accepts a complete matching provider response', () => {
    expect(getPesapalReviewReason({
      trackingId: 'tracking-123',
      merchantReference: 'PAY-123',
      paymentReference: 'PAY-123',
      amount: 15000,
    }, validStatus)).toBeNull();
  });

  it.each([
    ['tracking ID', { ...validStatus, orderTrackingId: 'other-tracking' }, 'PESAPAL_REFERENCE_OR_TRACKING_ID_MISMATCH'],
    ['merchant reference', { ...validStatus, merchantReference: 'other-reference' }, 'PESAPAL_REFERENCE_OR_TRACKING_ID_MISMATCH'],
    ['amount', { ...validStatus, amount: 14999 }, 'PESAPAL_AMOUNT_MISMATCH'],
    ['currency', { ...validStatus, currency: 'USD' }, 'PESAPAL_CURRENCY_MISMATCH'],
    ['invalid status', { ...validStatus, paymentStatus: 'INVALID' }, 'PESAPAL_REPORTED_INVALID'],
  ])('flags a mismatched %s for manual review', (_field, actual, expected) => {
    expect(getPesapalReviewReason({
      trackingId: 'tracking-123',
      merchantReference: 'PAY-123',
      paymentReference: 'PAY-123',
      amount: 15000,
    }, actual)).toBe(expected);
  });
});
