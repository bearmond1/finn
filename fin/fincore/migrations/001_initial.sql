-- Migration 001: initial schema
-- schema_version table
CREATE TABLE IF NOT EXISTS schema_version (
    version    INTEGER PRIMARY KEY,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- accounts
CREATE TABLE IF NOT EXISTS accounts (
    id              VARCHAR PRIMARY KEY,
    name            VARCHAR NOT NULL,
    type            VARCHAR NOT NULL,
    currency        VARCHAR NOT NULL,
    initial_balance DECIMAL(18,6) NOT NULL DEFAULT 0,
    color           VARCHAR,
    icon            VARCHAR,
    note            VARCHAR,
    archived        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- categories
CREATE TABLE IF NOT EXISTS categories (
    id        VARCHAR PRIMARY KEY,
    name      VARCHAR NOT NULL,
    parent_id VARCHAR REFERENCES categories(id),
    icon      VARCHAR,
    color     VARCHAR,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    archived  BOOLEAN NOT NULL DEFAULT FALSE
);

-- transactions
CREATE TABLE IF NOT EXISTS transactions (
    id               VARCHAR PRIMARY KEY,
    type             VARCHAR NOT NULL,
    amount           DECIMAL(18,6) NOT NULL,
    currency         VARCHAR NOT NULL,
    exchange_rate    DECIMAL(18,6) NOT NULL DEFAULT 1,
    converted_amount DECIMAL(18,6) NOT NULL,
    account_id       VARCHAR NOT NULL REFERENCES accounts(id),
    to_account_id    VARCHAR REFERENCES accounts(id),
    category_id      VARCHAR REFERENCES categories(id),
    date             DATE NOT NULL,
    time             VARCHAR,
    timezone         VARCHAR,
    timestamp_unix   BIGINT NOT NULL,
    payee            VARCHAR,
    note             VARCHAR,
    tags             VARCHAR NOT NULL DEFAULT '[]',
    attachments      VARCHAR,
    location_name    VARCHAR,
    latitude         DOUBLE,
    longitude        DOUBLE,
    created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_deleted       BOOLEAN NOT NULL DEFAULT FALSE
);
