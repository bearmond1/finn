import React, { useMemo, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  buildCategoryPathMap,
  buildCategoryTree,
  CategoryTreeNode,
  filterCategoriesByType,
} from '@/db/categories';
import { Category, TransactionType } from '@/db/types';
import { KeyboardSheetModal } from './keyboard-sheet-modal';
import { MagneticModalScrollView } from './magnetic-modal-scroll-view';
import { SheetHeader } from './ui/sheet-header';

interface CategoryTreeModalProps {
  visible: boolean;
  categories: Category[];
  type: TransactionType | 'all';
  selectedCategoryId?: string | null;
  onSelect: (category: Category) => void;
  onClose: () => void;
  onManage?: () => void;
}

export function CategoryTreeModal({
  visible,
  categories,
  type,
  selectedCategoryId,
  onSelect,
  onClose,
  onManage,
}: CategoryTreeModalProps) {
  const [search, setSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const filtered = useMemo(
    () => (type === 'all' ? categories : filterCategoriesByType(categories, type)),
    [categories, type]
  );

  const tree = useMemo(() => buildCategoryTree(filtered), [filtered]);
  const pathMap = useMemo(() => buildCategoryPathMap(filtered), [filtered]);

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return filtered.filter((c) => {
      const path = (pathMap.get(c.id) || c.name).toLowerCase();
      return c.name.toLowerCase().includes(q) || path.includes(q);
    });
  }, [filtered, pathMap, search]);

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelect = (cat: Category) => {
    setSearch('');
    onSelect(cat);
    onClose();
  };

  const renderNode = (node: CategoryTreeNode) => {
    const { category, children, depth } = node;
    const hasChildren = children.length > 0;
    const isCollapsed = Boolean(collapsedIds[category.id]);
    const isSelected = category.id === selectedCategoryId;

    return (
      <View key={category.id}>
        <View
          style={[
            styles.treeRow,
            { paddingLeft: 14 + depth * 22 },
            isSelected && styles.treeRowSelected,
          ]}>
          {hasChildren ? (
            <TouchableOpacity
              onPress={() => toggleCollapse(category.id)}
              style={styles.expandBtn}
              hitSlop={8}>
              <Text style={styles.expandGlyph}>{isCollapsed ? '▸' : '▾'}</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.leafIndent}>
              {depth > 0 && <Text style={styles.branchGlyph}>└</Text>}
            </View>
          )}

          <TouchableOpacity
            style={styles.rowTapArea}
            onPress={() => handleSelect(category)}>
            <View
              style={[
                styles.colorDot,
                { backgroundColor: category.color || '#ADB5BD' },
              ]}
            />
            <Text style={styles.rowIcon}>{category.icon || '📦'}</Text>
            <Text
              style={[
                styles.rowLabel,
                depth === 0 && styles.rootLabel,
                isSelected && styles.rowLabelSelected,
              ]}
              numberOfLines={1}>
              {category.name}
            </Text>
            {isSelected && <Text style={styles.checkMark}>✓</Text>}
          </TouchableOpacity>
        </View>

        {hasChildren && !isCollapsed && children.map(renderNode)}
      </View>
    );
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.82}>
      <SheetHeader
        title="Choose Category"
        rightAction={
          onManage ? (
            <TouchableOpacity
              hitSlop={8}
              style={styles.manageBtn}
              onPress={() => {
                onClose();
                onManage();
              }}>
              <Text style={styles.manageBtnText}>Customize</Text>
            </TouchableOpacity>
          ) : undefined
        }
        onClose={onClose}
      />

      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search categories..."
          placeholderTextColor="#ADB5BD"
          value={search}
          onChangeText={setSearch}
        />
        {search.length > 0 ? (
          <TouchableOpacity
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear category search"
            style={styles.clearSearchBtn}
            onPress={() => setSearch('')}>
            <Text style={styles.clearSearchText}>✕</Text>
          </TouchableOpacity>
        ) : null}
      </View>

          <MagneticModalScrollView style={styles.list}>
            {search.trim().length > 0 ? (
              searchResults.length > 0 ? (
                searchResults.map((cat) => {
                  const isSelected = cat.id === selectedCategoryId;
                  return (
                    <TouchableOpacity
                      key={cat.id}
                      style={[styles.searchRow, isSelected && styles.treeRowSelected]}
                      onPress={() => handleSelect(cat)}>
                      <Text style={styles.rowIcon}>{cat.icon || '📦'}</Text>
                      <View style={styles.searchTextCol}>
                        <Text
                          style={[
                            styles.rowLabel,
                            isSelected && styles.rowLabelSelected,
                          ]}>
                          {cat.name}
                        </Text>
                        <Text style={styles.pathText}>
                          {pathMap.get(cat.id) || cat.name}
                        </Text>
                      </View>
                      {isSelected && <Text style={styles.checkMark}>✓</Text>}
                    </TouchableOpacity>
                  );
                })
              ) : (
                <Text style={styles.emptyText}>No matching categories.</Text>
              )
            ) : (
              tree.map(renderNode)
            )}
          </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  manageBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  manageBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  closeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#495057',
  },
  searchWrap: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 12,
  },
  searchInput: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingRight: 36,
    paddingVertical: 10,
    fontSize: 14,
    color: '#212529',
  },
  clearSearchBtn: {
    position: 'absolute',
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearSearchText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  list: {
    flexGrow: 0,
  },
  treeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingRight: 12,
    borderRadius: 12,
    marginBottom: 2,
  },
  treeRowSelected: {
    backgroundColor: '#E7F1FF',
  },
  expandBtn: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  expandGlyph: {
    fontSize: 14,
    color: '#6C757D',
  },
  leafIndent: {
    width: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  branchGlyph: {
    fontSize: 13,
    color: '#CED4DA',
  },
  rowTapArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  colorDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  rowIcon: {
    fontSize: 18,
    marginRight: 10,
  },
  rowLabel: {
    flex: 1,
    fontSize: 15,
    color: '#343A40',
  },
  rootLabel: {
    fontWeight: '600',
    color: '#212529',
  },
  rowLabelSelected: {
    fontWeight: '700',
    color: '#007AFF',
  },
  checkMark: {
    fontSize: 16,
    fontWeight: '700',
    color: '#007AFF',
    marginLeft: 8,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginBottom: 4,
  },
  searchTextCol: {
    flex: 1,
  },
  pathText: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 2,
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    paddingVertical: 28,
    fontSize: 14,
  },
});
