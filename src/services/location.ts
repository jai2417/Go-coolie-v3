import { apiRequest } from './api';

export interface GeocodeResult {
  label: string;
  address: string;
  display_name: string;
  lat: number;
  lng: number;
  type: string;
}

export interface ReverseGeocodeResult {
  lat: number;
  lng: number;
  address: string | null;
  display_name?: string | null;
  fallback_label: string;
  unavailable: boolean;
}

export interface RoadRouteResult {
  available: boolean;
  provider?: string;
  arrived?: boolean;
  geometry?: [number, number][];
  distance_meters?: number;
  distance_km?: number;
  duration_seconds?: number;
  eta_minutes?: number;
  reason?: string;
  message?: string;
}

export async function geocodeAddress(query: string): Promise<{
  results: GeocodeResult[];
  unavailable?: boolean;
  message?: string;
}> {
  const qs = new URLSearchParams({ q: query.trim() });
  return apiRequest(`/location/geocode?${qs}`);
}

export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult> {
  const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  return apiRequest(`/location/reverse?${qs}`);
}

export async function fetchRoadRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): Promise<RoadRouteResult> {
  const qs = new URLSearchParams({
    fromLat: String(fromLat),
    fromLng: String(fromLng),
    toLat: String(toLat),
    toLng: String(toLng),
  });
  return apiRequest(`/location/route?${qs}`);
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatRelativeTime(isoString?: string | null): string {
  if (!isoString) return 'Not available';
  const ms = new Date(isoString).getTime();
  if (Number.isNaN(ms)) return 'Not available';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export function describeGeolocationError(err: GeolocationPositionError | Error | unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as GeolocationPositionError).code;
    if (code === 1) {
      return 'Location permission denied. Please allow location access in your browser settings.';
    }
    if (code === 2) {
      return 'Current GPS location is unavailable on this device right now.';
    }
    if (code === 3) {
      return 'GPS lookup timed out. Move to an open area or retry.';
    }
  }
  return err instanceof Error ? err.message : 'Unable to detect GPS location.';
}

export function getBrowserPosition(
  options: PositionOptions = { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Geolocation is not supported by your browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => reject(new Error(describeGeolocationError(err))),
      options
    );
  });
}
