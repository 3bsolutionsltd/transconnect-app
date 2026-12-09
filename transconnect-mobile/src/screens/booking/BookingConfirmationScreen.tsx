import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Share,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { format } from 'date-fns';
import QRCode from 'react-native-qrcode-svg';
import { notificationService } from '../../services/notificationService';
import { customerCommunicationsApi, paymentsApi } from '../../services/api';
import type { CustomerCommunicationInfo } from '../../services/customerCommunications';

export default function BookingConfirmationScreen({ route, navigation }: any) {
  const { booking, bookings: responseBookings, bookingOrder, route: routeData, searchParams, paymentRef, paymentId, isCashPayment, isPaymentPending, feeQuote, paymentAmount } = route.params;
  const [bookingHoldExpiresAt, setBookingHoldExpiresAt] = useState<string | null>(route.params.holdExpiresAt || null);
  const ticketBookings = responseBookings?.length ? responseBookings : [booking];
  const hasGroupedOrder = Boolean(bookingOrder && ticketBookings.length > 1);
  const legGroups = ['OUTBOUND', 'RETURN']
    .map((legType) => ({
      legType,
      bookings: ticketBookings.filter((ticket: any) => ticket.legType === legType),
    }))
    .filter((leg) => leg.bookings.length > 0);
  const [isPendingPayment, setIsPendingPayment] = useState(Boolean(isCashPayment || isPaymentPending));
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [paymentFailed, setPaymentFailed] = useState(false);
  const [bookingHoldExpired, setBookingHoldExpired] = useState(false);
  const [qrData, setQrData] = useState('');
  const [communicationInfo, setCommunicationInfo] = useState<CustomerCommunicationInfo | null>(null);
  const [communicationError, setCommunicationError] = useState('');

  useEffect(() => {
    // Generate QR code data
    const qrCodeData = JSON.stringify({
      bookingId: booking?.id,
      seatNumber: booking?.seatNumber,
      route: `${searchParams.from} → ${searchParams.to}`,
      date: searchParams.date,
      reference: paymentRef,
    });
    setQrData(qrCodeData);

    // Schedule trip reminder notifications
    scheduleNotifications();
  }, [booking, isPendingPayment]);

  useEffect(() => {
    let active = true;
    const operatorId = booking?.route?.operatorId || booking?.route?.operator?.id || booking?.operatorId;
    customerCommunicationsApi.getPublic(operatorId)
      .then((response) => {
        if (active) setCommunicationInfo(response.data);
      })
      .catch((error: unknown) => {
        console.error('Unable to load payment guidance:', error);
        if (active) setCommunicationError('Payment guidance is unavailable. Check your booking status in My Bookings before travelling.');
      });
    return () => { active = false; };
  }, [booking]);

  const scheduleNotifications = async () => {
    if (isPendingPayment) return;

    try {
      console.log('🔔 Scheduling trip notifications...');
      const notificationLegs = hasGroupedOrder
        ? legGroups.map((leg) => {
            const ticket = leg.bookings[0];
            const ticketRoute = ticket.route || routeData;
            return {
              date: ticket.travelDate,
              departureTime: ticketRoute?.departureTime || '09:00',
              from: ticket.boardingStop || ticketRoute?.origin,
              to: ticket.alightingStop || ticketRoute?.destination,
            };
          })
        : [{
            date: searchParams.date,
            departureTime: routeData?.departureTime || '09:00',
            from: searchParams.from,
            to: searchParams.to,
          }];
      const notificationIds = await Promise.all(notificationLegs.map((leg) =>
        notificationService.scheduleAllTripNotifications(
          leg.date,
          leg.departureTime,
          leg.from,
          leg.to,
          paymentRef
        )
      ));

      console.log('✅ Notifications scheduled:', notificationIds);
    } catch (error) {
      console.error('❌ Error scheduling notifications:', error);
      // Don't block the user if notifications fail
    }
  };

  const handleShare = async () => {
    try {
      await Share.share({
        message: isPendingPayment
          ? `TransConnect Booking - Payment Pending\n\n${ticketBookings.map((ticket: any) => `${ticket.boardingStop || ticket.route?.origin} → ${ticket.alightingStop || ticket.route?.destination} · Seat ${ticket.seatNumber}`).join('\n')}\nReference: ${paymentRef}\n\nYour booking will be confirmed after payment.`
          : `TransConnect Booking\n\n${ticketBookings.map((ticket: any) => `${ticket.boardingStop || ticket.route?.origin} → ${ticket.alightingStop || ticket.route?.destination} · Seat ${ticket.seatNumber}`).join('\n')}\nReference: ${paymentRef}\n\nShow the relevant QR code when boarding.`,
      });
    } catch (error) {
      console.error('Error sharing:', error);
    }
  };

  const handleViewTicket = () => {
    navigation.navigate('TicketDetail', {
      booking,
      route: routeData,
      searchParams,
      paymentRef,
    });
  };

  const handleCheckPaymentStatus = async () => {
    if (!paymentId) {
      Alert.alert('Status unavailable', 'Return to My Bookings to refresh this booking.');
      return;
    }

    setCheckingPayment(true);
    try {
      const response = await paymentsApi.getPaymentStatus(paymentId);
      setLastCheckedAt(new Date());
      setBookingHoldExpiresAt(response.data.holdExpiresAt || null);
      if (response.data.reservationStatus === 'EXPIRED') {
        setBookingHoldExpired(true);
        setPaymentFailed(false);
        Alert.alert(
          'Seat hold expired',
          communicationInfo?.paymentExpiredMessage || 'This seat is no longer reserved. If the provider accepted payment, contact support for a payment review before booking again.'
        );
        return;
      }
      setBookingHoldExpired(false);
      if (response.data.status === 'COMPLETED') {
        setPaymentFailed(false);
        setIsPendingPayment(false);
        Alert.alert('Payment confirmed', communicationInfo?.paymentConfirmedMessage || 'Your booking is confirmed.', [
          { text: 'View My Bookings', onPress: () => navigation.navigate('Bookings') },
        ]);
      } else if (response.data.status === 'FAILED' || response.data.status === 'REFUNDED') {
        setPaymentFailed(true);
        Alert.alert(
          'Payment not completed',
          communicationInfo?.paymentFailedMessage || 'This booking is not confirmed. Return to My Bookings to retry payment for the full booking order.'
        );
      } else {
        Alert.alert(
          isCashPayment ? 'Awaiting cash payment' : 'Payment still processing',
          isCashPayment
            ? communicationInfo?.cashPaymentMessage || 'The booking is not confirmed yet. Check again after the operator records your cash payment.'
            : communicationInfo?.paymentProcessingMessage || 'The booking is not confirmed yet. Check again after the provider updates the transaction.'
        );
      }
    } catch (error: any) {
      Alert.alert(
        'Unable to check payment',
        error.response?.data?.error || 'Please try again or refresh the booking from My Bookings.'
      );
    } finally {
      setCheckingPayment(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        {/* Success Header */}
        <View style={styles.successHeader}>
          <View style={[styles.checkmarkCircle, isPendingPayment && styles.pendingCircle]}>
            <Ionicons name={isPendingPayment ? 'time-outline' : 'checkmark'} size={60} color="#FFFFFF" />
          </View>
          <Text style={styles.successTitle}>
            {isPendingPayment ? 'Booking Received' : 'Booking Confirmed!'}
          </Text>
          <Text style={styles.successSubtitle}>
            {isPendingPayment
              ? isCashPayment
                ? communicationInfo?.cashPaymentMessage || 'Payment is pending. Your booking will be confirmed after the operator records your cash payment.'
                : communicationInfo?.paymentPendingMessage || 'Payment is pending. Complete payment to confirm your booking.'
              : communicationInfo?.paymentConfirmedMessage || 'Your payment has been processed successfully'}
          </Text>
        </View>
        {communicationError ? (
          <View style={styles.cashNotice}>
            <Ionicons name="information-circle" size={20} color="#F59E0B" />
            <Text style={styles.cashNoticeText}>{communicationError}</Text>
          </View>
        ) : null}

        {hasGroupedOrder ? (
          <View>
            <View style={styles.detailsCard}>
              <Text style={styles.detailsTitle}>{bookingOrder.type === 'MULTI_SEAT' ? 'Booking total' : 'Return booking total'}</Text>
              <Text style={styles.detailLabel}>Ticket subtotal</Text>
              <Text style={styles.detailValue}>UGX {Number(feeQuote?.subtotal ?? bookingOrder.totalAmount ?? 0).toLocaleString()}</Text>
              {feeQuote?.otherCharges?.map((charge: { id: string; name: string; amount: number }) => (
                <React.Fragment key={charge.id}>
                  <Text style={styles.detailLabel}>{charge.name}</Text>
                  <Text style={styles.detailValue}>UGX {Number(charge.amount).toLocaleString()}</Text>
                </React.Fragment>
              ))}
              {Number(feeQuote?.discountAmount) > 0 && (
                <>
                  <Text style={styles.detailLabel}>Discount</Text>
                  <Text style={styles.detailValue}>−UGX {Number(feeQuote.discountAmount).toLocaleString()}</Text>
                </>
              )}
              {Number(feeQuote?.feeAmount) > 0 && (
                <>
                  <Text style={styles.detailLabel}>Payment service fee</Text>
                  <Text style={styles.detailValue}>UGX {Number(feeQuote.feeAmount).toLocaleString()}</Text>
                </>
              )}
              <Text style={styles.detailLabel}>Total due</Text>
              <Text style={styles.detailValue}>
                UGX {Number(paymentAmount ?? feeQuote?.totalAmount ?? bookingOrder.totalAmount ?? 0).toLocaleString()}
              </Text>
              <Text style={styles.qrSubtitle}>Each passenger has a separate ticket QR code below.</Text>
            </View>
            {legGroups.map((leg) => {
              const firstTicket = leg.bookings[0];
              const ticketRoute = firstTicket.route || routeData;
              const origin = firstTicket.boardingStop || ticketRoute?.origin;
              const destination = firstTicket.alightingStop || ticketRoute?.destination;
              return (
                <View key={leg.legType} style={styles.qrCard}>
                  <Text style={styles.qrTitle}>{leg.legType === 'OUTBOUND' ? 'Outbound ticket(s)' : 'Return ticket(s)'}</Text>
                  <Text style={styles.detailValue}>{origin} → {destination}</Text>
                  <Text style={styles.qrSubtitle}>
                    {format(new Date(firstTicket.travelDate), 'EEEE, MMM dd, yyyy')} · {ticketRoute?.departureTime || 'TBA'}
                  </Text>
                  {leg.bookings.map((ticket: any) => (
                    <View key={ticket.id} style={styles.groupedTicket}>
                      <Text style={styles.detailValue}>
                        Seat {ticket.seatNumber} · {ticket.passengerFirstName || booking?.user?.firstName || 'Passenger'} {ticket.passengerLastName || ''}
                      </Text>
                      {ticket.serviceClassName && (
                        <Text style={styles.qrSubtitle}>
                          {ticket.serviceClassName} · UGX {Number(ticket.totalAmount || 0).toLocaleString()}
                        </Text>
                      )}
                      {isPendingPayment ? (
                        <Text style={styles.qrSubtitle}>Ticket QR becomes available after the full order is confirmed.</Text>
                      ) : (
                        <View style={styles.qrContainer}>
                          <QRCode
                            value={JSON.stringify({
                              bookingId: ticket.id,
                              seatNumber: ticket.seatNumber,
                              route: `${origin} → ${destination}`,
                              date: ticket.travelDate,
                              reference: paymentRef,
                            })}
                            size={160}
                            backgroundColor="white"
                            color="black"
                          />
                        </View>
                      )}
                      <Text style={styles.reference}>Ref: {ticket.id.slice(0, 8)}</Text>
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        ) : (
          <>
            {/* QR Code Card */}
            {isPendingPayment ? (
              <View style={styles.qrCard}>
                <Text style={styles.qrTitle}>Ticket not confirmed</Text>
                <Text style={styles.qrSubtitle}>A boarding QR code is available after successful payment confirmation.</Text>
                <Text style={styles.reference}>Booking ref: {booking?.id?.slice(0, 8) || paymentRef}</Text>
              </View>
            ) : (
              <View style={styles.qrCard}>
                <Text style={styles.qrTitle}>Your Ticket QR Code</Text>
                <Text style={styles.qrSubtitle}>Show this when boarding</Text>

                <View style={styles.qrContainer}>
                  {qrData ? (
                    <QRCode
                      value={qrData}
                      size={200}
                      backgroundColor="white"
                      color="black"
                    />
                  ) : (
                    <View style={styles.qrPlaceholder}>
                      <Ionicons name="qr-code-outline" size={80} color="#D1D5DB" />
                    </View>
                  )}
                </View>

                <Text style={styles.reference}>Ref: {paymentRef}</Text>
              </View>
            )}

            {/* Booking Details Card */}
            <View style={styles.detailsCard}>
          <Text style={styles.detailsTitle}>Trip Details</Text>
          
          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="location" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Route</Text>
              <Text style={styles.detailValue}>
                {searchParams.from} → {searchParams.to}
              </Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="card" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Ticket subtotal</Text>
              <Text style={styles.detailValue}>
                UGX {Number(feeQuote?.subtotal ?? booking?.totalAmount ?? 0).toLocaleString()}
              </Text>
              {feeQuote?.otherCharges?.map((charge: { id: string; name: string; amount: number }) => (
                <React.Fragment key={charge.id}>
                  <Text style={styles.detailLabel}>{charge.name}</Text>
                  <Text style={styles.detailValue}>UGX {Number(charge.amount).toLocaleString()}</Text>
                </React.Fragment>
              ))}
              {Number(feeQuote?.discountAmount) > 0 && (
                <>
                  <Text style={styles.detailLabel}>Discount</Text>
                  <Text style={styles.detailValue}>−UGX {Number(feeQuote.discountAmount).toLocaleString()}</Text>
                </>
              )}
              {Number(feeQuote?.feeAmount) > 0 && (
                <Text style={styles.detailLabel}>
                  Service fee UGX {Number(feeQuote.feeAmount).toLocaleString()}
                </Text>
              )}
              <Text style={styles.detailValue}>
                Total due UGX {Number(paymentAmount ?? feeQuote?.totalAmount ?? booking?.totalAmount ?? 0).toLocaleString()}
              </Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="calendar" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Travel Date</Text>
              <Text style={styles.detailValue}>
                {searchParams.date ? format(new Date(searchParams.date), 'EEEE, MMM dd, yyyy') : 'Date pending'}
              </Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="time" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Departure Time</Text>
              <Text style={styles.detailValue}>{routeData?.departureTime || 'TBA'}</Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="person" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Seat Number</Text>
              <Text style={styles.detailValue}>{booking?.seatNumber || 'N/A'}</Text>
            </View>
          </View>

          {booking?.serviceClassName && (
            <View style={styles.detailRow}>
              <View style={styles.detailIcon}>
                <Ionicons name="star" size={20} color="#3B82F6" />
              </View>
              <View style={styles.detailContent}>
                <Text style={styles.detailLabel}>Service Class</Text>
                <Text style={styles.detailValue}>
                  {booking.serviceClassName}
                  {booking.serviceClassFare != null
                    ? ` · UGX ${Number(booking.serviceClassFare).toLocaleString()}`
                    : ''}
                </Text>
              </View>
            </View>
          )}

          <View style={styles.detailRow}>
            <View style={styles.detailIcon}>
              <Ionicons name="bus" size={20} color="#3B82F6" />
            </View>
            <View style={styles.detailContent}>
              <Text style={styles.detailLabel}>Bus</Text>
              <Text style={styles.detailValue}>{routeData?.bus?.plateNumber || routeData?.busPlate || 'TBA'}</Text>
            </View>
          </View>

          {isPendingPayment && (
            <View style={styles.cashNotice}>
              <Ionicons name="information-circle" size={20} color="#F59E0B" />
              <Text style={styles.cashNoticeText}>
                {bookingHoldExpired
                  ? communicationInfo?.paymentExpiredMessage || 'This seat hold has expired and the seat is no longer reserved.'
                  : paymentFailed
                  ? communicationInfo?.paymentFailedMessage || 'Payment was not confirmed. Your booking is not confirmed.'
                  : isCashPayment
                  ? communicationInfo?.cashPaymentMessage || 'Awaiting cash payment. This is not a confirmed ticket; the booking is confirmed after the operator records your payment.'
                  : communicationInfo?.paymentProcessingMessage || 'Payment is being checked. This is not a confirmed ticket until TransConnect receives successful payment confirmation.'}
                {bookingHoldExpiresAt
                  ? ` Seat hold deadline: ${format(new Date(bookingHoldExpiresAt), 'MMM d, yyyy h:mm a')}.`
                  : ''}
              </Text>
            </View>
          )}
        </View>
          </>
        )}

        {/* Trip Reminder Info */}
        {!isPendingPayment && <View style={styles.reminderInfo}>
          <Ionicons name="notifications-outline" size={20} color="#3B82F6" />
          <View style={styles.reminderTextContainer}>
            <Text style={styles.reminderTitle}>Trip Reminders Set</Text>
            <Text style={styles.reminderText}>
              We'll notify you 1 day before and 2 hours before your departure time.
            </Text>
          </View>
        </View>}

        {/* Action Buttons */}
        <View style={styles.actions}>
          {isPendingPayment && !bookingHoldExpired && (
            <>
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={handleCheckPaymentStatus}
                disabled={checkingPayment}
              >
                <Ionicons name="refresh-outline" size={20} color="#FFFFFF" />
                <Text style={styles.primaryButtonText}>
                  {checkingPayment ? 'Checking status…' : 'Check payment status'}
                </Text>
              </TouchableOpacity>
              {lastCheckedAt && (
                <Text style={styles.lastCheckedText}>
                  Last checked {format(lastCheckedAt, 'h:mm a')}
                </Text>
              )}
              {paymentFailed && (
                <TouchableOpacity
                  style={styles.secondaryButton}
                  onPress={() => navigation.navigate('Bookings')}
                >
                  <Text style={styles.secondaryButtonText}>Retry full order in My Bookings</Text>
                </TouchableOpacity>
              )}
            </>
          )}
          {bookingHoldExpired && (
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={() => navigation.navigate('Bookings')}
            >
              <Text style={styles.secondaryButtonText}>Return to My Bookings</Text>
            </TouchableOpacity>
          )}
          {!isPendingPayment && (
            <>
              <TouchableOpacity style={styles.primaryButton} onPress={handleViewTicket}>
                <Ionicons name="ticket-outline" size={20} color="#FFFFFF" />
                <Text style={styles.primaryButtonText}>View Full Ticket</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.secondaryButton} onPress={handleShare}>
                <Ionicons name="share-social-outline" size={20} color="#3B82F6" />
                <Text style={styles.secondaryButtonText}>Share Ticket</Text>
              </TouchableOpacity>
            </>
          )}

          <TouchableOpacity 
            style={styles.outlineButton} 
            onPress={() => navigation.navigate('Home')}
          >
            <Text style={styles.outlineButtonText}>Back to Home</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F3F4F6',
  },
  scrollContainer: {
    padding: 20,
    paddingBottom: 40,
  },
  successHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  checkmarkCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#10B981',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  pendingCircle: {
    backgroundColor: '#F59E0B',
  },
  successTitle: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 8,
  },
  successSubtitle: {
    fontSize: 16,
    color: '#6B7280',
    textAlign: 'center',
    paddingHorizontal: 20,
  },
  qrCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 24,
    marginBottom: 16,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  qrTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 4,
  },
  qrSubtitle: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 20,
  },
  qrContainer: {
    padding: 20,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#E5E7EB',
  },
  groupedTicket: {
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    marginTop: 16,
    paddingTop: 16,
  },
  qrPlaceholder: {
    width: 200,
    height: 200,
    justifyContent: 'center',
    alignItems: 'center',
  },
  reference: {
    marginTop: 16,
    fontSize: 14,
    fontWeight: '500',
    color: '#6B7280',
    fontFamily: 'monospace',
  },
  detailsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  detailsTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 16,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  detailIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#EFF6FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  detailContent: {
    flex: 1,
  },
  detailLabel: {
    fontSize: 12,
    color: '#6B7280',
    marginBottom: 2,
  },
  detailValue: {
    fontSize: 16,
    fontWeight: '500',
    color: '#1F2937',
  },
  cashNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    padding: 12,
    borderRadius: 8,
    marginTop: 16,
  },
  cashNoticeText: {
    flex: 1,
    fontSize: 14,
    color: '#92400E',
    marginLeft: 8,
  },
  reminderInfo: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#EFF6FF',
    padding: 16,
    borderRadius: 12,
    marginBottom: 20,
    gap: 12,
  },
  reminderTextContainer: {
    flex: 1,
  },
  reminderTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 4,
  },
  reminderText: {
    fontSize: 13,
    color: '#6B7280',
    lineHeight: 18,
  },
  actions: {
    gap: 12,
  },
  primaryButton: {
    flexDirection: 'row',
    backgroundColor: '#3B82F6',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  secondaryButton: {
    flexDirection: 'row',
    backgroundColor: '#EFF6FF',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryButtonText: {
    color: '#3B82F6',
    fontSize: 16,
    fontWeight: '600',
  },
  lastCheckedText: {
    color: '#6B7280',
    fontSize: 12,
    textAlign: 'center',
    marginBottom: 8,
  },
  outlineButton: {
    borderWidth: 2,
    borderColor: '#E5E7EB',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlineButtonText: {
    color: '#6B7280',
    fontSize: 16,
    fontWeight: '600',
  },
});