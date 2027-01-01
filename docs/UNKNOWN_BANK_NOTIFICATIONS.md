# Handling Unknown & Unseen Bank Notification Formats (SMS & DFA Email)

Technical reference and operational log describing how Finn currently handles unknown bank SMS templates in production (`apps/mobile/src/services/sms-parser.ts`) and the multi-tier pipeline for ingesting, quarantining, and promoting new bank SMS and Dedicated Forwarding Address (DFA) email formats without risking ledger corruption.

---

## 1. Core Safety Principle: Zero Hallucinated Ledger Mutations

Bank notifications mix real financial movements with high-noise non-ledger traffic:
- 3DS / OTP authentication codes (`Code: 482910`, `Don't share this code`)
- Declined card authorizations & insufficient-funds alerts
- Card login, Apple Pay / Google Pay provisioning, and password notices
- Promotional loan offers, loyalty bonus points, and fee reminders
- Partial holds vs settled multi-currency captures

**Hard Invariant:** An unrecognized template must **never** guess a random number out of free text and auto-insert a transaction. Every notification passes through strict non-financial exclusions first, deterministic parsing second, and balance-reconciliation backstops third.

---

## 2. What Finn Does Today (Current Production Behavior)

### 2.1 Sender Detection & Bound-Thread Fallback (`src/services/sms-parser.ts`)
1. **Thread Discovery (`detectBankSender`)**:
   - Known sender allowlists:
     - **TBC Bank**: `TBC SMS`, `TBC`, `TBC BANK`, `TBCBANK` (`src/services/sms-parsers/tbc.ts`)
     - **Credo Bank**: `CREDO BANK`, `CREDO`, `MYCREDO`, `CREDOBANK` (`src/services/sms-parsers/credo.ts`)
   - In `SmsThreadPickerModal`, recognized senders appear with bank badges, while **any** Android SMS thread can still be bound manually by the user to an account (`account_sms_bindings`).
2. **Bound-Thread Fallback (`allowBoundFallback = true`)**:
   - During `syncBoundSmsThreads` (`src/services/sms-sync.ts`), `parseBankSms(sender, body, true)` is invoked with `allowBoundFallback = true`.
   - If a bank changes its alphanumeric sender ID (e.g., roaming gateway number or regional short code) on an already-bound thread, Finn automatically runs all TBC (`T1`–`T6`) and Credo (`C1`–`C6`) parsers against the body instead of dropping the message on sender mismatch.

### 2.2 Tier 0 Safety Exclusions Run First (`tbc.ts`, `credo.ts`)
Before any amount regex is evaluated, explicit exclusion patterns immediately return `null`:
- OTP / 3D-Secure / verification codes
- Declined / failed / insufficient-balance notices
- Standalone loyalty/cashback point accrual notices
- Mobile-banking login and wallet activation alerts

### 2.3 Unmatched Format Outcome & Balance Reconciliation Backstop
When a message on a bound thread is **neither** excluded **nor** matched by rules `T1`–`T6` / `C1`–`C6`:
1. `parseBankSms` returns `null`.
2. `analyzeSmsMessages` (`src/services/sms-matching.ts`) skips creating an `sms_suggestions` row — zero false suggestions and zero corrupted balances.
3. **Automatic Residual Detection (`BalanceWarningCard`)**:
   - As soon as **any subsequent** known SMS on that account includes a `remainingBalance` field (`Available: 1 240.50 GEL`), `updateAccountSmsBalance` updates `account_sms_bindings.last_sms_balance`.
   - `listAccountBalanceWarnings` (`src/db/sms-reconciliation.ts`) compares `last_sms_balance` against `account.balance + pending_sms_delta`.
   - If the skipped unknown SMS caused a real balance movement `>= 1.0` currency unit (`MIN_BALANCE_ADJUSTMENT_DIFF`), Finn surfaces a yellow **Balance Mismatch Warning** card on the Feed with the exact missing delta and a **1-Tap Balance Adjustment** action so account net worth stays accurate even before a parser rule exists for the new template.

---

## 3. Multi-Tier Architecture for Unknown SMS & DFA Email Formats

As Finn expands beyond TBC & Credo SMS to arbitrary banks and Dedicated Forwarding Address (DFA) inbound emails (Cloudflare Email Worker -> KV queue -> mobile pull), unknown formats are handled through a 4-tier pipeline:

```mermaid
flowchart TD
    A["Inbound SMS (Bound Thread) or DFA Email (Cloudflare Worker)"] --> B["Tier 0: Non-Transaction Guardrails (OTP, 3DS, Declined, Login, Promo)"]
    B -- "Matched Exclusion" --> X["Drop Immediately (Never Log PII/OTP)"]
    B -- "Passed" --> C["Tier 1: Deterministic Bank Rule Registry (Hermes-Safe Positional Regex)"]
    C -- "Matched (Confidence = 1.0)" --> D["Normal Two-Pass Sync + Category Scoring"]
    C -- "Unmatched" --> E["Tier 2: Generic Structural Extractor (Bound Sources Only)"]
    E -- "High-Confidence Amount + Currency + Direction" --> F["Pending Suggestion Tagged 'Unverified Format' (Never Auto-Accepted)"]
    E -- "Ambiguous / Missing Direction or Amount" --> G["Tier 3: PII-Redacted Quarantine Log (unparsed_notifications)"]
    G --> H["Tier 4: Structural Skeleton Clustering & Deterministic Rule Promotion"]
```

### Tier 0 — Hard Non-Financial Guardrails (Pre-Quarantine)
- Rejects OTPs, verification links, magic sign-in URLs, declined notices, and marketing footers **before** either heuristic extraction or quarantine logging.
- Guarantees one-time security codes and magic links are **never** written to diagnostic logs or telemetry.

### Tier 1 — Deterministic Bank Rule Registry (`rule_id` Versioned)
- Fast, zero-allocation, Hermes-compatible positional regex rules (`m[1]`, `m[2]`, never named capture groups `(?<name>...)` which crash older Hermes Android builds).
- Extracts canonical `ParsedBankSms` / `ParsedBankNotification` fields:
  - `bank`, `ruleId`, `kind`, `direction` (`inflow` / `outflow`)
  - `amount`, `currency`, optional `originalAmount` + `originalCurrency`
  - normalized `merchant` (`normalizeSmsMerchant`), optional `remainingBalance` + `balanceCurrency`
  - `isReversal` flag (for 24-hour reversal pairing in Pass 1)

### Tier 2 — Generic Structural Extractor (Bound Threads & Verified Bank Domains Only)
For bound threads or DKIM-verified bank sender domains whose body misses Tier 1:
1. **Currency + Amount Anchor**: requires an explicit ISO 4217 code or unambiguous currency symbol (`GEL`, `USD`, `EUR`, `₾`, `$`, `€`) adjacent to a valid decimal number (`12.50`, `1,240.00`, `1 240,50`), distinct from any trailing `Balance:` / `ნაშთი:` / `Остаток:` clause.
2. **Unambiguous Direction Keyword**:
   - Outflow lexicon (EN / KA / RU): `payment`, `purchase`, `paid`, `debit`, `withdrawal`, `sent`, `გადახდა`, `განაღდება`, `ჩამოჭრა`, `оплата`, `списание`.
   - Inflow lexicon (EN / KA / RU): `credited`, `received`, `deposit`, `refund`, `salary`, `ჩარიცხვა`, `დაბრუნება`, `зачисление`, `пополнение`.
   - If **both** or **neither** direction classes match, Tier 2 refuses to guess and routes to Tier 3 Quarantine.
3. **Merchant & Balance Clause Isolation**: strips card masks (`*1234`, `****5678`), timestamps, and balance suffixes; extracts `at <MERCHANT>` / `Merchant: <MERCHANT>` when present.
4. **UI Safeguard**: Tier 2 matches enter `sms_suggestions` strictly as `status = 'pending'` with `rule_id = 'GENERIC_HEURISTIC_V1'` (never auto-committed without user tap).

### Tier 3 — PII-Redacted Unknown Format Quarantine Log
When a bound SMS or forwarded DFA bank email passes Tier 0 (looks financial, contains numbers/currency, not an OTP) but fails Tier 1 (and/or Tier 2):

1. **On-Device Sanitizer (`redactNotificationForLog`)** strips sensitive tokens before storage or export:
   - Card PANs / masks & IBANs (`GE\d{2}[A-Z]{2}\d{16}` -> `<IBAN>`, `\b\d{12,19}\b` -> `<PAN>`, `\*\d{4}` -> `*<LAST4>`)
   - 4–8 digit standalone codes (`\b\d{4,8}\b` not attached to currency/date -> `<CODE>`)
   - Email addresses & phone numbers -> `<EMAIL>`, `<PHONE>`
   - Exact decimal amounts -> `<AMT>` in the structural skeleton (`skeleton_hash`), so identical templates group together!
2. **Quarantine Schema (`unparsed_notifications` / GCP Cloud Logging `finn_unparsed_bank_format`)**:
   - `id`, `channel` (`'sms' | 'email_dfa'`), `sender_domain_or_alias`, `skeleton_hash`, `redacted_sample`, `detected_currencies`, `occurrence_count`, `first_seen_at`, `last_seen_at`, `resolved_rule_id`.
3. **User Feedback Loop**:
   - Subtle non-intrusive badge in Settings / SMS section (`N unrecognized bank message(s) skipped`) allowing the user to either:
     - Tap **Create Transaction Manually** (prefilling any detected amount/timestamp), or
     - Tap **Export Sanitized Samples** (`.ndjson` / Google Cloud Logging) so new deterministic Tier 1 rules can be synthesized and unit-tested.

### Tier 4 — Template Clustering & Rule Promotion Workflow
1. Group quarantined samples by `(sender_domain_or_alias, skeleton_hash)` ordered by `occurrence_count DESC`.
2. Author a positional-regex Tier 1 rule (`<BANK>_<KIND>_V1`) + fixture cases in `apps/mobile/tests/sms-parser.test.mjs` (covering standard purchase, foreign-currency purchase, ATM withdrawal, transfer/deposit, reversal, and negative OTP/decline tests).
3. Ship via OTA / APK release; on rescan within the 14-day lookback window, previously skipped messages on the bound thread are picked up cleanly and deduplicated against any manual adjustment or transaction via Finn's 4-layer matcher (`src/services/sms-matching.ts`).

---

## 4. Operational Format Coverage Log

| Date | Channel | Institution / Sender | Status | Rules & Coverage | Notes |
|---|---|---|---|---|---|
| 2026-12 | Android SMS | **TBC Bank** (`TBC SMS`, `TBC`, `TBC BANK`, `TBCBANK`) | Production (Tier 1) | `T1`–`T6` (`src/services/sms-parsers/tbc.ts`) | Covers POS/online card payments, foreign-currency authorizations + settled delta, ATM withdrawals, P2P/IBAN inflows & outflows, refunds, reversals (24h pairing), and Georgian/English templates. |
| 2026-12 | Android SMS | **Credo Bank** (`CREDO BANK`, `CREDO`, `MYCREDO`, `CREDOBANK`) | Production (Tier 1) | `C1`–`C6` (`src/services/sms-parsers/credo.ts`) | Covers card purchases, ATM cashouts, incoming/outgoing transfers, savings interest (`interest_income` balance-filter guard on non-savings accounts), and OTP/decline exclusions. |
| 2026-12 | Android SMS | Custom / gateway aliases on bound threads | Production (Fallback + Balance Backstop) | `parseBankSms(..., allowBoundFallback = true)` + `BalanceWarningCard` | Runs TBC + Credo rules regardless of sender string; any unparsed template changing balance `>= 1.0` triggers 1-tap residual adjustment warning. |
| 2027-01 | Email (DFA) | Cloudflare Email Worker -> KV queue | Infrastructure Ready | Pending sample bank emails for Tier 1 HTML/text MIME parsers | Worker & KV configured; MIME text extraction + Tier 0–3 quarantine pipeline ready to bind per account once first bank email samples are captured. |
