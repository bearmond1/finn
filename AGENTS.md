# AGENTS.md — AI Engineering Instructions for Finn

## 1. Project Overview & Architecture
Finn is an offline-first personal finance platform consisting of an Expo React Native mobile app, a FastAPI cloud sync and Open Data API backend, and a shared auto-generated TypeScript API client (with a future web client planned).

### Core Stack
- **Mobile App**: Expo React Native (`apps/mobile`) with local `expo-sqlite` (`finn.db`) and raw SQL (**NO ORM**).
- **Backend API**: FastAPI (`finnapi`) with async endpoints under `/api/v1`.
- **Server DB**: PostgreSQL with raw SQL via `asyncpg` connection pool. **NO SQLAlchemy / NO Alembic**.
- **Migrations**: Custom numbered `.sql` runner in `fin/finnapi/migrations/` (server) and idempotent schema guards in `apps/mobile/src/db/sqlite.ts` (mobile).
- **Validation**: Pydantic v2 models in `finnapi`.
- **Sync Model**: Single-active-device. Local mobile SQLite is source of truth. Server is relay + backup.

### Directory Structure
```
apps/
└── mobile/           # Expo React Native app (offline SQLite, zero ORM, sync client)
fin/
└── finnapi/          # FastAPI server (asyncpg, raw SQL, JWT auth, sync, export)
packages/
└── api-client/       # Auto-generated TypeScript client (never edit schema.d.ts manually)
docs/
└── UNKNOWN_BANK_NOTIFICATIONS.md # Multi-tier SMS & DFA email unknown-format strategy & coverage log
scripts/
├── check.ps1 / .sh           # Single-command linter + test suite runner
├── build-release-apk.ps1/.sh # Build Android .apk and attach to GitHub Releases
└── gen-api-client.*          # Codegen script (OpenAPI -> TypeScript)
.github/
└── workflows/
    └── android-apk-release.yml # CI workflow: builds .apk and attaches to GitHub Releases
tests/                        # Fast, zero-dependency pytest test suite for finnapi
```

---

## 2. Strict Architectural Invariants

1. **NO SQLAlchemy or Alembic**:
   - Both mobile (`expo-sqlite`) and server (`asyncpg`) use raw SQL and custom migrations. Do not introduce an ORM.
2. **Account Currency & Cross-Currency Transactions**:
   - Expense and income transactions may use a different currency from the selected account; each transaction stores `amount` (typed in `currency`), `exchange_rate` (`1 txn.currency = rate account.currency`), and `converted_amount` (in `account.currency`).
   - Account balances, pie chart, spending trend, and SMS reconciliation sum `converted_amount`.
   - Transfers remain strictly same-currency between source and destination accounts.
   - Regular same-currency transactions store `exchange_rate = 1.0`, `converted_amount = amount` and hide conversion fields in UI.
3. **Single-Active-Device Sync Protocol (OD-4)**:
   - On `POST /api/v1/sync/push`: local records overwrite server records if `updated_at` is newer or equal.
   - If another device pushed since the last local pull, server returns `409 Conflict` unless `force: true` is set.
   - On `POST /api/v1/sync/pull`: server records update local DB.
   - With `full: true`, local DB is replaced completely from server state.
4. **Time & Timezone Precision**:
   - Transactions automatically capture system date, time, timezone string (e.g. `+04:00`), and `timestamp_unix` (epoch seconds).
   - `timestamp_unix` is computed automatically; users cannot manually override it.
5. **Android APK Release on Every Mobile Rebuild**:
   - Every time `apps/mobile` is rebuilt or updated, an Android `.apk` (`finn-<tag>.apk`) MUST be built and attached to a GitHub Release.
   - Automated via `.github/workflows/android-apk-release.yml` on pushes touching `apps/mobile/**` or `packages/api-client/**`, and runnable locally via `scripts/build-release-apk.ps1` / `scripts/build-release-apk.sh`.
   - Never commit `.apk` binaries directly into Git; distribute them strictly as GitHub Release assets.
6. **Mobile UI/UX Design System & Keyboard-Safe Screens/Modals**:
   - Read `apps/mobile/UI_UX.md` before creating or modifying mobile screens, components, styles, modals, or user flows.
   - Import colors, spacing, radii, typography, shadows, and chart palettes from `@/constants/theme` (or `@/constants/design-tokens` in Node-tested pure TypeScript) and reuse shared primitives (`KeyboardSheetModal`, `MagneticModalScrollView`, `DetailRow`, `TypeSwitcher`, `TransactionRow`) instead of hardcoding ad-hoc hex values or duplicate modals.
   - Every existing and future screen or modal in `apps/mobile` that contains text/numeric inputs MUST adjust smoothly for the soft keyboard (`android.softwareKeyboardLayoutMode: "resize"`, `KeyboardAvoidingView`, `KeyboardSheetModal`, and `keyboardShouldPersistTaps="handled"`).
   - Opening the keyboard must never close an input modal or obscure the active input field.
7. **Keep Technical Documentation Updated**:
   - Keep all relevant technical docs (`apps/mobile/ARCHITECTURE.md`, `apps/mobile/UI_UX.md`, `requirements.md`, `AGENTS.md`, and module `README.md` files) updated in the same commit whenever architecture, UI/UX tokens or patterns, business rules, thresholds, APIs, or schemas change.
   - Read `apps/mobile/ARCHITECTURE.md` before modifying mobile business logic, SQLite schema, prediction/guessing heuristics, SMS sync, or recurring schedules, and read `apps/mobile/UI_UX.md` before modifying mobile UI/UX.
8. **Caveman Communication Default**:
   - Use the `caveman` skill whenever possible for chat responses to minimize token usage while preserving every technical fact and negation.
   - Keep persisted artifacts (code, comments, commit messages, and documentation files) in normal, clean technical English.

---

## 3. Fast Verification Commands

Always run these before completing any task:

```bash
# Run all Python API tests (zero network dependency)
pytest

# Run linter
ruff check .

# Format code
ruff format .

# Single-command complete check (Windows)
powershell -ExecutionPolicy Bypass -File scripts/check.ps1

# Regenerate TypeScript client after API changes
powershell -ExecutionPolicy Bypass -File scripts/gen-api-client.ps1

# Build Android APK and publish to GitHub Releases (add -SkipUpload for local build only)
powershell -ExecutionPolicy Bypass -File scripts/build-release-apk.ps1
```

---

## 4. Coding Conventions
- Python 3.11+ type hints (`from __future__ import annotations`).
- Use `Annotated[...]` for FastAPI dependencies.
- Keep modules focused (< 300 lines). Avoid monolithic files.
