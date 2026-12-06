import { useCallback, useRef, useState } from 'react';
import {
  Dimensions,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';

/**
 * ~0.5 cm in density-independent pixels (0.5 cm / 2.54 cm/in * 160 dp/in ≈ 31.5 dp).
 */
export const MAGNETIC_BOTTOM_GAP_DP = 32;

/**
 * Distance window around the magnetic resting point where the scroll snaps cleanly.
 */
const MAGNETIC_CAPTURE_WINDOW_DP = 76;

interface ScrollableRef {
  scrollTo?: (options: { y: number; animated?: boolean }) => void;
  scrollToOffset?: (options: { offset: number; animated?: boolean }) => void;
}

/**
 * Enables scrolling one full screen height past the end of content while
 * providing a magnetic sticking point where the lowest element rests ~0.5 cm (32 dp)
 * above the screen bottom or bottom navigation bar.
 */
export function useMagneticScroll(extraBottomOffset = 0) {
  const scrollRef = useRef<any>(null);
  const defaultScreenHeight = Math.round(Dimensions.get('window').height);
  const [viewportHeight, setViewportHeight] = useState<number>(defaultScreenHeight);
  const viewportHeightRef = useRef<number>(defaultScreenHeight);
  const contentHeightRef = useRef<number>(0);
  const isSnappingRef = useRef<boolean>(false);

  const spacerHeight = Math.max(240, Math.round(viewportHeight));

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0 && Math.abs(h - viewportHeightRef.current) > 4) {
      viewportHeightRef.current = h;
      setViewportHeight(h);
    }
  }, []);

  const onContentSizeChange = useCallback((_w: number, h: number) => {
    contentHeightRef.current = h;
  }, []);

  const snapIfMagnetic = useCallback(
    (y: number) => {
      if (isSnappingRef.current) return;
      const vp = viewportHeightRef.current;
      const totalH = contentHeightRef.current;
      if (vp <= 0 || totalH <= 0) return;

      const spacer = Math.max(240, Math.round(vp));
      const realContentHeight = Math.max(0, totalH - spacer);
      const magneticY = Math.max(
        0,
        realContentHeight - vp + MAGNETIC_BOTTOM_GAP_DP + extraBottomOffset
      );

      const diff = y - magneticY;
      // Magnetically snap when settling near the resting bottom edge
      if (Math.abs(diff) <= MAGNETIC_CAPTURE_WINDOW_DP && Math.abs(diff) > 2) {
        isSnappingRef.current = true;
        const target = scrollRef.current;
        if (target?.scrollToOffset) {
          target.scrollToOffset({ offset: magneticY, animated: true });
        } else if (target?.scrollTo) {
          target.scrollTo({ y: magneticY, animated: true });
        }
        setTimeout(() => {
          isSnappingRef.current = false;
        }, 280);
      }
    },
    [extraBottomOffset]
  );

  const onScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const vy = Math.abs(e.nativeEvent.velocity?.y ?? 0);
      // Only snap on drag release if momentum won't carry it far
      if (vy < 0.35) {
        snapIfMagnetic(e.nativeEvent.contentOffset.y);
      }
    },
    [snapIfMagnetic]
  );

  const onMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      snapIfMagnetic(e.nativeEvent.contentOffset.y);
    },
    [snapIfMagnetic]
  );

  return {
    scrollRef,
    spacerHeight,
    onLayout,
    onContentSizeChange,
    onScrollEndDrag,
    onMomentumScrollEnd,
  };
}
