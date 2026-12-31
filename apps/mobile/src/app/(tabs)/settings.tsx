import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { CloudSyncCards } from '@/components/settings/cloud-sync-cards';
import { DataTransferCard } from '@/components/settings/data-transfer-card';
import { CURRENCY_BY_CODE } from '@/constants/currencies';
import { Palette, Radii } from '@/constants/theme';
import {
  getBaseCurrency,
  getPersonalizedWeightsProfile,
  getPredictionCorrectionStats,
  getSavedBaseCurrency,
  isLocationGuessEnabled,
  listAccounts,
  resetPersonalizedWeights,
  setBaseCurrency,
  setLocationGuessEnabled,
  type PersonalizedWeightsProfile,
  type PredictionCorrectionStats,
} from '@/db/repo';
import type { SyncMeta } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { getCachedOrFallbackRates, getExchangeRates } from '@/services/exchange-rates';
import { recomputeLocationGuess, useLocationSnapshot } from '@/services/location';
import {
  checkBackgroundLocationPermission,
  isAndroidSmsSupported,
  requestBackgroundLocationPermission,
} from '@/services/sms-sync';
import { getSyncMeta } from '@/services/sync';
import { showToast } from '@/utils/toast';

export default function SettingsScreen() {
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [meta, setMeta] = useState<SyncMeta | null>(null);
  const [serverUrl, setServerUrl] = useState('');

  const [baseCurrency, setBaseCurrencyState] = useState('USD');
  const [isCustomBase, setIsCustomBase] = useState(false);
  const [locationGuessOn, setLocationGuessOn] = useState(true);
  const [bgLocationGranted, setBgLocationGranted] = useState(false);
  const [existingCurrencies, setExistingCurrencies] = useState<string[]>([]);
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [fxUpdatedAt, setFxUpdatedAt] = useState<number | null>(null);
  const [fxRefreshing, setFxRefreshing] = useState(false);
  const [correctionStats, setCorrectionStats] = useState<PredictionCorrectionStats | null>(null);
  const [weightsProfile, setWeightsProfile] = useState<PersonalizedWeightsProfile | null>(null);
  const [transferRefreshKey, setTransferRefreshKey] = useState(0);

  const loadAll = useCallback(() => {
    const m = getSyncMeta();
    setMeta(m);
    setServerUrl(m.server_url);

    const accs = listAccounts(true);
    setExistingCurrencies(accs.map((a) => a.currency));

    const currentBase = getBaseCurrency();
    setBaseCurrencyState(currentBase);
    setIsCustomBase(Boolean(getSavedBaseCurrency()));
    setLocationGuessOn(isLocationGuessEnabled());

    const cached = getCachedOrFallbackRates(currentBase);
    setFxUpdatedAt(cached.updatedAt);
    setCorrectionStats(getPredictionCorrectionStats());
    setWeightsProfile(getPersonalizedWeightsProfile());
    setTransferRefreshKey((k) => k + 1);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadAll();
      if (isAndroidSmsSupported()) {
        checkBackgroundLocationPermission()
          .then((granted) => {
            if (active) setBgLocationGranted(granted);
          })
          .catch(() => {});
      }
      return () => {
        active = false;
      };
    }, [loadAll])
  );

  const handleSelectBaseCurrency = async (code: string) => {
    const saved = setBaseCurrency(code);
    setBaseCurrencyState(saved);
    setIsCustomBase(true);
    setFxRefreshing(true);
    try {
      const res = await getExchangeRates(saved, true);
      setFxUpdatedAt(res.updatedAt);
    } finally {
      setFxRefreshing(false);
    }
  };

  const handleToggleLocationGuess = (nextVal: boolean) => {
    setLocationGuessEnabled(nextVal);
    setLocationGuessOn(nextVal);
    recomputeLocationGuess();
  };

  const handleEnableBgLocation = async () => {
    const granted = await requestBackgroundLocationPermission();
    setBgLocationGranted(granted);
    if (!granted) {
      Alert.alert(
        'Background Location Needed',
        'To lock GPS coordinates at the moment a bank SMS arrives while Finn is closed, set Location permission to "Allow all the time" in Android Settings.'
      );
    }
  };

  const handleRefreshFx = async () => {
    setFxRefreshing(true);
    try {
      const res = await getExchangeRates(baseCurrency, true);
      setFxUpdatedAt(res.updatedAt);
      if (res.source === 'live') {
        showToast({
          message: `Exchange rates updated (${baseCurrency})`,
          tone: 'success',
        });
      } else {
        Alert.alert('Offline', 'Could not reach rate server; using cached/fallback rates.');
      }
    } finally {
      setFxRefreshing(false);
    }
  };

  const handleResetWeights = () => {
    Alert.alert(
      'Reset Personalized Weights?',
      'Clear logged prediction corrections and reset learned signal multipliers back to baseline? Transaction and SMS history will remain untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          onPress: () => {
            const fresh = resetPersonalizedWeights();
            setWeightsProfile(fresh);
            setCorrectionStats(getPredictionCorrectionStats());
            showToast({
              message: 'Prediction weights reset to baseline',
              tone: 'success',
            });
          },
        },
      ]
    );
  };

  const baseInfo = CURRENCY_BY_CODE[baseCurrency];
  const smsSignalsCount =
    (weightsProfile?.sampleCounts.smsConfirmations || 0) +
    (weightsProfile?.sampleCounts.smsMatched || 0);
  const hasLearnedOverrides =
    Boolean(correctionStats && correctionStats.total > 0) ||
    Boolean(weightsProfile && weightsProfile.sampleCounts.manualConfirmations > 0);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          <Text style={styles.screenTitle}>Settings</Text>

          <View style={styles.card}>
            <Text style={styles.cardHeader}>Automation</Text>
            <Pressable style={styles.rowBtn} onPress={() => router.push('/recurring')}>
              <View style={styles.rowLeft}>
                <View style={styles.symbolBadge}>
                  <Text style={styles.symbolBadgeText}>↻</Text>
                </View>
                <View style={styles.rowInfo}>
                  <Text style={styles.rowTitle}>Recurring Transactions</Text>
                  <Text style={styles.rowSub}>
                    Manage auto-submitted & approval-required schedules
                  </Text>
                </View>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardHeader}>Base Currency</Text>
            <Pressable style={styles.rowBtn} onPress={() => setCurrencyModalVisible(true)}>
              <View style={styles.rowLeft}>
                <View style={styles.symbolBadge}>
                  <Text style={styles.symbolBadgeText}>{baseInfo?.symbol || baseCurrency}</Text>
                </View>
                <View style={styles.rowInfo}>
                  <Text style={styles.rowTitle}>
                    {baseCurrency} — {baseInfo?.name || baseCurrency}
                  </Text>
                  <Text style={styles.rowSub}>
                    {isCustomBase
                      ? 'Custom base currency for Net Worth'
                      : 'Default (currency of first account)'}
                  </Text>
                </View>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <View style={styles.fxRow}>
              <Text style={styles.fxStatusText}>
                FX Rates: {fxUpdatedAt ? new Date(fxUpdatedAt).toLocaleString() : 'Offline fallback'}
              </Text>
              <Pressable
                style={styles.fxRefreshBtn}
                disabled={fxRefreshing}
                onPress={handleRefreshFx}>
                {fxRefreshing ? (
                  <ActivityIndicator size="small" color="#007AFF" />
                ) : (
                  <Text style={styles.fxRefreshText}>Refresh</Text>
                )}
              </Pressable>
            </View>
          </View>

          <View style={styles.card}>
            <View style={styles.toggleRow}>
              <View style={styles.toggleTextCol}>
                <Text style={styles.cardHeaderInline}>Location-Based Guessing</Text>
                <Text style={styles.toggleSubtitle}>
                  Preset account, type, and category when at least 3 past transactions exist within
                  20 m.
                </Text>
              </View>
              <Switch
                value={locationGuessOn}
                onValueChange={handleToggleLocationGuess}
                trackColor={{ false: '#CED4DA', true: '#007AFF' }}
                thumbColor="#FFFFFF"
              />
            </View>

            {isAndroidSmsSupported() ? (
              <View style={styles.bgLocRow}>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.bgLocTitle}>SMS Arrival Location (Background)</Text>
                  <Text style={styles.toggleSubtitle}>
                    {bgLocationGranted
                      ? 'Active — locks GPS location when a bound bank SMS arrives, even when Finn is closed.'
                      : 'Allow background location to lock GPS at the exact time a bank SMS arrives.'}
                  </Text>
                </View>
                {bgLocationGranted ? (
                  <View style={styles.bgLocBadge}>
                    <Text style={styles.bgLocBadgeText}>✓ Always</Text>
                  </View>
                ) : (
                  <Pressable style={styles.bgLocBtn} onPress={handleEnableBgLocation}>
                    <Text style={styles.bgLocBtnText}>Enable</Text>
                  </Pressable>
                )}
              </View>
            ) : null}

            <View style={styles.bgLocRow}>
              <View style={styles.toggleTextCol}>
                <Text style={styles.bgLocTitle}>Personalized Prediction Weights</Text>
                <Text style={styles.toggleSubtitle}>
                  {correctionStats && (correctionStats.total > 0 || smsSignalsCount > 0)
                    ? `${correctionStats.total} edits (Manual: ${correctionStats.bySource.manual_add} • SMS: ${correctionStats.bySource.sms_suggestion}) • ${smsSignalsCount} SMS ground-truth signals`
                    : 'Adapts model weights automatically from your manual/SMS edits and bound SMS history.'}
                </Text>
                {weightsProfile && weightsProfile.summaryBadges.length > 0 ? (
                  <View style={styles.weightBadgesRow}>
                    {weightsProfile.summaryBadges.map((badge) => (
                      <View key={badge} style={styles.weightBadge}>
                        <Text style={styles.weightBadgeText}>{badge}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
              {hasLearnedOverrides ? (
                <Pressable
                  style={styles.resetWeightsBtn}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Reset personalized prediction weights"
                  onPress={handleResetWeights}>
                  <Text style={styles.resetWeightsText}>Reset</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <DataTransferCard refreshKey={transferRefreshKey} onDataChanged={loadAll} />

          <CloudSyncCards
            meta={meta}
            serverUrl={serverUrl}
            onChangeServerUrl={setServerUrl}
            onMetaChanged={loadAll}
          />
        </ScrollView>
      </KeyboardAvoidingView>

      <CurrencyPickerModal
        visible={currencyModalVisible}
        selectedCurrency={baseCurrency}
        existingCurrencies={existingCurrencies}
        isoCountryCode={loc.isoCountryCode}
        title="Base Currency"
        onSelect={handleSelectBaseCurrency}
        onClose={() => setCurrencyModalVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  flex: {
    flex: 1,
  },
  container: {
    padding: 20,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 16,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  cardHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 12,
  },
  cardHeaderInline: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  rowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  symbolBadge: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  symbolBadgeText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  rowInfo: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  rowSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  chevron: {
    fontSize: 22,
    color: '#ADB5BD',
  },
  fxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
  },
  fxStatusText: {
    fontSize: 12,
    color: '#6C757D',
    flex: 1,
  },
  fxRefreshBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  fxRefreshText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toggleTextCol: {
    flex: 1,
  },
  toggleSubtitle: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 3,
    lineHeight: 17,
  },
  bgLocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
  },
  bgLocTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  bgLocBadge: {
    backgroundColor: '#E8F5E9',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  bgLocBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2E7D32',
  },
  bgLocBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  bgLocBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  weightBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  weightBadge: {
    backgroundColor: Palette.primarySoft,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: Radii.sm,
  },
  weightBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Palette.primary,
  },
  resetWeightsBtn: {
    backgroundColor: Palette.surfaceSubtle,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
  },
  resetWeightsText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.textSecondary,
  },
});
