-- People can delete their account. Set for the moments until everything of theirs is gone; then the row itself goes.
ALTER TABLE "users" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
CREATE INDEX "users_deleted_at_idx" ON "users"("deleted_at") WHERE "deleted_at" IS NOT NULL;

-- A fingerprint of the address, so that deleting and signing up again does not bring the starting credits every time. Kept for a year.
CREATE TABLE "former_accounts" (
  "email_hash" TEXT NOT NULL,
  "deleted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT "former_accounts_pkey" PRIMARY KEY ("email_hash")
);

-- The activity log still cannot be rewritten or shortened. Personal details may only be taken out of an entry: a name, an address, or a value replaced by "…".
CREATE FUNCTION audit_logs_only_forget() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - 'actor_name' - 'ip_address' - 'metadata') = (to_jsonb(OLD) - 'actor_name' - 'ip_address' - 'metadata')
    AND (NEW.actor_name IS NULL OR NEW.actor_name IS NOT DISTINCT FROM OLD.actor_name)
    AND (NEW.ip_address IS NULL OR NEW.ip_address IS NOT DISTINCT FROM OLD.ip_address)
    AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(NEW.metadata) k) IS NOT DISTINCT FROM (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(OLD.metadata) k)
    AND NOT EXISTS (SELECT 1 FROM jsonb_each(NEW.metadata) n WHERE n.value IS DISTINCT FROM OLD.metadata -> n.key AND n.value <> '"…"'::jsonb)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
DROP TRIGGER "audit_logs_no_update" ON "audit_logs";
CREATE TRIGGER "audit_logs_no_update" BEFORE UPDATE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION audit_logs_only_forget();

-- A paid invoice stays as it is, but may forget which account ordered it.
CREATE OR REPLACE FUNCTION invoice_is_final() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'DELETE' THEN IF OLD.number IS NOT NULL THEN RAISE EXCEPTION 'a numbered invoice cannot be deleted'; END IF; RETURN OLD; END IF;
  IF OLD.number IS NOT NULL AND ((to_jsonb(NEW) - 'status' - 'updated_at' - 'created_by_id') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at' - 'created_by_id')
    OR (NEW.created_by_id IS NOT NULL AND NEW.created_by_id IS DISTINCT FROM OLD.created_by_id)) THEN RAISE EXCEPTION 'a numbered invoice cannot be changed'; END IF;
  RETURN NEW;
END $$;
