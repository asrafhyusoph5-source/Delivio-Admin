import type { City } from '../types';

/**
 * Normalizes a city id or name for matching by removing capitals, spaces, dashes,
 * and the standalone word "city".
 */
export function normalizeCityKey(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/\bcity\b/gi, '')
    .replace(/[\s\-_]+/g, '')
    .trim();
}

/**
 * Checks whether a cityId string matches an existing document ID in the cities collection.
 */
export function isExistingCityId(cityId: string | null | undefined, cities: City[]): boolean {
  const clean = (cityId || '').trim();
  if (!clean) return false;
  return cities.some((c) => c.id === clean);
}

/**
 * Finds the matching City document by comparing each city's id and name against value,
 * ignoring capitals, spaces, dashes, and the word "City".
 */
export function findMatchingCity(value: string | null | undefined, cities: City[]): City | null {
  const clean = (value || '').trim();
  if (!clean || cities.length === 0) return null;

  const exactId = cities.find((c) => c.id === clean);
  if (exactId) return exactId;

  const target = normalizeCityKey(clean);
  if (!target) return null;

  return (
    cities.find(
      (c) => normalizeCityKey(c.id) === target || normalizeCityKey(c.name) === target
    ) || null
  );
}

/**
 * Computes great-circle distance in kilometers between two lat/lng points.
 */
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

