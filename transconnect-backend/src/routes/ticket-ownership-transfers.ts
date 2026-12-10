import { Router, Response } from 'express';
import { AuthRequest, authenticateToken } from '../middleware/auth';
import {
  acceptTicketOwnershipTransfer,
  cancelTicketOwnershipTransfer,
  declineTicketOwnershipTransfer,
  getIncomingTicketOwnershipTransfers,
  getOutgoingTicketOwnershipTransfers,
  requestTicketOwnershipTransfer,
  TicketOwnershipTransferError,
} from '../services/ticketOwnershipTransfer.service';

const router = Router();
router.use(authenticateToken);

function respondWithError(error: unknown, res: Response) {
  if (error instanceof TicketOwnershipTransferError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  console.error('Ticket ownership transfer request failed:', error);
  return res.status(500).json({ error: 'Ticket transfer could not be completed' });
}

router.post('/:bookingId/ownership-transfers', async (req: AuthRequest, res: Response) => {
  try {
    const { recipientFirstName, recipientLastName, recipientPhone } = req.body;
    const result = await requestTicketOwnershipTransfer(req.user!.id, req.params.bookingId, {
      firstName: typeof recipientFirstName === 'string' ? recipientFirstName : '',
      lastName: typeof recipientLastName === 'string' ? recipientLastName : '',
      phone: typeof recipientPhone === 'string' ? recipientPhone : '',
    });
    return res.status(201).json({
      transfer: result.transfer,
      smsDelivered: result.smsDelivered,
      message: result.smsDelivered
        ? 'Transfer invitation sent. Ownership changes only after the recipient accepts.'
        : 'Transfer request created, but the invitation SMS could not be delivered. Ask the recipient to open Ticket transfers in the app.',
    });
  } catch (error) {
    return respondWithError(error, res);
  }
});

router.get('/ownership-transfers/incoming', async (req: AuthRequest, res: Response) => {
  try {
    const transfers = await getIncomingTicketOwnershipTransfers(req.user!.id);
    return res.json({ transfers });
  } catch (error) {
    return respondWithError(error, res);
  }
});

router.get('/ownership-transfers/outgoing', async (req: AuthRequest, res: Response) => {
  try {
    const transfers = await getOutgoingTicketOwnershipTransfers(req.user!.id);
    return res.json({ transfers });
  } catch (error) {
    return respondWithError(error, res);
  }
});

router.post('/ownership-transfers/:transferId/accept', async (req: AuthRequest, res: Response) => {
  try {
    const result = await acceptTicketOwnershipTransfer(req.user!.id, req.params.transferId);
    return res.json({ message: 'Ticket transfer accepted', ...result });
  } catch (error) {
    return respondWithError(error, res);
  }
});

router.post('/ownership-transfers/:transferId/decline', async (req: AuthRequest, res: Response) => {
  try {
    await declineTicketOwnershipTransfer(req.user!.id, req.params.transferId);
    return res.json({ message: 'Ticket transfer declined' });
  } catch (error) {
    return respondWithError(error, res);
  }
});

router.delete('/ownership-transfers/:transferId', async (req: AuthRequest, res: Response) => {
  try {
    await cancelTicketOwnershipTransfer(req.user!.id, req.params.transferId);
    return res.json({ message: 'Ticket transfer cancelled' });
  } catch (error) {
    return respondWithError(error, res);
  }
});

export default router;
