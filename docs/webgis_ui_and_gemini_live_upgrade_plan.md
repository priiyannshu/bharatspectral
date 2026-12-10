# BharatSpectral WebGIS — Minimalist UI/UX & Gemini Live Bilingual Voice Upgrade Plan

## Executive Summary

This specification defines the complete UI/UX overhaul and **Gemini Live API** bidirectional voice architecture for the **BharatSpectral WebGIS Platform** (`platform/frontend` and `platform/worker`).

While preserving BharatSpectral's deterministic physical spectroscopy engine (425-band reflectance slicing, convex-hull continuum removal, active-set FCLS subpixel unmixing, narrowband indices, and SAM matching), this upgrade transforms the interface from a panel-heavy developer dashboard into a **90%+ open-canvas, VisionOS/Linear-inspired smoky neutral glass workstation** featuring:

1. **India-to-Parcel Spatial Journey:** Launches at a full India overview with glowing corridor beacons instead of pre-zoomed panels; flying into a corridor spotlights the calibrated swath without opening any pixel inspector until a parcel is clicked.
2. **Ultra-Compact Peripheral Map Pills:** Replaces the permanently open `320px` left dock and colliding top-right controls with slim smoky-glass corner pills, custom zoom/compass controls, a live cursor `[Lat, Lon]` readout, and dynamic scientific colorbars for `NDRE` and `NDTI`.
3. **Apple Maps–Style Geo-Tethered 3-Tab Callout:** Replaces the `640px × 560px` bottom-right stacked HUD (`SpectralCurveDock` + `TelemetryHUD`) with a strictly geo-tethered, auto-flipping compact callout (`Spectrum` | `Sub-Pixel Mix` | `Indices & Absorption`) displaying pure scientific numbers and sleek pill toggles.
4. **Spotlight/Siri Bottom-Center Voice & Chat Bar:** Replaces `CopilotDrawer`, removes the `"Run Specialist Diagnostic"` button, eliminates the 3 rigid persona tabs (`Farmer` / `Agronomist` / `Admin`), and removes all unsolicited auto-responses. Users simply talk or type who they are and what they want to know, or ask for an inline **Dual-Modality Diagnostic Report Card** on demand.
5. **Backend-Isolated Gemini Live Push-to-Talk Voice (English & Roman Hinglish):** Scaffolds a zero-frontend-secret Cloudflare Worker WebSocket relay (`/api/copilot/live-ws`) using manual turn control (`activityStart` / `activityEnd` on Hold-Mic or Hold-`Spacebar`), full WebGIS client tool-calling, graceful pre-key Workers AI fallback, and a two-layer **strictly Roman-script Hinglish** guarantee (zero Devanagari anywhere in the UI).

---

## 1. Visual Design System: Smoky Neutral Glass

### 1.1 Aesthetic Philosophy
All UI chrome dials back cyan borders and glowing accents so **Earth Observation rasters, NDRE/NDTI colorbars, FCLS material fractions, and the continuous reflectance curve** remain the sole chromatic focal points.

| Token | Value | Usage |
|---|---|---|
| `--bg-canvas` | `#08090c` | Root viewport & MapLibre unloaded background |
| `--glass-surface` | `rgba(18, 19, 23, 0.78)` | Primary floating pills, Spotlight bar, and geo-callout |
| `--glass-surface-elevated` | `rgba(26, 28, 34, 0.86)` | Active segmented pill thumb, hover chips, tooltips |
| `--glass-blur` | `blur(20px) saturate(160%)` | Backdrop filter across all floating chrome |
| `--border-hairline` | `rgba(255, 255, 255, 0.09)` | `1px` outer border on all cards and pills |
| `--border-highlight` | `rgba(255, 255, 255, 0.16)` | Active focus / hover hairline border |
| `--text-primary` | `#f4f4f6` | Headings, active tab labels, primary values |
| `--text-secondary` | `#a1a1aa` | Field labels, secondary metadata |
| `--text-muted` | `#71717a` | Units, subtle keyboard hints (`Hold Space`) |
| `--accent-chrome` | `#e4e4e7` | Neutral active button/pill indicator (replaces `#00d2ff` chrome) |
| `--accent-spectrum` | `#00d2ff` | Reserved strictly for the spectral reflectance curve & parcel reticle |

### 1.2 Typography
* **UI Sans:** `"Inter"`, `-apple-system`, `BlinkMacSystemFont`, sans-serif (`font-feature-settings: "cv02", "cv03", "cv04"`).
* **Scientific Numerics:** `"JetBrains Mono"`, `ui-monospace`, monospace with `font-variant-numeric: tabular-nums` so coordinates, wavelengths, and 3-decimal physical metrics never jitter during live cursor tracking.

---

## 2. Viewport Layout & Spatial Choreography

### 2.1 Master Screen Wireframe (Desktop / Laptop `>= 640px`)

```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│  [● BHARATSPECTRAL │ Vidarbha Cotton ▾ │ ← India │ ⓘ]        [Dark | Sat │ + │ − │ 🧭]  │
│  [RGB | CIR | NDRE | NDTI │ 85% ◐]                                                       │
│  [NDRE  0.05 ▓▓▓▓▓▓▓▓▓▓▓▓ 0.55]  (visible only in NDRE/NDTI)                             │
│                                                                                          │
│                                                                                          │
│                     ┌──────────────────────────────────────────┐                         │
│                     │ Vidarbha Cotton • 20.7512°N, 78.6014°E × │                         │
│                     │ AVIRIS-NG • 425 Bands • 4.8m GSD         │                         │
│                     ├──────────────────────────────────────────┤                         │
│                     │ [ Spectrum ]  Sub-Pixel Mix   Indices    │                         │
│                     │  ┌────────────────────────────────────┐  │                         │
│                     │  │   425-Band Reflectance Canvas      │  │                         │
│                     │  └────────────────────────────────────┘  │                         │
│                     │  (Hull Rc)  (Continuum R')  (Ref Curves) │                         │
│                     └────────────────────┬─────────────────────┘                         │
│                                          ▼                                               │
│                                         (┼)  <-- Parcel Reticle (Geo-Tethered)           │
│                                                                                          │
│                                                                                          │
│                         (Diagnostic report)  (Is khet ka status?)                        │
│  [ 2 km ─── │ 20.7489°N, 78.6102°E ]   [ 🎙️ Hold │ Ask or hold Space...      │ 🔊 │ ↑ ]  │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.2 State-by-State Spatial Choreography

1. **Initial Load (`viewState = "india_overview"`):**
   * Map initializes framing all of India (`center: [78.96, 21.5]`, `zoom: 4.6`) with subtle national (`india.geojson`) and state (`states.geojson`) vector lines.
   * Each flightline in `flightlines_manifest.geojson` renders a pulsing beacon marker + subtle footprint polygon.
   * **Zero** spectroscopy callouts are open. Top-left shows `[● BHARATSPECTRAL │ Select Corridor ▾]`. The contextual Band Mode pill is hidden. Bottom-center shows the calm idle Spotlight bar.
2. **Corridor Fly-In (`viewState = "corridor_active"`, `selectedCoord = null`):**
   * Triggered by clicking a corridor beacon on the map, selecting a corridor from the top-left pill, or commanding the Copilot (`"Fly to Punjab Ludhiana"`).
   * Camera smoothly flies to the corridor (`zoom: 12.2`).
   * **Subtle Spotlight Framing:** An inverted dim-mask polygon layer (`fill-color: #000000`, `fill-opacity: 0.28` outside the active corridor's `corridor_corners_lonlat` / `bbox`) gently spotlights the calibrated hyperspectral swath while keeping surrounding geography legible.
   * Top-left pill reveals the `← India` back chip and `ⓘ` sensor popover chip; directly below it, the **Corridor Layer Pill** fades in (`RGB | CIR | NDRE | NDTI` + Opacity + conditional `NDRE`/`NDTI` scientific colorbar).
   * **No pixel is auto-sampled**—the raster remains unobstructed until the user clicks a parcel (or asks the Copilot to sample one).
3. **Parcel Inspection (`selectedCoord != null`):**
   * Clicking inside a corridor places the cyan crosshair reticle at `[lon, lat]`, **auto-collapses** the Spotlight chat thread down to its slim bottom bar (preserving history and any ongoing voice playback), gently eases the map camera if needed for edge clearance, and opens the **Geo-Tethered 3-Tab Callout** anchored directly to the reticle.
   * Clicking outside any calibrated swath (or on a `422` nodata margin) displays a non-intrusive bottom-left/top-center smoky-glass toast (`"Outside calibrated HSI swath"`).
4. **Responsive Fallback (`< 640px` Mobile / Narrow Viewports):**
   * When `window.innerWidth < 640`, `GeoPixelCallout` switches cleanly from a floating 400px stem popover to a compact bottom card docked above the Spotlight bar (`max-h-[44vh]`), preventing horizontal viewport clipping while keeping touch Push-to-Talk accessible.

---

## 3. Component Specifications (Frontend Refactoring Map)

### 3.1 File-Level Component Architecture

```text
platform/frontend/src/
├── App.tsx                                 # Orchestrates India -> Corridor -> Parcel & Copilot tool bridge
├── index.css                               # Smoky neutral glass tokens, animations, custom scrollbars
├── components/
│   ├── MapCanvas.tsx                       # MapLibre engine, India beacons, swath spotlight mask, cursor coords
│   ├── TopCorridorPill.tsx                 # Replaces FlightlineDock: slim brand + corridor switcher + India back chip
│   ├── CorridorLayerPill.tsx               # Contextual RGB/CIR/NDRE/NDTI modes, opacity & dynamic colorbars
│   ├── MapControlsPill.tsx                 # Replaces BasemapToggle + default NavigationControl (zero collision)
│   ├── GeoPixelCallout.tsx                 # Replaces SpectralCurveDock + TelemetryHUD: geo-tethered 3-tab callout
│   ├── SpectralCanvas.tsx                  # Pure high-DPI HTML5 canvas curve + pill toggles (Hull / R' / Refs)
│   ├── SpotlightCopilot.tsx                # Replaces CopilotDrawer: bottom-center PTT voice + multi-turn chat bar
│   └── DiagnosticReportCard.tsx            # Inline structured report card with Copy Markdown & Download/Print
├── lib/
│   ├── api.ts                              # Manifest, spectrum, status, and multi-turn SSE chat client
│   ├── chart_utils.ts                      # Refined canvas curve renderer
│   ├── gemini_live_client.ts               # WebSocket client for /api/copilot/live-ws (PTT, audio, tools)
│   ├── audio_engine.ts                     # AudioWorklet 16kHz PCM mic capture + gapless 24kHz PCM playback + RMS
│   ├── hinglish_transliterate.ts           # Deterministic Devanagari -> Roman Hinglish streaming filter
│   └── colorbars.ts                        # Exact gradient stops & numeric ticks for NDRE and NDTI legends
└── types/
    ├── spectroscopy.ts                     # Core geospatial & physical telemetry types
    └── copilot.ts                          # Multi-turn messages, WebGIS tool calls, report schema, live voice states
```

*(Deprecated components to delete cleanly during implementation: `FlightlineDock.tsx`, `BasemapToggle.tsx`, `SpectralCurveDock.tsx`, `TelemetryHUD.tsx`, `CopilotDrawer.tsx`.)*

---

### 3.2 Peripheral Map Pills & Legends

1. **`TopCorridorPill.tsx` (`top-4 left-4 z-20`):**
   * Single horizontal smoky-glass pill (`h-10`).
   * Displays subtle pulsing emerald status dot + `BHARATSPECTRAL` + vertical hairline divider + custom corridor selector (`India Overview` + all manifest flightlines).
   * When a corridor is active: renders `← India` quick-reset chip and an `ⓘ` icon button opening a compact floating metadata card (`Sensor`, `GSD`, `Valid/Total Bands`, `Wavelength Span`, `Agro-Ecological Zone`).
2. **`CorridorLayerPill.tsx` (`top-16 left-4 z-20`, rendered only when `activeFlightlineId !== null`):**
   * Row 1: Segmented pill toggle for `RGB` (`1`), `CIR` (`2`), `NDRE` (`3`), `NDTI` (`4`) + compact opacity scrubber (`0–100%`).
   * Row 2 (conditional when `bandMode === "ndre"` or `"ndti"`): Smoothly expands a `28px`-tall **Scientific Colorbar Strip** matching the exact colormap LUT used by `cog_builder.py` / `prepare_r2_tiles.py`:
     * **`NDRE` (Canopy Nitrogen / Red-Edge):** Continuous gradient bar with crisp `JetBrains Mono` ticks (`0.05` · `0.20` · `0.35` · `0.55`).
     * **`NDTI` (Cellulose / Dry Residue):** Continuous gradient bar with ticks (`0.00` · `0.12` · `0.24` · `0.36`).
3. **`MapControlsPill.tsx` (`top-4 right-4 z-20`):**
   * MapLibre's built-in `NavigationControl` is removed.
   * Houses a unified smoky-glass bar containing the `Dark` | `Satellite` segmented switch alongside custom `ZoomIn` (`+`), `ZoomOut` (`−`), and `Compass` (rotates dynamically with map bearing; resets bearing/pitch on click) buttons.
4. **Bottom-Left Scale & Live Cursor Readout (`bottom-4 left-4 z-10`):**
   * Pairs the dark-styled metric `ScaleControl` inline with a live `JetBrains Mono` coordinate badge (`20.7512°N, 78.6014°E`) updated via `map.on("mousemove")` without triggering React root re-renders (ref-driven DOM text update or lightweight isolated state).

---

### 3.3 Apple Maps–Style Geo-Tethered 3-Tab Callout (`GeoPixelCallout.tsx`)

#### Positioning & Tether Physics
* **Fixed Compact Geometry:** `width: 404px`, interior body height `~236px` (total height `~312px`), keeping a stable footprint across tab switches.
* **60fps Coordinate Tracking:** Subscribes directly to MapLibre's `move`, `zoom`, `rotate`, `pitch`, and `resize` events, computing `const pt = map.project([coord.lon, coord.lat])` and updating `transform: translate3d(x, y, 0)` directly on the container ref for zero React frame lag.
* **Quadrant Auto-Flip & Safe Viewport Padding:**
  * Defines safe padding `{ top: 108, right: 20, bottom: 96, left: 20 }` so the callout clears top pills and the bottom-center Spotlight bar.
  * Evaluates available space around `pt` in priority order: **Above (`bottom` stem)** → **Below (`top` stem)** → **Right (`left` stem)** → **Left (`right` stem)**, clamping horizontal/vertical anchor offset while pointing a `10px` rotated glass stem diamond cleanly at the cyan reticle.
  * On initial parcel click, if `pt` lies too close to any safe margin edge, dispatches a single smooth `map.easeTo({ panBy, duration: 280 })` so the parcel and its callout sit comfortably inside the frame.

#### Callout Interior (Pure Scientific Numbers & Curve Only)
* **Header:** Flightline short name • `Lat °N, Lon °E` (`tabular-nums`) • sensor pill (`AVIRIS-NG · 425b · 4.8m`) • `×` close button (`Esc` also closes). Zero extra summary/hero badges above the tabs.
* **Segmented Tab Bar:** `Spectrum` | `Sub-Pixel Mix` | `Indices & Absorption`
  1. **Tab 1 — `Spectrum`:**
     * `h-44` (`176px`) high-DPI interactive HTML5 Canvas (`SpectralCanvas.tsx`) with cyan reflectance curve, shaded `H₂O` mask windows (`1350–1450 nm`, `1800–1950 nm`), 5 physical pin markers (`680`, `705`, `970`, `2100`, `2200 nm`), and hover crosshair scrubber (`wavelength nm : reflectance`).
     * Footer bar: **Sleek pill toggles** (`Hull (Rc)` · `Continuum (R')` · `Ref Curves`) replacing raw HTML checkboxes.
  2. **Tab 2 — `Sub-Pixel Mix`:**
     * Horizontal stacked abundance bar (`h-3`, rounded, exact 100% Hamilton largest-remainder apportionment).
     * Clean 2-column raw numerical table (`tabular-nums`, zero qualitative status labels):
       * `Healthy Canopy (%)`, `Stressed Canopy (%)`, `Exposed Soil (%)`, `Dry Residue (%)`, `Standing Water (%)`, `Photometric Shade (%)`, `FCLS Residual RMSE`.
     * Bottom row: `SAM Top Match` (`label`, `confidence_pct%`, `spectral_angle_rad rad`).
  3. **Tab 3 — `Indices & Absorption`:**
     * **Strictly raw scientific numbers** (zero `Low`/`Optimal`/`High` badges):
       * *Narrowband Indices (5-column compact row):* `NDRE`, `PRI`, `WBI`, `NDTI`, `MTCI` (`toFixed(3)` / `toFixed(2)`).
       * *Continuum Absorption Depths (5 crisp key-value rows):* `680 nm Chl-a Depth (+ AUC)`, `Red-Edge Inflection (nm + Δnm)`, `970 nm H₂O Depth`, `2100 nm Cellulose Depth`, `2200 nm Al-OH Clay Depth`.

---

## 4. Spotlight Voice & Chat Copilot UX (`SpotlightCopilot.tsx`)

### 4.1 Zero Auto-Response, Zero Persona Tabs
* Opening the platform, flying into a corridor, or clicking a parcel **never** triggers an automatic LLM message or voice utterance.
* There are **no** `Farmer` / `Agronomist` / `District Admin` tabs and **no** language selector pills on the bar.
* Users speak or type naturally:
  * They may state their context (*"Main Wardha mein kapas ka kisan hoon, kya khad dalna chahiye?"* or *"I'm an agronomist reviewing red-edge shift and smectite clay hydration here"*), and the Copilot dynamically tailors its depth, units, and recommendations.
  * Or they can ask direct questions, command map actions, or ask for a complete diagnostic report.

### 4.2 Spotlight Bar Anatomy (`bottom-5 left-1/2 -translate-x-1/2 z-30`)
* **Dimensions:** `w-[540px] max-w-[calc(100vw-24px)]`, height `52px` in collapsed bar state.
* **Controls (Left → Right):**
  1. **Push-to-Talk Mic Button (`🎙️`):**
     * Activated by **pointer/touch press-and-hold** on the mic button OR **holding `Spacebar`** (whenever active focus is not inside `<input>`, `<textarea>`, `<select>`, or `[contenteditable]`, preventing accidental browser scroll via `e.preventDefault()`).
     * While held: morphs into an active recording pill with a reactive 24-bar **HTML5 Canvas waveform** driven by real-time mic RMS energy + live streaming user speech caption directly inside the bar.
     * Releasing immediately ends the user's audio turn (`activityEnd`) and triggers the model's response.
  2. **Text Input / Live Caption Slot:**
     * Placeholder: `"Ask anything, or hold Space to talk..."`.
     * Displays a subtle coordinate grounding pill (`20.75°N, 78.60°E`) when a parcel is selected so the user sees that telemetry is silently synced.
  3. **Speaker Mute Toggle (`🔊` / `🔇`):**
     * 1-click mute/unmute for 24kHz voice output (allows voice-in + silent text-out, or instant silence during a meeting).
  4. **Send (`↵`) / Expand-Collapse Thread (`⌄` / `⌃`) Button:**
     * Sends typed text when input is non-empty; toggles the conversation thread visibility when input is empty and history exists (plus a subtle `New / Clear` button inside the expanded thread header).
* **Subtle Disappearing Prompt Chips:**
  * Shown *only* when a parcel is selected, the conversation thread is empty, and the user has not started speaking/typing.
  * Renders 3 whisper-subtle smoky-glass chips floating `8px` above the bar:
    * `Generate diagnostic report`
    * `Explain this reflectance curve`
    * `Is khet ki report batao`
  * Disappears immediately upon first voice or text turn.

### 4.3 Thread Choreography & Dual-Modality Diagnostic Reports
* **Expandable Glass Thread:** Expands smoothly upward above the Spotlight bar (`max-h-[42vh]`, scrollable, smoky glass with `1px` hairline border).
* **Auto-Collapse on Map Click:** Clicking anywhere on the MapLibre canvas to inspect a parcel sets `isThreadExpanded = false` (collapsing back to the `52px` bar) **without** clearing conversation messages or interrupting active 24kHz audio playback. Clicking the Spotlight bar or sending/speaking a new turn re-expands the thread.
* **Dual-Modality Smart Report (`DiagnosticReportCard.tsx`):**
  * Triggered *only* when the user explicitly asks for a report/diagnosis (via voice, text, or idle prompt chip).
  * The model invokes the `renderDiagnosticReport` tool call, rendering a structured inline card inside the thread containing:
    * Parcel header (`Flightline`, `Lat/Lon`, `Sensor`, tailored context badge if user specified who they are, or `"Physical Parcel Diagnostic"`).
    * Concise physical & biochemical sections citing exact telemetry values.
    * Compact key-metrics footer strip + actionable recommendations.
    * **1-Click `Copy Markdown`** and **`Download Report (.md)` / `Print PDF`** actions.
  * **Voice Brevity Rule:** During a voice session, when `renderDiagnosticReport` is invoked, the spoken audio response delivers a crisp **~15–25 second natural executive summary** highlighting the core conclusion and top recommendation—never reading raw 4-decimal index tables aloud verbatim.

---

## 5. Gemini Live API Architecture & Backend Scaffolding

### 5.1 Zero-Frontend-Secret Edge WebSocket Relay

`GEMINI_API_KEY` is **never** placed in frontend `.env` files, client bundles, or browser UI modals. All Gemini communication routes through `platform/worker`.

```text
┌──────────────────────────────┐         ┌───────────────────────────────────┐         ┌────────────────────────────┐
│  Browser (SpotlightCopilot)  │         │ Cloudflare Worker (platform/worker)│         │  Google Gemini Live API    │
│                              │         │ • Secret: env.GEMINI_API_KEY      │         │  BidiGenerateContent (WS)  │
│  • 16kHz PCM AudioWorklet    │  WSS    │ • Route: GET /api/copilot/live-ws │  WSS    │                            │
│  • PTT: activityStart / End  │◄───────►│ • Injects System Prompt & Tools   │◄───────►│  • Native Audio 24kHz Out  │
│  • 24kHz Gapless Audio Queue │         │ • Bidirectional Frame Relay       │         │  • Input/Output ASR Stream │
│  • Roman Hinglish Filter     │         │ • Fallback: /api/copilot/chat SSE │         │  • WebGIS Tool Calling     │
└──────────────────────────────┘         └───────────────────────────────────┘         └────────────────────────────┘
```

#### Worker Environment Configuration (`platform/worker/src/types.ts` & `.dev.vars`)
```ts
export interface WorkerEnv {
  CUBES_BUCKET?: R2Bucket;
  AI?: any;
  GEMINI_API_KEY?: string;       // Provisioned via `wrangler secret put GEMINI_API_KEY` or `.dev.vars`
  GEMINI_LIVE_MODEL?: string;    // Optional override; defaults to "models/gemini-2.5-flash-native-audio-preview-12-2025"
  GEMINI_TEXT_MODEL?: string;    // Optional override; defaults to "gemini-2.5-flash"
}
```
*(Bringing voice online later requires literally **one** command on the backend: `npx wrangler secret put GEMINI_API_KEY`, with zero code modifications.)*

### 5.2 Worker Copilot Endpoints

1. **`GET /api/copilot/status`**:
   * Returns `{ liveVoiceConfigured: Boolean(env.GEMINI_API_KEY), textEngine: env.GEMINI_API_KEY ? "gemini" : "workers-ai" }`.
   * Never exposes key contents. Allows the frontend to decide whether holding Push-to-Talk opens `/api/copilot/live-ws` or displays the subtle toast: `"Live Voice ready — set GEMINI_API_KEY on Worker to activate speech"`.
2. **`GET /api/copilot/live-ws` (`Upgrade: websocket`)**:
   * Validates `Upgrade: websocket`; returns `503` JSON if `env.GEMINI_API_KEY` is not yet set.
   * Opens an outbound WebSocket from the Cloudflare Worker isolate to:
     `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${env.GEMINI_API_KEY}`
   * Immediately dispatches the server-authoritative **`BidiGenerateContentSetup`** message (Section 5.3) before piping client ↔ upstream frames via a `WebSocketPair`.
   * Strips or blocks any raw client attempt to override `setup` so system grounding and tool schemas remain tamper-proof.
3. **`POST /api/copilot/chat` (Upgraded Multi-Turn Conversational & Tool-Calling SSE)**:
   * Accepts `{ messages: ChatTurn[], mapContext: MapContextSnapshot, telemetry: DiagnosticPayload | null }` (removing the mandatory `role: "farmer" | "agronomist" | "admin"` constraint!).
   * **When `env.GEMINI_API_KEY` is present:** Streams multi-turn responses (including WebGIS tool calls and `renderDiagnosticReport`) using Gemini (`GEMINI_TEXT_MODEL`) so text and voice share identical intelligence.
   * **Before `env.GEMINI_API_KEY` is added (or on fallback):** Streams multi-turn responses and structured tool calls via Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`), falling back to deterministic physics synthesis only if Workers AI is unreachable.

### 5.3 Gemini Live Session Setup & Push-to-Talk Protocol

#### Authoritative Setup Frame (Sent by Worker on Upstream WS Open)
```json
{
  "setup": {
    "model": "models/gemini-2.5-flash-native-audio-preview-12-2025",
    "generationConfig": {
      "responseModalities": ["AUDIO"],
      "temperature": 0.25
    },
    "realtimeInputConfig": {
      "automaticActivityDetection": {
        "disabled": true
      }
    },
    "inputAudioTranscription": {},
    "outputAudioTranscription": {},
    "systemInstruction": {
      "parts": [{ "text": "<BHARATSPECTRAL_UNIFIED_BILINGUAL_SYSTEM_PROMPT>" }]
    },
    "tools": [
      { "functionDeclarations": [ /* navigateMap, setMapLayer, inspectLocation, renderDiagnosticReport */ ] }
    ]
  }
}
```

#### Push-to-Talk Turn Lifecycle (`gemini_live_client.ts` + `audio_engine.ts`)
1. **Lazy Persistent Session:** WebSocket connects on first Push-to-Talk press (or reconnects transparently if idle-closed by Google after timeout) and stays warm across consecutive turns for sub-300ms response latency.
2. **Silent Context Sync (`syncContextSilently`):**
   * Whenever the user clicks a new parcel or changes corridor/layer, `App.tsx` updates a `latestContextRef` **without** sending anything that triggers generation (`turnComplete: false`).
   * At the moment the user initiates a voice press (or sends a typed message over the live session), if `contextVersion` changed since the last turn, the client injects a silent context frame first:
     ```json
     {
       "clientContent": {
         "turns": [
           {
             "role": "user",
             "parts": [{ "text": "[SILENT_TELEMETRY_CONTEXT_UPDATE]\n<serialized map view + full physical DiagnosticPayload>" }]
           }
         ],
         "turnComplete": false
       }
     }
     ```
3. **Press & Hold (`onPushToTalkStart`):**
   * Immediately flushes any queued 24kHz playback buffers (`audioEngine.stopPlayback()`) for instant push-to-interrupt.
   * Sends `{ "realtimeInput": { "activityStart": {} } }`.
   * Streams 40–60ms chunks of downsampled **16-bit signed PCM (`16000 Hz`, mono, little-endian)** via `{ "realtimeInput": { "audio": { "mimeType": "audio/pcm;rate=16000", "data": "<base64>" } } }`.
4. **Release (`onPushToTalkEnd`):**
   * Sends `{ "realtimeInput": { "activityEnd": {} } }`.
   * Receives `serverContent.modelTurn.parts[].inlineData` (`audio/pcm;rate=24000`), scheduling gapless Float32 buffers on `AudioContext({ sampleRate: 24000 })` (muted cleanly via `GainNode` when Speaker Mute is toggled on).
   * Streams `serverContent.inputTranscription.text` and `serverContent.outputTranscription.text` through `transliterateToRomanHinglish()` directly into the live Spotlight UI.

---

## 6. Strictly Roman-Script Hinglish Pipeline (Zero Devanagari Guarantee)

To enforce the strict rule that **no Devanagari Unicode (`\u0900–\u097F`) ever renders anywhere in chat bubbles, live voice transcripts, or diagnostic reports**, we implement a dual-layer architecture:

### Layer 1: System Prompt Language & Script Directive
* **Language Auto-Mirroring (Zero UI Toggle):**
  * If the user speaks/types in **English**, respond in crisp, natural **English**.
  * If the user speaks/types in **Hindi or Hinglish**, speak natural conversational Hindi/Hinglish (keeping familiar agronomic/scientific terms like *nitrogen*, *moisture*, *chlorophyll*, *stubble*, *NDRE* accessible rather than overly formal Sanskritized Hindi) and write **100% of text and tool arguments in Roman-script Hinglish (Latin alphabet only)**.
* **Physical Grounding Mandate:** Never invent telemetry values; always cite exact measurements from the active `DiagnosticPayload` (or state clearly if no parcel has been clicked yet and offer to sample one via `inspectLocation`).

### Layer 2: Deterministic Streaming Devanagari → Roman Hinglish Filter (`src/lib/hinglish_transliterate.ts`)
Because Gemini Live's `inputAudioTranscription` and `outputAudioTranscription` come from Google's automated speech-to-text sidecar—which ignores LLM system prompts and emits Devanagari characters when transcribing spoken Hindi audio—every incoming transcript string is passed through `ensureRomanScript(text)`:

1. **Fast Path:** If `!/[\u0900-\u097F]/.test(text)`, returns `text` untouched in $O(1)$.
2. **Conversational Hindi Phonetic Mapping (with Schwa-Deletion):**
   * Maps Devanagari independent vowels (`अ→a`, `आ→aa`, `इ→i`, `ई→ee`, `उ→u`, `ऊ→oo`, `ए→e`, `ऐ→ai`, `ओ→o`, `औ→au`), consonants + nukta variants (`क→k`, `ख→kh`, `ग→g`, `ज़→z`, `ड़→r`, `फ़→f`, etc.), vowel matras, anusvara/chandrabindu (`ं/ँ → n/m` contextually, e.g., `में → mein`, `हैं → hain`), and virama (`्`) conjunct clusters.
   * Applies standard Hindi word-final schwa deletion (so `खेत` → `khet` instead of `kheta`, `कम` → `kam` instead of `kama`, `पानी` → `paani`, `रिपोर्ट` → `report`).
3. **Result:** Even live word-by-word voice ASR captions stream onto the Spotlight bar in clean, readable Roman Hinglish with **0% Devanagari leakage**.

---

## 7. Bidirectional WebGIS Tool-Calling Specification

Both Gemini Live (`/api/copilot/live-ws` `toolCall` / `toolResponse`) and REST SSE (`/api/copilot/chat`) expose four unified client tools executed by `App.tsx`:

| Tool Name | Arguments Schema | Platform Action Executed |
|---|---|---|
| `navigateMap` | `{ target: "india_overview" \| string }` | Flies smoothly to full India overview (clearing corridor spotlight) or into any matched flightline ID (`vidarbha_wardha_cotton`, `punjab_ludhiana_residue`, `gujarat_anand_canopy`, `godavari_delta_wetland`). |
| `setMapLayer` | `{ band_mode?: "rgb" \| "cir" \| "ndre" \| "ndti", opacity?: number, basemap?: "dark" \| "satellite" }` | Switches raster rendering mode (revealing NDRE/NDTI colorbar automatically), adjusts layer opacity (`0.0–1.0`), or toggles dark/satellite basemap. |
| `inspectLocation` | `{ lat?: number, lon?: number, use_corridor_center?: boolean, active_tab?: "spectrum" \| "mix" \| "indices", overlays?: { hull?: boolean, continuum?: boolean, refs?: boolean } }` | Samples `[lat, lon]` (or active corridor center if `use_corridor_center: true`), fetches `/api/spectrum` telemetry, opens `GeoPixelCallout` on the requested tab, toggles curve overlays, and returns the fresh `DiagnosticPayload` directly in `toolResponse` so Gemini can immediately answer using real physics! |
| `renderDiagnosticReport` | `{ title: string, context_badge: string, executive_summary: string, sections: Array<{ heading: string, items: string[] }>, recommendations: string[] }` | Appends a structured `DiagnosticReportCard` (Roman Hinglish or English) with `Copy Markdown` and `Download .md / Print` buttons into the Spotlight thread while Gemini speaks a concise ~20s audio summary. |

> **Chained Voice Inspection Flow Example:**
> User holds `Spacebar` at the India overview and says: *"Punjab Ludhiana le chalo, NDTI on karo, aur beech wale khet ka stubble check karke batao."*
> Gemini calls `navigateMap({ target: "punjab_ludhiana_residue" })` + `setMapLayer({ band_mode: "ndti" })` + `inspectLocation({ use_corridor_center: true, active_tab: "mix" })` → frontend flies to Ludhiana, activates NDTI + colorbar, fetches the real R2 pixel spectrum, returns the exact FCLS `dry_residue_fraction` and `2100nm` cellulose depth in `toolResponse`, and Gemini speaks back the grounded answer in natural Hinglish!

---

## 8. Phased Implementation Roadmap & Verification Gates

### Phase 1: Smoky Neutral Glass System, India Overview & Peripheral Map Pills
* **Scope:**
  * Overhaul `index.css` with VisionOS/Linear smoky neutral glass variables and `tabular-nums` typography.
  * Update `MapCanvas.tsx` to launch at India Overview (`zoom: 4.6`), render corridor beacons, draw the subtle active-corridor spotlight mask, remove default MapLibre `NavigationControl`, and emit live cursor coordinates to the bottom-left scale bar HUD.
  * Build `TopCorridorPill.tsx`, `CorridorLayerPill.tsx` (with `colorbars.ts` dynamic `NDRE` & `NDTI` legends), and `MapControlsPill.tsx`.
  * Remove `FlightlineDock.tsx` and `BasemapToggle.tsx`.
* **Verification Gate:** `tsc && vite build` passes cleanly; initial load shows 90%+ open India map with zero open HUD cards, zero top-right control overlap, smooth beacon → corridor fly-in, `← India` reset, and accurate NDRE/NDTI colorbars.

### Phase 2: Geo-Tethered Apple Maps 3-Tab Callout (`GeoPixelCallout.tsx`)
* **Scope:**
  * Build `GeoPixelCallout.tsx` and `SpectralCanvas.tsx` with 60fps `map.project` tracking, quadrant auto-flip + pointer stem, edge-clearance camera ease, `<640px` mobile bottom-card fallback, sleek pill toggles (`Hull`, `Continuum`, `Refs`), and strictly raw scientific numeric layouts across `Spectrum`, `Sub-Pixel Mix`, and `Indices & Absorption`.
  * Add gentle smoky-glass toast on out-of-swath / `422` nodata clicks.
  * Remove `SpectralCurveDock.tsx` and `TelemetryHUD.tsx`.
* **Verification Gate:** Clicking parcels near any viewport edge smoothly eases the map and flips the callout stem so it never collides with top pills or bottom Spotlight bar; `Esc` or `×` returns to pure map; zero qualitative tags appear in scientific tabs.

### Phase 3: Worker Backend — Multi-Turn Copilot, Tool Schemas & Gemini Live WS Relay
* **Scope:**
  * Refactor `platform/worker/src/ai/copilot.ts` and `platform/worker/src/index.ts`:
    * Remove mandatory 3-role validation (`farmer`/`agronomist`/`admin`); support multi-turn `messages[]` + optional `telemetry` + `mapContext` + WebGIS tool calls + Roman Hinglish system rules.
    * Add `GET /api/copilot/status` and `GET /api/copilot/live-ws` Cloudflare Worker WebSocket relay using `env.GEMINI_API_KEY` (with `.dev.vars.example` documenting `GEMINI_API_KEY`).
    * Preserve seamless Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) + deterministic physics fallback when `GEMINI_API_KEY` is unset.
  * Add unit & integration tests in `platform/worker/test/` covering multi-turn chat validation, `/api/copilot/status`, WebSocket 503 pre-key guard, and Roman Hinglish prompt rules.
* **Verification Gate:** `vitest run` passes 100% in `platform/worker`.

### Phase 4: Spotlight Bar, Push-to-Talk Audio Engine & Roman Hinglish Transliterator
* **Scope:**
  * Implement `hinglish_transliterate.ts` (with unit tests verifying zero `[\u0900-\u097F]` characters across Hindi sentences and schwa-deletion edge cases).
  * Implement `audio_engine.ts` (`AudioWorklet` 16kHz PCM encoder, RMS waveform analyzer, gapless 24kHz PCM player with instant interrupt & mute gain node) and `gemini_live_client.ts` (manual `activityStart`/`activityEnd` PTT lifecycle, silent context updates, and `toolCall` execution bridge).
  * Build `SpotlightCopilot.tsx` and `DiagnosticReportCard.tsx` (Hold-Mic + Hold-`Spacebar` PTT, reactive waveform, disappearing idle prompt chips, auto-collapse on map click, Copy Markdown & Download `.md` / Print report actions).
  * Remove `CopilotDrawer.tsx`.
* **Verification Gate:** Full frontend `tsc && vite build` + worker `vitest` suite pass; pre-key multi-turn chat, WebGIS tool calls, report card export, map-click thread auto-collapse, and PTT pre-key toast work out-of-the-box; plugging `GEMINI_API_KEY` into Worker `.dev.vars` / `wrangler secret` activates bidirectional Push-to-Talk Live Voice immediately with zero code edits.
