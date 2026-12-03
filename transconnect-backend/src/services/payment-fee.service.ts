import { PaymentMethod } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface PaymentFeeQuote {
  method: PaymentMethod;
  subtotal: number;
  percentageFee: number;
  fixedFee: number;
  feeAmount: number;
  totalAmount: number;
}

export const calculatePaymentFeeQuote = (
  method: PaymentMethod,
  subtotal: number,
  config: { enabled: boolean; percentageFee: number; fixedFee: number } | null,
): PaymentFeeQuote => {
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    throw new Error('Payment subtotal must be a non-negative number');
  }

  const percentageFee = config?.enabled ? config.percentageFee : 0;
  const fixedFee = config?.enabled ? config.fixedFee : 0;
  const feeAmount = Math.round((subtotal * percentageFee) / 100) + Math.round(fixedFee);

  return {
    method,
    subtotal: Math.round(subtotal),
    percentageFee,
    fixedFee,
    feeAmount,
    totalAmount: Math.round(subtotal) + feeAmount,
  };
};

export const getPaymentFeeQuote = async (method: PaymentMethod, subtotal: number) => {
  const config = await prisma.paymentFeeConfig.findUnique({ where: { method } });
  return calculatePaymentFeeQuote(method, subtotal, config);
};
