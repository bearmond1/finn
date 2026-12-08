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

      // Fast initial fix from last known position so UI presets immediately
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: 60000,
        requiredAccuracy: 50,
      }).catch(() => null);

      if (lastKnown?.coords) {
        applyCoords(
          lastKnown.coords.latitude,
          lastKnown.coords.longitude,
          lastKnown.coords.accuracy ?? null
        );
      }

      // High-accuracy fresh fix for 10-20m matching
      const fresh = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      }).catch(() => null);

      const coords = fresh?.coords || lastKnown?.coords;
      if (coords) {
        applyCoords(coords.latitude, coords.longitude, coords.accuracy ?? null);

        // Best-effort reverse geocode (never blocks offline)
        Location.reverseGeocodeAsync({
          latitude: coords.latitude,
          longitude: coords.longitude,
        })
          .then((places) => {
            if (places && places.length > 0) {
              const formatted = formatGeocodePlace(places[0]);
              const iso = places[0].isoCountryCode || null;
              emit({
                locationName: formatted ?? currentSnapshot.locationName,
                isoCountryCode: iso ?? currentSnapshot.isoCountryCode,
              });
            }
          })
          .catch(() => {
            // Offline or geocoder unavailable; coordinates are still saved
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
