import * as THREE from 'three';
import { feature } from 'topojson-client';
import countriesTopoJson from 'world-atlas/countries-110m.json';
import landTopoJson from 'world-atlas/land-110m.json';
import {
  getBandBounds,
  latLonToVector3,
  WorldCity,
} from './timezoneData';

type LonLatPoint = [number, number];
type LinearRing = LonLatPoint[];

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
  height: number
) {
  if (ring.length < 3) return;
  // Unwrap longitudes continuously inside a polygon ring so antimeridian-spanning rings fill cleanly
  let prevLon = ring[0][0];
  let unwrappedLon = prevLon;
  ctx.moveTo(lonToCanvasX(unwrappedLon, width), latToCanvasY(ring[0][1], height));

  for (let i = 1; i < ring.length; i++) {
    const [rawLon, lat] = ring[i];
    let delta = rawLon - prevLon;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    unwrappedLon += delta;
    prevLon = rawLon;
    ctx.lineTo(lonToCanvasX(unwrappedLon, width), latToCanvasY(lat, height));
  }
  ctx.closePath();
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

const URBAN_CORRIDOR_CLUSTERS: Array<[number, number, number]> = [
  // [lat, lon, intensity]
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
 * Generates high-contrast Earth day and night city-light textures directly from Natural Earth TopoJSON.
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

    // 2. Subtle ocean graticule every 15 deg longitude / 30 deg latitude
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
    ctx.lineWidth = 1;
    for (let lon = -180; lon <= 180; lon += 15) {
      const x = lonToCanvasX(lon, width);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const y = latToCanvasY(lat, height);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const landPolygons = getLandPolygons();
    const countryPolygons = getCountryPolygons();

    // 3. Landmass fill with subtle polar latitude shading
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

    // 4. Crisp country borders
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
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
          vec3 litNight = dayColor * 0.22 + nightLights * 1.15;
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
        if (Math.abs(lon2 - lon1) > 180) continue;

        const p1 = latLonToVector3(lat1, lon1, radius);
        const p2 = latLonToVector3(lat2, lon2, radius);
        positions.push(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.42,
  });

  return new THREE.LineSegments(geometry, material);
}

export interface TimezoneMeridiansResult {
  group: THREE.Group;
  meridianLines: Map<number, THREE.Line>;
  primeLine: THREE.Line;
  dateLine: THREE.Line;
}

function buildMeridianArcGeometry(lonDeg: number, radius: number, segments = 64): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  const minLat = -84;
  const maxLat = 84;
  for (let i = 0; i <= segments; i++) {
    const lat = minLat + ((maxLat - minLat) * i) / segments;
    points.push(latLonToVector3(lat, lonDeg, radius));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

function buildParallelRingGeometry(latDeg: number, radius: number, segments = 128): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const lon = -180 + (360 * i) / segments;
    points.push(latLonToVector3(latDeg, lon, radius));
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

/**
 * Builds the 24 vertical timezone boundary meridians (-172.5°..+172.5°),
 * Prime Meridian (0°), International Date Line (180°), and subtle reference parallels.
 */
export function buildTimezoneMeridians(radius: number): TimezoneMeridiansResult {
  const group = new THREE.Group();
  const meridianLines = new Map<number, THREE.Line>();

  // 24 vertical timezone boundaries spaced every 15 degrees from -172.5 to +172.5
  for (let i = 0; i < 24; i++) {
    const boundaryLon = -172.5 + i * 15;
    const geometry = buildMeridianArcGeometry(boundaryLon, radius, 64);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.3,
    });
    const line = new THREE.Line(geometry, material);
    line.userData.boundaryLon = boundaryLon;
    meridianLines.set(boundaryLon, line);
    group.add(line);
  }

  // Prime Meridian (0° / UTC+0)
  const primeGeometry = buildMeridianArcGeometry(0, radius + 0.15, 72);
  const primeMaterial = new THREE.LineBasicMaterial({
    color: 0x34d399,
    transparent: true,
    opacity: 0.72,
  });
  const primeLine = new THREE.Line(primeGeometry, primeMaterial);
  group.add(primeLine);

  // International Date Line (180° / UTC±12)
  const dateGeometry = buildMeridianArcGeometry(180, radius + 0.15, 72);
  const dateMaterial = new THREE.LineBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.78,
  });
  const dateLine = new THREE.Line(dateGeometry, dateMaterial);
  group.add(dateLine);

  // Reference parallels: Equator, Tropics (±23.44°), Polar Cap Rings (±84°)
  const parallels: Array<{ lat: number; opacity: number; dashed: boolean }> = [
    { lat: 0, opacity: 0.24, dashed: false },
    { lat: 23.44, opacity: 0.14, dashed: true },
    { lat: -23.44, opacity: 0.14, dashed: true },
    { lat: 84, opacity: 0.18, dashed: false },
    { lat: -84, opacity: 0.18, dashed: false },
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

  return { group, meridianLines, primeLine, dateLine };
}

/**
 * Updates vertical timezone boundary meridian colors/opacities to accentuate hovered & selected bands.
 */
export function updateMeridianHighlights(
  meridianLines: Map<number, THREE.Line>,
  selectedOffset: number,
  hoveredOffset: number | null
) {
  const selectedBounds = getBandBounds(selectedOffset);
  const hoveredBounds = hoveredOffset !== null ? getBandBounds(hoveredOffset) : null;

  meridianLines.forEach((line, boundaryLon) => {
    const mat = line.material as THREE.LineBasicMaterial;
    const isSelectedEdge =
      Math.abs(boundaryLon - selectedBounds.minLon) < 0.01 ||
      Math.abs(boundaryLon - selectedBounds.maxLon) < 0.01;
    const isHoveredEdge =
      hoveredBounds !== null &&
      (Math.abs(boundaryLon - hoveredBounds.minLon) < 0.01 ||
        Math.abs(boundaryLon - hoveredBounds.maxLon) < 0.01);

    if (isSelectedEdge) {
      mat.color.setHex(0x60a5fa);
      mat.opacity = 0.95;
    } else if (isHoveredEdge) {
      mat.color.setHex(0x7dd3fc);
      mat.opacity = 0.72;
    } else {
      mat.color.setHex(0x38bdf8);
      mat.opacity = 0.28;
    }
  });
}

function buildWedgeGeometry(offset: number, radius: number): THREE.SphereGeometry {
  const { phiStart, phiLength } = getBandBounds(offset);
  return new THREE.SphereGeometry(
    radius,
    12,
    48,
    phiStart,
    phiLength,
    THREE.MathUtils.degToRad(6),
    THREE.MathUtils.degToRad(168)
  );
}

/**
 * Creates a spherical vertical timezone slice mesh spanning [-84°, +84°] latitude.
 */
export function createTimezoneWedge(
  offset: number,
  radius: number,
  color: number,
  opacity: number
): THREE.Mesh {
  const geometry = buildWedgeGeometry(offset, radius);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Mesh(geometry, material);
}

/**
 * Rebuilds a timezone wedge mesh's geometry for a new offset while disposing the old GPU buffer.
 */
export function updateTimezoneWedgeGeometry(
  mesh: THREE.Mesh,
  offset: number,
  radius: number
) {
  const oldGeometry = mesh.geometry;
  mesh.geometry = buildWedgeGeometry(offset, radius);
  oldGeometry.dispose();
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

/**
 * Updates UTC label sprite visuals (highlight state + front/back hemisphere opacity fade).
 */
export function updateUtcLabelSprites(
  entries: UtcLabelSpriteEntry[],
  cameraDir: THREE.Vector3,
  selectedOffset: number,
  hoveredOffset: number | null
) {
  const effectiveSelected = selectedOffset === -12 ? 12 : selectedOffset;
  const effectiveHovered = hoveredOffset === -12 ? 12 : hoveredOffset;

  for (const entry of entries) {
    const nextState: 'default' | 'hovered' | 'selected' =
      entry.offset === effectiveSelected
        ? 'selected'
        : entry.offset === effectiveHovered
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
