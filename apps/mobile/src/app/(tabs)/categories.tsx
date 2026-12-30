import React, { useCallback, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';

import { CategoryEditorModal } from '@/components/categories/category-editor-modal';
import {
  buildCategoryTree,
  type CategoryTreeNode,
  filterCategoriesByType,
  isProtectedCategory,
  listCategories,
} from '@/db/categories';
import type { Category } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';

type FilterMode = 'all' | 'expense' | 'income';

export default function CategoriesScreen() {
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [categories, setCategories] = useState<Category[]>([]);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');

  const [editorVisible, setEditorVisible] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [presetParentId, setPresetParentId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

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

  const openCreateModal = (parentId: string | null = null) => {
    setEditingCategory(null);
    setPresetParentId(parentId);
    setEditorVisible(true);
  };

  const openEditModal = (cat: Category) => {
    setEditingCategory(cat);
    setPresetParentId(null);
    setEditorVisible(true);
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTreeNode = (node: CategoryTreeNode) => {
    const { category, children, depth } = node;
    const protectedCat = isProtectedCategory(category);
    const hasChildren = children.length > 0;
    const isCollapsed = Boolean(collapsedIds[category.id]);
    const cappedIndent = Math.min(depth, 3) * 16;

    return (
      <View key={category.id}>
        <Pressable
          style={({ pressed }) => [
            styles.catCard,
            { marginLeft: cappedIndent },
            pressed && styles.pressed,
          ]}
          onPress={() => openEditModal(category)}>
          <View style={styles.catLeft}>
            {hasChildren ? (
              <TouchableOpacity
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={isCollapsed ? 'Expand subcategories' : 'Collapse subcategories'}
                style={styles.collapseBtn}
                onPress={(e) => {
                  e.stopPropagation();
                  toggleCollapse(category.id);
                }}>
                <Text style={styles.collapseGlyph}>{isCollapsed ? '▸' : '▾'}</Text>
              </TouchableOpacity>
            ) : null}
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
                {depth > 3 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>L{depth + 1}</Text>
                  </View>
                ) : null}
                {protectedCat ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>Default</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.catMeta}>
                {category.usage_count ?? 0} txn{(category.usage_count ?? 0) === 1 ? '' : 's'}
                {hasChildren ? ` • ${children.length} sub` : ''}
                {category.is_system ? ' • System' : ' • Custom'}
              </Text>
            </View>
          </View>

          <View style={styles.catActions}>
            <TouchableOpacity
              hitSlop={6}
              style={styles.subBtn}
              onPress={(e) => {
                e.stopPropagation();
                openCreateModal(category.id);
              }}>
              <Text style={styles.subBtnText}>+ Sub</Text>
            </TouchableOpacity>
            <Text style={styles.chevron}>›</Text>
          </View>
        </Pressable>

        {hasChildren && !isCollapsed ? children.map(renderTreeNode) : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Categories</Text>
          <Pressable style={styles.addBtn} onPress={() => openCreateModal(null)}>
            <Text style={styles.addBtnText}>+ Add</Text>
          </Pressable>
        </View>

        <View style={styles.filterBar}>
          {(['all', 'expense', 'income'] as FilterMode[]).map((mode) => (
            <Pressable
              key={mode}
              style={[styles.filterBtn, filterMode === mode && styles.filterBtnActive]}
              onPress={() => setFilterMode(mode)}>
              <Text style={[styles.filterText, filterMode === mode && styles.filterTextActive]}>
                {mode === 'all' ? 'All' : mode === 'expense' ? 'Expenses' : 'Income'}
              </Text>
            </Pressable>
          ))}
        </View>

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

        <CategoryEditorModal
          visible={editorVisible}
          categories={categories}
          editingCategory={editingCategory}
          presetParentId={presetParentId}
          defaultKind={filterMode === 'income' ? 'income' : 'expense'}
          onSaved={loadCategories}
          onClose={() => setEditorVisible(false)}
        />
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
    borderRadius: 10,
    alignItems: 'center',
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
    fontWeight: '700',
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
    marginBottom: 8,
  },
  pressed: {
    opacity: 0.75,
  },
  catLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 8,
  },
  collapseBtn: {
    width: 24,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapseGlyph: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
  catIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catIcon: {
    fontSize: 20,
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
    fontWeight: '700',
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
    fontWeight: '700',
    color: '#6C757D',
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
    marginLeft: 8,
  },
  subBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
  },
  subBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#007AFF',
  },
  chevron: {
    fontSize: 20,
    color: '#ADB5BD',
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    paddingVertical: 36,
    fontSize: 14,
  },
});
