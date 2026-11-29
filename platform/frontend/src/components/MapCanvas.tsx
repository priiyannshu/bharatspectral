/**
 * MapCanvas.tsx - 100% Viewport MapLibre GL Geospatial Engine
 * Displays national/state boundaries, calibrated flightlines corridors,
 * dynamic band rendering modes, and precision coordinate inspection.
 */

import React, { useEffect, useRef } from "react";
import maplibregl, { Map as MapLibreMap, Marker } from "maplibre-gl";
import { BandRenderingMode, BasemapMode, FlightlineFeature, FlightlinesManifest } from "../types/spectroscopy";
import { getCogTileUrlTemplate, getOverlayImageUrl } from "../lib/api";

interface MapCanvasProps {
  manifest: FlightlinesManifest | null;
  selectedFlightlineId: string;
  selectedCoord: { lat: number; lon: number } | null;
  onSelectPixel: (lat: number, lon: number, flightlineId: string) => void;
  basemapMode: BasemapMode;
  bandMode: BandRenderingMode;
  opacity: number;
  centerTrigger?: number;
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

export const MapCanvas: React.FC<MapCanvasProps> = ({
  manifest,
  selectedFlightlineId,
  selectedCoord,
  onSelectPixel,
  basemapMode,
  bandMode,
  opacity,
  centerTrigger = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const styleReadyRef = useRef(false);
  const overlayStatusRef = useRef<Map<string, "ok" | "missing">>(new Map());

  // Fresh refs to prevent stale closure bugs inside event listeners
  const manifestRef = useRef(manifest);
  manifestRef.current = manifest;

  const onSelectPixelRef = useRef(onSelectPixel);
  onSelectPixelRef.current = onSelectPixel;

  const bandModeRef = useRef(bandMode);
  bandModeRef.current = bandMode;

  const opacityRef = useRef(opacity);
  opacityRef.current = opacity;

  const basemapModeRef = useRef(basemapMode);
  basemapModeRef.current = basemapMode;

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
          "line-color": "#38bdf8",
          "line-width": 1.6,
          "line-opacity": 0.5,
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
          "line-color": "#64748b",
          "line-width": 0.8,
          "line-dasharray": [3, 2],
          "line-opacity": 0.35,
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

  const syncRasterOverlays = async (map: MapLibreMap, data: FlightlinesManifest, mode: BandRenderingMode) => {
    let anyVisible = false;

    await Promise.all(
      data.features.map(async (fl) => {
        const cogSrcId = `flightline-cog-${fl.id}`;
        const cogLayerId = `flightline-cog-raster-${fl.id}`;
        const srcId = `flightline-img-${fl.id}`;
        const layerId = `flightline-raster-${fl.id}`;

        // 1. Prefer full-corridor dynamic COG XYZ tiles when advertised and live
        if (fl.properties.cogs && fl.properties.cogs[mode]) {
          const cogOk = await probeCogAvailable(fl, mode);
          if (!mapRef.current || !styleReadyRef.current || bandModeRef.current !== mode) {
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
          return;
        }

        const ok = await probeOverlayAvailable(fl.id, mode);
        if (!mapRef.current || !styleReadyRef.current || bandModeRef.current !== mode) {
          return;
        }

        if (!ok) {
          if (map.getLayer(layerId)) {
            map.setLayoutProperty(layerId, "visibility", "none");
          }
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
      })
    );

    if (mapRef.current && styleReadyRef.current && map.getLayer("flightlines-fill")) {
      map.setPaintProperty("flightlines-fill", "fill-color", getFillColor(mode));
      map.setPaintProperty("flightlines-fill", "fill-opacity", anyVisible ? 0.04 : opacityRef.current * 0.45);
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
          "line-color": "#94a3b8",
          "line-width": 1.25,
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
          "fill-color": getFillColor(bandModeRef.current),
          "fill-opacity": hasOverlayMeta ? 0.04 : opacityRef.current * 0.45,
        },
      });

      map.addLayer({
        id: "flightlines-line",
        type: "line",
        source: "flightlines-source",
        paint: {
          "line-color": "#00d2ff",
          "line-width": 2,
          "line-dasharray": [2, 1],
        },
      });

      map.addLayer({
        id: "flightlines-label",
        type: "symbol",
        source: "flightlines-source",
        layout: {
          "text-field": ["get", "name"],
          "text-size": 11,
          "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          "text-anchor": "top",
          "text-offset": [0, 0.6],
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#000000",
          "text-halo-width": 1.5,
        },
      });

      map.on("mouseenter", "flightlines-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "flightlines-fill", () => {
        map.getCanvas().style.cursor = "";
      });
    } else {
      const src = map.getSource("flightlines-source") as maplibregl.GeoJSONSource;
      src.setData(data as any);
    }

    void syncRasterOverlays(map, data, bandModeRef.current);
  };

  // Initialize MapLibre GL
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: DARK_STYLE,
      center: [78.60, 20.75],
      zoom: 12.2,
      maxZoom: 18,
      minZoom: 4,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

    map.on("error", (ev: any) => {
      const sourceId: string | undefined = ev?.sourceId;
      if (sourceId && sourceId.startsWith("flightline-img-")) {
        const flId = sourceId.slice("flightline-img-".length);
        overlayStatusRef.current.set(`${flId}:${bandModeRef.current}`, "missing");
        const layerId = `flightline-raster-${flId}`;
        if (map.getLayer(layerId)) {
          map.setLayoutProperty(layerId, "visibility", "none");
        }
        if (map.getLayer("flightlines-fill")) {
          map.setPaintProperty("flightlines-fill", "fill-opacity", opacityRef.current * 0.45);
        }
        return;
      }
      console.warn("MapLibre error:", ev?.error || ev);
    });

    map.on("load", () => {
      styleReadyRef.current = true;
      ensureBoundaryLayers(map);

      // Apply pending basemap if toggled before initial load completed
      const baseSrc = map.getSource("carto-dark") as maplibregl.RasterTileSource | undefined;
      if (baseSrc && (baseSrc as any).setTiles && basemapModeRef.current === "satellite") {
        (baseSrc as any).setTiles(SATELLITE_TILES);
      }

      if (manifestRef.current) {
        ensureCorridorLayers(map, manifestRef.current);
      }
    });

    // Click handler using exact rotated polygon containment; ignores empty-map clicks
    map.on("click", (e) => {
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
    });

    mapRef.current = map;

    return () => {
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update corridor data whenever manifest arrives or updates
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !manifest || !styleReadyRef.current) return;
    ensureCorridorLayers(map, manifest);
  }, [manifest]);

  // Smooth camera flyTo when manifest first loads, selectedFlightlineId changes, or Center Corridor clicked
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !manifest) return;

    const fl = manifest.features.find((f) => f.id === selectedFlightlineId);
    if (fl && fl.properties.center) {
      map.flyTo({
        center: [fl.properties.center[0], fl.properties.center[1]],
        zoom: 12.2,
        speed: 1.3,
        curve: 1.4,
        essential: true,
      });
    }
  }, [selectedFlightlineId, centerTrigger, manifest]);

  // Update Basemap Tiles (Carto Dark <-> ESRI Satellite)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const source = map.getSource("carto-dark") as maplibregl.RasterTileSource | undefined;
    if (source && (source as any).setTiles) {
      (source as any).setTiles(basemapMode === "satellite" ? SATELLITE_TILES : CARTO_DARK_TILES);
    }
  }, [basemapMode]);

  // Update Band Mode image overlays & fill color ONLY when bandMode or manifest changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    if (map.getLayer("flightlines-fill")) {
      map.setPaintProperty("flightlines-fill", "fill-color", getFillColor(bandMode));
    }
    if (manifest) {
      void syncRasterOverlays(map, manifest, bandMode);
    }
  }, [bandMode, manifest]);

  // Update Opacity ONLY without triggering ImageSource reload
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
      map.setPaintProperty("flightlines-fill", "fill-opacity", anyVisible ? 0.04 : opacity * 0.45);
    }
  }, [opacity, manifest]);

  // Update Reticle Marker for Selected Pixel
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
      el.className = "reticle-marker";
      el.innerHTML = `
        <div class="relative flex items-center justify-center w-7 h-7">
          <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-cyan-400 opacity-60"></span>
          <span class="relative inline-flex rounded-full h-3.5 w-3.5 bg-[#00d2ff] border-2 border-white shadow-lg"></span>
          <div class="absolute w-6 h-0.5 bg-[#00d2ff] opacity-80 pointer-events-none"></div>
          <div class="absolute h-6 w-0.5 bg-[#00d2ff] opacity-80 pointer-events-none"></div>
        </div>
      `;
      markerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([selectedCoord.lon, selectedCoord.lat])
        .addTo(map);
    } else {
      markerRef.current.setLngLat([selectedCoord.lon, selectedCoord.lat]);
    }
  }, [selectedCoord]);

  return <div ref={containerRef} className="absolute inset-0 w-full h-full bg-[#080b0f]" />;
};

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
