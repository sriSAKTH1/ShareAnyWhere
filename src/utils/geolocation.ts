/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface GeolocationCoordsLike {
  latitude: number;
  longitude: number;
}

export interface GeolocationErrorLike {
  code: number;
  message?: string;
  PERMISSION_DENIED?: number;
  POSITION_UNAVAILABLE?: number;
  TIMEOUT?: number;
}

export interface GeolocationApiLike {
  getCurrentPosition: (
    success: (pos: { coords: GeolocationCoordsLike }) => void,
    error?: (err: GeolocationErrorLike) => void,
    options?: PositionOptions
  ) => void;
}

export type GeolocationResult =
  | {
      ok: true;
      coarseLat: number;
      coarseLng: number;
    }
  | {
      ok: false;
      reason: 'unsupported' | 'permission_denied' | 'position_unavailable' | 'timeout';
      error: string;
    };

/**
 * Truncates raw browser GPS coordinates to 2 decimal places (~1.1 km grid cell)
 * on the client BEFORE transmitting over Socket.IO so exact coordinates never leave the browser.
 */
export function preTruncateCoordinates(lat: number, lng: number): {
  coarseLat: number;
  coarseLng: number;
} {
  const clampedLat = Math.max(-89.9, Math.min(89.9, lat));
  const clampedLng = Math.max(-179.9, Math.min(179.9, lng));
  return {
    coarseLat: Math.round(clampedLat * 100) / 100,
    coarseLng: Math.round(clampedLng * 100) / 100,
  };
}

/**
 * Requests browser geolocation with explicit opt-in and maps standard error codes
 * (PERMISSION_DENIED = 1, POSITION_UNAVAILABLE = 2, TIMEOUT = 3) to clear user-facing diagnostics.
 */
export function requestCoarseBrowserLocation(
  geoApi: GeolocationApiLike | undefined = typeof navigator !== 'undefined'
    ? navigator.geolocation
    : undefined
): Promise<GeolocationResult> {
  if (!geoApi || typeof geoApi.getCurrentPosition !== 'function') {
    return Promise.resolve({
      ok: false,
      reason: 'unsupported',
      error: 'Browser Geolocation API is not supported on this device. You remain in Invisible Mode.',
    });
  }

  return new Promise((resolve) => {
    geoApi.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          resolve({
            ok: false,
            reason: 'position_unavailable',
            error: 'Location information is currently unavailable on this device. You remain in Invisible Mode.',
          });
          return;
        }
        const { coarseLat, coarseLng } = preTruncateCoordinates(latitude, longitude);
        resolve({
          ok: true,
          coarseLat,
          coarseLng,
        });
      },
      (geoErr) => {
        const code = geoErr?.code ?? 0;
        if (code === 1) {
          resolve({
            ok: false,
            reason: 'permission_denied',
            error:
              'Location permission was denied. Nearby discovery requires explicit browser geolocation permission and opt-in.',
          });
        } else if (code === 2) {
          resolve({
            ok: false,
            reason: 'position_unavailable',
            error:
              'Location information is currently unavailable on this device or network. You remain in Invisible Mode.',
          });
        } else if (code === 3) {
          resolve({
            ok: false,
            reason: 'timeout',
            error:
              'Browser geolocation request timed out. You remain in Invisible Mode — please try again.',
          });
        } else {
          resolve({
            ok: false,
            reason: 'position_unavailable',
            error: 'Unable to determine approximate location from browser. You remain in Invisible Mode.',
          });
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  });
}

/**
 * Computes approximate distance label between two fuzzed grid coordinates.
 * Never reports pinpoint distances under 1.2 km to preserve neighborhood-level privacy.
 */
export function formatApproximateDistanceKm(
  latA: number,
  lngA: number,
  latB: number,
  lngB: number
): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius km
  const dLat = toRad(latB - latA);
  const dLng = toRad(lngB - lngA);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(latA)) * Math.cos(toRad(latB)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const rawKm = R * c;

  if (rawKm < 1.5) {
    return '~1.2 km zone';
  }
  const rounded = Math.round(rawKm * 2) / 2;
  return `~${rounded.toFixed(1)} km away`;
}
