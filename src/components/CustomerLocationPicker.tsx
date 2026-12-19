import React, { useState } from 'react';
import { CheckCircle2, Loader2, LocateFixed, MapPin, Search } from 'lucide-react';
import { LeafletMap } from './LeafletMap';
import {
  geocodeAddress,
  getBrowserPosition,
  reverseGeocode,
  type GeocodeResult,
} from '../services/location';
import { useToast } from '../hooks/useToast';
import type { CustomerAddress } from '../types';

export interface SelectedLocationValue {
  address: string;
  lat: number;
  lng: number;
  source: 'gps' | 'manual';
}

interface CustomerLocationPickerProps {
  address: string;
  coords: [number, number];
  onChange: (next: SelectedLocationValue) => void;
  title?: string;
  addressLabel?: string;
  addressPlaceholder?: string;
  savedAddresses?: CustomerAddress[];
  onCurrentGpsDetected?: (detected: { address: string; lat: number; lng: number }) => void;
  heightClass?: string;
  required?: boolean;
}

export const CustomerLocationPicker: React.FC<CustomerLocationPickerProps> = ({
  address,
  coords,
  onChange,
  title = 'Location',
  addressLabel = 'Address *',
  addressPlaceholder = 'Flat / Street / Area / Landmark',
  savedAddresses = [],
  onCurrentGpsDetected,
  heightClass = 'h-48',
  required = true,
}) => {
  const { toast } = useToast();
  const [mode, setMode] = useState<'current' | 'manual'>('manual');
  const [detectingGps, setDetectingGps] = useState(false);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [gpsPendingConfirm, setGpsPendingConfirm] = useState<{
    address: string;
    lat: number;
    lng: number;
    accuracy: number;
  } | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<GeocodeResult[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  async function resolveCoordsToAddress(lat: number, lng: number, source: 'gps' | 'manual') {
    setResolvingAddress(true);
    try {
      const rev = await reverseGeocode(lat, lng);
      const readable = rev.address || address || rev.fallback_label;
      if (source === 'gps') {
        const detected = { address: readable, lat, lng };
        onCurrentGpsDetected?.(detected);
      }
      onChange({ address: readable, lat, lng, source });
      if (rev.unavailable) {
        toast('Coordinates pinned. Please verify or type the street address.', 'info');
      }
    } catch {
      onChange({ address: address || `Pinned location (${lat}, ${lng})`, lat, lng, source });
    } finally {
      setResolvingAddress(false);
    }
  }

  async function handleDetectCurrentLocation() {
    setMode('current');
    setDetectingGps(true);
    setSearchResults([]);
    setSearchMessage(null);
    try {
      const pos = await getBrowserPosition();
      const rev = await reverseGeocode(pos.lat, pos.lng);
      const readable = rev.address || rev.fallback_label;
      setGpsPendingConfirm({
        address: readable,
        lat: pos.lat,
        lng: pos.lng,
        accuracy: pos.accuracy,
      });
      onCurrentGpsDetected?.({ address: readable, lat: pos.lat, lng: pos.lng });
      onChange({ address: readable, lat: pos.lat, lng: pos.lng, source: 'gps' });
      toast('Current GPS location detected. Confirm or refine below.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Unable to detect current location', 'warning');
    } finally {
      setDetectingGps(false);
    }
  }

  async function handleSearch() {
    const q = searchQuery.trim();
    if (q.length < 3) {
      toast('Enter at least 3 characters to search an address or landmark', 'warning');
      return;
    }
    setSearching(true);
    setSearchMessage(null);
    try {
      const res = await geocodeAddress(q);
      setSearchResults(res.results);
      if (res.unavailable) {
        setSearchMessage(res.message || 'Address search is temporarily unavailable.');
      } else if (res.results.length === 0) {
        setSearchMessage('No matching places found. Try a broader area or drag the map pin.');
      }
    } catch (err) {
      setSearchResults([]);
      setSearchMessage(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-3 p-3.5 rounded-xl border border-border bg-parchment/50">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-mid">{title}</span>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={handleDetectCurrentLocation}
            disabled={detectingGps}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold border transition-colors ${
              mode === 'current'
                ? 'bg-gold border-gold text-white'
                : 'bg-white border-border text-charcoal hover:border-gold'
            }`}
          >
            {detectingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <LocateFixed className="w-3.5 h-3.5" />
            )}
            <span>{detectingGps ? 'Detecting...' : 'Use Current Location'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold border transition-colors ${
              mode === 'manual'
                ? 'bg-walnut border-walnut text-white'
                : 'bg-white border-border text-charcoal hover:border-gold'
            }`}
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Select Location</span>
          </button>
        </div>
      </div>

      {gpsPendingConfirm && mode === 'current' && (
        <div className="p-2.5 rounded-lg bg-sage-light border border-sage text-xs text-sage-d flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="font-bold flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Detected GPS (±{gpsPendingConfirm.accuracy}m)
            </div>
            <div className="text-[11px] truncate">{gpsPendingConfirm.address}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              onChange({
                address: address.trim() || gpsPendingConfirm.address,
                lat: coords[0],
                lng: coords[1],
                source: 'gps',
              });
              setGpsPendingConfirm(null);
              toast('Detected location confirmed!', 'success');
            }}
            className="px-2.5 py-1 rounded bg-sage text-white text-[11px] font-bold shrink-0"
          >
            Confirm Location
          </button>
        </div>
      )}

      {savedAddresses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {savedAddresses.map((sa) => (
            <button
              key={sa.id}
              type="button"
              onClick={() => {
                setMode('manual');
                setGpsPendingConfirm(null);
                onChange({
                  address: sa.address_line,
                  lat: Number(sa.latitude ?? coords[0]),
                  lng: Number(sa.longitude ?? coords[1]),
                  source: 'manual',
                });
              }}
              className="px-2.5 py-1 rounded-full bg-white border border-border hover:border-gold text-[11px] font-semibold text-charcoal"
            >
              {sa.label === 'Work' ? '💼' : '🏠'} {sa.label}
              {sa.is_default ? ' (Default)' : ''}
            </button>
          ))}
        </div>
      )}

      {/* Address / Landmark Search */}
      <div className="space-y-1.5">
        <div className="flex gap-2">
          <input
            type="text"
            className="gc-input py-2 text-xs flex-1"
            placeholder="Search street, area, building, or landmark..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleSearch();
              }
            }}
          />
          <button
            type="button"
            disabled={searching}
            onClick={() => void handleSearch()}
            className="px-3.5 py-2 rounded-md bg-white border border-border hover:border-gold text-xs font-bold text-charcoal inline-flex items-center gap-1 shrink-0"
          >
            {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            <span>Search</span>
          </button>
        </div>

        {searchMessage && <div className="text-[11px] text-mid">{searchMessage}</div>}

        {searchResults.length > 0 && (
          <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-white divide-y divide-border">
            {searchResults.map((item, idx) => (
              <button
                key={`${item.lat}-${item.lng}-${idx}`}
                type="button"
                onClick={() => {
                  setMode('manual');
                  setGpsPendingConfirm(null);
                  setSearchResults([]);
                  onChange({
                    address: item.address,
                    lat: item.lat,
                    lng: item.lng,
                    source: 'manual',
                  });
                }}
                className="w-full text-left px-3 py-2 hover:bg-gold-light/60 transition-colors"
              >
                <div className="text-xs font-bold text-charcoal">{item.label}</div>
                <div className="text-[11px] text-mid truncate">{item.display_name}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Map with Click & Draggable Marker */}
      <div>
        <div className="flex items-center justify-between text-[11px] text-mid mb-1">
          <span>Click map or drag pin to exact service spot</span>
          <span className="font-mono-num">
            {resolvingAddress ? 'Resolving address...' : `${coords[0].toFixed(5)}, ${coords[1].toFixed(5)}`}
          </span>
        </div>
        <LeafletMap
          center={coords}
          zoom={15}
          heightClass={heightClass}
          onPickLocation={(lat, lng) => {
            setMode('manual');
            setGpsPendingConfirm(null);
            void resolveCoordsToAddress(lat, lng, 'manual');
          }}
          markers={[
            {
              id: 'selected-location',
              lat: coords[0],
              lng: coords[1],
              title: 'Selected Location',
              subtitle: address || `${coords[0]}, ${coords[1]}`,
              emoji: '📍',
              draggable: true,
              onDragEnd: (lat, lng) => {
                setMode('manual');
                setGpsPendingConfirm(null);
                void resolveCoordsToAddress(lat, lng, 'manual');
              },
            },
          ]}
        />
      </div>

      {/* Readable Editable Address Field */}
      <div>
        <label className="block text-[11px] font-bold uppercase tracking-wider text-mid mb-1">
          {addressLabel}
        </label>
        <input
          required={required}
          className="gc-input"
          placeholder={addressPlaceholder}
          value={address}
          onChange={(e) =>
            onChange({
              address: e.target.value,
              lat: coords[0],
              lng: coords[1],
              source: mode === 'current' ? 'gps' : 'manual',
            })
          }
        />
      </div>
    </div>
  );
};
