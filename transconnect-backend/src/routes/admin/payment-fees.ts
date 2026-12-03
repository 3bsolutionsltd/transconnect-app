import { PaymentMethod } from '@prisma/client';
import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { prisma } from '../../lib/prisma';
import { authenticateToken, requirePermission } from '../../middleware/auth';

const router = Router();
const methods = Object.values(PaymentMethod);

router.use(authenticateToken, requirePermission('settings.manage'));

router.get('/', async (_req: Request, res: Response) => {
  try {
    const configs = await prisma.paymentFeeConfig.findMany({ orderBy: { method: 'asc' } });
    const byMethod = new Map(configs.map((config) => [config.method, config]));
    res.json({
      methods: methods.map((method) => byMethod.get(method) ?? {
        method,
        percentageFee: 0,
        fixedFee: 0,
        enabled: false,
      }),
    });
  } catch (error) {
    console.error('Error loading payment fee configuration:', error);
    res.status(500).json({ error: 'Failed to load payment fee configuration' });
  }
});

router.put('/', [
  body('methods').isArray({ min: 1 }),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const configs = req.body.methods as Array<{
    method: PaymentMethod;
    percentageFee: number;
    fixedFee: number;
    enabled: boolean;
  }>;
  const seen = new Set<string>();
  for (const config of configs) {
    if (
      !methods.includes(config.method) ||
      seen.has(config.method) ||
      typeof config.percentageFee !== 'number' ||
      !Number.isFinite(config.percentageFee) ||
      config.percentageFee < 0 ||
      config.percentageFee > 100 ||
      typeof config.fixedFee !== 'number' ||
      !Number.isFinite(config.fixedFee) ||
      config.fixedFee < 0 ||
      typeof config.enabled !== 'boolean'
    ) {
      return res.status(400).json({ error: 'Each method needs a unique valid fee configuration' });
    }
    seen.add(config.method);
  }

  try {
    const userId = (req as any).user.id as string;
    const updated = await prisma.$transaction(
      configs.map((config) => prisma.paymentFeeConfig.upsert({
        where: { method: config.method },
        create: {
          ...config,
          updatedById: userId,
        },
        update: {
          percentageFee: config.percentageFee,
          fixedFee: config.fixedFee,
          enabled: config.enabled,
          updatedById: userId,
        },
      })),
    );
    res.json({ methods: updated });
  } catch (error) {
    console.error('Error saving payment fee configuration:', error);
    res.status(500).json({ error: 'Failed to save payment fee configuration' });
  }
});

export default router;
