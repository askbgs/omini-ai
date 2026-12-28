# Tasks

## Phase 1: foundation ✅ (28 December 2026)

- [x] Monorepo, strict TypeScript, shared validation
- [x] Schema, migrations, row-level security
- [x] Sign-up, login, sessions, email confirmation, password reset
- [x] Workspaces, four roles, invitations, seat limits
- [x] Credit ledger: grant, reserve, settle, release (brought forward from phase 8, because phase 2 has to charge)
- [x] App shell, dashboard, billing, settings, dark and light themes, phone to desktop
- [x] English, Tamil and Sinhala, including emails and errors
- [x] Worker with retries, dead-letter queue and hourly cleanup
- [x] Dockerfiles and Railway config
- [x] First Railway deploy (Singapore)
- [ ] Native review of the Tamil and Sinhala text

## Phase 2: AI infrastructure ✅ (28 December 2026)

- [x] Gateway with an OpenRouter connection, encrypted keys, retries, clear errors
- [x] Model registry loaded from OpenRouter, refreshed every 6 hours, with prices and abilities
- [x] AI settings page for platform administrators: key, models, default, margin, privacy, last 24 hours
- [x] Streaming, stop, and charging the real cost
- [x] Chat: history, folders, search, rename, delete, instructions, edit, rewrite, versions, export, sharing
- [x] PDF, Word, Excel, CSV and text files; images for models that read them
- [x] Usage by model on the billing page
- [x] Administrators see when the OpenRouter balance is too low (chat, AI settings, one notification a day)
- [x] Email settings page: Resend key, sender, test email
- [ ] First run with a real OpenRouter key (everything so far used a stand-in server)
- [ ] Direct connections to OpenAI, Anthropic and Gemini (optional: OpenRouter already offers their models)

## Later

- [ ] Phase 3 (next): knowledge base (pgvector), agents, tools, approvals
- [ ] Phase 4: image and video studios, media library, R2 storage
- [ ] Phase 5: WhatsApp Cloud API, limited to business-purpose agents
- [ ] Phase 6: workflow editor and engine, integrations. **Decide the n8n licence question first**
- [ ] Phase 7: personal assistant
- [ ] Phase 8: plan prices, monthly renewal, payments, invoices. **Confirm the payment gateway first**
- [ ] Phase 9: admin panel, two-step login, custom roles, audit viewer
- [ ] Phase 10: monitoring, load tests, acceptance against the definition of done
