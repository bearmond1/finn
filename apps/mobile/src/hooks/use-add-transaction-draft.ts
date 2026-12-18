import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

import type { DateTimeValue } from '@/components/date-time-picker-modal';
import {
  buildCategoryPathMap,
  createTransaction,
  filterCategoriesByType,
  getDefaultCategory,
  getLastActiveAccount,
  getMedianAccountFromTransactions,
  guessCategoryByAmount,
  guessFromAccount,
  isLocationGuessEnabled,
  listAccounts,
  listCategories,
  listTopUsedCategories,
  MIN_LOCATION_GUESS_MATCHES,
  updateTransaction,
} from '@/db/repo';
import type { Account, Category, TransactionType } from '@/db/types';
import {
  captureCurrentLocationFast,
  getLocationSnapshot,
  NEARBY_RADIUS_METERS,
  type LocationSnapshot,
} from '@/services/location';
import { getErrorMessage } from '@/utils/errors';
import { formatMoney } from '@/utils/format';

/**
 * Module-level draft state so picked transaction type (e.g. INCOME), category,
 * account, and typed fields survive tab switches and stack navigation until saved.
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

export function useAddTransactionDraft(
  paramAccountId: string | undefined,
  loc: LocationSnapshot,
  onInvalidAmountFocus: () => void,
  onSavedSuccess: () => void
) {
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

  const [guessHint, setGuessHintState] = useState<string | null>(savedDraft.guessHint);
  const [locationGuessOn, setLocationGuessOn] = useState(true);
  const [customDateTime, setCustomDateTimeState] = useState<DateTimeValue | null>(
    savedDraft.customDateTime
  );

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

  const setCustomDateTime = useCallback((val: DateTimeValue | null) => {
    savedDraft.customDateTime = val;
    setCustomDateTimeState(val);
  }, []);

  const parsedAmount = useMemo(() => {
    const val = parseFloat(amountStr.replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : null;
  }, [amountStr]);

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

  const applyAccountAndTypeGuesses = useCallback(
    (acc: Account | null, allCats: Category[], opts?: { preferLocation?: boolean }) => {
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

      const routeAccountChanged =
        Boolean(paramAccountId) && paramAccountId !== savedDraft.lastParamAccountId;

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
    paramAccountId,
    pickSuggestedCategoryForType,
    setGuessHint,
    setSelectedAccount,
    setSelectedCategory,
    setToAccount,
    setType,
  ]);

  // Apply fresh 20m location guess ONLY when a new GPS timestamp arrives and user hasn't locked picks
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
    if (!paramAccountId && !accountManuallyPickedRef.current && guess.accountId) {
      const matchAcc = accounts.find((a) => a.id === guess.accountId);
      if (matchAcc) {
        targetAcc = matchAcc;
        setSelectedAccount(matchAcc);
      }
    }

    if (parsedAmount === null && targetAcc && !typeManuallyPickedRef.current) {
      applyAccountAndTypeGuesses(targetAcc, categories, { preferLocation: !paramAccountId });
    }
  }, [
    loc.guess,
    loc.updatedAt,
    accounts,
    categories,
    paramAccountId,
    parsedAmount,
    applyAccountAndTypeGuesses,
    setSelectedAccount,
  ]);

  // Guess category (respecting locked type) when an amount is typed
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

  const handleSelectAccount = useCallback(
    (acc: Account) => {
      accountManuallyPickedRef.current = true;
      savedDraft.accountManuallyPicked = true;
      categoryManuallyPickedRef.current = false;
      savedDraft.categoryManuallyPicked = false;
      lastAmountGuessedRef.current = '';
      setSelectedAccount(acc);

      if (typeRef.current === 'transfer') {
        const nextTarget = accounts.find((a) => a.id !== acc.id && a.currency === acc.currency);
        setToAccount(nextTarget || null);
        return;
      }

      applyAccountAndTypeGuesses(acc, categories, { preferLocation: false });
    },
    [accounts, applyAccountAndTypeGuesses, categories, setSelectedAccount, setToAccount]
  );

  const handleTypeChange = useCallback(
    (newType: TransactionType) => {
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
    },
    [
      accounts,
      categories,
      pickSuggestedCategoryForType,
      selectedAccount,
      setGuessHint,
      setSelectedCategory,
      setToAccount,
      setType,
    ]
  );

  const handleManualPickCategory = useCallback(
    (cat: Category) => {
      categoryManuallyPickedRef.current = true;
      savedDraft.categoryManuallyPicked = true;
      setSelectedCategory(cat);
      setGuessHint(null);
    },
    [setGuessHint, setSelectedCategory]
  );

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
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
      onInvalidAmountFocus();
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
      onSavedSuccess();
    } catch (e: unknown) {
      Alert.alert('Error Saving Transaction', getErrorMessage(e, 'Unknown error'));
    }
  }, [
    amountStr,
    customDateTime,
    note,
    onInvalidAmountFocus,
    onSavedSuccess,
    payee,
    resetDraftAfterSave,
    selectedAccount,
    selectedCategory,
    toAccount,
    type,
  ]);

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

  return {
    type,
    amountStr,
    setAmountStr,
    parsedAmount,
    payee,
    setPayee,
    note,
    setNote,
    accounts,
    selectedAccount,
    toAccount,
    setToAccount,
    categories,
    selectedCategory,
    selectedCategoryPath,
    quickCategories,
    transferTargets,
    guessHint,
    locationGuessOn,
    customDateTime,
    setCustomDateTime,
    syncScreenDataOnFocus,
    handleSelectAccount,
    handleTypeChange,
    handleManualPickCategory,
    handleSave,
  };
}
