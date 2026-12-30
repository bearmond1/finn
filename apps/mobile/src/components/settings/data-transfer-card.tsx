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

import { Palette, Radii } from '@/constants/theme';
import {
  createBackupCheckpoint,
  deleteBackupCheckpoint,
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

  const handleExportJson = async () => {
    setBusyAction('export_json');
    try {
      const result = exportTransactionsJson();
      const saved = await saveExportFile(result.fileName, result.mimeType, result.content);
      if (saved.canceled) return;
      const deletedNote =
        result.deletedTransactionCount > 0
          ? ` (${result.deletedTransactionCount} soft-deleted)`
          : '';
      Alert.alert(
        'Export Complete',
        `Saved ${saved.locationLabel || result.fileName}\n\n${result.transactionCount} transactions${deletedNote} • ${result.accountCount} accounts • ${result.categoryCount} categories\n${result.recurringCount} recurring • ${result.predictionCorrectionCount} telemetry • ${result.smsBindingCount} SMS bindings • ${result.smsSuggestionCount} SMS items • ${result.settingsCount} settings`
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

      const extraParts: string[] = [];
      if (res.recurringCount > 0) extraParts.push(`${res.recurringCount} recurring`);
      if (res.predictionCorrectionCount > 0) {
        extraParts.push(`${res.predictionCorrectionCount} telemetry`);
      }
      if (res.smsBindingCount > 0) extraParts.push(`${res.smsBindingCount} SMS bindings`);
      if (res.smsSuggestionCount > 0) extraParts.push(`${res.smsSuggestionCount} SMS items`);
      if (res.settingsCount > 0) extraParts.push(`${res.settingsCount} settings`);

      const lines = [
        `Imported ${res.transactionCount} transactions, ${res.accountCount} accounts, and ${res.categoryCount} categories (${res.format.toUpperCase()}).`,
      ];
      if (extraParts.length > 0) {
        lines.push(`Also restored: ${extraParts.join(', ')}.`);
      }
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

      const extraSummaryLines = [
        preview.deletedTransactionCount > 0
          ? `\n• ${preview.deletedTransactionCount} soft-deleted transaction(s)`
          : '',
        preview.recurringCount > 0 ? `\n• ${preview.recurringCount} recurring schedule(s)` : '',
        preview.predictionCorrectionCount > 0
          ? `\n• ${preview.predictionCorrectionCount} prediction correction(s)`
          : '',
        preview.smsBindingCount > 0 ? `\n• ${preview.smsBindingCount} SMS binding(s)` : '',
        preview.smsSuggestionCount > 0 ? `\n• ${preview.smsSuggestionCount} SMS suggestion(s)` : '',
        preview.settingsCount > 0 ? `\n• ${preview.settingsCount} app setting(s)` : '',
      ].join('');

      const title =
        mode === 'overwrite' ? 'Overwrite All Local Data?' : 'Confirm Merge Import';
      const body =
        mode === 'overwrite'
          ? `File: ${picked.fileName} (${preview.format.toUpperCase()})\n\nThis will REPLACE existing local data with:\n• ${preview.transactionCount} transactions\n• ${preview.accountCount} accounts\n• ${preview.categoryCount} categories${extraSummaryLines}${
              preview.skippedRows > 0 ? `\n• ${preview.skippedRows} row(s) skipped` : ''
            }\n\nA backup checkpoint of your current data will be saved automatically before overwriting.${warningLines}`
          : `File: ${picked.fileName} (${preview.format.toUpperCase()})\n\nMerge into existing data:\n• ${preview.transactionCount} transactions\n• ${preview.accountCount} accounts\n• ${preview.categoryCount} categories${extraSummaryLines}${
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
      `Restore "${cp.label}" from ${new Date(cp.created_at).toLocaleString()}?\n\nThis will replace current transactions, categories, accounts, recurring rules, telemetry, SMS data, and settings with:\n• ${cp.transactions_count} transactions\n• ${cp.accounts_count} accounts\n• ${cp.categories_count} categories`,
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
        Export a complete JSON backup including accounts, categories, all transactions (with
        attachments & soft deletes), recurring schedules, prediction telemetry, SMS data, and
        non-secret settings.
      </Text>

      <Pressable
        style={[styles.exportBtn, isBusy && styles.btnDisabled]}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel="Export full JSON backup"
        onPress={handleExportJson}>
        {busyAction === 'export_json' ? (
          <ActivityIndicator size="small" color={Palette.primary} />
        ) : (
          <Text style={styles.exportBtnText}>Export JSON (Full Backup)</Text>
        )}
      </Pressable>

      <View style={styles.divider} />

      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={styles.sectionTitle}>Overwrite Existing Data</Text>
          <Text style={styles.subtitle}>
            {overwriteMode
              ? 'Replaces existing local data with the imported file. Auto-creates a rollback backup checkpoint first.'
              : 'Merge mode: adds or updates accounts, categories, transactions, and backup tables without deleting existing data.'}
          </Text>
        </View>
        <Switch
          value={overwriteMode}
          onValueChange={setOverwriteMode}
          disabled={isBusy}
          trackColor={{ false: Palette.borderStrong, true: Palette.expense }}
          thumbColor={Palette.surface}
        />
      </View>

      <Pressable
        style={[
          styles.importBtn,
          overwriteMode && styles.importBtnDanger,
          isBusy && styles.btnDisabled,
        ]}
        disabled={isBusy}
        accessibilityRole="button"
        accessibilityLabel={
          overwriteMode ? 'Import and overwrite from JSON or CSV' : 'Import and merge from JSON or CSV'
        }
        onPress={handleImport}>
        {busyAction === 'pick_import' || busyAction === 'import' ? (
          <ActivityIndicator size="small" color={Palette.textInverse} />
        ) : (
          <Text style={styles.importBtnText}>
            {overwriteMode ? 'Import & Overwrite (JSON / CSV)' : 'Import & Merge (JSON / CSV)'}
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
                    <ActivityIndicator size="small" color={Palette.textInverse} />
                  ) : (
                    <Text style={styles.rollbackBtnText}>Rollback</Text>
                  )}
                </Pressable>
                <Pressable
                  style={[styles.deleteBtn, isBusy && styles.btnDisabled]}
                  disabled={isBusy}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete checkpoint ${cp.label}`}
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
    backgroundColor: Palette.surface,
    borderRadius: Radii.cardLg,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
  },
  cardHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.text,
  },
  subtitle: {
    fontSize: 12,
    color: Palette.textMuted,
    lineHeight: 17,
    marginTop: 2,
  },
  exportBtn: {
    marginTop: 12,
    backgroundColor: Palette.primarySoft,
    borderRadius: Radii.input,
    paddingVertical: 12,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportBtnText: {
    color: Palette.primary,
    fontSize: 14,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: Palette.surfaceSubtle,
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
    backgroundColor: Palette.primary,
    borderRadius: Radii.input,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtnDanger: {
    backgroundColor: Palette.expense,
  },
  importBtnText: {
    color: Palette.textInverse,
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
    backgroundColor: Palette.surfaceSubtle,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  smallBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.text,
  },
  emptyText: {
    fontSize: 12,
    color: Palette.textSubtle,
    lineHeight: 17,
  },
  checkpointList: {
    gap: 8,
  },
  checkpointItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Palette.canvas,
    borderRadius: Radii.input,
    padding: 10,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    gap: 8,
  },
  checkpointMeta: {
    flex: 1,
  },
  checkpointLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.text,
  },
  checkpointDate: {
    fontSize: 11,
    color: Palette.textMuted,
    marginTop: 2,
  },
  checkpointCounts: {
    fontSize: 11,
    color: Palette.textSecondary,
    fontWeight: '600',
    marginTop: 2,
  },
  checkpointActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rollbackBtn: {
    backgroundColor: Palette.text,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 9,
  },
  rollbackBtnText: {
    color: Palette.textInverse,
    fontSize: 12,
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: Palette.surfaceSubtle,
    width: 28,
    height: 28,
    borderRadius: Radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    color: Palette.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
});
