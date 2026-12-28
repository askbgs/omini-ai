ALTER TYPE "CreditTransactionType" ADD VALUE 'PURCHASE';
CREATE TYPE "PaymentGateway" AS ENUM ('PAYHERE', 'STRIPE', 'MANUAL', 'GIFT');
CREATE TYPE "InvoiceStatus" AS ENUM ('OPEN', 'PAID', 'VOID', 'REFUNDED');
CREATE TYPE "InvoiceKind" AS ENUM ('PLAN', 'CREDITS');
-- REVIEW: money arrived that does not fit what was asked for. A person has to look.
CREATE TYPE "PaymentStatus" AS ENUM ('SUCCEEDED', 'FAILED', 'REFUNDED', 'CHARGEBACK', 'REVIEW');

-- Empty means without a limit. All of it can be changed under Administration.
ALTER TABLE "plans" ADD COLUMN "max_agents" INTEGER, ADD COLUMN "max_workflows" INTEGER, ADD COLUMN "max_whatsapp" INTEGER, ADD COLUMN "video" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "trial_days" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "trial_millicredits" BIGINT NOT NULL DEFAULT 0;
UPDATE "plans" SET "max_agents" = 3, "max_workflows" = 1, "max_whatsapp" = 0, "video" = false WHERE "key" = 'FREE';
UPDATE "plans" SET "max_agents" = 10, "max_workflows" = 5, "max_whatsapp" = 0, "video" = false WHERE "key" = 'STARTER';
UPDATE "plans" SET "max_agents" = 50, "max_workflows" = 25, "max_whatsapp" = 1 WHERE "key" = 'PRO';
UPDATE "plans" SET "max_agents" = 200, "max_workflows" = 200, "max_whatsapp" = 10 WHERE "key" = 'BUSINESS';

ALTER TABLE "subscriptions"
  ADD COLUMN "gateway" "PaymentGateway",
  -- The number of the running agreement at PayHere or Stripe, and the customer at Stripe
  ADD COLUMN "gateway_subscription_id" TEXT,
  ADD COLUMN "gateway_customer_id" TEXT,
  -- What was agreed. A later change of the plan's price does not touch it.
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "price_cents" INTEGER,
  ADD COLUMN "coupon_code" TEXT,
  -- The day of the month it began, so the 31st survives February
  ADD COLUMN "anchor_day" INTEGER,
  ADD COLUMN "trial_used_at" TIMESTAMPTZ(3),
  ADD COLUMN "gift_until" TIMESTAMPTZ(3),
  ADD COLUMN "last_problem" TEXT;
CREATE UNIQUE INDEX "subscriptions_gateway_subscription_id_key" ON "subscriptions"("gateway", "gateway_subscription_id");
CREATE INDEX "subscriptions_due_idx" ON "subscriptions"("current_period_end") WHERE "current_period_end" IS NOT NULL;

-- The part of the balance that came with the plan and ends with its month. Bought credits are the rest and stay.
ALTER TABLE "credit_wallets" ADD COLUMN "plan_balance" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "credit_wallets" ADD CONSTRAINT "credit_wallets_plan_balance_check" CHECK ("plan_balance" >= 0 AND "plan_balance" <= "balance");
-- Workspaces that got starting credits receive the free allowance every month from now on. Others never did and never will, or free credits could be farmed.
UPDATE "subscriptions" s SET "current_period_end" = GREATEST(s."current_period_start" + interval '1 month', now() + interval '1 day'), "anchor_day" = EXTRACT(DAY FROM s."current_period_start")
  WHERE EXISTS (SELECT 1 FROM "credit_transactions" t WHERE t."organization_id" = s."organization_id" AND t."type" = 'PROMOTIONAL_ALLOCATION' AND t."idempotency_key" LIKE 'signup:%');
UPDATE "credit_wallets" w SET "plan_balance" = LEAST(w."balance", p."monthly_millicredits") FROM "subscriptions" s JOIN "plans" p ON p."id" = s."plan_id"
  WHERE s."organization_id" = w."organization_id" AND s."current_period_end" IS NOT NULL;

CREATE TABLE "credit_packs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "millicredits" BIGINT NOT NULL,
  "price_lkr_cents" INTEGER,
  "price_usd_cents" INTEGER,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "credit_packs_pkey" PRIMARY KEY ("id")
);
-- Sizes only. Without a price they are not offered.
INSERT INTO "credit_packs" ("millicredits") VALUES (1000000), (5000000), (20000000);

CREATE TABLE "coupons" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "percent" INTEGER NOT NULL CHECK ("percent" BETWEEN 1 AND 90),
  "max_uses" INTEGER,
  "uses" INTEGER NOT NULL DEFAULT 0,
  "ends_at" TIMESTAMPTZ(3),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "coupons_code_key" ON "coupons"("code");

-- Who the invoices of a workspace are made out to. PayHere asks for all of it.
CREATE TABLE "billing_profiles" (
  "organization_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "city" TEXT NOT NULL,
  "country" TEXT NOT NULL,
  "tax_number" TEXT NOT NULL DEFAULT '',
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_profiles_pkey" PRIMARY KEY ("organization_id")
);

-- An order becomes an invoice with a number when it is paid, so the numbers have no gaps.
CREATE TABLE "invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "number" TEXT,
  "kind" "InvoiceKind" NOT NULL,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'OPEN',
  "gateway" "PaymentGateway" NOT NULL,
  "gateway_session_id" TEXT,
  "plan_id" UUID,
  "millicredits" BIGINT NOT NULL,
  "currency" TEXT NOT NULL CHECK ("currency" IN ('LKR', 'USD')),
  "list_cents" INTEGER NOT NULL,
  "coupon_code" TEXT,
  "total_cents" INTEGER NOT NULL CHECK ("total_cents" > 0),
  -- Prices include tax. This is the share.
  "tax_percent" NUMERIC(5,2) NOT NULL DEFAULT 0,
  "tax_cents" INTEGER NOT NULL DEFAULT 0,
  -- As both sides were on that day
  "buyer" JSONB NOT NULL,
  "seller" JSONB NOT NULL,
  "period_start" TIMESTAMPTZ(3),
  "period_end" TIMESTAMPTZ(3),
  -- Bank transfer: what the customer says about it
  "claimed_at" TIMESTAMPTZ(3),
  "claim_note" TEXT,
  "paid_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");
CREATE INDEX "invoices_organization_id_created_at_idx" ON "invoices"("organization_id", "created_at" DESC);
CREATE INDEX "invoices_open_idx" ON "invoices"("created_at") WHERE "status" = 'OPEN';

CREATE TABLE "payments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "invoice_id" UUID,
  "gateway" "PaymentGateway" NOT NULL,
  -- The gateway's own number. The same one is never counted twice.
  "gateway_payment_id" TEXT NOT NULL,
  "gateway_subscription_id" TEXT,
  "status" "PaymentStatus" NOT NULL,
  "currency" TEXT NOT NULL,
  "amount_cents" INTEGER NOT NULL,
  "method" TEXT NOT NULL DEFAULT '',
  "note" TEXT NOT NULL DEFAULT '',
  "decided_by_id" UUID,
  "paid_at" TIMESTAMPTZ(3) NOT NULL,
  "refunded_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payments_gateway_gateway_payment_id_key" ON "payments"("gateway", "gateway_payment_id");
CREATE INDEX "payments_organization_id_paid_at_idx" ON "payments"("organization_id", "paid_at" DESC);
CREATE INDEX "payments_paid_at_idx" ON "payments"("paid_at" DESC);

-- Everything a gateway reports is written down first and worked on afterwards, so a crash loses nothing.
CREATE TABLE "billing_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "gateway" "PaymentGateway" NOT NULL,
  "event_key" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "processed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "billing_events_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "billing_events_gateway_event_key_key" ON "billing_events"("gateway", "event_key");
CREATE INDEX "billing_events_open_idx" ON "billing_events"("created_at") WHERE "processed_at" IS NULL;

-- Agreements that have to end at the gateway. Tried again until they do, because until then the customer keeps paying.
CREATE TABLE "gateway_cancellations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "gateway" "PaymentGateway" NOT NULL,
  "gateway_subscription_id" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "done_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gateway_cancellations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gateway_cancellations_subscription_key" ON "gateway_cancellations"("gateway", "gateway_subscription_id");

CREATE TABLE "invoice_counters" ("year" INTEGER NOT NULL, "last" INTEGER NOT NULL, CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("year"));

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payments" ADD CONSTRAINT "payments_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['billing_profiles','invoices','payments','gateway_cancellations'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE', t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
  END LOOP;
  -- No policy: a workspace never sees these.
  FOREACH t IN ARRAY ARRAY['coupons','billing_events','invoice_counters'] LOOP EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t); END LOOP;
END $$;
-- Workspaces read. Only the billing service writes.
GRANT SELECT ON "invoices", "payments", "credit_packs" TO omniai_tenant;
GRANT SELECT, INSERT, UPDATE ON "billing_profiles" TO omniai_tenant;

-- What was invoiced stays as it was. A paid invoice can only be marked as refunded.
CREATE FUNCTION invoice_is_final() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'DELETE' THEN IF OLD.number IS NOT NULL THEN RAISE EXCEPTION 'a numbered invoice cannot be deleted'; END IF; RETURN OLD; END IF;
  IF OLD.number IS NOT NULL AND (to_jsonb(NEW) - 'status' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at') THEN RAISE EXCEPTION 'a numbered invoice cannot be changed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invoices_final BEFORE UPDATE OR DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION invoice_is_final();
