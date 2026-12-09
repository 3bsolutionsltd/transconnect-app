import { Prisma } from '@prisma/client';
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { prisma } from '../../lib/prisma';
import { authenticateToken, requirePermission } from '../../middleware/auth';
import {
  DEFAULT_BOOKING_HOLD_TIERS,
  parseBookingHoldTiers,
} from '../../services/booking-hold-policy.service';

const router = Router();

router.use(authenticateToken, requirePermission('settings.manage'));

router.get('/', async (_req: Request, res: Response) => {
  try {
    const savedPolicy = await prisma.bookingHoldPolicy.findUnique({ where: { id: 'global' } });
    const onlineHoldTiers = savedPolicy
      ? parseBookingHoldTiers(savedPolicy.onlineHoldTiers)
      : DEFAULT_BOOKING_HOLD_TIERS;

    if (!onlineHoldTiers) {
      console.error('Stored booking hold policy has an invalid tier configuration');
      return res.status(500).json({ error: 'Stored booking hold settings are invalid' });
    }

    res.json({
      configured: Boolean(savedPolicy),
      onlineHoldTiers,
      cashDeadline: 'SCHEDULED_DEPARTURE',
      updatedAt: savedPolicy?.updatedAt ?? null,
    });
  } catch (error) {
    console.error('Error loading booking hold policy:', error);
    res.status(500).json({ error: 'Failed to load booking hold policy' });
  }
});

router.put('/', [
  body('onlineHoldTiers').isArray({ min: 1, max: 10 }),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const onlineHoldTiers = parseBookingHoldTiers(req.body.onlineHoldTiers);
  if (!onlineHoldTiers) {
    return res.status(400).json({
      error: 'Hold tiers must have increasing departure thresholds, positive durations, and one final unlimited tier.',
    });
  }

  try {
    const policyTiers = onlineHoldTiers.map((tier): Prisma.InputJsonObject => ({
      departureWithinMinutes: tier.departureWithinMinutes,
      holdMinutes: tier.holdMinutes,
    }));
    const policy = await prisma.bookingHoldPolicy.upsert({
      where: { id: 'global' },
      create: {
        id: 'global',
        onlineHoldTiers: policyTiers,
        updatedById: (req as any).user.id as string,
      },
      update: {
        onlineHoldTiers: policyTiers,
        updatedById: (req as any).user.id as string,
      },
    });

    res.json({
      configured: true,
      onlineHoldTiers: parseBookingHoldTiers(policy.onlineHoldTiers),
      cashDeadline: 'SCHEDULED_DEPARTURE',
      updatedAt: policy.updatedAt,
    });
  } catch (error) {
    console.error('Error saving booking hold policy:', error);
    res.status(500).json({ error: 'Failed to save booking hold policy' });
  }
});

export default router;
