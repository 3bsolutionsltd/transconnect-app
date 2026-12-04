import { BookingAdjustmentType, BookingChargeApplicationScope, PaymentMethod } from '@prisma/client';
import { calculateDiscountAmount, calculatePaymentFeeQuote } from '../services/payment-fee.service';

describe('calculatePaymentFeeQuote', () => {
  it('adds percentage and fixed fees to the pre-fee subtotal', () => {
    expect(calculatePaymentFeeQuote(PaymentMethod.PESAPAL, 25000, {
      enabled: true,
      percentageFee: 3.5,
      fixedFee: 1000,
    })).toEqual({
      method: PaymentMethod.PESAPAL,
      subtotal: 25000,
      otherCharges: [],
      otherChargeAmount: 0,
      discountAmount: 0,
      feeBaseAmount: 25000,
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

  it('applies the fixed service fee once to a combined payment subtotal', () => {
    const combinedQuote = calculatePaymentFeeQuote(PaymentMethod.PESAPAL, 45000, {
      enabled: true,
      percentageFee: 3.5,
      fixedFee: 1000,
    });

    expect(combinedQuote.feeAmount).toBe(2575);
    expect(combinedQuote.feeAmount).toBeLessThan(
      calculatePaymentFeeQuote(PaymentMethod.PESAPAL, 15000, {
        enabled: true,
        percentageFee: 3.5,
        fixedFee: 1000,
      }).feeAmount * 3
    );
  });

  it('rejects invalid subtotals', () => {
    expect(() => calculatePaymentFeeQuote(PaymentMethod.CASH, -1, null)).toThrow('non-negative');
    expect(() => calculatePaymentFeeQuote(PaymentMethod.CASH, Number.NaN, null)).toThrow('non-negative');
  });

  it('calculates independent global charges, fare-only discounts, then the payment fee', () => {
    const quote = calculatePaymentFeeQuote(
      PaymentMethod.PESAPAL,
      25000,
      { enabled: true, percentageFee: 3.5, fixedFee: 1000 },
      [
        { id: 'fixed', name: 'Booking charge', amountType: BookingAdjustmentType.FIXED, value: 1000, enabled: true },
        { id: 'percentage', name: 'Service charge', amountType: BookingAdjustmentType.PERCENTAGE, value: 2, enabled: true },
      ],
      { amount: 2500 },
    );

    expect(quote).toEqual({
      method: PaymentMethod.PESAPAL,
      subtotal: 25000,
      otherCharges: [
        { id: 'fixed', name: 'Booking charge', amount: 1000 },
        { id: 'percentage', name: 'Service charge', amount: 500 },
      ],
      otherChargeAmount: 1500,
      discountAmount: 2500,
      feeBaseAmount: 24000,
      percentageFee: 3.5,
      fixedFee: 1000,
      feeAmount: 1840,
      totalAmount: 25840,
    });
  });

  it('applies booking charges at their configured ticket, order, or checkout scope', () => {
    const charges = [
      {
        id: 'fixed',
        name: 'Fixed charge',
        amountType: BookingAdjustmentType.FIXED,
        applicationScope: BookingChargeApplicationScope.PER_BOOKING_ORDER,
        value: 1000,
        enabled: true,
      },
      {
        id: 'per-ticket',
        name: 'Per ticket charge',
        amountType: BookingAdjustmentType.FIXED,
        applicationScope: BookingChargeApplicationScope.PER_TICKET,
        value: 200,
        enabled: true,
      },
      {
        id: 'per-checkout',
        name: 'Checkout charge',
        amountType: BookingAdjustmentType.FIXED,
        applicationScope: BookingChargeApplicationScope.PER_CHECKOUT,
        value: 500,
        enabled: true,
      },
    ];

    const quote = calculatePaymentFeeQuote(
      PaymentMethod.CASH,
      35000,
      null,
      charges,
      {},
      {
        ticketSubtotals: [15000, 10000, 10000],
        bookingOrderSubtotals: [25000, 10000],
      },
    );

    expect(quote.otherCharges.map((charge) => charge.amount)).toEqual([2000, 600, 500]);
    expect(quote.otherChargeAmount).toBe(3100);
  });

  it('calculates fixed and percentage discounts and rejects excessive discounts', () => {
    expect(calculateDiscountAmount(25000, BookingAdjustmentType.FIXED, 5000)).toBe(5000);
    expect(calculateDiscountAmount(25000, BookingAdjustmentType.PERCENTAGE, 10)).toBe(2500);
    expect(() => calculateDiscountAmount(25000, BookingAdjustmentType.FIXED, 25001)).toThrow('cannot exceed');
    expect(() => calculateDiscountAmount(25000, BookingAdjustmentType.PERCENTAGE, 101)).toThrow('valid');
  });
});
