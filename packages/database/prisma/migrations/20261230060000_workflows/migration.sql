CREATE TYPE "WorkflowRunStatus" AS ENUM ('RUNNING', 'WAITING', 'COMPLETE', 'FAILED', 'STOPPED');
CREATE TYPE "WorkflowStepStatus" AS ENUM ('RUNNING', 'LOOPING', 'WAITING', 'COMPLETE', 'FAILED');
CREATE TYPE "ConnectionKind" AS ENUM ('GOOGLE', 'TELEGRAM', 'RESEND', 'POSTGRES', 'HTTP', 'N8N');

CREATE TABLE "integration_connections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "kind" "ConnectionKind" NOT NULL,
  "name" TEXT NOT NULL,
  -- What people recognise it by: an address, a bot name, a server. Never a secret.
  "account" TEXT NOT NULL DEFAULT '',
  -- AES-256-GCM, tied to this row
  "secret" TEXT NOT NULL,
  "services" TEXT[] NOT NULL DEFAULT '{}',
  "error_code" TEXT,
  "last_used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "workflows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "created_by_id" UUID,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  -- Nodes, lines and settings as one document. Published versions are separate rows and never change.
  "draft" JSONB NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "published_revision" INTEGER,
  "version" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT false,
  "trigger" TEXT,
  -- The secret part of the address of its form or webhook
  "public_token" TEXT NOT NULL,
  "next_run_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflows_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "workflow_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "number" INTEGER NOT NULL,
  "definition" JSONB NOT NULL,
  "published_by_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "workflow_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "workflow_id" UUID NOT NULL,
  "started_by_id" UUID,
  -- Empty for a test of the draft, which is then kept with the run
  "version" INTEGER,
  "definition" JSONB,
  "trigger" TEXT NOT NULL,
  "input" JSONB NOT NULL DEFAULT '{}',
  "status" "WorkflowRunStatus" NOT NULL DEFAULT 'RUNNING',
  "error_code" TEXT,
  "error_text" TEXT,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  -- The same message, form or minute never starts a workflow twice
  "dedupe_key" TEXT,
  "wake_at" TIMESTAMPTZ(3),
  -- Held by the process that works on it, and free again by itself if that process dies
  "busy_until" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(3),
  CONSTRAINT "workflow_runs_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "workflow_steps" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "node_id" TEXT NOT NULL,
  -- Which round of a loop. -1 outside of loops
  "iteration" INTEGER NOT NULL DEFAULT -1,
  "type" TEXT NOT NULL,
  "status" "WorkflowStepStatus" NOT NULL DEFAULT 'RUNNING',
  "handle" TEXT,
  "input" JSONB,
  "output" JSONB,
  "error_code" TEXT,
  "error_text" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "file_key" TEXT,
  "wake_at" TIMESTAMPTZ(3),
  "decided_by_id" UUID,
  "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(3),
  CONSTRAINT "workflow_steps_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "integration_connections_organization_id_idx" ON "integration_connections"("organization_id");
CREATE UNIQUE INDEX "workflows_id_organization_id_key" ON "workflows"("id", "organization_id");
CREATE UNIQUE INDEX "workflows_public_token_key" ON "workflows"("public_token");
CREATE INDEX "workflows_organization_id_updated_at_idx" ON "workflows"("organization_id", "updated_at" DESC);
CREATE INDEX "workflows_next_run_at_idx" ON "workflows"("next_run_at") WHERE "is_active" AND "next_run_at" IS NOT NULL;
CREATE UNIQUE INDEX "workflow_versions_workflow_id_number_key" ON "workflow_versions"("workflow_id", "number");
CREATE UNIQUE INDEX "workflow_runs_id_organization_id_key" ON "workflow_runs"("id", "organization_id");
CREATE UNIQUE INDEX "workflow_runs_workflow_id_dedupe_key_key" ON "workflow_runs"("workflow_id", "dedupe_key");
CREATE INDEX "workflow_runs_organization_id_created_at_idx" ON "workflow_runs"("organization_id", "created_at" DESC);
CREATE INDEX "workflow_runs_workflow_id_created_at_idx" ON "workflow_runs"("workflow_id", "created_at" DESC);
CREATE INDEX "workflow_runs_open_idx" ON "workflow_runs"("status", "wake_at") WHERE "status" IN ('RUNNING', 'WAITING');
CREATE UNIQUE INDEX "workflow_steps_run_id_node_id_iteration_key" ON "workflow_steps"("run_id", "node_id", "iteration");

ALTER TABLE "integration_connections" ADD CONSTRAINT "integration_connections_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflows" ADD CONSTRAINT "workflows_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_workflow_id_fkey" FOREIGN KEY ("workflow_id", "organization_id") REFERENCES "workflows"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_workflow_id_fkey" FOREIGN KEY ("workflow_id", "organization_id") REFERENCES "workflows"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "workflow_steps" ADD CONSTRAINT "workflow_steps_run_id_fkey" FOREIGN KEY ("run_id", "organization_id") REFERENCES "workflow_runs"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "workflow_steps" ADD CONSTRAINT "workflow_steps_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['integration_connections','workflows','workflow_versions','workflow_runs','workflow_steps'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO omniai_tenant', t);
  END LOOP;
END $$;

-- Documents a run made are removed from storage together with the run.
CREATE FUNCTION workflow_step_trash() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN
  INSERT INTO public.storage_trash ("key") VALUES (OLD.file_key) ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
CREATE TRIGGER workflow_steps_trash AFTER DELETE ON "workflow_steps" FOR EACH ROW WHEN (OLD.file_key IS NOT NULL) EXECUTE FUNCTION workflow_step_trash();

INSERT INTO "permissions" ("key") VALUES ('workflows.use'), ('workflows.manage'), ('integrations.manage');
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT "id", 'workflows.use' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN', 'MEMBER');
INSERT INTO "role_permissions" ("role_id", "permission_key") SELECT r."id", p.k FROM "roles" r CROSS JOIN (VALUES ('workflows.manage'), ('integrations.manage')) p(k) WHERE r."organization_id" IS NULL AND r."key" IN ('OWNER', 'ADMIN');
