'use client';

import React, { Suspense, useMemo, useRef, useState } from 'react';
import { fetchRoutes } from '../../lib/api';
import Link from 'next/link';
import Header from '@/components/Header';
import PortalFooter from '@/components/PortalFooter';
import { Bus as BusIcon, Clock, MapPin, Search, Star, Users } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Section, Container, StyledCard, StyledButton } from '@/components/styled';
import OperatorLogoBadge from '@/components/branding/OperatorLogoBadge';
import { calculateServiceClassFare } from '@/lib/routeServiceClassPricing';

function formatArrivalTime(departureTime: unknown, durationMinutes: unknown): string {
  if (typeof departureTime !== 'string' || !departureTime.trim()) return 'Not available';

  const match = departureTime.trim().match(/^(\d{1,2}):(\d{2})$/);
  const duration = Number(durationMinutes);
  if (!match || !Number.isFinite(duration) || duration < 0) return 'Not available';

  const departureMinutes = (Number(match[1]) * 60) + Number(match[2]);
  if (departureMinutes >= 1440 || Number(match[2]) >= 60) return 'Not available';

  const arrivalMinutes = (departureMinutes + duration) % 1440;
  const hours = Math.floor(arrivalMinutes / 60).toString().padStart(2, '0');
  const minutes = (arrivalMinutes % 60).toString().padStart(2, '0');
  return `${hours}:${minutes}`;
}

function formatDuration(durationMinutes: unknown): string {
  const duration = Number(durationMinutes);
  if (!Number.isFinite(duration) || duration < 0) return 'Duration unavailable';

  return `${Math.floor(duration / 60)}h ${duration % 60}m`;
}

function formatPrice(price: unknown): string {
  const numericPrice = Number(price);
  return Number.isFinite(numericPrice) && numericPrice >= 0
    ? Math.round(numericPrice).toLocaleString()
    : 'Price unavailable';
}

function dateOffset(dateValue: string, days: number): string {
  const date = dateValue ? new Date(`${dateValue}T12:00:00`) : new Date();
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getTicketClassFares(route: any): Array<{ name: string; fare: number }> {
  const segmentFare = Number(route?.price);
  const baseRouteFare = Number(route?.baseRouteFare ?? route?.price);
  if (!Number.isFinite(segmentFare) || !Number.isFinite(baseRouteFare)) return [];

  const classes = Array.isArray(route?.serviceClasses) && route.serviceClasses.length > 0
    ? route.serviceClasses
    : [{
        name: route?.serviceClass || 'Standard',
        fullRouteFare: baseRouteFare,
      }];

  return classes
    .map((serviceClass: any) => ({
      name: String(serviceClass?.name || route?.serviceClass || 'Standard'),
      fare: calculateServiceClassFare(
        segmentFare,
        baseRouteFare,
        Number(serviceClass?.fullRouteFare ?? baseRouteFare)
      ),
    }))
    .filter((serviceClass: { name: string; fare: number }) =>
      serviceClass.name.trim().length > 0 &&
      Number.isFinite(serviceClass.fare) &&
      serviceClass.fare >= 0
    );
}

function getStartingFare(route: any): number {
  const classFares = getTicketClassFares(route).map(({ fare }) => fare);
  return classFares.length > 0 ? Math.min(...classFares) : Number(route?.price || 0);
}

function SearchContent() {
  const searchParams = useSearchParams();
  const operatorFilter = (searchParams.get('operator') || '').trim();
  const [origin, setOrigin] = useState(searchParams.get('origin') || '');
  const [destination, setDestination] = useState(searchParams.get('destination') || '');
  const [date, setDate] = useState(searchParams.get('date') || '');
  const [tripType, setTripType] = useState(searchParams.get('returnDate') ? 'RETURN' : 'ONE_WAY');
  const [returnDate, setReturnDate] = useState(searchParams.get('returnDate') || '');
  const [passengers, setPassengers] = useState(Number(searchParams.get('passengers') || 1));
  const [routes, setRoutes] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState('');
  const searchRequestRef = useRef(0);

  const [maxPrice, setMaxPrice] = useState<number | null>(null);
  const [minPrice, setMinPrice] = useState(0);
  const [priceCeiling, setPriceCeiling] = useState(80000);
  const [sortBy, setSortBy] = useState<'price' | 'departure' | 'duration' | 'rating'>('price');
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);

  const effectiveMaxPrice = maxPrice ?? priceCeiling;

  function normalizeText(value: unknown): string {
    return String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseAmenities(route: any): string[] {
    const rawAmenities = route?.bus?.amenities || route?.busInfo?.amenities || route?.amenities;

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
        // Fall through to comma-separated parsing.
      }

      return trimmed
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }

    return [];
  }

  function getBusLabel(route: any): string {
    return (
      route?.bus?.model ||
      route?.busInfo?.model ||
      route?.busType ||
      route?.operator?.busModel ||
      route?.operatorInfo?.busModel ||
      'Standard Bus'
    );
  }

  function getRouteAmenityOptions(routesList: any[]): string[] {
    const uniqueAmenities = new Set<string>();

    routesList.forEach((route) => {
      parseAmenities(route).forEach((amenity) => uniqueAmenities.add(amenity));
    });

    return Array.from(uniqueAmenities).sort((a, b) => a.localeCompare(b));
  }

  const amenityOptions = useMemo(() => getRouteAmenityOptions(routes), [routes]);

  React.useEffect(() => {
    handleSearch();
  }, []);

  async function handleSearch(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSearchError('');
    if (tripType === 'RETURN' && (!date || !returnDate || returnDate <= date)) {
      setSearchError('Choose a return date after your outbound date.');
      return;
    }
    const requestId = ++searchRequestRef.current;
    setLoading(true);
    try {
      const params: any = {};
      if (origin) params.origin = origin;
      if (destination) params.destination = destination;
      if (date) params.travelDate = date;
      const result = await fetchRoutes(params);
      if (requestId !== searchRequestRef.current) return;

      const normalizedRoutes = result || [];
      setRoutes(normalizedRoutes);

      const prices = normalizedRoutes
        .map((route: any) => getStartingFare(route))
        .filter((price: number) => Number.isFinite(price) && price > 0);

      if (prices.length > 0) {
        const nextMin = Math.floor(Math.min(...prices));
        const nextMax = Math.ceil(Math.max(...prices));
        setMinPrice(nextMin);
        setPriceCeiling(nextMax);
        setMaxPrice((current) => (current === null ? nextMax : Math.min(current, nextMax)));
      } else {
        setMinPrice(0);
        setPriceCeiling(80000);
        setMaxPrice(null);
      }
    } catch {
      if (requestId !== searchRequestRef.current) return;

      setRoutes([]);
      setSearchError('We could not load routes. Please try again.');
      setMinPrice(0);
      setPriceCeiling(80000);
      setMaxPrice(null);
    } finally {
      if (requestId === searchRequestRef.current) setLoading(false);
    }
  }

  const filteredRoutes = useMemo(() => {
    function toDepartureMinutes(value: unknown) {
      if (typeof value !== 'string' || !value.trim()) return Number.MAX_SAFE_INTEGER;
      const raw = value.trim().toUpperCase();

      const twelveHourMatch = raw.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
      if (twelveHourMatch) {
        let hours = Number(twelveHourMatch[1]);
        const minutes = Number(twelveHourMatch[2]);
        const ampm = twelveHourMatch[3];
        if (ampm === 'PM' && hours < 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;
        return (hours * 60) + minutes;
      }

      const twentyFourMatch = raw.match(/^(\d{1,2}):(\d{2})$/);
      if (twentyFourMatch) {
        const hours = Number(twentyFourMatch[1]);
        const minutes = Number(twentyFourMatch[2]);
        return (hours * 60) + minutes;
      }

      return Number.MAX_SAFE_INTEGER;
    }

    const filtered = routes.filter((route) => {
      const withinPrice = getStartingFare(route) <= effectiveMaxPrice;
      if (!withinPrice) return false;

      if (selectedAmenities.length > 0) {
        const routeAmenities = parseAmenities(route).map((amenity) => amenity.toLowerCase());
        const hasSelectedAmenities = selectedAmenities.every((amenity) => routeAmenities.includes(amenity.toLowerCase()));
        if (!hasSelectedAmenities) return false;
      }

      if (!operatorFilter) return true;

      const routeOperatorName = normalizeText(
        route?.operator?.companyName ||
        route?.operator?.name ||
        route?.operatorInfo?.name ||
        route?.operatorInfo?.companyName ||
        route?.operatorName ||
        ''
      );

      const normalizedFilter = normalizeText(operatorFilter);
      if (!routeOperatorName) return false;
      return routeOperatorName.includes(normalizedFilter) || normalizedFilter.includes(routeOperatorName);
    });

    const sorted = [...filtered].sort((a, b) => {
      if (sortBy === 'price') {
        return getStartingFare(a) - getStartingFare(b);
      }

      if (sortBy === 'departure') {
        return toDepartureMinutes(a.departureTime) - toDepartureMinutes(b.departureTime);
      }

      if (sortBy === 'duration') {
        return Number(a.duration || 0) - Number(b.duration || 0);
      }

      // Rating currently static in UI; preserve order for now.
      return 0;
    });

    return sorted;
  }, [effectiveMaxPrice, operatorFilter, routes, selectedAmenities, sortBy]);

  return (
    <div className="min-h-screen bg-[#f5f8fe]">
      <Header />

      <Section variant="gray" className="py-3 border-b border-[#dfe8f5]">
        <Container>
          <form onSubmit={handleSearch} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="relative md:col-span-2">
              <MapPin className="h-4 w-4 text-[#8ca4c4] absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={origin} onChange={(e) => setOrigin(e.target.value)} className="tc-input !py-3 !pl-9" />
            </div>
            <div className="relative md:col-span-2">
              <MapPin className="h-4 w-4 text-[#8ca4c4] absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={destination} onChange={(e) => setDestination(e.target.value)} className="tc-input !py-3 !pl-9" />
            </div>
            <div className="relative md:col-span-2">
              <Clock className="h-4 w-4 text-[#8ca4c4] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="date"
                aria-label="Outbound date"
                value={date}
                min={dateOffset('', 0)}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (tripType === 'RETURN' && returnDate <= nextDate) {
                    setReturnDate(dateOffset(nextDate, 1));
                  }
                }}
                className="tc-input !py-3 !pl-9"
              />
            </div>
            <div className="relative md:col-span-2">
              <Users className="h-4 w-4 text-[#8ca4c4] absolute left-3 top-1/2 -translate-y-1/2" />
              <div className="tc-input !py-3 !pl-9 flex items-center justify-between">
                <span>{passengers} Passenger</span>
                <div className="flex gap-2">
                  <button type="button" className="font-bold" onClick={() => setPassengers((v) => Math.max(1, v - 1))}>-</button>
                  <button type="button" className="font-bold" onClick={() => setPassengers((v) => v + 1)}>+</button>
                </div>
              </div>
            </div>
            <div className="md:col-span-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-gray-700">
              <label className="flex items-center gap-2">
                <input type="radio" name="tripType" value="ONE_WAY" checked={tripType === 'ONE_WAY'} onChange={() => setTripType('ONE_WAY')} />
                One way
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="tripType"
                  value="RETURN"
                  checked={tripType === 'RETURN'}
                  onChange={() => {
                    setTripType('RETURN');
                    if (!returnDate || returnDate <= date) setReturnDate(dateOffset(date, 1));
                  }}
                />
                Return
              </label>
              {tripType === 'RETURN' && (
                <input
                  type="date"
                  aria-label="Return date"
                  value={returnDate}
                  min={dateOffset(date || dateOffset('', 0), 1)}
                  onChange={(e) => setReturnDate(e.target.value)}
                  className="tc-input !py-2"
                />
              )}
            </div>
            <StyledButton type="submit" variant="primary" className="md:col-span-1 !py-3 !px-3 w-full">
              <Search className="h-4 w-4" />
            </StyledButton>
          </form>
          {tripType === 'RETURN' && (
            <div role="status" className="mt-3 rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-950">
              <strong>Round trip selected</strong>
              <span className="ml-2">
                Outbound: {date ? new Date(`${date}T00:00:00`).toLocaleDateString() : 'choose a date'} · Return: {returnDate ? new Date(`${returnDate}T00:00:00`).toLocaleDateString() : 'choose a date'}
              </span>
              <p className="mt-1">Both dates will be shown on the route and used when selecting your return service.</p>
            </div>
          )}
          {searchError && <p role="alert" className="mt-2 text-sm text-red-700">{searchError}</p>}
        </Container>
      </Section>

      <Section variant="gray" className="pt-5 pb-8">
        <Container>
          <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
            <aside className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-2xl font-black text-[#14263f]">{filteredRoutes.length} routes found</h2>
                <button className="text-sm font-semibold text-[#0f8c6b]" onClick={() => { setMaxPrice(priceCeiling); setSelectedAmenities([]); }}>Clear all</button>
              </div>

              {operatorFilter && (
                <StyledCard hover={false} className="!p-3">
                  <p className="text-xs font-bold uppercase text-[#8ca4c4] mb-1">Filtered by operator</p>
                  <p className="text-sm font-semibold text-[#214c86]">{operatorFilter}</p>
                </StyledCard>
              )}

              <StyledCard hover={false} className="!p-4">
                <p className="text-xs font-bold uppercase text-[#8ca4c4] mb-3">Sort By</p>
                <div className="space-y-2 text-sm text-[#3f5778]">
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sortBy" checked={sortBy === 'price'} onChange={() => setSortBy('price')} />
                    Price - Low to High
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sortBy" checked={sortBy === 'departure'} onChange={() => setSortBy('departure')} />
                    Departure Time
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sortBy" checked={sortBy === 'duration'} onChange={() => setSortBy('duration')} />
                    Duration
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sortBy" checked={sortBy === 'rating'} onChange={() => setSortBy('rating')} />
                    Rating
                  </label>
                </div>
              </StyledCard>

              <StyledCard hover={false} className="!p-4">
                <p className="text-xs font-bold uppercase text-[#8ca4c4] mb-3">Amenities</p>
                {amenityOptions.length > 0 ? (
                  <div className="space-y-2 text-sm text-[#3f5778]">
                    {amenityOptions.map((amenity) => (
                      <label key={amenity} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedAmenities.includes(amenity)}
                          onChange={(e) => {
                            setSelectedAmenities((current) =>
                              e.target.checked
                                ? [...current, amenity]
                                : current.filter((value) => value !== amenity)
                            );
                          }}
                        />
                        {amenity}
                      </label>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[#8ca4c4]">Amenity data will appear once routes are loaded.</p>
                )}
              </StyledCard>

              <StyledCard hover={false} className="!p-4">
                <p className="text-xs font-bold uppercase text-[#8ca4c4] mb-3">Price Range (UGX)</p>
                <input
                  type="range"
                  min={minPrice}
                  max={priceCeiling}
                  value={effectiveMaxPrice}
                  onChange={(e) => setMaxPrice(Number(e.target.value))}
                  className="w-full"
                />
                <div className="flex justify-between text-xs font-semibold text-[#425d83] mt-2">
                  <span>{minPrice.toLocaleString()}</span>
                  <span>{effectiveMaxPrice.toLocaleString()}</span>
                </div>
              </StyledCard>
            </aside>

            <main className="space-y-4">
              {loading && (
                <StyledCard hover={false} className="text-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#00D9A3] mx-auto" />
                  <p className="text-sm text-[#6f86a7] mt-3">Loading routes...</p>
                </StyledCard>
              )}

              {!loading && filteredRoutes.length === 0 && (
                <StyledCard hover={false} className="text-center py-12">
                  <p className="text-xl font-bold text-[#3f5778] mb-2">No routes available</p>
                  <p className="text-sm text-[#8ca4c4]">Try another date or destination.</p>
                </StyledCard>
              )}

              {!loading && filteredRoutes.map((route: any) => (
                (() => {
                  const busLabel = getBusLabel(route);
                  const amenities = parseAmenities(route);
                  const visibleAmenities = amenities.slice(0, 3);
                  const arrivalTime = formatArrivalTime(route.departureTime, route.duration);
                  const availableSeats = route.availability?.availableSeats;
                  const rating = route?.operator?.rating ?? route?.operatorInfo?.rating;
                  const reviewCount = route?.operator?.reviewCount ?? route?.operatorInfo?.reviewCount;
                  const ticketClassFares = getTicketClassFares(route);
                  const startingFare = getStartingFare(route);

                  return (
                <StyledCard key={route.id} hover={false} className="!p-0 overflow-hidden">
                  <div className="grid grid-cols-1 md:grid-cols-[4px_1fr]">
                    <div className="bg-[#00a878]" />
                    <div className="p-5 sm:p-6 grid grid-cols-1 xl:grid-cols-[1.25fr_0.95fr_0.8fr_auto] gap-4 xl:gap-5 items-center">
                      <div>
                        <div className="flex items-start gap-3.5">
                          <OperatorLogoBadge operator={route?.operator || route?.operatorInfo} size="xl" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-2xl font-black text-[#132742] leading-tight">{route.operator?.companyName || route.operatorInfo?.companyName || route.operatorInfo?.name || route.operatorName || 'Operator unavailable'}</h3>
                            </div>
                            <p className="text-xs text-[#8ca4c4] flex items-center gap-1 mt-1">
                              <Star className="h-3 w-3 text-[#f59e0b]" />
                              {Number.isFinite(Number(rating)) && reviewCount !== undefined
                                ? `${Number(rating).toFixed(1)} • ${reviewCount} reviews`
                                : 'Not rated'}
                            </p>
                            <div className="flex flex-wrap gap-2 mt-2">
                              <span className="px-2 py-0.5 rounded-full bg-[#edf3ff] text-[#214c86] text-xs font-semibold">{busLabel}</span>
                              {visibleAmenities.length > 0 ? (
                                visibleAmenities.map((amenity) => (
                                  <span
                                    key={amenity}
                                    className="px-2 py-0.5 rounded-full bg-[#eafaf5] text-[#0f8c6b] text-xs font-semibold"
                                  >
                                    {amenity}
                                  </span>
                                ))
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-[#f5f7fb] text-[#6f86a7] text-xs font-semibold">
                                  Amenities unavailable
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div>
                        <div className="flex items-baseline gap-2.5">
                          <p className="text-4xl sm:text-5xl font-black text-[#132742] leading-none">{route.departureTime || 'Not available'}</p>
                          <p className="text-4xl sm:text-5xl font-black text-[#132742] leading-none">{arrivalTime}</p>
                        </div>
                        <p className="text-xs text-[#8ca4c4] mt-1">{route.origin} • {route.destination}</p>
                        <p className="text-xs text-[#0f8c6b] font-semibold mt-1">{formatDuration(route.duration)} • Direct</p>
                      </div>

                      <div className="text-left xl:text-right">
                        <p className="text-5xl sm:text-6xl font-black text-[#0f8c6b] leading-none">{formatPrice(startingFare)}</p>
                        <p className="text-xs uppercase text-[#8ca4c4] mt-1">Lowest class fare · UGX per seat</p>
                        {ticketClassFares.length > 0 && (
                          <div className="mt-3">
                            <p className="text-xs font-semibold text-[#425d83] mb-1">Ticket classes · fares for this journey</p>
                            <div className="flex flex-wrap gap-1.5 xl:justify-end">
                              {ticketClassFares.map((serviceClass) => (
                                <span
                                  key={`${serviceClass.name}-${serviceClass.fare}`}
                                  className="inline-flex rounded-full border border-[#d6eee7] bg-[#f0fbf7] px-2 py-1 text-[11px] font-semibold text-[#176b55]"
                                >
                                  {serviceClass.name} · UGX {formatPrice(serviceClass.fare)}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        <p className="text-xs text-[#8ca4c4] mt-2">{availableSeats !== undefined ? `${availableSeats} seats available` : 'Availability unavailable'}</p>
                      </div>

                      <Link
                        href={`/route/${route.id}?${new URLSearchParams({
                          travelDate: date,
                          passengers: String(passengers),
                          ...(tripType === 'RETURN' ? { returnDate } : {}),
                        }).toString()}`}
                        className="self-start xl:self-center"
                      >
                        <StyledButton variant="primary" className="!px-5 !py-2.5 !rounded-xl !shadow-md">View Details</StyledButton>
                      </Link>
                    </div>
                  </div>
                </StyledCard>
                  );
                })()
              ))}
            </main>
          </div>
        </Container>
      </Section>
      <PortalFooter slim />
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#00D9A3]" />
        </div>
      }
    >
      <SearchContent />
    </Suspense>
  );
}
