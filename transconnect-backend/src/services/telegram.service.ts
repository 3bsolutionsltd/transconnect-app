import axios from 'axios';
import { prisma } from '../lib/prisma';
import { parseStoredStringList } from './customer-communications';

type InternalNotificationType = 'booking' | 'payment';

export class TelegramService {
  private static instance: TelegramService;

  static getInstance(): TelegramService {
    if (!TelegramService.instance) TelegramService.instance = new TelegramService();
    return TelegramService.instance;
  }

  async sendBookingNotification(message: string): Promise<void> {
    await this.send('booking', message);
  }

  async sendPaymentNotification(message: string): Promise<void> {
    await this.send('payment', message);
  }

  private async send(type: InternalNotificationType, message: string): Promise<void> {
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
            { chat_id: chatId, text: message },
            { timeout: 10000 },
          );
          if (response.data?.ok !== true) {
            throw new Error(response.data?.description || 'Telegram API rejected the message');
          }
        } catch (error) {
          console.error(
            `Telegram ${type} notification failed for configured chat ${chatId}:`,
            error instanceof Error ? error.message : 'Unknown Telegram delivery error',
          );
        }
      }));
    } catch (error) {
      console.error(`Unable to prepare Telegram ${type} notification:`, error);
    }
  }
}
