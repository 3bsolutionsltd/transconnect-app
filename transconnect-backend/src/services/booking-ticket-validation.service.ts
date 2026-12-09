type BookingTicketState = {
  status: string;
  payment?: { status: string } | null;
  bookingOrder?: {
    paymentStatus: string;
    reservationStatus?: string;
  } | null;
};

export function getBookingTicketValidationError(booking: BookingTicketState): string | null {
  if (booking.status === 'EXPIRED' || booking.bookingOrder?.reservationStatus === 'EXPIRED') {
    return 'This booking has expired and is not valid for boarding.';
  }

  if (booking.status !== 'CONFIRMED' && booking.status !== 'COMPLETED') {
    return `Booking status is ${booking.status}. Only confirmed bookings are valid for boarding.`;
  }

  const paymentStatus = booking.bookingOrder
    ? booking.bookingOrder.paymentStatus
    : booking.payment?.status;

  if (paymentStatus !== 'COMPLETED') {
    return 'Payment is not confirmed. This reservation is not valid for boarding.';
  }

  return null;
}
