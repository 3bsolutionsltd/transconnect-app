'use client';

import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { fetchCustomerCommunicationInfo, getWhatsAppUrl } from '@/lib/customerCommunications';

export default function WhatsAppSupportButton() {
  const [phoneNumber, setPhoneNumber] = useState('');

  useEffect(() => {
    fetchCustomerCommunicationInfo()
      .then((settings) => setPhoneNumber(settings.whatsappNumber))
      .catch((error) => console.error('Unable to load WhatsApp support settings:', error));
  }, []);

  const whatsappUrl = phoneNumber
    ? getWhatsAppUrl(phoneNumber, 'Hello TransConnect, I need help with my travel booking.')
    : null;

  if (!whatsappUrl) return null;

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Contact TransConnect support on WhatsApp"
      className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full btn-primary !px-5 !py-3 text-sm shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <MessageCircle aria-hidden="true" size={20} />
      <span className="hidden sm:inline">WhatsApp support</span>
    </a>
  );
}
