import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { EmojiPicker } from '@/components/emoji-picker';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import {
  createCategory,
  deleteCategory,
  filterCategoriesByType,
  isIncomeCategory,
  isProtectedCategory,
  updateCategory,
} from '@/db/categories';
import type { Category, CategoryKind } from '@/db/types';
import { getErrorMessage } from '@/utils/errors';

const COLOR_PRESETS = [
  '#FF9800', '#4CAF50', '#2196F3', '#03A9F4',
  '#9C27B0', '#E91E63', '#00BCD4', '#F44336',
  '#795548', '#607D8B', '#FFC107', '#9E9E9E',
];

interface CategoryEditorModalProps {
  visible: boolean;
  categories: Category[];
  editingCategory: Category | null;
  presetParentId: string | null;
  defaultKind: CategoryKind;
  onSaved: () => void;
  onClose: () => void;
}

export function CategoryEditorModal({
  visible,
  categories,
  editingCategory,
  presetParentId,
  defaultKind,
  onSaved,
  onClose,
}: CategoryEditorModalProps) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [parentId, setParentId] = useState<string | null>(null);
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState('#2196F3');

  const wasVisibleRef = useRef(false);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;

    const byId = new Map(categories.map((c) => [c.id, c]));

    if (editingCategory) {
      setName(editingCategory.name);
      setKind(isIncomeCategory(editingCategory, byId) ? 'income' : 'expense');
      setParentId(editingCategory.parent_id || null);
      setIcon(editingCategory.icon || '📦');
      setColor(editingCategory.color || '#607D8B');
      return;
    }

    let nextKind: CategoryKind = defaultKind;
    let resolvedParentId = presetParentId;
    if (presetParentId) {
      const parentCat = byId.get(presetParentId);
      if (parentCat) {
        nextKind = isIncomeCategory(parentCat, byId) ? 'income' : 'expense';
      }
    } else if (defaultKind === 'income') {
      const incomeRoot = categories.find(
        (c) => !c.parent_id && c.name.trim().toLowerCase() === 'income'
      );
      if (incomeRoot) resolvedParentId = incomeRoot.id;
    }

    setName('');
    setKind(nextKind);
    setParentId(resolvedParentId);
    setIcon(nextKind === 'income' ? '💰' : '🏷️');
    setColor(nextKind === 'income' ? '#4CAF50' : '#2196F3');
  }, [visible, categories, editingCategory, presetParentId, defaultKind]);

  const parentOptions = useMemo(() => {
    if (!editingCategory) return categories;
    const byParent = new Map<string, string[]>();
    for (const c of categories) {
      if (c.parent_id) {
        const list = byParent.get(c.parent_id) || [];
        list.push(c.id);
        byParent.set(c.parent_id, list);
      }
    }
    const excluded = new Set<string>([editingCategory.id]);
    const queue = [editingCategory.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const childId of byParent.get(curr) || []) {
        if (!excluded.has(childId)) {
          excluded.add(childId);
          queue.push(childId);
        }
      }
    }
    return categories.filter((c) => !excluded.has(c.id));
  }, [categories, editingCategory]);

  const typedParentOptions = useMemo(
    () => filterCategoriesByType(parentOptions, kind),
    [parentOptions, kind]
  );

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Validation Error', 'Category name is required.');
      return;
    }

    try {
      if (editingCategory) {
        updateCategory(editingCategory.id, {
          name: trimmed,
          parent_id: parentId,
          icon: icon.trim() || '📦',
          color,
          kind,
        });
      } else {
        createCategory({
          name: trimmed,
          parent_id: parentId,
          icon: icon.trim() || '🏷️',
          color,
          kind,
        });
      }
      onSaved();
      onClose();
    } catch (e: unknown) {
      Alert.alert('Save Failed', getErrorMessage(e, 'Could not save category.'));
    }
  };

  const handleDelete = () => {
    if (!editingCategory) return;
    if (isProtectedCategory(editingCategory)) {
      Alert.alert(
        'Protected Category',
        `"${editingCategory.name}" is used as the default fallback category and cannot be deleted.`
      );
      return;
    }

    const txnCount = editingCategory.usage_count ?? 0;
    const msg =
      txnCount > 0
        ? `Delete "${editingCategory.name}"? ${txnCount} transaction(s) will be reassigned to the default Other category.`
        : `Delete "${editingCategory.name}"? Any subcategories will move up one level.`;

    Alert.alert('Delete Category', msg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          try {
            deleteCategory(editingCategory.id);
            onSaved();
            onClose();
          } catch (e: unknown) {
            Alert.alert('Delete Failed', getErrorMessage(e, 'Could not delete category.'));
          }
        },
      },
    ]);
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.88}>
      <Text style={styles.modalTitle}>
        {editingCategory ? 'Customize Category' : 'New Category'}
      </Text>

      <MagneticModalScrollView>
        <Text style={styles.fieldLabel}>Name</Text>
        <TextInput
          style={styles.input}
          placeholder="e.g. Subscriptions, Gym, Side Hustle"
          placeholderTextColor="#ADB5BD"
          value={name}
          onChangeText={setName}
        />

        <Text style={styles.fieldLabel}>Category Type</Text>
        <View style={styles.kindSwitchRow}>
          {(['expense', 'income'] as CategoryKind[]).map((k) => (
            <Pressable
              key={k}
              style={[styles.kindBtn, kind === k && styles.kindBtnActive]}
              onPress={() => {
                setKind(k);
                if (parentId) {
                  const valid = filterCategoriesByType(parentOptions, k);
                  if (!valid.some((c) => c.id === parentId)) {
                    const incomeRoot =
                      k === 'income'
                        ? valid.find((c) => !c.parent_id && c.name.toLowerCase() === 'income')
                        : null;
                    setParentId(incomeRoot ? incomeRoot.id : null);
                  }
                }
              }}>
              <Text style={[styles.kindBtnText, kind === k && styles.kindBtnTextActive]}>
                {k === 'income' ? 'Income' : 'Expense'}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.fieldLabel}>Parent Category</Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.parentRow}>
          <TouchableOpacity
            style={[styles.parentChip, parentId === null && styles.parentChipActive]}
            onPress={() => setParentId(null)}>
            <Text style={[styles.parentChipText, parentId === null && styles.parentChipTextActive]}>
              None (Root)
            </Text>
          </TouchableOpacity>
          {typedParentOptions.map((opt) => (
            <TouchableOpacity
              key={opt.id}
              style={[styles.parentChip, parentId === opt.id && styles.parentChipActive]}
              onPress={() => setParentId(opt.id)}>
              <Text
                style={[styles.parentChipText, parentId === opt.id && styles.parentChipTextActive]}>
                {opt.icon || '📦'} {opt.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <Text style={styles.fieldLabel}>Emoji Icon</Text>
        <EmojiPicker value={icon} onChange={setIcon} />

        <Text style={styles.fieldLabel}>Color</Text>
        <View style={styles.colorRow}>
          {COLOR_PRESETS.map((c) => (
            <Pressable
              key={c}
              style={[
                styles.colorSwatch,
                { backgroundColor: c },
                color === c && styles.colorSwatchActive,
              ]}
              onPress={() => setColor(c)}
            />
          ))}
        </View>

        <View style={styles.modalActions}>
          <Pressable style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </Pressable>
          <Pressable style={styles.saveBtn} onPress={handleSave}>
            <Text style={styles.saveBtnText}>
              {editingCategory ? 'Save Changes' : 'Add Category'}
            </Text>
          </Pressable>
        </View>

        {editingCategory ? (
          <Pressable
            style={[
              styles.deleteBtn,
              isProtectedCategory(editingCategory) && styles.deleteBtnDisabled,
            ]}
            onPress={handleDelete}>
            <Text style={styles.deleteBtnText}>
              {isProtectedCategory(editingCategory)
                ? 'Default fallback (cannot delete)'
                : 'Delete Category'}
            </Text>
          </Pressable>
        ) : null}
      </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#212529',
  },
  kindSwitchRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F3F5',
    borderRadius: 12,
    padding: 3,
  },
  kindBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  kindBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  kindBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
  },
  kindBtnTextActive: {
    color: '#212529',
    fontWeight: '700',
  },
  parentRow: {
    gap: 8,
    paddingVertical: 2,
  },
  parentChip: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  parentChipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  parentChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  parentChipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  colorSwatch: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  colorSwatchActive: {
    borderWidth: 3,
    borderColor: '#212529',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 15,
  },
  saveBtn: {
    flex: 2,
    backgroundColor: '#007AFF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
  deleteBtn: {
    marginTop: 12,
    backgroundColor: '#FFEBEE',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  deleteBtnDisabled: {
    opacity: 0.55,
  },
  deleteBtnText: {
    color: '#D32F2F',
    fontWeight: '700',
    fontSize: 14,
  },
});
