# Architecture

```
browser ──> web (Next.js) ──/api/*──> api (NestJS) ──> PostgreSQL
                                        │  └────────> Redis <──── worker (BullMQ) ──> email provider
                                        └── packages/ai (gateway) ──> OpenRouter <── worker
   └──── signed links, 1 to 2 hours ────> private file storage (S3) <──── api, worker
```

| Service | Public | Job |
|---|---|---|
| web | yes | Pages. Forwards `/api` to the API over the private network |
| api | no | All business rules, one NestJS app split into modules; answers WhatsApp and runs workflows in the background |
| worker | no | Email, reading documents, making images and videos, scheduled cleanup |

`packages/shared` holds validation, permissions and email templates. `packages/database` holds the schema, migrations,
the tenant helper and the credit ledger.

## Decisions

| Decision | Why |
|---|---|
| One API app, not ten services | Modules stay separate in code. Split one out when its load differs |
| Browser talks only to the web origin | First-party cookies, no CORS. Railway's `*.up.railway.app` addresses count as different sites, so cookies across them would fail |
| Session tokens stored as hashes and checked on every request, no JWT | Logging out, suspending or resetting a password takes effect at once |
| Two layers of tenant isolation | The guard checks membership; PostgreSQL row-level security hides other tenants even if a query forgets its filter |
| No separate scheduler service | BullMQ keeps schedules in Redis and runs each once, however many workers there are |
| Credits are whole millicredits (1 credit = 1000) | No rounding errors, and small AI calls can cost a fraction of a credit |
| Starting credits once per person, after email confirmation | Stops people farming free credits with many workspaces |
| Language in a cookie and on the account. In the address only on the pages for visitors (`/ta`, `/si/pricing`) | Search engines need one address for each language. Behind the login nobody searches |
| Prisma 7, TypeScript 5.9 | Prisma 8 was released days before this build. TypeScript 7 is untested here with Nest's decorators |
| Own migration runner | Uses Prisma's format, so `prisma migrate deploy` also works, without downloading an engine at deploy time |

## AI gateway and chat

`packages/ai` is the only code that talks to AI providers. `AiProvider` is the interface; `OpenRouterProvider` implements it.
A direct OpenAI, Anthropic or Gemini connection is a second class plus a value in `ProviderKind`.

A reply goes through these steps:

1. **Prepare**, in one transaction: lock the chat, check the model, fit the conversation into the model's window, hold credits for the
   worst case, write both messages. A small balance shortens the longest possible reply; an empty one refuses it.
2. **Run**: stream to the browser and save every 1.5 seconds. The reply belongs to the server, so closing the tab does not lose it.
3. **Settle**: charge the cost OpenRouter reported, plus margin, and free the rest of the hold.

| Case | What is charged |
|---|---|
| Finished | The reported cost |
| Stopped | OpenRouter's final figure, looked up by generation id. Some hosts (Google and Groq among them) bill the full reply even after a stop |
| No figure available | Tokens times the model's listed price; the usage record is marked `cost_exact = false` |
| Failed | Nothing. The platform absorbs any provider cost, which still shows in the admin figures |
| Server crashed | Nothing. The hourly cleanup closes the reply and returns the credits |

The gateway never changes model by itself. OpenRouter may choose between hosts of the *same* model. Automatic routers such as
`openrouter/auto` are left out, because their price and model are not known in advance.

Chats are private to their author, also from workspace owners. Edits and rewrites keep the old version as a branch.

## Knowledge base

Upload or web page → text → passages → vectors → `knowledge_chunks`. The API reads the file; the worker does the rest and charges only when the
passages are saved. A search ranks passages by meaning and by shared words and merges the two lists by position. New bases use the
embedding model chosen in AI settings (default `baai/bge-m3`, which knows Tamil and Sinhala). Changing it affects a base only when all its
documents are read again, because vectors of two models cannot be compared.

A document is either shared with the workspace or private to the person who added it. An agent searches with the rights of the person
running it, so a shared agent never reveals its author's private documents.

## Agents

An agent is a name plus numbered, unchangeable versions of its settings. A run asks the model, runs the tools it asks for, and repeats.
`apps/api/src/modules/agents/tools.ts` is the tool registry: name, input schema, approval rule and code of each tool in one place.

| Risk | What stops it |
|---|---|
| The model asks for a tool it was not given, or sends bad arguments | Checked against the agent's own list and the schema before anything runs |
| Endless or expensive runs | Limits on turns, seconds and credits, enforced outside the model. Agents that help share the first agent's budget |
| Harmful actions | Email and every API call that is not a GET wait for the person's approval. What runs is the stored request they saw, once |
| Planted instructions in a page or document | Tool output is marked as information. That alone is not enough, so the rules below do not depend on the model |
| Private data carried out inside a web address | A page opens without asking only if the person named the site or a search returned that address |
| A false "memory" planted by a page | Saving a memory needs approval once outside text was read |
| Reaching the private network | `safeFetch` checks the address actually connected to, on every redirect. API calls go only to servers the author listed |
| Spam | Email goes only to members of the workspace, at most five per run |

A run waiting for approval is stored and holds no credits. It closes after a week. Steps that finished are charged even if a later one fails.
One agent can hand work to others, one level deep; actions that need approval are not possible inside handed-over work.

Tools for agents that the brief names and that are still open: starting workflows, and databases. Calendars and mail belong to the personal assistant.

## Images and videos

`media_generations` holds every request, for both kinds. The API checks the settings against what the model offers, works out the highest price from
the provider's published prices, holds that many credits and queues the job. A model without a price that fits is refused.

| Step | Rule |
|---|---|
| Asking the provider | The status changes to `SUBMITTING` before the request goes out, in one atomic step. A repeated job can therefore never order twice |
| Waiting for a video | The provider's job number is saved at once. A delayed job looks every 10 seconds, for up to 3 hours. An outage only means "still waiting" |
| Showing a result | Only after the provider confirms it and the file is saved in our storage |
| Paying | The provider's reported cost plus margin, once, under a row lock. Without a figure, the estimate for the delivered pictures. A failure is free for the customer; the platform's own cost stays in the usage record |
| After a crash | Every 5 minutes the worker queues lost work again, and closes for free what died between asking and hearing back |

Files are private. The browser gets signed links that work for one to two hours; keys start with the workspace id. Uploads are decoded and written
anew, which removes location data and anything that only pretends to be a picture. SVG is refused. A trigger notes the files of every deleted row, and
the worker removes them. Images, videos, folders, characters and storyboards belong to one person; colleagues cannot see them.

Remove background, variations and enlarge are instructions to an image model, not separate engines. Enlarge redraws the picture, so small details can
change, and the page says so. Nothing is ever sent that loosens a provider's safety filter, and only Google and OpenAI models start switched on.
Limits: 4 image requests and 2 videos at a time per person, 5 GB per workspace.

## WhatsApp

Only Meta's official Cloud API. Each workspace brings its own Meta app, so every business has its own number, quality rating and bill, and one
customer's trouble with Meta cannot touch another's. From an access token and an app secret, OmniAI finds the account and its numbers and sets the
webhook itself (`modules/whatsapp/meta.ts` is the only code that talks to Meta).

1. **Receive.** `/whatsapp/webhook/:connection` checks the signature over the raw body, stores the event and answers at once.
2. **Work through.** A queue in the API process turns events into contacts, conversations, messages and delivery states. Repeated and unordered
   deliveries change nothing. Every minute a sweep picks up what a crash or a Redis outage left behind.
   A voice message is written down first (free with TinyASR, its text is kept with the message). Answers wait for the words, even when the customer goes on
   typing. A speech model that costs credits only listens while the assistant is in charge, within the number's daily limit.
3. **Decide.** STOP and START, welcome, opening hours, who is in charge, limits (30 answers an hour per conversation, credits per day per number).
4. **Answer.** Quick messages are answered together, one answer at a time. If a person writes meanwhile, the assistant's text is dropped.

| Risk | What stops it |
|---|---|
| Forged messages | HMAC signature with the app secret, compared in constant time |
| Strangers steering the assistant | It has no tools. It reads only documents shared with the workspace and can only write text |
| Double answers after a crash | What has been answered is noted before anything is sent |
| Spam complaints | Free text only within 24 hours of the customer's last message; templates only with recorded permission and never after STOP |
| Runaway costs | Daily credit limit per number; then people take over and are told |
| Stolen keys | Encrypted with `AI_ENCRYPTION_KEY`, tied to their row, sent with `appsecret_proof`, deleted on disconnect |
| Dangerous files | Only pictures, sound and video open in the page; everything else is a download |

People can hide their number behind a WhatsApp username (since 2026). Then Meta sends only a user id for that business. Contacts therefore have a phone,
a user id, or both, and are joined when the missing one shows up.

Not built: the unofficial Evolution API adapter (it breaks WhatsApp's terms for most uses), Meta's embedded signup (needs Meta's approval as a
provider), bulk campaigns, and templates with pictures or special buttons. The CRM is the contact list with tags and notes;
links to outside systems go through workflows.

## Workflows and integrations

A workflow is one document: steps, the lines between them, and settings. Drafts are saved while they are edited; publishing checks them and writes a
version that never changes, so a run always finishes with the version it started with. The rules for what is allowed and what comes next live in
`packages/shared/src/workflows.ts` and are used by the editor and the server alike.

1. **Start.** By hand, on a schedule, by a form or webhook, or by a WhatsApp message. `WorkflowStarter` is the only way in. A message, form or minute
   can start a workflow once, and one workflow at most 300 times an hour, which also ends workflows that start each other.
2. **Go on.** A queue in the API process carries runs forward one step at a time. Everything is in Postgres: `plan()` works out the next step from the
   finished ones, so any process can continue where another stopped. A lease lets only one work on a run.
3. **Wait.** A delay or a question to a person ends the job. A sweep every minute starts schedules, wakes what is due and picks up what a crash left.
4. **Fail.** A step that may have been felt outside (a message, a payment call, a new row) is written down before it starts. After a crash it is
   marked as interrupted and never repeated by itself. A person can go on from the failed step; finished steps are not repeated.

| Risk | What stops it |
|---|---|
| Strangers steering an agent through a form or WhatsApp | Unattended agents have no memory, see only shared documents, trust no address in the text, and are refused every action that needs approval |
| Injection | Blanks are filled in once with plain data, no code. SQL takes values only as `$1`; sheets are written as RAW, so nothing becomes a formula; values in a web address are encoded |
| Reaching private servers | Web calls and databases go through the public-address check; a workflow cannot call OmniAI itself |
| Leaking a saved key | Encrypted with `AI_ENCRYPTION_KEY` and tied to its row; sent only to its own server, never along a redirect; never in the history |
| Deleted accounts that leave something behind | `AccountService`: one transaction closes the account, then connections, agreements, content and files go, tried again until done. Workspaces in which the person was alone go too: every table with an `organization_id` is emptied except the bookkeeping in `KEPT`, so a new table is covered by itself. The activity log keeps what happened without name, address or IP; its trigger allows nothing but that |
| Accounts with somebody else's address | `AccessGuard` refuses everything except routes marked `@Unconfirmed()` until the code from the email was entered. Codes are stored as hashes, work for 15 minutes and five tries, one a minute, six an hour. Without working email nobody is asked |
| Spam in the platform's name | OmniAI's own address writes only to members of the workspace. Customers get mail from the workspace's own Gmail or Resend |
| Emptying the balance | A credit limit per workflow and 24 hours |
| Borrowing connections | Row-level security: a connection of another workspace does not exist |

**n8n.** Its free licence does not allow a product whose customers build their own automations on it (see risk 1), so customer workflows run on this
engine. n8n is a connection: a workspace enters the address and API key of *its own* n8n, and a step starts a workflow there through its Webhook node.

**Google** needs one OAuth client for the whole platform, entered under Administration. Asked for: `spreadsheets`, `drive.file` (only files OmniAI made)
and `gmail.send` (cannot read mail). The first and last are sensitive scopes, so Google has to review the app before the public can connect.

Not built: incoming email as a start (a workspace has no shared mailbox; people connect their own for the assistant), ready-made CRM connectors (use *Any web service* or a webhook), loops inside loops, and charging for steps without AI (phase 8).

## Personal assistant

Everything belongs to one person **in one workspace**. The workspace is kept apart by row-level security, the person by `user_id` in every query; no
route takes a user id. All personal tables hang on the membership row, so whoever leaves a workspace takes tasks, memories, conversations, documents
and the keys to their mailbox out of it. Owners and administrators see none of it; the activity list only says that a calendar was changed or a mail sent.

- **Conversation.** An agent with an owner (`agents.owner_id`), hidden from the agent list. `AgentRunner` does the work: same limits, history, streaming
  and approvals. `assistant/tools.ts` adds tools for tasks, reminders, memory, documents, calendar and mail. The model gets short names (`m1`, `e2`)
  instead of long ids, and only for things it listed in the same run.
- **Approval.** Sending mail, every change of a calendar and every new memory wait for a yes, and the card shows exactly what will happen: the event as it
  was and as it will be, the mail word for word. Tasks and reminders are done at once, because they only concern the person and are easy to undo.
- **Memory.** Preferences, work, projects, facts and notes about earlier conversations, 100 at most. Only what the person wrote or approved is stored, and
  it is sent to the model with every message. A note about a conversation is a draft until it is saved.
- **Scheduled tasks and reminders.** `AssistantClock` looks once a minute, claims what is due in the database first (so it happens once, however many
  processes look) and works on the person's own clock, clock changes and short months included. A scheduled task is an ordinary run with the person's
  current rights: if it needs approval it waits, and the bell says so. Five failures in a row switch it off.
- **Calendars and mail.** Adapters in `integrations/personal-clients.ts`: Google Calendar, Outlook calendar, any iCal link (read only); Gmail, Outlook mail.
  Another calendar is one more object with `list` and, if it can write, `create`, `change` and `remove`. Each purpose is connected on its own, so a
  calendar never comes with the mail. Keys are encrypted and tied to their row. Microsoft replaces its key with every use, and the new one is stored.
- **Voice.** The browser records up to two minutes and sends WAV (16 kHz, one channel). TinyASR (Apache-2.0) turns it into text in a worker thread of the API, one
  recording at a time, so it reaches no other company and costs no credits. It finds out by itself whether English, Tamil or Sinhala is spoken. The thread stops after
  ten quiet minutes. An administrator can choose an OpenRouter model instead, which costs credits. The recording is never stored. The text goes
  into the box and is only sent by the person, in the assistant and in the chat (`SpeechService`, with the module that asked). People at a microphone go before
  messages that came in. Reading aloud uses a voice of the device, so it is free but depends on the device; many have none for Sinhala.
- **Documents.** A knowledge base with an owner. Nobody else can find, open or share it.

Text in mails, events, documents and web pages is a stranger's. It can ask the assistant for anything, but what could be felt outside needs a yes.

Google: `calendar.events` is a sensitive scope and needs Google's review. `gmail.readonly` is a **restricted** scope: for the public it also needs a yearly
security assessment by a company Google approves. Until then only test users can connect. Microsoft has no such fee, but companies may refuse apps of
an unverified publisher.

Not built: inviting others to events, several calendars of one account (only the main one), attachments of mails, deleting or sorting mail, CalDAV, IMAP,
push messages on the phone (reminders arrive at the bell and by email).

## Billing

```
browser -> order (invoice, OPEN) -> PayHere form / Stripe page / Paddle window on /pay / bank details
gateway -> signed message -> billing_events -> one transaction: payment, invoice number, plan, credits
```

- **Only the gateway's message counts.** Coming back to the site proves nothing. The page waits, and after a few seconds the server asks the gateway itself.
- **Everything that changes a plan locks its subscription first.** The amount and currency must match the order; if not, or if an order is paid twice, the
  payment is kept as "needs a look" and an administrator decides. Nothing is given out and nothing is lost.
- **The gateway charges each month**, not OmniAI, so no card data ever reaches us. A new month starts with the message of that charge. If it does not come,
  the sweep (every 5 minutes) asks the gateway, then marks the plan as late, and ends it after the days of patience (7).
- **Cancelling** is written down and sent at once, and repeated until the gateway confirms. The plan stays until the end of the paid month.
- **Changing** the plan is a new order. The new month starts today, unused credits of the old plan stay, the old agreement is cancelled. There is no
  proration, because PayHere cannot change a running agreement.
- **Prices** are set by the administrator, include tax, and stay the same for running agreements. Nothing is for sale without a price and a gateway.
- **Limits** (agents, active workflows, WhatsApp accounts, video, members) are checked when something is added. What exists stays when a plan gets smaller.
  Platform administrators are exempt.

| Gateway | Currency | Notes |
|---|---|---|
| PayHere | LKR, and USD if PayHere allows it for the account | Recurring API for plans. The Merchant API cancels, refunds and finds lost payments |
| Stripe | USD | Checkout and customer portal. OmniAI registers its webhook itself |
| Paddle | USD | Merchant of record: Paddle is the seller, pays the tax and sends the receipt, so our own paper shows no tax. OmniAI sets up the payment link, the webhook and the browser token itself. Refunds wait for Paddle's decision (`refund_asked_at`) |

Rules for Paddle: a payment counts for an order only if its transaction number is the one noted at checkout, because the browser can name any order in `custom_data`.
Our price in dollars is compared, not the amount on the card, which may be in another currency or without tax. A discount, a second item or another quantity makes the payment a
case for a person. Its script may only run on `/pay`; the content policy of every other page does not know Paddle.

**Test mode is for administrators.** Test cards are public, but the credits they buy cost real money at the AI services. So a gateway with test keys is neither shown to nor
accepted from anyone else (`BillingSettings.ways`). Test and live keys cannot be exchanged while a plan runs through them.
| Bank transfer | both | An administrator confirms each transfer. The next month is announced five days before |

Not built: yearly plans, proration, partial refunds, several plans at once, wallets of other gateways.

## Administration

A separate part of the app under `/admin` with its own menu. `users.platform_role` is USER, SUPPORT or ADMIN; `STAFF_CAN` says what each may do
(`view, support, users, billing, settings, staff`). Every route names the right it needs with `@PlatformAdmin('…')`, and the guard checks it on
each call. The web app hides what a person may not do, but nothing relies on that. Others get "no page here".

| Part | What it does |
|---|---|
| Two-step login | Authenticator app (RFC 6238). Each code works once, ten tries in a quarter of an hour per person, ten recovery codes stored as hashes. After the password the browser holds only a ticket for five minutes, not a session. General settings can demand it from staff |
| Sign in with Google | Off until an administrator turns it on. State in Redis and in a cookie of the same browser, PKCE, nonce. People are known by their number at Google, not by the address. An existing account is joined by address only if Google runs that mailbox (Gmail or Workspace). If its address was never confirmed, the old password and all logins end, because a stranger may have opened it; staff accounts and those with two-step login are not joined in that case. Two-step login still asks for its code. A first password can be set within 15 minutes of a login |
| Own roles | Per workspace, with plans that have `custom_roles`. Nobody can give, build, change or remove a role with more rights than their own |
| Suspending | A person loses all sessions. A workspace answers nothing but help, and its schedules, WhatsApp replies and waiting runs stop. Payments are separate and go on |
| Switches | Each module is on for everyone, for chosen workspaces, or off. Read again every five seconds. Off means menu, API (`@OfFeature`) and background work (`mayWork`) |
| Activity | One log, seen per workspace or for the whole platform, with export. In a workspace the staff appears as "OmniAI" |
| Support | Questions belong to the person who asked; colleagues do not see them. Staff names are not shown to customers |

Staff see figures, names, errors and support questions, never the contents of chats, documents or WhatsApp conversations. There is no "log in as".
Failed jobs can be looked at, not started again, because repeating a paid AI call or a sent message by hand could charge or send twice.

## Monitoring

| Part | How |
|---|---|
| Errors | Everything logged as an error in API and worker is collected by `ErrorLog` (a hook of the logger), cleaned, grouped by kind and written every five seconds, so a flood only makes a number grow. Web pages and browsers report to `POST /client-errors`, which is limited |
| Speed | `Metrics` counts answers per route in classes of speed, in memory, and adds them to Redis every ten seconds. Kept for eight days |
| Watch | `Watch` in the API checks queues, failures, AI, ledger, backup and connections once a minute, whichever copy comes first. Trouble is a row in `incidents` from beginning to end |
| Backup | The worker streams `pg_dump` through AES-256-GCM into the storage in parts, reads it back and counts the tables |

No outside error service is used, so no data about customers leaves the platform. `ErrorLog.record` is the one place to add one.

## Security in place

Argon2id; `__Host-` httpOnly cookies; token rotation that ends the session when an old token is reused; `Origin` check on
writes; Redis rate limits by IP and by account (sign-in refuses to run if they are unavailable); Content-Security-Policy
with nonces; column-level grants so tenant queries cannot read password hashes; append-only credit ledger; audit log
written in the same transaction as the action; no tokens or passwords in logs.

For AI: provider keys use AES-256-GCM with a key kept outside the database, and are never sent back to a browser. Files are
identified by content and parsed in a separate thread with memory and time limits. File text is marked as material, not
instructions; this lowers the risk of prompt injection but cannot remove it, so agent tools have their own permission checks.
Replies cannot run HTML or load remote images. Providers receive a hashed user id, never a name or email. By default only
providers that do not keep or train on messages are used.

Known gaps: uploads are checked by content but not scanned for viruses. Registration reveals whether an address is
taken (it is rate limited). Queued email jobs hold their link in Redis until sent, so Redis must stay private.

## Risks that change later phases

1. **n8n licence.** n8n's [licence FAQ](https://docs.n8n.io/n8n-community-license/community-license/license-faq.md) does not allow a SaaS where
   customers build their own automations with n8n as the backend under the free licence, even if they never see n8n. Checked again on 28 December 2026.
   Hosting n8n for customers inside OmniAI would need a commercial licence. Connecting a customer's own n8n does not.
2. **WhatsApp AI policy.** Since 15 January 2026 Meta bars general-purpose AI assistants from the Business API, except in countries where the law
   forces it to allow them. Customer-service assistants of a business are allowed, with a clear way to reach a person. The assistant's rules say both.
   Meta decides who counts as an "AI provider", so read its [terms](https://www.whatsapp.com/legal/business-solution-terms) before selling this widely.
   The Personal Assistant (phase 7) cannot be offered on WhatsApp.
3. **Stripe and Sri Lanka.** Sri Lanka is not on [Stripe's list](https://stripe.com/global) of countries. Stripe is built in, but needs a company in
   a country on that list. Without one, use PayHere, in dollars too if PayHere allows it.
4. **Video cost.** One clip can cost more than a month of chat. The 500 free credits pay for about 12 images or 3 short silent clips, and every credit
   used costs the platform real money. The plan editor shows what an allowance costs at most.
5. **Translations.** Tamil and Sinhala were written for this build and need a native reader's review before launch.

## Pages for visitors

`/` has two faces: without a session cookie the proxy (`apps/web/src/proxy.ts`, `lib/site.ts`) shows `/home`, otherwise the dashboard. `/ta`, `/si`,
`/ta/pricing` and `/si/pricing` lead to the same two pages with the language fixed. These pages load only their own texts, so every link on them is a plain
one. Prices come from `GET /billing/prices`, which is public. They are shown as soon as they are set; the buttons to buy only appear when a gateway for that currency works.

Only these two pages and the legal ones ask to be listed; everything else says `noindex`. `robots.txt` and `sitemap.xml` take the address from `APP_URL` at run
time. The preview pictures (`src/assets/previews`) and the screens (`src/assets/screens`) are files made from the app itself with example data.

## Agents that customers talk to

An agent can be opened to the world under `/agents/<id>/share` (right `agents.manage`): by link and QR code (`/a/<key>`) and as a chat on any website
(`<script src="APP_URL/w/<key>.js" async>`). The script draws a button in a shadow root and loads the chat in a frame only when somebody opens it.

- **Strangers get talk only.** No tools, no memory, only knowledge bases of the whole workspace, and the same rules as on WhatsApp (`agents/customer-prompt.ts`).
- **The workspace pays, so there is an end to it:** credits a day for each agent, 30 messages an hour and 200 in all for each chat, and limits for each address. A few answers that run at the same moment can go a little over the daily limit.
- **Framing.** Every page of OmniAI refuses to be framed, except `/a/...`: there the proxy sets `frame-ancestors` to the websites that the owner named, or to all. Nothing on that page needs a login.
- **A visitor is known by a random token** in the storage of the browser; the database only has its hash. Chats are deleted after 180 days (`VISITOR_DAYS`, also named on the privacy page).
- Making the agent private, switching it off or suspending the workspace closes link and website chat at once; the script itself is kept by browsers for five minutes.

