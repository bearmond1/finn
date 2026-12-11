import React, { useMemo, useRef, useState } from 'react';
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

import { KeyboardSheetModal } from './keyboard-sheet-modal';

interface EmojiPickerProps {
  value: string;
  onChange: (emoji: string) => void;
}

interface EmojiEntry {
  e: string;
  k: string; // space-separated search keywords
}

interface EmojiCategory {
  key: string;
  label: string;
  icon: string;
  items: EmojiEntry[];
}

const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    key: 'finance',
    label: 'Finance & Work',
    icon: '💰',
    items: [
      { e: '💰', k: 'money bag cash income wealth' },
      { e: '💵', k: 'dollar bill cash banknote salary' },
      { e: '💶', k: 'euro bill cash money' },
      { e: '💷', k: 'pound bill cash money' },
      { e: '💴', k: 'yen bill cash money' },
      { e: '🪙', k: 'coin change tip savings' },
      { e: '💳', k: 'credit debit card payment bank' },
      { e: '🏦', k: 'bank savings mortgage loan' },
      { e: '📈', k: 'chart up stocks investment dividend profit' },
      { e: '📉', k: 'chart down loss market expense' },
      { e: '📊', k: 'bar chart analytics budget report' },
      { e: '🧾', k: 'receipt bill invoice tax expense' },
      { e: '💼', k: 'briefcase work job salary business freelance' },
      { e: '💎', k: 'gem diamond luxury crypto asset' },
      { e: '🏧', k: 'atm cash withdraw bank' },
      { e: '💱', k: 'currency exchange forex transfer' },
      { e: '💲', k: 'dollar symbol price cost' },
      { e: '🧮', k: 'abacus accounting tax calculator' },
      { e: '📜', k: 'scroll contract bond legal' },
      { e: '📑', k: 'bookmarks documents tax filing' },
      { e: '🤝', k: 'handshake deal freelance contract bonus' },
      { e: '🏆', k: 'trophy bonus award prize' },
      { e: '🎯', k: 'target goal budget saving' },
      { e: '🛡️', k: 'shield insurance protection security' },
    ],
  },
  {
    key: 'food',
    label: 'Food & Drink',
    icon: '🍔',
    items: [
      { e: '🛒', k: 'shopping cart groceries supermarket market' },
      { e: '🍔', k: 'burger fast food lunch dinner' },
      { e: '🍕', k: 'pizza takeaway slice dinner' },
      { e: '☕', k: 'coffee cafe tea espresso starbucks' },
      { e: '🍽️', k: 'dining restaurant plate fork knife' },
      { e: '🥡', k: 'takeout delivery chinese box' },
      { e: '🥗', k: 'salad healthy bowl lunch' },
      { e: '🍣', k: 'sushi japanese fish dinner' },
      { e: '🍜', k: 'ramen noodles soup pho' },
      { e: '🍝', k: 'pasta spaghetti italian' },
      { e: '🌮', k: 'taco mexican street food' },
      { e: '🌯', k: 'burrito wrap lunch' },
      { e: '🥐', k: 'croissant bakery breakfast bread' },
      { e: '🥖', k: 'baguette bread bakery' },
      { e: '🥯', k: 'bagel breakfast cafe' },
      { e: '🥞', k: 'pancakes breakfast brunch' },
      { e: '🍳', k: 'eggs breakfast cooking' },
      { e: '🥩', k: 'steak meat butcher grill' },
      { e: '🍗', k: 'chicken poultry dinner' },
      { e: '🥪', k: 'sandwich deli lunch' },
      { e: '🍎', k: 'apple fruit produce healthy' },
      { e: '🥑', k: 'avocado produce groceries' },
      { e: '🥦', k: 'broccoli vegetables groceries' },
      { e: '🍓', k: 'strawberry fruit berries' },
      { e: '🍰', k: 'cake dessert pastry birthday' },
      { e: '🧁', k: 'cupcake sweet bakery' },
      { e: '🍦', k: 'ice cream gelato dessert' },
      { e: '🍩', k: 'donut sweet coffee snack' },
      { e: '🍫', k: 'chocolate candy snack' },
      { e: '🧋', k: 'bubble tea boba drink' },
      { e: '🥤', k: 'soda juice soft drink cup' },
      { e: '🍺', k: 'beer pub bar drinks' },
      { e: '🍷', k: 'wine dinner bar bottle' },
      { e: '🍸', k: 'cocktail lounge bar nightlife' },
      { e: '🍾', k: 'champagne celebration party' },
      { e: '🧊', k: 'ice cold drink' },
    ],
  },
  {
    key: 'transport',
    label: 'Transport & Travel',
    icon: '🚗',
    items: [
      { e: '🚗', k: 'car auto driving vehicle' },
      { e: '⛽', k: 'fuel gas station petrol diesel' },
      { e: '🚕', k: 'taxi uber bolt cab rideshare' },
      { e: '🚌', k: 'bus transit commute ticket' },
      { e: '🚇', k: 'metro subway underground train' },
      { e: '🚆', k: 'train rail commute intercity' },
      { e: '🚊', k: 'tram streetcar transit' },
      { e: '✈️', k: 'airplane flight travel airline vacation' },
      { e: '🛫', k: 'departure airport flight' },
      { e: '🧳', k: 'luggage suitcase hotel trip travel' },
      { e: '🏨', k: 'hotel stay booking accommodation' },
      { e: '🚲', k: 'bicycle bike cycling' },
      { e: '🛴', k: 'scooter electric lime' },
      { e: '🏍️', k: 'motorcycle motorbike' },
      { e: '🛵', k: 'moped delivery scooter' },
      { e: '🅿️', k: 'parking garage toll meter' },
      { e: '🛣️', k: 'highway toll road trip' },
      { e: '🔋', k: 'ev battery charging electric' },
      { e: '🛠️', k: 'repair mechanic service garage' },
      { e: '🚢', k: 'ship cruise ferry boat' },
      { e: '⛵', k: 'sailboat yacht sea' },
      { e: '🗺️', k: 'map navigation tour guide' },
      { e: '🏖️', k: 'beach vacation holiday resort' },
      { e: '🏕️', k: 'camping tent outdoors trip' },
    ],
  },
  {
    key: 'home',
    label: 'Home & Utilities',
    icon: '🏠',
    items: [
      { e: '🏠', k: 'house home rent mortgage property' },
      { e: '🏢', k: 'apartment condo building office' },
      { e: '🔑', k: 'key rent lease deposit lock' },
      { e: '💡', k: 'lightbulb utilities electricity power' },
      { e: '⚡', k: 'electricity energy power bill' },
      { e: '💧', k: 'water plumbing utility bill' },
      { e: '🔥', k: 'gas heating warmth utility' },
      { e: '🌐', k: 'internet wifi broadband fiber web' },
      { e: '📱', k: 'phone mobile cellular plan telecom' },
      { e: '📺', k: 'tv cable streaming subscription' },
      { e: '🛋️', k: 'sofa couch furniture living room' },
      { e: '🛏️', k: 'bed bedroom mattress linen' },
      { e: '🪑', k: 'chair desk furniture' },
      { e: '🧹', k: 'broom cleaning housekeeping maid' },
      { e: '🧺', k: 'laundry dry cleaning detergent' },
      { e: '🧻', k: 'paper household supplies' },
      { e: '🧼', k: 'soap toiletries hygiene' },
      { e: '🪴', k: 'plant garden flowers decor' },
      { e: '🔧', k: 'wrench plumbing maintenance hardware' },
      { e: '🔨', k: 'hammer renovation diy tools' },
      { e: '🗑️', k: 'trash waste garbage municipal' },
      { e: '📦', k: 'package box moving storage other' },
      { e: '🔒', k: 'lock alarm home security' },
      { e: '🧯', k: 'safety home maintenance' },
    ],
  },
  {
    key: 'shopping',
    label: 'Shopping & Tech',
    icon: '🛍️',
    items: [
      { e: '🛍️', k: 'shopping bags retail mall store' },
      { e: '👕', k: 'tshirt clothes apparel fashion' },
      { e: '👗', k: 'dress clothes fashion outfit' },
      { e: '👖', k: 'jeans pants clothing' },
      { e: '🧥', k: 'coat jacket winter clothes' },
      { e: '👟', k: 'sneakers shoes footwear running' },
      { e: '👠', k: 'heels shoes fashion' },
      { e: '👜', k: 'handbag purse accessory' },
      { e: '🎒', k: 'backpack school bag gear' },
      { e: '🕶️', k: 'sunglasses eyewear accessories' },
      { e: '⌚', k: 'watch smartwatch accessory' },
      { e: '💍', k: 'ring jewelry gift wedding' },
      { e: '💄', k: 'makeup cosmetics beauty skincare' },
      { e: '🧴', k: 'lotion skincare shampoo personal care' },
      { e: '💻', k: 'laptop computer macbook tech software' },
      { e: '🖥️', k: 'desktop monitor pc workstation' },
      { e: '⌨️', k: 'keyboard accessories electronics' },
      { e: '🎧', k: 'headphones audio airpods music' },
      { e: '📷', k: 'camera photography video gear' },
      { e: '🖨️', k: 'printer office ink paper' },
      { e: '🔌', k: 'plug charger cable electronics' },
      { e: '🎁', k: 'gift present birthday holiday' },
      { e: '🏷️', k: 'tag label sale discount category' },
      { e: '🧸', k: 'teddy toy kids gift' },
    ],
  },
  {
    key: 'health',
    label: 'Health & Sport',
    icon: '🏥',
    items: [
      { e: '🏥', k: 'hospital clinic medical doctor' },
      { e: '💊', k: 'pill pharmacy medicine prescription' },
      { e: '🩺', k: 'stethoscope doctor checkup health' },
      { e: '🦷', k: 'tooth dentist dental care' },
      { e: '👓', k: 'glasses optometrist vision eyes' },
      { e: '🩹', k: 'bandage first aid pharmacy' },
      { e: '🧬', k: 'lab test bloodwork diagnostics' },
      { e: '🏋️', k: 'gym weightlifting fitness workout' },
      { e: '🧘', k: 'yoga pilates meditation wellness' },
      { e: '🏃', k: 'running jogging marathon cardio' },
      { e: '🚴', k: 'cycling spin bike sport' },
      { e: '🏊', k: 'swimming pool spa' },
      { e: '⚽', k: 'soccer football sport club' },
      { e: '🏀', k: 'basketball court sport' },
      { e: '🎾', k: 'tennis padel racquet' },
      { e: '⛷️', k: 'skiing snowboarding winter sport' },
      { e: '💆', k: 'massage spa wellness therapy' },
      { e: '💈', k: 'barber haircut salon grooming' },
      { e: '💅', k: 'nails manicure salon beauty' },
      { e: '🧖', k: 'sauna bathhouse spa relax' },
    ],
  },
  {
    key: 'fun',
    label: 'Leisure & Education',
    icon: '🎉',
    items: [
      { e: '🎉', k: 'party celebration event fun' },
      { e: '🎬', k: 'movies cinema film netflix' },
      { e: '🎵', k: 'music spotify concert audio' },
      { e: '🎤', k: 'karaoke concert live show' },
      { e: '🎮', k: 'gaming video games console steam' },
      { e: '🎲', k: 'board games tabletop hobby' },
      { e: '🎟️', k: 'ticket event theater museum concert' },
      { e: '🎭', k: 'theater comedy drama show' },
      { e: '🎨', k: 'art painting craft museum hobby' },
      { e: '📚', k: 'books reading library course study' },
      { e: '🎓', k: 'graduation tuition university school education' },
      { e: '✏️', k: 'pencil stationery school supplies' },
      { e: '📰', k: 'news magazine substack subscription' },
      { e: '🎳', k: 'bowling arcade night out' },
      { e: '🎪', k: 'festival fair carnival amusement' },
      { e: '🎢', k: 'roller coaster theme park' },
      { e: '📷', k: 'photo hobby memories' },
      { e: '🎸', k: 'guitar instrument music lessons' },
      { e: '🎹', k: 'piano keyboard music' },
      { e: '🧩', k: 'puzzle hobby toys' },
    ],
  },
  {
    key: 'life',
    label: 'Family, Pets & Symbols',
    icon: '🐾',
    items: [
      { e: '🐾', k: 'paw pet dog cat vet food' },
      { e: '🐶', k: 'dog puppy pet vet' },
      { e: '🐱', k: 'cat kitten pet vet' },
      { e: '👶', k: 'baby child daycare kids family' },
      { e: '👨‍👩‍👧', k: 'family household allowances' },
      { e: '❤️', k: 'heart charity donation love partner' },
      { e: '💐', k: 'flowers bouquet date anniversary' },
      { e: '🎂', k: 'birthday cake party celebration' },
      { e: '🎄', k: 'christmas holiday festive gifts' },
      { e: '🎃', k: 'halloween holiday costume' },
      { e: '✉️', k: 'mail postage shipping letter' },
      { e: '☁️', k: 'cloud storage icloud google drive saas' },
      { e: '🤖', k: 'ai subscription bot software tool' },
      { e: '🔄', k: 'recurring subscription repeat cycle' },
      { e: '➕', k: 'plus add extra other income' },
      { e: '⭐', k: 'star favorite special featured' },
      { e: '✨', k: 'sparkles clean magic misc' },
      { e: '🔥', k: 'fire hot streak trend' },
      { e: '📌', k: 'pin saved fixed expense' },
      { e: '🗂️', k: 'folder archive category files' },
      { e: '⚖️', k: 'scales legal lawyer fine fee' },
      { e: '🏛️', k: 'government taxes municipal fee' },
      { e: '🎗️', k: 'charity cause support' },
      { e: '❓', k: 'unknown uncategorized misc' },
    ],
  },
];

export function EmojiPicker({ value, onChange }: EmojiPickerProps) {
  const [visible, setVisible] = useState(false);
  const [search, setSearch] = useState('');
  const [activeCat, setActiveCat] = useState(EMOJI_CATEGORIES[0].key);

  const scrollRef = useRef<any>(null);
  const sectionOffsetsRef = useRef<Record<string, number>>({});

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
      setTimeout(() => {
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
      {/* 1-Click Trigger Button */}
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

      {/* Gboard-Style Categorized Scrollable Emoji Window */}
      <KeyboardSheetModal
        visible={visible}
        onClose={closeModal}
        maxHeightRatio={0.86}
        sheetStyle={styles.modalSheet}>
        {/* Top Header */}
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

        {/* Gboard-Style Quick Category Icon Strip */}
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

        {/* Optional Search Filter (never auto-focused, so keyboard stays down) */}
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
          {search.length > 0 && (
            <TouchableOpacity style={styles.clearBtn} onPress={() => setSearch('')}>
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Scrollable Emoji List */}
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
              <Text style={styles.emptyText}>No emojis matched "{search}".</Text>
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
    maxHeight: 390,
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
