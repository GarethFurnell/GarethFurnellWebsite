'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Clock,
  Compass,
  Globe2,
  MapPin,
  Pin,
  PinOff,
  RotateCcw,
  RotateCw,
  Sun,
  Tag,
} from 'lucide-react';
import {
  formatBandSolarTime,
  formatCityTime,
  formatLongitudeSpan,
  formatOffsetLabel,
  getSolarDirection,
  getUserLocalOffset,
  latLonToVector3,
  lonToUtcOffset,
  SolarPhase,
  TIMEZONE_BANDS,
  vector3ToLatLon,
  WORLD_CITIES,
  WorldCity,
} from '@/utils/timezoneData';
import {
  buildAtmosphereMesh,
  buildCoastlineSegments,
  buildEarthDayNightMaterial,
  buildEarthTextures,
  buildStarfield,
  buildTimezoneMeridians,
  buildUtcLabelSprites,
  createTimezoneWedge,
  updateMeridianHighlights,
  updateTimezoneWedgeGeometry,
  updateUtcLabelSprites,
} from '@/utils/globeGeometry';

const GLOBE_RADIUS = 100;
const INITIAL_CAMERA_DISTANCE = 295;
const emptySubscribe = () => () => {};

interface CameraFlyTarget {
  lat: number;
  lon: number;
  distance?: number;
}

interface HoverTelemetry {
  offset: number;
  city: WorldCity | null;
  lat: number;
  lon: number;
}

function formatLatLon(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(1)}°${latDir}, ${Math.abs(lon).toFixed(1)}°${lonDir}`;
}

function formatDeltaFromLocal(targetOffset: number, localOffset: number): string {
  const diff = targetOffset - localOffset;
  if (diff === 0) return 'Your Local Meridian';
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff}h vs local`;
}

function getPhaseStyles(phase: SolarPhase): string {
  switch (phase) {
    case 'Daylight':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'Dawn':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'Golden Hour':
      return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
    case 'Night':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
  }
}

export default function TimezoneGlobe() {
  const isHydrated = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const [liveDate, setLiveDate] = useState<Date>(() => new Date(0));
  const [isLive, setIsLive] = useState(true);
  const [scrubMinutes, setScrubMinutes] = useState(720);

  const mounted = isHydrated && liveDate.getTime() > 0;

  const userLocalOffset = useMemo(
    () => (mounted ? getUserLocalOffset(liveDate) : 0),
    [mounted, liveDate]
  );

  const [selectedOffset, setSelectedOffset] = useState(0);
  const [selectedCity, setSelectedCity] = useState<WorldCity | null>(null);
  const [hoverTelemetry, setHoverTelemetry] = useState<HoverTelemetry | null>(null);
  const [pinnedOffsets, setPinnedOffsets] = useState<number[]>([-5, 0, 2, 9]);

  const [isAutoRotating, setIsAutoRotating] = useState(true);
  const [dayNightEnabled, setDayNightEnabled] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showCities, setShowCities] = useState(true);

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Refs synced into the single WebGL loop so Three.js never tears down on UI state changes
  const selectedOffsetRef = useRef<number>(selectedOffset);
  const hoveredOffsetRef = useRef<number | null>(null);
  const selectedCityIdRef = useRef<string | null>(null);
  const hoveredCityIdRef = useRef<string | null>(null);
  const dayNightEnabledRef = useRef<boolean>(dayNightEnabled);
  const showLabelsRef = useRef<boolean>(showLabels);
  const showCitiesRef = useRef<boolean>(showCities);
  const isAutoRotatingRef = useRef<boolean>(isAutoRotating);
  const sunDirRef = useRef<THREE.Vector3>(new THREE.Vector3(1, 0, 0));
  const reducedMotionRef = useRef<boolean>(false);

  const cameraFlyTargetRef = useRef<{
    targetDir: THREE.Vector3;
    targetDistance: number | null;
  } | null>(null);

  const activeWedgeRef = useRef<THREE.Mesh | null>(null);
  const hoverWedgeRef = useRef<THREE.Mesh | null>(null);
  const meridianLinesRef = useRef<Map<number, THREE.Line> | null>(null);
  const earthMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const labelsGroupRef = useRef<THREE.Group | null>(null);
  const citiesGroupRef = useRef<THREE.Group | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  const flyToLatLon = useCallback((target: CameraFlyTarget) => {
    const dir = latLonToVector3(target.lat, target.lon, 1).normalize();
    if (reducedMotionRef.current && cameraRef.current && controlsRef.current) {
      const dist = target.distance ?? cameraRef.current.position.length();
      cameraRef.current.position.copy(dir.multiplyScalar(dist));
      controlsRef.current.update();
      cameraFlyTargetRef.current = null;
      return;
    }
    cameraFlyTargetRef.current = {
      targetDir: dir,
      targetDistance: target.distance ?? null,
    };
  }, []);

  // Hydration-safe clock + reduced-motion detection + initial local timezone focus
  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reducedMotionRef.current = prefersReduced;

    const initTimer = window.setTimeout(() => {
      const initialNow = new Date();
      const localOff = getUserLocalOffset(initialNow);
      const initialUtcMinutes =
        Math.floor((initialNow.getUTCHours() * 60 + initialNow.getUTCMinutes()) / 15) * 15;

      setLiveDate(initialNow);
      setSelectedOffset(localOff);
      setScrubMinutes(initialUtcMinutes);
      if (prefersReduced) {
        setIsAutoRotating(false);
      }

      const localBand = TIMEZONE_BANDS.find((b) => b.offset === localOff);
      if (localBand) {
        flyToLatLon({ lat: 18, lon: localBand.centerLon, distance: INITIAL_CAMERA_DISTANCE });
      }
    }, 0);

    const interval = window.setInterval(() => {
      setLiveDate(new Date());
    }, 1000);

    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [flyToLatLon]);

  // Effective date (live UTC clock vs 24h scrubbed UTC time)
  const effectiveDate = useMemo(() => {
    if (isLive) return liveDate;
    const base = new Date(liveDate.getTime());
    const hh = Math.floor(scrubMinutes / 60);
    const mm = scrubMinutes % 60;
    base.setUTCHours(hh, mm, 0, 0);
    return base;
  }, [isLive, liveDate, scrubMinutes]);

  const solarState = useMemo(() => getSolarDirection(effectiveDate), [effectiveDate]);

  // Sync dynamic state into Three.js refs & lightweight uniform/geometry updates
  useEffect(() => {
    selectedOffsetRef.current = selectedOffset;
    if (activeWedgeRef.current) {
      updateTimezoneWedgeGeometry(activeWedgeRef.current, selectedOffset, GLOBE_RADIUS + 0.9);
    }
    if (meridianLinesRef.current) {
      updateMeridianHighlights(
        meridianLinesRef.current,
        selectedOffset,
        hoveredOffsetRef.current
      );
    }
  }, [selectedOffset]);

  useEffect(() => {
    const nextHovered = hoverTelemetry?.offset ?? null;
    hoveredOffsetRef.current = nextHovered;
    hoveredCityIdRef.current = hoverTelemetry?.city?.id ?? null;

    if (hoverWedgeRef.current) {
      if (nextHovered !== null && nextHovered !== selectedOffsetRef.current) {
        updateTimezoneWedgeGeometry(hoverWedgeRef.current, nextHovered, GLOBE_RADIUS + 0.85);
        hoverWedgeRef.current.visible = true;
      } else {
        hoverWedgeRef.current.visible = false;
      }
    }
    if (meridianLinesRef.current) {
      updateMeridianHighlights(
        meridianLinesRef.current,
        selectedOffsetRef.current,
        nextHovered
      );
    }
  }, [hoverTelemetry]);

  useEffect(() => {
    selectedCityIdRef.current = selectedCity?.id ?? null;
  }, [selectedCity]);

  useEffect(() => {
    sunDirRef.current.copy(solarState.sunDir);
    if (earthMatRef.current) {
      earthMatRef.current.uniforms.uSunDir.value.copy(solarState.sunDir);
    }
  }, [solarState]);

  useEffect(() => {
    dayNightEnabledRef.current = dayNightEnabled;
    if (earthMatRef.current) {
      earthMatRef.current.uniforms.uEnableDayNight.value = dayNightEnabled ? 1.0 : 0.0;
    }
  }, [dayNightEnabled]);

  useEffect(() => {
    showLabelsRef.current = showLabels;
    if (labelsGroupRef.current) {
      labelsGroupRef.current.visible = showLabels;
    }
  }, [showLabels]);

  useEffect(() => {
    showCitiesRef.current = showCities;
    if (citiesGroupRef.current) {
      citiesGroupRef.current.visible = showCities;
    }
  }, [showCities]);

  useEffect(() => {
    isAutoRotatingRef.current = isAutoRotating;
    if (controlsRef.current) {
      controlsRef.current.autoRotate = isAutoRotating;
    }
  }, [isAutoRotating]);

  // Single-mount WebGL Three.js scene lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 560;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x04060d);

    const camera = new THREE.PerspectiveCamera(42, width / height, 1, 2000);
    const initialDir = latLonToVector3(18, 0, 1).normalize();
    camera.position.copy(initialDir.multiplyScalar(INITIAL_CAMERA_DISTANCE));
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 155;
    controls.maxDistance = 460;
    controls.rotateSpeed = 0.72;
    controls.zoomSpeed = 0.85;
    controls.autoRotate = isAutoRotatingRef.current;
    controls.autoRotateSpeed = 0.35;
    controlsRef.current = controls;

    const onControlsStart = () => {
      cameraFlyTargetRef.current = null;
    };
    controls.addEventListener('start', onControlsStart);

    // 1. Starfield & Atmosphere
    const starfield = buildStarfield();
    scene.add(starfield);

    const atmosphere = buildAtmosphereMesh(GLOBE_RADIUS + 7);
    scene.add(atmosphere);

    // 2. Earth Sphere + Day/Night Shader
    const { dayTexture, nightLightsTexture } = buildEarthTextures(WORLD_CITIES);
    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 64);
    const earthMat = buildEarthDayNightMaterial(
      dayTexture,
      nightLightsTexture,
      sunDirRef.current
    );
    earthMat.uniforms.uEnableDayNight.value = dayNightEnabledRef.current ? 1.0 : 0.0;
    earthMatRef.current = earthMat;
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    scene.add(earthMesh);

    // 3. Vector Coastlines & 24 Vertical Timezone Meridians
    const coastlines = buildCoastlineSegments(GLOBE_RADIUS + 0.35);
    scene.add(coastlines);

    const meridians = buildTimezoneMeridians(GLOBE_RADIUS + 0.7);
    meridianLinesRef.current = meridians.meridianLines;
    updateMeridianHighlights(
      meridians.meridianLines,
      selectedOffsetRef.current,
      hoveredOffsetRef.current
    );
    scene.add(meridians.group);

    // 4. Spherical Vertical Timezone Slices (Active & Hover)
    const activeWedge = createTimezoneWedge(
      selectedOffsetRef.current,
      GLOBE_RADIUS + 0.9,
      0x3b82f6,
      0.22
    );
    activeWedgeRef.current = activeWedge;
    scene.add(activeWedge);

    const hoverWedge = createTimezoneWedge(
      selectedOffsetRef.current,
      GLOBE_RADIUS + 0.85,
      0x38bdf8,
      0.14
    );
    hoverWedge.visible = false;
    hoverWedgeRef.current = hoverWedge;
    scene.add(hoverWedge);

    // 5. Equatorial UTC Labels
    const utcLabels = buildUtcLabelSprites(GLOBE_RADIUS + 7.5);
    utcLabels.group.visible = showLabelsRef.current;
    labelsGroupRef.current = utcLabels.group;
    scene.add(utcLabels.group);

    // 6. City Pins + Selection Ring + Invisible Raycast Hitboxes
    const citiesGroup = new THREE.Group();
    citiesGroup.visible = showCitiesRef.current;
    citiesGroupRef.current = citiesGroup;
    scene.add(citiesGroup);

    const sharedDotGeoTier1 = new THREE.SphereGeometry(1.12, 14, 14);
    const sharedDotGeoTier2 = new THREE.SphereGeometry(0.82, 12, 12);
    const sharedHitboxGeo = new THREE.SphereGeometry(2.8, 10, 10);
    const sharedHitboxMat = new THREE.MeshBasicMaterial({
      visible: false,
    });

    interface CityPinEntry {
      city: WorldCity;
      normalDir: THREE.Vector3;
      dotMesh: THREE.Mesh;
      dotMat: THREE.MeshBasicMaterial;
      hitboxMesh: THREE.Mesh;
    }

    const cityPins: CityPinEntry[] = [];
    for (const city of WORLD_CITIES) {
      const pos = latLonToVector3(city.lat, city.lon, GLOBE_RADIUS + 1.15);
      const normalDir = pos.clone().normalize();
      const dotMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const dotMesh = new THREE.Mesh(
        city.tier === 1 ? sharedDotGeoTier1 : sharedDotGeoTier2,
        dotMat
      );
      dotMesh.position.copy(pos);

      const hitboxMesh = new THREE.Mesh(sharedHitboxGeo, sharedHitboxMat);
      hitboxMesh.position.copy(pos);
      hitboxMesh.userData.city = city;

      citiesGroup.add(dotMesh);
      citiesGroup.add(hitboxMesh);
      cityPins.push({ city, normalDir, dotMesh, dotMat, hitboxMesh });
    }

    const cityRingGeo = new THREE.RingGeometry(1.9, 2.5, 28);
    const cityRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const selectedCityRing = new THREE.Mesh(cityRingGeo, cityRingMat);
    selectedCityRing.visible = false;
    citiesGroup.add(selectedCityRing);

    // 7. Raycasting (Hover & Click vs Drag Disambiguation)
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const hitboxMeshes = cityPins.map((p) => p.hitboxMesh);

    let pointerDownPos: { x: number; y: number } | null = null;
    let lastHoverKey = '';

    const setPointerFromEvent = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickTarget = (
      e: PointerEvent
    ): { offset: number; city: WorldCity | null; lat: number; lon: number } | null => {
      setPointerFromEvent(e);
      raycaster.setFromCamera(pointerNdc, camera);

      if (showCitiesRef.current) {
        const cityHits = raycaster.intersectObjects(hitboxMeshes, false);
        if (cityHits.length > 0) {
          const hitCity = cityHits[0].object.userData.city as WorldCity | undefined;
          if (hitCity) {
            return {
              offset: hitCity.bandOffset,
              city: hitCity,
              lat: hitCity.lat,
              lon: hitCity.lon,
            };
          }
        }
      }

      const globeHits = raycaster.intersectObject(earthMesh, false);
      if (globeHits.length > 0) {
        const { lat, lon } = vector3ToLatLon(globeHits[0].point);
        return {
          offset: lonToUtcOffset(lon),
          city: null,
          lat,
          lon,
        };
      }

      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const picked = pickTarget(e);
      if (!picked) {
        renderer.domElement.style.cursor = 'grab';
        if (lastHoverKey !== '') {
          lastHoverKey = '';
          setHoverTelemetry(null);
        }
        return;
      }

      renderer.domElement.style.cursor = 'pointer';
      const nextKey = `${picked.offset}:${picked.city?.id ?? ''}:${picked.lat.toFixed(1)}:${picked.lon.toFixed(1)}`;
      if (nextKey !== lastHoverKey) {
        lastHoverKey = nextKey;
        setHoverTelemetry({
          offset: picked.offset,
          city: picked.city,
          lat: picked.lat,
          lon: picked.lon,
        });
      }
    };

    const onPointerLeave = () => {
      renderer.domElement.style.cursor = 'grab';
      if (lastHoverKey !== '') {
        lastHoverKey = '';
        setHoverTelemetry(null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDownPos) return;
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      pointerDownPos = null;
      if (Math.hypot(dx, dy) >= 6) return;

      const picked = pickTarget(e);
      if (!picked) return;

      setSelectedOffset(picked.offset);
      setSelectedCity(picked.city);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // 8. Responsive ResizeObserver
    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // 9. Animation Loop
    let animId = 0;
    const cameraDirScratch = new THREE.Vector3();
    const currentCamDirScratch = new THREE.Vector3();
    const nextDirScratch = new THREE.Vector3();

    const animate = () => {
      animId = requestAnimationFrame(animate);

      // Smooth spherical camera fly-to when user picks a band or city from UI
      const fly = cameraFlyTargetRef.current;
      if (fly) {
        const currentDist = camera.position.length();
        currentCamDirScratch.copy(camera.position).normalize();
        const angle = currentCamDirScratch.angleTo(fly.targetDir);
        const targetDist = fly.targetDistance ?? currentDist;
        const distDiff = Math.abs(targetDist - currentDist);

        if (angle < 0.008 && distDiff < 0.4) {
          camera.position.copy(fly.targetDir).multiplyScalar(targetDist);
          cameraFlyTargetRef.current = null;
        } else {
          // Spherical linear-like blend via normalized lerp + smooth distance easing
          nextDirScratch.copy(currentCamDirScratch).lerp(fly.targetDir, 0.085).normalize();
          const nextDist = THREE.MathUtils.lerp(currentDist, targetDist, 0.085);
          camera.position.copy(nextDirScratch).multiplyScalar(nextDist);
        }
      }

      controls.update();

      // Update UTC label front/back hemisphere fading & active pill styling
      if (showLabelsRef.current) {
        cameraDirScratch.copy(camera.position).normalize();
        updateUtcLabelSprites(
          utcLabels.entries,
          cameraDirScratch,
          selectedOffsetRef.current,
          hoveredOffsetRef.current
        );
      }

      // Update city pin colors & selection ring orientation
      let activeRingPin: CityPinEntry | null = null;
      const activeSun = sunDirRef.current;
      const useSolar = dayNightEnabledRef.current;

      for (const pin of cityPins) {
        const isSelectedCity = pin.city.id === selectedCityIdRef.current;
        const isHoveredCity = pin.city.id === hoveredCityIdRef.current;
        const inSelectedBand = pin.city.bandOffset === selectedOffsetRef.current;

        if (isSelectedCity) {
          activeRingPin = pin;
          pin.dotMat.color.setHex(0xffffff);
          pin.dotMesh.scale.setScalar(1.45);
        } else if (isHoveredCity) {
          pin.dotMat.color.setHex(0x7dd3fc);
          pin.dotMesh.scale.setScalar(1.35);
        } else {
          const ndotl = pin.normalDir.dot(activeSun);
          const isDay = !useSolar || ndotl > -0.05;
          pin.dotMat.color.setHex(isDay ? 0xfbbf24 : 0x38bdf8);
          pin.dotMesh.scale.setScalar(inSelectedBand ? 1.2 : 0.92);
        }
      }

      if (activeRingPin) {
        selectedCityRing.visible = true;
        selectedCityRing.position.copy(activeRingPin.normalDir).multiplyScalar(GLOBE_RADIUS + 1.25);
        selectedCityRing.lookAt(activeRingPin.normalDir.clone().multiplyScalar(GLOBE_RADIUS + 20));
      } else {
        selectedCityRing.visible = false;
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);

      // Dispose geometries, materials, textures
      starfield.geometry.dispose();
      (starfield.material as THREE.Material).dispose();
      atmosphere.geometry.dispose();
      (atmosphere.material as THREE.Material).dispose();
      earthGeo.dispose();
      earthMat.dispose();
      dayTexture.dispose();
      nightLightsTexture.dispose();
      coastlines.geometry.dispose();
      (coastlines.material as THREE.Material).dispose();

      meridians.group.traverse((obj) => {
        if (obj instanceof THREE.Line) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });

      activeWedge.geometry.dispose();
      (activeWedge.material as THREE.Material).dispose();
      hoverWedge.geometry.dispose();
      (hoverWedge.material as THREE.Material).dispose();

      for (const entry of utcLabels.entries) {
        entry.texture.dispose();
        (entry.sprite.material as THREE.Material).dispose();
      }

      sharedDotGeoTier1.dispose();
      sharedDotGeoTier2.dispose();
      sharedHitboxGeo.dispose();
      sharedHitboxMat.dispose();
      for (const pin of cityPins) {
        pin.dotMat.dispose();
      }
      cityRingGeo.dispose();
      cityRingMat.dispose();

      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }

      activeWedgeRef.current = null;
      hoverWedgeRef.current = null;
      meridianLinesRef.current = null;
      earthMatRef.current = null;
      labelsGroupRef.current = null;
      citiesGroupRef.current = null;
      controlsRef.current = null;
      cameraRef.current = null;
    };
  }, []);

  const selectedBand = useMemo(
    () => TIMEZONE_BANDS.find((b) => b.offset === selectedOffset) ?? TIMEZONE_BANDS[12],
    [selectedOffset]
  );

  const citiesInSelectedBand = useMemo(
    () => WORLD_CITIES.filter((c) => c.bandOffset === selectedOffset),
    [selectedOffset]
  );

  const selectedSolar = useMemo(
    () => formatBandSolarTime(effectiveDate, selectedOffset),
    [effectiveDate, selectedOffset]
  );

  const utcClock = useMemo(
    () => formatBandSolarTime(effectiveDate, 0),
    [effectiveDate]
  );

  const localSolar = useMemo(
    () => formatBandSolarTime(effectiveDate, userLocalOffset),
    [effectiveDate, userLocalOffset]
  );

  const hoveredSolar = useMemo(() => {
    if (!hoverTelemetry) return null;
    return formatBandSolarTime(effectiveDate, hoverTelemetry.offset);
  }, [effectiveDate, hoverTelemetry]);

  const isSelectedPinned = pinnedOffsets.includes(selectedOffset);

  const handleTogglePin = (offset: number) => {
    setPinnedOffsets((prev) => {
      if (prev.includes(offset)) {
        return prev.filter((item) => item !== offset);
      }
      const next = [...prev, offset];
      if (next.length > 4) {
        next.shift();
      }
      return next.sort((a, b) => a - b);
    });
  };

  const handleSelectBand = (offset: number) => {
    const band = TIMEZONE_BANDS.find((b) => b.offset === offset);
    setSelectedOffset(offset);
    setSelectedCity(null);
    if (band) {
      flyToLatLon({ lat: 18, lon: band.centerLon });
    }
  };

  const handleSelectCity = (city: WorldCity) => {
    setSelectedOffset(city.bandOffset);
    setSelectedCity(city);
    flyToLatLon({ lat: city.lat, lon: city.lon });
  };

  const handleResetView = () => {
    setSelectedOffset(userLocalOffset);
    setSelectedCity(null);
    const band = TIMEZONE_BANDS.find((b) => b.offset === userLocalOffset);
    flyToLatLon({
      lat: 18,
      lon: band ? band.centerLon : 0,
      distance: INITIAL_CAMERA_DISTANCE,
    });
  };

  const handleScrubChange = (minutes: number) => {
    setIsLive(false);
    setScrubMinutes(minutes);
  };

  const handleReturnToLive = () => {
    const now = new Date();
    setLiveDate(now);
    setIsLive(true);
    setScrubMinutes(
      Math.floor((now.getUTCHours() * 60 + now.getUTCMinutes()) / 15) * 15
    );
  };

  const scrubHoursLabel = `${Math.floor(scrubMinutes / 60)
    .toString()
    .padStart(2, '0')}:${(scrubMinutes % 60).toString().padStart(2, '0')} UTC`;

  return (
    <div className="flex flex-col gap-8">
      {/* Hero Header Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-zinc-800 bg-gradient-to-br from-sky-950/25 via-zinc-950/90 to-black p-6 md:p-10 shadow-2xl backdrop-blur-xl">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="px-2.5 py-1 rounded-full text-xs font-mono font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
            3D INTERACTIVE GLOBE
          </span>
          <span className="px-2.5 py-1 rounded-full text-xs font-mono font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
            24 VERTICAL UTC MERIDIANS
          </span>
          <span className="px-2.5 py-1 rounded-full text-xs font-mono font-medium bg-amber-500/10 text-amber-300 border border-amber-500/25">
            REAL-TIME SOLAR TERMINATOR
          </span>
        </div>
        <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white mb-3">
          World Timezones 3D Meridian Globe
        </h1>
        <p className="text-zinc-400 text-sm sm:text-base leading-relaxed max-w-3xl">
          Explore the Earth&apos;s 24 vertical 15° longitude timezone bands in true 3D WebGL. Rotate the globe, hover or click any vertical slice or city marker, and scrub 24 hours of UTC time to watch the solar terminator and world clocks update in real time.
        </p>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: 3D Globe Viewport + Time Scrubber */}
        <div className="lg:col-span-8 bg-zinc-950/80 border border-zinc-800 rounded-3xl p-4 sm:p-6 flex flex-col shadow-2xl backdrop-blur-xl">
          {/* Top Bar Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-900/90 border border-zinc-800 text-white">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isLive ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                <span className="text-zinc-400">{isLive ? 'LIVE UTC' : 'SIMULATED UTC'}</span>
                <span className="font-bold tabular-nums text-sky-300">
                  {mounted ? `${utcClock.time24}:${utcClock.seconds}` : '--:--:--'}
                </span>
              </div>

              <div className="px-3 py-1.5 rounded-xl bg-zinc-900/60 border border-zinc-800/80 text-zinc-300 tabular-nums">
                <span className="text-zinc-500 mr-1.5">LOCAL:</span>
                <span>
                  {mounted
                    ? `${formatOffsetLabel(userLocalOffset)} · ${localSolar.time24}`
                    : 'UTC+0 · --:--'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsAutoRotating((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono border transition-colors ${
                  isAutoRotating
                    ? 'bg-sky-500/20 text-sky-200 border-sky-500/40'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Spin</span>
              </button>

              <button
                type="button"
                onClick={() => setDayNightEnabled((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono border transition-colors ${
                  dayNightEnabled
                    ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                <span>Day/Night</span>
              </button>

              <button
                type="button"
                onClick={() => setShowLabels((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono border transition-colors ${
                  showLabels
                    ? 'bg-blue-500/20 text-blue-200 border-blue-500/40'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <Tag className="w-3.5 h-3.5" />
                <span>UTC Labels</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCities((v) => !v)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono border transition-colors ${
                  showCities
                    ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Cities</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectBand(userLocalOffset)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-800 transition-colors"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>My Zone</span>
              </button>

              <button
                type="button"
                onClick={handleResetView}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-mono bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>

          {/* 3D WebGL Globe Viewport */}
          <div className="relative w-full h-[480px] sm:h-[580px] lg:h-[620px] rounded-2xl overflow-hidden bg-[#04060d] border border-zinc-800/90">
            <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

            {/* Top-Left Floating Hover Telemetry Pill */}
            {hoverTelemetry && hoveredSolar && mounted && (
              <div className="absolute top-3.5 left-3.5 bg-zinc-950/90 border border-sky-500/40 text-white text-xs font-mono px-3.5 py-2 rounded-xl shadow-xl backdrop-blur-md pointer-events-none z-10 flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  <span className="font-bold text-sky-300">
                    {formatOffsetLabel(hoverTelemetry.offset)}
                  </span>
                  <span className="text-white tabular-nums font-semibold">
                    {hoveredSolar.time24}
                  </span>
                  <span className="text-zinc-400">· {hoveredSolar.phase}</span>
                </div>
                <div className="text-[11px] text-zinc-400">
                  {hoverTelemetry.city
                    ? `${hoverTelemetry.city.name}, ${hoverTelemetry.city.country}`
                    : formatLatLon(hoverTelemetry.lat, hoverTelemetry.lon)}
                </div>
              </div>
            )}

            {/* Top-Right Meridian Color Legend Pill */}
            <div className="hidden sm:flex absolute top-3.5 right-3.5 bg-zinc-950/85 border border-zinc-800 px-3 py-1.5 rounded-xl text-[10px] font-mono text-zinc-300 pointer-events-none z-10 items-center gap-3 backdrop-blur-md">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Prime Meridian (0°)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                Date Line (180°)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                15° Vertical Meridians
              </span>
            </div>

            {/* Bottom-Left Controls Hint */}
            <div className="absolute bottom-3.5 left-3.5 bg-zinc-950/85 border border-zinc-800 px-3 py-1.5 rounded-xl text-[10px] font-mono text-zinc-400 pointer-events-none z-10 backdrop-blur-md">
              Drag: Rotate · Scroll: Zoom · Click: Lock Timezone
            </div>
          </div>

          {/* 24h UTC Time-Travel Scrubber */}
          <div className="mt-4 rounded-2xl bg-zinc-900/50 border border-zinc-800/80 p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="flex items-center justify-between sm:justify-start gap-3 shrink-0">
              <div className="flex items-center gap-2 text-xs font-mono">
                <Clock className="w-4 h-4 text-sky-400" />
                <span className="text-zinc-300 font-semibold">UTC Time Scrubber</span>
              </div>
              <span className="text-xs font-mono font-bold tabular-nums px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-800 text-sky-300">
                {mounted ? (isLive ? `${utcClock.time24} UTC` : scrubHoursLabel) : '--:-- UTC'}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={1425}
              step={15}
              value={
                isLive && mounted
                  ? Math.floor((liveDate.getUTCHours() * 60 + liveDate.getUTCMinutes()) / 15) * 15
                  : scrubMinutes
              }
              onChange={(e) => handleScrubChange(Number(e.target.value))}
              aria-label="UTC Time Travel Scrubber"
              className="w-full accent-sky-400 cursor-pointer h-1.5 bg-zinc-800 rounded-lg"
            />

            {!isLive ? (
              <button
                type="button"
                onClick={handleReturnToLive}
                className="shrink-0 px-3 py-1.5 rounded-xl text-xs font-mono font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 transition-colors"
              >
                Return to Live UTC
              </button>
            ) : (
              <span className="shrink-0 text-[11px] font-mono text-zinc-500">
                Drag slider to simulate solar cycle
              </span>
            )}
          </div>
        </div>

        {/* Right: Timezone Inspector & World Clock Comparator */}
        <div className="lg:col-span-4 flex flex-col gap-5">
          {/* Locked Timezone Band Card */}
          <div className="bg-zinc-950/80 border border-zinc-800 rounded-3xl p-5 sm:p-6 backdrop-blur-xl">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <span className="text-[11px] font-mono text-zinc-500 uppercase tracking-wider">
                  Locked Vertical Meridian
                </span>
                <div className="flex items-center gap-2.5 mt-1">
                  <h2 className="text-2xl font-bold tracking-tight text-white">
                    {selectedBand.label}
                  </h2>
                  <span className="text-xs font-mono px-2 py-0.5 rounded-lg bg-zinc-900 text-zinc-400 border border-zinc-800">
                    {selectedBand.offsetStr}
                  </span>
                </div>
                <p className="text-xs text-sky-400 font-medium mt-1">
                  {selectedBand.regionName}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleTogglePin(selectedOffset)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono border transition-colors shrink-0 ${
                  isSelectedPinned
                    ? 'bg-blue-600/25 text-blue-200 border-blue-500/50'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-800'
                }`}
              >
                {isSelectedPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                <span>{isSelectedPinned ? 'Pinned' : 'Pin'}</span>
              </button>
            </div>

            {/* Large Tabular Clock */}
            <div className="rounded-2xl bg-black/60 border border-zinc-800/80 p-4 mb-4">
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-4xl font-bold tracking-tight text-white font-mono tabular-nums">
                  {mounted ? selectedSolar.time24 : '--:--'}
                  <span className="text-lg text-zinc-500 ml-1">
                    :{mounted ? selectedSolar.seconds : '--'}
                  </span>
                </div>
                {mounted && (
                  <span
                    className={`text-[11px] font-mono px-2.5 py-1 rounded-full border font-semibold ${getPhaseStyles(
                      selectedSolar.phase
                    )}`}
                  >
                    {selectedSolar.phase}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-zinc-800/80 text-xs font-mono text-zinc-400">
                <span>{mounted ? selectedSolar.dateStr : '---'}</span>
                <span className="text-zinc-300">
                  {mounted ? formatDeltaFromLocal(selectedOffset, userLocalOffset) : ''}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/70 p-3">
                <span className="text-zinc-500 block text-[10px] mb-1">LONGITUDE SPAN</span>
                <span className="text-zinc-100 font-semibold">
                  {formatLongitudeSpan(selectedBand.minLon, selectedBand.maxLon)}
                </span>
              </div>
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/70 p-3">
                <span className="text-zinc-500 block text-[10px] mb-1">CENTRAL MERIDIAN</span>
                <span className="text-zinc-100 font-semibold">
                  {selectedBand.centerLon === 0
                    ? '0° Prime'
                    : `${Math.abs(selectedBand.centerLon).toFixed(2).replace(/\.00$/, '')}°${
                        selectedBand.centerLon > 0 ? 'E' : 'W'
                      }`}
                </span>
              </div>
            </div>
          </div>

          {/* Cities & Political Offsets in This Meridian */}
          <div className="bg-zinc-950/80 border border-zinc-800 rounded-3xl p-5 sm:p-6 backdrop-blur-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-sky-400" />
                <span>Cities in This Meridian</span>
              </h3>
              <span className="text-[11px] font-mono text-zinc-500">
                {citiesInSelectedBand.length} tracked
              </span>
            </div>

            {citiesInSelectedBand.length > 0 ? (
              <div className="flex flex-col gap-2 max-h-60 overflow-y-auto pr-1">
                {citiesInSelectedBand.map((city) => {
                  const info = mounted ? formatCityTime(effectiveDate, city.iana) : null;
                  const isActiveCity = selectedCity?.id === city.id;
                  return (
                    <button
                      key={city.id}
                      type="button"
                      onClick={() => handleSelectCity(city)}
                      className={`w-full text-left flex items-center justify-between gap-3 p-3 rounded-2xl border transition-all ${
                        isActiveCity
                          ? 'bg-sky-500/15 border-sky-500/50 text-white'
                          : 'bg-zinc-900/45 hover:bg-zinc-900 border-zinc-800/70 text-zinc-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm truncate">{city.name}</span>
                          {info?.isWorkHours && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              Work Hrs
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">
                          {city.country} · {info ? `${info.tzAbbr} · ${info.dateStr}` : city.iana}
                        </div>
                      </div>

                      <div className="text-right shrink-0 font-mono">
                        <div className="text-base font-bold tabular-nums text-white">
                          {info ? info.time24 : '--:--'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/60 p-4 text-xs text-zinc-400">
                Oceanic meridian slice spanning the open Pacific/Atlantic with no major tracked metropolis inside these 15°.
              </div>
            )}

            {selectedBand.fractionalZones && selectedBand.fractionalZones.length > 0 && (
              <div className="mt-3 rounded-2xl bg-amber-500/10 border border-amber-500/25 p-3 text-xs">
                <span className="font-mono text-[10px] uppercase tracking-wider text-amber-300 block mb-1">
                  Political Half / Quarter-Hour Offsets
                </span>
                <div className="flex flex-col gap-1 text-zinc-300">
                  {selectedBand.fractionalZones.map((note) => (
                    <div key={note.name} className="flex items-center justify-between font-mono text-[11px]">
                      <span>{note.name}</span>
                      <span className="text-amber-300 font-semibold">{note.offsetStr}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Pinned Timezones Comparator */}
          <div className="bg-zinc-950/80 border border-zinc-800 rounded-3xl p-5 sm:p-6 backdrop-blur-xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">Pinned Timezones</h3>
              <span className="text-[11px] font-mono text-zinc-500">
                {pinnedOffsets.length}/4 slots
              </span>
            </div>

            {pinnedOffsets.length > 0 ? (
              <div className="flex flex-col gap-2">
                {pinnedOffsets.map((offset) => {
                  const band = TIMEZONE_BANDS.find((b) => b.offset === offset);
                  const solar = mounted ? formatBandSolarTime(effectiveDate, offset) : null;
                  const isWorkOverlap =
                    solar !== null && solar.hourFloat >= 9 && solar.hourFloat < 18;
                  const isCurrent = offset === selectedOffset;

                  return (
                    <div
                      key={offset}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-2xl border transition-colors ${
                        isCurrent
                          ? 'bg-blue-600/15 border-blue-500/45'
                          : 'bg-zinc-900/45 border-zinc-800/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectBand(offset)}
                        className="flex-1 text-left flex items-center justify-between gap-2 min-w-0 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-mono font-bold text-white">
                              {formatOffsetLabel(offset)}
                            </span>
                            {isWorkOverlap && (
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" title="09:00–18:00" />
                            )}
                          </div>
                          <span className="text-[11px] text-zinc-500 truncate block">
                            {band?.regionName}
                          </span>
                        </div>
                        <span className="font-mono text-sm font-bold tabular-nums text-sky-300 shrink-0">
                          {solar ? solar.time24 : '--:--'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTogglePin(offset)}
                        aria-label={`Unpin ${formatOffsetLabel(offset)}`}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-zinc-800 transition-colors"
                      >
                        <PinOff className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-zinc-500">
                Pin any timezone band above to compare synchronized times side by side.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Full-Width 24-Band Vertical Meridian Strip */}
      <div className="bg-zinc-950/80 border border-zinc-800 rounded-3xl p-4 sm:p-5 backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-mono font-semibold text-zinc-300 uppercase tracking-wider">
            All 24 Vertical Meridian Slices (180°W → 0° → 180°E)
          </span>
          <span className="text-[11px] font-mono text-zinc-500">
            Click any band to rotate globe to its meridian
          </span>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-2">
          {TIMEZONE_BANDS.map((band) => {
            const solar = mounted ? formatBandSolarTime(effectiveDate, band.offset) : null;
            const isSelected = band.offset === selectedOffset;
            const isDaylight =
              solar !== null && solar.hourFloat >= 6 && solar.hourFloat < 18;
            const isPrime = band.offset === 0;
            const isDateLine = band.offset === -12 || band.offset === 12;

            return (
              <button
                key={band.offset}
                type="button"
                onClick={() => handleSelectBand(band.offset)}
                className={`shrink-0 w-[82px] rounded-2xl p-2.5 border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-blue-600/25 border-blue-400 text-white shadow-[0_0_18px_rgba(59,130,246,0.3)]'
                    : isPrime
                      ? 'bg-emerald-950/25 hover:bg-emerald-950/40 border-emerald-700/40 text-zinc-200'
                      : isDateLine
                        ? 'bg-amber-950/25 hover:bg-amber-950/40 border-amber-700/40 text-zinc-200'
                        : 'bg-zinc-900/50 hover:bg-zinc-900 border-zinc-800/80 text-zinc-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-[11px] font-mono font-bold">
                    {band.offset === 0
                      ? 'UTC 0'
                      : band.offset > 0
                        ? `+${band.offset}`
                        : `${band.offset}`}
                  </span>
                  <span
                    className={`w-2 h-2 rounded-full ${
                      !mounted
                        ? 'bg-zinc-700'
                        : isDaylight
                          ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]'
                          : 'bg-indigo-400/70'
                    }`}
                  />
                </div>
                <div className="text-xs font-mono font-semibold tabular-nums text-white">
                  {solar ? solar.time24 : '--:--'}
                </div>
                <div className="text-[10px] font-mono text-zinc-500 mt-0.5 truncate">
                  {band.centerLon === 0
                    ? '0°'
                    : `${Math.abs(band.centerLon).toFixed(0)}°${band.centerLon > 0 ? 'E' : 'W'}`}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
