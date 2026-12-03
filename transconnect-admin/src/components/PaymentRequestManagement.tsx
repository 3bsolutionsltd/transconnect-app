import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';

type EligibleBooking = {
  id: string;
  travelDate: string;
  seatNumber: string;
  totalAmount: number;
  passenger: { id: string; email: string; firstName: string; lastName: string; phone: string };
  route: { origin: string; destination: string; departureTime: string };
  previousPaymentStatus: string | null;
  paymentGroupBookingIds: string[];
  paymentGroupOrderId: string | null;
};

const API_BASE_URL = (process.env.REACT_APP_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '') + '/api';

export default function PaymentRequestManagement() {
  const [search, setSearch] = useState('');
  const [bookings, setBookings] = useState<EligibleBooking[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fallbackLink, setFallbackLink] = useState('');

  const selectedPassengerId = useMemo(() =>
    bookings.find((booking) => selectedIds.includes(booking.id))?.passenger.id,
  [bookings, selectedIds]);

  const searchBookings = async (event: React.FormEvent) => {
    event.preventDefault();
    if (search.trim().length < 2) {
      setError('Enter at least 2 characters to search.');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    setFallbackLink('');
    setSelectedIds([]);
    try {
      const response = await fetch(`${API_BASE_URL}/payments/support/eligible-bookings?search=${encodeURIComponent(search.trim())}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('admin_token')}` },
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Unable to search bookings');
      setBookings(payload.bookings);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Unable to search bookings');
    } finally {
      setLoading(false);
    }
  };

  const toggleBooking = (booking: EligibleBooking) => {
    const groupIds = booking.paymentGroupBookingIds || [booking.id];
    setSelectedIds((current) => {
      if (groupIds.every((id) => current.includes(id))) {
        return current.filter((id) => !groupIds.includes(id));
      }

      const additions = groupIds.filter((id) => !current.includes(id));
      const selectedGroupedOrderIds = new Set(
        bookings
          .filter((item) => current.includes(item.id) && item.paymentGroupOrderId)
          .map((item) => item.paymentGroupOrderId)
      );
      const hasUngroupedSelection = bookings.some(
        (item) => current.includes(item.id) && !item.paymentGroupOrderId
      );
      if (
        current.length + additions.length > 20 ||
        (selectedPassengerId && selectedPassengerId !== booking.passenger.id) ||
        (booking.paymentGroupOrderId
          ? hasUngroupedSelection || (selectedGroupedOrderIds.size > 0 && !selectedGroupedOrderIds.has(booking.paymentGroupOrderId))
          : selectedGroupedOrderIds.size > 0)
      ) {
        return current;
      }

      return [...current, ...additions];
    });
  };

  const sendPaymentRequest = async () => {
    if (!selectedIds.length) return;
    setSending(true);
    setError('');
    setNotice('');
    setFallbackLink('');
    try {
      const response = await fetch(`${API_BASE_URL}/payments/support/request`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('admin_token')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bookingIds: selectedIds }),
      });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.checkoutUrl) setFallbackLink(payload.checkoutUrl);
        throw new Error(payload.error || 'Unable to send payment request');
      }
      setNotice(`PesaPal payment link emailed to ${bookings.find((booking) => selectedIds.includes(booking.id))?.passenger.email}.`);
      setBookings((current) => current.filter((booking) => !selectedIds.includes(booking.id)));
      setSelectedIds([]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to send payment request');
    } finally {
      setSending(false);
    }
  };

  const selectedSubtotal = bookings
    .filter((booking) => selectedIds.includes(booking.id))
    .reduce((sum, booking) => sum + booking.totalAmount, 0);

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Passenger payment requests</h1>
        <p className="mt-2 text-sm text-gray-600">
          Search for a passenger, select up to 20 pending tickets, and email one secure PesaPal checkout link. Choose either ungrouped bookings or all tickets from one booking order.
        </p>
      </div>

      <form onSubmit={searchBookings} className="flex gap-2">
        <label className="sr-only" htmlFor="payment-booking-search">Passenger search</label>
        <input
          id="payment-booking-search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by passenger name, email or phone"
          className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2"
        />
        <button type="submit" disabled={loading} className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white disabled:opacity-60">
          <Search className="h-4 w-4" />
          {loading ? 'Searching…' : 'Search'}
        </button>
      </form>

      {error && <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        <p>{error}</p>
        {fallbackLink && <a className="break-all font-semibold underline" href={fallbackLink} target="_blank" rel="noreferrer">Open PesaPal link manually</a>}
      </div>}
      {notice && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{notice}</div>}

      {bookings.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="divide-y divide-gray-100">
            {bookings.map((booking) => {
              const isSelected = selectedIds.includes(booking.id);
              const belongsToOtherPassenger = !!selectedPassengerId && selectedPassengerId !== booking.passenger.id;
              const wouldExceedLimit = !isSelected && selectedIds.length +
                (booking.paymentGroupBookingIds || [booking.id]).filter((id) => !selectedIds.includes(id)).length > 20;
              const selectedGroupedOrderIds = new Set(
                bookings
                  .filter((item) => selectedIds.includes(item.id) && item.paymentGroupOrderId)
                  .map((item) => item.paymentGroupOrderId)
              );
              const hasUngroupedSelection = bookings.some(
                (item) => selectedIds.includes(item.id) && !item.paymentGroupOrderId
              );
              const groupingConflict = booking.paymentGroupOrderId
                ? hasUngroupedSelection || (selectedGroupedOrderIds.size > 0 && !selectedGroupedOrderIds.has(booking.paymentGroupOrderId))
                : selectedGroupedOrderIds.size > 0;
              return (
                <label key={booking.id} className={`grid cursor-pointer grid-cols-[auto_1fr_auto] items-start gap-3 p-4 ${belongsToOtherPassenger ? 'opacity-50' : ''}`}>
                  <input
                    type="checkbox"
                    checked={isSelected}
                    disabled={belongsToOtherPassenger || wouldExceedLimit || groupingConflict}
                    onChange={() => toggleBooking(booking)}
                    className="mt-1"
                  />
                  <span>
                    <span className="block font-semibold text-gray-900">
                      {booking.passenger.firstName} {booking.passenger.lastName}
                    </span>
                    <span className="block text-sm text-gray-600">{booking.passenger.email} · {booking.passenger.phone}</span>
                    <span className="mt-1 block text-sm text-gray-700">
                      {booking.route.origin} → {booking.route.destination} · {new Date(booking.travelDate).toLocaleDateString()} · Seat {booking.seatNumber}
                    </span>
                    {booking.previousPaymentStatus && <span className="mt-1 block text-xs text-amber-700">Previous payment: {booking.previousPaymentStatus}</span>}
                  </span>
                  <span className="font-semibold text-gray-900">UGX {Math.round(booking.totalAmount).toLocaleString()}</span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-col gap-3 border-t border-gray-200 bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-gray-700">
              Selected ticket subtotal: <strong>UGX {Math.round(selectedSubtotal).toLocaleString()}</strong>
              <span className="block text-xs text-gray-500">Configured PesaPal fees are added to the emailed payment total.</span>
            </p>
            <button type="button" onClick={sendPaymentRequest} disabled={!selectedIds.length || sending} className="rounded-lg bg-[#00a878] px-4 py-2 font-semibold text-white disabled:opacity-50">
              {sending ? 'Creating payment link…' : 'Email PesaPal payment link'}
            </button>
          </div>
        </div>
      )}
      {!loading && search && bookings.length === 0 && <p className="text-sm text-gray-600">No eligible pending bookings found.</p>}
    </div>
  );
}
