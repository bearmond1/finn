import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

import type { DateTimeValue } from '@/components/date-time-picker-modal';
import {
  bucketTelemetryAmount,
  buildCategoryPathMap,
  createTransaction,
  deleteTransaction,
  filterCategoriesByType,
  getDefaultCategory,
  getLastActiveAccount,
  getPersonalizedWeightsProfile,
  isLocationGuessEnabled,
  listAccounts,
  listCategories,
  listPayeeSuggestions,
  listTopUsedCategories,
  predictManualTransaction,
  recordModelTelemetryEvent,
  recordPredictionConfirmation,
  recordPredictionCorrection,
  updateTransaction,
  type AmountPill,
  type ManualPredictionResult,
  type ManualSignalVectors,
  type PayeeSuggestion,
} from '@/db/repo';
import type { Account, Category, TransactionType } from '@/db/types';
import {
  captureCurrentLocationFast,
  getLocationSnapshot,
  type LocationSnapshot,
} from '@/services/location';
import { getCachedOrFallbackRates, getExchangeRates } from '@/services/exchange-rates';
import {
  computeConvertedAmount,
  computeExchangeRate,
  getExchangeRateBetween,
  isCrossCurrency,
  roundRate,
} from '@/services/fx-math';
import { getErrorMessage } from '@/utils/errors';
import { formatMoney } from '@/utils/format';
import { triggerSuccessHaptic } from '@/utils/haptics';
import { notifyDataChanged, showToast } from '@/utils/toast';

interface PredictedSnapshot {
  accountId: string | null;
  runnerUpAccountId: string | null;
  accountFromParam: boolean;
  type: TransactionType | null;
  categoryId: string | null;
  runnerUpCategoryId: string | null;
  topAmount: number | null;
  pillAmounts: number[];
  reason: string | null;
  timeBucket: string | null;
  isWeekend: boolean;
  isPaydayWindow: boolean;
  hasLocation: boolean;
  fineNearbyCount: number;
  coarseNearbyCount: number;
  hasSequenceContext: boolean;
  dueRecurringCount: number;
  latencyMs: number | null;
  signalVectors: ManualSignalVectors | null;
}

/**
 * Module-level draft state so picked transaction type (e.g. INCOME), category,
 * account, and typed fields survive tab switches and stack navigation until saved.
 */
interface AddScreenDraft {
  initialized: boolean;
  lastParamAccountId?: string;
  type: TransactionType;
  amountStr: string;
  txnCurrency: string | null;
  customExchangeRate: number | null;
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
  predicted: PredictedSnapshot | null;
}

const INITIAL_DRAFT: AddScreenDraft = {
  initialized: false,
  lastParamAccountId: undefined,
  type: 'expense',
  amountStr: '',
  txnCurrency: null,
  customExchangeRate: null,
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
  predicted: null,
};

let savedDraft: AddScreenDraft = { ...INITIAL_DRAFT };

function resolveFallbackCategory(targetType: TransactionType, allCats: Category[]): Category | null {
  if (targetType === 'transfer') return null;
  const validForType = filterCategoriesByType(allCats, targetType);
  const validIds = new Set(validForType.map((c) => c.id));
  const topForType = listTopUsedCategories(targetType, 8);
  const topUsed = topForType.find((c) => (c.usage_count ?? 0) > 0 && validIds.has(c.id));
  if (topUsed) return topUsed;
  const def = getDefaultCategory(targetType);
  if (def && validIds.has(def.id)) return def;
  return validForType.find((c) => c.parent_id !== null) || validForType[0] || null;
}

export function useAddTransactionDraft(
  paramAccountId: string | undefined,
  loc: LocationSnapshot,
  onInvalidAmountFocus: () => void,
  onSavedSuccess: () => void
) {
  const [type, setTypeState] = useState<TransactionType>(savedDraft.type);
  const typeRef = useRef<TransactionType>(savedDraft.type);

  const [amountStr, setAmountStrState] = useState(savedDraft.amountStr);
  const [txnCurrency, setTxnCurrencyState] = useState<string | null>(savedDraft.txnCurrency);
  const [customExchangeRate, setCustomExchangeRateState] = useState<number | null>(
    savedDraft.customExchangeRate
  );
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const fxReqSeqRef = useRef(0);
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

  const [amountPills, setAmountPills] = useState<AmountPill[]>([]);
  const [guessHint, setGuessHintState] = useState<string | null>(savedDraft.guessHint);
  const [locationGuessOn, setLocationGuessOn] = useState(true);
  const [customDateTime, setCustomDateTimeState] = useState<DateTimeValue | null>(
    savedDraft.customDateTime
  );

  const accountManuallyPickedRef = useRef(savedDraft.accountManuallyPicked);
  const typeManuallyPickedRef = useRef(savedDraft.typeManuallyPicked);
  const categoryManuallyPickedRef = useRef(savedDraft.categoryManuallyPicked);
  const lastAmountGuessedRef = useRef<string>('');
  const lastPayeeGuessedRef = useRef<string>('');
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

  const setTxnCurrency = useCallback((next: string | null) => {
    const clean = next ? next.trim().toUpperCase() : null;
    savedDraft.txnCurrency = clean;
    setTxnCurrencyState(clean);
  }, []);

  const setCustomExchangeRate = useCallback((next: number | null) => {
    const valid = next !== null && Number.isFinite(next) && next > 0 ? roundRate(next) : null;
    savedDraft.customExchangeRate = valid;
    setCustomExchangeRateState(valid);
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

  const effectiveCurrency = useMemo(() => {
    if (type === 'transfer') return selectedAccount?.currency ?? 'USD';
    return txnCurrency || selectedAccount?.currency || 'USD';
  }, [type, txnCurrency, selectedAccount]);

  const isForeignCurrency = useMemo(
    () => type !== 'transfer' && isCrossCurrency(effectiveCurrency, selectedAccount?.currency),
    [type, effectiveCurrency, selectedAccount]
  );

  useEffect(() => {
    if (!selectedAccount) return;
    const accCurr = selectedAccount.currency.toUpperCase();
    const cached = getCachedOrFallbackRates(accCurr);
    setFxRates(cached.rates);

    if (isForeignCurrency) {
      const seq = ++fxReqSeqRef.current;
      getExchangeRates(accCurr)
        .then((res) => {
          if (seq === fxReqSeqRef.current) {
            setFxRates(res.rates);
          }
        })
        .catch(() => {});
    }
  }, [selectedAccount, isForeignCurrency]);

  const exchangeRate = useMemo(() => {
    if (!isForeignCurrency || !selectedAccount) return 1;
    if (customExchangeRate !== null && customExchangeRate > 0) {
      return customExchangeRate;
    }
    return getExchangeRateBetween(effectiveCurrency, selectedAccount.currency, fxRates);
  }, [isForeignCurrency, selectedAccount, customExchangeRate, effectiveCurrency, fxRates]);

  const convertedAmount = useMemo(() => {
    if (parsedAmount === null) return null;
    if (!isForeignCurrency) return parsedAmount;
    return computeConvertedAmount(parsedAmount, exchangeRate);
  }, [parsedAmount, isForeignCurrency, exchangeRate]);

  const handleSelectCurrency = useCallback(
    (code: string) => {
      const up = code.trim().toUpperCase();
      setCustomExchangeRate(null);
      if (selectedAccount && up === selectedAccount.currency.toUpperCase()) {
        setTxnCurrency(null);
      } else {
        setTxnCurrency(up);
      }
    },
    [selectedAccount, setCustomExchangeRate, setTxnCurrency]
  );

  const handleOverrideExchangeRate = useCallback(
    (rate: number) => {
      if (Number.isFinite(rate) && rate > 0) {
        setCustomExchangeRate(rate);
      }
    },
    [setCustomExchangeRate]
  );

  const handleOverrideConvertedAmount = useCallback(
    (targetConverted: number) => {
      if (parsedAmount !== null && parsedAmount > 0 && Number.isFinite(targetConverted) && targetConverted > 0) {
        setCustomExchangeRate(computeExchangeRate(parsedAmount, targetConverted));
      }
    },
    [parsedAmount, setCustomExchangeRate]
  );

  const runWeightedPrediction = useCallback(
    (opts: {
      accs: Account[];
      allCats: Category[];
      lockedAccountId?: string | null;
      lockedType?: TransactionType | null;
      typedAmount?: number | null;
      typedPayee?: string | null;
      useLocation?: boolean;
    }): ManualPredictionResult => {
      const snap = getLocationSnapshot();
      const locEnabled = opts.useLocation === false ? false : isLocationGuessEnabled();
      return predictManualTransaction({
        accounts: opts.accs,
        categories: opts.allCats,
        latitude: locEnabled ? snap.latitude : null,
        longitude: locEnabled ? snap.longitude : null,
        locationGuessEnabled: locEnabled,
        lockedAccountId: opts.lockedAccountId,
        lockedType: opts.lockedType,
        typedAmount: opts.typedAmount ?? null,
        typedPayee: opts.typedPayee ?? (savedDraft.payee.trim() || null),
        dateYmd: savedDraft.customDateTime?.date,
        timeStr: savedDraft.customDateTime?.time,
      });
    },
    []
  );

  const applyPredictionToDraft = useCallback(
    (
      pred: ManualPredictionResult,
      accs: Account[],
      allCats: Category[],
      opts?: { recordAsBaseline?: boolean; accountFromParam?: boolean }
    ) => {
      setAmountPills(pred.topAmounts);

      let activeAcc = selectedAccountRef.current;
      if (!accountManuallyPickedRef.current) {
        activeAcc =
          (pred.accountId ? accs.find((a) => a.id === pred.accountId) || null : null) ||
          getLastActiveAccount() ||
          accs[0] ||
          null;
        setSelectedAccount(activeAcc);
      }

      let activeType = typeRef.current;
      if (!typeManuallyPickedRef.current) {
        activeType = pred.type;
        setType(activeType);
      }

      setTopCategories(listTopUsedCategories(activeType, 8));

      let activeCat: Category | null = selectedCategoryRef.current;
      if (activeType === 'transfer') {
        activeCat = null;
        setGuessHint(null);
      } else {
        const validCats = filterCategoriesByType(allCats, activeType);
        const predictedCat = pred.categoryId
          ? validCats.find((c) => c.id === pred.categoryId) || null
          : null;

        if (!categoryManuallyPickedRef.current) {
          activeCat = predictedCat || resolveFallbackCategory(activeType, allCats);
          setSelectedCategory(activeCat);
          setGuessHint(predictedCat ? pred.hint : null);
        } else if (!activeCat || !validCats.some((c) => c.id === activeCat?.id)) {
          activeCat = predictedCat || resolveFallbackCategory(activeType, allCats);
          setSelectedCategory(activeCat);
          setGuessHint(predictedCat ? pred.hint : null);
        }
      }

      const chosenAccId = pred.accountId || activeAcc?.id || null;
      let runnerUpAccountId: string | null = null;
      if (pred.signalVectors?.account && chosenAccId) {
        let bestOther = -1;
        for (const [aid, vec] of Object.entries(pred.signalVectors.account)) {
          if (aid === chosenAccId) continue;
          const sum = Object.values(vec).reduce((s, v) => s + v, 0);
          if (sum > bestOther) {
            bestOther = sum;
            runnerUpAccountId = aid;
          }
        }
      }
      const chosenCatId =
        activeType === 'transfer' ? null : (pred.categoryId || (activeCat ? activeCat.id : null));
      const runnerUpCategoryId =
        pred.topCategoryIds.find((cid) => cid !== chosenCatId) ?? null;

      if (opts?.recordAsBaseline || !savedDraft.predicted) {
        const snap = getLocationSnapshot();
        savedDraft.predicted = {
          accountId: chosenAccId,
          runnerUpAccountId,
          accountFromParam: Boolean(opts?.accountFromParam),
          type: pred.type,
          categoryId: chosenCatId,
          runnerUpCategoryId,
          topAmount: pred.topAmounts[0]?.amount ?? null,
          pillAmounts: pred.topAmounts.map((p) => p.amount),
          reason: pred.hint,
          timeBucket: pred.calendar.timeBucket,
          isWeekend: pred.calendar.isWeekend,
          isPaydayWindow: pred.calendar.isPaydayWindow,
          hasLocation: snap.latitude !== null && snap.longitude !== null,
          fineNearbyCount: pred.nearbyCount ?? 0,
          coarseNearbyCount: pred.coarseNearbyCount ?? 0,
          hasSequenceContext: Boolean(pred.hasSequenceContext),
          dueRecurringCount: pred.dueRecurring?.length ?? 0,
          latencyMs: pred.latencyMs ?? null,
          signalVectors: pred.signalVectors ?? null,
        };
      } else if (!categoryManuallyPickedRef.current && pred.categoryId && activeType !== 'transfer') {
        savedDraft.predicted = {
          ...savedDraft.predicted,
          categoryId: pred.categoryId,
          runnerUpCategoryId,
          topAmount: pred.topAmounts[0]?.amount ?? savedDraft.predicted.topAmount,
          pillAmounts:
            pred.topAmounts.length > 0
              ? pred.topAmounts.map((p) => p.amount)
              : savedDraft.predicted.pillAmounts,
          reason: pred.hint ?? savedDraft.predicted.reason,
          latencyMs: pred.latencyMs ?? savedDraft.predicted.latencyMs,
          signalVectors: pred.signalVectors ?? savedDraft.predicted.signalVectors,
        };
      }
    },
    [setGuessHint, setSelectedAccount, setSelectedCategory, setType]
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
          setAmountPills([]);
        } else {
          const validCats = filterCategoriesByType(allCats, preservedType);
          const existingCat = savedDraft.categoryId
            ? validCats.find((c) => c.id === savedDraft.categoryId) || null
            : null;
          const pred = runWeightedPrediction({
            accs,
            allCats,
            lockedAccountId: existingAcc?.id ?? null,
            lockedType: preservedType,
            typedAmount: parsedAmount,
          });
          setAmountPills(pred.topAmounts);
          if (existingCat) {
            setSelectedCategory(existingCat);
          } else {
            const fallback =
              (pred.categoryId ? validCats.find((c) => c.id === pred.categoryId) || null : null) ||
              resolveFallbackCategory(preservedType, allCats);
            setSelectedCategory(fallback);
            setGuessHint(pred.hint);
          }
        }
        return;
      }

      // Fresh draft initialization
      savedDraft.initialized = true;
      savedDraft.lastParamAccountId = paramAccountId;

      const paramAcc = paramAccountId
        ? accs.find((a) => a.id === paramAccountId) || null
        : null;
      if (paramAcc) {
        accountManuallyPickedRef.current = true;
        savedDraft.accountManuallyPicked = true;
        setSelectedAccount(paramAcc);
      }

      const pred = runWeightedPrediction({
        accs,
        allCats,
        lockedAccountId: paramAcc?.id ?? null,
        lockedType: null,
        typedAmount: null,
        useLocation: !paramAcc && locGuessEnabled,
      });

      applyPredictionToDraft(pred, accs, allCats, {
        recordAsBaseline: true,
        accountFromParam: Boolean(paramAcc),
      });
    } catch (e) {
      console.error('Error loading add txn dependencies:', e);
    }
  }, [
    applyPredictionToDraft,
    paramAccountId,
    parsedAmount,
    runWeightedPrediction,
    setGuessHint,
    setSelectedAccount,
    setSelectedCategory,
    setToAccount,
    setType,
  ]);

  // Re-score when a fresh GPS fix arrives (respecting all manual locks)
  useEffect(() => {
    if (
      !loc.updatedAt ||
      lastAppliedLocTsRef.current === loc.updatedAt ||
      !isLocationGuessEnabled() ||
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

    const pred = runWeightedPrediction({
      accs: accounts,
      allCats: categories,
      lockedAccountId:
        paramAccountId || accountManuallyPickedRef.current
          ? selectedAccountRef.current?.id ?? null
          : null,
      lockedType: typeManuallyPickedRef.current ? typeRef.current : null,
      typedAmount: parsedAmount,
      useLocation: true,
    });

    applyPredictionToDraft(pred, accounts, categories, {
      recordAsBaseline: !accountManuallyPickedRef.current && !typeManuallyPickedRef.current,
      accountFromParam: Boolean(paramAccountId),
    });
  }, [
    loc.updatedAt,
    accounts,
    categories,
    paramAccountId,
    parsedAmount,
    runWeightedPrediction,
    applyPredictionToDraft,
  ]);

  // Re-score category (respecting locked type & manual category pick) when amount is typed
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

    const pred = runWeightedPrediction({
      accs: accounts,
      allCats: categories,
      lockedAccountId: selectedAccount.id,
      lockedType: typeManuallyPickedRef.current ? type : null,
      typedAmount: parsedAmount,
      useLocation: isLocationGuessEnabled(),
    });

    if (pred.categoryId) {
      const effectiveType = !typeManuallyPickedRef.current ? pred.type : type;
      const validCats = filterCategoriesByType(categories, effectiveType);
      const matchedCat = validCats.find((c) => c.id === pred.categoryId);
      if (matchedCat) {
        if (!typeManuallyPickedRef.current && effectiveType !== type) {
          setType(effectiveType);
          setTopCategories(listTopUsedCategories(effectiveType, 8));
        }
        setSelectedCategory(matchedCat);
        setGuessHint(pred.hint);
        if (savedDraft.predicted) {
          savedDraft.predicted = {
            ...savedDraft.predicted,
            categoryId: matchedCat.id,
            runnerUpCategoryId:
              pred.topCategoryIds.find((cid) => cid !== matchedCat.id) ??
              savedDraft.predicted.runnerUpCategoryId,
            reason: pred.hint,
            signalVectors: pred.signalVectors ?? savedDraft.predicted.signalVectors,
          };
        }
      }
    }
  }, [
    accounts,
    categories,
    parsedAmount,
    runWeightedPrediction,
    selectedAccount,
    setGuessHint,
    setSelectedCategory,
    setType,
    type,
  ]);

  // Re-score category when user types a payee / merchant (respecting manual category lock)
  useEffect(() => {
    const cleanPayee = payee.trim().toLowerCase();
    if (!selectedAccount || type === 'transfer' || cleanPayee.length < 2) {
      if (cleanPayee.length < 2) {
        lastPayeeGuessedRef.current = '';
      }
      return;
    }
    if (categoryManuallyPickedRef.current) {
      return;
    }

    const key = `${selectedAccount.id}:${type}:${cleanPayee}`;
    if (lastPayeeGuessedRef.current === key) return;
    lastPayeeGuessedRef.current = key;

    const pred = runWeightedPrediction({
      accs: accounts,
      allCats: categories,
      lockedAccountId: selectedAccount.id,
      lockedType: type,
      typedAmount: parsedAmount,
      typedPayee: cleanPayee,
      useLocation: isLocationGuessEnabled(),
    });

    if (pred.categoryId) {
      const validCats = filterCategoriesByType(categories, type);
      const matchedCat = validCats.find((c) => c.id === pred.categoryId);
      if (matchedCat) {
        setSelectedCategory(matchedCat);
        setGuessHint(pred.hint);
        if (savedDraft.predicted) {
          savedDraft.predicted = {
            ...savedDraft.predicted,
            categoryId: matchedCat.id,
            runnerUpCategoryId:
              pred.topCategoryIds.find((cid) => cid !== matchedCat.id) ??
              savedDraft.predicted.runnerUpCategoryId,
            reason: pred.hint,
            signalVectors: pred.signalVectors ?? savedDraft.predicted.signalVectors,
          };
        }
      }
    }
  }, [
    accounts,
    categories,
    parsedAmount,
    payee,
    runWeightedPrediction,
    selectedAccount,
    setGuessHint,
    setSelectedCategory,
    type,
  ]);

  const handleSelectAccount = useCallback(
    (acc: Account) => {
      accountManuallyPickedRef.current = true;
      savedDraft.accountManuallyPicked = true;
      categoryManuallyPickedRef.current = false;
      savedDraft.categoryManuallyPicked = false;
      lastAmountGuessedRef.current = '';
      setSelectedAccount(acc);
      setTxnCurrency(null);
      setCustomExchangeRate(null);

      if (typeRef.current === 'transfer') {
        const nextTarget = accounts.find((a) => a.id !== acc.id && a.currency === acc.currency);
        setToAccount(nextTarget || null);
        setAmountPills([]);
        return;
      }

      const pred = runWeightedPrediction({
        accs: accounts,
        allCats: categories,
        lockedAccountId: acc.id,
        lockedType: typeManuallyPickedRef.current ? typeRef.current : null,
        typedAmount: parsedAmount,
        useLocation: false,
      });
      applyPredictionToDraft(pred, accounts, categories);
    },
    [
      accounts,
      applyPredictionToDraft,
      categories,
      parsedAmount,
      runWeightedPrediction,
      setSelectedAccount,
      setToAccount,
    ]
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
        setTxnCurrency(null);
        setCustomExchangeRate(null);
        setGuessHint(null);
        setAmountPills([]);
        if (selectedAccount) {
          const otherSameCurrency = accounts.find(
            (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
          );
          setToAccount(otherSameCurrency || null);
        }
        return;
      }

      const pred = runWeightedPrediction({
        accs: accounts,
        allCats: freshCats,
        lockedAccountId: selectedAccount?.id ?? null,
        lockedType: newType,
        typedAmount: parsedAmount,
        useLocation: isLocationGuessEnabled(),
      });
      applyPredictionToDraft(pred, accounts, freshCats);
    },
    [
      accounts,
      applyPredictionToDraft,
      categories,
      parsedAmount,
      runWeightedPrediction,
      selectedAccount,
      setGuessHint,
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

  const handlePickAmountPill = useCallback(
    (pill: AmountPill) => {
      setAmountStr(String(pill.amount));
      if (pill.source === 'recurring') {
        if (pill.payee && !payee.trim()) {
          setPayee(pill.payee);
        }
        if (pill.accountId && !accountManuallyPickedRef.current) {
          const acc = accounts.find((a) => a.id === pill.accountId);
          if (acc) setSelectedAccount(acc);
        }
        if (pill.type && pill.type !== 'transfer' && !typeManuallyPickedRef.current) {
          setType(pill.type);
          setTopCategories(listTopUsedCategories(pill.type, 8));
        }
        if (pill.categoryId && !categoryManuallyPickedRef.current) {
          const cat = categories.find((c) => c.id === pill.categoryId);
          if (cat) {
            setSelectedCategory(cat);
            setGuessHint('Recurring / bill due');
          }
        }
      }
    },
    [
      accounts,
      categories,
      payee,
      setAmountStr,
      setGuessHint,
      setPayee,
      setSelectedAccount,
      setSelectedCategory,
      setType,
    ]
  );

  const handlePickPayeeSuggestion = useCallback(
    (suggestion: PayeeSuggestion) => {
      setPayee(suggestion.payee);
      if (!categoryManuallyPickedRef.current && suggestion.categoryId && type !== 'transfer') {
        const validCats = filterCategoriesByType(categories, type);
        const matched = validCats.find((c) => c.id === suggestion.categoryId);
        if (matched) {
          setSelectedCategory(matched);
          setGuessHint('Usual category for payee');
        }
      }
    },
    [categories, setGuessHint, setPayee, setSelectedCategory, type]
  );

  const resetDraftAfterSave = useCallback(() => {
    savedDraft = { ...INITIAL_DRAFT };
    accountManuallyPickedRef.current = false;
    typeManuallyPickedRef.current = false;
    categoryManuallyPickedRef.current = false;
    lastAmountGuessedRef.current = '';
    lastPayeeGuessedRef.current = '';
    setAmountStr('');
    setTxnCurrency(null);
    setCustomExchangeRate(null);
    setPayee('');
    setNote('');
    setCustomDateTime(null);
    setGuessHint(null);
    setAmountPills([]);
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
    const baseline = savedDraft.predicted;

    try {
      const created = createTransaction({
        amount,
        type,
        currency: effectiveCurrency,
        exchangeRate: isForeignCurrency ? exchangeRate : undefined,
        convertedAmount: isForeignCurrency && convertedAmount !== null ? convertedAmount : undefined,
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

      // Record telemetry & online weight adaptation (overrides + confirmations)
      if (baseline) {
        const baseCtx = {
          accountId: selectedAccount.id,
          type,
          amount,
          merchant: payee.trim() || null,
          timeBucket: baseline.timeBucket,
          isWeekend: baseline.isWeekend,
          isPaydayWindow: baseline.isPaydayWindow,
          hasLocation: baseline.hasLocation,
          reason: baseline.reason,
        };
        const vecs = baseline.signalVectors;

        if (!baseline.accountFromParam && baseline.accountId) {
          if (baseline.accountId !== selectedAccount.id) {
            recordPredictionCorrection({
              source: 'manual_add',
              field: 'account',
              predictedValue: baseline.accountId,
              correctedValue: selectedAccount.id,
              context: {
                ...baseCtx,
                predSignals: vecs?.account?.[baseline.accountId] ?? null,
                actualSignals: vecs?.account?.[selectedAccount.id] ?? null,
              },
              transactionId: created.id,
            });
          } else if (vecs?.account?.[selectedAccount.id]) {
            recordPredictionConfirmation({
              head: 'account',
              chosenSignals: vecs.account[selectedAccount.id],
              runnerUpSignals: baseline.runnerUpAccountId
                ? (vecs.account[baseline.runnerUpAccountId] ?? null)
                : null,
            });
          }
        }

        if (baseline.type) {
          if (baseline.type !== type) {
            recordPredictionCorrection({
              source: 'manual_add',
              field: 'type',
              predictedValue: baseline.type,
              correctedValue: type,
              context: {
                ...baseCtx,
                predSignals: vecs?.type?.[baseline.type] ?? null,
                actualSignals: vecs?.type?.[type] ?? null,
              },
              transactionId: created.id,
            });
          } else if (type !== 'transfer' && vecs?.type?.[type]) {
            const otherType = type === 'expense' ? 'income' : 'expense';
            recordPredictionConfirmation({
              head: 'type',
              chosenSignals: vecs.type[type],
              runnerUpSignals: vecs.type[otherType] ?? null,
            });
          }
        }

        if (type !== 'transfer' && baseline.categoryId && selectedCategory?.id) {
          if (baseline.categoryId !== selectedCategory.id) {
            recordPredictionCorrection({
              source: 'manual_add',
              field: 'category',
              predictedValue: baseline.categoryId,
              correctedValue: selectedCategory.id,
              context: {
                ...baseCtx,
                predSignals: vecs?.category?.[baseline.categoryId] ?? null,
                actualSignals: vecs?.category?.[selectedCategory.id] ?? null,
              },
              transactionId: created.id,
            });
          } else if (vecs?.category?.[selectedCategory.id]) {
            recordPredictionConfirmation({
              head: 'category',
              chosenSignals: vecs.category[selectedCategory.id],
              runnerUpSignals: baseline.runnerUpCategoryId
                ? (vecs.category[baseline.runnerUpCategoryId] ?? null)
                : null,
            });
          }
        }

        if (baseline.topAmount !== null && Math.abs(amount - baseline.topAmount) >= 0.01) {
          recordPredictionCorrection({
            source: 'manual_add',
            field: 'amount',
            predictedValue: baseline.topAmount.toFixed(2),
            correctedValue: amount.toFixed(2),
            context: baseCtx,
            transactionId: created.id,
          });
        }

        try {
          const weightsProfile = getPersonalizedWeightsProfile();
          const catPredSignals =
            type !== 'transfer' && baseline.categoryId
              ? (vecs?.category?.[baseline.categoryId] ?? null)
              : null;
          const catActualSignals =
            type !== 'transfer' && selectedCategory?.id
              ? (vecs?.category?.[selectedCategory.id] ?? null)
              : null;
          recordModelTelemetryEvent({
            eventType: 'manual_tx_saved',
            accountOk:
              !baseline.accountFromParam && baseline.accountId
                ? baseline.accountId === selectedAccount.id
                : null,
            typeOk: baseline.type ? baseline.type === type : null,
            categoryOk:
              type !== 'transfer' && baseline.categoryId && selectedCategory?.id
                ? baseline.categoryId === selectedCategory.id
                : null,
            amountPillOk:
              baseline.pillAmounts.length > 0
                ? baseline.pillAmounts.some((p) => Math.abs(p - amount) < 0.01)
                : null,
            latencyMs: baseline.latencyMs,
            predicted: {
              accountId: baseline.accountId,
              type: baseline.type,
              categoryId: baseline.categoryId,
              hasTopAmount: baseline.topAmount !== null,
              reason: baseline.reason,
            },
            actual: {
              accountId: selectedAccount.id,
              type,
              categoryId: type === 'transfer' ? null : (selectedCategory?.id ?? null),
              amountBucket: bucketTelemetryAmount(convertedAmount ?? amount),
            },
            features: {
              hasLocation: baseline.hasLocation,
              fineNearbyCount: baseline.fineNearbyCount,
              coarseNearbyCount: baseline.coarseNearbyCount,
              hasSequenceContext: baseline.hasSequenceContext,
              dueRecurringCount: baseline.dueRecurringCount,
              timeBucket: baseline.timeBucket,
              isWeekend: baseline.isWeekend,
              isPaydayWindow: baseline.isPaydayWindow,
              hasMerchant: Boolean(payee.trim()),
              isCrossCurrency: isForeignCurrency,
            },
            signalAttribution: {
              predictedSignals: catPredSignals,
              actualSignals: catActualSignals,
            },
            activeWeightsSummary: {
              manualConfirmations: weightsProfile.sampleCounts.manualConfirmations,
              smsConfirmations: weightsProfile.sampleCounts.smsConfirmations,
              summaryBadges: weightsProfile.summaryBadges,
            },
          });
        } catch {
          // non-fatal telemetry log error
        }
      }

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
      triggerSuccessHaptic();
      notifyDataChanged();
      const sign = type === 'income' ? '+' : type === 'transfer' ? '⇄ ' : '-';
      showToast({
        message: `Saved ${sign}${formatMoney(created.amount)} ${created.currency}`,
        tone: 'success',
        actionLabel: 'Undo',
        onAction: () => {
          deleteTransaction(created.id);
          notifyDataChanged();
        },
      });
      onSavedSuccess();
    } catch (e: unknown) {
      Alert.alert('Error Saving Transaction', getErrorMessage(e, 'Unknown error'));
    }
  }, [
    amountStr,
    convertedAmount,
    customDateTime,
    effectiveCurrency,
    exchangeRate,
    isForeignCurrency,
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

  const payeeSuggestions = useMemo(
    () => (type === 'transfer' ? [] : listPayeeSuggestions(type, payee, 5)),
    [type, payee, categories]
  );

  const selectedCategoryPath = selectedCategory
    ? categoryPathMap.get(selectedCategory.id) || selectedCategory.name
    : 'None';

  return {
    type,
    amountStr,
    setAmountStr,
    parsedAmount,
    effectiveCurrency,
    isForeignCurrency,
    exchangeRate,
    convertedAmount,
    handleSelectCurrency,
    handleOverrideExchangeRate,
    handleOverrideConvertedAmount,
    amountPills,
    payee,
    setPayee,
    payeeSuggestions,
    handlePickPayeeSuggestion,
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
    handlePickAmountPill,
    handleSave,
  };
}
