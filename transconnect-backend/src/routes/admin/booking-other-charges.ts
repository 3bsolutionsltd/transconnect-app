import { BookingAdjustmentType, BookingChargeApplicationScope } from '@prisma/client';
import { Router, Request, Response } from 'express';
import { body, param, validationResult } from 'express-validator';
import { prisma } from '../../lib/prisma';
import { authenticateToken, requirePermission } from '../../middleware/auth';

const router = Router();
const adjustmentTypes = Object.values(BookingAdjustmentType);
const applicationScopes = Object.values(BookingChargeApplicationScope);

router.use(authenticateToken, requirePermission('settings.manage'));

router.get('/', async (_req: Request, res: Response) => {
  try {
    const charges = await prisma.bookingOtherChargeConfig.findMany({
      orderBy: { createdAt: 'asc' },
    });
    res.json({ charges });
  } catch (error) {
    console.error('Error loading booking charges:', error);
    res.status(500).json({ error: 'Failed to load booking charges' });
  }
});

const validateCharge = [
  body('name').isString().trim().isLength({ min: 1, max: 80 }),
  body('amountType').isIn(adjustmentTypes),
  body('applicationScope').optional().isIn(applicationScopes),
  body('value').isFloat({ min: 0 }),
  body('enabled').isBoolean(),
];

router.post('/', validateCharge, async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  if (req.body.amountType === BookingAdjustmentType.PERCENTAGE && Number(req.body.value) > 100) {
    return res.status(400).json({ error: 'Percentage charges cannot exceed 100%' });
  }

  try {
    const charge = await prisma.bookingOtherChargeConfig.create({
      data: {
        name: req.body.name.trim(),
        amountType: req.body.amountType,
        ...(req.body.applicationScope ? { applicationScope: req.body.applicationScope } : {}),
        value: Number(req.body.value),
        enabled: req.body.enabled,
        updatedById: (req as any).user.id as string,
      },
    });
    res.status(201).json({ charge });
  } catch (error) {
    console.error('Error creating booking charge:', error);
    res.status(500).json({ error: 'Failed to create booking charge' });
  }
});

router.put('/:id', [
  param('id').isString().notEmpty(),
  ...validateCharge,
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  if (req.body.amountType === BookingAdjustmentType.PERCENTAGE && Number(req.body.value) > 100) {
    return res.status(400).json({ error: 'Percentage charges cannot exceed 100%' });
  }

  try {
    const charge = await prisma.bookingOtherChargeConfig.update({
      where: { id: req.params.id },
      data: {
        name: req.body.name.trim(),
        amountType: req.body.amountType,
        ...(req.body.applicationScope ? { applicationScope: req.body.applicationScope } : {}),
        value: Number(req.body.value),
        enabled: req.body.enabled,
        updatedById: (req as any).user.id as string,
      },
    });
    res.json({ charge });
  } catch (error) {
    console.error('Error updating booking charge:', error);
    res.status(500).json({ error: 'Failed to update booking charge' });
  }
});

router.delete('/:id', [
  param('id').isString().notEmpty(),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    await prisma.bookingOtherChargeConfig.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (error) {
    console.error('Error deleting booking charge:', error);
    res.status(500).json({ error: 'Failed to delete booking charge' });
  }
});

export default router;
