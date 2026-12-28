# Deploying to Railway

Not deployed yet. The packaged API was started in production mode and migrated an empty database, but the Docker images
themselves have not been built, because the build machine had no Docker. Expect to check the first build log.

## Services

Create one project from the GitHub repository with:

1. **PostgreSQL**, the standard Railway database. Its image already includes pgvector, which phase 3 needs.
2. **Redis**, with the eviction policy `noeviction`.
3. **omniai-api**, **omniai-worker** and **omniai-web**, all from the same repository with root directory `/`. In each service's
   settings, set the config file path to `/infrastructure/railway/api.json`, `worker.json` or `web.json`.

Give a public domain to **omniai-web only**. Never expose the API: it trusts the client address that the web service forwards.

## Variables

| Variable | api | worker | web |
|---|---|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` | same | |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` | same | |
| `APP_URL` | `https://${{omniai-web.RAILWAY_PUBLIC_DOMAIN}}` | same | |
| `EMAIL_TRANSPORT` | `resend` | `resend` | |
| `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM` | from Resend | same | |
| `AI_ENCRYPTION_KEY` | `openssl rand -base64 32` | same value | |
| `PORT` | `4000` | `4001` | `3000` |
| `API_INTERNAL_URL` | | | `http://omniai-api.railway.internal:4000` |

To start without email, set `EMAIL_TRANSPORT=disabled`. Sign-up works, invitation links are shared by hand, and password
reset is unavailable. Starting credits are then granted without confirming the address, so do not open registration to the
public in this mode.

## Each release

The API runs migrations before it starts (`preDeployCommand`); if one fails, the old version keeps running. Read new
migrations before merging. Back up the database before any that drops or rewrites data.

## After the first deploy

To become the platform administrator, sign up on the live site, then run this SQL against the Railway database:
`UPDATE users SET platform_role = 'ADMIN' WHERE email = 'you@example.com';`
Or use `pnpm admin:grant` from your computer. Railway databases are private by default, so that needs Public Access (service Settings,
Networking), which creates `DATABASE_PUBLIC_URL`. Remove Public Access afterwards. Then add the OpenRouter key under
**AI settings (platform)**. Set a spending limit on that key at OpenRouter as a last line of defence.

Checks:

1. `https://<web>/login` loads, and signing up sends an email.
2. In the API log, a request shows your own IP address in the audit log (`select ip_address from audit_logs`). If every entry has
   the same address, adjust `TRUST_PROXY_HOPS`.
3. The worker log shows `maintenance done` within an hour.
4. A chat reply appears word by word, not all at once. If it arrives in one piece, something in front is buffering it.
5. Turn on scheduled backups for Postgres, and keep `AI_ENCRYPTION_KEY` in a password manager.
