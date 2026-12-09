import { Router, Request, Response } from 'express';
import { body, validationResult } from 'express-validator';
import { prisma } from '../lib/prisma';
import { authenticateToken, requirePermission } from '../middleware/auth';
import {
  DEFAULT_COMMUNICATION_SETTINGS,
  parseStoredStringList,
} from '../services/customer-communications';

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type PaymentMessageSettingKey =
  | 'paymentPendingMessage'
  | 'paymentProcessingMessage'
  | 'paymentConfirmedMessage'
  | 'paymentFailedMessage'
  | 'paymentExpiredMessage'
  | 'cashPaymentMessage';

const parseInputList = (value: unknown, validator: (item: string) => boolean): string[] | null => {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) return null;
  const entries = Array.from(new Set((value as string[]).map((item) => item.trim()).filter(Boolean)));
  if (entries.length > 50 || entries.some((item) => item.length > 320 || !validator(item))) return null;
  return entries;
};

router.get('/public', async (req: Request, res: Response) => {
  try {
    const [settings, operator] = await Promise.all([
      prisma.customerCommunicationSettings.findUnique({ where: { id: 'global' } }),
      typeof req.query.operatorId === 'string'
        ? prisma.operator.findUnique({
            where: { id: req.query.operatorId },
            select: { pickupNotes: true },
          })
        : Promise.resolve(null),
    ]);

    res.json({
      whatsappNumber: settings?.whatsappNumber ?? '',
      supportEmail: settings?.supportEmail ?? DEFAULT_COMMUNICATION_SETTINGS.supportEmail,
      supportPhone: settings?.supportPhone ?? '',
      supportHours: settings?.supportHours ?? '',
      ticketInstructions: settings?.ticketInstructions || DEFAULT_COMMUNICATION_SETTINGS.ticketInstructions,
      paymentPendingMessage: settings?.paymentPendingMessage || DEFAULT_COMMUNICATION_SETTINGS.paymentPendingMessage,
      paymentProcessingMessage: settings?.paymentProcessingMessage || DEFAULT_COMMUNICATION_SETTINGS.paymentProcessingMessage,
      paymentConfirmedMessage: settings?.paymentConfirmedMessage || DEFAULT_COMMUNICATION_SETTINGS.paymentConfirmedMessage,
      paymentFailedMessage: settings?.paymentFailedMessage || DEFAULT_COMMUNICATION_SETTINGS.paymentFailedMessage,
      paymentExpiredMessage: settings?.paymentExpiredMessage || DEFAULT_COMMUNICATION_SETTINGS.paymentExpiredMessage,
      cashPaymentMessage: settings?.cashPaymentMessage || DEFAULT_COMMUNICATION_SETTINGS.cashPaymentMessage,
      operatorPickupNotes: operator?.pickupNotes ?? '',
    });
  } catch (error) {
    console.error('Error loading public customer communication settings:', error);
    res.status(500).json({ error: 'Failed to load customer support information' });
  }
});

router.get('/admin', authenticateToken, requirePermission('settings.manage'), async (_req: Request, res: Response) => {
  try {
    const [settings, operators] = await Promise.all([
      prisma.customerCommunicationSettings.findUnique({ where: { id: 'global' } }),
      prisma.operator.findMany({
        select: { id: true, companyName: true, pickupNotes: true },
        orderBy: { companyName: 'asc' },
      }),
    ]);

    let bookingEmailRecipients = DEFAULT_COMMUNICATION_SETTINGS.bookingEmailRecipients;
    let paymentEmailRecipients = DEFAULT_COMMUNICATION_SETTINGS.paymentEmailRecipients;
    let telegramChatIds = DEFAULT_COMMUNICATION_SETTINGS.telegramChatIds;
    try {
      if (settings) {
        bookingEmailRecipients = parseStoredStringList(settings.bookingEmailRecipients);
        paymentEmailRecipients = parseStoredStringList(settings.paymentEmailRecipients);
        telegramChatIds = parseStoredStringList(settings.telegramChatIds);
      }
    } catch (error) {
      console.error('Invalid stored customer communication recipient list:', error);
      return res.status(500).json({ error: 'Stored communication recipient settings are invalid' });
    }

    res.json({
      settings: {
        ...DEFAULT_COMMUNICATION_SETTINGS,
        ...settings,
        bookingEmailRecipients,
        paymentEmailRecipients,
        telegramChatIds,
        whatsappNumber: settings?.whatsappNumber ?? '',
        supportPhone: settings?.supportPhone ?? '',
        supportHours: settings?.supportHours ?? '',
        telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      },
      operators,
    });
  } catch (error) {
    console.error('Error loading customer communication settings:', error);
    res.status(500).json({ error: 'Failed to load customer communication settings' });
  }
});

router.put('/admin', authenticateToken, requirePermission('settings.manage'), [
  body('bookingEmailRecipients').isArray(),
  body('paymentEmailRecipients').isArray(),
  body('telegramChatIds').isArray(),
  body('telegramBookingsEnabled').isBoolean(),
  body('telegramPaymentsEnabled').isBoolean(),
  body('supportEmail').isString().isLength({ min: 3, max: 320 }),
  body('ticketInstructions').isString().isLength({ min: 1, max: 5000 }),
  body('paymentPendingMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('paymentProcessingMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('paymentConfirmedMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('paymentFailedMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('paymentExpiredMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('cashPaymentMessage').optional().isString().isLength({ min: 1, max: 2000 }),
  body('operators').isArray(),
], async (req: Request, res: Response) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

  const bookingEmailRecipients = parseInputList(req.body.bookingEmailRecipients, (email) => emailPattern.test(email));
  const paymentEmailRecipients = parseInputList(req.body.paymentEmailRecipients, (email) => emailPattern.test(email));
  const telegramChatIds = parseInputList(req.body.telegramChatIds, (chatId) => chatId.length > 0);
  const whatsappNumber = typeof req.body.whatsappNumber === 'string' ? req.body.whatsappNumber.trim() : '';
  const supportPhone = typeof req.body.supportPhone === 'string' ? req.body.supportPhone.trim() : '';
  const supportHours = typeof req.body.supportHours === 'string' ? req.body.supportHours.trim() : '';
  const supportEmail = String(req.body.supportEmail).trim();
  const ticketInstructions = String(req.body.ticketInstructions).trim();
  const operators = req.body.operators as Array<{ id: string; pickupNotes: string }>;
  const whatsappDigits = whatsappNumber.replace(/\D/g, '');

  if (
    !bookingEmailRecipients ||
    !paymentEmailRecipients ||
    !telegramChatIds ||
    !emailPattern.test(supportEmail) ||
    (whatsappNumber && (!/^\+?[\d()\s.-]+$/.test(whatsappNumber) || whatsappDigits.length < 8 || whatsappDigits.length > 15)) ||
    supportPhone.length > 50 ||
    supportHours.length > 200 ||
    operators.some((operator) =>
      !operator ||
      typeof operator.id !== 'string' ||
      typeof operator.pickupNotes !== 'string' ||
      operator.pickupNotes.length > 2000
    ) ||
    new Set(operators.map((operator) => operator.id)).size !== operators.length
  ) {
    return res.status(400).json({ error: 'Invalid customer communication settings' });
  }

  try {
    const existingOperators = await prisma.operator.findMany({
      where: { id: { in: operators.map((operator) => operator.id) } },
      select: { id: true, pickupNotes: true },
    });
    if (existingOperators.length !== operators.length) {
      return res.status(400).json({ error: 'One or more operators could not be found' });
    }

    const userId = (req as any).user.id as string;
    const operatorNotesToUpdate = operators.filter((operator) => {
      const current = existingOperators.find((item) => item.id === operator.id);
      return current?.pickupNotes !== (operator.pickupNotes.trim() || null);
    });

    await prisma.$transaction(async (transaction) => {
      const currentSettings = await transaction.customerCommunicationSettings.findUnique({
        where: { id: 'global' },
      });
      const messageSetting = (key: PaymentMessageSettingKey): string => {
        const submitted = req.body[key];
        if (typeof submitted === 'string') return submitted.trim();
        return currentSettings?.[key] || DEFAULT_COMMUNICATION_SETTINGS[key];
      };

      await transaction.customerCommunicationSettings.upsert({
        where: { id: 'global' },
        create: {
          id: 'global',
          bookingEmailRecipients: JSON.stringify(bookingEmailRecipients),
          paymentEmailRecipients: JSON.stringify(paymentEmailRecipients),
          telegramChatIds: JSON.stringify(telegramChatIds),
          telegramBookingsEnabled: req.body.telegramBookingsEnabled,
          telegramPaymentsEnabled: req.body.telegramPaymentsEnabled,
          whatsappNumber: whatsappNumber || null,
          supportEmail,
          supportPhone: supportPhone || null,
          supportHours: supportHours || null,
          ticketInstructions,
          paymentPendingMessage: messageSetting('paymentPendingMessage'),
          paymentProcessingMessage: messageSetting('paymentProcessingMessage'),
          paymentConfirmedMessage: messageSetting('paymentConfirmedMessage'),
          paymentFailedMessage: messageSetting('paymentFailedMessage'),
          paymentExpiredMessage: messageSetting('paymentExpiredMessage'),
          cashPaymentMessage: messageSetting('cashPaymentMessage'),
          updatedById: userId,
        },
        update: {
          bookingEmailRecipients: JSON.stringify(bookingEmailRecipients),
          paymentEmailRecipients: JSON.stringify(paymentEmailRecipients),
          telegramChatIds: JSON.stringify(telegramChatIds),
          telegramBookingsEnabled: req.body.telegramBookingsEnabled,
          telegramPaymentsEnabled: req.body.telegramPaymentsEnabled,
          whatsappNumber: whatsappNumber || null,
          supportEmail,
          supportPhone: supportPhone || null,
          supportHours: supportHours || null,
          ticketInstructions,
          paymentPendingMessage: messageSetting('paymentPendingMessage'),
          paymentProcessingMessage: messageSetting('paymentProcessingMessage'),
          paymentConfirmedMessage: messageSetting('paymentConfirmedMessage'),
          paymentFailedMessage: messageSetting('paymentFailedMessage'),
          paymentExpiredMessage: messageSetting('paymentExpiredMessage'),
          cashPaymentMessage: messageSetting('cashPaymentMessage'),
          updatedById: userId,
        },
      });

      for (const operator of operatorNotesToUpdate) {
        await transaction.operator.update({
          where: { id: operator.id },
          data: { pickupNotes: operator.pickupNotes.trim() || null },
        });
      }
    });

    res.json({ success: true });
  } catch (error) {
    console.error('Error saving customer communication settings:', error);
    res.status(500).json({ error: 'Failed to save customer communication settings' });
  }
});

export default router;
