'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AxiosError } from 'axios';
import { useAuth } from '@/contexts/AuthContext';
import { createReturnBookingOrder, fetchRouteById, fetchRoutes } from '@/lib/api';
import { resolveServiceClasses } from '@/lib/routeServiceClassPricing';
import SeatMap from './SeatMap';
import { StyledButton } from '@/components/styled';

type RouteDetails = Parameters<typeof resolveServiceClasses>[1] & {
  id: string;
  origin: string;
  destination: string;
  departureTime?: string | null;
  availability?: { bookedSeatNumbers?: Array<string | number> };
  serviceClasses?: Parameters<typeof resolveServiceClasses>[0];
};

type ReturnBooking = {
  id: string;
  legType: string | null;
  route: RouteDetails;
  travelDate: string;
  seatNumber: string;
  passengerFirstName: string;
  passengerLastName: string;
  totalAmount: number;
  qrCode?: string | null;
};

type ReturnBookingOrder = {
  order?: { id: string; totalAmount: number };
  bookings: ReturnBooking[];
};

type Props = {
  outboundRoute: RouteDetails;
  outboundTravelDate: string;
  outboundSelectedSeats: string[];
  outboundServiceClasses: ReturnType<typeof resolveServiceClasses>;
  returnDate: string;
};

export default function ReturnBookingPanel({
  outboundRoute,
  outboundTravelDate,
  outboundSelectedSeats,
  outboundServiceClasses,
  returnDate,
}: Props) {
  const router = useRouter();
  const { user, isAuthenticated } = useAuth();
  const [routes, setRoutes] = useState<RouteDetails[]>([]);
  const [returnRoute, setReturnRoute] = useState<RouteDetails | null>(null);
  const [bookedSeats, setBookedSeats] = useState<string[]>([]);
  const [selectedSeats, setSelectedSeats] = useState<string[]>([]);
  const [passengerNames, setPassengerNames] = useState<string[]>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setPassengerNames((current) =>
      outboundSelectedSeats.map((_, index) =>
        current[index] || (index === 0 && user ? `${user.firstName} ${user.lastName}`.trim() : '')
      )
    );
  }, [outboundSelectedSeats, user]);

  const searchReturnRoutes = async () => {
    setError('');
    if (outboundTravelDate >= returnDate) {
      setError('The return date must be after the outbound travel date. Update the outbound date to continue.');
      return;
    }
    setLoadingRoutes(true);
    setReturnRoute(null);
    setSelectedSeats([]);
    try {
      const availableRoutes = await fetchRoutes({
        origin: outboundRoute.destination,
        destination: outboundRoute.origin,
        travelDate: returnDate,
      });
      setRoutes(availableRoutes as RouteDetails[]);
      if (availableRoutes.length === 0) setError('No return services are available for this date.');
    } catch (searchError) {
      console.error('Unable to search return routes:', searchError);
      setError('We could not load return services. Please try again.');
    } finally {
      setLoadingRoutes(false);
    }
  };

  const selectReturnRoute = async (id: string) => {
    setError('');
    setLoadingRoutes(true);
    try {
      const details = await fetchRouteById(id, { travelDate: returnDate }) as RouteDetails;
      setReturnRoute(details);
      setBookedSeats(details.availability?.bookedSeatNumbers?.map(String) || []);
      setSelectedSeats([]);
    } catch (routeError) {
      console.error('Unable to load return route:', routeError);
      setError('We could not load this return service. Please choose another.');
    } finally {
      setLoadingRoutes(false);
    }
  };

  const returnServiceClasses = returnRoute
    ? resolveServiceClasses(returnRoute.serviceClasses, returnRoute)
    : [];
  const getSeatClassIds = (seats: string[], classes: typeof outboundServiceClasses) =>
    seats.reduce<Record<string, string>>((result, seat) => {
      const serviceClass = classes.find((item) => item.seatNumbers.includes(seat));
      if (serviceClass?.id) result[seat] = serviceClass.id;
      return result;
    }, {});

  const createOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (!isAuthenticated) {
      setError('Please sign in before confirming your return booking.');
      return;
    }
    if (outboundTravelDate >= returnDate) {
      setError('The return date must be after the outbound travel date.');
      return;
    }
    if (!returnRoute) {
      setError('Choose a return service before continuing.');
      return;
    }
    if (outboundSelectedSeats.length === 0 || selectedSeats.length !== outboundSelectedSeats.length) {
      setError('Select the same number of seats on both legs.');
      return;
    }
    if (passengerNames.length !== outboundSelectedSeats.length ||
        passengerNames.some((name) => !name.trim().split(/\s+/)[1])) {
      setError('Enter each passenger’s first and last name.');
      return;
    }

    setSubmitting(true);
    try {
      const passengers = passengerNames.map((name) => {
        const [firstName, ...lastName] = name.trim().split(/\s+/);
        return { firstName, lastName: lastName.join(' ') };
      });
      const result = await createReturnBookingOrder({
        outbound: {
          routeId: outboundRoute.id,
          seatNumbers: outboundSelectedSeats,
          seatClassIds: getSeatClassIds(outboundSelectedSeats, outboundServiceClasses),
          travelDate: outboundTravelDate,
          passengers,
        },
        return: {
          routeId: returnRoute.id,
          seatNumbers: selectedSeats,
          seatClassIds: getSeatClassIds(selectedSeats, returnServiceClasses),
          travelDate: returnDate,
          passengers,
        },
      }) as ReturnBookingOrder;
      const bookings = result.bookings || [];
      const outboundBooking = bookings.find((booking) => booking.legType === 'OUTBOUND') || bookings[0];
      if (!result.order?.id || !outboundBooking?.id || bookings.length === 0) {
        throw new Error('The booking service returned an incomplete order.');
      }

      const bookingData = {
        id: outboundBooking.id,
        bookingOrderId: result.order.id,
        orderType: 'RETURN',
        totalAmount: result.order.totalAmount,
        route: outboundBooking.route,
        travelDate: outboundBooking.travelDate,
        seatNumber: bookings.map((booking) => booking.seatNumber).join(', '),
        groupedBookings: bookings.map((booking) => ({
          id: booking.id,
          legType: booking.legType,
          route: booking.route,
          travelDate: booking.travelDate,
          seatNumber: booking.seatNumber,
          passengerFirstName: booking.passengerFirstName,
          passengerLastName: booking.passengerLastName,
          totalAmount: booking.totalAmount,
          qrCode: booking.qrCode,
        })),
      };
      const params = new URLSearchParams({
        booking: encodeURIComponent(JSON.stringify(bookingData)),
      });
      router.push(`/payment?${params.toString()}`);
    } catch (bookingError: unknown) {
      console.error('Unable to create return booking:', bookingError);
      const apiError = bookingError instanceof AxiosError
        ? bookingError.response?.data?.error
        : undefined;
      setError(apiError || (bookingError instanceof Error ? bookingError.message : '') || 'We could not create your return booking.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-teal-200 bg-teal-50 p-4 text-sm text-teal-900">
        Return trip: {outboundRoute.destination} → {outboundRoute.origin} on{' '}
        {new Date(`${returnDate}T00:00:00`).toLocaleDateString()}
      </div>

      {outboundSelectedSeats.length === 0 ? (
        <p className="text-sm text-gray-600">Select outbound seats first to continue.</p>
      ) : (
        <>
          {!returnRoute && (
            <StyledButton type="button" onClick={searchReturnRoutes} disabled={loadingRoutes}>
              {loadingRoutes ? 'Searching...' : 'Find return services'}
            </StyledButton>
          )}

          {!returnRoute && routes.length > 0 && (
            <div className="space-y-3">
              {routes.map((candidate) => (
                <button
                  type="button"
                  key={candidate.id}
                  onClick={() => selectReturnRoute(candidate.id)}
                  className="w-full rounded-lg border border-gray-200 p-3 text-left hover:border-teal-500"
                >
                  <span className="block font-semibold">{candidate.departureTime || 'Departure time unavailable'}</span>
                  <span className="text-sm text-gray-600">
                    {candidate.origin} → {candidate.destination} · UGX {Number(candidate.price || 0).toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}

          {returnRoute && (
            <>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">{returnRoute.origin} → {returnRoute.destination}</p>
                  <p className="text-sm text-gray-600">{returnRoute.departureTime}</p>
                </div>
                <button type="button" className="text-sm text-teal-700 underline" onClick={() => setReturnRoute(null)}>
                  Change service
                </button>
              </div>
              <SeatMap
                capacity={returnRoute.bus?.capacity || 0}
                bookedSeats={bookedSeats}
                selectedSeats={selectedSeats}
                maxSeats={outboundSelectedSeats.length}
                onSelect={setSelectedSeats}
                serviceClasses={returnServiceClasses}
              />
              {selectedSeats.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-semibold">Passenger names</h3>
                  {outboundSelectedSeats.map((seat, index) => (
                    <label className="block text-sm" key={`${seat}-${index}`}>
                      Passenger {index + 1} · outbound seat {seat}, return seat {selectedSeats[index] || 'not selected'}
                      <input
                        className="tc-input mt-1"
                        value={passengerNames[index] ?? (index === 0 && user ? `${user.firstName} ${user.lastName}`.trim() : '')}
                        onChange={(event) => setPassengerNames((names) => {
                          const next = [...names];
                          next[index] = event.target.value;
                          return next;
                        })}
                        autoComplete="name"
                        required
                      />
                    </label>
                  ))}
                </div>
              )}
              {isAuthenticated ? (
                <form onSubmit={createOrder}>
                  <StyledButton type="submit" disabled={submitting || selectedSeats.length !== outboundSelectedSeats.length}>
                    {submitting ? 'Reserving both trips...' : 'Continue to payment'}
                  </StyledButton>
                </form>
              ) : (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                  Sign in is required to reserve both trips. <Link className="underline" href="/login">Sign in</Link>
                </div>
              )}
            </>
          )}
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
