import { describe, expect, it } from "vitest";
import type { AutoNameSettings, CourseForm, SegmentForm } from "../types";
import { cloneRestStop, makeDefaultSplit } from "../defaults";
import {
  AUTO_NAME_PRESETS,
  DEFAULT_AUTO_NAME_SETTINGS,
  applyAutoNames,
  buildAutoNameItems,
  findOutdatedAutoNames,
  isSelectedByDefault,
  keepCurrentNames,
  pruneOverrides,
  restoreNames,
  sanitizeAutoNameSettings,
  sanitizeLoadedAutoName,
  snapshotFits,
  snapshotNames,
  splitPlaceLabel,
} from "./autoName";

function split(distance: string, name = "") {
  const sp = makeDefaultSplit();
  sp.distance = distance;
  sp.name = name;
  return sp;
}

function seg(
  splits: ReturnType<typeof split>[],
  over: Partial<SegmentForm> = {},
): SegmentForm {
  return { splits, ...over } as unknown as SegmentForm;
}

/** Chicago - Saint Ignace, ferry, Mackinaw City - Chicago (shortened). */
function mishigami(): CourseForm {
  return {
    unitSystem: "imperial",
    mode: "distance",
    segments: [
      seg([split("92"), split("88"), split("12")]),
      seg([split("8")], { nullified: true, fixed_elapsed_time: "45" }),
      seg([split("104"), split("99")]),
    ],
  } as unknown as CourseForm;
}

const labels = [
  ["Milwaukee, WI", "Doyle Township, MI", "Doyle Township, MI"],
  ["Mackinaw City, MI"],
  ["Muskegon Charter Township, MI", "Chicago, IL"],
];

function settings(over: Partial<AutoNameSettings> = {}): AutoNameSettings {
  return { ...DEFAULT_AUTO_NAME_SETTINGS, ...over };
}

function names(form: CourseForm, s = settings()) {
  return Object.fromEntries(
    buildAutoNameItems({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
      settings: s,
    }).map((it) => [it.id, it.proposed]),
  );
}

describe("auto-name templates", () => {
  it("drops Township, merges a same-place split and skips a sole split", () => {
    const n = names(mishigami());
    expect(n["0.0"]).toBe("Chicago - Milwaukee");
    expect(n["0.1"]).toBe("Milwaukee - Doyle");
    expect(n["0.2"]).toBe("Around Doyle");
    expect(n["s1"]).toBe("Transit: Doyle - Mackinaw City");
    expect(n["1.0"]).toBeNull();
    expect(n["2.0"]).toBe("Mackinaw City - Muskegon");
  });

  it("numbers riding legs apart from transit", () => {
    const n = names(
      mishigami(),
      settings({
        segmentTemplate: "L{segment_num}",
        transitTemplate: "{transit_num}",
      }),
    );
    expect([n.s0, n.s1, n.s2]).toEqual(["L1", "T1", "L2"]);
  });

  it("numbers every segment when transit is not separate", () => {
    const n = names(
      mishigami(),
      settings({
        segmentTemplate: "L{segment_num}",
        options: {
          ...DEFAULT_AUTO_NAME_SETTINGS.options,
          separateTransit: false,
        },
      }),
    );
    expect([n.s0, n.s1, n.s2]).toEqual(["L1", "L2", "L3"]);
  });

  it("fills distance, cumulative distance and stop", () => {
    const form = mishigami();
    form.segments[0].splits[1].rest_stop = {
      ...cloneRestStop(),
      enabled: true,
      name: "Kwik Trip",
    };
    const n = names(
      form,
      settings({ splitTemplate: "{stop} @ {cum_distance} ({distance})" }),
    );
    expect(n["0.0"]).toBe("Milwaukee @ 92 mi (92 mi)");
    expect(n["0.1"]).toBe("Kwik Trip @ 180 mi (88 mi)");
    expect(n["2.1"]).toBe("Chicago @ 403 mi (99 mi)");
  });

  it("uses marker distances in target-distance mode", () => {
    const form = mishigami();
    form.mode = "target_distance";
    form.segments = [seg([split("92"), split("180")]), seg([split("250")])];
    const n = Object.fromEntries(
      buildAutoNameItems({
        form,
        cityLabels: [["A, WI", "B, WI"], ["C, MI"]],
        startCity: "S, IL",
        settings: settings({
          splitTemplate: "{distance}/{cum_distance}",
          options: {
            ...DEFAULT_AUTO_NAME_SETTINGS.options,
            skipSoleSplit: false,
          },
        }),
      }).map((it) => [it.id, it.proposed]),
    );
    expect([n["0.0"], n["0.1"], n["1.0"]]).toEqual([
      "92 mi/92 mi",
      "88 mi/180 mi",
      "70 mi/250 mi",
    ]);
  });

  it("adds states only where the route crosses a state line", () => {
    const n = names(
      mishigami(),
      settings({
        options: {
          ...DEFAULT_AUTO_NAME_SETTINGS.options,
          statesOnCrossing: true,
        },
      }),
    );
    expect(n["0.0"]).toBe("Chicago, IL - Milwaukee, WI");
    expect(n["2.0"]).toBe("Mackinaw City - Muskegon");
  });

  it("applies a place correction to every split that uses it", () => {
    const n = names(
      mishigami(),
      settings({ placeOverrides: { "doyle township, mi": "Manistique" } }),
    );
    expect(n["0.1"]).toBe("Milwaukee - Manistique");
    expect(n["0.2"]).toBe("Around Manistique");
  });

  it("lets a template compose its own separator, as the Arrows preset does", () => {
    const arrows = AUTO_NAME_PRESETS.find((p) => p.label === "Arrows")!;
    const n = names(mishigami(), settings({ ...arrows }));
    expect(n["0.0"]).toBe("Chicago → Milwaukee");
    expect(n["s1"]).toBe("Transit: Doyle → Mackinaw City");
  });

  it("leaves unknown tokens as typed", () => {
    expect(
      names(mishigami(), settings({ splitTemplate: "{nope} {route}" }))["0.0"],
    ).toBe("{nope} Chicago - Milwaukee");
  });

  it("can't name an item whose place hasn't been looked up", () => {
    const items = buildAutoNameItems({
      form: mishigami(),
      cityLabels: [[null, "Doyle Township, MI"]],
      startCity: "Chicago, IL",
      settings: settings(),
    });
    const first = items.find((it) => it.id === "0.0")!;
    expect(first.proposed).toBeNull();
    expect(first.skipReason).toBe("missing-place");
  });

  it("reads City, State labels whose city has a comma", () => {
    expect(splitPlaceLabel("Washington, D.C., DC")).toEqual({
      city: "Washington, D.C.",
      state: "DC",
    });
    expect(splitPlaceLabel("Michigan")).toEqual({
      city: "Michigan",
      state: "",
    });
  });
});

describe("selection, applying and outdated names", () => {
  it("doesn't tick a name the rider typed", () => {
    const form = mishigami();
    form.segments[0].splits[0].name = "Lakefront path";
    const items = buildAutoNameItems({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
      settings: settings(),
    });
    expect(isSelectedByDefault(items.find((it) => it.id === "0.0")!)).toBe(
      false,
    );
    expect(isSelectedByDefault(items.find((it) => it.id === "0.1")!)).toBe(
      true,
    );
  });

  it("stores the name it gave and the settings", () => {
    const form = mishigami();
    const s = settings();
    const items = buildAutoNameItems({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
      settings: s,
    });
    const next = applyAutoNames(form, items, new Set(["0.0", "s0"]), s, [
      "Chicago, IL",
      ...labels.flat(),
    ]);
    expect(next.segments[0].splits[0]).toMatchObject({
      name: "Chicago - Milwaukee",
      autoName: "Chicago - Milwaukee",
    });
    expect(next.segments[0].name).toBe("Chicago - Doyle");
    expect(next.segments[0].splits[1].autoName).toBeUndefined();
    expect(next.autoName?.splitTemplate).toBe("{route}");
  });

  it("flags an auto-name whose place changed, but not a typed one", () => {
    let form = mishigami();
    const s = settings();
    const items = buildAutoNameItems({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
      settings: s,
    });
    form = applyAutoNames(form, items, new Set(items.map((it) => it.id)), s, [
      "Chicago, IL",
      ...labels.flat(),
    ]);
    form.segments[2].splits[1].name = "Home";

    const moved = labels.map((r) => [...r]);
    moved[0][0] = "Racine, WI";
    moved[2][0] = "Muskegon, MI";
    const outdated = findOutdatedAutoNames({
      form,
      cityLabels: moved,
      startCity: "Chicago, IL",
    });
    expect(outdated.map((it) => [it.id, it.proposed])).toEqual([
      ["0.0", "Chicago - Racine"],
      ["0.1", "Racine - Doyle"],
    ]);
    // Muskegon Charter Township and Muskegon both show as "Muskegon": no change.
  });

  it("flags nothing while a place is missing or before Auto-Name has run", () => {
    const form = mishigami();
    expect(
      findOutdatedAutoNames({
        form,
        cityLabels: labels,
        startCity: "Chicago, IL",
      }),
    ).toEqual([]);
  });

  it("stops flagging names the rider keeps", () => {
    const form = mishigami();
    form.segments[0].splits[0].autoName = "Old";
    form.segments[0].splits[0].name = "Old";
    form.autoName = settings();
    const outdated = findOutdatedAutoNames({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
    });
    expect(outdated).toHaveLength(1);
    const kept = keepCurrentNames(form, outdated);
    expect(kept.segments[0].splits[0].name).toBe("Old");
    expect(kept.segments[0].splits[0].autoName).toBeUndefined();
    expect(
      findOutdatedAutoNames({
        form: kept,
        cityLabels: labels,
        startCity: "Chicago, IL",
      }),
    ).toEqual([]);
  });
});

describe("place corrections", () => {
  const opts = DEFAULT_AUTO_NAME_SETTINGS.options;

  it("drops corrections that change nothing or are empty", () => {
    expect(
      pruneOverrides(
        {
          "Doyle Township, MI": "Doyle",
          "Manistee, MI": " ",
          "Gladstone, MI": "Gladstone",
        },
        opts,
        [null],
      ),
    ).toEqual({});
  });

  it("drops unused corrections only once every place is known", () => {
    const o = {
      "Doyle Township, MI": "Manistique",
      "Elk Rapids Township, MI": "Elk Rapids Village",
    };
    expect(
      Object.keys(pruneOverrides(o, opts, ["Doyle Township, MI", null])),
    ).toHaveLength(2);
    expect(
      pruneOverrides(o, opts, ["Doyle Township, MI", "Chicago, IL"]),
    ).toEqual({
      "Doyle Township, MI": "Manistique",
    });
    expect(Object.keys(pruneOverrides(o, opts, []))).toHaveLength(2);
  });

  it("keeps one of keys that differ only in case, spacing or Unicode form", () => {
    const out = pruneOverrides(
      {
        "Doyle Township, MI": "A",
        "doyle  township, mi ": "B",
        "Sault Ste. Marie, MI": "x",
        "Sault Ste. Marie, MI": "y",
      },
      opts,
      [null],
    );
    expect(Object.values(out).sort()).toEqual(["B", "y"]);
  });

  it("caps the number of corrections", () => {
    const many = Object.fromEntries(
      Array.from({ length: 250 }, (_, i) => [`Place ${i}, MI`, `Town ${i}`]),
    );
    const out = pruneOverrides(many, opts, [null]);
    expect(Object.keys(out)).toHaveLength(200);
    expect(out["Place 249, MI"]).toBe("Town 249");
  });
});

describe("reading saved plans", () => {
  it("drops settings that aren't an object", () => {
    expect(sanitizeAutoNameSettings("x")).toBeUndefined();
    expect(sanitizeAutoNameSettings([1])).toBeUndefined();
    expect(sanitizeAutoNameSettings(null)).toBeUndefined();
  });

  it("falls back to defaults for bad fields", () => {
    const s = sanitizeAutoNameSettings({
      segmentTemplate: 5,
      splitTemplate: "x".repeat(500),
      transitTemplate: "Ferry\u0000 {route}",
      options: { dropTownship: "yes", mergeSamePlace: false },
      placeOverrides: {
        "Doyle Township, MI": 7,
        "Gladstone, MI": "Escanaba\n",
        "": "x",
      },
    })!;
    expect(s.segmentTemplate).toBe("{route}");
    expect(s.splitTemplate).toBe("{route}");
    expect(s.transitTemplate).toBe("Ferry  {route}");
    expect(s.options.dropTownship).toBe(true);
    expect(s.options.mergeSamePlace).toBe(false);
    expect(s.placeOverrides).toEqual({ "Gladstone, MI": "Escanaba" });
  });

  it("cleans a whole plan without throwing", () => {
    const form = mishigami() as unknown as Record<string, unknown>;
    form.autoName = { placeOverrides: "broken" };
    (form.segments as Record<string, unknown>[])[0].autoName = 12;
    (
      (form.segments as SegmentForm[])[0].splits[0] as unknown as Record<
        string,
        unknown
      >
    ).autoName = "  ";
    (
      (form.segments as SegmentForm[])[0].splits[1] as unknown as Record<
        string,
        unknown
      >
    ).autoName = "Fine";
    (form.segments as unknown[]).push(null);
    const out = sanitizeLoadedAutoName(form as unknown as CourseForm);
    expect(out.autoName?.placeOverrides).toEqual({});
    expect("autoName" in out.segments[0]).toBe(false);
    expect("autoName" in out.segments[0].splits[0]).toBe(false);
    expect(out.segments[0].splits[1].autoName).toBe("Fine");
    expect(() =>
      sanitizeLoadedAutoName({ segments: "nope" } as unknown as CourseForm),
    ).not.toThrow();
  });
});

describe("undo", () => {
  it("puts back names only, keeping other edits", () => {
    const form = mishigami();
    form.segments[0].splits[0].name = "Typed";
    const snap = snapshotNames(form);
    const s = settings();
    const items = buildAutoNameItems({
      form,
      cityLabels: labels,
      startCity: "Chicago, IL",
      settings: s,
    });
    const renamed = applyAutoNames(
      form,
      items,
      new Set(items.map((it) => it.id)),
      s,
      [],
    );
    renamed.segments[0].splits[1].distance = "77";
    const back = restoreNames(renamed, snap);
    expect(back.segments[0].splits[0].name).toBe("Typed");
    expect(back.segments[0].splits[0].autoName).toBeUndefined();
    expect(back.segments[0].splits[1].distance).toBe("77");
    expect(back.autoName).toBeUndefined();
  });

  it("does nothing once splits were added or removed", () => {
    const form = mishigami();
    const snap = snapshotNames(form);
    const changed = { ...form, segments: form.segments.slice(1) };
    expect(snapshotFits(changed, snap)).toBe(false);
    expect(restoreNames(changed, snap)).toBe(changed);
  });
});
