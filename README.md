# Leihwerk

A B2B rental marketplace for construction equipment. Building firms rent machines from each other by the day. Leihwerk holds the payment until the machine is back, settles damage from the deposit, and earns from commission, fees and subscriptions.

Next.js 15 · Tailwind · TypeScript · Fastify 5 · PostgreSQL · Claude

```bash
npm run dev        # http://localhost:3810
```

This installs dependencies, creates a local database in `.local/`, loads 26 weeks of fictional history and starts everything. It needs Node 24+ and PostgreSQL installed (or `DATABASE_URL` set; the role must be able to create the `btree_gist` extension).

To turn on the AI features, sign in to Claude before starting. Everything else works without it.

```bash
ant auth login     # or: export ANTHROPIC_API_KEY=...
```

| Demo account | Password | Try |
|---|---|---|
| `owner@leihwerk.example` | `leihwerk-demo` | Accept a request, get a price suggestion, pay out, switch plan |
| `renter@leihwerk.example` | `leihwerk-demo` | Book a machine, contest a damage claim |
| `viewer@leihwerk.example` | `leihwerk-demo` | See the owner's company without being able to change it |
| `admin@leihwerk.example` | `leihwerk-demo` | Business dashboard, planning model, decide a claim |

## Business model

| Source | Who pays | Amount |
|---|---|---|
| Commission | Owner | 15%, 10% or 6% of the rental, by plan |
| Subscription | Owner | €0, €79 or €299 every 30 days |
| Service fee | Renter | 5% of the rental |
| Damage protection | Renter, optional | 8% of the rental; 30% of it stays with Leihwerk |

Prices and rules live in [pricing.ts](packages/core/src/pricing.ts), which the API and the website share. Reasoning, unit economics and open questions are in [docs/business-model.md](docs/business-model.md). Prices exclude 19% VAT, which is added at checkout.

## AI features

| Feature | Who | What it does |
|---|---|---|
| Job planner | Every company | Turns a job description into machines that are free on those days |
| Listing writer | Owners | Writes a listing from rough notes or a photo, and lists what renters may still ask |
| Damage check | Staff | Compares handover and return photos for a contested claim |
| Business questions | Staff | Answers questions using the live figures |

All four use Claude Opus 5.5 (`claude-opus-5-5`) and are built so that a wrong answer can't do harm:

- **The model never sets prices or books anything.** Each suggested machine is checked again for availability and priced by the normal pricing engine. Invented, booked or own machines are dropped.
- **The damage check is advice.** Amounts are capped at the claim, findings without a real photo are removed, and a person decides.
- **Data access is fixed.** The model can use a few read-only lookups and can't write its own database queries.
- **Costs are limited.** Each plan includes a number of requests every 30 days, reserved before the call. `AI_DAILY_BUDGET_USD` (default 20) stops new requests once the last 24 hours have cost that much. Failed requests don't count against a plan. The Business page shows the cost per feature.

Requests go to Anthropic's API and contain what the feature needs: chat text, listing data, notes, or the photos of the claim. If Claude declines a request, it is retried on another Claude model.

## How a rental works

```
requested ─► confirmed ─► active ─► returned ─► completed
    │            │                      └─► claimed ─┘
    └► declined, expired, cancelled
```

- **Request.** The dates are reserved for 24 hours. The card is charged only when the owner accepts. Pro and Fleet owners can allow instant booking.
- **Cancellation by the renter.** Free until 7 days before the start, half the rental back until 2 days before, nothing after that. If the owner cancels, the renter gets everything back.
- **Return.** The owner has 48 hours to report damage, up to the deposit. The renter accepts or contests; staff decide contested claims, and claims unanswered for 5 days.

- **Extensions.** The renter asks for a later end date and the owner decides. Only the difference is charged.
- **Late returns.** One day late is free. Each further day costs 125% of the daily price.

## Teams and integrations

| Role | Can |
|---|---|
| Manager | Everything, including plan, payouts, team and API keys |
| Dispatcher | Bookings, machines and AI features |
| Viewer | Look, but not change anything |

Managers invite people under the company name at the top right. Invitations, password resets and booking updates are sent by email when `SMTP_URL` is set. Without it, `npm run dev` prints each email in the terminal.

Fleet customers get **API keys** and **webhooks**:

```bash
curl -H "Authorization: Bearer lwk_..." "http://localhost:3810/api/bookings?side=lending"
```

Each webhook message carries `Leihwerk-Signature: t=<unix time>,v1=<hex>`. The signature is HMAC-SHA256 over `<t>.<raw body>` with the webhook's secret. Check it, reject old timestamps, and answer with a 2xx status within 10 seconds. A message can arrive more than once: its `id` stays the same.

## Design decisions

- **No double bookings.** A PostgreSQL exclusion constraint rejects overlapping dates, so simultaneous requests can't both succeed. A test fires 20 at once.
- **Double-entry ledger.** Every cent is posted to an append-only ledger. Database triggers reject journals that don't balance and any later edit. Dashboard money figures are read from it.
- **Safe retries.** Bookings carry a request key and every ledger posting has a unique key, so repeating a request or a background job never charges twice.
- **Terms are frozen.** Each booking stores its full quote. Later price or plan changes don't affect it, and extensions use the agreed daily price and commission.
- **Invoices can't change.** They are numbered without gaps in the same transaction that closes the rental, and the database rejects edits.
- **One gate for roles.** Every route that changes something is closed to viewers unless it is listed as open.
- **Webhooks can't reach inside.** Addresses must be public, and the check is repeated on the address the connection really uses.
- **Live updates.** Postgres `NOTIFY` reaches every API process, which forwards changes to browsers as server-sent events.

| Folder | Contents |
|---|---|
| `packages/core` | Prices, cancellation rules, planning model. No I/O. |
| `apps/api/src/ai` | Claude client, limits, cost tracking and the four AI features |
| `apps/api` | Bookings, ledger, billing, metrics, HTTP routes, demo seed |
| `apps/web` | Marketplace, bookings, fleet, earnings, business dashboard |

## Commands

```bash
npm test             # uses a separate test database and a stand-in for the Claude API
npm run typecheck
npm run db:reset     # delete the demo data and load it again
npm run db:stop
```

Settings: `DATABASE_URL`, `PORT`, `HOST`, `API_URL` (web, read at build time), `COOKIE_SECURE=1` (set this behind HTTPS), `AI_DAILY_BUDGET_USD`, `AI_DISABLED=1`, `APP_URL` (used in email links), `SMTP_URL`, `MAIL_FROM`, `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_VAT_ID` (shown on invoices).

## Not built yet

- **Payments are simulated.** [payments.ts](apps/api/src/payments.ts) is the place to connect a provider such as Stripe Connect. Subscription charges and payouts currently only post to the ledger.
- Card holds at real providers expire, often after about a week. Longer rentals need the deposit renewed or collected.
- No company verification. VAT is always 19%, so there is no reverse charge for customers abroad. Invoices print to PDF from the browser; there is no e-invoice format such as XRechnung or ZUGFeRD. Have a tax adviser check the setup, including VAT on cancellation fees and protection.
- An unpaid late fee is recorded but not collected again.
- API keys have no rate limit yet.
- The quality of the AI answers hasn't been measured yet. The tests cover the code around the model, not its judgement.
- Photos are stored in the database. Move them to object storage before volume grows.
- No two-factor sign-in. One email address can belong to one company only.
- Upgrading from Pro to Fleet starts a new period without crediting the rest of the old one.
