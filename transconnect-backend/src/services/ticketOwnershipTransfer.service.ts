import { randomBytes } from 'crypto';
import QRCode from 'qrcode';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { MultiProviderSMSService } from './multi-provider-sms.service';
import { PhoneNormalizer } from '../utils/phone-normalizer';

export class TicketOwnershipTransferError extends Error {
  constructor(message: string, public readonly statusCode: number = 400) {
    super(message);
  }
}

type TransferableBooking = {
  status: string;
  travelDate: Date;
  bookingOrder: { paymentStatus: string } | null;
  payment: { status: string } | null;
};

export function isTicketOwnershipTransferEligible(
  booking: TransferableBooking,
  now: Date = new Date(),
): boolean {
  const paymentStatus = booking.bookingOrder?.paymentStatus || booking.payment?.status;
  return booking.status === 'CONFIRMED'
    && booking.travelDate.getTime() > now.getTime()
    && paymentStatus === 'COMPLETED';
}

function normalizeRecipientPhone(phone: string): string {
  const result = PhoneNormalizer.normalize(phone, 'UG');
  if (!result.isValid || !result.normalizedNumber) {
    throw new TicketOwnershipTransferError('Enter a valid recipient phone number');
  }
  return result.normalizedNumber;
}

export async function requestTicketOwnershipTransfer(
  senderUserId: string,
  bookingId: string,
  recipient: { firstName: string; lastName: string; phone: string },
) {
  const firstName = recipient.firstName.trim();
  const lastName = recipient.lastName.trim();
  if (!firstName || !lastName) {
    throw new TicketOwnershipTransferError('Recipient first and last names are required');
  }

  const recipientPhone = normalizeRecipientPhone(recipient.phone);
  const [sender, booking, recipientUser] = await Promise.all([
    prisma.user.findUnique({ where: { id: senderUserId }, select: { phone: true, firstName: true, lastName: true } }),
    prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        payment: { select: { status: true } },
        bookingOrder: { select: { paymentStatus: true } },
        route: { select: { origin: true, destination: true } },
      },
    }),
    prisma.user.findUnique({ where: { phone: recipientPhone }, select: { id: true } }),
  ]);

  if (!sender) throw new TicketOwnershipTransferError('Account not found', 404);
  if (!booking) throw new TicketOwnershipTransferError('Booking not found', 404);
  if (booking.userId !== senderUserId) {
    throw new TicketOwnershipTransferError('You can only transfer a ticket from your own account', 403);
  }
  if (!isTicketOwnershipTransferEligible(booking)) {
    throw new TicketOwnershipTransferError('Only paid, confirmed tickets for future travel can be transferred');
  }
  if (recipientUser?.id === senderUserId || recipientPhone === normalizeRecipientPhone(sender.phone)) {
    throw new TicketOwnershipTransferError('Choose a different recipient');
  }

  const pendingRequest = await prisma.ticketOwnershipTransfer.findFirst({
    where: { bookingId, status: 'PENDING' },
    select: { id: true },
  });
  if (pendingRequest) {
    throw new TicketOwnershipTransferError('This ticket already has a pending transfer request');
  }

  let transfer;
  try {
    transfer = await prisma.ticketOwnershipTransfer.create({
      data: {
        bookingId,
        senderUserId,
        recipientUserId: recipientUser?.id,
        recipientFirstName: firstName,
        recipientLastName: lastName,
        recipientPhone,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new TicketOwnershipTransferError('This ticket already has a pending transfer request');
    }
    throw error;
  }

  const senderName = [sender.firstName, sender.lastName].filter(Boolean).join(' ');
  let smsDelivered = false;
  try {
    const result = await MultiProviderSMSService.getInstance().sendSMS({
      phoneNumber: recipientPhone,
      message: `TransConnect: ${senderName} invited you to receive ticket ${bookingId}. Register or sign in with this phone number, verify it, then open Bookings > Ticket transfers to accept. Do not share your verification code.`,
    });
    smsDelivered = result.success;
    if (!result.success) {
      console.error('Ticket transfer invitation SMS could not be delivered', {
        transferId: transfer.id,
        provider: result.provider,
        error: result.error,
      });
    }
  } catch (error) {
    console.error('Ticket transfer invitation SMS failed', { transferId: transfer.id, error });
  }

  return {
    transfer,
    smsDelivered,
    route: booking.route,
    travelDate: booking.travelDate,
  };
}

export async function getIncomingTicketOwnershipTransfers(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { phone: true },
  });
  if (!user) throw new TicketOwnershipTransferError('Account not found', 404);

  const phone = normalizeRecipientPhone(user.phone);
  return prisma.ticketOwnershipTransfer.findMany({
    where: {
      status: 'PENDING',
      OR: [{ recipientUserId: userId }, { recipientPhone: phone }],
    },
    include: {
      sender: { select: { firstName: true, lastName: true } },
      booking: {
        select: {
          id: true,
          seatNumber: true,
          travelDate: true,
          totalAmount: true,
          route: { select: { origin: true, destination: true } },
        },
      },
    },
    orderBy: { requestedAt: 'desc' },
  });
}

export async function getOutgoingTicketOwnershipTransfers(userId: string) {
  return prisma.ticketOwnershipTransfer.findMany({
    where: { senderUserId: userId },
    include: {
      booking: {
        select: {
          id: true,
          status: true,
          seatNumber: true,
          travelDate: true,
          totalAmount: true,
          route: { select: { origin: true, destination: true } },
        },
      },
    },
    orderBy: { requestedAt: 'desc' },
  });
}

export async function acceptTicketOwnershipTransfer(userId: string, transferId: string) {
  const recipient = await prisma.user.findUnique({
    where: { id: userId },
    select: { phone: true, phoneVerifiedAt: true, role: true },
  });
  if (!recipient) throw new TicketOwnershipTransferError('Account not found', 404);
  if (recipient.role !== 'PASSENGER') {
    throw new TicketOwnershipTransferError('Only passenger accounts can accept ticket transfers', 403);
  }
  if (!recipient.phoneVerifiedAt) {
    throw new TicketOwnershipTransferError('Verify this account’s phone number before accepting the ticket', 403);
  }

  const normalizedPhone = normalizeRecipientPhone(recipient.phone);
  const now = new Date();
  const ticketToken = randomBytes(32).toString('hex');

  return prisma.$transaction(async (tx) => {
    const transfer = await tx.ticketOwnershipTransfer.findUnique({
      where: { id: transferId },
      include: {
        booking: {
          include: {
            payment: { select: { status: true } },
            bookingOrder: { select: { paymentStatus: true } },
          },
        },
      },
    });
    if (!transfer) throw new TicketOwnershipTransferError('Transfer request not found', 404);
    if (transfer.status !== 'PENDING') {
      throw new TicketOwnershipTransferError('This transfer request is no longer pending');
    }
    if (transfer.recipientPhone !== normalizedPhone) {
      throw new TicketOwnershipTransferError('This transfer request was sent to a different phone number', 403);
    }
    if (!isTicketOwnershipTransferEligible(transfer.booking, now)
      || transfer.booking.userId !== transfer.senderUserId) {
      throw new TicketOwnershipTransferError('This ticket is no longer eligible for transfer');
    }

    const qrCodeForBooking = await QRCode.toDataURL(
      JSON.stringify({ bookingId: transfer.bookingId, ticketToken }),
      { width: 256, margin: 2, color: { dark: '#000000', light: '#FFFFFF' } },
    );
    const accepted = await tx.ticketOwnershipTransfer.updateMany({
      where: { id: transferId, status: 'PENDING' },
      data: { status: 'ACCEPTED', recipientUserId: userId, acceptedAt: now },
    });
    if (accepted.count !== 1) {
      throw new TicketOwnershipTransferError('This transfer request is no longer pending');
    }

    const moved = await tx.booking.updateMany({
      where: {
        id: transfer.bookingId,
        userId: transfer.senderUserId,
        status: 'CONFIRMED',
        travelDate: { gt: now },
      },
      data: {
        userId,
        passengerFirstName: transfer.recipientFirstName,
        passengerLastName: transfer.recipientLastName,
        ticketToken,
        qrCode: qrCodeForBooking,
        updatedAt: now,
      },
    });
    if (moved.count !== 1) {
      throw new TicketOwnershipTransferError('The ticket changed while accepting the transfer; refresh and try again');
    }

    await tx.bookingLedgerEntry.create({
      data: {
        bookingId: transfer.bookingId,
        actorUserId: userId,
        action: 'TICKET_OWNERSHIP_TRANSFER_ACCEPTED',
        actorRole: 'PASSENGER',
        note: 'Ticket ownership transferred after recipient acceptance.',
        metadata: {
          transferId: transfer.id,
          previousOwnerUserId: transfer.senderUserId,
          newOwnerUserId: userId,
          previousTicketTokenInvalidated: true,
        } as Prisma.InputJsonValue,
      },
    });

    return { transferId: transfer.id, bookingId: transfer.bookingId };
  });
}

export async function declineTicketOwnershipTransfer(userId: string, transferId: string) {
  const recipient = await prisma.user.findUnique({
    where: { id: userId },
    select: { phone: true, phoneVerifiedAt: true },
  });
  if (!recipient) throw new TicketOwnershipTransferError('Account not found', 404);
  if (!recipient.phoneVerifiedAt) {
    throw new TicketOwnershipTransferError('Verify this account’s phone number before responding', 403);
  }

  const normalizedPhone = normalizeRecipientPhone(recipient.phone);
  const updated = await prisma.ticketOwnershipTransfer.updateMany({
    where: {
      id: transferId,
      status: 'PENDING',
      recipientPhone: normalizedPhone,
    },
    data: { status: 'DECLINED', recipientUserId: userId },
  });
  if (updated.count !== 1) {
    throw new TicketOwnershipTransferError('Transfer request not found or no longer pending', 404);
  }
}

export async function cancelTicketOwnershipTransfer(userId: string, transferId: string) {
  const updated = await prisma.ticketOwnershipTransfer.updateMany({
    where: { id: transferId, senderUserId: userId, status: 'PENDING' },
    data: { status: 'CANCELLED' },
  });
  if (updated.count !== 1) {
    throw new TicketOwnershipTransferError('Transfer request not found or no longer pending', 404);
  }
}
