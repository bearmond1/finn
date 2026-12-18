import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  KeyboardAvoidingView,
  PanResponder,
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
import { DateTimePickerModal, DateTimeValue } from '@/components/date-time-picker-modal';
import {
  buildCategoryPathMap,
  createTransaction,
  filterCategoriesByType,
  getCurrentDateString,
  getCurrentTimeString,
  getDefaultCategory,
  getLastActiveAccount,
  getMedianAccountFromTransactions,
  getSystemTimezoneString,
  guessCategoryByAmount,
  guessFromAccount,
  isLocationGuessEnabled,
  listAccounts,
  listCategories,
  listTopUsedCategories,
  MIN_LOCATION_GUESS_MATCHES,
  updateTransaction,
} from '@/db/repo';
import { Account, Category, TransactionType } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { isPrefilledZero } from '@/utils/format';
import {
  captureCurrentLocationFast,
  getLocationSnapshot,
  NEARBY_RADIUS_METERS,
  refreshLocationAndGuess,
  useLocationSnapshot,
} from '@/services/location';
import { formatMoney } from '@/utils/format';

const SWIPE_SAVE_THRESHOLD = -80;

/**
 * Module-level draft state so picked transaction type (e.g. INCOME), category,
 * account, and typed fields survive tab switches and stack screen navigation
 * even if Expo Router unmounts/remounts the screen before save.
 */
interface AddScreenDraft {
  initialized: boolean;
  lastParamAccountId?: string;
  type: TransactionType;
  amountStr: string;
  payee: string;
  note: string;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  customDateTime: DateTimeValue | null;
  guessHint: string | null;
  accountManuallyPicked: boolean;
  typeManuallyPicked: boolean;
  categoryManuallyPicked: boolean;
}

const INITIAL_DRAFT: AddScreenDraft = {
  initialized: false,
  lastParamAccountId: undefined,
  type: 'expense',
  amountStr: '',
  payee: '',
  note: '',
  accountId: null,
  toAccountId: null,
  categoryId: null,
  customDateTime: null,
  guessHint: null,
  accountManuallyPicked: false,
  typeManuallyPicked: false,
  categoryManuallyPicked: false,
};

let savedDraft: AddScreenDraft = { ...INITIAL_DRAFT };

export default function AddTransactionScreen() {
  const params = useLocalSearchParams<{ accountId?: string }>();
  const amountInputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [type, setTypeState] = useState<TransactionType>(savedDraft.type);
  const typeRef = useRef<TransactionType>(savedDraft.type);

  const [amountStr, setAmountStrState] = useState(savedDraft.amountStr);
  const [payee, setPayeeState] = useState(savedDraft.payee);
  const [note, setNoteState] = useState(savedDraft.note);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccount, setSelectedAccountState] = useState<Account | null>(null);
  const selectedAccountRef = useRef<Account | null>(null);
  const [toAccount, setToAccountState] = useState<Account | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [topCategories, setTopCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategoryState] = useState<Category | null>(null);
  const selectedCategoryRef = useRef<Category | null>(null);

  const [treeModalVisible, setTreeModalVisible] = useState(false);
  const [guessHint, setGuessHintState] = useState<string | null>(savedDraft.guessHint);
  const [locationGuessOn, setLocationGuessOn] = useState(true);

  const accountManuallyPickedRef = useRef(savedDraft.accountManuallyPicked);
  const typeManuallyPickedRef = useRef(savedDraft.typeManuallyPicked);
  const categoryManuallyPickedRef = useRef(savedDraft.categoryManuallyPicked);
  const lastAmountGuessedRef = useRef<string>('');
  const lastAppliedLocTsRef = useRef<number | null>(null);

  const setType = useCallback((next: TransactionType) => {
    typeRef.current = next;
    savedDraft.type = next;
    setTypeState(next);
  }, []);

  const setAmountStr = useCallback((next: string) => {
    savedDraft.amountStr = next;
    setAmountStrState(next);
  }, []);

  const setPayee = useCallback((next: string) => {
    savedDraft.payee = next;
    setPayeeState(next);
  }, []);

  const setNote = useCallback((next: string) => {
    savedDraft.note = next;
    setNoteState(next);
  }, []);

  const setSelectedAccount = useCallback((acc: Account | null) => {
    selectedAccountRef.current = acc;
    savedDraft.accountId = acc ? acc.id : null;
    setSelectedAccountState(acc);
  }, []);

  const setToAccount = useCallback((acc: Account | null) => {
    savedDraft.toAccountId = acc ? acc.id : null;
    setToAccountState(acc);
  }, []);

  const setSelectedCategory = useCallback((cat: Category | null) => {
    selectedCategoryRef.current = cat;
    savedDraft.categoryId = cat ? cat.id : null;
    setSelectedCategoryState(cat);
  }, []);

  const setGuessHint = useCallback((hint: string | null) => {
    savedDraft.guessHint = hint;
    setGuessHintState(hint);
  }, []);

  const swipeX = useRef(new Animated.Value(0)).current;
  const [swipeReady, setSwipeReady] = useState(false);

  const [currentTime, setCurrentTime] = useState({
    date: getCurrentDateString(),
    time: getCurrentTimeString(),
    tz: getSystemTimezoneString(),
  });
  const [customDateTime, setCustomDateTimeState] = useState<DateTimeValue | null>(
    savedDraft.customDateTime
  );
  const setCustomDateTime = useCallback((val: DateTimeValue | null) => {
    savedDraft.customDateTime = val;
    setCustomDateTimeState(val);
  }, []);
  const [dateTimeModalVisible, setDateTimeModalVisible] = useState(false);

  const parsedAmount = useMemo(() => {
    const val = parseFloat(amountStr.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : null;
  }, [amountStr]);

  const hasValidAmountRef = useRef(false);
  hasValidAmountRef.current = parsedAmount !== null;

  /**
   * Picks best suggested category strictly matching `targetType` for `acc`.
   */
  const pickSuggestedCategoryForType = useCallback(
    (
      acc: Account | null,
      targetType: TransactionType,
      allCats: Category[],
      preferLocation: boolean
    ): { category: Category | null; hint: string | null } => {
      if (targetType === 'transfer') {
        return { category: null, hint: null };
      }

      const validForType = filterCategoriesByType(allCats, targetType);
      const validIds = new Set(validForType.map((c) => c.id));

      const snap = getLocationSnapshot();
      const locGuessEnabled = isLocationGuessEnabled();
      if (
        preferLocation &&
        locGuessEnabled &&
        snap.guess &&
        snap.guess.matchCount >= MIN_LOCATION_GUESS_MATCHES &&
        snap.guess.type === targetType &&
        snap.guess.categoryId &&
        validIds.has(snap.guess.categoryId) &&
        (!acc || !snap.guess.accountId || snap.guess.accountId === acc.id)
      ) {
        const matched = validForType.find((c) => c.id === snap.guess?.categoryId) || null;
        if (matched) {
          return {
            category: matched,
            hint: `Preset from ${snap.guess.matchCount} nearby (≤${NEARBY_RADIUS_METERS}m)`,
          };
        }
      }

      if (acc) {
        const accGuess = guessFromAccount(acc.id, targetType);
        if (accGuess.matchCount > 0 && accGuess.categoryId && validIds.has(accGuess.categoryId)) {
          const matched = validForType.find((c) => c.id === accGuess.categoryId) || null;
          if (matched) {
            return {
              category: matched,
              hint: `Typical ${targetType} for ${acc.name}`,
            };
          }
        }
      }

      const topForType = listTopUsedCategories(targetType, 8);
      const topUsedWithHistory = topForType.find((c) => (c.usage_count ?? 0) > 0);
      if (topUsedWithHistory) {
        return { category: topUsedWithHistory, hint: null };
      }

      const def = getDefaultCategory(targetType);
      if (def && validIds.has(def.id)) {
        return { category: def, hint: null };
      }
      const leafFallback = validForType.find((c) => c.parent_id !== null) || validForType[0] || null;
      return { category: leafFallback, hint: null };
    },
    []
  );

  /**
   * Stable callback (never depends on `type` state) so changing type never
   * recreates `loadOnFocus` or re-triggers `useFocusEffect`.
   */
  const applyAccountAndTypeGuesses = useCallback(
    (
      acc: Account | null,
      allCats: Category[],
      opts?: { preferLocation?: boolean }
    ) => {
      if (!acc) return;
      const snap = getLocationSnapshot();
      const locGuessEnabled = isLocationGuessEnabled();
      const locGuess =
        opts?.preferLocation &&
        locGuessEnabled &&
        snap.guess &&
        snap.guess.matchCount >= MIN_LOCATION_GUESS_MATCHES
          ? snap.guess
          : null;

      let nextType: TransactionType = typeRef.current;

      if (!typeManuallyPickedRef.current) {
        if (locGuess && (!locGuess.accountId || locGuess.accountId === acc.id) && locGuess.type) {
          nextType = locGuess.type;
        } else {
          const accGuess = guessFromAccount(acc.id);
          if (accGuess.matchCount > 0 && accGuess.type) {
            nextType = accGuess.type;
          } else {
            nextType = 'expense';
          }
        }
      }

      setType(nextType);
      setTopCategories(listTopUsedCategories(nextType, 8));

      if (!categoryManuallyPickedRef.current) {
        const { category, hint } = pickSuggestedCategoryForType(
          acc,
          nextType,
          allCats,
          Boolean(opts?.preferLocation)
        );
        setSelectedCategory(category);
        setGuessHint(hint);
      } else {
        // Ensure manually picked category still belongs to nextType
        const validForType = filterCategoriesByType(allCats, nextType);
        const currentCat = selectedCategoryRef.current;
        if (!currentCat || !validForType.some((c) => c.id === currentCat.id)) {
          const { category, hint } = pickSuggestedCategoryForType(
            acc,
            nextType,
            allCats,
            Boolean(opts?.preferLocation)
          );
          setSelectedCategory(category);
          setGuessHint(hint);
        }
      }
    },
    [pickSuggestedCategoryForType, setGuessHint, setSelectedCategory, setType]
  );

  const syncScreenDataOnFocus = useCallback(() => {
    try {
      const accs = listAccounts();
      setAccounts(accs);

      const allCats = listCategories();
      setCategories(allCats);

      const locGuessEnabled = isLocationGuessEnabled();
      setLocationGuessOn(locGuessEnabled);

      const paramAccountId = params.accountId ? String(params.accountId) : undefined;
      const routeAccountChanged =
        Boolean(paramAccountId) && paramAccountId !== savedDraft.lastParamAccountId;

      // Preserve existing draft (including picked INCOME type & category) when navigating back!
      if (savedDraft.initialized && !routeAccountChanged) {
        const preservedType = savedDraft.type;
        setType(preservedType);
        setTopCategories(listTopUsedCategories(preservedType, 8));

        const existingAcc =
          (savedDraft.accountId ? accs.find((a) => a.id === savedDraft.accountId) : null) ||
          getLastActiveAccount() ||
          (accs[0] ?? null);
        setSelectedAccount(existingAcc);

        if (preservedType === 'transfer') {
          const existingTo =
            (savedDraft.toAccountId ? accs.find((a) => a.id === savedDraft.toAccountId) : null) ||
            (existingAcc
              ? accs.find((a) => a.id !== existingAcc.id && a.currency === existingAcc.currency) ||
                null
              : null);
          setToAccount(existingTo);
        } else {
          const validCats = filterCategoriesByType(allCats, preservedType);
          const existingCat = savedDraft.categoryId
            ? validCats.find((c) => c.id === savedDraft.categoryId) || null
            : null;
          if (existingCat) {
            setSelectedCategory(existingCat);
          } else {
            const { category, hint } = pickSuggestedCategoryForType(
              existingAcc,
              preservedType,
              allCats,
              false
            );
            setSelectedCategory(category);
            setGuessHint(hint);
          }
        }
        return;
      }

      // Fresh draft initialization (first visit, after saving, or explicit accountId route param)
      savedDraft.initialized = true;
      savedDraft.lastParamAccountId = paramAccountId;

      const snap = getLocationSnapshot();
      const paramAcc = paramAccountId
        ? accs.find((a) => a.id === paramAccountId) || null
        : null;
      if (paramAcc) {
        accountManuallyPickedRef.current = true;
        savedDraft.accountManuallyPicked = true;
      }

      const hasValidLocGuess =
        locGuessEnabled &&
        Boolean(snap.guess) &&
        (snap.guess?.matchCount ?? 0) >= MIN_LOCATION_GUESS_MATCHES;
      const guessedAcc =
        !paramAcc && hasValidLocGuess && snap.guess?.accountId
          ? accs.find((a) => a.id === snap.guess?.accountId) || null
          : null;

      const medianAcc = !paramAcc && !guessedAcc ? getMedianAccountFromTransactions() : null;
      const resolvedAcc =
        paramAcc ||
        guessedAcc ||
        (medianAcc ? accs.find((a) => a.id === medianAcc.id) || medianAcc : null) ||
        getLastActiveAccount() ||
        (accs.length > 0 ? accs[0] : null);

      setSelectedAccount(resolvedAcc);
      applyAccountAndTypeGuesses(resolvedAcc, allCats, {
        preferLocation: !paramAcc && hasValidLocGuess,
      });
    } catch (e) {
      console.error('Error loading add txn dependencies:', e);
    }
  }, [
    applyAccountAndTypeGuesses,
    params.accountId,
    pickSuggestedCategoryForType,
    setGuessHint,
    setSelectedAccount,
    setSelectedCategory,
    setToAccount,
    setType,
  ]);

  // Apply fresh 20m location guess ONLY when a new GPS timestamp arrives and user hasn't manually picked type/account
  useEffect(() => {
    const guess = loc.guess;
    if (
      !loc.updatedAt ||
      lastAppliedLocTsRef.current === loc.updatedAt ||
      !isLocationGuessEnabled() ||
      !guess ||
      guess.matchCount < MIN_LOCATION_GUESS_MATCHES ||
      accounts.length === 0 ||
      categories.length === 0
    ) {
      return;
    }
    lastAppliedLocTsRef.current = loc.updatedAt;

    if (
      typeManuallyPickedRef.current &&
      accountManuallyPickedRef.current &&
      categoryManuallyPickedRef.current
    ) {
      return;
    }

    let targetAcc = selectedAccountRef.current;
    if (!params.accountId && !accountManuallyPickedRef.current && guess.accountId) {
      const matchAcc = accounts.find((a) => a.id === guess.accountId);
      if (matchAcc) {
        targetAcc = matchAcc;
        setSelectedAccount(matchAcc);
      }
    }

    if (parsedAmount === null && targetAcc && !typeManuallyPickedRef.current) {
      applyAccountAndTypeGuesses(targetAcc, categories, { preferLocation: !params.accountId });
    }
  }, [
    loc.guess,
    loc.updatedAt,
    accounts,
    categories,
    params.accountId,
    parsedAmount,
    applyAccountAndTypeGuesses,
    setSelectedAccount,
  ]);

  // Guess category (strictly respecting locked type!) when an amount is typed
  useEffect(() => {
    if (!selectedAccount || type === 'transfer' || parsedAmount === null) {
      if (parsedAmount === null) {
        lastAmountGuessedRef.current = '';
      }
      return;
    }
    if (categoryManuallyPickedRef.current) {
      return;
    }

    const modeKey = typeManuallyPickedRef.current ? type : 'auto';
    const key = `${selectedAccount.id}:${modeKey}:${parsedAmount.toFixed(2)}`;
    if (lastAmountGuessedRef.current === key) return;
    lastAmountGuessedRef.current = key;

    const amtGuess = guessCategoryByAmount(
      selectedAccount.id,
      parsedAmount,
      typeManuallyPickedRef.current ? type : undefined
    );

    if (amtGuess.matchCount > 0 && amtGuess.categoryId) {
      const effectiveType =
        !typeManuallyPickedRef.current && amtGuess.type ? amtGuess.type : type;
      const validCats = filterCategoriesByType(categories, effectiveType);
      const matchedCat = validCats.find((c) => c.id === amtGuess.categoryId);
      if (matchedCat) {
        if (!typeManuallyPickedRef.current && effectiveType !== type) {
          setType(effectiveType);
          setTopCategories(listTopUsedCategories(effectiveType, 8));
        }
        setSelectedCategory(matchedCat);
        setGuessHint(
          `Matched ${selectedAccount.currency} ${formatMoney(parsedAmount)} (${amtGuess.matchCount} past)`
        );
      }
    }
  }, [parsedAmount, selectedAccount, categories, type, setGuessHint, setSelectedCategory, setType]);

  // Refresh lists on focus WITHOUT wiping user's draft / picked INCOME type, and auto-open numpad
  useFocusEffect(
    useCallback(() => {
      syncScreenDataOnFocus();

      const snap = getLocationSnapshot();
      if (!snap.updatedAt || Date.now() - snap.updatedAt > 30000) {
        refreshLocationAndGuess();
      }

      let focusTimeout: ReturnType<typeof setTimeout> | null = null;
      const rafId = requestAnimationFrame(() => {
        focusTimeout = setTimeout(() => {
          amountInputRef.current?.focus();
        }, 120);
      });

      return () => {
        cancelAnimationFrame(rafId);
        if (focusTimeout) clearTimeout(focusTimeout);
      };
    }, [syncScreenDataOnFocus])
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime({
        date: getCurrentDateString(),
        time: getCurrentTimeString(),
        tz: getSystemTimezoneString(),
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleSelectAccount = (acc: Account) => {
    accountManuallyPickedRef.current = true;
    savedDraft.accountManuallyPicked = true;
    categoryManuallyPickedRef.current = false;
    savedDraft.categoryManuallyPicked = false;
    lastAmountGuessedRef.current = '';
    setSelectedAccount(acc);

    if (typeRef.current === 'transfer') {
      const nextTarget = accounts.find(
        (a) => a.id !== acc.id && a.currency === acc.currency
      );
      setToAccount(nextTarget || null);
      return;
    }

    // Re-guess category (and type only if user didn't explicitly pick type!)
    applyAccountAndTypeGuesses(acc, categories, { preferLocation: false });
  };

  const handleTypeChange = (newType: TransactionType) => {
    typeManuallyPickedRef.current = true;
    savedDraft.typeManuallyPicked = true;
    categoryManuallyPickedRef.current = false;
    savedDraft.categoryManuallyPicked = false;
    lastAmountGuessedRef.current = '';

    setType(newType);
    const freshCats = categories.length > 0 ? categories : listCategories();
    if (categories.length === 0 && freshCats.length > 0) {
      setCategories(freshCats);
    }
    setTopCategories(listTopUsedCategories(newType, 8));

    if (newType === 'transfer') {
      setGuessHint(null);
      if (selectedAccount) {
        const otherSameCurrency = accounts.find(
          (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
        );
        setToAccount(otherSameCurrency || null);
      }
      return;
    }

    const { category, hint } = pickSuggestedCategoryForType(
      selectedAccount,
      newType,
      freshCats,
      true
    );
    setSelectedCategory(category);
    setGuessHint(hint);
  };

  const resetDraftAfterSave = useCallback(() => {
    savedDraft = { ...INITIAL_DRAFT };
    accountManuallyPickedRef.current = false;
    typeManuallyPickedRef.current = false;
    categoryManuallyPickedRef.current = false;
    lastAmountGuessedRef.current = '';
    setAmountStr('');
    setPayee('');
    setNote('');
    setCustomDateTime(null);
    setGuessHint(null);
  }, [setAmountStr, setCustomDateTime, setGuessHint, setNote, setPayee]);

  const handleSave = useCallback(() => {
    const normalized = amountStr.replace(',', '.');
    const amount = parseFloat(normalized);
    if (isNaN(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
      amountInputRef.current?.focus();
      return;
    }

    if (!selectedAccount) {
      Alert.alert('No Account', 'Please select or create an account.');
      return;
    }

    if (type === 'transfer') {
      if (!toAccount) {
        Alert.alert('Destination Required', 'Select a destination account in the same currency.');
        return;
      }
      if (toAccount.id === selectedAccount.id) {
        Alert.alert('Invalid Transfer', 'Source and destination accounts must be different.');
        return;
      }
      if (toAccount.currency !== selectedAccount.currency) {
        Alert.alert(
          'Currency Mismatch',
          'Transfers must be between accounts with the same currency.'
        );
        return;
      }
    }

    const snap = getLocationSnapshot();

    try {
      const created = createTransaction({
        amount,
        type,
        accountId: selectedAccount.id,
        toAccountId: type === 'transfer' ? toAccount?.id : null,
        categoryId: type === 'transfer' ? null : selectedCategory?.id,
        date: customDateTime?.date,
        time: customDateTime?.time,
        timezone: customDateTime?.timezone,
        payee: payee.trim() || null,
        note: note.trim() || null,
        locationName: snap.locationName,
        latitude: snap.latitude,
        longitude: snap.longitude,
      });

      // If GPS fix had not finished before Save, backfill location asynchronously without blocking UI
      if (snap.latitude === null || snap.longitude === null) {
        captureCurrentLocationFast()
          .then((resolved) => {
            if (resolved) {
              updateTransaction(created.id, {
                latitude: resolved.latitude,
                longitude: resolved.longitude,
                locationName: resolved.locationName,
              });
            }
          })
          .catch(() => {});
      }

      resetDraftAfterSave();
      router.replace('/' as any);
    } catch (e: any) {
      Alert.alert('Error Saving Transaction', e.message || 'Unknown error');
    }
  }, [
    amountStr,
    customDateTime,
    note,
    payee,
    resetDraftAfterSave,
    selectedAccount,
    selectedCategory,
    toAccount,
    type,
  ]);

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  // Swipe left anywhere on the form (outside horizontal scroll rows) when amount is typed to save
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, gs) =>
        hasValidAmountRef.current &&
        gs.dx < -18 &&
        Math.abs(gs.dx) > Math.abs(gs.dy) * 1.4,
      onPanResponderMove: (_evt, gs) => {
        if (gs.dx < 0) {
          const clamped = Math.max(gs.dx, -140);
          swipeX.setValue(clamped);
          setSwipeReady(clamped <= SWIPE_SAVE_THRESHOLD);
        }
      },
      onPanResponderRelease: (_evt, gs) => {
        const shouldSave =
          hasValidAmountRef.current &&
          (gs.dx <= SWIPE_SAVE_THRESHOLD || (gs.vx <= -0.55 && gs.dx <= -45));

        Animated.spring(swipeX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
        setSwipeReady(false);

        if (shouldSave) {
          handleSaveRef.current();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(swipeX, {
          toValue: 0,
          useNativeDriver: true,
        }).start();
        setSwipeReady(false);
      },
    })
  ).current;

  const categoryPathMap = useMemo(() => buildCategoryPathMap(categories), [categories]);

  const validCategoriesForType = useMemo(
    () => filterCategoriesByType(categories, type),
    [categories, type]
  );

  const quickCategories = useMemo(() => {
    const validIds = new Set(validCategoriesForType.map((c) => c.id));
    const base = topCategories.filter((c) => validIds.size === 0 || validIds.has(c.id));
    if (!selectedCategory || (validIds.size > 0 && !validIds.has(selectedCategory.id))) {
      return base;
    }
    if (base.some((c) => c.id === selectedCategory.id)) {
      return base;
    }
    return [selectedCategory, ...base];
  }, [topCategories, selectedCategory, validCategoriesForType]);

  const transferTargets = useMemo(() => {
    if (!selectedAccount) return [];
    return accounts.filter(
      (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
    );
  }, [accounts, selectedAccount]);

  const selectedCategoryPath = selectedCategory
    ? categoryPathMap.get(selectedCategory.id) || selectedCategory.name
    : 'None';

  const hasActiveLocationMatch =
    locationGuessOn &&
    Boolean(loc.guess) &&
    (loc.guess?.matchCount ?? 0) >= MIN_LOCATION_GUESS_MATCHES;

  const locationLabel = useMemo(() => {
    if (loc.latitude !== null && loc.longitude !== null) {
      const place =
        loc.locationName || `${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}`;
      if (hasActiveLocationMatch && loc.guess) {
        return `📍 ${place} • ${loc.guess.matchCount} nearby (≤${NEARBY_RADIUS_METERS}m) • Map ›`;
      }
      return `📍 ${place} • Open 3 km Map ›`;
    }
    if (loc.loading) return '📍 Acquiring GPS location...';
    if (loc.permissionStatus === 'denied') return '📍 Location denied (tap to open Map / retry)';
    return '📍 Open 3 km Spending Map ›';
  }, [hasActiveLocationMatch, loc]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.container}
        {...panResponder.panHandlers}>
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          {/* Header */}
          <View style={styles.topBar}>
            <Text style={styles.screenTitle}>Add Transaction</Text>
            <View style={styles.topBarRight}>
              <TouchableOpacity
                activeOpacity={0.75}
                style={styles.recurringShortcutBtn}
                onPress={() =>
                  router.push({
                    pathname: '/recurring',
                    params: {
                      prefillType: type,
                      prefillAmount: parsedAmount ? String(parsedAmount) : '',
                      prefillAccountId: selectedAccount?.id || '',
                      prefillToAccountId: toAccount?.id || '',
                      prefillCategoryId: selectedCategory?.id || '',
                      prefillPayee: payee.trim(),
                      prefillNote: note.trim(),
                    },
                  } as any)
                }>
                <Text style={styles.recurringShortcutText}>↻ Recurring</Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                style={[
                  styles.timestampBadge,
                  customDateTime && styles.timestampBadgeCustom,
                ]}
                onPress={() => setDateTimeModalVisible(true)}>
                <Text
                  style={[
                    styles.timestampText,
                    customDateTime && styles.timestampTextCustom,
                  ]}>
                  {customDateTime
                    ? `${customDateTime.date} ${customDateTime.time.slice(0, 5)}`
                    : `${currentTime.date} ${currentTime.time.slice(0, 5)}`}{' '}
                  ▾
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* GPS Pill — Tap opens 3 km Spending Map */}
          <View style={styles.locationRow}>
            <TouchableOpacity
              activeOpacity={0.75}
              style={[
                styles.locationPill,
                hasActiveLocationMatch && styles.locationPillMatched,
              ]}
              onPress={() => router.push('/map' as any)}>
              <Text
                style={[
                  styles.locationPillText,
                  hasActiveLocationMatch && styles.locationPillTextMatched,
                ]}
                numberOfLines={1}>
                {locationLabel}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.gpsRefreshBtn}
              onPress={() => refreshLocationAndGuess()}
              accessibilityLabel="Refresh GPS">
              <Text style={styles.gpsRefreshText}>↻</Text>
            </TouchableOpacity>
          </View>

          {/* Type Selector */}
          <View style={styles.typeSwitcher}>
            {(['expense', 'income', 'transfer'] as TransactionType[]).map((t) => (
              <TouchableOpacity
                key={t}
                style={[styles.typeBtn, type === t && styles.typeBtnActive]}
                onPress={() => handleTypeChange(t)}>
                <Text style={[styles.typeBtnText, type === t && styles.typeBtnTextActive]}>
                  {t.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Amount Input Card with Swipe-Left Feedback */}
          <View style={styles.amountWrapper}>
            {parsedAmount !== null && (
              <View style={[styles.swipeBackdrop, swipeReady && styles.swipeBackdropReady]}>
                <Text style={styles.swipeBackdropText}>
                  {swipeReady ? '✓ Release to Save' : '← Swipe Left'}
                </Text>
              </View>
            )}
            <Animated.View style={{ transform: [{ translateX: swipeX }] }}>
              <TouchableOpacity
                activeOpacity={1}
                style={styles.amountContainer}
                onPress={() => amountInputRef.current?.focus()}>
                <View style={styles.amountInputRow}>
                  <Text style={styles.currencySymbol}>
                    {selectedAccount ? selectedAccount.currency : '$'}
                  </Text>
                  <TextInput
                    ref={amountInputRef}
                    style={styles.amountInput}
                    keyboardType="decimal-pad"
                    showSoftInputOnFocus
                    placeholder="0.00"
                    placeholderTextColor="#CED4DA"
                    value={amountStr}
                    onChangeText={setAmountStr}
                    onFocus={() => {
                      if (isPrefilledZero(amountStr)) {
                        setAmountStr('');
                      }
                    }}
                    autoFocus
                  />
                </View>
                {parsedAmount !== null && (
                  <Text style={styles.swipeHint}>← Swipe left to save record</Text>
                )}
              </TouchableOpacity>
            </Animated.View>
          </View>

          {/* Account Selector */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              {type === 'transfer' ? 'From Account' : 'Account'}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.chipRow}>
              {accounts.map((acc) => (
                <TouchableOpacity
                  key={acc.id}
                  style={[styles.chip, selectedAccount?.id === acc.id && styles.chipActive]}
                  onPress={() => handleSelectAccount(acc)}>
                  <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                  <Text
                    style={[
                      styles.chipText,
                      selectedAccount?.id === acc.id && styles.chipTextActive,
                    ]}>
                    {acc.name} ({acc.currency})
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          {/* Transfer Destination OR Category Picker */}
          {type === 'transfer' ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>To Account (Same Currency)</Text>
              {transferTargets.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.chipRow}>
                  {transferTargets.map((acc) => (
                    <TouchableOpacity
                      key={acc.id}
                      style={[styles.chip, toAccount?.id === acc.id && styles.chipActive]}
                      onPress={() => setToAccount(acc)}>
                      <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                      <Text
                        style={[
                          styles.chipText,
                          toAccount?.id === acc.id && styles.chipTextActive,
                        ]}>
                        {acc.name} ({acc.currency})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : (
                <Text style={styles.hintText}>
                  Create another {selectedAccount?.currency || ''} account to transfer funds.
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>
                  {type === 'income' ? 'Income Categories' : 'Top Categories'}
                </Text>
                {guessHint ? (
                  <Text style={styles.guessBadge} numberOfLines={1}>
                    {guessHint}
                  </Text>
                ) : (
                  <TouchableOpacity onPress={() => router.push('/categories' as any)}>
                    <Text style={styles.customizeLink}>Customize</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Quick Horizontal List: Top Used Categories for Active Type */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipRow}>
                {quickCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.chip, selectedCategory?.id === cat.id && styles.chipActive]}
                    onPress={() => {
                      categoryManuallyPickedRef.current = true;
                      savedDraft.categoryManuallyPicked = true;
                      setSelectedCategory(cat);
                      setGuessHint(null);
                    }}>
                    <Text style={styles.chipIcon}>{cat.icon || '📦'}</Text>
                    <Text
                      style={[
                        styles.chipText,
                        selectedCategory?.id === cat.id && styles.chipTextActive,
                      ]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Button under quick list to choose from full category tree */}
              <TouchableOpacity
                style={styles.treePickerBtn}
                onPress={() => setTreeModalVisible(true)}>
                <View style={styles.treePickerLeft}>
                  <Text style={styles.treePickerTitle}>
                    Choose from {type === 'income' ? 'income' : 'category'} tree
                  </Text>
                  <Text style={styles.treePickerPath} numberOfLines={1}>
                    {selectedCategory?.icon || '📦'} {selectedCategoryPath}
                  </Text>
                </View>
                <Text style={styles.treePickerArrow}>▾</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Payee / Description */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Payee / Merchant</Text>
            <TextInput
              style={styles.textInput}
              placeholder={
                type === 'income' ? 'e.g. Employer, Client, Dividend' : 'e.g. Starbucks, Uber, Apple'
              }
              placeholderTextColor="#ADB5BD"
              value={payee}
              onChangeText={setPayee}
            />
          </View>

          {/* Note */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Note</Text>
            <TextInput
              style={[styles.textInput, styles.noteInput]}
              placeholder="Optional notes or tags..."
              placeholderTextColor="#ADB5BD"
              value={note}
              onChangeText={setNote}
              multiline
            />
          </View>

          {/* Save Button */}
          <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
            <Text style={styles.saveBtnText}>Save {type.toUpperCase()}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeModalVisible}
        categories={categories}
        type={type}
        selectedCategoryId={selectedCategory?.id}
        onSelect={(cat) => {
          categoryManuallyPickedRef.current = true;
          savedDraft.categoryManuallyPicked = true;
          setSelectedCategory(cat);
          setGuessHint(null);
        }}
        onClose={() => setTreeModalVisible(false)}
        onManage={() => router.push('/categories' as any)}
      />

      <DateTimePickerModal
        visible={dateTimeModalVisible}
        date={customDateTime?.date ?? currentTime.date}
        time={customDateTime?.time ?? currentTime.time}
        timezone={customDateTime?.timezone ?? currentTime.tz}
        title="Transaction Date & Time"
        showResetToNow={Boolean(customDateTime)}
        onConfirm={(val) => setCustomDateTime(val)}
        onResetToNow={() => setCustomDateTime(null)}
        onClose={() => setDateTimeModalVisible(false)}
      />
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
  },
  scrollContent: {
    padding: 20,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    gap: 8,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  screenTitle: {
    fontSize: 21,
    fontWeight: '700',
    color: '#212529',
  },
  recurringShortcutBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 10,
  },
  recurringShortcutText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  timestampBadge: {
    backgroundColor: '#E9ECEF',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 10,
  },
  timestampBadgeCustom: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
  },
  timestampText: {
    fontSize: 12,
    color: '#495057',
    fontWeight: '600',
  },
  timestampTextCustom: {
    color: '#007AFF',
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  locationPill: {
    flex: 1,
    backgroundColor: '#EDF2F7',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  locationPillMatched: {
    backgroundColor: '#E8F5E9',
  },
  locationPillText: {
    fontSize: 12,
    color: '#007AFF',
    fontWeight: '600',
  },
  locationPillTextMatched: {
    color: '#1B5E20',
    fontWeight: '600',
  },
  gpsRefreshBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsRefreshText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#495057',
  },
  typeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#E9ECEF',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  typeBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  typeBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  typeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
  },
  typeBtnTextActive: {
    color: '#212529',
  },
  amountWrapper: {
    position: 'relative',
    marginBottom: 18,
    borderRadius: 16,
    overflow: 'hidden',
  },
  swipeBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: '#007AFF',
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingRight: 20,
  },
  swipeBackdropReady: {
    backgroundColor: '#2E7D32',
  },
  swipeBackdropText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  amountContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  amountInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencySymbol: {
    fontSize: 30,
    fontWeight: '600',
    color: '#6C757D',
    marginRight: 8,
  },
  amountInput: {
    fontSize: 40,
    fontWeight: '700',
    color: '#212529',
    minWidth: 120,
  },
  swipeHint: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  section: {
    marginBottom: 18,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  customizeLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
    marginBottom: 8,
  },
  guessBadge: {
    fontSize: 11,
    fontWeight: '600',
    color: '#2E7D32',
    marginBottom: 8,
    flexShrink: 1,
  },
  chipRow: {
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  chipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  chipIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  chipText: {
    fontSize: 13,
    color: '#495057',
    fontWeight: '500',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  treePickerBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CED4DA',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  treePickerLeft: {
    flex: 1,
    marginRight: 8,
  },
  treePickerTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  treePickerPath: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  treePickerArrow: {
    fontSize: 16,
    color: '#6C757D',
  },
  hintText: {
    fontSize: 13,
    color: '#868E96',
  },
  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    color: '#212529',
  },
  noteInput: {
    height: 70,
    textAlignVertical: 'top',
  },
  saveBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 10,
    shadowColor: '#007AFF',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
