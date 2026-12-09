CREATE TYPE "PaymentReconciliationStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'RESOLVED',
    'MANUAL_REVIEW',
    'AWAITING_APPROVAL',
    'UNRESOLVED'
);

CREATE TABLE "payment_reconciliations" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "provider_tracking_id" TEXT,
    "merchant_reference" TEXT,
    "status" "PaymentReconciliationStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "first_checked_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "next_check_at" TIMESTAMP(3),
    "lease_token" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "last_provider_status" TEXT,
    "last_error" TEXT,
    "review_reason" TEXT,
    "confirmation_requested_by_user_id" TEXT,
    "confirmation_requested_at" TIMESTAMP(3),
    "confirmation_reason" TEXT,
    "confirmation_evidence" TEXT,
    "confirmation_approved_by_user_id" TEXT,
    "confirmation_approved_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_reconciliations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_reconciliations_payment_id_key"
ON "payment_reconciliations"("payment_id");

CREATE UNIQUE INDEX "payment_reconciliations_provider_tracking_id_key"
ON "payment_reconciliations"("provider_tracking_id");

CREATE INDEX "payment_reconciliations_status_next_check_at_idx"
ON "payment_reconciliations"("status", "next_check_at");

CREATE INDEX "payment_reconciliations_status_updated_at_idx"
ON "payment_reconciliations"("status", "updated_at");

ALTER TABLE "payment_reconciliations"
ADD CONSTRAINT "payment_reconciliations_payment_id_fkey"
FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_reconciliations"
ADD CONSTRAINT "payment_reconciliations_confirmation_requested_by_user_id_fkey"
FOREIGN KEY ("confirmation_requested_by_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payment_reconciliations"
ADD CONSTRAINT "payment_reconciliations_confirmation_approved_by_user_id_fkey"
FOREIGN KEY ("confirmation_approved_by_user_id") REFERENCES "users"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "permissions" ("id", "slug", "resource", "action", "description", "createdAt")
VALUES (
    'perm_payments_reconcile',
    'payments.reconcile',
    'payments',
    'reconcile',
    'Review and reconcile pending payment transactions.',
    CURRENT_TIMESTAMP
)
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT 'role_admin', "id" FROM "permissions" WHERE "slug" = 'payments.reconcile'
ON CONFLICT DO NOTHING;
