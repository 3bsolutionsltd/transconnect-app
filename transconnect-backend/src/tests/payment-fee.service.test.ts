import { PaymentMethod } from '@prisma/client';
import { calculatePaymentFeeQuote } from '../services/payment-fee.service';

describe('calculatePaymentFeeQuote', () => {
  it('adds percentage and fixed fees to the pre-fee subtotal', () => {
    expect(calculatePaymentFeeQuote(PaymentMethod.PESAPAL, 25000, {
      enabled: true,
      percentageFee: 3.5,
      fixedFee: 1000,
    })).toEqual({
      method: PaymentMethod.PESAPAL,
      subtotal: 25000,
      percentageFee: 3.5,
      fixedFee: 1000,
      feeAmount: 1875,
      totalAmount: 26875,
    });
  });

  it('rounds each configured fee to whole UGX and disables missing configurations', () => {
    expect(calculatePaymentFeeQuote(PaymentMethod.CASH, 1010, {
      enabled: true,
      percentageFee: 0.1,
      fixedFee: 2.5,
    }).feeAmount).toBe(4);
    expect(calculatePaymentFeeQuote(PaymentMethod.CASH, 1010, null).totalAmount).toBe(1010);
    expect(calculatePaymentFeeQuote(PaymentMethod.CASH, 1010, {
      enabled: false,
      percentageFee: 5,
      fixedFee: 50,
    }).feeAmount).toBe(0);
  });

  it('rejects invalid subtotals', () => {
    expect(() => calculatePaymentFeeQuote(PaymentMethod.CASH, -1, null)).toThrow('non-negative');
    expect(() => calculatePaymentFeeQuote(PaymentMethod.CASH, Number.NaN, null)).toThrow('non-negative');
  });
});
