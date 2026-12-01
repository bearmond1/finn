import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';

import {
  getSyncMeta,
  saveSyncMeta,
  loginUser,
  registerUser,
  logoutUser,
  runSync,
  SyncResult,
} from '@/services/sync';
import { SyncMeta } from '@/db/types';

export default function SettingsScreen() {
  const [meta, setMeta] = useState<SyncMeta | null>(null);
  const [serverUrl, setServerUrl] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);

  useEffect(() => {
    loadMeta();
  }, []);

  const loadMeta = () => {
    const m = getSyncMeta();
    setMeta(m);
    setServerUrl(m.server_url);
  };

  const handleSaveServerUrl = () => {
    saveSyncMeta({ server_url: serverUrl.trim() });
    loadMeta();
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
      loadMeta();
    } catch (e: any) {
      Alert.alert('Auth Failed', e.message || 'Authentication error');
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = () => {
    logoutUser();
    loadMeta();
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
      loadMeta();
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.screenTitle}>Settings & Cloud Sync</Text>

        {/* Categories Management Link */}
        <TouchableOpacity
          activeOpacity={0.7}
          style={styles.navCard}
          onPress={() => router.push('/categories' as any)}>
          <View style={styles.navCardLeft}>
            <Text style={styles.navCardIcon}>🏷️</Text>
            <View>
              <Text style={styles.navCardTitle}>Manage Categories</Text>
              <Text style={styles.navCardSubtitle}>
                Customize icons, colors, add or delete categories
              </Text>
            </View>
          </View>
          <Text style={styles.navChevron}>›</Text>
        </TouchableOpacity>

        {/* Sync Status Card */}
        <View style={styles.card}>
          <Text style={styles.cardHeader}>Sync Status</Text>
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
              Sign in below to enable background and manual cloud sync.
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  container: {
    padding: 20,
    paddingBottom: 100,
    gap: 16,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  navCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  navCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  navCardIcon: {
    fontSize: 24,
  },
  navCardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  navCardSubtitle: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  navChevron: {
    fontSize: 24,
    color: '#ADB5BD',
    fontWeight: '600',
    marginLeft: 8,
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
