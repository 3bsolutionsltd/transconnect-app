ALTER TABLE "customer_communication_settings"
  ADD COLUMN "payment_pending_message" TEXT NOT NULL DEFAULT 'Your seats are temporarily held. Payment must be completed before the displayed deadline; otherwise the booking may expire and the seat may be released.',
  ADD COLUMN "payment_processing_message" TEXT NOT NULL DEFAULT 'Payment submitted. TransConnect is checking with the payment provider. Check payment status before travelling.',
  ADD COLUMN "payment_confirmed_message" TEXT NOT NULL DEFAULT 'Payment confirmed. Your booking is confirmed. Show your QR ticket and booking reference to the operator.',
  ADD COLUMN "payment_failed_message" TEXT NOT NULL DEFAULT 'Payment was not confirmed. Your seat is not guaranteed. Retry payment for the complete booking order.',
  ADD COLUMN "payment_expired_message" TEXT NOT NULL DEFAULT 'The payment deadline has passed and the seat may have been released. Make a new booking to travel.',
  ADD COLUMN "cash_payment_message" TEXT NOT NULL DEFAULT 'Cash or payment at the park does not mean the ticket is paid. Confirm payment with TransConnect or the operator before travelling. Do not travel expecting the seat to be available unless the booking shows Confirmed. Cash reservations expire at scheduled departure.';
