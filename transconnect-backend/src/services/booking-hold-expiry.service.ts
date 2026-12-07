import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export async function expireUnpaidBookingHolds(now = new Date()): Promise<number> {
  const pendingOrders = await prisma.bookingOrder.findMany({
    where: {
      reservationStatus: 'ACTIVE',
      paymentStatus: { not: 'COMPLETED' },
      holdExpiresAt: { lte: now },
      bookings: { some: { status: 'PENDING' } },
    },
    select: { id: true },
    orderBy: { holdExpiresAt: 'asc' },
    take: 100,
  });

  let expiredBookings = 0;
  for (const { id } of pendingOrders) {
    expiredBookings += await prisma.$transaction(async (tx) => {
      const order = await tx.bookingOrder.findUnique({
        where: { id },
        include: { bookings: { where: { status: 'PENDING' }, select: { id: true } } },
      });
      if (
        !order ||
        order.reservationStatus !== 'ACTIVE' ||
        order.paymentStatus === 'COMPLETED' ||
        !order.holdExpiresAt ||
        order.holdExpiresAt > now ||
        order.bookings.length === 0
      ) {
        return 0;
      }

      const completedPayment = await tx.payment.findFirst({
        where: {
          status: 'COMPLETED',
          OR: [
            { bookingOrderId: id },
            { bookingOrders: { some: { bookingOrderId: id } } },
          ],
        },
        select: { id: true },
      });
      if (completedPayment) return 0;

      const orderUpdate = await tx.bookingOrder.updateMany({
        where: {
          id,
          reservationStatus: 'ACTIVE',
          paymentStatus: { not: 'COMPLETED' },
          holdExpiresAt: { lte: now },
        },
        data: {
          reservationStatus: 'EXPIRED',
          expiredAt: now,
        },
      });
      if (orderUpdate.count !== 1) return 0;

      const bookingUpdate = await tx.booking.updateMany({
        where: { bookingOrderId: id, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      if (bookingUpdate.count !== order.bookings.length) {
        throw new Error(`Booking order ${id} changed while its unpaid hold was expiring`);
      }

      await tx.bookingLedgerEntry.createMany({
        data: order.bookings.map((booking) => ({
          bookingId: booking.id,
          action: 'HOLD_EXPIRED',
          actorRole: 'SYSTEM',
          note: 'Unpaid booking order hold expired at its configured deadline',
          metadata: { holdExpiresAt: order.holdExpiresAt?.toISOString() },
        })),
      });
      return bookingUpdate.count;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  const standaloneBookings = await prisma.booking.findMany({
    where: {
      bookingOrderId: null,
      status: 'PENDING',
      holdExpiresAt: { lte: now },
    },
    select: { id: true },
    orderBy: { holdExpiresAt: 'asc' },
    take: 100,
  });

  for (const { id } of standaloneBookings) {
    expiredBookings += await prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id },
        include: { payment: { select: { status: true } } },
      });
      if (
        !booking ||
        booking.bookingOrderId ||
        booking.status !== 'PENDING' ||
        !booking.holdExpiresAt ||
        booking.holdExpiresAt > now ||
        booking.payment?.status === 'COMPLETED'
      ) {
        return 0;
      }

      const update = await tx.booking.updateMany({
        where: {
          id,
          bookingOrderId: null,
          status: 'PENDING',
          holdExpiresAt: { lte: now },
        },
        data: { status: 'EXPIRED' },
      });
      if (update.count !== 1) return 0;

      await tx.bookingLedgerEntry.create({
        data: {
          bookingId: id,
          action: 'HOLD_EXPIRED',
          actorRole: 'SYSTEM',
          note: 'Unpaid booking hold expired at its configured deadline',
          metadata: { holdExpiresAt: booking.holdExpiresAt.toISOString() },
        },
      });
      return update.count;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  return expiredBookings;
}
