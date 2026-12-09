import { PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { generateBookingQRCode } from './booking-qr.service';

export interface PaymentStateTransitionResult {
  confirmed: boolean;
  transitioned: boolean;
  manualReviewRequired: boolean;
}

export interface PaymentStateTransitionOptions {
  onTransition?: (tx: Prisma.TransactionClient) => Promise<void>;
}

export async function transitionPaymentState(
  payment: { id: string; bookingId: string; bookingOrderId?: string | null },
  status: PaymentStatus,
  paymentData: Omit<Prisma.PaymentUpdateInput, 'status'> = {},
  options: PaymentStateTransitionOptions = {},
): Promise<PaymentStateTransitionResult> {
  const paymentOrderLinks = await prisma.paymentBookingOrder.findMany({
    where: { paymentId: payment.id },
    select: { bookingOrderId: true },
  });
  const bookingOrderIds = Array.from(new Set([
    ...(payment.bookingOrderId ? [payment.bookingOrderId] : []),
    ...paymentOrderLinks.map((link) => link.bookingOrderId),
  ]));

  const result = await prisma.$transaction(async (tx) => {
    const currentPayment = await tx.payment.findUnique({ where: { id: payment.id } });
    if (!currentPayment) throw new Error(`Payment ${payment.id} was not found`);
    if (status === 'COMPLETED' && currentPayment.status === 'COMPLETED') {
      return { confirmed: true, transitioned: false, manualReviewRequired: false };
    }

    if (status === 'COMPLETED') {
      if (currentPayment.status !== 'PENDING') {
        return { confirmed: false, transitioned: false, manualReviewRequired: false };
      }
      const now = new Date();
      const metadata = {
        ...((currentPayment.metadata as Record<string, unknown> | null) || {}),
        ...((paymentData.metadata as Record<string, unknown> | null) || {}),
      };

      if (bookingOrderIds.length > 0) {
        const orders = await tx.bookingOrder.findMany({
          where: { id: { in: bookingOrderIds } },
          include: { bookings: { select: { id: true, status: true, holdExpiresAt: true } } },
        });
        const orderIdsAreValid = orders.length === bookingOrderIds.length && orders.every((order) =>
          order.reservationStatus === 'ACTIVE' &&
          order.paymentStatus !== 'COMPLETED' &&
          (!order.holdExpiresAt || order.holdExpiresAt > now) &&
          order.bookings.length > 0 &&
          order.bookings.every((booking) =>
            booking.status === 'PENDING' && (!booking.holdExpiresAt || booking.holdExpiresAt > now)
          )
        );

        if (!orderIdsAreValid) {
          await tx.payment.update({
            where: { id: payment.id },
            data: {
              ...paymentData,
              metadata: {
                ...metadata,
                providerReportedStatus: 'COMPLETED',
                manualReviewRequired: true,
                manualReviewReason: 'BOOKING_HOLD_EXPIRED_OR_ORDER_UNAVAILABLE',
                providerReportedCompletedAt: now.toISOString(),
              },
            },
          });
          return { confirmed: false, transitioned: false, manualReviewRequired: true };
        }

        const paymentUpdate = await tx.payment.updateMany({
          where: { id: payment.id, status: 'PENDING' },
          data: { ...paymentData, status: 'COMPLETED' },
        });
        if (paymentUpdate.count !== 1) {
          return { confirmed: false, transitioned: false, manualReviewRequired: false };
        }

        const orderUpdate = await tx.bookingOrder.updateMany({
          where: {
            id: { in: bookingOrderIds },
            reservationStatus: 'ACTIVE',
            paymentStatus: { not: 'COMPLETED' },
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { paymentStatus: 'COMPLETED' },
        });
        if (orderUpdate.count !== bookingOrderIds.length) {
          throw new Error(`Booking order changed while payment ${payment.id} was completing`);
        }

        const bookingIds = orders.flatMap((order) => order.bookings.map((booking) => booking.id));
        const bookingUpdate = await tx.booking.updateMany({
          where: {
            id: { in: bookingIds },
            status: 'PENDING',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { status: 'CONFIRMED' },
        });
        if (bookingUpdate.count !== bookingIds.length) {
          throw new Error(`Booking seats changed while payment ${payment.id} was completing`);
        }
        await options.onTransition?.(tx);
        return { confirmed: true, transitioned: true, manualReviewRequired: false };
      }

      const booking = await tx.booking.findUnique({ where: { id: payment.bookingId } });
      if (
        !booking ||
        booking.status !== 'PENDING' ||
        (booking.holdExpiresAt && booking.holdExpiresAt <= now)
      ) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            ...paymentData,
            metadata: {
              ...metadata,
              providerReportedStatus: 'COMPLETED',
              manualReviewRequired: true,
              manualReviewReason: 'BOOKING_HOLD_EXPIRED_OR_BOOKING_UNAVAILABLE',
              providerReportedCompletedAt: now.toISOString(),
            },
          },
        });
        return { confirmed: false, transitioned: false, manualReviewRequired: true };
      }

      const paymentUpdate = await tx.payment.updateMany({
        where: { id: payment.id, status: 'PENDING' },
        data: { ...paymentData, status: 'COMPLETED' },
      });
      if (paymentUpdate.count !== 1) {
        return { confirmed: false, transitioned: false, manualReviewRequired: false };
      }
      const bookingUpdate = await tx.booking.updateMany({
        where: {
          id: payment.bookingId,
          status: 'PENDING',
          OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
        },
        data: { status: 'CONFIRMED' },
      });
      if (bookingUpdate.count !== 1) {
        throw new Error(`Booking ${payment.bookingId} changed while payment ${payment.id} was completing`);
      }
      await options.onTransition?.(tx);
      return { confirmed: true, transitioned: true, manualReviewRequired: false };
    }

    if (status === 'REFUNDED') {
      const paymentUpdate = await tx.payment.updateMany({
        where: { id: payment.id, status: 'COMPLETED' },
        data: { ...paymentData, status: 'REFUNDED' },
      });
      if (paymentUpdate.count !== 1) {
        return { confirmed: false, transitioned: false, manualReviewRequired: false };
      }
      if (bookingOrderIds.length > 0) {
        await tx.bookingOrder.updateMany({
          where: { id: { in: bookingOrderIds }, paymentStatus: 'COMPLETED' },
          data: { paymentStatus: 'REFUNDED' },
        });
      }
      return { confirmed: false, transitioned: true, manualReviewRequired: false };
    }

    const paymentUpdate = await tx.payment.updateMany({
      where: { id: payment.id, status: 'PENDING' },
      data: { ...paymentData, status },
    });
    if (paymentUpdate.count !== 1) {
      return { confirmed: false, transitioned: false, manualReviewRequired: false };
    }
    if (bookingOrderIds.length > 0) {
      await tx.bookingOrder.updateMany({
        where: { id: { in: bookingOrderIds }, paymentStatus: 'PENDING' },
        data: { paymentStatus: status },
      });
    }
    return { confirmed: false, transitioned: true, manualReviewRequired: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if (status === 'COMPLETED' && result.confirmed && result.transitioned) {
    const bookings = bookingOrderIds.length > 0
      ? await prisma.booking.findMany({
          where: { bookingOrderId: { in: bookingOrderIds } },
          select: { id: true },
        })
      : [{ id: payment.bookingId }];
    await Promise.all(bookings.map((booking) => generateBookingQRCode(booking.id)));
  }

  return result;
}

export async function persistPaymentState(
  payment: { id: string; bookingId: string; bookingOrderId?: string | null },
  status: PaymentStatus,
  paymentData: Omit<Prisma.PaymentUpdateInput, 'status'> = {},
): Promise<boolean> {
  const result = await transitionPaymentState(payment, status, paymentData);
  return result.confirmed;
}
