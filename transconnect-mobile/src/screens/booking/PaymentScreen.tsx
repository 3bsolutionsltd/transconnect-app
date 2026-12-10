import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  Modal,
  Linking,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { bookingsApi, customerCommunicationsApi, paymentsApi } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { offlineStorage } from '../../services/offlineStorage';
import { notificationService } from '../../services/notificationService';
import { format } from 'date-fns';
import CustomerSupportButton from '../../components/CustomerSupportButton';
import type { CustomerCommunicationInfo } from '../../services/customerCommunications';

type PaymentMethod = 'pesapal' | 'cash';
type DeadlineTrip = {
  travelDate?: string | Date;
  route?: { departureTime?: string } | null;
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

export default function PaymentScreen({ route, navigation }: any) {
  const { route: routeData, passengers, searchParams, selectedSeats, seatClassIds, totalAmount, isRetry, booking: existingBooking, bookingOrder: existingOrder, tripContext } = route.params;
  const { user } = useAuth();
  const existingOrderPassengers = existingOrder?.bookings?.filter((booking: any) => booking.legType === 'OUTBOUND') || [];
  const passengerCount = existingOrderPassengers.length || (typeof passengers === 'number' ? passengers : 1);
  const outboundOrderBookings = existingOrder?.bookings?.filter((booking: any) => booking.legType === 'OUTBOUND') || [];
  const returnOrderBookings = existingOrder?.bookings?.filter((booking: any) => booking.legType === 'RETURN') || [];
  const summarizeExistingLeg = (legBookings: any[]) => {
    const firstBooking = legBookings[0];
    if (!firstBooking) return undefined;
    return {
      searchParams: {
        from: firstBooking.boardingStop || firstBooking.route?.origin,
        to: firstBooking.alightingStop || firstBooking.route?.destination,
        date: firstBooking.travelDate,
      },
      route: firstBooking.route,
      selectedSeats: legBookings.map((booking: any) => booking.seatNumber),
    };
  };
  const outboundLegSummary = tripContext?.outboundLeg || summarizeExistingLeg(outboundOrderBookings);
  const returnLegSummary = tripContext?.returnLeg || summarizeExistingLeg(returnOrderBookings);
  const isReturnOrder = tripContext?.journeyType === 'return' || Boolean(existingOrder);
  const displayTotalAmount = Number(existingOrder?.totalAmount || 0)
    || Number(totalAmount || 0) + Number(tripContext?.outboundLeg?.totalAmount || 0);
  const selectedSeatCount = existingOrder?.bookings?.length
    || (tripContext?.outboundLeg?.selectedSeats?.length || 0)
      + (tripContext?.returnLeg?.selectedSeats?.length || selectedSeats.length);
  
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>('cash');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<'quoting' | 'pending' | 'registered' | 'success' | 'failed'>('pending');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const [feeQuote, setFeeQuote] = useState<any>(null);
  const [feeQuoteMethod, setFeeQuoteMethod] = useState<PaymentMethod | null>(null);
  const currentFeeQuote = feeQuoteMethod === selectedMethod ? feeQuote : null;
  const [activeBooking, setActiveBooking] = useState<any>(existingBooking || null);
  const [activeBookings, setActiveBookings] = useState<any[]>(existingOrder?.bookings || (existingBooking ? [existingBooking] : []));
  const [activeOrder, setActiveOrder] = useState<any>(existingOrder || null);
  const [paymentHoldExpiresAt, setPaymentHoldExpiresAt] = useState<string | null>(
    existingOrder?.holdExpiresAt || existingBooking?.holdExpiresAt || null
  );
  const [showWebView, setShowWebView] = useState(false);
  const [pesapalUrl, setPesapalUrl] = useState('');
  const [communicationInfo, setCommunicationInfo] = useState<CustomerCommunicationInfo | null>(null);
  const [communicationError, setCommunicationError] = useState('');
  const holdDeadlineCandidates = [
    paymentHoldExpiresAt,
    activeOrder?.holdExpiresAt,
    ...activeBookings.map((booking) => booking.holdExpiresAt),
  ].filter((value): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value)));
  const activeHoldDeadline = holdDeadlineCandidates.sort(
    (left, right) => Date.parse(left) - Date.parse(right)
  )[0] || null;
  const cashDeadlineTrips: DeadlineTrip[] = existingOrder?.bookings?.length
    ? existingOrder.bookings
    : existingBooking
      ? [existingBooking]
      : tripContext?.journeyType === 'return'
        ? [tripContext.outboundLeg, tripContext.returnLeg].map((leg: any) => ({
            travelDate: leg.searchParams.date,
            route: leg.route,
          }))
        : [{ travelDate: searchParams.date, route: routeData }];
  const cashReleaseDeadline = formatCashReleaseDeadline(cashDeadlineTrips);
  const [passengerDetails, setPassengerDetails] = useState(() => Array.from(
    { length: passengerCount },
    (_, index) => ({
      firstName: existingOrderPassengers[index]?.passengerFirstName
        || (index === 0 ? existingBooking?.passengerFirstName || user?.firstName || '' : ''),
      lastName: existingOrderPassengers[index]?.passengerLastName
        || (index === 0 ? existingBooking?.passengerLastName || user?.lastName || '' : ''),
    })
  ));

  useEffect(() => {
    if (!user) return;
    setPassengerDetails((current) => current.map((passenger, index) => (
      index === 0 && !passenger.firstName && !passenger.lastName
        ? { firstName: user.firstName || '', lastName: user.lastName || '' }
        : passenger
    )));
  }, [user]);

  useEffect(() => {
    let active = true;
    customerCommunicationsApi.getPublic()
      .then((response) => {
        if (active) setCommunicationInfo(response.data);
      })
      .catch((error: unknown) => {
        console.error('Unable to load payment guidance:', error);
        if (active) setCommunicationError('Payment guidance is unavailable. Check your booking status in My Bookings before travelling.');
      });
    return () => { active = false; };
  }, []);

  const updatePassengerName = (index: number, field: 'firstName' | 'lastName', value: string) => {
    setPassengerDetails((current) => current.map((passenger, passengerIndex) => (
      passengerIndex === index ? { ...passenger, [field]: value } : passenger
    )));
  };

  const paymentMethods = [
    {
      id: 'pesapal' as PaymentMethod,
      name: 'PesaPal',
      icon: 'card-outline',
      color: '#7C3AED',
      textColor: '#FFFFFF',
      description: 'Pay with Card, Bank, or Mobile Money via PesaPal',
    },
    {
      id: 'cash' as PaymentMethod,
      name: 'Cash Payment',
      icon: 'cash-outline',
      color: '#10B981',
      textColor: '#FFFFFF',
      description: 'Pay at operator office or at boarding (Default)',
    },
  ] as const;

  const handlePayment = async () => {
    if (!user) {
      navigation.navigate('PhoneLogin', { checkout: true });
      return;
    }

    if (!selectedMethod) {
      Alert.alert('Error', 'Please select a payment method');
      return;
    }

    const passengerData = passengerDetails.map((passenger) => ({
      firstName: passenger.firstName.trim(),
      lastName: passenger.lastName.trim(),
    }));
    if (passengerData.some((passenger) => !passenger.firstName || !passenger.lastName)) {
      Alert.alert('Passenger details required', 'Enter a first and last name for every passenger.');
      return;
    }

    // PesaPal doesn't require phone number upfront (handled in their checkout)
    // Cash payment doesn't need phone validation

    if (!activeBooking) {
      try {
        const existingBookings = await offlineStorage.getBookings();
        const travelDateString = typeof searchParams.date === 'string'
          ? searchParams.date
          : new Date(searchParams.date).toISOString().split('T')[0];

        const duplicateBooking = existingBookings.find(booking =>
          booking.routeId === routeData.id &&
          booking.travelDate.split('T')[0] === travelDateString &&
          booking.status !== 'CANCELLED'
        );

        if (duplicateBooking) {
          Alert.alert(
            'Duplicate Booking',
            `You already have a booking for this route on ${format(new Date(travelDateString), 'MMM dd, yyyy')}. Please check your bookings.`,
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'View Booking',
                onPress: () => navigation.navigate('Bookings')
              }
            ]
          );
          return;
        }
      } catch (err) {
        console.log('Error checking for duplicates:', err);
      }
    }

    setLoading(true);
    setShowPaymentModal(true);
    setPaymentStatus(!feeQuote || feeQuoteMethod !== selectedMethod ? 'quoting' : 'pending');

    try {
      // Map payment method to backend format
      const methodMap: Record<PaymentMethod, string> = {
        pesapal: 'PESAPAL',
        cash: 'CASH',
      };

      // Format travel date to ISO string
      const travelDate = typeof searchParams.date === 'string' 
        ? searchParams.date 
        : new Date(searchParams.date).toISOString();

      // Generate passenger data - if passengers is a number, create array of passenger objects
      let createdBooking;
      let createdBookings: any[] = [];
      let createdOrder: any = null;
      let cashPaymentReference: string | null = null;

      // If this is a retry payment, use existing booking instead of creating new one
      if (activeBooking || (isRetry && (existingOrder || existingBooking))) {
        createdOrder = activeOrder || existingOrder;
        createdBookings = activeBookings.length ? activeBookings : existingOrder?.bookings || [activeBooking || existingBooking];
        createdBooking = createdBookings.find((booking: any) => booking.legType === 'OUTBOUND') || activeBooking || existingBooking;
        console.log('🔄 Retrying payment for existing booking:', createdBooking.id);
      } else if (tripContext?.journeyType === 'return') {
        const toOrderLeg = (leg: any) => ({
          routeId: leg.route.id,
          seatNumbers: leg.selectedSeats,
          seatClassIds: leg.seatClassIds,
          travelDate: leg.searchParams.date,
          passengers: passengerData,
          boardingStop: leg.searchParams.from,
          alightingStop: leg.searchParams.to,
        });
        const response = await bookingsApi.createRoundTripBooking({
          outbound: toOrderLeg(tripContext.outboundLeg),
          return: toOrderLeg(tripContext.returnLeg),
        });
        createdOrder = response.data.order;
        createdBookings = response.data.bookings || [];
        createdBooking = createdBookings[0];
        if (!createdBooking || !createdOrder) {
          throw new Error('The return booking response was incomplete.');
        }
        await Promise.all(createdBookings.map((booking) => offlineStorage.saveBooking(booking)));
      } else {
        // Create new booking
        const bookingData = {
          routeId: routeData.id,
          seatNumbers: selectedSeats,
          seatClassIds,
          travelDate,
          passengers: passengerData,
          boardingStop: searchParams.from,
          alightingStop: searchParams.to,
        };

        const response = await bookingsApi.createBooking(bookingData);
        createdBookings = response.data.bookings || [response.data];
        createdBooking = createdBookings[0];
        
        // Save booking to offline storage immediately
        await Promise.all(createdBookings.map((booking) => offlineStorage.saveBooking(booking)));
      }
      setActiveBooking(createdBooking);
      setActiveBookings(createdBookings);
      setActiveOrder(createdOrder);
      const paymentIdentifiers = createdOrder
        ? { bookingOrderId: createdOrder.id }
        : createdBookings.length > 1
          ? { bookingIds: createdBookings.map((booking) => booking.id) }
          : { bookingId: createdBooking.id };
      const applyPaymentOrderResponse = (data: any) => {
        if (!data.bookingOrderId) return;
        createdOrder = createdOrder || {
          id: data.bookingOrderId,
          type: 'MULTI_SEAT',
          totalAmount: feeQuote.subtotal,
        };
        if (Array.isArray(data.bookings) && data.bookings.length > 0) {
          createdBookings = data.bookings;
          createdBooking = createdBookings.find((booking: any) => booking.id === createdBooking.id) || createdBookings[0];
        }
        setActiveOrder(createdOrder);
        setActiveBookings(createdBookings);
        setActiveBooking(createdBooking);
      };
      if (!feeQuote || feeQuoteMethod !== selectedMethod) {
        const quoteResponse = await paymentsApi.quote({
          ...paymentIdentifiers,
          method: methodMap[selectedMethod],
        });
        setFeeQuote(quoteResponse.data);
        setFeeQuoteMethod(selectedMethod);
        setShowPaymentModal(false);
        setLoading(false);
        return;
      }
      const confirmationLegs = createdOrder
        ? ['OUTBOUND', 'RETURN'].map((legType) => {
            const draft = legType === 'OUTBOUND' ? tripContext?.outboundLeg : tripContext?.returnLeg;
            const legBooking = createdBookings.find((booking: any) => booking.legType === legType);
            const legRoute = draft?.route || legBooking?.route;
            return {
              route: legRoute,
              searchParams: draft?.searchParams || {
                from: legBooking?.boardingStop || legRoute?.origin,
                to: legBooking?.alightingStop || legRoute?.destination,
                date: legBooking?.travelDate,
              },
            };
          }).filter((leg: any) => leg.searchParams?.from && leg.searchParams?.to)
        : [{ searchParams, route: routeData }];
      
      // One-way cash keeps its existing client-only flow; grouped orders register one cash payment.
      if (selectedMethod === 'cash') {
        const cashPaymentResponse = await bookingsApi.initiatePayment({
          ...paymentIdentifiers,
          method: 'CASH',
        });
        applyPaymentOrderResponse(cashPaymentResponse.data);
        const holdExpiresAt = cashPaymentResponse.data.holdExpiresAt || null;
        setPaymentHoldExpiresAt(holdExpiresAt);
        cashPaymentReference = cashPaymentResponse.data.paymentReference || null;
        setPaymentStatus('registered');
        setLoading(false);

        await Promise.all(confirmationLegs.map((leg: any, index: number) => notificationService.sendBookingReceived(
          leg.searchParams.from,
          leg.searchParams.to,
          format(new Date(leg.searchParams.date), 'MMM dd, yyyy'),
          (createdOrder
            ? createdBookings.find((booking) => booking.legType === (index === 0 ? 'OUTBOUND' : 'RETURN'))?.id
            : createdBooking.id
          )?.slice(0, 8) || createdBooking.id.slice(0, 8)
        )));

        setTimeout(() => {
          setShowPaymentModal(false);
          navigation.navigate('BookingConfirmation', {
            booking: createdBooking,
            bookings: createdBookings,
            bookingOrder: createdOrder,
            route: routeData,
            searchParams,
            paymentId: cashPaymentResponse.data.paymentId,
            holdExpiresAt: cashPaymentResponse.data.holdExpiresAt,
            paymentRef: cashPaymentReference || 'CASH-' + createdBooking.id,
            isCashPayment: true,
            feeQuote: cashPaymentResponse.data.feeQuote || feeQuote,
            paymentAmount: cashPaymentResponse.data.amount || feeQuote.totalAmount,
          });
        }, 1500);
        return;
      }
      
      // For PesaPal payment, initiate payment
      const paymentData = {
        ...paymentIdentifiers,
        method: methodMap[selectedMethod],
        phoneNumber: phoneNumber ? phoneNumber.replace(/\s/g, '') : undefined,
      };

      // Call payment API
      const paymentResponse = await bookingsApi.initiatePayment(paymentData);
      applyPaymentOrderResponse(paymentResponse.data);
      setPaymentId(paymentResponse.data.paymentId || null);
      setPaymentHoldExpiresAt(paymentResponse.data.holdExpiresAt || null);
      
      // Check if we have a checkout URL (PesaPal redirect flow)
      if (paymentResponse.data.checkoutUrl) {
        console.log('📱 Opening PesaPal checkout:', paymentResponse.data.checkoutUrl);
        setLoading(false);
        setShowPaymentModal(false);
        
        // Open PesaPal checkout in WebView
        setPesapalUrl(paymentResponse.data.checkoutUrl);
        setShowWebView(true);
        return;
      }
      
      // Check if payment completed immediately (demo mode or instant payment)
      if (paymentResponse.data.status === 'COMPLETED') {
        setPaymentStatus('success');
        setLoading(false);

        // Send payment success notification
        await notificationService.sendPaymentSuccess(
          Number(paymentResponse.data.amount || feeQuote.totalAmount),
          paymentResponse.data.payment?.reference || paymentResponse.data.paymentReference
        );

        // Send booking confirmation notification
        await Promise.all(confirmationLegs.flatMap((leg: any) => [
          notificationService.sendBookingConfirmation(
            leg.searchParams.from,
            leg.searchParams.to,
            format(new Date(leg.searchParams.date), 'MMM dd, yyyy'),
            createdBooking.id.slice(0, 8)
          ),
          notificationService.scheduleTripReminder(
            leg.searchParams.date,
            leg.searchParams.from,
            leg.searchParams.to,
            leg.route.departureTime
          ),
        ]));

        setTimeout(() => {
          setShowPaymentModal(false);
          navigation.navigate('BookingConfirmation', {
            booking: createdBooking,
            bookings: createdBookings,
            bookingOrder: createdOrder,
            route: routeData,
            searchParams,
            paymentRef: paymentResponse.data.payment?.reference || paymentResponse.data.paymentReference,
            feeQuote: paymentResponse.data.feeQuote || feeQuote,
            paymentAmount: paymentResponse.data.amount || feeQuote.totalAmount,
          });
        }, 1500);
      } else {
        // Payment is pending - this shouldn't normally happen without checkoutUrl
        console.warn('⚠️ Payment initiated but no checkout URL provided');
        setPaymentStatus('registered');
        setLoading(false);

        setTimeout(() => {
          setShowPaymentModal(false);
          navigation.navigate('BookingConfirmation', {
            booking: createdBooking,
            bookings: createdBookings,
            bookingOrder: createdOrder,
            route: routeData,
            searchParams,
            paymentId: paymentResponse.data.paymentId,
            holdExpiresAt: paymentResponse.data.holdExpiresAt || null,
            paymentRef: paymentResponse.data.paymentReference,
            isPaymentPending: true,
            feeQuote: paymentResponse.data.feeQuote || feeQuote,
            paymentAmount: paymentResponse.data.amount || feeQuote.totalAmount,
          });
        }, 1500);
      }

    } catch (error: any) {
      setPaymentStatus('failed');
      setLoading(false);
      
      // Check for specific error types
      let errorMessage = 'Unable to process payment. Please try again.';
      
      if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      } else if (error.response?.data?.error) {
        errorMessage = error.response.data.error;
      }
      
      // Handle seat already booked error
      if (errorMessage.toLowerCase().includes('seat') && 
          (errorMessage.toLowerCase().includes('booked') || 
           errorMessage.toLowerCase().includes('taken') ||
           errorMessage.toLowerCase().includes('unavailable'))) {
        setTimeout(() => {
          setShowPaymentModal(false);
          Alert.alert(
            'Seats Unavailable',
            'One or more selected seats have been booked by another user. Please select different seats.',
            [
              {
                text: 'Select Again',
                onPress: () => navigation.goBack()
              }
            ]
          );
        }, 1500);
        return;
      }
      
      // Handle duplicate booking error
      if (errorMessage.toLowerCase().includes('duplicate') || 
          errorMessage.toLowerCase().includes('already booked')) {
        setTimeout(() => {
          setShowPaymentModal(false);
          Alert.alert(
            'Duplicate Booking',
            errorMessage,
            [
              { text: 'Cancel', style: 'cancel' },
              { 
                text: 'View Bookings', 
                onPress: () => navigation.navigate('Bookings')
              }
            ]
          );
        }, 1500);
        return;
      }
      
      setTimeout(() => {
        setShowPaymentModal(false);
        Alert.alert(
          'Payment Failed',
          errorMessage,
          [
            { text: 'OK' }
          ]
        );
      }, 1500);
    }
  };

  const renderPaymentMethod = (method: typeof paymentMethods[number]) => {
    const isSelected = selectedMethod === method.id;
    
    return (
      <TouchableOpacity
        key={method.id}
        style={[
          styles.paymentMethod,
          isSelected && styles.paymentMethodSelected,
        ]}
        onPress={() => {
          setSelectedMethod(method.id);
          setFeeQuote(null);
          setFeeQuoteMethod(null);
        }}
      >
        <View style={styles.paymentMethodContent}>
          <View
            style={[
              styles.paymentIcon,
              { backgroundColor: method.color },
            ]}
          >
            <Ionicons name={method.icon as any} size={24} color={method.textColor} />
          </View>
          <Text style={styles.paymentMethodName}>{method.name}</Text>
        </View>
        <View
          style={[
            styles.radio,
            isSelected && styles.radioSelected,
          ]}
        >
          {isSelected && <View style={styles.radioDot} />}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color="#1F2937" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{isRetry ? 'Complete Payment' : 'Payment'}</Text>
        <CustomerSupportButton compact message="I need help with my booking payment." />
      </View>

      <ScrollView style={styles.scrollView}>
        {/* Booking Summary */}
        <View style={styles.summaryCard}>
          <Text style={styles.sectionTitle}>Booking Summary</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {tripContext?.journeyType === 'return' ? 'Outbound route' : 'Route'}
            </Text>
            <Text style={styles.summaryValue}>
              {tripContext?.journeyType === 'return'
                ? `${tripContext.outboundLeg.searchParams.from} → ${tripContext.outboundLeg.searchParams.to}`
                : `${searchParams.from} → ${searchParams.to}`}
            </Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Bus</Text>
            <Text style={styles.summaryValue}>{routeData.bus.plateNumber}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>
              {tripContext?.journeyType === 'return' ? 'Outbound seats' : 'Seats'}
            </Text>
            <Text style={styles.summaryValue}>
              {tripContext?.journeyType === 'return'
                ? tripContext.outboundLeg.selectedSeats.join(', ')
                : selectedSeats.join(', ')}
            </Text>
          </View>
          {tripContext?.journeyType === 'return' && (
            <>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Return route</Text>
                <Text style={styles.summaryValue}>
                  {tripContext.returnLeg.searchParams.from} → {tripContext.returnLeg.searchParams.to}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Return date</Text>
                <Text style={styles.summaryValue}>
                  {format(new Date(tripContext.returnLeg.searchParams.date), 'MMM dd, yyyy')}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Return seats</Text>
                <Text style={styles.summaryValue}>{tripContext.returnLeg.selectedSeats.join(', ')}</Text>
              </View>
            </>
          )}
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Passengers</Text>
            <Text style={styles.summaryValue}>{passengers}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Ticket subtotal</Text>
            <Text style={styles.summaryValue}>
              UGX {Number(currentFeeQuote?.subtotal ?? displayTotalAmount).toLocaleString()}
            </Text>
          </View>
          {!currentFeeQuote && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Booking and payment fees</Text>
              <Text style={styles.summaryValue}>Calculated before reservation</Text>
            </View>
          )}
          {currentFeeQuote?.otherCharges?.map((charge: { id: string; name: string; amount: number }) => (
            <View style={styles.summaryRow} key={charge.id}>
              <Text style={styles.summaryLabel}>{charge.name}</Text>
              <Text style={styles.summaryValue}>UGX {Number(charge.amount).toLocaleString()}</Text>
            </View>
          ))}
          {Number(currentFeeQuote?.discountAmount) > 0 && (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Discount</Text>
              <Text style={[styles.summaryValue, { color: '#15803D' }]}>
                −UGX {Number(currentFeeQuote.discountAmount).toLocaleString()}
              </Text>
            </View>
          )}
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Payment service fee</Text>
            <Text style={styles.summaryValue}>
              {currentFeeQuote
                ? `UGX ${Number(currentFeeQuote.feeAmount).toLocaleString()}`
                : 'Shown before confirmation'}
            </Text>
          </View>
          <View style={[styles.summaryRow, styles.totalRow]}>
            <Text style={styles.totalLabel}>
              {currentFeeQuote ? 'Total due' : 'Estimated ticket subtotal'}
            </Text>
            <Text style={styles.totalValue}>
              UGX {Number(
              currentFeeQuote
                ? currentFeeQuote.totalAmount
                  : displayTotalAmount
              ).toLocaleString()}
            </Text>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Passenger details</Text>
          {passengerDetails.map((passenger, index) => (
            <View key={index} style={styles.passengerCard}>
              <Text style={styles.passengerTitle}>Passenger {index + 1}</Text>
              <View style={styles.passengerNameRow}>
                <TextInput
                  style={styles.passengerNameInput}
                  placeholder="First name"
                  value={passenger.firstName}
                  onChangeText={(value) => updatePassengerName(index, 'firstName', value)}
                  autoCapitalize="words"
                />
                <TextInput
                  style={styles.passengerNameInput}
                  placeholder="Last name"
                  value={passenger.lastName}
                  onChangeText={(value) => updatePassengerName(index, 'lastName', value)}
                  autoCapitalize="words"
                />
              </View>
            </View>
          ))}
        </View>

        {/* Payment Methods */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Select Payment Method</Text>
          {paymentMethods.map(method => renderPaymentMethod(method))}
        </View>

        {/* Payment Method Info */}
        {selectedMethod === 'pesapal' && (
          <View style={styles.section}>
            <View style={styles.infoBox}>
              <Ionicons name="information-circle-outline" size={20} color="#7C3AED" />
              <Text style={styles.infoText}>
                {communicationInfo?.paymentPendingMessage || 'Your seats are held while you complete PesaPal checkout. Complete payment, then return to TransConnect to check the status. Your ticket is confirmed only after payment is verified.'}
                {activeHoldDeadline ? ` Seat hold deadline: ${formatDeadline(activeHoldDeadline)}.` : ''}
                {communicationError ? ` ${communicationError}` : ''}
              </Text>
            </View>
          </View>
        )}

        {selectedMethod === 'cash' && (
          <View style={styles.section}>
            <View style={styles.infoBox}>
              <Ionicons name="information-circle-outline" size={20} color="#10B981" />
              <Text style={styles.infoText}>
                {communicationInfo?.cashPaymentMessage || `Reserve the seat now, then pay at the operator office or boarding point. The cash reservation expires at ${cashReleaseDeadline || 'the scheduled departure'}; until the operator records payment, your booking is not a paid ticket. Present your booking reference when paying.`}
                {communicationError ? ` ${communicationError}` : ''}
              </Text>
            </View>
          </View>
        )}

        {/* Security Notice */}
        <View style={styles.securityNotice}>
          <Ionicons name="shield-checkmark-outline" size={24} color="#10B981" />
          <View style={styles.securityTextContainer}>
            <Text style={styles.securityTitle}>Secure Payment</Text>
            <Text style={styles.securityText}>
              Your payment information is encrypted and secure
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Pay Button */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[
            styles.payButton,
            !selectedMethod && styles.payButtonDisabled,
          ]}
          onPress={handlePayment}
          disabled={!selectedMethod || loading}
        >
          {loading ? (
            <>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={styles.payButtonText}>Processing...</Text>
            </>
          ) : (
            <>
              <Text style={styles.payButtonText}>
                {user
                  ? currentFeeQuote
                    ? `${selectedMethod === 'cash'
                      ? selectedSeatCount > 1 ? `Reserve all ${selectedSeatCount} seats` : 'Reserve Seat'
                      : selectedSeatCount > 1 ? `Pay for all ${selectedSeatCount} seats` : 'Pay'} · UGX ${Number(currentFeeQuote.totalAmount).toLocaleString()}`
                    : `Review fees & hold seats · Est. UGX ${displayTotalAmount.toLocaleString()}`
                  : 'Verify phone & continue'}
              </Text>
              <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* Payment Modal */}
      <Modal
        visible={showPaymentModal}
        transparent
        animationType="fade"
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {paymentStatus === 'quoting' && (
              <>
                <ActivityIndicator size="large" color="#3B82F6" />
                <Text style={styles.modalTitle}>Preparing your total</Text>
                <Text style={styles.modalText}>Calculating configured booking and payment fees before you confirm.</Text>
              </>
            )}
            {paymentStatus === 'pending' && (
              <>
                <ActivityIndicator size="large" color="#3B82F6" />
                <Text style={styles.modalTitle}>
                  {selectedMethod === 'cash' ? 'Registering Booking' : 'Processing Payment'}
                </Text>
                <Text style={styles.modalText}>
                  {selectedMethod === 'pesapal' 
                    ? 'Redirecting to PesaPal secure checkout...' 
                      : 'Registering your cash booking...'}
                </Text>
              </>
            )}
            {paymentStatus === 'success' && (
              <>
                <View style={styles.successIcon}>
                  <Ionicons name="checkmark-circle" size={64} color="#10B981" />
                </View>
                <Text style={styles.modalTitle}>Payment Successful!</Text>
                <Text style={styles.modalText}>
                  {communicationInfo?.paymentConfirmedMessage || 'Your booking has been confirmed'}
                </Text>
              </>
            )}
            {paymentStatus === 'registered' && (
              <>
                <Ionicons name="time-outline" size={64} color="#F59E0B" />
                <Text style={styles.modalTitle}>Booking Received</Text>
                <Text style={styles.modalText}>
                  {selectedMethod === 'cash'
                    ? communicationInfo?.cashPaymentMessage || 'Awaiting cash payment. This booking is not confirmed until the operator records your payment.'
                    : communicationInfo?.paymentProcessingMessage || 'Payment submitted. We are checking with the provider. Your booking is not confirmed until payment succeeds.'}
                </Text>
                {paymentHoldExpiresAt && (
                  <Text style={styles.modalText}>
                    Seat hold deadline: {formatDeadline(paymentHoldExpiresAt) || 'scheduled departure'}
                  </Text>
                )}
              </>
            )}
            {paymentStatus === 'failed' && (
              <>
                <View style={styles.errorIcon}>
                  <Ionicons name="close-circle" size={64} color="#EF4444" />
                </View>
                <Text style={styles.modalTitle}>Payment Failed</Text>
                <Text style={styles.modalText}>
                  {communicationInfo?.paymentFailedMessage || 'Please try again'}
                </Text>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* PesaPal WebView Modal */}
      <Modal
        visible={showWebView}
        animationType="slide"
        onRequestClose={() => {
          Alert.alert(
            'Cancel Payment?',
            'Are you sure you want to cancel this payment?',
            [
              { text: 'Continue Payment', style: 'cancel' },
              {
                text: 'Cancel',
                style: 'destructive',
                onPress: () => {
                  setShowWebView(false);
                  setPesapalUrl('');
                  navigation.goBack();
                }
              }
            ]
          );
        }}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: '#FFFFFF' }}>
          <View style={styles.webViewHeader}>
            <TouchableOpacity
              onPress={() => {
                Alert.alert(
                  'Cancel Payment?',
                  'Are you sure you want to cancel this payment?',
                  [
                    { text: 'Continue Payment', style: 'cancel' },
                    {
                      text: 'Cancel',
                      style: 'destructive',
                      onPress: () => {
                        setShowWebView(false);
                        setPesapalUrl('');
                        navigation.goBack();
                      }
                    }
                  ]
                );
              }}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={24} color="#374151" />
            </TouchableOpacity>
            <Text style={styles.webViewTitle}>PesaPal Secure Checkout</Text>
            <View style={{ width: 40 }} />
          </View>
          
          {pesapalUrl ? (
            <WebView
              source={{ uri: pesapalUrl }}
              onNavigationStateChange={async (navState) => {
                console.log('📱 WebView navigation:', navState.url);
                
                // Check if payment was completed or cancelled based on callback URL
                if (navState.url.includes('/payment/callback') || 
                    navState.url.includes('/payment/success') ||
                    navState.url.includes('transconnect.app/callback')) {
                  
                  setShowWebView(false);
                  setPesapalUrl('');
                  setShowPaymentModal(true);

                  let paymentConfirmed = false;
                  let paymentFailed = false;
                  let paymentReference = paymentId || 'PESAPAL-PENDING';
                  let holdExpiresAt: string | null = null;
                  let confirmedAmount = feeQuote.totalAmount;
                  let confirmedFeeQuote = feeQuote;
                  let confirmedBookings = activeBookings;
                  if (paymentId) {
                    try {
                      const paymentStatusResponse = await paymentsApi.getPaymentStatus(paymentId);
                      paymentConfirmed = paymentStatusResponse.data.status === 'COMPLETED';
                      paymentFailed = paymentStatusResponse.data.status === 'FAILED';
                      holdExpiresAt = paymentStatusResponse.data.holdExpiresAt || null;
                      setPaymentHoldExpiresAt(holdExpiresAt);
                      paymentReference = paymentStatusResponse.data.reference || paymentReference;
                      confirmedAmount = paymentStatusResponse.data.amount || confirmedAmount;
                      confirmedFeeQuote = paymentStatusResponse.data.feeQuote || confirmedFeeQuote;
                      confirmedBookings = paymentStatusResponse.data.bookings || confirmedBookings;
                    } catch (error) {
                      console.error('Unable to verify PesaPal payment status:', error);
                    }
                  } else {
                    console.error('Cannot verify PesaPal payment: payment ID is unavailable.');
                  }

                  setPaymentStatus(paymentConfirmed ? 'success' : paymentFailed ? 'failed' : 'registered');
                  
                  setTimeout(() => {
                    setShowPaymentModal(false);
                    if (paymentFailed) {
                      Alert.alert('Payment Failed', 'Your payment was not completed. Please try again.');
                      return;
                    }

                    navigation.navigate('BookingConfirmation', {
                      booking: activeBooking || existingBooking || { id: 'PENDING' },
                      bookings: confirmedBookings,
                      bookingOrder: activeOrder,
                      route: routeData,
                      searchParams,
                      paymentRef: paymentReference,
                      isPaymentPending: !paymentConfirmed,
                      feeQuote: confirmedFeeQuote,
                      paymentAmount: confirmedAmount,
                    });
                  }, 1500);
                } else if (navState.url.includes('/payment/cancel') || 
                          navState.url.includes('cancelled')) {
                  console.log('❌ Payment cancelled');
                  setShowWebView(false);
                  setPesapalUrl('');
                  Alert.alert('Payment Cancelled', 'Your payment was cancelled. Please try again.');
                }
              }}
              startInLoadingState
              renderLoading={() => (
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#3B82F6" />
                  <Text style={{ marginTop: 10, color: '#6B7280' }}>Loading PesaPal...</Text>
                </View>
              )}
              onError={(syntheticEvent) => {
                const { nativeEvent } = syntheticEvent;
                console.error('❌ WebView error:', nativeEvent);
                Alert.alert(
                  'Connection Error',
                  'Failed to load payment page. Please check your internet connection.',
                  [
                    { text: 'Try Again', onPress: () => setShowWebView(false) },
                    { text: 'Cancel', onPress: () => navigation.goBack() }
                  ]
                );
              }}
            />
          ) : (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
              <ActivityIndicator size="large" color="#3B82F6" />
            </View>
          )}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
  },
  scrollView: {
    flex: 1,
  },
  section: {
    marginHorizontal: 20,
    marginTop: 16,
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  passengerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  passengerTitle: {
    color: '#1F2937',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  passengerNameRow: {
    flexDirection: 'row',
    gap: 8,
  },
  passengerNameInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 11,
    color: '#1F2937',
    backgroundColor: '#FFFFFF',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 16,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 12,
  },
  summaryLabel: {
    fontSize: 14,
    color: '#6B7280',
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
    flexShrink: 1,
    textAlign: 'right',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
  },
  totalValue: {
    fontSize: 20,
    fontWeight: '700',
    color: '#3B82F6',
  },
  paymentMethodsCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  paymentMethod: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 12,
    marginBottom: 12,
  },
  paymentMethodSelected: {
    borderColor: '#3B82F6',
    backgroundColor: '#EFF6FF',
  },
  paymentMethodContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  paymentIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  paymentMethodName: {
    fontSize: 16,
    fontWeight: '500',
    color: '#1F2937',
  },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#D1D5DB',
    justifyContent: 'center',
    alignItems: 'center',
  },
  radioSelected: {
    borderColor: '#3B82F6',
  },
  radioDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#3B82F6',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  input: {
    flex: 1,
    marginLeft: 12,
    fontSize: 16,
    color: '#1F2937',
  },
  inputHint: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 8,
  },
  comingSoonBox: {
    flexDirection: 'row',
    backgroundColor: '#EFF6FF',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  comingSoonText: {
    flex: 1,
    marginLeft: 12,
    fontSize: 14,
    color: '#1E40AF',
  },
  infoBox: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  infoText: {
    flex: 1,
    marginLeft: 12,
    fontSize: 14,
    color: '#374151',
    lineHeight: 20,
  },
  phoneInputContainer: {
    marginTop: 16,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: '#374151',
    marginBottom: 8,
  },
  phoneInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 16,
    color: '#1F2937',
  },
  securityNotice: {
    flexDirection: 'row',
    backgroundColor: '#F0FDF4',
    padding: 16,
    marginHorizontal: 20,
    marginTop: 16,
    marginBottom: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  securityTextContainer: {
    marginLeft: 12,
    flex: 1,
  },
  securityTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#166534',
    marginBottom: 4,
  },
  securityText: {
    fontSize: 12,
    color: '#15803D',
  },
  footer: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  payButton: {
    backgroundColor: '#3B82F6',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 16,
    borderRadius: 12,
  },
  payButtonDisabled: {
    backgroundColor: '#9CA3AF',
  },
  payButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    padding: 32,
    borderRadius: 16,
    alignItems: 'center',
    minWidth: 280,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#1F2937',
    marginTop: 16,
    marginBottom: 8,
  },
  modalText: {
    fontSize: 14,
    color: '#6B7280',
    textAlign: 'center',
  },
  successIcon: {
    marginBottom: 8,
  },
  errorIcon: {
    marginBottom: 8,
  },
  webViewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    backgroundColor: '#FFFFFF',
  },
  webViewTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
  },
  closeButton: {
    padding: 8,
  },
});