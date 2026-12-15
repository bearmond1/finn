import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { CURRENCY_BY_CODE } from '@/constants/currencies';
import {
  getBaseCurrency,
  getSavedBaseCurrency,
  isLocationGuessEnabled,
  listAccounts,
  setBaseCurrency,
  setLocationGuessEnabled,
} from '@/db/repo';
import { SyncMeta } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import {
  getCachedOrFallbackRates,
  getExchangeRates,
} from '@/services/exchange-rates';
import { recomputeLocationGuess, useLocationSnapshot } from '@/services/location';
import {
  checkBackgroundLocationPermission,
  isAndroidSmsSupported,
  requestBackgroundLocationPermission,
} from '@/services/sms-sync';
import {
  getSyncMeta,
  loginUser,
  logoutUser,
  registerUser,
  runSync,
  saveSyncMeta,
  SyncResult,
} from '@/services/sync';

export default function SettingsScreen() {
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [meta, setMeta] = useState<SyncMeta | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [baseCurrency, setBaseCurrencyState] = useState('USD');
  const [isCustomBase, setIsCustomBase] = useState(false);
  const [locationGuessOn, setLocationGuessOn] = useState(true);
  const [bgLocationGranted, setBgLocationGranted] = useState(false);
  const [existingCurrencies, setExistingCurrencies] = useState<string[]>([]);
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [fxUpdatedAt, setFxUpdatedAt] = useState<number | null>(null);
  const [fxRefreshing, setFxRefreshing] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);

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
    if (isAndroidSmsSupported()) {
      checkBackgroundLocationPermission().then(setBgLocationGranted);
    }

    const cached = getCachedOrFallbackRates(currentBase);
    setFxUpdatedAt(cached.updatedAt);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  const handleSelectBaseCurrency = async (code: string) => {
    const saved = setBaseCurrency(code);
    setBaseCurrencyState(saved);
    setIsCustomBase(true);
    setFxRefreshing(true);
    const res = await getExchangeRates(saved, true);
    setFxUpdatedAt(res.updatedAt);
    setFxRefreshing(false);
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
    const res = await getExchangeRates(baseCurrency, true);
    setFxUpdatedAt(res.updatedAt);
    setFxRefreshing(false);
    if (res.source === 'live') {
      Alert.alert('Rates Updated', `Exchange rates refreshed for ${baseCurrency}.`);
    } else {
      Alert.alert('Offline', 'Could not reach rate server; using cached/fallback rates.');
    }
  };

  const handleSaveServerUrl = () => {
    saveSyncMeta({ server_url: serverUrl.trim() });
    loadAll();
    Alert.alert('Saved', 'Server URL updated.');
  };

  const handleAuth = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert('Validation Error', 'Email and password required.');
      return;
    }

    setSyncing(true);
    setSyncError(null);

    try {
      if (authMode === 'login') {
        await loginUser(email.trim(), password.trim());
        Alert.alert('Success', 'Logged in successfully.');
      } else {
        await registerUser(email.trim(), password.trim());
        Alert.alert('Success', 'Account created and logged in.');
      }
      setEmail('');
      setPassword('');
      loadAll();
    } catch (e: any) {
      Alert.alert('Auth Failed', e.message || 'Authentication error');
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = () => {
    logoutUser();
    loadAll();
    setSyncResult(null);
    setSyncError(null);
  };

  const handleSync = async (force = false) => {
    setSyncing(true);
    setSyncError(null);
    setHasConflict(false);

    try {
      const res = await runSync(force);
      setSyncResult(res);
      loadAll();
      Alert.alert(
        'Sync Complete',
        `Pushed: ${res.pushed.transactions} txns, Pulled: ${res.pulled.transactions} txns`
      );
    } catch (e: any) {
      const msg = e.message || 'Sync error';
      setSyncError(msg);
      if (msg.includes('conflict') || msg.includes('Conflict')) {
        setHasConflict(true);
      }
    } finally {
      setSyncing(false);
    }
  };

  const baseInfo = CURRENCY_BY_CODE[baseCurrency];

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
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

          {/* Recurring Transactions Shortcut Card */}
          <View style={styles.card}>
            <Text style={styles.cardHeader}>Automation</Text>
            <TouchableOpacity
              style={styles.baseCurrencyBtn}
              onPress={() => router.push('/recurring' as any)}>
              <View style={styles.baseCurrencyLeft}>
                <View style={styles.symbolBadge}>
                  <Text style={styles.symbolBadgeText}>↻</Text>
                </View>
                <View style={styles.baseCurrencyInfo}>
                  <Text style={styles.baseCurrencyCode}>Recurring Transactions</Text>
                  <Text style={styles.baseCurrencySub}>
                    Manage auto-submitted & approval-required schedules
                  </Text>
                </View>
              </View>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>
          </View>

          {/* Base Currency Card */}
          <View style={styles.card}>
            <Text style={styles.cardHeader}>Base Currency</Text>
            <TouchableOpacity
              style={styles.baseCurrencyBtn}
              onPress={() => setCurrencyModalVisible(true)}>
              <View style={styles.baseCurrencyLeft}>
                <View style={styles.symbolBadge}>
                  <Text style={styles.symbolBadgeText}>{baseInfo?.symbol || baseCurrency}</Text>
                </View>
                <View style={styles.baseCurrencyInfo}>
                  <Text style={styles.baseCurrencyCode}>
                    {baseCurrency} — {baseInfo?.name || baseCurrency}
                  </Text>
                  <Text style={styles.baseCurrencySub}>
                    {isCustomBase
                      ? 'Custom base currency for Net Worth'
                      : 'Default (currency of first account)'}
                  </Text>
                </View>
              </View>
              <Text style={styles.chevron}>›</Text>
            </TouchableOpacity>

            <View style={styles.fxRow}>
              <Text style={styles.fxStatusText}>
                FX Rates: {fxUpdatedAt ? new Date(fxUpdatedAt).toLocaleString() : 'Offline fallback'}
              </Text>
              <TouchableOpacity
                style={styles.fxRefreshBtn}
                disabled={fxRefreshing}
                onPress={handleRefreshFx}>
                {fxRefreshing ? (
                  <ActivityIndicator size="small" color="#007AFF" />
                ) : (
                  <Text style={styles.fxRefreshText}>Refresh</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>

          {/* Location Guessing Toggle */}
          <View style={styles.card}>
            <View style={styles.toggleRow}>
              <View style={styles.toggleTextCol}>
                <Text style={styles.cardHeaderInline}>Location-Based Guessing</Text>
                <Text style={styles.toggleSubtitle}>
                  Preset account, type, and category when at least 3 past transactions exist within 20 m.
                </Text>
              </View>
              <Switch
                value={locationGuessOn}
                onValueChange={handleToggleLocationGuess}
                trackColor={{ false: '#CED4DA', true: '#007AFF' }}
                thumbColor="#FFFFFF"
              />
            </View>

            {isAndroidSmsSupported() && (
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
                  <TouchableOpacity style={styles.bgLocBtn} onPress={handleEnableBgLocation}>
                    <Text style={styles.bgLocBtnText}>Enable</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>

          {/* Sync Status Card */}
          <View style={styles.card}>
            <Text style={styles.cardHeader}>Cloud Sync</Text>
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>Device ID:</Text>
              <Text style={styles.statusValue} numberOfLines={1}>
                {meta?.device_id || 'Generating...'}
              </Text>
            </View>
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>Last Synced:</Text>
              <Text style={styles.statusValue}>
                {meta?.last_sync_at ? new Date(meta.last_sync_at).toLocaleString() : 'Never'}
              </Text>
            </View>

            {syncResult && (
              <View style={styles.resultBox}>
                <Text style={styles.resultTitle}>Last Sync Results:</Text>
                <Text style={styles.resultText}>
                  • Pushed: {syncResult.pushed.accounts} accounts, {syncResult.pushed.categories} cats, {syncResult.pushed.transactions} txns
                </Text>
                <Text style={styles.resultText}>
                  • Pulled: {syncResult.pulled.accounts} accounts, {syncResult.pulled.categories} cats, {syncResult.pulled.transactions} txns
                </Text>
              </View>
            )}

            {syncError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{syncError}</Text>
              </View>
            )}

            {meta?.auth_token ? (
              <View style={styles.syncBtnContainer}>
                <TouchableOpacity
                  style={[styles.syncBtn, syncing && styles.btnDisabled]}
                  disabled={syncing}
                  onPress={() => handleSync(false)}>
                  {syncing ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.syncBtnText}>🔄 Sync Now</Text>
                  )}
                </TouchableOpacity>

                {hasConflict && (
                  <TouchableOpacity
                    style={[styles.forceBtn, syncing && styles.btnDisabled]}
                    disabled={syncing}
                    onPress={() => handleSync(true)}>
                    <Text style={styles.forceBtnText}>⚠️ Force Push (Overwrite Server)</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <Text style={styles.notLoggedInNotice}>
                Sign in below to enable cloud sync.
              </Text>
            )}
          </View>

          {/* Authentication Card */}
          <View style={styles.card}>
            <Text style={styles.cardHeader}>Cloud Account</Text>
            {meta?.auth_token ? (
              <View>
                <View style={styles.statusRow}>
                  <Text style={styles.statusLabel}>Logged in as:</Text>
                  <Text style={styles.statusValue}>{meta.auth_email || 'Active User'}</Text>
                </View>
                <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
                  <Text style={styles.logoutBtnText}>Log Out</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View>
                <View style={styles.authModeSwitch}>
                  <TouchableOpacity
                    style={[styles.modeBtn, authMode === 'login' && styles.modeBtnActive]}
                    onPress={() => setAuthMode('login')}>
                    <Text
                      style={[
                        styles.modeBtnText,
                        authMode === 'login' && styles.modeBtnTextActive,
                      ]}>
                      Sign In
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modeBtn, authMode === 'register' && styles.modeBtnActive]}
                    onPress={() => setAuthMode('register')}>
                    <Text
                      style={[
                        styles.modeBtnText,
                        authMode === 'register' && styles.modeBtnTextActive,
                      ]}>
                      Create Account
                    </Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.fieldLabel}>Email</Text>
                <TextInput
                  style={styles.input}
                  placeholder="name@example.com"
                  placeholderTextColor="#ADB5BD"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />

                <Text style={styles.fieldLabel}>Password</Text>
                <TextInput
                  style={styles.input}
                  placeholder="••••••••"
                  placeholderTextColor="#ADB5BD"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                />

                <TouchableOpacity
                  style={[styles.authSubmitBtn, syncing && styles.btnDisabled]}
                  disabled={syncing}
                  onPress={handleAuth}>
                  {syncing ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.authSubmitBtnText}>
                      {authMode === 'login' ? 'Sign In' : 'Create Account'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Server Configuration */}
          <View style={styles.card}>
            <Text style={styles.cardHeader}>Server Configuration</Text>
            <Text style={styles.fieldLabel}>API Base URL</Text>
            <View style={styles.serverRow}>
              <TextInput
                style={[styles.input, styles.serverInput]}
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="http://localhost:8000"
                placeholderTextColor="#ADB5BD"
                autoCapitalize="none"
              />
              <TouchableOpacity style={styles.saveUrlBtn} onPress={handleSaveServerUrl}>
                <Text style={styles.saveUrlBtnText}>Save</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.fieldHint}>
              Connects to your local or deployed FastAPI `finnapi` instance.
            </Text>
          </View>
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
    gap: 16,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  cardHeader: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 12,
  },
  baseCurrencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  baseCurrencyLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  symbolBadge: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#212529',
    alignItems: 'center',
    justifyContent: 'center',
  },
  symbolBadgeText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  baseCurrencyInfo: {
    flex: 1,
  },
  baseCurrencyCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  baseCurrencySub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  chevron: {
    fontSize: 22,
    color: '#ADB5BD',
    fontWeight: '600',
    marginLeft: 8,
  },
  fxRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  fxStatusText: {
    fontSize: 11,
    color: '#868E96',
    flex: 1,
  },
  fxRefreshBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  fxRefreshText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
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
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  bgLocBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2E7D32',
  },
  bgLocBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  bgLocBtnText: {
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
  cardHeaderInline: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  toggleSubtitle: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 4,
    lineHeight: 17,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F8F9FA',
  },
  statusLabel: {
    fontSize: 13,
    color: '#6C757D',
  },
  statusValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#212529',
    maxWidth: '65%',
  },
  notLoggedInNotice: {
    fontSize: 13,
    color: '#868E96',
    marginTop: 10,
    lineHeight: 18,
  },
  resultBox: {
    backgroundColor: '#E8F5E9',
    borderRadius: 8,
    padding: 10,
    marginTop: 12,
  },
  resultTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2E7D32',
    marginBottom: 4,
  },
  resultText: {
    fontSize: 12,
    color: '#1B5E20',
  },
  errorBox: {
    backgroundColor: '#FFEBEE',
    borderRadius: 8,
    padding: 10,
    marginTop: 12,
  },
  errorText: {
    fontSize: 12,
    color: '#C62828',
    fontWeight: '500',
  },
  syncBtnContainer: {
    marginTop: 16,
    gap: 8,
  },
  syncBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  syncBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  forceBtn: {
    backgroundColor: '#D32F2F',
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  forceBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  logoutBtn: {
    marginTop: 14,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#CED4DA',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  logoutBtnText: {
    color: '#C62828',
    fontWeight: '600',
    fontSize: 14,
  },
  authModeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#F1F3F5',
    borderRadius: 10,
    padding: 3,
    marginBottom: 14,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  modeBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 2,
  },
  modeBtnText: {
    fontSize: 13,
    color: '#6C757D',
    fontWeight: '500',
  },
  modeBtnTextActive: {
    color: '#212529',
    fontWeight: '600',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
    marginBottom: 6,
    marginTop: 8,
    textTransform: 'uppercase',
  },
  fieldHint: {
    fontSize: 11,
    color: '#868E96',
    marginTop: 6,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    color: '#212529',
  },
  authSubmitBtn: {
    backgroundColor: '#212529',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 14,
  },
  authSubmitBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  serverRow: {
    flexDirection: 'row',
    gap: 8,
  },
  serverInput: {
    flex: 1,
  },
  saveUrlBtn: {
    backgroundColor: '#212529',
    paddingHorizontal: 16,
    justifyContent: 'center',
    borderRadius: 10,
  },
  saveUrlBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
  },
});
