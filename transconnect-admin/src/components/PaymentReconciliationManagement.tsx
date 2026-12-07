import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

type PaymentReconciliation = {
  id: string;
  status: 'PENDING' | 'PROCESSING' | 'RESOLVED' | 'MANUAL_REVIEW' | 'AWAITING_APPROVAL' | 'UNRESOLVED';
  attemptCount: number;
  firstCheckedAt: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
  lastProviderStatus: string | null;
  lastError: string | null;
  reviewReason: string | null;
  providerTrackingId: string | null;
  merchantReference: string | null;
  confirmationReason: string | null;
  confirmationEvidence: string | null;
  confirmationApprovedAt: string | null;
  confirmationRequestedBy: {
    firstName: string;
    lastName: string;
    role: string;
    roleDefinition: { slug: string } | null;
  } | null;
  confirmationApprovedBy: {
    firstName: string;
    lastName: string;
    role: string;
    roleDefinition: { slug: string } | null;
  } | null;
  payment: {
    id: string;
    status: string;
    amount: number;
    reference: string | null;
    createdAt: string;
    user: { firstName: string; lastName: string; email: string; phone: string };
    booking: {
      id: string;
      seatNumber: string;
      travelDate: string;
      route: { origin: string; destination: string; departureTime: string };
    };
    bookingOrders: Array<{
      bookingOrder: {
        bookings: Array<{
          id: string;
          status: string;
          seatNumber: string;
          travelDate: string;
          route: { origin: string; destination: string };
        }>;
      };
    }>;
  };
};

const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';
const statusOptions = [
  'ALL',
  'PENDING',
  'MANUAL_REVIEW',
  'AWAITING_APPROVAL',
  'UNRESOLVED',
  'RESOLVED',
] as const;

const formatDate = (value: string | null) => value
  ? new Date(value).toLocaleString()
  : '-';

const formatStatus = (value: string) => value.replace(/_/g, ' ').toLowerCase()
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function PaymentReconciliationManagement() {
  const [records, setRecords] = useState<PaymentReconciliation[]>([]);
  const [filter, setFilter] = useState<(typeof statusOptions)[number]>('ALL');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const query = filter === 'ALL' ? '' : `?status=${filter}`;
      const response = await fetch(`${API_BASE_URL}/admin/payment-reconciliations${query}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('admin_token')}` },
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to load payment reviews');
      setRecords(payload.reconciliations || []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load payment reviews');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const postAction = async (
    record: PaymentReconciliation,
    action: string,
    body?: Record<string, string>,
    successMessage = 'Payment review updated.',
  ) => {
    setBusyId(record.id);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_URL}/admin/payment-reconciliations/${record.id}/${action}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
          'Content-Type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to update payment review');
      setNotice(successMessage);
      await loadRecords();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Unable to update payment review');
    } finally {
      setBusyId('');
    }
  };

  const requestConfirmation = (record: PaymentReconciliation) => {
    const reason = window.prompt('Why should this payment be confirmed manually?');
    if (!reason?.trim()) return;
    const evidence = window.prompt('Enter the verification evidence (for example provider reference and verification source).');
    if (!evidence?.trim()) return;
    void postAction(record, 'request-confirmation', { reason: reason.trim(), evidence: evidence.trim() }, 'Confirmation request recorded for a second approver.');
  };

  const approveConfirmation = (record: PaymentReconciliation) => {
    const note = window.prompt('Add your independent approval note.');
    if (!note?.trim()) return;
    void postAction(record, 'approve-confirmation', { approvalNote: note.trim() }, 'Payment was confirmed and the order updated.');
  };

  const markUnresolved = (record: PaymentReconciliation) => {
    const reason = window.prompt('Why can this payment not currently be resolved?');
    if (!reason?.trim()) return;
    void postAction(record, 'mark-unresolved', { reason: reason.trim() }, 'Payment marked unresolved.');
  };

  return (
    <section className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">PesaPal payment reconciliation</h1>
          <p className="mt-1 text-sm text-gray-600">
            Review provider status, mismatches, and payment confirmations requiring two-person approval.
          </p>
        </div>
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="reconciliation-status">Filter by status</label>
          <select
            id="reconciliation-status"
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            value={filter}
            onChange={(event) => setFilter(event.target.value as (typeof statusOptions)[number])}
          >
            {statusOptions.map((status) => (
              <option key={status} value={status}>{status === 'ALL' ? 'All statuses' : formatStatus(status)}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadRecords()}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh list
          </button>
        </div>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</div>}

      {loading ? (
        <div role="status" className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-600">Loading payment reconciliations...</div>
      ) : records.length === 0 ? (
        <div className="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-600">No payment reconciliations match this status.</div>
      ) : (
        <div className="space-y-4">
          {records.map((record) => {
            const bookings = record.payment.bookingOrders.flatMap((link) => link.bookingOrder.bookings);
            const active = busyId === record.id;
            const eligibleForReview = ['MANUAL_REVIEW', 'UNRESOLVED'].includes(record.status) &&
              record.payment.status === 'PENDING';
            return (
              <article key={record.id} className="space-y-4 rounded-lg border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-semibold text-gray-900">
                        {record.payment.user.firstName} {record.payment.user.lastName}
                      </h2>
                      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                        {formatStatus(record.status)}
                      </span>
                      <span className="text-sm text-gray-600">{formatStatus(record.payment.status)}</span>
                    </div>
                    <p className="mt-1 text-sm text-gray-600">
                      {record.payment.user.phone} | {record.payment.user.email}
                    </p>
                  </div>
                  <p className="text-lg font-bold text-gray-900">UGX {record.payment.amount.toLocaleString()}</p>
                </div>

                <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <div><dt className="text-gray-500">Payment reference</dt><dd className="break-all font-medium">{record.payment.reference || 'Missing'}</dd></div>
                  <div><dt className="text-gray-500">PesaPal tracking ID</dt><dd className="break-all font-medium">{record.providerTrackingId || 'Missing'}</dd></div>
                  <div><dt className="text-gray-500">Travel</dt><dd className="font-medium">{record.payment.booking.route.origin} to {record.payment.booking.route.destination} | {new Date(record.payment.booking.travelDate).toLocaleDateString()}</dd></div>
                  <div><dt className="text-gray-500">Seats / bookings</dt><dd className="font-medium">{bookings.length ? bookings.map((booking) => booking.seatNumber).join(', ') : record.payment.booking.seatNumber}</dd></div>
                  <div><dt className="text-gray-500">Last provider status</dt><dd className="font-medium">{record.lastProviderStatus || 'Not checked'}</dd></div>
                  <div><dt className="text-gray-500">Checks / last checked</dt><dd className="font-medium">{record.attemptCount} | {formatDate(record.lastCheckedAt)}</dd></div>
                </dl>

                {(record.reviewReason || record.lastError) && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                    {record.reviewReason && <p><strong>Review reason:</strong> {formatStatus(record.reviewReason)}</p>}
                    {record.lastError && <p className="mt-1"><strong>Latest error:</strong> {record.lastError}</p>}
                  </div>
                )}

                {record.status === 'AWAITING_APPROVAL' && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
                    <p>
                      Requested by {record.confirmationRequestedBy
                        ? `${record.confirmationRequestedBy.firstName} ${record.confirmationRequestedBy.lastName} (${record.confirmationRequestedBy.roleDefinition?.slug || record.confirmationRequestedBy.role})`
                        : 'a staff member'}.
                    </p>
                    <p className="mt-1"><strong>Reason:</strong> {record.confirmationReason}</p>
                    <p className="mt-1"><strong>Evidence:</strong> {record.confirmationEvidence}</p>
                  </div>
                )}
                {record.confirmationApprovedBy && (
                  <p className="text-sm text-green-800">
                    Approved by {record.confirmationApprovedBy.firstName} {record.confirmationApprovedBy.lastName}
                    {' '}({record.confirmationApprovedBy.roleDefinition?.slug || record.confirmationApprovedBy.role})
                    {record.confirmationApprovedAt ? ` on ${formatDate(record.confirmationApprovedAt)}` : ''}.
                  </p>
                )}

                <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
                  {['PENDING', 'MANUAL_REVIEW', 'UNRESOLVED'].includes(record.status) && (
                    <button
                      type="button"
                      disabled={active}
                      onClick={() => void postAction(record, 'refresh', undefined, 'Provider status refreshed.')}
                      className="rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50"
                    >
                      {active ? 'Working…' : 'Refresh provider status'}
                    </button>
                  )}
                  {eligibleForReview && (
                    <button
                      type="button"
                      disabled={active}
                      onClick={() => requestConfirmation(record)}
                      className="rounded-lg border border-amber-300 px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50"
                    >
                      Request manual confirmation
                    </button>
                  )}
                  {record.status === 'AWAITING_APPROVAL' && (
                    <button
                      type="button"
                      disabled={active}
                      onClick={() => approveConfirmation(record)}
                      className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      Approve as second reviewer
                    </button>
                  )}
                  {!['AWAITING_APPROVAL', 'RESOLVED', 'UNRESOLVED'].includes(record.status) && (
                    <button
                      type="button"
                      disabled={active}
                      onClick={() => markUnresolved(record)}
                      className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      Mark unresolved
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
