-- An agent that strangers may talk to, by link or on the website of the business.
CREATE TABLE "agent_shares" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "created_by_id" UUID,
  -- Stands in the public address. Not a secret, but not to be guessed either.
  "key" TEXT NOT NULL,
  "is_on" BOOLEAN NOT NULL DEFAULT true,
  "settings" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_shares_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "visitor_chats" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "share_id" UUID NOT NULL,
  -- The browser of the visitor keeps the token itself
  "token_hash" TEXT NOT NULL,
  -- Host of the website, 'preview' for the owner's own trial, empty for the link
  "source" TEXT NOT NULL DEFAULT '',
  "name" TEXT,
  "contact" TEXT,
  "note" TEXT,
  "needs_person" BOOLEAN NOT NULL DEFAULT false,
  "preview" TEXT NOT NULL DEFAULT '',
  "last_message_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "visitor_chats_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "visitor_messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "chat_id" UUID NOT NULL,
  "from_visitor" BOOLEAN NOT NULL,
  "text" TEXT NOT NULL,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  -- clock_timestamp, because a question and its answer must never share a moment
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "visitor_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "agent_shares_key_key" ON "agent_shares"("key");
CREATE UNIQUE INDEX "agent_shares_agent_id_key" ON "agent_shares"("agent_id");
CREATE UNIQUE INDEX "agent_shares_id_organization_id_key" ON "agent_shares"("id", "organization_id");
CREATE UNIQUE INDEX "visitor_chats_token_hash_key" ON "visitor_chats"("token_hash");
CREATE UNIQUE INDEX "visitor_chats_id_organization_id_key" ON "visitor_chats"("id", "organization_id");
CREATE INDEX "visitor_chats_share_id_last_message_at_idx" ON "visitor_chats"("share_id", "last_message_at" DESC);
CREATE INDEX "visitor_chats_last_message_at_idx" ON "visitor_chats"("last_message_at");
CREATE INDEX "visitor_messages_chat_id_created_at_idx" ON "visitor_messages"("chat_id", "created_at");
ALTER TABLE "agent_shares" ADD CONSTRAINT "agent_shares_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_shares" ADD CONSTRAINT "agent_shares_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "visitor_chats" ADD CONSTRAINT "visitor_chats_share_id_fkey" FOREIGN KEY ("share_id", "organization_id") REFERENCES "agent_shares"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "visitor_messages" ADD CONSTRAINT "visitor_messages_chat_id_fkey" FOREIGN KEY ("chat_id", "organization_id") REFERENCES "visitor_chats"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['agent_shares','visitor_chats','visitor_messages'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO omniai_tenant', t);
  END LOOP;
END $$;
