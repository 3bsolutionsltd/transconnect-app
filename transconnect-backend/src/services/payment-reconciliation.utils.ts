const RETRY_CHECK_MINUTES = [2, 5, 15, 30];

export interface PesapalStatusIdentity {
  orderTrackingId: string;
  merchantReference: string;
  paymentStatus: string;
  amount: number;
  currency: string;
}

export function getPesapalReviewReason(
  expected: {
    trackingId: string;
    merchantReference: string;
    paymentReference: string | null;
    amount: number;
  },
  actual: PesapalStatusIdentity,
): string | null {
  if (
    actual.orderTrackingId !== expected.trackingId ||
    actual.merchantReference !== expected.merchantReference ||
    expected.merchantReference !== expected.paymentReference
  ) {
    return 'PESAPAL_REFERENCE_OR_TRACKING_ID_MISMATCH';
  }
  if (!Number.isFinite(Number(actual.amount)) || Math.abs(Number(actual.amount) - expected.amount) > 0.01) {
    return 'PESAPAL_AMOUNT_MISMATCH';
  }
  if (String(actual.currency || '').trim().toUpperCase() !== 'UGX') {
    return 'PESAPAL_CURRENCY_MISMATCH';
  }
  if (actual.paymentStatus === 'INVALID') {
    return 'PESAPAL_REPORTED_INVALID';
  }
  return null;
}

export function getNextPesapalCheckAt(createdAt: Date, attemptCount: number, now: Date) {
  if (attemptCount < RETRY_CHECK_MINUTES.length) {
    return new Date(createdAt.getTime() + RETRY_CHECK_MINUTES[attemptCount] * 60 * 1000);
  }
  return new Date(now.getTime() + RETRY_CHECK_MINUTES[RETRY_CHECK_MINUTES.length - 1] * 60 * 1000);
}
