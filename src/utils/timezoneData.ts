import * as THREE from 'three';

export type SolarPhase = 'Daylight' | 'Dawn' | 'Golden Hour' | 'Night';

export interface FractionalZoneNote {
  name: string;
  offsetStr: string;
}

export interface TimezoneBand {
  offset: number;
  label: string;
  offsetStr: string;
  regionName: string;
  centerLon: number;
  minLon: number;
  maxLon: number;
  fractionalZones?: FractionalZoneNote[];
}

export interface WorldCity {
  id: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  bandOffset: number;
  iana: string;
  tier: 1 | 2;
}

export interface BandBounds {
  minLon: number;
  maxLon: number;
  centerLon: number;
  phiStart: number;
  phiLength: number;
}

/**
 * Converts geographic latitude/longitude (degrees) to Three.js Cartesian coordinates
 * aligned with Three.js SphereGeometry UV orientation (lon 0 = +X, lon +90E = -Z, +90N = +Y).
 */
export function latLonToVector3(latDeg: number, lonDeg: number, radius: number): THREE.Vector3 {
  const latRad = THREE.MathUtils.degToRad(latDeg);
  const lonRad = THREE.MathUtils.degToRad(lonDeg);
  const cosLat = Math.cos(latRad);
  return new THREE.Vector3(
    radius * cosLat * Math.cos(lonRad),
    radius * Math.sin(latRad),
    -radius * cosLat * Math.sin(lonRad)
  );
}

/**
 * Inverse of latLonToVector3: converts a 3D point on or near the sphere back to lat/lon degrees.
 */
export function vector3ToLatLon(point: THREE.Vector3): { lat: number; lon: number } {
  const n = point.clone().normalize();
  return {
    lat: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1))),
    lon: THREE.MathUtils.radToDeg(Math.atan2(-n.z, n.x)),
  };
}

/**
 * Maps a geographic longitude [-180, 180] to its nominal geometric UTC offset [-12, +12].
 */
export function lonToUtcOffset(lonDeg: number): number {
  if (lonDeg >= 172.5) return 12;
  if (lonDeg < -172.5) return -12;
  return Math.floor((lonDeg + 7.5) / 15);
}

/**
 * Returns longitude bounds and Three.js SphereGeometry phiStart/phiLength for a UTC band [-12, +12].
 */
export function getBandBounds(offset: number): BandBounds {
  let minLon: number;
  let maxLon: number;
  let centerLon: number;

  if (offset === 12) {
    minLon = 172.5;
    maxLon = 180;
    centerLon = 176.25;
  } else if (offset === -12) {
    minLon = -180;
    maxLon = -172.5;
    centerLon = -176.25;
  } else {
    centerLon = offset * 15;
    minLon = centerLon - 7.5;
    maxLon = centerLon + 7.5;
  }

  return {
    minLon,
    maxLon,
    centerLon,
    phiStart: THREE.MathUtils.degToRad(minLon + 180),
    phiLength: THREE.MathUtils.degToRad(maxLon - minLon),
  };
}

/**
 * Computes the subsolar unit vector and subsolar coordinates for a given UTC Date.
 */
export function getSolarDirection(date: Date): {
  sunDir: THREE.Vector3;
  solarLat: number;
  solarLon: number;
} {
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const solarLon = (((12 - utcHours) * 15 + 540) % 360) - 180;
  const dayOfYear =
    (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000 + 1;
  const solarLat =
    -23.44 * Math.cos(THREE.MathUtils.degToRad((360 / 365) * (dayOfYear + 10)));
  const sunDir = latLonToVector3(solarLat, solarLon, 1).normalize();
  return { sunDir, solarLat, solarLon };
}

export function formatOffsetLabel(offset: number): string {
  if (offset === 0) return 'UTC+0';
  return offset > 0 ? `UTC+${offset}` : `UTC${offset}`;
}

export function formatOffsetFull(offset: number): string {
  if (offset === 0) return 'UTC±00:00';
  const sign = offset > 0 ? '+' : '-';
  const abs = Math.abs(offset).toString().padStart(2, '0');
  return `UTC${sign}${abs}:00`;
}

export function formatLongitudeSpan(minLon: number, maxLon: number): string {
  const fmt = (lon: number) => {
    if (Math.abs(lon) < 0.001) return '0°';
    if (Math.abs(Math.abs(lon) - 180) < 0.001) return '180°';
    const dir = lon > 0 ? 'E' : 'W';
    return `${Math.abs(lon).toFixed(1).replace(/\.0$/, '')}°${dir}`;
  };
  return `${fmt(minLon)} – ${fmt(maxLon)}`;
}

const BAND_REGION_NAMES: Record<number, string> = {
  [-12]: 'Baker & Howland Islands (IDL West)',
  [-11]: 'American Samoa & Niue',
  [-10]: 'Hawaii & French Polynesia',
  [-9]: 'Alaska & Gambier Islands',
  [-8]: 'US Pacific & Yukon',
  [-7]: 'Mountain North America',
  [-6]: 'Central Americas & Mexico',
  [-5]: 'Eastern North America & Andes',
  [-4]: 'Atlantic Americas & Caribbean',
  [-3]: 'Brazil, Argentina & Greenland',
  [-2]: 'Mid-Atlantic & South Georgia',
  [-1]: 'Azores & Cabo Verde',
  [0]: 'Prime Meridian · UK & West Africa',
  [1]: 'Central Europe & West-Central Africa',
  [2]: 'Southern Africa & Eastern Europe',
  [3]: 'East Africa, Arabia & Moscow',
  [4]: 'Gulf, Caucasus & Seychelles',
  [5]: 'Pakistan, West Asia & Maldives',
  [6]: 'Bangladesh & Central Asia',
  [7]: 'Indochina & Western Indonesia',
  [8]: 'China, Singapore & Western Australia',
  [9]: 'Japan, Korea & Eastern Indonesia',
  [10]: 'Eastern Australia & Papua New Guinea',
  [11]: 'Solomon Islands & New Caledonia',
  [12]: 'New Zealand, Fiji & Kamchatka (IDL East)',
};

const BAND_FRACTIONAL_NOTES: Record<number, FractionalZoneNote[]> = {
  [-10]: [{ name: 'Marquesas Islands', offsetStr: 'UTC-09:30' }],
  [-4]: [{ name: 'Newfoundland', offsetStr: 'UTC-03:30' }],
  [3]: [{ name: 'Iran', offsetStr: 'UTC+03:30' }],
  [4]: [{ name: 'Afghanistan', offsetStr: 'UTC+04:30' }],
  [5]: [
    { name: 'India & Sri Lanka', offsetStr: 'UTC+05:30' },
    { name: 'Nepal', offsetStr: 'UTC+05:45' },
  ],
  [6]: [
    { name: 'Myanmar & Cocos Islands', offsetStr: 'UTC+06:30' },
  ],
  [9]: [
    { name: 'Central Australia (Adelaide / Darwin)', offsetStr: 'UTC+09:30' },
  ],
  [12]: [{ name: 'Chatham Islands', offsetStr: 'UTC+12:45' }],
};

export const TIMEZONE_BANDS: TimezoneBand[] = Array.from({ length: 25 }, (_, index) => {
  const offset = index - 12;
  const bounds = getBandBounds(offset);
  return {
    offset,
    label: formatOffsetLabel(offset),
    offsetStr: formatOffsetFull(offset),
    regionName: BAND_REGION_NAMES[offset] ?? `Meridian ${offset * 15}°`,
    centerLon: bounds.centerLon,
    minLon: bounds.minLon,
    maxLon: bounds.maxLon,
    fractionalZones: BAND_FRACTIONAL_NOTES[offset],
  };
});

export const WORLD_CITIES: WorldCity[] = [
  { id: 'pago-pago', name: 'Pago Pago', country: 'American Samoa', lat: -14.2756, lon: -170.702, bandOffset: -11, iana: 'Pacific/Pago_Pago', tier: 2 },
  { id: 'honolulu', name: 'Honolulu', country: 'United States', lat: 21.3069, lon: -157.8583, bandOffset: -10, iana: 'Pacific/Honolulu', tier: 1 },
  { id: 'anchorage', name: 'Anchorage', country: 'United States', lat: 61.2181, lon: -149.9003, bandOffset: -9, iana: 'America/Anchorage', tier: 2 },
  { id: 'los-angeles', name: 'Los Angeles', country: 'United States', lat: 34.0522, lon: -118.2437, bandOffset: -8, iana: 'America/Los_Angeles', tier: 1 },
  { id: 'denver', name: 'Denver', country: 'United States', lat: 39.7392, lon: -104.9903, bandOffset: -7, iana: 'America/Denver', tier: 2 },
  { id: 'mexico-city', name: 'Mexico City', country: 'Mexico', lat: 19.4326, lon: -99.1332, bandOffset: -6, iana: 'America/Mexico_City', tier: 1 },
  { id: 'chicago', name: 'Chicago', country: 'United States', lat: 41.8781, lon: -87.6298, bandOffset: -6, iana: 'America/Chicago', tier: 1 },
  { id: 'new-york', name: 'New York', country: 'United States', lat: 40.7128, lon: -74.006, bandOffset: -5, iana: 'America/New_York', tier: 1 },
  { id: 'lima', name: 'Lima', country: 'Peru', lat: -12.0464, lon: -77.0428, bandOffset: -5, iana: 'America/Lima', tier: 2 },
  { id: 'santiago', name: 'Santiago', country: 'Chile', lat: -33.4489, lon: -70.6693, bandOffset: -4, iana: 'America/Santiago', tier: 1 },
  { id: 'halifax', name: 'Halifax', country: 'Canada', lat: 44.6488, lon: -63.5752, bandOffset: -4, iana: 'America/Halifax', tier: 2 },
  { id: 'sao-paulo', name: 'São Paulo', country: 'Brazil', lat: -23.5505, lon: -46.6333, bandOffset: -3, iana: 'America/Sao_Paulo', tier: 1 },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentina', lat: -34.6037, lon: -58.3816, bandOffset: -3, iana: 'America/Argentina/Buenos_Aires', tier: 2 },
  { id: 'south-georgia', name: 'Grytviken', country: 'South Georgia', lat: -54.2811, lon: -36.5092, bandOffset: -2, iana: 'Atlantic/South_Georgia', tier: 2 },
  { id: 'praia', name: 'Praia', country: 'Cabo Verde', lat: 14.933, lon: -23.5133, bandOffset: -1, iana: 'Atlantic/Cape_Verde', tier: 2 },
  { id: 'azores', name: 'Ponta Delgada', country: 'Azores', lat: 37.7412, lon: -25.6756, bandOffset: -1, iana: 'Atlantic/Azores', tier: 2 },
  { id: 'london', name: 'London', country: 'United Kingdom', lat: 51.5072, lon: -0.1276, bandOffset: 0, iana: 'Europe/London', tier: 1 },
  { id: 'reykjavik', name: 'Reykjavík', country: 'Iceland', lat: 64.1466, lon: -21.9426, bandOffset: 0, iana: 'Atlantic/Reykjavik', tier: 2 },
  { id: 'accra', name: 'Accra', country: 'Ghana', lat: 5.6037, lon: -0.187, bandOffset: 0, iana: 'Africa/Accra', tier: 2 },
  { id: 'paris', name: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522, bandOffset: 1, iana: 'Europe/Paris', tier: 1 },
  { id: 'lagos', name: 'Lagos', country: 'Nigeria', lat: 6.5244, lon: 3.3792, bandOffset: 1, iana: 'Africa/Lagos', tier: 1 },
  { id: 'cape-town', name: 'Cape Town', country: 'South Africa', lat: -33.9249, lon: 18.4241, bandOffset: 2, iana: 'Africa/Johannesburg', tier: 1 },
  { id: 'johannesburg', name: 'Johannesburg', country: 'South Africa', lat: -26.2041, lon: 28.0473, bandOffset: 2, iana: 'Africa/Johannesburg', tier: 1 },
  { id: 'cairo', name: 'Cairo', country: 'Egypt', lat: 30.0444, lon: 31.2357, bandOffset: 2, iana: 'Africa/Cairo', tier: 1 },
  { id: 'nairobi', name: 'Nairobi', country: 'Kenya', lat: -1.2921, lon: 36.8219, bandOffset: 3, iana: 'Africa/Nairobi', tier: 1 },
  { id: 'istanbul', name: 'Istanbul', country: 'Türkiye', lat: 41.0082, lon: 28.9784, bandOffset: 3, iana: 'Europe/Istanbul', tier: 2 },
  { id: 'dubai', name: 'Dubai', country: 'UAE', lat: 25.2048, lon: 55.2708, bandOffset: 4, iana: 'Asia/Dubai', tier: 1 },
  { id: 'baku', name: 'Baku', country: 'Azerbaijan', lat: 40.4093, lon: 49.8671, bandOffset: 4, iana: 'Asia/Baku', tier: 2 },
  { id: 'karachi', name: 'Karachi', country: 'Pakistan', lat: 24.8607, lon: 67.0011, bandOffset: 5, iana: 'Asia/Karachi', tier: 2 },
  { id: 'mumbai', name: 'Mumbai', country: 'India', lat: 19.076, lon: 72.8777, bandOffset: 5, iana: 'Asia/Kolkata', tier: 1 },
  { id: 'dhaka', name: 'Dhaka', country: 'Bangladesh', lat: 23.8103, lon: 90.4125, bandOffset: 6, iana: 'Asia/Dhaka', tier: 1 },
  { id: 'almaty', name: 'Almaty', country: 'Kazakhstan', lat: 43.222, lon: 76.8512, bandOffset: 6, iana: 'Asia/Almaty', tier: 2 },
  { id: 'bangkok', name: 'Bangkok', country: 'Thailand', lat: 13.7563, lon: 100.5018, bandOffset: 7, iana: 'Asia/Bangkok', tier: 1 },
  { id: 'jakarta', name: 'Jakarta', country: 'Indonesia', lat: -6.2088, lon: 106.8456, bandOffset: 7, iana: 'Asia/Jakarta', tier: 2 },
  { id: 'singapore', name: 'Singapore', country: 'Singapore', lat: 1.3521, lon: 103.8198, bandOffset: 8, iana: 'Asia/Singapore', tier: 1 },
  { id: 'shanghai', name: 'Shanghai', country: 'China', lat: 31.2304, lon: 121.4737, bandOffset: 8, iana: 'Asia/Shanghai', tier: 1 },
  { id: 'perth', name: 'Perth', country: 'Australia', lat: -31.9505, lon: 115.8605, bandOffset: 8, iana: 'Australia/Perth', tier: 2 },
  { id: 'tokyo', name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, bandOffset: 9, iana: 'Asia/Tokyo', tier: 1 },
  { id: 'seoul', name: 'Seoul', country: 'South Korea', lat: 37.5665, lon: 126.978, bandOffset: 9, iana: 'Asia/Seoul', tier: 1 },
  { id: 'sydney', name: 'Sydney', country: 'Australia', lat: -33.8688, lon: 151.2093, bandOffset: 10, iana: 'Australia/Sydney', tier: 1 },
  { id: 'port-moresby', name: 'Port Moresby', country: 'Papua New Guinea', lat: -9.4438, lon: 147.1803, bandOffset: 10, iana: 'Pacific/Port_Moresby', tier: 2 },
  { id: 'noumea', name: 'Nouméa', country: 'New Caledonia', lat: -22.2758, lon: 166.458, bandOffset: 11, iana: 'Pacific/Noumea', tier: 2 },
  { id: 'auckland', name: 'Auckland', country: 'New Zealand', lat: -36.8485, lon: 174.7633, bandOffset: 12, iana: 'Pacific/Auckland', tier: 1 },
  { id: 'suva', name: 'Suva', country: 'Fiji', lat: -18.1248, lon: 178.4501, bandOffset: 12, iana: 'Pacific/Fiji', tier: 2 },
];

export interface BandSolarTime {
  time24: string;
  seconds: string;
  dateStr: string;
  hourFloat: number;
  phase: SolarPhase;
}

/**
 * Formats mean solar time for a geometric UTC offset band [-12, +12].
 */
export function formatBandSolarTime(date: Date, utcOffset: number): BandSolarTime {
  const shifted = new Date(date.getTime() + utcOffset * 3600 * 1000);
  const hh = shifted.getUTCHours();
  const mm = shifted.getUTCMinutes();
  const ss = shifted.getUTCSeconds();

  const time24 = `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
  const seconds = ss.toString().padStart(2, '0');

  const dateStr = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(shifted);

  const hourFloat = hh + mm / 60 + ss / 3600;
  let phase: SolarPhase;
  if (hourFloat >= 5 && hourFloat < 8) {
    phase = 'Dawn';
  } else if (hourFloat >= 8 && hourFloat < 17) {
    phase = 'Daylight';
  } else if (hourFloat >= 17 && hourFloat < 20) {
    phase = 'Golden Hour';
  } else {
    phase = 'Night';
  }

  return { time24, seconds, dateStr, hourFloat, phase };
}

export interface CityClockInfo {
  time24: string;
  tzAbbr: string;
  dateStr: string;
  localHour: number;
  isWorkHours: boolean;
}

/**
 * Formats a city's civil local clock using Intl.DateTimeFormat with its IANA timezone.
 */
export function formatCityTime(date: Date, iana: string): CityClockInfo {
  const partsFormatter = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: iana,
    timeZoneName: 'short',
  });
  const parts = partsFormatter.formatToParts(date);

  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minuteStr = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const tzAbbr = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC';
  const normalizedHour = hourStr === '24' ? '00' : hourStr;
  const localHour = parseInt(normalizedHour, 10) + parseInt(minuteStr, 10) / 60;

  const dateStr = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: iana,
  }).format(date);

  return {
    time24: `${normalizedHour}:${minuteStr}`,
    tzAbbr,
    dateStr,
    localHour,
    isWorkHours: localHour >= 9 && localHour < 18,
  };
}

/**
 * Returns the browser user's local nominal UTC offset clamped to [-12, +12].
 */
export function getUserLocalOffset(date: Date): number {
  const raw = Math.round(-date.getTimezoneOffset() / 60);
  return Math.max(-12, Math.min(12, raw));
}
