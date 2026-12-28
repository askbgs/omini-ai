ALTER TABLE "users" ADD COLUMN "chat_instructions" TEXT;

CREATE TYPE "ProviderKind" AS ENUM ('OPENROUTER');
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT');
CREATE TYPE "MessageStatus" AS ENUM ('STREAMING', 'COMPLETE', 'STOPPED', 'FAILED');
CREATE TYPE "AttachmentKind" AS ENUM ('DOCUMENT', 'IMAGE');
CREATE TYPE "ShareAccess" AS ENUM ('WORKSPACE', 'LINK');
CREATE TABLE "system_settings" (
  "key" TEXT NOT NULL,
  "value" JSONB NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);
CREATE TABLE "model_providers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" "ProviderKind" NOT NULL,
  "name" TEXT NOT NULL,
  "last_synced_at" TIMESTAMPTZ(3),
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "model_providers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "provider_credentials" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" UUID NOT NULL,
  "ciphertext" TEXT NOT NULL,
  "hint" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "provider_credentials_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ai_models" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" UUID NOT NULL,
  "external_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "context_window" INTEGER NOT NULL,
  "max_output_tokens" INTEGER,
  "input_usd_per_million" DECIMAL(14,6) NOT NULL,
  "output_usd_per_million" DECIMAL(14,6) NOT NULL,
  "vision" BOOLEAN NOT NULL DEFAULT false,
  "tools" BOOLEAN NOT NULL DEFAULT false,
  "structured_output" BOOLEAN NOT NULL DEFAULT false,
  "reasoning" BOOLEAN NOT NULL DEFAULT false,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "removed_at" TIMESTAMPTZ(3),
  "released_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "usage_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "module" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "status" "MessageStatus" NOT NULL,
  "error_code" TEXT,
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "cost_usd" DECIMAL(18,9) NOT NULL DEFAULT 0,
  "cost_exact" BOOLEAN NOT NULL DEFAULT true,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "first_token_ms" INTEGER,
  "duration_ms" INTEGER NOT NULL,
  "request_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "conversation_folders" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversation_folders_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "conversations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "folder_id" UUID,
  "model_id" UUID,
  "title" TEXT NOT NULL,
  "instructions" TEXT,
  "active_leaf_id" UUID,
  "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "conversation_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "parent_id" UUID,
  "role" "MessageRole" NOT NULL,
  "content" TEXT NOT NULL,
  "status" "MessageStatus" NOT NULL DEFAULT 'COMPLETE',
  "error_code" TEXT,
  "model_name" TEXT,
  "millicredits" BIGINT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversation_messages_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "conversation_attachments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "message_id" UUID,
  "kind" "AttachmentKind" NOT NULL,
  "name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "text" TEXT,
  "truncated" BOOLEAN NOT NULL DEFAULT false,
  "data" BYTEA,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversation_attachments_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "conversation_shares" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "leaf_id" UUID NOT NULL,
  "access" "ShareAccess" NOT NULL,
  "token_hash" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversation_shares_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "model_providers_kind_key" ON "model_providers"("kind");
CREATE UNIQUE INDEX "provider_credentials_provider_id_key" ON "provider_credentials"("provider_id");
CREATE UNIQUE INDEX "ai_models_provider_id_external_id_key" ON "ai_models"("provider_id", "external_id");
CREATE INDEX "usage_records_organization_id_created_at_idx" ON "usage_records"("organization_id", "created_at" DESC);
CREATE INDEX "usage_records_created_at_idx" ON "usage_records"("created_at" DESC);
CREATE INDEX "conversation_folders_organization_id_user_id_idx" ON "conversation_folders"("organization_id", "user_id");
CREATE INDEX "conversations_organization_id_user_id_last_message_at_idx" ON "conversations"("organization_id", "user_id", "last_message_at" DESC);
CREATE INDEX "conversation_messages_conversation_id_created_at_idx" ON "conversation_messages"("conversation_id", "created_at");
CREATE INDEX "conversation_attachments_message_id_idx" ON "conversation_attachments"("message_id");
CREATE UNIQUE INDEX "conversation_shares_conversation_id_key" ON "conversation_shares"("conversation_id");
CREATE UNIQUE INDEX "conversation_shares_token_hash_key" ON "conversation_shares"("token_hash");
ALTER TABLE "provider_credentials" ADD CONSTRAINT "provider_credentials_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "model_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "model_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "conversation_folders" ADD CONSTRAINT "conversation_folders_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_folders" ADD CONSTRAINT "conversation_folders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_folder_id_fkey" FOREIGN KEY ("folder_id") REFERENCES "conversation_folders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_attachments" ADD CONSTRAINT "conversation_attachments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_attachments" ADD CONSTRAINT "conversation_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "conversation_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_shares" ADD CONSTRAINT "conversation_shares_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one default model on the platform.
CREATE UNIQUE INDEX "ai_models_one_default" ON "ai_models"("is_default") WHERE "is_default";
-- One running reply per conversation, whatever the clients do.
CREATE UNIQUE INDEX "conversation_messages_one_streaming" ON "conversation_messages"("conversation_id") WHERE "status" = 'STREAMING';
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "conversation_messages"("id") ON DELETE CASCADE;
CREATE INDEX "conversation_messages_parent_id_idx" ON "conversation_messages"("parent_id");
-- Composite keys: a message, file or share cannot point into another tenant's conversation.
CREATE UNIQUE INDEX "conversations_id_org_key" ON "conversations"("id", "organization_id");
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_same_org" FOREIGN KEY ("conversation_id", "organization_id") REFERENCES "conversations"("id", "organization_id") ON DELETE CASCADE;
ALTER TABLE "conversation_shares" ADD CONSTRAINT "conversation_shares_same_org" FOREIGN KEY ("conversation_id", "organization_id") REFERENCES "conversations"("id", "organization_id") ON DELETE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['usage_records','conversation_folders','conversations','conversation_messages','conversation_attachments','conversation_shares'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT ON "usage_records" TO omniai_tenant;
GRANT SELECT, INSERT, UPDATE, DELETE ON "conversation_folders", "conversations", "conversation_messages", "conversation_attachments", "conversation_shares" TO omniai_tenant;
-- Tenants may see models, never provider credentials or platform settings.
GRANT SELECT ON "ai_models" TO omniai_tenant;


INSERT INTO "permissions" ("key") VALUES ('chat.use');
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT "id", 'chat.use' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN', 'MEMBER');

INSERT INTO "model_providers" ("kind", "name") VALUES ('OPENROUTER', 'OpenRouter');
