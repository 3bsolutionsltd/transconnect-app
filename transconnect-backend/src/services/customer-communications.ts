export const DEFAULT_TICKET_INSTRUCTIONS = [
  'Arrive at least 15 minutes before departure.',
  'Bring a valid ID for verification.',
  'Show your QR ticket when boarding.',
  'No refunds are available after departure.',
].join('\n');

export const DEFAULT_COMMUNICATION_SETTINGS = {
  bookingEmailRecipients: ['bookings@transconnect.app'],
  paymentEmailRecipients: ['payments@transconnect.app'],
  telegramChatIds: [] as string[],
  telegramBookingsEnabled: false,
  telegramPaymentsEnabled: false,
  whatsappNumber: '',
  supportEmail: 'support@transconnect.app',
  supportPhone: '',
  supportHours: '',
  ticketInstructions: DEFAULT_TICKET_INSTRUCTIONS,
  paymentPendingMessage: 'Your seats are temporarily held. Payment must be completed before the displayed deadline; otherwise the booking may expire and the seat may be released.',
  paymentProcessingMessage: 'Payment submitted. TransConnect is checking with the payment provider. Check payment status before travelling.',
  paymentConfirmedMessage: 'Payment confirmed. Your booking is confirmed. Show your QR ticket and booking reference to the operator.',
  paymentFailedMessage: 'Payment was not confirmed. Your seat is not guaranteed. Retry payment for the complete booking order.',
  paymentExpiredMessage: 'The payment deadline has passed and the seat may have been released. Make a new booking to travel.',
  cashPaymentMessage: 'Cash or payment at the park does not mean the ticket is paid. Confirm payment with TransConnect or the operator before travelling. Do not travel expecting the seat to be available unless the booking shows Confirmed. Cash reservations expire at scheduled departure.',
};

export function parseStoredStringList(value: string | null | undefined): string[] {
  if (!value) return [];

  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('Stored communication recipient list is invalid');
  }

  return Array.from(new Set(parsed.map((item) => item.trim()).filter(Boolean)));
}
