'use client';
import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createBooking } from '../../lib/api';
import { createBookingPaymentUrl } from '@/lib/bookingPaymentNavigation';
import { useAuth } from '@/contexts/AuthContext';
import { useNotificationService } from '@/lib/notificationService';
import StopSelector, { type FareCalculationStatus } from './StopSelector';
import {
  calculateServiceClassFare,
  RouteServiceClassOption,
} from '@/lib/routeServiceClassPricing';

type Props = {
  routeId: string;
  price: number;
  selectedSeats?: string[];
  defaultTravelDate?: string;
  onSuccess?: (booking: any) => void;
  returnTo?: string;
  routeOrigin?: string;
  routeDestination?: string;
  serviceClasses?: RouteServiceClassOption[];
};

export default function BookingForm({
  routeId,
  price,
  selectedSeats = [],
  defaultTravelDate,
  onSuccess,
  returnTo,
  routeOrigin,
  routeDestination,
  serviceClasses = [],
}: Props) {
  const [travelDate, setTravelDate] = useState(defaultTravelDate || '');
  const [passengerDetails, setPassengerDetails] = useState<Array<{name: string, phone: string}>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showConfirmation, setShowConfirmation] = useState(false);
  
  // Route stops state
  const [boardingStop, setBoardingStop] = useState<string>('');
  const [alightingStop, setAlightingStop] = useState<string>('');
  const [dynamicPrice, setDynamicPrice] = useState<number>(price);
  const [fareStatus, setFareStatus] = useState<FareCalculationStatus>('idle');
  
  const { user, isAuthenticated } = useAuth();
  const notificationService = useNotificationService();
  const router = useRouter();
  const hasPartialJourney = Boolean(boardingStop) !== Boolean(alightingStop);
  const hasCompleteJourney = Boolean(boardingStop && alightingStop);
  const journeyFareReady = !boardingStop && !alightingStop
    || (hasCompleteJourney && fareStatus === 'ready' && dynamicPrice > 0);
  const baseSegmentFare = boardingStop && alightingStop
    ? (fareStatus === 'ready' ? dynamicPrice : 0)
    : boardingStop || alightingStop ? 0 : price;

  const getServiceClassForSeat = (seatNumber: string) =>
    serviceClasses.find((serviceClass) => serviceClass.seatNumbers.includes(seatNumber));

  const getSeatFare = (seatNumber: string) => {
    const serviceClass = getServiceClassForSeat(seatNumber);
    return serviceClass
      ? calculateServiceClassFare(baseSegmentFare, price, serviceClass.fullRouteFare)
      : baseSegmentFare;
  };

  const selectedServiceClass = selectedSeats.length > 0
    ? getServiceClassForSeat(selectedSeats[0])
    : serviceClasses[0];
  const journeyFare = selectedSeats.length > 0
    ? getSeatFare(selectedSeats[0])
    : selectedServiceClass
      ? calculateServiceClassFare(baseSegmentFare, price, selectedServiceClass.fullRouteFare)
      : baseSegmentFare;
  const fareStatusMessage = hasPartialJourney
    ? 'Select both journey stops'
    : fareStatus === 'error'
      ? 'Fare unavailable'
      : 'Calculating fare...';

  // Initialize passenger details when seats change
  React.useEffect(() => {
    if (selectedSeats.length > 0) {
      setPassengerDetails(selectedSeats.map((_, index) => ({
        name: index === 0 ? `${user?.firstName || ''} ${user?.lastName || ''}`.trim() : '',
        phone: index === 0 ? user?.phone || '' : ''
      })));
    }
  }, [selectedSeats, user]);

  // Update travel date when default changes
  React.useEffect(() => {
    if (defaultTravelDate && !travelDate) {
      setTravelDate(defaultTravelDate);
    }
  }, [defaultTravelDate, travelDate]);

  const calculateTotal = () => {
    return selectedSeats.reduce((total, seatNumber) => total + getSeatFare(seatNumber), 0);
  };

  const handleStopsSelected = useCallback((
    boarding: string,
    alighting: string,
    calculatedPrice: number,
    status: FareCalculationStatus
  ) => {
    setBoardingStop(boarding);
    setAlightingStop(alighting);
    setDynamicPrice(calculatedPrice);
    setFareStatus(status);
    setShowConfirmation(false);
  }, []);

  const buildPassengers = () => selectedSeats.map((seatNumber, index) => ({
    firstName: passengerDetails[index].name.split(' ')[0] || passengerDetails[index].name,
    lastName: passengerDetails[index].name.split(' ').slice(1).join(' ') || '',
    phone: passengerDetails[index].phone || user?.phone || ''
  }));

  const validateBookingData = (): string | null => {
    if (!isAuthenticated) {
      return 'Please sign in to make a booking';
    }

    if (selectedSeats.length === 0 || !travelDate) {
      return 'Please select at least one seat and choose your travel date';
    }

    if (Boolean(boardingStop) !== Boolean(alightingStop)) {
      return 'Please select both a boarding point and a destination point';
    }

    if (boardingStop && alightingStop && (fareStatus !== 'ready' || dynamicPrice <= 0)) {
      return 'The fare for this journey is not available yet. Please try selecting the journey again.';
    }

    for (let i = 0; i < selectedSeats.length; i++) {
      if (!passengerDetails[i]?.name.trim()) {
        return `Please enter passenger name for seat ${selectedSeats[i]}`;
      }
    }

    return null;
  };

  function reviewBooking(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const validationError = validateBookingData();
    if (validationError) {
      setError(validationError);
      return;
    }
    setShowConfirmation(true);
  }

  async function confirmBooking() {
    setError(null);
    const validationError = validateBookingData();
    if (validationError) {
      setError(validationError);
      setShowConfirmation(false);
      return;
    }

    setLoading(true);
    try {
      const passengers = buildPassengers();
      const seatClassIds: Record<string, string> = {};
      for (const seatNumber of selectedSeats) {
        const serviceClass = getServiceClassForSeat(seatNumber);
        if (serviceClass?.id) {
          seatClassIds[seatNumber] = serviceClass.id;
        }
      }

      const payload = {
        routeId,
        seatNumbers: selectedSeats,
        seatClassIds,
        travelDate,
        passengers,
        ...(boardingStop && alightingStop && {
          boardingStop,
          alightingStop
        })
      };

      const result = await createBooking(localStorage.getItem('token'), payload);
      
      // Show success notifications
      const routeDetails = boardingStop && alightingStop 
        ? `${boardingStop} → ${alightingStop}` 
        : `${routeOrigin || 'Origin'} → ${routeDestination || 'Destination'}`;
      
      // Handle API response - it returns an object with bookings array and summary
      const primaryBooking = result.bookings ? result.bookings[0] : result;
      const bookingId = primaryBooking?.id;
      if (typeof bookingId !== 'string' || !bookingId) {
        throw new Error('The booking service did not return a booking ID.');
      }
      
      notificationService.onBookingCreated(bookingId, routeDetails);
      
      if (onSuccess) onSuccess(result);

      const bookingIds: string[] = Array.isArray(result.bookings)
        ? Array.from(new Set<string>(
            result.bookings
              .map((booking: { id?: string }) => booking.id)
              .filter((id: string | undefined): id is string => Boolean(id))
          ))
        : [];
      router.push(createBookingPaymentUrl(
        bookingIds.length > 1 ? bookingIds : [bookingId],
        returnTo,
      ));
    } catch (err: any) {
      setError(err?.response?.data?.error || err.message || 'Booking failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      {!isAuthenticated && (
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
          <div className="text-yellow-800 text-sm">
            <strong>Note:</strong> You need to sign in to make a booking.
          </div>
          <div className="mt-3 space-x-3">
            <Link href="/login" className="btn-primary inline-block">
              Sign In
            </Link>
            <Link href="/register" className="btn-outline inline-block">
              Register
            </Link>
          </div>
        </div>
      )}
      
      {isAuthenticated && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <div className="text-blue-800 text-sm">
            <strong>Booking as:</strong> {user?.firstName} {user?.lastName} ({user?.email})
          </div>
        </div>
      )}
      
      <form onSubmit={reviewBooking} className="space-y-6">
        {/* Travel Date */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            Travel Date
          </label>
          <input 
            type="date" 
            value={travelDate} 
            onChange={(e) => {
              setTravelDate(e.target.value);
              setShowConfirmation(false);
            }} 
            className="form-input w-full"
            min={new Date().toISOString().split('T')[0]}
            required
          />
        </div>

        {/* Route Stops Selection - Always Visible */}
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-4">
            Select Boarding and Destination Points
          </label>
          
          <StopSelector
            routeId={routeId}
            onStopsSelected={handleStopsSelected}
          />
          
          {boardingStop && alightingStop && (
            <div className="mt-4 bg-green-50 border border-green-200 rounded-lg p-4">
              <h4 className="font-medium text-green-800 mb-2">✅ Journey Selected</h4>
              <div className="text-sm text-green-700 space-y-1">
                <p><span className="font-medium">From:</span> {boardingStop}</p>
                <p><span className="font-medium">To:</span> {alightingStop}</p>
                <p><span className="font-medium">
                  Price per seat{selectedServiceClass ? ` (${selectedServiceClass.name})` : ''}:
                </span>{' '}
                  {journeyFareReady ? `UGX ${journeyFare.toLocaleString()}` : fareStatusMessage}
                  {journeyFareReady && journeyFare !== price && (
                    <span className="text-green-600 ml-2">
                      (Full-route fare: UGX {selectedServiceClass?.fullRouteFare.toLocaleString() || price.toLocaleString()})
                    </span>
                  )}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Selected Seats Summary */}
        {selectedSeats.length > 0 && (
          <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
            <h4 className="text-sm font-medium text-gray-700 mb-3">
              Selected tickets ({selectedSeats.length})
            </h4>
            <div className="space-y-2">
              {selectedSeats.map((seat, index) => {
                const serviceClass = getServiceClassForSeat(seat);
                return (
                  <div key={seat} className="flex items-center justify-between gap-3 rounded-md border border-gray-200 bg-white px-3 py-2">
                    <div>
                      <p className="text-sm font-medium text-gray-900">Ticket {index + 1} · Seat {seat}</p>
                      <p className="text-sm text-gray-600">
                        Ticket class: <span className="font-semibold text-gray-900">{serviceClass?.name || 'Standard'}</span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-semibold text-gray-900">
                        {journeyFareReady ? `UGX ${getSeatFare(seat).toLocaleString()}` : fareStatusMessage}
                      </p>
                      <p className="text-xs text-gray-500">per ticket</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Passenger Details */}
        {selectedSeats.length > 0 && (
          <div className="space-y-4">
            <h4 className="text-lg font-medium text-gray-900">
              Passenger Details ({selectedSeats.length} {selectedSeats.length === 1 ? 'passenger' : 'passengers'})
            </h4>
            
            {selectedSeats.map((seat, index) => (
              <div key={seat} className="bg-white border border-gray-200 rounded-lg p-4">
                <div className="flex items-center justify-between mb-3">
                  <h5 className="text-sm font-medium text-gray-700">
                    Passenger {index + 1} - Seat {seat} · {getServiceClassForSeat(seat)?.name || 'Standard'}
                  </h5>
                  {index === 0 && (
                    <span className="text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded-full">
                      Primary (You)
                    </span>
                  )}
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm text-gray-600 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      value={passengerDetails[index]?.name || ''}
                      onChange={(e) => {
                        const newDetails = [...passengerDetails];
                        newDetails[index] = { ...newDetails[index], name: e.target.value };
                        setPassengerDetails(newDetails);
                        setShowConfirmation(false);
                      }}
                      className="form-input w-full"
                      placeholder="Enter passenger name"
                      required
                    />
                  </div>
                  
                  <div>
                    <label className="block text-sm text-gray-600 mb-1">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      value={passengerDetails[index]?.phone || ''}
                      onChange={(e) => {
                        const newDetails = [...passengerDetails];
                        newDetails[index] = { ...newDetails[index], phone: e.target.value };
                        setPassengerDetails(newDetails);
                        setShowConfirmation(false);
                      }}
                      className="form-input w-full"
                      placeholder="Phone number (optional)"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Price Summary */}
        {selectedSeats.length > 0 && (
          <div className="bg-gray-50 rounded-lg p-4">
            <h4 className="text-sm font-medium text-gray-700 mb-3">Booking Summary</h4>
            <div className="space-y-2">
              {selectedSeats.map((seat, index) => (
                <div key={seat} className="flex justify-between items-center text-sm">
                  <span className="text-gray-600">
                    Seat {seat} · {getServiceClassForSeat(seat)?.name || 'Standard'} - {passengerDetails[index]?.name || 'Passenger ' + (index + 1)}
                  </span>
                  <span className="font-medium">
                    {journeyFareReady ? `UGX ${getSeatFare(seat).toLocaleString()}` : fareStatusMessage}
                    {journeyFareReady && getSeatFare(seat) !== price && (
                      <span className="text-green-600 text-xs ml-1">
                        (Class full-route: UGX {getServiceClassForSeat(seat)?.fullRouteFare.toLocaleString() || price.toLocaleString()})
                      </span>
                    )}
                  </span>
                </div>
              ))}
              <div className="border-t border-gray-300 pt-2 mt-2">
                <div className="flex justify-between items-center">
                  <span className="font-medium text-gray-900">
                    Total ({selectedSeats.length} {selectedSeats.length === 1 ? 'seat' : 'seats'})
                  </span>
                  <span className="text-lg font-semibold text-gray-900">
                    {journeyFareReady ? `UGX ${calculateTotal().toLocaleString()}` : fareStatusMessage}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4">
            <div className="text-red-800 text-sm">{error}</div>
          </div>
        )}

        {showConfirmation && (
          <div className="rounded-xl border border-[#b9e6d8] bg-[#f2fbf7] p-5 space-y-4">
            <h4 className="text-lg font-semibold text-[#11614e]">Booking Confirmation</h4>
            <p className="text-sm text-[#2f6f61]">
              Please review your trip details before we place this booking and continue to payment.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
              <p><span className="font-medium">Journey:</span> {boardingStop || routeOrigin || 'Origin'} to {alightingStop || routeDestination || 'Destination'}</p>
              <p><span className="font-medium">Travel Date:</span> {travelDate}</p>
              <p><span className="font-medium">Seats:</span> {selectedSeats.join(', ')}</p>
              <p><span className="font-medium">Total:</span> UGX {calculateTotal().toLocaleString()}</p>
            </div>

            <div className="space-y-2">
              {selectedSeats.map((seat, index) => (
                <div key={`confirm-${seat}`} className="text-sm text-[#315d56]">
                  Seat {seat} · {getServiceClassForSeat(seat)?.name || 'Standard'} · UGX {getSeatFare(seat).toLocaleString()}: {passengerDetails[index]?.name || `Passenger ${index + 1}`}
                </div>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                className="btn-outline w-full"
                onClick={() => setShowConfirmation(false)}
                disabled={loading}
              >
                Edit Details
              </button>
              <button
                type="button"
                className="btn-primary w-full"
                onClick={confirmBooking}
                disabled={loading}
              >
                {loading ? 'Confirming Booking...' : 'Confirm and Proceed to Payment'}
              </button>
            </div>
          </div>
        )}

        <button 
          type="submit"
          disabled={
            loading || !isAuthenticated || selectedSeats.length === 0 || !travelDate ||
            hasPartialJourney || !journeyFareReady
          }
          className="btn-primary w-full text-lg"
        >
          {selectedSeats.length > 0 ? (
            journeyFareReady
              ? `Review Booking Details - UGX ${calculateTotal().toLocaleString()}`
              : `Review Booking Details - ${fareStatusMessage}`
          ) : (
            'Select Seats to Continue'
          )}
        </button>
      </form>
    </div>
  );
}
