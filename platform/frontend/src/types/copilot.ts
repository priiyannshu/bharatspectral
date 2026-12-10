/**
 * copilot.ts - Multi-Turn Copilot, WebGIS Tool Calling, Diagnostic Report & Live Voice Types
 */

import { BandRenderingMode, BasemapMode, DiagnosticPayload } from "./spectroscopy";

export interface CopilotStatus {
  liveVoiceConfigured: boolean;
  textEngine: "gemini" | "workers-ai";
  liveModel?: string;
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
  bandMode: BandRenderingMode;
  basemap: BasemapMode;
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

export interface DiagnosticReportSection {
  heading: string;
  items: string[];
}

export interface DiagnosticReportData {
  id?: string;
  title: string;
  context_badge: string;
  executive_summary: string;
  sections: DiagnosticReportSection[];
  recommendations: string[];
  telemetrySnapshot?: DiagnosticPayload | null;
  generatedAt?: number;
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

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  modality?: "text" | "voice";
  report?: DiagnosticReportData;
  toolBadges?: string[];
  isStreaming?: boolean;
  timestamp: number;
}

export type LiveVoiceState =
  | "idle"
  | "connecting"
  | "recording"
  | "processing"
  | "speaking"
  | "error";
