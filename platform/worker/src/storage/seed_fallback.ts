/**
 * seed_fallback.ts - Static seed fallback for local Vitest tests and offline dev.
 * Replaced at Wrangler bundle time via `@seed-fallback` alias -> `seed_fallback_prod.ts`.
 */

import manifestData from "../../../data_seed/flightlines_manifest.json";
import endmembersData from "../../../data_seed/endmembers_india.json";
import vidarbhaData from "../../../data_seed/flightlines/vidarbha_wardha_cotton.json";
import punjabData from "../../../data_seed/flightlines/punjab_ludhiana_residue.json";
import anandData from "../../../data_seed/flightlines/gujarat_anand_canopy.json";
import godavariData from "../../../data_seed/flightlines/godavari_delta_wetland.json";

export function getSeedManifest(): any | null {
  return manifestData;
}

export function getSeedEndmembers(): any | null {
  return endmembersData;
}

export function getSeedFlightlineCube(flightlineId: string): any | null {
  switch (flightlineId) {
    case "vidarbha_wardha_cotton":
      return vidarbhaData;
    case "punjab_ludhiana_residue":
      return punjabData;
    case "gujarat_anand_canopy":
      return anandData;
    case "godavari_delta_wetland":
      return godavariData;
    default:
      return null;
  }
}
