import * as THREE from 'three';
import { feature } from 'topojson-client';
import countriesTopoJson from 'world-atlas/countries-110m.json';
import landTopoJson from 'world-atlas/land-110m.json';
import {
  latLonToVector3,
  WorldCity,
} from './timezoneData';
import type { CountryRecord } from './countrySearch';
import {
  DecodedPolygon,
  getTimezoneBoundaryArcs,
  getTimezoneFeatures,
  LinearRing,
} from './timezonePolygons';

interface PolygonGeometry {
  type: 'Polygon';
  coordinates: LinearRing[];
}

interface MultiPolygonGeometry {
  type: 'MultiPolygon';
  coordinates: LinearRing[][];
}

type SupportedGeoGeometry = PolygonGeometry | MultiPolygonGeometry;

interface GeoFeature {
  type: 'Feature';
  geometry: SupportedGeoGeometry | null;
}

interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

type TopoInput = Parameters<typeof feature>[0];
type TopoObject = Parameters<typeof feature>[1];

function extractPolygons(raw: unknown): LinearRing[][] {
  if (!raw || typeof raw !== 'object') return [];
  const candidate = raw as { type?: string; features?: GeoFeature[]; geometry?: SupportedGeoGeometry };
  const polygons: LinearRing[][] = [];

  const collectGeometry = (geom: SupportedGeoGeometry | null | undefined) => {
    if (!geom) return;
    if (geom.type === 'Polygon') {
      polygons.push(geom.coordinates);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        polygons.push(poly);
      }
    }
  };

  if (candidate.type === 'FeatureCollection' && Array.isArray(candidate.features)) {
    for (const feat of candidate.features) {
      collectGeometry(feat.geometry);
    }
  } else if (candidate.type === 'Feature') {
    collectGeometry(candidate.geometry);
  }

  return polygons;
}

function getLandPolygons(): LinearRing[][] {
  const topo = landTopoJson as unknown as TopoInput;
  const obj = (landTopoJson as unknown as { objects: { land: TopoObject } }).objects.land;
  const fc = feature(topo, obj) as unknown as GeoFeatureCollection | GeoFeature;
  return extractPolygons(fc);
}

function getCountryPolygons(): LinearRing[][] {
  const topo = countriesTopoJson as unknown as TopoInput;
  const obj = (countriesTopoJson as unknown as { objects: { countries: TopoObject } }).objects.countries;
  const fc = feature(topo, obj) as unknown as GeoFeatureCollection | GeoFeature;
  return extractPolygons(fc);
}

function lonToCanvasX(lon: number, width: number): number {
  return ((lon + 180) / 360) * width;
}

function latToCanvasY(lat: number, height: number): number {
  return ((90 - lat) / 180) * height;
}

function traceRingFill(
  ctx: CanvasRenderingContext2D,
  ring: LinearRing,
  width: number,
  height: number,
  offsetX = 0
) {
  if (ring.length < 3) return;
  let prevLon = ring[0][0];
  let unwrappedLon = prevLon;
  ctx.moveTo(lonToCanvasX(unwrappedLon, width) + offsetX, latToCanvasY(ring[0][1], height));

  for (let i = 1; i < ring.length; i++) {
    const [rawLon, lat] = ring[i];
    let delta = rawLon - prevLon;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    unwrappedLon += delta;
    prevLon = rawLon;
    ctx.lineTo(lonToCanvasX(unwrappedLon, width) + offsetX, latToCanvasY(lat, height));
  }
  ctx.closePath();
}

function traceUnwrappedRing(
  ctx: CanvasRenderingContext2D,
  unwrappedRing: LinearRing,
  width: number,
  height: number,
  offsetX = 0
) {
  if (unwrappedRing.length < 3) return;
  ctx.moveTo(
    lonToCanvasX(unwrappedRing[0][0], width) + offsetX,
    latToCanvasY(unwrappedRing[0][1], height)
  );
  for (let i = 1; i < unwrappedRing.length; i++) {
    ctx.lineTo(
      lonToCanvasX(unwrappedRing[i][0], width) + offsetX,
      latToCanvasY(unwrappedRing[i][1], height)
    );
  }
  ctx.closePath();
}

function fillDecodedPolygon(
  ctx: CanvasRenderingContext2D,
  poly: DecodedPolygon,
  width: number,
  height: number,
  fillStyle: string,
  strokeStyle?: string,
  lineWidth = 1.5
) {
  const offsets = [0];
  if (poly.minLon < -180) offsets.push(width);
  if (poly.maxLon > 180) offsets.push(-width);

  ctx.fillStyle = fillStyle;
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
  }

  for (const offsetX of offsets) {
    ctx.beginPath();
    for (const ring of poly.unwrappedRings) {
      traceUnwrappedRing(ctx, ring, width, height, offsetX);
    }
    ctx.fill('evenodd');
    if (strokeStyle) {
      ctx.stroke();
    }
  }
}

function strokeRingSafe(
  ctx: CanvasRenderingContext2D,
  ring: LinearRing,
  width: number,
  height: number
) {
  if (ring.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(lonToCanvasX(ring[0][0], width), latToCanvasY(ring[0][1], height));
  for (let i = 1; i < ring.length; i++) {
    const [lon, lat] = ring[i];
    const prevLon = ring[i - 1][0];
    if (Math.abs(lon - prevLon) > 180) {
      ctx.moveTo(lonToCanvasX(lon, width), latToCanvasY(lat, height));
    } else {
      ctx.lineTo(lonToCanvasX(lon, width), latToCanvasY(lat, height));
    }
  }
  ctx.stroke();
}

/**
 * Subdivides a geographic segment into <= 2-degree spherical steps so long lines hug the sphere cleanly.
 */
export function appendSubdividedArcSegments(
  positions: number[],
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
  radius: number
) {
  if (Math.abs(lon2 - lon1) > 180) return;

  const clampedLat1 = THREE.MathUtils.clamp(lat1, -88.5, 88.5);
  const clampedLat2 = THREE.MathUtils.clamp(lat2, -88.5, 88.5);
  const span = Math.max(Math.abs(lon2 - lon1), Math.abs(clampedLat2 - clampedLat1));
  const steps = Math.max(1, Math.ceil(span / 2));

  let prev = latLonToVector3(clampedLat1, lon1, radius);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const lat = clampedLat1 + (clampedLat2 - clampedLat1) * t;
    const lon = lon1 + (lon2 - lon1) * t;
    const next = latLonToVector3(lat, lon, radius);
    positions.push(prev.x, prev.y, prev.z, next.x, next.y, next.z);
    prev = next;
  }
}

const URBAN_CORRIDOR_CLUSTERS: Array<[number, number, number]> = [
  [51.5, -0.1, 1.0], [48.8, 2.3, 1.0], [52.5, 13.4, 0.9], [45.4, 9.2, 0.9], [40.4, -3.7, 0.8],
  [55.7, 37.6, 0.9], [41.0, 29.0, 0.9], [30.0, 31.2, 0.95], [25.2, 55.3, 0.9], [24.7, 46.7, 0.8],
  [40.7, -74.0, 1.0], [42.3, -71.0, 0.9], [41.9, -87.6, 0.9], [38.9, -77.0, 0.85], [34.0, -118.2, 1.0],
  [37.7, -122.4, 0.85], [43.6, -79.4, 0.85], [29.7, -95.4, 0.85], [19.4, -99.1, 0.95], [25.7, -80.2, 0.8],
  [-23.5, -46.6, 0.95], [-22.9, -43.2, 0.85], [-34.6, -58.4, 0.9], [4.7, -74.1, 0.75], [-12.0, -77.0, 0.75],
  [6.5, 3.4, 0.85], [-26.2, 28.0, 0.85], [-33.9, 18.4, 0.75], [-1.3, 36.8, 0.75], [33.6, -7.6, 0.75],
  [19.1, 72.9, 1.0], [28.6, 77.2, 1.0], [13.0, 77.6, 0.85], [24.8, 67.0, 0.85], [23.8, 90.4, 0.9],
  [31.2, 121.5, 1.0], [39.9, 116.4, 1.0], [22.3, 114.2, 0.95], [23.1, 113.3, 0.95], [30.6, 104.1, 0.85],
  [35.7, 139.7, 1.0], [34.7, 135.5, 0.9], [37.5, 127.0, 0.95], [25.0, 121.5, 0.85],
  [13.7, 100.5, 0.9], [1.35, 103.8, 0.95], [-6.2, 106.8, 0.9], [14.6, 121.0, 0.85], [10.8, 106.6, 0.8],
  [-33.8, 151.2, 0.85], [-37.8, 144.9, 0.8], [-27.4, 153.0, 0.7], [-36.8, 174.7, 0.7],
];

/**
 * Generates Earth day and night city-lights textures with subtle Natural Earth timezone band tinting.
 */
export function buildEarthTextures(cities: WorldCity[]): {
  dayTexture: THREE.CanvasTexture;
  nightLightsTexture: THREE.CanvasTexture;
} {
  const width = 2048;
  const height = 1024;
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = width;
  dayCanvas.height = height;
  const ctx = dayCanvas.getContext('2d');

  if (ctx) {
    // 1. Deep ocean latitudinal gradient
    const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
    oceanGrad.addColorStop(0, '#040c1a');
    oceanGrad.addColorStop(0.2, '#071428');
    oceanGrad.addColorStop(0.5, '#091c36');
    oceanGrad.addColorStop(0.8, '#071428');
    oceanGrad.addColorStop(1, '#040c1a');
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(0, 0, width, height);

    const landPolygons = getLandPolygons();
    const countryPolygons = getCountryPolygons();
    const tzFeatures = getTimezoneFeatures();

    // 2. Landmass fill with subtle polar latitude shading
    const landGrad = ctx.createLinearGradient(0, 0, 0, height);
    landGrad.addColorStop(0, '#22425e');
    landGrad.addColorStop(0.11, '#183752');
    landGrad.addColorStop(0.5, '#16334c');
    landGrad.addColorStop(0.89, '#183752');
    landGrad.addColorStop(1, '#264663');

    ctx.fillStyle = landGrad;
    for (const poly of landPolygons) {
      ctx.beginPath();
      for (const ring of poly) {
        traceRingFill(ctx, ring, width, height);
      }
      ctx.fill('evenodd');
    }

    // 3. Subtle alternating band tint over Natural Earth standard timezone polygons
    for (const feat of tzFeatures) {
      const parity = Math.abs(Math.round(feat.zone * 4)) % 2;
      const isFractional = !Number.isInteger(feat.zone);
      const tint = isFractional
        ? 'rgba(245, 158, 11, 0.045)'
        : parity === 0
          ? 'rgba(56, 189, 248, 0.042)'
          : 'rgba(15, 23, 42, 0.09)';

      for (const poly of feat.polygons) {
        fillDecodedPolygon(ctx, poly, width, height, tint);
      }
    }

    // 4. Crisp country borders
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.lineWidth = 0.85;
    for (const poly of countryPolygons) {
      for (const ring of poly) {
        strokeRingSafe(ctx, ring, width, height);
      }
    }

    // 5. Luminous coastline strokes
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.52)';
    ctx.lineWidth = 1.35;
    for (const poly of landPolygons) {
      for (const ring of poly) {
        strokeRingSafe(ctx, ring, width, height);
      }
    }
  }

  const dayTexture = new THREE.CanvasTexture(dayCanvas);
  dayTexture.colorSpace = THREE.SRGBColorSpace;
  dayTexture.anisotropy = 8;
  dayTexture.needsUpdate = true;

  // Night city lights texture (1024x512)
  const nightW = 1024;
  const nightH = 512;
  const nightCanvas = document.createElement('canvas');
  nightCanvas.width = nightW;
  nightCanvas.height = nightH;
  const nCtx = nightCanvas.getContext('2d');

  if (nCtx) {
    nCtx.fillStyle = '#000000';
    nCtx.fillRect(0, 0, nightW, nightH);

    const drawGlow = (lat: number, lon: number, radiusPx: number, intensity: number) => {
      const cx = lonToCanvasX(lon, nightW);
      const cy = latToCanvasY(lat, nightH);
      const grad = nCtx.createRadialGradient(cx, cy, 0, cx, cy, radiusPx);
      grad.addColorStop(0, `rgba(253, 230, 138, ${0.9 * intensity})`);
      grad.addColorStop(0.32, `rgba(245, 158, 11, ${0.55 * intensity})`);
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      nCtx.fillStyle = grad;
      nCtx.beginPath();
      nCtx.arc(cx, cy, radiusPx, 0, Math.PI * 2);
      nCtx.fill();
    };

    nCtx.globalCompositeOperation = 'lighter';
    for (const [lat, lon, intensity] of URBAN_CORRIDOR_CLUSTERS) {
      drawGlow(lat, lon, 16, intensity * 0.72);
    }
    for (const city of cities) {
      drawGlow(city.lat, city.lon, city.tier === 1 ? 13 : 9, city.tier === 1 ? 0.95 : 0.7);
    }
    nCtx.globalCompositeOperation = 'source-over';
  }

  const nightLightsTexture = new THREE.CanvasTexture(nightCanvas);
  nightLightsTexture.colorSpace = THREE.SRGBColorSpace;
  nightLightsTexture.needsUpdate = true;

  return { dayTexture, nightLightsTexture };
}

/**
 * Custom GLSL day/night terminator shader material with city lights and twilight rim.
 */
export function buildEarthDayNightMaterial(
  dayTex: THREE.Texture,
  nightLightsTex: THREE.Texture,
  initialSunDir: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uDayTex: { value: dayTex },
      uNightTex: { value: nightLightsTex },
      uSunDir: { value: initialSunDir.clone().normalize() },
      uEnableDayNight: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPosition.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uDayTex;
      uniform sampler2D uNightTex;
      uniform vec3 uSunDir;
      uniform float uEnableDayNight;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 dayColor = texture2D(uDayTex, vUv).rgb;
        vec3 nightLights = texture2D(uNightTex, vUv).rgb;
        vec3 normalDir = normalize(vWorldNormal);
        vec3 sunDir = normalize(uSunDir);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);

        float ndotl = dot(normalDir, sunDir);
        float fresnel = pow(1.0 - max(dot(normalDir, viewDir), 0.0), 3.2);
        vec3 rimGlow = vec3(0.22, 0.74, 0.97) * fresnel * 0.28;

        if (uEnableDayNight > 0.5) {
          float dayFactor = smoothstep(-0.14, 0.2, ndotl);
          vec3 litDay = dayColor * (0.85 + 0.35 * max(ndotl, 0.0));
          vec3 litNight = dayColor * 0.24 + nightLights * 1.15;
          float twilight = exp(-pow((ndotl + 0.02) / 0.09, 2.0));
          vec3 twilightTint = mix(vec3(0.96, 0.62, 0.04), vec3(0.22, 0.74, 0.97), 0.35);

          vec3 finalColor = mix(litNight, litDay, dayFactor) + twilightTint * twilight * 0.14 + rimGlow;
          gl_FragColor = vec4(finalColor, 1.0);
        } else {
          vec3 uniformColor = dayColor * 1.08 + nightLights * 0.14 + rimGlow;
          gl_FragColor = vec4(uniformColor, 1.0);
        }
      }
    `,
  });
}

/**
 * Projects Natural Earth landmass coastlines into 3D LineSegments just above the globe surface.
 */
export function buildCoastlineSegments(radius: number): THREE.LineSegments {
  const landPolygons = getLandPolygons();
  const positions: number[] = [];

  for (const poly of landPolygons) {
    for (const ring of poly) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [lon1, lat1] = ring[i];
        const [lon2, lat2] = ring[i + 1];
        appendSubdividedArcSegments(positions, lon1, lat1, lon2, lat2, radius);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.4,
  });

  return new THREE.LineSegments(geometry, material);
}

function buildMeridianArcGeometry(
  lonDeg: number,
  radius: number,
  minLat = -84,
  maxLat = 84,
  segments = 64
): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const lat = minLat + ((maxLat - minLat) * i) / segments;
    points.push(latLonToVector3(lat, lonDeg, radius));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

function buildParallelRingGeometry(latDeg: number, radius: number, segments = 144): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const lon = -180 + (360 * i) / segments;
    points.push(latLonToVector3(latDeg, lon, radius));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

/**
 * Builds distorted Natural Earth international timezone boundary lines,
 * the zigzagging International Date Line, dashed Prime Meridian, and reference parallels.
 */
export function buildInternationalTimezoneLines(radius: number): THREE.Group {
  const group = new THREE.Group();
  const { allBorders, dateLineBorders } = getTimezoneBoundaryArcs();

  // 1. All international standard timezone borders (subdivided <= 2° to hug the 3D sphere)
  const borderPositions: number[] = [];
  for (const arc of allBorders) {
    for (let i = 0; i < arc.length - 1; i++) {
      const [lon1, lat1] = arc[i];
      const [lon2, lat2] = arc[i + 1];
      appendSubdividedArcSegments(borderPositions, lon1, lat1, lon2, lat2, radius);
    }
  }
  const borderGeo = new THREE.BufferGeometry();
  borderGeo.setAttribute('position', new THREE.Float32BufferAttribute(borderPositions, 3));
  const borderMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.52,
  });
  group.add(new THREE.LineSegments(borderGeo, borderMat));

  // 2. Zigzagging International Date Line (plus polar 180° extensions)
  const idlPositions: number[] = [];
  for (const arc of dateLineBorders) {
    for (let i = 0; i < arc.length - 1; i++) {
      const [lon1, lat1] = arc[i];
      const [lon2, lat2] = arc[i + 1];
      appendSubdividedArcSegments(idlPositions, lon1, lat1, lon2, lat2, radius + 0.14);
    }
  }
  appendSubdividedArcSegments(idlPositions, 180, -84, 180, -51, radius + 0.14);
  appendSubdividedArcSegments(idlPositions, 180, 75, 180, 84, radius + 0.14);

  const idlGeo = new THREE.BufferGeometry();
  idlGeo.setAttribute('position', new THREE.Float32BufferAttribute(idlPositions, 3));
  const idlMat = new THREE.LineBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.85,
  });
  group.add(new THREE.LineSegments(idlGeo, idlMat));

  // 3. Prime Meridian (0°) subtle emerald dashed reference line
  const primeGeo = buildMeridianArcGeometry(0, radius + 0.12, -84, 84, 72);
  const primeMat = new THREE.LineDashedMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.58,
    dashSize: 2.2,
    gapSize: 1.8,
  });
  const primeLine = new THREE.Line(primeGeo, primeMat);
  primeLine.computeLineDistances();
  group.add(primeLine);

  // 4. Reference parallels: Equator, Tropics (±23.44°), Polar Cap Rings (±84°)
  const parallels: Array<{ lat: number; opacity: number; dashed: boolean }> = [
    { lat: 0, opacity: 0.22, dashed: false },
    { lat: 23.44, opacity: 0.12, dashed: true },
    { lat: -23.44, opacity: 0.12, dashed: true },
    { lat: 84, opacity: 0.16, dashed: false },
    { lat: -84, opacity: 0.16, dashed: false },
  ];

  for (const parallel of parallels) {
    const ringGeo = buildParallelRingGeometry(parallel.lat, radius + 0.04, 144);
    if (parallel.dashed) {
      const ringMat = new THREE.LineDashedMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: parallel.opacity,
        dashSize: 2.5,
        gapSize: 2.5,
      });
      const ringLine = new THREE.Line(ringGeo, ringMat);
      ringLine.computeLineDistances();
      group.add(ringLine);
    } else {
      const ringMat = new THREE.LineBasicMaterial({
        color: 0x7dd3fc,
        transparent: true,
        opacity: parallel.opacity,
      });
      group.add(new THREE.Line(ringGeo, ringMat));
    }
  }

  return group;
}

/**
 * Optional geometric 15-degree solar meridian grid for comparing solar vs political timezones.
 */
export function buildSolarReferenceMeridians(radius: number): THREE.Group {
  const group = new THREE.Group();
  for (let i = 0; i < 24; i++) {
    const boundaryLon = -172.5 + i * 15;
    const geometry = buildMeridianArcGeometry(boundaryLon, radius, -84, 84, 64);
    const material = new THREE.LineDashedMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.26,
      dashSize: 1.8,
      gapSize: 2.2,
    });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    group.add(line);
  }
  return group;
}

export interface TimezoneOverlayLayer {
  mesh: THREE.Mesh;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
}

/**
 * Creates a transparent spherical overlay layer for dynamic Natural Earth timezone polygon highlighting.
 */
export function createTimezoneOverlayLayer(radius: number): TimezoneOverlayLayer {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;

  const geometry = new THREE.SphereGeometry(radius, 96, 64);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });

  const mesh = new THREE.Mesh(geometry, material);
  return { mesh, canvas, texture };
}

/**
 * Redraws the exact Natural Earth polygons for hovered and selected standard timezones onto the overlay texture.
 */
export function updateTimezoneOverlayTexture(
  overlay: TimezoneOverlayLayer,
  selectedZone: number,
  hoveredZone: number | null
) {
  const ctx = overlay.canvas.getContext('2d');
  if (!ctx) return;

  const width = overlay.canvas.width;
  const height = overlay.canvas.height;
  ctx.clearRect(0, 0, width, height);

  const tzFeatures = getTimezoneFeatures();

  if (hoveredZone !== null && Math.abs(hoveredZone - selectedZone) > 0.001) {
    for (const feat of tzFeatures) {
      if (Math.abs(feat.zone - hoveredZone) > 0.001) continue;
      for (const poly of feat.polygons) {
        fillDecodedPolygon(
          ctx,
          poly,
          width,
          height,
          'rgba(56, 189, 248, 0.22)',
          'rgba(125, 211, 252, 0.55)',
          1.25
        );
      }
    }
  }

  for (const feat of tzFeatures) {
    if (Math.abs(feat.zone - selectedZone) > 0.001) continue;
    for (const poly of feat.polygons) {
      fillDecodedPolygon(
        ctx,
        poly,
        width,
        height,
        'rgba(59, 130, 246, 0.36)',
        'rgba(147, 197, 253, 0.92)',
        1.8
      );
    }
  }

  overlay.texture.needsUpdate = true;
}

/**
 * Creates a LineSegments object for rendering the razor-sharp 3D perimeter of the selected timezone.
 */
export function createSelectedZoneBorder(): THREE.LineSegments {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.LineBasicMaterial({
    color: 0x93c5fd,
    transparent: true,
    opacity: 0.95,
  });
  return new THREE.LineSegments(geometry, material);
}

/**
 * Projects the active timezone's exact polygon rings onto the sphere perimeter, disposing previous geometry.
 */
export function updateSelectedZoneBorder(
  lineSegments: THREE.LineSegments,
  selectedZone: number,
  radius: number
) {
  const tzFeatures = getTimezoneFeatures();
  const positions: number[] = [];

  for (const feat of tzFeatures) {
    if (Math.abs(feat.zone - selectedZone) > 0.001) continue;
    for (const poly of feat.polygons) {
      for (const ring of poly.rings) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lon1, lat1] = ring[i];
          const [lon2, lat2] = ring[i + 1];
          // Skip internal antimeridian split edges of Pacific zones (except polar caps)
          if (
            Math.abs(Math.abs(lon1) - 180) < 0.05 &&
            Math.abs(Math.abs(lon2) - 180) < 0.05 &&
            lat1 > -51 &&
            lat1 < 75 &&
            lat2 > -51 &&
            lat2 < 75
          ) {
            continue;
          }
          appendSubdividedArcSegments(positions, lon1, lat1, lon2, lat2, radius);
        }
      }
    }
  }

  const nextGeometry = new THREE.BufferGeometry();
  nextGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const oldGeometry = lineSegments.geometry;
  lineSegments.geometry = nextGeometry;
  oldGeometry.dispose();
}

export interface CountryHighlightLayer {
  group: THREE.Group;
  borderLines: THREE.LineSegments;
  beaconRing: THREE.Mesh;
}

/**
 * Creates the 3D emerald outline & beacon ring layer for highlighting a searched country.
 */
export function createCountryHighlightLayer(): CountryHighlightLayer {
  const group = new THREE.Group();

  const borderGeo = new THREE.BufferGeometry();
  const borderMat = new THREE.LineBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.98,
  });
  const borderLines = new THREE.LineSegments(borderGeo, borderMat);
  borderLines.visible = false;
  group.add(borderLines);

  const ringGeo = new THREE.RingGeometry(1.6, 2.4, 32);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const beaconRing = new THREE.Mesh(ringGeo, ringMat);
  beaconRing.visible = false;
  group.add(beaconRing);

  return { group, borderLines, beaconRing };
}

/**
 * Updates the 3D country highlight outline (or beacon ring for point-only micro-states).
 */
export function updateCountryHighlight(
  layer: CountryHighlightLayer,
  country: CountryRecord | null,
  radius: number
) {
  const oldGeo = layer.borderLines.geometry;

  if (!country) {
    layer.borderLines.geometry = new THREE.BufferGeometry();
    layer.borderLines.visible = false;
    layer.beaconRing.visible = false;
    oldGeo.dispose();
    return;
  }

  if (country.polygons.length > 0) {
    const positions: number[] = [];
    for (const poly of country.polygons) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lon1, lat1] = ring[i];
          const [lon2, lat2] = ring[i + 1];
          appendSubdividedArcSegments(positions, lon1, lat1, lon2, lat2, radius);
        }
      }
    }
    const nextGeo = new THREE.BufferGeometry();
    nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    layer.borderLines.geometry = nextGeo;
    layer.borderLines.visible = true;
    layer.beaconRing.visible = false;
    oldGeo.dispose();
    return;
  }

  layer.borderLines.geometry = new THREE.BufferGeometry();
  layer.borderLines.visible = false;
  oldGeo.dispose();

  const surfacePos = latLonToVector3(country.focusLat, country.focusLon, radius + 0.22);
  const lookTarget = latLonToVector3(country.focusLat, country.focusLon, radius + 20);
  layer.beaconRing.position.copy(surfacePos);
  layer.beaconRing.lookAt(lookTarget);
  layer.beaconRing.visible = true;
}

export interface UtcLabelSpriteEntry {
  offset: number;
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  normalDir: THREE.Vector3;
  lastState: 'default' | 'hovered' | 'selected';
}

function drawUtcLabelCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  state: 'default' | 'hovered' | 'selected',
  isPrimeOrDate: 'prime' | 'date' | 'normal'
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  let bg = 'rgba(9, 13, 24, 0.78)';
  let border = 'rgba(148, 163, 184, 0.32)';
  let textColor = '#cbd5e1';

  if (isPrimeOrDate === 'prime') {
    border = 'rgba(52, 211, 153, 0.55)';
    textColor = '#a7f3d0';
  } else if (isPrimeOrDate === 'date') {
    border = 'rgba(245, 158, 11, 0.55)';
    textColor = '#fde68a';
  }

  if (state === 'hovered') {
    bg = 'rgba(14, 116, 144, 0.9)';
    border = 'rgba(56, 189, 248, 0.9)';
    textColor = '#ffffff';
  } else if (state === 'selected') {
    bg = 'rgba(37, 99, 235, 0.94)';
    border = 'rgba(147, 197, 253, 0.95)';
    textColor = '#ffffff';
  }

  const pad = 4;
  const radius = (h - pad * 2) / 2;
  ctx.beginPath();
  ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, radius);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = state === 'default' ? 2.5 : 3.5;
  ctx.strokeStyle = border;
  ctx.stroke();

  ctx.font = '700 30px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = textColor;
  ctx.fillText(text, w / 2, h / 2 + 1);
}

/**
 * Builds 24 equatorial UTC pill sprites positioned along the globe equator belt.
 */
export function buildUtcLabelSprites(radius: number): {
  group: THREE.Group;
  entries: UtcLabelSpriteEntry[];
} {
  const group = new THREE.Group();
  const entries: UtcLabelSpriteEntry[] = [];

  for (let offset = -11; offset <= 12; offset++) {
    const lon = offset === 12 ? 180 : offset * 15;
    const labelText =
      offset === 12 ? '±12' : offset === 0 ? 'UTC 0' : offset > 0 ? `+${offset}` : `${offset}`;
    const kind = offset === 0 ? 'prime' : offset === 12 ? 'date' : 'normal';

    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 68;
    drawUtcLabelCanvas(canvas, labelText, 'default', kind);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(material);
    const pos = latLonToVector3(0, lon, radius);
    sprite.position.copy(pos);
    sprite.scale.set(11.5, 4.9, 1);

    group.add(sprite);
    entries.push({
      offset,
      sprite,
      canvas,
      texture,
      normalDir: pos.clone().normalize(),
      lastState: 'default',
    });
  }

  return { group, entries };
}

function normalizeSpriteMatchOffset(offset: number | null): number | null {
  if (offset === null) return null;
  if (offset === -12 || offset === 13 || offset === 14) return 12;
  return offset;
}

/**
 * Updates UTC label sprite visuals (highlight state + front/back hemisphere opacity fade).
 */
export function updateUtcLabelSprites(
  entries: UtcLabelSpriteEntry[],
  cameraDir: THREE.Vector3,
  selectedOffset: number,
  hoveredOffset: number | null
) {
  const effectiveSelected = normalizeSpriteMatchOffset(selectedOffset);
  const effectiveHovered = normalizeSpriteMatchOffset(hoveredOffset);

  for (const entry of entries) {
    const nextState: 'default' | 'hovered' | 'selected' =
      effectiveSelected !== null && Math.abs(entry.offset - effectiveSelected) < 0.001
        ? 'selected'
        : effectiveHovered !== null && Math.abs(entry.offset - effectiveHovered) < 0.001
          ? 'hovered'
          : 'default';

    if (nextState !== entry.lastState) {
      const labelText =
        entry.offset === 12
          ? '±12'
          : entry.offset === 0
            ? 'UTC 0'
            : entry.offset > 0
              ? `+${entry.offset}`
              : `${entry.offset}`;
      const kind = entry.offset === 0 ? 'prime' : entry.offset === 12 ? 'date' : 'normal';
      drawUtcLabelCanvas(entry.canvas, labelText, nextState, kind);
      entry.texture.needsUpdate = true;
      entry.lastState = nextState;

      const scaleBoost = nextState === 'selected' ? 1.18 : nextState === 'hovered' ? 1.1 : 1.0;
      entry.sprite.scale.set(11.5 * scaleBoost, 4.9 * scaleBoost, 1);
    }

    const facing = entry.normalDir.dot(cameraDir);
    const mat = entry.sprite.material as THREE.SpriteMaterial;
    if (facing < -0.15) {
      mat.opacity = 0.06;
    } else {
      const t = THREE.MathUtils.clamp((facing + 0.15) / 0.55, 0, 1);
      mat.opacity = 0.12 + 0.88 * t;
    }
  }
}

/**
 * Creates a soft back-side Fresnel atmospheric halo sphere around the globe.
 */
export function buildAtmosphereMesh(radius: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 64, 48);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float rim = dot(vNormalWorld, -viewDir);
        float outerFade = smoothstep(0.0, 0.32, rim);
        float innerGlow = pow(clamp(0.85 - rim, 0.0, 1.0), 2.8);
        float intensity = outerFade * innerGlow;
        gl_FragColor = vec4(0.22, 0.74, 0.97, 1.0) * intensity * 0.75;
      }
    `,
  });
  return new THREE.Mesh(geometry, material);
}

/**
 * Builds a sparse spherical shell starfield backdrop.
 */
export function buildStarfield(): THREE.Points {
  const starCount = 900;
  const positions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const r = 450 + Math.random() * 450;
    const u = Math.random();
    const v = Math.random();
    const theta = 2 * Math.PI * u;
    const phi = Math.acos(2 * v - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x94a3b8,
    size: 1.5,
    transparent: true,
    opacity: 0.48,
    sizeAttenuation: true,
  });

  return new THREE.Points(geometry, material);
}
