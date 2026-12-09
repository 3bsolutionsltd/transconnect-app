'use client';
import React, { useState, useEffect } from 'react';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CreditCard, Smartphone, CheckCircle, Clock, AlertCircle, Banknote } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useNotificationService } from '@/lib/notificationService';
import { authApi, getBookingStatus, getMyBookings, paymentApi } from '@/lib/api';
import { fetchCustomerCommunicationInfo, type CustomerCommunicationInfo } from '@/lib/customerCommunications';

type DeadlineTrip = {
  travelDate?: string | Date;
  route?: { departureTime?: string } | null;
};

type PaymentBookingSummary = {
  id: string;
  legType?: string;
  totalAmount?: number | string;
  travelDate?: string | Date;
  seatNumber?: string;
  holdExpiresAt?: string | null;
  route?: {
    origin?: string;
    destination?: string;
    departureTime?: string;
  } | null;
};

function formatDeadline(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat('en-UG', {
    timeZone: 'Africa/Kampala',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function formatCashReleaseDeadline(trips: DeadlineTrip[]): string | null {
  const departures = trips
    .map((trip) => {
      const departureTime = trip.route?.departureTime;
      if (!trip.travelDate || !departureTime || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(departureTime)) {
        return null;
      }

      const travelDate = trip.travelDate instanceof Date ? trip.travelDate : new Date(trip.travelDate);
      if (Number.isNaN(travelDate.getTime())) return null;

      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Kampala',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(travelDate);
      const year = parts.find((part) => part.type === 'year')?.value;
      const month = parts.find((part) => part.type === 'month')?.value;
      const day = parts.find((part) => part.type === 'day')?.value;
      if (!year || !month || !day) return null;

      const departure = new Date(`${year}-${month}-${day}T${departureTime}:00+03:00`);
      return Number.isNaN(departure.getTime()) ? null : departure;
    })
    .filter((departure): departure is Date => departure !== null)
    .sort((left, right) => left.getTime() - right.getTime())[0];

  return departures
    ? new Intl.DateTimeFormat('en-UG', {
        timeZone: 'Africa/Kampala',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(departures)
    : null;
}

function PaymentContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = searchParams.get('returnTo');
  const { user, loading } = useAuth();
  const notificationService = useNotificationService();
  
  const [bookingData, setBookingData] = useState<any>(null);
  const [selectedMethod, setSelectedMethod] = useState('CASH');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [processing, setProcessing] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<'pending' | 'processing' | 'registered' | 'success' | 'failed'>('pending');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [holdExpiresAt, setHoldExpiresAt] = useState<string | null>(null);
  const [reservationExpired, setReservationExpired] = useState(false);
  const [feeQuote, setFeeQuote] = useState<any>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState('');
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [communicationInfo, setCommunicationInfo] = useState<CustomerCommunicationInfo | null>(null);
  const [communicationError, setCommunicationError] = useState('');

  useEffect(() => {
    let active = true;
    fetchCustomerCommunicationInfo()
      .then((info) => {
        if (active) setCommunicationInfo(info);
      })
      .catch((error: unknown) => {
        if (active) {
          setCommunicationError(error instanceof Error ? error.message : 'Unable to load payment guidance.');
        }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    // Don't redirect while still loading auth state
    if (loading) return;
    
    // Check if user is authenticated
    if (!user) {
      router.push('/login');
      return;
    }

    const selectedIdsParam = searchParams.get('bookingIds');
    const singleBookingId = searchParams.get('bookingId');
    const booking = searchParams.get('booking');
    if (selectedIdsParam || singleBookingId) {
      const selectedIds = selectedIdsParam
        ? Array.from(new Set(selectedIdsParam.split(',').filter(Boolean)))
        : [singleBookingId as string];
      if (selectedIds.length === 0 || selectedIds.length > 10) {
        setErrorMessage('Select between 1 and 10 bookings for payment.');
        return;
      }

      getMyBookings(authApi.getToken(), selectedIds)
        .then((allBookings: any[]) => {
          const selectedBookings = selectedIds.map((id) => allBookings.find((item) => item.id === id));
          if (selectedBookings.some((item) => !item)) {
            throw new Error('One or more selected bookings could not be found. Return to your bookings and select again.');
          }
          if (selectedBookings.some((item) => item.status !== 'PENDING')) {
            throw new Error('Only pending bookings can be paid. Refresh your bookings and select again.');
          }

          const firstBooking = selectedBookings[0];
          const hasMultiple = selectedIds.length > 1;
          setBookingData({
            ...firstBooking,
            ...(hasMultiple ? {
              bookingIds: selectedIds,
              bookingOrderIds: Array.from(new Set(
                selectedBookings.map((item) => item.bookingOrderId).filter(Boolean)
              )),
              groupedBookings: selectedBookings,
            } : {
              groupedBookings: firstBooking.bookingOrder?.bookings || [firstBooking],
            }),
          });
        })
        .catch((error: any) => {
          console.error('Unable to load selected bookings:', error);
          setErrorMessage(error.message || 'Unable to load the selected bookings. Please return to your bookings and try again.');
        });
    } else if (booking) {
      try {
        const parsed = JSON.parse(decodeURIComponent(booking));

        // Live check: fetch current booking status from the API
        // (URL param status is stale — set at booking creation time)
        getBookingStatus(parsed.id, authApi.getToken())
            .then((live: any) => {
              if (live?.status === 'CONFIRMED' || live?.status === 'COMPLETED') {
                const successParams = new URLSearchParams();
                if (parsed.payment?.id) successParams.set('paymentId', parsed.payment.id);
                else {
                  setBookingData(parsed);
                  return;
                }
                if (returnTo) successParams.set('returnTo', returnTo);
                router.replace(`/booking-success?${successParams.toString()}`);
              } else {
                setBookingData(parsed);
              }
            })
            .catch(() => setBookingData(parsed)); // fallback: show payment page on API error
      } catch (error) {
        router.push('/search');
      }
    } else {
      router.push('/search');
    }
  }, [searchParams, router, user, loading]);

  useEffect(() => {
    if (!bookingData) return;
    let active = true;
    const identifiers = Array.isArray(bookingData.bookingIds) && bookingData.bookingIds.length > 1
      ? { bookingIds: bookingData.bookingIds }
      : bookingData.bookingOrderId
      ? { bookingOrderId: bookingData.bookingOrderId }
        : { bookingId: bookingData.id };
    setQuoteLoading(true);
    setQuoteError('');
    paymentApi.quote({ ...identifiers, method: selectedMethod })
      .then((quote) => {
        if (active) setFeeQuote(quote);
      })
      .catch((error: any) => {
        if (!active) return;
        console.error('Unable to calculate payment fees:', error);
        setFeeQuote(null);
        setQuoteError(error.response?.data?.error || 'Unable to calculate the payment total. Please try again.');
      })
      .finally(() => {
        if (active) setQuoteLoading(false);
      });
    return () => { active = false; };
  }, [bookingData, selectedMethod, quoteAttempt]);

  const paymentMethods = [
    { id: 'PESAPAL', name: 'PesaPal (MTN MoMo / Airtel / Card)', icon: CreditCard, color: 'text-purple-600', description: 'Pay via PesaPal — supports MTN Mobile Money, Airtel Money, Visa & Mastercard' },
    { id: 'CASH', name: 'Cash Payment (Over the Counter)', icon: Banknote, color: 'text-green-600', description: 'Pay at operator office or at boarding' },
  ];

  const checkPaymentStatus = async () => {
    if (!paymentId) return;
    setCheckingStatus(true);
    try {
      const status = await paymentApi.status(paymentId);
      setLastCheckedAt(new Date());
      setHoldExpiresAt(status.holdExpiresAt || null);
      if (status.reservationStatus === 'EXPIRED') {
        setReservationExpired(true);
        setPaymentStatus('failed');
        setErrorMessage('Your seat hold expired and the seat is no longer reserved. If the provider accepted payment, contact support for a payment review before booking again.');
      } else if (status.status === 'COMPLETED') {
        setPaymentStatus('success');
        setErrorMessage('');
        const successParams = new URLSearchParams({ paymentId });
        if (returnTo) successParams.set('returnTo', returnTo);
        router.push(`/booking-success?${successParams.toString()}`);
      } else if (status.status === 'FAILED' || status.status === 'REFUNDED') {
        setPaymentStatus('failed');
        setErrorMessage('Payment was not completed. Your booking is not confirmed; retry payment for the full order from My Bookings.');
      } else {
        setPaymentStatus('registered');
        setErrorMessage('Payment submitted. The provider has not confirmed it yet. Your booking is not confirmed while payment is pending.');
      }
    } catch (error: any) {
      setErrorMessage(error.response?.data?.error || 'Unable to check payment status. Please try again.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handlePayment = async () => {
    if (!user) {
      setErrorMessage('Please sign in to complete payment');
      setPaymentStatus('failed');
      return;
    }
    if (quoteLoading || !feeQuote) {
      setErrorMessage(quoteError || 'Wait for the payment total to finish loading.');
      setPaymentStatus('failed');
      return;
    }

    if (!phoneNumber && selectedMethod !== 'PESAPAL' && selectedMethod !== 'CASH') {
      notificationService.showWarning('Phone Number Required', 'Please enter your phone number to proceed with payment');
      return;
    }

    setProcessing(true);
    setPaymentStatus('processing');

    try {
      // Always initiate through backend so payment method/status is persisted.
      const paymentRequest = {
        ...(Array.isArray(bookingData.bookingIds) && bookingData.bookingIds.length > 1
          ? { bookingIds: bookingData.bookingIds }
          : bookingData.bookingOrderId
            ? { bookingOrderId: bookingData.bookingOrderId }
            : { bookingId: bookingData.id as string }),
        method: selectedMethod,
        ...(phoneNumber ? { phoneNumber } : {}),
        ...(returnTo ? { returnTo } : {})
      };

      const response = await paymentApi.initiate(paymentRequest);
      
      if (response && response.paymentId) {
        setPaymentId(response.paymentId);
        setHoldExpiresAt(response.holdExpiresAt || null);

        // Redirect-based providers (PesaPal, Flutterwave hosted) return a checkoutUrl
        if (response.checkoutUrl) {
          window.location.href = response.checkoutUrl;
          return;
        }
        
        // Cash flow remains pending until operator marks it paid.
        if (selectedMethod === 'CASH' && response.status === 'PENDING') {
          setPaymentStatus('registered');
          notificationService.showSuccess('Cash Payment Registered', 'Please pay at the operator office or boarding point.');

          setTimeout(() => {
            const successParams = new URLSearchParams({ paymentId: response.paymentId });
            if (returnTo) successParams.set('returnTo', returnTo);
            router.push(`/booking-success?${successParams.toString()}`);
          }, 1200);
        } else if (response.status === 'COMPLETED') {
          setPaymentStatus('success');
          
          // Show payment success notification
          const paymentMethodName = paymentMethods.find(m => m.id === selectedMethod)?.name || selectedMethod;
          notificationService.onPaymentSuccess(feeQuote.totalAmount, paymentMethodName);
          notificationService.onQrTicketReady(bookingData.id);
          
          // Wait a moment to show success, then redirect
          setTimeout(() => {
            const successParams = new URLSearchParams({ paymentId: response.paymentId });
            if (returnTo) successParams.set('returnTo', returnTo);
            router.push(`/booking-success?${successParams.toString()}`);
          }, 2000);
        } else {
          setPaymentStatus('registered');
          setErrorMessage('Payment submitted. The provider has not confirmed it yet. Your booking is not confirmed while payment is pending.');
        }
      } else {
        const errorMsg = 'Payment failed. Please try again.';
        setErrorMessage(errorMsg);
        setPaymentStatus('failed');
        notificationService.onPaymentFailed(errorMsg);
      }
    } catch (error: any) {
      console.error('Payment error:', error);
      
      // Handle specific error types
      let errorMsg = '';
      if (error.response?.status === 401) {
        errorMsg = 'Please sign in to complete payment';
        setErrorMessage(errorMsg);
        setTimeout(() => router.push('/login'), 2000);
      } else if (error.response?.status === 403) {
        errorMsg = 'Authentication failed. Please sign in again.';
        setErrorMessage(errorMsg);
        setTimeout(() => router.push('/login'), 2000);
      } else {
        errorMsg = error.response?.data?.error || error.message || 'Payment failed. Please try again.';
        setErrorMessage(errorMsg);
      }
      
      // Show payment failed notification
      notificationService.onPaymentFailed(errorMsg);
      setPaymentStatus('failed');
    } finally {
      setProcessing(false);
    }
  };

  const getStatusIcon = () => {
    switch (paymentStatus) {
      case 'processing':
        return <Clock className="h-8 w-8 text-blue-500 animate-pulse" />;
      case 'registered':
        return <Clock className="h-8 w-8 text-amber-500" />;
      case 'success':
        return <CheckCircle className="h-8 w-8 text-green-500" />;
      case 'failed':
        return <AlertCircle className="h-8 w-8 text-red-500" />;
      default:
        return null;
    }
  };

  const getStatusMessage = () => {
    switch (paymentStatus) {
      case 'processing':
        return communicationInfo?.paymentProcessingMessage || 'Processing your payment...';
      case 'registered':
        return selectedMethod === 'CASH'
          ? communicationInfo?.cashPaymentMessage || 'Awaiting cash payment. Your booking is not confirmed until the operator records your payment.'
          : errorMessage || communicationInfo?.paymentProcessingMessage || 'Payment submitted. We are checking with the provider. Your booking is not confirmed until payment succeeds.';
      case 'success':
        return communicationInfo?.paymentConfirmedMessage || 'Payment successful! Redirecting...';
      case 'failed':
        return [
          reservationExpired
            ? communicationInfo?.paymentExpiredMessage || 'The payment deadline has passed and the seat may have been released.'
            : communicationInfo?.paymentFailedMessage || 'Payment was not confirmed. Please retry the complete booking order.',
          errorMessage,
        ].filter(Boolean).join(' ');
      default:
        return '';
    }
  };

  const summaryBookings: PaymentBookingSummary[] = bookingData?.groupedBookings?.length
    ? bookingData.groupedBookings
    : bookingData
      ? [bookingData]
      : [];
  const fallbackSubtotal = Number(
    bookingData?.bookingOrder?.totalAmount ??
      summaryBookings.reduce((total, item) => total + Number(item.totalAmount || 0), 0)
  );
  const cashReleaseDeadline = formatCashReleaseDeadline(summaryBookings.map((booking) => ({
    travelDate: booking.travelDate,
    route: booking.route || bookingData?.route,
  })));
  const holdDeadlineCandidates = [
    bookingData?.bookingOrder?.holdExpiresAt,
    ...summaryBookings.map((booking) => booking.holdExpiresAt),
  ].filter((value): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value)));
  const activeHoldDeadline = holdDeadlineCandidates.sort(
    (left, right) => Date.parse(left) - Date.parse(right)
  )[0] || null;

  if (loading || (!bookingData && !errorMessage)) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  if (!bookingData && errorMessage) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <Card className="max-w-lg w-full">
          <CardContent className="py-8 text-center">
            <AlertCircle className="h-10 w-10 text-red-500 mx-auto" />
            <p role="alert" className="mt-4 text-gray-800">{errorMessage}</p>
            <Button className="mt-6" onClick={() => router.push('/bookings')}>Return to bookings</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-2xl mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-900 mb-2">Complete Payment</h1>
          <p className="text-gray-600">Secure your bus ticket with payment</p>
        </div>

        {/* Booking Summary */}
        <Card className="mb-6">
          <CardHeader>
            <CardTitle>Booking Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {summaryBookings.map((booking, index) => (
                <div key={booking.id} className="flex justify-between text-sm">
                  <span className="text-gray-600">
                    {booking.legType === 'RETURN'
                      ? 'Return trip:'
                      : summaryBookings.length > 1
                        ? `Ticket ${index + 1}:`
                        : 'Trip:'}
                  </span>
                  <span className="text-right font-medium">
                    {booking.route?.origin || bookingData.route?.origin} → {booking.route?.destination || bookingData.route?.destination}
                    {' · '}{booking.travelDate ? new Date(booking.travelDate).toLocaleDateString() : 'Date unavailable'}
                    {' · Seat '}{booking.seatNumber}
                  </span>
                </div>
              ))}
              <div className="flex justify-between">
                <span className="text-gray-600">Passenger:</span>
                <span className="font-medium">{user?.firstName} {user?.lastName}</span>
              </div>
              <div className="border-t pt-3 flex justify-between">
                <span className="text-gray-600">Ticket subtotal:</span>
                <span>UGX {Number(feeQuote?.subtotal ?? fallbackSubtotal).toLocaleString()}</span>
              </div>
              {feeQuote?.otherCharges?.map((charge: { id: string; name: string; amount: number }) => (
                <div key={charge.id} className="flex justify-between">
                  <span className="text-gray-600">{charge.name}:</span>
                  <span>UGX {charge.amount.toLocaleString()}</span>
                </div>
              ))}
              {Number(feeQuote?.discountAmount) > 0 && (
                <div className="flex justify-between text-green-700">
                  <span>Discount:</span>
                  <span>−UGX {Number(feeQuote.discountAmount).toLocaleString()}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-gray-600">Payment service fee:</span>
                <span>{quoteLoading ? 'Calculating…' : `UGX ${(feeQuote?.feeAmount ?? 0).toLocaleString()}`}</span>
              </div>
              <div className="flex justify-between text-lg font-semibold">
                <span>Total due:</span>
                <span className="text-green-600">
                  {quoteLoading ? 'Calculating…' : `UGX ${Number(feeQuote?.totalAmount ?? fallbackSubtotal).toLocaleString()}`}
                </span>
              </div>
              <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                {paymentStatus === 'failed'
                  ? reservationExpired
                    ? communicationInfo?.paymentExpiredMessage || 'The payment deadline has passed and the seat may have been released. Make a new booking to travel.'
                    : communicationInfo?.paymentFailedMessage || 'Payment was not confirmed. Your seat is not guaranteed. Retry payment for the complete booking order.'
                  : paymentStatus === 'success'
                    ? communicationInfo?.paymentConfirmedMessage || 'Payment confirmed. Your booking is confirmed.'
                    : paymentStatus === 'registered'
                      ? selectedMethod === 'CASH'
                        ? communicationInfo?.cashPaymentMessage || 'Cash or payment at the park does not mean the ticket is paid. Confirm payment before travelling.'
                        : communicationInfo?.paymentProcessingMessage || 'Payment submitted. TransConnect is checking with the payment provider.'
                      : selectedMethod === 'CASH'
                        ? communicationInfo?.cashPaymentMessage || 'Cash or payment at the park does not mean the ticket is paid. Confirm payment before travelling.'
                        : communicationInfo?.paymentPendingMessage || 'Your seats are temporarily held. Payment must be completed before the displayed deadline; otherwise the booking may expire and the seat may be released.'}
              </p>
              {communicationError && (
                <p role="alert" className="text-sm text-amber-800">
                  Payment guidance could not be loaded: {communicationError}
                </p>
              )}
              {quoteError && (
                <div className="flex items-center justify-between gap-3">
                  <p role="alert" className="text-sm text-red-700">{quoteError}</p>
                  <Button variant="outline" size="sm" onClick={() => setQuoteAttempt((attempt) => attempt + 1)}>
                    Retry
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Payment Status */}
        {paymentStatus !== 'pending' && (
          <Card className="mb-6">
            <CardContent className="text-center py-8">
              {getStatusIcon()}
              <p className="mt-4 text-lg font-medium">{getStatusMessage()}</p>
              {paymentStatus === 'registered' && holdExpiresAt && (
                <p className="mt-2 text-sm text-gray-700">
                  Seat hold deadline: {new Date(holdExpiresAt).toLocaleString()}
                </p>
              )}
              {paymentStatus === 'registered' && selectedMethod !== 'CASH' && (
                <div className="mt-4 space-y-2">
                  <Button onClick={checkPaymentStatus} disabled={checkingStatus || !paymentId} className="w-full">
                    {checkingStatus ? 'Checking…' : 'Check payment status'}
                  </Button>
                  {lastCheckedAt && (
                    <p className="text-sm text-gray-500">
                      Last checked {lastCheckedAt.toLocaleTimeString()}
                    </p>
                  )}
                  <Button variant="outline" onClick={() => router.push('/bookings')} className="w-full">
                    Back to bookings
                  </Button>
                </div>
              )}
              {paymentStatus === 'failed' && (
                <Button 
                  onClick={() => router.push('/bookings')}
                  className="mt-4"
                  variant="outline"
                >
                  {reservationExpired ? 'Return to My Bookings' : 'Retry full order in My Bookings'}
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {/* Payment Methods */}
        {paymentStatus === 'pending' && (
          <>
            <Card className="mb-6">
              <CardHeader>
                <CardTitle>Select Payment Method</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {paymentMethods.map((method) => {
                    const Icon = method.icon;
                    return (
                      <div
                        key={method.id}
                        className={`border rounded-lg p-4 cursor-pointer transition-colors ${
                          selectedMethod === method.id
                            ? 'border-blue-500 bg-blue-50'
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                        onClick={() => setSelectedMethod(method.id)}
                      >
                        <div className="flex items-center">
                          <Icon className={`h-5 w-5 mr-3 ${method.color}`} />
                          <span className="font-medium">{method.name}</span>
                          {selectedMethod === method.id && (
                            <CheckCircle className="h-5 w-5 ml-auto text-blue-500" />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {/* Payment Details */}
            <Card className="mb-6">
              <CardHeader>
                <CardTitle>Payment Details</CardTitle>
              </CardHeader>
              <CardContent>
                {selectedMethod === 'CASH' ? (
                  <div className="space-y-3">
                    <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                      <h4 className="font-semibold text-green-900 mb-3 flex items-center">
                        <Banknote className="h-5 w-5 mr-2" />
                        Cash Payment Instructions
                      </h4>
                      <ul className="text-sm text-green-800 space-y-2">
                        <li className="flex items-start">
                          <span className="mr-2">✓</span>
                          <span>Reserve your seat now, then visit the bus operator office or pay at the boarding point before departure.</span>
                        </li>
                        <li className="flex items-start">
                          <span className="mr-2">✓</span>
                          <span>Show your booking reference to the cashier</span>
                        </li>
                        <li className="flex items-start">
                          <span className="mr-2">✓</span>
                          <span>Complete payment and receive your ticket</span>
                        </li>
                        <li className="flex items-start">
                          <span className="mr-2">✓</span>
                          <span>You can also pay at the boarding point</span>
                        </li>
                      </ul>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                      <p className="text-sm text-blue-800">
                        <strong>Important:</strong> This is a reservation, not a paid ticket. The seat hold expires at {cashReleaseDeadline || 'the scheduled departure'} unless the operator records your payment.
                      </p>
                    </div>
                  </div>
                ) : selectedMethod === 'PESAPAL' ? (
                  <div className="space-y-4">
                    <div className="bg-purple-50 border border-purple-200 rounded-lg p-4">
                      <h4 className="font-semibold text-purple-900 mb-2 flex items-center">
                        <CreditCard className="h-5 w-5 mr-2" />
                        PesaPal Secure Checkout
                      </h4>
                      <p className="text-sm text-purple-800">
                        Your seats are held while you complete PesaPal checkout. Complete payment, then return to TransConnect to check the status. Your ticket is confirmed only after payment is verified.
                        {activeHoldDeadline ? ` Seat hold deadline: ${formatDeadline(activeHoldDeadline)}.` : ''}
                      </p>
                    </div>
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                      <p className="text-sm text-blue-800">
                        <strong>Note:</strong> After completing payment on PesaPal, you will be returned here automatically.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="256701234567"
                      className="form-input"
                    />
                    <p className="text-sm text-gray-500 mt-1">
                      You will receive a payment prompt on this number
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Payment Button */}
            <Button
              onClick={handlePayment}
              disabled={processing || quoteLoading || !feeQuote}
              className="w-full btn-primary text-lg py-3"
            >
              {processing ? (
                <span className="flex items-center justify-center">
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"></div>
                  {selectedMethod === 'CASH' ? 'Reserving your seat...' : 'Connecting to PesaPal...'}
                </span>
              ) : (
                `${selectedMethod === 'CASH'
                  ? summaryBookings.length > 1 ? `Reserve all ${summaryBookings.length} seats` : 'Reserve Seat'
                  : summaryBookings.length > 1 ? `Pay for all ${summaryBookings.length} seats` : 'Pay'} · UGX ${Number(feeQuote?.totalAmount ?? fallbackSubtotal).toLocaleString()}`
              )}
            </Button>
          </>
        )}

        <Button
          type="button"
          variant="outline"
          className="mt-3 w-full"
          onClick={() => router.push('/bookings')}
        >
          Back to bookings
        </Button>

        {/* Security Notice */}
        <div className="mt-6 text-center text-sm text-gray-500">
          <p>🔒 Your payment information is secure and encrypted</p>
        </div>
      </div>
    </div>
  );
}

export default function PaymentPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" /></div>}>
      <PaymentContent />
    </Suspense>
  );
}