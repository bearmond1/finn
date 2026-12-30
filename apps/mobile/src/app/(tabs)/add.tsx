import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { AccountFormModal } from '@/components/accounts/account-form-modal';
import { AmountPillsRow } from '@/components/add/amount-pills-row';
import { LiveTimestampBadge } from '@/components/add/live-timestamp-badge';
import { PayeePillsRow } from '@/components/add/payee-pills-row';
import { SwipeAmountCard } from '@/components/add/swipe-amount-card';
import { CategoryTreeModal } from '@/components/category-tree-modal';
import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { FieldEditModal } from '@/components/transaction-edit-modals';
import { TypeSwitcher } from '@/components/ui/type-switcher';
import { Alert } from 'react-native';
import { MIN_LOCATION_GUESS_MATCHES } from '@/db/predictions-math';
import { useAddTransactionDraft } from '@/hooks/use-add-transaction-draft';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { formatExchangeRate } from '@/services/fx-math';
import {
  getLocationSnapshot,
  NEARBY_RADIUS_METERS,
  refreshLocationAndGuess,
  useLocationSnapshot,
} from '@/services/location';
import {
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
} from '@/utils/datetime';
import { formatMoney } from '@/utils/format';
import { triggerThresholdHaptic } from '@/utils/haptics';

const SWIPE_SAVE_THRESHOLD = -80;

export default function AddTransactionScreen() {
  const params = useLocalSearchParams<{ accountId?: string }>();
  const amountInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [treeModalVisible, setTreeModalVisible] = useState(false);
  const [dateTimeModalVisible, setDateTimeModalVisible] = useState(false);
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [createAccountVisible, setCreateAccountVisible] = useState(false);
  const [fxEditMode, setFxEditMode] = useState<'rate' | 'converted' | null>(null);
  const [payeeFocused, setPayeeFocused] = useState(false);
  const [swipeX] = useState(() => new Animated.Value(0));
  const [swipeReady, setSwipeReady] = useState(false);
  const swipeReadyRef = useRef(false);

  const focusAmountInput = useCallback(() => {
    amountInputRef.current?.focus();
  }, []);

  const navigateHomeAfterSave = useCallback(() => {
    router.replace('/(tabs)');
  }, []);

  const draft = useAddTransactionDraft(
    params.accountId ? String(params.accountId) : undefined,
    loc,
    focusAmountInput,
    navigateHomeAfterSave
  );

  const hasValidAmountRef = useRef(false);
  const handleSaveRef = useRef(draft.handleSave);

  useEffect(() => {
    hasValidAmountRef.current = draft.parsedAmount !== null;
    handleSaveRef.current = draft.handleSave;
  }, [draft.parsedAmount, draft.handleSave]);

  const [panResponder] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        hasValidAmountRef.current &&
        gs.dx < -18 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderMove: (_evt, gs) => {
        if (gs.dx < 0) {
          const clamped = Math.max(gs.dx, -140);
          swipeX.setValue(clamped);
          const ready = clamped <= SWIPE_SAVE_THRESHOLD;
          if (ready !== swipeReadyRef.current) {
            swipeReadyRef.current = ready;
            setSwipeReady(ready);
            if (ready) {
              triggerThresholdHaptic();
            }
          }
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const shouldSave =
          hasValidAmountRef.current &&
          (gs.dx <= SWIPE_SAVE_THRESHOLD || (gs.vx <= -0.55 && gs.dx <= -45));

        Animated.spring(swipeX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
        swipeReadyRef.current = false;
        setSwipeReady(false);

        if (shouldSave) {
          handleSaveRef.current();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(swipeX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
        swipeReadyRef.current = false;
        setSwipeReady(false);
      },
    })
  );

  useFocusEffect(
    useCallback(() => {
      draft.syncScreenDataOnFocus();

      const snap = getLocationSnapshot();
      if (!snap.updatedAt || Date.now() - snap.updatedAt > 30_000) {
        refreshLocationAndGuess();
      }

      let focusTimeout: ReturnType<typeof setTimeout> | null = null;
      const rafId = requestAnimationFrame(() => {
        focusTimeout = setTimeout(() => {
          amountInputRef.current?.focus();
        }, 120);
      });

      return () => {
        cancelAnimationFrame(rafId);
        if (focusTimeout) clearTimeout(focusTimeout);
      };
    }, [draft.syncScreenDataOnFocus])
  );

  const hasActiveLocationMatch =
    draft.locationGuessOn &&
    Boolean(loc.guess) &&
    (loc.guess?.matchCount ?? 0) >= MIN_LOCATION_GUESS_MATCHES;

  const locationLabel = useMemo(() => {
    if (loc.latitude !== null && loc.longitude !== null) {
      const place =
        loc.locationName || `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
      if (hasActiveLocationMatch && loc.guess) {
        return `📍 ${place} • ${loc.guess.matchCount} nearby (≤${NEARBY_RADIUS_METERS}m) • Map ›`;
      }
      return `📍 ${place} • Open 3 km Map ›`;
    }
    if (loc.loading) return '📍 Acquiring GPS location...';
    if (loc.permissionStatus === 'denied') return '📍 Location denied (tap to open Map / retry)';
    return '📍 Open 3 km Spending Map ›';
  }, [hasActiveLocationMatch, loc]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}
        {...panResponder.panHandlers}>
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          <View style={styles.topBar}>
            <Text style={styles.screenTitle}>Add Transaction</Text>
            <View style={styles.topBarRight}>
              <Pressable
                style={styles.recurringShortcutBtn}
                onPress={() =>
                  router.push({
                    pathname: '/recurring',
                    params: {
                      prefillType: draft.type,
                      prefillAmount: draft.parsedAmount ? String(draft.parsedAmount) : '',
                      prefillAccountId: draft.selectedAccount?.id || '',
                      prefillToAccountId: draft.toAccount?.id || '',
                      prefillCategoryId: draft.selectedCategory?.id || '',
                      prefillPayee: draft.payee.trim(),
                      prefillNote: draft.note.trim(),
                    },
                  })
                }>
                <Text style={styles.recurringShortcutText}>↻ Recurring</Text>
              </Pressable>

              <LiveTimestampBadge
                customDateTime={draft.customDateTime}
                onPress={() => setDateTimeModalVisible(true)}
              />
            </View>
          </View>

          <View style={styles.locationRow}>
            <Pressable
              style={[
                styles.locationPill,
                hasActiveLocationMatch && styles.locationPillMatched,
              ]}
              onPress={() => router.push('/map')}>
              <Text
                style={[
                  styles.locationPillText,
                  hasActiveLocationMatch && styles.locationPillTextMatched,
                ]}
                numberOfLines={1}>
                {locationLabel}
              </Text>
            </Pressable>
            <Pressable
              hitSlop={8}
              style={styles.gpsRefreshBtn}
              onPress={() => {
                refreshLocationAndGuess();
              }}
              accessibilityRole="button"
              accessibilityLabel="Refresh GPS">
              <Text style={styles.gpsRefreshText}>↻</Text>
            </Pressable>
          </View>

          <TypeSwitcher value={draft.type} onChange={draft.handleTypeChange} />

          <SwipeAmountCard
            currencyLabel={draft.selectedAccount ? draft.effectiveCurrency : '$'}
            onPressCurrency={
              draft.type === 'transfer' || !draft.selectedAccount
                ? undefined
                : () => setCurrencyModalVisible(true)
            }
            isForeignCurrency={draft.isForeignCurrency}
            convertedPreviewLabel={
              draft.isForeignCurrency && draft.selectedAccount && draft.convertedAmount !== null
                ? `≈ ${draft.selectedAccount.currency} ${formatMoney(draft.convertedAmount)}`
                : null
            }
            ratePreviewLabel={
              draft.isForeignCurrency && draft.selectedAccount
                ? `1 ${draft.effectiveCurrency} = ${formatExchangeRate(draft.exchangeRate)} ${draft.selectedAccount.currency}`
                : null
            }
            onPressEditConverted={
              draft.isForeignCurrency && draft.convertedAmount !== null
                ? () => setFxEditMode('converted')
                : undefined
            }
            onPressEditRate={
              draft.isForeignCurrency ? () => setFxEditMode('rate') : undefined
            }
            amountStr={draft.amountStr}
            onChangeAmount={draft.setAmountStr}
            hasValidAmount={draft.parsedAmount !== null}
            swipeX={swipeX}
            swipeReady={swipeReady}
            amountInputRef={amountInputRef}
          />

          <AmountPillsRow
            pills={draft.amountPills}
            currency={draft.selectedAccount?.currency || ''}
            activeAmount={draft.parsedAmount}
            onPick={draft.handlePickAmountPill}
          />

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              {draft.type === 'transfer' ? 'From Account' : 'Account'}
            </Text>
            {draft.accounts.length === 0 ? (
              <Pressable
                style={styles.createFirstAccBtn}
                onPress={() => setCreateAccountVisible(true)}>
                <Text style={styles.createFirstAccIcon}>🏦</Text>
                <View style={styles.createFirstAccBody}>
                  <Text style={styles.createFirstAccTitle}>+ Create First Account</Text>
                  <Text style={styles.createFirstAccSub}>
                    Add a checking, card, or cash account to record transactions
                  </Text>
                </View>
              </Pressable>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipRow}>
                {draft.accounts.map((acc) => (
                  <TouchableOpacity
                    key={acc.id}
                    style={[styles.chip, draft.selectedAccount?.id === acc.id && styles.chipActive]}
                    onPress={() => draft.handleSelectAccount(acc)}>
                    <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                    <Text
                      style={[
                        styles.chipText,
                        draft.selectedAccount?.id === acc.id && styles.chipTextActive,
                      ]}>
                      {acc.name} ({acc.currency})
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>

          {draft.type === 'transfer' ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>To Account (Same Currency)</Text>
              {draft.transferTargets.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.chipRow}>
                  {draft.transferTargets.map((acc) => (
                    <TouchableOpacity
                      key={acc.id}
                      style={[styles.chip, draft.toAccount?.id === acc.id && styles.chipActive]}
                      onPress={() => draft.setToAccount(acc)}>
                      <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                      <Text
                        style={[
                          styles.chipText,
                          draft.toAccount?.id === acc.id && styles.chipTextActive,
                        ]}>
                        {acc.name} ({acc.currency})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : (
                <Text style={styles.hintText}>
                  Create another {draft.selectedAccount?.currency || ''} account to transfer funds.
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>
                  {draft.type === 'income' ? 'Income Categories' : 'Top Categories'}
                </Text>
                {draft.guessHint ? (
                  <Text style={styles.guessBadge} numberOfLines={1}>
                    {draft.guessHint}
                  </Text>
                ) : (
                  <Pressable onPress={() => router.push('/(tabs)/categories')}>
                    <Text style={styles.customizeLink}>Customize</Text>
                  </Pressable>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipRow}>
                {draft.quickCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[
                      styles.chip,
                      draft.selectedCategory?.id === cat.id && styles.chipActive,
                    ]}
                    onPress={() => draft.handleManualPickCategory(cat)}>
                    <Text style={styles.chipIcon}>{cat.icon || '📦'}</Text>
                    <Text
                      style={[
                        styles.chipText,
                        draft.selectedCategory?.id === cat.id && styles.chipTextActive,
                      ]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Pressable style={styles.treePickerBtn} onPress={() => setTreeModalVisible(true)}>
                <View style={styles.treePickerLeft}>
                  <Text style={styles.treePickerTitle}>
                    Choose from {draft.type === 'income' ? 'income' : 'category'} tree
                  </Text>
                  <Text style={styles.treePickerPath} numberOfLines={1}>
                    {draft.selectedCategory?.icon || '📦'} {draft.selectedCategoryPath}
                  </Text>
                </View>
                <Text style={styles.treePickerArrow}>▾</Text>
              </Pressable>
            </View>
          )}

          {draft.type !== 'transfer' ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Payee / Merchant</Text>
              <TextInput
                style={styles.textInput}
                placeholder={
                  draft.type === 'income'
                    ? 'e.g. Employer, Client, Dividend'
                    : 'e.g. Starbucks, Uber, Apple'
                }
                placeholderTextColor="#ADB5BD"
                value={draft.payee}
                onChangeText={draft.setPayee}
                onFocus={() => setPayeeFocused(true)}
                onBlur={() => setPayeeFocused(false)}
              />
              {payeeFocused || draft.payee.trim().length > 0 ? (
                <PayeePillsRow
                  suggestions={draft.payeeSuggestions}
                  onPick={draft.handlePickPayeeSuggestion}
                />
              ) : null}
            </View>
          ) : null}

          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Note</Text>
            <TextInput
              style={[styles.textInput, styles.noteInput]}
              placeholder="Optional notes or tags..."
              placeholderTextColor="#ADB5BD"
              value={draft.note}
              onChangeText={draft.setNote}
              multiline
            />
          </View>

          <Pressable style={styles.saveBtn} onPress={draft.handleSave}>
            <Text style={styles.saveBtnText}>Save {draft.type.toUpperCase()}</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeModalVisible}
        categories={draft.categories}
        type={draft.type}
        selectedCategoryId={draft.selectedCategory?.id}
        onSelect={draft.handleManualPickCategory}
        onClose={() => setTreeModalVisible(false)}
        onManage={() => router.push('/(tabs)/categories')}
      />

      <DateTimePickerModal
        visible={dateTimeModalVisible}
        date={draft.customDateTime?.date ?? getCurrentDateString()}
        time={draft.customDateTime?.time ?? getCurrentTimeString()}
        timezone={draft.customDateTime?.timezone ?? getSystemTimezoneString()}
        title="Transaction Date & Time"
        showResetToNow={Boolean(draft.customDateTime)}
        onConfirm={(val) => draft.setCustomDateTime(val)}
        onResetToNow={() => draft.setCustomDateTime(null)}
        onClose={() => setDateTimeModalVisible(false)}
      />

      <CurrencyPickerModal
        visible={currencyModalVisible}
        selectedCurrency={draft.effectiveCurrency}
        existingCurrencies={draft.accounts.map((a) => a.currency)}
        isoCountryCode={loc.isoCountryCode}
        title="Transaction Currency"
        onSelect={draft.handleSelectCurrency}
        onClose={() => setCurrencyModalVisible(false)}
      />

      <AccountFormModal
        visible={createAccountVisible}
        existingCurrencies={draft.accounts.map((a) => a.currency)}
        isoCountryCode={loc.isoCountryCode}
        onSaved={draft.syncScreenDataOnFocus}
        onClose={() => setCreateAccountVisible(false)}
      />

      <FieldEditModal
        visible={fxEditMode !== null}
        title={
          fxEditMode === 'converted'
            ? `Converted Amount (${draft.selectedAccount?.currency || ''})`
            : `Conversion Rate (1 ${draft.effectiveCurrency} → ${draft.selectedAccount?.currency || ''})`
        }
        initialValue={
          fxEditMode === 'converted'
            ? draft.convertedAmount !== null
              ? String(draft.convertedAmount)
              : ''
            : formatExchangeRate(draft.exchangeRate)
        }
        prefix={
          fxEditMode === 'converted'
            ? draft.selectedAccount?.currency || ''
            : `1 ${draft.effectiveCurrency} =`
        }
        keyboardType="decimal-pad"
        placeholder={fxEditMode === 'converted' ? '0.00' : 'e.g. 2.72'}
        onSave={(raw) => {
          const parsed = parseFloat(raw.replace(',', '.'));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            Alert.alert('Invalid Value', 'Enter a positive numeric value.');
            return;
          }
          if (fxEditMode === 'converted') {
            draft.handleOverrideConvertedAmount(parsed);
          } else {
            draft.handleOverrideExchangeRate(parsed);
          }
          setFxEditMode(null);
        }}
        onClose={() => setFxEditMode(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  screenTitle: {
    fontSize: 21,
    fontWeight: '700',
    color: '#212529',
  },
  recurringShortcutBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  recurringShortcutText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  locationPill: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E9ECEF',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  locationPillMatched: {
    backgroundColor: '#E8F5E9',
    borderColor: '#A5D6A7',
  },
  locationPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  locationPillTextMatched: {
    color: '#2E7D32',
  },
  gpsRefreshBtn: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  createFirstAccBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  createFirstAccIcon: {
    fontSize: 22,
  },
  createFirstAccBody: {
    flex: 1,
  },
  createFirstAccTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#007AFF',
  },
  createFirstAccSub: {
    fontSize: 12,
    color: '#495057',
    marginTop: 2,
  },
  gpsRefreshText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#007AFF',
  },
  section: {
    marginBottom: 16,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  guessBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2E7D32',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    maxWidth: '62%',
  },
  customizeLink: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  chipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  chipIcon: {
    fontSize: 15,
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
  hintText: {
    fontSize: 13,
    color: '#868E96',
    fontStyle: 'italic',
  },
  treePickerBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  treePickerLeft: {
    flex: 1,
    marginRight: 8,
  },
  treePickerTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#868E96',
    textTransform: 'uppercase',
  },
  treePickerPath: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
    marginTop: 2,
  },
  treePickerArrow: {
    fontSize: 16,
    color: '#6C757D',
  },
  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#212529',
  },
  noteInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  saveBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 4,
    shadowColor: '#007AFF',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
