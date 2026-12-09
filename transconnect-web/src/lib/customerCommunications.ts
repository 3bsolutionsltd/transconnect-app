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

export async function fetchCustomerCommunicationInfo(operatorId?: string): Promise<CustomerCommunicationInfo> {
  const apiBase = (process.env.NEXT_PUBLIC_API_URL || '/api').replace(/\/$/, '');
  const query = operatorId ? `?operatorId=${encodeURIComponent(operatorId)}` : '';
  const response = await fetch(`${apiBase}/customer-communications/public${query}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Unable to load support information (HTTP ${response.status})`);
  return response.json();
}

export function getWhatsAppUrl(phoneNumber: string, message: string): string | null {
  const digits = phoneNumber.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
