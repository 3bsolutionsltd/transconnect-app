'use client';
import React, { useEffect, useState } from 'react';
import { Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { CheckCircle, Clock, Download, Printer, Calendar, MapPin, User } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Container, Heading, Lead, Section, StyledButton, StyledCard } from '@/components/styled';
import PortalFooter from '@/components/PortalFooter';
import TransConnectLogo from '@/components/branding/TransConnectLogo';
import { paymentApi } from '@/lib/api';

function BookingSuccessContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const returnTo = searchParams.get('returnTo');
  const [booking, setBooking] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const paymentId = searchParams.get('paymentId');
    const bookingData = searchParams.get('booking');
    let active = true;

    if (paymentId) {
      paymentApi.getStatus(paymentId)
        .then((result) => {
          if (!active || !result.booking) return;
          const quote = result.feeQuote || {};
          setBooking({
            ...result.booking,
            groupedBookings: result.bookings || [],
            paymentStatus: result.status,
            paymentMethod: result.method,
            isCashPayment: result.method === 'CASH',
            paymentId: result.paymentId,
            ticketSubtotal: quote.subtotal,
            otherCharges: quote.otherCharges || [],
            discountAmount: quote.discountAmount || 0,
            feeAmount: quote.feeAmount || 0,
            totalAmount: quote.totalAmount ?? result.amount,
          });
        })
        .catch((error) => {
          console.error('Unable to load payment confirmation:', error);
          if (active) setBooking(null);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => { active = false; };
    }

    if (bookingData) {
      try {
        const parsedBooking = JSON.parse(decodeURIComponent(bookingData));
        setBooking(parsedBooking);
      } catch (error) {
        console.error('Error parsing booking data:', error);
        router.push('/search');
      }
    } else {
      router.push('/search');
    }
    setLoading(false);
    return () => { active = false; };
  }, [searchParams, router]);

  useEffect(() => {
    if (!returnTo || !booking) return;

    const timeout = window.setTimeout(() => router.replace(returnTo), 8000);
    return () => window.clearTimeout(timeout);
  }, [booking, returnTo, router]);

  const handleDownloadQR = async () => {
    if (!booking?.qrCode) return;

    try {
      // Detect iOS Safari
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
      const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
      
      if (isIOS || isSafari) {
        // For iOS/Safari, open in new tab as download may not work
        const newWindow = window.open();
        if (newWindow) {
          newWindow.document.write(`
            <html>
              <head><title>TransConnect Ticket</title></head>
              <body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f3f4f6;">
                <div style="text-align:center;">
                  <img src="${booking.qrCode}" alt="Ticket QR Code" style="max-width:90vw;max-height:80vh;" />
                  <p style="margin-top:20px;color:#666;">Long-press the image to save it to your device</p>
                </div>
              </body>
            </html>
          `);
          newWindow.document.close();
        }
      } else {
        // For other browsers, try direct download
        const link = document.createElement('a');
        link.download = `transconnect-ticket-${booking.id}.png`;
        link.href = booking.qrCode;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
    } catch (error) {
      console.error('Error downloading QR code:', error);
      alert('Unable to download. Please take a screenshot of the QR code instead.');
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const isPaymentConfirmed = booking?.paymentStatus === 'COMPLETED' ||
    booking?.status === 'CONFIRMED' ||
    booking?.status === 'COMPLETED';

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#00D9A3]"></div>
      </div>
    );
  }

  if (!booking) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <h1 className="tc-heading-4 text-gray-900 mb-4">Booking Not Found</h1>
          <Link href="/search" className="btn-primary">
            Search Routes
          </Link>
        </div>
      </div>
    );
  }

  return (
    <Section variant="gray" className="min-h-screen py-8">
      <Container className="max-w-2xl px-4">
        {/* Success Header */}
        <div className="text-center mb-8">
          <div className="flex justify-center mb-4">
            <TransConnectLogo
              usage="light"
              width={120}
              height={34}
              imageClassName="h-7"
              wordmarkClassName="text-2xl"
            />
          </div>
          {isPaymentConfirmed ? (
            <CheckCircle className="h-16 w-16 text-[#00D9A3] mx-auto mb-4" />
          ) : (
            <Clock className="h-16 w-16 text-amber-500 mx-auto mb-4" />
          )}
          <Heading as="h3" className="text-gray-900 mb-2">
            {isPaymentConfirmed ? 'Booking Confirmed!' : 'Booking Received'}
          </Heading>
          <Lead className="text-gray-600 text-base">
            {isPaymentConfirmed
              ? 'Your payment is confirmed and your ticket is ready.'
              : booking.isCashPayment
                ? 'Payment is pending. Your booking will be confirmed after the operator records your cash payment.'
                : 'Payment is pending. Complete payment to confirm your booking and activate your ticket.'}
          </Lead>
        </div>

        {/* Booking Details Card */}
        <StyledCard className="mb-6" hover={false}>
          <div className="mb-4">
            <h2 className="tc-heading-4 text-lg flex items-center text-gray-900">
              <MapPin className="h-5 w-5 mr-2" />
              Trip Details
            </h2>
          </div>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <div className="text-sm text-gray-600">Route</div>
                <div className="font-semibold">{booking.route?.origin} → {booking.route?.destination}</div>
              </div>
              {booking.groupedBookings?.map((leg: any) => (
                <div key={leg.id}>
                  <div className="text-sm text-gray-600">{leg.legType === 'RETURN' ? 'Return route' : 'Outbound route'}</div>
                  <div className="font-semibold">{leg.route?.origin} → {leg.route?.destination} · Seat {leg.seatNumber}</div>
                </div>
              ))}
              <div>
                <div className="text-sm text-gray-600">Travel Date</div>
                <div className="font-semibold">{new Date(booking.travelDate).toLocaleDateString()}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Departure Time</div>
                <div className="font-semibold">{booking.route?.departureTime || 'TBD'}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Seat Number</div>
                <div className="font-semibold">{booking.seatNumber}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">Passenger</div>
                <div className="font-semibold">{user?.firstName} {user?.lastName}</div>
              </div>
              <div>
                <div className="text-sm text-gray-600">{booking.ticketSubtotal !== undefined ? 'Ticket subtotal' : 'Total Amount'}</div>
                <div className="font-semibold text-[#00C28F]">
                  UGX {(booking.ticketSubtotal ?? booking.totalAmount)?.toLocaleString()}
                </div>
              </div>
              {Array.isArray(booking.otherCharges) && booking.otherCharges.map((charge: { id: string; name: string; amount: number }) => (
                <div key={charge.id}>
                  <div className="text-sm text-gray-600">{charge.name}</div>
                  <div className="font-semibold">UGX {Number(charge.amount).toLocaleString()}</div>
                </div>
              ))}
              {Number(booking.discountAmount) > 0 && (
                <div>
                  <div className="text-sm text-gray-600">Discount</div>
                  <div className="font-semibold text-green-700">−UGX {Number(booking.discountAmount).toLocaleString()}</div>
                </div>
              )}
              {Number(booking.feeAmount) > 0 && (
                <div>
                  <div className="text-sm text-gray-600">Payment service fee</div>
                  <div className="font-semibold">UGX {booking.feeAmount.toLocaleString()}</div>
                </div>
              )}
              {booking.ticketSubtotal !== undefined && (
                <div>
                  <div className="text-sm text-gray-600">Total due</div>
                  <div className="font-semibold text-[#00C28F]">UGX {booking.totalAmount?.toLocaleString()}</div>
                </div>
              )}
            </div>
          </div>
        </StyledCard>

        {/* QR Code Card */}
        <StyledCard className="mb-6 text-center" hover={false}>
          <h2 className="tc-heading-4 text-gray-900">
            {isPaymentConfirmed ? 'Your Digital Ticket' : 'Ticket Available After Payment'}
          </h2>
          {booking.groupedBookings?.length > 0 ? (
            <div className="mt-4 space-y-4">
              {booking.groupedBookings.map((leg: any) => (
                <div key={leg.id} className="rounded-lg border border-gray-200 p-4">
                  <p className="font-semibold">
                    {leg.legType === 'RETURN' ? 'Return trip' : 'Outbound trip'} · {leg.route?.origin} → {leg.route?.destination}
                  </p>
                  <p className="text-sm text-gray-600">
                    {new Date(leg.travelDate).toLocaleDateString()} · Seat {leg.seatNumber}
                  </p>
                  {isPaymentConfirmed && leg.qrCode ? (
                    <img src={leg.qrCode} alt={`${leg.legType || 'Trip'} ticket QR code`} className="w-48 h-48 mx-auto mt-3" />
                  ) : (
                    <p className="mt-3 text-sm text-gray-600">Ticket available after payment confirmation.</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
          <div className="text-center mt-4">
            <div className="bg-white p-6 rounded-lg inline-block border-2 border-gray-200">
              {isPaymentConfirmed && booking.qrCode ? (
                <img 
                  src={booking.qrCode} 
                  alt="Booking QR Code" 
                  className="w-48 h-48 mx-auto"
                />
              ) : (
                <div className="w-48 h-48 bg-gray-100 flex items-center justify-center p-4">
                  <span className="text-center text-gray-600">
                    {isPaymentConfirmed ? 'QR code unavailable' : 'Your boarding ticket will be available once payment is confirmed.'}
                  </span>
                </div>
              )}
            </div>
            {isPaymentConfirmed && (
              <p className="text-sm text-gray-600 mt-4 max-w-md mx-auto">
                Show this QR code to the conductor when boarding. Keep this ticket safe and accessible on your phone.
              </p>
            )}
            
            {/* Action Buttons */}
            {isPaymentConfirmed && (
              <div className="flex justify-center space-x-4 mt-6">
                <StyledButton onClick={handleDownloadQR} variant="outline" size="sm" className="!px-5 !py-2.5">
                  <Download className="h-4 w-4 mr-2" />
                  Download QR
                </StyledButton>
                <StyledButton onClick={handlePrint} variant="outline" size="sm" className="!px-5 !py-2.5">
                  <Printer className="h-4 w-4 mr-2" />
                  Print Ticket
                </StyledButton>
              </div>
            )}
          </div>
          )}
        </StyledCard>

        {/* Important Information */}
        <StyledCard className="mb-6" hover={false}>
          <h3 className="font-semibold text-sm text-gray-900">Important Information</h3>
          <div className="text-sm text-gray-600 space-y-2 mt-3">
            <div>• Arrive at the departure point 15 minutes before scheduled time</div>
            <div>• Keep this QR code accessible on your phone or printed copy</div>
            <div>• Contact customer service for any changes or cancellations</div>
            <div>• Booking reference: <span className="font-mono text-gray-900">{booking.id}</span></div>
          </div>
        </StyledCard>

        {/* Action Buttons */}
        <div className="flex justify-center space-x-4">
          <Link href={returnTo || '/search'} className="btn-outline">
            {returnTo ? 'Return to Operator Portal' : 'Book Another Trip'}
          </Link>
          <Link href="/bookings" className="btn-primary">
            View My Bookings
          </Link>
        </div>
      </Container>
      <PortalFooter slim />
    </Section>
  );
}

export default function BookingSuccessPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#00D9A3]" /></div>}>
      <BookingSuccessContent />
    </Suspense>
  );
}