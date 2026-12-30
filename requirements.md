# Personal Finance Logger — Requirements

> [!NOTE]
> This document is structured for **vibe coding**: each section maps to a vertical slice you can build and ship independently.

---

## Vision

An offline-first **multi-platform personal finance system** (Android / iOS / Web) with a **cloud sync backend** and an **open data API** for custom analytics.

---

## Architecture Overview

```mermaid
flowchart TD
    Mobile["apps/mobile/\nReact Native + Expo\n(offline-first)"]
    Web["finn-web/\nReact + Vite (planned)"]

    SQLite["expo-sqlite\n(local DB)"]
    TSClient["@finn/api-client\ntyped TS package"]

    API["fin/finnapi/\nFastAPI server"]
    PG["PostgreSQL\n(server)"]

    Schema["OpenAPI schema\nauto-generated"]
    Codegen["openapi-typescript\nCI step"]

    Mobile --> SQLite
    Mobile -->|"sync push/pull"| TSClient
    Web --> TSClient
    TSClient --> API
    API --> PG

    API --> Schema
    Schema --> Codegen
    Codegen --> TSClient
```

> [!IMPORTANT]
> **Local DB is the source of truth. Single-active-device model.** The mobile app is offline-first with a local SQLite database (`finn.db`). Only one device writes at a time. To switch devices: push → pull. The server is a relay + backup, not an authority.

---

## Monorepo Structure

```
.github/
└── workflows/
    └── android-apk-release.yml  # Builds Android .apk and attaches to GitHub Releases
apps/
└── mobile/                      # React Native + Expo (offline SQLite, sync client)
fin/
└── finnapi/                     # FastAPI server (asyncpg, raw SQL, JWT auth, sync, export)
packages/
└── api-client/                  # Auto-generated TypeScript client (never edit manually)
scripts/
├── check.ps1 / .sh              # Linter, pytest, API client build, mobile typecheck & tests
├── build-release-apk.ps1 / .sh  # Local Android .apk build + GitHub Release upload
└── gen-api-client.ps1 / .sh     # OpenAPI -> TypeScript codegen
tests/                           # FastAPI contract tests (pytest)
```

---

## Tech Stack (Resolved)

| Layer | Choice | Rationale |
|---|---|---|
| **Mobile** | **React Native + Expo** | Offline-first mobile client; shares `@finn/api-client` with future web app |
| **Local DB (Mobile)** | **expo-sqlite** (raw SQL, no ORM) | Embedded local SQLite (`finn.db`), WAL mode, idempotent schema guards |
| **API framework** | **FastAPI** (Python 3.11+) | Auto OpenAPI schema; async; Pydantic v2 |
| **Server DB** | **PostgreSQL** | Production-grade cloud sync & backup store |
| **Server driver / query** | **asyncpg (no SQLAlchemy)** | High-performance async connection pool; raw SQL, zero ORM |
| **Server DB migrations** | **Custom migration runner** | Numbered `.sql` files in `fin/finnapi/migrations/`; zero extra dependencies |
| **Parquet export (API)** | **DuckDB (in-memory)** | Lightweight server-side `COPY ... TO ... (FORMAT PARQUET)` for `/api/v1/export/parquet` |
| **Web UI (planned)** | **React + Vite + TypeScript** | Shares `@finn/api-client` with mobile |
| **API client (TS)** | **openapi-typescript** + **openapi-fetch** | Auto-generated from FastAPI OpenAPI schema |
| **Data validation** | **Pydantic v2** | Request/response schemas in `finnapi` |
| **Exchange rates** | **open.er-api.com** (free tier) | 1,500 req/month free; cached 24h on device with offline fallback |

---

## Architecture Decision — Auth

> [!IMPORTANT]
> Self-hosted, zero third-party auth fees.

### Auth Decision

**Use lightweight self-hosted JWT (`PyJWT` + `bcrypt`).** Zero ORM dependency, simple, runs on `asyncpg` directly, and stores users in the PostgreSQL `users` table via `/api/v1/auth/register` and `/api/v1/auth/login`.

---

## Architecture Decision — Hosting

> [!NOTE]
> Two things to host: the **FastAPI backend** and (when built) the **React web frontend**.

### Frontend (React)

**Vercel** (free for personal projects, deploys on every git push, global CDN). Alternatives: Cloudflare Pages, Netlify.

### Backend (FastAPI + PostgreSQL)

| Stage | Frontend | Backend | Cost |
|---|---|---|---|
| **Prototype / Phase 2** | Vercel (free) | Fly.io (free tier) | \$0 |
| **Personal daily use** | Vercel (free) | Railway (\$5/mo) or Fly.io paid | \$0–5/mo |
| **Long-term / cost-optimized** | Vercel (free) | Hetzner VPS (€4/mo) | ~€4/mo |

---

## Architecture Decision — Conflict Resolution (OD-4)

**Policy: Local mobile SQLite DB is always the source of truth.**

- On `POST /api/v1/sync/push`: local records overwrite server records for the same `id` when `updated_at` is newer *or equal*.
- If a different device pushed since the last pull, the server returns `409 Conflict` unless `force: true` is sent.
- On `POST /api/v1/sync/pull`: server changes are merged into the local DB.
- **"Nuclear" restore**: sending `full: true` replaces local DB state from the server when restoring to a fresh device.

This means the server is a **durable backup + remote access layer**, not an authority.

---

## Architecture Decision — Currency Handling (OD-5)

**Policy: Account-native accounting with optional cross-currency expense/income recording.**

- Each account has a single native ISO 4217 currency.
- **Expense & income transactions** may be entered in a different currency from the selected account; each transaction stores `amount` (in `currency`), `exchange_rate` (`1 currency = rate account.currency`), and `converted_amount` (in `account.currency`).
- Account balances, analytics widgets, and SMS reconciliation operate on `converted_amount`.
- **Transfers** remain strictly same-currency between source and destination accounts (`exchange_rate = 1.0`, `converted_amount = amount`).
- Regular same-currency transactions store `exchange_rate = 1.0`, `converted_amount = amount`.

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
| `note` | string? | Optional memo |
| `archived` | bool | Soft-delete |
| `created_at` | datetime | |
| `updated_at` | datetime | |

### Category
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `name` | string | e.g. "Food & Dining" |
| `parent_id` | UUID? | `null` = root category (supports unlimited nesting) |
| `icon` | string | emoji or icon key |
| `color` | string | hex |
| `kind` | enum? | `'expense' \| 'income'` (mobile SQLite) |
| `is_system` | bool | Built-in vs user-created |
| `archived` | bool | |

### Transaction
| Field | Type | Notes |
|---|---|---|
| `id` | UUID | |
| `type` | enum | `income`, `expense`, `transfer` |
| `amount` | decimal | Original amount in `currency` |
| `currency` | string | ISO 4217 — transaction's own currency |
| `exchange_rate` | decimal | Rate to account's currency at entry time |
| `converted_amount` | decimal | `amount × exchange_rate` — stored in account currency |
| `account_id` | UUID | Source account |
| `to_account_id` | UUID? | Destination (transfers only) |
| `category_id` | UUID? | Nullable for transfers |
| `date` | date | User-specified (`YYYY-MM-DD`) |
| `time` | time? | Optional (`HH:MM:SS`) |
| `timezone` | string? | Offset string (e.g. `+04:00`) |
| `timestamp_unix` | int | Computed epoch seconds |
| `payee` | string? | Who you paid / received from |
| `note` | string? | Free-text memo |
| `tags` | string[] | Freeform labels |
| `attachments` | string[]? | File paths / URLs (receipts) |
| `location_name` | string? | e.g. "Whole Foods, Berlin" |
| `latitude` | float? | WGS84 |
| `longitude` | float? | WGS84 |
| `recurring_id` | UUID? | Linked recurring schedule (mobile SQLite) |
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
- `FR-CUR-01` Each account has a single native currency; balances are computed in that currency via `converted_amount`
- `FR-CUR-02` Expense and income transactions may use a foreign currency with editable `exchange_rate` and `converted_amount`
- `FR-CUR-03` Transfers remain strictly same-currency (`exchange_rate = 1.0`, `converted_amount = amount`)

### F5 — Data Export (Open Data API & Mobile)
- `FR-EXP-01` Export full data as **JSON** (`finn-mobile-export-v2` on mobile with all SQLite tables + non-secret settings; `finn-api-export-v2` on API with accounts, categories, transactions, recurring schedules, and prediction corrections)
- `FR-EXP-02` Include soft-deleted transactions (`is_deleted`) and transaction `attachments` in exports
- `FR-EXP-03` Export transactions as **Parquet** via `/api/v1/export/parquet` (including `recurring_id` and `is_deleted`)
- `FR-EXP-04` Export filtered date ranges on the API (`from_date`, `to_date`)
- `FR-EXP-05` CSV export is deprecated/removed; mobile retains CSV import for external spreadsheets

### F6 — Cloud Sync & Multi-Device

> [!WARNING]
> **Single-active-device model.** Only one device should be actively writing at a time. The workflow to switch devices is: push from current device → pull on new device. The app warns users if the server has unpulled changes from a different device.

- `FR-SYN-01` `POST /api/v1/sync/push` — uploads local changes to the server
- `FR-SYN-02` `POST /api/v1/sync/pull` — downloads server changes to local DB (used when switching devices)
- `FR-SYN-03` `POST /api/v1/sync/pull` with `full: true` — full restore from server to a fresh local DB
- `FR-SYN-04` Sync requires a JWT bearer token (`/api/v1/auth/login`)
- `FR-SYN-05` Apps (mobile, future web) work offline; sync is an explicit user action
- `FR-SYN-06` Server records `last_push_device_id` and `last_push_at` on every push
- `FR-SYN-07` On push, if server has changes from a *different* device that haven't been pulled, return `409 Conflict` and require `force: true` to overwrite
- `FR-SYN-08` On sync check, surface if a different `device_id` pushed more recently

### F7 — Reporting & Analytics
- `FR-REP-01` Spending by category (configurable period pie chart on mobile)
- `FR-REP-02` Period-over-period category spending trend comparison on mobile
- `FR-REP-03` Cross-currency net worth and analytics aggregation using cached exchange rates
- `FR-REP-04` Account balance history and deeper cash-flow reports (planned)

---

## Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| NFR-01 | **Local Storage** | Embedded SQLite database (`finn.db`) on mobile via `expo-sqlite` |
| NFR-02 | **Performance** | Target load is ~5 transactions/day; optimize for simplicity and responsiveness |
| NFR-03 | **Data Integrity** | All writes use DB transactions; no partial saves |
| NFR-04 | **Privacy** | Local mobile DB stays on-device unless user explicitly syncs |
| NFR-05 | **Sync Security** | All server communication over TLS; JWT auth (`PyJWT` + `bcrypt`) |
| NFR-06 | **Schema Versioning** | Server migrations via custom numbered `.sql` runner; mobile migrations via idempotent `PRAGMA table_info` guards |
| NFR-07 | **API Design** | REST (JSON); versioned under `/api/v1/`; OpenAPI always current |
| NFR-08 | **Export Stability** | Export schema is versioned and backward-compatible |
| NFR-09 | **Mobile Distribution** | Every rebuild of `apps/mobile` produces an installable Android `.apk` attached to a GitHub Release (never committed to Git) |
| NFR-10 | **Keyboard-Safe Mobile UI** | Every existing and future mobile screen and modal MUST adjust cleanly for the on-screen keyboard (`softwareKeyboardLayoutMode: "resize"`, `KeyboardAvoidingView` / `KeyboardSheetModal`, `keyboardShouldPersistTaps="handled"`); opening the keyboard MUST never close a modal or obscure the focused input |

---

## Server / API Requirements

- `FR-API-01` Auth via **self-hosted JWT**: registration, login, JWT access tokens
- `FR-API-02` Multi-user: each user's data is isolated at DB level (`user_id` scoping)
- `FR-API-03` CRUD endpoints for accounts, categories, and transactions
- `FR-API-04` `GET /api/v1/export/json` (full bundle incl. soft deletes) and `/export/parquet` for raw data download
- `FR-API-05` Pagination and filtering on list endpoints
- `FR-API-06` OpenAPI schema always current at `/openapi.json`
- `FR-API-07` Codegen script (`scripts/gen-api-client.*`) regenerates `packages/api-client` from schema on every API change

---

## Mobile App & Release Requirements

> [!NOTE]
> For up-to-date mobile business logic, SQLite schema, account/category prediction heuristics, SMS ingestion/deduplication/GPS capture, recurring schedules, and analytics UI, see [`apps/mobile/ARCHITECTURE.md`](./apps/mobile/ARCHITECTURE.md) and [`apps/mobile/UI_UX.md`](./apps/mobile/UI_UX.md).

- `FR-MOB-01` Offline-first React Native + Expo app (`apps/mobile`) using `expo-sqlite` with raw SQL (no ORM) and `@finn/api-client` for sync
- `FR-MOB-02` Every rebuild of the mobile app MUST compile a release Android `.apk` (`finn-<tag>.apk`)
- `FR-MOB-03` Every built `.apk` MUST be attached to a GitHub Release automatically via `.github/workflows/android-apk-release.yml` (or locally via `scripts/build-release-apk.ps1` / `scripts/build-release-apk.sh` using `gh`)
- `FR-MOB-04` `.apk` binaries are distributed strictly via GitHub Releases and are excluded from Git version control
- `FR-MOB-05` All mobile screens and modals (existing and future) MUST dynamically adjust layout for the on-screen keyboard so inputs remain visible and modals never dismiss when the keyboard appears
- `FR-MOB-06` All scrollable mobile windows allow scrolling one full screen height past the end, with a magnetic sticking point keeping the lowest content element ~0.5 cm (`32dp`) above the bottom boundary or navigation bar
- `FR-MOB-07` Settings provides a Base Currency selector (defaulting to the first account's currency) used to compute multi-currency Net Worth via cached exchange rates (`open.er-api.com`)

---

## Phased Delivery Plan

```mermaid
flowchart LR
    P1["Phase 1 (Retired)\nPython CLI + DuckDB\nReplaced by Mobile"]
    P2["Phase 2\nFastAPI + PostgreSQL\nCloud sync + Export API"]
    P3["Phase 3\nReact Native Mobile App\nSQLite + SMS + Recurring + APK"]
    P4["Phase 4\nReact Web App\nOpenAPI codegen"]
    P5["Phase 5\nExpanded Analytics\nGeo queries"]

    P1 --> P2 --> P3 --> P4 --> P5
```

| Phase | Status | Deliverable |
|---|---|---|
| 1 | Retired | Original Python CLI (`finncli`/`finncore`) — removed from the repository in favor of the mobile app |
| 2 | Implemented | FastAPI server (`finnapi`) + PostgreSQL + cloud sync + raw export API |
| 3 | Implemented | React Native (Expo) mobile app (`apps/mobile`) + automated Android `.apk` GitHub Releases |
| 4 | Planned | React web app sharing `@finn/api-client` with mobile |
| 5 | In progress | Reporting, analytics, and geo queries (pie chart, trend comparison, and `/map` implemented on mobile) |

---

## Open Decisions

| # | Decision | Status |
|---|---|---|
| OD-1 | Local DB | ✅ **expo-sqlite** (mobile local DB; DuckDB retained only in-memory inside `finnapi` for Parquet export) |
| OD-2 | Mobile | ✅ **React Native + Expo** |
| OD-3 | Auth | ✅ **Self-hosted JWT** (`PyJWT` + `bcrypt`) |
| OD-4 | Sync conflict strategy | ✅ **Single-active-device; local wins; warn on cross-device conflict** |
| OD-5 | Currency policy | ✅ **Cross-currency expense/income with stored rate & converted amount; same-currency transfers** |
| OD-6 | Hosting | ⏳ Decide when deploying backend — **Fly.io + Vercel** or **Hetzner + Vercel** |
