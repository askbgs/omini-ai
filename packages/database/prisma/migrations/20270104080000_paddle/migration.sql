-- Paddle as a further way to pay. Only adds; nothing that exists is changed.
ALTER TYPE "PaymentGateway" ADD VALUE IF NOT EXISTS 'PADDLE' BEFORE 'MANUAL';

-- Paddle looks at refunds itself, so the money and the credits go back only when it has agreed.
ALTER TABLE "payments"
  ADD COLUMN "refund_asked_at" TIMESTAMPTZ(3),
  ADD COLUMN "refund_takes_credits" BOOLEAN;
