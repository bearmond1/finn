# AGENTS.md — AI Engineering Instructions for Finn

## 1. Project Overview & Architecture
Finn is an offline-first personal finance platform starting as a Python CLI, evolving into a cloud sync backend with mobile and web apps.

### Core Stack
- **CLI Framework**: Typer with Rich formatting. Binary name is `finn`.
- **Local DB**: DuckDB in-process file at `~/.local/share/finn/finn.db` (or Windows `%LOCALAPPDATA%/finn/finn.db`).
- **Local Data Access**: Raw SQL via DuckDB Python API (`duckdb.connect()`). **NO ORM**.
- **Backend API**: FastAPI (`finnapi`) with async endpoints under `/api/v1`.
- **Server DB**: PostgreSQL with raw SQL via `asyncpg` connection pool. **NO SQLAlchemy / NO Alembic**.
- **Migrations**: Custom numbered `.sql` runner in `finncore/migrations/` (local) and `finnapi/migrations/` (server).
- **Validation**: Pydantic v2 models everywhere.
- **Sync Model**: Single-active-device. Local DuckDB is source of truth. Server is relay + backup.

### Directory Structure
```
apps/
└── mobile/           # Expo React Native app (offline SQLite, zero ORM, sync client)
fin/
├── finncore/         # Models, DuckDB logic, migrations, categories seed
├── finncli/          # Typer CLI subcommands (account, category, transaction, export, auth, sync)
├── finnapi/          # FastAPI server (asyncpg, raw SQL, JWT auth, sync, export)
packages/
└── api-client/       # Auto-generated TypeScript client (never edit schema.d.ts manually)
scripts/
├── check.ps1 / .sh           # Single-command linter + test suite runner
├── build-release-apk.ps1/.sh # Build Android .apk and attach to GitHub Releases
└── gen-api-client.*          # Codegen script (OpenAPI -> TypeScript)
.github/
└── workflows/
    └── android-apk-release.yml # CI workflow: builds .apk and attaches to GitHub Releases
tests/                        # Fast, zero-dependency pytest test suite
```

---

## 2. Strict Architectural Invariants

1. **NO SQLAlchemy or Alembic**:
   - Both local and server use raw SQL and custom migration runners. Do not introduce an ORM.
2. **Account Currency & Cross-Currency Transactions**:
   - **Desktop CLI (`finncore`)**: Every transaction currency matches its account currency (`exchange_rate = 1.0`, `converted_amount = amount`).
   - **Mobile (`apps/mobile`)**: Expense/income transactions may use a different currency from the selected account; each transaction stores `amount` (typed in `currency`), `exchange_rate` (`1 txn.currency = rate account.currency`), and `converted_amount` (in `account.currency`). Account balances, pie chart, spending trend, and SMS reconciliation sum `converted_amount`. Transfers remain strictly same-currency between source and destination accounts. Regular same-currency transactions store `exchange_rate = 1.0`, `converted_amount = amount` and hide conversion fields in UI.
3. **Single-Active-Device Sync Protocol (OD-4)**:
   - On `push`: local records overwrite server records if `updated_at` is newer or equal.
   - If another device pushed since the last local pull, server returns `409 Conflict` unless `--force` is set.
   - On `pull`: server records update local DB.
   - On `pull --full`: local DB is replaced completely.
4. **Time & Timezone Precision**:
   - Transactions automatically capture system date, time, timezone string (e.g. `+04:00`), and `timestamp_unix` (epoch seconds).
   - `timestamp_unix` is computed automatically; users cannot manually override it.
5. **Safe CLI Defaults**:
   - `finn transaction add`: default account is the most recently created active account.
   - Default category is `Other` (or `Other Income` for income).
   - Default type is `expense`.
6. **Android APK Release on Every Mobile Rebuild**:
   - Every time `apps/mobile` is rebuilt or updated, an Android `.apk` (`finn-<tag>.apk`) MUST be built and attached to a GitHub Release.
   - Automated via `.github/workflows/android-apk-release.yml` on pushes touching `apps/mobile/**` or `packages/api-client/**`, and runnable locally via `scripts/build-release-apk.ps1` / `scripts/build-release-apk.sh`.
   - Never commit `.apk` binaries directly into Git; distribute them strictly as GitHub Release assets.
7. **Keyboard-Safe Mobile Screens & Modals**:
   - Every existing and future screen or modal in `apps/mobile` that contains text/numeric inputs MUST adjust smoothly for the soft keyboard (`android.softwareKeyboardLayoutMode: "resize"`, `KeyboardAvoidingView`, `KeyboardSheetModal`, and `keyboardShouldPersistTaps="handled"`).
   - Opening the keyboard must never close an input modal or obscure the active input field.
8. **Keep Technical Documentation Updated**:
   - Keep all relevant technical docs (`apps/mobile/ARCHITECTURE.md`, `requirements.md`, `AGENTS.md`, and module `README.md` files) updated in the same commit whenever architecture, business rules, thresholds, APIs, or schemas change.
   - Read `apps/mobile/ARCHITECTURE.md` before modifying mobile business logic, SQLite schema, prediction/guessing heuristics, SMS sync, or recurring schedules.
9. **Caveman Communication Default**:
   - Use the `caveman` skill whenever possible for chat responses to minimize token usage while preserving every technical fact and negation.
   - Keep persisted artifacts (code, comments, commit messages, and documentation files) in normal, clean technical English.

---

## 3. Fast Verification Commands

Always run these before completing any task:

```bash
# Run all unit and integration tests (zero network dependency)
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
- Use `Annotated[...]` for Typer options, Click arguments, and FastAPI dependencies.
- Subcommands support `-h` alongside `--help` (`context_settings={"help_option_names": ["-h", "--help"]}`).
- Keep modules focused (< 300 lines). Avoid monolithic files.
