# Database

PostgreSQL 16 or newer with the `vector` extension (pgvector), which the third migration creates. `packages/database/prisma/schema.prisma` describes the tables; `prisma/migrations` creates them.

| Area | Tables |
|---|---|
| Identity | users, sessions, verification_tokens, recovery_codes |
| Workspaces | organizations, organization_members, roles, permissions, role_permissions, invitations |
| Credits | plans, subscriptions, credit_wallets, credit_reservations, credit_transactions, credit_packs |
| Billing | billing_profiles, invoices, payments, coupons, billing_events (messages of the gateways), gateway_cancellations, invoice_counters. The brief's SubscriptionItem is not needed: a subscription is one plan |
| AI | model_providers, provider_credentials, ai_models, usage_records |
| Chat | conversations, conversation_folders, conversation_messages, conversation_attachments, conversation_shares |
| Knowledge | knowledge_bases, knowledge_documents, knowledge_chunks |
| Agents | agents, agent_versions, agent_executions, agent_execution_steps, agent_memories |
| Media | media_models, media_generations, media_assets, media_folders, media_characters, storyboards |
| WhatsApp | whatsapp_connections, whatsapp_phone_numbers, whatsapp_contacts, whatsapp_conversations, whatsapp_messages, whatsapp_templates, whatsapp_webhook_events |
| Workflows | workflows, workflow_versions, workflow_runs, workflow_steps (steps and lines are one JSON document per version, because they are only ever read and published together) |
| Integrations | integration_connections |
| Personal assistant | assistants, personal_tasks, reminders, personal_memories, personal_connections (the brief's CalendarConnection and EmailConnection, told apart by `purpose`), assistant_routines (ScheduledAssistantTask) |
| Support | support_tickets, support_messages |
| Monitoring | error_groups, incidents (no grants to the tenant role) |
| System | notifications, audit_logs, system_settings, storage_trash |

Other tables from the product brief arrive with the phase that uses them, so none sits unused or untested.

## Tenant isolation

`withTenant(prisma, orgId, fn)` opens a transaction, sets `app.org_id` and switches to the role `omniai_tenant`. That role
cannot bypass row-level security, and it has no access to sessions, tokens or password hashes. Both settings end with the
transaction, so pooled connections stay clean. The first migration creates the role, so the database user needs `CREATEROLE`
(Railway's default user has it).

Row-level security separates workspaces. Privacy between colleagues (chats) is enforced by the API, which always filters by the
author; a test checks every chat route. Connections run in UTC whatever the server's own time zone is.

Documents attached to a chat are stored as extracted text only. Images attached to a chat are stored in the database, up to 8 MB each.
Pictures and videos of the studios are in object storage; `media_assets` keeps only their keys. Deleting a row, in any way, puts its keys in
`storage_trash`, and the worker then removes the files.

A workspace's own roles are rows in `roles` with its `organization_id`. A trigger refuses to give a member or an invitation a role of another
workspace. `audit_logs` rows can be added but not changed or deleted; triggers refuse it even for the platform connection.

## Knowledge

A document keeps its extracted text, so it can be indexed again without a new upload; original files are not kept. Every knowledge base
remembers the embedding model its vectors came from. Vectors have no fixed length in the schema, because models differ.

Search compares vectors exactly, within the chosen knowledge bases. That is fast up to roughly 100,000 passages per base. An approximate
index would filter by workspace only after searching and could miss results, so add one only when a base outgrows this, and measure it.

Words for exact matching are split in the application, not by PostgreSQL, whose parser breaks Tamil and Sinhala words at vowel signs.

## Credit rules

`available = balance - reserved`. `reserve` holds credits, `settle` charges the measured cost and frees the rest, `release`
gives everything back. A row lock makes operations on one wallet run in turn. Constraints forbid negative balances, and a
trigger rejects changes to past transactions. The sum of a wallet's transactions always equals its balance. Holds left by
crashed jobs are released hourly.

`plan_balance` is the part of the balance that came with the plan. It is spent first and ends with the month; bought credits do not end.

## Billing rules

An order is an invoice without a number. It gets its number (`INV-<year>-00001`, without gaps) in the transaction that records the payment, and
a trigger then refuses every change except "refunded". A payment is unique by gateway and the gateway's own number, so a message that
arrives twice counts once. Tenants can read their invoices and payments but only the platform connection writes them.

## Migrations

1. Edit `schema.prisma`.
2. Add `prisma/migrations/<timestamp>_<name>/migration.sql`. `npx prisma migrate dev --create-only` can draft it. Review the draft:
   Prisma does not know about the policies, partial indexes, triggers or `updated_at` defaults, and may suggest removing some.
3. For a table with `organization_id`, add RLS, a policy and grants, as in the first migration.
4. `pnpm db:migrate`, then `pnpm test`. One test compares the tables with the schema.

Migrations only go forward. An edited, already applied migration is refused. For destructive changes, take a backup and
split the work: first stop using the column, then drop it in a later release.
