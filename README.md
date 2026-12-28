# OmniAI

One platform. Every AI. A multi-tenant AI workspace in English, Tamil and Sinhala.

**Status: phase 1 of 10 (foundation).** Accounts, workspaces, roles, the credit ledger and the app shell work.
The AI modules are not built yet, and the app says so on their pages. See [docs/TASKS.md](docs/TASKS.md).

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

## Documents

| | |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | How it fits together, decisions, and open risks |
| [TASKS](docs/TASKS.md) | What is done and what comes next |
| [DEVELOPMENT](docs/DEVELOPMENT.md) | Tests, conventions, how to add a module |
| [DATABASE](docs/DATABASE.md) | Tables, tenant isolation, migrations |
| [API](docs/API.md) | Endpoints |
| [DEPLOYMENT](docs/DEPLOYMENT.md) | Railway, step by step |
