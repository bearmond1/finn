import React, { useCallback, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import {
  deleteTransaction,
  getTransaction,
  listCategories,
  updateTransaction,
} from '@/db/repo';
import { Category, Transaction } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { formatMoney } from '@/utils/format';

export default function TransactionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const magnetic = useMagneticScroll();

  const [txn, setTxn] = useState<Transaction | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);

  const [editing, setEditing] = useState(false);
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [treeVisible, setTreeVisible] = useState(false);

  const loadTxn = useCallback(() => {
    if (!id) return;
    try {
      const record = getTransaction(String(id));
      setTxn(record);
      const cats = listCategories();
      setCategories(cats);
      if (record) {
        setPayee(record.payee || '');
        setNote(record.note || '');
        const matched = cats.find((c) => c.id === record.category_id) || null;
        setSelectedCategory(matched);
      }
    } catch (e) {
      console.error('Error loading transaction detail:', e);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      loadTxn();
    }, [loadTxn])
  );

  const handleSaveEdit = () => {
    if (!txn) return;
    try {
      updateTransaction(txn.id, {
        payee: payee.trim() || null,
        note: note.trim() || null,
        categoryId: txn.type === 'transfer' ? null : selectedCategory?.id || null,
      });
      setEditing(false);
      loadTxn();
    } catch (e: any) {
      Alert.alert('Update Failed', e.message || 'Could not update transaction.');
    }
  };

  const handleDelete = () => {
    if (!txn) return;
    Alert.alert('Delete Transaction', 'Delete this transaction?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteTransaction(txn.id);
          router.back();
        },
      },
    ]);
  };

  if (!txn) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Transaction not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const isIncome = txn.type === 'income';
  const isTransfer = txn.type === 'transfer';
  const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
  const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';

  let parsedTags: string[] = [];
  try {
    parsedTags = txn.tags ? JSON.parse(txn.tags) : [];
  } catch {
    parsedTags = [];
  }

  const hasCoords = txn.latitude != null && txn.longitude != null;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}>
        <ScrollView
          ref={magnetic.scrollRef}
          onLayout={magnetic.onLayout}
          onContentSizeChange={magnetic.onContentSizeChange}
          onScrollEndDrag={magnetic.onScrollEndDrag}
          onMomentumScrollEnd={magnetic.onMomentumScrollEnd}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          {/* Hero Card */}
          <View style={styles.heroCard}>
            <View style={styles.heroIconBox}>
              <Text style={styles.heroIcon}>
                {isTransfer ? '⇄' : txn.category_icon || '📦'}
              </Text>
            </View>
            <View style={styles.typeBadge}>
              <Text style={styles.typeBadgeText}>{txn.type.toUpperCase()}</Text>
            </View>
            <Text style={[styles.heroAmount, { color: amountColor }]}>
              {sign} {txn.currency} {formatMoney(Number(txn.amount))}
            </Text>
            <Text style={styles.heroSubtitle}>
              {txn.payee || txn.category_name || txn.type}
            </Text>
          </View>

          {/* Details or Edit Form */}
          {editing ? (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Edit Transaction</Text>

              {!isTransfer && (
                <>
                  <Text style={styles.fieldLabel}>Category</Text>
                  <TouchableOpacity
                    style={styles.pickerBtn}
                    onPress={() => setTreeVisible(true)}>
                    <Text style={styles.pickerBtnText}>
                      {selectedCategory
                        ? `${selectedCategory.icon || '📦'} ${selectedCategory.name}`
                        : 'Choose category'}
                    </Text>
                    <Text style={styles.pickerChevron}>▾</Text>
                  </TouchableOpacity>
                </>
              )}

              <Text style={styles.fieldLabel}>Payee / Merchant</Text>
              <TextInput
                style={styles.input}
                value={payee}
                onChangeText={setPayee}
                placeholder="Payee name"
                placeholderTextColor="#ADB5BD"
              />

              <Text style={styles.fieldLabel}>Note</Text>
              <TextInput
                style={[styles.input, styles.noteInput]}
                value={note}
                onChangeText={setNote}
                placeholder="Optional note"
                placeholderTextColor="#ADB5BD"
                multiline
              />

              <View style={styles.editActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => {
                    setEditing(false);
                    loadTxn();
                  }}>
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.saveBtn} onPress={handleSaveEdit}>
                  <Text style={styles.saveBtnText}>Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={styles.card}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardTitle}>Details</Text>
                <TouchableOpacity onPress={() => setEditing(true)}>
                  <Text style={styles.editLink}>Edit</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={styles.detailRow}
                onPress={() => router.push(`/account/${txn.account_id}` as any)}>
                <Text style={styles.detailLabel}>
                  {isTransfer ? 'From Account' : 'Account'}
                </Text>
                <Text style={styles.detailLinkValue}>
                  {txn.account_name || txn.account_id} ›
                </Text>
              </TouchableOpacity>

              {isTransfer && txn.to_account_id && (
                <TouchableOpacity
                  style={styles.detailRow}
                  onPress={() => router.push(`/account/${txn.to_account_id}` as any)}>
                  <Text style={styles.detailLabel}>To Account</Text>
                  <Text style={styles.detailLinkValue}>
                    {txn.to_account_name || txn.to_account_id} ›
                  </Text>
                </TouchableOpacity>
              )}

              {!isTransfer && (
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Category</Text>
                  <Text style={styles.detailValue}>
                    {txn.category_icon ? `${txn.category_icon} ` : ''}
                    {txn.category_path || txn.category_name || 'Uncategorized'}
                  </Text>
                </View>
              )}

              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Date & Time</Text>
                <Text style={styles.detailValue}>
                  {txn.date}
                  {txn.time ? ` ${txn.time}` : ''}
                  {txn.timezone ? ` (${txn.timezone})` : ''}
                </Text>
              </View>

              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Currency</Text>
                <Text style={styles.detailValue}>{txn.currency}</Text>
              </View>

              {txn.payee ? (
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Payee</Text>
                  <Text style={styles.detailValue}>{txn.payee}</Text>
                </View>
              ) : null}

              {txn.note ? (
                <View style={styles.detailBlock}>
                  <Text style={styles.detailLabel}>Note</Text>
                  <Text style={styles.noteText}>{txn.note}</Text>
                </View>
              ) : null}

              {parsedTags.length > 0 && (
                <View style={styles.detailRow}>
                  <Text style={styles.detailLabel}>Tags</Text>
                  <Text style={styles.detailValue}>{parsedTags.join(', ')}</Text>
                </View>
              )}

              {(txn.location_name || hasCoords) ? (
                <TouchableOpacity
                  style={styles.detailRow}
                  onPress={() =>
                    router.push(
                      hasCoords
                        ? ({
                            pathname: '/map',
                            params: {
                              lat: String(txn.latitude),
                              lon: String(txn.longitude),
                            },
                          } as any)
                        : ('/map' as any)
                    )
                  }>
                  <Text style={styles.detailLabel}>Location</Text>
                  <Text style={styles.detailLinkValue}>
                    {txn.location_name ? `${txn.location_name}\n` : ''}
                    {hasCoords
                      ? `${Number(txn.latitude).toFixed(5)}, ${Number(txn.longitude).toFixed(5)} ›`
                      : 'Open Map ›'}
                  </Text>
                </TouchableOpacity>
              ) : null}

              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Unix Time</Text>
                <Text style={styles.monoValue}>{txn.timestamp_unix}</Text>
              </View>

              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Record ID</Text>
                <Text style={styles.monoValue}>{txn.id.slice(0, 8)}…</Text>
              </View>
            </View>
          )}

          {/* Delete Action */}
          <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete}>
            <Text style={styles.deleteBtnText}>Delete Transaction</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeVisible}
        categories={categories}
        type={txn.type}
        selectedCategoryId={selectedCategory?.id}
        onSelect={(cat) => setSelectedCategory(cat)}
        onClose={() => setTreeVisible(false)}
        onManage={() => router.push('/categories' as any)}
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
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 16,
    color: '#6C757D',
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  heroIconBox: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  heroIcon: {
    fontSize: 30,
  },
  typeBadge: {
    backgroundColor: '#F1F3F5',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    marginBottom: 8,
  },
  typeBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#495057',
    letterSpacing: 0.6,
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: '700',
  },
  heroSubtitle: {
    fontSize: 15,
    color: '#6C757D',
    marginTop: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  editLink: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
    gap: 12,
  },
  detailBlock: {
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
  },
  detailLabel: {
    fontSize: 13,
    color: '#6C757D',
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
    textAlign: 'right',
    flexShrink: 1,
  },
  detailLinkValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
    textAlign: 'right',
    flexShrink: 1,
  },
  monoValue: {
    fontSize: 13,
    fontWeight: '500',
    color: '#495057',
  },
  noteText: {
    fontSize: 14,
    color: '#212529',
    marginTop: 6,
    lineHeight: 20,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 6,
  },
  pickerBtn: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    padding: 12,
  },
  pickerBtnText: {
    fontSize: 15,
    color: '#212529',
    fontWeight: '500',
  },
  pickerChevron: {
    fontSize: 15,
    color: '#6C757D',
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    color: '#212529',
  },
  noteInput: {
    height: 80,
    textAlignVertical: 'top',
  },
  editActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#495057',
    fontWeight: '600',
  },
  saveBtn: {
    flex: 2,
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  deleteBtn: {
    backgroundColor: '#FFEBEE',
    borderWidth: 1,
    borderColor: '#FFCDD2',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  deleteBtnText: {
    color: '#C62828',
    fontWeight: '700',
    fontSize: 15,
  },
});
