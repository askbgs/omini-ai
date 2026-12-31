# Deploying to Railway

Live since 28 December 2026 at https://omniai-web-production.up.railway.app (Railway project `omniai`, Singapore). It was set up through
Railway's API, not with the file below, so run `railway config plan` and read it before the first `apply`.

`.railway/railway.ts` describes the whole project: Postgres, Redis, API, worker and web, with their variables. (Railway's older
`railway.json` files are deprecated and new services cannot use them.)

## First deploy

1. Push this repository to GitHub, and allow Railway's GitHub app to read it.
2. Check that `REPO` at the top of `.railway/railway.ts` is your repository.
3. Run, in the repository folder:

   ```sh
   pnpm install
   npm install -g @railway/cli
   railway login
   railway init --name omniai
   railway config plan
   railway config apply
   railway domain --service omniai-web --port 3000
   ```

4. The API and worker need the web address, so restart them once it exists:

   ```sh
   railway redeploy --service omniai-api --yes
   railway redeploy --service omniai-worker --yes
   ```

   If a service has no successful build yet, add `--from-source`.
5. Set `AI_ENCRYPTION_KEY` on omniai-api (`openssl rand -base64 32`), and on omniai-worker as `${{omniai-api.AI_ENCRYPTION_KEY}}`. Keep a copy in a
   password manager: without it, a saved OpenRouter key cannot be read.

Only omniai-web gets a public domain. Never expose the API: it trusts the client address that the web service forwards.

`apply` owns the variables listed in the file. A variable added only in the dashboard is removed by the next `apply`, unless its name is in
`variables.ignore` at the bottom of the file.

## Your own domain

1. Add it to omniai-web in Railway (*Settings, Networking*) and create the records that Railway shows. `www` is a domain of its own there.
2. Set `APP_URL` to the new address, with https and without a slash at the end, on **omniai-api, omniai-worker and omniai-web**. Until then signing in
   answers "This request did not come from OmniAI", because writes are only accepted from `APP_URL`. The old Railway address then leads to the new one.
3. Register the address again where others call it: **New keys** for WhatsApp, the redirect addresses at Google and Microsoft, and the Stripe key once more.

On a bare domain Railway can keep showing "requires update" when the DNS provider turns the CNAME into an address. If the site opens with a valid certificate, it is fine.

## Email

The file starts with `EMAIL_TRANSPORT = 'disabled'`: sign-up works, invitation links are shared by hand, password reset is
unavailable, and starting credits are granted without confirming the address. Do not open registration to the public in this mode.

The easy way to turn email on: log in as a platform administrator, open **AI settings → Email**, paste a Resend key and a sender address on a
domain verified in Resend, and send the test. The key is encrypted with `AI_ENCRYPTION_KEY`, which both omniai-api and omniai-worker need.
From then on **everybody has to confirm their address** with a six-digit code before anything opens, people with an old account too. While email is off
or in test mode nobody could receive a code, so nobody is asked. An administrator can always open the email page, and can confirm a person by hand under *Users*.

These settings win over the variables below and take effect at once. With the sender `onboarding@resend.dev` only the owner of the Resend
account can be reached, so OmniAI keeps treating email as off for customers.

To do it with variables instead, set `EMAIL_PROVIDER_API_KEY` and `EMAIL_FROM` (from Resend) on omniai-api and omniai-worker in the dashboard, change
`EMAIL_TRANSPORT` to `'resend'` in the file, and run `railway config apply`.

## File storage

The studios need private S3 storage. In the project, a Railway bucket named `media` holds the files. omniai-api and omniai-worker read it through:

| Variable | Value |
|---|---|
| `S3_ENDPOINT` | `${{media.ENDPOINT}}` |
| `S3_BUCKET` | `${{media.BUCKET}}` |
| `S3_ACCESS_KEY_ID` | `${{media.ACCESS_KEY_ID}}` |
| `S3_SECRET_ACCESS_KEY` | `${{media.SECRET_ACCESS_KEY}}` |
| `S3_REGION` | `${{media.REGION}}` |

omniai-web needs `MEDIA_ORIGIN`, the address the signed links start with (scheme and host, no path), so that the page's security policy lets the browser
load them. Set `S3_PATH_STYLE=true` if the storage puts the bucket name in the path instead of the host name; then `MEDIA_ORIGIN` is the endpoint itself.
Without these variables the studios say that storage is not set up, and everything else works. Cloudflare R2 works too.

## WhatsApp

Needs no variables, only `AI_ENCRYPTION_KEY` on omniai-api and a public https address in `APP_URL`, because Meta calls
`APP_URL/api/v1/whatsapp/webhook/<id>`. If the address changes, every workspace has to press **New keys** once, which registers the new one.

## Workflows, forms and integrations

Need no variables, only `AI_ENCRYPTION_KEY` on omniai-api. Documents that workflows make also need the storage. Forms live at `APP_URL/f/<code>`,
webhooks at `APP_URL/api/v1/hooks/<code>`. For Google, a platform administrator enters an OAuth client under **Administration → Google**; the page
lists the steps and the redirect address. If `APP_URL` changes, add the new redirect addresses at Google.

**Sign in with Google** uses the same client and is off at first. Add the second redirect address, `APP_URL/api/v1/auth/google/callback`, publish the app at Google under
*Audience*, then turn it on under **Administration → Google**. This needs no review by Google.

**Google Search.** Open [Search Console](https://search.google.com/search-console), add the domain, enter the TXT record it shows at your DNS provider, and
submit `APP_URL/sitemap.xml` under *Sitemaps*. Pages usually appear after some days.

## Personal assistant

Tasks, reminders, memory, scheduled tasks, voice and calendar links work at once. Voice runs on the API service itself (TinyASR; `api.Dockerfile`
fetches 120 MB of fixed, checksummed files with `scripts/fetch-speech.mjs`) and needs no key. While people speak it adds up to 400 MB of memory. The model is chosen under
Administration → AI. For Google Calendar and Gmail, switch on the Google Calendar API and the Gmail API in the project entered under Administration →
Google (the redirect address stays the same). For Outlook, enter an app under Administration → Microsoft; the page lists the steps.

## Billing

No new variables. Keys are entered in the app under **Platform settings, Payment set-up**, tested, and stored encrypted with `AI_ENCRYPTION_KEY`.

1. **Prices**: *Billing* tab. Plans and credit sizes without a price are not sold.
2. **PayHere**: start with a sandbox account. Add the domain under *Integrations*, create an API key with *Automated Charging API* and `*` as its allowed domain. For the live account,
   PayHere has to approve the business and allow the domain **and the server's address** for the Merchant API. On Railway the api service needs
   [static outbound IPs](https://docs.railway.com/networking/static-outbound-ips) for that. Without the Merchant API the key test fails and nothing is saved, because plans could not be cancelled.
3. **Paddle** (US dollars, open to sellers in Sri Lanka): create an API key with the permissions listed on the page and paste it. The payment page `/pay`, the webhook and the
   browser token are set up by themselves. Start with a sandbox key. For a live account, Paddle checks you and your website: it must show prices, terms, a refund policy and a
   privacy policy. Read its acceptable use policy first; it has special rules for AI products, above all for pictures of people. Fee: 5% + $0.50 per payment.
4. **Stripe**: paste the secret key; the webhook is registered by itself. Save the customer portal settings once in Stripe.
5. **Bank transfer**: enter the account. Transfers to confirm appear under *Payments*, and administrators get a notification.
6. Buy something yourself in test mode, cancel it, and refund it before you switch to live keys.

`APP_URL` must be the public address: gateways send their messages there.

## Without the CLI

Create Postgres, Redis and three services from the repository in the dashboard, and set on each service:

| | omniai-api | omniai-worker | omniai-web |
|---|---|---|---|
| Variable `RAILWAY_DOCKERFILE_PATH` | `infrastructure/docker/api.Dockerfile` | `infrastructure/docker/worker.Dockerfile` | `infrastructure/docker/web.Dockerfile` |
| Pre-deploy command | `node node_modules/@omniai/database/dist/migrate-cli.js` | | |
| Healthcheck path | `/health/ready` | `/` | `/login` |

Leave the root directory empty, and copy the other variables from `.railway/railway.ts`.

## Backups, alerts and restoring

See [OPERATIONS](OPERATIONS.md). Backups need file storage and `AI_ENCRYPTION_KEY`, nothing else.

## Each release

The API runs migrations before it starts (`preDeployCommand`); if one fails, the old version keeps running. Read new
migrations before merging. Back up the database before any that drops or rewrites data.

## After the first deploy

To become the platform administrator, sign up on the live site, then run this SQL against the Railway database:
`UPDATE users SET platform_role = 'ADMIN' WHERE email = 'you@example.com';`
Or use `pnpm admin:grant` from your computer. Railway databases are private by default, so that needs Public Access (service Settings,
Networking), which creates `DATABASE_PUBLIC_URL`. Remove Public Access afterwards. Then add the OpenRouter key under
**Administration, AI and models**. Set a spending limit on that key at OpenRouter as a last line of defence.

Then secure the administration: turn on two-step login under Settings, Security, and keep the recovery codes away from your phone. After that,
**Administration, General** can demand it from all staff. If phone and codes are both lost, run `pnpm admin:reset-two-step you@example.com`
with the production `DATABASE_URL`. `AI_ENCRYPTION_KEY` also protects the two-step secrets, so losing or changing it locks out everyone who uses them.

Checks:

1. `https://<web>/login` loads, and signing up sends an email.
2. In the API log, a request shows your own IP address in the audit log (`select ip_address from audit_logs`). If every entry has
   the same address, adjust `TRUST_PROXY_HOPS`.
3. The worker log shows `maintenance done` within an hour.
4. A chat reply appears word by word, not all at once. If it arrives in one piece, something in front is buffering it.
5. Turn on scheduled backups for Postgres, and keep `AI_ENCRYPTION_KEY` in a password manager.
