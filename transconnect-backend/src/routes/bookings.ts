import { Router, Request, Response } from 'express';
import { BookingFollowUpStatus, PaymentReconciliationStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { capSegmentFare } from '../utils/routePricing';
import { authenticateToken, canAccessAllOperationsBookings, getScopedOperatorIdsForUser } from '../middleware/auth';
import { body, validationResult } from 'express-validator';
import QRCode from 'qrcode';
import { NotificationService } from '../services/notification.service';
import {
  calculateClassFare,
  normalizeDefaultServiceClassFare,
} from '../services/routeServiceClass.service';
import { BookingLegInput, createReturnBookingOrder } from '../services/booking-order.service';
import {
  calculateOnlineHoldDeadline,
  getBookingHoldTiers,
  getScheduledDeparture,
} from '../services/booking-hold-policy.service';

const router = Router();
const notificationService = NotificationService.getInstance();

const OPERATIONS_ROLES = ['ADMIN', 'MANAGER', 'MASTER_FIELD_OPERATOR', 'OPERATOR_FIELD_OPERATOR'];

const createLedgerEntry = async (payload: {
  bookingId: string;
  actorUserId?: string;
  operatorId?: string;
  action: string;
  actorRole: string;
  note?: string;
  metadata?: any;
}) => {
  return prisma.bookingLedgerEntry.create({
    data: {
      bookingId: payload.bookingId,
      actorUserId: payload.actorUserId,
      operatorId: payload.operatorId,
      action: payload.action,
      actorRole: payload.actorRole,
      note: payload.note,
      metadata: payload.metadata,
    },
  });
};

const getOperationsAccess = async (requestUser: { id: string; role: string }, requestedOperatorId?: string) => {
  if (!OPERATIONS_ROLES.includes(requestUser.role)) {
    return { allowed: false, scopedOperatorIds: [] as string[] };
  }

  if (canAccessAllOperationsBookings(requestUser.role)) {
    return { allowed: true, scopedOperatorIds: null as string[] | null };
  }

  const scopedOperatorIds = await getScopedOperatorIdsForUser(requestUser.id, requestUser.role);
  if (!scopedOperatorIds || scopedOperatorIds.length === 0) {
    return { allowed: false, scopedOperatorIds: [] as string[] };
  }

  if (requestedOperatorId && !scopedOperatorIds.includes(requestedOperatorId)) {
    return { allowed: false, scopedOperatorIds };
  }

  return { allowed: true, scopedOperatorIds };
};

// ── ADMIN: all bookings with pagination and filters ────────────────────────
router.get('/admin/all', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;

    const {
      page = '1',
      limit = '50',
      status,
      operatorId,
      paymentStatus,
      paymentMethod,
      queue,
      dateFrom,
      dateTo,
      search,        // passenger name / booking ID
    } = req.query;

    const access = await getOperationsAccess(requestUser, operatorId as string | undefined);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for bookings' });
    }

    const pageNum  = Math.max(1, parseInt(page as string));
    const limitNum = Math.min(200, Math.max(1, parseInt(limit as string)));
    const skip     = (pageNum - 1) * limitNum;

    // Build where clause
    const where: any = {};
    if (status)      where.status = status;
    if (dateFrom || dateTo) {
      where.travelDate = {};
      if (dateFrom) where.travelDate.gte = new Date(dateFrom as string);
      if (dateTo)   where.travelDate.lte = new Date(dateTo as string);
    }
    if (operatorId) {
      where.route = { operatorId };
    } else if (access.scopedOperatorIds) {
      where.route = { operatorId: { in: access.scopedOperatorIds } };
    }
    if (paymentStatus || paymentMethod) {
      where.payment = {
        is: {
          ...(paymentStatus && { status: paymentStatus }),
          ...(paymentMethod && { method: paymentMethod }),
        },
      };
    }
    const now = new Date();
    const queueName = typeof queue === 'string' ? queue : '';
    if (queueName === 'pending-payment') {
      where.status = 'PENDING';
      where.AND = [
        ...(where.AND || []),
        { OR: [
          { payment: { is: null } },
          { payment: { is: { status: { in: ['PENDING', 'FAILED'] } } } },
        ] },
      ];
    } else if (queueName === 'overdue') {
      where.status = 'PENDING';
      where.holdExpiresAt = { lt: now };
    } else if (queueName === 'travel-approaching') {
      where.status = 'PENDING';
      where.travelDate = { gte: now, lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) };
    } else if (queueName === 'abandoned-checkout') {
      where.status = 'PENDING';
      where.createdAt = { lt: new Date(now.getTime() - 30 * 60 * 1000) };
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { payment: { is: null } },
            { payment: { is: { status: 'FAILED' } } },
          ],
        },
      ];
    } else if (queueName === 'reconciliation-required') {
      where.payment = {
        is: {
          reconciliation: {
            is: { status: { in: [
              PaymentReconciliationStatus.MANUAL_REVIEW,
              PaymentReconciliationStatus.AWAITING_APPROVAL,
              PaymentReconciliationStatus.UNRESOLVED,
            ] } },
          },
        },
      };
    } else if (queueName === 'follow-up-overdue') {
      where.followUp = {
        is: {
          status: { in: ['OPEN', 'IN_PROGRESS'] },
          dueAt: { lt: now },
        },
      };
    } else if (queueName) {
      return res.status(400).json({ error: 'Invalid booking queue' });
    }
    if (search) {
      // Search by booking ID prefix or passenger details via join
      where.AND = [
        ...(where.AND || []),
        { OR: [
        { id: { startsWith: search as string } },
        { user: { firstName: { contains: search as string, mode: 'insensitive' } } },
        { user: { lastName:  { contains: search as string, mode: 'insensitive' } } },
        { user: { phone:     { contains: search as string } } },
        ] },
      ];
    }

    const [bookings, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: {
          route: {
            include: {
              operator: { select: { id: true, companyName: true } },
              bus:      { select: { plateNumber: true, model: true } },
            },
          },
          user: {
            select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          },
          payment: {
            select: { id: true, status: true, method: true, amount: true, reference: true, createdAt: true },
          },
          bookingOrder: {
            select: {
              totalAmount: true,
              payment: {
                select: { id: true, status: true, method: true, amount: true, reference: true },
              },
              payments: {
                select: {
                  payment: {
                    select: { id: true, status: true, method: true, amount: true, reference: true },
                  },
                },
              },
            },
          },
          assignments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            include: {
              agent: { select: { id: true, name: true, phone: true, status: true } },
              assignedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
            },
          },
          followUp: {
            include: {
              ownerUser: { select: { id: true, firstName: true, lastName: true, role: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limitNum,
      }),
      prisma.booking.count({ where }),
    ]);

    // Aggregate stats for the filtered set
    const revenueAgg = await prisma.payment.aggregate({
      where: { booking: where, status: 'COMPLETED' },
      _sum: { amount: true },
    });
    const totalRevenue = revenueAgg._sum.amount || 0;

    const statusCounts = await prisma.booking.groupBy({
      by: ['status'],
      where,
      _count: { status: true },
    });

    res.json({
      bookings,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
      stats: {
        total,
        totalRevenue,
        byStatus: Object.fromEntries(statusCounts.map(s => [s.status, s._count.status])),
      },
    });
  } catch (error) {
    console.error('Error fetching admin bookings:', error);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

// ── ADMIN: actionable operations summary ────────────────────────────────────
router.get('/admin/operations-summary', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for reporting' });
    }

    const now = new Date();
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const routeScope = access.scopedOperatorIds
      ? { route: { operatorId: { in: access.scopedOperatorIds } } }
      : {};
    const pending = { ...routeScope, status: 'PENDING' as const };
    const reconciliationWhere: Prisma.BookingWhereInput = {
      ...routeScope,
      payment: {
        is: {
          reconciliation: {
            is: { status: { in: ['MANUAL_REVIEW', 'AWAITING_APPROVAL', 'UNRESOLVED'] } },
          },
        },
      },
    };

    const [
      pendingPayments,
      overdueHolds,
      travelApproaching,
      abandonedCheckouts,
      overdueFollowUps,
      reconciliationRequired,
      remindersSent,
      expiredBookings,
    ] = await Promise.all([
      prisma.booking.count({
        where: {
          ...pending,
          OR: [
            { payment: { is: null } },
            { payment: { is: { status: { in: ['PENDING', 'FAILED'] } } } },
          ],
        },
      }),
      prisma.booking.count({ where: { ...pending, holdExpiresAt: { lt: now } } }),
      prisma.booking.count({ where: { ...pending, travelDate: { gte: now, lte: tomorrow } } }),
      prisma.booking.count({
        where: {
          ...pending,
          createdAt: { lt: new Date(now.getTime() - 30 * 60 * 1000) },
          OR: [
            { payment: { is: null } },
            { payment: { is: { status: 'FAILED' } } },
          ],
        },
      }),
      prisma.booking.count({
        where: {
          ...routeScope,
          followUp: { is: { status: { in: ['OPEN', 'IN_PROGRESS'] }, dueAt: { lt: now } } },
        },
      }),
      prisma.booking.count({ where: reconciliationWhere }),
      prisma.abandonedCheckoutReminder.count({
        where: { sentAt: { not: null }, booking: routeScope },
      }),
      prisma.bookingLedgerEntry.count({
        where: {
          action: 'HOLD_EXPIRED',
          booking: routeScope,
        },
      }),
    ]);

    return res.json({
      generatedAt: now.toISOString(),
      queues: {
        pendingPayments,
        overdueHolds,
        travelApproaching,
        abandonedCheckouts,
        overdueFollowUps,
        reconciliationRequired,
      },
      outcomes: { remindersSent, expiredBookings },
    });
  } catch (error: any) {
    console.error('Error fetching operations summary:', error);
    return res.status(500).json({ error: error.message || 'Failed to fetch operations summary' });
  }
});

// ── ADMIN: analytics summary for dashboard and reports ─────────────────────
router.get('/admin/analytics', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { windowDays = '30' } = req.query;

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for analytics' });
    }

    const parsedWindowDays = Number(windowDays);
    const safeWindowDays = Number.isFinite(parsedWindowDays)
      ? Math.max(7, Math.min(180, Math.floor(parsedWindowDays)))
      : 30;

    const now = new Date();
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - safeWindowDays);

    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const tomorrowStart = new Date(todayStart);
    tomorrowStart.setDate(tomorrowStart.getDate() + 1);

    const routeScope = access.scopedOperatorIds
      ? { operatorId: { in: access.scopedOperatorIds } }
      : undefined;

    const bookingScope = routeScope ? { route: routeScope } : {};

    const [
      totalBookings,
      totalPassengers,
      activeRoutes,
      todayBookings,
      monthlyRevenueAgg,
      totalRevenueAgg,
      firstBookingRows,
      repeatRows,
      activePassengerRows,
      recentBookings,
      topRouteGroups,
      routeMeta,
      dailyBookingEvents,
    ] = await Promise.all([
      prisma.booking.count({ where: bookingScope }),
      prisma.user.count({ where: { role: 'PASSENGER' } }),
      prisma.route.count({ where: { active: true, ...(routeScope || {}) } }),
      prisma.booking.count({
        where: {
          ...bookingScope,
          createdAt: { gte: todayStart, lt: tomorrowStart },
        },
      }),
      prisma.payment.aggregate({
        where: {
          status: 'COMPLETED',
          createdAt: { gte: monthStart },
          ...(routeScope ? { booking: { route: routeScope } } : {}),
        },
        _sum: { amount: true },
      }),
      prisma.payment.aggregate({
        where: {
          status: 'COMPLETED',
          ...(routeScope ? { booking: { route: routeScope } } : {}),
        },
        _sum: { amount: true },
      }),
      prisma.$queryRaw<Array<{ total_new_passengers: number; with_first_booking: number }>>`
        WITH new_passengers AS (
          SELECT u.id
          FROM users u
          WHERE u.role = 'PASSENGER'
            AND u."createdAt" >= ${startDate}
        )
        SELECT
          COUNT(*)::int AS total_new_passengers,
          COUNT(b.user_id)::int AS with_first_booking
        FROM new_passengers np
        LEFT JOIN LATERAL (
          SELECT b."userId" AS user_id
          FROM bookings b
          WHERE b."userId" = np.id
          LIMIT 1
        ) b ON true
      `,
      prisma.$queryRaw<Array<{ passengers_with_first_booking: number; repeaters_within_30d: number }>>`
        WITH passenger_first AS (
          SELECT b."userId", MIN(b."createdAt") AS first_booking_at
          FROM bookings b
          INNER JOIN users u ON u.id = b."userId"
          WHERE u.role = 'PASSENGER'
          GROUP BY b."userId"
        )
        SELECT
          COUNT(*)::int AS passengers_with_first_booking,
          COUNT(*) FILTER (
            WHERE EXISTS (
              SELECT 1
              FROM bookings b2
              WHERE b2."userId" = pf."userId"
                AND b2."createdAt" > pf.first_booking_at
                AND b2."createdAt" <= pf.first_booking_at + INTERVAL '30 days'
            )
          )::int AS repeaters_within_30d
        FROM passenger_first pf
      `,
      prisma.$queryRaw<Array<{ active_passengers: number; average_bookings_per_active_passenger: number }>>`
        WITH active_passenger_bookings AS (
          SELECT b."userId", COUNT(*)::int AS booking_count
          FROM bookings b
          INNER JOIN users u ON u.id = b."userId"
          WHERE u.role = 'PASSENGER'
            AND b."createdAt" >= ${startDate}
          GROUP BY b."userId"
        )
        SELECT
          COUNT(*)::int AS active_passengers,
          COALESCE(AVG(booking_count)::float, 0)::float AS average_bookings_per_active_passenger
        FROM active_passenger_bookings
      `,
      prisma.booking.findMany({
        where: bookingScope,
        include: {
          user: {
            select: { firstName: true, lastName: true, phone: true },
          },
          route: {
            select: {
              origin: true,
              destination: true,
              departureTime: true,
              operator: { select: { companyName: true } },
            },
          },
          payment: {
            select: { status: true, amount: true, method: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
      prisma.booking.groupBy({
        by: ['routeId'],
        where: {
          ...bookingScope,
          createdAt: { gte: startDate },
        },
        _count: { _all: true },
        _sum: { totalAmount: true },
        orderBy: { _count: { routeId: 'desc' } },
        take: 5,
      }),
      prisma.route.findMany({
        where: routeScope || {},
        select: { id: true, origin: true, destination: true },
      }),
      prisma.booking.findMany({
        where: {
          ...bookingScope,
          createdAt: { gte: startDate },
        },
        select: { createdAt: true },
      }),
    ]);

    const firstBookingBase = firstBookingRows[0] || { total_new_passengers: 0, with_first_booking: 0 };
    const repeatBase = repeatRows[0] || { passengers_with_first_booking: 0, repeaters_within_30d: 0 };
    const activeBase = activePassengerRows[0] || {
      active_passengers: 0,
      average_bookings_per_active_passenger: 0,
    };

    const firstBookingRate = firstBookingBase.total_new_passengers > 0
      ? (firstBookingBase.with_first_booking / firstBookingBase.total_new_passengers) * 100
      : 0;

    const repeat30DayRate = repeatBase.passengers_with_first_booking > 0
      ? (repeatBase.repeaters_within_30d / repeatBase.passengers_with_first_booking) * 100
      : 0;

    const routeLookup = new Map(routeMeta.map(route => [route.id, route]));
    const routePerformance = topRouteGroups.map(group => {
      const route = routeLookup.get(group.routeId);
      return {
        routeId: group.routeId,
        route: route ? `${route.origin} → ${route.destination}` : group.routeId,
        bookings: group._count._all,
        revenue: group._sum.totalAmount || 0,
      };
    });

    const dailyBookingMap = new Map<string, number>();
    for (const event of dailyBookingEvents) {
      const day = event.createdAt.toISOString().split('T')[0];
      dailyBookingMap.set(day, (dailyBookingMap.get(day) || 0) + 1);
    }

    const dailyBookings = Array.from(dailyBookingMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([day, bookings]) => ({ day, bookings }));

    const popularRoute = routePerformance.length > 0 ? routePerformance[0].route : '—';

    res.json({
      overview: {
        totalBookings,
        totalRevenue: totalRevenueAgg._sum.amount || 0,
        activeRoutes,
        totalPassengers,
        todayBookings,
        monthlyRevenue: monthlyRevenueAgg._sum.amount || 0,
        popularRoute,
      },
      funnel: {
        windowDays: safeWindowDays,
        newPassengerSignups: firstBookingBase.total_new_passengers,
        newPassengersWithFirstBooking: firstBookingBase.with_first_booking,
        firstBookingRate,
        repeat30DayRate,
        activePassengerCount: activeBase.active_passengers,
        averageBookingsPerActivePassenger: activeBase.average_bookings_per_active_passenger,
      },
      recentBookings: recentBookings.map(booking => ({
        id: booking.id,
        passenger: `${booking.user?.firstName || ''} ${booking.user?.lastName || ''}`.trim(),
        passengerPhone: booking.user?.phone || '',
        route: `${booking.route?.origin || ''} → ${booking.route?.destination || ''}`.trim(),
        amount: booking.payment?.amount || booking.totalAmount || 0,
        status: booking.status,
        paymentStatus: booking.payment?.status || 'NO_PAYMENT',
        createdAt: booking.createdAt,
        travelDate: booking.travelDate,
        seatNumber: booking.seatNumber,
        operator: booking.route?.operator?.companyName || '',
      })),
      routePerformance,
      dailyBookings,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching admin analytics:', error);
    res.status(500).json({ error: 'Failed to fetch admin analytics' });
  }
});

// ── ADMIN: confirm a cash payment manually ────────────────────────────────
router.post('/admin/confirm-payment/:bookingId', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingId } = req.params;

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for cash confirmation' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        payment: true,
        bookingOrder: {
          include: {
            bookings: true,
            payment: true,
            payments: {
              include: {
                payment: {
                  select: {
                    id: true,
                    bookingId: true,
                    bookingOrderId: true,
                    userId: true,
                    amount: true,
                    method: true,
                    status: true,
                    reference: true,
                  },
                },
              },
            },
          },
        },
        route: { select: { operatorId: true } },
        user: { select: { firstName: true, lastName: true } },
      },
    });
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    const now = new Date();
    if (
      booking.status !== 'PENDING' ||
      (booking.holdExpiresAt && booking.holdExpiresAt <= now) ||
      booking.bookingOrder?.reservationStatus === 'EXPIRED' ||
      (booking.bookingOrder?.holdExpiresAt && booking.bookingOrder.holdExpiresAt <= now)
    ) {
      return res.status(400).json({ error: 'Only active pending bookings can be confirmed as cash' });
    }

    if (access.scopedOperatorIds && !access.scopedOperatorIds.includes(booking.route.operatorId)) {
      return res.status(403).json({ error: 'Booking is outside your operator scope' });
    }

    const order = booking.bookingOrder;
    const payment = booking.payment ||
      order?.payment ||
      order?.payments.find((link) => link.payment.status === 'PENDING')?.payment;
    const paymentOrderLinks = payment
      ? await prisma.paymentBookingOrder.findMany({
          where: { paymentId: payment.id },
          select: { bookingOrderId: true },
        })
      : [];
    const confirmationOrderIds = Array.from(new Set([
      ...(order ? [order.id] : []),
      ...(payment?.bookingOrderId ? [payment.bookingOrderId] : []),
      ...paymentOrderLinks.map((link) => link.bookingOrderId),
    ]));
    const confirmationBookings = confirmationOrderIds.length > 0
      ? await prisma.booking.findMany({
          where: { bookingOrderId: { in: confirmationOrderIds } },
          include: { route: { select: { operatorId: true } } },
        })
      : [booking];
    if (confirmationBookings.some((item) =>
      item.status !== 'PENDING' || (item.holdExpiresAt && item.holdExpiresAt <= now)
    )) {
      return res.status(400).json({ error: 'Only active pending bookings can be confirmed as cash' });
    }
    const scopedOperatorIds = access.scopedOperatorIds;
    if (scopedOperatorIds && confirmationBookings.some((item) => !scopedOperatorIds.includes(item.route.operatorId))) {
      return res.status(403).json({ error: 'Payment includes bookings outside your operator scope' });
    }

    if (payment && payment.method !== 'CASH') {
      return res.status(400).json({ error: 'Only cash bookings can be confirmed with this action' });
    }

    const paymentReference = payment?.reference ||
      `CASH-${booking.id.slice(-6).toUpperCase()}-${Date.now().toString().slice(-6)}`;
    const paymentBookingId = payment?.bookingId ||
      confirmationBookings.find((item) => item.legType === 'OUTBOUND')?.id ||
      booking.id;

    await prisma.$transaction(async (tx) => {
      if (confirmationOrderIds.length > 0) {
        const orderUpdate = await tx.bookingOrder.updateMany({
          where: {
            id: { in: confirmationOrderIds },
            reservationStatus: 'ACTIVE',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { paymentStatus: 'COMPLETED' },
        });
        if (orderUpdate.count !== confirmationOrderIds.length) {
          throw new Error('Booking order hold expired before cash confirmation');
        }
        const bookingUpdate = await tx.booking.updateMany({
          where: {
            bookingOrderId: { in: confirmationOrderIds },
            status: 'PENDING',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { status: 'CONFIRMED' },
        });
        if (bookingUpdate.count !== confirmationBookings.length) {
          throw new Error('Booking hold expired before cash confirmation');
        }
      } else {
        const bookingUpdate = await tx.booking.updateMany({
          where: {
            id: bookingId,
            status: 'PENDING',
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          data: { status: 'CONFIRMED' },
        });
        if (bookingUpdate.count !== 1) {
          throw new Error('Booking hold expired before cash confirmation');
        }
      }

      if (payment) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'COMPLETED' },
        });
      } else {
        await tx.payment.create({
          data: {
            bookingId: paymentBookingId,
            ...(confirmationOrderIds.length === 1 ? { bookingOrderId: confirmationOrderIds[0] } : {}),
            ...(confirmationOrderIds.length > 0
              ? { bookingOrders: { create: confirmationOrderIds.map((id) => ({ bookingOrderId: id })) } }
              : {}),
            userId: booking.userId,
            amount: confirmationBookings.reduce((sum, item) => sum + item.totalAmount, 0),
            method: 'CASH',
            status: 'COMPLETED',
            reference: paymentReference,
          },
        });
      }

      await tx.bookingLedgerEntry.create({
        data: {
          bookingId: booking.id,
          actorUserId: requestUser.id,
          operatorId: booking.route.operatorId,
          action: 'CASH_CONFIRMED',
          actorRole: requestUser.role,
          note: 'Cash payment confirmed from operations bookings page',
        },
      });
    });

    try {
      await notificationService.sendPaymentConfirmation({
        userId: booking.userId,
        bookingId: booking.id,
        passengerName: `${booking.user.firstName} ${booking.user.lastName}`,
        amount: payment?.amount ?? confirmationBookings.reduce((sum, item) => sum + item.totalAmount, 0),
        method: 'Cash Payment',
        transactionId: paymentReference,
      });
    } catch (notificationError) {
      console.error('Error sending cash payment confirmation:', notificationError);
    }

    res.json({ success: true, message: 'Booking confirmed and payment marked complete' });
  } catch (error) {
    console.error('Error confirming booking:', error);
    if (error instanceof Error && error.message.includes('hold expired')) {
      return res.status(409).json({ error: error.message });
    }
    res.status(500).json({ error: 'Failed to confirm booking' });
  }
});

// Operations: assign booking to an agent / brand ambassador
router.post('/:bookingId/assign-agent', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingId } = req.params;
    const { agentId, note } = req.body;

    if (!agentId) {
      return res.status(400).json({ error: 'agentId is required' });
    }

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for assignments' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        route: { select: { operatorId: true, origin: true, destination: true } },
      },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (access.scopedOperatorIds && !access.scopedOperatorIds.includes(booking.route.operatorId)) {
      return res.status(403).json({ error: 'Booking is outside your operator scope' });
    }

    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) {
      return res.status(404).json({ error: 'Agent not found' });
    }

    const assignment = await prisma.$transaction(async tx => {
      const createdAssignment = await tx.bookingAssignment.create({
        data: {
          bookingId,
          agentId,
          assignedByUserId: requestUser.id,
          operatorId: booking.route.operatorId,
          note,
        },
        include: {
          agent: { select: { id: true, name: true, phone: true, status: true } },
          assignedBy: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
      });

      await tx.bookingLedgerEntry.create({
        data: {
          bookingId,
          actorUserId: requestUser.id,
          operatorId: booking.route.operatorId,
          action: 'ASSIGNED_TO_AGENT',
          actorRole: requestUser.role,
          note: note || `Assigned to ${agent.name}`,
          metadata: {
            agentId: agent.id,
            agentName: agent.name,
            route: `${booking.route.origin} -> ${booking.route.destination}`,
          },
        },
      });

      return createdAssignment;
    });

    res.status(201).json({ assignment });
  } catch (error: any) {
    console.error('Error assigning booking to agent:', error);
    res.status(500).json({ error: error.message || 'Failed to assign booking to agent' });
  }
});

// Operations: get booking ledger
router.get('/:bookingId/ledger', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingId } = req.params;

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for ledger access' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        route: { select: { operatorId: true } },
      },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (access.scopedOperatorIds && !access.scopedOperatorIds.includes(booking.route.operatorId)) {
      return res.status(403).json({ error: 'Booking is outside your operator scope' });
    }

    const entries = await prisma.bookingLedgerEntry.findMany({
      where: { bookingId },
      include: {
        actorUser: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
        operator: {
          select: {
            id: true,
            companyName: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ entries });
  } catch (error: any) {
    console.error('Error fetching booking ledger:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch booking ledger' });
  }
});

// Operations: add booking ledger note
router.post('/:bookingId/ledger', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingId } = req.params;
    const { note, action = 'FOLLOW_UP_NOTE', metadata } = req.body;

    if (!note) {
      return res.status(400).json({ error: 'note is required' });
    }

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for ledger updates' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        route: { select: { operatorId: true } },
      },
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (access.scopedOperatorIds && !access.scopedOperatorIds.includes(booking.route.operatorId)) {
      return res.status(403).json({ error: 'Booking is outside your operator scope' });
    }

    const entry = await createLedgerEntry({
      bookingId,
      actorUserId: requestUser.id,
      operatorId: booking.route.operatorId,
      action,
      actorRole: requestUser.role,
      note,
      metadata,
    });

    res.status(201).json({ entry });
  } catch (error: any) {
    console.error('Error adding booking ledger entry:', error);
    res.status(500).json({ error: error.message || 'Failed to add booking ledger entry' });
  }
});

// Operations: update follow-ups for a bounded set of bookings atomically
router.put('/admin/follow-ups/bulk', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingIds, ownerUserId, status = 'OPEN', nextAction, dueAt, outcome } = req.body;
    if (!Array.isArray(bookingIds) || bookingIds.length === 0 || bookingIds.length > 100) {
      return res.status(400).json({ error: 'bookingIds must contain between 1 and 100 bookings' });
    }
    const ids = Array.from(new Set(bookingIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)));
    if (ids.length !== bookingIds.length) {
      return res.status(400).json({ error: 'bookingIds must contain only unique non-empty strings' });
    }
    if (!nextAction || typeof nextAction !== 'string' || nextAction.trim().length < 3) {
      return res.status(400).json({ error: 'nextAction must contain at least 3 characters' });
    }
    if (!Object.values(BookingFollowUpStatus).includes(status)) {
      return res.status(400).json({ error: 'Invalid follow-up status' });
    }
    const parsedDueAt = dueAt ? new Date(dueAt) : null;
    if (dueAt && Number.isNaN(parsedDueAt?.getTime())) {
      return res.status(400).json({ error: 'dueAt must be a valid date' });
    }

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for follow-up updates' });
    }
    if (ownerUserId) {
      const owner = await prisma.user.findUnique({ where: { id: ownerUserId }, select: { id: true } });
      if (!owner) return res.status(400).json({ error: 'Follow-up owner was not found' });
    }

    const bookings = await prisma.booking.findMany({
      where: { id: { in: ids } },
      select: { id: true, route: { select: { operatorId: true } } },
    });
    if (bookings.length !== ids.length) {
      return res.status(404).json({ error: 'One or more bookings were not found' });
    }
    if (access.scopedOperatorIds && bookings.some(booking => !access.scopedOperatorIds!.includes(booking.route.operatorId))) {
      return res.status(403).json({ error: 'One or more bookings are outside your operator scope' });
    }

    const closed = status === 'COMPLETED' || status === 'CANCELLED';
    const updated = await prisma.$transaction(async tx => {
      const records: any[] = [];
      for (const booking of bookings) {
        const record = await tx.bookingFollowUp.upsert({
          where: { bookingId: booking.id },
          create: {
            bookingId: booking.id,
            ownerUserId: ownerUserId || null,
            status,
            nextAction: nextAction.trim(),
            dueAt: parsedDueAt,
            outcome: outcome?.trim() || null,
            closedAt: closed ? new Date() : null,
          },
          update: {
            ownerUserId: ownerUserId || null,
            status,
            nextAction: nextAction.trim(),
            dueAt: parsedDueAt,
            outcome: outcome?.trim() || null,
            closedAt: closed ? new Date() : null,
          },
        });
        await tx.bookingLedgerEntry.create({
          data: {
            bookingId: booking.id,
            operatorId: booking.route.operatorId,
            actorUserId: requestUser.id,
            actorRole: requestUser.role,
            action: closed ? 'FOLLOW_UP_CLOSED' : 'FOLLOW_UP_UPDATED',
            note: nextAction.trim(),
            metadata: {
              followUpId: record.id,
              status,
              ownerUserId: ownerUserId || null,
              dueAt: parsedDueAt?.toISOString() || null,
              outcome: outcome?.trim() || null,
              bulk: true,
            },
          },
        });
        records.push(record);
      }
      return records;
    });

    return res.json({ updated: updated.length, followUps: updated });
  } catch (error: any) {
    console.error('Error updating booking follow-ups in bulk:', error);
    return res.status(500).json({ error: error.message || 'Failed to update booking follow-ups' });
  }
});

// Operations: create or update the current booking follow-up
router.put('/:bookingId/follow-up', authenticateToken, async (req: Request, res: Response) => {
  try {
    const requestUser = (req as any).user;
    const { bookingId } = req.params;
    const { ownerUserId, status = 'OPEN', nextAction, dueAt, outcome } = req.body;

    if (!nextAction || typeof nextAction !== 'string' || nextAction.trim().length < 3) {
      return res.status(400).json({ error: 'nextAction must contain at least 3 characters' });
    }
    if (!Object.values(BookingFollowUpStatus).includes(status)) {
      return res.status(400).json({ error: 'Invalid follow-up status' });
    }
    const parsedDueAt = dueAt ? new Date(dueAt) : null;
    if (dueAt && Number.isNaN(parsedDueAt?.getTime())) {
      return res.status(400).json({ error: 'dueAt must be a valid date' });
    }

    const access = await getOperationsAccess(requestUser);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Operations access required for follow-up updates' });
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, route: { select: { operatorId: true } } },
    });
    if (!booking) return res.status(404).json({ error: 'Booking not found' });
    if (access.scopedOperatorIds && !access.scopedOperatorIds.includes(booking.route.operatorId)) {
      return res.status(403).json({ error: 'Booking is outside your operator scope' });
    }

    if (ownerUserId) {
      const owner = await prisma.user.findUnique({ where: { id: ownerUserId }, select: { id: true } });
      if (!owner) return res.status(400).json({ error: 'Follow-up owner was not found' });
    }

    const closed = status === 'COMPLETED' || status === 'CANCELLED';
    const followUp = await prisma.$transaction(async tx => {
      const record = await tx.bookingFollowUp.upsert({
        where: { bookingId },
        create: {
          bookingId,
          ownerUserId: ownerUserId || null,
          status,
          nextAction: nextAction.trim(),
          dueAt: parsedDueAt,
          outcome: outcome?.trim() || null,
          closedAt: closed ? new Date() : null,
        },
        update: {
          ownerUserId: ownerUserId || null,
          status,
          nextAction: nextAction.trim(),
          dueAt: parsedDueAt,
          outcome: outcome?.trim() || null,
          closedAt: closed ? new Date() : null,
        },
        include: {
          ownerUser: { select: { id: true, firstName: true, lastName: true, role: true } },
        },
      });
      await tx.bookingLedgerEntry.create({
        data: {
          bookingId,
          operatorId: booking.route.operatorId,
          actorUserId: requestUser.id,
          actorRole: requestUser.role,
          action: closed ? 'FOLLOW_UP_CLOSED' : 'FOLLOW_UP_UPDATED',
          note: nextAction.trim(),
          metadata: {
            followUpId: record.id,
            status,
            ownerUserId: ownerUserId || null,
            dueAt: parsedDueAt?.toISOString() || null,
            outcome: outcome?.trim() || null,
          },
        },
      });
      return record;
    });

    return res.json({ followUp });
  } catch (error: any) {
    console.error('Error updating booking follow-up:', error);
    return res.status(500).json({ error: error.message || 'Failed to update booking follow-up' });
  }
});

// Get user's bookings
router.get('/my-bookings', authenticateToken, async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user.id;
    const requestedIds = typeof req.query.ids === 'string'
      ? Array.from(new Set(req.query.ids.split(',').filter(Boolean)))
      : undefined;
    if (requestedIds && (requestedIds.length === 0 || requestedIds.length > 10)) {
      return res.status(400).json({ error: 'Request between 1 and 10 booking IDs' });
    }
    
    const bookings = await prisma.booking.findMany({
      where: {
        userId,
        ...(requestedIds ? { id: { in: requestedIds } } : {}),
      },
      include: {
        route: {
          include: {
            bus: {
              select: {
                plateNumber: true,
                model: true,
                capacity: true
              }
            },
            operator: {
              select: {
                companyName: true
              }
            },
            stops: {
              orderBy: { order: 'asc' }
            }
          }
        },
        bookingOrder: {
          include: {
            payment: {
              select: { id: true, amount: true, method: true, status: true, reference: true }
            },
            payments: {
              include: {
                payment: {
                  select: { id: true, amount: true, method: true, status: true, reference: true }
                }
              }
            },
            bookings: {
              where: { userId },
              include: {
                route: {
                  include: {
                    bus: { select: { plateNumber: true, model: true, capacity: true } },
                    operator: { select: { companyName: true } },
                  },
                },
              },
            },
          }
        },
        user: {
          select: { firstName: true, lastName: true },
        },
        payment: {
          select: {
            id: true,
            amount: true,
            method: true,
            status: true,
            createdAt: true
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });

    res.json(bookings);
  } catch (error) {
    console.error('Error fetching bookings:', error);
    res.status(500).json({ error: 'Failed to fetch bookings' });
  }
});

router.post('/round-trip', authenticateToken, async (req: Request, res: Response) => {
  const { outbound, return: returnLeg } = req.body as {
    outbound?: BookingLegInput;
    return?: BookingLegInput;
  };
  if (!outbound || !returnLeg) {
    return res.status(400).json({ error: 'Outbound and return legs are required' });
  }

  try {
    const userId = (req as any).user.id as string;
    const result = await prisma.$transaction(
      (tx) => createReturnBookingOrder(tx, userId, outbound, returnLeg),
      { isolationLevel: 'Serializable' }
    );
    try {
      const outboundBookings = result.bookings.filter((booking) => booking.legType === 'OUTBOUND');
      const returnBookings = result.bookings.filter((booking) => booking.legType === 'RETURN');
      const primaryBooking = outboundBookings[0];
      if (primaryBooking) {
        const passenger = await prisma.user.findUnique({
          where: { id: userId },
          select: { phone: true },
        });
        if (!passenger) throw new Error('Booking owner was not found for notification');

        await notificationService.sendBookingReceived({
          userId,
          bookingId: primaryBooking.id,
          passengerName: `${primaryBooking.passengerFirstName} ${primaryBooking.passengerLastName}`,
          passengerPhone: passenger.phone,
          route: [
            `${primaryBooking.boardingStop || primaryBooking.route.origin} to ${primaryBooking.alightingStop || primaryBooking.route.destination}`,
            ...returnBookings.slice(0, 1).map((booking) =>
              `${booking.boardingStop || booking.route.origin} to ${booking.alightingStop || booking.route.destination}`
            ),
          ].join(' / '),
          date: `Outbound: ${primaryBooking.travelDate.toLocaleDateString()}; return: ${returnBookings[0]?.travelDate.toLocaleDateString() || ''}`,
          time: `Outbound: ${primaryBooking.route.departureTime}; return: ${returnBookings[0]?.route.departureTime || ''}`,
          seatNumber: `Outbound: ${outboundBookings.map((booking) => booking.seatNumber).join(', ')}; return: ${returnBookings.map((booking) => booking.seatNumber).join(', ')}`,
          amount: result.order.totalAmount,
          pickupNotes: Array.from(new Set(
            result.bookings
              .map((booking) => booking.route.operator.pickupNotes?.trim())
              .filter((notes): notes is string => Boolean(notes))
          )).join('\n'),
        });
      }
    } catch (notificationError) {
      console.error('Error sending return booking notification:', notificationError);
    }

    res.status(201).json({
      order: result.order,
      bookings: result.bookings,
      summary: {
        totalAmount: result.order.totalAmount,
        totalSeats: result.bookings.length,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create return booking';
    const status = /required|invalid|unavailable|duplicate|reverse|after|select/i.test(message) ? 400 : 500;
    console.error('Error creating return booking:', error);
    res.status(status).json({ error: status === 400 ? message : 'Failed to create return booking' });
  }
});

// Create a new booking
router.post('/', [
  authenticateToken,
  body('routeId').notEmpty().withMessage('Route ID is required'),
  body('seatNumbers').isArray({ min: 1 }).withMessage('At least one seat number is required'),
  body('travelDate').isISO8601().withMessage('Valid travel date is required'),
  body('passengers').isArray({ min: 1 }).withMessage('Passenger details are required')
], async (req: Request, res: Response) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { 
      routeId, 
      seatNumbers, 
      travelDate, 
      passengers,
      boardingStop,
      alightingStop 
    } = req.body;
    const userId = (req as any).user.id;

    // Validate seat count matches passenger count
    if (seatNumbers.length !== passengers.length) {
      return res.status(400).json({ 
        error: 'Number of seats must match number of passengers' 
      });
    }

    // Check if route exists and is active
    const route = await prisma.route.findUnique({
      where: { id: routeId },
      include: {
        bus: true,
        operator: true,
        stops: {
          orderBy: { order: 'asc' }
        },
        bookings: {
          where: {
            travelDate: new Date(travelDate),
            OR: [
              { status: 'CONFIRMED' },
              {
                status: 'PENDING',
                OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: new Date() } }],
              },
            ],
          }
        },
        serviceClasses: {
          include: { seats: true }
        }
      }
    });

    if (!route || !route.active) {
      return res.status(404).json({ error: 'Route not found or inactive' });
    }

    let holdExpiresAt: Date;
    try {
      const scheduledDeparture = getScheduledDeparture(new Date(travelDate), route.departureTime);
      holdExpiresAt = calculateOnlineHoldDeadline(
        new Date(),
        scheduledDeparture,
        await getBookingHoldTiers()
      );
    } catch (holdError) {
      return res.status(400).json({
        error: holdError instanceof Error ? holdError.message : 'Unable to reserve the selected departure',
      });
    }

    const normalizedServiceClasses = normalizeDefaultServiceClassFare(
      route.serviceClasses ?? [],
      route.serviceClass,
      Number(route.price)
    );
    const serviceClasses = normalizedServiceClasses.length > 0
      ? normalizedServiceClasses.map((serviceClass) => ({
          id: serviceClass.id,
          name: serviceClass.name,
          fullRouteFare: serviceClass.fullRouteFare,
          seatNumbers: new Set(serviceClass.seats.map((seat) => seat.seatNumber)),
        }))
      : [{
          id: null,
          name: route.serviceClass || 'Standard',
          fullRouteFare: route.price,
          seatNumbers: new Set(
            Array.from({ length: route.bus.capacity }, (_, index) => String(index + 1))
          ),
        }];
    const requestedSeatClassIds = req.body.seatClassIds;
    if (
      requestedSeatClassIds !== undefined &&
      (!requestedSeatClassIds || typeof requestedSeatClassIds !== 'object' || Array.isArray(requestedSeatClassIds))
    ) {
      return res.status(400).json({ error: 'Seat class selections must be an object keyed by seat number' });
    }

    // Validate stops and calculate pricing
    let finalPrice = route.price;
    let boarding: any = null;
    let alighting: any = null;
    let bookingBoardingStop: string | null = null;
    let bookingAlightingStop: string | null = null;

    if (boardingStop || alightingStop) {
      if (!boardingStop || !alightingStop) {
        return res.status(400).json({
          error: 'Both boarding and alighting stops are required'
        });
      }

      const normalizeStopName = (name: string) => name.trim().toLocaleLowerCase();
      boarding = route.stops.find(stop => normalizeStopName(stop.stopName) === normalizeStopName(boardingStop));
      alighting = route.stops.find(stop => normalizeStopName(stop.stopName) === normalizeStopName(alightingStop));

      if (!boarding || !alighting) {
        // Older mobile clients submit search labels, not configured route-stop names.
        // Never guess a segment fare; unmatched labels use the full route fare.
        console.warn('Booking stop labels did not match route stops; using full-route fare', { routeId });
      } else {
        if (boarding.order >= alighting.order) {
          return res.status(400).json({ error: 'Boarding stop must be before alighting stop' });
        }

        finalPrice = capSegmentFare(
          Number(alighting.priceFromOrigin) - Number(boarding.priceFromOrigin),
          Number(route.price)
        );
        bookingBoardingStop = boarding.stopName;
        bookingAlightingStop = alighting.stopName;
      }
    }

    // Validate seat availability and class assignments
    if (new Set(seatNumbers.map(String)).size !== seatNumbers.length) {
      return res.status(400).json({ error: 'A seat can only be selected once per booking' });
    }

    const bookedSeatNumbers = new Set(route.bookings.map((booking) => booking.seatNumber));
    const selectedClassesBySeat = new Map<string, (typeof serviceClasses)[number]>();
    for (const seatNumber of seatNumbers) {
      const normalizedSeatNumber = String(seatNumber);
      if (bookedSeatNumbers.has(normalizedSeatNumber)) {
        return res.status(400).json({ 
          error: `Seat ${normalizedSeatNumber} is already booked for this date`
        });
      }

      // Validate seat number against bus capacity
      const seatNum = parseInt(normalizedSeatNumber);
      if (isNaN(seatNum) || seatNum < 1 || seatNum > route.bus.capacity) {
        return res.status(400).json({ 
          error: `Invalid seat number ${normalizedSeatNumber} for this bus`
        });
      }

      const requestedClassId = requestedSeatClassIds?.[normalizedSeatNumber];
      const serviceClass = requestedClassId
        ? serviceClasses.find((item) => item.id === requestedClassId)
        : serviceClasses.length === 1
          ? serviceClasses[0]
          : undefined;

      if (!serviceClass) {
        return res.status(400).json({
          error: `Select a service class for seat ${normalizedSeatNumber}`,
        });
      }
      if (!serviceClass.seatNumbers.has(normalizedSeatNumber)) {
        return res.status(400).json({
          error: `Seat ${normalizedSeatNumber} is not assigned to the selected service class`,
        });
      }
      selectedClassesBySeat.set(normalizedSeatNumber, serviceClass);
    }

    // Create bookings for each passenger
    const bookings: any[] = [];
    const seatPrices: Array<{ seatNumber: string; serviceClass: string; amount: number }> = [];
    
    for (let i = 0; i < passengers.length; i++) {
      const passenger = passengers[i];
      const seatNumber = String(seatNumbers[i]);
      const selectedClass = selectedClassesBySeat.get(seatNumber);
      if (!selectedClass) {
        return res.status(400).json({ error: `Select a service class for seat ${seatNumber}` });
      }
      const seatFare = calculateClassFare(
        finalPrice,
        route.price,
        selectedClass.fullRouteFare
      );

      // Create booking first so we have the ID for the QR URL
      const booking = await prisma.booking.create({
        data: {
          userId,
          routeId,
          seatNumber: seatNumber,
          travelDate: new Date(travelDate),
          holdExpiresAt,
          qrCode: '',  // updated below once we have the booking ID
          totalAmount: seatFare,
          passengerFirstName: passenger.firstName,
          passengerLastName: passenger.lastName,
          serviceClassId: selectedClass.id,
          serviceClassName: selectedClass.name,
          serviceClassFare: seatFare,
          boardingStop: bookingBoardingStop,
          alightingStop: bookingAlightingStop,
          actualPrice: seatFare,
          status: 'PENDING'
        }
      });

      // Generate QR code as a clickable URL so phone cameras open the ticket page
      const frontendUrl = process.env.FRONTEND_URL || 'https://transconnect.app';
      const qrCode = await QRCode.toDataURL(`${frontendUrl}/ticket/${booking.id}`);
      await prisma.booking.update({ where: { id: booking.id }, data: { qrCode } });

      bookings.push({ ...booking, qrCode });
      seatPrices.push({
        seatNumber,
        serviceClass: selectedClass.name,
        amount: seatFare,
      });
    }
    const totalAmount = seatPrices.reduce((sum, item) => sum + item.amount, 0);

    // Fetch complete booking data with relations
    const completeBookings = await prisma.booking.findMany({
      where: {
        id: { in: bookings.map(b => b.id) }
      },
      include: {
        route: {
          include: {
            bus: true,
            operator: true
          }
        },
        user: true
      }
    });

    // Send booking confirmation notification for the primary passenger
    try {
      const primaryBooking = completeBookings[0];
      await notificationService.sendBookingReceived({
        userId: primaryBooking.userId,
        bookingId: primaryBooking.id,
        passengerName: `${primaryBooking.user.firstName} ${primaryBooking.user.lastName}`,
        passengerPhone: primaryBooking.user.phone,
        route: bookingBoardingStop && bookingAlightingStop
          ? `${bookingBoardingStop} to ${bookingAlightingStop}`
          : `${primaryBooking.route.origin} to ${primaryBooking.route.destination}`,
        date: primaryBooking.travelDate.toLocaleDateString(),
        time: primaryBooking.route.departureTime,
        seatNumber: seatNumbers.join(', '),
        amount: totalAmount,
        pickupNotes: primaryBooking.route.operator.pickupNotes,
      });
    } catch (notificationError) {
      console.error('Error sending booking confirmation notification:', notificationError);
      // Don't fail the booking if notification fails
    }

    res.status(201).json({
      bookings: completeBookings,
      summary: {
        totalSeats: seatNumbers.length,
        pricePerSeat: totalAmount / seatNumbers.length,
        totalAmount,
        seatPrices,
        route: bookingBoardingStop && bookingAlightingStop
          ? `${bookingBoardingStop} → ${bookingAlightingStop}`
          : `${route.origin} → ${route.destination}`
      }
    });
  } catch (error) {
    console.error('Error creating booking:', error);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

// Get available seats for a route on a specific date
router.get('/route/:routeId/seats', async (req: Request, res: Response) => {
  try {
    const { routeId } = req.params;
    const { travelDate } = req.query;

    if (!travelDate) {
      return res.status(400).json({ error: 'Travel date is required' });
    }

    const route = await prisma.route.findUnique({
      where: { id: routeId },
      include: {
        bus: true,
        serviceClasses: {
          include: { seats: true }
        },
        bookings: {
          where: {
            travelDate: new Date(travelDate as string),
            OR: [
              { status: 'CONFIRMED' },
              {
                status: 'PENDING',
                OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: new Date() } }],
              },
            ],
          },
          select: {
            seatNumber: true,
            status: true
          }
        }
      }
    });

    if (!route) {
      return res.status(404).json({ error: 'Route not found' });
    }

    const totalSeats = route.bus.capacity;
    const bookedSeats = route.bookings.map(booking => booking.seatNumber);
    const availableSeats: string[] = [];
    const serviceClasses = (route.serviceClasses ?? []).length > 0
      ? (route.serviceClasses ?? []).map((serviceClass) => ({
          id: serviceClass.id,
          name: serviceClass.name,
          fullRouteFare: serviceClass.fullRouteFare,
          seatNumbers: serviceClass.seats.map((seat) => seat.seatNumber),
        }))
      : [{
          id: null,
          name: route.serviceClass || 'Standard',
          fullRouteFare: route.price,
          seatNumbers: Array.from({ length: totalSeats }, (_, index) => String(index + 1)),
        }];
    const classBySeat = new Map<string, (typeof serviceClasses)[number]>();

    for (const serviceClass of serviceClasses) {
      for (const seatNumber of serviceClass.seatNumbers) {
        classBySeat.set(seatNumber, serviceClass);
      }
    }

    for (let i = 1; i <= totalSeats; i++) {
      const seatNumber = i.toString();
      if (!bookedSeats.includes(seatNumber)) {
        availableSeats.push(seatNumber);
      }
    }

    res.json({
      totalSeats,
      availableSeats,
      bookedSeats,
      serviceClasses: serviceClasses.map((serviceClass) => ({
        id: serviceClass.id,
        name: serviceClass.name,
        fullRouteFare: serviceClass.fullRouteFare,
        seatNumbers: serviceClass.seatNumbers,
        availableSeatCount: serviceClass.seatNumbers.filter(
          (seatNumber) => !bookedSeats.includes(seatNumber)
        ).length,
      })),
      seatMap: Array.from({ length: totalSeats }, (_, i) => {
        const seatNumber = (i + 1).toString();
        const serviceClass = classBySeat.get(seatNumber);
        return {
          seatNumber,
          isAvailable: !bookedSeats.includes(seatNumber),
          serviceClassId: serviceClass?.id ?? null,
          serviceClassName: serviceClass?.name ?? null,
          fullRouteFare: serviceClass?.fullRouteFare ?? null,
        };
      })
    });
  } catch (error) {
    console.error('Error fetching seat availability:', error);
    res.status(500).json({ error: 'Failed to fetch seat availability' });
  }
});

// Cancel booking
router.put('/:id/cancel', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).user.id;

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        route: true
      }
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized to cancel this booking' });
    }

    if (booking.status === 'CANCELLED') {
      return res.status(400).json({ error: 'Booking is already cancelled' });
    }

    // Check if cancellation is allowed (e.g., not too close to departure)
    const travelDate = new Date(booking.travelDate);
    const now = new Date();
    const hoursUntilTravel = (travelDate.getTime() - now.getTime()) / (1000 * 60 * 60);

    // Allow cancellation of expired bookings (negative hours) or bookings with 2+ hours remaining
    // Only block cancellations that are within 2 hours of future travel
    if (hoursUntilTravel > 0 && hoursUntilTravel < 2) {
      return res.status(400).json({ error: 'Cannot cancel booking less than 2 hours before travel' });
    }

    const updatedBooking = await prisma.booking.update({
      where: { id },
      data: {
        status: 'CANCELLED'
      }
    });

    res.json(updatedBooking);
  } catch (error) {
    console.error('Error cancelling booking:', error);
    res.status(500).json({ error: 'Failed to cancel booking' });
  }
});

// Get booking details
router.get('/:id', authenticateToken, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).user.id;

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        route: {
          include: {
            bus: true,
            operator: true,
            stops: {
              orderBy: { order: 'asc' }
            }
          }
        },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true
          }
        },
        payment: true,
        bookingOrder: {
          include: {
            payment: true,
            payments: {
              include: {
                payment: {
                  select: { id: true, amount: true, method: true, status: true, reference: true }
                }
              }
            },
            bookings: true,
          },
        },
        verification: true
      }
    });

    if (!booking) {
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (booking.userId !== userId) {
      return res.status(403).json({ error: 'Not authorized to view this booking' });
    }

    res.json(booking);
  } catch (error) {
    console.error('Error fetching booking details:', error);
    res.status(500).json({ error: 'Failed to fetch booking details' });
  }
});

export default router;