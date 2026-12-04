CREATE TABLE "customer_communication_settings" (
    "id" TEXT NOT NULL,
    "booking_email_recipients" TEXT NOT NULL DEFAULT '["bookings@transconnect.app"]',
    "payment_email_recipients" TEXT NOT NULL DEFAULT '["payments@transconnect.app"]',
    "telegram_chat_ids" TEXT NOT NULL DEFAULT '[]',
    "telegram_bookings_enabled" BOOLEAN NOT NULL DEFAULT false,
    "telegram_payments_enabled" BOOLEAN NOT NULL DEFAULT false,
    "whatsapp_number" TEXT,
    "support_email" TEXT NOT NULL DEFAULT 'support@transconnect.app',
    "support_phone" TEXT,
    "support_hours" TEXT,
    "ticket_instructions" TEXT NOT NULL DEFAULT E'Arrive at least 15 minutes before departure.\nBring a valid ID for verification.\nShow your QR ticket when boarding.\nNo refunds are available after departure.',
    "updated_by_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_communication_settings_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "operators" ADD COLUMN "pickup_notes" TEXT;
