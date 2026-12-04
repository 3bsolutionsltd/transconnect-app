import React, { useCallback, useEffect, useState } from 'react';

type BookingCharge = {
  id: string;
  name: string;
  amountType: 'FIXED' | 'PERCENTAGE';
  applicationScope: 'PER_TICKET' | 'PER_BOOKING_ORDER' | 'PER_CHECKOUT';
  value: number;
  enabled: boolean;
};

type ChargeDraft = Omit<BookingCharge, 'id'>;

const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';

export default function BookingOtherChargeSettings() {
  const [charges, setCharges] = useState<BookingCharge[]>([]);
  const [draft, setDraft] = useState<ChargeDraft>({
    name: '',
    amountType: 'FIXED',
    applicationScope: 'PER_BOOKING_ORDER',
    value: 0,
    enabled: true,
  });
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const request = useCallback(async (path: string, init?: RequestInit) => {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
    const payload = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(payload?.error || 'Unable to save booking charges');
    return payload;
  }, []);

  const loadCharges = useCallback(async () => {
    try {
      const payload = await request('/admin/booking-other-charges');
      setCharges(payload.charges);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load booking charges');
    } finally {
      setLoading(false);
    }
  }, [request]);

  useEffect(() => {
    void loadCharges();
  }, [loadCharges]);

  const saveCharge = async (charge: BookingCharge) => {
    setSavingId(charge.id);
    setError('');
    setMessage('');
    try {
      const payload = await request(`/admin/booking-other-charges/${encodeURIComponent(charge.id)}`, {
        method: 'PUT',
        body: JSON.stringify(charge),
      });
      setCharges((current) => current.map((item) => item.id === charge.id ? payload.charge : item));
      setMessage('Booking charge saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save booking charge');
    } finally {
      setSavingId(null);
    }
  };

  const createCharge = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setError('');
    setMessage('');
    try {
      const payload = await request('/admin/booking-other-charges', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setCharges((current) => [...current, payload.charge]);
      setDraft({ name: '', amountType: 'FIXED', applicationScope: 'PER_BOOKING_ORDER', value: 0, enabled: true });
      setMessage('Booking charge added.');
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Unable to add booking charge');
    } finally {
      setCreating(false);
    }
  };

  const deleteCharge = async (charge: BookingCharge) => {
    setSavingId(charge.id);
    setError('');
    setMessage('');
    try {
      await request(`/admin/booking-other-charges/${encodeURIComponent(charge.id)}`, { method: 'DELETE' });
      setCharges((current) => current.filter((item) => item.id !== charge.id));
      setMessage('Booking charge removed.');
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Unable to remove booking charge');
    } finally {
      setSavingId(null);
    }
  };

  if (loading) return <p className="text-gray-600">Loading other charges…</p>;

  return (
    <section className="max-w-4xl space-y-5 border-t border-gray-200 pt-8">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Other booking charges</h2>
        <p className="mt-2 text-sm text-gray-600">
          Set each charge to apply per ticket, per booking order, or once per checkout. Per booking order is the default, so a return trip is charged once.
          Payment-method fees remain separate and apply once per payment. Percentage charges use ticket fares; discounts reduce ticket fares only.
        </p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

      <div className="space-y-3">
        {charges.map((charge) => (
          <div key={charge.id} className="grid gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-[1.4fr_1fr_1.2fr_1fr_auto_auto] sm:items-end">
            <label className="text-sm font-medium text-gray-700">
              Charge name
              <input
                value={charge.name}
                maxLength={80}
                onChange={(event) => setCharges((current) => current.map((item) =>
                  item.id === charge.id ? { ...item, name: event.target.value } : item
                ))}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="text-sm font-medium text-gray-700">
              Calculation
              <select
                value={charge.amountType}
                onChange={(event) => setCharges((current) => current.map((item) =>
                  item.id === charge.id ? { ...item, amountType: event.target.value as BookingCharge['amountType'] } : item
                ))}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                <option value="FIXED">Fixed UGX</option>
                <option value="PERCENTAGE">Percentage</option>
              </select>
            </label>
            <label className="text-sm font-medium text-gray-700">
              Applies per
              <select
                value={charge.applicationScope}
                onChange={(event) => setCharges((current) => current.map((item) =>
                  item.id === charge.id ? { ...item, applicationScope: event.target.value as BookingCharge['applicationScope'] } : item
                ))}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                <option value="PER_TICKET">Ticket</option>
                <option value="PER_BOOKING_ORDER">Booking order</option>
                <option value="PER_CHECKOUT">Checkout</option>
              </select>
            </label>
            <label className="text-sm font-medium text-gray-700">
              {charge.amountType === 'FIXED' ? 'Amount (UGX)' : 'Rate (%)'}
              <input
                type="number"
                min="0"
                max={charge.amountType === 'PERCENTAGE' ? 100 : undefined}
                step={charge.amountType === 'FIXED' ? 1 : 0.01}
                value={charge.value}
                onChange={(event) => setCharges((current) => current.map((item) =>
                  item.id === charge.id ? { ...item, value: Number(event.target.value) } : item
                ))}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <input
                type="checkbox"
                checked={charge.enabled}
                onChange={(event) => setCharges((current) => current.map((item) =>
                  item.id === charge.id ? { ...item, enabled: event.target.checked } : item
                ))}
              />
              Enabled
            </label>
            <div className="flex gap-2">
              <button type="button" disabled={savingId === charge.id} onClick={() => void saveCharge(charge)} className="rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {savingId === charge.id ? 'Saving…' : 'Save'}
              </button>
              <button type="button" disabled={savingId === charge.id} onClick={() => void deleteCharge(charge)} className="rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-60">
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={createCharge} className="grid gap-3 rounded-xl border border-dashed border-gray-300 bg-gray-50 p-4 sm:grid-cols-[1.4fr_1fr_1.2fr_1fr_auto] sm:items-end">
        <label className="text-sm font-medium text-gray-700">
          New charge name
          <input
            value={draft.name}
            maxLength={80}
            required
            onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Calculation
          <select
            value={draft.amountType}
            onChange={(event) => setDraft((current) => ({ ...current, amountType: event.target.value as ChargeDraft['amountType'] }))}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          >
            <option value="FIXED">Fixed UGX</option>
            <option value="PERCENTAGE">Percentage</option>
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          Applies per
          <select
            value={draft.applicationScope}
            onChange={(event) => setDraft((current) => ({ ...current, applicationScope: event.target.value as ChargeDraft['applicationScope'] }))}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          >
            <option value="PER_TICKET">Ticket</option>
            <option value="PER_BOOKING_ORDER">Booking order</option>
            <option value="PER_CHECKOUT">Checkout</option>
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          {draft.amountType === 'FIXED' ? 'Amount (UGX)' : 'Rate (%)'}
          <input
            type="number"
            min="0"
            max={draft.amountType === 'PERCENTAGE' ? 100 : undefined}
            step={draft.amountType === 'FIXED' ? 1 : 0.01}
            value={draft.value}
            onChange={(event) => setDraft((current) => ({ ...current, value: Number(event.target.value) }))}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
        <button type="submit" disabled={creating || !draft.name.trim()} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
          {creating ? 'Adding…' : 'Add charge'}
        </button>
      </form>
    </section>
  );
}
