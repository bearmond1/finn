-- Migration 002: recurring_transactions, prediction_corrections, categories.kind, transactions.recurring_id

ALTER TABLE categories
    ADD COLUMN IF NOT EXISTS kind VARCHAR(20);

-- Backfill categories.kind for existing rows using category names and parent hierarchy
WITH RECURSIVE cat_tree AS (
    SELECT
        user_id,
        id,
        parent_id,
        name,
        (
            LOWER(TRIM(name)) IN (
                'income',
                'salary',
                'salary & wages',
                'freelance',
                'freelance & contract',
                'investments',
                'investments & dividends',
                'interest & yield',
                'gifts & grants',
                'refunds & reimbursements',
                'other income'
            )
            OR LOWER(name) LIKE '%income%'
        ) AS is_income
    FROM categories
    WHERE parent_id IS NULL
    UNION ALL
    SELECT
        c.user_id,
        c.id,
        c.parent_id,
        c.name,
        (
            ct.is_income
            OR LOWER(TRIM(c.name)) IN (
                'income',
                'salary',
                'salary & wages',
                'freelance',
                'freelance & contract',
                'investments',
                'investments & dividends',
                'interest & yield',
                'gifts & grants',
                'refunds & reimbursements',
                'other income'
            )
            OR LOWER(c.name) LIKE '%income%'
        ) AS is_income
    FROM categories c
    INNER JOIN cat_tree ct
        ON c.user_id = ct.user_id AND c.parent_id = ct.id
)
UPDATE categories c
SET kind = CASE WHEN ct.is_income THEN 'income' ELSE 'expense' END
FROM cat_tree ct
WHERE c.user_id = ct.user_id
  AND c.id = ct.id
  AND c.kind IS NULL;

UPDATE categories
SET kind = 'expense'
WHERE kind IS NULL;

ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS recurring_id UUID;

CREATE TABLE IF NOT EXISTS recurring_transactions (
    id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    series_id UUID NOT NULL,
    type VARCHAR(50) NOT NULL,
    amount DECIMAL(18,6) NOT NULL,
    currency VARCHAR(10) NOT NULL,
    account_id UUID NOT NULL,
    to_account_id UUID,
    category_id UUID,
    payee VARCHAR(255),
    note TEXT,
    frequency VARCHAR(50) NOT NULL,
    interval_count INTEGER NOT NULL DEFAULT 1,
    anchor_date DATE NOT NULL,
    scheduled_time VARCHAR(50),
    timezone VARCHAR(50),
    end_date DATE,
    next_due_date DATE NOT NULL,
    next_override_date DATE,
    auto_submit BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pg_recurring_user_updated
    ON recurring_transactions(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_pg_recurring_user_series
    ON recurring_transactions(user_id, series_id);

CREATE TABLE IF NOT EXISTS prediction_corrections (
    id UUID NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source VARCHAR(50) NOT NULL,
    field VARCHAR(50) NOT NULL,
    predicted_value TEXT,
    corrected_value TEXT,
    context_json TEXT,
    transaction_id UUID,
    sms_suggestion_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_pg_pred_corr_user_created
    ON prediction_corrections(user_id, created_at DESC);
