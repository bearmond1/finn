export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function boundingBoxForRadius(
  latitude: number,
  longitude: number,
  radiusMeters: number,
  minLatDelta = 0.0003
): { minLat: number; maxLat: number; minLon: number; maxLon: number } {
  const latDelta = Math.max(radiusMeters / 111000, minLatDelta);
  const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.1);
  const lonDelta = latDelta / cosLat;
  return {
    minLat: latitude - latDelta,
    maxLat: latitude + latDelta,
    minLon: longitude - lonDelta,
    maxLon: longitude + lonDelta,
  };
}

export interface GeocodeAddressLike {
  name?: string | null;
  street?: string | null;
  district?: string | null;
  city?: string | null;
  subregion?: string | null;
}

export function formatGeocodePlace(place: GeocodeAddressLike | null | undefined): string | null {
  if (!place) return null;
  const parts = [
    place.name && place.name !== place.street ? place.name : null,
    place.street,
    place.district || place.city || place.subregion,
  ].filter(Boolean);
  return parts.length > 0 ? Array.from(new Set(parts)).join(', ') : null;
}
