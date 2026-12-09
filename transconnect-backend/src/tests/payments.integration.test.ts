import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import app, { prisma } from './test-app';
import { PaymentGatewayFactory } from '../services/payment-gateway.factory';

// Mock the payment services with proper implementations to avoid real API calls
jest.mock('../services/mtn.service', () => ({
  createMTNService: jest.fn(() => ({
    requestPayment: jest.fn().mockResolvedValue({
      transactionId: 'MTN-TX-123456',
      status: 'PENDING',
      reason: 'Pending'
    }),
    getTransactionStatus: jest.fn().mockResolvedValue({
      externalId: 'MTN-TX-123456',
      status: 'SUCCESSFUL',
      financialTransactionId: 'FIN-MTN-123456',
      reason: 'Transaction completed'
    }),
    validateAccountHolder: jest.fn().mockResolvedValue(true),
    verifyWebhookSignature: jest.fn().mockReturnValue(true)
  })),
  MTNMobileMoneyService: jest.fn()
}));

jest.mock('../services/airtel.service', () => ({
  createAirtelService: jest.fn(() => ({
    requestPayment: jest.fn().mockResolvedValue({
      transactionId: 'AIRTEL-TX-123456',
      status: 'PENDING',
      reason: 'Pending'
    }),
    getTransactionStatus: jest.fn().mockResolvedValue({
      transactionId: 'AIRTEL-TX-123456',
      status: 'SUCCESS',
      message: 'Transaction completed'
    }),
    validateAccountHolder: jest.fn().mockResolvedValue(true),
    isPhoneNumberRegistered: jest.fn().mockResolvedValue(true),
    verifyWebhookSignature: jest.fn().mockReturnValue(true)
  })),
  AirtelMoneyService: jest.fn()
}));

describe('Payment Integration Tests', () => {
  const testRunId = randomUUID();
  const phoneSuffix = parseInt(testRunId.slice(0, 8), 16).toString().padStart(9, '0').slice(-9);
  const operatorPhone = `256${phoneSuffix}`;
  const passengerPhone = `257${phoneSuffix}`;
  const futureTravelDate = (daysFromToday: number) => {
    const date = new Date();
    date.setDate(date.getDate() + daysFromToday);
    return date;
  };
  let authToken: string;
  let userId: string;
  let bookingId: string;
  let operatorUserId: string;
  let operatorId: string;
  let busId: string;
  let routeId: string;

  beforeAll(async () => {
    const hashedPassword = await bcrypt.hash('password123', 10);
    const user = await prisma.user.create({
      data: {
        email: `payment.${testRunId}@example.test`,
        password: hashedPassword,
        firstName: 'Payment',
        lastName: 'Tester',
        phone: passengerPhone,
        role: 'PASSENGER',
        verified: true
      }
    });
    userId = user.id;

    authToken = jwt.sign({ userId: user.id }, process.env.JWT_SECRET || 'test-secret', { expiresIn: '1h' });

    const operatorHashedPassword = await bcrypt.hash('operator123', 10);
    const operator = await prisma.operator.create({
      data: {
        companyName: 'Test Bus Company',
        license: `TEST-${testRunId}`,
        approved: true,
        user: {
          create: {
            email: `operator.${testRunId}@example.test`,
            password: operatorHashedPassword,
            firstName: 'Test',
            lastName: 'Operator',
            phone: operatorPhone,
            role: 'OPERATOR',
            verified: true
          }
        }
      }
    });
    operatorId = operator.id;
    operatorUserId = operator.userId;

    const bus = await prisma.bus.create({
      data: {
        plateNumber: `UBE ${testRunId.slice(0, 8)}`,
        model: 'Toyota Hiace',
        capacity: 14,
        operatorId: operator.id
      }
    });
    busId = bus.id;

    const route = await prisma.route.create({
      data: {
        origin: 'Kampala',
        destination: 'Jinja',
        distance: 87.5,
        duration: 90,
        price: 15000,
        departureTime: '08:00',
        operatorId: operator.id,
        busId: bus.id
      }
    });
    routeId = route.id;

    const booking = await prisma.booking.create({
      data: {
        userId,
        routeId,
        seatNumber: 'A1',
        travelDate: futureTravelDate(1),
        qrCode: 'QR123456789',
        totalAmount: 15000,
        status: 'PENDING'
      }
    });
    bookingId = booking.id;
  });

  afterAll(async () => {
    try {
      if (userId) {
        const payments = await prisma.payment.findMany({
          where: { userId },
          select: { id: true },
        });
        if (payments.length > 0) {
          await prisma.payment.deleteMany({ where: { id: { in: payments.map(({ id }) => id) } } });
        }
        await prisma.booking.deleteMany({ where: { userId } });
        await prisma.bookingOrder.deleteMany({ where: { userId } });
        await prisma.user.deleteMany({ where: { id: userId } });
      }
      if (routeId) await prisma.route.deleteMany({ where: { id: routeId } });
      if (busId) await prisma.bus.deleteMany({ where: { id: busId } });
      if (operatorId) await prisma.operator.deleteMany({ where: { id: operatorId } });
      if (operatorUserId) await prisma.user.deleteMany({ where: { id: operatorUserId } });
    } finally {
      await prisma.$disconnect();
    }
  });

  describe('GET /api/payments/methods', () => {
    it('should return supported payment methods', async () => {
      const response = await request(app)
        .get('/api/payments/methods')
        .expect(200);

      expect(response.body).toHaveProperty('supportedMethods');
      expect(response.body.supportedMethods).toBeInstanceOf(Array);
      expect(response.body.supportedMethods.length).toBeGreaterThan(0);
      
      const methods = response.body.supportedMethods;
      expect(methods).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            value: 'PESAPAL',
            isOnline: true
          }),
          expect.objectContaining({
            value: 'CASH',
            isOnline: false
          })
        ])
      );
      const methodValues = methods.map((m: any) => m.value);
      expect(methodValues).not.toContain('MTN_MOBILE_MONEY');
      expect(methodValues).not.toContain('AIRTEL_MONEY');
    });
  });

  describe('POST /api/payments/validate', () => {
    it('should validate MTN phone number', async () => {
      const response = await request(app)
        .post('/api/payments/validate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          method: 'MTN_MOBILE_MONEY',
          phoneNumber: '256777123456'
        })
        .expect(200);

      expect(response.body).toHaveProperty('valid');
      expect(response.body).toHaveProperty('method', 'MTN_MOBILE_MONEY');
      expect(response.body).toHaveProperty('methodDisplayName', 'MTN Mobile Money');
    });

    it('should validate Airtel phone number', async () => {
      const response = await request(app)
        .post('/api/payments/validate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          method: 'AIRTEL_MONEY',
          phoneNumber: '256750123456'
        })
        .expect(200);

      expect(response.body).toHaveProperty('valid');
      expect(response.body).toHaveProperty('method', 'AIRTEL_MONEY');
      expect(response.body).toHaveProperty('methodDisplayName', 'Airtel Money');
    });

    it('should return validation error for invalid phone', async () => {
      const response = await request(app)
        .post('/api/payments/validate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          method: 'MTN_MOBILE_MONEY',
          phoneNumber: 'invalid-phone'
        })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });
  });

  describe('POST /api/payments/initiate', () => {
    it('should initiate cash payment for first booking', async () => {
      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId: bookingId,
          method: 'CASH'
        })
        .expect(200);

      expect(response.body).toHaveProperty('paymentId');
      expect(response.body).toHaveProperty('paymentReference');
      expect(response.body).toHaveProperty('status', 'PENDING');
      expect(response.body).toHaveProperty('provider', 'Cash Payment');
    });

    it('should initiate cash payment for second booking', async () => {
      // Create another booking for this test
      const route = { id: routeId };
      const booking = await prisma.booking.create({
        data: {
          userId: userId,
          routeId: route!.id,
          seatNumber: 'A2',
          travelDate: futureTravelDate(2),
          qrCode: 'QR123456790',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });

      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId: booking.id,
          method: 'CASH'
        })
        .expect(200);

      expect(response.body).toHaveProperty('paymentId');
      expect(response.body).toHaveProperty('provider', 'Cash Payment');
      expect(response.body).toHaveProperty('status', 'PENDING');
    });

    it('should combine complete return orders with a standalone booking', async () => {
      const route = { id: routeId };
      const returnOrders = await Promise.all(['B1', 'B2'].map(async (seatNumber, index) => {
        const outboundDate = futureTravelDate(10 + index * 2);
        const returnDate = futureTravelDate(11 + index * 2);
        const order = await prisma.bookingOrder.create({
          data: {
            userId,
            type: 'RETURN',
            totalAmount: 30000,
          },
        });
        const bookings = await Promise.all([
          prisma.booking.create({
            data: {
              userId,
              routeId: route!.id,
              bookingOrderId: order.id,
              seatNumber,
              legType: 'OUTBOUND',
              travelDate: outboundDate,
              totalAmount: 15000,
              qrCode: `QR-${seatNumber}-OUTBOUND`,
              status: 'PENDING',
            },
          }),
          prisma.booking.create({
            data: {
              userId,
              routeId: route!.id,
              bookingOrderId: order.id,
              seatNumber: `${seatNumber}R`,
              legType: 'RETURN',
              travelDate: returnDate,
              totalAmount: 15000,
              qrCode: `QR-${seatNumber}-RETURN`,
              status: 'PENDING',
            },
          }),
        ]);
        return { order, bookings };
      }));
      const standaloneBooking = await prisma.booking.create({
        data: {
          userId,
          routeId: route!.id,
          seatNumber: 'B3',
          travelDate: futureTravelDate(14),
          totalAmount: 15000,
          qrCode: 'QR-B3-STANDALONE',
          status: 'PENDING',
        },
      });
      const selectedBookingIds = [
        ...returnOrders.flatMap(({ bookings }) => bookings.map((booking) => booking.id)),
        standaloneBooking.id,
      ];

      const quote = await request(app)
        .post('/api/payments/quote')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ bookingIds: selectedBookingIds, method: 'CASH' })
        .expect(200);
      expect(quote.body.subtotal).toBe(75000);

      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingIds: selectedBookingIds,
          method: 'CASH',
        })
        .expect(200);

      expect(response.body.bookingOrderIds).toEqual(
        expect.arrayContaining(returnOrders.map(({ order }) => order.id))
      );
      expect(response.body.bookingOrderIds).toHaveLength(3);
      expect(response.body.bookings).toHaveLength(5);
      expect(response.body.amount).toBe(quote.body.totalAmount);
      const retryResponse = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ bookingIds: selectedBookingIds, method: 'CASH' })
        .expect(200);
      expect(retryResponse.body.paymentId).toBe(response.body.paymentId);

      const payment = await prisma.payment.findUnique({
        where: { id: response.body.paymentId },
        include: { bookingOrders: true },
      });
      expect(payment?.amount).toBe(quote.body.totalAmount);
      expect(payment?.bookingOrderId).toBeNull();
      expect(payment?.bookingOrders.map((link) => link.bookingOrderId)).toEqual(
        expect.arrayContaining(returnOrders.map(({ order }) => order.id))
      );
      const preservedBookings = await prisma.booking.findMany({
        where: { id: { in: selectedBookingIds } },
      });
      const preservedOrderIds = new Map(preservedBookings.map((booking) => [booking.id, booking.bookingOrderId]));
      for (const { order, bookings } of returnOrders) {
        for (const booking of bookings) {
          expect(preservedOrderIds.get(booking.id)).toBe(order.id);
        }
      }
    });

    it('should reject a selection missing tickets from an existing order', async () => {
      const route = { id: routeId };
      const order = await prisma.bookingOrder.create({
        data: {
          userId,
          type: 'RETURN',
          totalAmount: 30000,
        },
      });
      const orderBookings = await Promise.all(['C1', 'C2'].map((seatNumber, index) =>
        prisma.booking.create({
          data: {
              userId,
              routeId: route!.id,
              bookingOrderId: order.id,
              seatNumber,
              legType: index === 0 ? 'OUTBOUND' : 'RETURN',
              travelDate: futureTravelDate(15 + index),
              totalAmount: 15000,
              qrCode: `QR-${seatNumber}`,
              status: 'PENDING',
          },
        })
      ));

      await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingIds: [orderBookings[0].id],
          method: 'CASH',
        })
        .expect(400);
    });

    it('should initiate cash payment', async () => {
      // Create another booking for this test
      const route = { id: routeId };
      const booking = await prisma.booking.create({
        data: {
          userId: userId,
          routeId: route!.id,
          seatNumber: 'A3',
          travelDate: futureTravelDate(3),
          qrCode: 'QR123456791',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });

      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId: booking.id,
          method: 'CASH'
        })
        .expect(200);

      expect(response.body).toHaveProperty('paymentId');
      expect(response.body).toHaveProperty('provider', 'Cash Payment');
      expect(response.body).toHaveProperty('status', 'PENDING');
    });

    it('should reject payment for non-existent booking', async () => {
      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId: 'non-existent-id',
          method: 'CASH'
        })
        .expect(404);

      expect(response.body).toHaveProperty('error', 'Booking not found');
    });

    it('should reuse the existing pending payment when retrying', async () => {
      const existingPayment = await prisma.payment.findUnique({ where: { bookingId } });
      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId,
          method: 'CASH'
        })
        .expect(200);

      expect(response.body.paymentId).toBe(existingPayment?.id);
      expect(response.body.status).toBe('PENDING');
    });

    it('should reject unsupported payment method (MTN/Airtel disabled)', async () => {
      const route = { id: routeId };
      const booking = await prisma.booking.create({
        data: {
          userId: userId,
          routeId: route!.id,
          seatNumber: 'A4',
          travelDate: futureTravelDate(4),
          qrCode: 'QR123456792',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });

      const response = await request(app)
        .post('/api/payments/initiate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          bookingId: booking.id,
          method: 'MTN_MOBILE_MONEY',
          phoneNumber: '256777123456'
        })
        .expect(400);

      expect(response.body).toHaveProperty('errors');
    });
  });

  describe('GET /api/payments/:paymentId/status', () => {
    let testPaymentId: string;

    beforeAll(async () => {
      // Create a fresh booking for status tests (bookingId already has a payment from initiate tests)
      const route = { id: routeId };
      const statusBooking = await prisma.booking.create({
        data: {
          userId,
          routeId: route!.id,
          seatNumber: 'A5',
          travelDate: futureTravelDate(5),
          qrCode: 'QR-STATUS-001',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });
      // Create a test payment
      const payment = await prisma.payment.create({
        data: {
          bookingId: statusBooking.id,
          userId,
          amount: 15000,
          method: 'MTN_MOBILE_MONEY',
          reference: 'TEST-REF-123',
          transactionId: 'TXN-123456',
          status: 'PENDING'
        }
      });
      testPaymentId = payment.id;
    });

    it('should get payment status', async () => {
      const response = await request(app)
        .get(`/api/payments/${testPaymentId}/status`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('paymentId', testPaymentId);
      expect(response.body).toHaveProperty('status');
      expect(response.body).toHaveProperty('amount', 15000);
      expect(response.body).toHaveProperty('method', 'MTN_MOBILE_MONEY');
      expect(response.body).toHaveProperty('methodDisplayName', 'MTN Mobile Money');
    });

    it('should reject unauthorized status check', async () => {
      const response = await request(app)
        .get(`/api/payments/${testPaymentId}/status`)
        // No authorization header
        .expect(401);

      expect(response.body).toHaveProperty('error', 'Access token required');
    });
  });

  describe('POST /api/payments/webhook/:gateway', () => {
    let testPaymentId: string;

    beforeAll(async () => {
      // Create a fresh booking for webhook testing (bookingId already has a payment from initiate tests)
      const route = { id: routeId };
      const webhookBooking = await prisma.booking.create({
        data: {
          userId,
          routeId: route!.id,
          seatNumber: 'A10',
          travelDate: futureTravelDate(10),
          qrCode: 'QR-WEBHOOK-001',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });
      // Create a test payment for webhook testing
      const payment = await prisma.payment.create({
        data: {
          bookingId: webhookBooking.id,
          userId,
          amount: 15000,
          method: 'MTN_MOBILE_MONEY',
          reference: 'WEBHOOK-TEST-123',
          transactionId: 'WEBHOOK-TXN-123',
          status: 'PENDING'
        }
      });
      testPaymentId = payment.id;
    });

    it('should process MTN webhook', async () => {
      const webhookPayload = {
        referenceId: 'WEBHOOK-TXN-123',
        status: 'SUCCESSFUL',
        financialTransactionId: 'MTN-FIN-123456'
      };

      const response = await request(app)
        .post('/api/payments/webhook/mtn')
        .send(webhookPayload)
        .expect(200);

      expect(response.body).toHaveProperty('success', true);
      expect(response.body).toHaveProperty('paymentId');
      expect(response.body).toHaveProperty('status', 'COMPLETED');

      // Verify payment was updated
      const updatedPayment = await prisma.payment.findUnique({
        where: { id: testPaymentId }
      });
      expect(updatedPayment?.status).toBe('COMPLETED');
    });

    it('should process Airtel webhook', async () => {
      // Create a fresh booking + payment for Airtel webhook test
      const route = { id: routeId };
      const airtelBooking = await prisma.booking.create({
        data: {
          userId,
          routeId: route!.id,
          seatNumber: 'A11',
          travelDate: futureTravelDate(11),
          qrCode: 'QR-WEBHOOK-002',
          totalAmount: 15000,
          status: 'PENDING'
        }
      });
      const payment = await prisma.payment.create({
        data: {
          bookingId: airtelBooking.id,
          userId,
          amount: 15000,
          method: 'AIRTEL_MONEY',
          reference: 'AIRTEL-TEST-123',
          transactionId: 'AIRTEL-TXN-123',
          status: 'PENDING'
        }
      });

      const webhookPayload = {
        data: {
          transaction: {
            id: 'AIRTEL-TXN-123',
            status: 'SUCCESS',
            airtel_money_id: 'AIRTEL-FIN-123456'
          }
        }
      };

      const response = await request(app)
        .post('/api/payments/webhook/airtel')
        .send(webhookPayload)
        .expect(200);

      expect(response.body).toHaveProperty('success', true);

      // Verify payment was updated
      const updatedPayment = await prisma.payment.findUnique({
        where: { id: payment.id }
      });
      expect(updatedPayment?.status).toBe('COMPLETED');
    });

    it('should handle webhook for unknown transaction', async () => {
      const webhookPayload = {
        referenceId: 'UNKNOWN-TXN-123',
        status: 'SUCCESSFUL'
      };

      const response = await request(app)
        .post('/api/payments/webhook/mtn')
        .send(webhookPayload)
        .expect(404);

      expect(response.body).toHaveProperty('error', 'Payment not found');
    });
  });

  describe('GET /api/payments/history', () => {
    it('should get payment history for user', async () => {
      const response = await request(app)
        .get('/api/payments/history')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body).toHaveProperty('payments');
      expect(response.body).toHaveProperty('pagination');
      expect(response.body.payments).toBeInstanceOf(Array);
      expect(response.body.pagination).toHaveProperty('page');
      expect(response.body.pagination).toHaveProperty('total');
    });

    it('should paginate payment history', async () => {
      const response = await request(app)
        .get('/api/payments/history?page=1&limit=5')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      expect(response.body.pagination).toHaveProperty('page', 1);
      expect(response.body.pagination).toHaveProperty('limit', 5);
    });
  });

  describe('PaymentGatewayFactory', () => {
    it('should return supported payment methods', () => {
      const methods = PaymentGatewayFactory.getSupportedMethods();
      expect(methods).toContain('PESAPAL');
      expect(methods).toContain('CASH');
      expect(methods).not.toContain('MTN_MOBILE_MONEY');
      expect(methods).not.toContain('AIRTEL_MONEY');
    });

    it('should identify online payment methods', () => {
      expect(PaymentGatewayFactory.isOnlinePayment('MTN_MOBILE_MONEY')).toBe(false);
      expect(PaymentGatewayFactory.isOnlinePayment('AIRTEL_MONEY')).toBe(false);
      expect(PaymentGatewayFactory.isOnlinePayment('PESAPAL')).toBe(true);
      expect(PaymentGatewayFactory.isOnlinePayment('CASH')).toBe(false);
    });

    it('should return display names for payment methods', () => {
      expect(PaymentGatewayFactory.getMethodDisplayName('MTN_MOBILE_MONEY')).toBe('MTN Mobile Money');
      expect(PaymentGatewayFactory.getMethodDisplayName('AIRTEL_MONEY')).toBe('Airtel Money');
      expect(PaymentGatewayFactory.getMethodDisplayName('PESAPAL')).toBe('PesaPal (supports MTN & Airtel Money)');
      expect(PaymentGatewayFactory.getMethodDisplayName('FLUTTERWAVE')).toBe('Card Payment');
      expect(PaymentGatewayFactory.getMethodDisplayName('CASH')).toBe('Cash Payment');
    });
  });
});