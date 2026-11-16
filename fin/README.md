# fin – Personal Finance CLI

A personal finance CLI built with Python, Typer, DuckDB, Pydantic v2, and Rich.

## Installation

```bash
cd fin
pip install -e .
```

## Usage

```bash
fin --help
fin account add
fin account list
fin category list
fin transaction add --type expense
fin transaction list
fin export csv --output transactions.csv
```

## Commands

### Accounts
- `fin account add` – Add a new account
- `fin account list` – List all accounts with balances
- `fin account edit <id>` – Edit an account
- `fin account archive <id>` – Archive an account

### Categories
- `fin category list` – List categories as a tree
- `fin category add` – Add a new category
- `fin category edit <id>` – Edit a category
- `fin category archive <id>` – Archive a category

### Transactions
- `fin transaction add --type [income|expense|transfer]` – Add a transaction
- `fin transaction list` – List transactions (with filters)
- `fin transaction edit <id>` – Edit a transaction
- `fin transaction delete <id>` – Soft-delete a transaction

### Export
- `fin export csv --output file.csv` – Export to CSV
- `fin export json --output file.json` – Export to JSON
- `fin export parquet --output file.parquet` – Export to Parquet

## Flags
- `--json` – Machine-readable JSON output on any command
- `--dry-run` – Preview destructive operations without executing

## Configuration

Config file: `~/.config/fin/config.toml` (Linux/Mac) or `~/AppData/Local/fin/config.toml` (Windows)

```toml
[currency]
default = "USD"
```
