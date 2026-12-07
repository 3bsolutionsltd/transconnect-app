import { PaymentReconciliationStatus } from '@prisma/client';
import { Router, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { prisma } from '../../lib/prisma';
import { AuthRequest, authenticateToken, requirePermission } from '../../middleware/auth';
import {
  approvePaymentConfirmation,
  markPaymentUnresolved,
  refreshPesapalReconciliation,
  requestPaymentConfirmation,
} from '../../services/payment-reconciliation.service';

const router = Router();
const statuses = new Set(Object.values(PaymentReconciliationStatus));

router.use(authenticateToken, requirePermission('payments.reconcile'));

router.get('/', async (req: AuthRequest, res: Response) => {
  const requestedStatus = String(req.query.status || '').trim();
  if (requestedStatus && !statuses.has(requestedStatus as PaymentReconciliationStatus)) {
    return res.status(400).json({ error: 'Invalid reconciliation status' });
  }

  try {
    const records = await prisma.paymentReconciliation.findMany({
      where: requestedStatus ? { status: requestedStatus as PaymentReconciliationStatus } : undefined,
      include: {
        payment: {
          include: {
            user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
            booking: {
              include: {
                route: { select: { origin: true, destination: true, departureTime: true } },
              },
            },
            bookingOrders: {
              include: {
                bookingOrder: {
                  include: {
                    bookings: {
                      select: {
                        id: true,
                        status: true,
                        seatNumber: true,
                        travelDate: true,
                        route: { select: { origin: true, destination: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        confirmationRequestedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            roleDefinition: { select: { slug: true } },
          },
        },
        confirmationApprovedBy: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            roleDefinition: { select: { slug: true } },
          },
        },
      },
      orderBy: [{ status: 'asc' }, { nextCheckAt: 'asc' }, { updatedAt: 'desc' }],
      take: 100,
    });
    return res.json({ reconciliations: records });
  } catch (error) {
    console.error('Error loading PesaPal payment reconciliations:', error);
    return res.status(500).json({ error: 'Failed to load payment reconciliations' });
  }
});

router.post('/:id/refresh', async (req: AuthRequest, res: Response) => {
  try {
    const result = await refreshPesapalReconciliation(req.params.id);
    if ('notFound' in result) return res.status(404).json({ error: 'Reconciliation record not found' });
    if ('conflict' in result) {
      return res.status(409).json({ error: 'This reconciliation cannot be refreshed right now', status: result.status });
    }
    if (!result.success) return res.status(502).json({ error: result.error, status: result.status });
    return res.json(result);
  } catch (error) {
    console.error('Error refreshing PesaPal payment reconciliation:', error);
    return res.status(500).json({ error: 'Failed to refresh payment status' });
  }
});

router.post('/:id/request-confirmation', [
  body('reason').isString().trim().isLength({ min: 5, max: 1000 }),
  body('evidence').isString().trim().isLength({ min: 5, max: 2000 }),
], async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const result = await requestPaymentConfirmation(
      req.params.id,
      { id: req.user!.id, role: req.user!.role },
      { reason: req.body.reason.trim(), evidence: req.body.evidence.trim() },
    );
    if ('notFound' in result) return res.status(404).json({ error: 'Reconciliation record not found' });
    if ('conflict' in result) {
      return res.status(409).json({ error: 'Payment is not eligible for a manual confirmation request', status: result.status });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error requesting manual payment confirmation:', error);
    return res.status(500).json({ error: 'Failed to request payment confirmation' });
  }
});

router.post('/:id/approve-confirmation', [
  body('approvalNote').isString().trim().isLength({ min: 5, max: 1000 }),
], async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const result = await approvePaymentConfirmation(
      req.params.id,
      { id: req.user!.id, role: req.user!.role },
      req.body.approvalNote.trim(),
    );
    if ('notFound' in result) return res.status(404).json({ error: 'Reconciliation record not found' });
    if ('forbidden' in result) return res.status(403).json({ error: result.error });
    if ('conflict' in result) {
      return res.status(409).json({ error: 'Payment could not be confirmed', status: result.status });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error approving manual payment confirmation:', error);
    return res.status(500).json({ error: 'Failed to approve payment confirmation' });
  }
});

router.post('/:id/mark-unresolved', [
  body('reason').isString().trim().isLength({ min: 5, max: 1000 }),
], async (req: AuthRequest, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  try {
    const result = await markPaymentUnresolved(
      req.params.id,
      { id: req.user!.id, role: req.user!.role },
      req.body.reason.trim(),
    );
    if ('notFound' in result) return res.status(404).json({ error: 'Reconciliation record not found' });
    if ('conflict' in result) {
      return res.status(409).json({ error: 'Reconciliation cannot be marked unresolved', status: result.status });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error marking payment reconciliation unresolved:', error);
    return res.status(500).json({ error: 'Failed to update reconciliation' });
  }
});

export default router;
