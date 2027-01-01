import React, { useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { SheetHeader } from '@/components/ui/sheet-header';
import type {
  WidgetPeriodConfig,
  WidgetPeriodPreset,
  WidgetVisibilityConfig,
} from '@/db/analytics-math';

interface WidgetSettingsModalProps {
  visible: boolean;
  netWorthPeriod: WidgetPeriodConfig;
  piePeriod: WidgetPeriodConfig;
  trendPeriod: WidgetPeriodConfig;
  visibility: WidgetVisibilityConfig;
  onSave: (next: {
    netWorthPeriod: WidgetPeriodConfig;
    piePeriod: WidgetPeriodConfig;
    trendPeriod: WidgetPeriodConfig;
    visibility: WidgetVisibilityConfig;
  }) => void;
  onClose: () => void;
}

const PERIOD_OPTIONS: Array<{ preset: WidgetPeriodPreset; label: string }> = [
  { preset: '7d', label: '7D' },
  { preset: '14d', label: '14D' },
  { preset: '30d', label: '30D' },
  { preset: '90d', label: '90D' },
  { preset: 'this_month', label: 'This Month' },
  { preset: 'this_year', label: 'This Year' },
  { preset: 'custom', label: 'Custom' },
];

function parseCustomDays(text: string): number {
  const n = Number(text.replace(/[^0-9]/g, ''));
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(365, Math.round(n));
}

export function WidgetSettingsModal({
  visible,
  netWorthPeriod,
  piePeriod,
  trendPeriod,
  visibility,
  onSave,
  onClose,
}: WidgetSettingsModalProps) {
  const [showNetWorth, setShowNetWorth] = useState(visibility.showNetWorthChart !== false);
  const [showPie, setShowPie] = useState(visibility.showPieChart);
  const [showTrend, setShowTrend] = useState(visibility.showTrend);

  const [nwPreset, setNwPreset] = useState<WidgetPeriodPreset>(netWorthPeriod.preset);
  const [nwCustomDays, setNwCustomDays] = useState(String(netWorthPeriod.customDays ?? 30));

  const [piePreset, setPiePreset] = useState<WidgetPeriodPreset>(piePeriod.preset);
  const [pieCustomDays, setPieCustomDays] = useState(String(piePeriod.customDays ?? 30));

  const [trendPreset, setTrendPreset] = useState<WidgetPeriodPreset>(trendPeriod.preset);
  const [trendCustomDays, setTrendCustomDays] = useState(String(trendPeriod.customDays ?? 30));

  useEffect(() => {
    if (!visible) return;
    setShowNetWorth(visibility.showNetWorthChart !== false);
    setShowPie(visibility.showPieChart);
    setShowTrend(visibility.showTrend);
    setNwPreset(netWorthPeriod.preset);
    setNwCustomDays(String(netWorthPeriod.customDays ?? 30));
    setPiePreset(piePeriod.preset);
    setPieCustomDays(String(piePeriod.customDays ?? 30));
    setTrendPreset(trendPeriod.preset);
    setTrendCustomDays(String(trendPeriod.customDays ?? 30));
  }, [visible, netWorthPeriod, piePeriod, trendPeriod, visibility]);

  const handleApply = () => {
    const nextNetWorth: WidgetPeriodConfig =
      nwPreset === 'custom'
        ? { preset: 'custom', customDays: parseCustomDays(nwCustomDays) }
        : { preset: nwPreset };
    const nextPie: WidgetPeriodConfig =
      piePreset === 'custom'
        ? { preset: 'custom', customDays: parseCustomDays(pieCustomDays) }
        : { preset: piePreset };
    const nextTrend: WidgetPeriodConfig =
      trendPreset === 'custom'
        ? { preset: 'custom', customDays: parseCustomDays(trendCustomDays) }
        : { preset: trendPreset };

    onSave({
      netWorthPeriod: nextNetWorth,
      piePeriod: nextPie,
      trendPeriod: nextTrend,
      visibility: {
        showNetWorthChart: showNetWorth,
        showPieChart: showPie,
        showTrend,
      },
    });
    onClose();
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.86}>
      <SheetHeader title="Feed Widget Settings" onClose={onClose} />

      <MagneticModalScrollView contentContainerStyle={styles.scrollBody}>
        {/* Net Worth Chart Widget */}
        <View style={styles.sectionCard}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleInfo}>
              <Text style={styles.sectionTitle}>Net Worth Chart</Text>
              <Text style={styles.sectionSub}>
                Daily Net Worth (or selected account balance) trajectory over period
              </Text>
            </View>
            <Switch
              value={showNetWorth}
              onValueChange={setShowNetWorth}
              trackColor={{ false: '#CED4DA', true: '#007AFF' }}
              thumbColor="#FFFFFF"
            />
          </View>

          {showNetWorth ? (
            <>
              <Text style={styles.fieldLabel}>Net Worth Period</Text>
              <View style={styles.chipsWrap}>
                {PERIOD_OPTIONS.map((opt) => {
                  const active = nwPreset === opt.preset;
                  return (
                    <Pressable
                      key={`nw-${opt.preset}`}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setNwPreset(opt.preset)}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {nwPreset === 'custom' ? (
                <View style={styles.customRow}>
                  <Text style={styles.customLabel}>Days (1–365)</Text>
                  <TextInput
                    style={styles.customInput}
                    value={nwCustomDays}
                    onChangeText={(t) => setNwCustomDays(t.replace(/[^0-9]/g, ''))}
                    keyboardType="number-pad"
                    maxLength={3}
                    placeholder="30"
                    placeholderTextColor="#ADB5BD"
                  />
                </View>
              ) : null}
            </>
          ) : null}
        </View>

        {/* Expense Pie Chart Widget */}
        <View style={styles.sectionCard}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleInfo}>
              <Text style={styles.sectionTitle}>Expense Pie Chart</Text>
              <Text style={styles.sectionSub}>Category breakdown donut for selected period</Text>
            </View>
            <Switch
              value={showPie}
              onValueChange={setShowPie}
              trackColor={{ false: '#CED4DA', true: '#007AFF' }}
              thumbColor="#FFFFFF"
            />
          </View>

          {showPie ? (
            <>
              <Text style={styles.fieldLabel}>Pie Chart Period</Text>
              <View style={styles.chipsWrap}>
                {PERIOD_OPTIONS.map((opt) => {
                  const active = piePreset === opt.preset;
                  return (
                    <Pressable
                      key={`pie-${opt.preset}`}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setPiePreset(opt.preset)}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {piePreset === 'custom' ? (
                <View style={styles.customRow}>
                  <Text style={styles.customLabel}>Days (1–365)</Text>
                  <TextInput
                    style={styles.customInput}
                    value={pieCustomDays}
                    onChangeText={(t) => setPieCustomDays(t.replace(/[^0-9]/g, ''))}
                    keyboardType="number-pad"
                    maxLength={3}
                    placeholder="30"
                    placeholderTextColor="#ADB5BD"
                  />
                </View>
              ) : null}
            </>
          ) : null}
        </View>

        {/* Spending Trend Widget */}
        <View style={styles.sectionCard}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleInfo}>
              <Text style={styles.sectionTitle}>Spending Trend</Text>
              <Text style={styles.sectionSub}>
                Compares spending by category against the immediately preceding period
              </Text>
            </View>
            <Switch
              value={showTrend}
              onValueChange={setShowTrend}
              trackColor={{ false: '#CED4DA', true: '#007AFF' }}
              thumbColor="#FFFFFF"
            />
          </View>

          {showTrend ? (
            <>
              <Text style={styles.fieldLabel}>Trend Comparison Period</Text>
              <View style={styles.chipsWrap}>
                {PERIOD_OPTIONS.map((opt) => {
                  const active = trendPreset === opt.preset;
                  return (
                    <Pressable
                      key={`trend-${opt.preset}`}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setTrendPreset(opt.preset)}>
                      <Text style={[styles.chipText, active && styles.chipTextActive]}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {trendPreset === 'custom' ? (
                <View style={styles.customRow}>
                  <Text style={styles.customLabel}>Days per period (1–365)</Text>
                  <TextInput
                    style={styles.customInput}
                    value={trendCustomDays}
                    onChangeText={(t) => setTrendCustomDays(t.replace(/[^0-9]/g, ''))}
                    keyboardType="number-pad"
                    maxLength={3}
                    placeholder="30"
                    placeholderTextColor="#ADB5BD"
                  />
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      </MagneticModalScrollView>

      <Pressable style={styles.applyBtn} onPress={handleApply}>
        <Text style={styles.applyBtnText}>Save Widget Settings</Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#212529',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#495057',
  },
  scrollBody: {
    gap: 12,
    paddingBottom: 12,
  },
  sectionCard: {
    backgroundColor: '#F8F9FA',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toggleInfo: {
    flex: 1,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  sectionSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
    lineHeight: 16,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
    marginTop: 12,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  chipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  chipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  customLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  customInput: {
    minWidth: 72,
    textAlign: 'right',
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
    paddingVertical: 4,
  },
  applyBtn: {
    marginTop: 8,
    backgroundColor: '#007AFF',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
