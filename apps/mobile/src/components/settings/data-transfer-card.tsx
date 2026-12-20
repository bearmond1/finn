import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import {
  createBackupCheckpoint,
  deleteBackupCheckpoint,
  exportTransactionsCsv,
  exportTransactionsJson,
  importTransactionsFromText,
  listBackupCheckpoints,
  previewImportText,
  rollbackToBackupCheckpoint,
  type ImportMode,
} from '@/db/repo';
import type { ImportBackupCheckpoint } from '@/db/types';
import { pickImportFileText, saveExportFile } from '@/services/file-transfer';
import { syncWatchedSmsSenders } from '@/services/sms-sync';
import { getErrorMessage } from '@/utils/errors';

interface DataTransferCardProps {
  refreshKey: number;
  onDataChanged: () => void;
}

export function DataTransferCard({ refreshKey, onDataChanged }: DataTransferCardProps) {
  const [overwriteMode, setOverwriteMode] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [checkpoints, setCheckpoints] = useState<ImportBackupCheckpoint[]>([]);

  const reloadCheckpoints = useCallback(() => {
    setCheckpoints(listBackupCheckpoints());
  }, []);

  useEffect(() => {
    reloadCheckpoints();
  }, [refreshKey, reloadCheckpoints]);

  const handleExport = async (format: 'csv' | 'json') => {
    setBusyAction(`export_${format}`);
    try {
      const result =
        format === 'csv' ? exportTransactionsCsv() : exportTransactionsJson();
      const saved = await saveExportFile(result.fileName, result.mimeType, result.content);
      if (saved.canceled) return;
      Alert.alert(
        'Export Complete',
        `Saved ${saved.locationLabel || result.fileName}\n\n${result.transactionCount} transactions • ${result.accountCount} accounts • ${result.categoryCount} categories`
      );
    } catch (err) {
      Alert.alert('Export Failed', getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const executeImport = (
    rawText: string,
    mode: ImportMode,
    fileName: string
  ) => {
    setBusyAction('import');
    try {
      const res = importTransactionsFromText(rawText, mode, fileName);
      syncWatchedSmsSenders().catch(() => {});
      reloadCheckpoints();
      onDataChanged();

      const lines = [
        `Imported ${res.transactionCount} transactions, ${res.accountCount} accounts, and ${res.categoryCount} categories (${res.format.toUpperCase()}).`,
      ];
      if (res.skippedRows > 0) {
        lines.push(`Skipped ${res.skippedRows} invalid row(s).`);
      }
      if (res.backupCheckpoint) {
        lines.push(
          `Backup checkpoint created: "${res.backupCheckpoint.label}" (${res.backupCheckpoint.transactions_count} txns). You can roll back anytime below.`
        );
      }
      Alert.alert('Import Complete', lines.join('\n\n'));
    } catch (err) {
      Alert.alert('Import Failed', getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleImport = async () => {
    setBusyAction('pick_import');
    try {
      const picked = await pickImportFileText();
      if (picked.canceled) return;

      const mode: ImportMode = overwriteMode ? 'overwrite' : 'merge';
      const preview = previewImportText(picked.content, mode);

      const warningLines =
        preview.warnings.length > 0
          ? `\n\nNotes:\n• ${preview.warnings.slice(0, 3).join('\n• ')}${
              preview.warnings.length > 3
                ? `\n• ...and ${preview.warnings.length - 3} more`
                : ''
            }`
          : '';

      const title =
        mode === 'overwrite' ? 'Overwrite All Local Data?' : 'Confirm Merge Import';
      const body =
        mode === 'overwrite'
          ? `File: ${picked.fileName} (${preview.format.toUpperCase()})\n\nThis will REPLACE existing transactions, categories, and accounts with:\n• ${preview.transactionCount} transactions\n• ${preview.accountCount} accounts\n• ${preview.categoryCount} categories${
              preview.skippedRows > 0 ? `\n• ${preview.skippedRows} row(s) skipped` : ''
            }\n\nA backup checkpoint of your current data will be saved automatically before overwriting.${warningLines}`
          : `File: ${picked.fileName} (${preview.format.toUpperCase()})\n\nMerge into existing data:\n• ${preview.transactionCount} transactions\n• ${preview.accountCount} accounts\n• ${preview.categoryCount} categories${
              preview.skippedRows > 0 ? `\n• ${preview.skippedRows} row(s) skipped` : ''
            }${warningLines}`;

      Alert.alert(title, body, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: mode === 'overwrite' ? 'Backup & Overwrite' : 'Import',
          style: mode === 'overwrite' ? 'destructive' : 'default',
          onPress: () => executeImport(picked.content, mode, picked.fileName),
        },
      ]);
    } catch (err) {
      Alert.alert('Cannot Read Import File', getErrorMessage(err));
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualCheckpoint = () => {
    try {
      const cp = createBackupCheckpoint('Manual checkpoint', 'manual');
      reloadCheckpoints();
      Alert.alert(
        'Checkpoint Saved',
        `Saved snapshot with ${cp.transactions_count} transactions, ${cp.accounts_count} accounts, and ${cp.categories_count} categories.`
      );
    } catch (err) {
      Alert.alert('Checkpoint Failed', getErrorMessage(err));
    }
  };

  const handleRollback = (cp: ImportBackupCheckpoint) => {
    Alert.alert(
      'Rollback to Checkpoint?',
      `Restore "${cp.label}" from ${new Date(cp.created_at).toLocaleString()}?\n\nThis will replace current transactions, categories, accounts, recurring rules, and SMS bindings with:\n• ${cp.transactions_count} transactions\n• ${cp.accounts_count} accounts\n• ${cp.categories_count} categories`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Rollback',
          style: 'destructive',
          onPress: () => {
            setBusyAction(`rollback_${cp.id}`);
            try {
              const res = rollbackToBackupCheckpoint(cp.id);
              syncWatchedSmsSenders().catch(() => {});
              reloadCheckpoints();
              onDataChanged();
              Alert.alert(
                'Rollback Complete',
                `Restored ${res.transactionsRestored} transactions, ${res.accountsRestored} accounts, and ${res.categoriesRestored} categories.`
              );
            } catch (err) {
              Alert.alert('Rollback Failed', getErrorMessage(err));
            } finally {
              setBusyAction(null);
            }
          },
        },
      ]
    );
  };

  const handleDeleteCheckpoint = (cp: ImportBackupCheckpoint) => {
    Alert.alert(
      'Delete Backup Checkpoint?',
      `Remove "${cp.label}" (${new Date(cp.created_at).toLocaleString()})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deleteBackupCheckpoint(cp.id);
            reloadCheckpoints();
          },
        },
      ]
    );
  };

  const isBusy = busyAction !== null;

  return (
    <View style={styles.card}>
      <Text style={styles.cardHeader}>Data Import & Export</Text>
      <Text style={styles.subtitle}>
        Export all transactions joined with accounts, categories, parent categories, category paths,
        tags, locations, and recurring schedules.
      </Text>

      <View style={styles.exportRow}>
        <Pressable
          style={[styles.exportBtn, isBusy && styles.btnDisabled]}
          disabled={isBusy}
          onPress={() => handleExport('csv')}>
          {busyAction === 'export_csv' ? (
            <ActivityIndicator size="small" color="#007AFF" />
          ) : (
            <Text style={styles.exportBtnText}>Export CSV (Joined)</Text>
          )}
        </Pressable>

        <Pressable
          style={[styles.exportBtn, isBusy && styles.btnDisabled]}
          disabled={isBusy}
          onPress={() => handleExport('json')}>
          {busyAction === 'export_json' ? (
            <ActivityIndicator size="small" color="#007AFF" />
          ) : (
            <Text style={styles.exportBtnText}>Export JSON (Full)</Text>
          )}
        </Pressable>
      </View>

      <View style={styles.divider} />

      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={styles.sectionTitle}>Overwrite Existing Data</Text>
          <Text style={styles.subtitle}>
            {overwriteMode
              ? 'Replaces existing transactions, categories, and accounts. Auto-creates a rollback backup checkpoint first.'
              : 'Merge mode: adds or updates accounts, categories, and transactions without deleting existing data.'}
          </Text>
        </View>
        <Switch
          value={overwriteMode}
          onValueChange={setOverwriteMode}
          disabled={isBusy}
          trackColor={{ false: '#CED4DA', true: '#DC3545' }}
          thumbColor="#FFFFFF"
        />
      </View>

      <Pressable
        style={[
          styles.importBtn,
          overwriteMode && styles.importBtnDanger,
          isBusy && styles.btnDisabled,
        ]}
        disabled={isBusy}
        onPress={handleImport}>
        {busyAction === 'pick_import' || busyAction === 'import' ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Text style={styles.importBtnText}>
            {overwriteMode ? 'Import & Overwrite (CSV / JSON)' : 'Import & Merge (CSV / JSON)'}
          </Text>
        )}
      </Pressable>

      <View style={styles.divider} />

      <View style={styles.checkpointHeaderRow}>
        <Text style={styles.sectionTitle}>Backup Checkpoints ({checkpoints.length})</Text>
        <Pressable
          style={[styles.smallBtn, isBusy && styles.btnDisabled]}
          disabled={isBusy}
          onPress={handleManualCheckpoint}>
          <Text style={styles.smallBtnText}>+ Save Now</Text>
        </Pressable>
      </View>

      {checkpoints.length === 0 ? (
        <Text style={styles.emptyText}>
          No backup checkpoints yet. Overwrite imports automatically create one so you can roll back
          at any time.
        </Text>
      ) : (
        <View style={styles.checkpointList}>
          {checkpoints.map((cp) => (
            <View key={cp.id} style={styles.checkpointItem}>
              <View style={styles.checkpointMeta}>
                <Text style={styles.checkpointLabel} numberOfLines={1}>
                  {cp.label}
                </Text>
                <Text style={styles.checkpointDate}>
                  {new Date(cp.created_at).toLocaleString()}
                </Text>
                <Text style={styles.checkpointCounts}>
                  {cp.transactions_count} txns • {cp.accounts_count} accs • {cp.categories_count}{' '}
                  cats
                </Text>
              </View>

              <View style={styles.checkpointActions}>
                <Pressable
                  style={[styles.rollbackBtn, isBusy && styles.btnDisabled]}
                  disabled={isBusy}
                  onPress={() => handleRollback(cp)}>
                  {busyAction === `rollback_${cp.id}` ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.rollbackBtnText}>Rollback</Text>
                  )}
                </Pressable>
                <Pressable
                  style={[styles.deleteBtn, isBusy && styles.btnDisabled]}
                  disabled={isBusy}
                  onPress={() => handleDeleteCheckpoint(cp)}>
                  <Text style={styles.deleteBtnText}>✕</Text>
                </Pressable>
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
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
    marginBottom: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  subtitle: {
    fontSize: 12,
    color: '#6C757D',
    lineHeight: 17,
    marginTop: 2,
  },
  exportRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  exportBtn: {
    flex: 1,
    backgroundColor: '#E7F1FF',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportBtnText: {
    color: '#007AFF',
    fontSize: 13,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: '#F1F3F5',
    marginVertical: 14,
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
  importBtn: {
    marginTop: 12,
    backgroundColor: '#007AFF',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtnDanger: {
    backgroundColor: '#DC3545',
  },
  importBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  btnDisabled: {
    opacity: 0.6,
  },
  checkpointHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  smallBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#212529',
  },
  emptyText: {
    fontSize: 12,
    color: '#868E96',
    lineHeight: 17,
  },
  checkpointList: {
    gap: 8,
  },
  checkpointItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    gap: 8,
  },
  checkpointMeta: {
    flex: 1,
  },
  checkpointLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#212529',
  },
  checkpointDate: {
    fontSize: 11,
    color: '#6C757D',
    marginTop: 2,
  },
  checkpointCounts: {
    fontSize: 11,
    color: '#495057',
    fontWeight: '600',
    marginTop: 2,
  },
  checkpointActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rollbackBtn: {
    backgroundColor: '#212529',
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  rollbackBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: '#F1F3F5',
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    color: '#6C757D',
    fontSize: 12,
    fontWeight: '700',
  },
});
