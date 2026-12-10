/**
 * corridor_names.ts - Clean, human-readable corridor location names
 * Strips redundant sensor/product suffixes ("EMIT L2A ... Corridor (285-Band)")
 * so map beacons and pills display only clean location names.
 */

export function formatCorridorName(rawName: string): string {
  if (!rawName) return "";
  let clean = rawName
    // Strip "EMIT L2A ... (285-Band)" suffix
    .replace(/\s+EMIT\s+L2A\b.*$/i, "")
    // Strip trailing "(285-Band)" / "(425-Band)"
    .replace(/\s*\(\d+-Band\)\s*$/i, "")
    // Strip trailing "Corridor"
    .replace(/\s+Corridor\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return clean || rawName;
}

/**
 * Extra-compact location label for India Overview beacon pills.
 */
export function formatBeaconLabel(rawName: string): string {
  const clean = formatCorridorName(rawName);
  // Trim long parenthetical sub-details on overview beacons so labels stay crisp
  const compact = clean.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
  return compact || clean;
}
