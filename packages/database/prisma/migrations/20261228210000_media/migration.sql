CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'VIDEO');
CREATE TYPE "MediaOrigin" AS ENUM ('GENERATED', 'UPLOAD');
CREATE TYPE "GenerationStatus" AS ENUM ('QUEUED', 'SUBMITTING', 'RUNNING', 'COMPLETE', 'FAILED', 'CANCELLED');

CREATE TABLE "media_models" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider_id" UUID NOT NULL,
  "external_id" TEXT NOT NULL,
  "kind" "MediaKind" NOT NULL,
  "name" TEXT NOT NULL,
  "capabilities" JSONB NOT NULL,
  "pricing" JSONB NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "removed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_models_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "media_generations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "kind" "MediaKind" NOT NULL,
  "model_id" UUID,
  "model_name" TEXT NOT NULL,
  "prompt" TEXT NOT NULL,
  "params" JSONB NOT NULL,
  "status" "GenerationStatus" NOT NULL DEFAULT 'QUEUED',
  "error_code" TEXT,
  "provider_job_id" TEXT,
  "reservation_id" UUID,
  "estimate" BIGINT NOT NULL,
  "millicredits" BIGINT NOT NULL DEFAULT 0,
  "request_id" TEXT NOT NULL,
  "submitted_at" TIMESTAMPTZ(3),
  "finished_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_generations_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "media_folders" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_folders_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "media_assets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "generation_id" UUID,
  "folder_id" UUID,
  "kind" "MediaKind" NOT NULL,
  "origin" "MediaOrigin" NOT NULL,
  "name" TEXT NOT NULL,
  "storage_key" TEXT NOT NULL,
  "thumbnail_key" TEXT,
  "mime_type" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "is_favorite" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "media_characters" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "asset_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_characters_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "storyboards" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "idea" TEXT NOT NULL,
  "scenes" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storyboards_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "storage_trash" (
  "key" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "storage_trash_pkey" PRIMARY KEY ("key")
);

CREATE UNIQUE INDEX "media_models_provider_id_external_id_kind_key" ON "media_models"("provider_id", "external_id", "kind");
CREATE UNIQUE INDEX "media_models_one_default" ON "media_models"("kind") WHERE "is_default";
CREATE UNIQUE INDEX "media_generations_id_organization_id_key" ON "media_generations"("id", "organization_id");
CREATE INDEX "media_generations_organization_id_user_id_kind_created_at_idx" ON "media_generations"("organization_id", "user_id", "kind", "created_at" DESC);
CREATE INDEX "media_generations_status_updated_at_idx" ON "media_generations"("status", "updated_at");
CREATE INDEX "media_folders_organization_id_user_id_idx" ON "media_folders"("organization_id", "user_id");
CREATE UNIQUE INDEX "media_folders_id_organization_id_key" ON "media_folders"("id", "organization_id");
CREATE UNIQUE INDEX "media_assets_id_organization_id_key" ON "media_assets"("id", "organization_id");
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets"("storage_key");
CREATE INDEX "media_assets_organization_id_user_id_created_at_idx" ON "media_assets"("organization_id", "user_id", "created_at" DESC);
CREATE INDEX "media_assets_generation_id_idx" ON "media_assets"("generation_id");
CREATE INDEX "media_characters_organization_id_user_id_idx" ON "media_characters"("organization_id", "user_id");
CREATE INDEX "storyboards_organization_id_user_id_idx" ON "storyboards"("organization_id", "user_id");

ALTER TABLE "media_models" ADD CONSTRAINT "media_models_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "model_providers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "media_generations" ADD CONSTRAINT "media_generations_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "media_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Deleting a history entry keeps the pictures. The column list keeps the workspace id untouched.
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_generation_id_fkey" FOREIGN KEY ("generation_id", "organization_id") REFERENCES "media_generations"("id", "organization_id") ON DELETE SET NULL ("generation_id") ON UPDATE CASCADE;
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_folder_id_fkey" FOREIGN KEY ("folder_id", "organization_id") REFERENCES "media_folders"("id", "organization_id") ON DELETE SET NULL ("folder_id") ON UPDATE CASCADE;
ALTER TABLE "media_characters" ADD CONSTRAINT "media_characters_asset_id_fkey" FOREIGN KEY ("asset_id", "organization_id") REFERENCES "media_assets"("id", "organization_id") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['media_generations','media_folders','media_assets','media_characters','storyboards'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_organization_id_fkey');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE', t, t || '_user_id_fkey');
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO omniai_tenant USING ("organization_id" = omniai_current_org()) WITH CHECK ("organization_id" = omniai_current_org())', t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON "media_generations", "media_folders", "media_assets", "media_characters", "storyboards" TO omniai_tenant;
GRANT SELECT ON "media_models" TO omniai_tenant;

-- However a row disappears (a click, a deleted account, a removed workspace), its files are noted for removal.
CREATE FUNCTION media_asset_trash() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$ BEGIN
  INSERT INTO public.storage_trash ("key") SELECT k FROM unnest(ARRAY[OLD.storage_key, OLD.thumbnail_key]) k WHERE k IS NOT NULL ON CONFLICT DO NOTHING;
  RETURN OLD;
END $$;
CREATE TRIGGER media_assets_trash AFTER DELETE ON "media_assets" FOR EACH ROW EXECUTE FUNCTION media_asset_trash();

INSERT INTO "permissions" ("key") VALUES ('media.use');
INSERT INTO "role_permissions" ("role_id", "permission_key")
SELECT "id", 'media.use' FROM "roles" WHERE "organization_id" IS NULL AND "key" IN ('OWNER', 'ADMIN', 'MEMBER');
