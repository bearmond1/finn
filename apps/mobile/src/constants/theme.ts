/**
 * Primary UI theme entry point for Finn Mobile components and screens.
 *
 * Re-exports all pure design tokens from `./design-tokens` alongside
 * platform-specific font descriptors and global web CSS variables.
 * See `apps/mobile/UI_UX.md` for full visual and interaction guidelines.
 */

import '@/global.css';

import { Platform } from 'react-native';

export * from './design-tokens';

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});
