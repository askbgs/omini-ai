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
| api | no | All business rules, one NestJS app split into modules |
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
| Language in a cookie and on the account, not in the URL | Everything is behind a login. A public marketing site would want `/ta` and `/si` addresses |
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

Tools that the brief names and that need later phases: workflows, calendar and customer integrations (6 and 7), and database tools.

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

Known gaps, planned for phase 9: two-step login, custom roles, admin panel. Registration reveals whether an address is
taken (it is rate limited). Queued email jobs hold their link in Redis until sent, so Redis must stay private.

## Risks that change later phases

1. **n8n licence (phase 6).** n8n's [licence FAQ](https://docs.n8n.io/n8n-community-license/community-license/license-faq.md)
   says a SaaS where customers build their own automations with n8n as the backend is not allowed under the free licence, even
   if they never see n8n. Workflows *you* built and customers only trigger are allowed. So either buy a commercial licence, or
   run customer workflows on OmniAI's own engine (BullMQ) and use n8n only for your own workflows. The second is the default plan.
2. **WhatsApp AI policy (phase 5).** Since 15 January 2026 Meta bars general-purpose AI assistants from the Business API.
   Customer-service bots for a specific business are allowed. WhatsApp agents therefore need a business purpose and must
   decline unrelated topics. The Personal Assistant cannot be offered on WhatsApp.
3. **Stripe and Sri Lanka (phase 8).** Sri Lanka is not on [Stripe's list](https://stripe.com/global) of countries. A Sri Lankan
   company needs PayHere or another local gateway, or a merchant-of-record service for foreign cards. Confirm before phase 8.
4. **Video cost.** One clip can cost more than a month of chat. The 500 free credits pay for about 12 images or 3 short silent clips, and every credit
   used costs the platform real money. Set plan allowances from real provider prices in phase 8.
5. **Translations.** Tamil and Sinhala were written for this build and need a native reader's review before launch.
