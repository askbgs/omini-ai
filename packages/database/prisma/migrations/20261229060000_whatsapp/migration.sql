CREATE TYPE "WaConnectionStatus" AS ENUM ('PENDING', 'CONNECTED', 'ERROR', 'DISCONNECTED');
CREATE TYPE "WaHandler" AS ENUM ('AI', 'PERSON');
CREATE TYPE "WaDirection" AS ENUM ('IN', 'OUT');
CREATE TYPE "WaAuthor" AS ENUM ('CUSTOMER', 'AI', 'PERSON', 'AUTO');
CREATE TYPE "WaStatus" AS ENUM ('RECEIVED', 'PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED');

CREATE TABLE "whatsapp_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "name" TEXT NOT NULL,
  "waba_id" TEXT NOT NULL,
  "app_id" TEXT NOT NULL,
  -- AES-256-GCM, tied to this row. Empty after disconnecting.
  "access_token" TEXT,
  "app_secret" TEXT,
  "verify_token" TEXT NOT NULL,
  "token_expires_at" TIMESTAMPTZ(3),
  "status" "WaConnectionStatus" NOT NULL DEFAULT 'PENDING',
  "last_error" TEXT,
  "last_webhook_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_connections_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "whatsapp_phone_numbers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "agent_id" UUID,
  "meta_id" TEXT NOT NULL,
  "display_number" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "quality" TEXT,
  "is_registered" BOOLEAN NOT NULL DEFAULT false,
  "settings" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_phone_numbers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "whatsapp_contacts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  -- Digits only. Missing for people who hide their number behind a WhatsApp username.
  "phone" TEXT,
  -- Meta's business-scoped user id
  "wa_user_id" TEXT,
  "username" TEXT,
  "name" TEXT NOT NULL,
  "email" TEXT,
  "notes" TEXT NOT NULL DEFAULT '',
  "tags" TEXT[] NOT NULL DEFAULT '{}',
  "opted_in_at" TIMESTAMPTZ(3),
  "opt_in_source" TEXT,
  "opted_out_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_contacts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "whatsapp_contacts_reachable" CHECK ("phone" IS NOT NULL OR "wa_user_id" IS NOT NULL)
);
CREATE TABLE "whatsapp_conversations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "number_id" UUID NOT NULL,
  "contact_id" UUID NOT NULL,
  "assigned_to_id" UUID,
  "handler" "WaHandler" NOT NULL DEFAULT 'PERSON',
  "is_closed" BOOLEAN NOT NULL DEFAULT false,
  "needs_person" BOOLEAN NOT NULL DEFAULT false,
  "unread" INTEGER NOT NULL DEFAULT 0,
  "preview" TEXT NOT NULL DEFAULT '',
  "last_customer_at" TIMESTAMPTZ(3),
  "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "away_sent_at" TIMESTAMPTZ(3),
  -- Customer messages stored up to this moment have been answered
  "answered_until" TIMESTAMPTZ(3),
  -- One reply at a time: held while the AI writes, and free again by itself if the process dies
  "busy_until" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_conversations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "whatsapp_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "direction" "WaDirection" NOT NULL,
  "author" "WaAuthor" NOT NULL,
  "user_id" UUID,
  "meta_id" TEXT,
  "kind" TEXT NOT NULL,
  "text" TEXT NOT NULL DEFAULT '',
  "media_id" TEXT,
  "media_key" TEXT,
  "media_type" TEXT,
  "media_name" TEXT,
  "media_size" INTEGER,
  "template_name" TEXT,
  "status" "WaStatus" NOT NULL,
  "error_code" INTEGER,
  "error_text" TEXT,
  "is_billable" BOOLEAN,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "whatsapp_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "meta_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "components" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id")
);
-- What Meta sent, kept until it is worked through and for a few days after, so nothing is lost when something breaks.
CREATE TABLE "whatsapp_webhook_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "connection_id" UUID NOT NULL,
  "hash" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "processed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "whatsapp_connections_id_organization_id_key" ON "whatsapp_connections"("id", "organization_id");
-- An account answers in one workspace at a time.
CREATE UNIQUE INDEX "whatsapp_connections_one_active" ON "whatsapp_connections"("waba_id") WHERE "status" <> 'DISCONNECTED';
CREATE INDEX "whatsapp_connections_organization_id_idx" ON "whatsapp_connections"("organization_id");
CREATE UNIQUE INDEX "whatsapp_phone_numbers_id_organization_id_key" ON "whatsapp_phone_numbers"("id", "organization_id");
CREATE UNIQUE INDEX "whatsapp_phone_numbers_connection_id_meta_id_key" ON "whatsapp_phone_numbers"("connection_id", "meta_id");
CREATE UNIQUE INDEX "whatsapp_contacts_id_organization_id_key" ON "whatsapp_contacts"("id", "organization_id");
CREATE UNIQUE INDEX "whatsapp_contacts_organization_id_phone_key" ON "whatsapp_contacts"("organization_id", "phone");
CREATE UNIQUE INDEX "whatsapp_contacts_organization_id_wa_user_id_key" ON "whatsapp_contacts"("organization_id", "wa_user_id");
CREATE UNIQUE INDEX "whatsapp_conversations_id_organization_id_key" ON "whatsapp_conversations"("id", "organization_id");
CREATE UNIQUE INDEX "whatsapp_conversations_number_id_contact_id_key" ON "whatsapp_conversations"("number_id", "contact_id");
CREATE INDEX "whatsapp_conversations_organization_id_last_message_at_idx" ON "whatsapp_conversations"("organization_id", "last_message_at" DESC);
CREATE UNIQUE INDEX "whatsapp_messages_organization_id_meta_id_key" ON "whatsapp_messages"("organization_id", "meta_id");
CREATE INDEX "whatsapp_messages_conversation_id_sent_at_idx" ON "whatsapp_messages"("conversation_id", "sent_at" DESC);
CREATE INDEX "whatsapp_messages_organization_id_sent_at_idx" ON "whatsapp_messages"("organization_id", "sent_at");
CREATE UNIQUE INDEX "whatsapp_templates_connection_id_meta_id_key" ON "whatsapp_templates"("connection_id", "meta_id");
CREATE UNIQUE INDEX "whatsapp_webhook_events_connection_id_hash_key" ON "whatsapp_webhook_events"("connection_id", "hash");
CREATE INDEX "whatsapp_webhook_events_processed_at_created_at_idx" ON "whatsapp_webhook_events"("processed_at", "created_at");

ALTER TABLE "whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "whatsapp_phone_numbers" ADD CONSTRAINT "whatsapp_phone_numbers_connection_id_fkey" FOREIGN KEY ("connection_id", "organization_id") REFERENCES "whatsapp_connections"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_phone_numbers" ADD CONSTRAINT "whatsapp_phone_numbers_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE SET NULL ("agent_id") ON UPDATE CASCADE;
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_number_id_fkey" FOREIGN KEY ("number_id", "organization_id") REFERENCES "whatsapp_phone_numbers"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_contact_id_fkey" FOREIGN KEY ("contact_id", "organization_id") REFERENCES "whatsapp_contacts"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id", "organization_id") REFERENCES "whatsapp_conversations"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "whatsapp_templates" ADD CONSTRAINT "whatsapp_templates_connection_id_fkey" FOREIGN KEY ("connection_id", "organization_id") REFERENCES "whatsapp_connections"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_webhook_events" ADD CONSTRAINT "whatsapp_webhook_events_connection_id_fkey" FOREIGN KEY ("connection_id", "organization_id") REFERENCES "whatsapp_connections"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['whatsapp_connections','whatsapp_phone_numbers','whatsapp_contacts','whatsapp_conversations','whatsapp_messages','whatsapp_templates','whatsapp_webhook_events'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO omniai_tenant', t);
  END LOOP;
END $$;

-- Files of deleted messages are removed from storage, like those of the media library.
CREATE FUNCTION whatsapp_message_trash() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN
  INSERT INTO public.storage_trash ("key") VALUES (OLD.media_key) ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
CREATE TRIGGER whatsapp_messages_trash AFTER DELETE ON "whatsapp_messages" FOR EACH ROW WHEN (OLD.media_key IS NOT NULL) EXECUTE FUNCTION whatsapp_message_trash();

INSERT INTO "permissions" ("key") VALUES ('whatsapp.use'), ('whatsapp.manage');
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'whatsapp.use' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN', 'MEMBER');
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'whatsapp.manage' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN');
