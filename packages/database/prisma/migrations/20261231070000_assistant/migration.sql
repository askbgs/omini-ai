CREATE TYPE "MemoryKind" AS ENUM ('PREFERENCE', 'WORK', 'PROJECT', 'FACT', 'SUMMARY');
CREATE TYPE "TaskPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH');
CREATE TYPE "ReminderRepeat" AS ENUM ('NONE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY');
CREATE TYPE "AccountPurpose" AS ENUM ('CALENDAR', 'EMAIL');
CREATE TYPE "AccountKind" AS ENUM ('GOOGLE', 'MICROSOFT', 'ICS');

-- An agent or a knowledge base with an owner is personal: it exists for that one member and leaves the workspace together with them.
ALTER TABLE "agents" ADD COLUMN "owner_id" UUID;
ALTER TABLE "knowledge_bases" ADD COLUMN "owner_id" UUID;
CREATE UNIQUE INDEX "agents_organization_id_owner_id_key" ON "agents"("organization_id", "owner_id");
CREATE UNIQUE INDEX "knowledge_bases_organization_id_owner_id_key" ON "knowledge_bases"("organization_id", "owner_id");
ALTER TABLE "agents" ADD CONSTRAINT "agents_owner_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "organization_members"("organization_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_bases" ADD CONSTRAINT "knowledge_bases_owner_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "organization_members"("organization_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "assistants" (
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Colombo',
  "language" TEXT NOT NULL DEFAULT 'auto',
  "about" TEXT NOT NULL DEFAULT '',
  -- Empty: the platform's default model
  "model_id" UUID,
  "web" BOOLEAN NOT NULL DEFAULT true,
  "knowledge_base_ids" UUID[] NOT NULL DEFAULT '{}',
  "max_credits" INTEGER NOT NULL DEFAULT 50,
  "remind_by_email" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "assistants_pkey" PRIMARY KEY ("organization_id", "user_id")
);
CREATE TABLE "personal_tasks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "notes" TEXT NOT NULL DEFAULT '',
  "project" TEXT NOT NULL DEFAULT '',
  "due_on" DATE,
  "priority" "TaskPriority" NOT NULL DEFAULT 'NORMAL',
  "done_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_tasks_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "reminders" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "task_id" UUID,
  "text" TEXT NOT NULL,
  "remind_at" TIMESTAMPTZ(3) NOT NULL,
  "repeat" "ReminderRepeat" NOT NULL DEFAULT 'NONE',
  -- The day of the month it was made for, so the 31st survives February
  "anchor_day" INTEGER NOT NULL DEFAULT 1,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_sent_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reminders_pkey" PRIMARY KEY ("id")
);
-- Only what the person wrote or agreed to is ever stored here.
CREATE TABLE "personal_memories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "kind" "MemoryKind" NOT NULL DEFAULT 'FACT',
  "content" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_memories_pkey" PRIMARY KEY ("id")
);
-- Calendars and mailboxes of one person. Workspace connections are in integration_connections.
CREATE TABLE "personal_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "purpose" "AccountPurpose" NOT NULL,
  "kind" "AccountKind" NOT NULL,
  "name" TEXT NOT NULL,
  "account" TEXT NOT NULL DEFAULT '',
  -- AES-256-GCM, tied to this row
  "secret" TEXT NOT NULL,
  "error_code" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_connections_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "assistant_routines" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "instructions" TEXT NOT NULL,
  "schedule" JSONB NOT NULL,
  "by_email" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "next_run_at" TIMESTAMPTZ(3),
  "failures" INTEGER NOT NULL DEFAULT 0,
  "error_code" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "assistant_routines_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "agent_executions" ADD COLUMN "routine_id" UUID;

CREATE INDEX "personal_tasks_organization_id_user_id_done_at_idx" ON "personal_tasks"("organization_id", "user_id", "done_at");
CREATE INDEX "reminders_organization_id_user_id_idx" ON "reminders"("organization_id", "user_id");
CREATE INDEX "reminders_due_idx" ON "reminders"("remind_at") WHERE "is_active";
CREATE INDEX "personal_memories_organization_id_user_id_idx" ON "personal_memories"("organization_id", "user_id");
CREATE UNIQUE INDEX "personal_connections_account_key" ON "personal_connections"("organization_id", "user_id", "purpose", "kind", "account");
CREATE INDEX "assistant_routines_organization_id_user_id_idx" ON "assistant_routines"("organization_id", "user_id");
CREATE INDEX "assistant_routines_due_idx" ON "assistant_routines"("next_run_at") WHERE "is_active";
CREATE INDEX "agent_executions_routine_id_idx" ON "agent_executions"("routine_id") WHERE "routine_id" IS NOT NULL;

ALTER TABLE "assistants" ADD CONSTRAINT "assistants_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assistants" ADD CONSTRAINT "assistants_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "personal_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_routine_id_fkey" FOREIGN KEY ("routine_id") REFERENCES "assistant_routines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Tied to the membership: whoever leaves a workspace takes everything personal out of it, keys to their mailbox included.
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['assistants','personal_tasks','reminders','personal_memories','personal_connections','assistant_routines'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id", "user_id") REFERENCES "organization_members"("organization_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_member_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO omniai_tenant', t);
  END LOOP;
END $$;

INSERT INTO "permissions" ("key") VALUES ('assistant.use');
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'assistant.use' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN', 'MEMBER');
