import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MapPin,
  Loader2,
  AlertCircle,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { LIMITS, type LocationState } from '../shared/constants';

interface LocationPickerProps {
  location: LocationState;
  onLocationChange: (loc: LocationState) => void;
  placeholder: string;
  disabled?: boolean;
}

export const LocationPicker: React.FC<LocationPickerProps> = ({
  location,
  onLocationChange,
  placeholder,
  disabled = false,
}) => {
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [lowAccuracyWarning, setLowAccuracyWarning] = useState(false);

  const autoTriedRef = useRef(false);
  const addressRef = useRef(location.address);
  addressRef.current = location.address;
  const onChangeRef = useRef(onLocationChange);
  onChangeRef.current = onLocationChange;

  const detectLocation = useCallback((isAuto = false) => {
    setError(null);
    setStatusMessage(null);
    setLowAccuracyWarning(false);

    if (
      !window.isSecureContext &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      if (!isAuto) {
        setError('GPS location requires HTTPS (or localhost). Please enter your address manually below.');
      }
      return;
    }

    if (!navigator.geolocation) {
      if (!isAuto) {
        setError('Your browser does not support GPS geolocation. Please enter your address manually below.');
      }
      return;
    }

    setDetecting(true);
    setStatusMessage(isAuto ? 'Auto-detecting your location...' : 'Waiting for GPS signal...');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        const accuracyMeters = pos.coords.accuracy;

        if (accuracyMeters > 100) {
          setLowAccuracyWarning(true);
        }

        // Preserve real detected coordinates immediately even before reverse geocode completes
        onChangeRef.current({
          address: addressRef.current,
          source: 'gps',
          latitude,
          longitude,
          accuracyMeters,
        });

        setStatusMessage('Coordinates detected. Looking up readable street address...');

        try {
          const resp = await fetch('/api/reverse-geocode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ latitude, longitude }),
          });
          const data = (await resp.json().catch(() => ({}))) as {
            address?: string;
            error?: string;
          };

          if (!resp.ok || !data.address) {
            setStatusMessage(null);
            setError(
              data.error ||
                'GPS coordinates were captured, but address lookup failed. Please enter or refine the address manually.'
            );
            return;
          }

          onChangeRef.current({
            address: data.address.slice(0, LIMITS.locationAddressMax),
            source: 'gps',
            latitude,
            longitude,
            accuracyMeters,
          });
          setStatusMessage('Location auto-detected. You can edit the address below if needed.');
        } catch {
          setStatusMessage(null);
          setError(
            'GPS coordinates were captured, but the reverse-geocoding service could not be reached. Please type your address manually.'
          );
        } finally {
          setDetecting(false);
        }
      },
      (geoErr) => {
        setDetecting(false);
        setStatusMessage(null);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError(
            'Location permission was denied. Enable location access in your browser settings to retry, or enter your address manually below.'
          );
        } else if (geoErr.code === geoErr.POSITION_UNAVAILABLE) {
          setError(
            'GPS position is currently unavailable on this device. Please enter your address manually below.'
          );
        } else if (geoErr.code === geoErr.TIMEOUT) {
          setError(
            'Location detection timed out. Move to an area with better signal and retry, or enter your address manually.'
          );
        } else {
          setError('Unable to detect your location. Please enter your address manually below.');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, []);

  // Auto-detect real device GPS once when the report form opens
  useEffect(() => {
    if (autoTriedRef.current || disabled) return;
    if (location.address.trim() || (typeof location.latitude === 'number' && typeof location.longitude === 'number')) {
      autoTriedRef.current = true;
      return;
    }
    autoTriedRef.current = true;

    let cancelled = false;
    const run = async () => {
      if (navigator.permissions && typeof navigator.permissions.query === 'function') {
        try {
          const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
          if (cancelled) return;
          if (perm.state === 'denied') {
            setError('Location permission is blocked in your browser. Enable it and click "Refresh Location", or type your address manually.');
            return;
          }
        } catch {
          // Fall through to geolocation request if Permissions API is unavailable
        }
      }
      if (!cancelled) {
        detectLocation(true);
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [detectLocation, disabled, location.address, location.latitude, location.longitude]);

  const hasCoords =
    location.source === 'gps' &&
    typeof location.latitude === 'number' &&
    typeof location.longitude === 'number';

  const osmEmbedUrl = hasCoords
    ? (() => {
        const lat = location.latitude!;
        const lon = location.longitude!;
        const d = 0.004;
        const bbox = `${(lon - d).toFixed(6)},${(lat - d).toFixed(6)},${(lon + d).toFixed(6)},${(lat + d).toFixed(6)}`;
        return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${lat.toFixed(6)},${lon.toFixed(6)}`;
      })()
    : '';

  const osmViewUrl = hasCoords
    ? `https://www.openstreetmap.org/?mlat=${location.latitude!.toFixed(6)}&mlon=${location.longitude!.toFixed(6)}#map=17/${location.latitude!.toFixed(6)}/${location.longitude!.toFixed(6)}`
    : '';

  return (
    <div className="glass-panel rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Issue Location (Required)</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Automatically detects your location using device GPS when available. Click Refresh Location to detect again, or edit manually.
          </p>
        </div>
        <button
          type="button"
          onClick={() => detectLocation(false)}
          disabled={disabled || detecting}
          className="glow-btn px-4 py-2 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          {detecting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <MapPin className="w-3.5 h-3.5" />
          )}
          {detecting ? 'Detecting...' : 'Refresh Location'}
        </button>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="location-address-input" className="text-xs text-slate-300 font-medium">
          Confirmed Address / Landmark
        </label>
        <textarea
          id="location-address-input"
          rows={2}
          maxLength={LIMITS.locationAddressMax}
          value={location.address}
          onChange={(e) =>
            onLocationChange({
              ...location,
              address: e.target.value,
              source: hasCoords ? 'gps' : 'manual',
            })
          }
          placeholder={placeholder}
          disabled={disabled}
          className="w-full rounded-xl bg-slate-950/90 border border-slate-700 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-cyan-400 focus:outline-none resize-none"
        />
        <div className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-400">
          <span>
            Source: {hasCoords ? 'Browser GPS (editable)' : 'Manual entry'}
          </span>
          <span className="tabular-nums">
            {location.address.length}/{LIMITS.locationAddressMax}
          </span>
        </div>
      </div>

      {hasCoords && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2">
            <span className="font-mono tabular-nums">
              {location.latitude!.toFixed(6)}, {location.longitude!.toFixed(6)}
              {typeof location.accuracyMeters === 'number'
                ? ` · ±${Math.round(location.accuracyMeters)}m`
                : ''}
            </span>
            <a
              href={osmViewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 font-medium whitespace-nowrap"
            >
              Open Map <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="rounded-xl overflow-hidden border border-cyan-400/25 bg-slate-950 h-48">
            <iframe
              title="Detected complaint location map preview"
              src={osmEmbedUrl}
              className="w-full h-full border-0"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      )}

      {lowAccuracyWarning && hasCoords && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/35 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <span>
            GPS accuracy is approximately ±{Math.round(location.accuracyMeters || 0)} meters. Please double-check or edit the address above before submitting.
          </span>
        </div>
      )}

      {statusMessage && !error && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-cyan-950/40 border border-cyan-500/30 text-xs text-cyan-200">
          {detecting ? (
            <Loader2 className="w-4 h-4 shrink-0 mt-0.5 animate-spin text-cyan-300" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          )}
          <span>{statusMessage}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
