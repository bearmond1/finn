import React, { ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  NativeScrollEvent,
  NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { EMOJI_CATEGORIES } from '@/constants/emojis';
import { KeyboardSheetModal } from './keyboard-sheet-modal';

interface EmojiPickerProps {
  value: string;
  onChange: (emoji: string) => void;
}

export function EmojiPicker({ value, onChange }: EmojiPickerProps) {
  const [visible, setVisible] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState(EMOJI_CATEGORIES[0].key);

  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const sectionOffsetsRef = useRef<Record<string, number>>({});
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const openModal = () => {
    Keyboard.dismiss();
    setSearch('');
    setVisible(true);
  };

  const closeModal = () => {
    setVisible(false);
    setSearch('');
  };

  const handlePickEmoji = (emoji: string) => {
    onChange(emoji);
    closeModal();
  };

  const filteredResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const seen = new Set<string>();
    const matches: string[] = [];
    for (const cat of EMOJI_CATEGORIES) {
      const catMatch = cat.label.toLowerCase().includes(q);
      for (const item of cat.items) {
        if (!seen.has(item.e) && (catMatch || item.k.includes(q) || item.e.includes(q))) {
          seen.add(item.e);
          matches.push(item.e);
        }
      }
    }
    return matches;
  }, [search]);

  const jumpToCategory = (catKey: string) => {
    setActiveCat(catKey);
    if (search.trim()) {
      setSearch('');
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        const y = sectionOffsetsRef.current[catKey] ?? 0;
        scrollRef.current?.scrollTo({ y, animated: true });
      }, 40);
      return;
    }
    const y = sectionOffsetsRef.current[catKey] ?? 0;
    scrollRef.current?.scrollTo({ y, animated: true });
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (search.trim()) return;
    const y = e.nativeEvent.contentOffset.y + 28;
    let current = EMOJI_CATEGORIES[0].key;
    for (const cat of EMOJI_CATEGORIES) {
      const offset = sectionOffsetsRef.current[cat.key];
      if (offset !== undefined && y >= offset) {
        current = cat.key;
      }
    }
    if (current !== activeCat) {
      setActiveCat(current);
    }
  };

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.75}
        style={styles.triggerBtn}
        onPress={openModal}
        accessibilityRole="button"
        accessibilityLabel="Pick emoji icon">
        <View style={styles.triggerBadge}>
          <Text style={styles.triggerEmoji}>{value || '🏷️'}</Text>
        </View>
        <View style={styles.triggerTextCol}>
          <Text style={styles.triggerTitle}>Tap to choose emoji</Text>
          <Text style={styles.triggerSub}>Opens emoji list in 1 tap</Text>
        </View>
        <Text style={styles.triggerChevron}>▾</Text>
      </TouchableOpacity>

      <KeyboardSheetModal
        visible={visible}
        onClose={closeModal}
        maxHeightRatio={0.84}
        fillHeight
        sheetStyle={styles.modalSheet}>
        <View style={styles.modalHeader}>
          <View style={styles.modalTitleRow}>
            <View style={styles.currentPreview}>
              <Text style={styles.currentPreviewEmoji}>{value || '🏷️'}</Text>
            </View>
            <Text style={styles.modalTitle}>Choose Emoji</Text>
          </View>
          <TouchableOpacity onPress={closeModal} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.categoryBar}>
          {EMOJI_CATEGORIES.map((cat) => {
            const isActive = !search.trim() && activeCat === cat.key;
            return (
              <TouchableOpacity
                key={cat.key}
                style={[styles.catTab, isActive && styles.catTabActive]}
                onPress={() => jumpToCategory(cat.key)}
                accessibilityLabel={cat.label}>
                <Text style={styles.catTabIcon}>{cat.icon}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            placeholder="Search emojis (e.g. coffee, rent, salary, car)..."
            placeholderTextColor="#ADB5BD"
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
          />
          {search.length > 0 ? (
            <TouchableOpacity style={styles.clearBtn} onPress={() => setSearch('')}>
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.emojiScroll}
          contentContainerStyle={styles.emojiScrollContent}
          keyboardShouldPersistTaps="handled"
          onScroll={handleScroll}
          scrollEventThrottle={32}
          showsVerticalScrollIndicator>
          {filteredResults ? (
            filteredResults.length > 0 ? (
              <View style={styles.grid}>
                {filteredResults.map((em) => (
                  <TouchableOpacity
                    key={em}
                    style={[styles.cell, value === em && styles.cellActive]}
                    onPress={() => handlePickEmoji(em)}>
                    <Text style={styles.cellEmoji}>{em}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : (
              <Text style={styles.emptyText}>No emojis matched &ldquo;{search}&rdquo;.</Text>
            )
          ) : (
            EMOJI_CATEGORIES.map((cat) => (
              <View
                key={cat.key}
                style={styles.sectionBlock}
                onLayout={(e) => {
                  sectionOffsetsRef.current[cat.key] = e.nativeEvent.layout.y;
                }}>
                <Text style={styles.sectionHeader}>{cat.label}</Text>
                <View style={styles.grid}>
                  {cat.items.map((item, idx) => (
                    <TouchableOpacity
                      key={`${cat.key}-${item.e}-${idx}`}
                      style={[styles.cell, value === item.e && styles.cellActive]}
                      onPress={() => handlePickEmoji(item.e)}>
                      <Text style={styles.cellEmoji}>{item.e}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            ))
          )}
        </ScrollView>
      </KeyboardSheetModal>
    </>
  );
}

const styles = StyleSheet.create({
  triggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 12,
  },
  triggerBadge: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  triggerEmoji: {
    fontSize: 25,
  },
  triggerTextCol: {
    flex: 1,
  },
  triggerTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  triggerSub: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 1,
  },
  triggerChevron: {
    fontSize: 16,
    color: '#6C757D',
    paddingHorizontal: 4,
  },
  modalSheet: {
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 18,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  currentPreview: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currentPreviewEmoji: {
    fontSize: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
  },
  closeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  categoryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#F1F3F5',
    borderRadius: 14,
    padding: 4,
    marginBottom: 10,
  },
  catTab: {
    flex: 1,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catTabActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  catTabIcon: {
    fontSize: 18,
  },
  searchRow: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 10,
  },
  searchInput: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingRight: 34,
    paddingVertical: 9,
    fontSize: 14,
    color: '#212529',
  },
  clearBtn: {
    position: 'absolute',
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  emojiScroll: {
    flex: 1,
  },
  emojiScrollContent: {
    paddingBottom: 24,
    gap: 14,
  },
  sectionBlock: {
    gap: 6,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginLeft: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  cell: {
    width: '12.5%',
    minWidth: 40,
    maxWidth: 46,
    height: 44,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8F9FA',
  },
  cellActive: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1.5,
    borderColor: '#007AFF',
  },
  cellEmoji: {
    fontSize: 24,
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    paddingVertical: 32,
    fontSize: 14,
  },
});
