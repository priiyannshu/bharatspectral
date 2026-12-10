/**
 * catalog_query.ts - Deterministic On-Demand Platform Catalog & State/UT Coverage Query Engine
 *
 * Dynamically computes India State (28) & Union Territory (8) coverage, sensor counts,
 * keyword searches, and nearest neighboring corridors directly from the live R2 manifest.
 * Invoked on demand by the Copilot's `queryPlatformCatalog` tool instead of bloating the system prompt.
 */

export interface CatalogCorridorItem {
  id: string;
  name: string;
  sensor: string;
  agro_zone: string;
  gsd_m?: number;
  total_bands?: number;
  center?: [number, number]; // [lon, lat]
  primary_diagnostic?: string;
}

interface AdminRegionDef {
  name: string;
  type: "state" | "ut";
  idPrefixes: string[];
  aliases: string[];
  centroid: [number, number]; // [lon, lat]
}

const INDIA_ADMIN_REGIONS: AdminRegionDef[] = [
  // 28 States
  {
    name: "Andhra Pradesh",
    type: "state",
    idPrefixes: ["ap_", "andhra_", "godavari_"],
    aliases: ["andhra pradesh", "andhra", "rayalaseema", "anantapur", "godavari delta", "godavari"],
    centroid: [79.74, 15.91],
  },
  {
    name: "Arunachal Pradesh",
    type: "state",
    idPrefixes: ["arunachal_", "ar_"],
    aliases: ["arunachal pradesh", "arunachal", "itanagar", "tawang"],
    centroid: [94.73, 28.22],
  },
  {
    name: "Assam",
    type: "state",
    idPrefixes: ["assam_", "as_"],
    aliases: ["assam", "jorhat", "guwahati", "brahmaputra", "kaziranga"],
    centroid: [92.94, 26.2],
  },
  {
    name: "Bihar",
    type: "state",
    idPrefixes: ["bihar_", "br_"],
    aliases: ["bihar", "patna", "kosi", "gaya"],
    centroid: [85.31, 25.1],
  },
  {
    name: "Chhattisgarh",
    type: "state",
    idPrefixes: ["cg_", "chhattisgarh_"],
    aliases: ["chhattisgarh", "chattisgarh", "raipur", "bastar"],
    centroid: [81.87, 21.28],
  },
  {
    name: "Goa",
    type: "state",
    idPrefixes: ["goa_", "ga_"],
    aliases: ["goa", "konkan", "panaji"],
    centroid: [74.12, 15.3],
  },
  {
    name: "Gujarat",
    type: "state",
    idPrefixes: ["gujarat_", "gj_"],
    aliases: ["gujarat", "anand", "kutch", "saurashtra", "gir", "charotar", "ahmedabad"],
    centroid: [71.19, 22.26],
  },
  {
    name: "Haryana",
    type: "state",
    idPrefixes: ["haryana_", "hr_"],
    aliases: ["haryana", "karnal", "gurugram", "hisar", "rohtak"],
    centroid: [76.09, 29.06],
  },
  {
    name: "Himachal Pradesh",
    type: "state",
    idPrefixes: ["hp_", "himachal_"],
    aliases: ["himachal pradesh", "himachal", "spiti", "kangra", "shimla", "manali"],
    centroid: [77.17, 31.1],
  },
  {
    name: "Jharkhand",
    type: "state",
    idPrefixes: ["jharkhand_", "jh_"],
    aliases: ["jharkhand", "singhbhum", "ranchi", "chotanagpur"],
    centroid: [85.28, 23.61],
  },
  {
    name: "Karnataka",
    type: "state",
    idPrefixes: ["karnataka_", "ka_"],
    aliases: ["karnataka", "mysuru", "mysore", "bengaluru", "bangalore", "raichur", "tungabhadra"],
    centroid: [75.71, 15.32],
  },
  {
    name: "Kerala",
    type: "state",
    idPrefixes: ["kerala_", "kl_"],
    aliases: ["kerala", "palakkad", "wayanad", "kochi", "malabar"],
    centroid: [76.27, 10.85],
  },
  {
    name: "Madhya Pradesh",
    type: "state",
    idPrefixes: ["mp_", "madhya_"],
    aliases: ["madhya pradesh", "malwa", "satpura", "kanha", "bhopal", "indore"],
    centroid: [78.66, 22.97],
  },
  {
    name: "Maharashtra",
    type: "state",
    idPrefixes: ["mh_", "maharashtra_", "vidarbha_"],
    aliases: ["maharashtra", "vidarbha", "wardha", "nashik", "pune", "bhima", "sahyadri", "mumbai", "nagpur"],
    centroid: [75.71, 19.75],
  },
  {
    name: "Manipur",
    type: "state",
    idPrefixes: ["manipur_", "mn_"],
    aliases: ["manipur", "loktak", "imphal"],
    centroid: [93.91, 24.66],
  },
  {
    name: "Meghalaya",
    type: "state",
    idPrefixes: ["meghalaya_", "ml_"],
    aliases: ["meghalaya", "shillong", "cherrapunji"],
    centroid: [91.37, 25.47],
  },
  {
    name: "Mizoram",
    type: "state",
    idPrefixes: ["mizoram_", "mz_"],
    aliases: ["mizoram", "aizawl"],
    centroid: [92.94, 23.16],
  },
  {
    name: "Nagaland",
    type: "state",
    idPrefixes: ["nagaland_", "nl_"],
    aliases: ["nagaland", "kohima", "dimapur"],
    centroid: [94.56, 26.16],
  },
  {
    name: "Odisha",
    type: "state",
    idPrefixes: ["odisha_", "orissa_", "od_"],
    aliases: ["odisha", "orissa", "chilika", "cuttack", "bhubaneswar"],
    centroid: [85.1, 20.95],
  },
  {
    name: "Punjab",
    type: "state",
    idPrefixes: ["punjab_", "pb_"],
    aliases: ["punjab", "ludhiana", "amritsar", "patiala", "jalandhar"],
    centroid: [75.34, 31.15],
  },
  {
    name: "Rajasthan",
    type: "state",
    idPrefixes: ["rajasthan_", "rj_"],
    aliases: ["rajasthan", "jaisalmer", "jodhpur", "kota", "thar", "chambal", "jaipur"],
    centroid: [74.22, 27.02],
  },
  {
    name: "Sikkim",
    type: "state",
    idPrefixes: ["sikkim_", "sk_"],
    aliases: ["sikkim", "teesta", "gangtok"],
    centroid: [88.51, 27.53],
  },
  {
    name: "Tamil Nadu",
    type: "state",
    idPrefixes: ["tn_", "tamil_"],
    aliases: ["tamil nadu", "tamilnadu", "cauvery", "nilgiris", "coimbatore", "chennai", "kongu"],
    centroid: [78.66, 11.13],
  },
  {
    name: "Telangana",
    type: "state",
    idPrefixes: ["telangana_", "ts_", "tg_"],
    aliases: ["telangana", "nalgonda", "hyderabad", "warangal"],
    centroid: [79.02, 18.11],
  },
  {
    name: "Tripura",
    type: "state",
    idPrefixes: ["tripura_", "tr_"],
    aliases: ["tripura", "agartala"],
    centroid: [91.99, 23.94],
  },
  {
    name: "Uttar Pradesh",
    type: "state",
    idPrefixes: ["up_", "uttar_pradesh_"],
    aliases: ["uttar pradesh", "lucknow", "varanasi", "kanpur", "agra", "prayagraj"],
    centroid: [80.95, 26.85],
  },
  {
    name: "Uttarakhand",
    type: "state",
    idPrefixes: ["uttarakhand_", "uk_", "uttaranchal_"],
    aliases: ["uttarakhand", "uttaranchal", "pantnagar", "dehradun", "nainital", "terai"],
    centroid: [79.02, 30.07],
  },
  {
    name: "West Bengal",
    type: "state",
    idPrefixes: ["wb_", "west_bengal_"],
    aliases: ["west bengal", "darjeeling", "dooars", "sundarbans", "hooghly", "kolkata"],
    centroid: [87.86, 22.99],
  },

  // 8 Union Territories
  {
    name: "Andaman & Nicobar Islands",
    type: "ut",
    idPrefixes: ["andaman_", "an_"],
    aliases: ["andaman & nicobar islands", "andaman and nicobar", "andaman", "nicobar", "port blair"],
    centroid: [92.66, 11.74],
  },
  {
    name: "Chandigarh",
    type: "ut",
    idPrefixes: ["chandigarh_", "ch_"],
    aliases: ["chandigarh"],
    centroid: [76.78, 30.73],
  },
  {
    name: "Dadra & Nagar Haveli and Daman & Diu",
    type: "ut",
    idPrefixes: ["dnh_", "daman_", "diu_", "dadra_"],
    aliases: [
      "dadra & nagar haveli and daman & diu",
      "dadra and nagar haveli",
      "daman and diu",
      "daman",
      "diu",
      "dadra",
      "silvassa",
    ],
    centroid: [73.01, 20.18],
  },
  {
    name: "Delhi",
    type: "ut",
    idPrefixes: ["delhi_", "dl_", "nct_"],
    aliases: ["delhi", "new delhi", "ncr", "aravalli", "manesar", "bhiwadi", "dharuhera", "gurugram"],
    centroid: [77.1, 28.61],
  },
  {
    name: "Jammu & Kashmir",
    type: "ut",
    idPrefixes: ["jk_", "jammu_", "kashmir_"],
    aliases: ["jammu & kashmir", "jammu and kashmir", "j&k", "kashmir", "jammu", "srinagar", "dal"],
    centroid: [75.34, 33.78],
  },
  {
    name: "Ladakh",
    type: "ut",
    idPrefixes: ["ladakh_", "la_"],
    aliases: ["ladakh", "leh", "kargil"],
    centroid: [77.58, 34.15],
  },
  {
    name: "Lakshadweep",
    type: "ut",
    idPrefixes: ["lakshadweep_", "ld_"],
    aliases: ["lakshadweep", "kavaratti"],
    centroid: [72.64, 10.57],
  },
  {
    name: "Puducherry",
    type: "ut",
    idPrefixes: ["puducherry_", "pondicherry_", "py_"],
    aliases: ["puducherry", "pondicherry", "karaikal"],
    centroid: [79.81, 11.94],
  },
];

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function resolveCorridorAdminRegion(corridor: CatalogCorridorItem): AdminRegionDef | null {
  const idLower = corridor.id.toLowerCase();

  // 1. Exact ID prefix match (highest precision, avoids cross-state words like "Mahanadi" in CG vs Odisha)
  for (const reg of INDIA_ADMIN_REGIONS) {
    if (reg.idPrefixes.some((p) => idLower.startsWith(p))) {
      return reg;
    }
  }

  // 2. Canonical name match in corridor name / agro_zone
  const nameLower = `${corridor.name} ${corridor.agro_zone}`.toLowerCase();
  for (const reg of INDIA_ADMIN_REGIONS) {
    if (nameLower.includes(reg.name.toLowerCase())) {
      return reg;
    }
  }

  // 3. Alias match in corridor id + name + agro_zone
  const hay = `${idLower.replace(/_/g, " ")} ${nameLower}`;
  for (const reg of INDIA_ADMIN_REGIONS) {
    for (const alias of reg.aliases) {
      if (alias.length >= 4 && hay.includes(alias)) {
        return reg;
      }
    }
  }

  return null;
}

function matchAdminRegionQuery(query: string): AdminRegionDef | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return null;

  for (const reg of INDIA_ADMIN_REGIONS) {
    if (reg.name.toLowerCase() === q) return reg;
  }
  for (const reg of INDIA_ADMIN_REGIONS) {
    if (reg.aliases.some((a) => a === q)) return reg;
  }
  for (const reg of INDIA_ADMIN_REGIONS) {
    if (
      reg.name.toLowerCase().includes(q) ||
      q.includes(reg.name.toLowerCase()) ||
      reg.aliases.some((a) => a.length >= 4 && (a.includes(q) || q.includes(a)))
    ) {
      return reg;
    }
  }
  return null;
}

function formatCorridorBrief(c: CatalogCorridorItem, stateName: string | null) {
  return {
    id: c.id,
    name: c.name,
    state_or_ut: stateName || "India",
    sensor: c.sensor,
    ...(c.gsd_m !== undefined ? { gsd_m: c.gsd_m } : {}),
    ...(c.total_bands !== undefined ? { total_bands: c.total_bands } : {}),
    agro_zone: c.agro_zone,
  };
}

export function executePlatformCatalogQuery(
  corridors: CatalogCorridorItem[],
  args: Record<string, unknown>
): Record<string, unknown> {
  const rawQueryType = typeof args.query_type === "string" ? args.query_type.trim().toLowerCase() : "";
  const stateArg = typeof args.state === "string" ? args.state.trim() : "";
  const sensorArg = typeof args.sensor === "string" ? args.sensor.trim() : "";
  const keywordArg = typeof args.keyword === "string" ? args.keyword.trim() : "";

  // Annotate every corridor with its resolved State/UT
  const annotated = corridors.map((c) => ({
    corridor: c,
    region: resolveCorridorAdminRegion(c),
  }));

  // Group corridors by canonical State/UT
  const byRegion = new Map<string, CatalogCorridorItem[]>();
  for (const { corridor, region } of annotated) {
    if (!region) continue;
    const list = byRegion.get(region.name) || [];
    list.push(corridor);
    byRegion.set(region.name, list);
  }

  // Sensor counts
  const sensorCounts: Record<string, number> = {};
  for (const c of corridors) {
    sensorCounts[c.sensor] = (sensorCounts[c.sensor] || 0) + 1;
  }

  // Infer effective query type if caller passed filters directly
  const queryType =
    rawQueryType ||
    (stateArg
      ? "by_state"
      : sensorArg
      ? "by_sensor"
      : keywordArg
      ? "search"
      : "coverage_summary");

  // 1. State / UT Lookup
  if (queryType === "by_state" && stateArg) {
    const targetRegion = matchAdminRegionQuery(stateArg);
    if (targetRegion) {
      const matches = byRegion.get(targetRegion.name) || [];
      if (matches.length > 0) {
        return {
          ok: true,
          query_type: "by_state",
          state_or_ut: targetRegion.name,
          admin_type: targetRegion.type,
          covered: true,
          count: matches.length,
          corridors: matches.map((c) => formatCorridorBrief(c, targetRegion.name)),
        };
      }

      // Compute nearest live corridors to this uncovered State/UT
      const nearest = annotated
        .map(({ corridor, region }) => {
          const refCoords = corridor.center || region?.centroid;
          const distKm = refCoords ? Math.round(haversineKm(targetRegion.centroid, refCoords)) : 9999;
          return {
            id: corridor.id,
            name: corridor.name,
            state_or_ut: region?.name || "India",
            sensor: corridor.sensor,
            distance_km: distKm,
          };
        })
        .sort((a, b) => a.distance_km - b.distance_km)
        .slice(0, 3);

      return {
        ok: true,
        query_type: "by_state",
        state_or_ut: targetRegion.name,
        admin_type: targetRegion.type,
        covered: false,
        count: 0,
        corridors: [],
        nearest_corridors: nearest,
      };
    }

    // Fallback to keyword match if state string wasn't a canonical State/UT name
    const qLower = stateArg.toLowerCase();
    const fallbackMatches = annotated.filter(({ corridor, region }) =>
      `${corridor.id} ${corridor.name} ${corridor.agro_zone} ${region?.name || ""}`
        .toLowerCase()
        .includes(qLower)
    );
    return {
      ok: true,
      query_type: "by_state",
      query: stateArg,
      covered: fallbackMatches.length > 0,
      count: fallbackMatches.length,
      corridors: fallbackMatches.map(({ corridor, region }) =>
        formatCorridorBrief(corridor, region?.name || null)
      ),
    };
  }

  // 2. Sensor Filter
  if (queryType === "by_sensor" && sensorArg) {
    const sLower = sensorArg.toLowerCase();
    const matches = annotated.filter(({ corridor }) =>
      corridor.sensor.toLowerCase().includes(sLower)
    );
    return {
      ok: true,
      query_type: "by_sensor",
      sensor_filter: sensorArg,
      count: matches.length,
      total_corridors: corridors.length,
      sensors_available: sensorCounts,
      corridors: matches.map(({ corridor, region }) =>
        formatCorridorBrief(corridor, region?.name || null)
      ),
    };
  }

  // 3. Keyword / Agro-Zone / Corridor Search
  if (queryType === "search" && keywordArg) {
    const tokens = keywordArg
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const scored = annotated
      .map(({ corridor, region }) => {
        const hay = `${corridor.id.replace(/_/g, " ")} ${corridor.name} ${corridor.sensor} ${
          corridor.agro_zone
        } ${corridor.primary_diagnostic || ""} ${region?.name || ""}`.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) score += tok.length >= 4 ? 2 : 1;
        }
        return { corridor, region, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score);

    return {
      ok: true,
      query_type: "search",
      keyword: keywordArg,
      count: scored.length,
      corridors: scored
        .slice(0, 12)
        .map(({ corridor, region }) => formatCorridorBrief(corridor, region?.name || null)),
    };
  }

  // 4. Full Corridor List
  if (queryType === "list_all") {
    return {
      ok: true,
      query_type: "list_all",
      total_corridors: corridors.length,
      sensors: sensorCounts,
      corridors: annotated.map(({ corridor, region }) =>
        formatCorridorBrief(corridor, region?.name || null)
      ),
    };
  }

  // 5. Authoritative Coverage Summary (All 28 States + 8 UTs)
  const statesAll = INDIA_ADMIN_REGIONS.filter((r) => r.type === "state");
  const utsAll = INDIA_ADMIN_REGIONS.filter((r) => r.type === "ut");

  const coveredStates = statesAll
    .filter((r) => (byRegion.get(r.name)?.length || 0) > 0)
    .map((r) => ({
      state: r.name,
      count: byRegion.get(r.name)!.length,
      corridors: byRegion.get(r.name)!.map((c) => c.id),
    }));

  const uncoveredStates = statesAll
    .filter((r) => (byRegion.get(r.name)?.length || 0) === 0)
    .map((r) => r.name);

  const coveredUts = utsAll
    .filter((r) => (byRegion.get(r.name)?.length || 0) > 0)
    .map((r) => ({
      ut: r.name,
      count: byRegion.get(r.name)!.length,
      corridors: byRegion.get(r.name)!.map((c) => c.id),
    }));

  const uncoveredUts = utsAll
    .filter((r) => (byRegion.get(r.name)?.length || 0) === 0)
    .map((r) => r.name);

  return {
    ok: true,
    query_type: "coverage_summary",
    total_corridors: corridors.length,
    sensors: sensorCounts,
    states_covered_count: coveredStates.length,
    states_total: statesAll.length,
    uts_covered_count: coveredUts.length,
    uts_total: utsAll.length,
    uncovered_states: uncoveredStates,
    uncovered_uts: uncoveredUts,
    covered_states: coveredStates,
    covered_uts: coveredUts,
  };
}
