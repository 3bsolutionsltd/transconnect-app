import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { NotificationService } from './notification.service';

const ABANDONED_AFTER_MS = 30 * 60 * 1000;
const CLAIM_LEASE_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 60 * 1000;
const BATCH_SIZE = 25;

const reminderInclude = {
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
  route: { select: { origin: true, destination: true, departureTime: true } },
  payment: { select: { status: true } },
} satisfies Prisma.BookingInclude;

export async function sendAbandonedCheckoutReminders(): Promise<number> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - ABANDONED_AFTER_MS);
  const retryCutoff = new Date(now.getTime() - RETRY_AFTER_MS);
  const candidates = await prisma.booking.findMany({
    where: {
      status: 'PENDING',
      createdAt: { lt: cutoff },
      travelDate: { gt: now },
      OR: [
        { payment: { is: null } },
        { payment: { is: { status: 'FAILED' } } },
      ],
      abandonedCheckoutReminder: {
        is: {
          sentAt: null,
          OR: [
            { claimedAt: null },
            { claimedAt: { lt: new Date(now.getTime() - CLAIM_LEASE_MS) } },
            { failedAt: { lt: retryCutoff } },
          ],
        },
      },
    },
    include: reminderInclude,
    orderBy: { createdAt: 'asc' },
    take: BATCH_SIZE,
  });

  let processed = 0;
  for (const booking of candidates) {
    const reminder = await prisma.abandonedCheckoutReminder.upsert({
      where: { bookingId: booking.id },
      create: { bookingId: booking.id },
      update: {},
    });
    if (reminder.sentAt) continue;

    const claim = await prisma.abandonedCheckoutReminder.updateMany({
      where: {
        id: reminder.id,
        sentAt: null,
        OR: [
          { claimedAt: null },
          { claimedAt: { lt: new Date(now.getTime() - CLAIM_LEASE_MS) } },
          { failedAt: { lt: retryCutoff } },
        ],
      },
      data: { claimedAt: now, failedAt: null, lastError: null },
    });
    if (claim.count !== 1) continue;

    const route = `${booking.route.origin} to ${booking.route.destination}`;
    const frontendUrl = (process.env.FRONTEND_URL || 'https://transconnect.app').replace(/\/+$/, '');
    const checkoutUrl = `${frontendUrl}/payment?bookingId=${encodeURIComponent(booking.id)}`;
    const result = await NotificationService.getInstance().sendNotification({
      userId: booking.user.id,
      type: 'GENERAL',
      channels: ['EMAIL'],
      title: 'Complete your TransConnect booking',
      subject: `Booking payment reminder - ${booking.id}`,
      body: [
        `Hello ${booking.user.firstName},`,
        '',
        `You started a TransConnect booking for ${route} but payment was not completed.`,
        `Booking reference: ${booking.id}`,
        `Seat: ${booking.seatNumber}`,
        '',
        `Complete payment here: ${checkoutUrl}`,
        'Your seat is not confirmed until payment succeeds.',
        'If you no longer need the booking, no action is required and the hold will expire according to the displayed deadline.',
      ].join('\n'),
      data: {
        bookingId: booking.id,
        checkoutUrl,
        route,
        travelDate: booking.travelDate.toISOString(),
        reminderType: 'ABANDONED_CHECKOUT',
      },
    });

    if (result.success) {
      await prisma.abandonedCheckoutReminder.update({
        where: { id: reminder.id },
        data: { sentAt: new Date(), claimedAt: null, failedAt: null, lastError: null },
      });
      await prisma.bookingLedgerEntry.create({
        data: {
          bookingId: booking.id,
          action: 'ABANDONED_CHECKOUT_REMINDER_SENT',
          actorRole: 'SYSTEM',
          note: 'Email reminder sent for abandoned checkout.',
          metadata: { reminderId: reminder.id, route },
        },
      });
      processed += 1;
    } else {
      const error = result.results.map((item) => item.error).filter(Boolean).join('; ') || 'Notification delivery failed';
      await prisma.abandonedCheckoutReminder.update({
        where: { id: reminder.id },
        data: { claimedAt: null, failedAt: new Date(), lastError: error },
      });
    }
  }

  return processed;
}
