'use client';

export const dynamic = 'force-dynamic';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { isAxiosError } from 'axios';
import Link from 'next/link';
import { Bus, Calendar, Clock, MapPin, QrCode, User } from 'lucide-react';
import Header from '@/components/Header';
import { Badge, Container, Section, StyledCard } from '@/components/styled';
import PortalFooter from '@/components/PortalFooter';
import TransConnectLogo from '@/components/branding/TransConnectLogo';
import OperatorLogoBadge from '@/components/branding/OperatorLogoBadge';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/api';
import { fetchCustomerCommunicationInfo, getWhatsAppUrl, type CustomerCommunicationInfo } from '@/lib/customerCommunications';

interface TicketInfo {
  id: string;
  status: string;
  seatNumber: string;
  travelDate: string;
  totalAmount: number;
  payment?: { status: string; method?: string; reference?: string | null; transactionId?: string | null } | null;
  bookingOrder?: {
    paymentStatus: string;
    payment?: { status: string; method?: string; reference?: string | null; transactionId?: string | null } | null;
    payments?: Array<{ payment: { status: string; method?: string; reference?: string | null; transactionId?: string | null } }>;
  } | null;
  serviceClassName?: string | null;
  serviceClassFare?: number | null;
  boardingStop?: string;
  alightingStop?: string;
  route: { origin: string; destination: string; departureTime: string; operatorId?: string };
  user: { firstName: string; lastName: string };
  bus?: { plateNumber: string; model: string; amenities?: string | string[] };
  operator?: {
    id?: string;
    companyName: string;
    brandLogoUrl?: string;
    logoUrl?: string;
  };
  qrCode?: string;
}

export default function PublicTicketPage() {
  const params = useParams();
  const bookingId = params?.id as string;
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [ticket, setTicket] = useState<TicketInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [supportInfo, setSupportInfo] = useState<CustomerCommunicationInfo | null>(null);

  const parseAmenities = (rawAmenities: unknown): string[] => {
    if (!rawAmenities) return [];

    if (Array.isArray(rawAmenities)) {
      return rawAmenities
        .map((item) => (typeof item === 'string' ? item.trim() : String(item || '').trim()))
        .filter(Boolean);
    }

    if (typeof rawAmenities === 'string') {
      const trimmed = rawAmenities.trim();
      if (!trimmed) return [];

      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed
            .map((item) => (typeof item === 'string' ? item.trim() : String(item || '').trim()))
            .filter(Boolean);
        }
      } catch {
        // Fall back to comma-separated amenities.
      }

      return trimmed
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }

    return [];
  };

  useEffect(() => {
    if (authLoading || !bookingId) return;
    if (!isAuthenticated) {
      setError('Sign in to view your tickets');
      setLoading(false);
      return;
    }

    const fetchTicket = async () => {
      try {
        const response = await api.get<TicketInfo>(`/bookings/${bookingId}`);
        setTicket(response.data);
      } catch (error: unknown) {
        if (isAxiosError<{ error?: string }>(error)) {
          setError(error.response?.data?.error || error.message || 'Ticket not found');
        } else {
          setError(error instanceof Error ? error.message : 'Ticket not found');
        }
      } finally {
        setLoading(false);
      }
    };

    void fetchTicket();
  }, [authLoading, bookingId, isAuthenticated]);

  useEffect(() => {
    if (!ticket) return;
    const operatorId = ticket.route.operatorId || ticket.operator?.id;
    fetchCustomerCommunicationInfo(operatorId)
      .then(setSupportInfo)
      .catch((supportError) => console.error('Unable to load ticket instructions:', supportError));
  }, [ticket]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f8fe]">
        <Header />
        <div className="flex items-center justify-center h-72">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-[#00D9A3]" />
        </div>
      </div>
    );
  }

  if (error || !ticket) {
    return (
      <Section variant="gray" className="min-h-screen py-10">
        <Header />
        <Container className="flex items-center justify-center px-4 pt-12">
          <StyledCard className="max-w-md w-full text-center" hover={false}>
            <QrCode className="h-12 w-12 text-gray-300 mx-auto mb-4" />
            <h2 className="text-2xl font-black text-[#14263f] mb-2">Ticket Not Available</h2>
            <p className="text-[#6f86a7] text-sm mb-6">{error || 'This ticket could not be loaded.'}</p>
            <Link href="/login" className="block w-full btn-primary text-center">
              Sign in to view your tickets
            </Link>
          </StyledCard>
        </Container>
        <PortalFooter slim />
      </Section>
    );
  }

  const from = ticket.boardingStop || ticket.route.origin;
  const to = ticket.alightingStop || ticket.route.destination;
  const linkedPayment = ticket.bookingOrder?.payment
    || ticket.bookingOrder?.payments?.find(({ payment }) => payment.status === 'COMPLETED')?.payment;
  const paymentStatus = ticket.bookingOrder?.paymentStatus || linkedPayment?.status || ticket.payment?.status;
  const paymentMethod = linkedPayment?.method || ticket.payment?.method;
  const isTicketConfirmed =
    (ticket.status === 'CONFIRMED' || ticket.status === 'COMPLETED') && paymentStatus === 'COMPLETED';
  const paymentReference = isTicketConfirmed
    ? linkedPayment?.transactionId || linkedPayment?.reference || ticket.payment?.transactionId || ticket.payment?.reference
    : null;
  const statusVariant = isTicketConfirmed ? 'success' : ticket.status === 'PENDING' ? 'warning' : 'error';
  const statusLabel = isTicketConfirmed
    ? 'PAID · CONFIRMED'
    : ticket.status === 'PENDING'
      ? 'AWAITING PAYMENT'
      : ticket.status === 'CONFIRMED'
        ? 'PAYMENT NOT VERIFIED'
        : ticket.status;
  const paymentStatusMessage = isTicketConfirmed
    ? supportInfo?.paymentConfirmedMessage
    : ticket.status === 'EXPIRED'
      ? supportInfo?.paymentExpiredMessage
      : paymentStatus === 'FAILED'
        ? supportInfo?.paymentFailedMessage
        : paymentStatus === 'PROCESSING'
          ? supportInfo?.paymentProcessingMessage
          : paymentMethod === 'CASH'
            ? supportInfo?.cashPaymentMessage
            : supportInfo?.paymentPendingMessage;
  const busModel = ticket.bus?.model || 'Standard Bus';
  const busAmenities = parseAmenities(ticket.bus?.amenities).slice(0, 3);

  return (
    <div className="min-h-screen bg-[#f5f8fe]">
      <Header />
      <Section variant="gray" className="py-10">
        <Container className="max-w-3xl">
          <StyledCard className="!p-0 overflow-hidden" hover={false}>
            <div className="bg-[#214c86] text-white px-6 py-5">
              <div className="flex items-center justify-between mb-1">
                <TransConnectLogo
                  usage="dark"
                  width={92}
                  height={28}
                  imageClassName="h-5"
                  wordmarkClassName="text-base"
                />
                <Badge variant={statusVariant} className="!px-3 !py-1 !text-[10px]">{statusLabel}</Badge>
              </div>
              <p className="text-white/75 text-xs">Issued by TransConnect · Digital Bus Ticket</p>
            </div>

            <div className="p-6 border-b border-[#ebf1f8]">
              <div className="grid grid-cols-3 gap-4 items-center">
                <div>
                  <p className="text-xs uppercase text-[#8ca4c4]">From</p>
                  <p className="text-3xl font-black text-[#14263f]">{from}</p>
                </div>
                <div className="text-center">
                  <MapPin className="h-5 w-5 text-[#00D9A3] mx-auto" />
                  <p className="text-xs text-[#8ca4c4] mt-1">Direct Route</p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase text-[#8ca4c4]">To</p>
                  <p className="text-3xl font-black text-[#0f8c6b]">{to}</p>
                </div>
              </div>
            </div>

            <div className="px-6 py-4 grid grid-cols-2 gap-4 border-b border-[#ebf1f8]">
              <div className="flex items-start gap-2">
                <User className="h-4 w-4 text-[#8ca4c4] mt-0.5" />
                <div>
                  <p className="text-xs text-[#8ca4c4]">Passenger</p>
                  <p className="text-sm font-semibold text-[#14263f]">{ticket.user.firstName} {ticket.user.lastName}</p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <Calendar className="h-4 w-4 text-[#8ca4c4] mt-0.5" />
                <div>
                  <p className="text-xs text-[#8ca4c4]">Travel Date</p>
                  <p className="text-sm font-semibold text-[#14263f]">
                    {new Date(ticket.travelDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <Bus className="h-4 w-4 text-[#8ca4c4] mt-0.5" />
                <div>
                  <p className="text-xs text-[#8ca4c4]">Seat</p>
                  <p className="text-sm font-semibold text-[#14263f]">{ticket.seatNumber}</p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <Clock className="h-4 w-4 text-[#8ca4c4] mt-0.5" />
                <div>
                  <p className="text-xs text-[#8ca4c4]">Departure</p>
                  <p className="text-sm font-semibold text-[#14263f]">{ticket.route.departureTime}</p>
                </div>
              </div>

              {ticket.serviceClassName && (
                <div className="flex items-start gap-2">
                  <Bus className="h-4 w-4 text-[#8ca4c4] mt-0.5" />
                  <div>
                    <p className="text-xs text-[#8ca4c4]">Service Class</p>
                    <p className="text-sm font-semibold text-[#14263f]">
                      {ticket.serviceClassName}
                      {ticket.serviceClassFare != null
                        ? ` · UGX ${Number(ticket.serviceClassFare).toLocaleString()}`
                        : ''}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {isTicketConfirmed && ticket.qrCode ? (
              <div className="px-6 py-5 text-center border-b border-[#ebf1f8]">
                <p className="text-xs text-[#8ca4c4] mb-3">Show at boarding gate</p>
                <img src={ticket.qrCode} alt="Ticket QR Code" className="w-44 h-44 mx-auto" />
              </div>
            ) : (
              <div className="border-b border-[#ebf1f8] bg-amber-50 px-6 py-4 text-sm text-amber-900">
                This reservation is not valid for boarding. {paymentStatusMessage || 'Your QR ticket will be available after payment is confirmed.'}
              </div>
            )}

            <div className="space-y-2 border-b border-[#ebf1f8] px-6 py-4 text-sm text-[#49617f]">
              <h2 className="font-bold text-[#14263f]">Operator verification</h2>
              <p>Operators should verify this booking by scanning its QR code or checking the booking reference in the operator portal. Only tickets shown as PAID · CONFIRMED are valid for boarding. Contact TransConnect support if details do not match.</p>
            </div>
            <div className="space-y-2 border-b border-[#ebf1f8] px-6 py-4 text-sm">
              <p className="font-semibold text-[#14263f]">Payment status: {isTicketConfirmed ? 'PAID · CONFIRMED' : paymentStatus || 'NOT CONFIRMED'}</p>
              {paymentStatusMessage && <p className="text-[#49617f]">{paymentStatusMessage}</p>}
              {paymentReference && <p className="break-all text-[#49617f]">Payment reference: {paymentReference}</p>}
            </div>

            {supportInfo && (
              <div className="space-y-4 border-b border-[#ebf1f8] px-6 py-5">
                <div>
                  <h2 className="text-sm font-bold text-[#14263f]">Travel instructions</h2>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#49617f]">
                    {supportInfo.ticketInstructions.split(/\r?\n/).map((instruction) => instruction.trim()).filter(Boolean).map((instruction, index) => (
                      <li key={`${index}-${instruction}`}>{instruction}</li>
                    ))}
                  </ul>
                </div>
                {supportInfo.operatorPickupNotes && (
                  <div className="rounded-lg bg-[#f8fbff] p-3">
                    <h3 className="text-sm font-semibold text-[#14263f]">Operator pickup notes</h3>
                    <p className="mt-1 whitespace-pre-line text-sm text-[#49617f]">{supportInfo.operatorPickupNotes}</p>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  {supportInfo.supportEmail && <a className="text-[#214c86] underline" href={`mailto:${supportInfo.supportEmail}`}>Email support</a>}
                  {supportInfo.supportPhone && <a className="text-[#214c86] underline" href={`tel:${supportInfo.supportPhone}`}>Call support</a>}
                  {supportInfo.whatsappNumber && getWhatsAppUrl(supportInfo.whatsappNumber, `Hello TransConnect, I need help with booking ${bookingId}.`) && (
                    <a
                      className="rounded-lg btn-primary !px-4 !py-2 text-sm"
                      href={getWhatsAppUrl(supportInfo.whatsappNumber, `Hello TransConnect, I need help with booking ${bookingId}.`) || undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      WhatsApp support
                    </a>
                  )}
                  {supportInfo.supportHours && <span className="text-xs text-[#6f86a7]">{supportInfo.supportHours}</span>}
                </div>
              </div>
            )}

            <div className="px-6 py-4 bg-[#f8fbff] text-center">
              {ticket.operator && (
                <div className="inline-flex items-center gap-2 text-xs text-[#6f86a7]">
                  <OperatorLogoBadge operator={ticket.operator} size="sm" />
                  <p>{ticket.operator.companyName}</p>
                </div>
              )}
              {ticket.bus && <p className="text-xs text-[#8ca4c4] mt-0.5">Bus: {ticket.bus.plateNumber} • {busModel}</p>}
              {busAmenities.length > 0 && (
                <p className="text-xs text-[#6f86a7] mt-1">Amenities: {busAmenities.join(' • ')}</p>
              )}
              <p className="mt-2 break-all text-xs font-mono text-[#8ca4c4]">Booking reference: {bookingId}</p>
            </div>
          </StyledCard>
        </Container>
      </Section>
      <PortalFooter slim />
    </div>
  );
}
