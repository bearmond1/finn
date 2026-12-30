import React, { ComponentRef, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import type { SyncMeta } from '@/db/types';
import {
  loginUser,
  logoutUser,
  registerUser,
  runSync,
  saveSyncMeta,
  type SyncResult,
} from '@/services/sync';
import { getErrorMessage } from '@/utils/errors';
import { notifyDataChanged, showToast } from '@/utils/toast';

interface CloudSyncCardsProps {
  meta: SyncMeta | null;
  serverUrl: string;
  onChangeServerUrl: (url: string) => void;
  onMetaChanged: () => void;
}

function validateServerUrl(raw: string): { ok: true; url: string; warning?: string } | { ok: false; error: string } {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'Server URL cannot be empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL starting with http:// or https://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Server URL must use http:// or https://.' };
  }
  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '10.0.2.2' ||
    parsed.hostname.startsWith('192.168.') ||
    parsed.hostname.startsWith('10.');
  const warning =
    parsed.protocol === 'http:' && !isLocal
      ? 'Warning: non-HTTPS URL sends credentials in plaintext over the network.'
      : undefined;
  return { ok: true, url: trimmed, warning };
}

export function CloudSyncCards({
  meta,
  serverUrl,
  onChangeServerUrl,
  onMetaChanged,
}: CloudSyncCardsProps) {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const passwordInputRef = useRef<ComponentRef<typeof TextInput> | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [hasConflict, setHasConflict] = useState(false);

  const handleSaveServerUrl = () => {
    const check = validateServerUrl(serverUrl);
    if (!check.ok) {
      Alert.alert('Invalid Server URL', check.error);
      return;
    }
    saveSyncMeta({ server_url: check.url });
    onMetaChanged();
    if (check.warning) {
      Alert.alert('Saved', `Server URL updated.\n\n${check.warning}`);
    } else {
      showToast({ message: 'Server URL saved', tone: 'success' });
    }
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
        showToast({ message: 'Signed in successfully', tone: 'success' });
      } else {
        await registerUser(email.trim(), password.trim());
        showToast({ message: 'Account created and signed in', tone: 'success' });
      }
      setEmail('');
      setPassword('');
      setShowPassword(false);
      onMetaChanged();
    } catch (e: unknown) {
      Alert.alert('Auth Failed', getErrorMessage(e, 'Authentication error'));
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = () => {
    logoutUser();
    onMetaChanged();
    setSyncResult(null);
    setSyncError(null);
    showToast({ message: 'Signed out' });
  };

  const handleSync = async (force = false) => {
    setSyncing(true);
    setSyncError(null);
    setHasConflict(false);

    try {
      const res = await runSync(force);
      setSyncResult(res);
      onMetaChanged();
      notifyDataChanged();
      showToast({
        message: `Synced: ↑${res.pushed.transactions} ↓${res.pulled.transactions} txns`,
        tone: 'success',
      });
    } catch (e: unknown) {
      const msg = getErrorMessage(e, 'Sync error');
      setSyncError(msg);
      if (msg.toLowerCase().includes('conflict')) {
        setHasConflict(true);
      }
    } finally {
      setSyncing(false);
    }
  };

  return (
    <>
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

        {syncResult ? (
          <View style={styles.resultBox}>
            <Text style={styles.resultTitle}>Last Sync Results:</Text>
            <Text style={styles.resultText}>
              • Pushed: {syncResult.pushed.accounts} accounts, {syncResult.pushed.categories} cats,{' '}
              {syncResult.pushed.transactions} txns, {syncResult.pushed.recurring_transactions}{' '}
              recurring, {syncResult.pushed.prediction_corrections} telemetry
            </Text>
            <Text style={styles.resultText}>
              • Pulled: {syncResult.pulled.accounts} accounts, {syncResult.pulled.categories} cats,{' '}
              {syncResult.pulled.transactions} txns, {syncResult.pulled.recurring_transactions}{' '}
              recurring, {syncResult.pulled.prediction_corrections} telemetry
            </Text>
          </View>
        ) : null}

        {syncError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{syncError}</Text>
          </View>
        ) : null}

        {meta?.auth_token ? (
          <View style={styles.syncBtnContainer}>
            <Pressable
              style={[styles.syncBtn, syncing && styles.btnDisabled]}
              disabled={syncing}
              onPress={() => handleSync(false)}>
              {syncing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.syncBtnText}>🔄 Sync Now</Text>
              )}
            </Pressable>

            {hasConflict ? (
              <Pressable
                style={[styles.forceBtn, syncing && styles.btnDisabled]}
                disabled={syncing}
                onPress={() => handleSync(true)}>
                <Text style={styles.forceBtnText}>⚠️ Force Push (Overwrite Server)</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <Text style={styles.notLoggedInNotice}>Sign in below to enable cloud sync.</Text>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardHeader}>Cloud Account</Text>
        {meta?.auth_token ? (
          <View>
            <View style={styles.statusRow}>
              <Text style={styles.statusLabel}>Logged in as:</Text>
              <Text style={styles.statusValue}>{meta.auth_email || 'Active User'}</Text>
            </View>
            <Pressable style={styles.logoutBtn} onPress={handleLogout}>
              <Text style={styles.logoutBtnText}>Log Out</Text>
            </Pressable>
          </View>
        ) : (
          <View>
            <View style={styles.authModeSwitch}>
              <TouchableOpacity
                style={[styles.modeBtn, authMode === 'login' && styles.modeBtnActive]}
                onPress={() => setAuthMode('login')}>
                <Text style={[styles.modeBtnText, authMode === 'login' && styles.modeBtnTextActive]}>
                  Sign In
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modeBtn, authMode === 'register' && styles.modeBtnActive]}
                onPress={() => setAuthMode('register')}>
                <Text
                  style={[styles.modeBtnText, authMode === 'register' && styles.modeBtnTextActive]}>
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
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
            />

            <Text style={styles.fieldLabel}>Password</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                ref={passwordInputRef}
                style={[styles.input, styles.passwordInput]}
                placeholder="••••••••"
                placeholderTextColor="#ADB5BD"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                textContentType="password"
                returnKeyType="go"
                onSubmitEditing={handleAuth}
              />
              <Pressable
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                style={styles.passwordToggle}
                onPress={() => setShowPassword((v) => !v)}>
                <Text style={styles.passwordToggleText}>{showPassword ? 'Hide' : 'Show'}</Text>
              </Pressable>
            </View>

            <Pressable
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
            </Pressable>
          </View>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardHeader}>Server Configuration</Text>
        <Text style={styles.fieldLabel}>API Base URL</Text>
        <View style={styles.serverRow}>
          <TextInput
            style={[styles.input, styles.serverInput]}
            value={serverUrl}
            onChangeText={onChangeServerUrl}
            placeholder="https://api.example.com"
            placeholderTextColor="#ADB5BD"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Pressable style={styles.saveUrlBtn} onPress={handleSaveServerUrl}>
            <Text style={styles.saveUrlBtnText}>Save</Text>
          </Pressable>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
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
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  statusLabel: {
    fontSize: 13,
    color: '#6C757D',
    fontWeight: '600',
  },
  statusValue: {
    fontSize: 13,
    color: '#212529',
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  resultBox: {
    backgroundColor: '#E8F5E9',
    borderRadius: 12,
    padding: 10,
    marginTop: 6,
    marginBottom: 8,
    gap: 3,
  },
  resultTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2E7D32',
  },
  resultText: {
    fontSize: 12,
    color: '#1B5E20',
  },
  errorBox: {
    backgroundColor: '#FFEBEE',
    borderRadius: 12,
    padding: 10,
    marginTop: 6,
    marginBottom: 8,
  },
  errorText: {
    fontSize: 12,
    color: '#C62828',
    fontWeight: '600',
  },
  syncBtnContainer: {
    marginTop: 6,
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
    fontSize: 14,
  },
  forceBtn: {
    backgroundColor: '#FFF3CD',
    borderWidth: 1,
    borderColor: '#FFE066',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  forceBtnText: {
    color: '#856404',
    fontWeight: '700',
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.6,
  },
  notLoggedInNotice: {
    fontSize: 13,
    color: '#868E96',
    marginTop: 4,
  },
  logoutBtn: {
    marginTop: 8,
    backgroundColor: '#FFEBEE',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  logoutBtnText: {
    color: '#D32F2F',
    fontWeight: '700',
    fontSize: 14,
  },
  authModeSwitch: {
    flexDirection: 'row',
    backgroundColor: '#F1F3F5',
    borderRadius: 12,
    padding: 3,
    marginBottom: 12,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
  },
  modeBtnTextActive: {
    color: '#212529',
    fontWeight: '700',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginBottom: 6,
    marginTop: 8,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#212529',
  },
  passwordWrap: {
    position: 'relative',
    justifyContent: 'center',
  },
  passwordInput: {
    paddingRight: 58,
  },
  passwordToggle: {
    position: 'absolute',
    right: 10,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  passwordToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  authSubmitBtn: {
    marginTop: 14,
    backgroundColor: '#007AFF',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  authSubmitBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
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
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveUrlBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
