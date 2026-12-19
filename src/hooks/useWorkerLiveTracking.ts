import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../services/api';
import { describeGeolocationError, getBrowserPosition, haversineMeters } from '../services/location';

export interface WorkerTrackingStatus {
  active: boolean;
  coords: [number, number] | null;
  lastUpdatedAt: string | null;
  error: string | null;
  permissionDenied: boolean;
  uploading: boolean;
  retry: () => void;
}

const MIN_DISTANCE_METERS = 15;
const MIN_UPLOAD_INTERVAL_MS = 5000;
const HEARTBEAT_INTERVAL_MS = 15000;

/**
 * Watches the worker's real browser GPS while they have ACCEPTED or ACTIVE jobs
 * and syncs coordinates to `/api/workers/location` with movement + time throttling.
 */
export function useWorkerLiveTracking(
  enabled: boolean,
  onSync?: (lat: number, lng: number, updatedAt: string) => void
): WorkerTrackingStatus {
  const [coords, setCoords] = useState<[number, number] | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);

  const lastSentCoordsRef = useRef<[number, number] | null>(null);
  const lastSentAtRef = useRef<number>(0);
  const inFlightRef = useRef(false);
  const onSyncRef = useRef(onSync);
  useEffect(() => {
    onSyncRef.current = onSync;
  }, [onSync]);

  const pushPosition = useCallback(async (lat: number, lng: number, force = false) => {
    const roundedLat = Number(lat.toFixed(6));
    const roundedLng = Number(lng.toFixed(6));
    setCoords([roundedLat, roundedLng]);
    setError(null);
    setPermissionDenied(false);

    const now = Date.now();
    const prev = lastSentCoordsRef.current;
    const elapsed = now - lastSentAtRef.current;
    const movedMeters = prev ? haversineMeters(prev[0], prev[1], roundedLat, roundedLng) : Infinity;

    const shouldUpload =
      force ||
      !prev ||
      (movedMeters >= MIN_DISTANCE_METERS && elapsed >= MIN_UPLOAD_INTERVAL_MS) ||
      elapsed >= HEARTBEAT_INTERVAL_MS;

    if (!shouldUpload || inFlightRef.current) return;

    inFlightRef.current = true;
    setUploading(true);
    try {
      const res = await apiRequest<{
        latitude: number;
        longitude: number;
        location_updated_at: string;
      }>('/workers/location', {
        method: 'PATCH',
        body: JSON.stringify({ latitude: roundedLat, longitude: roundedLng }),
      });
      lastSentCoordsRef.current = [roundedLat, roundedLng];
      lastSentAtRef.current = Date.now();
      setLastUpdatedAt(res.location_updated_at);
      onSyncRef.current?.(roundedLat, roundedLng, res.location_updated_at);
    } catch {
      // Keep watching silently; UI still keeps last known timestamp
    } finally {
      inFlightRef.current = false;
      setUploading(false);
    }
  }, []);

  const retry = useCallback(() => {
    setError(null);
    setPermissionDenied(false);
    getBrowserPosition({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
      .then((pos) => {
        pushPosition(pos.lat, pos.lng, true);
        setRetryNonce((n) => n + 1);
      })
      .catch((err) => {
        const denied =
          typeof err === 'object' && err !== null && 'code' in err && (err as { code: number }).code === 1;
        setPermissionDenied(denied);
        setError(describeGeolocationError(err));
      });
  }, [pushPosition]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return;
    }

    let cancelled = false;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (cancelled) return;
        void pushPosition(pos.coords.latitude, pos.coords.longitude);
      },
      (geoErr) => {
        if (cancelled) return;
        setPermissionDenied(geoErr.code === 1);
        setError(describeGeolocationError(geoErr));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      }
    );

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [enabled, pushPosition, retryNonce]);

  const geoUnsupportedError =
    enabled && (typeof navigator === 'undefined' || !navigator.geolocation)
      ? 'Geolocation is not supported by this browser.'
      : null;
  const effectiveError = enabled ? error ?? geoUnsupportedError : null;
  const effectivePermissionDenied = enabled ? permissionDenied : false;

  return {
    active: enabled && !effectivePermissionDenied && !effectiveError && Boolean(coords),
    coords,
    lastUpdatedAt,
    error: effectiveError,
    permissionDenied: effectivePermissionDenied,
    uploading,
    retry,
  };
}

const DEFAULT_TRACKING_STATUS: WorkerTrackingStatus = {
  active: false,
  coords: null,
  lastUpdatedAt: null,
  error: null,
  permissionDenied: false,
  uploading: false,
  retry: () => undefined,
};

const WorkerTrackingContext = createContext<WorkerTrackingStatus>(DEFAULT_TRACKING_STATUS);

export const WorkerTrackingProvider: React.FC<{
  value: WorkerTrackingStatus;
  children: React.ReactNode;
}> = ({ value, children }) =>
  React.createElement(WorkerTrackingContext.Provider, { value }, children);

export function useWorkerTrackingStatus(): WorkerTrackingStatus {
  return useContext(WorkerTrackingContext);
}
