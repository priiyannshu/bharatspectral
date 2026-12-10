/**
 * types.ts - Core TypeScript definitions for the BharatSpectral Worker
 */

export interface SensorMetadata {
  name: string;
  platform: string;
  total_bands: number;
  valid_bands_used: number;
  wavelength_range_nm: [number, number];
  ground_sampling_distance_m: number;
}

export interface CoordinateMetadata {
  latitude: number;
  longitude: number;
  agro_ecological_zone: string;
  flightline_id: string;
  flightline_name: string;
}

export interface SpectralCurvePayload {
  wavelengths: number[];
  reflectance: number[];
  hull_reflectance: number[];
  continuum_removed: number[];
  masked_windows: Array<[number, number]>;
  reference_curves?: {
    healthy?: number[];
    soil?: number[];
    residue?: number[];
  };
}

export interface NarrowbandIndices {
  ndre: number; // Normalized Difference Red Edge: (R790 - R720)/(R790 + R720)
  pri: number;  // Photochemical Reflectance Index: (R531 - R570)/(R531 + R570)
  wbi: number;  // Water Band Index: R900 / R970
  ndti: number; // Normalized Difference Tillage Index: (R1660 - R2330)/(R1660 + R2330)
  mtci: number; // MERIS Terrestrial Chlorophyll Index: (R753 - R708)/(R708 - R681)
}

export interface ContinuumDiagnostics {
  chlorophyll_depth_680nm: number;
  chlorophyll_auc: number;
  red_edge_inflection_nm: number;
  red_edge_shift_nm: number;
  cellulose_depth_2100nm: number;
  clay_hydroxyl_depth_2200nm: number;
  water_depth_970nm: number;
}

export interface SubpixelAbundances {
  healthy_crop_fraction: number;
  stressed_crop_fraction: number;
  exposed_soil_fraction: number;
  dry_residue_fraction: number;
  standing_water_fraction: number;
  shade_fraction?: number;
  reconstruction_rmse: number;
  endmember_fractions?: Record<string, number>;
}

export interface SamCandidate {
  id: string;
  label: string;
  spectral_angle_rad: number;
  confidence_pct: number;
}

export interface SamClassification {
  top_match: string;
  spectral_angle_rad: number;
  confidence_pct: number;
  candidates: SamCandidate[];
}

export interface DiagnosticPayload {
  sensor: SensorMetadata;
  coordinates: CoordinateMetadata;
  spectral_curve: SpectralCurvePayload;
  narrowband_indices: NarrowbandIndices;
  continuum_diagnostics: ContinuumDiagnostics;
  subpixel_abundances: SubpixelAbundances;
  sam_classification: SamClassification;
}

export interface FlightlineSummary {
  id: string;
  name: string;
  sensor: string;
  platform: string;
  acquisition_date?: string;
  total_bands: number;
  gsd_m: number;
  wavelength_range_nm: [number, number];
  center: [number, number];
  bbox: [number, number, number, number];
  agro_zone: string;
  primary_diagnostic: string;
  file: string;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface CameraPoseSnapshot {
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface WorkspaceUiSnapshot {
  calloutVisible: boolean;
  calloutTab: "spectrum" | "mix" | "indices";
  overlays: { hull: boolean; continuum: boolean; refs: boolean };
  sensorInfoOpen: boolean;
  leftReportOpen: boolean;
  hasArchivedReport: boolean;
  threadExpanded: boolean;
  audioMuted: boolean;
}

export interface MapContextSnapshot {
  viewState: "india_overview" | "corridor_active";
  activeFlightlineId: string | null;
  activeFlightlineName?: string | null;
  bandMode: "rgb" | "cir" | "ndre" | "ndti";
  basemap: "dark" | "satellite";
  opacity: number;
  camera?: CameraPoseSnapshot;
  ui?: WorkspaceUiSnapshot;
  availableCorridors?: Array<{
    id: string;
    name: string;
    sensor: string;
    agro_zone: string;
  }>;
}

export interface WebGISToolCall {
  id?: string;
  name:
    | "queryPlatformCatalog"
    | "navigateMap"
    | "setMapLayer"
    | "inspectLocation"
    | "controlWorkspace"
    | "renderDiagnosticReport"
    | "exportDiagnosticReport";
  args: Record<string, unknown>;
}

export interface CopilotChatRequest {
  messages: ChatTurn[];
  mapContext?: MapContextSnapshot;
  telemetry?: DiagnosticPayload | null;
}

export interface WorkerEnv {
  CUBES_BUCKET?: R2Bucket;
  AI?: any;
  GEMINI_API_KEY?: string;
  GEMINI_LIVE_MODEL?: string;
  GEMINI_TEXT_MODEL?: string;
}
