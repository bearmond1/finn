/**
 * Centralized UI/UX design tokens for Finn Mobile.
 *
 * Pure TypeScript module (zero React Native or CSS imports) so tokens can be
 * consumed by both React Native/Web components (via `@/constants/theme`) and
 * pure-TS business/display utilities tested under Node.
 *
 * Keep `apps/mobile/UI_UX.md` synchronized whenever tokens or component contracts change.
 */

export const Colors = {
  light: {
    text: '#212529',
    background: '#FFFFFF',
    backgroundElement: '#F1F3F5',
    backgroundSelected: '#E7F1FF',
    textSecondary: '#6C757D',
  },
  dark: {
    text: '#FFFFFF',
    background: '#000000',
    backgroundElement: '#212225',
    backgroundSelected: '#2E3135',
    textSecondary: '#B0B4BA',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

/**
 * Active light-first semantic color palette across all mobile screens and sheets.
 */
export const Palette = {
  // Surfaces
  canvas: '#F8F9FA',
  surface: '#FFFFFF',
  surfaceSubtle: '#F1F3F5',
  surfaceTrack: '#E9ECEF',
  overlay: 'rgba(0, 0, 0, 0.45)',

  // Borders & Dividers
  borderSubtle: '#E9ECEF',
  border: '#DEE2E6',
  borderStrong: '#CED4DA',

  // Text Hierarchy (Open Color neutral ramp)
  text: '#212529',
  textStrongSecondary: '#343A40',
  textSecondary: '#495057',
  textMuted: '#6C757D',
  textSubtle: '#868E96',
  textPlaceholder: '#ADB5BD',
  textDisabled: '#CED4DA',
  textInverse: '#FFFFFF',

  // Brand & Interactive Accent
  primary: '#007AFF',
  primarySoft: '#E7F1FF',
  infoSoft: '#E7F5FF',

  // Financial Ledger Tones
  expense: '#D32F2F',
  income: '#2E7D32',
  transfer: '#1976D2',

  // Semantic Status: Danger / Spend Up / Destructive
  dangerText: '#C92A2A',
  dangerSoft: '#FFF5F5',
  dangerButtonSoft: '#FFEBEE',
  dangerBorder: '#FFC9C9',
  dangerBar: '#FA5252',

  // Semantic Status: Success / Spend Down / Location Match
  successText: '#2B8A3E',
  successDeepText: '#1B5E20',
  successSoft: '#E8F5E9',
  successTrendSoft: '#EBFBEE',
  successBorder: '#A5D6A7',
  successBar: '#40C057',

  // Semantic Status: Warning / SMS Balance Mismatch
  warning: '#E67700',
  warningText: '#664D03',
  warningMuted: '#8C6D1F',
  warningSoft: '#FFF9DB',
  warningBorder: '#FFE066',

  // Semantic Status: Scheduled / Recurring Pill
  recurringText: '#3730A3',
  recurringSoft: '#EEF2FF',
  recurringBorder: '#C7D2FE',
} as const;

/**
 * 8-color categorical chart palette (Expense Pie Chart & category visualizations).
 */
export const ChartPalette = [
  '#FF6B6B',
  '#4DABF7',
  '#FFA94D',
  '#51CF66',
  '#9775FA',
  '#20C997',
  '#F06595',
  '#FAB005',
] as const;

export const ChartTailColor = Palette.textPlaceholder;

/**
 * Legacy Expo spacing map kept for web tab bar compatibility.
 */
export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/**
 * Semantic spacing scale (in dp) for screen layouts, cards, and modals.
 */
export const Space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  screenPadding: 20,
  compactScreenPadding: 16,
} as const;

/**
 * Corner radius scale (in dp).
 */
export const Radii = {
  xs: 6,
  sm: 8,
  md: 10,
  input: 12,
  chip: 14,
  card: 16,
  cardLg: 18,
  hero: 20,
  sheet: 24,
  pill: 999,
} as const;

/**
 * Standard typography scale across Finn screens and bottom sheets.
 */
export const Typography = {
  heroInput: { fontSize: 34, fontWeight: '800' as const },
  heroDisplay: { fontSize: 30, fontWeight: '800' as const },
  screenTitle: { fontSize: 24, fontWeight: '700' as const },
  compactScreenTitle: { fontSize: 21, fontWeight: '700' as const },
  sheetTitle: { fontSize: 18, fontWeight: '800' as const },
  cardTitle: { fontSize: 16, fontWeight: '700' as const },
  rowTitle: { fontSize: 15, fontWeight: '600' as const },
  body: { fontSize: 14, fontWeight: '600' as const },
  chip: { fontSize: 13, fontWeight: '600' as const },
  sectionLabel: { fontSize: 12, fontWeight: '700' as const, letterSpacing: 0.4 },
  caption: { fontSize: 11, fontWeight: '600' as const },
  micro: { fontSize: 10, fontWeight: '700' as const },
} as const;

/**
 * Elevation & shadow presets for cards, widgets, segmented controls, and CTAs.
 */
export const Shadows = {
  card: {
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  widget: {
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  segment: {
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  primaryButton: {
    shadowColor: '#007AFF',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  fab: {
    shadowColor: '#007AFF',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
} as const;

/**
 * Shared gesture, touch feedback, and scroll physics constants.
 */
export const InteractionTokens = {
  pressedOpacity: 0.75,
  swipeSaveThresholdDx: -80,
  magneticBottomGapDp: 32,
  maxOverscrollRatio: 0.5,
} as const;

export const MaxContentWidth = 800;
