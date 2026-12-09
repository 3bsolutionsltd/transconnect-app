import { createReturnBookingOrder, BookingLegInput } from '../../src/services/booking-order.service';

jest.mock('qrcode', () => ({
  toDataURL: jest.fn().mockResolvedValue('mocked-qr-code'),
}));

const createRoute = (id: string, origin: string, destination: string): {
  id: string;
  origin: string;
  destination: string;
  price: number;
  active: boolean;
  departureTime: string;
  bus: { capacity: number };
  stops: unknown[];
  bookings: { seatNumber: string }[];
  serviceClasses: unknown[];
} => ({
  id,
  origin,
  destination,
  price: 5000,
  active: true,
  departureTime: '08:00',
  bus: { capacity: 4 },
  stops: [],
  bookings: [],
  serviceClasses: [],
});

const outbound: BookingLegInput = {
  routeId: 'outbound-route',
  seatNumbers: ['1'],
  travelDate: '2027-12-01T00:00:00.000Z',
  passengers: [{ firstName: 'Ada', lastName: 'Passenger' }],
  boardingStop: 'Kampala',
  alightingStop: 'Entebbe',
};

const returnLeg: BookingLegInput = {
  routeId: 'return-route',
  seatNumbers: ['2'],
  travelDate: '2027-12-02T00:00:00.000Z',
  passengers: [{ firstName: 'Ada', lastName: 'Passenger' }],
  boardingStop: 'Entebbe',
  alightingStop: 'Kampala',
};

function createTransactionMock(routes = [
  createRoute('outbound-route', 'Kampala', 'Entebbe'),
  createRoute('return-route', 'Entebbe', 'Kampala'),
]) {
  let bookingNumber = 0;
  const createdBookings = new Map<string, any>();
  const tx = {
    bookingHoldPolicy: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    route: {
      findUnique: jest.fn(({ where }: any) => Promise.resolve(routes.find((item) => item.id === where.id) || null)),
    },
    bookingOrder: {
      create: jest.fn().mockResolvedValue({ id: 'order-1', totalAmount: 10000 }),
    },
    booking: {
      create: jest.fn(({ data }: any) => {
        bookingNumber += 1;
        const booking = { id: `booking-${bookingNumber}`, ...data };
        createdBookings.set(booking.id, booking);
        return Promise.resolve(booking);
      }),
      update: jest.fn(({ where, data }: any) => Promise.resolve({
        ...createdBookings.get(where.id),
        ...data,
        route: routes.find((item) => item.id === createdBookings.get(where.id)?.routeId),
      })),
    },
  };
  return tx;
}

describe('createReturnBookingOrder', () => {
  it('creates both legs with passenger names and one aggregate total', async () => {
    const tx = createTransactionMock();

    const result = await createReturnBookingOrder(tx as any, 'user-1', outbound, returnLeg);

    expect(tx.bookingOrder.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-1', type: 'RETURN', totalAmount: 10000 }),
    });
    expect(result.bookings).toHaveLength(2);
    expect(tx.booking.create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      data: expect.objectContaining({
        bookingOrderId: 'order-1',
        legType: 'OUTBOUND',
        passengerFirstName: 'Ada',
        passengerLastName: 'Passenger',
      }),
    }));
    expect(tx.booking.create).toHaveBeenNthCalledWith(2, expect.objectContaining({
      data: expect.objectContaining({ legType: 'RETURN' }),
    }));
  });

  it('rejects a return date that is not after the outbound date before creating an order', async () => {
    const tx = createTransactionMock();

    await expect(createReturnBookingOrder(
      tx as any,
      'user-1',
      outbound,
      { ...returnLeg, travelDate: outbound.travelDate }
    )).rejects.toThrow('Return date must be after the outbound date');

    expect(tx.bookingOrder.create).not.toHaveBeenCalled();
  });

  it('rejects a seat that is already reserved', async () => {
    const routes = [
      { ...createRoute('outbound-route', 'Kampala', 'Entebbe'), bookings: [{ seatNumber: '1' }] },
      createRoute('return-route', 'Entebbe', 'Kampala'),
    ];
    const tx = createTransactionMock(routes);

    await expect(createReturnBookingOrder(tx as any, 'user-1', outbound, returnLeg))
      .rejects.toThrow('OUTBOUND seat 1 is unavailable');

    expect(tx.bookingOrder.create).not.toHaveBeenCalled();
  });
});
