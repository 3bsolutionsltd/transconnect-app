import { bookingsApi } from './api';
import { offlineStorage } from './offlineStorage';

export const cancelBookingAndSync = async (bookingId: string, booking: any) => {
  const response = await bookingsApi.cancelBooking(bookingId);
  const updatedBooking = { ...booking, status: 'CANCELLED' };

  try {
    await offlineStorage.saveBooking(updatedBooking);
  } catch (error) {
    console.warn('Failed to update offline booking cache after cancellation:', error);
  }

  return response.data;
};
