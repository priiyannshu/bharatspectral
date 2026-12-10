# BharatSpectral Gemini 4 Live — Impeccable Zero-Click Voice Copilot Plan

## Executive Summary

This plan upgrades the **BharatSpectral Spotlight Copilot** (`models/gemini-4-live` over `/api/copilot/live-ws` and `/api/copilot/chat`) into a **complete zero-click voice workstation** where every camera movement, panel, popover, spectral curve pointer, metric inspection, and report download can be operated purely by voice while preserving strict single-corridor physical grounding.

### Locked Design Decisions
1. **Voice Turn Control:** Retain **Manual Push-to-Talk only** (`Hold-Spacebar` / `Hold-Mic` with `automaticActivityDetection: { disabled: true }`) for 100% noisy-room reliability and zero false triggers.
2. **Corridor & Parcel Grounding Invariant:**
   - **Strict Single-Corridor Scope:** Gemini 4 Live never mixes or pulls background metrics from inactive corridors. Discussing another corridor's telemetry requires flying there first (`navigateMap`), locking onto its swath, and grounding strictly in that corridor's `DiagnosticPayload` (while `queryPlatformCatalog` continues handling national State/UT & sensor metadata discovery).
   - **Intra-Corridor Off-Center Parcels:** Keep arbitrary off-center parcel picking **strictly click-only** (no hotspot pins or grid sweeps); voice operates on the auto-sampled corridor center or whichever parcel the user currently has selected.
3. **Proactive Co-Choreography & Smart Sticky Spectral Pointer:**
   - Whenever the user asks about a physical metric or absorption band—even without explicitly asking to switch tabs—Gemini proactively flips [`GeoPixelCallout.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/GeoPixelCallout.tsx) to the matching tab (`spectrum`, `mix`, or `indices`) and locks a **Smart Sticky Pointer / Band-Window Highlight** onto [`SpectralCanvas.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpectralCanvas.tsx) showing both raw reflectance ($R$) and continuum-removed ($R'$) depth.
   - Mouse hover previews wavelengths temporarily without erasing the voice-locked sticky highlight until cleared or a new corridor is selected.
4. **Unbounded 3D Camera Choreography & Smart Corridor Framing:**
   - Full unbounded voice pan (`N/S/E/W/NE/NW/SE/SW` + optional km distance), zoom, 3D pitch (`0°–65°`), bearing rotation (`-180°..180°` or relative delta), compass reset-to-North, and active-swath re-centering.
   - Flying to a new corridor resets to clean top-down framing (`pitch: 0, bearing: 0`) unless a 3D tilt/bearing is requested in that same command.
5. **Complete Panel & Chrome Control + Auto-Recentering:**
   - Full voice open/close control over the `(i)` Sensor Metadata popover in [`TopCorridorPill.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/TopCorridorPill.tsx), [`GeoPixelCallout.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/GeoPixelCallout.tsx) (visually hiding without dropping active telemetry), the left standalone [`DiagnosticReportCard.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/DiagnosticReportCard.tsx) (auto-recentering the swath on close), the [`SpotlightCopilot.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpotlightCopilot.tsx) thread/reply bubble, and speaker mute/unmute.
6. **True Direct `.pdf`, `.md`, and `Copy Markdown` Exports (Zero Modal Dialog):**
   - Replace the browser's modal `window.print()` / `iframe.print()` flow (which freezes WebAudio playback) everywhere—both for voice commands and the report card button—with a **zero-dependency pure-TypeScript PDF 1.4 vector report generator** that directly downloads `<corridor>-diagnostic-report.pdf` alongside `.md` download and clipboard Markdown copy.

---

## 1. End-to-End Architecture & Tool Topology

```mermaid
flowchart LR
    PTT["Hold Spacebar / Hold Mic\n16kHz PCM AudioWorklet"] --> WS["Cloudflare Worker Relay\n/api/copilot/live-ws"]
    WS <--> G4L["Gemini 4 Live\nBidiGenerateContent"]
    CTX["Silent Context Sync\nturnComplete: false\n(Corridor + Telemetry + UI State)"] -.-> WS

    G4L -->|"toolCall"| BRIDGE["App.tsx Unified Tool Bridge"]
    BRIDGE --> T1["queryPlatformCatalog\n28 States + 8 UTs + Sensors"]
    BRIDGE --> T2["navigateMap\nFly + Unbounded Pan + 3D Pitch/Bearing"]
    BRIDGE --> T3["setMapLayer\nRGB/CIR/NDRE/NDTI + Sat/Dark + Opacity"]
    BRIDGE --> T4["inspectLocation\nTab + Overlays + Sticky Wavelength/Window Pin"]
    BRIDGE --> T5["controlWorkspace\n(i) Popover + Callout + Left Report + Thread + Mute"]
    BRIDGE --> T6["renderDiagnosticReport\n30km Left Panel + Thread Archive"]
    BRIDGE --> T7["exportDiagnosticReport\nDirect Vector .pdf + .md + Clipboard"]
```

> [!IMPORTANT]
> **Why `navigateMap` Unifies Flight + 3D Camera Args:** Keeping `target`, `zoom_delta`, `pan_direction`, `pan_distance_km`, `pitch`, `bearing`, `reset_north`, and `recenter_swath` inside a single `navigateMap` tool prevents competing `map.flyTo()` / `map.easeTo()` animations when a user speaks a compound command such as *"Fly to Ladakh Leh and tilt to 50 degrees facing northeast."*

---

## 2. Shared Type & State Contracts

### 2.1 Frontend & Worker Types
Update [`platform/frontend/src/types/copilot.ts`](file:///home/deadpool/btp/platform/frontend/src/types/copilot.ts) and [`platform/worker/src/types.ts`](file:///home/deadpool/btp/platform/worker/src/types.ts):

```typescript
export interface SpectralHighlightState {
  /** One or more locked target wavelengths in nm (e.g. [2100] or [680, 718.2]) */
  wavelengths_nm: number[];
  /** Optional highlighted spectral interval [start_nm, end_nm] (e.g. [2060, 2140] or [670, 740]) */
  window_nm?: [number, number] | null;
  /** Optional concise physical annotation shown in the chart badge (e.g. "Cellulose 2100nm") */
  label?: string | null;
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
  spectralHighlight: SpectralHighlightState | null;
  sensorInfoOpen: boolean;
  leftReportOpen: boolean;
  hasArchivedReport: boolean;
  threadExpanded: boolean;
  audioMuted: boolean;
}
```

Extend `MapContextSnapshot` with optional `camera?: CameraPoseSnapshot` and `ui?: WorkspaceUiSnapshot`, and extend `WebGISToolCall["name"]` to:
- `"queryPlatformCatalog"`
- `"navigateMap"`
- `"setMapLayer"`
- `"inspectLocation"`
- `"controlWorkspace"`
- `"renderDiagnosticReport"`
- `"exportDiagnosticReport"`

---

## 3. Detailed Tool Specifications (`WEBGIS_TOOL_DECLARATIONS`)

Update [`platform/worker/src/ai/copilot.ts`](file:///home/deadpool/btp/platform/worker/src/ai/copilot.ts) with the expanded schema and proactive co-choreography rules:

### 3.1 `navigateMap` (Expanded for Unbounded 3D Camera Choreography)
| Parameter | Type | Behavior |
|---|---|---|
| `target` | `string` (opt) | `"india_overview"` or corridor ID / Indian place name. Resets `pitch: 0, bearing: 0` **unless** `pitch` or `bearing` is explicitly passed in the same call. |
| `zoom_delta` | `number` (opt) | Relative zoom adjustment (e.g., `+1.5`, `-1.5`), clamped to `[3.5, 18]`. |
| `zoom` | `number` (opt) | Absolute target zoom level `[3.5, 18]`. |
| `pan_direction` | `enum` (opt) | `"north" \| "south" \| "east" \| "west" \| "northeast" \| "northwest" \| "southeast" \| "southwest"`. Unbounded free-roam geographic pan (no corridor clamping). |
| `pan_distance_km` | `number` (opt) | Ground distance in km to pan along `pan_direction`. If omitted, defaults dynamically to ~35% of the current viewport ground span. |
| `pitch` | `number` (opt) | Absolute 3D camera tilt angle in degrees (`0` to `65`). |
| `pitch_delta` | `number` (opt) | Relative tilt delta in degrees (e.g., `+20`, `-15`). |
| `bearing` | `number` (opt) | Absolute compass heading in degrees (`-180` to `180`; `0` = North, `90` = East). |
| `bearing_delta` | `number` (opt) | Relative rotation delta in degrees (positive = clockwise, negative = counter-clockwise). |
| `reset_north` | `boolean` (opt) | Smoothly eases `bearing: 0` and `pitch: 0` without changing center/zoom. |
| `recenter_swath` | `boolean` (opt) | Re-frames the active corridor swath cleanly using current left/right panel padding (`pitch: 0, bearing: 0` unless overridden). |

### 3.2 `inspectLocation` (Expanded for Smart Sticky Spectral Pointer & Band Windows)
Retains `lat`, `lon`, `use_corridor_center`, `active_tab`, and `overlays`, and adds:
| Parameter | Type | Behavior |
|---|---|---|
| `focus_wavelengths_nm` | `number[]` (opt) | Locks 1+ sticky wavelength pointers on [`SpectralCanvas.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpectralCanvas.tsx) (e.g., `[2100]`, `[680, 718.2]`). Automatically ensures `GeoPixelCallout` is visible and switched to `active_tab: "spectrum"`. |
| `highlight_window_nm` | `number[]` (opt) | 2-element `[min_nm, max_nm]` shaded diagnostic band window on `SpectralCanvas` (e.g., `[2060, 2140]` for cellulose or `[670, 745]` for Red-Edge). |
| `highlight_label` | `string` (opt) | Short Roman-script label for the pointer badge (e.g., `"2100nm Cellulose"`, `"Red-Edge 718.2nm"`). |
| `clear_highlight` | `boolean` (opt) | Clears any sticky voice wavelength pins and band windows. |

> [!TIP]
> **Non-Destructive Parcel State:** When `inspectLocation` is called purely to choreograph tabs, curve overlays, or wavelength pointers (i.e., `lat`, `lon`, and `use_corridor_center` are all omitted while `payload` is already loaded for the active corridor), [`App.tsx`](file:///home/deadpool/btp/platform/frontend/src/App.tsx) updates the tab/overlays/pointer **instantly in 0 ms** without re-fetching `/api/spectrum` or resetting a user-clicked off-center parcel back to the corridor center.

### 3.3 `controlWorkspace` (New Tool — Zero-Click Panel, Popover & Audio Control)
| Parameter | Type | Behavior |
|---|---|---|
| `sensor_info_popover` | `"open" \| "close" \| "toggle"` (opt) | Opens/closes the `(i)` Corridor Sensor Metadata popover in [`TopCorridorPill.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/TopCorridorPill.tsx) (when a corridor is active). |
| `pixel_callout` | `"open" \| "close"` (opt) | `"close"` hides `GeoPixelCallout` visually (`isCalloutVisible = false`) while **retaining** `payload` and `selectedCoord` so corridor grounding stays intact; `"open"` reveals it again (sampling corridor center if no parcel was sampled yet). |
| `diagnostic_report_panel` | `"open" \| "close"` (opt) | `"close"` dismisses `activeStandaloneReport` on the left **and auto-recenters the active swath** cleanly; `"open"` re-opens the latest archived report for the active corridor at 30 km framing. |
| `chat_thread` | `"expand" \| "collapse" \| "clear" \| "dismiss_bubble"` (opt) | Controls the [`SpotlightCopilot.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpotlightCopilot.tsx) history drawer and floating latest-reply bubble. |
| `voice_audio` | `"mute" \| "unmute"` (opt) | Mutes or unmutes the 24 kHz PCM playback `GainNode` while keeping Roman-script captions active. |

### 3.4 `exportDiagnosticReport` (New Tool — Direct `.pdf`, `.md` & Clipboard Export)
| Parameter | Type | Behavior |
|---|---|---|
| `format` | `"pdf" \| "markdown" \| "copy_markdown"` | Directly downloads `<corridor-slug>-diagnostic-report.pdf` (vector PDF), `<corridor-slug>-diagnostic-report.md`, or copies Markdown to clipboard with a smoky-glass toast confirmation. |

If the user asks to download/copy a report before one has been rendered for the active parcel, the handler automatically builds the grounded report via `ensureTelemetryForReport()` + `buildEnrichedDiagnosticReport()` (matching the active corridor's live telemetry), opens/archives it, and triggers the requested direct file download immediately.

---

## 4. Proactive Co-Choreography Prompt Rules

Add a dedicated `PROACTIVE UI CO-CHOREOGRAPHY` block to `BHARATSPECTRAL_UNIFIED_BILINGUAL_SYSTEM_PROMPT` in [`platform/worker/src/ai/copilot.ts`](file:///home/deadpool/btp/platform/worker/src/ai/copilot.ts):

1. **Absorption & Reflectance Curve Questions** (*chlorophyll 680 nm, red-edge shift/inflection, 970 nm water dip, 2100 nm cellulose/stubble dip, 2200 nm clay hydroxyl, atmospheric masks, or reflectance shape*):
   - Proactively call `inspectLocation` with `active_tab: "spectrum"`, `focus_wavelengths_nm` set to the exact relevant band(s) (using the active pixel's exact `red_edge_inflection_nm` when discussing red-edge), optional `highlight_window_nm`, and `overlays: { continuum: true }` when discussing continuum absorption depths.
2. **Sub-Pixel Unmixing, Endmember, Shade & SAM Questions** (*FCLS healthy/stressed/soil/residue/water fractions, RMSE, photometric shade, or SAM species/mineral match*):
   - Proactively call `inspectLocation({ active_tab: "mix" })` so the stacked FCLS bar and SAM table appear while speaking.
3. **Narrowband Index Questions** (*comparing NDRE, PRI, WBI, NDTI, MTCI together*):
   - Proactively call `inspectLocation({ active_tab: "indices" })` (and optionally `setMapLayer` if the user asks to visualize NDRE or NDTI spatially on the swath).
4. **Strict Single-Corridor Lock:**
   - Never fabricate or cite metrics for any corridor other than `activeFlightlineId`. If the user asks about metrics in another corridor, call `navigateMap({ target })` first to fly there and read the returned `DiagnosticPayload` before speaking its metrics.

---

## 5. Component-by-Component Implementation Plan

### Phase 1: Smart Sticky Pointer & Band-Window Rendering on `SpectralCanvas`
- **[`platform/frontend/src/lib/chart_utils.ts`](file:///home/deadpool/btp/platform/frontend/src/lib/chart_utils.ts):**
  - Extend `ChartRenderOptions` with `stickyHighlight?: SpectralHighlightState | null`.
  - Draw `window_nm` (when present) as a soft cyan-emerald translucent band (`rgba(0, 210, 255, 0.09)` fill + crisp dashed boundary lines) behind the curves.
  - Draw each wavelength in `stickyHighlight.wavelengths_nm` with a glowing `#00d2ff` vertical lock line, dual intersection dots on both raw reflectance $R$ (cyan) and continuum-removed $R'$ (emerald, when enabled), and a high-contrast pill readout showing `2100 nm · R 0.184 · D 0.215` (where $D = 1 - R'$ is absorption depth, or `MASKED` inside H₂O windows), collision-avoided so two pins (e.g., `680 nm` and `718 nm`) never overlap.
  - Keep `hoverWavelength` working right alongside `stickyHighlight` so moving the mouse previews arbitrary bands temporarily without wiping out the voice-locked pointer.
- **[`platform/frontend/src/components/SpectralCanvas.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpectralCanvas.tsx) & [`GeoPixelCallout.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/GeoPixelCallout.tsx):**
  - Thread `spectralHighlight` and an `onClearHighlight` chip (subtle `× Pin: 2100 nm` pill next to `Hull` / `Continuum` / `Refs` when active) so mouse users can also see and dismiss the active voice pin if desired.

### Phase 2: Unbounded 3D Camera Choreography & Viewport Auto-Recentering
- **[`platform/frontend/src/components/MapCanvas.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/MapCanvas.tsx):**
  - Set `maxPitch: 65` on the `maplibregl.Map` constructor.
  - Accept an optional `initialCorridorPoseRef` / `pendingFlyPose` (`{ pitch?: number; bearing?: number }`) or pass `pitch: 0, bearing: 0` explicitly inside the corridor-switch `flyTo` / `fitBounds` calls when no custom 3D pose was requested in that command—guaranteeing clean top-down reset on corridor transitions.
- **[`platform/frontend/src/App.tsx`](file:///home/deadpool/btp/platform/frontend/src/App.tsx):**
  - Add geographic destination helper `offsetLatLonByKm(lat, lon, bearingDeg, distanceKm)` (spherical Earth formula) for `pan_direction` (`N=0°, NE=45°, E=90°, SE=135°, S=180°, SW=225°, W=270°, NW=315°`) with zero corridor-bbox clamping.
  - Add `reframeActiveCorridor(opts?: { hasLeftReport?: boolean; hasRightCallout?: boolean; pitch?: number; bearing?: number })` helper that computes desktop left/right padding dynamically based on which panels are currently open, and call it automatically:
    1. When `navigateMap({ recenter_swath: true })` is called, and
    2. Whenever `activeStandaloneReport` is closed (either via `controlWorkspace({ diagnostic_report_panel: "close" })`, `Esc`, or the card's `×` button) so the swath glides back to a balanced center-left frame.

### Phase 3: Zero-Dependency Direct Client-Side Vector `.pdf` Generator
- **New file [`platform/frontend/src/lib/pdf_export.ts`](file:///home/deadpool/btp/platform/frontend/src/lib/pdf_export.ts):**
  - Pure TypeScript (~250 lines, **0 external npm dependencies**) generating a standards-compliant **PDF 1.4 (`%PDF-1.4`) A4 portrait document** with exact byte-offset `xref` table, WinAnsi-safe Roman text encoding (100% compatible with BharatSpectral's Roman-script mandate), word-wrapping layout engine, and automatic multi-page overflow pagination:
    1. Dark-navy/cyan brand header banner (`BHARATSPECTRAL · HYPERSPECTRAL DIAGNOSTIC INTELLIGENCE`), report title, context badge, corridor coordinates, and sensor metadata.
    2. Left-accented **Executive Summary** callout box.
    3. **5-Column Narrowband Indices KPI Row** (`NDRE`, `PRI`, `WBI`, `NDTI`, `MTCI`) drawn with vector rounded rectangles + monospace values.
    4. **Vector FCLS Sub-Pixel Stacked Color Bar** (emerald healthy, amber stressed, sienna soil, yellow residue, cyan water) + shade/RMSE & continuum absorption table + SAM library match.
    5. All **Diagnostic Sections** and **Actionable Recommendations** with clean bullet typography and page footers.
  - Expose `buildDiagnosticReportPdfBytes(report: DiagnosticReportData): Uint8Array` (unit-testable in Node/Vitest!) and `downloadDiagnosticReportPdf(report: DiagnosticReportData): string` (triggers `<a download="<slug>-diagnostic-report.pdf">` and returns the filename).
- **[`platform/frontend/src/components/DiagnosticReportCard.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/DiagnosticReportCard.tsx):**
  - Update the third export button from modal `Print PDF` to **`Download PDF`** wired directly to `downloadDiagnosticReportPdf(report)` (replacing `Printer` icon with `FileDown` / `Download`), eliminating modal print dialogs across both click and voice workflows.

### Phase 4: Unified Workspace Chrome Control & Silent Context Enrichment
- **[`platform/frontend/src/components/TopCorridorPill.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/TopCorridorPill.tsx):**
  - Support controlled `isInfoOpen` + `onSetInfoOpen` props from `App.tsx` (auto-closing dropdown menu when `(i)` opens, and auto-closing `(i)` when returning to India Overview).
- **[`platform/frontend/src/App.tsx`](file:///home/deadpool/btp/platform/frontend/src/App.tsx) & [`SpotlightCopilot.tsx`](file:///home/deadpool/btp/platform/frontend/src/components/SpotlightCopilot.tsx):**
  - Add `isCalloutVisible` state (`true` whenever a corridor is selected, pixel clicked, or `inspectLocation` runs; `false` when `controlWorkspace({ pixel_callout: "close" })` or callout `×` is triggered) while keeping `payload` alive in memory until corridor exit so Gemini never loses corridor telemetry when the callout is tucked away.
  - Track `latestReportRef` per active corridor (resetting when `activeFlightlineId` changes to enforce strict single-corridor isolation!) so `controlWorkspace({ diagnostic_report_panel: "open" })` and `exportDiagnosticReport` always act strictly on the active corridor's report.
  - Expose imperative/callback hooks between `App.tsx` and `SpotlightCopilot.tsx` for `chat_thread` (`expand`, `collapse`, `clear`, `dismiss_bubble`), `voice_audio` (`mute`, `unmute`), and `exportDiagnosticReport` (`pdf`, `markdown`, `copy_markdown`), rendering crisp tool badges (`Camera → Tilt 45°`, `Pin → 2100 nm`, `UI → Sensor Info`, `Export → PDF`) and smoky-glass toasts.
  - Include compact UI & camera state (`Pitch`, `Bearing`, `Callout`, `Tab`, `Pin`, `ReportOpen`, `SensorInfo`) inside `serializeSilentContext` in `SpotlightCopilot.tsx` and `serializeTelemetryContext` in `copilot.ts`.

### Phase 5: Worker Relay, SSE Parity & Deterministic Fallback Coverage
- **[`platform/worker/src/ai/copilot.ts`](file:///home/deadpool/btp/platform/worker/src/ai/copilot.ts):**
  - Register `controlWorkspace` and `exportDiagnosticReport` alongside expanded `navigateMap` and `inspectLocation` in `WEBGIS_TOOL_DECLARATIONS`.
  - Extend `inferFallbackToolCalls()` so pre-key / Workers AI fallback mode also handles deterministic natural-language commands for 3D camera (`"tilt"`, `"rotate"`, `"pan north/south/east/west"`, `"reset north"`, `"recenter"`), wavelength pins (`"2100 nm"`, `"680 nm"`, `"red-edge"`, `"970 nm"`, `"2200 nm"`), panel controls (`"sensor info"`, `"close callout"`, `"close report"`, `"clear chat"`, `"mute"`), and direct exports (`"download pdf"`, `"download markdown"`, `"copy report"`).

---

## 6. Verification & Automated Test Matrix

1. **Worker & Tool Schema Unit Tests ([`platform/worker/test/copilot.test.ts`](file:///home/deadpool/btp/platform/worker/test/copilot.test.ts)):**
   - Verify `buildGeminiLiveSetupMessage()` keeps `automaticActivityDetection.disabled === true` and exposes all 7 tools (`queryPlatformCatalog`, `navigateMap`, `setMapLayer`, `inspectLocation`, `controlWorkspace`, `renderDiagnosticReport`, `exportDiagnosticReport`).
   - Verify `inferFallbackToolCalls()` and system prompt instructions enforce strict single-corridor grounding, proactive tab/wavelength co-choreography, unbounded pan/pitch/bearing extraction, workspace panel actions, and report export calls.
2. **Direct PDF Generator & Frontend Build Verification:**
   - Add unit tests verifying `buildDiagnosticReportPdfBytes()` outputs valid `%PDF-1.4` header, balanced `xref` / `%%EOF` trailer, Roman-transliterated text (0% Devanagari), and multi-page pagination without throwing on long 5-section reports.
   - Run full TypeScript & bundle verification (`npm test` in `platform/worker` and `npm run build` in `platform/frontend`).
3. **End-to-End Zero-Click Voice Walkthrough Verification:**
   - Starting from India Overview using **only `Hold-Spacebar`**:
     1. Query national coverage (`queryPlatformCatalog`) → Fly into a corridor (`navigateMap`) → Open `(i)` sensor metadata (`controlWorkspace`) → Close `(i)` popover.
     2. Ask about SWIR cellulose residue → Verify proactive switch to `Spectrum` tab, `Continuum (R')` overlay, and sticky pointer locked onto `2100 nm` with $R$ & $D$ readout.
     3. Ask about FCLS sub-pixel fractions → Verify proactive switch to `Sub-Pixel Mix` tab.
     4. Pan east, tilt to `45°`, rotate bearing `30°`, switch to Satellite + `NDRE` layer → Hide right callout to inspect unobstructed 3D terrain → Reset North & re-center swath.
     5. Generate full diagnostic report → Directly download `.pdf` and `.md` by voice with zero modal print dialog and uninterrupted 24 kHz voice playback → Close left report panel by voice and confirm automatic swath re-centering → Fly to a second corridor and verify clean top-down (`pitch: 0, bearing: 0`) reset and strict single-corridor metric isolation.
