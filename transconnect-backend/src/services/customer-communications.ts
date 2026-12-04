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
};

export function parseStoredStringList(value: string | null | undefined): string[] {
  if (!value) return [];

  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== 'string')) {
    throw new Error('Stored communication recipient list is invalid');
  }

  return Array.from(new Set(parsed.map((item) => item.trim()).filter(Boolean)));
}
