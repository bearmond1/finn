# Finn Mobile (`apps/mobile`) — AI Architecture & Business Logic Reference

Compact technical reference for AI-assisted development. Read this before editing mobile business logic, predictions, SMS sync, recurring schedules, or SQLite schema. Update this file in the same commit whenever rules, thresholds, or schema change.

---

## 1. File & Symbol Index

| Subsystem | Path | Key Symbols |
|---|---|---|
| SQLite & migrations | `src/db/sqlite.ts` | `getDatabase` (WAL + `busy_timeout=5000` + 13 secondary indexes + atomic init), `generateUUID`, `backfillAndEnsureIncomeCategories` |
| Core types | `src/db/types.ts` | `Account`, `Category`, `Transaction`, `RecurringTransaction`, `AccountSmsBinding`, `SmsSuggestion`, `AccountBalanceWarning` |
| DB barrel (zero-logic) | `src/db/repo.ts` | Re-exports `accounts`, `transactions`, `settings`, `predictions`, `categories`, `recurring`, `sms`, `utils/datetime` (no circular imports) |
| Accounts | `src/db/accounts.ts` | `listAccounts` (batched balance query), `calculateAccountBalance`, `getMedianAccountFromTransactions`, `validateTransferAccounts`, `createAccount`, `updateAccount` |
| Transactions | `src/db/transactions.ts` | `createTransaction` (enforces positive amount + single-currency transfer invariant), `updateTransaction`, `listTransactions`, `listExpensesLastNDays`, `listTransactionsByRecurring` |
| Settings KV | `src/db/settings.ts` | `getMetaValue`, `setMetaValue`, `deleteMetaValue`, `getBaseCurrency`, `setBaseCurrency`, `isLocationGuessEnabled` |
| Predictions & map | `src/db/predictions-math.ts`, `src/db/predictions.ts` | Pure `pickTypicalId`, `clusterSpendingPlaces`; DB `guessDefaultsFromLocation`, `guessFromAccount`, `guessCategoryByAmount`, `listSpendingPlacesNear` |
| Categories | `src/db/category-tree.ts`, `src/db/categories.ts` | Pure `KNOWN_INCOME_CATEGORY_NAMES`, `isIncomeCategory`, `isProtectedCategory`, `buildCategoryPathMap`, `buildCategoryTree`; DB `listCategories`, `listCategoriesRaw`, `filterCategoriesByType`, `getDefaultCategory`, `listTopUsedCategories`, atomic `deleteCategory` (also reassigns `sms_suggestions.category_id`) |
| Recurring engine | `src/db/recurring-schedule.ts`, `src/db/recurring-runner.ts`, `src/db/recurring.ts` | Pure `advanceRecurringDate`, `computeNextDueDate`, `isRecurringOccurrenceDueNow`, `formatRecurrenceSummary`; atomic `processAutoSubmitRecurring`, `listPendingApprovalRecurring`, `approveRecurringOccurrence`, `skipRecurringOccurrence`, `shiftNextAndKeepSchedule`, `shiftNextAndAlterSchedule` |
| SMS DB & warnings | `src/db/sms-bindings.ts`, `src/db/sms-reconciliation-math.ts`, `src/db/sms-reconciliation.ts`, `src/db/sms-suggestions.ts`, `src/db/sms.ts` | Atomic `bindAccountSmsThread`, `unbindAccountSmsThread`, `acceptSmsSuggestion` (`status='pending'` guard), `markSmsReversed`, `linkSmsSuggestionToExisting`; pure `subsetMatchesTargetCents`, `isDiffExplainedByPending`, `computeEffectiveBalanceDiff`; `listAccountBalanceWarnings`, `applyOneTapBalanceAdjustment`, `guessCategoryForSms`, `upsertSmsSuggestion` (`string \| null`) |
| SMS parsers | `src/services/sms-parsers/{types,merchant,tbc,credo}.ts`, `src/services/sms-parser.ts` | `detectBankSender`, `parseBankSms`, `normalizeSmsMerchant`, `tryParseTbcBody`, `tryParseCredoBody` |
| SMS sync & arrival GPS | `src/services/sms-permissions.ts`, `src/services/sms-matching.ts`, `src/services/sms-sync.ts` | Permissions (`requestSmsPermission`, `syncWatchedSmsSenders`, background location); pure Pass-1/Pass-2 matching (`analyzeSmsMessages`, `findHighConfidenceMatch`, `findMediumConfidenceMatch`, `findBalanceSyncCutoff`, `matchCapturedLocation`); atomic serialized `syncBoundSmsThreads` |
| Native Android SMS module | `modules/finn-sms/` | `FinnSmsModule.kt`, `SmsLocationReceiver.kt`, `SmsLocationStore.kt`, `index.ts` |
| GPS & location guess | `src/services/location.ts` | `NEARBY_RADIUS_METERS`, `initLocationLifecycle`, `refreshLocationAndGuess`, `captureCurrentLocationFast`, `recomputeLocationGuess`, `useLocationSnapshot` |
| FX & currencies | `src/services/fx-math.ts`, `src/services/exchange-rates.ts`, `src/constants/currencies.ts` | Pure `convertToBaseCurrency`, `buildFallbackRates`; cached/deduped `getExchangeRates` (8s timeout), `getCachedOrFallbackRates`, `deduceSuggestedCurrencies` |
| Cloud sync | `src/services/sync.ts` | `getSyncMeta`, `saveSyncMeta`, atomic serialized `runSync` (strict `@finn/api-client` types, safe JSON parsing, preserves `0` coords & `attachments`) |
| Shared utilities & hooks | `src/utils/{datetime,geo,format,errors,transaction-display,sms-lookback}.ts`, `src/hooks/{use-magnetic-scroll,use-add-transaction-draft}.ts` | Calendar validation (`isValidYmd`), `haversineMeters`, `formatMoney`, `round2`, `isPrefilledZero`, `getErrorMessage`, `safeJsonParse`, `useMagneticScroll`, `useAddTransactionDraft` |
| Screens | `src/app/` | `(tabs)/index.tsx` (Feed), `(tabs)/add.tsx`, `(tabs)/accounts.tsx`, `(tabs)/categories.tsx`, `(tabs)/settings.tsx`, `transaction/[id].tsx`, `account/[id].tsx`, `recurring.tsx`, `map.tsx` |
| Shared & feature UI | `src/components/` | `transaction-row.tsx`, `balance-warning-card.tsx`, `shift-recurring-modal.tsx`, `expense-pie-chart.tsx`, `keyboard-sheet-modal.tsx`, `magnetic-modal-scroll-view.tsx`, `sms-thread-picker-modal.tsx`, `category-tree-modal.tsx`, `currency-picker-modal.tsx`, `date-time-picker-modal.tsx`, `emoji-picker.tsx` (data in `src/constants/emojis.ts`), `transaction-edit-modals.tsx`, `ui/{type-switcher,detail-row}.tsx`, `feed/`, `add/`, `accounts/`, `recurring/`, `categories/`, `settings/`, `sms/` |
| Mobile unit tests | `tests/` | Zero-dependency Node 24 test suite (`npm --prefix apps/mobile run test`; also run by `scripts/check.ps1` and `scripts/check.sh`) |

---

## 2. Local SQLite Schema (`src/db/sqlite.ts`)

Raw `expo-sqlite` (`finn.db`), `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`, `PRAGMA foreign_keys = ON`, zero ORM. All schema evolution uses `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` (13 secondary indexes covering balances, feed, category usage, geo, payee lookup, recurring schedules, and SMS matching), and idempotent `PRAGMA table_info(...)` + `ALTER TABLE` guards inside an atomic `withTransactionSync` init block. Multi-statement mutations (`runSync` pull, `syncSingleAccountBinding`, `deleteCategory`, `processAutoSubmitRecurring`, `approveRecurringOccurrence`, `shiftNextAndAlterSchedule`, `bindAccountSmsThread`, `unbindAccountSmsThread`, `acceptSmsSuggestion`, `markSmsReversed`, `linkSmsSuggestionToExisting`, `saveSyncMeta`) run inside `db.withTransactionSync(...)`.

| Table | Purpose / Mobile-Specific Columns |
|---|---|
| `accounts` | Core accounts; balance computed via batched `getAccountDeltasMap` / `calculateAccountBalance` (`initial_balance + income - expenses - transferOut + transferIn`) |
| `categories` | Hierarchical tree (`parent_id`), `kind` (`'expense' \| 'income'`, auto-backfilled by `backfillAndEnsureIncomeCategories` including all 7 default income children) |
| `transactions` | Core ledger; `exchange_rate = 1.0`, `converted_amount = amount`, `location_name`, `latitude`, `longitude`, `recurring_id` (links back to spawning recurring rule), `is_deleted` soft-delete |
| `recurring_transactions` | Versioned schedules: `series_id`, `anchor_date`, `scheduled_time`, `end_date`, `next_due_date`, `next_override_date`, `auto_submit`, `active` |
| `account_sms_bindings` | 1-to-1 `account_id -> (thread_id, sender_address, min_date_ms)` plus `last_sms_balance*` and `dismissed_balance_date_ms` |
| `sms_suggestions` | Extracted SMS queue keyed by `UNIQUE(account_id, sms_id)`; tracks `status` (`pending \| accepted \| dismissed \| reversed \| matched_existing`), `transaction_id`, `duplicate_of_txn_id`, `location_name`, `latitude`, `longitude` |
| `sync_meta` | Key-value store: `device_id`, `server_url`, `auth_token`, `auth_email`, `last_sync_at`, `base_currency`, `location_guess_enabled`, `fx_rates_<BASE>` |

---

## 3. Input Prediction & Guessing Rules

All frequency-based selectors use `pickTypicalId` (`src/db/predictions-math.ts`) or equivalent SQL `GROUP BY ... ORDER BY COUNT(*) DESC, MAX(timestamp_unix) DESC LIMIT 1`: highest occurrence count (mode), tie-broken by latest `timestamp_unix`.

### 3.1 Add Transaction Draft & Preservation (`src/hooks/use-add-transaction-draft.ts`, `src/app/(tabs)/add.tsx`)
- Module-level `savedDraft` preserves user selections (`type`, `accountId`, `categoryId`, `amountStr`, `payee`, `note`, manual-pick flags) across tab switches and stack navigation until saved.
- Manual locks (`accountManuallyPickedRef`, `typeManuallyPickedRef`, `categoryManuallyPickedRef`) prevent background GPS updates or amount typing from overwriting an explicit user pick (critical: prevents picked `income` from flipping back to `expense`).
- Live timestamp clock is isolated inside `LiveTimestampBadge` (`src/components/add/live-timestamp-badge.tsx`) and pauses when blurred or when `customDateTime` is set.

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
3. Currency for device locale region/language (`LANGUAGE_TO_CURRENCY`, strips BCP-47 extension subtags `-u-`/`-t-`/`-x-`).
4. Fallback `USD`, `EUR` if fewer than 2 suggestions.

### 3.5 SMS Category Prediction (`guessCategoryForSms` in `src/db/sms-suggestions.ts`)
Filtered to `filterCategoriesByType(allCats, type)` (accepts optional preloaded `cachedCategories` to avoid per-SMS category scans):
1. Most recent non-deleted transaction with exact case-insensitive trimmed `payee` match and same `type`.
2. Event `kind` (`interest_income` -> Interest & Yield; `refund` -> Refunds & Reimbursements) or `KEYWORD_RULES` regex on normalized merchant.
3. `guessCategoryByAmount(accountId, amount, type)`.
4. `getDefaultCategory(type)` (`Other` / `Other Income`).

---

## 4. SMS Ingestion, Deduplication, Balance Warnings & Arrival GPS

### 4.1 Parser Rules (`src/services/sms-parsers/`, `src/services/sms-parser.ts`)
- Supported banks: **TBC Bank** (`TBC SMS`, `TBC`, `TBC BANK`, `TBCBANK`) and **Credo Bank** (`CREDO BANK`, `CREDO`, `MYCREDO`, `CREDOBANK`).
- **Hermes compatibility**: Use positional regex capture groups (`m[1]`, `m[2]`, ...) only — never named capture groups. Amount patterns require a leading digit (`\d[\d,]*(?:\.\d{1,2})?`) and `Number.isFinite` checks so malformed/comma-only strings never produce `NaN`.
- **Exclusions run first**: 3DS/OTP codes (`Code: \d+`), declined/insufficient funds, standalone loyalty earn notices (`you've earned ...`), login/wallet activation notices.
- **Rules**: TBC `T1` (`TBC_REVERSAL`), `T2` (`TBC_CARD_WITH_BALANCE`), `T3` (`TBC_CARD_NO_BALANCE`), `T4` (`TBC_MONEY_TRANSFER_OUT`), `T5` (`TBC_DEPOSIT_IN`), `T6` (`TBC_AUTO_TRANSFER_OUT`); Credo `C1` (`CREDO_CARD_PAYMENT`), `C2` (`CREDO_UTILITY_PAYMENT`), `C3` (`CREDO_OUTGOING_TRANSFER`), `C4` (`CREDO_INCOMING_TRANSFER`), `C5` (`CREDO_CARD_REFUND`), `C6` (`CREDO_DEPOSIT_INTEREST`).
- **Never deduplicate SMS by `(body, minute)`**: identical back-to-back transit charges occur seconds apart. Always key strictly on Android `sms._id` (`UNIQUE(account_id, sms_id)`).

### 4.2 Two-Pass Sync Engine (`src/services/sms-matching.ts`, `src/services/sms-sync.ts`)
- Serialized via `syncQueueTail` so targeted per-account syncs never race with global syncs; all SQLite writes execute atomically in a single `withTransactionSync` block, with reverse-geocode lookups dispatched after commit.
- **Pass 1 (`analyzeSmsMessages`, chronological with 14-day warmup lookback)**:
  - Pairs reversals (`kind === 'reversal'`) against matching prior outflow within `24 h` (`status = 'reversed'`; soft-deletes linked transaction if already accepted).
  - Resolves cross-currency SMS amounts using exact balance delta (`lastKnownBalance - remainingBalance`) when unbroken balance continuity exists; otherwise falls back to `convertToBaseCurrency` and annotates note with `(FX est.)`.
  - `shouldTrackBalanceOnAccount`: ignores `interest_income` balances on non-`savings`/`investment` accounts (prevents Credo deposit balances on shared thread from polluting checking/card accounts).
- **Pass 2 (4-Layer Deduplication & Enrichment)**:
  1. **Smart bind cutoff** (`src/utils/sms-lookback.ts`, `sms-thread-picker-modal.tsx`): defaults to `'since_last'` (`stats.latestTimestampUnix * 1000`) when account already has `>= 1` transaction; `7d`/`today`/`30d`/`all`/`now` remain 1 tap away.
  2. **1-to-1 greedy matcher** (`findHighConfidenceMatch` / `findMediumConfidenceMatch`, by closest `timestamp_unix`, transfers mapped to `inflow`/`outflow`; each existing txn claims at most 1 SMS):
     - **High confidence** (`±0.015` amount AND same calendar date or `±6 h`) -> silent `matched_existing`. Re-evaluates existing `'pending'` items on rescan so manual entries auto-clear delayed SMS.
     - **Medium confidence** (`±24 h` exact amount, OR cross-currency within `±3.5%` on same date / `±12 h`) -> stays `'pending'` with `duplicate_of_txn_id` banner (`Link & Skip` vs `Add Anyway`).
  3. **Balance-sync short-circuit** (`findBalanceSyncCutoff`): on accounts with transactions or `|initial_balance| >= 0.01`, if an SMS balance matches Finn's `appBal` (`±0.01`) with no newer Finn txn `> 6 h` later, all SMS up through that timestamp auto-mark `matched_existing`.
  4. **Blank-payee enrichment** (`enrichTransactionPayeeIfBlank`): high-confidence match or `Link & Skip` backfills empty `payee` on non-transfer transactions with normalized SMS merchant.

### 4.3 Balance Mismatch Warnings (`src/db/sms-reconciliation-math.ts`, `src/db/sms-reconciliation.ts`)
- `MIN_BALANCE_ADJUSTMENT_DIFF = 1.0`: never suggest balance adjustment when `|rawDiff| < 1.0` or residual `|effectiveDiff| < 1.0`.
- Pending SMS suppression (`isDiffExplainedByPending`): skips warning if all pending, non-duplicate pending, up-to-balance-timestamp pending, any single pending item (within `< 1.0`), or any subset (`<= 16` items, `±0.05` tol) explains `smsBal - appBal`.
- Partial pending accounting (`computeEffectiveBalanceDiff`): subtracts `upToNonDupDelta` (or `upToAllDelta` if it shrinks residual without flipping sign) before computing `effectiveDiff = smsBal - appBal - accountedPendingDelta`. `applyOneTapBalanceAdjustment` adjusts by `effectiveDiff`.

### 4.4 Arrival-Time GPS Capture (`modules/finn-sms/`, `src/services/sms-matching.ts`, `src/services/sms-sync.ts`)
- Permissions: `READ_SMS`, `RECEIVE_SMS` (auto-requested once per session on upgraded installs), `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, optional `ACCESS_BACKGROUND_LOCATION` (toggleable in Settings).
- `SmsLocationReceiver` listens to `android.provider.Telephony.SMS_RECEIVED` (`android:permission="android.permission.BROADCAST_SMS"`). Exits immediately unless sender is in `watched_senders` (`syncWatchedSmsSenders()` called on startup, bind, unbind, sync). Guards `pendingResult.finish()` against executor errors.
- Grabs fresh fix via `LocationManager.getCurrentLocation` (4.5s timeout on inline executor `Executor { it.run() }` to avoid deadlock behind `latch.await()`) or recent `lastKnownLocation` (`abs(age) <= 45s` fast path; fallback `-60s..30m` for GPS clock skew). Ring buffer stores up to 250 entries / 30 days in `SharedPreferences` (rejects non-finite coordinates).
- Matching (`matchCapturedLocation`): normalized 120-char body snippet within `±5 m` -> closest timestamp within `±90 s` -> foreground snapshot fallback **only** for SMS `<= 90 s` old (never stamps current GPS onto historical SMS). Copies `latitude`/`longitude`/`location_name` onto created `Transaction` on `acceptSmsSuggestion`.

---

## 5. Recurring Transactions (`src/db/recurring-schedule.ts`, `src/db/recurring-runner.ts`, `src/db/recurring.ts`, `src/app/recurring.tsx`)

- **Auto-submit (`auto_submit = 1`)**: `processAutoSubmitRecurring()` catches up due occurrences on startup, AppState active resume, and 20s Feed interval (capped at 366 iterations/rule; each occurrence record + schedule advance runs atomically inside `withTransactionSync`).
- **Approval (`auto_submit = 0`)**: `listPendingApprovalRecurring()` populates `Waiting for Approval` at top of Feed (hidden when empty).
- **Time gating (`isRecurringOccurrenceDueNow`)**: dates `< today` due immediately; `> today` not due; `=== today` due all day when `scheduled_time` is null, or once local time `>= scheduled_time`.
- **Schedule shifting**:
  - **Keep schedule** (`shiftNextAndKeepSchedule`): sets `next_override_date` for next payment only; subsequent payments resume original `anchor_date` cadence (`computeNextDueDate` uses closed-form jumps for daily/weekly overrides so large shifts never double-charge).
  - **Alter schedule** (`shiftNextAndAlterSchedule`): verifies rule is active, then atomically sets `end_date = newDate - 1 day` and `active = 0` on current rule and inserts a new active rule anchored to `newDate` with same `series_id`.
- **Transaction linkage**: `recordTransactionForRule` writes `recurring_id = rule.id`. Rule detail sheet loads `listTransactionsByRecurring(rule.id, rule.series_id)` so history persists across shifted versions. `transaction/[id].tsx` button `Create Recurring Payment` opens `/recurring` prefilled with `startDate` advanced monthly strictly past today.

---

## 6. FX, Location, Feed & UI Invariants

- **Base currency & FX**: `getBaseCurrency()` = `sync_meta.base_currency` -> first created account's currency -> `'USD'`. `getExchangeRates` fetches `open.er-api.com/v6/latest/<BASE>` with 8s timeout, per-base in-flight deduplication, 24h SQLite cache (`fx_rates_<BASE>`), and built-in `FALLBACK_PER_USD` offline table (`src/services/fx-math.ts`).
- **Location capture (`src/services/location.ts`)**: `initLocationLifecycle()` refreshes on launch and foreground resume (`getLastKnownPositionAsync(15m)` -> `Accuracy.Balanced` 4.5s timeout -> `Accuracy.High` 6s timeout -> reverse geocode with monotonic sequence guard). `add.tsx` saves immediately and backfills GPS asynchronously via `captureCurrentLocationFast()` if fix was not ready. `transaction/[id].tsx` always renders the `Location` row (opens 3 km Leaflet `/map` when set, or captures current GPS when unset). Cloud sync `ON CONFLICT DO UPDATE` preserves location columns via `COALESCE`.
- **Feed (`src/app/(tabs)/index.tsx`)**: renders memoized JSX `ListHeaderComponent` (prevents header remounting), preloads `bindingsByAccount` map (zero render-time SQLite queries), renders `ExpensePieChartCard` (`buildExpensePieSlices`, last 30 days expenses, pure RN views, top 6 + `Other`, base currency on `All Accounts` or account currency when filtered), and caps initial `Recent Activity` at `10` transactions (`+20` per `Show more transactions` tap without re-scanning SMS).
- **UI invariants**:
  - Clear prefilled zeros (`isPrefilledZero`) on focus in numeric inputs; blank initial balance submits as `0`.
  - Keyboard-safe layouts everywhere (`KeyboardSheetModal` registers listeners & mounts children only while `visible`, `KeyboardAvoidingView`, `keyboardShouldPersistTaps="handled"`).
  - Magnetic overscroll (`useMagneticScroll`: `MAGNETIC_BOTTOM_GAP_DP = 32`, `MAX_OVERSCROLL_RATIO = 0.5`).
  - Swipe-left save on Add screen (`SWIPE_SAVE_THRESHOLD = -80` when `parsedAmount !== null`).
  - Number formatting (`formatMoney`): space thousands separator (`1 234 567.89`), never outputs `"-0.00"`.
  - React Compiler (`reactCompiler: true`): never read/write refs during render; use `useEffect`/`useLayoutEffect` for mirror refs and `useState(() => ...)` for lazy `Animated.Value`/`PanResponder` initialization.
