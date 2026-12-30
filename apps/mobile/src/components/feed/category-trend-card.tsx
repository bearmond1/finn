import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import {
  formatCompactSignedDelta,
  formatDeltaBadge,
  type CategoryTrendItem,
  type CategoryTrendSummary,
} from '@/db/analytics-math';
import { formatMoney } from '@/utils/format';

interface CategoryTrendCardProps {
  trend: CategoryTrendSummary;
  periodLabel: string;
  previousLabel: string;
  accountLabel?: string;
  onOpenSettings?: () => void;
  onSelectCategory?: (categoryId: string) => void;
}

const DEFAULT_VISIBLE_ROWS = 5;

function getDeltaTone(direction: CategoryTrendItem['direction']): {
  bg: string;
  text: string;
  bar: string;
} {
  if (direction === 'up' || direction === 'new') {
    return { bg: '#FFF5F5', text: '#C92A2A', bar: '#FA5252' };
  }
  if (direction === 'down') {
    return { bg: '#EBFBEE', text: '#2B8A3E', bar: '#40C057' };
  }
  return { bg: '#F1F3F5', text: '#495057', bar: '#868E96' };
}

export function CategoryTrendCard({
  trend,
  periodLabel,
  previousLabel,
  accountLabel,
  onOpenSettings,
  onSelectCategory,
}: CategoryTrendCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const visibleItems = useMemo(
    () => (expanded ? trend.items : trend.items.slice(0, DEFAULT_VISIBLE_ROWS)),
    [trend.items, expanded]
  );

  const maxBarValue = useMemo(() => {
    let maxVal = 0;
    for (const item of visibleItems) {
      if (item.currentAmount > maxVal) maxVal = item.currentAmount;
      if (item.previousAmount > maxVal) maxVal = item.previousAmount;
    }
    return maxVal > 0 ? maxVal : 1;
  }, [visibleItems]);

  const overallDirection: CategoryTrendItem['direction'] =
    trend.previousTotal <= 0 && trend.currentTotal > 0
      ? 'new'
      : trend.totalDelta > 0.005
        ? 'up'
        : trend.totalDelta < -0.005
          ? 'down'
          : 'flat';
  const overallTone = getDeltaTone(overallDirection);

  return (
    <View style={styles.card}>
      <View style={[styles.headerRow, collapsed && styles.headerRowCollapsed]}>
        <TouchableOpacity
          activeOpacity={0.7}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={collapsed ? 'Expand spending trend' : 'Collapse spending trend'}
          style={styles.headerTitleCol}
          onPress={() => setCollapsed((v) => !v)}>
          <View style={styles.titleLine}>
            <Text style={styles.collapseChevron}>{collapsed ? '▸' : '▾'}</Text>
            <Text style={styles.title} numberOfLines={1}>
              Spending Trend • {periodLabel}
              {accountLabel ? ` • ${accountLabel}` : ''}
            </Text>
          </View>
          {!collapsed ? <Text style={styles.subTitle}>vs {previousLabel}</Text> : null}
        </TouchableOpacity>
        <View style={styles.headerRight}>
          {collapsed && trend.items.length > 0 ? (
            <View style={[styles.collapsedBadge, { backgroundColor: overallTone.bg }]}>
              <Text style={[styles.collapsedBadgeText, { color: overallTone.text }]}>
                {formatDeltaBadge(trend.totalDelta, trend.totalDeltaPercent, overallDirection)}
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

      {collapsed ? null : trend.items.length === 0 ? (
        <Text style={styles.emptyText}>
          No expenses recorded in {periodLabel.toLowerCase()} or {previousLabel.toLowerCase()}.
        </Text>
      ) : (
        <>
          <View style={styles.summaryStrip}>
            <View style={styles.summaryLeft}>
              <Text style={styles.summaryCurrent}>
                {trend.currency}{' '}
                {formatMoney(trend.currentTotal, trend.currentTotal >= 1000 ? 0 : 2)}
              </Text>
              <Text style={styles.summaryPrev}>
                Prev: {trend.currency}{' '}
                {formatMoney(trend.previousTotal, trend.previousTotal >= 1000 ? 0 : 2)}
              </Text>
            </View>
            <View style={[styles.overallBadge, { backgroundColor: overallTone.bg }]}>
              <Text style={[styles.overallBadgePct, { color: overallTone.text }]}>
                {formatDeltaBadge(trend.totalDelta, trend.totalDeltaPercent, overallDirection)}
              </Text>
              <Text style={[styles.overallBadgeAmt, { color: overallTone.text }]}>
                {formatCompactSignedDelta(trend.totalDelta)}
              </Text>
            </View>
          </View>

          <View style={styles.rowsWrap}>
            {visibleItems.map((item) => {
              const tone = getDeltaTone(item.direction);
              const curPct = Math.max(
                item.currentAmount > 0 ? 3 : 0,
                Math.round((item.currentAmount / maxBarValue) * 100)
              );
              const prevPct = Math.max(
                item.previousAmount > 0 ? 3 : 0,
                Math.round((item.previousAmount / maxBarValue) * 100)
              );
              const canTap = Boolean(onSelectCategory && item.categoryId);

              return (
                <TouchableOpacity
                  key={item.key}
                  activeOpacity={canTap ? 0.7 : 1}
                  disabled={!canTap}
                  onPress={() => {
                    if (item.categoryId && onSelectCategory) {
                      onSelectCategory(item.categoryId);
                    }
                  }}
                  style={styles.catRow}>
                  <View style={styles.catTopLine}>
                    <Text style={styles.catName} numberOfLines={1}>
                      {item.icon} {item.name}
                    </Text>
                    <View style={styles.catRightLine}>
                      <Text style={styles.catAmount}>
                        {formatMoney(item.currentAmount, item.currentAmount >= 100 ? 0 : 2)}
                      </Text>
                      <View style={[styles.deltaPill, { backgroundColor: tone.bg }]}>
                        <Text style={[styles.deltaPillText, { color: tone.text }]}>
                          {formatDeltaBadge(item.delta, item.deltaPercent, item.direction)}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.barsCol}>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          { width: `${curPct}%`, backgroundColor: tone.bar },
                        ]}
                      />
                    </View>
                    <View style={styles.barTrackPrev}>
                      <View style={[styles.barFillPrev, { width: `${prevPct}%` }]} />
                    </View>
                  </View>

                  <View style={styles.catBottomLine}>
                    <Text style={styles.catCaption}>
                      Prev {formatMoney(item.previousAmount, item.previousAmount >= 100 ? 0 : 2)} →
                      Now {formatMoney(item.currentAmount, item.currentAmount >= 100 ? 0 : 2)}
                    </Text>
                    <Text style={[styles.catSignedDelta, { color: tone.text }]}>
                      {formatCompactSignedDelta(item.delta)} {trend.currency}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {trend.items.length > DEFAULT_VISIBLE_ROWS ? (
            <TouchableOpacity
              style={styles.expandBtn}
              activeOpacity={0.7}
              onPress={() => setExpanded((v) => !v)}>
              <Text style={styles.expandBtnText}>
                {expanded ? 'Show top 5' : `Show all ${trend.items.length} categories`}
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
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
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
  headerTitleCol: {
    flex: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  collapseChevron: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  collapsedBadge: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  collapsedBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  title: {
    fontSize: 13,
    fontWeight: '700',
    color: '#495057',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    flexShrink: 1,
  },
  subTitle: {
    fontSize: 11,
    color: '#868E96',
    marginTop: 1,
    marginLeft: 18,
  },
  settingsBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsBtnText: {
    fontSize: 14,
    color: '#495057',
  },
  emptyText: {
    fontSize: 13,
    color: '#868E96',
    paddingVertical: 8,
  },
  summaryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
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
    color: '#212529',
  },
  summaryPrev: {
    fontSize: 11,
    color: '#6C757D',
    marginTop: 2,
  },
  overallBadge: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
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
  rowsWrap: {
    gap: 10,
  },
  catRow: {
    gap: 4,
  },
  catTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  catName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    color: '#212529',
  },
  catRightLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catAmount: {
    fontSize: 13,
    fontWeight: '700',
    color: '#212529',
  },
  deltaPill: {
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 8,
    minWidth: 52,
    alignItems: 'center',
  },
  deltaPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  barsCol: {
    gap: 3,
  },
  barTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: '#F1F3F5',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  barTrackPrev: {
    height: 4,
    borderRadius: 2,
    backgroundColor: '#F8F9FA',
    overflow: 'hidden',
  },
  barFillPrev: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#CED4DA',
  },
  catBottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  catCaption: {
    fontSize: 11,
    color: '#868E96',
  },
  catSignedDelta: {
    fontSize: 11,
    fontWeight: '700',
  },
  expandBtn: {
    marginTop: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
  },
  expandBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
});
