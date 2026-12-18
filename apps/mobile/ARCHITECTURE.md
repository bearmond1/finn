# Finn Mobile (`apps/mobile`) — AI Architecture & Business Logic Reference

Compact technical reference for AI-assisted development. Read this before editing mobile business logic, predictions, SMS sync, recurring schedules, or SQLite schema. Update this file in the same commit whenever rules, thresholds, or schema change.

---

## 1. File & Symbol Index

| Subsystem | Path | Key Symbols |
|---|---|---|
| SQLite & migrations | `src/db/sqlite.ts` | `getDatabase`, `generateUUID`, `backfillAndEnsureIncomeCategories` |
| Core types | `src/db/types.ts` | `Account`, `Category`, `Transaction`, `RecurringTransaction`, `AccountSmsBinding`, `SmsSuggestion`, `AccountBalanceWarning` |
| Accounts, txns, guessing, map | `src/db/repo.ts` | `createTransaction`, `updateTransaction`, `getMedianAccountFromTransactions`, `guessDefaultsFromLocation`, `guessFromAccount`, `guessCategoryByAmount`, `listSpendingPlacesNear`, `listExpensesLastNDays`, `listTransactionsByRecurring`, `getBaseCurrency`, `isLocationGuessEnabled` |
| Categories | `src/db/categories.ts` | `filterCategoriesByType`, `getDefaultCategory`, `listTopUsedCategories`, `buildCategoryPathMap`, `buildCategoryTree`, `isIncomeCategory`, `isProtectedCategory` |
| Recurring engine | `src/db/recurring.ts` | `advanceRecurringDate`, `isRecurringOccurrenceDueNow`, `processAutoSubmitRecurring`, `listPendingApprovalRecurring`, `approveRecurringOccurrence`, `skipRecurringOccurrence`, `shiftNextAndKeepSchedule`, `shiftNextAndAlterSchedule` |
| SMS DB & warnings | `src/db/sms.ts` | `bindAccountSmsThread`, `unbindAccountSmsThread`, `listAccountBalanceWarnings`, `applyOneTapBalanceAdjustment`, `guessCategoryForSms`, `acceptSmsSuggestion`, `linkSmsSuggestionToExisting`, `enrichTransactionPayeeIfBlank` |
| SMS parser | `src/services/sms-parser.ts` | `detectBankSender`, `parseBankSms`, `normalizeSmsMerchant` |
| SMS sync & arrival GPS | `src/services/sms-sync.ts` | `requestSmsPermission`, `syncWatchedSmsSenders`, `syncBoundSmsThreads`, `checkBackgroundLocationPermission`, `requestBackgroundLocationPermission` |
| Native Android SMS module | `modules/finn-sms/` | `FinnSmsModule.kt` (`listThreads`, `listMessages`, `setWatchedSenders`, `getCapturedLocations`), `SmsLocationReceiver.kt`, `SmsLocationStore.kt`, `index.ts` |
| GPS & location guess | `src/services/location.ts` | `NEARBY_RADIUS_METERS`, `initLocationLifecycle`, `refreshLocationAndGuess`, `captureCurrentLocationFast`, `recomputeLocationGuess`, `useLocationSnapshot` |
| FX & currencies | `src/services/exchange-rates.ts`, `src/constants/currencies.ts` | `getExchangeRates`, `getCachedOrFallbackRates`, `convertToBaseCurrency`, `deduceSuggestedCurrencies` |
| Cloud sync | `src/services/sync.ts` | `getSyncMeta`, `saveSyncMeta`, `runSync` |
| Formatting & inputs | `src/utils/format.ts`, `src/hooks/use-magnetic-scroll.ts` | `formatMoney`, `isPrefilledZero`, `useMagneticScroll` |
| Screens | `src/app/` | `(tabs)/index.tsx` (Feed), `(tabs)/add.tsx`, `(tabs)/accounts.tsx`, `(tabs)/categories.tsx`, `(tabs)/settings.tsx`, `transaction/[id].tsx`, `account/[id].tsx`, `recurring.tsx`, `map.tsx` |
| Shared UI components | `src/components/` | `expense-pie-chart.tsx`, `keyboard-sheet-modal.tsx`, `magnetic-modal-scroll-view.tsx`, `sms-thread-picker-modal.tsx`, `category-tree-modal.tsx`, `currency-picker-modal.tsx`, `date-time-picker-modal.tsx`, `emoji-picker.tsx`, `transaction-edit-modals.tsx` |

---

## 2. Local SQLite Schema (`src/db/sqlite.ts`)

Raw `expo-sqlite` (`finn.db`), `PRAGMA foreign_keys = ON`, zero ORM. All schema evolution uses `CREATE TABLE IF NOT EXISTS` plus idempotent `PRAGMA table_info(...)` + `ALTER TABLE` guards.

| Table | Purpose / Mobile-Specific Columns |
|---|---|
| `accounts` | Core accounts; balance always computed via `calculateAccountBalance` (`initial_balance + income - expenses - transferOut + transferIn`) |
| `categories` | Hierarchical tree (`parent_id`), `kind` (`'expense' \| 'income'`, auto-backfilled by `backfillAndEnsureIncomeCategories`) |
| `transactions` | Core ledger; `exchange_rate = 1.0`, `converted_amount = amount`, `location_name`, `latitude`, `longitude`, `recurring_id` (links back to spawning recurring rule), `is_deleted` soft-delete |
| `recurring_transactions` | Versioned schedules: `series_id`, `anchor_date`, `scheduled_time`, `end_date`, `next_due_date`, `next_override_date`, `auto_submit`, `active` |
| `account_sms_bindings` | 1-to-1 `account_id -> (thread_id, sender_address, min_date_ms)` plus `last_sms_balance*` and `dismissed_balance_date_ms` |
| `sms_suggestions` | Extracted SMS queue keyed by `UNIQUE(account_id, sms_id)`; tracks `status` (`pending \| accepted \| dismissed \| reversed \| matched_existing`), `transaction_id`, `duplicate_of_txn_id`, `location_name`, `latitude`, `longitude` |
| `sync_meta` | Key-value store: `device_id`, `server_url`, `auth_token`, `auth_email`, `last_sync_at`, `base_currency`, `location_guess_enabled`, `fx_rates_<BASE>` |

---

## 3. Input Prediction & Guessing Rules

All frequency-based selectors use `pickTypicalId` (`src/db/repo.ts`): highest occurrence count (mode), tie-broken by latest `timestamp_unix`.

### 3.1 Add Transaction Draft & Preservation (`src/app/(tabs)/add.tsx`)
- Module-level `savedDraft` preserves user selections (`type`, `accountId`, `categoryId`, `amountStr`, `payee`, `note`, manual-pick flags) across tab switches and stack navigation until saved.
- Manual locks (`accountManuallyPickedRef`, `typeManuallyPickedRef`, `categoryManuallyPickedRef`) prevent background GPS updates or amount typing from overwriting an explicit user pick (critical: prevents picked `income` from flipping back to `expense`).

### 3.2 Default Account Precedence (Fresh Draft)
1. Explicit route param `params.accountId` (also locks `accountManuallyPickedRef`).
2. Location guess (`guessDefaultsFromLocation(lat, lon, 20)`): used **only** if `isLocationGuessEnabled()` is true **and** `matchCount >= MIN_LOCATION_GUESS_MATCHES` (`3` non-deleted transactions within `20 m` Haversine radius).
3. Most frequently used active account across all transactions (`getMedianAccountFromTransactions`).
4. Most recently created active account (`getLastActiveAccount`).
5. First active account in list.

### 3.3 Transaction Type & Category Precedence
- **Type** (if not manually picked): valid location guess type -> account's typical type (`guessFromAccount(accountId)`) -> `'expense'`.
- **Category** (`pickSuggestedCategoryForType`, always filtered by `filterCategoriesByType(allCats, targetType)` so income/expense categories never cross):
  1. Valid location guess (`>= 3` within `20 m`, matching `targetType` and `accountId`).
  2. Account's typical category for `targetType` (`guessFromAccount(accountId, targetType)`).
  3. Top used category for `targetType` with `usage_count > 0` (`listTopUsedCategories(targetType, 8)`).
  4. Default category for `targetType` (`Other` / `Other Income`) -> first valid category.
- **Amount-triggered override** (when user types `parsedAmount` and `!categoryManuallyPickedRef`):
  - Calls `guessCategoryByAmount(accountId, amount, lockedType?)` matching `ABS(amount - ?) < 0.005` on same account.
  - If `typeManuallyPickedRef` is true, strictly restricts match to that `type`; otherwise may switch `type` to the amount's typical type.

### 3.4 Account Currency Deduction (`deduceSuggestedCurrencies` in `src/constants/currencies.ts`)
Ordered deduplicated priority put above alphabetical A-Z list:
1. Currencies already used by existing accounts (ranked by account count).
2. Currency for current GPS `isoCountryCode` (`COUNTRY_TO_CURRENCY`).
3. Currency for device locale region/language (`LANGUAGE_TO_CURRENCY`).
4. Fallback `USD`, `EUR` if fewer than 2 suggestions.

### 3.5 SMS Category Prediction (`guessCategoryForSms` in `src/db/sms.ts`)
Filtered to `filterCategoriesByType(allCats, type)`:
1. Most recent non-deleted transaction with exact case-insensitive trimmed `payee` match and same `type`.
2. Event `kind` (`interest_income` -> Interest & Yield; `refund` -> Refunds & Reimbursements) or `KEYWORD_RULES` regex on normalized merchant.
3. `guessCategoryByAmount(accountId, amount, type)`.
4. `getDefaultCategory(type)` (`Other` / `Other Income`).

---

## 4. SMS Ingestion, Deduplication, Balance Warnings & Arrival GPS

### 4.1 Parser Rules (`src/services/sms-parser.ts`)
- Supported banks: **TBC Bank** (`TBC SMS`, `TBC`, `TBC BANK`, `TBCBANK`) and **Credo Bank** (`CREDO BANK`, `CREDO`, `MYCREDO`, `CREDOBANK`).
- **Hermes compatibility**: Use positional regex capture groups (`m[1]`, `m[2]`, ...) only — never named capture groups.
- **Exclusions run first**: 3DS/OTP codes (`Code: \d+`), declined/insufficient funds, standalone loyalty earn notices (`you've earned ...`), login/wallet activation notices.
- **Rules**: TBC `T1` (`TBC_REVERSAL`), `T2` (`TBC_CARD_WITH_BALANCE`), `T3` (`TBC_CARD_NO_BALANCE`), `T4` (`TBC_MONEY_TRANSFER_OUT`), `T5` (`TBC_DEPOSIT_IN`), `T6` (`TBC_AUTO_TRANSFER_OUT`); Credo `C1` (`CREDO_CARD_PAYMENT`), `C2` (`CREDO_UTILITY_PAYMENT`), `C3` (`CREDO_OUTGOING_TRANSFER`), `C4` (`CREDO_INCOMING_TRANSFER`), `C5` (`CREDO_CARD_REFUND`), `C6` (`CREDO_DEPOSIT_INTEREST`).
- **Never deduplicate SMS by `(body, minute)`**: identical back-to-back transit charges occur seconds apart. Always key strictly on Android `sms._id` (`UNIQUE(account_id, sms_id)`).

### 4.2 Two-Pass Sync Engine (`src/services/sms-sync.ts`)
- **Pass 1 (Chronological, with 14-day warmup lookback)**:
  - Pairs reversals (`kind === 'reversal'`) against matching prior outflow within `24 h` (`status = 'reversed'`; soft-deletes linked transaction if already accepted).
  - Resolves cross-currency SMS amounts using exact balance delta (`lastKnownBalance - remainingBalance`) when unbroken balance continuity exists; otherwise falls back to `convertToBaseCurrency` and annotates note with `(FX est.)`.
  - `shouldTrackBalanceOnAccount`: ignores `interest_income` balances on non-`savings`/`investment` accounts (prevents Credo deposit balances on shared thread from polluting checking/card accounts).
- **Pass 2 (4-Layer Deduplication & Enrichment)**:
  1. **Smart bind cutoff** (`sms-thread-picker-modal.tsx`): defaults to `'since_last'` (`stats.latestTimestampUnix * 1000`) when account already has `>= 1` transaction; `7d`/`today`/`30d`/`all`/`now` remain 1 tap away.
  2. **1-to-1 greedy matcher** (by closest `timestamp_unix`, transfers mapped to `inflow`/`outflow`; each existing txn claims at most 1 SMS):
     - **High confidence** (`±0.015` amount AND same calendar date or `±6 h`) -> silent `matched_existing`. Re-evaluates existing `'pending'` items on rescan so manual entries auto-clear delayed SMS.
     - **Medium confidence** (`±24 h` exact amount, OR cross-currency within `±3.5%` on same date / `±12 h`) -> stays `'pending'` with `duplicate_of_txn_id` banner (`Link & Skip` vs `Add Anyway`).
  3. **Balance-sync short-circuit**: on accounts with transactions or `|initial_balance| >= 0.01`, if an SMS balance matches Finn's `appBal` (`±0.01`) with no newer Finn txn `> 6 h` later, all SMS up through that timestamp auto-mark `matched_existing`.
  4. **Blank-payee enrichment** (`enrichTransactionPayeeIfBlank`): high-confidence match or `Link & Skip` backfills empty `payee` on non-transfer transactions with normalized SMS merchant.

### 4.3 Balance Mismatch Warnings (`listAccountBalanceWarnings` in `src/db/sms.ts`)
- `MIN_BALANCE_ADJUSTMENT_DIFF = 1.0`: never suggest balance adjustment when `|rawDiff| < 1.0` or residual `|effectiveDiff| < 1.0`.
- Pending SMS suppression: skips warning if all pending, non-duplicate pending, up-to-balance-timestamp pending, any single pending item (within `< 1.0`), or any subset (`<= 16` items, `±0.05` tol) explains `smsBal - appBal`.
- Partial pending accounting: subtracts `upToNonDupDelta` (or `upToAllDelta` if it shrinks residual without flipping sign) before computing `effectiveDiff = smsBal - appBal - accountedPendingDelta`. `applyOneTapBalanceAdjustment` adjusts by `effectiveDiff`.

### 4.4 Arrival-Time GPS Capture (`modules/finn-sms/`, `sms-sync.ts`)
- Permissions: `READ_SMS`, `RECEIVE_SMS` (auto-requested once per session on upgraded installs), `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, optional `ACCESS_BACKGROUND_LOCATION` (toggleable in Settings).
- `SmsLocationReceiver` listens to `android.provider.Telephony.SMS_RECEIVED` (`android:permission="android.permission.BROADCAST_SMS"`). Exits immediately unless sender is in `watched_senders` (`syncWatchedSmsSenders()` called on startup, bind, unbind, sync).
- Grabs fresh fix via `LocationManager.getCurrentLocation` (4.5s timeout on inline executor `Executor { it.run() }` to avoid deadlock behind `latch.await()`) or recent `lastKnownLocation` (`abs(age) <= 45s` fast path; fallback `-60s..30m` for GPS clock skew). Ring buffer stores up to 250 entries / 30 days in `SharedPreferences`.
- Matching in `sms-sync.ts`: normalized 120-char body snippet within `±5 m` -> closest timestamp within `±90 s` -> foreground snapshot fallback **only** for SMS `<= 90 s` old (never stamps current GPS onto historical SMS). Copies `latitude`/`longitude`/`location_name` onto created `Transaction` on `acceptSmsSuggestion`.

---

## 5. Recurring Transactions (`src/db/recurring.ts`, `src/app/recurring.tsx`)

- **Auto-submit (`auto_submit = 1`)**: `processAutoSubmitRecurring()` catches up due occurrences on startup, AppState active resume, and 20s Feed interval (capped at 366 iterations/rule).
- **Approval (`auto_submit = 0`)**: `listPendingApprovalRecurring()` populates `Waiting for Approval` at top of Feed (hidden when empty).
- **Time gating (`isRecurringOccurrenceDueNow`)**: dates `< today` due immediately; `> today` not due; `=== today` due all day when `scheduled_time` is null, or once local time `>= scheduled_time`.
- **Schedule shifting**:
  - **Keep schedule** (`shiftNextAndKeepSchedule`): sets `next_override_date` for next payment only; subsequent payments resume original `anchor_date` cadence (loop guards against double-charging if override skips past slots).
  - **Alter schedule** (`shiftNextAndAlterSchedule`): atomically sets `end_date = newDate - 1 day` and `active = 0` on current rule, inserts new active rule anchored to `newDate` with same `series_id`.
- **Transaction linkage**: `recordTransactionForRule` writes `recurring_id = rule.id`. Rule detail sheet loads `listTransactionsByRecurring(rule.id, rule.series_id)` so history persists across shifted versions. `transaction/[id].tsx` button `Create Recurring Payment` opens `/recurring` prefilled with `startDate` advanced monthly strictly past today.

---

## 6. FX, Location, Feed & UI Invariants

- **Base currency & FX**: `getBaseCurrency()` = `sync_meta.base_currency` -> first created account's currency -> `'USD'`. `getExchangeRates` fetches `open.er-api.com/v6/latest/<BASE>` with 24h SQLite cache (`fx_rates_<BASE>`) and built-in `FALLBACK_PER_USD` offline table.
- **Location capture (`src/services/location.ts`)**: `initLocationLifecycle()` refreshes on launch and foreground resume (`getLastKnownPositionAsync(15m)` -> `Accuracy.Balanced` 4.5s timeout -> `Accuracy.High` 6s timeout -> reverse geocode). `add.tsx` saves immediately and backfills GPS asynchronously via `captureCurrentLocationFast()` if fix was not ready. `transaction/[id].tsx` always renders the `Location` row (opens 3 km Leaflet `/map` when set, or captures current GPS when unset). Cloud sync `ON CONFLICT DO UPDATE` preserves location columns via `COALESCE`.
- **Feed (`src/app/(tabs)/index.tsx`)**: renders `ExpensePieChartCard` (last 30 days expenses, pure RN views, top 6 + `Other`, base currency on `All Accounts` or account currency when filtered) and caps initial `Recent Activity` at `10` transactions (`+20` per `Show more transactions` tap without re-scanning SMS).
- **UI invariants**:
  - Clear prefilled zeros (`isPrefilledZero`) on focus in numeric inputs; blank initial balance submits as `0`.
  - Keyboard-safe layouts everywhere (`KeyboardSheetModal`, `KeyboardAvoidingView`, `keyboardShouldPersistTaps="handled"`).
  - Magnetic overscroll (`useMagneticScroll`: `MAGNETIC_BOTTOM_GAP_DP = 32`, `MAX_OVERSCROLL_RATIO = 0.5`).
  - Swipe-left save on Add screen (`SWIPE_SAVE_THRESHOLD = -80` when `parsedAmount !== null`).
  - Number formatting (`formatMoney`): space thousands separator (`1 234 567.89`).
