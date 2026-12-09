import { BookingAdjustmentType, PaymentMethod, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { prisma } from '../lib/prisma';
import { EmailService } from './email.service';
import { PaymentGatewayFactory, StandardPaymentRequest } from './payment-gateway.factory';
import { calculateDiscountAmount, calculatePaymentFeeQuote } from './payment-fee.service';
import {
  calculateOnlineHoldDeadline,
  getBookingHoldTiers,
  getScheduledDeparture,
} from './booking-hold-policy.service';
import { ensurePesapalReconciliation } from './payment-reconciliation.service';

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
  options: {
    recipientEmail?: string;
    alternateEmailConfirmed?: boolean;
    discount?: {
      amountType: BookingAdjustmentType;
      value: number;
      reason?: string;
    };
  } = {},
) {
  const uniqueBookingIds = Array.from(new Set(bookingIds));
  if (uniqueBookingIds.length !== bookingIds.length || uniqueBookingIds.length < 1 || uniqueBookingIds.length > 20) {
    throw new Error('Select between 1 and 20 unique bookings');
  }

  const prepared = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const holdTiers = await getBookingHoldTiers(tx);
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
            payments: {
              include: { payment: { select: { id: true, status: true } } },
            },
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
    if (bookings.some((booking) => booking.holdExpiresAt && booking.holdExpiresAt <= now)) {
      throw new Error('One or more selected seat holds have expired');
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
      if (
        existingOrder.reservationStatus === 'EXPIRED' ||
        (existingOrder.holdExpiresAt && existingOrder.holdExpiresAt <= now)
      ) {
        throw new Error('The booking order seat hold has expired');
      }
      const selectedIds = new Set(uniqueBookingIds);
      if (
        !['RETURN', 'MULTI_SEAT', 'SUPPORT_PAYMENT'].includes(existingOrder.type) ||
        existingOrder.bookings.length !== uniqueBookingIds.length ||
        existingOrder.bookings.some((booking) => !selectedIds.has(booking.id)) ||
        existingOrder.bookings.some((booking) => booking.status !== 'PENDING')
      ) {
        throw new Error('Select every pending booking in the order');
      }
      if (
        (existingOrder.payment && existingOrder.payment.status !== 'FAILED') ||
        existingOrder.payments.some((link) => link.payment.status !== 'FAILED')
      ) {
        throw new Error('The booking order already has a payment in progress or completed');
      }
      if (!['PENDING', 'FAILED'].includes(existingOrder.paymentStatus)) {
        throw new Error('The booking order is no longer awaiting payment');
      }
    }
    const bookingHoldDeadlines = new Map(bookings.map((booking) => [
      booking.id,
      booking.holdExpiresAt || calculateOnlineHoldDeadline(
        now,
        getScheduledDeparture(booking.travelDate, booking.route.departureTime),
        holdTiers,
      ),
    ]));
    const orderHoldDeadlineCandidates = [
      ...bookingHoldDeadlines.values(),
      ...(existingOrder?.holdExpiresAt ? [existingOrder.holdExpiresAt] : []),
    ];
    const orderHoldExpiresAt = new Date(Math.min(
      ...orderHoldDeadlineCandidates.map((deadline) => deadline.getTime()),
    ));
    for (const booking of bookings) {
      if (!booking.holdExpiresAt) {
        const holdUpdate = await tx.booking.updateMany({
          where: { id: booking.id, status: 'PENDING', holdExpiresAt: null },
          data: { holdExpiresAt: bookingHoldDeadlines.get(booking.id) },
        });
        if (holdUpdate.count !== 1) {
          throw new Error('A selected booking changed while the payment hold was being prepared');
        }
      }
    }

    const userIds = new Set(bookings.map((booking) => booking.userId));
    if (userIds.size !== 1) {
      throw new Error('All selected bookings must belong to the same passenger');
    }

    const passenger = bookings[0].user;
    if (!passenger.email && !options.recipientEmail) {
      throw new Error('The passenger account has no email address for the payment request');
    }
    const recipientEmail = options.recipientEmail?.trim() || passenger.email;
    if (!recipientEmail) throw new Error('A valid email address is required for the payment request');
    if (
      recipientEmail.toLowerCase() !== passenger.email?.toLowerCase() &&
      !options.alternateEmailConfirmed
    ) {
      throw new Error('Confirm that the passenger requested delivery to this alternate email');
    }

    const subtotal = bookings.reduce((sum, booking) => sum + booking.totalAmount, 0);
    const discountAmount = options.discount
      ? calculateDiscountAmount(subtotal, options.discount.amountType, options.discount.value)
      : existingOrder?.discountAmount || 0;
    const discountReason = options.discount?.reason?.trim();
    if (options.discount && !discountReason) {
      throw new Error('A reason is required when applying a discount');
    }
    const discountFields = options.discount
      ? {
          discountType: options.discount.amountType,
          discountValue: options.discount.value,
          discountAmount,
          discountReason,
          discountAppliedById: actor.id,
          discountAppliedAt: new Date(),
        }
      : existingOrder
        ? {
            discountType: existingOrder.discountType,
            discountValue: existingOrder.discountValue,
            discountAmount: existingOrder.discountAmount,
            discountReason: existingOrder.discountReason,
            discountAppliedById: existingOrder.discountAppliedById,
            discountAppliedAt: existingOrder.discountAppliedAt,
          }
        : {
            discountType: null,
            discountValue: null,
            discountAmount: 0,
            discountReason: null,
            discountAppliedById: null,
            discountAppliedAt: null,
          };
    const [feeConfig, otherChargeConfigs] = await Promise.all([
      tx.paymentFeeConfig.findUnique({ where: { method: PaymentMethod.PESAPAL } }),
      tx.bookingOtherChargeConfig.findMany({
        where: { enabled: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const feeQuote = calculatePaymentFeeQuote(
      PaymentMethod.PESAPAL,
      subtotal,
      feeConfig,
      otherChargeConfigs,
      { amount: discountAmount },
      existingOrder
        ? {
            ticketSubtotals: bookings.map((booking) => booking.totalAmount),
            bookingOrderSubtotals: [existingOrder.totalAmount],
          }
        : {
            ticketSubtotals: bookings.map((booking) => booking.totalAmount),
            bookingOrderSubtotals: bookings.map((booking) => booking.totalAmount),
          },
    );
    const previousOrder = existingOrder
      ? {
          id: existingOrder.id,
          type: existingOrder.type,
          paymentStatus: existingOrder.paymentStatus,
          totalAmount: existingOrder.totalAmount,
          discountType: existingOrder.discountType,
          discountValue: existingOrder.discountValue,
          discountAmount: existingOrder.discountAmount,
          discountReason: existingOrder.discountReason,
          discountAppliedById: existingOrder.discountAppliedById,
          discountAppliedAt: existingOrder.discountAppliedAt,
        }
      : null;
    const order = existingOrder
      ? await tx.bookingOrder.update({
          where: { id: existingOrder.id },
          data: {
            type: 'SUPPORT_PAYMENT',
            paymentStatus: 'PENDING',
            totalAmount: subtotal,
            holdExpiresAt: orderHoldExpiresAt,
            ...discountFields,
          },
        })
      : await tx.bookingOrder.create({
          data: {
            userId: passenger.id,
            type: 'SUPPORT_PAYMENT',
            totalAmount: subtotal,
            holdExpiresAt: orderHoldExpiresAt,
            ...discountFields,
          },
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
        bookingOrders: { create: { bookingOrderId: order.id } },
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
            recipientEmail,
            deliveryChannel: 'EMAIL',
            bookingIds: uniqueBookingIds,
            ...(options.discount ? { discountReason: options.discount.reason?.trim() } : {}),
          },
        },
      },
    });

    return { bookings, passenger, recipientEmail, order, payment, feeQuote, previousOrder };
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
    const providerMerchantReference = typeof providerResponse.providerData?.merchantReference === 'string'
      ? providerResponse.providerData.merchantReference
      : prepared.payment.reference || '';

    await prisma.payment.update({
      where: { id: prepared.payment.id },
      data: {
        transactionId: providerResponse.transactionId,
        metadata: {
          ...(prepared.payment.metadata as object || {}),
          providerResponse: {
            transactionId: providerResponse.transactionId,
            status: providerResponse.status,
            checkoutUrl: providerResponse.checkoutUrl,
            providerData: {
              orderTrackingId: providerResponse.transactionId,
              merchantReference: providerMerchantReference,
            },
          },
        },
      },
    });
    try {
      await ensurePesapalReconciliation(prepared.payment.id);
    } catch (reconciliationError) {
      console.error(
        `[PesaPal] Could not create reconciliation record for support payment ${prepared.payment.id}:`,
        reconciliationError,
      );
    }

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
          recipientEmail: prepared.recipientEmail,
          deliveryChannel: 'EMAIL',
          ...(options.discount ? { discountReason: options.discount.reason?.trim() } : {}),
          feeQuote: { ...prepared.feeQuote },
        },
      })),
    });

    const bookingLines = prepared.bookings.map((booking) =>
      `${booking.route.origin} to ${booking.route.destination} — ${booking.travelDate.toLocaleDateString()} — Seat ${booking.seatNumber}`
    );
    const safeCheckoutUrl = escapeHtml(providerResponse.checkoutUrl);
    const passengerName = escapeHtml(`${prepared.passenger.firstName} ${prepared.passenger.lastName}`.trim());
    const otherChargeLines = prepared.feeQuote.otherCharges
      .map((charge) => `<br />${escapeHtml(charge.name)}: UGX ${charge.amount.toLocaleString()}`)
      .join('');
    const discountLine = prepared.feeQuote.discountAmount > 0
      ? `<br />Discount: −UGX ${prepared.feeQuote.discountAmount.toLocaleString()}`
      : '';
    const html = `
      <p>Hello ${passengerName},</p>
      <p>As requested, use the secure PesaPal link below to pay for your TransConnect booking${prepared.bookings.length === 1 ? '' : 's'}.</p>
      <ul>${bookingLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
      <p>Ticket subtotal: UGX ${prepared.feeQuote.subtotal.toLocaleString()}${otherChargeLines}${discountLine}<br />
      Payment service fee: UGX ${prepared.feeQuote.feeAmount.toLocaleString()}<br />
      <strong>Total due: UGX ${prepared.feeQuote.totalAmount.toLocaleString()}</strong></p>
      <p><a href="${safeCheckoutUrl}">Continue to secure PesaPal payment</a></p>
      <p>If you did not request this payment, please contact TransConnect support.</p>`;
    const text = [
      `Hello ${prepared.passenger.firstName},`,
      'As requested, use the secure PesaPal link below to pay for your TransConnect booking(s).',
      ...bookingLines,
      `Ticket subtotal: UGX ${prepared.feeQuote.subtotal.toLocaleString()}`,
      ...prepared.feeQuote.otherCharges.map((charge) => `${charge.name}: UGX ${charge.amount.toLocaleString()}`),
      ...(prepared.feeQuote.discountAmount > 0
        ? [`Discount: -UGX ${prepared.feeQuote.discountAmount.toLocaleString()}`]
        : []),
      `Payment service fee: UGX ${prepared.feeQuote.feeAmount.toLocaleString()}`,
      `Total due: UGX ${prepared.feeQuote.totalAmount.toLocaleString()}`,
      providerResponse.checkoutUrl,
    ].join('\n');
    const email = await EmailService.getInstance().sendEmail(
      prepared.recipientEmail,
      'Your TransConnect payment link',
      html,
      text,
    );

    return {
      orderId: prepared.order.id,
      paymentId: prepared.payment.id,
      emailSent: email.success,
      recipientEmail: prepared.recipientEmail,
      emailError: email.success ? undefined : email.error,
      checkoutUrl: providerResponse.checkoutUrl,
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
            discountType: prepared.previousOrder.discountType,
            discountValue: prepared.previousOrder.discountValue,
            discountAmount: prepared.previousOrder.discountAmount,
            discountReason: prepared.previousOrder.discountReason,
            discountAppliedById: prepared.previousOrder.discountAppliedById,
            discountAppliedAt: prepared.previousOrder.discountAppliedAt,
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
