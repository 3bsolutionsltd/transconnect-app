const mockPrisma = {
  bookingOrder: {
    findMany: jest.fn(),
  },
  booking: {
    findMany: jest.fn(),
  },
  $transaction: jest.fn(),
};

jest.mock('../lib/prisma', () => ({ prisma: mockPrisma }));

import { expireUnpaidBookingHolds } from '../services/booking-hold-expiry.service';

describe('expireUnpaidBookingHolds', () => {
  const now = new Date('2026-12-10T05:00:00.000Z');
  const tx = {
    bookingOrder: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    payment: {
      findFirst: jest.fn(),
    },
    booking: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    bookingLedgerEntry: {
      create: jest.fn(),
      createMany: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.bookingOrder.findMany.mockResolvedValue([]);
    mockPrisma.booking.findMany.mockResolvedValue([]);
    mockPrisma.$transaction.mockImplementation((callback: (client: typeof tx) => unknown) =>
      Promise.resolve(callback(tx))
    );
    tx.payment.findFirst.mockResolvedValue(null);
    tx.bookingOrder.updateMany.mockResolvedValue({ count: 1 });
    tx.booking.updateMany.mockResolvedValue({ count: 1 });
    tx.bookingLedgerEntry.createMany.mockResolvedValue({ count: 1 });
    tx.bookingLedgerEntry.create.mockResolvedValue({});
  });

  it('expires all pending seats in an unpaid order and writes ledger entries', async () => {
    const holdExpiresAt = new Date(now.getTime() - 1);
    mockPrisma.bookingOrder.findMany.mockResolvedValue([{ id: 'order-1' }]);
    tx.bookingOrder.findUnique.mockResolvedValue({
      id: 'order-1',
      reservationStatus: 'ACTIVE',
      paymentStatus: 'PENDING',
      holdExpiresAt,
      bookings: [{ id: 'booking-1' }],
    });

    await expect(expireUnpaidBookingHolds(now)).resolves.toBe(1);

    expect(tx.bookingOrder.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ reservationStatus: 'ACTIVE', holdExpiresAt: { lte: now } }),
      data: expect.objectContaining({ reservationStatus: 'EXPIRED' }),
    }));
    expect(tx.booking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { bookingOrderId: 'order-1', status: 'PENDING' },
      data: { status: 'EXPIRED' },
    }));
    expect(tx.bookingLedgerEntry.createMany).toHaveBeenCalledTimes(1);
  });

  it('does not expire an order that completed payment before the transaction check', async () => {
    mockPrisma.bookingOrder.findMany.mockResolvedValue([{ id: 'order-1' }]);
    tx.bookingOrder.findUnique.mockResolvedValue({
      id: 'order-1',
      reservationStatus: 'ACTIVE',
      paymentStatus: 'COMPLETED',
      holdExpiresAt: new Date(now.getTime() - 1),
      bookings: [{ id: 'booking-1' }],
    });

    await expect(expireUnpaidBookingHolds(now)).resolves.toBe(0);

    expect(tx.bookingOrder.updateMany).not.toHaveBeenCalled();
    expect(tx.booking.updateMany).not.toHaveBeenCalled();
  });

  it('expires an overdue standalone booking without a grouped order', async () => {
    const holdExpiresAt = new Date(now.getTime() - 1);
    mockPrisma.booking.findMany.mockResolvedValue([{ id: 'booking-1' }]);
    tx.booking.findUnique.mockResolvedValue({
      id: 'booking-1',
      bookingOrderId: null,
      status: 'PENDING',
      holdExpiresAt,
      payment: null,
    });

    await expect(expireUnpaidBookingHolds(now)).resolves.toBe(1);

    expect(tx.booking.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'booking-1', status: 'PENDING', holdExpiresAt: { lte: now } }),
      data: { status: 'EXPIRED' },
    }));
    expect(tx.bookingLedgerEntry.create).toHaveBeenCalledTimes(1);
  });
});
