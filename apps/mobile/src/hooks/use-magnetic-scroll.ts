import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScaledSize,
} from 'react-native';

/**
 * ~0.5 cm in density-independent pixels (0.5 cm / 2.54 cm/in * 160 dp/in ≈ 31.5 dp).
 */
export const MAGNETIC_BOTTOM_GAP_DP = 32;

/**
 * Maximum overscroll past the bottom of content, as a fraction of screen/viewport height.
 */
export const MAX_OVERSCROLL_RATIO = 0.5;

/**
 * Sticking window when scrolling down toward the bottom edge.
 */
const DOWNWARD_SNAP_BEFORE_DP = 56;
const DOWNWARD_BREAKOUT_PAST_DP = 110;

/**
 * Gentle snap window when returning upward from overscroll near the sticking point.
 */
const RETURN_SNAP_WINDOW_DP = 44;

export interface ScrollableHandle {
  scrollToOffset?: (params: { offset: number; animated?: boolean }) => void;
  scrollTo?: (params: { y: number; animated?: boolean }) => void;
}

/**
 * Enables scrolling up to 0.5 of the screen/viewport height past the end of content
 * while providing a crisp magnetic sticking point where the lowest element rests
 * ~0.5 cm (32 dp) above the bottom edge.
 *
 * - Flinging or dragging down from above catches cleanly at the sticking point.
 * - Starting a drag while already at/below the sticking point lets the user
 *   overscroll freely up to 0.5 of the screen.
 */
export function useMagneticScroll<T extends ScrollableHandle = any>(
  extraBottomOffset = 0
) {
  const scrollRef = useRef<T | null>(null);
  const [windowHeight, setWindowHeight] = useState<number>(() =>
    Math.round(Dimensions.get('window').height)
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    Math.round(Dimensions.get('window').height)
  );

  const viewportHeightRef = useRef<number>(viewportHeight);
  const contentHeightRef = useRef<number>(0);
  const isDraggingRef = useRef<boolean>(false);
  const dragStartYRef = useRef<number>(0);
  const startedAboveMagneticRef = useRef<boolean>(false);
  const caughtMomentumRef = useRef<boolean>(false);
  const isSnappingRef = useRef<boolean>(false);
  const snapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const sub = Dimensions.addEventListener('change', ({ window }: { window: ScaledSize }) => {
      setWindowHeight(Math.round(window.height));
    });
    return () => {
      sub.remove();
      if (snapTimerRef.current) clearTimeout(snapTimerRef.current);
    };
  }, []);

  const maxOverscroll = Math.max(
    40,
    Math.round(Math.min(viewportHeight, windowHeight) * MAX_OVERSCROLL_RATIO)
  );
  const spacerHeight = maxOverscroll + extraBottomOffset;
  const spacerHeightRef = useRef<number>(spacerHeight);
  useLayoutEffect(() => {
    spacerHeightRef.current = spacerHeight;
  }, [spacerHeight]);

  const getMagneticY = useCallback((): number | null => {
    const vp = viewportHeightRef.current;
    const totalH = contentHeightRef.current;
    if (vp <= 0 || totalH <= 0) return null;

    const realContentHeight = Math.max(0, totalH - spacerHeightRef.current);
    if (realContentHeight <= vp + 2) return 0;
    return Math.max(0, realContentHeight - vp + MAGNETIC_BOTTOM_GAP_DP + extraBottomOffset);
  }, [extraBottomOffset]);

  const scrollToMagnetic = useCallback((targetY: number, animated = true) => {
    const target = scrollRef.current;
    if (!target) return;

    isSnappingRef.current = true;
    if (snapTimerRef.current) clearTimeout(snapTimerRef.current);

    if (typeof target.scrollToOffset === 'function') {
      target.scrollToOffset({ offset: targetY, animated });
    } else if (typeof target.scrollTo === 'function') {
      target.scrollTo({ y: targetY, animated });
    }

    snapTimerRef.current = setTimeout(() => {
      isSnappingRef.current = false;
    }, 320);
  }, []);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h > 0 && Math.abs(h - viewportHeightRef.current) > 4) {
      viewportHeightRef.current = h;
      setViewportHeight(h);
    }
  }, []);

  const onContentSizeChange = useCallback((_w: number, h: number) => {
    contentHeightRef.current = h;
  }, []);

  const onScrollBeginDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      isDraggingRef.current = true;
      isSnappingRef.current = false;
      caughtMomentumRef.current = false;
      dragStartYRef.current = y;
      if (snapTimerRef.current) {
        clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }

      const magneticY = getMagneticY();
      startedAboveMagneticRef.current = magneticY !== null && magneticY > 0 && y < magneticY - 10;
    },
    [getMagneticY]
  );

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isDraggingRef.current || isSnappingRef.current || caughtMomentumRef.current) {
        return;
      }
      if (!startedAboveMagneticRef.current) return;

      const magneticY = getMagneticY();
      if (magneticY === null || magneticY <= 0) return;

      const y = e.nativeEvent.contentOffset.y;
      // Catch downward momentum flings cleanly right at the magnetic sticking point
      if (y >= magneticY) {
        caughtMomentumRef.current = true;
        scrollToMagnetic(magneticY, true);
      }
    },
    [getMagneticY, scrollToMagnetic]
  );

  const onScrollEndDrag = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      isDraggingRef.current = false;
      const magneticY = getMagneticY();
      if (magneticY === null || magneticY <= 0) return;

      const y = e.nativeEvent.contentOffset.y;
      const vy = Math.abs(e.nativeEvent.velocity?.y ?? 0);
      const movedDown = y > dragStartYRef.current + 2;

      if (startedAboveMagneticRef.current) {
        // Crossed the sticking point during a downward drag from above
        if (y >= magneticY) {
          if (y <= magneticY + DOWNWARD_BREAKOUT_PAST_DP || vy >= 0.25) {
            caughtMomentumRef.current = true;
            scrollToMagnetic(magneticY, true);
          }
          return;
        }

        // Released slowly just before the sticking point
        if (movedDown && vy < 0.2 && magneticY - y <= DOWNWARD_SNAP_BEFORE_DP && magneticY - y > 2) {
          scrollToMagnetic(magneticY, true);
        }
        return;
      }

      // Started already at/below magneticY: allow effortless overscroll,
      // only gently snap when settling right on top of the sticking line.
      if (!movedDown && vy < 0.25 && Math.abs(y - magneticY) <= RETURN_SNAP_WINDOW_DP && Math.abs(y - magneticY) > 2) {
        scrollToMagnetic(magneticY, true);
      }
    },
    [getMagneticY, scrollToMagnetic]
  );

  const onMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const magneticY = getMagneticY();
      if (magneticY === null || magneticY <= 0) {
        caughtMomentumRef.current = false;
        return;
      }

      const y = e.nativeEvent.contentOffset.y;

      if (caughtMomentumRef.current) {
        caughtMomentumRef.current = false;
        if (Math.abs(y - magneticY) > 2) {
          scrollToMagnetic(magneticY, true);
        }
        return;
      }

      if (startedAboveMagneticRef.current && y > magneticY) {
        startedAboveMagneticRef.current = false;
        scrollToMagnetic(magneticY, true);
        return;
      }

      if (Math.abs(y - magneticY) <= RETURN_SNAP_WINDOW_DP && Math.abs(y - magneticY) > 2) {
        scrollToMagnetic(magneticY, true);
      }
    },
    [getMagneticY, scrollToMagnetic]
  );

  const scrollProps = useMemo(
    () => ({
      onLayout,
      onContentSizeChange,
      onScrollBeginDrag,
      onScroll,
      onScrollEndDrag,
      onMomentumScrollEnd,
      scrollEventThrottle: 16,
    }),
    [onLayout, onContentSizeChange, onScrollBeginDrag, onScroll, onScrollEndDrag, onMomentumScrollEnd]
  );

  return {
    scrollRef,
    spacerHeight,
    scrollProps,
    onLayout,
    onContentSizeChange,
    onScrollBeginDrag,
    onScroll,
    onScrollEndDrag,
    onMomentumScrollEnd,
  };
}
