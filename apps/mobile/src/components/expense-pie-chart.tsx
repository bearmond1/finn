import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { ChartPalette, ChartTailColor, Palette, Radii, Shadows } from '@/constants/theme';
import type { ExpenseCategoryRow } from '@/db/transactions';
import { convertToBaseCurrency } from '@/services/fx-math';
import { formatMoney, round2 } from '@/utils/format';

const PIE_PALETTE = ChartPalette;

export interface ExpensePieSlice {
  key: string;
  categoryId: string | null;
  name: string;
  icon: string;
  color: string;
  amount: number;
  percent: number;
}

export function buildExpensePieSlices(
  rows: ExpenseCategoryRow[],
  displayCurrency: string,
  fxRates: Record<string, number>,
  maxSlices = 6
): { slices: ExpensePieSlice[]; total: number; currency: string } {
  const grouped = new Map<
    string,
    {
      key: string;
      categoryId: string | null;
      name: string;
      icon: string;
      color: string | null;
      amount: number;
    }
  >();

  for (const row of rows) {
    const converted =
      row.currency.toUpperCase() === displayCurrency.toUpperCase()
        ? row.amount
        : convertToBaseCurrency(row.amount, row.currency, displayCurrency, fxRates);
    if (!Number.isFinite(converted) || converted <= 0) continue;
    const key = row.category_id || `name:${row.category_name.toLowerCase()}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.amount += converted;
    } else {
      grouped.set(key, {
        key,
        categoryId: row.category_id || null,
        name: row.category_name,
        icon: row.category_icon || '📦',
        color: row.category_color,
        amount: converted,
      });
    }
  }

  const sorted = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((sum, item) => sum + item.amount, 0);
  if (total <= 0) {
    return { slices: [], total: 0, currency: displayCurrency };
  }

  const top = sorted.slice(0, maxSlices);
  const rest = sorted.slice(maxSlices);
  if (rest.length > 0) {
    const otherAmt = rest.reduce((sum, item) => sum + item.amount, 0);
    top.push({
      key: '__other_tail__',
      categoryId: null,
      name: `Other (${rest.length})`,
      icon: '📦',
      color: ChartTailColor,
      amount: otherAmt,
    });
  }

  const usedColors = new Set<string>();
  let paletteIdx = 0;
  const slices: ExpensePieSlice[] = top.map((item) => {
    let color = item.color && /^#[0-9A-Fa-f]{6}$/.test(item.color) ? item.color : null;
    if (!color || usedColors.has(color.toUpperCase())) {
      while (
        paletteIdx < PIE_PALETTE.length &&
        usedColors.has(PIE_PALETTE[paletteIdx].toUpperCase())
      ) {
        paletteIdx += 1;
      }
      color = PIE_PALETTE[paletteIdx % PIE_PALETTE.length];
      paletteIdx += 1;
    }
    usedColors.add(color.toUpperCase());
    return {
      key: item.key,
      categoryId: item.categoryId,
      name: item.name,
      icon: item.icon,
      color,
      amount: round2(item.amount),
      percent: (item.amount / total) * 100,
    };
  });

  return { slices, total: round2(total), currency: displayCurrency };
}

interface ExpensePieChartCardProps {
  slices: ExpensePieSlice[];
  total: number;
  currency: string;
  days?: number;
  periodLabel?: string;
  periodShortLabel?: string;
  accountLabel?: string;
  onOpenSettings?: () => void;
  onSelectCategory?: (categoryId: string) => void;
}

interface WedgeSpec {
  id: string;
  startDeg: number;
  angleDeg: number;
  color: string;
  dimmed: boolean;
}

const CHART_SIZE = 132;
const RADIUS = CHART_SIZE / 2;
const INNER_SIZE = 78;

function PieWedge({ startDeg, angleDeg, color, dimmed }: Omit<WedgeSpec, 'id'>) {
  const clamped = Math.max(0.5, Math.min(180, angleDeg));
  return (
    <View
      pointerEvents="none"
      collapsable={false}
      style={[
        styles.wedgeLayer,
        {
          opacity: dimmed ? 0.35 : 1,
          transform: [{ rotate: `${startDeg}deg` }],
        },
      ]}>
      <View collapsable={false} style={styles.rightClip}>
        <View
          collapsable={false}
          style={[
            styles.rotor,
            {
              transform: [{ rotate: `${clamped}deg` }],
            },
          ]}>
          <View style={[styles.leftSemiCircle, { backgroundColor: color }]} />
        </View>
      </View>
    </View>
  );
}

export function ExpensePieChartCard({
  slices,
  total,
  currency,
  days = 30,
  periodLabel,
  periodShortLabel,
  accountLabel,
  onOpenSettings,
  onSelectCategory,
}: ExpensePieChartCardProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const resolvedPeriodLabel = periodLabel || `Last ${days} Days`;
  const resolvedShortLabel = periodShortLabel || `${days}D`;

  useEffect(() => {
    if (selectedKey && !slices.some((s) => s.key === selectedKey)) {
      setSelectedKey(null);
    }
  }, [slices, selectedKey]);

  const selectedSlice = useMemo(
    () => (selectedKey ? slices.find((s) => s.key === selectedKey) || null : null),
    [slices, selectedKey]
  );

  const wedges = useMemo<WedgeSpec[]>(() => {
    if (slices.length === 0 || total <= 0) return [];
    const out: WedgeSpec[] = [];
    let cursor = 0;
    for (const slice of slices) {
      const sweep = (slice.amount / total) * 360;
      if (sweep < 0.4) continue;
      const dimmed = selectedKey !== null && selectedKey !== slice.key;
      if (sweep > 180) {
        out.push({
          id: `${slice.key}-a`,
          startDeg: cursor,
          angleDeg: 180,
          color: slice.color,
          dimmed,
        });
        out.push({
          id: `${slice.key}-b`,
          startDeg: cursor + 179.4,
          angleDeg: Math.min(180, sweep - 179.4),
          color: slice.color,
          dimmed,
        });
      } else {
        out.push({
          id: slice.key,
          startDeg: cursor,
          angleDeg: sweep,
          color: slice.color,
          dimmed,
        });
      }
      cursor += sweep;
    }
    return out;
  }, [slices, total, selectedKey]);

  return (
    <View style={styles.card}>
      <View style={[styles.headerRow, collapsed && styles.headerRowCollapsed]}>
        <TouchableOpacity
          activeOpacity={0.7}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={collapsed ? 'Expand pie chart' : 'Collapse pie chart'}
          style={styles.titleToggle}
          onPress={() => setCollapsed((v) => !v)}>
          <Text style={styles.collapseChevron}>{collapsed ? '▸' : '▾'}</Text>
          <Text style={styles.title} numberOfLines={1}>
            {resolvedPeriodLabel} Expenses{accountLabel ? ` • ${accountLabel}` : ''}
          </Text>
        </TouchableOpacity>
        <View style={styles.headerRight}>
          {total > 0 && (
            <Text style={styles.totalPill}>
              {currency} {formatMoney(total)}
            </Text>
          )}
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

      {collapsed ? null : total <= 0 || slices.length === 0 ? (
        <Text style={styles.emptyText}>
          No expenses recorded in {resolvedPeriodLabel.toLowerCase()}.
        </Text>
      ) : (
        <>
          <View style={styles.bodyRow}>
            {/* Donut Pie */}
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setSelectedKey(null)}
              style={styles.chartWrap}>
              {slices.length === 1 ? (
                <View style={[styles.fullDisc, { backgroundColor: slices[0].color }]} />
              ) : (
                wedges.map((w) => (
                  <PieWedge
                    key={w.id}
                    startDeg={w.startDeg}
                    angleDeg={w.angleDeg}
                    color={w.color}
                    dimmed={w.dimmed}
                  />
                ))
              )}
              <View style={styles.innerHole}>
                {selectedSlice ? (
                  <>
                    <Text style={styles.holeIcon}>{selectedSlice.icon}</Text>
                    <Text style={styles.holePct}>{Math.round(selectedSlice.percent)}%</Text>
                    <Text style={styles.holeAmount} numberOfLines={1}>
                      {formatMoney(selectedSlice.amount, selectedSlice.amount >= 100 ? 0 : 2)}
                    </Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.holeCaption}>{resolvedShortLabel} TOTAL</Text>
                    <Text style={styles.holeCurrency}>{currency}</Text>
                    <Text style={styles.holeTotal} numberOfLines={1}>
                      {formatMoney(total, total >= 1000 ? 0 : 2)}
                    </Text>
                  </>
                )}
              </View>
            </TouchableOpacity>

            {/* Interactive Category Legend */}
            <View style={styles.legendCol}>
              {slices.map((s) => {
                const isSelected = selectedKey === s.key;
                return (
                  <TouchableOpacity
                    key={s.key}
                    activeOpacity={0.7}
                    style={[styles.legendRow, isSelected && styles.legendRowSelected]}
                    onPress={() => {
                      if (isSelected && s.categoryId && onSelectCategory) {
                        onSelectCategory(s.categoryId);
                        return;
                      }
                      setSelectedKey((prev) => (prev === s.key ? null : s.key));
                    }}>
                    <View style={[styles.colorDot, { backgroundColor: s.color }]} />
                    <Text style={styles.legendName} numberOfLines={1}>
                      {s.icon} {s.name}
                    </Text>
                    <Text style={styles.legendPct}>{Math.round(s.percent)}%</Text>
                    <Text style={styles.legendAmt}>
                      {formatMoney(s.amount, s.amount >= 100 ? 0 : 2)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {selectedSlice?.categoryId && onSelectCategory ? (
            <TouchableOpacity
              activeOpacity={0.75}
              style={styles.drilldownBtn}
              onPress={() => onSelectCategory(selectedSlice.categoryId!)}>
              <Text style={styles.drilldownBtnText}>
                View {selectedSlice.icon} {selectedSlice.name} transactions ›
              </Text>
            </TouchableOpacity>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Palette.surface,
    borderRadius: Radii.card,
    padding: 14,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    ...Shadows.widget,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  headerRowCollapsed: {
    marginBottom: 0,
  },
  titleToggle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  collapseChevron: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.textMuted,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    color: '#495057',
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: '#495057',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    flexShrink: 1,
  },
  totalPill: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D32F2F',
  },
  emptyText: {
    fontSize: 13,
    color: '#868E96',
    paddingVertical: 8,
  },
  bodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  chartWrap: {
    width: CHART_SIZE,
    height: CHART_SIZE,
    borderRadius: RADIUS,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fullDisc: {
    width: CHART_SIZE,
    height: CHART_SIZE,
    borderRadius: RADIUS,
    position: 'absolute',
  },
  wedgeLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: CHART_SIZE,
    height: CHART_SIZE,
  },
  rightClip: {
    position: 'absolute',
    top: 0,
    left: RADIUS,
    width: RADIUS,
    height: CHART_SIZE,
    overflow: 'hidden',
  },
  rotor: {
    position: 'absolute',
    top: 0,
    left: -RADIUS,
    width: CHART_SIZE,
    height: CHART_SIZE,
  },
  leftSemiCircle: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: RADIUS,
    height: CHART_SIZE,
    borderTopLeftRadius: RADIUS,
    borderBottomLeftRadius: RADIUS,
  },
  innerHole: {
    width: INNER_SIZE,
    height: INNER_SIZE,
    borderRadius: INNER_SIZE / 2,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  holeCaption: {
    fontSize: 9,
    fontWeight: '700',
    color: '#868E96',
    letterSpacing: 0.4,
  },
  holeCurrency: {
    fontSize: 10,
    fontWeight: '700',
    color: '#495057',
    marginTop: 1,
  },
  holeTotal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#212529',
  },
  holeIcon: {
    fontSize: 15,
  },
  holePct: {
    fontSize: 15,
    fontWeight: '800',
    color: '#212529',
    marginTop: 1,
  },
  holeAmount: {
    fontSize: 10,
    fontWeight: '600',
    color: '#6C757D',
  },
  legendCol: {
    flex: 1,
    gap: 5,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3,
    paddingHorizontal: 5,
    borderRadius: 8,
    gap: 6,
  },
  legendRowSelected: {
    backgroundColor: '#F1F3F5',
  },
  colorDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  legendName: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#212529',
  },
  legendPct: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
    minWidth: 28,
    textAlign: 'right',
  },
  legendAmt: {
    fontSize: 11,
    fontWeight: '700',
    color: '#495057',
    minWidth: 42,
    textAlign: 'right',
  },
  drilldownBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    backgroundColor: Palette.primarySoft,
    alignItems: 'center',
  },
  drilldownBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.primary,
  },
});
