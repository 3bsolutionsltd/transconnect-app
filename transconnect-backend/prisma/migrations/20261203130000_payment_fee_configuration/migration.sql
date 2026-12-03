ALTER TYPE "BookingOrderType" ADD VALUE IF NOT EXISTS 'SUPPORT_PAYMENT';
ALTER TYPE "BookingOrderType" ADD VALUE IF NOT EXISTS 'MULTI_SEAT';

CREATE TABLE "payment_fee_configs" (
    "id" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "percentage_fee" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fixed_fee" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_fee_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_fee_configs_method_key" ON "payment_fee_configs"("method");

INSERT INTO "permissions" ("id", "slug", "resource", "action", "description", "createdAt")
VALUES (
    'perm_payments_create_request',
    'payments.create_request',
    'payments',
    'create_request',
    'Create and email PesaPal payment requests for passengers.',
    CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT 'role_admin', "id" FROM "permissions" WHERE "slug" = 'payments.create_request'
ON CONFLICT DO NOTHING;
