-- What went wrong, one row for each kind of error, however often it happens. Cleaned of personal data before it is written.
CREATE TABLE "error_groups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "fingerprint" TEXT NOT NULL,
  "service" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "stack" TEXT,
  "place" TEXT,
  "request_id" TEXT,
  "count" INTEGER NOT NULL DEFAULT 1,
  "first_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notified_at" TIMESTAMPTZ(3),
  "resolved_at" TIMESTAMPTZ(3),
  CONSTRAINT "error_groups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "error_groups_fingerprint_key" ON "error_groups"("fingerprint");
CREATE INDEX "error_groups_last_seen_idx" ON "error_groups"("last_seen" DESC);

-- Trouble that the platform noticed by itself, from its beginning to its end.
CREATE TABLE "incidents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "what" TEXT NOT NULL,
  "detail" JSONB NOT NULL DEFAULT '{}',
  "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMPTZ(3),
  CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "incidents_opened_at_idx" ON "incidents"("opened_at" DESC);
CREATE UNIQUE INDEX "incidents_one_open" ON "incidents"("what") WHERE "closed_at" IS NULL;

-- No grants to the tenant role: these two belong to the platform alone.
