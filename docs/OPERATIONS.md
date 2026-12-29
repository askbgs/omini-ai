# Running OmniAI

For whoever looks after the live platform. Setting it up for the first time is in [DEPLOYMENT](DEPLOYMENT.md).

## Every week

1. **Administration, Overview.** The list "To do" should be empty.
2. **Administration, Health.** "Everything works", and the last backup is from last night.
3. **Administration, Errors.** Open what is there, fix it or mark it as solved. A solved error that happens again comes back by itself.
4. The credit at OpenRouter, and the bill of Railway.

## What watches by itself

The API looks once a minute. When something is wrong it tells every administrator at the bell, and by email if email is set up. It tells them again when it is over.

| Message | When | What to do |
|---|---|---|
| Background work stands still | No worker, or something waits longer than five minutes, for two minutes | Railway, `omniai-worker`: read the log, restart. Waiting work is not lost |
| Many requests fail | 10 or more server errors in about 15 minutes, and 5% of all | Errors shows the reason. If it began with a release, roll back (below) |
| The AI service fails | 5 or more AI requests in 20 minutes, and half of them | The reason is in the message. Usually the credit at OpenRouter, or its [status](https://status.openrouter.ai) |
| A credit balance does not add up | Hourly for wallets that moved, daily for all | Must never happen. Look for the cause first. `credit_transactions` is the truth, the wallet only its sum |
| The last backup is too old | More than 26 hours | Health shows the message of the last attempt |
| Database connections | 80% in use for three minutes | Restart the API. Every copy of it uses up to 10 |

New kinds of errors are reported together, at most every 15 minutes. Errors in browsers are only listed, because extensions and old phones cause many.

### Watching from outside

If the API or the database is down, nothing inside can report it. Let a free service such as UptimeRobot open
`https://<your domain>/api/v1/status` every five minutes. It answers 200 when web, API, database, Redis and worker all work, and 503 otherwise.

## Backups

Every night at 2:00 (Sri Lanka) the worker saves the whole database to the file storage, encrypted with a key made from `AI_ENCRYPTION_KEY`, reads it back and
counts the tables. Fourteen days are kept, and the first backup of each month for six months. `pnpm db:backup` makes one at once.

**Keep a copy of `AI_ENCRYPTION_KEY` outside Railway**, for example in a password manager. Without it no backup can be opened.

Not in the backup: pictures and videos (they are only in the storage), and what is in Redis (waiting work, rate limits). Backup and storage are in the same
Railway account, so download one now and then. Railway's own volume backups (Pro plan) are a good second kind.

### Restoring

Never into the live database. Always into a new one, then switch over.

1. In Railway, add a new PostgreSQL to the project and give it Public Access for a moment.
2. On your computer, with `S3_…`, `AI_ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL` and `APP_URL` of production in `.env`, and PostgreSQL 18's client programs installed:
   `pnpm build:packages && pnpm --filter @omniai/worker build && pnpm db:restore 2026-12-29 "<public address of the new database>"`
   It refuses a database that already holds something, and a file that is damaged.
3. Set `DATABASE_URL` of `omniai-api` and `omniai-worker` to the new database, and take Public Access away.
   Accounts that were deleted since the backup are back. Look for `user.deleted` in the newest log you still have, and delete them again.
4. Payments since the backup are not lost: PayHere, Paddle and Stripe are asked about them again. Compare the last day in **Payments** by hand.

Practise this once before customers pay, and once a year.

## Releases

Pushing to `main` starts the tests on GitHub and the deployment on Railway. To make Railway wait for the tests, switch on **Wait for CI** in the settings (Source) of all three services.

To go back: Railway, service, Deployments, the last good one, **Rollback**, for all three services. Migrations only add things, so an older version works with a newer database.
If a migration ever has to remove something, that goes in a release of its own, after the code no longer uses it.

## Following one request

Every answer carries `x-request-id`. The same number is in the logs of the API and of the work it started, in the activity log, and with the error in **Errors**.
In Railway, search the logs for it. Names, addresses, passwords and keys are taken out of errors before they are written.

## How much it can take

Measured on 29 December 2026 with a year of invented data (500 workspaces, 1,000 people, 3.4 million rows, 1.4 GB), everything together on one computer with two processor cores:

- One page alone, largest workspace: nearly all within 50 ms. Slowest: searching 5,000 chats for a word that is not there (0.5 s), and the platform's usage over 90 days (0.4 s).
- 50 people without a pause: about 270 answers a second, 95% within 0.3 s, none failed. 200 people: about 300 a second, 95% within 1 s, none failed.
- A backup of that database takes 37 seconds.

This says how fast OmniAI itself is, not the AI models, and Railway's machines differ. Repeat it with `tests/load/run.mjs` (how is written at its top).

When it gets slow: more copies of `omniai-api` and `omniai-web` first (Settings, Scale), they are made for that. Then more copies of the worker or a higher
`WORKER_CONCURRENCY`. Then a larger database.

## Keys

| | If it is lost | If it was seen by others |
|---|---|---|
| `AI_ENCRYPTION_KEY` | Saved keys and connections have to be entered again, two-step logins reset, backups are lost | There is no automatic change. Make a new one, enter all keys again, reset two-step logins, make a backup |
| OpenRouter key | Make a new one and save it under AI and models | Delete it at OpenRouter first |
| PayHere, Paddle, Stripe, Resend, WhatsApp, Google, Microsoft | The same, on their pages | The same |
