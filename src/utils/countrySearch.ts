import { feature } from 'topojson-client';
import countriesTopoJson from 'world-atlas/countries-110m.json';
import { findTimezoneAtLatLon, LinearRing } from './timezonePolygons';

interface CountryGeoProperties {
  name?: string;
}

interface PolygonGeo {
  type: 'Polygon';
  coordinates: LinearRing[];
}

interface MultiPolygonGeo {
  type: 'MultiPolygon';
  coordinates: LinearRing[][];
}

interface CountryGeoFeature {
  type: 'Feature';
  id?: string | number;
  properties?: CountryGeoProperties;
  geometry: PolygonGeo | MultiPolygonGeo | null;
}

interface CountryGeoFeatureCollection {
  type: 'FeatureCollection';
  features: CountryGeoFeature[];
}

type TopoInput = Parameters<typeof feature>[0];
type TopoObject = Parameters<typeof feature>[1];

export interface CountryRecord {
  id: string;
  name: string;
  aliases: string[];
  focusLat: number;
  focusLon: number;
  primaryOffset: number;
  offsets: number[];
  polygons: LinearRing[][];
}

const COUNTRY_ALIASES: Record<string, string[]> = {
  'United States of America': ['USA', 'US', 'United States', 'America'],
  'United Kingdom': ['UK', 'Britain', 'Great Britain', 'England', 'Scotland', 'Wales'],
  'United Arab Emirates': ['UAE', 'Emirates'],
  'South Africa': ['ZA', 'RSA'],
  'Dem. Rep. Congo': ['DRC', 'Democratic Republic of the Congo', 'Congo-Kinshasa'],
  Congo: ['Republic of the Congo', 'Congo-Brazzaville'],
  Czechia: ['Czech Republic'],
  'Bosnia and Herz.': ['Bosnia', 'Bosnia and Herzegovina'],
  'Dominican Rep.': ['Dominican Republic'],
  'Central African Rep.': ['CAR', 'Central African Republic'],
  eSwatini: ['Eswatini', 'Swaziland'],
  Macedonia: ['North Macedonia'],
  'S. Sudan': ['South Sudan'],
  Turkey: ['Türkiye', 'Turkiye'],
  Netherlands: ['Holland', 'The Netherlands'],
  'South Korea': ['Korea', 'Republic of Korea', 'ROK'],
  'North Korea': ['DPRK'],
  "Côte d'Ivoire": ['Ivory Coast', "Cote d'Ivoire"],
  'W. Sahara': ['Western Sahara'],
  'Solomon Is.': ['Solomon Islands'],
  'Falkland Is.': ['Falkland Islands'],
  Myanmar: ['Burma'],
  Russia: ['Russian Federation'],
  Iran: ['Persia'],
  Vietnam: ['Viet Nam'],
  Laos: ['Lao PDR'],
  Brunei: ['Brunei Darussalam'],
  'Timor-Leste': ['East Timor'],
  'Cabo Verde': ['Cape Verde'],
};

interface MicroStateSeed {
  id: string;
  name: string;
  lat: number;
  lon: number;
  aliases?: string[];
}

const MICRO_STATES: MicroStateSeed[] = [
  { id: 'sgp', name: 'Singapore', lat: 1.3521, lon: 103.8198 },
  { id: 'hkg', name: 'Hong Kong', lat: 22.3193, lon: 114.1694 },
  { id: 'mac', name: 'Macau', lat: 22.1987, lon: 113.5439 },
  { id: 'mus', name: 'Mauritius', lat: -20.3484, lon: 57.5522 },
  { id: 'syc', name: 'Seychelles', lat: -4.6796, lon: 55.492 },
  { id: 'mdv', name: 'Maldives', lat: 3.2028, lon: 73.2207 },
  { id: 'mlt', name: 'Malta', lat: 35.9375, lon: 14.3754 },
  { id: 'bhr', name: 'Bahrain', lat: 26.0667, lon: 50.5577 },
  { id: 'brb', name: 'Barbados', lat: 13.1939, lon: -59.5432 },
  { id: 'wsm', name: 'Samoa', lat: -13.759, lon: -172.1046 },
  { id: 'ton', name: 'Tonga', lat: -21.1789, lon: -175.1982 },
  { id: 'kir', name: 'Kiribati', lat: 1.8721, lon: -157.4278, aliases: ['Kiritimati'] },
  { id: 'cpv', name: 'Cabo Verde', lat: 14.933, lon: -23.5133, aliases: ['Cape Verde'] },
  { id: 'mco', name: 'Monaco', lat: 43.7384, lon: 7.4246 },
  { id: 'and', name: 'Andorra', lat: 42.5063, lon: 1.5218 },
  { id: 'lie', name: 'Liechtenstein', lat: 47.166, lon: 9.5554 },
  { id: 'smr', name: 'San Marino', lat: 43.9424, lon: 12.4578 },
  { id: 'com', name: 'Comoros', lat: -11.6455, lon: 43.3333 },
];

interface UnwrappedPolygonMeta {
  unwrappedOuter: LinearRing;
  unwrappedHoles: LinearRing[];
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  area: number;
}

function unwrapOuterRing(ring: LinearRing): {
  unwrapped: LinearRing;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
  area: number;
} {
  if (ring.length === 0) {
    return { unwrapped: [], minLon: 0, maxLon: 0, minLat: 0, maxLat: 0, area: 0 };
  }

  const unwrapped: LinearRing = [];
  let prevLon = ring[0][0];
  let accLon = prevLon;
  let minLon = accLon;
  let maxLon = accLon;
  let minLat = ring[0][1];
  let maxLat = ring[0][1];

  unwrapped.push([accLon, ring[0][1]]);

  for (let i = 1; i < ring.length; i++) {
    const [rawLon, lat] = ring[i];
    let d = rawLon - prevLon;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    accLon += d;
    prevLon = rawLon;
    if (accLon < minLon) minLon = accLon;
    if (accLon > maxLon) maxLon = accLon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    unwrapped.push([accLon, lat]);
  }

  let twiceArea = 0;
  for (let i = 0, j = unwrapped.length - 1; i < unwrapped.length; j = i++) {
    twiceArea += unwrapped[j][0] * unwrapped[i][1] - unwrapped[i][0] * unwrapped[j][1];
  }

  return {
    unwrapped,
    minLon,
    maxLon,
    minLat,
    maxLat,
    area: Math.abs(twiceArea) * 0.5,
  };
}

function pointInRing(lon: number, lat: number, ring: LinearRing): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygonMeta(lon: number, lat: number, poly: UnwrappedPolygonMeta): boolean {
  if (
    lon < poly.minLon - 0.001 ||
    lon > poly.maxLon + 0.001 ||
    lat < poly.minLat - 0.001 ||
    lat > poly.maxLat + 0.001
  ) {
    return false;
  }
  if (!pointInRing(lon, lat, poly.unwrappedOuter)) return false;
  for (const hole of poly.unwrappedHoles) {
    if (pointInRing(lon, lat, hole)) return false;
  }
  return true;
}

function isStrictlyInterior(
  lon: number,
  lat: number,
  poly: UnwrappedPolygonMeta,
  marginDeg: number
): boolean {
  if (!pointInPolygonMeta(lon, lat, poly)) return false;
  if (marginDeg <= 0) return true;
  return (
    pointInPolygonMeta(lon + marginDeg, lat, poly) &&
    pointInPolygonMeta(lon - marginDeg, lat, poly) &&
    pointInPolygonMeta(lon, lat + marginDeg, poly) &&
    pointInPolygonMeta(lon, lat - marginDeg, poly)
  );
}

function wrapLon(lon: number): number {
  let w = ((lon + 180) % 360 + 360) % 360 - 180;
  if (w === -180 && lon > 0) w = 180;
  return w;
}

function findInteriorFocusPoint(poly: UnwrappedPolygonMeta): { lat: number; lon: number } {
  const centerLon = (poly.minLon + poly.maxLon) * 0.5;
  const centerLat = (poly.minLat + poly.maxLat) * 0.5;

  if (pointInPolygonMeta(centerLon, centerLat, poly)) {
    return { lat: centerLat, lon: wrapLon(centerLon) };
  }

  let bestLat = centerLat;
  let bestLon = centerLon;
  let bestDistSq = Infinity;
  const steps = 9;

  for (let gx = 1; gx < steps; gx++) {
    const lon = poly.minLon + ((poly.maxLon - poly.minLon) * gx) / steps;
    for (let gy = 1; gy < steps; gy++) {
      const lat = poly.minLat + ((poly.maxLat - poly.minLat) * gy) / steps;
      if (pointInPolygonMeta(lon, lat, poly)) {
        const dSq = (lon - centerLon) ** 2 + (lat - centerLat) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestLon = lon;
          bestLat = lat;
        }
      }
    }
  }

  if (bestDistSq < Infinity) {
    return { lat: bestLat, lon: wrapLon(bestLon) };
  }

  const fallback = poly.unwrappedOuter[0] ?? [centerLon, centerLat];
  return { lat: fallback[1], lon: wrapLon(fallback[0]) };
}

function samplePolygonOffsets(
  poly: UnwrappedPolygonMeta,
  outOffsets: Set<number>,
  marginDeg: number
) {
  const lonSpan = poly.maxLon - poly.minLon;
  const latSpan = poly.maxLat - poly.minLat;
  const cols = lonSpan > 40 ? 15 : lonSpan > 15 ? 9 : 5;
  const rows = latSpan > 25 ? 9 : 5;

  for (let ix = 1; ix <= cols; ix++) {
    const lon = poly.minLon + (lonSpan * ix) / (cols + 1);
    for (let iy = 1; iy <= rows; iy++) {
      const lat = poly.minLat + (latSpan * iy) / (rows + 1);
      if (isStrictlyInterior(lon, lat, poly, marginDeg)) {
        outOffsets.add(findTimezoneAtLatLon(lat, wrapLon(lon)));
      }
    }
  }
}

function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

let cachedCountries: CountryRecord[] | null = null;

/**
 * Lazily builds and caches the searchable world country + timezone offset index.
 */
export function getAllCountries(): CountryRecord[] {
  if (cachedCountries) return cachedCountries;

  const topo = countriesTopoJson as unknown as TopoInput;
  const obj = (countriesTopoJson as unknown as { objects: { countries: TopoObject } }).objects
    .countries;
  const fc = feature(topo, obj) as unknown as CountryGeoFeatureCollection;

  const records: CountryRecord[] = [];
  const seenNames = new Set<string>();

  for (let idx = 0; idx < fc.features.length; idx++) {
    const feat = fc.features[idx];
    const name = feat.properties?.name?.trim();
    if (!name || !feat.geometry) continue;

    const rawPolys =
      feat.geometry.type === 'Polygon'
        ? [feat.geometry.coordinates]
        : feat.geometry.coordinates;

    const polysMeta: UnwrappedPolygonMeta[] = [];
    for (const rings of rawPolys) {
      if (rings.length === 0 || rings[0].length < 3) continue;
      const outer = unwrapOuterRing(rings[0]);
      const holes = rings.slice(1).map((h) => unwrapOuterRing(h).unwrapped);
      polysMeta.push({
        unwrappedOuter: outer.unwrapped,
        unwrappedHoles: holes,
        minLon: outer.minLon,
        maxLon: outer.maxLon,
        minLat: outer.minLat,
        maxLat: outer.maxLat,
        area: outer.area,
      });
    }

    if (polysMeta.length === 0) continue;

    // Largest polygon determines primary timezone and focus coordinate
    let largest = polysMeta[0];
    for (let p = 1; p < polysMeta.length; p++) {
      if (polysMeta[p].area > largest.area) {
        largest = polysMeta[p];
      }
    }

    const focus = findInteriorFocusPoint(largest);
    const primaryOffset = findTimezoneAtLatLon(focus.lat, focus.lon);

    const offsetSet = new Set<number>([primaryOffset]);
    for (const poly of polysMeta) {
      // Skip tiny overseas islands below 0.5 sq deg when collecting multi-zone bands unless France/Spain/Portugal
      const margin = poly.area > 6 ? 0.35 : 0.1;
      samplePolygonOffsets(poly, offsetSet, margin);
    }

    const offsets = Array.from(offsetSet).sort((a, b) => a - b);
    const aliases = COUNTRY_ALIASES[name] ?? [];

    seenNames.add(normalizeSearchText(name));
    records.push({
      id: feat.id !== undefined ? String(feat.id) : `country-${idx}`,
      name,
      aliases,
      focusLat: focus.lat,
      focusLon: focus.lon,
      primaryOffset,
      offsets,
      polygons: rawPolys,
    });
  }

  for (const seed of MICRO_STATES) {
    if (seenNames.has(normalizeSearchText(seed.name))) continue;
    const offset = findTimezoneAtLatLon(seed.lat, seed.lon);
    records.push({
      id: seed.id,
      name: seed.name,
      aliases: seed.aliases ?? COUNTRY_ALIASES[seed.name] ?? [],
      focusLat: seed.lat,
      focusLon: seed.lon,
      primaryOffset: offset,
      offsets: [offset],
      polygons: [],
    });
  }

  records.sort((a, b) => a.name.localeCompare(b.name));
  cachedCountries = records;
  return records;
}

/**
 * Searches countries and aliases (case-insensitive, diacritic-insensitive) ranked by match quality.
 */
export function searchCountries(query: string, limit = 8): CountryRecord[] {
  const countries = getAllCountries();
  const q = normalizeSearchText(query);
  if (!q) return countries.slice(0, limit);

  const scored: Array<{ country: CountryRecord; score: number }> = [];

  for (const country of countries) {
    const normName = normalizeSearchText(country.name);
    let score = 0;

    if (normName === q) {
      score = 100;
    } else if (normName.startsWith(q)) {
      score = 80;
    } else if (country.aliases.some((a) => normalizeSearchText(a) === q)) {
      score = 75;
    } else if (country.aliases.some((a) => normalizeSearchText(a).startsWith(q))) {
      score = 65;
    } else if (normName.includes(q)) {
      score = 50;
    } else if (country.aliases.some((a) => normalizeSearchText(a).includes(q))) {
      score = 40;
    }

    if (score > 0) {
      scored.push({ country, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.country.name.localeCompare(b.country.name);
  });

  return scored.slice(0, limit).map((s) => s.country);
}
