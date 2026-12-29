# OmniAI

One platform. Every AI. A multi-tenant AI workspace in English, Tamil and Sinhala.

**Status: phase 10 of 10.** Accounts, workspaces, credits, AI chat, knowledge bases, agents, the image and video studios, WhatsApp, workflows, integrations, the personal assistant, billing with PayHere, Paddle, Stripe and bank transfer, and the administration work.
What still has to be tried with real accounts is listed under Acceptance in [docs/TASKS.md](docs/TASKS.md).

## Run it locally

You need Node 22.12 or newer, pnpm 10 and Docker.

```sh
cp .env.example .env
docker compose up -d
pnpm install
pnpm build:packages
pnpm db:migrate
pnpm dev
```

Open http://localhost:3000. Emails are written to `.outbox/` instead of being sent; open the newest file for the link.

## Turn on AI chat

1. Put a value in `AI_ENCRYPTION_KEY` in `.env` (`openssl rand -base64 32`), and restart `pnpm dev`.
2. Sign up in the app and confirm your email, then make yourself the platform administrator: `pnpm admin:grant you@example.com`
3. Create a key at https://openrouter.ai/keys. In the app, open the account menu, choose **Administration**, then **AI and models**, and paste it.
   The key is tested, encrypted and saved, and models and prices load.
4. Review which models are switched on, the default model, and the margin.

To try the interface without a key, run `node tests/fake-openrouter.mjs` and set `OPENROUTER_BASE_URL=http://localhost:4555/api/v1`.
Any key of 10 or more characters then works, and replies are only echoes.

## Documents

| | |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | How it fits together, decisions, and open risks |
| [TASKS](docs/TASKS.md) | What is done and what comes next |
| [DEVELOPMENT](docs/DEVELOPMENT.md) | Tests, conventions, how to add a module |
| [DATABASE](docs/DATABASE.md) | Tables, tenant isolation, migrations |
| [API](docs/API.md) | Endpoints |
| [DEPLOYMENT](docs/DEPLOYMENT.md) | Railway, step by step |
| [OPERATIONS](docs/OPERATIONS.md) | Looking after the live platform: alerts, backups, restoring, releases, capacity |
