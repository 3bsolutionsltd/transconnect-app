import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { bookingsApi } from '../../services/api';
import { calculateClassSegmentFare } from '../../utils/routePricing';

interface ServiceClass {
  id: string | null;
  name: string;
  fullRouteFare: number;
  seatNumbers: string[];
}

interface Seat {
  number: string;
  status: 'available' | 'booked' | 'selected';
  position: { row: number; col: number };
  serviceClassId: string | null;
  serviceClassName: string;
  fullRouteFare: number;
}

export default function SeatSelectionScreen({ route, navigation }: any) {
  const { route: routeData, passengers, searchParams, tripContext } = route.params;
  const [seats, setSeats] = useState<Seat[]>([]);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [availabilityError, setAvailabilityError] = useState('');
  const [serviceClasses, setServiceClasses] = useState<ServiceClass[]>([]);

  useEffect(() => {
    initializeSeats();
    
    // Refresh seats when screen comes into focus (in case seats were booked)
    const unsubscribe = navigation.addListener('focus', () => {
      initializeSeats();
    });

    return unsubscribe;
  }, [navigation]);

  const initializeSeats = async () => {
    setLoading(true);
    setAvailabilityError('');

    try {
      const response = await bookingsApi.getSeatAvailability(routeData.id, searchParams.date);
      const availability = response.data;
      const capacity = Number(availability.totalSeats || routeData?.bus?.capacity || 0);
      if (!Number.isInteger(capacity) || capacity < 1) {
        throw new Error('Seat capacity is unavailable for this route.');
      }

      const rawClasses = availability.serviceClasses || routeData.serviceClasses || [];
      const configuredClasses: ServiceClass[] = rawClasses.map((serviceClass: any) => ({
        id: serviceClass.id || null,
        name: serviceClass.name || 'Standard',
        fullRouteFare: Number(serviceClass.fullRouteFare || routeData.price),
        seatNumbers: serviceClass.seatNumbers
          || serviceClass.seats?.map((seat: any) => String(seat.seatNumber))
          || [],
      }));
      const classes = configuredClasses.length > 0
        ? configuredClasses
        : [{
            id: null,
            name: routeData.serviceClass || 'Standard',
            fullRouteFare: Number(routeData.price),
            seatNumbers: Array.from({ length: capacity }, (_, index) => String(index + 1)),
          }];
      const classBySeat = new Map<string, ServiceClass>();
      classes.forEach((serviceClass) => {
        serviceClass.seatNumbers.forEach((number) => classBySeat.set(String(number), serviceClass));
      });

      const bookedSeatNumbers = new Set((availability.bookedSeats || []).map(String));
      const seatsPerRow = 4;
      const seatArray: Seat[] = Array.from({ length: capacity }, (_, index) => {
        const seatNumber = String(index + 1);
        const serviceClass = classBySeat.get(seatNumber) || classes[0];
        return {
          number: seatNumber,
          status: bookedSeatNumbers.has(seatNumber) ? 'booked' : 'available',
          position: { row: Math.floor(index / seatsPerRow), col: index % seatsPerRow },
          serviceClassId: serviceClass.id,
          serviceClassName: serviceClass.name,
          fullRouteFare: serviceClass.fullRouteFare,
        };
      });

      setServiceClasses(classes);
      setSeats(seatArray);
    } catch (error) {
      setSeats([]);
      setAvailabilityError(error instanceof Error ? error.message : 'Unable to load current seat availability.');
    } finally {
      setLoading(false);
    }
  };

  const handleSeatPress = (seatNumber: string) => {
    const seat = seats.find(s => s.number === seatNumber);
    
    if (seat?.status === 'booked') {
      Alert.alert('Unavailable', 'This seat is already booked');
      return;
    }

    if (selectedSeats.includes(seatNumber)) {
      // Deselect seat
      setSelectedSeats(selectedSeats.filter(s => s !== seatNumber));
      setSeats(seats.map(s => 
        s.number === seatNumber ? { ...s, status: 'available' } : s
      ));
    } else {
      // Select seat
      if (selectedSeats.length >= passengers) {
        Alert.alert(
          'Maximum Seats Selected', 
          `You can only select ${passengers} seat(s)`
        );
        return;
      }
      
      setSelectedSeats([...selectedSeats, seatNumber]);
      setSeats(seats.map(s => 
        s.number === seatNumber ? { ...s, status: 'selected' } : s
      ));
    }
  };

  const handleContinue = () => {
    if (selectedSeats.length !== passengers) {
      Alert.alert(
        'Selection Required', 
        `Please select ${passengers} seat(s). Currently selected: ${selectedSeats.length}`
      );
      return;
    }

    const seatClassIds: Record<string, string> = {};
    for (const seatNumber of selectedSeats) {
      const serviceClassId = seats.find((seat) => seat.number === seatNumber)?.serviceClassId;
      if (serviceClassId) {
        seatClassIds[seatNumber] = serviceClassId;
      }
    }
    const sortedSeats = [...selectedSeats].sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    const selectedLeg = {
      route: routeData,
      searchParams,
      passengers,
      selectedSeats: sortedSeats,
      seatClassIds,
      totalAmount: sortedSeats.reduce((total, seatNumber) => total + getSeatFare(seatNumber), 0),
    };

    if (tripContext?.journeyType === 'return' && tripContext.leg === 'outbound') {
      navigation.navigate('ReturnSearch', {
        from: searchParams.to,
        to: searchParams.from,
        date: tripContext.returnDate,
        passengers,
        tripContext: {
          ...tripContext,
          leg: 'return',
          outboundLeg: selectedLeg,
        },
      });
      return;
    }

    navigation.navigate('Payment', {
      route: routeData,
      passengers,
      searchParams,
      selectedSeats: sortedSeats,
      seatClassIds,
      totalAmount: selectedLeg.totalAmount,
      tripContext: tripContext?.journeyType === 'return'
        ? { ...tripContext, returnLeg: selectedLeg }
        : undefined,
    });
  };

  const getSeatFare = (seatNumber: string) => {
    const seat = seats.find((item) => item.number === seatNumber);
    const baseRouteFare = Number(routeData.baseRouteFare || routeData.price || 0);
    const segmentFare = Number(routeData.price || 0);
    if (!seat || baseRouteFare <= 0) return segmentFare;
    return calculateClassSegmentFare(segmentFare, baseRouteFare, seat.fullRouteFare);
  };

  const renderSeat = (seat: Seat) => {
    const getSeatColor = () => {
      switch (seat.status) {
        case 'booked':
          return '#EF4444';
        case 'selected':
          return '#10B981';
        default:
          return '#E5E7EB';
      }
    };

    const getSeatIcon = () => {
      switch (seat.status) {
        case 'booked':
          return 'close-circle';
        case 'selected':
          return 'checkmark-circle';
        default:
          return 'ellipse-outline';
      }
    };

    return (
      <TouchableOpacity
        key={seat.number}
        style={[styles.seat, { backgroundColor: getSeatColor() }]}
        onPress={() => handleSeatPress(seat.number)}
        disabled={seat.status === 'booked'}
      >
        <Ionicons 
          name={getSeatIcon()} 
          size={16} 
          color={seat.status === 'available' ? '#9CA3AF' : '#FFFFFF'} 
        />
        <Text style={[
          styles.seatNumber,
          { color: seat.status === 'available' ? '#4B5563' : '#FFFFFF' }
        ]}>
          {seat.number}
        </Text>
        <Text style={styles.serviceClassLabel} numberOfLines={1}>
          {seat.serviceClassName}
        </Text>
      </TouchableOpacity>
    );
  };

  const renderSeats = () => {
    const seatsPerRow = 4;
    const rows = Math.ceil(seats.length / seatsPerRow);
    const seatRows: React.ReactElement[] = [];

    for (let row = 0; row < rows; row++) {
      const rowSeats = seats.slice(row * seatsPerRow, (row + 1) * seatsPerRow);
      
      seatRows.push(
        <View key={row} style={styles.seatRow}>
          <View style={styles.seatColumn}>
            {rowSeats.slice(0, 2).map(seat => renderSeat(seat))}
          </View>
          <View style={styles.aisle} />
          <View style={styles.seatColumn}>
            {rowSeats.slice(2, 4).map(seat => renderSeat(seat))}
          </View>
        </View>
      );
    }

    return seatRows;
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#3B82F6" />
          <Text style={styles.loadingText}>Loading seats...</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={24} color="#1F2937" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Select Seats</Text>
        <View style={{ width: 24 }} />
      </View>

      {/* Route Info */}
      <View style={styles.routeCard}>
        <View style={styles.routeHeader}>
          <Text style={styles.routeText}>
            {searchParams.from} → {searchParams.to}
          </Text>
          <Text style={styles.busInfo}>{routeData.bus.plateNumber}</Text>
        </View>
        {serviceClasses.length > 0 && (
          <>
            <Text style={styles.classListHeading}>Available class fares for this trip</Text>
            <View style={styles.classList}>
              {serviceClasses.map((serviceClass) => (
                <Text key={serviceClass.id || serviceClass.name} style={styles.classItem}>
                  {serviceClass.name}: UGX {calculateClassSegmentFare(
                    Number(routeData.price || 0),
                    Number(routeData.baseRouteFare || routeData.price || 0),
                    serviceClass.fullRouteFare
                  ).toLocaleString()} per ticket
                </Text>
              ))}
            </View>
          </>
        )}
        <View style={styles.selectionInfo}>
          <View>
            <Text style={styles.selectionText}>Selected tickets</Text>
            <Text style={styles.selectionText}>{selectedSeats.length} / {passengers}</Text>
          </View>
          <View style={styles.totalPrice}>
            <Text style={styles.selectionText}>Total ticket price</Text>
            <Text style={styles.priceText}>
              UGX {selectedSeats.reduce((total, seatNumber) => total + getSeatFare(seatNumber), 0).toLocaleString()}
            </Text>
          </View>
        </View>
      </View>

      {!!availabilityError && (
        <View style={styles.availabilityError}>
          <Text style={styles.availabilityErrorText}>{availabilityError}</Text>
          <TouchableOpacity onPress={initializeSeats}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView style={styles.scrollView}>
        {/* Legend */}
        <View style={styles.legend}>
          <View style={styles.legendItem}>
            <View style={[styles.legendBox, { backgroundColor: '#E5E7EB' }]} />
            <Text style={styles.legendText}>Available</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendBox, { backgroundColor: '#10B981' }]} />
            <Text style={styles.legendText}>Selected</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendBox, { backgroundColor: '#EF4444' }]} />
            <Text style={styles.legendText}>Booked</Text>
          </View>
        </View>

        {/* Driver Section */}
        <View style={styles.driverSection}>
          <Ionicons name="car-sport" size={24} color="#6B7280" />
          <Text style={styles.driverText}>Driver</Text>
        </View>

        {/* Seats Grid */}
        <View style={styles.seatsContainer}>
          {renderSeats()}
        </View>

        {/* Selected Seats Summary */}
        {selectedSeats.length > 0 && (
          <View style={styles.summaryCard}>
            <Text style={styles.summaryTitle}>Selected tickets and class</Text>
            {selectedSeats.map((seatNumber, index) => {
              const seat = seats.find((item) => item.number === seatNumber);
              return (
                <View key={seatNumber} style={styles.summaryRow}>
                  <View>
                    <Text style={styles.summarySeat}>Ticket {index + 1} · Seat {seatNumber}</Text>
                    <Text style={styles.summaryClassLabel}>Ticket class</Text>
                    <Text style={styles.summaryClass}>{seat?.serviceClassName || 'Standard'}</Text>
                  </View>
                  <View style={styles.summaryFare}>
                    <Text style={styles.summaryPrice}>UGX {getSeatFare(seatNumber).toLocaleString()}</Text>
                    <Text style={styles.summaryFareLabel}>per ticket</Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Continue Button */}
      <View style={styles.footer}>
        <TouchableOpacity
          style={[
            styles.continueButton,
            selectedSeats.length !== passengers && styles.continueButtonDisabled
          ]}
          onPress={handleContinue}
          disabled={selectedSeats.length !== passengers}
        >
          <Text style={styles.continueButtonText}>
            Continue to Payment
          </Text>
          <Ionicons name="arrow-forward" size={20} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F9FAFB',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#6B7280',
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
  routeCard: {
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
  routeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  classList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  classListHeading: {
    fontSize: 12,
    fontWeight: '600',
    color: '#4B5563',
    marginBottom: 8,
  },
  classItem: {
    overflow: 'hidden',
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    color: '#1D4ED8',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  routeText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
  },
  busInfo: {
    fontSize: 14,
    color: '#6B7280',
  },
  selectionInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  totalPrice: {
    alignItems: 'flex-end',
  },
  selectionText: {
    fontSize: 14,
    color: '#6B7280',
  },
  priceText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#3B82F6',
  },
  scrollView: {
    flex: 1,
  },
  legend: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 20,
    paddingVertical: 16,
    backgroundColor: '#FFFFFF',
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 12,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendBox: {
    width: 20,
    height: 20,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 12,
    color: '#6B7280',
  },
  driverSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 16,
    marginHorizontal: 20,
    marginTop: 16,
    backgroundColor: '#F3F4F6',
    borderRadius: 8,
  },
  driverText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6B7280',
  },
  seatsContainer: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  seatRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  seatColumn: {
    flexDirection: 'row',
    gap: 8,
  },
  aisle: {
    width: 40,
  },
  seat: {
    width: 50,
    height: 50,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  seatNumber: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  serviceClassLabel: {
    maxWidth: 46,
    fontSize: 8,
    color: '#4B5563',
  },
  availabilityError: {
    marginHorizontal: 20,
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  availabilityErrorText: {
    flex: 1,
    color: '#B91C1C',
    fontSize: 13,
  },
  retryText: {
    color: '#1D4ED8',
    fontWeight: '600',
    marginLeft: 12,
  },
  summaryCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    marginHorizontal: 20,
    marginTop: 16,
    marginBottom: 24,
    borderRadius: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#10B981',
  },
  summaryTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 8,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  summarySeat: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
  },
  summaryClassLabel: {
    marginTop: 4,
    fontSize: 12,
    color: '#6B7280',
  },
  summaryClass: {
    fontSize: 15,
    fontWeight: '700',
    color: '#047857',
  },
  summaryFare: {
    alignItems: 'flex-end',
  },
  summaryPrice: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1F2937',
  },
  summaryFareLabel: {
    fontSize: 11,
    color: '#6B7280',
  },
  footer: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
  },
  continueButton: {
    backgroundColor: '#3B82F6',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 16,
    borderRadius: 12,
  },
  continueButtonDisabled: {
    backgroundColor: '#9CA3AF',
  },
  continueButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
});