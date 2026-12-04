import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  Linking,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import DateTimePicker from '@react-native-community/datetimepicker';
import { addDays, format } from 'date-fns';
import { customerCommunicationsApi, routesApi } from '../../services/api';
import { openWhatsAppSupport, type CustomerCommunicationInfo } from '../../services/customerCommunications';

const UGANDA_CITIES = [
  'Kampala', 'Entebbe', 'Jinja', 'Mbale', 'Gulu', 'Mbarara',
  'Fort Portal', 'Masaka', 'Kasese', 'Lira', 'Soroti', 'Arua',
  'Kabale', 'Hoima', 'Tororo', 'Kitgum', 'Moroto', 'Bushenyi'
];

const webDateInputStyle: React.CSSProperties = {
  width: '100%',
  padding: '14px 16px',
  border: '1px solid #D1D5DB',
  borderRadius: 12,
  backgroundColor: '#F9FAFB',
  color: '#1F2937',
  fontSize: 16,
};

export default function HomeScreen({ navigation }: any) {
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [departureDate, setDepartureDate] = useState(new Date());
  const [returnDate, setReturnDate] = useState(addDays(new Date(), 1));
  const [datePickerTarget, setDatePickerTarget] = useState<'departure' | 'return' | null>(null);
  const [tripType, setTripType] = useState<'one-way' | 'return'>('one-way');
  const [passengers, setPassengers] = useState(1);
  const [showFromSuggestions, setShowFromSuggestions] = useState(false);
  const [showToSuggestions, setShowToSuggestions] = useState(false);
  const [fromError, setFromError] = useState('');
  const [toError, setToError] = useState('');
  const [allRoutes, setAllRoutes] = useState<any[]>([]);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [supportInfo, setSupportInfo] = useState<CustomerCommunicationInfo | null>(null);

  useEffect(() => {
    customerCommunicationsApi.getPublic()
      .then((response) => setSupportInfo(response.data))
      .catch((error) => console.error('Unable to load customer support settings:', error));

    setRoutesLoading(true);
    routesApi.getAllRoutes()
      .then(res => {
        const payload = res?.data;
        const normalizedRoutes = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.routes)
            ? payload.routes
            : [];
        setAllRoutes(normalizedRoutes);
      })
      .catch(() => {})
      .finally(() => setRoutesLoading(false));
  }, []);

  const getFilteredCities = (query: string, exclude?: string) => {
    if (!query) return UGANDA_CITIES.filter(city => city !== exclude);
    return UGANDA_CITIES.filter(
      city => city.toLowerCase().includes(query.toLowerCase()) && city !== exclude
    );
  };

  const handleFromLocationChange = (text: string) => {
    setFromLocation(text);
    setFromError('');
    setShowFromSuggestions(text.length > 0);
  };

  const handleToLocationChange = (text: string) => {
    setToLocation(text);
    setToError('');
    setShowToSuggestions(text.length > 0);
  };

  const selectFromCity = (city: string) => {
    setFromLocation(city);
    setShowFromSuggestions(false);
    setFromError('');
  };

  const selectToCity = (city: string) => {
    setToLocation(city);
    setShowToSuggestions(false);
    setToError('');
  };

  const handleDateChange = (event: any, selectedDate?: Date) => {
    const target = datePickerTarget;
    setDatePickerTarget(null);
    if (selectedDate) {
      if (target === 'departure') {
        setDepartureDate(selectedDate);
        if (returnDate <= selectedDate) {
          setReturnDate(addDays(selectedDate, 1));
        }
      } else if (target === 'return') {
        setReturnDate(selectedDate);
      }
    }
  };

  const handleWebDateChange = (target: 'departure' | 'return', value: string) => {
    const [year, month, day] = value.split('-').map(Number);
    if (!year || !month || !day) return;
    const selectedDate = new Date(year, month - 1, day, 12);
    if (target === 'departure') {
      setDepartureDate(selectedDate);
      if (returnDate <= selectedDate) setReturnDate(addDays(selectedDate, 1));
    } else {
      setReturnDate(selectedDate);
    }
  };

  const handleSearchRoutes = () => {
    const trimmedFrom = fromLocation.trim();
    const trimmedTo = toLocation.trim();
    
    let hasError = false;
    
    if (!trimmedFrom) {
      setFromError('Please enter departure location');
      hasError = true;
    }
    
    if (!trimmedTo) {
      setToError('Please enter destination location');
      hasError = true;
    }

    if (trimmedFrom && trimmedTo && trimmedFrom.toLowerCase() === trimmedTo.toLowerCase()) {
      setToError('Destination must be different from departure');
      hasError = true;
    }

    if (tripType === 'return' && returnDate <= departureDate) {
      Alert.alert('Invalid return date', 'Choose a return date after your outbound date.');
      hasError = true;
    }
    
    if (hasError) return;

    navigation.navigate('Search', {
      from: trimmedFrom,
      to: trimmedTo,
      date: departureDate.toISOString(),
      passengers,
      ...(tripType === 'return' && {
        tripContext: {
          journeyType: 'return',
          leg: 'outbound',
          returnDate: returnDate.toISOString(),
        },
      }),
    });
  };

  const incrementPassengers = () => {
    if (passengers < 8) {
      setPassengers(passengers + 1);
    }
  };

  const decrementPassengers = () => {
    if (passengers > 1) {
      setPassengers(passengers - 1);
    }
  };

  const swapLocations = () => {
    const temp = fromLocation;
    setFromLocation(toLocation);
    setToLocation(temp);
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.scrollContainer}>
        <View style={styles.header}>
          <Text style={styles.title}>Find Your Journey</Text>
          <Text style={styles.subtitle}>Book bus tickets across Uganda</Text>
        </View>

        <View style={styles.searchCard}>
          <View style={styles.locationContainer}>
            <View style={styles.inputGroup}>
              <View style={[styles.locationInput, fromError && styles.inputError]}>
                <Ionicons name="location-outline" size={20} color={fromError ? "#EF4444" : "#3B82F6"} />
                <TextInput
                  style={styles.input}
                  placeholder="From (e.g., Kampala)"
                  placeholderTextColor="#9CA3AF"
                  value={fromLocation}
                  onChangeText={handleFromLocationChange}
                  onFocus={() => setShowFromSuggestions(true)}
                  autoCapitalize="words"
                />
              </View>
              {fromError ? (
                <Text style={styles.errorText}>{fromError}</Text>
              ) : null}
              {showFromSuggestions && fromLocation.length > 0 && (
                <View style={styles.suggestionsContainer}>
                  {getFilteredCities(fromLocation, toLocation).slice(0, 5).map((city) => (
                    <TouchableOpacity
                      key={city}
                      style={styles.suggestionItem}
                      onPress={() => selectFromCity(city)}
                    >
                      <Ionicons name="location-outline" size={16} color="#6B7280" />
                      <Text style={styles.suggestionText}>{city}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            <TouchableOpacity style={styles.swapButton} onPress={swapLocations}>
              <Ionicons name="swap-vertical" size={24} color="#6B7280" />
            </TouchableOpacity>

            <View style={styles.inputGroup}>
              <View style={[styles.locationInput, toError && styles.inputError]}>
                <Ionicons name="location" size={20} color={toError ? "#EF4444" : "#EF4444"} />
                <TextInput
                  style={styles.input}
                  placeholder="To (e.g., Mbale)"
                  placeholderTextColor="#9CA3AF"
                  value={toLocation}
                  onChangeText={handleToLocationChange}
                  onFocus={() => setShowToSuggestions(true)}
                  autoCapitalize="words"
                />
              </View>
              {toError ? (
                <Text style={styles.errorText}>{toError}</Text>
              ) : null}
              {showToSuggestions && toLocation.length > 0 && (
                <View style={styles.suggestionsContainer}>
                  {getFilteredCities(toLocation, fromLocation).slice(0, 5).map((city) => (
                    <TouchableOpacity
                      key={city}
                      style={styles.suggestionItem}
                      onPress={() => selectToCity(city)}
                    >
                      <Ionicons name="location" size={16} color="#6B7280" />
                      <Text style={styles.suggestionText}>{city}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>
          </View>

          <View style={styles.tripTypeRow}>
            {(['one-way', 'return'] as const).map((type) => (
              <TouchableOpacity
                key={type}
                style={[styles.tripTypeButton, tripType === type && styles.tripTypeButtonSelected]}
                onPress={() => setTripType(type)}
              >
                <Text style={[styles.tripTypeText, tripType === type && styles.tripTypeTextSelected]}>
                  {type === 'one-way' ? 'One way' : 'Return'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.row}>
            {Platform.OS === 'web' ? (
              <View style={[styles.inputGroup, styles.dateInput]}>
                <Text style={styles.inputLabel}>Departure</Text>
                <input
                  type="date"
                  aria-label="Departure date"
                  value={format(departureDate, 'yyyy-MM-dd')}
                  min={format(new Date(), 'yyyy-MM-dd')}
                  onChange={(event) => handleWebDateChange('departure', event.currentTarget.value)}
                  style={webDateInputStyle}
                />
              </View>
            ) : (
              <TouchableOpacity
                style={[styles.inputGroup, styles.dateInput]}
                onPress={() => setDatePickerTarget('departure')}
              >
                <Text style={styles.inputLabel}>Departure</Text>
                <View style={styles.inputWithIcon}>
                  <Ionicons name="calendar-outline" size={20} color="#6B7280" />
                  <Text style={styles.dateText}>{format(departureDate, 'MMM dd, yyyy')}</Text>
                </View>
              </TouchableOpacity>
            )}

            {tripType === 'return' ? (
              Platform.OS === 'web' ? (
                <View style={[styles.inputGroup, styles.dateInput, styles.returnDateInput]}>
                  <Text style={styles.inputLabel}>Return</Text>
                  <input
                    type="date"
                    aria-label="Return date"
                    value={format(returnDate, 'yyyy-MM-dd')}
                    min={format(addDays(departureDate, 1), 'yyyy-MM-dd')}
                    onChange={(event) => handleWebDateChange('return', event.currentTarget.value)}
                    style={webDateInputStyle}
                  />
                </View>
              ) : (
                <TouchableOpacity
                  style={[styles.inputGroup, styles.dateInput, styles.returnDateInput]}
                  onPress={() => setDatePickerTarget('return')}
                >
                  <Text style={styles.inputLabel}>Return</Text>
                  <View style={styles.inputWithIcon}>
                    <Ionicons name="calendar-outline" size={20} color="#6B7280" />
                    <Text style={styles.dateText}>{format(returnDate, 'MMM dd, yyyy')}</Text>
                  </View>
                </TouchableOpacity>
              )
            ) : (
              <View style={[styles.inputGroup, styles.passengerInput]}>
                <Text style={styles.inputLabel}>Passengers</Text>
                <View style={styles.passengerControls}>
                  <TouchableOpacity
                    style={[styles.passengerButton, passengers <= 1 && styles.disabledButton]}
                    onPress={decrementPassengers}
                    disabled={passengers <= 1}
                  >
                    <Ionicons name="remove" size={20} color={passengers <= 1 ? '#D1D5DB' : '#3B82F6'} />
                  </TouchableOpacity>
                  <Text style={styles.passengerCount}>{passengers}</Text>
                  <TouchableOpacity
                    style={[styles.passengerButton, passengers >= 8 && styles.disabledButton]}
                    onPress={incrementPassengers}
                    disabled={passengers >= 8}
                  >
                    <Ionicons name="add" size={20} color={passengers >= 8 ? '#D1D5DB' : '#3B82F6'} />
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          {tripType === 'return' && (
            <View style={styles.passengerRow}>
              <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Passengers</Text>
              <View style={styles.passengerControls}>
                <TouchableOpacity
                  style={[styles.passengerButton, passengers <= 1 && styles.disabledButton]}
                  onPress={decrementPassengers}
                  disabled={passengers <= 1}
                >
                  <Ionicons name="remove" size={20} color={passengers <= 1 ? '#D1D5DB' : '#3B82F6'} />
                </TouchableOpacity>
                <Text style={styles.passengerCount}>{passengers}</Text>
                <TouchableOpacity
                  style={[styles.passengerButton, passengers >= 8 && styles.disabledButton]}
                  onPress={incrementPassengers}
                  disabled={passengers >= 8}
                >
                  <Ionicons name="add" size={20} color={passengers >= 8 ? '#D1D5DB' : '#3B82F6'} />
                </TouchableOpacity>
              </View>
              </View>
            </View>
          )}

          <TouchableOpacity style={styles.searchButton} onPress={handleSearchRoutes}>
            <Ionicons name="search" size={20} color="#FFFFFF" />
            <Text style={styles.searchButtonText}>Search Routes</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.quickActions}>
          <Text style={styles.sectionTitle}>Quick Actions</Text>
          <View style={styles.actionGrid}>
            <TouchableOpacity 
              style={styles.actionCard}
              onPress={() => navigation.navigate('Bookings')}
            >
              <Ionicons name="receipt-outline" size={32} color="#3B82F6" />
              <Text style={styles.actionText}>My Tickets</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.actionCard}
              onPress={() => navigation.navigate('Bookings')}
            >
              <Ionicons name="time-outline" size={32} color="#10B981" />
              <Text style={styles.actionText}>Recent Trips</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.actionCard}
              onPress={() => {
                const contactOptions: Array<{ text: string; onPress?: () => void }> = [];
                if (supportInfo?.whatsappNumber) {
                  contactOptions.push({
                    text: 'WhatsApp',
                    onPress: () => openWhatsAppSupport(
                      supportInfo.whatsappNumber,
                      'Hello TransConnect, I need help with my travel booking.',
                    ).catch((error) => Alert.alert('Unable to open WhatsApp', error.message)),
                  });
                }
                if (supportInfo?.supportPhone) {
                  contactOptions.push({
                    text: 'Call',
                    onPress: () => Linking.openURL(`tel:${supportInfo.supportPhone.replace(/[^\d+]/g, '')}`),
                  });
                }
                if (supportInfo?.supportEmail) {
                  contactOptions.push({
                    text: 'Email',
                    onPress: () => Linking.openURL(`mailto:${supportInfo.supportEmail}`),
                  });
                }
                Alert.alert(
                  'Help & Support',
                  [
                    supportInfo?.supportPhone ? `Phone: ${supportInfo.supportPhone}` : '',
                    supportInfo?.supportEmail ? `Email: ${supportInfo.supportEmail}` : '',
                    supportInfo?.supportHours ? `Hours: ${supportInfo.supportHours}` : '',
                  ].filter(Boolean).join('\n') || 'Contact options are not available right now.',
                  [...contactOptions, { text: 'Close', style: 'cancel' }]
                );
              }}
            >
              <Ionicons name={supportInfo?.whatsappNumber ? 'logo-whatsapp' : 'help-circle-outline'} size={32} color="#10B981" />
              <Text style={styles.actionText}>{supportInfo?.whatsappNumber ? 'WhatsApp Support' : 'Support'}</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              style={styles.actionCard}
              onPress={() => {
                Alert.alert(
                  'Special Offers',
                  '🎉 Coming Soon!\n\nStay tuned for exclusive discounts and promotional offers for TransConnect users.',
                  [{ text: 'OK' }]
                );
              }}
            >
              <Ionicons name="gift-outline" size={32} color="#EF4444" />
              <Text style={styles.actionText}>Offers</Text>
            </TouchableOpacity>
          </View>
        </View>

        {datePickerTarget && Platform.OS !== 'web' && (
          <DateTimePicker
            value={datePickerTarget === 'departure' ? departureDate : returnDate}
            mode="date"
            display="default"
            minimumDate={datePickerTarget === 'departure' ? new Date() : addDays(departureDate, 1)}
            onChange={handleDateChange}
          />
        )}

        {/* Browse All Routes */}
        <View style={styles.browseSection}>
          <Text style={styles.sectionTitle}>Available Routes</Text>
          <Text style={styles.browseSubtitle}>Tap a route to book directly</Text>
          {routesLoading ? (
            <ActivityIndicator size="small" color="#3B82F6" style={{ marginTop: 12 }} />
          ) : allRoutes.length === 0 ? (
            <Text style={styles.noRoutesText}>No routes available at the moment</Text>
          ) : (
            allRoutes.map((r: any) => (
              <TouchableOpacity
                key={r.id}
                style={styles.routeCard}
                onPress={() => navigation.navigate('Search', {
                  from: r.origin,
                  to: r.destination,
                  date: new Date().toISOString(),
                  passengers: 1,
                })}
              >
                <View style={styles.routeCardLeft}>
                  <View style={styles.routeOriginRow}>
                    <Ionicons name="location-outline" size={14} color="#3B82F6" />
                    <Text style={styles.routeCity} numberOfLines={1}>{r.origin}</Text>
                  </View>
                  <View style={styles.routeArrow}>
                    <Ionicons name="arrow-down" size={12} color="#9CA3AF" />
                  </View>
                  <View style={styles.routeOriginRow}>
                    <Ionicons name="location" size={14} color="#EF4444" />
                    <Text style={styles.routeCity} numberOfLines={1}>{r.destination}</Text>
                  </View>
                </View>
                <View style={styles.routeCardRight}>
                  <Text style={styles.routePrice}>UGX {(r.price || 0).toLocaleString()}</Text>
                  <Text style={styles.routeTime}>{r.departureTime || '--:--'}</Text>
                  <View style={styles.bookNowBadge}>
                    <Text style={styles.bookNowText}>Book</Text>
                  </View>
                </View>
              </TouchableOpacity>
            ))
          )}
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
    flexGrow: 1,
    padding: 20,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#1F2937',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: '#6B7280',
  },
  searchCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 20,
    marginBottom: 24,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
    elevation: 5,
  },
  locationContainer: {
    marginBottom: 16,
  },
  inputGroup: {
    marginBottom: 12,
  },
  locationInput: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: '#F9FAFB',
  },
  input: {
    flex: 1,
    marginLeft: 12,
    fontSize: 16,
    color: '#1F2937',
  },
  swapButton: {
    alignSelf: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 8,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  tripTypeRow: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 10,
    padding: 4,
    marginBottom: 16,
  },
  tripTypeButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 8,
  },
  tripTypeButtonSelected: {
    backgroundColor: '#FFFFFF',
    elevation: 1,
  },
  tripTypeText: {
    color: '#6B7280',
    fontSize: 14,
    fontWeight: '600',
  },
  tripTypeTextSelected: {
    color: '#2563EB',
  },
  passengerRow: {
    marginBottom: 20,
  },
  dateInput: {
    flex: 1,
    marginRight: 8,
  },
  returnDateInput: {
    marginLeft: 8,
    marginRight: 0,
  },
  inputWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: '#F9FAFB',
  },
  dateText: {
    marginLeft: 12,
    fontSize: 16,
    color: '#1F2937',
  },
  passengerInput: {
    flex: 1,
    marginLeft: 8,
  },
  inputLabel: {
    fontSize: 14,
    color: '#6B7280',
    marginBottom: 8,
  },
  passengerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: 12,
    paddingVertical: 12,
    backgroundColor: '#F9FAFB',
  },
  passengerButton: {
    padding: 8,
  },
  disabledButton: {
    opacity: 0.5,
  },
  passengerCount: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1F2937',
    marginHorizontal: 20,
  },
  searchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3B82F6',
    paddingVertical: 16,
    borderRadius: 12,
  },
  searchButtonText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
    marginLeft: 8,
  },
  inputError: {
    borderColor: '#EF4444',
    borderWidth: 1.5,
  },
  errorText: {
    color: '#EF4444',
    fontSize: 13,
    marginTop: 6,
    marginLeft: 4,
  },
  suggestionsContainer: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    marginTop: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
    zIndex: 1000,
    maxHeight: 200,
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  suggestionText: {
    fontSize: 15,
    color: '#1F2937',
    marginLeft: 12,
  },
  quickActions: {
    marginTop: 8,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 16,
  },
  actionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  actionCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 20,
    alignItems: 'center',
    width: '48%',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 1,
    },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 2,
  },
  actionText: {
    fontSize: 14,
    color: '#1F2937',
    fontWeight: '500',
    marginTop: 8,
    textAlign: 'center',
  },
  browseSection: {
    marginTop: 24,
    paddingBottom: 24,
  },
  browseSubtitle: {
    fontSize: 13,
    color: '#6B7280',
    marginBottom: 12,
  },
  noRoutesText: {
    color: '#9CA3AF',
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 16,
  },
  routeCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  routeCardLeft: {
    flex: 1,
  },
  routeOriginRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  routeArrow: {
    paddingLeft: 2,
    paddingVertical: 2,
  },
  routeCity: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1F2937',
    marginLeft: 4,
    flexShrink: 1,
  },
  routeCardRight: {
    alignItems: 'flex-end',
    marginLeft: 12,
  },
  routePrice: {
    fontSize: 14,
    fontWeight: '700',
    color: '#059669',
  },
  routeTime: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  bookNowBadge: {
    marginTop: 6,
    backgroundColor: '#3B82F6',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 6,
  },
  bookNowText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
});