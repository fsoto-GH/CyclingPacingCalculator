import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

// nearbyStops imports the API module, which starts a Supabase client.
vi.mock("../api", () => ({ getNearbyStops: vi.fn() }));
import {
  DEFAULT_STOP_TYPES,
  STOP_CATEGORIES,
  STOP_CATEGORY_BY_KEY,
  buildOverpassQuery,
  labelOsmElement,
  osmResultId,
  resolveStopCategories,
  stopTypeHasHours,
} from "./stopCategories";
import {
  fromApiResult,
  osmElementToAmenity,
  sortByHoursThenDistance,
  unavailableNotice,
  type NearbyAmenity,
} from "./nearbyStops";

interface BackendCategory {
  key: string;
  group: string;
  source: string;
  google: string[];
  osm: [string, string][];
  hasHours: boolean;
  requiresName: boolean;
}

const backend = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../pacing/api/routes/cycling/stop_categories.json",
        import.meta.url,
      ),
    ),
    "utf-8",
  ),
) as { defaults: string[]; categories: BackendCategory[] };

const cats = (...keys: string[]) => keys.map((k) => STOP_CATEGORY_BY_KEY[k]);

function stop(
  amenity: string,
  distanceM: number,
  hours: NearbyAmenity["hours"] = null,
): NearbyAmenity {
  return {
    id: distanceM,
    name: amenity,
    amenity,
    distanceM,
    lat: 0,
    lon: 0,
    address: "",
    streetLine: "",
    hasLocality: false,
    hours,
    rawHours: null,
    placeId: null,
    source: "osm",
  };
}

describe("stop types", () => {
  it("match the backend's table exactly", () => {
    const frontend = STOP_CATEGORIES.map((c) => ({
      key: c.key,
      group: c.group,
      source: c.source,
      google: [...c.google],
      osm: c.osm.map(([k, v]) => [k, v]),
      hasHours: c.hasHours,
      requiresName: c.requiresName,
    }));
    expect(frontend).toEqual(backend.categories);
    expect([...DEFAULT_STOP_TYPES].sort()).toEqual(
      [...backend.defaults].sort(),
    );
  });

  it("default to the original nine", () => {
    expect([...DEFAULT_STOP_TYPES].sort()).toEqual(
      [
        "cafe",
        "convenience",
        "fast_food",
        "fuel",
        "food_court",
        "ice_cream",
        "pharmacy",
        "restaurant",
        "supermarket",
      ].sort(),
    );
  });

  it("resolve in table order, ignoring unknown keys", () => {
    expect(
      resolveStopCategories(["restaurant", "nope", "fuel"]).map((c) => c.key),
    ).toEqual(["fuel", "restaurant"]);
    expect(
      resolveStopCategories(["nope"])
        .map((c) => c.key)
        .sort(),
    ).toEqual([...DEFAULT_STOP_TYPES].sort());
  });

  it("know which rarely post hours", () => {
    expect(stopTypeHasHours("drinking_water")).toBe(false);
    expect(stopTypeHasHours("fuel")).toBe(true);
    expect(stopTypeHasHours("something-old")).toBe(true);
  });
});

describe("Overpass", () => {
  it("searches shop tags and areas, and needs names only where expected", () => {
    const query = buildOverpassQuery(
      1.5,
      2.5,
      800,
      cats("fuel", "supermarket", "drinking_water"),
    );
    expect(query).toContain(
      'nwr(around:800,1.5,2.5)["amenity"~"^(fuel)$"]["name"];',
    );
    expect(query).toContain(
      'nwr(around:800,1.5,2.5)["shop"~"^(supermarket)$"]["name"];',
    );
    expect(query).toContain(
      'nwr(around:800,1.5,2.5)["amenity"~"^(drinking_water)$"];',
    );
    expect(query).toContain("out center tags;");
  });

  it("labels elements by their tags", () => {
    expect(labelOsmElement({ shop: "chemist" }, cats("pharmacy"))).toBe(
      "pharmacy",
    );
    expect(labelOsmElement({ amenity: "toilets" }, cats("fuel"))).toBe("");
  });

  it("names unnamed water and uses a way's centre", () => {
    const result = osmElementToAmenity(
      {
        type: "way",
        id: 7,
        center: { lat: 1, lon: 2 },
        tags: { amenity: "drinking_water" },
      },
      1,
      2,
      cats("drinking_water"),
    );
    expect(result?.name).toBe("Drinking water");
    expect(result?.source).toBe("osm");
    expect(result?.id).toBe(osmResultId("way", 7));
    expect(result?.id).not.toBe(7);
  });

  it("skips unnamed places of stop types that need a name", () => {
    expect(
      osmElementToAmenity(
        { type: "node", id: 1, lat: 1, lon: 2, tags: { amenity: "fuel" } },
        1,
        2,
        cats("fuel"),
      ),
    ).toBeNull();
  });
});

describe("backend results", () => {
  it("parse OSM hours the backend passes through raw", () => {
    const result = fromApiResult({
      id: 1,
      name: "Shell",
      amenity: "fuel",
      distance_m: 10.4,
      lat: 0,
      lon: 0,
      address: "",
      street_line: "",
      has_locality: false,
      raw_hours: "24/7",
      source: "osm",
    });
    expect(result.hours?.every((d) => d.mode === "24h")).toBe(true);
    expect(result.source).toBe("osm");
    expect(result.distanceM).toBe(10);
  });

  it("explain which stop types couldn't load", () => {
    expect(unavailableNotice([])).toBeNull();
    expect(unavailableNotice(["drinking_water", "restroom"])).toMatch(
      /^Drinking Water and Restroom couldn't be loaded/,
    );
  });

  it("list places without hours after the rest, except stop types that never have them", () => {
    const sorted = sortByHoursThenDistance([
      stop("fuel", 50),
      stop("drinking_water", 300),
      stop(
        "cafe",
        200,
        Array(7).fill({
          mode: "24h",
          opens: "00:00",
          closes: "00:00",
        }) as NearbyAmenity["hours"],
      ),
    ]);
    expect(sorted.map((s) => s.amenity)).toEqual([
      "cafe",
      "drinking_water",
      "fuel",
    ]);
  });
});
