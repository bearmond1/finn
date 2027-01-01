# Finn Mobile (`apps/mobile`) — UI/UX Design System & Interaction Spec

Compact UI/UX reference for AI-assisted development. Read this before creating or modifying mobile screens, components, modals, styles, or user flows. Keep this file and `src/constants/design-tokens.ts` updated in the same commit whenever visual tokens, component contracts, or interaction rules change.

---

## 1. Design Tokens & Theme Policy (`src/constants/design-tokens.ts`, `src/constants/theme.ts`)

Import tokens from `@/constants/theme` in React Native/Web components, or from `@/constants/design-tokens` in pure TypeScript helpers tested under Node (`tests/*.test.mjs`). Never introduce ad-hoc hex colors, radii, or shadows when a token exists.

- **Unified Light-First Surfaces & Chrome**:
  - `app.json` locks `"userInterfaceStyle": "light"`, `RootLayout` (`_layout.tsx`) provides `DefaultTheme` + `<StatusBar style="dark" />`, and `AppTabs` uses `Colors.light` so native headers, status bars, tab chrome, and `#F8F9FA` / `#FFFFFF` content surfaces stay cohesive even when OS dark mode is active.
- **Surfaces & Borders (`Palette`)**:
  - Canvas `#F8F9FA` (`canvas`), elevated card/sheet/input `#FFFFFF` (`surface`), recessed icon box/pill/input fill `#F1F3F5` (`surfaceSubtle`), segmented track/badge `#E9ECEF` (`surfaceTrack`), modal backdrop `rgba(0, 0, 0, 0.45)` (`overlay`).
  - Card/header border `#E9ECEF` (`borderSubtle`), interactive chip/input border `#DEE2E6` (`border`), inactive switch/comparison bar `#CED4DA` (`borderStrong`).
- **Text Hierarchy (`Palette`)**:
  - Primary ink `#212529` (`text`), secondary body/chip `#495057` (`textSecondary`), uppercase section & field label `#6C757D` (`textMuted`), metadata/caption `#868E96` (`textSubtle`), placeholder & chevron `›` `#ADB5BD` (`textPlaceholder`), hero `0.00` placeholder `#CED4DA` (`textDisabled`), solid-CTA label `#FFFFFF` (`textInverse`).
- **Brand, Ledger & Status Semantics (`Palette`, `ChartPalette`)**:
  - **Primary / Brand**: `#007AFF` (`primary`), active chip/tint CTA `#E7F1FF` (`primarySoft`), bound SMS pill `#E7F5FF` (`infoSoft`).
  - **Ledger**: Expense `#D32F2F` (`expense`, `-`), Income `#2E7D32` (`income`, `+`), Transfer Out `#1976D2` (`transfer`, `-`). Transfer In (when filtered/viewed from destination `perspectiveAccountId`) uses `Palette.income` (`+`).
  - **Trend & Destructive**: Spend up / reset `#C92A2A` on `#FFF5F5` (`dangerText`, `dangerSoft`, bar `#FA5252`); destructive button `#D32F2F` on `#FFEBEE` (`dangerButtonSoft`).
  - **Positive & GPS Match**: Spend down `#2B8A3E` on `#EBFBEE` (`successText`, `successTrendSoft`, bar `#40C057`); nearby GPS match / location pill `#2E7D32` on `#E8F5E9` border `#A5D6A7` (`successSoft`, `successBorder`).
  - **Warning (SMS Balance Diff)**: CTA `#E67700` (`warning`), text `#664D03` (`warningText`) on `#FFF9DB` (`warningSoft`) border `#FFE066` (`warningBorder`).
  - **Scheduled / Recurring Pill**: `#3730A3` (`recurringText`) on `#EEF2FF` (`recurringSoft`) border `#C7D2FE` (`recurringBorder`).
  - **Charts**: 8-slice `ChartPalette` (`#FF6B6B`, `#4DABF7`, `#FFA94D`, `#51CF66`, `#9775FA`, `#20C997`, `#F06595`, `#FAB005`) + `ChartTailColor` (`#ADB5BD`) for `Other (N)`.
- **Spacing, Radii, Typography & Elevation (`Space`, `Radii`, `Typography`, `Shadows`)**:
  - **Padding**: Standard screen padding `Space.screenPadding = 20` (`Space.compactScreenPadding = 16` on dense `/transactions` explorer). Card internal padding `14–18 dp`; vertical card gap `10–14 dp`.
  - **Radii**: micro badge `6` (`xs`), inline tag/delta pill `8` (`sm`), segmented button/quick filter `10` (`md`), input/header pill `12` (`input`), selector chip/primary CTA `14` (`chip`), list/widget card `16` (`card`), settings/amount card `18` (`cardLg`), detail hero card `20` (`hero`), bottom sheet top corners `24` (`sheet`), circular FAB `999` (`pill`).
  - **Typography**: Hero input `34/800`, Net Worth & hero amount `30/800`, tab title `24/700` (`21/700` compact), sheet title `18/800`, card title/CTA `16/700`, row title/input `15/600`, detail row `14/600`, chip `13/600`, uppercase section header `12/700` (`letterSpacing: 0.4`), caption `11/600`, micro badge `10/700`.
  - **Shadows**: Use `Shadows.card` (list rows), `Shadows.widget` (analytics cards), `Shadows.segment` (active tab), `Shadows.primaryButton` (Save CTA), `Shadows.fab` (floating `+`).

---

## 2. Shared Component Contracts (Reuse Before Building)

| UI Pattern | Canonical Component | Contract & Usage Rules |
|---|---|---|
| Bottom sheets & headers | `KeyboardSheetModal` + `SheetHeader` + `MagneticModalScrollView` | Mandatory for all modals. Renders a `36x4 dp` grabber pill + `SheetHeader` (`36x36` neutral `✕` close button with `hitSlop={10}`; reserve `#007AFF` for primary CTAs). Never use raw `<Modal>` or non-magnetic `<ScrollView>`. |
| Non-blocking feedback & Undo | `ToastHost` (`src/components/ui/toast-host.tsx`, `showToast` in `src/utils/toast.ts`) | Floating snackbar (`bottom: 96`, clearing tab bar & Feed FAB). Use for routine saves/syncs and 4.5s `Undo` on instant mutations (transaction save/delete, SMS dismiss, recurring skip). Reserve `Alert.alert` for errors, security warnings, and destructive confirmations. |
| Single-field & account edit sheets | `FieldEditModal`, `AccountPickerModal` (`src/components/transaction-edit-modals.tsx`) | Reuse for tap-to-edit scalar fields (amount, FX rate, converted amount, payee, note) and account selection. |
| Domain pickers | `CategoryTreeModal`, `CurrencyPickerModal`, `DateTimePickerModal`, `EmojiPicker`, `SmsThreadPickerModal` | Include inline search clear `✕` (`hitSlop={10}`); filter categories by `type`; pass `existingCurrencies` + `isoCountryCode` to `CurrencyPickerModal`. |
| Editable key-value card rows | `DetailRow` (`src/components/ui/detail-row.tsx`) | Pass `onPress` for interactive fields (auto-renders `›`), `placeholder` when unset, `link` for map/navigation actions, `mono` for IDs/timestamps, `last` on final row. |
| Expense / Income / Transfer toggle | `TypeSwitcher` (`src/components/ui/type-switcher.tsx`) | 3-way segmented control; switching to `'transfer'` enforces same-currency destination account and clears category/payee. |
| Transaction list item | `TransactionRow` (`src/components/transaction-row.tsx`) | Pass `perspectiveAccountId` when scoped to one account; pass `compact` inside nested detail sheets. Automatically renders `≈ converted_amount` subtitle for cross-currency rows. |
| Quick amount, FX & payee pills | `SwipeAmountCard`, `AmountPillsRow`, `PayeePillsRow` (`src/components/add/`) | Tappable currency pill + tappable FX rate & converted-amount override pills on foreign-currency entries; up to 5 amount pills; up to 5 ranked payee autocomplete pills (`rankPayeeSuggestions`). |
| Feed queues & analytics widgets | `PendingApprovalsSection`, `BalanceWarningCard`, `SmsSuggestionsSection`, `NetWorthChartCard`, `ExpensePieChartCard`, `CategoryTrendCard`, `WidgetSettingsModal` | Action queues hide completely when empty. All three analytics widgets support 1-tap header collapse (`▾`/`▸`) and `⚙` period settings; `NetWorthChartCard` supports tap-to-inspect point scrubbing, while `ExpensePieChartCard` and `CategoryTrendCard` drill down into `/transactions`. |

---

## 3. Interaction, Keyboard & Gesture Invariants

1. **Keyboard Safety**: Every screen with inputs wraps content in `KeyboardAvoidingView` (`behavior="padding"` on iOS, `undefined` on Android where `softwareKeyboardLayoutMode: "resize"` handles layout). Every vertical and horizontal `ScrollView` / `FlatList` containing inputs or chips MUST set `keyboardShouldPersistTaps="handled"`.
2. **Magnetic Overscroll (`useMagneticScroll`)**: Attach `ref={magnetic.scrollRef}`, `{...magnetic.scrollProps}`, and `paddingBottom: magnetic.spacerHeight` on every scrollable screen (`extraBottomOffset = 76` on web tab screens) and use `MagneticModalScrollView` inside sheets (`32 dp` resting gap, `0.5x` viewport overscroll).
3. **Fast Add Ergonomics & Haptics**: On `(tabs)/add`, auto-focus the amount input (`120 ms` post-focus) and support full-screen swipe-left-to-save (`dx <= -80` or `vx <= -0.55` with `dx <= -45`). Fire `triggerThresholdHaptic()` when crossing `-80` and `triggerSuccessHaptic()` + `Undo` toast on save.
4. **Zero-Account Onboarding**: Whenever `accounts.length === 0`, `Feed`, `Add`, and `Accounts` MUST display an inline `+ Create First Account` CTA opening `AccountFormModal` directly so new users never hit a dead-end Save error.
5. **Numeric Input Hygiene**: Clear prefilled zeros (`0`, `0.00`, `0,00`) on focus via `isPrefilledZero()`. Accept both `.` and `,` decimal separators (`raw.replace(',', '.')`) with `keyboardType="decimal-pad"`.
6. **User-Intent Locks Over Async State**: Explicit user picks for account, type, category, currency, or FX rate (`*ManuallyPickedRef` / `customExchangeRate` in `useAddTransactionDraft`) and explicit route params (`params.accountId`) MUST NEVER be overwritten by late GPS fixes, FX rate responses, or typed-amount/payee re-scoring.
7. **Touch Targets & Accessibility**: Ensure `>= 44 dp` effective touch targets via dimensions (`34–44 dp`) or `hitSlop={8..10}` across all icon buttons, clear buttons, and rail scrubbers, with `accessibilityRole="button"` and `accessibilityLabel`.

---

## 4. Screen Hierarchy, Density & Formatting Rules

- **One Primary Job Per Screen**:
  - **Feed (`(tabs)/index.tsx`)**: Net Worth overview + horizontal account filter chips (active chip exposes inline `Details ›` badge alongside `onLongPress`) + actionable inbox queues + collapsible analytics cards + `Recent Activity` strictly capped at `RECENT_TXN_LIMIT = 7` + bottom-right `58x58` `+` FAB (preserve this FAB as the primary 1-thumb quick-add trigger). Overflow routes to `/transactions`.
  - **Add (`(tabs)/add.tsx`)**: Single-screen thumb-speed capture: Title/Timestamp/Recurring shortcut -> GPS Location pill -> `TypeSwitcher` -> `SwipeAmountCard` (with tappable FX override pills when cross-currency) -> `AmountPillsRow` -> Account chips -> To-Account or Top Category chips + Tree picker -> Payee + `PayeePillsRow` -> Note -> Save CTA.
  - **Transactions Explorer (`/transactions`)**: High-density search + `Filters (N)` badge + 1-tap horizontal quick sort/type/date/account/category strip + live Net/Income/Expense summary bar + 40-item paginated `FlatList`.
  - **Detail & Tree Views (`/transaction/[id]`, `/account/[id]`, `/recurring`, `(tabs)/categories`)**: Hero summary card (`Radii.hero = 20`) -> tap-to-edit `DetailRow` card -> secondary/destructive CTAs. `AccountDetailScreen` previews 40 recent rows with `Search & Filter ›` routing to `/transactions?accountId=<id>`. `CategoriesScreen` supports parent collapse toggles and caps indentation at `3` levels (`L4+` badge).
- **Progressive Disclosure & Formatting**:
  - Hide cross-currency FX rate and converted-amount rows whenever `txn.currency === account.currency` or `type === 'transfer'`.
  - Always format currency amounts with `formatMoney(amount, decimals)` (`1 234 567.89` space thousands separator, never locale commas; avoid `-0.00`). Display ISO dates (`YYYY-MM-DD`) and 24-hour `HH:MM`.
