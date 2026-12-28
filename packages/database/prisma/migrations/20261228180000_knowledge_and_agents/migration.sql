CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE "DocumentSource" AS ENUM ('FILE', 'WEBSITE');
CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');
CREATE TYPE "Visibility" AS ENUM ('PRIVATE', 'WORKSPACE');
CREATE TYPE "RunStatus" AS ENUM ('RUNNING', 'WAITING_APPROVAL', 'COMPLETE', 'STOPPED', 'FAILED');
CREATE TYPE "StepStatus" AS ENUM ('RUNNING', 'WAITING_APPROVAL', 'COMPLETE', 'DENIED', 'FAILED');

CREATE TABLE "knowledge_bases" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "chunk_size" INTEGER NOT NULL DEFAULT 1500,
  "chunk_overlap" INTEGER NOT NULL DEFAULT 200,
  "embedding_model" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_bases_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "knowledge_documents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "knowledge_base_id" UUID NOT NULL,
  "created_by_id" UUID,
  "source" "DocumentSource" NOT NULL,
  "visibility" "Visibility" NOT NULL DEFAULT 'WORKSPACE',
  "name" TEXT NOT NULL,
  "url" TEXT,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL DEFAULT 0,
  "text" TEXT,
  "truncated" BOOLEAN NOT NULL DEFAULT false,
  "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
  "error_code" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "chunk_count" INTEGER NOT NULL DEFAULT 0,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "indexed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "knowledge_chunks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "knowledge_base_id" UUID NOT NULL,
  "document_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "location" TEXT,
  "content" TEXT NOT NULL,
  "embedding" vector NOT NULL,
  "words" TSVECTOR NOT NULL,
  CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "agents" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "avatar" TEXT NOT NULL,
  "visibility" "Visibility" NOT NULL DEFAULT 'PRIVATE',
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agents_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "agent_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "number" INTEGER NOT NULL,
  "config" JSONB NOT NULL,
  "created_by_name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_versions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "agent_executions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "thread_id" UUID NOT NULL,
  "parent_id" UUID,
  "version" INTEGER NOT NULL,
  "model_name" TEXT NOT NULL,
  "input" TEXT NOT NULL,
  "output" TEXT NOT NULL DEFAULT '',
  "sources" JSONB NOT NULL DEFAULT '[]',
  "state" JSONB,
  "status" "RunStatus" NOT NULL DEFAULT 'RUNNING',
  "error_code" TEXT,
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_executions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "agent_execution_steps" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "execution_id" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "tool" TEXT NOT NULL,
  "input" JSONB NOT NULL,
  "output" TEXT,
  "status" "StepStatus" NOT NULL DEFAULT 'RUNNING',
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_execution_steps_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "agent_memories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "agent_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_memories_pkey" PRIMARY KEY ("id")
);

-- Composite keys: a row can never point at a parent in another workspace.
CREATE UNIQUE INDEX "knowledge_bases_id_organization_id_key" ON "knowledge_bases"("id", "organization_id");
CREATE UNIQUE INDEX "knowledge_documents_id_organization_id_key" ON "knowledge_documents"("id", "organization_id");
CREATE UNIQUE INDEX "agents_id_organization_id_key" ON "agents"("id", "organization_id");
CREATE UNIQUE INDEX "agent_executions_id_organization_id_key" ON "agent_executions"("id", "organization_id");
CREATE UNIQUE INDEX "agent_versions_agent_id_number_key" ON "agent_versions"("agent_id", "number");
CREATE INDEX "knowledge_bases_organization_id_idx" ON "knowledge_bases"("organization_id");
CREATE INDEX "knowledge_documents_knowledge_base_id_created_at_idx" ON "knowledge_documents"("knowledge_base_id", "created_at" DESC);
CREATE INDEX "knowledge_documents_status_updated_at_idx" ON "knowledge_documents"("status", "updated_at");
-- Vectors are compared exactly, one knowledge base at a time. An approximate index would filter by tenant
-- after searching and could miss results; add one only if a single base grows past about 100,000 passages.
CREATE INDEX "knowledge_chunks_knowledge_base_id_idx" ON "knowledge_chunks"("knowledge_base_id");
CREATE UNIQUE INDEX "knowledge_chunks_document_id_position_key" ON "knowledge_chunks"("document_id", "position");
CREATE INDEX "knowledge_chunks_words_idx" ON "knowledge_chunks" USING GIN ("words");
CREATE INDEX "agents_organization_id_idx" ON "agents"("organization_id");
CREATE INDEX "agent_executions_agent_id_user_id_created_at_idx" ON "agent_executions"("agent_id", "user_id", "created_at" DESC);
CREATE INDEX "agent_executions_thread_id_created_at_idx" ON "agent_executions"("thread_id", "created_at");
CREATE INDEX "agent_executions_status_updated_at_idx" ON "agent_executions"("status", "updated_at");
CREATE UNIQUE INDEX "agent_execution_steps_execution_id_position_key" ON "agent_execution_steps"("execution_id", "position");
CREATE INDEX "agent_memories_agent_id_user_id_idx" ON "agent_memories"("agent_id", "user_id");

ALTER TABLE "knowledge_bases" ADD CONSTRAINT "knowledge_bases_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_bases" ADD CONSTRAINT "knowledge_bases_chunks" CHECK ("chunk_size" BETWEEN 300 AND 4000 AND "chunk_overlap" >= 0 AND "chunk_overlap" * 2 <= "chunk_size");
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_knowledge_base_id_fkey" FOREIGN KEY ("knowledge_base_id", "organization_id") REFERENCES "knowledge_bases"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_fkey" FOREIGN KEY ("document_id", "organization_id") REFERENCES "knowledge_documents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agents" ADD CONSTRAINT "agents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_versions" ADD CONSTRAINT "agent_versions_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_execution_steps" ADD CONSTRAINT "agent_execution_steps_execution_id_fkey" FOREIGN KEY ("execution_id", "organization_id") REFERENCES "agent_executions"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_agent_id_fkey" FOREIGN KEY ("agent_id", "organization_id") REFERENCES "agents"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Leaving the platform removes a person's runs and memories, and keeps what they built for the workspace.
ALTER TABLE "knowledge_bases" ADD CONSTRAINT "knowledge_bases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "agents" ADD CONSTRAINT "agents_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "agent_executions" ADD CONSTRAINT "agent_executions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['knowledge_bases','knowledge_documents','knowledge_chunks','agents','agent_versions','agent_executions','agent_execution_steps','agent_memories'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_bases", "knowledge_documents", "knowledge_chunks", "agents", "agent_executions", "agent_memories" TO omniai_tenant;
-- History: a version is never rewritten, a step is never deleted on its own.
GRANT SELECT, INSERT ON "agent_versions" TO omniai_tenant;
GRANT SELECT, INSERT, UPDATE ON "agent_execution_steps" TO omniai_tenant;

INSERT INTO "permissions" ("key") VALUES ('knowledge.use'), ('knowledge.manage'), ('agents.use'), ('agents.manage');
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT r."id", p."key" FROM "roles" r CROSS JOIN "permissions" p
WHERE r."organization_id" IS NULL AND (
  (p."key" IN ('knowledge.use', 'agents.use') AND r."key" IN ('OWNER', 'ADMIN', 'MEMBER')) OR
  (p."key" IN ('knowledge.manage', 'agents.manage') AND r."key" IN ('OWNER', 'ADMIN'))
);
