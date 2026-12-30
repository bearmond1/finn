# finnapi – Personal Finance Cloud Sync & Open Data API

FastAPI backend for the Finn personal finance ecosystem, built with Python 3.11+, FastAPI, PostgreSQL (`asyncpg`, raw SQL, no ORM), Pydantic v2, and self-hosted JWT authentication.

## Installation

```bash
cd fin
pip install -e ".[dev]"
```

## Running Locally

### With Docker Compose (from repository root)

```bash
docker compose up --build
```

### Direct Uvicorn

```bash
finn-api
# or
uvicorn finnapi.main:app --host 0.0.0.0 --port 8000 --reload
```

## Configuration

Environment variables (see `finnapi/config.py`):

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/finndb` | PostgreSQL connection string |
| `SECRET_KEY` | `dev-secret-key-change-in-production-1234567890` | JWT signing secret (override in production) |

## API Endpoints

- `GET /health` – Service health check
- `GET /openapi.json` – Auto-generated OpenAPI schema
- `/api/v1/auth` – Registration and JWT login
- `/api/v1/accounts` – Account CRUD and calculated balances
- `/api/v1/categories` – Category tree CRUD
- `/api/v1/transactions` – Transaction CRUD and filtering
- `/api/v1/sync` – Single-active-device `push`, `pull`, and `status` (`accounts`, `categories`, `transactions`, `recurring_transactions`, `prediction_corrections`)
- `/api/v1/export` – Full JSON backup (`json`, including soft deletes, recurring rules, and prediction corrections) and transaction `parquet` export

## Regenerating the TypeScript Client

After modifying API routes or Pydantic models, regenerate `packages/api-client/src/schema.d.ts` from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/gen-api-client.ps1
```
