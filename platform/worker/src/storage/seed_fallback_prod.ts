/**
 * seed_fallback_prod.ts - Zero-bundle production stub (replaces 4.73 MB static seed JSONs).
 * Production Cloudflare Workers read real hyperspectral cubes and libraries directly from R2.
 */

export function getSeedManifest(): any | null {
  return null;
}

export function getSeedEndmembers(): any | null {
  return null;
}

export function getSeedFlightlineCube(_flightlineId: string): any | null {
  return null;
}
