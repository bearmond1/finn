import React, { useMemo, useState } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import { Palette, Radii, Shadows } from '@/constants/theme';
import {
  formatCompactSignedDelta,
  formatDeltaBadge,
  type NetWorthSeriesSummary,
} from '@/db/analytics-math';
import { formatMoney } from '@/utils/format';

interface NetWorthChartCardProps {
  series: NetWorthSeriesSummary;
  periodLabel: string;
  accountLabel?: string;
  onOpenSettings?: () => void;
}

const CHART_HEIGHT = 124;
const PAD_X = 8;
const PAD_Y = 12;

function getNetWorthTone(direction: NetWorthSeriesSummary['direction']): {
  badgeBg: string;
  badgeText: string;
  line: string;
  area: string;
} {
  if (direction === 'up') {
    return {
      badgeBg: Palette.successTrendSoft,
      badgeText: Palette.successText,
      line: Palette.successText,
      area: Palette.successTrendSoft,
    };
  }
  if (direction === 'down') {
    return {
      badgeBg: Palette.dangerSoft,
      badgeText: Palette.dangerText,
      line: Palette.expense,
      area: Palette.dangerSoft,
    };
  }
  return {
    badgeBg: Palette.surfaceSubtle,
    badgeText: Palette.textSecondary,
    line: Palette.primary,
    area: Palette.primarySoft,
  };
}

function formatShortDate(ymd: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${parts[1]}-${parts[2]}`;
}

export function NetWorthChartCard({
  series,
  periodLabel,
  accountLabel,
  onOpenSettings,
}: NetWorthChartCardProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [chartWidth, setChartWidth] = useState(0);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const tone = getNetWorthTone(series.direction);
  const badgeLabel =
    series.direction !== 'flat' && series.deltaPercent === null
      ? `${series.direction === 'up' ? '▲' : '▼'} ${formatCompactSignedDelta(series.delta)}`
      : formatDeltaBadge(series.delta, series.deltaPercent, series.direction);

  const safeSelectedIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < series.plotPoints.length
      ? selectedIdx
      : null;
  const activePoint = safeSelectedIdx !== null ? series.plotPoints[safeSelectedIdx] : null;

  const geometry = useMemo(() => {
    const pts = series.plotPoints;
    if (chartWidth <= 0 || pts.length === 0) {
      return { coords: [], segments: [], zeroY: null as number | null, minIdx: 0, maxIdx: 0 };
    }

    const usableW = Math.max(1, chartWidth - PAD_X * 2);
    const usableH = Math.max(1, CHART_HEIGHT - PAD_Y * 2);
    const span = series.maxValue - series.minValue;

    let minIdx = 0;
    let maxIdx = 0;
    for (let i = 1; i < pts.length; i += 1) {
      if (pts[i].value < pts[minIdx].value) minIdx = i;
      if (pts[i].value > pts[maxIdx].value) maxIdx = i;
    }

    const coords = pts.map((p, i) => {
      const normX = pts.length <= 1 ? 0.5 : i / (pts.length - 1);
      const normY = span < 0.01 ? 0.5 : (p.value - series.minValue) / span;
      return {
        x: PAD_X + normX * usableW,
        y: PAD_Y + (1 - normY) * usableH,
        point: p,
      };
    });

    const segments: Array<{
      key: string;
      left: number;
      top: number;
      width: number;
      angleRad: number;
    }> = [];

    for (let i = 0; i < coords.length - 1; i += 1) {
      const a = coords[i];
      const b = coords[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      segments.push({
        key: `seg-${i}`,
        left: mx - len / 2,
        top: my - 1.25,
        width: len,
        angleRad: Math.atan2(dy, dx),
      });
    }

    let zeroY: number | null = null;
    if (series.minValue < 0 && series.maxValue > 0 && span >= 0.01) {
      const normZero = (0 - series.minValue) / span;
      zeroY = PAD_Y + (1 - normZero) * usableH;
    }

    return { coords, segments, zeroY, minIdx, maxIdx };
  }, [chartWidth, series.maxValue, series.minValue, series.plotPoints]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const nextW = Math.round(e.nativeEvent.layout.width);
    if (nextW > 0 && nextW !== chartWidth) {
      setChartWidth(nextW);
    }
  };

  const titlePrefix = accountLabel ? 'Balance History' : 'Net Worth';
  const displayValue = activePoint ? activePoint.value : series.endValue;
  const startDecimals = Math.abs(series.startValue) >= 1000 ? 0 : 2;
  const rangeDecimals =
    Math.max(Math.abs(series.minValue), Math.abs(series.maxValue)) >= 1000 ? 0 : 2;

  const firstDate = series.plotPoints[0]?.date || '';
  const midDate =
    series.plotPoints.length >= 3
      ? series.plotPoints[Math.floor(series.plotPoints.length / 2)].date
      : '';
  const lastDate = series.plotPoints[series.plotPoints.length - 1]?.date || '';

  return (
    <View style={styles.card}>
      <View style={[styles.headerRow, collapsed && styles.headerRowCollapsed]}>
        <TouchableOpacity
          activeOpacity={0.7}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={collapsed ? 'Expand net worth chart' : 'Collapse net worth chart'}
          style={styles.headerTitleCol}
          onPress={() => setCollapsed((v) => !v)}>
          <View style={styles.titleLine}>
            <Text style={styles.collapseChevron}>{collapsed ? '▸' : '▾'}</Text>
            <Text style={styles.title} numberOfLines={1}>
              {titlePrefix} • {periodLabel}
              {accountLabel ? ` • ${accountLabel}` : ''}
            </Text>
          </View>
          {!collapsed ? (
            <Text style={styles.subTitle} numberOfLines={1}>
              Low {series.currency} {formatMoney(series.minValue, rangeDecimals)} • High{' '}
              {series.currency} {formatMoney(series.maxValue, rangeDecimals)}
            </Text>
          ) : null}
        </TouchableOpacity>

        <View style={styles.headerRight}>
          {collapsed && series.plotPoints.length > 0 ? (
            <View style={[styles.collapsedBadge, { backgroundColor: tone.badgeBg }]}>
              <Text style={[styles.collapsedBadgeText, { color: tone.badgeText }]}>
                {badgeLabel}
              </Text>
            </View>
          ) : null}
          {onOpenSettings ? (
            <TouchableOpacity
              hitSlop={10}
              style={styles.settingsBtn}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Widget settings"
              onPress={onOpenSettings}>
              <Text style={styles.settingsBtnText}>⚙</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {collapsed ? null : series.plotPoints.length === 0 ? (
        <Text style={styles.emptyText}>Add an account to track Net Worth over time.</Text>
      ) : (
        <>
          <View style={styles.summaryStrip}>
            <View style={styles.summaryLeft}>
              <Text style={styles.summaryCurrent}>
                {series.currency}{' '}
                {formatMoney(displayValue, Math.abs(displayValue) >= 1000 ? 0 : 2)}
              </Text>
              <Text style={styles.summarySub}>
                {activePoint
                  ? `${activePoint.date} (tap point again to clear)`
                  : `Start: ${series.currency} ${formatMoney(series.startValue, startDecimals)}`}
              </Text>
            </View>

            <View style={[styles.overallBadge, { backgroundColor: tone.badgeBg }]}>
              <Text style={[styles.overallBadgePct, { color: tone.badgeText }]}>{badgeLabel}</Text>
              <Text style={[styles.overallBadgeAmt, { color: tone.badgeText }]}>
                {formatCompactSignedDelta(series.delta)}
              </Text>
            </View>
          </View>

          <View style={styles.chartWrap} onLayout={handleLayout}>
            <View style={[styles.gridLine, { top: PAD_Y }]} />
            <View style={[styles.gridLine, { top: CHART_HEIGHT / 2 }]} />
            <View style={[styles.gridLine, { top: CHART_HEIGHT - PAD_Y }]} />

            {geometry.zeroY !== null ? (
              <View style={[styles.zeroLine, { top: geometry.zeroY }]} />
            ) : null}

            {/* Soft vertical area columns */}
            {geometry.coords.map((c, idx) => {
              const colWidth = Math.max(
                3,
                Math.min(12, (chartWidth - PAD_X * 2) / Math.max(8, geometry.coords.length * 1.45))
              );
              const barHeight = Math.max(2, CHART_HEIGHT - PAD_Y - c.y);
              const isSelected = safeSelectedIdx === idx;
              return (
                <View
                  key={`area-${c.point.date}-${idx}`}
                  pointerEvents="none"
                  style={[
                    styles.areaBar,
                    {
                      left: c.x - colWidth / 2,
                      top: c.y,
                      width: colWidth,
                      height: barHeight,
                      backgroundColor: isSelected ? tone.line : tone.area,
                      opacity: isSelected ? 0.25 : 0.85,
                    },
                  ]}
                />
              );
            })}

            {/* Selected vertical cursor guide */}
            {safeSelectedIdx !== null && geometry.coords[safeSelectedIdx] ? (
              <View
                pointerEvents="none"
                style={[
                  styles.cursorLine,
                  {
                    left: geometry.coords[safeSelectedIdx].x - 0.5,
                    borderColor: tone.line,
                  },
                ]}
              />
            ) : null}

            {/* Continuous rotated line segments */}
            {geometry.segments.map((seg) => (
              <View
                key={seg.key}
                pointerEvents="none"
                style={[
                  styles.lineSegment,
                  {
                    left: seg.left,
                    top: seg.top,
                    width: seg.width,
                    backgroundColor: tone.line,
                    transform: [{ rotate: `${seg.angleRad}rad` }],
                  },
                ]}
              />
            ))}

            {/* Anchor & selected data dots */}
            {geometry.coords.map((c, idx) => {
              const isSelected = safeSelectedIdx === idx;
              const isEnd = idx === geometry.coords.length - 1;
              const isExtrema =
                series.hasActivity && (idx === geometry.minIdx || idx === geometry.maxIdx);
              if (!isSelected && !isEnd && !isExtrema && idx !== 0) {
                return null;
              }
              const size = isSelected ? 9 : isEnd ? 7 : 5;
              return (
                <View
                  key={`dot-${c.point.date}-${idx}`}
                  pointerEvents="none"
                  style={[
                    styles.pointDot,
                    {
                      width: size,
                      height: size,
                      borderRadius: size / 2,
                      left: c.x - size / 2,
                      top: c.y - size / 2,
                      backgroundColor: isSelected ? Palette.surface : tone.line,
                      borderColor: tone.line,
                      borderWidth: isSelected ? 2.5 : 1.5,
                    },
                  ]}
                />
              );
            })}

            {/* Full-height touch targets for scrubbing/inspecting points */}
            <View style={styles.touchOverlay}>
              {series.plotPoints.map((pt, idx) => (
                <Pressable
                  key={`tap-${pt.date}-${idx}`}
                  hitSlop={4}
                  accessibilityRole="button"
                  accessibilityLabel={`${pt.date}: ${series.currency} ${formatMoney(pt.value)}`}
                  style={styles.touchSlice}
                  onPress={() => setSelectedIdx((prev) => (prev === idx ? null : idx))}
                />
              ))}
            </View>
          </View>

          <View style={styles.axisRow}>
            <Text style={styles.axisLabel}>{formatShortDate(firstDate)}</Text>
            {midDate ? <Text style={styles.axisLabel}>{formatShortDate(midDate)}</Text> : null}
            <Text style={styles.axisLabel}>{formatShortDate(lastDate)}</Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Palette.surface,
    borderRadius: Radii.card,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    ...Shadows.widget,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 8,
  },
  headerRowCollapsed: {
    marginBottom: 0,
  },
  headerTitleCol: {
    flex: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  collapseChevron: {
    fontSize: 12,
    fontWeight: '800',
    color: Palette.textMuted,
    width: 12,
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    flexShrink: 1,
  },
  subTitle: {
    fontSize: 11,
    color: Palette.textSubtle,
    marginTop: 1,
    marginLeft: 18,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  collapsedBadge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: Radii.sm,
  },
  collapsedBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  settingsBtn: {
    width: 34,
    height: 34,
    borderRadius: Radii.md,
    backgroundColor: Palette.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBtnText: {
    fontSize: 14,
    color: Palette.textSecondary,
  },
  emptyText: {
    fontSize: 13,
    color: Palette.textSubtle,
    paddingVertical: 8,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Palette.canvas,
    borderRadius: Radii.input,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 12,
    gap: 10,
  },
  summaryLeft: {
    flex: 1,
  },
  summaryCurrent: {
    fontSize: 17,
    fontWeight: '800',
    color: Palette.text,
  },
  summarySub: {
    fontSize: 11,
    color: Palette.textMuted,
    marginTop: 2,
  },
  overallBadge: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: Radii.md,
    alignItems: 'flex-end',
  },
  overallBadgePct: {
    fontSize: 13,
    fontWeight: '800',
  },
  overallBadgeAmt: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 1,
  },
  chartWrap: {
    height: CHART_HEIGHT,
    position: 'relative',
    overflow: 'hidden',
  },
  gridLine: {
    position: 'absolute',
    left: PAD_X,
    right: PAD_X,
    height: 1,
    backgroundColor: Palette.surfaceSubtle,
  },
  zeroLine: {
    position: 'absolute',
    left: PAD_X,
    right: PAD_X,
    height: 1,
    backgroundColor: Palette.borderStrong,
  },
  areaBar: {
    position: 'absolute',
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  cursorLine: {
    position: 'absolute',
    top: PAD_Y - 4,
    bottom: PAD_Y - 4,
    width: 1,
    borderLeftWidth: 1,
    opacity: 0.45,
  },
  lineSegment: {
    position: 'absolute',
    height: 2.5,
    borderRadius: 1.25,
  },
  pointDot: {
    position: 'absolute',
  },
  touchOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  touchSlice: {
    flex: 1,
    height: '100%',
  },
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    paddingHorizontal: PAD_X,
  },
  axisLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: Palette.textSubtle,
  },
});
