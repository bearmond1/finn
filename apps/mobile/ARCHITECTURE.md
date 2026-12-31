# Finn Mobile (`apps/mobile`) — AI Architecture & Business Logic Reference

Compact technical reference for AI-assisted development. Read this before editing mobile business logic, predictions, SMS sync, recurring schedules, or SQLite schema, and read [`UI_UX.md`](./UI_UX.md) before editing mobile screens, components, modals, or styles. Keep both files updated in the same commit whenever rules, thresholds, tokens, or schema change.

---

## 1. File & Symbol Index

| Subsystem | Path | Key Symbols |
|---|---|---|
| SQLite & migrations | `src/db/sqlite.ts` | `getDatabase`, `generateUUID`, `backfillAndEnsureIncomeCategories` |
| Core types | `src/db/types.ts` | `Account`, `Category`, `Transaction`, `RecurringTransaction`, `AccountSmsBinding`, `SmsSuggestion`, `AccountBalanceWarning`, `PredictionCorrection`, `ImportBackupCheckpoint` |
| Repo barrel | `src/db/repo.ts` | Re-exports all DB modules (`accounts`, `transactions`, `analytics-math`, `categories`, `settings`, `predictions`, `prediction-telemetry`, `recurring`, `sms`, `data-transfer`) |
| Accounts & transactions | `src/db/accounts.ts`, `src/db/transactions.ts`, `src/db/payee-suggestions-math.ts`, `src/db/settings.ts` | `calculateAccountBalance`, `createTransaction`, `updateTransaction`, `deleteTransaction`, `restoreTransaction`, `countTransactionsForAccount`, `listPayeeSuggestions`, `rankPayeeSuggestions`, `linkTransactionToRecurring`, `queryTransactions`, `summarizeFilteredTransactions`, `listExpensesInRange`, `listExpensesLastNDays`, `listTransactionsByRecurring`, `getBaseCurrency`, `isLocationGuessEnabled`, `getPieChartPeriod`, `getTrendWidgetPeriod`, `getWidgetVisibility` |
| Analytics & trend math | `src/db/analytics-math.ts`, `src/components/expense-pie-chart.tsx`, `src/components/feed/category-trend-card.tsx`, `src/components/feed/widget-settings-modal.tsx` | `resolvePeriodWindows`, `buildCategoryTrendComparison`, `expandCategoryWithDescendants`, `ExpensePieChartCard`, `CategoryTrendCard`, `WidgetSettingsModal` |
| Prediction features & math | `src/db/prediction-features.ts`, `src/db/prediction-scoring-math.ts`, `src/db/prediction-weights-math.ts`, `src/db/predictions-math.ts` | `recencyWeight`, `detectPaydayDays`, `extractCalendarFeatures`, `detectDueRecurringPatterns`, `computeTopAmountPills`, `resolveSmsKeywordCategoryId`, `predictManualTransactionMath`, `scoreSmsCategoryMath`, `learnPersonalizedWeights`, `clusterSpendingPlaces` |
| Prediction DB & telemetry | `src/db/predictions.ts`, `src/db/prediction-telemetry.ts` | `predictManualTransaction`, `scoreSmsCategory`, `guessDefaultsFromLocation`, `recordPredictionCorrection`, `recordPredictionConfirmation`, `upsertSmsCategoryCorrection`, `linkSmsCorrectionTransaction`, `getPredictionCorrectionStats`, `getPersonalizedWeightsProfile`, `invalidatePersonalizedWeightsCache`, `resetPersonalizedWeights` |
| Categories | `src/db/categories.ts`, `src/db/category-tree.ts` | `filterCategoriesByType`, `getDefaultCategory`, `listTopUsedCategories`, `buildCategoryPathMap`, `buildCategoryTree`, `isIncomeCategory`, `isProtectedCategory` |
| Recurring engine | `src/db/recurring.ts`, `src/db/recurring-schedule.ts`, `src/db/recurring-runner.ts` | `advanceRecurringDate`, `isRecurringOccurrenceDueNow`, `processAutoSubmitRecurring`, `listPendingApprovalRecurring`, `approveRecurringOccurrence`, `skipRecurringOccurrence`, `shiftNextAndKeepSchedule`, `shiftNextAndAlterSchedule` |
| SMS DB & warnings | `src/db/sms.ts`, `src/db/sms-bindings.ts`, `src/db/sms-suggestions.ts`, `src/db/sms-reconciliation.ts`, `src/db/sms-reconciliation-math.ts` | `bindAccountSmsThread`, `listAccountBalanceWarnings`, `applyOneTapBalanceAdjustment`, `guessCategoryForSms`, `acceptSmsSuggestion`, `updateSmsSuggestionCategory`, `linkSmsSuggestionToExisting`, `enrichTransactionPayeeIfBlank` |
| SMS parser & sync | `src/services/sms-parser.ts`, `src/services/sms-parsers/`, `src/services/sms-matching.ts`, `src/services/sms-sync.ts`, `src/services/sms-permissions.ts` | `detectBankSender`, `parseBankSms`, `normalizeSmsMerchant`, `analyzeSmsMessages`, `syncBoundSmsThreads`, `syncWatchedSmsSenders` |
| Native Android SMS module | `modules/finn-sms/` | `FinnSmsModule.kt` (`listThreads`, `listMessages`, `setWatchedSenders`, `getCapturedLocations`), `SmsLocationReceiver.kt`, `SmsLocationStore.kt`, `index.ts` |
| GPS & location | `src/services/location.ts`, `src/utils/geo.ts` | `NEARBY_RADIUS_METERS`, `initLocationLifecycle`, `refreshLocationAndGuess`, `captureCurrentLocationFast`, `recomputeLocationGuess`, `useLocationSnapshot` |
| FX & currencies | `src/services/exchange-rates.ts`, `src/services/fx-math.ts`, `src/constants/currencies.ts` | `getExchangeRates`, `getCachedOrFallbackRates`, `convertToBaseCurrency`, `getExchangeRateBetween`, `computeConvertedAmount`, `computeExchangeRate`, `formatExchangeRate`, `isCrossCurrency`, `deduceSuggestedCurrencies` |
| Cloud sync | `src/services/sync.ts` | `getSyncMeta`, `saveSyncMeta`, `runSync` |
| Data import/export & backups | `src/db/data-transfer-format.ts`, `src/db/data-transfer.ts`, `src/services/file-transfer.ts`, `src/components/settings/data-transfer-card.tsx` | `EXPORT_SCHEMA_VERSION`, `isSecretMetaKey`, `serializeExportJson`, `parseCsvTable`, `buildNormalizedImportPlan`, `exportTransactionsJson`, `previewImportText`, `importTransactionsFromText`, `createBackupCheckpoint`, `listBackupCheckpoints`, `rollbackToBackupCheckpoint`, `saveExportFile`, `pickImportFileText` |
| Add-screen draft & pills | `src/hooks/use-add-transaction-draft.ts`, `src/components/add/amount-pills-row.tsx`, `src/components/add/payee-pills-row.tsx` | `useAddTransactionDraft`, `AmountPillsRow`, `PayeePillsRow` |
| UI design tokens, sheets & toasts | `src/constants/design-tokens.ts`, `src/constants/theme.ts`, `src/components/ui/sheet-header.tsx`, `src/components/ui/toast-host.tsx`, `src/utils/toast.ts`, `src/utils/haptics.ts`, `UI_UX.md` | `Palette`, `ChartPalette`, `Space`, `Radii`, `Typography`, `Shadows`, `InteractionTokens`, `SheetHeader`, `ToastHost`, `showToast`, `subscribeDataChanged`, `triggerThresholdHaptic` |
| Screens | `src/app/` | `(tabs)/index.tsx`, `(tabs)/add.tsx`, `(tabs)/accounts.tsx`, `(tabs)/categories.tsx`, `(tabs)/settings.tsx`, `transactions.tsx`, `transaction/[id].tsx`, `account/[id].tsx`, `recurring.tsx`, `map.tsx` |
| Unit tests | `tests/` | `npm --prefix apps/mobile test` (`prediction-scoring.test.mjs`, `prediction-weights.test.mjs`, `sms-parser.test.mjs`, `sms-matching.test.mjs`, `recurring-and-utils.test.mjs`, `data-transfer.test.mjs`, `analytics-and-filters.test.mjs`, `fx-cross-currency.test.mjs`) |

---

## 2. Local SQLite Schema (`src/db/sqlite.ts`)

Raw `expo-sqlite` (`finn.db`), WAL mode, `PRAGMA foreign_keys = ON`, zero ORM. Schema evolution uses `CREATE TABLE IF NOT EXISTS` plus idempotent `PRAGMA table_info(...)` + `ALTER TABLE` guards.

| Table | Purpose / Mobile-Specific Columns |
|---|---|
| `accounts` | Core accounts; balance computed via `calculateAccountBalance` (`initial_balance + SUM(converted_amount)` across income/expense/transfer in account currency) |
| `categories` | Hierarchical tree (`parent_id`), `kind` (`'expense' \| 'income'`, auto-backfilled by `backfillAndEnsureIncomeCategories`) |
| `transactions` | Core ledger; stores typed `amount` in `currency`, `exchange_rate` (`1 currency -> account.currency`), and `converted_amount` (in `account.currency`; equals `amount` with `exchange_rate = 1.0` for regular/transfer txns), plus `location_name`, `latitude`, `longitude`, `recurring_id`, `is_deleted` soft-delete |
| `recurring_transactions` | Versioned schedules: `series_id`, `anchor_date`, `scheduled_time`, `end_date`, `next_due_date`, `next_override_date`, `auto_submit`, `active` |
| `account_sms_bindings` | 1-to-1 `account_id -> (thread_id, sender_address, min_date_ms)` plus `last_sms_balance*` and `dismissed_balance_date_ms` |
| `sms_suggestions` | Extracted SMS queue keyed by `UNIQUE(account_id, sms_id)`; tracks `status` (`pending \| accepted \| dismissed \| reversed \| matched_existing`), `category_id`, `predicted_category_id`, `transaction_id`, `duplicate_of_txn_id`, `location_name`, `latitude`, `longitude` |
| `prediction_corrections` | Telemetry table logging user overrides to auto-suggested values: `source` (`manual_add \| sms_suggestion`), `field` (`account \| type \| category \| amount`), `predicted_value`, `corrected_value`, `context_json`, `transaction_id`, `sms_suggestion_id`, `created_at` |
| `import_backups` | Persistent rollback checkpoints (max 10 retained, `finn-mobile-backup-v2`) snapshotting `accounts`, `categories`, `transactions`, `recurring_transactions`, `account_sms_bindings`, `sms_suggestions`, `prediction_corrections`, and non-secret `sync_meta` settings as `payload_json` before overwrite imports or on manual save |
| `sync_meta` | Key-value store: `device_id`, `server_url`, `auth_token`, `auth_email`, `last_sync_at`, `base_currency`, `location_guess_enabled`, `widget_pie_period`, `widget_trend_period`, `widget_show_pie`, `widget_show_trend`, `prediction_weights_v1`, `prediction_confirmations_v1`, `fx_rates_<BASE>` |

---

## 3. Weighted Scoring Prediction Pipeline & Correction Telemetry

### 3.1 Shared Temporal, Calendar, Recency & Recurring Features (`src/db/prediction-features.ts`)
- **Recency decay (`recencyWeight`)**: exponential half-life `30 days`, floor `0.05`: `max(0.05, exp(-ageDays * ln(2) / 30))`.
- **Time-of-day buckets (`hourToTimeBucket`)**: `morning (05–10)`, `midday (11–14)`, `afternoon (15–17)`, `evening (18–21)`, `night (22–04)` plus `dayOfWeek (0..6)`.
- **Calendar flags (`extractCalendarFeatures`)**:
  - `isWeekend`: Saturday (`6`) or Sunday (`0`).
  - `isPaydayWindow`: circular `[-1, +4]` days around payday anchors learned by `detectPaydayDays` from recurring major/salary income transactions (fallback `[1, 15, 30]`).
- **Location clustering (`clusterNearbyHistory`)**: active only when `isLocationGuessEnabled()` and `nearby.length >= MIN_LOCATION_GUESS_MATCHES` (`3` txns within `20 m` Haversine); each nearby txn weighted by `recencyWeight * exp(-distMeters / 15)`.
- **Exact recurring / subscription detection (`detectDueRecurringPatterns`)**:
  - Explicit active `recurring_transactions` due within `±2 days` (`confidence = 1.0`).
  - Implicit historical patterns: grouped by `(account, type, category, payee/amount)` appearing across `>= 2` distinct months, consistent amount (`±2%` or `±0.02`), consistent `dayOfMonth` (spread `<= 3 days`), due within `±2 days` of today, and not already logged in current `YYYY-MM` (`confidence = 0.65..0.95`).

### 3.2 Manual New-Transaction Pipeline (`predictManualTransactionMath` in `src/db/prediction-scoring-math.ts`)
- **Draft & lock preservation (`useAddTransactionDraft`)**: `savedDraft` preserves user picks across tab/stack navigation; `accountManuallyPickedRef`, `typeManuallyPickedRef`, and `categoryManuallyPickedRef` prevent GPS updates, typed amounts, or typed payees from overriding explicit user choices. Explicit `params.accountId` always locks account.
- **Baseline account weights (`DEFAULT_MANUAL_WEIGHTS.account`)**: `recency 1.0 + location 2.4 + time 0.6 + calendar 0.45 + recurring 2.2` (each signal normalized to `[0..1]`, scaled by personalized multipliers, `accountRecencyScale` on auto-SMS txns, `accountBias`, and contextual `account` corrections; fallback to `getLastActiveAccount()` if no history).
- **Baseline type weights (`DEFAULT_MANUAL_WEIGHTS.type`)**: `recency 1.0 + location 2.0 + time 0.5 + calendar 0.7 + recurring 2.2 + amount 2.6` plus contextual `type` corrections (defaults to `'expense'`).
- **Baseline category weights (`DEFAULT_MANUAL_WEIGHTS.category`)**, strictly filtered by `filterCategoriesByType(allCats, type)`: `recency 1.0 + location 2.6 + time 0.9 + calendar 0.6 + recurring 2.5 + amount 3.2 + payee 2.8 + correction 0.9` (exact amount `< 0.005` gives `1.0`, close log-ratio `<= 0.15` gives smooth falloff; `typedPayee` matches both `txn.payee` and SMS `sms_merchant`; cross-learns from both `manual_add` and `sms_suggestion` category corrections; cross-account backoff `0.25`).
- **Top-N Amount Pills (`computeTopAmountPills`, rendered via `AmountPillsRow`)**: up to 5 deduplicated pills ranked `due recurring (exact)` -> `active 20 m location cluster (top-2 modes + weighted median)` -> `account+category history (top-2 modes + weighted median)`, dynamically boosting amounts recently corrected by the user (`amount` corrections). Tapping a recurring pill also fills blank payee and unlocked account/type/category.

### 3.3 Dedicated SMS Category Scoring Pipeline (`scoreSmsCategoryMath` in `src/db/prediction-scoring-math.ts`)
Called by `guessCategoryForSms` (`src/db/sms-suggestions.ts`) using SMS `date`, `time`, `smsDateMs`, arrival `latitude`/`longitude`, `merchant`, `kind`, `amount`, and `accountId`, strictly filtered by `filterCategoriesByType`:
- **Baseline weights (`DEFAULT_SMS_CATEGORY_WEIGHTS`)**: `exactPayee 4.0`, `correctionMemory 3.6`, `fuzzyMerchant 2.2` (`merchantTokenOverlap >= 0.5`), `recurring 2.2`, `keywordRule 2.0` (`SMS_KEYWORD_RULES` / `interest_income` / `refund` via `resolveSmsKeywordCategoryId`), `location 1.8` (`>= 3` txns within `20 m` of SMS arrival GPS), `amount 1.6`, `timeCalendar 0.7`.
- **Cross-source merchant & correction memory**: matches `merchant` against both `txn.payee` and `txn.sms_merchant` (from `accepted` and `matched_existing` SMS rows) and learns from both `sms_suggestion` and `manual_add` category corrections.
- Falls back to `getDefaultCategory(type)` (`Other` / `Other Income`) when max score is `0`.

### 3.4 Personalized Weight Adaptation & Correction Telemetry (`src/db/prediction-weights-math.ts`, `src/db/prediction-telemetry.ts`)
- **Signal Attribution & Confirmations**:
  - `predictManualTransactionMath` and `scoreSmsCategoryMath` return normalized `[0..1]` per-candidate `signalVectors`.
  - On Manual Add save (`useAddTransactionDraft`) and SMS category edit/accept (`sms-suggestions.ts`), overrides log `predSignals` and `actualSignals` inside `prediction_corrections.context_json` (ignoring soft-deleted/undone transactions), while unmodified acceptances update decayed confirmation margins (`recordPredictionConfirmation`, `prediction_confirmations_v1`, `0.22x` weight vs `1.0x` override).
- **SMS Ground-Truth Enrichment & Weight Calibration (`learnPersonalizedWeights`)**:
  - `loadScoringContext` (`src/db/predictions.ts`) `LEFT JOIN`s `sms_suggestions` (`accepted` + `matched_existing`) onto `transactions` to supply `sms_merchant`, SMS arrival GPS fallback (`COALESCE`), `converted_amount`, and `is_sms_auto` provenance.
  - **Bayesian-shrunk exponentiated gradient**: for each head/signal $k$, posterior margin $\bar{g}_k = \frac{\sum \alpha_e w_e d_{k,e}}{2.4 + \sum \alpha_e w_e |d_{k,e}|}$ (45-day recency half-life) scales baseline weights by $\operatorname{clamp}(\exp(1.3 \cdot \bar{g}_k) \cdot p_{\text{emp},k},\; 0.35,\; 2.40)$.
  - **SMS & history priors**: calibrates `sms.keywordRule` vs `exactPayee`/`correctionMemory` against accepted & `matched_existing` SMS ground truth; computes empirical user purity priors (`[0.80, 1.30]`) for 20 m GPS clusters, repeated amounts, time buckets, and merchants; and computes per-account `accountRecencyScale` (`[0.30, 1.0]`) + `accountBias` so 100% auto-ingested SMS card swipes do not drown out manual Cash accounts on Manual Add.
  - Cached in memory (30s TTL, invalidated on any correction/confirmation/SMS match/import/rollback) and persisted in `sync_meta.prediction_weights_v1`. Settings (`src/app/(tabs)/settings.tsx`) displays edit/SMS signal counts, shifted feature badges (`>= 12%`), and a `Reset` action (`resetPersonalizedWeights`).

### 3.5 Account Currency Deduction (`deduceSuggestedCurrencies` in `src/constants/currencies.ts`)
Ordered deduplicated priority above alphabetical A-Z list: existing account currencies (by count) -> GPS `isoCountryCode` -> device locale region/language -> `USD`/`EUR` fallback.

---

## 4. SMS Ingestion, Deduplication, Balance Warnings & Arrival GPS

### 4.1 Parser Rules (`src/services/sms-parsers/`)
- Supported banks: **TBC Bank** (`TBC SMS`, `TBC`, `TBC BANK`, `TBCBANK`) and **Credo Bank** (`CREDO BANK`, `CREDO`, `MYCREDO`, `CREDOBANK`).
- **Hermes compatibility**: positional regex capture groups (`m[1]`, `m[2]`, ...) only — never named capture groups.
- **Exclusions run first**: 3DS/OTP codes, declined/insufficient funds, standalone loyalty earn notices, login/wallet activation notices.
- **Rules**: TBC `T1`–`T6` (`tbc.ts`), Credo `C1`–`C6` (`credo.ts`).
- **Never deduplicate SMS by `(body, minute)`**: back-to-back transit taps can have identical bodies; key strictly on Android `sms._id` (`UNIQUE(account_id, sms_id)`).

### 4.2 Two-Pass Sync Engine (`src/services/sms-sync.ts`, `src/services/sms-matching.ts`)
- **Pass 1 (14-day warmup lookback)**: pairs `24 h` reversals (`status = 'reversed'`; soft-deletes accepted txn), resolves cross-currency exact balance delta with FX-estimate fallback, ignores `interest_income` balance on non-`savings`/`investment` accounts.
- **Pass 2 (4-Layer Deduplication & Enrichment)**:
  1. Smart bind cutoff: defaults to `'since_last'` when account has `>= 1` txn.
  2. Greedy 1-to-1 matcher: high confidence (`±0.015` AND same date or `±6 h`) -> `matched_existing`; medium confidence (`±24 h` exact or `±3.5%` cross-currency same date / `±12 h`) -> `duplicate_of_txn_id` warning (`Link & Skip` vs `Add Anyway`). Re-checks `'pending'` on rescan.
  3. Balance-sync short-circuit: SMS balance matches `appBal` (`±0.01`) with no newer Finn txn `> 6 h` later -> auto-marks through timestamp as `matched_existing`.
  4. Blank-payee backfill (`enrichTransactionPayeeIfBlank`, non-transfers only).

### 4.3 Balance Mismatch Warnings (`src/db/sms-reconciliation.ts`, `src/db/sms-reconciliation-math.ts`)
- `MIN_BALANCE_ADJUSTMENT_DIFF = 1.0`: never suggest adjustment when raw or residual diff `< 1.0` unit.
- Suppresses warning when pending SMS totals, single item (`< 1.0`), or subset (`<= 16` items, `±0.05` tol) explain `smsBal - appBal`; otherwise subtracts pending SMS delta before computing `effectiveDiff`.

### 4.4 Arrival-Time GPS Capture (`modules/finn-sms/`, `sms-sync.ts`)
- Permissions: `READ_SMS`, `RECEIVE_SMS` (auto-requested once/session on upgraded installs), `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, optional `ACCESS_BACKGROUND_LOCATION`.
- `SmsLocationReceiver` listens to `SMS_RECEIVED` (`BROADCAST_SMS` permission), exits unless sender is in `watched_senders`, grabs fresh fix (4.5s timeout on inline executor `Executor { it.run() }`) or recent `lastKnownLocation` (`abs(age) <= 45s` fast path; fallback `-60s..30m`). Ring buffer: 250 entries / 30 days in `SharedPreferences`.
- Matches normalized 120-char body snippet (`±5 m`) -> timestamp (`±90 s`) -> foreground snapshot fallback **only** for SMS `<= 90 s` old; copies coordinates to `transactions` on `acceptSmsSuggestion`.

---

## 5. Recurring Transactions, FX, Location & UI Invariants

- **Recurring (`src/db/recurring*.ts`)**: `auto_submit = 1` catches up on startup/resume/20s tick; `auto_submit = 0` populates Feed `Waiting for Approval` (hidden when empty) gated by optional `scheduled_time`. `shiftNextAndKeepSchedule` sets `next_override_date`; `shiftNextAndAlterSchedule` closes prior rule with `end_date = newDate - 1d` and creates new active rule on same `series_id`. Created txns record `recurring_id = rule.id`; creating a recurrence from `transaction/[id].tsx` passes `prefillSourceTransactionId` so `RecurringEditorModal` calls `linkTransactionToRecurring(sourceId, createdRule.id)` to associate that first transaction with the new rule; rule detail sheet queries `listTransactionsByRecurring(rule.id, rule.series_id)`.
- **Cross-Currency Transactions (`src/services/fx-math.ts`, `SwipeAmountCard`, `useAddTransactionDraft`, `transaction/[id].tsx`)**:
  - On Add screen, currency badge left of amount input is a tappable button opening `CurrencyPickerModal` (disabled for transfers). Selecting a currency different from `account.currency` auto-fetches/computes `exchange_rate` and `converted_amount`, renders tappable `≈ converted` and `1 CCY = rate` pills below the amount input (opening `FieldEditModal` so custom bank rates can be overridden before saving), and stores all three (`amount`, `exchange_rate`, `converted_amount`).
  - On Transaction Details (`transaction/[id].tsx`), `Conversion Rate` and `Converted (<account_currency>)` rows and hero converted subtitle render ONLY when `txn.currency !== account.currency` (never for regular same-currency txns). Editing `Conversion Rate` recalculates `converted_amount = round2(amount * rate)`; editing `Converted Amount` recalculates `exchange_rate = roundRate(converted / amount)`. Account balances (`accounts.ts`), pie chart & trend (`listExpensesInRange`), explorer totals (`summarizeFilteredTransactions`), and SMS matching (`listMatchableTransactionsForAccount`) all operate on `converted_amount`; accepting foreign-currency SMS suggestions records `original_amount`/`original_currency` alongside bank-settled `converted_amount`.
- **FX & Base Currency**: `sync_meta.base_currency` -> first account's currency -> `'USD'`. `open.er-api.com` cached 24h in `sync_meta` + offline `FALLBACK_PER_USD`.
- **Location (`src/services/location.ts`)**: startup + foreground resume (`getLastKnownPositionAsync(15m)` -> `Balanced` 4.5s -> `High` 6s -> reverse geocode). Manual save backfills GPS async if fix not ready. `transaction/[id].tsx` always renders Location row (opens 3 km `/map` or taps to set current GPS). Cloud sync preserves location via `COALESCE`.
- **Feed, Widgets & Transactions Explorer**:
  - **Widget Settings (`WidgetSettingsModal`, `sync_meta`)**: accessible from the Feed header `⚙` button and each widget's `⚙` header button; customizes independent periods (`7d`, `14d`, `30d`, `90d`, `this_month` MTD, `this_year` YTD, or `custom` 1–365 days) and visibility for both the Expense Pie Chart and Spending Trend widgets.
  - **Expense Pie Chart (`ExpensePieChartCard`)**: collapsible donut breakdown (top 6 + `Other`) over the configured pie period (`listExpensesInRange`) with tap-to-highlight and slice drilldown (`View transactions ›`) into `/transactions`.
  - **Category Spending Trend (`CategoryTrendCard`, `buildCategoryTrendComparison`)**: collapsible card comparing current configured period vs immediately preceding apples-to-apples period (`resolvePeriodWindows`: equal rolling days, prev month MTD, or prev year YTD) by category with FX conversion, overall delta pill, dual comparison bars, top-5 + expand toggle, and tap-to-drilldown into `/transactions`.
  - **Recent Activity & Explorer (`(tabs)/index.tsx` -> `/transactions`)**: Feed keeps its bottom-right `+` FAB and caps recent list at `RECENT_TXN_LIMIT = 7`; `Show more transactions` (`All ›`, and `Search & Filter ›` on `account/[id].tsx`) opens the dedicated `transactions.tsx` screen backed by parameterized SQL `queryTransactions` + `summarizeFilteredTransactions` with instant search (payee/note/category/account/location/tags), 1-tap sort (`date_desc`, `date_asc`, `amount_desc`, `amount_asc`, `payee_asc`), type/date/account/category filters (parent categories auto-expand to descendants via `expandCategoryWithDescendants`), custom date & min/max amount filter modal, live net/income/expense summary, and 40-item infinite pagination.
  - **UI Invariants (`UI_UX.md`, `src/constants/design-tokens.ts`)**: locked light-first chrome (`userInterfaceStyle: "light"`), centralized tokens via `@/constants/theme`, unified `KeyboardSheetModal` grabber + `SheetHeader`, non-blocking `ToastHost` with 4.5s `Undo` (save/delete txn, SMS dismiss, recurring skip), zero-account `+ Create First Account` onboarding, `PayeePillsRow` autocomplete, auto-clear prefilled zeros (`isPrefilledZero`), magnetic overscroll (`32 dp`, `0.5x`), swipe-left save (`-80`) with haptics, space thousands separator (`formatMoney`). See [`UI_UX.md`](./UI_UX.md) for full component contracts and screen density rules.
- **Import, Export, Overwrite & Rollback (`src/db/data-transfer*.ts`, `src/services/file-transfer.ts`, `DataTransferCard`)**:
  - **Full JSON Export (CSV export removed)**: exports a complete JSON backup (`schema_version = 'finn-mobile-export-v2'`) containing `accounts`, `categories`, all `transactions` (including `attachments`, `is_deleted` soft-deleted rows, and joined account/category/recurring metadata), `recurring_transactions`, `prediction_corrections`, `account_sms_bindings`, `sms_suggestions`, and non-secret `sync_meta` `settings` (explicitly excluding `auth_token` / secret keys via `isSecretMetaKey` and `import_backups`). Uses native `expo-file-system` `Directory.pickDirectoryAsync()` + `dir.createFile()` / `File.pickFileAsync({ mimeTypes: ['*/*'] })` (and browser Blob/file input on Web).
  - **Normalization & Invariants**: `buildNormalizedImportPlan` auto-detects JSON (v2/v1 bundles or raw arrays) or external CSV spreadsheets (`parseCsvTable`), matches or creates accounts and multi-level category trees (`category_path` / `parent_category_name` + `category_name`), splits multi-currency same-name accounts (`Name (CCY)`) to enforce single-currency-per-account, preserves cross-currency `exchange_rate` / `converted_amount`, preserves `attachments` and `is_deleted`, topologically sorts categories parents -> children, and validates FK references on `recurring_transactions`, `account_sms_bindings`, `sms_suggestions`, and `prediction_corrections`.
  - **Merge vs Overwrite + Rollback**: `merge` upserts all exported tables and non-secret settings. `overwrite` automatically saves a full `import_backups` checkpoint first (`reason = 'pre_overwrite_import'`), atomically replaces local tables in FK-safe order (falling back to preserving compatible existing recurring rules / SMS bindings when importing older v1 JSON or external CSV files), and ensures `Other` + income defaults exist. `rollbackToBackupCheckpoint` atomically restores all snapshotted tables (backward-compatible with v1 checkpoints) and re-syncs watched SMS senders.
- **Cloud Sync (`src/services/sync.ts`)**: pushes and pulls `accounts`, `categories` (including `kind`), `transactions` (including `recurring_id`, `attachments`, `is_deleted`, preserving location via `COALESCE`), `recurring_transactions`, and `prediction_corrections`.
