import { PaymentMethod, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { prisma } from '../lib/prisma';
import { EmailService } from './email.service';
import { PaymentGatewayFactory, StandardPaymentRequest } from './payment-gateway.factory';
import { calculatePaymentFeeQuote } from './payment-fee.service';

const escapeHtml = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export class SupportPaymentLinkError extends Error {
  constructor(
    message: string,
    readonly paymentId: string,
    readonly checkoutUrl: string,
  ) {
    super(message);
    this.name = 'SupportPaymentLinkError';
  }
}

export async function createSupportPaymentRequest(
  bookingIds: string[],
  actor: { id: string; role: string },
) {
  const uniqueBookingIds = Array.from(new Set(bookingIds));
  if (uniqueBookingIds.length !== bookingIds.length || uniqueBookingIds.length < 1 || uniqueBookingIds.length > 20) {
    throw new Error('Select between 1 and 20 unique bookings');
  }

  const prepared = await prisma.$transaction(async (tx) => {
    const bookings = await tx.booking.findMany({
      where: { id: { in: uniqueBookingIds } },
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true } },
        route: { select: { origin: true, destination: true, departureTime: true } },
        payment: { select: { id: true, status: true } },
        bookingOrder: {
          include: {
            bookings: { select: { id: true, status: true } },
            payment: { select: { id: true, status: true } },
          },
        },
      },
    });

    if (bookings.length !== uniqueBookingIds.length) {
      throw new Error('One or more selected bookings could not be found');
    }
    if (bookings.some((booking) => booking.status !== 'PENDING')) {
      throw new Error('Only pending bookings can be included');
    }
    if (bookings.some((booking) => booking.payment && booking.payment.status !== 'FAILED')) {
      throw new Error('A selected booking already has a payment in progress or completed');
    }
    const bookingOrderIds = new Set(bookings.map((booking) => booking.bookingOrderId).filter(Boolean));
    if (bookingOrderIds.size > 1 || (bookingOrderIds.size === 1 && bookings.some((booking) => !booking.bookingOrderId))) {
      throw new Error('Select all bookings from one order, or only ungrouped bookings');
    }

    const existingOrder = bookings[0].bookingOrder;
    if (existingOrder) {
      const selectedIds = new Set(uniqueBookingIds);
      if (
        !['RETURN', 'MULTI_SEAT', 'SUPPORT_PAYMENT'].includes(existingOrder.type) ||
        existingOrder.bookings.length !== uniqueBookingIds.length ||
        existingOrder.bookings.some((booking) => !selectedIds.has(booking.id)) ||
        existingOrder.bookings.some((booking) => booking.status !== 'PENDING')
      ) {
        throw new Error('Select every pending booking in the order');
      }
      if (existingOrder.payment && existingOrder.payment.status !== 'FAILED') {
        throw new Error('The booking order already has a payment in progress or completed');
      }
      if (!['PENDING', 'FAILED'].includes(existingOrder.paymentStatus)) {
        throw new Error('The booking order is no longer awaiting payment');
      }
    }

    const userIds = new Set(bookings.map((booking) => booking.userId));
    if (userIds.size !== 1) {
      throw new Error('All selected bookings must belong to the same passenger');
    }

    const passenger = bookings[0].user;
    if (!passenger.email) {
      throw new Error('The passenger account has no email address for the payment request');
    }

    const subtotal = bookings.reduce((sum, booking) => sum + booking.totalAmount, 0);
    const feeConfig = await tx.paymentFeeConfig.findUnique({ where: { method: PaymentMethod.PESAPAL } });
    const feeQuote = calculatePaymentFeeQuote(PaymentMethod.PESAPAL, subtotal, feeConfig);
    const previousOrder = existingOrder
      ? {
          id: existingOrder.id,
          type: existingOrder.type,
          paymentStatus: existingOrder.paymentStatus,
          totalAmount: existingOrder.totalAmount,
        }
      : null;
    const order = existingOrder
      ? await tx.bookingOrder.update({
          where: { id: existingOrder.id },
          data: { type: 'SUPPORT_PAYMENT', paymentStatus: 'PENDING', totalAmount: subtotal },
        })
      : await tx.bookingOrder.create({
          data: { userId: passenger.id, type: 'SUPPORT_PAYMENT', totalAmount: subtotal },
        });

    if (!existingOrder) {
      const attachedBookings = await tx.booking.updateMany({
        where: {
          id: { in: uniqueBookingIds },
          status: 'PENDING',
          bookingOrderId: null,
        },
        data: { bookingOrderId: order.id },
      });
      if (attachedBookings.count !== uniqueBookingIds.length) {
        throw new Error('One or more bookings changed while the payment request was being prepared');
      }
    }

    await tx.payment.deleteMany({
      where: {
        status: 'FAILED',
        OR: [
          { bookingId: { in: uniqueBookingIds } },
          ...(existingOrder ? [{ bookingOrderId: existingOrder.id }] : []),
        ],
      },
    });

    const paymentReference = `PAY${Date.now()}${randomBytes(3).toString('hex').toUpperCase()}`;
    const payment = await tx.payment.create({
      data: {
        bookingId: bookings[0].id,
        bookingOrderId: order.id,
        userId: passenger.id,
        amount: feeQuote.totalAmount,
        method: PaymentMethod.PESAPAL,
        reference: paymentReference,
        status: 'PENDING',
        metadata: {
          feeQuote: { ...feeQuote },
          supportPaymentRequest: {
            requestedByUserId: actor.id,
            requestedByRole: actor.role,
            requestedAt: new Date().toISOString(),
            bookingIds: uniqueBookingIds,
          },
        },
      },
    });

    return { bookings, passenger, order, payment, feeQuote, previousOrder };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  let checkoutUrl: string | null = null;
  try {
    const primaryBooking = prepared.bookings[0];
    const provider = PaymentGatewayFactory.getProvider(PaymentMethod.PESAPAL);
    const frontendUrl = process.env.FRONTEND_URL || 'https://transconnect.app';
    const paymentRequest: StandardPaymentRequest & {
      userEmail?: string;
      userFirstName?: string;
      userLastName?: string;
      callbackUrl?: string;
      cancellationUrl?: string;
    } = {
      amount: prepared.feeQuote.totalAmount,
      currency: 'UGX',
      reference: prepared.payment.reference || '',
      phoneNumber: '',
      description: `TransConnect booking payment (${prepared.bookings.length} ticket${prepared.bookings.length === 1 ? '' : 's'})`,
      country: 'UG',
      userEmail: prepared.passenger.email,
      userFirstName: prepared.passenger.firstName,
      userLastName: prepared.passenger.lastName,
      callbackUrl: `${frontendUrl}/payment/callback?paymentId=${prepared.payment.id}&bookingId=${primaryBooking.id}&ref=${prepared.payment.reference}`,
      cancellationUrl: `${frontendUrl}/payment/cancelled?paymentId=${prepared.payment.id}&bookingId=${primaryBooking.id}&ref=${prepared.payment.reference}`,
    };
    const providerResponse = await provider.requestPayment(paymentRequest);
    if (!providerResponse.checkoutUrl) {
      throw new Error('PesaPal did not return a payment link');
    }
    checkoutUrl = providerResponse.checkoutUrl;

    await prisma.payment.update({
      where: { id: prepared.payment.id },
      data: {
        transactionId: providerResponse.transactionId,
        metadata: {
          ...(prepared.payment.metadata as object || {}),
          providerResponse,
        },
      },
    });

    await prisma.bookingLedgerEntry.createMany({
      data: prepared.bookings.map((booking) => ({
        bookingId: booking.id,
        actorUserId: actor.id,
        action: 'PAYMENT_LINK_REQUESTED',
        actorRole: actor.role,
        note: 'Staff initiated a PesaPal payment link at the passenger’s request.',
        metadata: {
          paymentId: prepared.payment.id,
          bookingOrderId: prepared.order.id,
          feeQuote: { ...prepared.feeQuote },
        },
      })),
    });

    const bookingLines = prepared.bookings.map((booking) =>
      `${booking.route.origin} to ${booking.route.destination} — ${booking.travelDate.toLocaleDateString()} — Seat ${booking.seatNumber}`
    );
    const safeCheckoutUrl = escapeHtml(providerResponse.checkoutUrl);
    const passengerName = escapeHtml(`${prepared.passenger.firstName} ${prepared.passenger.lastName}`.trim());
    const html = `
      <p>Hello ${passengerName},</p>
      <p>As requested, use the secure PesaPal link below to pay for your TransConnect booking${prepared.bookings.length === 1 ? '' : 's'}.</p>
      <ul>${bookingLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
      <p>Tickets subtotal: UGX ${prepared.feeQuote.subtotal.toLocaleString()}<br />
      Payment service fee: UGX ${prepared.feeQuote.feeAmount.toLocaleString()}<br />
      <strong>Total due: UGX ${prepared.feeQuote.totalAmount.toLocaleString()}</strong></p>
      <p><a href="${safeCheckoutUrl}">Continue to secure PesaPal payment</a></p>
      <p>If you did not request this payment, please contact TransConnect support.</p>`;
    const text = [
      `Hello ${prepared.passenger.firstName},`,
      'As requested, use the secure PesaPal link below to pay for your TransConnect booking(s).',
      ...bookingLines,
      `Tickets subtotal: UGX ${prepared.feeQuote.subtotal.toLocaleString()}`,
      `Payment service fee: UGX ${prepared.feeQuote.feeAmount.toLocaleString()}`,
      `Total due: UGX ${prepared.feeQuote.totalAmount.toLocaleString()}`,
      providerResponse.checkoutUrl,
    ].join('\n');
    const email = await EmailService.getInstance().sendEmail(
      prepared.passenger.email,
      'Your TransConnect payment link',
      html,
      text,
    );

    return {
      orderId: prepared.order.id,
      paymentId: prepared.payment.id,
      emailSent: email.success,
      emailError: email.success ? undefined : email.error,
      checkoutUrl: email.success ? undefined : providerResponse.checkoutUrl,
      quote: prepared.feeQuote,
    };
  } catch (error) {
    if (checkoutUrl) {
      console.error('PesaPal created a support payment link, but finalizing the request failed:', error);
      throw new SupportPaymentLinkError(
        'PesaPal created a payment link, but the request could not be fully finalized.',
        prepared.payment.id,
        checkoutUrl,
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.payment.deleteMany({ where: { id: prepared.payment.id, status: 'PENDING' } });
      if (prepared.previousOrder) {
        await tx.bookingOrder.update({
          where: { id: prepared.previousOrder.id },
          data: {
            type: prepared.previousOrder.type,
            paymentStatus: prepared.previousOrder.paymentStatus,
            totalAmount: prepared.previousOrder.totalAmount,
          },
        });
      } else {
        await tx.booking.updateMany({
          where: { bookingOrderId: prepared.order.id, status: 'PENDING' },
          data: { bookingOrderId: null, legType: null },
        });
        await tx.bookingOrder.deleteMany({ where: { id: prepared.order.id } });
      }
    });
    throw error;
  }
}
