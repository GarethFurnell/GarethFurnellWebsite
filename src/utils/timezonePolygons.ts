import { feature, mesh } from 'topojson-client';
import worldTimezonesTopoJson from '@/data/world-timezones.topo.json';
import { findTimezoneBand, lonToUtcOffset } from './timezoneData';

export type LonLatPoint = [number, number];
export type LinearRing = LonLatPoint[];

interface TzProperties {
  zone: number;
  utc_format?: string;
  places?: string;
  name?: string;
}

interface TzPolygonGeo {
  type: 'Polygon';
  coordinates: LinearRing[];
}

interface TzMultiPolygonGeo {
  type: 'MultiPolygon';
  coordinates: LinearRing[][];
}

interface TzFeature {
  type: 'Feature';
  properties: TzProperties;
  geometry: TzPolygonGeo | TzMultiPolygonGeo | null;
}

interface TzFeatureCollection {
  type: 'FeatureCollection';
  features: TzFeature[];
}

interface TzMeshGeometry {
  type: 'MultiLineString';
  coordinates: LinearRing[];
}

export interface DecodedPolygon {
  rings: LinearRing[];
  unwrappedRings: LinearRing[];
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

export interface TimezonePolygonFeature {
  zone: number;
  utcFormat: string;
  places: string;
  name: string;
  polygons: DecodedPolygon[];
}

type TopoInput = Parameters<typeof feature>[0];
type TopoObject = Parameters<typeof feature>[1];
type MeshObject = Parameters<typeof mesh>[1];
type MeshFilter = NonNullable<Parameters<typeof mesh>[2]>;

let cachedFeatures: TimezonePolygonFeature[] | null = null;
let cachedBorderLines: LinearRing[] | null = null;
let cachedDateLines: LinearRing[] | null = null;

function unwrapRing(ring: LinearRing): {
  unwrapped: LinearRing;
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
} {
  if (ring.length === 0) {
    return { unwrapped: [], minLon: 0, maxLon: 0, minLat: 0, maxLat: 0 };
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
    let delta = rawLon - prevLon;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    accLon += delta;
    prevLon = rawLon;

    if (accLon < minLon) minLon = accLon;
    if (accLon > maxLon) maxLon = accLon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    unwrapped.push([accLon, lat]);
  }

  return { unwrapped, minLon, maxLon, minLat, maxLat };
}

function pointInUnwrappedRing(
  lon: number,
  lat: number,
  unwrapped: LinearRing,
  minLon: number,
  maxLon: number
): boolean {
  const candidates = [lon];
  if (minLon < -180) candidates.push(lon - 360);
  if (maxLon > 180) candidates.push(lon + 360);

  for (const x of candidates) {
    if (x < minLon - 0.001 || x > maxLon + 0.001) continue;
    let inside = false;
    for (let i = 0, j = unwrapped.length - 1; i < unwrapped.length; j = i++) {
      const xi = unwrapped[i][0];
      const yi = unwrapped[i][1];
      const xj = unwrapped[j][0];
      const yj = unwrapped[j][1];
      if ((yi > lat) !== (yj > lat) && x < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }

  return false;
}

/**
 * Lazily decodes Natural Earth timezone polygons from the bundled TopoJSON.
 */
export function getTimezoneFeatures(): TimezonePolygonFeature[] {
  if (cachedFeatures) return cachedFeatures;

  const topo = worldTimezonesTopoJson as unknown as TopoInput;
  const obj = (worldTimezonesTopoJson as unknown as { objects: { timezones: TopoObject } }).objects
    .timezones;
  const fc = feature(topo, obj) as unknown as TzFeatureCollection;

  const decoded: TimezonePolygonFeature[] = [];

  for (const feat of fc.features) {
    if (!feat.geometry) continue;
    const rawPolys =
      feat.geometry.type === 'Polygon'
        ? [feat.geometry.coordinates]
        : feat.geometry.coordinates;

    const polygons: DecodedPolygon[] = [];
    for (const rings of rawPolys) {
      if (rings.length === 0 || rings[0].length < 3) continue;
      const outer = unwrapRing(rings[0]);
      const unwrappedRings: LinearRing[] = [outer.unwrapped];
      for (let h = 1; h < rings.length; h++) {
        unwrappedRings.push(unwrapRing(rings[h]).unwrapped);
      }
      polygons.push({
        rings,
        unwrappedRings,
        minLon: outer.minLon,
        maxLon: outer.maxLon,
        minLat: outer.minLat,
        maxLat: outer.maxLat,
      });
    }

    decoded.push({
      zone: feat.properties.zone,
      utcFormat: feat.properties.utc_format ?? '',
      places: feat.properties.places ?? '',
      name: feat.properties.name ?? String(feat.properties.zone),
      polygons,
    });
  }

  cachedFeatures = decoded;
  return decoded;
}

/**
 * Returns deduplicated international timezone boundary polylines (all borders + zigzagging Date Line).
 */
export function getTimezoneBoundaryArcs(): {
  allBorders: LinearRing[];
  dateLineBorders: LinearRing[];
} {
  if (cachedBorderLines && cachedDateLines) {
    return { allBorders: cachedBorderLines, dateLineBorders: cachedDateLines };
  }

  const topo = worldTimezonesTopoJson as unknown as TopoInput;
  const obj = (worldTimezonesTopoJson as unknown as { objects: { timezones: MeshObject } }).objects
    .timezones;

  const borderFilter: MeshFilter = (a, b) => {
    if (!a || !b || a === b) return false;
    const az = (a.properties as TzProperties | undefined)?.zone;
    const bz = (b.properties as TzProperties | undefined)?.zone;
    return typeof az === 'number' && typeof bz === 'number' && az !== bz;
  };
  const allMesh = mesh(topo, obj, borderFilter) as unknown as TzMeshGeometry;

  const idlFilter: MeshFilter = (a, b) => {
    if (!a || !b || a === b) return false;
    const az = (a.properties as TzProperties | undefined)?.zone;
    const bz = (b.properties as TzProperties | undefined)?.zone;
    if (typeof az !== 'number' || typeof bz !== 'number') return false;
    return (az <= -10 && bz >= 12) || (bz <= -10 && az >= 12);
  };
  const idlMesh = mesh(topo, obj, idlFilter) as unknown as TzMeshGeometry;

  cachedBorderLines = allMesh.coordinates;
  cachedDateLines = idlMesh.coordinates;
  return { allBorders: cachedBorderLines, dateLineBorders: cachedDateLines };
}

/**
 * Finds the official international standard UTC offset at (lat, lon) via point-in-polygon.
 */
export function findTimezoneAtLatLon(lat: number, lon: number): number {
  const features = getTimezoneFeatures();

  for (const feat of features) {
    for (const poly of feat.polygons) {
      if (lat < poly.minLat - 0.001 || lat > poly.maxLat + 0.001) continue;
      if (!pointInUnwrappedRing(lon, lat, poly.unwrappedRings[0], poly.minLon, poly.maxLon)) {
        continue;
      }

      let inHole = false;
      for (let h = 1; h < poly.unwrappedRings.length; h++) {
        const hole = poly.unwrappedRings[h];
        let holeMin = Infinity;
        let holeMax = -Infinity;
        for (const pt of hole) {
          if (pt[0] < holeMin) holeMin = pt[0];
          if (pt[0] > holeMax) holeMax = pt[0];
        }
        if (pointInUnwrappedRing(lon, lat, hole, holeMin, holeMax)) {
          inHole = true;
          break;
        }
      }

      if (!inHole) return feat.zone;
    }
  }

  return lonToUtcOffset(lon);
}

/**
 * Returns the camera focus coordinate (lat, lon) for a given standard UTC offset.
 */
export function getZoneFocusCoord(zone: number): { lat: number; lon: number } {
  const band = findTimezoneBand(zone);
  return { lat: band.focusLat, lon: band.focusLon };
}
