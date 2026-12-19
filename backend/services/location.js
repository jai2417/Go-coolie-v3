import { cleanStr, haversineKm, httpError } from '../utils/helpers.js';

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org';
const OSRM_BASE = 'https://router.project-osrm.org';
const USER_AGENT = 'GoCoolieApp/1.0 (https://localhost)';
const PROVIDER_TIMEOUT_MS = 8000;

const geocodeCache = new Map();
const reverseCache = new Map();
const routeCache = new Map();

function getCached(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(cache, key, value, ttlMs, maxEntries = 300) {
  if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function validateCoordPair(rawLat, rawLng) {
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (
    rawLat === undefined ||
    rawLat === null ||
    rawLat === '' ||
    rawLng === undefined ||
    rawLng === null ||
    rawLng === '' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    throw httpError(400, 'Valid latitude and longitude coordinates are required', 'INVALID_COORDINATES');
  }
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

function formatReadableAddress(item) {
  const addr = item?.address || {};
  const houseRoad = [addr.house_number, addr.road || addr.pedestrian || addr.residential]
    .filter(Boolean)
    .join(' ');
  const parts = [
    addr.building || addr.amenity || addr.shop || addr.office,
    houseRoad,
    addr.neighbourhood || addr.suburb || addr.quarter || addr.village || addr.town,
    addr.city || addr.state_district,
    addr.state,
    addr.postcode,
  ]
    .map((p) => (p ? String(p).trim() : ''))
    .filter(Boolean);

  const deduped = [];
  for (const p of parts) {
    if (!deduped.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      deduped.push(p);
    }
  }
  return deduped.join(', ') || cleanStr(item?.display_name || '', 255);
}

/**
 * Forward geocode an address/landmark query via OpenStreetMap Nominatim.
 */
export async function geocodeAddress(rawQuery, { fetchFn = fetch } = {}) {
  const q = cleanStr(rawQuery, 200);
  if (q.length < 3) {
    throw httpError(400, 'Please enter at least 3 characters to search for an address', 'QUERY_TOO_SHORT');
  }

  const cacheKey = q.toLowerCase();
  const cached = getCached(geocodeCache, cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    limit: '6',
    countrycodes: 'in',
    q,
  });

  let resp;
  try {
    resp = await fetchFn(`${NOMINATIM_BASE}/search?${params}`, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch {
    return { results: [], unavailable: true, message: 'Address search is temporarily unavailable' };
  }

  if (!resp.ok) {
    return { results: [], unavailable: true, message: 'Address search is temporarily unavailable' };
  }

  const data = await resp.json().catch(() => []);
  const results = (Array.isArray(data) ? data : [])
    .map((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const address = formatReadableAddress(item);
      return {
        label: item.name || address.split(',')[0] || address,
        address,
        display_name: item.display_name || address,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        type: item.type || item.class || 'place',
      };
    })
    .filter(Boolean);

  const payload = { results, unavailable: false };
  setCached(geocodeCache, cacheKey, payload, 15 * 60 * 1000);
  return payload;
}

/**
 * Reverse geocode coordinates into a readable address via OpenStreetMap Nominatim.
 */
export async function reverseGeocode(rawLat, rawLng, { fetchFn = fetch } = {}) {
  const { lat, lng } = validateCoordPair(rawLat, rawLng);
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = getCached(reverseCache, cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    zoom: '18',
    lat: String(lat),
    lon: String(lng),
  });

  let resp;
  try {
    resp = await fetchFn(`${NOMINATIM_BASE}/reverse?${params}`, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch {
    return {
      lat,
      lng,
      address: null,
      fallback_label: `Pinned location (${lat}, ${lng})`,
      unavailable: true,
    };
  }

  if (!resp.ok) {
    return {
      lat,
      lng,
      address: null,
      fallback_label: `Pinned location (${lat}, ${lng})`,
      unavailable: true,
    };
  }

  const data = await resp.json().catch(() => null);
  const address = data ? formatReadableAddress(data) : '';
  const payload = {
    lat,
    lng,
    address: address || null,
    display_name: data?.display_name || null,
    fallback_label: address || `Pinned location (${lat}, ${lng})`,
    unavailable: !address,
  };

  if (address) {
    setCached(reverseCache, cacheKey, payload, 30 * 60 * 1000);
  }
  return payload;
}

/**
 * Compute road-based route geometry, road distance, and ETA using OSRM driving directions.
 * Never returns a fake straight line when routing fails or no road route exists.
 */
export async function getRoadRoute({ fromLat, fromLng, toLat, toLng, fetchFn = fetch }) {
  const from = validateCoordPair(fromLat, fromLng);
  const to = validateCoordPair(toLat, toLng);
  const straightKm = haversineKm(from.lat, from.lng, to.lat, to.lng);

  // If worker is essentially at the destination (< 25m), avoid unnecessary external call
  if (straightKm !== null && straightKm < 0.025) {
    return {
      available: true,
      provider: 'osrm',
      arrived: true,
      geometry: [
        [from.lat, from.lng],
        [to.lat, to.lng],
      ],
      distance_meters: Math.round(straightKm * 1000),
      distance_km: Number(straightKm.toFixed(2)),
      duration_seconds: 0,
      eta_minutes: 1,
    };
  }

  const cacheKey = `${from.lat.toFixed(4)},${from.lng.toFixed(4)}->${to.lat.toFixed(4)},${to.lng.toFixed(4)}`;
  const cached = getCached(routeCache, cacheKey);
  if (cached) return cached;

  const url = `${OSRM_BASE}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=false`;

  let resp;
  try {
    resp = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  } catch {
    return {
      available: false,
      provider: 'osrm',
      reason: 'ROUTING_UNAVAILABLE',
      message: 'Road directions service is temporarily unreachable. Showing live positions only.',
    };
  }

  if (!resp.ok) {
    return {
      available: false,
      provider: 'osrm',
      reason: 'ROUTING_UNAVAILABLE',
      message: 'Unable to calculate road route right now. Showing live positions only.',
    };
  }

  const data = await resp.json().catch(() => null);
  const route = data?.code === 'Ok' ? data.routes?.[0] : null;
  const rawCoords = route?.geometry?.coordinates;

  if (!route || !Array.isArray(rawCoords) || rawCoords.length < 2) {
    return {
      available: false,
      provider: 'osrm',
      reason: 'NO_ROUTE',
      message: 'No drivable road route was found between these coordinates.',
    };
  }

  // Convert GeoJSON [lng, lat] to Leaflet [lat, lng]
  const geometry = rawCoords.map(([lng, lat]) => [Number(lat), Number(lng)]);
  const distanceMeters = Number(route.distance || 0);
  const durationSeconds = Number(route.duration || 0);

  const payload = {
    available: true,
    provider: 'osrm',
    arrived: distanceMeters < 40,
    geometry,
    distance_meters: Math.round(distanceMeters),
    distance_km: Number((distanceMeters / 1000).toFixed(2)),
    duration_seconds: Math.round(durationSeconds),
    eta_minutes: Math.max(1, Math.round(durationSeconds / 60)),
  };

  setCached(routeCache, cacheKey, payload, 30 * 1000);
  return payload;
}
