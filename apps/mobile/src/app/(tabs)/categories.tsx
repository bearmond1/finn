import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';

import { EmojiPicker } from '@/components/emoji-picker';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import {
  buildCategoryTree,
  CategoryTreeNode,
  createCategory,
  deleteCategory,
  filterCategoriesByType,
  isIncomeCategory,
  isProtectedCategory,
  listCategories,
  updateCategory,
} from '@/db/categories';
import { Category, CategoryKind } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';

type FilterMode = 'all' | 'expense' | 'income';

const COLOR_PRESETS = [
  '#FF9800', '#4CAF50', '#2196F3', '#03A9F4',
  '#9C27B0', '#E91E63', '#00BCD4', '#F44336',
  '#795548', '#607D8B', '#FFC107', '#9E9E9E',
];

export default function CategoriesScreen() {
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [categories, setCategories] = useState<Category[]>([]);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  const [editorVisible, setEditorVisible] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [parentId, setParentId] = useState<string | null>(null);
  const [icon, setIcon] = useState('🏷️');
  const [color, setColor] = useState('#2196F3');

  const loadCategories = useCallback(() => {
    try {
      setCategories(listCategories(false));
    } catch (e) {
      console.error('Error loading categories:', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadCategories();
    }, [loadCategories])
  );

  const visibleCategories = useMemo(() => {
    if (filterMode === 'all') return categories;
    return filterCategoriesByType(categories, filterMode);
  }, [categories, filterMode]);

  const tree = useMemo(() => buildCategoryTree(visibleCategories), [visibleCategories]);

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

  const openCreateModal = (presetParentId: string | null = null) => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    let nextKind: CategoryKind = filterMode === 'income' ? 'income' : 'expense';
    let resolvedParentId = presetParentId;

    if (presetParentId) {
      const parentCat = byId.get(presetParentId);
      if (parentCat) {
        nextKind = isIncomeCategory(parentCat, byId) ? 'income' : 'expense';
      }
    } else if (filterMode === 'income') {
      const incomeRoot = categories.find(
        (c) => !c.parent_id && c.name.trim().toLowerCase() === 'income'
      );
      if (incomeRoot) {
        resolvedParentId = incomeRoot.id;
      }
    }

    setEditingCategory(null);
    setName('');
    setKind(nextKind);
    setParentId(resolvedParentId);
    setIcon(nextKind === 'income' ? '💰' : '🏷️');
    setColor(nextKind === 'income' ? '#4CAF50' : '#2196F3');
    setEditorVisible(true);
  };

  const openEditModal = (cat: Category) => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    setEditingCategory(cat);
    setName(cat.name);
    setKind(isIncomeCategory(cat, byId) ? 'income' : 'expense');
    setParentId(cat.parent_id || null);
    setIcon(cat.icon || '📦');
    setColor(cat.color || '#607D8B');
    setEditorVisible(true);
  };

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
      setEditorVisible(false);
      loadCategories();
    } catch (e: any) {
      Alert.alert('Save Failed', e.message || 'Could not save category.');
    }
  };

  const handleDelete = (cat: Category) => {
    if (isProtectedCategory(cat)) {
      Alert.alert(
        'Protected Category',
        `"${cat.name}" is used as the default fallback category and cannot be deleted.`
      );
      return;
    }

    const txnCount = cat.usage_count ?? 0;
    const msg =
      txnCount > 0
        ? `Delete "${cat.name}"? ${txnCount} transaction(s) will be reassigned to the default Other category.`
        : `Delete "${cat.name}"? Any subcategories will move up one level.`;

    Alert.alert('Delete Category', msg, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          try {
            deleteCategory(cat.id);
            setEditorVisible(false);
            loadCategories();
          } catch (e: any) {
            Alert.alert('Delete Failed', e.message || 'Could not delete category.');
          }
        },
      },
    ]);
  };

  const renderTreeNode = (node: CategoryTreeNode) => {
    const { category, children, depth } = node;
    const protectedCat = isProtectedCategory(category);

    return (
      <View key={category.id}>
        <TouchableOpacity
          activeOpacity={0.7}
          style={[styles.catCard, { marginLeft: depth * 18 }]}
          onPress={() => openEditModal(category)}>
          <View style={styles.catLeft}>
            <View
              style={[
                styles.catIconBox,
                { backgroundColor: `${category.color || '#ADB5BD'}22` },
              ]}>
              <Text style={styles.catIcon}>{category.icon || '📦'}</Text>
            </View>
            <View style={styles.catInfo}>
              <View style={styles.catNameRow}>
                <Text style={styles.catName} numberOfLines={1}>
                  {category.name}
                </Text>
                {protectedCat && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>Default</Text>
                  </View>
                )}
              </View>
              <Text style={styles.catMeta}>
                {category.usage_count ?? 0} txn{(category.usage_count ?? 0) === 1 ? '' : 's'}
                {category.is_system ? ' • System' : ' • Custom'}
              </Text>
            </View>
          </View>

          <View style={styles.catActions}>
            <TouchableOpacity
              style={styles.subBtn}
              onPress={(e) => {
                e.stopPropagation();
                openCreateModal(category.id);
              }}>
              <Text style={styles.subBtnText}>+ Sub</Text>
            </TouchableOpacity>
            <Text style={styles.chevron}>›</Text>
          </View>
        </TouchableOpacity>

        {children.map(renderTreeNode)}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Categories</Text>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={() => openCreateModal(null)}>
            <Text style={styles.addBtnText}>+ Add</Text>
          </TouchableOpacity>
        </View>

        {/* Filter Bar */}
        <View style={styles.filterBar}>
          {(['all', 'expense', 'income'] as FilterMode[]).map((mode) => (
            <TouchableOpacity
              key={mode}
              style={[styles.filterBtn, filterMode === mode && styles.filterBtnActive]}
              onPress={() => setFilterMode(mode)}>
              <Text
                style={[
                  styles.filterText,
                  filterMode === mode && styles.filterTextActive,
                ]}>
                {mode === 'all' ? 'All' : mode === 'expense' ? 'Expenses' : 'Income'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Category Tree List with Magnetic Overscroll */}
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}>
          {tree.length > 0 ? (
            tree.map(renderTreeNode)
          ) : (
            <Text style={styles.emptyText}>No categories found.</Text>
          )}
        </ScrollView>

        {/* Keyboard-Safe Create / Customize Category Modal with Full Emoji Picker */}
        <KeyboardSheetModal
          visible={editorVisible}
          onClose={() => setEditorVisible(false)}
          maxHeightRatio={0.88}>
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
                <TouchableOpacity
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
                </TouchableOpacity>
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
                <Text
                  style={[
                    styles.parentChipText,
                    parentId === null && styles.parentChipTextActive,
                  ]}>
                  None (Root)
                </Text>
              </TouchableOpacity>
              {typedParentOptions.map((opt) => (
                <TouchableOpacity
                  key={opt.id}
                  style={[
                    styles.parentChip,
                    parentId === opt.id && styles.parentChipActive,
                  ]}
                  onPress={() => setParentId(opt.id)}>
                  <Text
                    style={[
                      styles.parentChipText,
                      parentId === opt.id && styles.parentChipTextActive,
                    ]}>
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
                <TouchableOpacity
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
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setEditorVisible(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
                <Text style={styles.saveBtnText}>
                  {editingCategory ? 'Save Changes' : 'Add Category'}
                </Text>
              </TouchableOpacity>
            </View>

            {editingCategory && (
              <TouchableOpacity
                style={[
                  styles.deleteBtn,
                  isProtectedCategory(editingCategory) && styles.deleteBtnDisabled,
                ]}
                onPress={() => handleDelete(editingCategory)}>
                <Text style={styles.deleteBtnText}>
                  {isProtectedCategory(editingCategory)
                    ? 'Default fallback (cannot delete)'
                    : 'Delete Category'}
                </Text>
              </TouchableOpacity>
            )}
          </MagneticModalScrollView>
        </KeyboardSheetModal>
      </View>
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
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
  },
  addBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  filterBar: {
    flexDirection: 'row',
    backgroundColor: '#E9ECEF',
    borderRadius: 12,
    padding: 3,
    marginBottom: 14,
  },
  filterBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 9,
  },
  filterBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
  },
  filterTextActive: {
    color: '#212529',
  },
  scrollContent: {
    gap: 8,
  },
  catCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  catLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  catIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  catIcon: {
    fontSize: 19,
  },
  catInfo: {
    flex: 1,
  },
  catNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
    flexShrink: 1,
  },
  badge: {
    backgroundColor: '#E9ECEF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#495057',
  },
  catMeta: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 2,
  },
  catActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  subBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 10,
  },
  subBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  chevron: {
    fontSize: 20,
    color: '#ADB5BD',
    fontWeight: '600',
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    marginTop: 40,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 10,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 6,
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
  parentRow: {
    gap: 8,
    paddingVertical: 2,
  },
  kindSwitchRow: {
    flexDirection: 'row',
    backgroundColor: '#E9ECEF',
    borderRadius: 12,
    padding: 3,
    gap: 4,
  },
  kindBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  kindBtnActive: {
    backgroundColor: '#212529',
  },
  kindBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  kindBtnTextActive: {
    color: '#FFFFFF',
  },
  parentChip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    backgroundColor: '#FFFFFF',
  },
  parentChipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  parentChipText: {
    fontSize: 13,
    color: '#495057',
    fontWeight: '500',
  },
  parentChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  colorSwatch: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  colorSwatchActive: {
    borderWidth: 3,
    borderColor: '#212529',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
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
    marginBottom: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FFCDD2',
    backgroundColor: '#FFEBEE',
    alignItems: 'center',
  },
  deleteBtnDisabled: {
    opacity: 0.5,
  },
  deleteBtnText: {
    color: '#C62828',
    fontWeight: '600',
    fontSize: 14,
  },
});
