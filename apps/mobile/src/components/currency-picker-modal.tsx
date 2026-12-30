import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  PanResponder,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  CURRENCIES,
  CurrencyInfo,
  deduceSuggestedCurrencies,
} from '@/constants/currencies';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { KeyboardSheetModal } from './keyboard-sheet-modal';
import { SheetHeader } from './ui/sheet-header';

interface CurrencyPickerModalProps {
  visible: boolean;
  selectedCurrency?: string;
  existingCurrencies?: string[];
  isoCountryCode?: string | null;
  title?: string;
  onSelect: (currencyCode: string) => void;
  onClose: () => void;
}

type ListRow =
  | { kind: 'header'; key: string; title: string }
  | { kind: 'item'; key: string; currency: CurrencyInfo; reason?: string };

const ROW_HEIGHT = 54;

export function CurrencyPickerModal({
  visible,
  selectedCurrency,
  existingCurrencies,
  isoCountryCode,
  title = 'Choose Currency',
  onSelect,
  onClose,
}: CurrencyPickerModalProps) {
  const [search, setSearch] = useState('');
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const magnetic = useMagneticScroll<FlatList<ListRow>>();
  const flatListRef = magnetic.scrollRef;
  const railHeightRef = useRef<number>(1);
  const railTopYRef = useRef<number>(0);

  const suggested = useMemo(
    () =>
      deduceSuggestedCurrencies({
        existingCurrencies,
        isoCountryCode,
      }),
    [existingCurrencies, isoCountryCode]
  );

  const { rows, letterToIndex, letters } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: ListRow[] = [];
    const letterMap: Record<string, number> = {};

    if (q) {
      const matched = CURRENCIES.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.symbol.toLowerCase().includes(q)
      );
      for (const c of matched) {
        out.push({ kind: 'item', key: `search-${c.code}`, currency: c });
      }
      return { rows: out, letterToIndex: letterMap, letters: [] as string[] };
    }

    if (suggested.length > 0) {
      out.push({ kind: 'header', key: 'hdr-suggested', title: 'Suggested' });
      for (const s of suggested) {
        out.push({
          kind: 'item',
          key: `sug-${s.currency.code}`,
          currency: s.currency,
          reason: s.reason,
        });
      }
    }

    out.push({ kind: 'header', key: 'hdr-all', title: 'All Currencies (A–Z)' });
    const letterList: string[] = [];
    for (const c of CURRENCIES) {
      const first = c.code[0].toUpperCase();
      if (letterMap[first] === undefined) {
        letterMap[first] = out.length;
        letterList.push(first);
      }
      out.push({ kind: 'item', key: `all-${c.code}`, currency: c });
    }

    return { rows: out, letterToIndex: letterMap, letters: letterList };
  }, [search, suggested]);

  const jumpToLetter = useCallback(
    (letter: string) => {
      const idx = letterToIndex[letter];
      if (idx === undefined) return;
      setActiveLetter(letter);
      flatListRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0 });
    },
    [flatListRef, letterToIndex]
  );

  const lettersRef = useRef(letters);
  const jumpToLetterRef = useRef(jumpToLetter);
  const activeLetterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    lettersRef.current = letters;
    jumpToLetterRef.current = jumpToLetter;
  }, [letters, jumpToLetter]);

  useEffect(() => {
    return () => {
      if (activeLetterTimerRef.current) clearTimeout(activeLetterTimerRef.current);
    };
  }, []);

  const scheduleClearActiveLetter = useCallback(() => {
    if (activeLetterTimerRef.current) clearTimeout(activeLetterTimerRef.current);
    activeLetterTimerRef.current = setTimeout(() => setActiveLetter(null), 500);
  }, []);

  const [railPanResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const list = lettersRef.current;
        if (list.length === 0) return;
        const relY = evt.nativeEvent.pageY - railTopYRef.current;
        const ratio = Math.max(0, Math.min(0.999, relY / Math.max(1, railHeightRef.current)));
        const idx = Math.floor(ratio * list.length);
        jumpToLetterRef.current(list[idx]);
      },
      onPanResponderMove: (evt) => {
        const list = lettersRef.current;
        if (list.length === 0) return;
        const relY = evt.nativeEvent.pageY - railTopYRef.current;
        const ratio = Math.max(0, Math.min(0.999, relY / Math.max(1, railHeightRef.current)));
        const idx = Math.floor(ratio * list.length);
        jumpToLetterRef.current(list[idx]);
      },
      onPanResponderRelease: () => {
        if (activeLetterTimerRef.current) clearTimeout(activeLetterTimerRef.current);
        activeLetterTimerRef.current = setTimeout(() => setActiveLetter(null), 500);
      },
      onPanResponderTerminate: () => {
        if (activeLetterTimerRef.current) clearTimeout(activeLetterTimerRef.current);
        setActiveLetter(null);
      },
    })
  );

  const handleChoose = (code: string) => {
    setSearch('');
    setActiveLetter(null);
    onSelect(code);
    onClose();
  };

  const railRef = useRef<ComponentRef<typeof View>>(null);

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.86} fillHeight>
      <SheetHeader title={title} onClose={onClose} />

      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search currency (e.g. USD, Euro, Dram)..."
          placeholderTextColor="#ADB5BD"
          value={search}
          onChangeText={setSearch}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {search.length > 0 ? (
          <TouchableOpacity
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Clear currency search"
            style={styles.clearSearchBtn}
            onPress={() => setSearch('')}>
            <Text style={styles.clearSearchText}>✕</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.listArea}>
        <FlatList
          ref={flatListRef}
          {...magnetic.scrollProps}
          data={rows}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          style={styles.flatList}
          contentContainerStyle={{ paddingBottom: magnetic.spacerHeight }}
          getItemLayout={(_data, index) => ({
            length: ROW_HEIGHT,
            offset: ROW_HEIGHT * index,
            index,
          })}
          onScrollToIndexFailed={(info) => {
            flatListRef.current?.scrollToOffset({
              offset: info.index * ROW_HEIGHT,
              animated: false,
            });
          }}
          renderItem={({ item }) => {
            if (item.kind === 'header') {
              return (
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionHeaderText}>{item.title}</Text>
                </View>
              );
            }
            const isSelected =
              selectedCurrency?.toUpperCase() === item.currency.code.toUpperCase();
            return (
              <TouchableOpacity
                style={[styles.currencyRow, isSelected && styles.currencyRowSelected]}
                onPress={() => handleChoose(item.currency.code)}>
                <View style={styles.symbolBox}>
                  <Text style={styles.symbolText} numberOfLines={1}>
                    {item.currency.symbol}
                  </Text>
                </View>
                <View style={styles.infoCol}>
                  <View style={styles.codeRow}>
                    <Text
                      style={[
                        styles.codeText,
                        isSelected && styles.codeTextSelected,
                      ]}>
                      {item.currency.code}
                    </Text>
                    {item.reason ? (
                      <View style={styles.reasonBadge}>
                        <Text style={styles.reasonText}>{item.reason}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.nameText} numberOfLines={1}>
                    {item.currency.name}
                  </Text>
                </View>
                {isSelected && <Text style={styles.check}>✓</Text>}
              </TouchableOpacity>
            );
          }}
          ListEmptyComponent={
            <Text style={styles.emptyText}>No matching currencies.</Text>
          }
        />

        {/* Alphabetical A–Z Shortcut Rail on the right */}
        {letters.length > 0 && (
          <View
            ref={railRef}
            style={styles.alphaRail}
            onLayout={() => {
              railRef.current?.measureInWindow((_x: number, y: number, _w: number, h: number) => {
                railTopYRef.current = y;
                railHeightRef.current = h;
              });
            }}
            {...railPanResponder.panHandlers}>
            {letters.map((letter) => (
              <TouchableOpacity
                key={letter}
                hitSlop={{ left: 10, right: 8, top: 3, bottom: 3 }}
                style={styles.alphaCell}
                onPress={() => {
                  jumpToLetter(letter);
                  scheduleClearActiveLetter();
                }}>
                <Text
                  style={[
                    styles.alphaText,
                    activeLetter === letter && styles.alphaTextActive,
                  ]}>
                  {letter}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        {activeLetter ? (
          <View style={styles.letterOverlay} pointerEvents="none">
            <Text style={styles.letterOverlayText}>{activeLetter}</Text>
          </View>
        ) : null}
      </View>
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
  closeBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#007AFF',
  },
  searchWrap: {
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
  listArea: {
    flex: 1,
    flexDirection: 'row',
    position: 'relative',
  },
  flatList: {
    flex: 1,
  },
  sectionHeader: {
    height: ROW_HEIGHT,
    justifyContent: 'flex-end',
    paddingBottom: 8,
    paddingHorizontal: 4,
  },
  sectionHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  currencyRow: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    borderRadius: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F8F9FA',
  },
  currencyRowSelected: {
    backgroundColor: '#E7F1FF',
  },
  symbolBox: {
    width: 38,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  symbolText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  infoCol: {
    flex: 1,
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  codeText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  codeTextSelected: {
    color: '#007AFF',
  },
  reasonBadge: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  reasonText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#2E7D32',
  },
  nameText: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 1,
  },
  check: {
    fontSize: 16,
    fontWeight: '700',
    color: '#007AFF',
    marginLeft: 8,
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    paddingVertical: 28,
    fontSize: 14,
  },
  alphaRail: {
    width: 28,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
    marginLeft: 4,
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
  },
  alphaCell: {
    flex: 1,
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alphaText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#007AFF',
  },
  alphaTextActive: {
    fontSize: 12,
    color: '#212529',
  },
  letterOverlay: {
    position: 'absolute',
    right: 36,
    top: '42%',
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(33, 37, 41, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  letterOverlayText: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '700',
  },
});
