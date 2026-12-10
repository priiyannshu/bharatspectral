/**
 * MapCanvas.tsx - 100% Viewport MapLibre GL Geospatial Engine
 * Launches at India Overview with glowing corridor beacons, subtle active-corridor
 * spotlight masking, dynamic COG/PNG overlays, and zero-re-render cursor tracking.
 */

import React, { useCallback, useEffect, useRef } from "react";
import maplibregl, { Map as MapLibreMap, Marker } from "maplibre-gl";
import { BandRenderingMode, BasemapMode, FlightlineFeature, FlightlinesManifest } from "../types/spectroscopy";
import { getCogTileUrlTemplate, getOverlayImageUrl } from "../lib/api";
import { formatBeaconLabel } from "../lib/corridor_names";
import {
  AVIRIS_CORRIDOR_FLY_ZOOM,
  computeZoomFor30KmScale,
  EMIT_CORRIDOR_FLY_ZOOM,
  INDIA_OVERVIEW_CENTER,
  INDIA_OVERVIEW_ZOOM,
} from "../lib/camera_choreography";

export {
  AVIRIS_CORRIDOR_FLY_ZOOM,
  computeZoomFor30KmScale,
  EMIT_CORRIDOR_FLY_ZOOM,
  INDIA_OVERVIEW_CENTER,
  INDIA_OVERVIEW_ZOOM,
};

interface MapCanvasProps {
  manifest: FlightlinesManifest | null;
  activeFlightlineId: string | null;
  selectedCoord: { lat: number; lon: number } | null;
  onSelectCorridor: (flightlineId: string) => void;
  onSelectPixel: (lat: number, lon: number, flightlineId: string) => void;
  onMapClick?: () => void;
  onOutsideSwathClick?: () => void;
  onMapReady?: (map: MapLibreMap | null) => void;
  basemapMode: BasemapMode;
  corridorBandModes: Record<string, BandRenderingMode>;
  opacity: number;
}

const CARTO_API_KEY = "cb1_4s1w_1_71402736b23141ec84d29e44";

const CARTO_DARK_TILES = [
  `https://a.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`,
  `https://b.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`,
  `https://c.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png?key=${CARTO_API_KEY}`,
];

const SATELLITE_TILES = [
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
];

const DARK_STYLE: any = {
  version: 8,
  glyphs: "https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf",
  sources: {
    "carto-dark": {
      type: "raster",
      tiles: CARTO_DARK_TILES,
      tileSize: 256,
      attribution: "© CARTO, © OpenStreetMap",
    },
  },
  layers: [
    {
      id: "base-raster-layer",
      type: "raster",
      source: "carto-dark",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function getFeatureRing(fl: FlightlineFeature): number[][] {
  if (fl.geometry?.coordinates?.[0] && fl.geometry.coordinates[0].length >= 3) {
    return fl.geometry.coordinates[0];
  }
  const c = fl.properties.corners_lonlat;
  if (c && c.length === 4) {
    return [c[0], c[1], c[2], c[3], c[0]];
  }
  const [minLon, minLat, maxLon, maxLat] = fl.properties.bbox;
  return [
    [minLon, minLat],
    [maxLon, minLat],
    [maxLon, maxLat],
    [minLon, maxLat],
    [minLon, minLat],
  ];
}

function getSpotlightHoleRing(fl: FlightlineFeature): number[][] {
  const corr = fl.properties.corridor_corners_lonlat;
  let ring: number[][];
  if (corr && corr.length === 4) {
    ring = [corr[0], corr[1], corr[2], corr[3], corr[0]];
  } else {
    ring = getFeatureRing(fl);
  }
  // Ensure closed ring
  const pts =
    ring.length >= 4 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? [...ring]
      : [...ring, ring[0]];
  // Ensure clockwise winding for GeoJSON polygon hole inside CCW outer ring
  let area2 = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    area2 += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  }
  return area2 > 0 ? pts.reverse() : pts;
}

function buildSpotlightMaskGeoJson(activeFl: FlightlineFeature | null) {
  if (!activeFl) {
    return { type: "FeatureCollection", features: [] };
  }
  const outerRing = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  const holeRing = getSpotlightHoleRing(activeFl);
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        geometry: {
          type: "Polygon",
          coordinates: [outerRing, holeRing],
        },
        properties: { id: activeFl.id },
      },
    ],
  };
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  manifest,
  activeFlightlineId,
  selectedCoord,
  onSelectCorridor,
  onSelectPixel,
  onMapClick,
  onOutsideSwathClick,
  onMapReady,
  basemapMode,
  corridorBandModes,
  opacity,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const beaconMarkersRef = useRef<Map<string, Marker>>(new Map());
  const cursorCoordRef = useRef<HTMLSpanElement | null>(null);
  const styleReadyRef = useRef(false);
  const overlayStatusRef = useRef<Map<string, "ok" | "missing">>(new Map());
  const appliedRasterModeRef = useRef<Map<string, BandRenderingMode>>(new Map());

  // Fresh refs to avoid stale closures inside MapLibre listeners
  const manifestRef = useRef(manifest);
  manifestRef.current = manifest;

  const activeFlIdRef = useRef(activeFlightlineId);
  activeFlIdRef.current = activeFlightlineId;

  const onSelectCorridorRef = useRef(onSelectCorridor);
  onSelectCorridorRef.current = onSelectCorridor;

  const onSelectPixelRef = useRef(onSelectPixel);
  onSelectPixelRef.current = onSelectPixel;

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  const onOutsideSwathClickRef = useRef(onOutsideSwathClick);
  onOutsideSwathClickRef.current = onOutsideSwathClick;

  const corridorBandModesRef = useRef(corridorBandModes);
  corridorBandModesRef.current = corridorBandModes;

  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;

  const basemapModeRef = useRef(basemapMode);
  basemapModeRef.current = basemapMode;

  const syncBeaconVisibility = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const zoom = map.getZoom();
    const activeId = activeFlIdRef.current;
    beaconMarkersRef.current.forEach((marker, id) => {
      const el = marker.getElement();
      // Keep corridor location name pills visible in India overview and when zoomed out (< 7.2).
      // Only hide the active corridor's own center beacon while zoomed closely into its swath (>= 7.2)
      // so the raster and cyan parcel reticle remain unobstructed.
      const hideActiveCenter = activeId !== null && id === activeId && zoom >= 7.2;
      el.style.display = hideActiveCenter ? "none" : "block";
    });
  }, []);

  const ensureBoundaryLayers = (map: MapLibreMap) => {
    if (!map.getSource("india-boundary")) {
      map.addSource("india-boundary", {
        type: "geojson",
        data: "/geo/india.geojson",
      });
      map.addLayer({
        id: "india-boundary-line",
        type: "line",
        source: "india-boundary",
        paint: {
          "line-color": "rgba(244, 244, 246, 0.42)",
          "line-width": 1.35,
          "line-opacity": 0.65,
        },
      });
    }

    if (!map.getSource("states-boundary")) {
      map.addSource("states-boundary", {
        type: "geojson",
        data: "/geo/states.geojson",
      });
      map.addLayer({
        id: "states-boundary-line",
        type: "line",
        source: "states-boundary",
        paint: {
          "line-color": "rgba(161, 161, 170, 0.35)",
          "line-width": 0.75,
          "line-dasharray": [3, 2],
          "line-opacity": 0.4,
        },
      });
    }

    if (!map.getSource("spotlight-mask-source")) {
      map.addSource("spotlight-mask-source", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] } as any,
      });
      map.addLayer({
        id: "spotlight-mask-layer",
        type: "fill",
        source: "spotlight-mask-source",
        paint: {
          "fill-color": "#000000",
          "fill-opacity": 0.28,
        },
      });
    }
  };

  const getImageQuad = (
    fl: FlightlineFeature
  ): [[number, number], [number, number], [number, number], [number, number]] => {
    const c = fl.properties.corners_lonlat;
    if (c && c.length === 4) {
      return [c[0], c[1], c[2], c[3]];
    }
    const [minLon, minLat, maxLon, maxLat] = fl.properties.bbox;
    return [
      [minLon, maxLat],
      [maxLon, maxLat],
      [maxLon, minLat],
      [minLon, minLat],
    ];
  };

  const probeOverlayAvailable = async (flId: string, mode: BandRenderingMode): Promise<boolean> => {
    const key = `${flId}:${mode}`;
    const cached = overlayStatusRef.current.get(key);
    if (cached) return cached === "ok";

    const url = getOverlayImageUrl(flId, mode);
    try {
      const res = await fetch(url, { method: "HEAD" });
      const status = res.ok ? "ok" : "missing";
      overlayStatusRef.current.set(key, status);
      return res.ok;
    } catch {
      overlayStatusRef.current.set(key, "missing");
      return false;
    }
  };

  const probeCogAvailable = async (fl: FlightlineFeature, mode: BandRenderingMode): Promise<boolean> => {
    const key = `cog:${fl.id}:${mode}`;
    const cached = overlayStatusRef.current.get(key);
    if (cached) return cached === "ok";

    const z = fl.properties.tile_minzoom ?? 10;
    const center = fl.properties.center || [78.0, 21.0];
    const n = Math.pow(2, z);
    const x = Math.max(0, Math.min(n - 1, Math.floor(((center[0] + 180) / 360) * n)));
    const latRad = (center[1] * Math.PI) / 180;
    const y = Math.max(
      0,
      Math.min(n - 1, Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n))
    );
    const url = getCogTileUrlTemplate(fl.id, mode)
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y));
    try {
      const res = await fetch(url, { method: "HEAD" });
      const status = res.ok ? "ok" : "missing";
      overlayStatusRef.current.set(key, status);
      return res.ok;
    } catch {
      overlayStatusRef.current.set(key, "missing");
      return false;
    }
  };

  const bringActiveCorridorRasterToFront = (map: MapLibreMap, activeId: string | null) => {
    if (!activeId || !map.getLayer("flightlines-line")) return;
    for (const lid of [`flightline-cog-raster-${activeId}`, `flightline-raster-${activeId}`]) {
      if (map.getLayer(lid)) {
        map.moveLayer(lid, "flightlines-line");
      }
    }
  };

  const syncRasterOverlays = async (
    map: MapLibreMap,
    data: FlightlinesManifest,
    modes: Record<string, BandRenderingMode>
  ) => {
    let anyVisible = false;

    await Promise.all(
      data.features.map(async (fl) => {
        const mode = getModeForFlightline(modes, fl.id);
        const cogSrcId = `flightline-cog-${fl.id}`;
        const cogLayerId = `flightline-cog-raster-${fl.id}`;
        const srcId = `flightline-img-${fl.id}`;
        const layerId = `flightline-raster-${fl.id}`;

        const hasVisibleRaster =
          (Boolean(map.getLayer(cogLayerId)) &&
            map.getLayoutProperty(cogLayerId, "visibility") !== "none") ||
          (Boolean(map.getLayer(layerId)) &&
            map.getLayoutProperty(layerId, "visibility") !== "none");

        // Skip corridors whose rendered composite mode has not changed
        if (appliedRasterModeRef.current.get(fl.id) === mode && hasVisibleRaster) {
          anyVisible = true;
          return;
        }

        // 1. Prefer full-corridor dynamic COG XYZ tiles when advertised and live
        if (fl.properties.cogs && fl.properties.cogs[mode]) {
          const cogOk = await probeCogAvailable(fl, mode);
          if (
            !mapRef.current ||
            !styleReadyRef.current ||
            getModeForFlightline(corridorBandModesRef.current, fl.id) !== mode
          ) {
            return;
          }
          if (cogOk) {
            anyVisible = true;
            if (map.getLayer(layerId)) {
              map.setLayoutProperty(layerId, "visibility", "none");
            }
            const tileUrl = getCogTileUrlTemplate(fl.id, mode);
            const existingCog = map.getSource(cogSrcId) as maplibregl.RasterTileSource | undefined;
            if (!existingCog) {
              map.addSource(cogSrcId, {
                type: "raster",
                tiles: [tileUrl],
                tileSize: 256,
                minzoom: fl.properties.tile_minzoom ?? 8,
                maxzoom: fl.properties.tile_maxzoom ?? 15,
                bounds: fl.properties.tile_bounds || fl.properties.corridor_bbox || fl.properties.bbox,
              });
              map.addLayer(
                {
                  id: cogLayerId,
                  type: "raster",
                  source: cogSrcId,
                  paint: {
                    "raster-opacity": opacityRef.current,
                    "raster-resampling": "nearest",
                    "raster-fade-duration": 0,
                  },
                },
                map.getLayer("flightlines-line") ? "flightlines-line" : undefined
              );
            } else {
              if ((existingCog as any).setTiles) {
                (existingCog as any).setTiles([tileUrl]);
              }
              if (map.getLayer(cogLayerId)) {
                map.setLayoutProperty(cogLayerId, "visibility", "visible");
              }
            }
            appliedRasterModeRef.current.set(fl.id, mode);
            return;
          }
        }

        if (map.getLayer(cogLayerId)) {
          map.setLayoutProperty(cogLayerId, "visibility", "none");
        }

        // 2. Fallback: single-PNG ImageSource overlay for 1024x1024 spectral crop
        if (!fl.properties.overlays || !fl.properties.overlays[mode]) {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, "visibility", "none");
          }
          appliedRasterModeRef.current.delete(fl.id);
          return;
        }

        const ok = await probeOverlayAvailable(fl.id, mode);
        if (
          !mapRef.current ||
          !styleReadyRef.current ||
          getModeForFlightline(corridorBandModesRef.current, fl.id) !== mode
        ) {
          return;
        }

        if (!ok) {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, "visibility", "none");
          }
          appliedRasterModeRef.current.delete(fl.id);
          return;
        }

        anyVisible = true;
        const coords = getImageQuad(fl);
        const url = getOverlayImageUrl(fl.id, mode);
        const existing = map.getSource(srcId) as maplibregl.ImageSource | undefined;

        if (!existing) {
          map.addSource(srcId, {
            type: "image",
            url,
            coordinates: coords,
          });
          map.addLayer(
            {
              id: layerId,
              type: "raster",
              source: srcId,
              paint: {
                "raster-opacity": opacityRef.current,
                "raster-resampling": "nearest",
                "raster-fade-duration": 0,
              },
            },
            map.getLayer("flightlines-line") ? "flightlines-line" : undefined
          );
        } else {
          existing.updateImage({ url, coordinates: coords });
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, "visibility", "visible");
          }
        }
        appliedRasterModeRef.current.set(fl.id, mode);
      })
    );

    if (mapRef.current && styleReadyRef.current) {
      bringActiveCorridorRasterToFront(map, activeFlIdRef.current);
      if (map.getLayer("flightlines-fill")) {
        map.setPaintProperty(
          "flightlines-fill",
          "fill-color",
          getFillColorExpression(corridorBandModesRef.current)
        );
        map.setPaintProperty("flightlines-fill", "fill-opacity", anyVisible ? 0.04 : opacityRef.current * 0.4);
      }
    }
  };

  const ensureCorridorLayers = (map: MapLibreMap, data: FlightlinesManifest) => {
    const hasOverlayMeta = data.features.some((fl) => Boolean(fl.properties.overlays || fl.properties.cogs));

    const corridorFeatures = data.features
      .filter((fl) => fl.properties.corridor_corners_lonlat && fl.properties.corridor_corners_lonlat.length === 4)
      .map((fl) => {
        const c = fl.properties.corridor_corners_lonlat!;
        return {
          type: "Feature",
          id: `${fl.id}-corridor`,
          geometry: { type: "Polygon", coordinates: [[c[0], c[1], c[2], c[3], c[0]]] },
          properties: { id: fl.id, name: fl.properties.name },
        };
      });
    const corridorGeoJson = { type: "FeatureCollection", features: corridorFeatures };

    if (!map.getSource("corridor-extents-source")) {
      map.addSource("corridor-extents-source", {
        type: "geojson",
        data: corridorGeoJson as any,
      });
      map.addLayer({
        id: "corridor-extents-line",
        type: "line",
        source: "corridor-extents-source",
        paint: {
          "line-color": "rgba(228, 228, 231, 0.35)",
          "line-width": 1.1,
          "line-dasharray": [4, 3],
          "line-opacity": 0.65,
        },
      });
    } else {
      (map.getSource("corridor-extents-source") as maplibregl.GeoJSONSource).setData(corridorGeoJson as any);
    }

    if (!map.getSource("flightlines-source")) {
      map.addSource("flightlines-source", {
        type: "geojson",
        data: data as any,
      });

      map.addLayer({
        id: "flightlines-fill",
        type: "fill",
        source: "flightlines-source",
        paint: {
          "fill-color": getFillColorExpression(corridorBandModesRef.current),
          "fill-opacity": hasOverlayMeta ? 0.04 : opacityRef.current * 0.4,
        },
      });

      map.addLayer({
        id: "flightlines-line",
        type: "line",
        source: "flightlines-source",
        paint: {
          "line-color": "rgba(244, 244, 246, 0.55)",
          "line-width": 1.5,
          "line-dasharray": [2, 2],
        },
      });

      map.on("mouseenter", "flightlines-fill", () => {
        map.getCanvas().style.cursor = "crosshair";
      });
      map.on("mouseleave", "flightlines-fill", () => {
        map.getCanvas().style.cursor = "";
      });
    } else {
      const src = map.getSource("flightlines-source") as maplibregl.GeoJSONSource;
      src.setData(data as any);
    }

    void syncRasterOverlays(map, data, corridorBandModesRef.current);
  };

  // Initialize MapLibre GL at India Overview (no default NavigationControl)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE,
      center: INDIA_OVERVIEW_CENTER,
      zoom: INDIA_OVERVIEW_ZOOM,
      maxZoom: 18,
      minZoom: 3.5,
      maxPitch: 65,
      attributionControl: false,
    });

    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    map.on("error", (ev: any) => {
      const sourceId: string | undefined = ev?.sourceId;
      if (sourceId && sourceId.startsWith("flightline-img-")) {
        const flId = sourceId.slice("flightline-img-".length);
        const flMode = getModeForFlightline(corridorBandModesRef.current, flId);
        overlayStatusRef.current.set(`${flId}:${flMode}`, "missing");
        appliedRasterModeRef.current.delete(flId);
        const layerId = `flightline-raster-${flId}`;
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, "visibility", "none");
        }
        if (map.getLayer("flightlines-fill")) {
          map.setPaintProperty("flightlines-fill", "fill-opacity", opacityRef.current * 0.4);
        }
        return;
      }
      console.warn("MapLibre error:", ev?.error || ev);
    });

    map.on("load", () => {
      styleReadyRef.current = true;
      ensureBoundaryLayers(map);

      const baseSrc = map.getSource("carto-dark") as maplibregl.RasterTileSource | undefined;
      if (baseSrc && (baseSrc as any).setTiles && basemapModeRef.current === "satellite") {
        (baseSrc as any).setTiles(SATELLITE_TILES);
      }

      if (manifestRef.current) {
        ensureCorridorLayers(map, manifestRef.current);
        const activeFl = activeFlIdRef.current
          ? manifestRef.current.features.find((f) => f.id === activeFlIdRef.current) || null
          : null;
        const spotSrc = map.getSource("spotlight-mask-source") as maplibregl.GeoJSONSource | undefined;
        spotSrc?.setData(buildSpotlightMaskGeoJson(activeFl) as any);
      }
    });

    // Zero-re-render live cursor [Lat, Lon] readout
    map.on("mousemove", (e) => {
      if (cursorCoordRef.current) {
        const lat = e.lngLat.lat;
        const lon = e.lngLat.lng;
        const ns = lat >= 0 ? "°N" : "°S";
        const ew = lon >= 0 ? "°E" : "°W";
        cursorCoordRef.current.textContent = `${Math.abs(lat).toFixed(4)}${ns}, ${Math.abs(lon).toFixed(4)}${ew}`;
      }
    });

    // Click handler: exact rotated polygon containment + outside-swath feedback
    map.on("click", (e) => {
      onMapClickRef.current?.();

      const lat = e.lngLat.lat;
      const lon = e.lngLat.lng;
      const curManifest = manifestRef.current;
      if (!curManifest) return;

      for (const fl of curManifest.features) {
        const ring = getFeatureRing(fl);
        if (pointInRing(lon, lat, ring)) {
          onSelectPixelRef.current(lat, lon, fl.id);
          return;
        }
      }

      // If zoomed into a corridor and clicked outside any calibrated swath
      if (activeFlIdRef.current !== null && map.getZoom() >= 6.5) {
        onOutsideSwathClickRef.current?.();
      }
    });

    map.on("zoom", syncBeaconVisibility);

    mapRef.current = map;
    onMapReady?.(map);

    return () => {
      map.off("zoom", syncBeaconVisibility);
      styleReadyRef.current = false;
      appliedRasterModeRef.current.clear();
      beaconMarkersRef.current.forEach((m) => m.remove());
      beaconMarkersRef.current.clear();
      markerRef.current?.remove();
      markerRef.current = null;
      onMapReady?.(null);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update corridor layers whenever manifest arrives
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !manifest || !styleReadyRef.current) return;
    ensureCorridorLayers(map, manifest);
  }, [manifest]);

  // Render pulsing corridor beacons (visible on India Overview and whenever zoomed out;
  // only the active corridor's own center beacon hides while zoomed closely into its swath)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !manifest) return;

    // Clean up obsolete beacons
    const nextIds = new Set(manifest.features.map((f) => f.id));
    beaconMarkersRef.current.forEach((marker, id) => {
      if (!nextIds.has(id)) {
        marker.remove();
        beaconMarkersRef.current.delete(id);
      }
    });

    for (const fl of manifest.features) {
      const center = fl.properties.center;
      if (!center) continue;
      let marker = beaconMarkersRef.current.get(fl.id);
      if (!marker) {
        const shortLabel = formatBeaconLabel(fl.properties.name);
        // IMPORTANT: Do NOT apply Tailwind's `relative` class on the root marker element,
        // as it overrides MapLibre's `.maplibregl-marker { position: absolute; }` and shifts markers vertically.
        const el = document.createElement("button");
        el.type = "button";
        el.className = "group cursor-pointer focus:outline-none hover:z-50";
        el.setAttribute("aria-label", `Fly to ${shortLabel}`);
        el.innerHTML = `
          <div class="relative flex items-center justify-center w-4 h-4">
            <span class="corridor-beacon-ring absolute inline-flex h-3.5 w-3.5 rounded-full bg-[#00d2ff]/55"></span>
            <span class="relative inline-flex h-2 w-2 rounded-full bg-[#f4f4f6] border border-[#00d2ff] shadow-[0_0_10px_rgba(0,210,255,0.8)] group-hover:scale-125 transition-transform"></span>
            <span class="absolute left-full ml-1.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md text-[9.5px] leading-tight font-medium tracking-wide text-[#f4f4f6] bg-[#121317]/88 border border-white/10 backdrop-blur-md whitespace-nowrap shadow-md group-hover:border-white/30 group-hover:bg-[#1a1c22]/95 transition-colors">
              ${shortLabel}
            </span>
          </div>
        `;
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          onSelectCorridorRef.current(fl.id);
        });

        marker = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([center[0], center[1]])
          .addTo(map);
        beaconMarkersRef.current.set(fl.id, marker);
      }
    }

    syncBeaconVisibility();
  }, [manifest, activeFlightlineId, syncBeaconVisibility]);

  // Update Active Corridor Spotlight Mask & layer z-order
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const spotSrc = map.getSource("spotlight-mask-source") as maplibregl.GeoJSONSource | undefined;
    if (!spotSrc) return;

    const activeFl =
      activeFlightlineId && manifest
        ? manifest.features.find((f) => f.id === activeFlightlineId) || null
        : null;
    spotSrc.setData(buildSpotlightMaskGeoJson(activeFl) as any);
    bringActiveCorridorRasterToFront(map, activeFlightlineId);
  }, [activeFlightlineId, manifest]);

  // Update Basemap Tiles (Carto Dark <-> ESRI Satellite)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const source = map.getSource("carto-dark") as maplibregl.RasterTileSource | undefined;
    if (source && (source as any).setTiles) {
      (source as any).setTiles(basemapMode === "satellite" ? SATELLITE_TILES : CARTO_DARK_TILES);
    }
  }, [basemapMode]);

  // Update per-corridor Band Mode raster overlays & fill colors when corridorBandModes or manifest changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    if (map.getLayer("flightlines-fill")) {
      map.setPaintProperty("flightlines-fill", "fill-color", getFillColorExpression(corridorBandModes));
    }
    if (manifest) {
      void syncRasterOverlays(map, manifest, corridorBandModes);
    }
  }, [corridorBandModes, manifest]);

  // Update Opacity without reloading sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    let anyVisible = false;
    if (manifest) {
      for (const fl of manifest.features) {
        for (const layerId of [`flightline-cog-raster-${fl.id}`, `flightline-raster-${fl.id}`]) {
          if (map.getLayer(layerId)) {
            map.setPaintProperty(layerId, "raster-opacity", opacity);
            if (map.getLayoutProperty(layerId, "visibility") !== "none") {
              anyVisible = true;
            }
          }
        }
      }
    }
    if (map.getLayer("flightlines-fill")) {
      map.setPaintProperty("flightlines-fill", "fill-opacity", anyVisible ? 0.04 : opacity * 0.4);
    }
  }, [opacity, manifest]);

  // Update Parcel Reticle Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selectedCoord) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }

    if (!markerRef.current) {
      const el = document.createElement("div");
      el.className = "reticle-marker pointer-events-none";
      el.innerHTML = `
        <div class="relative flex items-center justify-center w-7 h-7">
          <span class="animate-ping absolute inline-flex h-5 w-5 rounded-full bg-[#00d2ff] opacity-50"></span>
          <span class="relative inline-flex rounded-full h-3 w-3 bg-[#00d2ff] border-2 border-white shadow-[0_0_12px_rgba(0,210,255,0.9)]"></span>
          <div class="absolute w-6 h-[1.5px] bg-[#00d2ff]/85"></div>
          <div class="absolute h-6 w-[1.5px] bg-[#00d2ff]/85"></div>
        </div>
      `;
      markerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([selectedCoord.lon, selectedCoord.lat])
        .addTo(map);
    } else {
      markerRef.current.setLngLat([selectedCoord.lon, selectedCoord.lat]);
    }
  }, [selectedCoord]);

  return (
    <div className="absolute inset-0 w-full h-full bg-[#08090c]">
      <div ref={containerRef} className="w-full h-full" />

      {/* Bottom-Left Live Cursor Coordinate Readout (paired right beside ScaleControl) */}
      <div className="hidden md:flex absolute bottom-4 left-[126px] z-10 pointer-events-none no-print">
        <div className="glass-surface h-[24px] rounded-lg px-2.5 flex items-center">
          <span
            ref={cursorCoordRef}
            className="font-mono text-[10px] text-[#a1a1aa] tabular-nums tracking-tight"
          >
            21.5000°N, 78.9600°E
          </span>
        </div>
      </div>
    </div>
  );
};

function getModeForFlightline(
  modes: Record<string, BandRenderingMode>,
  flId: string
): BandRenderingMode {
  return modes[flId] ?? "rgb";
}

function getFillColor(mode: BandRenderingMode): string {
  switch (mode) {
    case "rgb":
      return "#38bdf8";
    case "cir":
      return "#f43f5e";
    case "ndre":
      return "#10b981";
    case "ndti":
      return "#f59e0b";
    default:
      return "#00d2ff";
  }
}

function getFillColorExpression(modes: Record<string, BandRenderingMode>): any {
  const entries = Object.entries(modes).filter(([, m]) => m !== "rgb");
  if (entries.length === 0) {
    return getFillColor("rgb");
  }
  const expr: any[] = ["match", ["get", "id"]];
  for (const [flId, mode] of entries) {
    expr.push(flId, getFillColor(mode));
  }
  expr.push(getFillColor("rgb"));
  return expr;
}
