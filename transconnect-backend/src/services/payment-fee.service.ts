import { BookingAdjustmentType, BookingChargeApplicationScope, PaymentMethod } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface PaymentFeeQuote {
  method: PaymentMethod;
  subtotal: number;
  otherCharges: Array<{ id: string; name: string; amount: number }>;
  otherChargeAmount: number;
  discountAmount: number;
  feeBaseAmount: number;
  percentageFee: number;
  fixedFee: number;
  feeAmount: number;
  totalAmount: number;
}

type OtherChargeConfig = {
  id: string;
  name: string;
  amountType: BookingAdjustmentType;
  applicationScope?: BookingChargeApplicationScope;
  value: number;
  enabled: boolean;
};

type PaymentDiscount = { amount?: number };

export interface PaymentChargeBases {
  ticketSubtotals?: number[];
  bookingOrderSubtotals?: number[];
}

export const calculateDiscountAmount = (
  subtotal: number,
  amountType: BookingAdjustmentType,
  value: number,
) => {
  if (!Number.isFinite(subtotal) || subtotal < 0 ||
      !Number.isFinite(value) || value < 0 ||
      (amountType === BookingAdjustmentType.PERCENTAGE && value > 100)) {
    throw new Error('Discount must be a valid non-negative amount or percentage');
  }

  const discountAmount = amountType === BookingAdjustmentType.PERCENTAGE
    ? Math.round(subtotal * value / 100)
    : Math.round(value);
  if (discountAmount > Math.round(subtotal)) {
    throw new Error('Discount cannot exceed the ticket fare');
  }

  return discountAmount;
};

export const calculatePaymentFeeQuote = (
  method: PaymentMethod,
  subtotal: number,
  config: { enabled: boolean; percentageFee: number; fixedFee: number } | null,
  otherChargeConfigs: OtherChargeConfig[] = [],
  discount: PaymentDiscount = {},
  chargeBases: PaymentChargeBases = {},
): PaymentFeeQuote => {
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    throw new Error('Payment subtotal must be a non-negative number');
  }
  const roundedSubtotal = Math.round(subtotal);
  const discountAmount = Math.round(discount.amount ?? 0);
  if (!Number.isFinite(discountAmount) || discountAmount < 0 || discountAmount > roundedSubtotal) {
    throw new Error('Discount must be between zero and the ticket fare');
  }

  const percentageFee = config?.enabled ? config.percentageFee : 0;
  const fixedFee = config?.enabled ? config.fixedFee : 0;
  const otherCharges = otherChargeConfigs
    .filter((charge) => charge.enabled)
    .map((charge) => {
      const configuredBases = charge.applicationScope === BookingChargeApplicationScope.PER_TICKET
        ? chargeBases.ticketSubtotals
        : charge.applicationScope === BookingChargeApplicationScope.PER_CHECKOUT
          ? [roundedSubtotal]
          : chargeBases.bookingOrderSubtotals;
      const bases = configuredBases?.length ? configuredBases : [roundedSubtotal];
      const amount = bases.reduce((sum, base) => {
        if (!Number.isFinite(base) || base < 0) {
          throw new Error('Payment charge bases must be non-negative numbers');
        }
        return sum + Math.round(
          charge.amountType === BookingAdjustmentType.PERCENTAGE
            ? Math.round(base) * charge.value / 100
            : charge.value
        );
      }, 0);
      return { id: charge.id, name: charge.name, amount };
    })
    .filter((charge) => charge.amount > 0);
  const otherChargeAmount = otherCharges.reduce((sum, charge) => sum + charge.amount, 0);
  const feeBaseAmount = roundedSubtotal - discountAmount + otherChargeAmount;
  const feeAmount = Math.round((feeBaseAmount * percentageFee) / 100) + Math.round(fixedFee);

  return {
    method,
    subtotal: roundedSubtotal,
    otherCharges,
    otherChargeAmount,
    discountAmount,
    feeBaseAmount,
    percentageFee,
    fixedFee,
    feeAmount,
    totalAmount: feeBaseAmount + feeAmount,
  };
};

export const getPaymentFeeQuote = async (
  method: PaymentMethod,
  subtotal: number,
  discount: PaymentDiscount = {},
  chargeBases: PaymentChargeBases = {},
) => {
  const [config, otherChargeConfigs] = await Promise.all([
    prisma.paymentFeeConfig.findUnique({ where: { method } }),
    prisma.bookingOtherChargeConfig.findMany({ where: { enabled: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  return calculatePaymentFeeQuote(method, subtotal, config, otherChargeConfigs, discount, chargeBases);
};
