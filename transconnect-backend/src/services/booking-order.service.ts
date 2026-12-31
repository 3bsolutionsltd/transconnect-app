import { BookingLegType, Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import {
  calculateClassFare,
  normalizeDefaultServiceClassFare,
} from './routeServiceClass.service';
import {
  calculateOnlineHoldDeadline,
  getBookingHoldTiers,
  getScheduledDeparture,
} from './booking-hold-policy.service';

interface PassengerInput {
  firstName: string;
  lastName: string;
}

export interface BookingLegInput {
  routeId: string;
  seatNumbers: string[];
  travelDate: string;
  passengers: PassengerInput[];
  seatClassIds?: Record<string, string>;
  boardingStop?: string;
  alightingStop?: string;
}

interface PreparedLeg {
  legType: BookingLegType;
  route: {
    id: string;
    origin: string;
    destination: string;
    price: number;
    serviceClass?: string | null;
    departureTime: string;
    active: boolean;
    bus: { capacity: number };
    stops: Array<{ stopName: string; order: number; priceFromOrigin: number }>;
    bookings: Array<{ seatNumber: string }>;
    serviceClasses: Array<{
      id: string;
      name: string;
      fullRouteFare: number;
      seats: Array<{ seatNumber: string }>;
    }>;
  };
  travelDate: Date;
  boardingStop: string | null;
  alightingStop: string | null;
  bookings: Array<{
    routeId: string;
    seatNumber: string;
    travelDate: Date;
    passengerFirstName: string;
    passengerLastName: string;
    serviceClassId: string | null;
    serviceClassName: string;
    serviceClassFare: number;
    totalAmount: number;
  }>;
  totalAmount: number;
}

const normalize = (value: string) => value.trim().toLocaleLowerCase();

async function prepareLeg(
  tx: Prisma.TransactionClient,
  leg: BookingLegInput,
  legType: BookingLegType
): Promise<PreparedLeg> {
  if (!leg.routeId || !Array.isArray(leg.seatNumbers) || leg.seatNumbers.length < 1) {
    throw new Error(`${legType} route and seats are required`);
  }
  if (!Array.isArray(leg.passengers) || leg.passengers.length !== leg.seatNumbers.length) {
    throw new Error(`${legType} seat count must match passenger count`);
  }
  if (new Set(leg.seatNumbers.map(String)).size !== leg.seatNumbers.length) {
    throw new Error(`${legType} contains duplicate seat selections`);
  }

  const travelDate = new Date(leg.travelDate);
  if (Number.isNaN(travelDate.getTime())) {
    throw new Error(`${legType} travel date is invalid`);
  }

  const route = await tx.route.findUnique({
    where: { id: leg.routeId },
    include: {
      bus: true,
      stops: { orderBy: { order: 'asc' } },
      bookings: {
        where: {
          travelDate,
          OR: [
            { status: 'CONFIRMED' },
            {
              status: 'PENDING',
              OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: new Date() } }],
            },
          ],
        },
        select: { seatNumber: true },
      },
      serviceClasses: { include: { seats: true } },
    },
  });

  if (!route || !route.active) {
    throw new Error(`${legType} route is unavailable`);
  }
  const scheduledDeparture = getScheduledDeparture(travelDate, route.departureTime);
  if (scheduledDeparture <= new Date()) {
    throw new Error(`${legType} scheduled departure has passed`);
  }

  const boardingStop = leg.boardingStop?.trim() || null;
  const alightingStop = leg.alightingStop?.trim() || null;
  if (!!boardingStop !== !!alightingStop) {
    throw new Error(`${legType} requires both boarding and alighting stops`);
  }

  let segmentFare = route.price;
  let normalizedBoardingStop: string | null = null;
  let normalizedAlightingStop: string | null = null;
  if (boardingStop && alightingStop) {
    const boarding = route.stops.find((stop) => normalize(stop.stopName) === normalize(boardingStop));
    const alighting = route.stops.find((stop) => normalize(stop.stopName) === normalize(alightingStop));
    if (boarding && alighting) {
      if (boarding.order >= alighting.order) {
        throw new Error(`${legType} boarding stop must be before alighting stop`);
      }
      segmentFare = alighting.priceFromOrigin - boarding.priceFromOrigin;
      normalizedBoardingStop = boarding.stopName;
      normalizedAlightingStop = alighting.stopName;
    }
  }

  const bookedSeats = new Set(route.bookings.map((booking) => booking.seatNumber));
  const normalizedServiceClasses = normalizeDefaultServiceClassFare(
    route.serviceClasses,
    route.serviceClass,
    Number(route.price)
  );
  const classes = normalizedServiceClasses.length > 0
    ? normalizedServiceClasses.map((serviceClass) => ({
        id: serviceClass.id,
        name: serviceClass.name,
        fullRouteFare: serviceClass.fullRouteFare,
        seats: new Set(serviceClass.seats.map((seat) => seat.seatNumber)),
      }))
    : [{
        id: null,
        name: 'Standard',
        fullRouteFare: route.price,
        seats: new Set(Array.from({ length: route.bus.capacity }, (_, index) => String(index + 1))),
      }];

  const bookings = leg.seatNumbers.map((seatNumber, index) => {
    const normalizedSeatNumber = String(seatNumber);
    const numericSeatNumber = Number.parseInt(normalizedSeatNumber, 10);
    if (!Number.isInteger(numericSeatNumber) || numericSeatNumber < 1 || numericSeatNumber > route.bus.capacity) {
      throw new Error(`${legType} seat ${normalizedSeatNumber} is invalid`);
    }
    if (bookedSeats.has(normalizedSeatNumber)) {
      throw new Error(`${legType} seat ${normalizedSeatNumber} is unavailable`);
    }

    const requestedClassId = leg.seatClassIds?.[normalizedSeatNumber];
    const serviceClass = requestedClassId
      ? classes.find((item) => item.id === requestedClassId)
      : classes.length === 1
        ? classes[0]
        : undefined;
    if (!serviceClass || !serviceClass.seats.has(normalizedSeatNumber)) {
      throw new Error(`${legType} select a valid service class for seat ${normalizedSeatNumber}`);
    }

    const passenger = leg.passengers[index];
    const firstName = passenger?.firstName?.trim();
    const lastName = passenger?.lastName?.trim();
    if (!firstName || !lastName) {
      throw new Error(`${legType} passenger names are required`);
    }
    const fare = calculateClassFare(segmentFare, route.price, serviceClass.fullRouteFare);
    return {
      routeId: route.id,
      seatNumber: normalizedSeatNumber,
      travelDate,
      passengerFirstName: firstName,
      passengerLastName: lastName,
      serviceClassId: serviceClass.id,
      serviceClassName: serviceClass.name,
      serviceClassFare: fare,
      totalAmount: fare,
    };
  });

  return {
    legType,
    route,
    travelDate,
    boardingStop: normalizedBoardingStop || boardingStop,
    alightingStop: normalizedAlightingStop || alightingStop,
    bookings,
    totalAmount: bookings.reduce((total, booking) => total + booking.totalAmount, 0),
  };
}

export async function createReturnBookingOrder(
  tx: Prisma.TransactionClient,
  userId: string,
  outboundInput: BookingLegInput,
  returnInput: BookingLegInput
) {
  const outbound = await prepareLeg(tx, outboundInput, 'OUTBOUND');
  const returnLeg = await prepareLeg(tx, returnInput, 'RETURN');

  if (returnLeg.travelDate <= outbound.travelDate) {
    throw new Error('Return date must be after the outbound date');
  }

  const outboundOrigin = outbound.boardingStop || outbound.route.origin;
  const outboundDestination = outbound.alightingStop || outbound.route.destination;
  const returnOrigin = returnLeg.boardingStop || returnLeg.route.origin;
  const returnDestination = returnLeg.alightingStop || returnLeg.route.destination;
  if (
    normalize(outboundOrigin) !== normalize(returnDestination) ||
    normalize(outboundDestination) !== normalize(returnOrigin)
  ) {
    throw new Error('Return journey must reverse the outbound route');
  }

  const now = new Date();
  const holdTiers = await getBookingHoldTiers(tx);
  const outboundDeparture = getScheduledDeparture(outbound.travelDate, outbound.route.departureTime);
  const returnDeparture = getScheduledDeparture(returnLeg.travelDate, returnLeg.route.departureTime);
  const outboundHoldExpiresAt = calculateOnlineHoldDeadline(now, outboundDeparture, holdTiers);
  const returnHoldExpiresAt = calculateOnlineHoldDeadline(now, returnDeparture, holdTiers);
  const orderHoldExpiresAt = new Date(Math.min(
    outboundHoldExpiresAt.getTime(),
    returnHoldExpiresAt.getTime()
  ));

  const totalAmount = outbound.totalAmount + returnLeg.totalAmount;
  const order = await tx.bookingOrder.create({
    data: {
      userId,
      type: 'RETURN',
      totalAmount,
      holdExpiresAt: orderHoldExpiresAt,
    },
  });

  const createdBookings: Array<Prisma.BookingGetPayload<{
    include: { route: { include: { bus: true; operator: true } } };
  }>> = [];
  for (const [leg, holdExpiresAt] of [
    [outbound, outboundHoldExpiresAt],
    [returnLeg, returnHoldExpiresAt],
  ] as const) {
    for (const bookingInput of leg.bookings) {
      const booking = await tx.booking.create({
        data: {
          ...bookingInput,
          userId,
          bookingOrderId: order.id,
          legType: leg.legType,
          holdExpiresAt,
          boardingStop: leg.boardingStop,
          alightingStop: leg.alightingStop,
          qrCode: '',
          status: 'PENDING',
        },
      });
      const frontendUrl = process.env.FRONTEND_URL || 'https://transconnect.app';
      const qrCode = await QRCode.toDataURL(`${frontendUrl}/ticket/${booking.id}`);
      const updatedBooking = await tx.booking.update({
        where: { id: booking.id },
        data: { qrCode },
        include: { route: { include: { bus: true, operator: true } } },
      });
      createdBookings.push(updatedBooking);
    }
  }

  return { order, bookings: createdBookings };
}
