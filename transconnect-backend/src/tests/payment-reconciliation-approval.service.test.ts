const mockPrisma = {
  paymentReconciliation: {
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
  bookingLedgerEntry: {
    createMany: jest.fn(),
  },
};

const mockSendPaymentConfirmation = jest.fn();

jest.mock('../lib/prisma', () => ({ prisma: mockPrisma }));
jest.mock('../services/notification.service', () => ({
  NotificationService: {
    getInstance: () => ({ sendPaymentConfirmation: mockSendPaymentConfirmation }),
  },
}));
jest.mock('../services/payment-state.service', () => ({
  transitionPaymentState: jest.fn(),
}));
jest.mock('../services/pesapal.service', () => ({
  getPesapalService: jest.fn(),
}));

import { PaymentStatus } from '@prisma/client';
import { approvePaymentConfirmation } from '../services/payment-reconciliation.service';
import { transitionPaymentState } from '../services/payment-state.service';

describe('approvePaymentConfirmation', () => {
  const reconciliation = {
    id: 'reconciliation-1',
    status: 'AWAITING_APPROVAL',
    confirmationRequestedByUserId: 'requester-admin',
    confirmationRequestedBy: {
      role: 'ADMIN',
      roleDefinition: { slug: 'ADMIN' },
    },
    confirmationReason: 'Provider confirmation delayed',
    confirmationEvidence: 'Provider transaction reference',
    payment: {
      id: 'payment-1',
      status: 'PENDING',
      bookingId: 'booking-1',
      bookingOrders: [],
      metadata: {},
      userId: 'passenger-1',
      amount: 25000,
      reference: 'merchant-reference-1',
      booking: { user: { firstName: 'Test', lastName: 'Passenger' } },
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.paymentReconciliation.findUnique.mockResolvedValue(reconciliation);
    mockPrisma.paymentReconciliation.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.bookingLedgerEntry.createMany.mockResolvedValue({ count: 1 });
    jest.mocked(transitionPaymentState).mockResolvedValue({
      confirmed: true,
      transitioned: true,
      manualReviewRequired: false,
    });
  });

  it('rejects approval by the user who requested manual confirmation', async () => {
    const result = await approvePaymentConfirmation(
      'reconciliation-1',
      { id: 'requester-admin', role: 'ADMIN' },
      'Reviewed provider evidence',
    );

    expect(result).toEqual({
      forbidden: true,
      error: 'A different Finance/Admin user must approve this request',
    });
    expect(mockPrisma.paymentReconciliation.updateMany).not.toHaveBeenCalled();
    expect(transitionPaymentState).not.toHaveBeenCalled();
  });

  it('allows a different Admin to approve and confirms the pending payment', async () => {
    const result = await approvePaymentConfirmation(
      'reconciliation-1',
      { id: 'approver-admin', role: 'ADMIN' },
      'Provider evidence reviewed independently',
    );

    expect(result).toEqual({ success: true });
    expect(mockPrisma.paymentReconciliation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'reconciliation-1',
        status: 'AWAITING_APPROVAL',
        confirmationRequestedByUserId: { not: 'approver-admin' },
      }),
    }));
    expect(transitionPaymentState).toHaveBeenCalledWith(
      reconciliation.payment,
      PaymentStatus.COMPLETED,
      expect.objectContaining({
        metadata: expect.objectContaining({
          manualConfirmationRequestedByUserId: 'requester-admin',
          manualConfirmationApprovedByUserId: 'approver-admin',
          manualConfirmationApprovalNote: 'Provider evidence reviewed independently',
        }),
      }),
      expect.objectContaining({ onTransition: expect.any(Function) }),
    );
    expect(mockSendPaymentConfirmation).toHaveBeenCalledTimes(1);
  });
});
