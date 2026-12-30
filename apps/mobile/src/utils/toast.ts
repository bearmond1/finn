/**
 * Lightweight global toast / snackbar and SQLite mutation event bus.
 * Allows instant non-blocking feedback with optional Undo actions across routes.
 */

export type ToastTone = 'default' | 'success' | 'warning' | 'danger';

export interface ToastPayload {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: ToastTone;
  durationMs?: number;
}

type ToastListener = (toast: ToastPayload | null) => void;
type DataChangeListener = () => void;

let nextToastId = 1;
let currentToast: ToastPayload | null = null;
const toastListeners = new Set<ToastListener>();
const dataListeners = new Set<DataChangeListener>();

export function showToast(input: Omit<ToastPayload, 'id'>): number {
  const payload: ToastPayload = {
    id: nextToastId++,
    tone: 'default',
    durationMs: input.onAction ? 4500 : 2600,
    ...input,
  };
  currentToast = payload;
  for (const listener of toastListeners) {
    listener(currentToast);
  }
  return payload.id;
}

export function dismissToast(id?: number): void {
  if (id !== undefined && currentToast && currentToast.id !== id) {
    return;
  }
  currentToast = null;
  for (const listener of toastListeners) {
    listener(null);
  }
}

export function subscribeToast(listener: ToastListener): () => void {
  toastListeners.add(listener);
  listener(currentToast);
  return () => {
    toastListeners.delete(listener);
  };
}

export function notifyDataChanged(): void {
  for (const listener of dataListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeDataChanged(listener: DataChangeListener): () => void {
  dataListeners.add(listener);
  return () => {
    dataListeners.delete(listener);
  };
}
