import React, { useEffect, useState } from 'react';

type BookingHoldTier = {
  departureWithinMinutes: number | null;
  holdMinutes: number;
};

const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';
const SUGGESTED_TIERS: BookingHoldTier[] = [
  { departureWithinMinutes: 120, holdMinutes: 5 },
  { departureWithinMinutes: 1440, holdMinutes: 15 },
  { departureWithinMinutes: null, holdMinutes: 30 },
];

export default function BookingHoldPolicySettings() {
  const [tiers, setTiers] = useState<BookingHoldTier[]>(SUGGESTED_TIERS);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const loadPolicy = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/admin/booking-hold-policy`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('admin_token')}` },
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Unable to load booking hold policy');
        setTiers(payload.onlineHoldTiers);
        setConfigured(payload.configured);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load booking hold policy');
      } finally {
        setLoading(false);
      }
    };
    void loadPolicy();
  }, []);

  const updateTier = (index: number, updates: Partial<BookingHoldTier>) => {
    setTiers((current) => current.map((tier, tierIndex) =>
      tierIndex === index ? { ...tier, ...updates } : tier
    ));
  };

  const addTier = () => {
    const finiteThresholds = tiers
      .map((tier) => tier.departureWithinMinutes)
      .filter((threshold): threshold is number => threshold !== null);
    const maxThreshold = Math.max(...finiteThresholds, 0);
    const lastFiniteTier = tiers.find((tier) => tier.departureWithinMinutes === maxThreshold);
    const unlimitedIndex = tiers.findIndex((tier) => tier.departureWithinMinutes === null);
    const nextTier = {
      departureWithinMinutes: maxThreshold + 1440,
      holdMinutes: lastFiniteTier?.holdMinutes ?? 30,
    };

    setTiers((current) => [
      ...current.slice(0, unlimitedIndex),
      nextTier,
      ...current.slice(unlimitedIndex),
    ]);
  };

  const removeTier = (index: number) => {
    if (tiers[index].departureWithinMinutes === null) return;
    setTiers((current) => current.filter((_, tierIndex) => tierIndex !== index));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    const orderedTiers = [...tiers].sort((first, second) => {
      if (first.departureWithinMinutes === null) return 1;
      if (second.departureWithinMinutes === null) return -1;
      return first.departureWithinMinutes - second.departureWithinMinutes;
    });

    try {
      const response = await fetch(`${API_BASE_URL}/admin/booking-hold-policy`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ onlineHoldTiers: orderedTiers }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to save booking hold policy');
      setTiers(payload.onlineHoldTiers);
      setConfigured(true);
      setMessage('Online booking hold policy saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save booking hold policy');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="text-gray-600">Loading booking hold policy…</p>;

  return (
    <form onSubmit={save} className="mt-8 max-w-4xl space-y-5 border-t border-gray-200 pt-8">
      <div>
        <h2 className="text-xl font-bold text-gray-900">Booking seat holds</h2>
        <p className="mt-2 text-sm text-gray-600">
          Configure online seat-hold tiers by time until departure. Each hold must be capped at the scheduled departure time.
        </p>
        <p className="mt-1 text-sm text-gray-600">
          Cash bookings remain pending until payment is recorded. Their deadline is scheduled departure.
        </p>
      </div>

      {!configured && (
        <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
          Suggested starting tiers are shown below. They are not saved until you choose Save policy.
        </p>
      )}
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        Unpaid online holds expire automatically at the displayed deadline. Cash bookings remain pending until an authorized operator records payment, and their hold deadline is scheduled departure.
      </p>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

      <div className="space-y-3">
        {tiers.map((tier, index) => (
          <section key={index} className="grid gap-4 rounded-xl border border-gray-200 bg-white p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-sm font-medium text-gray-700">
              Departure within (minutes)
              {tier.departureWithinMinutes === null ? (
                <span className="mt-1 block rounded-lg bg-gray-50 px-3 py-2 font-normal text-gray-600">
                  Any remaining time
                </span>
              ) : (
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={tier.departureWithinMinutes}
                  onChange={(event) => updateTier(index, { departureWithinMinutes: Number(event.target.value) })}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
                />
              )}
            </label>
            <label className="text-sm font-medium text-gray-700">
              Hold duration (minutes)
              <input
                type="number"
                min="1"
                max="10080"
                step="1"
                required
                value={tier.holdMinutes}
                onChange={(event) => updateTier(index, { holdMinutes: Number(event.target.value) })}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <button
              type="button"
              onClick={() => removeTier(index)}
              disabled={tier.departureWithinMinutes === null || tiers.length <= 2}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`Remove tier ${index + 1}`}
            >
              Remove
            </button>
          </section>
        ))}
      </div>

      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={addTier} disabled={tiers.length >= 10} className="rounded-lg border border-gray-300 px-4 py-2 font-medium text-gray-700 disabled:opacity-50">
          Add time band
        </button>
        <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-5 py-2 font-semibold text-white disabled:opacity-60">
          {saving ? 'Saving…' : 'Save booking hold policy'}
        </button>
      </div>
    </form>
  );
}
