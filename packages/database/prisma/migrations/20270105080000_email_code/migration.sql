-- An email address is now confirmed with a code of six digits instead of a link. A code is short, so tries are counted.
ALTER TABLE "verification_tokens" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
-- Links that were sent before do not work any more.
UPDATE "verification_tokens" SET "consumed_at" = now() WHERE "purpose" = 'EMAIL_VERIFICATION' AND "consumed_at" IS NULL;
