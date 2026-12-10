type PaymentDisplay = {
  id?: string;
  status?: string;
  method?: string;
  amount?: number;
  reference?: string | null;
};

type BookingDisplay = {
  passengerFirstName?: string | null;
  passengerLastName?: string | null;
  totalAmount?: number | string | null;
  user?: {
    firstName?: string | null;
    lastName?: string | null;
  } | null;
  payment?: PaymentDisplay | null;
  bookingOrder?: {
    payment?: PaymentDisplay | null;
    payments?: Array<{ payment: PaymentDisplay }> | null;
  } | null;
};

export function getBookingPassengerName(booking: BookingDisplay): string {
  const ticketPassenger = `${booking.passengerFirstName || ''} ${booking.passengerLastName || ''}`.trim();
  return ticketPassenger || `${booking.user?.firstName || ''} ${booking.user?.lastName || ''}`.trim() || 'Unknown Passenger';
}

export function getBookingPayment(booking: BookingDisplay): PaymentDisplay | null {
  return booking.payment
    || booking.bookingOrder?.payment
    || booking.bookingOrder?.payments?.[0]?.payment
    || null;
}

export function getTicketAmount(booking: BookingDisplay): number {
  return Number(booking.totalAmount ?? 0);
}
