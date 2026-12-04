export function createBookingPaymentUrl(bookingIds: string[], returnTo?: string): string {
  const uniqueIds = Array.from(new Set(bookingIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    throw new Error('At least one booking ID is required for payment.');
  }

  const params = uniqueIds.length > 1
    ? new URLSearchParams({ bookingIds: uniqueIds.join(',') })
    : new URLSearchParams({ bookingId: uniqueIds[0] });
  if (returnTo) params.set('returnTo', returnTo);

  return `/payment?${params.toString()}`;
}
