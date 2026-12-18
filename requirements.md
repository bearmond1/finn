# Personal Finance Logger — Requirements

> [!NOTE]
> This document is structured for **vibe coding**: each section maps to a vertical slice you can build and ship independently.

---

## Vision

A personal finance logging system starting as a **local Python CLI**, evolving into a **multi-platform app** (Android / iOS / Web) with a **cloud sync backend** and an **open data API** for custom analytics.

---

## Architecture Overview

```mermaid
flowchart TD
    Core["finncore/\nPython package\n(models, business logic)"]

    CLI["finncli/\nTyper CLI\n(offline-first)"]
    API["finnapi/\nFastAPI server"]

    Schema["OpenAPI schema\nauto-generated"]
    Codegen["openapi-typescript\nCI step"]
    TSClient["@finn/api-client\ntyped TS package"]

    Web["finn-web/\nReact + Vite"]
    Mobile["finn-mobile/\nReact Native + Expo"]

    DuckDB["DuckDB\n(local file)"]
    PG["PostgreSQL\n(server)"]

    Core --> CLI
    Core --> API
    CLI --> DuckDB
    API --> PG
    CLI -->|"finn sync push/pull"| API

    API --> Schema
    Schema --> Codegen
    Codegen --> TSClient
    TSClient --> Web
    TSClient --> Mobile
```

> [!IMPORTANT]
> **Local DB is the source of truth. Single-active-device model.** All platforms (CLI, mobile, web) are offline-first with a local DuckDB. Only one device writes at a time. To switch devices: push → pull. The server is a relay + backup, not an authority.

---

## Monorepo Structure

```
.github/
└── workflows/
    └── android-apk-release.yml  # Builds Android .apk and attaches to GitHub Releases
apps/
└── mobile/                      # React Native + Expo (offline SQLite, sync client)
fin/
├── finncore/                    # Python package: models, DB, business logic
├── finncli/                     # Python CLI (Typer), depends on finncore
└── finnapi/                     # FastAPI server, depends on finncore
packages/
└── api-client/                  # Auto-generated TypeScript client (never edit manually)
scripts/
├── check.ps1 / .sh              # Linter, pytest, API client build, mobile typecheck
├── build-release-apk.ps1 / .sh  # Local Android .apk build + GitHub Release upload
└── gen-api-client.ps1 / .sh     # OpenAPI -> TypeScript codegen
```

---

## Tech Stack (Resolved)

| Layer | Choice | Rationale |
|---|---|---|
| CLI language | **Python 3.12+** | Requested |
| CLI framework | **Typer** | Click-based; auto-docs; interactive prompts |
| **Local DB** | **DuckDB** | In-process, no daemon, analytical SQL, Python-native, Parquet export |
| **Local ORM / query** | **DuckDB Python API** (no SQLAlchemy) | DuckDB has its own clean Python interface |
| DB migrations (local & server) | **Custom migration runner** | Numbered `.sql` files; zero extra dependencies |
| API framework | **FastAPI** | Auto OpenAPI schema; async; Pydantic v2 |
| Server DB | **PostgreSQL** | Production-grade; mirrors DuckDB schema |
| **Server driver / query** | **asyncpg (no SQLAlchemy)** | High-performance async connection pool; raw SQL mirrors DuckDB pattern |
| Web UI | **React + Vite + TypeScript** | |
| Mobile | **React Native + Expo** | Shares `@finn/api-client` with web |
| API client (TS) | **openapi-typescript** + **openapi-fetch** | Auto-generated from FastAPI schema |
| Data validation | **Pydantic v2** | Shared between finncore and finnapi |
| Exchange rates | **open.er-api.com** (free tier) | 1,500 req/month free; fetch once daily |

> [!NOTE]
> **Why DuckDB over SQLite?**
> DuckDB is columnar and OLAP-oriented — ideal for the analytical queries (spending by category, balance history, cross-currency aggregation) you'll add in Phase 5. Write volume for personal finance is trivially low (< 100 tx/day), so the OLAP bias doesn't hurt. It also natively reads/writes **Parquet files**, making the raw data export story elegant: export is just `COPY ... TO 'export.parquet'`.

---

## Architecture Decision — Auth

> [!IMPORTANT]
> You are not ready to pay for an auth service. All options below are free or self-hosted.

### Options

#### Option A — FastAPI-Users (self-hosted JWT) ✅ Recommended

A Python library that bolts onto FastAPI. Gives you: user registration, login, JWT access + refresh tokens, password hashing, optional email verification.

| Aspect | Detail |
|---|---|
| Cost | Free, open source |
| What you implement yourself | Email sending for password reset (or skip it — see below) |
| Complexity | Low — ~50 lines of config in FastAPI |
| Vendor lock-in | None |
| Users stored | In your own PostgreSQL |
| Social login | Not built-in (add `fastapi-users[oauth]` for that) |

**For a personal finance app:** you likely have 1–5 users. You can skip email verification entirely and just set passwords manually or via a CLI command (`fin auth create-user`). Password reset via email can be added later.

#### Option B — Supabase Auth (managed, free tier)

Supabase provides auth as a managed service with a generous free tier (50,000 MAU).

| Aspect | Detail |
|---|---|
| Cost | Free up to 50k MAU |
| What you implement | Almost nothing — SDK handles it |
| Complexity | Very low |
| Vendor lock-in | Medium — your users are in Supabase's DB |
| Social login | ✅ Built-in (Google, GitHub, etc.) |
| Self-hostable | ✅ Yes, but complex (Docker Compose) |

**Catch:** Your user records live on Supabase servers (or you self-host the whole Supabase stack). For a personal finance app this is a meaningful privacy concern.

#### Option C — Roll your own JWT (no library)

Just write JWT encode/decode with `python-jose` or `PyJWT` directly in FastAPI. No library abstraction.

| Aspect | Detail |
|---|---|
| Cost | Free |
| Complexity | Medium — you write the auth routes yourself |
| Risk | Easy to get security details wrong (token expiry, refresh rotation) |
| Recommended? | Only if you specifically want to learn auth internals |

#### Option D — Keycloak / Authentik (self-hosted OAuth2 server)

Full identity provider you run yourself. Industry-grade SSO, social login, RBAC.

| Aspect | Detail |
|---|---|
| Cost | Free (self-hosted) |
| Resource cost | Keycloak: 512MB+ RAM minimum (heavy). Authentik: lighter but still ~300MB |
| Complexity | High — separate service to maintain |
| Recommended? | Overkill for a personal app. Worth it only if you plan to expose this to many users |

### Auth Decision

**Use lightweight self-hosted JWT (`PyJWT` + `bcrypt`).** Zero ORM dependency, simple, runs on asyncpg directly, stores users in PostgreSQL `users` table.

---

## Architecture Decision — Hosting

> [!NOTE]
> Two things to host: the **FastAPI backend** and the **React frontend**. The React app is just static files and can go anywhere cheaply.

### Frontend (React)

This is a non-decision — **Vercel** is free forever for personal projects, deploys on every git push, and has a global CDN. Use it.

Alternatives: Cloudflare Pages (equally free, equally good), Netlify.

### Backend (FastAPI + PostgreSQL)

#### Option A — Fly.io ✅ Recommended for zero-cost start

| Aspect | Detail |
|---|---|
| Cost | Free tier: 3 shared VMs, 160 GB outbound/month |
| PostgreSQL | Fly Postgres: ~\$0 for tiny instance (1 shared CPU, 256MB) |
| DX | Deploy via Docker, good CLI |
| Cold starts | No cold starts (always-on VMs) |
| Downside | Free tier is limited; first paid tier is ~\$2–5/month |

#### Option B — Railway

| Aspect | Detail |
|---|---|
| Cost | \$5/month hobby plan (\$5 in credits/month — effectively free for small usage) |
| PostgreSQL | Included |
| DX | Excellent — auto-detects Python, one-click deploys |
| Downside | \$5/month minimum even if you sleep it |

#### Option C — Hetzner VPS (cheapest paid option, maximum control)

| Aspect | Detail |
|---|---|
| Cost | €3.79/month (CX22: 2 vCPU, 4GB RAM, 40GB SSD) |
| What you run | Docker Compose: FastAPI + PostgreSQL + Caddy (HTTPS reverse proxy) |
| DX | You manage deployments (but docker compose up is simple) |
| Upside | Most resources per euro; own everything |
| Downside | You are the ops team |

#### Option D — Render

| Aspect | Detail |
|---|---|
| Cost | Free tier available |
| Catch | **Free web services spin down after 15 min of inactivity** — cold starts of 30–60s |
| PostgreSQL | Free for 90 days, then \$7/month |
| Recommended? | Only for prototyping; cold starts make it annoying for daily use |

### Hosting Recommendation

| Stage | Frontend | Backend | Cost |
|---|---|---|---|
| **Prototype / Phase 2** | Vercel (free) | Fly.io (free tier) | \$0 |
| **Personal daily use** | Vercel (free) | Railway (\$5/mo) or Fly.io paid | \$0–5/mo |
| **Long-term / cost-optimized** | Vercel (free) | Hetzner VPS (€4/mo) | ~€4/mo |

---

## Architecture Decision — Conflict Resolution (OD-4)

**Policy: Local DuckDB is always the source of truth.**

- On `fin sync push`: local records overwrite server records for the same `id` when `updated_at` is newer *or equal*
- On `fin sync pull` (used when restoring to new machine): server data is written to local DB only if local has no record with that `id`
- **"Nuclear" restore**: user runs `fin sync pull --full` to download everything from server when local DB file is gone

This means the server is a **durable backup + remote access layer**, not an authority.

---

## Architecture Decision — Currency Handling (OD-5)

**Policy: Single Currency per Account.**

Transactions must use the native currency of their associated account. Cross-currency transactions on a single account are disabled.

- On `finn transaction add`: currency defaults to and must match the account's currency.
- `exchange_rate` is fixed at `1.0`.
- `converted_amount` equals `amount`.
- If user needs to track spending in another currency, they maintain an account denominated in that currency (e.g. "EUR Wallet", "USD Account").

---

## Domain Model

### Account
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `name` | string | e.g. "Chase Checking", "Cash Wallet" |
| `type` | enum | `checking`, `savings`, `credit`, `cash`, `investment`, `loan`, `other` |
| `currency` | string | ISO 4217 — account's native currency |
| `initial_balance` | decimal | Balance at account creation |
| `color` / `icon` | string | UI hint |
| `archived` | bool | Soft-delete |
| `created_at` | datetime | |

### Category
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `name` | string | e.g. "Food & Drink" |
| `parent_id` | UUID? | `null` = root category (supports unlimited nesting) |
| `icon` | string | emoji or icon key |
| `color` | string | hex |
| `is_system` | bool | Built-in vs user-created |
| `archived` | bool | |

**Default category tree (seed data):**
```
Income
  └─ Salary
  └─ Freelance
  └─ Investments
Expenses
  ├─ Food & Drink
  │    ├─ Groceries
  │    └─ Restaurants
  ├─ Transport
  │    ├─ Fuel
  │    └─ Public Transit
  ├─ Housing
  │    ├─ Rent / Mortgage
  │    └─ Utilities
  ├─ Health
  ├─ Entertainment
  └─ Shopping
Transfers
```

### Transaction
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `type` | enum | `income`, `expense`, `transfer` |
| `amount` | decimal | Original amount in `currency` |
| `currency` | string | ISO 4217 — transaction's own currency |
| `exchange_rate` | decimal | Rate to account's currency at entry time |
| `converted_amount` | decimal | `amount × exchange_rate` — stored for query efficiency |
| `account_id` | UUID | Source account |
| `to_account_id` | UUID? | Destination (transfers only) |
| `category_id` | UUID? | Nullable for transfers |
| `date` | date | User-specified |
| `time` | time? | Optional |
| `payee` | string? | Who you paid / received from |
| `note` | string? | Free-text memo |
| `tags` | string[] | Freeform labels |
| `attachments` | string[]? | File paths / URLs (receipts) |
| `location_name` | string? | e.g. "Whole Foods, Berlin" |
| `latitude` | float? | WGS84 |
| `longitude` | float? | WGS84 |
| `created_at` | datetime | System-generated |
| `updated_at` | datetime | Updated on every edit |
| `is_deleted` | bool | Soft-delete for sync |

---

## Functional Requirements

### F1 — Account Management
- `FR-ACC-01` Create an account with name, type, currency, and optional initial balance
- `FR-ACC-02` List all accounts with current calculated balance (in account's currency)
- `FR-ACC-03` Edit account name, type, icon, color
- `FR-ACC-04` Archive an account (hides from active list, preserves history)
- `FR-ACC-05` View account transaction history with filters

### F2 — Category Management
- `FR-CAT-01` List categories in a tree view
- `FR-CAT-02` Create a custom category under any parent (system or custom)
- `FR-CAT-03` Edit category name, icon, color
- `FR-CAT-04` Archive a custom category
- `FR-CAT-05` Cannot delete or restructure system categories (only archive/hide)
- `FR-CAT-06` Reassign transactions to another category before archiving

### F3 — Transaction Management
- `FR-TXN-01` Add an **expense** transaction
- `FR-TXN-02` Add an **income** transaction
- `FR-TXN-03` Add a **transfer** between two accounts
- `FR-TXN-04` Edit any field of a transaction
- `FR-TXN-05` Soft-delete a transaction
- `FR-TXN-06` List transactions with filters: date range, account, category, type, tag, payee, amount range, location
- `FR-TXN-07` Paginate transaction list
- `FR-TXN-08` Attach free-text tags to a transaction
- `FR-TXN-09` Backdate transactions (user-supplied date, not system date)
- `FR-TXN-10` Optionally record a location (name and/or GPS coordinates)

### F4 — Currency Handling
- `FR-CUR-01` Transactions must use the currency of their associated account
- `FR-CUR-02` Cross-currency entries on a single account are disabled
- `FR-CUR-03` `converted_amount` equals `amount`, `exchange_rate` is fixed to 1.0

### F5 — Data Export (Open Data API)
- `FR-EXP-01` Export all transactions as **CSV**
- `FR-EXP-02` Export all transactions as **JSON** (raw, schema-versioned)
- `FR-EXP-03` Export as **Parquet** (native DuckDB export, ideal for analytics tools)
- `FR-EXP-04` Export filtered subsets (same filters as transaction list)
- `FR-EXP-05` Export bundle includes accounts + categories (self-contained)
- `FR-EXP-06` Stable, versioned export schema (`?schema=v1`) so user scripts don't break

### F6 — Cloud Sync & Multi-Device

> [!WARNING]
> **Single-active-device model.** Only one device should be actively writing at a time. The workflow to switch devices is: push from current device → pull on new device. The app warns users if the server has unpulled changes from a different device.

- `FR-SYN-01` `fin sync push` — uploads all local changes since last push to the server
- `FR-SYN-02` `fin sync pull` — downloads server changes to local DB (used when switching devices)
- `FR-SYN-03` `fin sync pull --full` — full restore from server to a fresh local DB
- `FR-SYN-04` Sync requires JWT token (`fin auth login`)
- `FR-SYN-05` All apps (CLI, mobile, web) work fully offline; sync is an explicit user action
- `FR-SYN-06` Server records `last_push_device_id` and `last_push_at` on every push
- `FR-SYN-07` On push, if server has changes from a *different* device that haven't been pulled, warn the user and require `--force` to overwrite
- `FR-SYN-08` On app launch, if local DB has a different `device_id` than the last server push, show a reminder to pull first

### F7 — Reporting & Analytics *(Phase 5, not in v1)*
- `FR-REP-01` Monthly summary: income vs. expenses vs. net
- `FR-REP-02` Spending by category (for a date range)
- `FR-REP-03` Account balance history over time
- `FR-REP-04` Cash-flow breakdown per period
- `FR-REP-05` All reports filterable by account, category, tag, currency
- `FR-REP-06` Cross-currency aggregation using stored exchange rates

---

## Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | **Local Storage** | DuckDB file at `~/.local/share/finn/finn.db` (XDG-compliant) |
| NFR-02 | **Portability** | CLI runs on macOS, Linux, Windows |
| NFR-03 | **Performance** | Not a concern. Target load is ~5 transactions/day; optimize for simplicity, not speed |
| NFR-04 | **Data Integrity** | All writes use DB transactions; no partial saves |
| NFR-05 | **Privacy** | Local DB file is not encrypted by default |
| NFR-06 | **Sync Security** | All server communication over TLS; JWT auth |
| NFR-07 | **Schema Versioning** | Local DB and server migrations via custom runner (numbered SQL files) |
| NFR-08 | **API Design** | REST (JSON); versioned under `/api/v1/`; OpenAPI always current |
| NFR-09 | **Export Stability** | Export schema is versioned and backward-compatible |
| NFR-10 | **Extensibility** | `finncore` is importable as a standalone Python package |
| NFR-11 | **Mobile Distribution** | Every rebuild of `apps/mobile` produces an installable Android `.apk` attached to a GitHub Release (never committed to Git) |
| NFR-12 | **Keyboard-Safe Mobile UI** | Every existing and future mobile screen and modal MUST adjust cleanly for the on-screen keyboard (`softwareKeyboardLayoutMode: "resize"`, `KeyboardAvoidingView` / `KeyboardSheetModal`, `keyboardShouldPersistTaps="handled"`); opening the keyboard MUST never close a modal or obscure the focused input |

---

## CLI UX Requirements

- `FR-CLI-01` Commands follow: `finn <resource> <verb> [options]`
  ```bash
  finn account add
  finn account list

  finn category list
  finn category add --name "Side Projects" --parent "Income"

  finn transaction add --type expense --amount 12.50 --currency EUR \
      --category "Food:Groceries" --location "Rewe, Berlin"

  finn transaction add --type expense --amount 50 --currency USD \
      --account "EUR Wallet" --target-amount 47.30  # manual FX override

  finn transaction list --from 2026-10-01 --to 2026-10-31
  finn transaction list --currency USD

  finn export csv --from 2026-01-01 > transactions.csv
  finn export json > backup.json
  finn export parquet > transactions.parquet

  finn sync push
  finn sync pull
  finn sync pull --full

  finn auth login
  finn auth logout
  ```
- `FR-CLI-02` Interactive prompts when required fields are omitted
- `FR-CLI-03` `--json` flag on all commands for machine-readable output
- `FR-CLI-04` `--dry-run` flag on destructive operations
- `FR-CLI-05` Config at `~/.config/finn/config.toml` (server URL, default currency, etc.)
- `FR-CLI-06` Colored output; disable with `NO_COLOR=1` or `--no-color`

---

## Server / API Requirements

- `FR-API-01` Auth via **self-hosted JWT**: registration, login, JWT access tokens
- `FR-API-02` Multi-user: each user's data is isolated at DB level
- `FR-API-03` CRUD endpoints mirror all CLI operations
- `FR-API-04` `GET /api/v1/export/json`, `/export/csv`, `/export/parquet` for raw data download
- `FR-API-05` Pagination and filtering on all list endpoints
- `FR-API-06` OpenAPI schema always current at `/openapi.json`
- `FR-API-07` CI step regenerates `packages/api-client` from schema on every API change

---

## Mobile App & Release Requirements

> [!NOTE]
> For up-to-date mobile business logic, SQLite schema, account/category prediction heuristics, SMS ingestion/deduplication/GPS capture, recurring schedules, and analytics UI implemented in Phase 3+, see [`apps/mobile/ARCHITECTURE.md`](./apps/mobile/ARCHITECTURE.md).

- `FR-MOB-01` Offline-first React Native + Expo app (`apps/mobile`) using `expo-sqlite` with raw SQL (no ORM) and `@finn/api-client` for sync
- `FR-MOB-02` Every rebuild of the mobile app MUST compile a release Android `.apk` (`finn-<tag>.apk`)
- `FR-MOB-03` Every built `.apk` MUST be attached to a GitHub Release automatically via `.github/workflows/android-apk-release.yml` (or locally via `scripts/build-release-apk.ps1` / `scripts/build-release-apk.sh` using `gh`)
- `FR-MOB-04` `.apk` binaries are distributed strictly via GitHub Releases and are excluded from Git version control
- `FR-MOB-05` All mobile screens and modals (existing and future) MUST dynamically adjust layout for the on-screen keyboard so inputs remain visible and modals never dismiss when the keyboard appears
- `FR-MOB-06` All scrollable mobile windows allow scrolling one full screen height past the end, with a magnetic sticking point keeping the lowest content element ~0.5 cm (`32dp`) above the bottom boundary or navigation bar
- `FR-MOB-07` Settings provides a Base Currency selector (defaulting to the first account's currency) used to compute multi-currency Net Worth via cached exchange rates (`open.er-api.com`)

---

## Out of Scope (v1)

- Geo-based filtering / radius search (location data stored but not queried by proximity until Phase 5)
- Automatic exchange rate fetch on mobile (Phase 3+, mobile calls API which handles rates)
- Reporting & analytics UI (Phase 5)
- Bill splitting, budgets, recurring transactions, receipt OCR, bank imports, investment tracking

---

## Phased Delivery Plan

```mermaid
flowchart LR
    P1["Phase 1\nPython CLI\nF1 F2 F3 F4\nDuckDB local"]
    P2["Phase 2\nFastAPI + PostgreSQL\nCloud sync + Export API\nF5 F6"]
    P3["Phase 3\nReact Native Mobile App\nSQLite + APK Releases"]
    P4["Phase 4\nReact Web App\nOpenAPI codegen"]
    P5["Phase 5\nReporting & Analytics\nGeo queries · F7"]

    P1 --> P2 --> P3 --> P4 --> P5
```

| Phase | Deliverable | Key FRs |
|---|---|---|
| 1 | Python CLI — accounts, categories, transactions, single-currency per account, location | F1–F4, FR-CLI-* |
| 2 | FastAPI server + PostgreSQL + cloud sync + raw export API | F5, F6, FR-API-* |
| 3 | React Native (Expo) mobile app + automated Android `.apk` GitHub Releases on every rebuild | FR-MOB-*, uses `@finn/api-client` |
| 4 | React web app (data entry + transaction list + export) | shares `@finn/api-client` with mobile |
| 5 | Reporting, analytics, geo queries | F7, FR-REP-* |

---

## Open Decisions

| # | Decision | Status |
|---|---|---|
| OD-1 | Local DB | ✅ **DuckDB** |
| OD-2 | Mobile | ✅ **React Native + Expo** |
| OD-3 | Auth | ✅ **FastAPI-Users** (self-hosted JWT) |
| OD-4 | Sync conflict strategy | ✅ **Single-active-device; local wins; warn on cross-device conflict** |
| OD-5 | Currency policy | ✅ **Single currency per account; cross-currency transactions disabled** |
| OD-6 | Hosting | ⏳ Decide when Phase 2 starts — **Fly.io + Vercel** (free) or **Hetzner + Vercel** (€4/mo) |
