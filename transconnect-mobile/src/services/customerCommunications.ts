import { Linking } from 'react-native';
import { apiClient } from './api';

export interface CustomerCommunicationInfo {
  whatsappNumber: string;
  supportEmail: string;
  supportPhone: string;
  supportHours: string;
  ticketInstructions: string;
  operatorPickupNotes: string;
  paymentPendingMessage: string;
  paymentProcessingMessage: string;
  paymentConfirmedMessage: string;
  paymentFailedMessage: string;
  paymentExpiredMessage: string;
  cashPaymentMessage: string;
}

export const DEFAULT_TICKET_INSTRUCTIONS = [
  'Arrive at least 15 minutes before departure.',
  'Bring a valid ID for verification.',
  'Show your QR ticket when boarding.',
  'No refunds are available after departure.',
].join('\n');

export function getWhatsAppUrl(phoneNumber: string, message: string): string | null {
  const digits = phoneNumber.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export async function openWhatsAppSupport(phoneNumber: string, message: string): Promise<void> {
  const url = getWhatsAppUrl(phoneNumber, message);
  if (!url) throw new Error('WhatsApp support is not configured with a valid international number.');
  await Linking.openURL(url);
}
