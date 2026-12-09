import { isFuture, isToday } from 'date-fns';

export const isFutureOrToday = (travelDate?: string | Date) => {
  if (!travelDate) return false;
  const date = typeof travelDate === 'string' ? new Date(travelDate) : travelDate;
  if (Number.isNaN(date.getTime())) return false;
  return isFuture(date) || isToday(date);
};

export const canCancelBooking = (booking: any) => {
  if (!booking) return false;
  const status = booking.status?.toString().toUpperCase();
  if (!['CONFIRMED', 'PENDING'].includes(status)) return false;
  return isFutureOrToday(booking.travelDate);
};

export const canRequestTransfer = (booking: any) => {
  if (!booking) return false;
  const status = booking.status?.toString().toUpperCase();
  return status === 'CONFIRMED' && isFutureOrToday(booking.travelDate);
};
