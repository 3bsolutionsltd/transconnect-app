import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../lib/api';

type SettingsDraft = {
  bookingEmailRecipients: string[];
  paymentEmailRecipients: string[];
  telegramChatIds: string[];
  telegramBookingsEnabled: boolean;
  telegramPaymentsEnabled: boolean;
  telegramBotConfigured: boolean;
  whatsappNumber: string;
  supportEmail: string;
  supportPhone: string;
  supportHours: string;
  ticketInstructions: string;
  paymentPendingMessage: string;
  paymentProcessingMessage: string;
  paymentConfirmedMessage: string;
  paymentFailedMessage: string;
  paymentExpiredMessage: string;
  cashPaymentMessage: string;
};

type OperatorPickupNote = {
  id: string;
  companyName: string;
  pickupNotes: string | null;
};

const parseList = (value: string) => Array.from(new Set(
  value.split(/[\n,;]+/).map((item) => item.trim()).filter(Boolean),
));

export default function CustomerCommunicationSettings() {
  const [settings, setSettings] = useState<SettingsDraft | null>(null);
  const [operators, setOperators] = useState<OperatorPickupNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/customer-communications/admin`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('admin_token')}` },
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Unable to load customer communications');
        setSettings(payload.settings);
        setOperators(payload.operators);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : 'Unable to load customer communications');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const updateSettings = (updates: Partial<SettingsDraft>) => {
    setSettings((current) => current ? { ...current, ...updates } : current);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`${API_BASE_URL}/customer-communications/admin`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...settings,
          operators: operators.map(({ id, pickupNotes }) => ({ id, pickupNotes: pickupNotes || '' })),
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to save customer communications');
      setMessage('Customer communication settings saved.');
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save customer communications');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="mt-8 text-gray-600">Loading customer communication settings…</p>;
  if (!settings) return <p role="alert" className="mt-8 text-sm text-red-700">{error || 'Settings are unavailable.'}</p>;

  return (
    <form onSubmit={save} className="mt-10 max-w-4xl space-y-6 border-t border-gray-200 pt-8">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">Customer communications & support</h2>
        <p className="mt-2 text-sm text-gray-600">
          Keep passenger notifications unchanged while sending booking and payment copies to the configured team addresses.
          Telegram delivery uses the server-only TELEGRAM_BOT_TOKEN.
        </p>
      </div>
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="font-semibold text-gray-900">Email copies</h3>
        <label className="block text-sm font-medium text-gray-700">
          Booking notification recipients
          <textarea
            rows={2}
            value={settings.bookingEmailRecipients.join('\n')}
            onChange={(event) => updateSettings({ bookingEmailRecipients: parseList(event.target.value) })}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            aria-describedby="booking-email-copy-help"
          />
          <span id="booking-email-copy-help" className="mt-1 block text-xs text-gray-500">Enter one or more email addresses, separated by commas or new lines.</span>
        </label>
        <label className="block text-sm font-medium text-gray-700">
          Payment notification recipients
          <textarea
            rows={2}
            value={settings.paymentEmailRecipients.join('\n')}
            onChange={(event) => updateSettings({ paymentEmailRecipients: parseList(event.target.value) })}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="font-semibold text-gray-900">Telegram notifications</h3>
        <p className="text-xs text-gray-500">
          Bot token: {settings.telegramBotConfigured ? 'configured on the server' : 'not configured on the server'}.
          Never enter the token here.
        </p>
        <label className="block text-sm font-medium text-gray-700">
          Telegram chat IDs
          <textarea
            rows={3}
            value={settings.telegramChatIds.join('\n')}
            onChange={(event) => updateSettings({ telegramChatIds: parseList(event.target.value) })}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            placeholder="-1001234567890"
          />
        </label>
        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={settings.telegramBookingsEnabled}
              onChange={(event) => updateSettings({ telegramBookingsEnabled: event.target.checked })}
            />
            New bookings
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={settings.telegramPaymentsEnabled}
              onChange={(event) => updateSettings({ telegramPaymentsEnabled: event.target.checked })}
            />
            Successful and failed payments
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="font-semibold text-gray-900">Support details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-gray-700">
            WhatsApp support number (international format)
            <input
              value={settings.whatsappNumber}
              onChange={(event) => updateSettings({ whatsappNumber: event.target.value })}
              placeholder="+256 7XX XXX XXX"
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium text-gray-700">
            Support email
            <input
              type="email"
              value={settings.supportEmail}
              onChange={(event) => updateSettings({ supportEmail: event.target.value })}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium text-gray-700">
            Support phone
            <input
              value={settings.supportPhone}
              onChange={(event) => updateSettings({ supportPhone: event.target.value })}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium text-gray-700">
            Support hours
            <input
              value={settings.supportHours}
              onChange={(event) => updateSettings({ supportHours: event.target.value })}
              placeholder="Mon-Fri 8AM-6PM EAT"
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <h3 className="font-semibold text-gray-900">Ticket instructions</h3>
        <label className="block text-sm font-medium text-gray-700">
          General instructions (one per line)
          <textarea
            rows={5}
            maxLength={5000}
            value={settings.ticketInstructions}
            onChange={(event) => updateSettings({ ticketInstructions: event.target.value })}
            className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
          />
        </label>
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-gray-800">Optional operator pickup notes</h4>
          {operators.map((operator) => (
            <label key={operator.id} className="block text-sm font-medium text-gray-700">
              {operator.companyName}
              <textarea
                rows={2}
                maxLength={2000}
                value={operator.pickupNotes || ''}
                onChange={(event) => setOperators((current) => current.map((item) =>
                  item.id === operator.id ? { ...item, pickupNotes: event.target.value } : item
                ))}
                className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
                placeholder="Specific terminal, gate, or pickup point guidance"
              />
            </label>
          ))}
          {operators.length === 0 && <p className="text-sm text-gray-500">No operators are available to configure.</p>}
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <div>
          <h3 className="font-semibold text-gray-900">Payment status messages</h3>
          <p className="mt-1 text-xs text-gray-500">
            These messages explain payment and seat status to passengers. Keep pending payment distinct from a confirmed ticket.
          </p>
        </div>
        {([
          ['paymentPendingMessage', 'Payment pending and seat hold'],
          ['paymentProcessingMessage', 'Payment processing'],
          ['paymentConfirmedMessage', 'Payment confirmed'],
          ['paymentFailedMessage', 'Payment failed'],
          ['paymentExpiredMessage', 'Reservation expired'],
          ['cashPaymentMessage', 'Cash/payment-at-park instructions'],
        ] as const).map(([key, label]) => (
          <label key={key} className="block text-sm font-medium text-gray-700">
            {label}
            <textarea
              rows={3}
              maxLength={2000}
              value={settings[key]}
              onChange={(event) => updateSettings({ [key]: event.target.value })}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
        ))}
      </section>

      <button type="submit" disabled={saving} className="rounded-lg bg-blue-700 px-5 py-3 font-semibold text-white disabled:opacity-60">
        {saving ? 'Saving…' : 'Save customer communication settings'}
      </button>
    </form>
  );
}
