import { PaymentMethod, PaymentReconciliationStatus, PaymentStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { NotificationService } from './notification.service';
import { getPesapalService } from './pesapal.service';
import { transitionPaymentState } from './payment-state.service';
import { getNextPesapalCheckAt, getPesapalReviewReason } from './payment-reconciliation.utils';

const MAX_RECONCILIATION_AGE_MS = 24 * 60 * 60 * 1000;
const LEASE_DURATION_MS = 60 * 1000;
const BATCH_SIZE = 25;

const paymentInclude = {
  booking: { include: { user: true, route: true } },
  bookingOrders: {
    include: { bookingOrder: { include: { bookings: { select: { id: true } } } } },
  },
} satisfies Prisma.PaymentInclude;

type ReconciliationPayment = Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>;

const asRecord = (value: Prisma.JsonValue | null | undefined): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};

const getProviderIdentifiers = (payment: ReconciliationPayment) => {
  const metadata = asRecord(payment.metadata);
  const providerResponse = asRecord(metadata.providerResponse as Prisma.JsonValue | undefined);
  const providerData = asRecord(providerResponse.providerData as Prisma.JsonValue | undefined);
  const trackingId = String(
    metadata.pesapalOrderTrackingId ||
    providerData.orderTrackingId ||
    providerResponse.transactionId ||
    payment.transactionId ||
    '',
  ).trim();
  const merchantReference = String(
    providerData.merchantReference || payment.reference || '',
  ).trim();
  return { trackingId, merchantReference };
};

const getBookingIds = (payment: ReconciliationPayment) => Array.from(new Set([
  payment.bookingId,
  ...payment.bookingOrders.flatMap((link) => link.bookingOrder.bookings.map((booking) => booking.id)),
]));

async function writeLedger(
  payment: ReconciliationPayment,
  action: string,
  note: string,
  metadata: Prisma.InputJsonObject,
  actor?: { id: string; role: string },
) {
  const bookingIds = getBookingIds(payment);
  await prisma.bookingLedgerEntry.createMany({
    data: bookingIds.map((bookingId) => ({
      bookingId,
      actorUserId: actor?.id,
      action,
      actorRole: actor?.role || 'SYSTEM',
      note,
      metadata,
    })),
  });
}

export async function ensurePesapalReconciliation(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: paymentInclude,
  });
  if (!payment || payment.method !== PaymentMethod.PESAPAL) {
    throw new Error('PesaPal payment was not found');
  }

  const existing = await prisma.paymentReconciliation.findUnique({ where: { paymentId } });
  if (existing) return existing;

  const { trackingId, merchantReference } = getProviderIdentifiers(payment);
  const identifiersMissing = !trackingId || !merchantReference;
  const ageMs = Date.now() - payment.createdAt.getTime();
  const created = await prisma.paymentReconciliation.create({
    data: {
      paymentId,
      providerTrackingId: trackingId || null,
      merchantReference: merchantReference || null,
      status: identifiersMissing || ageMs >= MAX_RECONCILIATION_AGE_MS ? 'MANUAL_REVIEW' : 'PENDING',
      reviewReason: identifiersMissing
        ? 'PESAPAL_PROVIDER_IDENTIFIERS_MISSING'
        : ageMs >= MAX_RECONCILIATION_AGE_MS
          ? 'PENDING_PAYMENT_OLDER_THAN_24_HOURS'
          : null,
      nextCheckAt: identifiersMissing || ageMs >= MAX_RECONCILIATION_AGE_MS
        ? null
        : getNextPesapalCheckAt(payment.createdAt, 0, new Date()),
    },
  }).catch(async (error: unknown) => {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const concurrent = await prisma.paymentReconciliation.findUnique({ where: { paymentId } });
      if (concurrent) return concurrent;
    }
    throw error;
  });

  return created;
}

async function claimReconciliation(id: string, scheduled: boolean) {
  const now = new Date();
  const leaseToken = randomUUID();
  const allowedStatus = scheduled
    ? [{ status: 'PENDING' as const, nextCheckAt: { lte: now } }, { status: 'PROCESSING' as const, leaseExpiresAt: { lte: now } }]
    : [
        { status: 'PENDING' as const },
        { status: 'MANUAL_REVIEW' as const },
        { status: 'UNRESOLVED' as const },
        { status: 'PROCESSING' as const, leaseExpiresAt: { lte: now } },
      ];
  const claim = await prisma.paymentReconciliation.updateMany({
    where: { id, OR: allowedStatus },
    data: {
      status: 'PROCESSING',
      leaseToken,
      leaseExpiresAt: new Date(now.getTime() + LEASE_DURATION_MS),
    },
  });
  return claim.count === 1 ? leaseToken : null;
}

async function finishCheck(
  id: string,
  leaseToken: string,
  data: Prisma.PaymentReconciliationUncheckedUpdateManyInput,
) {
  const updated = await prisma.paymentReconciliation.updateMany({
    where: { id, status: 'PROCESSING', leaseToken },
    data: { ...data, leaseToken: null, leaseExpiresAt: null },
  });
  if (updated.count !== 1) {
    throw new Error(`PesaPal reconciliation lease was lost for ${id}`);
  }
}

async function runClaimedCheck(id: string, leaseToken: string) {
  const reconciliation = await prisma.paymentReconciliation.findUnique({
    where: { id },
    include: { payment: { include: paymentInclude } },
  });
  if (!reconciliation) throw new Error(`PesaPal reconciliation ${id} was not found`);

  const payment = reconciliation.payment;
  const now = new Date();
  const nextAttemptCount = reconciliation.attemptCount + 1;
  const firstCheckedAt = reconciliation.firstCheckedAt || now;
  const oldEnoughForReview = now.getTime() - payment.createdAt.getTime() >= MAX_RECONCILIATION_AGE_MS;

  if (!reconciliation.providerTrackingId || !reconciliation.merchantReference) {
    await finishCheck(id, leaseToken, {
      status: 'MANUAL_REVIEW',
      attemptCount: nextAttemptCount,
      firstCheckedAt,
      lastCheckedAt: now,
      nextCheckAt: null,
      reviewReason: 'PESAPAL_PROVIDER_IDENTIFIERS_MISSING',
      lastError: null,
    });
    return { success: false, status: 'MANUAL_REVIEW' as const, error: 'PesaPal identifiers are missing' };
  }
  const trackingId = reconciliation.providerTrackingId;
  const merchantReference = reconciliation.merchantReference;

  if (payment.status !== 'PENDING' && payment.status !== 'COMPLETED') {
    await finishCheck(id, leaseToken, {
      status: 'RESOLVED',
      attemptCount: nextAttemptCount,
      firstCheckedAt,
      lastCheckedAt: now,
      nextCheckAt: null,
      resolvedAt: now,
      lastError: null,
    });
    return { success: true, status: 'RESOLVED' as const };
  }

  try {
    const providerStatus = await getPesapalService().getTransactionStatus(trackingId);
    const providerMismatchReason = getPesapalReviewReason({
      trackingId,
      merchantReference,
      paymentReference: payment.reference,
      amount: payment.amount,
    }, providerStatus);

    const providerMetadata: Prisma.InputJsonObject = {
      ...(asRecord(payment.metadata) as Prisma.InputJsonObject),
      pesapalOrderTrackingId: trackingId,
      pesapalMerchantReference: merchantReference,
      pesapalProviderStatus: providerStatus.paymentStatus,
      pesapalProviderAmount: Number.isFinite(Number(providerStatus.amount))
        ? Number(providerStatus.amount)
        : null,
      pesapalProviderCurrency: providerStatus.currency,
      pesapalConfirmationCode: providerStatus.confirmationCode,
      pesapalPaymentMethod: providerStatus.paymentMethod,
      pesapalPaymentAccount: providerStatus.paymentAccount,
      lastStatusCheck: now.toISOString(),
    };

    if (providerMismatchReason) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { metadata: providerMetadata },
      });
      await finishCheck(id, leaseToken, {
        status: 'MANUAL_REVIEW',
        attemptCount: nextAttemptCount,
        firstCheckedAt,
        lastCheckedAt: now,
        nextCheckAt: null,
        lastProviderStatus: providerStatus.paymentStatus,
        lastError: null,
        reviewReason: providerMismatchReason,
      });
      await writeLedger(payment, 'PAYMENT_RECONCILIATION_REVIEW', 'PesaPal payment requires manual review.', {
        reconciliationId: id,
        reason: providerMismatchReason,
        providerStatus: providerStatus.paymentStatus,
      });
      return { success: true, status: 'MANUAL_REVIEW' as const, reason: providerMismatchReason };
    }

    let targetStatus: PaymentStatus = 'PENDING';
    if (providerStatus.paymentStatus === 'COMPLETED') targetStatus = 'COMPLETED';
    if (providerStatus.paymentStatus === 'FAILED') targetStatus = 'FAILED';
    if (providerStatus.paymentStatus === 'REVERSED') {
      targetStatus = payment.status === 'COMPLETED' ? 'REFUNDED' : 'FAILED';
    }

    const transition = await transitionPaymentState(payment, targetStatus, {
      ...(targetStatus === 'COMPLETED' || targetStatus === 'REFUNDED'
        ? { transactionId: providerStatus.confirmationCode || trackingId }
        : {}),
      metadata: providerMetadata,
    });
    const latestPaymentStatus = transition.transitioned
      ? targetStatus
      : (await prisma.payment.findUnique({
          where: { id: payment.id },
          select: { status: true },
        }))?.status;
    if (!latestPaymentStatus) throw new Error(`Payment ${payment.id} was not found after provider reconciliation`);

    if (
      providerStatus.paymentStatus === 'REVERSED' ||
      (providerStatus.paymentStatus === 'COMPLETED' && !transition.confirmed) ||
      (providerStatus.paymentStatus === 'FAILED' && latestPaymentStatus !== 'FAILED') ||
      (providerStatus.paymentStatus === 'PENDING' && latestPaymentStatus !== 'PENDING')
    ) {
      const reason = providerStatus.paymentStatus === 'REVERSED'
        ? 'PESAPAL_PAYMENT_REVERSED'
        : providerStatus.paymentStatus === 'COMPLETED'
          ? 'PROVIDER_COMPLETED_BUT_BOOKING_NOT_CONFIRMABLE'
          : 'PROVIDER_STATUS_CONFLICTS_WITH_LOCAL_PAYMENT_STATE';
      await finishCheck(id, leaseToken, {
        status: 'MANUAL_REVIEW',
        attemptCount: nextAttemptCount,
        firstCheckedAt,
        lastCheckedAt: now,
        nextCheckAt: null,
        lastProviderStatus: providerStatus.paymentStatus,
        lastError: null,
        reviewReason: transition.manualReviewRequired ? 'BOOKING_HOLD_EXPIRED_OR_ORDER_UNAVAILABLE' : reason,
      });
      await writeLedger(payment, 'PAYMENT_RECONCILIATION_REVIEW', 'PesaPal payment requires manual review.', {
        reconciliationId: id,
        reason,
        providerStatus: providerStatus.paymentStatus,
      });
      return { success: true, status: 'MANUAL_REVIEW' as const, reason };
    }

    if (providerStatus.paymentStatus === 'COMPLETED' && transition.transitioned) {
      try {
        await NotificationService.getInstance().sendPaymentConfirmation({
          userId: payment.userId,
          bookingId: payment.bookingId,
          passengerName: `${payment.booking.user.firstName} ${payment.booking.user.lastName}`,
          amount: payment.amount,
          method: 'PesaPal',
          transactionId: providerStatus.confirmationCode || trackingId,
        });
      } catch (notificationError) {
        console.error(`[PesaPal reconciliation] Confirmation notification failed for ${payment.id}:`, notificationError);
      }
    } else if (providerStatus.paymentStatus === 'FAILED' && transition.transitioned) {
      try {
        await NotificationService.getInstance().sendPaymentFailed({
          userId: payment.userId,
          bookingId: payment.bookingId,
          amount: payment.amount,
          method: 'PesaPal',
          reason: providerStatus.message || 'PesaPal reported that the payment failed',
        });
      } catch (notificationError) {
        console.error(`[PesaPal reconciliation] Failure notification failed for ${payment.id}:`, notificationError);
      }
    }

    const resolved = providerStatus.paymentStatus === 'COMPLETED' || providerStatus.paymentStatus === 'FAILED';
    const reviewAfter24Hours = !resolved && oldEnoughForReview;
    const nextStatus: PaymentReconciliationStatus = reviewAfter24Hours ? 'MANUAL_REVIEW' : resolved ? 'RESOLVED' : 'PENDING';
    const reviewReason = reviewAfter24Hours ? 'PENDING_PAYMENT_OLDER_THAN_24_HOURS' : null;
    await finishCheck(id, leaseToken, {
      status: nextStatus,
      attemptCount: nextAttemptCount,
      firstCheckedAt,
      lastCheckedAt: now,
      nextCheckAt: nextStatus === 'PENDING' ? getNextPesapalCheckAt(payment.createdAt, nextAttemptCount, now) : null,
      lastProviderStatus: providerStatus.paymentStatus,
      lastError: null,
      reviewReason,
      resolvedAt: resolved ? now : null,
    });
    if (reviewAfter24Hours) {
      await writeLedger(payment, 'PAYMENT_RECONCILIATION_REVIEW', 'PesaPal payment remains pending after 24 hours.', {
        reconciliationId: id,
        providerStatus: providerStatus.paymentStatus,
      });
    }
    return { success: true, status: nextStatus, providerStatus: providerStatus.paymentStatus };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown PesaPal status query error';
    const manualReview = oldEnoughForReview;
    await finishCheck(id, leaseToken, {
      status: manualReview ? 'MANUAL_REVIEW' : 'PENDING',
      attemptCount: nextAttemptCount,
      firstCheckedAt,
      lastCheckedAt: now,
      nextCheckAt: manualReview ? null : getNextPesapalCheckAt(payment.createdAt, nextAttemptCount, now),
      lastError: message,
      reviewReason: manualReview ? 'PESAPAL_STATUS_QUERY_FAILED_AFTER_24_HOURS' : null,
    });
    if (manualReview) {
      await writeLedger(payment, 'PAYMENT_RECONCILIATION_REVIEW', 'PesaPal status could not be verified after 24 hours.', {
        reconciliationId: id,
        error: message,
      });
    }
    return { success: false, status: manualReview ? 'MANUAL_REVIEW' as const : 'PENDING' as const, error: message };
  }
}

export async function refreshPesapalReconciliation(id: string) {
  const reconciliation = await prisma.paymentReconciliation.findUnique({ where: { id } });
  if (!reconciliation) return { success: false as const, notFound: true as const };
  if (reconciliation.status === 'AWAITING_APPROVAL' || reconciliation.status === 'RESOLVED') {
    return { success: false as const, conflict: true as const, status: reconciliation.status };
  }

  const leaseToken = await claimReconciliation(id, false);
  if (!leaseToken) return { success: false as const, conflict: true as const, status: reconciliation.status };
  return runClaimedCheck(id, leaseToken);
}

export async function flagPesapalReconciliationMismatch(
  paymentId: string,
  details: { trackingId: string; merchantReference: string },
) {
  const reconciliation = await ensurePesapalReconciliation(paymentId);
  const reason = reconciliation.providerTrackingId !== details.trackingId ||
    reconciliation.merchantReference !== details.merchantReference
    ? 'IPN_REFERENCE_OR_TRACKING_ID_MISMATCH'
    : 'IPN_IDENTITY_MISMATCH';
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: paymentInclude,
  });
  if (!payment) throw new Error(`Payment ${paymentId} was not found`);
  await prisma.$transaction(async (tx) => {
    await tx.paymentReconciliation.update({
      where: { id: reconciliation.id },
      data: {
        status: 'MANUAL_REVIEW',
        reviewReason: reason,
        lastError: 'Incoming IPN identifiers did not match the stored PesaPal identifiers',
        nextCheckAt: null,
        leaseToken: null,
        leaseExpiresAt: null,
      },
    });
    await tx.bookingLedgerEntry.createMany({
      data: getBookingIds(payment).map((bookingId) => ({
        bookingId,
        action: 'PAYMENT_RECONCILIATION_REVIEW',
        actorRole: 'SYSTEM',
        note: 'A PesaPal IPN had identifiers that did not match the payment.',
        metadata: {
          reconciliationId: reconciliation.id,
          reason,
          expectedTrackingId: reconciliation.providerTrackingId || '',
          incomingTrackingId: details.trackingId,
          expectedMerchantReference: reconciliation.merchantReference || '',
          incomingMerchantReference: details.merchantReference,
        },
      })),
    });
  });
  return { status: 'MANUAL_REVIEW' as const, reason };
}

export async function reconcileDuePesapalPayments() {
  const now = new Date();
  const legacyPayments = await prisma.payment.findMany({
    where: {
      method: PaymentMethod.PESAPAL,
      status: 'PENDING',
      reconciliation: null,
    },
    select: { id: true },
    take: BATCH_SIZE,
  });
  for (const payment of legacyPayments) {
    try {
      await ensurePesapalReconciliation(payment.id);
    } catch (error) {
      console.error(`[PesaPal reconciliation] Could not initialize legacy payment ${payment.id}:`, error);
    }
  }

  const due = await prisma.paymentReconciliation.findMany({
    where: {
      OR: [
        { status: 'PENDING', nextCheckAt: { lte: now } },
        { status: 'PROCESSING', leaseExpiresAt: { lte: now } },
      ],
    },
    select: { id: true },
    take: BATCH_SIZE,
    orderBy: { nextCheckAt: 'asc' },
  });

  let processed = 0;
  for (const entry of due) {
    try {
      const leaseToken = await claimReconciliation(entry.id, true);
      if (!leaseToken) continue;
      const result = await runClaimedCheck(entry.id, leaseToken);
      processed += 1;
      if (!result.success) {
        console.error(`[PesaPal reconciliation] ${entry.id}: ${result.error}`);
      }
    } catch (error) {
      console.error(`[PesaPal reconciliation] Could not process ${entry.id}:`, error);
    }
  }
  return processed;
}

export async function requestPaymentConfirmation(
  id: string,
  actor: { id: string; role: string },
  input: { reason: string; evidence: string },
) {
  const reconciliation = await prisma.paymentReconciliation.findUnique({
    where: { id },
    include: { payment: { include: paymentInclude } },
  });
  if (!reconciliation) return { notFound: true as const };
  if (!['MANUAL_REVIEW', 'UNRESOLVED'].includes(reconciliation.status)) {
    return { conflict: true as const, status: reconciliation.status };
  }
  if (reconciliation.payment.status !== 'PENDING') {
    return { conflict: true as const, status: reconciliation.payment.status };
  }

  const requestedAt = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const currentPayment = await tx.payment.findUnique({
      where: { id: reconciliation.payment.id },
      select: { status: true },
    });
    if (currentPayment?.status !== 'PENDING') return false;
    const changed = await tx.paymentReconciliation.updateMany({
      where: { id, status: reconciliation.status },
      data: {
        status: 'AWAITING_APPROVAL',
        confirmationRequestedByUserId: actor.id,
        confirmationRequestedAt: requestedAt,
        confirmationReason: input.reason,
        confirmationEvidence: input.evidence,
        confirmationApprovedByUserId: null,
        confirmationApprovedAt: null,
      },
    });
    if (changed.count !== 1) return false;
    await tx.bookingLedgerEntry.createMany({
      data: getBookingIds(reconciliation.payment).map((bookingId) => ({
        bookingId,
        actorUserId: actor.id,
        action: 'PAYMENT_CONFIRMATION_REQUESTED',
        actorRole: actor.role,
        note: 'Staff requested a two-person manual payment confirmation.',
        metadata: {
          reconciliationId: id,
          requestedByUserId: actor.id,
          requestedByRole: actor.role,
          reason: input.reason,
          evidence: input.evidence,
          previousReconciliationStatus: reconciliation.status,
          resultingReconciliationStatus: 'AWAITING_APPROVAL',
          requestedAt: requestedAt.toISOString(),
        },
      })),
    });
    return true;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  if (!updated) return { conflict: true as const, status: 'CHANGED' };
  return { success: true as const };
}

export async function approvePaymentConfirmation(
  id: string,
  actor: { id: string; role: string },
  approvalNote: string,
) {
  const reconciliation = await prisma.paymentReconciliation.findUnique({
    where: { id },
    include: {
      payment: { include: paymentInclude },
      confirmationRequestedBy: {
        select: { role: true, roleDefinition: { select: { slug: true } } },
      },
    },
  });
  if (!reconciliation) return { notFound: true as const };
  if (reconciliation.confirmationRequestedByUserId === actor.id) {
    return { forbidden: true as const, error: 'A different Finance/Admin user must approve this request' };
  }
  if (reconciliation.status !== 'AWAITING_APPROVAL' || reconciliation.payment.status !== 'PENDING') {
    return { conflict: true as const, status: reconciliation.status };
  }

  const leaseToken = randomUUID();
  const claim = await prisma.paymentReconciliation.updateMany({
    where: {
      id,
      status: 'AWAITING_APPROVAL',
      confirmationRequestedByUserId: { not: actor.id },
    },
    data: { status: 'PROCESSING', leaseToken, leaseExpiresAt: new Date(Date.now() + LEASE_DURATION_MS) },
  });
  if (claim.count !== 1) return { conflict: true as const, status: 'CHANGED' };

  const result = await transitionPaymentState(reconciliation.payment, 'COMPLETED', {
    metadata: {
      ...asRecord(reconciliation.payment.metadata),
      manuallyConfirmed: true,
      manualConfirmationRequestedByUserId: reconciliation.confirmationRequestedByUserId,
      manualConfirmationApprovedByUserId: actor.id,
      manualConfirmationApprovalNote: approvalNote,
      manualConfirmationAt: new Date().toISOString(),
    },
  }, {
    onTransition: async (tx) => {
      const approvalAt = new Date();
      const update = await tx.paymentReconciliation.updateMany({
        where: { id, status: 'PROCESSING', leaseToken },
        data: {
          status: 'RESOLVED',
          confirmationApprovedByUserId: actor.id,
          confirmationApprovedAt: approvalAt,
          resolvedAt: approvalAt,
          reviewReason: null,
          lastError: null,
          nextCheckAt: null,
          leaseToken: null,
          leaseExpiresAt: null,
        },
      });
      if (update.count !== 1) {
        throw new Error(`Payment approval lease was lost for reconciliation ${id}`);
      }
      await tx.bookingLedgerEntry.createMany({
        data: getBookingIds(reconciliation.payment).map((bookingId) => ({
          bookingId,
          actorUserId: actor.id,
          action: 'PAYMENT_MANUALLY_CONFIRMED',
          actorRole: actor.role,
          note: 'Payment was manually confirmed after independent approval.',
          metadata: {
            reconciliationId: id,
            requestedByUserId: reconciliation.confirmationRequestedByUserId || '',
            requestedByRole: reconciliation.confirmationRequestedBy?.roleDefinition?.slug ||
              reconciliation.confirmationRequestedBy?.role || '',
            approvedByUserId: actor.id,
            approvedByRole: actor.role,
            reason: reconciliation.confirmationReason || '',
            evidence: reconciliation.confirmationEvidence || '',
            approvalNote,
            previousPaymentStatus: reconciliation.payment.status,
            resultingPaymentStatus: 'COMPLETED',
            previousReconciliationStatus: 'AWAITING_APPROVAL',
            resultingReconciliationStatus: 'RESOLVED',
            approvedAt: approvalAt.toISOString(),
          },
        })),
      });
    },
  });
  if (!result.confirmed) {
    await finishCheck(id, leaseToken, {
      status: 'MANUAL_REVIEW',
      reviewReason: result.manualReviewRequired
        ? 'BOOKING_HOLD_EXPIRED_OR_ORDER_UNAVAILABLE'
        : 'PAYMENT_STATE_CHANGED_DURING_APPROVAL',
      nextCheckAt: null,
    });
    await writeLedger(reconciliation.payment, 'PAYMENT_CONFIRMATION_NOT_APPLIED', 'Independent approval did not confirm the payment because the booking could not be completed.', {
      reconciliationId: id,
      attemptedByUserId: actor.id,
      attemptedByRole: actor.role,
      approvalNote,
      paymentStatus: reconciliation.payment.status,
      manualReviewRequired: result.manualReviewRequired,
    }, actor);
    return { conflict: true as const, status: 'MANUAL_REVIEW' };
  }
  if (!result.transitioned) {
    await finishCheck(id, leaseToken, {
      status: 'RESOLVED',
      resolvedAt: new Date(),
      reviewReason: 'PAYMENT_COMPLETED_BEFORE_MANUAL_APPROVAL',
      nextCheckAt: null,
    });
    await writeLedger(reconciliation.payment, 'PAYMENT_CONFIRMATION_NOT_APPLIED', 'Payment was already completed before the second approval could be applied.', {
      reconciliationId: id,
      attemptedByUserId: actor.id,
      attemptedByRole: actor.role,
      approvalNote,
      paymentStatus: reconciliation.payment.status,
    }, actor);
    return { conflict: true as const, status: 'RESOLVED' };
  }
  if (result.transitioned) {
    try {
      await NotificationService.getInstance().sendPaymentConfirmation({
        userId: reconciliation.payment.userId,
        bookingId: reconciliation.payment.bookingId,
        passengerName: `${reconciliation.payment.booking.user.firstName} ${reconciliation.payment.booking.user.lastName}`,
        amount: reconciliation.payment.amount,
        method: 'PesaPal (manually verified)',
        transactionId: reconciliation.providerTrackingId || reconciliation.payment.reference || reconciliation.payment.id,
      });
    } catch (notificationError) {
      console.error(`[PesaPal reconciliation] Manual confirmation notification failed for ${id}:`, notificationError);
    }
  }
  return { success: true as const };
}

export async function markPaymentUnresolved(
  id: string,
  actor: { id: string; role: string },
  reason: string,
) {
  const reconciliation = await prisma.paymentReconciliation.findUnique({
    where: { id },
    include: { payment: { include: paymentInclude } },
  });
  if (!reconciliation) return { notFound: true as const };
  if (reconciliation.status === 'AWAITING_APPROVAL' || reconciliation.status === 'RESOLVED') {
    return { conflict: true as const, status: reconciliation.status };
  }
  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.paymentReconciliation.updateMany({
      where: { id, status: reconciliation.status },
      data: {
        status: 'UNRESOLVED',
        reviewReason: reason,
        nextCheckAt: null,
        leaseToken: null,
        leaseExpiresAt: null,
      },
    });
    if (changed.count !== 1) return false;
    await tx.bookingLedgerEntry.createMany({
      data: getBookingIds(reconciliation.payment).map((bookingId) => ({
        bookingId,
        actorUserId: actor.id,
        action: 'PAYMENT_MARKED_UNRESOLVED',
        actorRole: actor.role,
        note: 'Staff marked the payment reconciliation unresolved.',
        metadata: {
          reconciliationId: id,
          actorUserId: actor.id,
          actorRole: actor.role,
          reason,
          previousReconciliationStatus: reconciliation.status,
          resultingReconciliationStatus: 'UNRESOLVED',
          paymentStatus: reconciliation.payment.status,
        },
      })),
    });
    return true;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  if (!updated) return { conflict: true as const, status: 'CHANGED' };
  return { success: true as const };
}
