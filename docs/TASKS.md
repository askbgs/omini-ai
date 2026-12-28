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
- [ ] First Railway deploy
- [ ] Native review of the Tamil and Sinhala text

## Phase 2: AI infrastructure (next)

- [ ] Encrypted provider keys (AES-256-GCM), model registry with prices and capabilities
- [ ] Gateway: OpenAI-compatible adapter first (covers OpenAI and OpenRouter), then Anthropic and Gemini
- [ ] Load available models from the provider
- [ ] Streaming, stop, token metering, settling credits from real usage
- [ ] Chat: conversations, folders, search, regenerate, edit, export, sharing
- [ ] Text file, PDF, Word and Excel input; images where the model supports them

## Later

- [ ] Phase 3: knowledge base (pgvector), agents, tools, approvals
- [ ] Phase 4: image and video studios, media library, R2 storage
- [ ] Phase 5: WhatsApp Cloud API, limited to business-purpose agents
- [ ] Phase 6: workflow editor and engine, integrations. **Decide the n8n licence question first**
- [ ] Phase 7: personal assistant
- [ ] Phase 8: plan prices, monthly renewal, payments, invoices. **Confirm the payment gateway first**
- [ ] Phase 9: admin panel, two-step login, custom roles, audit viewer
- [ ] Phase 10: monitoring, load tests, acceptance against the definition of done
