-- Signing in with Google: the account's lasting number there. People who only use Google have no password.
ALTER TABLE "users" ADD COLUMN "google_id" TEXT;
CREATE UNIQUE INDEX "users_google_id_key" ON "users"("google_id");
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
