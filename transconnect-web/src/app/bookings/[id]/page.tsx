'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { useRouter, useParams } from 'next/navigation';
import Header from '@/components/Header';
import PortalFooter from '@/components/PortalFooter';
import { Download, Mail, MapPin, Phone, QrCode, Share2 } from 'lucide-react';
import Link from 'next/link';
import { Container, StyledCard, Badge } from '@/components/styled';
import TransConnectLogo from '@/components/branding/TransConnectLogo';
import OperatorLogoBadge from '@/components/branding/OperatorLogoBadge';
import { useAuth } from '@/contexts/AuthContext';
import { api, paymentApi } from '@/lib/api';

interface BookingDetails {
  id: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
  travelDate: string;
  seatNumber: string;
  totalAmount: number;
  serviceClassName?: string | null;
  serviceClassFare?: number | null;
  createdAt: string;
  bookingOrderId?: string | null;
  bookingOrder?: {
    totalAmount: number;
    payment?: BookingPayment | null;
    payments?: Array<{ payment: BookingPayment }>;
  } | null;
  qrCode?: string;
  route: {
    id: string;
    origin: string;
    destination: string;
    departureTime: string;
    duration: number;
    operator: {
      companyName: string;
      contactNumber: string;
      brandLogoUrl?: string;
      logoUrl?: string;
    };
    bus: {
      plateNumber: string;
      model: string;
      amenities?: string | string[];
    };
  };
  user: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  payment?: BookingPayment | null;
}

interface BookingPayment {
  id?: string;
  status: string;
  method: string;
  reference?: string;
  paidAt?: string | null;
  amount?: number;
}

interface PaymentQuote {
  method: string;
  subtotal: number;
  otherCharges: Array<{ id: string; name: string; amount: number }>;
  otherChargeAmount: number;
  discountAmount: number;
  feeAmount: number;
  totalAmount: number;
}

export default function BookingDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { isAuthenticated, loading: authLoading } = useAuth();
  const [booking, setBooking] = useState<BookingDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paymentQuote, setPaymentQuote] = useState<PaymentQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);

  const bookingId = params?.id as string;
  const bookingPayments = [
    booking?.payment,
    booking?.bookingOrder?.payment,
    ...(booking?.bookingOrder?.payments || []).map((link) => link.payment),
  ].filter((payment): payment is BookingPayment => Boolean(payment));
  const activePayment = bookingPayments.find(
    (payment) => payment.status === 'PENDING' || payment.status === 'COMPLETED'
  ) || bookingPayments[0];
  const paymentMethod = activePayment?.method || 'PESAPAL';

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
    if (!booking || booking.status !== 'PENDING' || activePayment?.status === 'COMPLETED') {
      setPaymentQuote(null);
      setQuoteError(null);
      return;
    }

    let active = true;
    setQuoteLoading(true);
    setQuoteError(null);
    const identifiers = booking.bookingOrderId
      ? { bookingOrderId: booking.bookingOrderId }
      : { bookingId: booking.id };
    paymentApi.quote({ ...identifiers, method: paymentMethod })
      .then((quote) => {
        if (active) setPaymentQuote(quote);
      })
      .catch((quoteRequestError: any) => {
        if (!active) return;
        setPaymentQuote(null);
        setQuoteError(
          quoteRequestError.response?.data?.error ||
          'Unable to calculate the current payment total.'
        );
      })
      .finally(() => {
        if (active) setQuoteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [booking, activePayment?.status, paymentMethod, quoteAttempt]);

  const fetchBookingDetails = useCallback(async () => {
    try {
      const response = await api.get<BookingDetails>(`/bookings/${bookingId}`);
      setBooking(response.data);
    } catch (err: unknown) {
      if (isAxiosError<{ error?: string }>(err)) {
        if (err.response?.status === 401) {
          router.replace('/login');
          return;
        }
        setError(err.response?.data?.error || err.message || 'Failed to load booking details');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load booking details');
      }
    } finally {
      setLoading(false);
    }
  }, [bookingId, router]);

  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      router.replace('/login');
      return;
    }

    void fetchBookingDetails();
  }, [authLoading, fetchBookingDetails, isAuthenticated, router]);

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

  if (error || !booking) {
    return (
      <div className="min-h-screen bg-[#f5f8fe]">
        <Header />
        <Container className="py-12">
          <StyledCard hover={false} className="text-center max-w-xl mx-auto">
            <QrCode className="h-14 w-14 text-gray-300 mx-auto mb-4" />
            <h2 className="text-3xl font-black text-[#14263f]">Booking Not Found</h2>
            <p className="text-[#6f86a7] mt-2">{error || 'This booking could not be loaded.'}</p>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/bookings" className="btn-primary">View All Bookings</Link>
              <Link href="/search" className="btn-outline">Search Routes</Link>
            </div>
          </StyledCard>
        </Container>
      </div>
    );
  }

  const statusVariant =
    booking.status === 'CONFIRMED' || booking.status === 'COMPLETED'
      ? 'success'
      : booking.status === 'PENDING'
        ? 'warning'
        : 'error';
  const isBookingConfirmed = booking.status === 'CONFIRMED' || booking.status === 'COMPLETED';
  const isPaymentConfirmed = activePayment?.status === 'COMPLETED';
  const busModel = booking.route?.bus?.model || 'Standard Bus';
  const routeAmenities = parseAmenities(booking.route?.bus?.amenities).slice(0, 4);
  const bookingTotal = Number(booking.bookingOrder?.totalAmount ?? booking.totalAmount);
  const bookedAt = new Date(booking.createdAt);
  const bookedOn = Number.isNaN(bookedAt.getTime())
    ? 'Date unavailable'
    : bookedAt.toLocaleDateString();
  const departure = new Date(booking.travelDate);
  const [departureHours, departureMinutes] = (booking.route.departureTime || '00:00').split(':').map(Number);
  departure.setHours(departureHours, departureMinutes, 0, 0);
  const canContinueToPayment =
    booking.status === 'PENDING' &&
    !isPaymentConfirmed &&
    activePayment?.method !== 'CASH' &&
    departure.getTime() > Date.now();
  const paymentUrl = `/payment?bookingId=${encodeURIComponent(booking.id)}`;

  return (
    <div className="min-h-screen bg-[#f5f8fe]">
      <Header />
      <Container className="py-5">
        <div className="text-xs text-[#8ca4c4] mb-5">
          <Link href="/" className="hover:text-[#214c86]">Home</Link> {'>'} <Link href="/bookings" className="hover:text-[#214c86]">My Bookings</Link> {'>'} #{booking.id.slice(-8).toUpperCase()}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4">
          <main className="space-y-4">
            <StyledCard
              hover={false}
              className={`!p-5 ${isBookingConfirmed ? 'bg-[#0f9f6f]' : 'bg-amber-600'} text-white`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h1 className="text-3xl font-black">
                    {isBookingConfirmed
                      ? 'Booking Confirmed'
                      : isPaymentConfirmed
                        ? 'Confirmation Pending'
                        : 'Payment Pending'}
                  </h1>
                  <p className="text-white/85 text-sm mt-1">
                    {isBookingConfirmed
                      ? 'Your ticket is ready'
                      : isPaymentConfirmed
                        ? 'Payment was received; booking confirmation is being finalized'
                        : 'Your booking will be confirmed after payment'}
                    {' • Booking ID: #'}{booking.id.slice(-8).toUpperCase()}
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="uppercase">Booked On</p>
                  <p className="text-sm font-semibold">{bookedOn}</p>
                </div>
              </div>
            </StyledCard>

            <StyledCard hover={false} className="!p-0 overflow-hidden">
              <div className="px-5 py-4 border-b border-[#ebf1f8] flex items-center justify-between">
                <h2 className="text-2xl font-black text-[#14263f]">Trip Details</h2>
                <Badge variant={statusVariant}>
                  {isBookingConfirmed
                    ? 'Confirmed'
                    : isPaymentConfirmed
                      ? 'Confirmation Pending'
                      : booking.status === 'PENDING'
                        ? 'Payment Pending'
                        : booking.status}
                </Badge>
              </div>

              <div className="p-5">
                <div className="rounded-xl bg-[#f0f5fd] p-5 mb-4">
                  <div className="grid grid-cols-3 gap-4 items-center">
                    <div>
                      <p className="text-xs text-[#8ca4c4] uppercase">From</p>
                      <p className="text-4xl font-black text-[#14263f]">{booking.route.origin}</p>
                      <p className="text-sm text-[#6f86a7]">{booking.route.departureTime}</p>
                    </div>
                    <div className="text-center">
                      <p className="text-xs text-[#0f8c6b] font-semibold">{Math.floor((booking.route.duration || 390) / 60)}h {(booking.route.duration || 390) % 60}m</p>
                      <div className="h-[2px] bg-[#2a5d95] my-2" />
                      <p className="text-xs text-[#8ca4c4]">Direct • No stops</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-[#8ca4c4] uppercase">To</p>
                      <p className="text-4xl font-black text-[#0f8c6b]">{booking.route.destination}</p>
                      <p className="text-sm text-[#6f86a7]">Arrival est.</p>
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-[#edf2f9] text-sm">
                  <div className="py-2 flex justify-between items-center">
                    <span className="text-[#8ca4c4]">Operator</span>
                    <span className="font-semibold text-[#14263f] inline-flex items-center gap-2">
                      <OperatorLogoBadge operator={booking.route.operator} size="sm" />
                      {booking.route.operator.companyName}
                    </span>
                  </div>
                  <div className="py-2 flex justify-between"><span className="text-[#8ca4c4]">Bus Type</span><span className="font-semibold text-[#14263f]">{busModel}</span></div>
                  <div className="py-2 flex justify-between items-start gap-4">
                    <span className="text-[#8ca4c4]">Amenities</span>
                    <span className="font-semibold text-[#14263f] text-right">
                      {routeAmenities.length > 0 ? routeAmenities.join(' • ') : 'Not specified'}
                    </span>
                  </div>
                  <div className="py-2 flex justify-between"><span className="text-[#8ca4c4]">Seat Number</span><span className="font-semibold text-[#214c86]">{booking.seatNumber}</span></div>
                  {booking.serviceClassName && (
                    <div className="py-2 flex justify-between">
                      <span className="text-[#8ca4c4]">Service Class</span>
                      <span className="font-semibold text-[#14263f]">
                        {booking.serviceClassName}
                        {booking.serviceClassFare != null
                          ? ` · UGX ${Number(booking.serviceClassFare).toLocaleString()}`
                          : ''}
                      </span>
                    </div>
                  )}
                  <div className="py-2 flex justify-between"><span className="text-[#8ca4c4]">Passenger</span><span className="font-semibold text-[#14263f]">{booking.user.firstName} {booking.user.lastName}</span></div>
                </div>
              </div>
            </StyledCard>

            <StyledCard hover={false} className="!p-0 overflow-hidden">
              <div className="px-5 py-4 border-b border-[#ebf1f8]"><h3 className="text-2xl font-black text-[#14263f]">Payment Summary</h3></div>
              <div className="p-5 divide-y divide-[#edf2f9]">
                <div className="py-2 flex justify-between text-sm">
                  <span className="text-[#8ca4c4]">{booking.bookingOrderId ? 'Booking order subtotal' : 'Ticket Price'}</span>
                  <span className="font-semibold">UGX {Number(paymentQuote?.subtotal ?? bookingTotal).toLocaleString()}</span>
                </div>
                {paymentQuote?.discountAmount ? (
                  <div className="py-2 flex justify-between text-sm">
                    <span className="text-[#8ca4c4]">Discount</span>
                    <span className="font-semibold">− UGX {paymentQuote.discountAmount.toLocaleString()}</span>
                  </div>
                ) : null}
                {paymentQuote?.otherCharges.map((charge) => (
                  <div key={charge.id} className="py-2 flex justify-between text-sm">
                    <span className="text-[#8ca4c4]">{charge.name}</span>
                    <span className="font-semibold">UGX {charge.amount.toLocaleString()}</span>
                  </div>
                ))}
                {paymentQuote && paymentQuote.feeAmount > 0 && (
                  <div className="py-2 flex justify-between text-sm">
                    <span className="text-[#8ca4c4]">{paymentQuote.method} fee</span>
                    <span className="font-semibold">UGX {paymentQuote.feeAmount.toLocaleString()}</span>
                  </div>
                )}
                {quoteLoading && <p className="py-2 text-sm text-[#6f86a7]">Updating payment total…</p>}
                {quoteError && (
                  <div className="py-2 text-sm text-red-700" role="alert">
                    {quoteError}{' '}
                    <button
                      type="button"
                      onClick={() => setQuoteAttempt((attempt) => attempt + 1)}
                      className="font-semibold underline"
                    >
                      Retry
                    </button>
                  </div>
                )}
                <div className="py-2 flex justify-between text-2xl font-black text-[#0f8c6b]">
                  <span>{isPaymentConfirmed ? 'Total Paid' : 'Amount Due'}</span>
                  <span>
                    {isPaymentConfirmed
                      ? `UGX ${Number(activePayment?.amount ?? bookingTotal).toLocaleString()}`
                      : paymentQuote
                        ? `UGX ${paymentQuote.totalAmount.toLocaleString()}`
                        : quoteLoading
                          ? 'Calculating…'
                          : '—'}
                  </span>
                </div>
              </div>
              {canContinueToPayment && (
                <div className="px-5 pb-5">
                  <Link href={paymentUrl} className="btn-primary w-full text-center block">
                    Continue to payment
                  </Link>
                </div>
              )}
            </StyledCard>
          </main>

          <aside className="space-y-4">
            <StyledCard hover={false} className="!p-0 overflow-hidden">
              <div className="bg-[#214c86] text-white px-5 py-4 text-center">
                <div className="flex justify-center mb-2">
                  <TransConnectLogo
                    usage="dark"
                    width={98}
                    height={30}
                    imageClassName="h-5"
                    wordmarkClassName="text-base"
                  />
                </div>
                <p className="text-xs uppercase text-[#bdd1ef]">Digital Ticket</p>
                <p className="text-4xl font-black">#{booking.id.slice(-8).toUpperCase()}</p>
              </div>
              <div className="p-4 text-center">
                {isBookingConfirmed && booking.qrCode ? (
                  <img src={booking.qrCode} alt="ticket qr code" className="w-44 h-44 mx-auto" />
                ) : (
                  <div className="h-40 flex flex-col items-center justify-center gap-2 text-center">
                    <QrCode className="h-16 w-16 text-[#c8d5e8] mx-auto" />
                    <p className="text-sm text-[#6f86a7]">Ticket QR code will be available after payment is confirmed.</p>
                  </div>
                )}
                {isBookingConfirmed && <p className="text-xs text-[#8ca4c4] mt-3">Show this at boarding gate</p>}
              </div>

              <div className="grid grid-cols-3 border-t border-[#edf2f9] text-center py-3">
                <div>
                  <p className="text-[11px] text-[#8ca4c4] uppercase">Seat</p>
                  <p className="text-xl font-black text-[#214c86]">{booking.seatNumber}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[#8ca4c4] uppercase">Departs</p>
                  <p className="text-xl font-black text-[#14263f]">{booking.route.departureTime}</p>
                </div>
                <div>
                  <p className="text-[11px] text-[#8ca4c4] uppercase">Bus</p>
                  <p className="text-lg font-black text-[#0f8c6b] leading-tight">{busModel}</p>
                </div>
              </div>

              <div className="p-3 grid grid-cols-2 gap-2">
                <button className="btn-outline !py-2 inline-flex justify-center items-center gap-2"><Download className="h-4 w-4" /> Download PDF</button>
                <button className="btn-primary !py-2 inline-flex justify-center items-center gap-2"><Share2 className="h-4 w-4" /> Share Ticket</button>
              </div>
            </StyledCard>

            <StyledCard hover={false} className="!p-4">
              <h4 className="font-bold text-[#14263f] mb-3">Manage Booking</h4>
              <div className="space-y-2">
                <button className="w-full rounded-xl bg-[#fff1f2] text-[#ef4444] py-2.5 text-sm font-semibold">Cancel Booking</button>
              </div>
            </StyledCard>

            <StyledCard hover={false} className="!p-4 bg-[#eef5ff]">
              <h4 className="font-bold text-[#214c86] mb-1">Need Help?</h4>
              <p className="text-xs text-[#6f86a7] mb-3">Having issues with this booking? Our support team is available 24/7.</p>
              <a href={`tel:${booking.route.operator.contactNumber || ''}`} className="w-full rounded-xl border border-[#214c86] text-[#214c86] py-2.5 text-sm font-semibold inline-flex justify-center items-center gap-2">
                <Phone className="h-4 w-4" /> Contact Support
              </a>
              <a href={`mailto:${booking.user.email || ''}`} className="w-full rounded-xl border border-[#c9d7ea] text-[#4f6585] py-2.5 text-sm font-semibold inline-flex justify-center items-center gap-2 mt-2">
                <Mail className="h-4 w-4" /> Email Receipt
              </a>
            </StyledCard>
          </aside>
        </div>
      </Container>
      <PortalFooter slim />
    </div>
  );
}
