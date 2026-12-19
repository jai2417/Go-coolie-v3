import React, { useEffect, useRef } from 'react';
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';

export interface MapMarkerPoint {
  id: string | number;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  emoji?: string;
  draggable?: boolean;
  onDragEnd?: (lat: number, lng: number) => void;
  onClick?: () => void;
}

interface LeafletMapProps {
  center: [number, number];
  zoom?: number;
  heightClass?: string;
  markers?: MapMarkerPoint[];
  radiusKm?: number;
  routeLine?: [number, number][];
  fitBoundsPoints?: [number, number][];
  onPickLocation?: (lat: number, lng: number) => void;
}

function createEmojiIcon(emoji: string) {
  return L.divIcon({
    className: 'gc-leaflet-pin',
    html: `<div style="width:36px;height:36px;border-radius:12px;background:#FFFFFF;border:2.5px solid #C8872A;box-shadow:0 4px 12px rgba(44,40,32,0.25);display:flex;align-items:center;justify-content:center;font-size:18px;">${emoji}</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

const RecenterMap: React.FC<{ center: [number, number]; disabled?: boolean }> = ({
  center,
  disabled,
}) => {
  const map = useMap();
  const prevRef = useRef<string>('');
  const [lat, lng] = center;

  useEffect(() => {
    if (disabled) return;
    const key = `${lat.toFixed(6)},${lng.toFixed(6)}`;
    if (prevRef.current === key) return;
    prevRef.current = key;
    map.setView([lat, lng]);
  }, [disabled, lat, lng, map]);

  return null;
};

const FitBoundsController: React.FC<{ points?: [number, number][] }> = ({ points }) => {
  const map = useMap();
  const prevKeyRef = useRef<string>('');

  useEffect(() => {
    if (!points || points.length < 2) return;
    const key = points
      .map(([lat, lng]) => `${lat.toFixed(4)},${lng.toFixed(4)}`)
      .join('|');
    if (prevKeyRef.current === key) return;
    prevKeyRef.current = key;

    const bounds = L.latLngBounds(points.map(([lat, lng]) => L.latLng(lat, lng)));
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
    }
  }, [map, points]);

  return null;
};

const ClickPicker: React.FC<{ onPick?: (lat: number, lng: number) => void }> = ({ onPick }) => {
  useMapEvents({
    click(e) {
      if (onPick) onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    },
  });
  return null;
};

export const LeafletMap: React.FC<LeafletMapProps> = ({
  center,
  zoom = 13,
  heightClass = 'h-60',
  markers = [],
  radiusKm,
  routeLine,
  fitBoundsPoints,
  onPickLocation,
}) => {
  const hasFitBounds = Boolean(fitBoundsPoints && fitBoundsPoints.length >= 2);

  return (
    <div className={`w-full ${heightClass} rounded-xl overflow-hidden border border-border shadow-card`}>
      <MapContainer center={center} zoom={zoom} className="w-full h-full" scrollWheelZoom={false}>
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <RecenterMap center={center} disabled={hasFitBounds} />
        <FitBoundsController points={fitBoundsPoints} />
        {onPickLocation && <ClickPicker onPick={onPickLocation} />}

        {radiusKm && radiusKm > 0 && (
          <Circle
            center={center}
            radius={radiusKm * 1000}
            pathOptions={{
              color: '#C8872A',
              fillColor: '#E8A94A',
              fillOpacity: 0.14,
              dashArray: '6 6',
            }}
          />
        )}

        {routeLine && routeLine.length >= 2 && (
          <>
            <Polyline
              positions={routeLine}
              pathOptions={{ color: '#FFFFFF', weight: 8, opacity: 0.85, lineJoin: 'round' }}
            />
            <Polyline
              positions={routeLine}
              pathOptions={{ color: '#2563EB', weight: 5, opacity: 0.95, lineJoin: 'round' }}
            />
          </>
        )}

        {markers.map((m) => (
          <Marker
            key={m.id}
            position={[m.lat, m.lng]}
            icon={createEmojiIcon(m.emoji || '📍')}
            draggable={Boolean(m.draggable)}
            eventHandlers={{
              ...(m.onClick ? { click: m.onClick } : {}),
              ...(m.onDragEnd
                ? {
                    dragend: (e) => {
                      const pos = e.target.getLatLng();
                      m.onDragEnd?.(
                        Number(pos.lat.toFixed(6)),
                        Number(pos.lng.toFixed(6))
                      );
                    },
                  }
                : {}),
            }}
          >
            <Popup>
              <div className="text-xs font-semibold text-charcoal">{m.title}</div>
              {m.subtitle && <div className="text-[11px] text-mid mt-0.5">{m.subtitle}</div>}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
};
