/**
 * Stop types for the nearby-stop search.
 *
 * Each stop type says which Google place types and which OpenStreetMap tags
 * find it, and which source to prefer when Google is available. The backend
 * keeps the same table in pacing/api/routes/cycling/stop_categories.json;
 * stopCategories.test.ts fails when the two differ. The order is the
 * labelling priority: a place matching several stop types gets the first.
 */

export type StopGroup = "food" | "rest" | "bike" | "overnight";

export interface StopCategory {
  key: string;
  group: StopGroup;
  /** Source to prefer when Google is on; without Google everything is OSM. */
  source: "google" | "osm";
  google: readonly string[];
  /** OSM tags as [key, value] pairs; any one matches. */
  osm: readonly (readonly [string, string])[];
  /** False for places that rarely post hours (water, toilets, lodging). */
  hasHours: boolean;
  /** Whether OSM elements need a name tag to count (water taps rarely have one). */
  requiresName: boolean;
  label: string;
  /** Font Awesome solid icon class. */
  faIcon: string;
  emoji: string;
  color: string;
}

export const STOP_GROUPS: readonly { key: StopGroup; label: string }[] = [
  { key: "food", label: "Food & drink" },
  { key: "rest", label: "Water & rest" },
  { key: "bike", label: "Bike" },
  { key: "overnight", label: "Overnight" },
];

export const STOP_CATEGORIES: readonly StopCategory[] = [
  {
    key: "fuel",
    group: "food",
    source: "google",
    google: ["gas_station", "truck_stop"],
    osm: [["amenity", "fuel"]],
    hasHours: true,
    requiresName: true,
    label: "Gas Station",
    faIcon: "fa-gas-pump",
    emoji: "⛽",
    color: "#fb923c",
  },
  {
    key: "convenience",
    group: "food",
    source: "google",
    google: ["convenience_store"],
    osm: [["shop", "convenience"]],
    hasHours: true,
    requiresName: true,
    label: "Convenience",
    faIcon: "fa-store",
    emoji: "🏪",
    color: "#818cf8",
  },
  {
    key: "supermarket",
    group: "food",
    source: "google",
    google: ["supermarket", "grocery_store"],
    osm: [["shop", "supermarket"]],
    hasHours: true,
    requiresName: true,
    label: "Grocery",
    faIcon: "fa-cart-shopping",
    emoji: "🛒",
    color: "#60a5fa",
  },
  {
    key: "general_store",
    group: "food",
    source: "google",
    google: ["general_store", "market"],
    osm: [["shop", "general"]],
    hasHours: true,
    requiresName: true,
    label: "General Store",
    faIcon: "fa-shop",
    emoji: "🏬",
    color: "#818cf8",
  },
  {
    key: "pharmacy",
    group: "food",
    source: "google",
    google: ["pharmacy", "drugstore"],
    osm: [
      ["amenity", "pharmacy"],
      ["shop", "chemist"],
    ],
    hasHours: true,
    requiresName: true,
    label: "Pharmacy",
    faIcon: "fa-pills",
    emoji: "💊",
    color: "#4ade80",
  },
  {
    key: "bakery",
    group: "food",
    source: "google",
    google: ["bakery"],
    osm: [["shop", "bakery"]],
    hasHours: true,
    requiresName: true,
    label: "Bakery",
    faIcon: "fa-bread-slice",
    emoji: "🥖",
    color: "#fbbf24",
  },
  {
    key: "cafe",
    group: "food",
    source: "google",
    google: ["cafe", "coffee_shop"],
    osm: [["amenity", "cafe"]],
    hasHours: true,
    requiresName: true,
    label: "Café",
    faIcon: "fa-mug-hot",
    emoji: "☕",
    color: "#fbbf24",
  },
  {
    key: "ice_cream",
    group: "food",
    source: "google",
    google: ["ice_cream_shop"],
    osm: [["amenity", "ice_cream"]],
    hasHours: true,
    requiresName: true,
    label: "Ice Cream",
    faIcon: "fa-ice-cream",
    emoji: "🍦",
    color: "#f9a8d4",
  },
  {
    key: "fast_food",
    group: "food",
    source: "google",
    google: ["fast_food_restaurant"],
    osm: [["amenity", "fast_food"]],
    hasHours: true,
    requiresName: true,
    label: "Fast Food",
    faIcon: "fa-burger",
    emoji: "🍔",
    color: "#fbbf24",
  },
  {
    key: "food_court",
    group: "food",
    source: "google",
    google: ["food_court"],
    osm: [["amenity", "food_court"]],
    hasHours: true,
    requiresName: true,
    label: "Food Court",
    faIcon: "fa-bowl-food",
    emoji: "🍱",
    color: "#fbbf24",
  },
  {
    key: "restaurant",
    group: "food",
    source: "google",
    google: ["restaurant"],
    osm: [["amenity", "restaurant"]],
    hasHours: true,
    requiresName: true,
    label: "Restaurant",
    faIcon: "fa-utensils",
    emoji: "🍽️",
    color: "#fbbf24",
  },
  {
    key: "drinking_water",
    group: "rest",
    source: "osm",
    google: [],
    osm: [["amenity", "drinking_water"]],
    hasHours: false,
    requiresName: false,
    label: "Drinking Water",
    faIcon: "fa-faucet-drip",
    emoji: "🚰",
    color: "#38bdf8",
  },
  {
    key: "restroom",
    group: "rest",
    source: "osm",
    google: ["public_bathroom"],
    osm: [["amenity", "toilets"]],
    hasHours: false,
    requiresName: false,
    label: "Restroom",
    faIcon: "fa-restroom",
    emoji: "🚻",
    color: "#a78bfa",
  },
  {
    key: "rest_area",
    group: "rest",
    source: "osm",
    google: ["rest_stop"],
    osm: [
      ["highway", "rest_area"],
      ["highway", "services"],
    ],
    hasHours: false,
    requiresName: false,
    label: "Rest Area",
    faIcon: "fa-signs-post",
    emoji: "🅿️",
    color: "#a3e635",
  },
  {
    key: "bike_shop",
    group: "bike",
    source: "google",
    google: ["bicycle_store"],
    osm: [["shop", "bicycle"]],
    hasHours: true,
    requiresName: true,
    label: "Bike Shop",
    faIcon: "fa-bicycle",
    emoji: "🚲",
    color: "#f472b6",
  },
  {
    key: "repair_station",
    group: "bike",
    source: "osm",
    google: [],
    osm: [["amenity", "bicycle_repair_station"]],
    hasHours: false,
    requiresName: false,
    label: "Repair Station",
    faIcon: "fa-screwdriver-wrench",
    emoji: "🔧",
    color: "#f472b6",
  },
  {
    key: "lodging",
    group: "overnight",
    source: "google",
    google: ["lodging", "hotel", "motel"],
    osm: [
      ["tourism", "hotel"],
      ["tourism", "motel"],
      ["tourism", "hostel"],
      ["tourism", "guest_house"],
    ],
    hasHours: false,
    requiresName: true,
    label: "Lodging",
    faIcon: "fa-bed",
    emoji: "🛏️",
    color: "#c084fc",
  },
  {
    key: "campground",
    group: "overnight",
    source: "google",
    google: ["campground"],
    osm: [["tourism", "camp_site"]],
    hasHours: false,
    requiresName: true,
    label: "Campground",
    faIcon: "fa-campground",
    emoji: "⛺",
    color: "#86efac",
  },
];

/** Stop types searched when the rider hasn't chosen any: the original nine. */
export const DEFAULT_STOP_TYPES: readonly string[] = [
  "cafe",
  "convenience",
  "fast_food",
  "food_court",
  "fuel",
  "supermarket",
  "ice_cream",
  "pharmacy",
  "restaurant",
];

export const STOP_CATEGORY_BY_KEY: Record<string, StopCategory> =
  Object.fromEntries(STOP_CATEGORIES.map((c) => [c.key, c]));

/** Names used for OSM places that have none (water taps, toilets, …). */
export const UNNAMED_LABELS: Record<string, string> = {
  drinking_water: "Drinking water",
  restroom: "Restroom",
  rest_area: "Rest area",
  repair_station: "Bike repair station",
};

/** False when the stop type rarely posts hours, so "Hours unknown" is noise. */
export function stopTypeHasHours(key: string): boolean {
  return STOP_CATEGORY_BY_KEY[key]?.hasHours ?? true;
}

/** Requested keys as stop types in table order; unknown keys are ignored. */
export function resolveStopCategories(
  keys: readonly string[] | undefined,
): StopCategory[] {
  const wanted = new Set(keys ?? []);
  const picked = STOP_CATEGORIES.filter((c) => wanted.has(c.key));
  if (picked.length > 0) return picked;
  const defaults = new Set(DEFAULT_STOP_TYPES);
  return STOP_CATEGORIES.filter((c) => defaults.has(c.key));
}

/** The first stop type, in table order, whose OSM tags the element has. */
export function labelOsmElement(
  tags: Record<string, string>,
  candidates: readonly StopCategory[],
): string {
  for (const c of candidates) {
    if (c.osm.some(([k, v]) => tags[k] === v)) return c.key;
  }
  return "";
}

/**
 * One Overpass query for the stop types: points, ways and relations (`nwr`),
 * with a centre point for ways. Mirrors build_overpass_query in the backend.
 */
export function buildOverpassQuery(
  lat: number,
  lon: number,
  radiusM: number,
  categories: readonly StopCategory[],
): string {
  const groups = new Map<
    string,
    { key: string; requiresName: boolean; values: string[] }
  >();
  for (const c of categories) {
    for (const [key, value] of c.osm) {
      const id = `${key}|${c.requiresName}`;
      const group = groups.get(id) ?? {
        key,
        requiresName: c.requiresName,
        values: [],
      };
      if (!group.values.includes(value)) group.values.push(value);
      groups.set(id, group);
    }
  }
  const lines = [...groups.values()].map(
    (g) =>
      `  nwr(around:${radiusM},${lat},${lon})["${g.key}"~"^(${g.values.join("|")})$"]${g.requiresName ? '["name"]' : ""};`,
  );
  return `[out:json][timeout:15][maxsize:4194304];\n(\n${lines.join("\n")}\n);\nout center tags;`;
}

/** OSM ids are unique per element kind only; offset ways and relations. */
const OSM_ID_OFFSET: Record<string, number> = {
  node: 0,
  way: 2_000_000_000_000,
  relation: 4_000_000_000_000,
};

export function osmResultId(elementType: string, elementId: number): number {
  return (OSM_ID_OFFSET[elementType] ?? 0) + elementId;
}
