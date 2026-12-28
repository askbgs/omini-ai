# Working on OmniAI

Read docs/TASKS.md for the current phase, and docs/ARCHITECTURE.md before structural changes. Build one phase at a time.

- Workspace data goes through `db.tenant(orgId, tx => …)`. `db.system` skips row-level security: sign-in and pre-tenant flows only.
- A new table with `organization_id` needs RLS, a policy and grants in the same migration. A test fails without RLS.
- Credits change only through `CreditsService`: `reserve`, then `settle` or `release`, each with an idempotency key.
- Never edit an applied migration. Add a new folder in `packages/database/prisma/migrations` and update `schema.prisma` to match.
- Input is validated with Zod schemas in `packages/shared`, used by both the API and the forms.
- Interface text goes in all three files in `apps/web/messages`. A test compares them.
- AI keys and provider calls stay in the API or worker, never in `apps/web`.
- An unbuilt or unconfigured feature must say so. No placeholder data, no buttons that do nothing.

Before finishing: `pnpm build && pnpm typecheck && pnpm test && pnpm test:e2e`, and update docs/TASKS.md.
