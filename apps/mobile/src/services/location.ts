import { useEffect, useState } from 'react';
import { AppState, AppStateStatus, Platform } from 'react-native';
import * as Location from 'expo-location';

import {
  guessDefaultsFromLocation,
  isLocationGuessEnabled,
  LocationGuess,
} from '@/db/repo';

export const NEARBY_RADIUS_METERS = 20;

export interface LocationSnapshot {
  latitude: number | null;
  longitude: number | null;
  locationName: string | null;
  isoCountryCode: string | null;
  accuracy: number | null;
  permissionStatus: 'unknown' | 'granted' | 'denied';
  loading: boolean;
  updatedAt: number | null;
  guess: LocationGuess | null;
}

type Listener = (snapshot: LocationSnapshot) => void;

let currentSnapshot: LocationSnapshot = {
  latitude: null,
  longitude: null,
  locationName: null,
  isoCountryCode: null,
  accuracy: null,
  permissionStatus: 'unknown',
  loading: false,
  updatedAt: null,
  guess: null,
};

const listeners = new Set<Listener>();
let lifecycleInitialized = false;
let refreshInFlight: Promise<LocationSnapshot> | null = null;

function emit(patch: Partial<LocationSnapshot>) {
  currentSnapshot = { ...currentSnapshot, ...patch };
  for (const listener of listeners) {
    listener(currentSnapshot);
  }
}

export function getLocationSnapshot(): LocationSnapshot {
  return currentSnapshot;
}

export function subscribeLocation(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocationSnapshot(): LocationSnapshot {
  const [snap, setSnap] = useState<LocationSnapshot>(currentSnapshot);
  useEffect(() => subscribeLocation(setSnap), []);
  return snap;
}

function formatGeocodePlace(place: Location.LocationGeocodedAddress): string | null {
  const parts = [place.name, place.street, place.city]
    .map((p) => (p || '').trim())
    .filter(Boolean);
  const unique = Array.from(new Set(parts));
  return unique.length > 0 ? unique.slice(0, 2).join(', ') : null;
}

function applyCoords(latitude: number, longitude: number, accuracy: number | null) {
  let guess: LocationGuess | null = null;
  if (isLocationGuessEnabled()) {
    try {
      guess = guessDefaultsFromLocation(latitude, longitude, NEARBY_RADIUS_METERS);
    } catch (e) {
      console.warn('Location guess failed:', e);
    }
  }
  emit({
    latitude,
    longitude,
    accuracy,
    updatedAt: Date.now(),
    guess,
  });
}

export function recomputeLocationGuess(): void {
  if (!isLocationGuessEnabled()) {
    emit({ guess: null });
    return;
  }
  if (currentSnapshot.latitude !== null && currentSnapshot.longitude !== null) {
    applyCoords(currentSnapshot.latitude, currentSnapshot.longitude, currentSnapshot.accuracy);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

async function resolvePlaceName(latitude: number, longitude: number): Promise<{
  locationName: string | null;
  isoCountryCode: string | null;
}> {
  try {
    const places = await withTimeout(
      Location.reverseGeocodeAsync({ latitude, longitude }),
      3500
    );
    if (places && places.length > 0) {
      return {
        locationName: formatGeocodePlace(places[0]),
        isoCountryCode: places[0].isoCountryCode || null,
      };
    }
  } catch {
    // Offline or geocoder unavailable
  }
  return { locationName: null, isoCountryCode: null };
}

export async function captureCurrentLocationFast(): Promise<{
  latitude: number;
  longitude: number;
  locationName: string | null;
} | null> {
  if (Platform.OS === 'web') return null;
  try {
    const existing = await Location.getForegroundPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      const req = await Location.requestForegroundPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') {
      emit({ permissionStatus: 'denied' });
      return null;
    }
    emit({ permissionStatus: 'granted' });

    // Reuse snapshot if already fresh (< 60s)
    if (
      currentSnapshot.latitude !== null &&
      currentSnapshot.longitude !== null &&
      currentSnapshot.updatedAt !== null &&
      Date.now() - currentSnapshot.updatedAt <= 60_000
    ) {
      return {
        latitude: currentSnapshot.latitude,
        longitude: currentSnapshot.longitude,
        locationName: currentSnapshot.locationName,
      };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: 15 * 60 * 1000,
    }).catch(() => null);

    const balanced = await withTimeout(
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }),
      4000
    );

    const coords = balanced?.coords || lastKnown?.coords;
    if (!coords) return null;

    applyCoords(coords.latitude, coords.longitude, coords.accuracy ?? null);
    const geo = await resolvePlaceName(coords.latitude, coords.longitude);
    if (geo.locationName || geo.isoCountryCode) {
      emit({
        locationName: geo.locationName ?? currentSnapshot.locationName,
        isoCountryCode: geo.isoCountryCode ?? currentSnapshot.isoCountryCode,
      });
    }
    return {
      latitude: coords.latitude,
      longitude: coords.longitude,
      locationName: geo.locationName ?? currentSnapshot.locationName,
    };
  } catch (e) {
    console.warn('captureCurrentLocationFast error:', e);
    return null;
  }
}

export async function refreshLocationAndGuess(): Promise<LocationSnapshot> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    if (Platform.OS === 'web') {
      return currentSnapshot;
    }

    emit({ loading: true });
    try {
      const existing = await Location.getForegroundPermissionsAsync();
      let status = existing.status;
      if (status !== 'granted') {
        const req = await Location.requestForegroundPermissionsAsync();
        status = req.status;
      }

      if (status !== 'granted') {
        emit({ permissionStatus: 'denied', loading: false });
        return currentSnapshot;
      }

      emit({ permissionStatus: 'granted' });

      // 1. Immediate fix from last known position (no strict 50m drop that rejects indoor fixes)
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: 15 * 60 * 1000,
      }).catch(() => null);

      if (lastKnown?.coords) {
        applyCoords(
          lastKnown.coords.latitude,
          lastKnown.coords.longitude,
          lastKnown.coords.accuracy ?? null
        );
      }

      // 2. Fast balanced fix (~1s even indoors via Wi-Fi/cell + GPS)
      const balanced = await withTimeout(
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        4500
      );
      if (balanced?.coords) {
        applyCoords(
          balanced.coords.latitude,
          balanced.coords.longitude,
          balanced.coords.accuracy ?? null
        );
      }

      // 3. Best-effort high-accuracy upgrade (bounded timeout so it never hangs indoors)
      const fresh = await withTimeout(
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        }),
        6000
      );

      const coords = fresh?.coords || balanced?.coords || lastKnown?.coords;
      if (coords) {
        applyCoords(coords.latitude, coords.longitude, coords.accuracy ?? null);

        // Best-effort reverse geocode (never blocks offline)
        resolvePlaceName(coords.latitude, coords.longitude).then((geo) => {
          if (geo.locationName || geo.isoCountryCode) {
            emit({
              locationName: geo.locationName ?? currentSnapshot.locationName,
              isoCountryCode: geo.isoCountryCode ?? currentSnapshot.isoCountryCode,
            });
          }
        });
      }
    } catch (e) {
      console.warn('Location refresh error:', e);
    } finally {
      emit({ loading: false });
      refreshInFlight = null;
    }
    return currentSnapshot;
  })();

  return refreshInFlight;
}

export function initLocationLifecycle(): () => void {
  if (lifecycleInitialized) {
    return () => {};
  }
  lifecycleInitialized = true;

  // 1. Run immediately when app opens
  refreshLocationAndGuess();

  // 2. Re-run whenever app returns to foreground / screen is unblocked
  let prevState: string = AppState.currentState ?? 'active';
  const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (prevState !== 'active' && nextState === 'active') {
      refreshLocationAndGuess();
    }
    prevState = nextState;
  });

  return () => {
    sub.remove();
    lifecycleInitialized = false;
  };
}
