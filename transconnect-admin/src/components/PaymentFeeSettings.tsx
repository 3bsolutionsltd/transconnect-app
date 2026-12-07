import React, { useEffect, useState } from 'react';
import BookingHoldPolicySettings from './BookingHoldPolicySettings';
import BookingOtherChargeSettings from './BookingOtherChargeSettings';
import CustomerCommunicationSettings from './CustomerCommunicationSettings';

type PaymentFee = {
  method: string;
  percentageFee: number;
  fixedFee: number;
  enabled: boolean;
};

const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';

const formatMethod = (method: string) => method.replace(/_/g, ' ');

export default function PaymentFeeSettings() {
  const [fees, setFees] = useState<PaymentFee[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/admin/payment-fees`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('admin_token')}` },
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Unable to load payment fees');
        setFees(payload.methods);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load payment fees');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const updateFee = (method: string, updates: Partial<PaymentFee>) => {
    setFees((current) => current.map((fee) => fee.method === method ? { ...fee, ...updates } : fee));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`${API_BASE_URL}/admin/payment-fees`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ methods: fees }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to save payment fees');
      setFees(payload.methods);
      setMessage('Payment fee settings saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save payment fees');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="text-gray-600">Loading payment fee settings…</p>;

  return (
    <>
    <form onSubmit={save} className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Payment fees</h1>
        <p className="mt-2 text-sm text-gray-600">
          Fees are added after booking charges and approved discounts. Percentage fees use the adjusted amount before
          the payment fee; all values are rounded to whole UGX. Disabled methods have no service fee.
        </p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

      <div className="space-y-3">
        {fees.map((fee) => (
          <section key={fee.method} className="grid gap-4 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end">
            <div>
              <h2 className="font-semibold capitalize text-gray-900">{formatMethod(fee.method)}</h2>
              <p className="mt-1 text-xs text-gray-500">No fee is applied unless enabled.</p>
            </div>
            <label className="text-sm font-medium text-gray-700">
              Percentage (%)
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={fee.percentageFee}
                onChange={(event) => updateFee(fee.method, { percentageFee: Number(event.target.value) })}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="text-sm font-medium text-gray-700">
              Fixed amount (UGX)
              <input
                type="number"
                min="0"
                step="1"
                value={fee.fixedFee}
                onChange={(event) => updateFee(fee.method, { fixedFee: Number(event.target.value) })}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
              <input
                type="checkbox"
                checked={fee.enabled}
                onChange={(event) => updateFee(fee.method, { enabled: event.target.checked })}
              />
              Enabled
            </label>
          </section>
        ))}
      </div>

      <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-60">
        {saving ? 'Saving…' : 'Save payment fees'}
      </button>
    </form>
    <BookingHoldPolicySettings />
    <BookingOtherChargeSettings />
    <CustomerCommunicationSettings />
    </>
  );
}
