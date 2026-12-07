import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticateToken, requirePermission } from '../middleware/auth';
import { body, validationResult } from 'express-validator';
import { BookingAdjustmentType, PaymentMethod, PaymentStatus, Booking, Prisma } from '@prisma/client';
import { 
  PaymentGatewayFactory, 
  PaymentError, 
  PaymentValidationError, 
  PaymentNetworkError,
  StandardPaymentRequest 
} from '../services/payment-gateway.factory';
import { NotificationService } from '../services/notification.service';
import { getPaymentFeeQuote, PaymentChargeBases } from '../services/payment-fee.service';
import {
  createSupportPaymentRequest,
  SupportPaymentLinkError,
} from '../services/support-payment-request.service';
import {
  calculateCashHoldDeadline,
  calculateOnlineHoldDeadline,
  getBookingHoldTiers,
  getScheduledDeparture,
} from '../services/booking-hold-policy.service';
import { persistPaymentState } from '../services/payment-state.service';
import {
  ensurePesapalReconciliation,
  flagPesapalReconciliationMismatch,
  refreshPesapalReconciliation,
} from '../services/payment-reconciliation.service';

const router = Router();
const notificationService = NotificationService.getInstance();

router.get('/support/eligible-bookings', [
  authenticateToken,
  requirePermission('payments.create_request'),
], async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim();
  if (search.length < 2) {
    return res.status(400).json({ error: 'Search for a passenger by at least 2 characters' });
  }

  try {
    const now = new Date();
    const bookings = await prisma.booking.findMany({
      where: {
        status: 'PENDING',
        OR: [
          { user: { email: { contains: search, mode: 'insensitive' } } },
          { user: { phone: { contains: search } } },
          { user: { firstName: { contains: search, mode: 'insensitive' } } },
          { user: { lastName: { contains: search, mode: 'insensitive' } } },
        ],
      },
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true } },
        route: { select: { origin: true, destination: true, departureTime: true } },
        payment: { select: { status: true } },
        bookingOrder: {
          include: {
            bookings: { select: { id: true, status: true } },
            payment: { select: { status: true } },
            payments: {
              include: { payment: { select: { status: true } } },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    res.json({
      bookings: bookings
        .filter((booking) => {
          const order = booking.bookingOrder;
          if (
            (booking.holdExpiresAt && booking.holdExpiresAt <= now) ||
            (order && (
              order.reservationStatus !== 'ACTIVE' ||
              (order.holdExpiresAt && order.holdExpiresAt <= now)
            ))
          ) return false;
          const paymentStatuses = [
            order?.payment?.status,
            ...(order?.payments.map((link) => link.payment.status) || []),
            booking.payment?.status,
          ].filter(Boolean);
          if (paymentStatuses.some((status) => status !== 'FAILED')) return false;
          if (!order) return true;
          return (
            ['RETURN', 'MULTI_SEAT', 'SUPPORT_PAYMENT'].includes(order.type) &&
            ['PENDING', 'FAILED'].includes(order.paymentStatus) &&
            order.bookings.length <= 20 &&
            order.bookings.every((item) => item.status === 'PENDING')
          );
        })
        .map((booking) => ({
          id: booking.id,
          travelDate: booking.travelDate,
          seatNumber: booking.seatNumber,
          totalAmount: booking.totalAmount,
          passenger: booking.user,
          route: booking.route,
          previousPaymentStatus:
            booking.bookingOrder?.payments.find((link) => link.payment.status !== 'FAILED')?.payment.status ||
            booking.bookingOrder?.payment?.status ||
            booking.payment?.status ||
            null,
          paymentGroupBookingIds: booking.bookingOrder?.bookings.map((item) => item.id) || [booking.id],
          paymentGroupOrderId: booking.bookingOrderId,
        })),
    });
  } catch (error) {
    console.error('Error searching eligible payment bookings:', error);
    res.status(500).json({ error: 'Failed to search pending bookings' });
  }
});

router.post('/support/request', [
  authenticateToken,
  requirePermission('payments.create_request'),
  body('bookingIds').isArray({ min: 1, max: 20 }),
  body('bookingIds.*').isString(),
  body('recipientEmail').optional({ checkFalsy: true }).isEmail(),
  body('alternateEmailConfirmed').optional().isBoolean(),
  body('discount').optional().custom((discount) =>
    Boolean(
      discount &&
      typeof discount === 'object' &&
      Object.values(BookingAdjustmentType).includes(discount.amountType) &&
      typeof discount.value === 'number' &&
      Number.isFinite(discount.value) &&
      discount.value >= 0 &&
      (discount.amountType !== BookingAdjustmentType.PERCENTAGE || discount.value <= 100) &&
      typeof discount.reason === 'string' &&
      discount.reason.trim().length >= 3 &&
      discount.reason.trim().length <= 500
    )
  ).withMessage('Discount needs a valid type, value, and reason'),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const actor = (req as any).user as { id: string; role: string };
    const result = await createSupportPaymentRequest(req.body.bookingIds, actor, {
      recipientEmail: req.body.recipientEmail,
      alternateEmailConfirmed: req.body.alternateEmailConfirmed === true,
      discount: req.body.discount
        ? {
            amountType: req.body.discount.amountType as BookingAdjustmentType,
            value: Number(req.body.discount.value),
            reason: req.body.discount.reason,
          }
        : undefined,
    });
    if (!result.emailSent) {
      return res.status(502).json({
        error: 'PesaPal payment was created, but the passenger email could not be sent.',
        paymentId: result.paymentId,
        checkoutUrl: result.checkoutUrl,
        quote: result.quote,
      });
    }

    return res.status(201).json({
      orderId: result.orderId,
      paymentId: result.paymentId,
      emailSent: true,
      recipientEmail: result.recipientEmail,
      checkoutUrl: result.checkoutUrl,
      quote: result.quote,
    });
  } catch (error) {
    if (error instanceof SupportPaymentLinkError) {
      return res.status(502).json({
        error: error.message,
        paymentId: error.paymentId,
        checkoutUrl: error.checkoutUrl,
      });
    }

    const message = error instanceof Error ? error.message : 'Failed to create support payment request';
    const status = /select|booking|pending|passenger|email|payment in progress|unique|hold|expired/i.test(message) ? 400 : 500;
    console.error('Error creating support payment request:', error);
    return res.status(status).json({ error: status === 400 ? message : 'Failed to create support payment request' });
  }
});

router.post('/quote', [
  authenticateToken,
  body('bookingId').optional().isString(),
  body('bookingOrderId').optional().isString(),
  body('bookingIds').optional().isArray({ min: 2, max: 10 }),
  body('bookingIds.*').optional().isString(),
  body('method').isIn(Object.values(PaymentMethod)),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const { bookingId, bookingOrderId, bookingIds, method } = req.body;
    const identifierCount = Number(Boolean(bookingId)) + Number(Boolean(bookingOrderId)) + Number(Array.isArray(bookingIds));
    if (identifierCount !== 1) {
      return res.status(400).json({ error: 'Provide exactly one bookingId, bookingIds, or bookingOrderId' });
    }

    const userId = (req as any).user.id as string;
    let subtotal = 0;
    let discountAmount = 0;
    let holdExpiresAt: Date | null = null;
    let holdBookingIds: string[] = [];
    const now = new Date();
    const chargeBases: PaymentChargeBases = { ticketSubtotals: [], bookingOrderSubtotals: [] };
    if (bookingOrderId) {
      const order = await prisma.bookingOrder.findUnique({
        where: { id: bookingOrderId },
        include: { bookings: { select: { id: true, totalAmount: true } } },
      });
      if (!order) return res.status(404).json({ error: 'Booking order not found' });
      if (order.userId !== userId) return res.status(403).json({ error: 'Not authorized for this booking order' });
      if (
        order.reservationStatus === 'EXPIRED' ||
        (order.holdExpiresAt && order.holdExpiresAt <= now)
      ) {
        return res.status(400).json({ error: 'This booking hold has expired. Select available seats to make a new booking.' });
      }
      holdExpiresAt = order.holdExpiresAt;
      holdBookingIds = order.bookings.map((item) => item.id);
      subtotal = order.totalAmount;
      discountAmount = order.discountAmount;
      chargeBases.bookingOrderSubtotals?.push(order.totalAmount);
      chargeBases.ticketSubtotals?.push(...order.bookings.map((item) => item.totalAmount));
    } else if (Array.isArray(bookingIds)) {
      const uniqueIds = Array.from(new Set(bookingIds));
      holdBookingIds = uniqueIds;
      if (uniqueIds.length !== bookingIds.length) {
        return res.status(400).json({ error: 'Booking identifiers must be unique' });
      }
      const bookings = await prisma.booking.findMany({
        where: { id: { in: uniqueIds } },
        select: {
          id: true,
          userId: true,
          status: true,
          bookingOrderId: true,
          holdExpiresAt: true,
          totalAmount: true,
          bookingOrder: {
            select: {
              userId: true,
              reservationStatus: true,
              holdExpiresAt: true,
              totalAmount: true,
              discountAmount: true,
              bookings: { select: { id: true, status: true, totalAmount: true } },
            },
          },
        },
      });
      if (bookings.length !== uniqueIds.length) return res.status(404).json({ error: 'One or more bookings were not found' });
      if (bookings.some((item) => item.userId !== userId)) return res.status(403).json({ error: 'Not authorized for these bookings' });
      if (bookings.some((item) => item.status !== 'PENDING')) return res.status(400).json({ error: 'All bookings must be pending' });
      if (bookings.some((item) =>
        (item.holdExpiresAt && item.holdExpiresAt <= now) ||
        (item.bookingOrder && (
          item.bookingOrder.reservationStatus === 'EXPIRED' ||
          (item.bookingOrder.holdExpiresAt && item.bookingOrder.holdExpiresAt <= now)
        ))
      )) {
        return res.status(400).json({ error: 'One or more booking holds have expired. Select available seats to make a new booking.' });
      }
      const bookingDeadlines = bookings.flatMap((item) => [
        item.holdExpiresAt,
        item.bookingOrder?.holdExpiresAt,
      ]).filter((deadline): deadline is Date => Boolean(deadline));
      holdExpiresAt = bookingDeadlines.length
        ? new Date(Math.min(...bookingDeadlines.map((deadline) => deadline.getTime())))
        : null;
      const selectedIds = new Set(uniqueIds);
      const countedOrderIds = new Set<string>();
      for (const booking of bookings) {
        if (!booking.bookingOrderId) {
          subtotal += booking.totalAmount;
          chargeBases.ticketSubtotals?.push(booking.totalAmount);
          chargeBases.bookingOrderSubtotals?.push(booking.totalAmount);
          continue;
        }

        const order = booking.bookingOrder;
        if (!order || order.userId !== userId) {
          return res.status(403).json({ error: 'Not authorized for this booking order' });
        }
        if (countedOrderIds.has(booking.bookingOrderId)) continue;
        if (order.bookings.some((item) => item.status !== 'PENDING' || !selectedIds.has(item.id))) {
          return res.status(400).json({ error: 'Select every pending ticket in each booking order' });
        }
        countedOrderIds.add(booking.bookingOrderId);
        subtotal += order.totalAmount;
        discountAmount += order.discountAmount;
        chargeBases.bookingOrderSubtotals?.push(order.totalAmount);
        chargeBases.ticketSubtotals?.push(...order.bookings.map((item) => item.totalAmount));
      }
    } else {
      const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
      if (!booking) return res.status(404).json({ error: 'Booking not found' });
      if (booking.userId !== userId) return res.status(403).json({ error: 'Not authorized for this booking' });
      if (booking.status !== 'PENDING') return res.status(400).json({ error: 'Booking must be pending' });
      if (booking.holdExpiresAt && booking.holdExpiresAt <= now) {
        return res.status(400).json({ error: 'This booking hold has expired. Select available seats to make a new booking.' });
      }
      if (booking.bookingOrderId) {
        const order = await prisma.bookingOrder.findUnique({
          where: { id: booking.bookingOrderId },
          include: { bookings: { select: { id: true, totalAmount: true } } },
        });
        if (!order || order.userId !== userId) return res.status(403).json({ error: 'Not authorized for this booking order' });
        if (
          order.reservationStatus === 'EXPIRED' ||
          (order.holdExpiresAt && order.holdExpiresAt <= now)
        ) {
          return res.status(400).json({ error: 'This booking hold has expired. Select available seats to make a new booking.' });
        }
        holdExpiresAt = order.holdExpiresAt;
        holdBookingIds = order.bookings.map((item) => item.id);
        subtotal = order.totalAmount;
        discountAmount = order.discountAmount;
        chargeBases.bookingOrderSubtotals?.push(order.totalAmount);
        chargeBases.ticketSubtotals?.push(...order.bookings.map((item) => item.totalAmount));
      } else {
        holdBookingIds = [booking.id];
        holdExpiresAt = booking.holdExpiresAt;
        subtotal = booking.totalAmount;
        chargeBases.ticketSubtotals?.push(booking.totalAmount);
        chargeBases.bookingOrderSubtotals?.push(booking.totalAmount);
      }
    }

    if (method === PaymentMethod.CASH) {
      const holdBookings = await prisma.booking.findMany({
        where: { id: { in: holdBookingIds } },
        select: {
          travelDate: true,
          route: { select: { departureTime: true } },
        },
      });
      if (holdBookings.length !== holdBookingIds.length) {
        return res.status(404).json({ error: 'One or more bookings were not found' });
      }
      try {
        const cashDeadlines = holdBookings.map((item) =>
          calculateCashHoldDeadline(
            getScheduledDeparture(item.travelDate, item.route.departureTime),
            now,
          )
        );
        holdExpiresAt = new Date(Math.min(...cashDeadlines.map((deadline) => deadline.getTime())));
      } catch (holdError) {
        if (holdError instanceof Error && holdError.message === 'Scheduled departure has passed') {
          return res.status(400).json({ error: holdError.message });
        }
        throw holdError;
      }
    }

    return res.json({
      ...(await getPaymentFeeQuote(method as PaymentMethod, subtotal, {
      amount: discountAmount,
      }, chargeBases)),
      reservationStatus: 'ACTIVE',
      holdExpiresAt,
    });
  } catch (error) {
    console.error('Error calculating payment quote:', error);
    return res.status(500).json({ error: 'Failed to calculate payment total' });
  }
});

// Initiate payment for a booking
router.post('/initiate', [
  authenticateToken,
  body('bookingId').optional().isString(),
  body('bookingOrderId').optional().isString(),
  body('bookingIds').optional().isArray({ min: 2, max: 10 }),
  body('bookingIds.*').optional().isString(),
  body('method').isIn(['PESAPAL', 'CASH']).withMessage('Valid payment method is required (PESAPAL or CASH)'),
  body('phoneNumber').optional({ checkFalsy: true }).isMobilePhone('any').withMessage('Valid phone number is required for mobile money payments'),
  body('totalAmount').optional().isNumeric().withMessage('totalAmount must be a number'),
  body('returnTo').optional().matches(/^\/operator\/[A-Za-z0-9-]+$/).withMessage('returnTo must be an operator portal path')
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const {
      bookingId,
      bookingOrderId,
      bookingIds,
      method,
      phoneNumber,
      returnTo,
    } = req.body;
    const userId = (req as any).user.id;
    let paymentOrderIds: string[] = [];
    let chargeBases: PaymentChargeBases = { ticketSubtotals: [], bookingOrderSubtotals: [] };
    const holdDeadlineByBooking = new Map<string, Date>();
    const holdDeadlineByOrder = new Map<string, Date>();

    const identifierCount = Number(Boolean(bookingId)) + Number(Boolean(bookingOrderId)) + Number(Array.isArray(bookingIds));
    if (identifierCount !== 1) {
      return res.status(400).json({ error: 'Provide exactly one bookingId, bookingIds, or bookingOrderId' });
    }

    let order: any = null;
    let booking: any = null;
    if (bookingOrderId) {
      order = await prisma.bookingOrder.findUnique({
        where: { id: bookingOrderId },
        include: {
          bookings: {
            include: {
              route: true,
              user: {
                select: { id: true, firstName: true, lastName: true, phone: true, email: true },
              },
            },
          },
        },
      });
      if (!order) {
        return res.status(404).json({ error: 'Booking order not found' });
      }
      if (order.userId !== userId) {
        return res.status(403).json({ error: 'Not authorized for this booking order' });
      }
      if (order.paymentStatus === 'COMPLETED') {
        return res.status(400).json({ error: 'Payment already completed for this booking order' });
      }
      paymentOrderIds = [order.id];
      chargeBases = {
        ticketSubtotals: order.bookings.map((item: any) => item.totalAmount),
        bookingOrderSubtotals: [order.totalAmount],
      };
      booking = order.bookings.find((item: any) => item.legType === 'OUTBOUND') || order.bookings[0];
      if (!booking || order.bookings.some((item: any) => item.status !== 'PENDING')) {
        return res.status(400).json({ error: 'Booking order is not in pending status' });
      }
    } else if (Array.isArray(bookingIds)) {
      const uniqueIds = Array.from(new Set(bookingIds));
      if (uniqueIds.length !== bookingIds.length) {
        return res.status(400).json({ error: 'Booking identifiers must be unique' });
      }

      const selectedBookings = await prisma.booking.findMany({
        where: { id: { in: uniqueIds } },
        include: {
          route: true,
          user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
          payment: { select: { status: true } },
        },
      });
      if (selectedBookings.length !== uniqueIds.length) {
        return res.status(404).json({ error: 'One or more bookings were not found' });
      }
      if (selectedBookings.some((item) => item.userId !== userId)) {
        return res.status(403).json({ error: 'Not authorized for these bookings' });
      }
      if (selectedBookings.some((item) => item.status !== 'PENDING')) {
        return res.status(400).json({ error: 'All bookings must be in pending status' });
      }
      if (selectedBookings.some((item) => item.holdExpiresAt && item.holdExpiresAt <= new Date())) {
        return res.status(400).json({ error: 'One or more booking holds have expired. Select available seats to make a new booking.' });
      }
      const orderIds = Array.from(new Set(
        selectedBookings.map((item) => item.bookingOrderId).filter((id): id is string => Boolean(id))
      ));
      if (method === 'CASH' && new Set(selectedBookings.map((item) => item.route.operatorId)).size > 1) {
        return res.status(400).json({ error: 'Cash payments can only combine orders for the same operator' });
      }
      const standaloneBookings = selectedBookings.filter((item) => !item.bookingOrderId);
      if (standaloneBookings.some((item) => item.payment && item.payment.status !== 'FAILED')) {
        return res.status(400).json({ error: 'A selected booking already has a payment in progress or completed' });
      }
      if (standaloneBookings.length > 0 && orderIds.length > 0) {
        const groupPayments = await prisma.payment.findMany({
          where: {
            OR: [
              { bookingOrderId: { in: orderIds } },
              { bookingOrders: { some: { bookingOrderId: { in: orderIds } } } },
            ],
            status: { in: ['PENDING', 'COMPLETED'] },
          },
        });
        for (const groupPayment of groupPayments) {
          if (groupPayment.status === 'COMPLETED') {
            return res.status(400).json({ error: 'Payment already completed for one or more selected booking orders' });
          }
          if (groupPayment.createdAt >= new Date(Date.now() - 15 * 60 * 1000)) {
            return res.status(400).json({ error: 'A selected booking order already has a payment in progress' });
          }
          await persistPaymentState(groupPayment, 'FAILED');
        }
      }

      if (standaloneBookings.length > 0) {
        const subtotal = standaloneBookings.reduce((sum, item) => sum + item.totalAmount, 0);
        const standaloneIds = standaloneBookings.map((item) => item.id);
        const standaloneOrder = await prisma.$transaction(async (tx) => {
          const currentBookings = await tx.booking.findMany({
            where: { id: { in: standaloneIds }, userId, status: 'PENDING', bookingOrderId: null },
            select: {
              id: true,
              holdExpiresAt: true,
              payment: { select: { status: true } },
            },
          });
          if (currentBookings.length !== standaloneIds.length ||
              currentBookings.some((item) =>
                (item.payment && item.payment.status !== 'FAILED') ||
                (item.holdExpiresAt && item.holdExpiresAt <= new Date())
              )) {
            throw new Error('Selected bookings are no longer available for payment');
          }
          const currentDeadlines = currentBookings
            .map((item) => item.holdExpiresAt)
            .filter((deadline): deadline is Date => Boolean(deadline));
          const createdOrder = await tx.bookingOrder.create({
            data: {
              userId,
              type: 'MULTI_SEAT',
              totalAmount: subtotal,
              ...(currentDeadlines.length > 0
                ? { holdExpiresAt: new Date(Math.min(...currentDeadlines.map((deadline) => deadline.getTime()))) }
                : {}),
            },
          });
          const attached = await tx.booking.updateMany({
            where: { id: { in: standaloneIds }, userId, status: 'PENDING', bookingOrderId: null },
            data: { bookingOrderId: createdOrder.id, legType: 'OUTBOUND' },
          });
          if (attached.count !== standaloneIds.length) {
            throw new Error('Selected bookings changed while payment was being prepared');
          }
          return createdOrder;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        orderIds.push(standaloneOrder.id);
      }

      const selectedIdSet = new Set(uniqueIds);
      const orders = orderIds.length > 0
        ? await prisma.bookingOrder.findMany({
            where: { id: { in: orderIds } },
            include: {
              bookings: {
                include: {
                  route: true,
                  user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
                },
              },
            },
          })
        : [];
      if (orders.length !== orderIds.length || orders.some((item) => item.userId !== userId)) {
        return res.status(403).json({ error: 'Not authorized for these booking orders' });
      }
      if (orders.some((item) =>
        item.paymentStatus === 'COMPLETED' ||
        item.reservationStatus === 'EXPIRED' ||
        (item.holdExpiresAt && item.holdExpiresAt <= new Date()) ||
        item.bookings.length === 0 ||
        item.bookings.some((ticket) =>
          ticket.status !== 'PENDING' ||
          !selectedIdSet.has(ticket.id) ||
          (ticket.holdExpiresAt && ticket.holdExpiresAt <= new Date())
        )
      )) {
        return res.status(400).json({ error: 'Select every active pending ticket in each booking order' });
      }

      const selectedOrderIds = new Set(
        selectedBookings.map((item) => item.bookingOrderId).filter((id): id is string => Boolean(id))
      );
      chargeBases = {
        ticketSubtotals: selectedBookings.map((item) => item.totalAmount),
        bookingOrderSubtotals: [
          ...orders.filter((item) => selectedOrderIds.has(item.id)).map((item) => item.totalAmount),
          ...selectedBookings.filter((item) => !item.bookingOrderId).map((item) => item.totalAmount),
        ],
      };
      paymentOrderIds = orderIds;
      order = orders.length === 1 ? orders[0] : null;
      const orderBookings = orders.flatMap((item) => item.bookings);
      booking = orderBookings.find((item) => item.legType === 'OUTBOUND') || orderBookings[0] || selectedBookings[0];
    } else {
      booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          route: true,
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              phone: true,
              email: true
            }
          }
        }
      });
      if (booking?.bookingOrderId) {
        order = await prisma.bookingOrder.findUnique({
          where: { id: booking.bookingOrderId },
          include: {
            bookings: {
              include: {
                route: true,
                user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
              },
            },
          },
        });
        if (order) {
          paymentOrderIds = [order.id];
          chargeBases = {
            ticketSubtotals: order.bookings.map((item: any) => item.totalAmount),
            bookingOrderSubtotals: [order.totalAmount],
          };
          booking = order.bookings.find((item: any) => item.id === bookingId) || order.bookings[0];
        }
      }
    }

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }
    if (!chargeBases.bookingOrderSubtotals?.length) {
      chargeBases = {
        ticketSubtotals: [booking.totalAmount],
        bookingOrderSubtotals: [booking.totalAmount],
      };
    }

    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized for this booking' });
    }

    if (booking.status !== 'PENDING') {
      return res.status(400).json({ error: 'Booking is not in pending status' });
    }

    const now = new Date();
    const holdOrders = paymentOrderIds.length > 0
      ? await prisma.bookingOrder.findMany({
          where: { id: { in: paymentOrderIds } },
          include: {
            bookings: {
              include: { route: { select: { departureTime: true } } },
            },
          },
        })
      : [];
    if (holdOrders.some((item) =>
      item.reservationStatus !== 'ACTIVE' ||
      (item.holdExpiresAt && item.holdExpiresAt <= now)
    )) {
      return res.status(400).json({ error: 'One or more booking holds have expired. Select available seats to make a new booking.' });
    }

    const holdBookings = holdOrders.length > 0
      ? holdOrders.flatMap((item) => item.bookings)
      : [booking];
    if (holdBookings.some((item: any) =>
      item.status !== 'PENDING' ||
      (item.holdExpiresAt && item.holdExpiresAt <= now)
    )) {
      return res.status(400).json({ error: 'One or more booking holds have expired. Select available seats to make a new booking.' });
    }

    const holdTiers = method === 'CASH' ? [] : await getBookingHoldTiers();
    for (const holdBooking of holdBookings) {
      const scheduledDeparture = getScheduledDeparture(
        holdBooking.travelDate,
        holdBooking.route.departureTime
      );
      const holdDeadline = method === 'CASH'
        ? calculateCashHoldDeadline(scheduledDeparture, now)
        : holdBooking.holdExpiresAt || calculateOnlineHoldDeadline(now, scheduledDeparture, holdTiers);
      holdDeadlineByBooking.set(holdBooking.id, holdDeadline);

      if (holdBooking.bookingOrderId) {
        const currentOrderDeadline = holdDeadlineByOrder.get(holdBooking.bookingOrderId);
        if (!currentOrderDeadline || holdDeadline < currentOrderDeadline) {
          holdDeadlineByOrder.set(holdBooking.bookingOrderId, holdDeadline);
        }
      }
    }

    const activePayments = paymentOrderIds.length > 0
      ? await prisma.payment.findMany({
          where: {
            OR: [
              { bookingOrderId: { in: paymentOrderIds } },
              { bookingOrders: { some: { bookingOrderId: { in: paymentOrderIds } } } },
            ],
            status: { in: ['PENDING', 'COMPLETED'] },
          },
          include: { bookingOrders: { select: { bookingOrderId: true } } },
        })
      : [
          await prisma.payment.findFirst({
            where: {
              ...(order ? { bookingOrderId: order.id } : { bookingId: booking.id }),
              status: { in: ['PENDING', 'COMPLETED'] },
            },
            include: { bookingOrders: { select: { bookingOrderId: true } } },
          }),
        ].filter((payment) => payment !== null);

    const staleThreshold = new Date(Date.now() - 15 * 60 * 1000);
    const currentActivePayments: typeof activePayments = [];
    for (const activePayment of activePayments) {
      if (activePayment.status === 'COMPLETED') {
        return res.status(400).json({ error: 'Payment already completed for one or more selected booking orders' });
      }
      if (activePayment.createdAt < staleThreshold) {
        await persistPaymentState(activePayment, 'FAILED');
      } else {
        currentActivePayments.push(activePayment);
      }
    }
    if (currentActivePayments.length > 1) {
      return res.status(400).json({ error: 'One or more selected booking orders already have a payment in progress' });
    }

    const existingPayment = currentActivePayments[0];
    if (existingPayment) {
      const existingOrderIds = new Set([
        ...(existingPayment.bookingOrderId ? [existingPayment.bookingOrderId] : []),
        ...existingPayment.bookingOrders.map((link) => link.bookingOrderId),
      ]);
      const exactOrderSelection = paymentOrderIds.length === existingOrderIds.size &&
        paymentOrderIds.every((id) => existingOrderIds.has(id));
      if (paymentOrderIds.length > 0 && !exactOrderSelection) {
        return res.status(400).json({ error: 'A selected booking order already has a different payment in progress' });
      } else if (existingPayment.method !== method) {
        await persistPaymentState(existingPayment, 'FAILED', {
          metadata: {
            ...((existingPayment.metadata as object) || {}),
            supersededAt: new Date().toISOString(),
            supersededByMethod: method
          }
        });
      } else {
        const providerResponse = (existingPayment.metadata as {
          providerResponse?: { checkoutUrl?: string };
        } | null)?.providerResponse;
        const existingHoldDeadlines = [
          ...holdDeadlineByBooking.values(),
          ...holdDeadlineByOrder.values(),
        ];
        const existingHoldExpiresAt = existingHoldDeadlines.length > 0
          ? new Date(Math.min(...existingHoldDeadlines.map((deadline) => deadline.getTime())))
          : null;

        return res.json({
          paymentId: existingPayment.id,
          paymentReference: existingPayment.reference,
          status: existingPayment.status,
          reservationStatus: 'ACTIVE',
          holdExpiresAt: existingHoldExpiresAt,
          transactionId: existingPayment.transactionId,
          checkoutUrl: providerResponse?.checkoutUrl,
          message: `Payment already initiated for this ${paymentOrderIds.length > 0 ? 'order' : 'booking'}`
        });
      }
    }

    // Demo mode: use PAYMENT_DEMO_MODE=true in .env to skip real payment provider calls
    const demoMode = process.env.PAYMENT_DEMO_MODE === 'true';

    // Validate phone number for mobile money payments (skip in demo mode and for redirect-based providers like PesaPal)
    if (!demoMode && PaymentGatewayFactory.isOnlinePayment(method as PaymentMethod) && !PaymentGatewayFactory.isRedirectPayment(method as PaymentMethod)) {
      if (!phoneNumber) {
        return res.status(400).json({ error: 'Phone number is required for mobile money payments' });
      }

      const isValidPhone = await PaymentGatewayFactory.validatePaymentMethod(
        method as PaymentMethod, 
        phoneNumber, 
        'UG'
      );

      if (!isValidPhone) {
        return res.status(400).json({ 
          error: `Phone number is not registered for ${PaymentGatewayFactory.getMethodDisplayName(method as PaymentMethod)}` 
        });
      }
    }

    const linkedOrders = paymentOrderIds.length > 0
      ? await prisma.bookingOrder.findMany({ where: { id: { in: paymentOrderIds } } })
      : [];
    const subtotalAmount = linkedOrders.length > 0
      ? linkedOrders.reduce((sum, item) => sum + item.totalAmount, 0)
      : booking.totalAmount;
    const feeQuote = await getPaymentFeeQuote(method as PaymentMethod, subtotalAmount, {
      amount: linkedOrders.reduce((sum, item) => sum + item.discountAmount, 0),
    }, chargeBases);
    const chargeAmount = feeQuote.totalAmount;

    // Remove any previously failed payment so we can create a fresh one
    // (bookingId has a unique constraint — only one payment row per booking)
    const failedPaymentConditions: Prisma.PaymentWhereInput[] = [
      { bookingId: { in: Array.isArray(bookingIds) ? bookingIds : [booking.id] } },
    ];
    if (paymentOrderIds.length > 0) {
      failedPaymentConditions.push(
        { bookingOrderId: { in: paymentOrderIds } },
        { bookingOrders: { some: { bookingOrderId: { in: paymentOrderIds } } } }
      );
    }
    await prisma.payment.deleteMany({
      where: {
        OR: failedPaymentConditions,
        status: 'FAILED',
      }
    });

    // Generate payment reference
    const paymentReference = `PAY${Date.now()}${Math.random().toString(36).substr(2, 4).toUpperCase()}`;

    // Create payment record
    const payment = await prisma.$transaction(async (tx) => {
      for (const [holdBookingId, holdDeadline] of holdDeadlineByBooking) {
        const bookingUpdate = await tx.booking.updateMany({
          where: {
            id: holdBookingId,
            status: 'PENDING',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { holdExpiresAt: holdDeadline },
        });
        if (bookingUpdate.count !== 1) {
          throw new Error('Booking hold expired before payment could be initiated');
        }
      }
      for (const [holdOrderId, holdDeadline] of holdDeadlineByOrder) {
        const orderUpdate = await tx.bookingOrder.updateMany({
          where: {
            id: holdOrderId,
            reservationStatus: 'ACTIVE',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { holdExpiresAt: holdDeadline },
        });
        if (orderUpdate.count !== 1) {
          throw new Error('Booking order hold expired before payment could be initiated');
        }
      }

      const createdPayment = await tx.payment.create({
        data: {
          bookingId: booking.id,
          ...(paymentOrderIds.length === 1 ? { bookingOrderId: paymentOrderIds[0] } : {}),
          ...(paymentOrderIds.length > 0
            ? { bookingOrders: { create: paymentOrderIds.map((id) => ({ bookingOrderId: id })) } }
            : {}),
          userId,
          amount: chargeAmount,
          method: method as PaymentMethod,
          reference: paymentReference,
          status: 'PENDING',
          metadata: {
            phoneNumber,
            country: 'UG',
            currency: 'UGX',
            feeQuote: { ...feeQuote },
          }
        }
      });
      if (paymentOrderIds.length > 0) {
        await tx.bookingOrder.updateMany({
          where: { id: { in: paymentOrderIds } },
          data: { paymentStatus: 'PENDING' },
        });
      }
      return createdPayment;
    });

    let paymentResponse;

    try {
      if (method === 'CASH') {
        // For cash payments, just mark as pending for operator confirmation
        paymentResponse = {
          transactionId: paymentReference,
          status: 'PENDING' as const,
          checkoutUrl: undefined
        };
      } else if (demoMode) {
        // Demo mode: immediately complete payment for testing
        paymentResponse = {
          transactionId: paymentReference,
          status: 'SUCCESSFUL' as const,
          checkoutUrl: undefined
        };
        
        await persistPaymentState(payment, 'COMPLETED', {
          transactionId: paymentReference,
          metadata: {
            ...(payment.metadata as object || {}),
            demoModeCompleted: true,
            completedAt: new Date().toISOString()
          }
        });
        
        console.log(`Demo payment ${payment.id} completed immediately`);
        
      } else {
        // Process online payment with actual provider
        const provider = PaymentGatewayFactory.getProvider(method as PaymentMethod);
        
        const paymentRequest: StandardPaymentRequest & {
          userEmail?: string;
          userFirstName?: string;
          userLastName?: string;
          callbackUrl?: string;
          cancellationUrl?: string;
        } = {
          amount: chargeAmount,
          currency: 'UGX',
          reference: paymentReference,
          phoneNumber: phoneNumber || booking.user.phone || '',
          description: `Bus ticket: ${booking.route.origin} to ${booking.route.destination}`,
          country: 'UG',
          // PesaPal extras
          userEmail:     (booking.user as any).email || '',
          userFirstName: booking.user.firstName,
          userLastName:  booking.user.lastName,
          callbackUrl:   `${process.env.FRONTEND_URL || 'https://transconnect.app'}/payment/callback?paymentId=${payment.id}&bookingId=${payment.bookingId}&ref=${paymentReference}${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ''}`,
          cancellationUrl: `${process.env.FRONTEND_URL || 'https://transconnect.app'}/payment/cancelled?paymentId=${payment.id}&bookingId=${payment.bookingId}&ref=${paymentReference}`,
        };

        paymentResponse = await provider.requestPayment(paymentRequest);

        // Update payment with provider response
        await prisma.payment.update({
          where: { id: payment.id },
          data: {
            transactionId: paymentResponse.transactionId,
            metadata: {
              ...(payment.metadata as object || {}),
              providerResponse: paymentResponse
            }
          }
        });
        if (method === PaymentMethod.PESAPAL) {
          try {
            await ensurePesapalReconciliation(payment.id);
          } catch (reconciliationError) {
            console.error(`[PesaPal] Could not create reconciliation record for payment ${payment.id}:`, reconciliationError);
          }
        }
      }

      // Get the current payment status and booking (in case it was updated in demo mode)
      const currentPayment = await prisma.payment.findUnique({
        where: { id: payment.id }
      });

      // Get updated booking with QR code if payment completed
      let updatedBooking: (Booking & {
        route: {
          operator: any;
        } & any;
      }) | null = null;
      if (currentPayment?.status === 'COMPLETED') {
        updatedBooking = await prisma.booking.findUnique({
          where: { id: payment.bookingId },
          include: {
            route: {
              include: {
                operator: true
              }
            }
          }
        });
      }
      const orderBookings = paymentOrderIds.length > 0
        ? await prisma.booking.findMany({
            where: { bookingOrderId: { in: paymentOrderIds } },
            include: { route: { select: { origin: true, destination: true, departureTime: true } } },
          })
        : [];
      const holdDeadlineValues = Array.from(holdDeadlineByBooking.values());
      const paymentHoldExpiresAt = holdDeadlineValues.length > 0
        ? new Date(Math.min(...holdDeadlineValues.map((deadline) => deadline.getTime())))
        : null;

      res.json({
        paymentId: payment.id,
        bookingOrderId: order?.id,
        ...(paymentOrderIds.length > 1 ? { bookingOrderIds: paymentOrderIds } : {}),
        paymentReference,
        status: currentPayment?.status || payment.status,
        provider: PaymentGatewayFactory.getMethodDisplayName(method as PaymentMethod),
        transactionId: paymentResponse.transactionId,
        checkoutUrl: paymentResponse.checkoutUrl,
        message: demoMode && currentPayment?.status === 'COMPLETED' 
          ? 'Demo payment completed successfully' 
          : (paymentResponse.reason || 'Payment initiated successfully'),
        amount: currentPayment?.amount || payment.amount,
        reservationStatus: 'ACTIVE',
        holdExpiresAt: paymentHoldExpiresAt,
        feeQuote,
        qrCode: updatedBooking?.qrCode || null,
        bookingDetails: updatedBooking ? {
          id: updatedBooking.id,
          status: updatedBooking.status,
          qrCode: updatedBooking.qrCode
        } : null,
        ...(orderBookings.length > 0 ? { bookings: orderBookings } : {}),
      });
    } catch (error) {
      if (method === PaymentMethod.PESAPAL && paymentResponse?.transactionId) {
        console.error(`[PesaPal] Provider accepted payment ${payment.id}, but response finalization failed:`, error);
        return res.status(502).json({
          error: 'PesaPal accepted the payment request, but TransConnect could not finish recording its status. Do not start another payment yet; check this booking or contact support.',
          paymentId: payment.id,
          paymentReference,
          retryable: false,
        });
      }

      // Handle payment provider errors
      if (error instanceof PaymentError) {
        await persistPaymentState(payment, 'FAILED', {
          metadata: {
            ...(payment.metadata as object || {}),
            error: {
              code: error.code,
              message: error.message,
              provider: error.provider
            }
          }
        });

        return res.status(400).json({
          error: error.message,
          code: error.code,
          retryable: error.retryable
        });
      }

      // For all other errors, also mark payment FAILED so the user can retry
      await persistPaymentState(payment, 'FAILED', {
        metadata: {
          ...(payment.metadata as object || {}),
          error: {
            message: error instanceof Error ? error.message : 'Unknown error'
          }
        }
      });

      throw error; // Re-throw to outer catch for logging + response
    }
  } catch (error) {
    console.error('Error initiating payment:', error);
    const msg = error instanceof Error ? error.message : '';
    if (msg.includes('PESAPAL_CONSUMER_KEY') || msg.includes('PESAPAL_CONSUMER_SECRET')) {
      return res.status(503).json({ error: 'PesaPal payment is not yet configured on this server. Please use MTN Mobile Money, Airtel Money, or Cash.' });
    }
    res.status(500).json({ error: 'Failed to initiate payment' });
  }
});

// Verify payment status
router.get('/:paymentId/status', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { paymentId } = req.params;
    const userId = (req as any).user.id;

    // Support lookup by UUID id OR by payment reference string (PAY...)
    const payment = await prisma.payment.findFirst({
      where: {
        OR: [
          { id: paymentId },
          { reference: paymentId }
        ]
      },
      include: {
        booking: {
          select: {
            userId: true,
            status: true
          }
        }
      }
    });

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.booking.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized to view this payment' });
    }

    let currentStatus = payment.status;
    let statusMessage = 'Payment status checked';
    let completionNeedsReview = false;
    let reconciliationSnapshot: {
      status: string;
      lastCheckedAt: Date | null;
      nextCheckAt: Date | null;
    } | null = null;

    if (payment.method === PaymentMethod.PESAPAL) {
      try {
        const reconciliation = await ensurePesapalReconciliation(payment.id);
        const result = await refreshPesapalReconciliation(reconciliation.id);
        const refreshedPayment = await prisma.payment.findUnique({ where: { id: payment.id } });
        reconciliationSnapshot = await prisma.paymentReconciliation.findUnique({
          where: { paymentId: payment.id },
          select: { status: true, lastCheckedAt: true, nextCheckAt: true },
        });
        if (refreshedPayment) currentStatus = refreshedPayment.status;
        completionNeedsReview = 'status' in result && result.status === 'MANUAL_REVIEW';
        statusMessage = completionNeedsReview
          ? 'Payment needs review. Your seat is not confirmed until TransConnect completes verification.'
          : 'PesaPal payment status checked';
        if ('error' in result) {
          statusMessage = 'Unable to verify with PesaPal: ' + result.error;
        } else if ('conflict' in result) {
          statusMessage = 'Payment status is already being reviewed or reconciled.';
        }
      } catch (error) {
        console.error('Error reconciling PesaPal payment status:', error);
        statusMessage = 'Unable to verify with PesaPal';
      }
    // For other online payments, verify status with their payment gateway.
    } else if (PaymentGatewayFactory.isOnlinePayment(payment.method) && payment.transactionId) {
      try {
        const provider = PaymentGatewayFactory.getProvider(payment.method);
        
        const additionalData = payment.method === 'AIRTEL_MONEY' 
          ? { country: 'UG', currency: 'UGX' }
          : undefined;

        const gatewayStatus = await provider.getTransactionStatus(
          payment.transactionId, 
          additionalData
        );

        // Map provider status to our status
        let newStatus: PaymentStatus = payment.status;
        if (gatewayStatus.status === 'SUCCESSFUL') {
          newStatus = 'COMPLETED';
        } else if (gatewayStatus.status === 'FAILED') {
          newStatus = 'FAILED';
        }

        // Update payment status if changed
        if (newStatus !== payment.status) {
          const stateApplied = await persistPaymentState(payment, newStatus, {
            metadata: {
              ...(payment.metadata as object || {}),
              lastStatusCheck: new Date().toISOString(),
              providerTransactionId: gatewayStatus.providerTransactionId
            }
          });

          if (newStatus === 'COMPLETED' && !stateApplied) {
            completionNeedsReview = true;
          } else {
            currentStatus = newStatus;

            // If payment completed, update booking status
            if (newStatus === 'COMPLETED') {
              const booking = await prisma.booking.findUnique({
                where: { id: payment.bookingId },
                include: {
                  user: true,
                  route: true
                }
              });
              if (!booking) {
                throw new Error(`Booking ${payment.bookingId} was not found after payment completion`);
              }

              statusMessage = 'Payment completed successfully';
              console.log(`Payment ${payment.id} completed`);

              // Send payment success notification
              try {
                await notificationService.sendPaymentConfirmation({
                  userId: payment.userId,
                  bookingId: payment.bookingId,
                  passengerName: `${booking.user.firstName} ${booking.user.lastName}`,
                  amount: payment.amount,
                  method: PaymentGatewayFactory.getMethodDisplayName(payment.method),
                  transactionId: payment.transactionId || payment.reference || payment.id,
                });
              } catch (notificationError) {
                console.error('Error sending payment confirmation notification:', notificationError);
              }
            } else if (newStatus === 'FAILED') {
              statusMessage = 'Payment failed';

              // Send payment failed notification
              try {
                await notificationService.sendPaymentFailed({
                  userId: payment.userId,
                  bookingId: payment.bookingId,
                  amount: payment.amount,
                  method: PaymentGatewayFactory.getMethodDisplayName(payment.method),
                  reason: gatewayStatus.message || 'Payment processing failed',
                });
              } catch (notificationError) {
                console.error('Error sending payment failed notification:', notificationError);
              }
            }
          }
        }

        statusMessage = completionNeedsReview
          ? 'The provider reports payment completed, but the seat hold has expired. Contact support for payment review.'
          : gatewayStatus.message || statusMessage;
      } catch (error) {
        console.error('Error checking payment status with provider:', error);
        // Continue with current status if provider check fails
        statusMessage = 'Unable to verify with payment provider';
      }
    }

    const linkedOrderIds = await prisma.paymentBookingOrder.findMany({
      where: { paymentId: payment.id },
      select: { bookingOrderId: true },
    });
    const statusOrderIds = Array.from(new Set([
      ...(payment.bookingOrderId ? [payment.bookingOrderId] : []),
      ...linkedOrderIds.map((link) => link.bookingOrderId),
    ]));
    const statusBookings = statusOrderIds.length > 0
      ? await prisma.booking.findMany({
          where: { bookingOrderId: { in: statusOrderIds } },
          include: { route: { select: { origin: true, destination: true, departureTime: true } } },
          orderBy: [{ legType: 'asc' }, { createdAt: 'asc' }],
        })
      : [];
    const primaryBooking = await prisma.booking.findUnique({
      where: { id: payment.bookingId },
      include: { route: { select: { origin: true, destination: true, departureTime: true } } },
    });
    const statusOrders = statusOrderIds.length > 0
      ? await prisma.bookingOrder.findMany({
          where: { id: { in: statusOrderIds } },
          select: { reservationStatus: true, holdExpiresAt: true },
        })
      : [];
    const bookingHoldDeadlines = [
      ...statusOrders.map((item) => item.holdExpiresAt),
      ...statusBookings.map((item) => item.holdExpiresAt),
      primaryBooking?.holdExpiresAt ?? null,
    ].filter((deadline): deadline is Date => Boolean(deadline));
    const holdExpiresAt = bookingHoldDeadlines.length > 0
      ? new Date(Math.min(...bookingHoldDeadlines.map((deadline) => deadline.getTime())))
      : null;
    const statusCheckedAt = new Date();
    const reservationStatus = statusOrders.some((item) => item.reservationStatus === 'EXPIRED') ||
      statusBookings.some((item) => item.status === 'EXPIRED') ||
      primaryBooking?.status === 'EXPIRED' ||
      bookingHoldDeadlines.some((deadline) => deadline <= statusCheckedAt)
      ? 'EXPIRED'
      : 'ACTIVE';

    res.json({
      paymentId: payment.id,
      status: currentStatus,
      bookingOrderId: payment.bookingOrderId,
      ...(statusOrderIds.length > 1 ? { bookingOrderIds: statusOrderIds } : {}),
      feeQuote: (payment.metadata as { feeQuote?: unknown } | null)?.feeQuote,
      amount: payment.amount,
      method: payment.method,
      methodDisplayName: PaymentGatewayFactory.getMethodDisplayName(payment.method),
      reference: payment.reference,
      transactionId: payment.transactionId,
      createdAt: payment.createdAt,
      reconciliationStatus: reconciliationSnapshot?.status ?? null,
      lastCheckedAt: reconciliationSnapshot?.lastCheckedAt ?? null,
      nextCheckAt: reconciliationSnapshot?.nextCheckAt ?? null,
      message: statusMessage,
      reservationStatus,
      holdExpiresAt,
      booking: primaryBooking ? {
        id: primaryBooking.id,
        qrCode: primaryBooking.qrCode || null,
        status: primaryBooking.status,
        seatNumber: primaryBooking.seatNumber,
        route: primaryBooking.route,
      } : null,
      ...(statusBookings.length > 0 ? { bookings: statusBookings } : {}),
    });
  } catch (error) {
    console.error('Error checking payment status:', error);
    res.status(500).json({ error: 'Failed to check payment status' });
  }
});

// Webhook endpoint for payment gateway callbacks
router.post('/webhook/:gateway', async (req: Request, res: Response) => {
  try {
    const { gateway } = req.params;
    const webhookData = req.body;
    const signature = req.headers['x-signature'] || req.headers['authorization'] || '';

    console.log(`Received webhook from ${gateway}:`, {
      headers: req.headers,
      body: webhookData
    });

    // Get webhook secret for the specific gateway
    const webhookSecrets: Record<string, string> = {
      'mtn': process.env.MTN_WEBHOOK_SECRET || '',
      'airtel': process.env.AIRTEL_WEBHOOK_SECRET || '',
      'flutterwave': process.env.FLUTTERWAVE_WEBHOOK_SECRET || '',
      'pesapal': process.env.PESAPAL_WEBHOOK_SECRET || ''
    };

    const secret = webhookSecrets[gateway.toLowerCase()];
    if (!secret) {
      console.error(`No webhook secret configured for gateway: ${gateway}`);
      return res.status(500).json({ error: 'Webhook configuration error' });
    }

    // Verify webhook signature
    let isValidSignature = false;
    try {
      const provider = PaymentGatewayFactory.getProvider(getPaymentMethodFromGateway(gateway));
      const payload = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      isValidSignature = provider.verifyWebhookSignature(payload, signature as string, secret);
    } catch (error) {
      console.error('Error verifying webhook signature:', error);
    }

    if (!isValidSignature) {
      console.error(`Invalid webhook signature for ${gateway}`);
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    // Extract transaction information based on gateway
    const transactionInfo = extractTransactionInfo(gateway, webhookData);
    
    if (!transactionInfo.transactionId) {
      console.error(`No transaction ID found in ${gateway} webhook`);
      return res.status(400).json({ error: 'Invalid webhook data' });
    }

    // Find payment by transaction ID or reference
    const payment = await prisma.payment.findFirst({
      where: {
        OR: [
          { transactionId: transactionInfo.transactionId },
          { reference: transactionInfo.transactionId }
        ]
      },
      include: {
        booking: true
      }
    });

    if (!payment) {
      console.error(`Payment not found for transaction: ${transactionInfo.transactionId}`);
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Map gateway status to our standard status
    const newStatus = mapGatewayStatusToPaymentStatus(gateway, transactionInfo.status);
    
    // Only update if status has changed
    if (newStatus !== payment.status) {
      const stateApplied = await persistPaymentState(payment, newStatus, {
        metadata: {
          ...(payment.metadata as object || {}),
          webhookData: webhookData,
          webhookReceivedAt: new Date().toISOString(),
          providerTransactionId: transactionInfo.providerTransactionId
        }
      });

      // Update booking status based on payment status
      if (newStatus === 'COMPLETED' && !stateApplied) {
        console.error(`Payment ${payment.id} was completed by the provider after its booking hold expired; manual review is required`);
      } else if (newStatus === 'COMPLETED') {
        
        // Send payment success notification via webhook
        try {
          const user = await prisma.user.findUnique({
            where: { id: payment.userId }
          });
          
          if (user) {
            await notificationService.sendPaymentConfirmation({
              userId: payment.userId,
              bookingId: payment.bookingId,
              passengerName: `${user.firstName} ${user.lastName}`,
              amount: payment.amount,
              method: PaymentGatewayFactory.getMethodDisplayName(payment.method),
              transactionId: transactionInfo.transactionId,
            });
          }
        } catch (notificationError) {
          console.error('Error sending webhook payment confirmation notification:', notificationError);
        }
      } else if (newStatus === 'FAILED') {
        // Send payment failed notification via webhook
        try {
          const user = await prisma.user.findUnique({
            where: { id: payment.userId }
          });
          
          if (user) {
            await notificationService.sendPaymentFailed({
              userId: payment.userId,
              bookingId: payment.bookingId,
              amount: payment.amount,
              method: PaymentGatewayFactory.getMethodDisplayName(payment.method),
              reason: transactionInfo.status === 'FAILED' ? 'Payment was declined' : 'Payment processing failed',
            });
          }
        } catch (notificationError) {
          console.error('Error sending webhook payment failed notification:', notificationError);
        }
      }

      console.log(`Payment ${payment.id} status updated: ${payment.status} -> ${newStatus}`);
    }

    // Log webhook for audit trail
    await prisma.webhookLog.create({
      data: {
        gateway,
        transactionId: transactionInfo.transactionId,
        paymentId: payment.id,
        status: transactionInfo.status,
        payload: webhookData,
        processedAt: new Date()
      }
    }).catch(error => {
      console.error('Error logging webhook:', error);
      // Don't fail webhook processing if logging fails
    });

    res.json({ 
      success: true, 
      message: 'Webhook processed successfully',
      paymentId: payment.id,
      status: newStatus
    });
  } catch (error) {
    console.error('Error processing webhook:', error);
    res.status(500).json({ error: 'Failed to process webhook' });
  }
});

// Helper functions for webhook processing
function getPaymentMethodFromGateway(gateway: string): PaymentMethod {
  const gatewayMap: Record<string, PaymentMethod> = {
    'mtn': 'MTN_MOBILE_MONEY',
    'airtel': 'AIRTEL_MONEY',
    'flutterwave': 'FLUTTERWAVE'
  };

  const method = gatewayMap[gateway.toLowerCase()];
  if (!method) {
    throw new Error(`Unknown gateway: ${gateway}`);
  }
  
  return method;
}

function extractTransactionInfo(gateway: string, webhookData: any): {
  transactionId: string;
  status: string;
  providerTransactionId?: string;
} {
  switch (gateway.toLowerCase()) {
    case 'mtn':
      return {
        transactionId: webhookData.referenceId || webhookData.externalId,
        status: webhookData.status || 'PENDING',
        providerTransactionId: webhookData.financialTransactionId
      };
    
    case 'airtel':
      return {
        transactionId: webhookData.transaction?.id || webhookData.data?.transaction?.id,
        status: webhookData.transaction?.status || webhookData.data?.transaction?.status || 'PENDING',
        providerTransactionId: webhookData.transaction?.airtel_money_id || webhookData.data?.transaction?.airtel_money_id
      };
    
    case 'flutterwave':
      return {
        transactionId: webhookData.data?.tx_ref || webhookData.tx_ref,
        status: webhookData.data?.status || webhookData.status || 'PENDING',
        providerTransactionId: webhookData.data?.id || webhookData.id
      };
    
    default:
      throw new Error(`Unsupported gateway: ${gateway}`);
  }
}

function mapGatewayStatusToPaymentStatus(gateway: string, gatewayStatus: string): PaymentStatus {
  const status = gatewayStatus.toUpperCase();
  
  // Common status mappings
  const commonMappings: Record<string, PaymentStatus> = {
    'SUCCESS': 'COMPLETED',
    'SUCCESSFUL': 'COMPLETED',
    'COMPLETED': 'COMPLETED',
    'FAILED': 'FAILED',
    'CANCELLED': 'FAILED',
    'EXPIRED': 'FAILED',
    'REJECTED': 'FAILED',
    'PENDING': 'PENDING',
    'INITIATED': 'PENDING',
    'IN_PROGRESS': 'PENDING'
  };

  return commonMappings[status] || 'PENDING';
}

// Get payment history for user
router.get('/history', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const { page = 1, limit = 10 } = req.query;

    const payments = await prisma.payment.findMany({
      where: {
        userId
      },
      include: {
        booking: {
          include: {
            route: {
              select: {
                origin: true,
                destination: true
              }
            }
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      },
      skip: (Number(page) - 1) * Number(limit),
      take: Number(limit)
    });

    const total = await prisma.payment.count({
      where: {
        userId
      }
    });

    res.json({
      payments,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
      }
    });
  } catch (error) {
    console.error('Error fetching payment history:', error);
    res.status(500).json({ error: 'Failed to fetch payment history' });
  }
});

// Complete payment (for testing/demo purposes)
router.post('/:paymentId/complete', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { paymentId } = req.params;
    const userId = (req as any).user.id;

    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        booking: true
      }
    });

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized for this payment' });
    }

    if (payment.status !== 'PENDING') {
      return res.status(400).json({ error: 'Payment is not in pending status' });
    }

    const stateApplied = await persistPaymentState(payment, 'COMPLETED', {
      metadata: {
        ...(payment.metadata as object || {}),
        completedManually: true,
        completedAt: new Date().toISOString()
      }
    });
    if (!stateApplied) {
      return res.status(409).json({ error: 'The booking hold has expired or is no longer active; payment requires manual review' });
    }

    res.json({ 
      message: 'Payment completed successfully',
      paymentId: payment.id,
      status: 'COMPLETED'
    });
  } catch (error) {
    console.error('Error completing payment:', error);
    res.status(500).json({ error: 'Failed to complete payment' });
  }
});

// Validate payment method and phone number
router.post('/validate', [
  authenticateToken,
  body('method').isIn(['MTN_MOBILE_MONEY', 'AIRTEL_MONEY', 'PESAPAL']).withMessage('Valid payment method is required'),
  body('phoneNumber').isMobilePhone('any').withMessage('Valid phone number is required')
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { method, phoneNumber } = req.body;

    const isValid = await PaymentGatewayFactory.validatePaymentMethod(
      method as PaymentMethod,
      phoneNumber,
      'UG'
    );

    res.json({
      valid: isValid,
      method,
      methodDisplayName: PaymentGatewayFactory.getMethodDisplayName(method as PaymentMethod),
      phoneNumber,
      message: isValid 
        ? `Phone number is registered for ${PaymentGatewayFactory.getMethodDisplayName(method as PaymentMethod)}`
        : `Phone number is not registered for ${PaymentGatewayFactory.getMethodDisplayName(method as PaymentMethod)}`
    });
  } catch (error) {
    console.error('Error validating payment method:', error);
    res.status(500).json({ error: 'Failed to validate payment method' });
  }
});

// Cancel a pending payment (called when user cancels on PesaPal or other redirect provider)
router.post('/:paymentId/cancel', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { paymentId } = req.params;
    const userId = (req as any).user.id;

    const payment = await prisma.payment.findFirst({
      where: { OR: [{ id: paymentId }, { reference: paymentId }] },
      include: { booking: { select: { userId: true } } }
    });

    if (!payment) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.booking.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    if (payment.status !== 'PENDING') {
      // Already resolved — just return success so the client can proceed
      return res.json({ success: true, status: payment.status });
    }

    await persistPaymentState(payment, 'FAILED', {
      metadata: {
        ...(payment.metadata as object || {}),
        cancelledByUser: true,
        cancelledAt: new Date().toISOString()
      }
    });

    res.json({ success: true, status: 'FAILED' });
  } catch (error) {
    console.error('Error cancelling payment:', error);
    res.status(500).json({ error: 'Failed to cancel payment' });
  }
});

// Get supported payment methods
router.get('/methods', async (req: Request, res: Response) => {
  try {
    const methods = PaymentGatewayFactory.getSupportedMethods().map(method => ({
      value: method,
      label: PaymentGatewayFactory.getMethodDisplayName(method),
      isOnline: PaymentGatewayFactory.isOnlinePayment(method)
    }));

    res.json({
      supportedMethods: methods,
      defaultCurrency: 'UGX',
      country: 'UG'
    });
  } catch (error) {
    console.error('Error getting payment methods:', error);
    res.status(500).json({ error: 'Failed to get payment methods' });
  }
});

// ── PesaPal IPN (Instant Payment Notification) ──────────────────────────────
// PesaPal calls this as a GET request when a payment completes.
// URL format: GET /api/payments/ipn/pesapal?orderTrackingId=xxx&orderMerchantReference=xxx&orderNotificationType=MERCHANT
router.get('/ipn/pesapal', async (req: Request, res: Response) => {
  const { orderTrackingId, orderMerchantReference } = req.query as Record<string, string>;

  if (!orderTrackingId || !orderMerchantReference) {
    return res.status(400).json({ error: 'Missing orderTrackingId or orderMerchantReference' });
  }

  try {
    const payment = await prisma.payment.findFirst({
      where: { reference: orderMerchantReference },
      include: { booking: { include: { user: true, route: true } } }
    });

    if (!payment) {
      console.error(`[PesaPal IPN] Payment not found for reference: ${orderMerchantReference}`);
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (payment.method !== PaymentMethod.PESAPAL) {
      return res.status(400).json({ error: 'Payment reference is not a PesaPal transaction' });
    }

    const reconciliation = await ensurePesapalReconciliation(payment.id);
    if (
      reconciliation.providerTrackingId !== orderTrackingId ||
      reconciliation.merchantReference !== orderMerchantReference
    ) {
      await flagPesapalReconciliationMismatch(payment.id, {
        trackingId: orderTrackingId,
        merchantReference: orderMerchantReference,
      });
      console.error(`[PesaPal IPN] Identifier mismatch for payment ${payment.id}; queued for manual review`);
    } else {
      const result = await refreshPesapalReconciliation(reconciliation.id);
      if ('error' in result) {
        console.error(`[PesaPal IPN] Provider status check failed for ${payment.id}: ${result.error}`);
      }
    }

    console.log(`[PesaPal IPN] Reconciliation queued for ${orderMerchantReference}`);
    // PesaPal expects a 200 with the orderNotificationType in the response
    return res.status(200).json({
      orderNotificationType: req.query.orderNotificationType,
      orderTrackingId,
      orderMerchantReference,
      status: 200,
    });
  } catch (error) {
    console.error('[PesaPal IPN] Error processing IPN:', error);
    res.status(500).json({ error: 'IPN processing failed' });
  }
});

export default router;