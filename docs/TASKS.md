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

## Phase 3: knowledge and agents ✅ (28 December 2026)

- [x] Knowledge bases: PDF, Word, Excel, CSV, text, Markdown and single web pages; status, errors, read again, delete
- [x] Hybrid search with scores and sources, in English, Tamil and Sinhala; filters by document and kind (API)
- [x] Private documents, workspace isolation in the database
- [x] Agent builder: templates, model, language, style, documents, tools, limits, sharing, copies, versions
- [x] Tools: knowledge, web search, web pages, calculator, memory, email to members, API calls, other agents
- [x] Approval of sensitive actions; limits on steps, time and credits; history of every step
- [ ] First run with real models. OpenRouter's web search tool is in beta and was only tested against a stand-in
- [ ] Follow links and read whole websites; structured (JSON) answers; tools for databases and workflows

## Phase 4: creative studio ✅ (28 December 2026)

- [x] Private file storage (Railway bucket, or any S3 service) with signed links
- [x] Image Studio: new, change, variations, remove background, enlarge; reference pictures, shape, size, quality, style, leave out, 1 to 4 pictures
- [x] Video Studio: from text, from a first and last picture, with reference pictures; length, shape, quality, sound
- [x] Better descriptions by AI, storyboards with scenes, saved characters
- [x] Price before starting; hold, real cost afterwards, free when it fails; recovery after crashes
- [x] Library: search, folders, favourites, uploads, download, delete
- [x] Administrators choose the image and video models
- [ ] First run with real models (everything so far used a stand-in server)
- [ ] Joining the scenes of a storyboard into one film
- [ ] Move chat images from the database to file storage

## Phase 5: WhatsApp ✅ (28 December 2026)

- [x] Connection to Meta's Cloud API with a guide; webhook set up automatically; asks before replacing another system
- [x] Signed webhooks, stored events, repeats and wrong order handled, recovery after crashes
- [x] Inbox: search, needs a person, mine, closed; assign, take over, hand back; pictures, sound, video and PDF; delivery and read marks
- [x] AI answers from a shared agent and shared documents, in the customer's language; hand-over to people
- [x] Welcome and away messages, opening hours, daily credit limit
- [x] Contacts with tags, notes and permission; STOP and START in three languages; people who hide their number
- [x] Templates: list, create, send; figures for 7, 30 and 90 days
- [ ] First run with a real number (everything so far used a stand-in for Meta)
- [x] Voice messages as text (WhatsApp's own Ogg/Opus, up to 3 minutes), for the team and for the assistant. Forwarded MP3 and M4A files are only played
- [ ] Templates with pictures; bulk campaigns; one-click signup through Meta

## Phase 6: Workflows and integrations ✅ (28 December 2026)

- [x] Visual editor: add by click or drag, connect, undo, autosave, checks before publishing, test runs shown on the canvas
- [x] Five starts, 24 kinds of steps: AI, decisions, lists, waiting, approval, sending, data
- [x] Own engine: survives restarts, never repeats a sent message, goes on from the failed step, history for 30 days
- [x] Public forms, webhooks, WhatsApp start, schedules in any time zone
- [x] Integrations: Google Sheets, Drive and Gmail; Telegram; Resend; PostgreSQL; any web API with a saved key; the workspace's own n8n
- [x] Templates, copy, import and export as a file, credit limit per workflow
- [ ] First run with real Google, Telegram and n8n accounts (everything so far used stand-ins)
- [ ] Google's review of the app, before customers can connect
- [ ] Incoming email as a start; workflows as a tool for agents; step charges

## Phase 7: Personal assistant ✅ (29 December 2026)

- [x] Conversation with tools for tasks, reminders, calendar, mail, documents, web and memory; approval card for everything others would notice
- [x] Memory in five kinds that the person approves, edits and deletes; notes about conversations
- [x] Tasks, repeating reminders at the bell and by email, plan of the next days
- [x] Scheduled tasks with ideas for a daily summary, the week ahead and a mail check
- [x] Google Calendar, Outlook calendar, any iCal link; Gmail and Outlook mail, each person for themselves
- [x] Speaking and reading aloud; the administrator chooses the voice model
- [x] Microphone in AI Chat as well
- [x] Speech to text on our own server (TinyASR), free of credits. Measured: a clear English recording word for word, clear Tamil nearly perfect,
      studio Sinhala 6% wrong letters. Not measured: noisy rooms, and Tamil mixed with English
- [x] Personal documents
- [ ] First run with real Google and Microsoft accounts and a real voice model (everything so far used stand-ins)
- [ ] Google's review, and its yearly security assessment before customers can let the assistant read Gmail
- [ ] CalDAV and IMAP, attachments, invitations, push messages

## Phase 8: Billing ✅ (29 December 2026)

- [x] Plans with prices in LKR and USD, limits and trial, all changed by the administrator; limits enforced
- [x] Credits: monthly allowance that ends, bought credits that stay, corrections by the administrator
- [x] PayHere (LKR, optionally USD), Stripe (USD), bank transfer with confirmation; signed messages, each counted once
- [x] Trial, active, late, cancelled, renewal, change of plan, days of patience, refunds, chargebacks, reconciliation with the gateway
- [x] Numbered invoices with tax, printable; discount codes; usage by day, area and model
- [x] Administration: income, plans, credit sizes, codes, payments, workspaces, payment set-up
- [ ] Set real prices, and buy, renew, cancel and refund once in each gateway's own test mode (everything so far used stand-ins)
- [ ] PayHere live approval; a company in a Stripe country before Stripe can go live; an accountant's look at the invoice for VAT
- [ ] Yearly plans, proration, partial refunds

### Paddle (29 December 2026)

- [x] Paddle for US dollars: plans and credits, renewals, cancelling, change of card, refunds that wait for Paddle, disputes, lost messages; set-up from one API key
- [x] Test mode of every gateway only for administrators; PayHere's "Access denied for the domain" explained
- [ ] First purchase with a real sandbox account of Paddle (everything so far used a stand-in), above all the window on `/pay` under our content policy
- [x] Terms, refund policy and privacy policy on the website (`/terms`, `/refunds`, `/privacy`), which Paddle asks for
- [ ] A lawyer's look at these three pages; the owner's decision on the refund rule (14 days, 10% of the credits); a public page with prices
- [ ] Paddle's answer on AI pictures, video and WhatsApp

### Confirming email addresses (29 December 2026)

- [x] A code of six digits after signing up or logging in; before that only the code page, logging out and (for administrators) the email settings are open
- [ ] Switch email on in production: until then nobody is asked for a code

### Deleting an account (30 December 2026)

- [x] Settings, Security: password (and code), a look at what goes, paid plans stopped, Google and WhatsApp told, files removed, invoices kept
- [ ] Download of all own data in one file

## Phase 9: Administration and security ✅ (29 December 2026)

- [x] Administration with its own menu: overview, users, workspaces, support, plans, payments, usage and cost, background work, activity, general, AI, payment services, email, Google, Microsoft
- [x] Two-step login with recovery codes, message about logins from new devices, can be demanded from staff
- [x] Support staff and administrators with separate rights, checked by the API
- [x] Own roles in a workspace; activity log with filters and export for workspaces and platform
- [x] Suspending people and workspaces; switches per module, closed registration, announcement
- [x] Support questions with answers in the app and by email
- [ ] Virus scan of uploads; starting failed jobs again from the administration

## Phase 10: Production readiness ✅ (29 December 2026)

- [x] Error tracking for API, worker, web pages and browsers, without personal data; pages Health and Errors in the administration
- [x] Response times, AI models, workflows, database; alerts at the bell and by email; address for a watch from outside
- [x] Nightly encrypted backup, read back each time; restoring tested with a real database
- [x] Load test with 3.4 million rows; WhatsApp figures 17 times faster, usage pages read only the days they show, one query instead of four for each permission check
- [x] Accessibility (WCAG 2.2 AA rules that a program can check) on 40 pages in both themes
- [x] All tests on GitHub at every push; packages in production without known weaknesses
- [x] OPERATIONS.md

## After phase 10

- [x] Paddle; terms, privacy and refund pages; code by email; deleting an account
- [x] Home page and prices for visitors in three languages, with an address for each
- [x] Sitemap, robots, language links, preview pictures for WhatsApp and Facebook
- [x] Sign in with Google (tested against a stand-in)
- [x] Agents for customers: link, QR code and website chat, with conversations and call-back requests

## Acceptance

The brief's definition of done. "Real" means tried with the real service. "Stand-in" means the whole way was tested by programs against a copy of the service that
answers as its documentation says; the real one has not been tried yet.

| | | |
|---|---|---|
| Register and log in | ✅ | Real, on the live site |
| Workspaces kept apart | ✅ | By the database itself; tests try to cross on every kind of data |
| English, Tamil, Sinhala | ✅ | A native reader should look over Tamil and Sinhala |
| AI chat | ✅ | Real, OpenRouter |
| Agents use permitted tools | ◐ | Stand-in |
| Knowledge bases find real passages | ◐ | Stand-in for the embedding model; the search itself is real |
| Images, videos | ◐ | Stand-in. Make one of each on the live site |
| WhatsApp, official API | ◐ | Stand-in. Needs a Meta app and number |
| Workflows | ✅ | Real; steps to outside services as listed here |
| n8n | ◐ | Stand-in. Needs an n8n address and key |
| Personal assistant keeps its data | ✅ | Real; calendars and mail need Google or Microsoft set-up |
| Plans and credits | ✅ | Real |
| Payment messages are verified | ◐ | Stand-in. Needs PayHere's sandbox, then its approval |
| Administration | ✅ | Real |
| Sign in with Google | ◐ | Stand-in. Needs the second redirect address at Google and the switch |
| Security tests, browser tests | ✅ | At every push |
| Live on Railway | ✅ | |
| Documentation | ✅ | |

## Later

- [ ] Try everything marked ◐ with real accounts
- [ ] Practise a restore from the live storage
- [ ] Virus scan of uploads
- [ ] A copy of pictures and videos outside the storage
