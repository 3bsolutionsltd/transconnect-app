import axios from 'axios';
import { prisma } from '../lib/prisma';
import { parseStoredStringList } from './customer-communications';

type InternalNotificationType = 'booking' | 'payment';
type TelegramReplyMarkup = {
  inline_keyboard: Array<Array<{ text: string; url: string }>>;
};

export function createAdminBookingUrl(adminUrl: string, bookingId: string): string {
  const baseUrl = new URL(adminUrl);
  if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
    throw new Error('ADMIN_URL must use HTTP or HTTPS');
  }

  const bookingUrl = new URL('/bookings', baseUrl);
  bookingUrl.searchParams.set('bookingId', bookingId);
  return bookingUrl.toString();
}

export class TelegramService {
  private static instance: TelegramService;

  static getInstance(): TelegramService {
    if (!TelegramService.instance) TelegramService.instance = new TelegramService();
    return TelegramService.instance;
  }

  async sendBookingNotification(message: string, bookingId: string): Promise<void> {
    let replyMarkup: TelegramReplyMarkup | undefined;
    const adminUrl = process.env.ADMIN_URL;
    if (!adminUrl) {
      console.error('Telegram booking link unavailable: ADMIN_URL is not configured');
    } else {
      try {
        replyMarkup = {
          inline_keyboard: [[
            { text: 'View booking', url: createAdminBookingUrl(adminUrl, bookingId) },
          ]],
        };
      } catch (error) {
        console.error(
          'Unable to create Telegram booking link:',
          error instanceof Error ? error.message : 'Unknown URL configuration error',
        );
      }
    }

    await this.send('booking', message, replyMarkup);
  }

  async sendPaymentNotification(message: string): Promise<void> {
    await this.send('payment', message);
  }

  private async send(
    type: InternalNotificationType,
    message: string,
    replyMarkup?: TelegramReplyMarkup,
  ): Promise<void> {
    try {
      const settings = await prisma.customerCommunicationSettings.findUnique({
        where: { id: 'global' },
      });
      if (!settings) return;

      const enabled = type === 'booking'
        ? settings.telegramBookingsEnabled
        : settings.telegramPaymentsEnabled;
      if (!enabled) return;

      const chatIds = parseStoredStringList(settings.telegramChatIds);
      if (chatIds.length === 0) {
        console.error(`Telegram ${type} notification is enabled, but no chat IDs are configured`);
        return;
      }

      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) {
        console.error(`Telegram ${type} notification is enabled, but TELEGRAM_BOT_TOKEN is not configured`);
        return;
      }

      await Promise.all(chatIds.map(async (chatId) => {
        try {
          const response = await axios.post(
            `https://api.telegram.org/bot${token}/sendMessage`,
            {
              chat_id: chatId,
              text: message,
              ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
            },
            { timeout: 10000 },
          );
          if (response.data?.ok !== true) {
            throw new Error(response.data?.description || 'Telegram API rejected the message');
          }
        } catch (error) {
          let telegramErrorDetails = '';
          if (axios.isAxiosError(error)) {
            const responseData: unknown = error.response?.data;
            if (responseData && typeof responseData === 'object') {
              const details = responseData as Record<string, unknown>;
              const errorCode = typeof details.error_code === 'number'
                ? details.error_code
                : undefined;
              const description = typeof details.description === 'string'
                ? details.description
                : undefined;
              telegramErrorDetails = [errorCode, description].filter(Boolean).join(': ');
            }
          }
          console.error(
            `Telegram ${type} notification failed for configured chat ${chatId}:`,
            error instanceof Error ? error.message : 'Unknown Telegram delivery error',
            telegramErrorDetails,
          );
        }
      }));
    } catch (error) {
      console.error(`Unable to prepare Telegram ${type} notification:`, error);
    }
  }
}
