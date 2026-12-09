import QRCode from 'qrcode';
import { prisma } from '../lib/prisma';

export async function generateBookingQRCode(bookingId: string): Promise<string | null> {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true },
    });

    if (!booking) {
      console.error('Booking not found for QR generation:', bookingId);
      return null;
    }

    const frontendUrl = process.env.FRONTEND_URL || 'https://transconnect.app';
    const qrCodeDataURL = await QRCode.toDataURL(`${frontendUrl}/ticket/${bookingId}`, {
      width: 256,
      margin: 2,
      color: { dark: '#000000', light: '#FFFFFF' },
    });

    await prisma.booking.update({
      where: { id: bookingId },
      data: { qrCode: qrCodeDataURL },
    });

    console.log('QR code generated successfully for booking:', bookingId);
    return qrCodeDataURL;
  } catch (error) {
    console.error('Error generating QR code for booking:', bookingId, error);
    return null;
  }
}
