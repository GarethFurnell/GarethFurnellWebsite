import * as THREE from 'three';

export type SolarPhase = 'Daylight' | 'Dawn' | 'Golden Hour' | 'Night';

export interface FractionalZoneNote {
  name: string;
  offsetStr: string;
}

export interface TimezoneBand {
  offset: number;
  label: string;
  shortLabel: string;
  offsetStr: string;
  regionName: string;
  centerLon: number;
  focusLat: number;
  focusLon: number;
  minLon: number;
  maxLon: number;
  isFractional: boolean;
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
 * Returns longitude bounds and Three.js SphereGeometry phiStart/phiLength for a nominal UTC band [-12, +12].
 */
export function getBandBounds(offset: number): BandBounds {
  const clamped = Math.max(-12, Math.min(12, Math.round(offset)));
  let minLon: number;
  let maxLon: number;
  let centerLon: number;

  if (clamped === 12) {
    minLon = 172.5;
    maxLon = 180;
    centerLon = 176.25;
  } else if (clamped === -12) {
    minLon = -180;
    maxLon = -172.5;
    centerLon = -176.25;
  } else {
    centerLon = clamped * 15;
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

function splitOffsetHoursMinutes(offset: number): {
  sign: string;
  hours: number;
  minutes: number;
} {
  const totalMinutes = Math.round(Math.abs(offset) * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const sign = offset < 0 ? '-' : '+';
  return { sign, hours, minutes };
}

export function formatOffsetLabel(offset: number): string {
  if (Math.abs(offset) < 0.001) return 'UTC+0';
  const { sign, hours, minutes } = splitOffsetHoursMinutes(offset);
  if (minutes === 0) return `UTC${sign}${hours}`;
  return `UTC${sign}${hours}:${minutes.toString().padStart(2, '0')}`;
}

export function formatOffsetShort(offset: number): string {
  if (Math.abs(offset) < 0.001) return 'UTC 0';
  const { sign, hours, minutes } = splitOffsetHoursMinutes(offset);
  if (minutes === 0) return `${sign}${hours}`;
  return `${sign}${hours}:${minutes.toString().padStart(2, '0')}`;
}

export function formatOffsetFull(offset: number): string {
  if (Math.abs(offset) < 0.001) return 'UTC±00:00';
  const { sign, hours, minutes } = splitOffsetHoursMinutes(offset);
  return `UTC${sign}${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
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

interface ZoneMetadata {
  regionName: string;
  focusLat: number;
  focusLon: number;
  fractionalZones?: FractionalZoneNote[];
}

const ZONE_METADATA: Record<string, ZoneMetadata> = {
  '-12': { regionName: 'Baker & Howland Islands (IDL West)', focusLat: 0, focusLon: -176.25 },
  '-11': { regionName: 'American Samoa, Niue & Midway', focusLat: -14, focusLon: -170 },
  '-10': {
    regionName: 'Hawaii, Aleutians & French Polynesia',
    focusLat: 18,
    focusLon: -156,
    fractionalZones: [{ name: 'Marquesas Islands', offsetStr: 'UTC-09:30' }],
  },
  '-9.5': { regionName: 'Marquesas Islands (French Polynesia)', focusLat: -9, focusLon: -139.5 },
  '-9': { regionName: 'Alaska & Gambier Islands', focusLat: 56, focusLon: -148 },
  '-8': { regionName: 'US Pacific, British Columbia & Baja', focusLat: 38, focusLon: -120 },
  '-7': { regionName: 'Mountain North America & Sonora', focusLat: 40, focusLon: -108 },
  '-6': { regionName: 'Central North America & Mexico', focusLat: 30, focusLon: -94 },
  '-5': { regionName: 'US/Canada East, Colombia & Peru', focusLat: 20, focusLon: -76 },
  '-4.5': { regionName: 'Venezuela (Legacy NE Polygon)', focusLat: 8, focusLon: -66 },
  '-4': {
    regionName: 'Atlantic Americas, Caribbean & Chile',
    focusLat: 5,
    focusLon: -65,
    fractionalZones: [{ name: 'Newfoundland', offsetStr: 'UTC-03:30' }],
  },
  '-3.5': { regionName: 'Newfoundland & Labrador', focusLat: 48.5, focusLon: -55.5 },
  '-3': { regionName: 'Brazil, Argentina, Uruguay & Greenland', focusLat: -20, focusLon: -52 },
  '-2': { regionName: 'Fernando de Noronha & South Georgia', focusLat: -35, focusLon: -34 },
  '-1': { regionName: 'Azores, Cabo Verde & East Greenland', focusLat: 25, focusLon: -25 },
  '0': { regionName: 'UK, Ireland, Portugal, Iceland & West Africa', focusLat: 30, focusLon: -5 },
  '1': { regionName: 'Western/Central Europe & West-Central Africa', focusLat: 32, focusLon: 10 },
  '2': { regionName: 'South Africa, Namibia, Egypt & Eastern Europe', focusLat: -5, focusLon: 24 },
  '3': {
    regionName: 'East Africa, Arabia, Belarus & Western Russia',
    focusLat: 22,
    focusLon: 40,
    fractionalZones: [{ name: 'Iran', offsetStr: 'UTC+03:30' }],
  },
  '3.5': { regionName: 'Iran Standard Time', focusLat: 32.5, focusLon: 53.5 },
  '4': {
    regionName: 'UAE, Oman, Caucasus & Samara',
    focusLat: 28,
    focusLon: 54,
    fractionalZones: [{ name: 'Afghanistan', offsetStr: 'UTC+04:30' }],
  },
  '4.5': { regionName: 'Afghanistan Standard Time', focusLat: 33.9, focusLon: 66 },
  '5': {
    regionName: 'Pakistan, Uzbekistan, Urals & Maldives',
    focusLat: 35,
    focusLon: 66,
    fractionalZones: [
      { name: 'India & Sri Lanka', offsetStr: 'UTC+05:30' },
      { name: 'Nepal', offsetStr: 'UTC+05:45' },
    ],
  },
  '5.5': { regionName: 'India & Sri Lanka Standard Time', focusLat: 21, focusLon: 79 },
  '5.75': { regionName: 'Nepal Standard Time', focusLat: 28.2, focusLon: 84.2 },
  '6': {
    regionName: 'Bangladesh, Bhutan, Kyrgyzstan & Omsk',
    focusLat: 34,
    focusLon: 82,
    fractionalZones: [{ name: 'Myanmar & Cocos Islands', offsetStr: 'UTC+06:30' }],
  },
  '6.5': { regionName: 'Myanmar & Cocos (Keeling) Islands', focusLat: 20, focusLon: 96.2 },
  '7': { regionName: 'Thailand, Vietnam, West Indonesia & Krasnoyarsk', focusLat: 14, focusLon: 103 },
  '8': {
    regionName: 'All of China, Singapore, Malaysia & W. Australia',
    focusLat: 24,
    focusLon: 112,
    fractionalZones: [{ name: 'Eucla (W. Australia)', offsetStr: 'UTC+08:45' }],
  },
  '8.75': { regionName: 'Eucla / Central Western Australia', focusLat: -31.7, focusLon: 128.9 },
  '9': {
    regionName: 'Japan, South Korea, East Indonesia & Yakutsk',
    focusLat: 34,
    focusLon: 133,
    fractionalZones: [{ name: 'Central Australia (Adelaide / Darwin)', offsetStr: 'UTC+09:30' }],
  },
  '9.5': { regionName: 'Central Australia (South Australia & NT)', focusLat: -25, focusLon: 134.5 },
  '10': {
    regionName: 'Eastern Australia, Papua New Guinea & Vladivostok',
    focusLat: -24,
    focusLon: 147,
    fractionalZones: [{ name: 'Lord Howe Island', offsetStr: 'UTC+10:30' }],
  },
  '10.5': { regionName: 'Lord Howe Island', focusLat: -31.5, focusLon: 159.1 },
  '11': { regionName: 'Solomon Islands, Vanuatu, New Caledonia & Magadan', focusLat: -16, focusLon: 164 },
  '11.5': { regionName: 'Norfolk Island (Legacy NE Polygon)', focusLat: -29, focusLon: 168 },
  '12': {
    regionName: 'New Zealand, Fiji & Kamchatka (IDL East)',
    focusLat: -25,
    focusLon: 174,
    fractionalZones: [{ name: 'Chatham Islands', offsetStr: 'UTC+12:45' }],
  },
  '12.75': { regionName: 'Chatham Islands (New Zealand)', focusLat: -43.9, focusLon: -176.5 },
  '13': { regionName: 'Samoa, Tonga & Phoenix Islands', focusLat: -16, focusLon: -173 },
  '14': { regionName: 'Line Islands / Kiritimati (First to New Day)', focusLat: 1.9, focusLon: -157.4 },
};

const ALL_STANDARD_OFFSETS: number[] = [
  -12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4.5, -4, -3.5, -3, -2, -1, 0,
  1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75, 9, 9.5, 10, 10.5,
  11, 11.5, 12, 12.75, 13, 14,
];

function wrapLon180(lon: number): number {
  let wrapped = ((lon + 180) % 360 + 360) % 360 - 180;
  if (wrapped === -180 && lon > 0) wrapped = 180;
  return wrapped;
}

export const TIMEZONE_BANDS: TimezoneBand[] = ALL_STANDARD_OFFSETS.map((offset) => {
  const meta = ZONE_METADATA[String(offset)];
  const nominalCenter = wrapLon180(offset * 15);
  const bounds = getBandBounds(offset);
  const isFractional = !Number.isInteger(offset);

  return {
    offset,
    label: formatOffsetLabel(offset),
    shortLabel: formatOffsetShort(offset),
    offsetStr: formatOffsetFull(offset),
    regionName: meta?.regionName ?? `Standard ${formatOffsetLabel(offset)}`,
    centerLon: meta?.focusLon ?? nominalCenter,
    focusLat: meta?.focusLat ?? 18,
    focusLon: meta?.focusLon ?? nominalCenter,
    minLon: bounds.minLon,
    maxLon: bounds.maxLon,
    isFractional,
    fractionalZones: meta?.fractionalZones,
  };
});

export const PRIMARY_TIMEZONE_BANDS: TimezoneBand[] = TIMEZONE_BANDS.filter(
  (b) => !b.isFractional
);

export const FEATURED_FRACTIONAL_OFFSETS = [-9.5, -3.5, 3.5, 4.5, 5.5, 5.75, 6.5, 9.5];

export const FEATURED_FRACTIONAL_BANDS: TimezoneBand[] = TIMEZONE_BANDS.filter((b) =>
  FEATURED_FRACTIONAL_OFFSETS.includes(b.offset)
);

export function findTimezoneBand(offset: number): TimezoneBand {
  const exact = TIMEZONE_BANDS.find((b) => Math.abs(b.offset - offset) < 0.001);
  if (exact) return exact;
  return TIMEZONE_BANDS.find((b) => b.offset === 0) ?? TIMEZONE_BANDS[0];
}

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
  { id: 'st-johns', name: "St. John's", country: 'Canada', lat: 47.5615, lon: -52.7126, bandOffset: -3.5, iana: 'America/St_Johns', tier: 2 },
  { id: 'sao-paulo', name: 'São Paulo', country: 'Brazil', lat: -23.5505, lon: -46.6333, bandOffset: -3, iana: 'America/Sao_Paulo', tier: 1 },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentina', lat: -34.6037, lon: -58.3816, bandOffset: -3, iana: 'America/Argentina/Buenos_Aires', tier: 2 },
  { id: 'south-georgia', name: 'Grytviken', country: 'South Georgia', lat: -54.2811, lon: -36.5092, bandOffset: -2, iana: 'Atlantic/South_Georgia', tier: 2 },
  { id: 'praia', name: 'Praia', country: 'Cabo Verde', lat: 14.933, lon: -23.5133, bandOffset: -1, iana: 'Atlantic/Cape_Verde', tier: 2 },
  { id: 'azores', name: 'Ponta Delgada', country: 'Azores', lat: 37.7412, lon: -25.6756, bandOffset: -1, iana: 'Atlantic/Azores', tier: 2 },
  { id: 'london', name: 'London', country: 'United Kingdom', lat: 51.5072, lon: -0.1276, bandOffset: 0, iana: 'Europe/London', tier: 1 },
  { id: 'lisbon', name: 'Lisbon', country: 'Portugal', lat: 38.7223, lon: -9.1393, bandOffset: 0, iana: 'Europe/Lisbon', tier: 2 },
  { id: 'reykjavik', name: 'Reykjavík', country: 'Iceland', lat: 64.1466, lon: -21.9426, bandOffset: 0, iana: 'Atlantic/Reykjavik', tier: 2 },
  { id: 'accra', name: 'Accra', country: 'Ghana', lat: 5.6037, lon: -0.187, bandOffset: 0, iana: 'Africa/Accra', tier: 2 },
  { id: 'paris', name: 'Paris', country: 'France', lat: 48.8566, lon: 2.3522, bandOffset: 1, iana: 'Europe/Paris', tier: 1 },
  { id: 'madrid', name: 'Madrid', country: 'Spain', lat: 40.4168, lon: -3.7038, bandOffset: 1, iana: 'Europe/Madrid', tier: 1 },
  { id: 'lagos', name: 'Lagos', country: 'Nigeria', lat: 6.5244, lon: 3.3792, bandOffset: 1, iana: 'Africa/Lagos', tier: 1 },
  { id: 'cape-town', name: 'Cape Town', country: 'South Africa', lat: -33.9249, lon: 18.4241, bandOffset: 2, iana: 'Africa/Johannesburg', tier: 1 },
  { id: 'johannesburg', name: 'Johannesburg', country: 'South Africa', lat: -26.2041, lon: 28.0473, bandOffset: 2, iana: 'Africa/Johannesburg', tier: 1 },
  { id: 'cairo', name: 'Cairo', country: 'Egypt', lat: 30.0444, lon: 31.2357, bandOffset: 2, iana: 'Africa/Cairo', tier: 1 },
  { id: 'nairobi', name: 'Nairobi', country: 'Kenya', lat: -1.2921, lon: 36.8219, bandOffset: 3, iana: 'Africa/Nairobi', tier: 1 },
  { id: 'riyadh', name: 'Riyadh', country: 'Saudi Arabia', lat: 24.7136, lon: 46.6753, bandOffset: 3, iana: 'Asia/Riyadh', tier: 1 },
  { id: 'tehran', name: 'Tehran', country: 'Iran', lat: 35.6892, lon: 51.389, bandOffset: 3.5, iana: 'Asia/Tehran', tier: 2 },
  { id: 'dubai', name: 'Dubai', country: 'UAE', lat: 25.2048, lon: 55.2708, bandOffset: 4, iana: 'Asia/Dubai', tier: 1 },
  { id: 'baku', name: 'Baku', country: 'Azerbaijan', lat: 40.4093, lon: 49.8671, bandOffset: 4, iana: 'Asia/Baku', tier: 2 },
  { id: 'karachi', name: 'Karachi', country: 'Pakistan', lat: 24.8607, lon: 67.0011, bandOffset: 5, iana: 'Asia/Karachi', tier: 2 },
  { id: 'mumbai', name: 'Mumbai', country: 'India', lat: 19.076, lon: 72.8777, bandOffset: 5.5, iana: 'Asia/Kolkata', tier: 1 },
  { id: 'kathmandu', name: 'Kathmandu', country: 'Nepal', lat: 27.7172, lon: 85.324, bandOffset: 5.75, iana: 'Asia/Kathmandu', tier: 2 },
  { id: 'dhaka', name: 'Dhaka', country: 'Bangladesh', lat: 23.8103, lon: 90.4125, bandOffset: 6, iana: 'Asia/Dhaka', tier: 1 },
  { id: 'almaty', name: 'Almaty', country: 'Kazakhstan', lat: 43.222, lon: 76.8512, bandOffset: 6, iana: 'Asia/Almaty', tier: 2 },
  { id: 'yangon', name: 'Yangon', country: 'Myanmar', lat: 16.8661, lon: 96.1951, bandOffset: 6.5, iana: 'Asia/Yangon', tier: 2 },
  { id: 'bangkok', name: 'Bangkok', country: 'Thailand', lat: 13.7563, lon: 100.5018, bandOffset: 7, iana: 'Asia/Bangkok', tier: 1 },
  { id: 'jakarta', name: 'Jakarta', country: 'Indonesia', lat: -6.2088, lon: 106.8456, bandOffset: 7, iana: 'Asia/Jakarta', tier: 2 },
  { id: 'singapore', name: 'Singapore', country: 'Singapore', lat: 1.3521, lon: 103.8198, bandOffset: 8, iana: 'Asia/Singapore', tier: 1 },
  { id: 'shanghai', name: 'Shanghai', country: 'China', lat: 31.2304, lon: 121.4737, bandOffset: 8, iana: 'Asia/Shanghai', tier: 1 },
  { id: 'urumqi', name: 'Ürümqi', country: 'China', lat: 43.8256, lon: 87.6168, bandOffset: 8, iana: 'Asia/Urumqi', tier: 2 },
  { id: 'perth', name: 'Perth', country: 'Australia', lat: -31.9505, lon: 115.8605, bandOffset: 8, iana: 'Australia/Perth', tier: 2 },
  { id: 'tokyo', name: 'Tokyo', country: 'Japan', lat: 35.6762, lon: 139.6503, bandOffset: 9, iana: 'Asia/Tokyo', tier: 1 },
  { id: 'seoul', name: 'Seoul', country: 'South Korea', lat: 37.5665, lon: 126.978, bandOffset: 9, iana: 'Asia/Seoul', tier: 1 },
  { id: 'adelaide', name: 'Adelaide', country: 'Australia', lat: -34.9285, lon: 138.6007, bandOffset: 9.5, iana: 'Australia/Adelaide', tier: 2 },
  { id: 'sydney', name: 'Sydney', country: 'Australia', lat: -33.8688, lon: 151.2093, bandOffset: 10, iana: 'Australia/Sydney', tier: 1 },
  { id: 'port-moresby', name: 'Port Moresby', country: 'Papua New Guinea', lat: -9.4438, lon: 147.1803, bandOffset: 10, iana: 'Pacific/Port_Moresby', tier: 2 },
  { id: 'noumea', name: 'Nouméa', country: 'New Caledonia', lat: -22.2758, lon: 166.458, bandOffset: 11, iana: 'Pacific/Noumea', tier: 2 },
  { id: 'auckland', name: 'Auckland', country: 'New Zealand', lat: -36.8485, lon: 174.7633, bandOffset: 12, iana: 'Pacific/Auckland', tier: 1 },
  { id: 'suva', name: 'Suva', country: 'Fiji', lat: -18.1248, lon: 178.4501, bandOffset: 12, iana: 'Pacific/Fiji', tier: 2 },
  { id: 'apia', name: 'Apia', country: 'Samoa', lat: -13.8507, lon: -171.7514, bandOffset: 13, iana: 'Pacific/Apia', tier: 2 },
  { id: 'kiritimati', name: 'Kiritimati', country: 'Kiribati', lat: 1.8721, lon: -157.4278, bandOffset: 14, iana: 'Pacific/Kiritimati', tier: 2 },
];

export interface BandSolarTime {
  time24: string;
  seconds: string;
  dateStr: string;
  hourFloat: number;
  phase: SolarPhase;
}

/**
 * Formats standard clock time for a UTC offset (supports integer and half/quarter-hour offsets).
 */
export function formatBandSolarTime(date: Date, utcOffset: number): BandSolarTime {
  const offsetMs = Math.round(utcOffset * 60) * 60 * 1000;
  const shifted = new Date(date.getTime() + offsetMs);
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
 * Returns the browser user's exact local UTC offset (supports fractional offsets like +5.5).
 */
export function getUserLocalOffset(date: Date): number {
  const raw = -date.getTimezoneOffset() / 60;
  return Math.max(-12, Math.min(14, raw));
}
