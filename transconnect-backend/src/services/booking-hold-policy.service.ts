import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface BookingHoldTier {
  departureWithinMinutes: number | null;
  holdMinutes: number;
}

export const DEFAULT_BOOKING_HOLD_TIERS: BookingHoldTier[] = [
  { departureWithinMinutes: 120, holdMinutes: 5 },
  { departureWithinMinutes: 1440, holdMinutes: 15 },
  { departureWithinMinutes: null, holdMinutes: 30 },
];

export async function getBookingHoldTiers(
  client: Pick<Prisma.TransactionClient, 'bookingHoldPolicy'> = prisma
): Promise<BookingHoldTier[]> {
  const savedPolicy = await client.bookingHoldPolicy.findUnique({ where: { id: 'global' } });
  const tiers = savedPolicy ? parseBookingHoldTiers(savedPolicy.onlineHoldTiers) : null;
  if (savedPolicy && !tiers) {
    throw new Error('Stored booking hold policy has an invalid tier configuration');
  }
  return tiers ?? DEFAULT_BOOKING_HOLD_TIERS;
}

export function getScheduledDeparture(travelDate: Date, departureTime: string): Date {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(departureTime);
  if (!match || Number.isNaN(travelDate.getTime())) {
    throw new Error('Scheduled departure date or time is invalid');
  }

  const localDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Kampala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(travelDate);
  const dateParts = Object.fromEntries(localDate.map((part) => [part.type, part.value]));
  return new Date(`${dateParts.year}-${dateParts.month}-${dateParts.day}T${match[1]}:${match[2]}:00+03:00`);
}

export function calculateOnlineHoldDeadline(
  now: Date,
  scheduledDeparture: Date,
  tiers: BookingHoldTier[]
): Date {
  const remainingMilliseconds = scheduledDeparture.getTime() - now.getTime();
  if (!Number.isFinite(remainingMilliseconds) || remainingMilliseconds <= 0) {
    throw new Error('Scheduled departure has passed');
  }

  const tier = tiers.find((candidate) =>
    candidate.departureWithinMinutes === null ||
    remainingMilliseconds <= candidate.departureWithinMinutes * 60_000
  );
  if (!tier) throw new Error('Booking hold policy does not cover this departure time');

  return new Date(Math.min(
    scheduledDeparture.getTime(),
    now.getTime() + tier.holdMinutes * 60_000
  ));
}

export function calculateCashHoldDeadline(scheduledDeparture: Date, now: Date): Date {
  if (scheduledDeparture.getTime() <= now.getTime()) {
    throw new Error('Scheduled departure has passed');
  }
  return scheduledDeparture;
}

export function parseBookingHoldTiers(value: unknown): BookingHoldTier[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) return null;

  const tiers: BookingHoldTier[] = [];
  let previousThreshold = 0;

  for (let index = 0; index < value.length; index += 1) {
    const candidate = value[index];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
    const tier = candidate as Record<string, unknown>;

    const { departureWithinMinutes, holdMinutes } = tier;
    if (
      !Number.isInteger(holdMinutes) ||
      Number(holdMinutes) < 1 ||
      Number(holdMinutes) > 10080
    ) {
      return null;
    }

    if (departureWithinMinutes === null) {
      if (index !== value.length - 1) return null;
    } else {
      if (
        !Number.isInteger(departureWithinMinutes) ||
        Number(departureWithinMinutes) <= previousThreshold
      ) {
        return null;
      }
      previousThreshold = Number(departureWithinMinutes);
    }

    tiers.push({
      departureWithinMinutes: departureWithinMinutes as number | null,
      holdMinutes: Number(holdMinutes),
    });
  }

  return tiers[tiers.length - 1].departureWithinMinutes === null ? tiers : null;
}
