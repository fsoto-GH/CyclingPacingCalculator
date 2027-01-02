/**
 * Auto-Name: names segments and splits after the places they connect.
 *
 * Pure functions only. CourseForm supplies the place labels ("City, ST")
 * found by reverse geocoding; this module turns them into names, works out
 * which auto-names are out of date, and cleans settings read from a saved
 * plan or an imported file.
 */
import type {
  AutoNameOptions,
  AutoNameSettings,
  CourseForm,
  SegmentForm,
  SplitForm,
} from "../types";

export const MAX_TEMPLATE_LENGTH = 200;
export const MAX_PLACE_LENGTH = 80;
export const MAX_PLACE_OVERRIDES = 200;
export const MAX_NAME_LENGTH = 200;

/** Between the two places in {route}. Plain ASCII so names survive GPX
 *  export to bike computers; the Arrows preset composes "→" instead. */
export const ROUTE_SEPARATOR = " - ";

export const DEFAULT_AUTO_NAME_OPTIONS: AutoNameOptions = {
  separateTransit: true,
  dropTownship: true,
  mergeSamePlace: true,
  skipSoleSplit: true,
  statesOnCrossing: false,
};

export const DEFAULT_AUTO_NAME_SETTINGS: AutoNameSettings = {
  segmentTemplate: "{route}",
  splitTemplate: "{route}",
  transitTemplate: "Transit: {route}",
  options: DEFAULT_AUTO_NAME_OPTIONS,
  placeOverrides: {},
};

export const AUTO_NAME_TOKENS: { token: string; help: string }[] = [
  { token: "{route}", help: "From - To, shaped by the options below" },
  { token: "{from_city}", help: "Town at the start" },
  { token: "{to_city}", help: "Town at the end" },
  {
    token: "{stop}",
    help: "Rest stop at the end of a split; the town if none",
  },
  {
    token: "{segment_num}",
    help: "Segment number; counts riding legs only when transit is numbered separately",
  },
  { token: "{split_num}", help: "Split number within its segment" },
  {
    token: "{transit_num}",
    help: "Transit number (T1, T2…), empty outside transit",
  },
  { token: "{distance}", help: "Distance of this segment or split" },
  { token: "{cum_distance}", help: "Distance from the start at its end" },
  { token: "{from_state}", help: "State or region at the start" },
  { token: "{to_state}", help: "State or region at the end" },
];

export const AUTO_NAME_PRESETS: {
  label: string;
  segmentTemplate: string;
  splitTemplate: string;
  transitTemplate: string;
}[] = [
  {
    label: "Route only",
    segmentTemplate: "{route}",
    splitTemplate: "{route}",
    transitTemplate: "Transit: {route}",
  },
  {
    label: "Arrows",
    segmentTemplate: "{from_city} → {to_city}",
    splitTemplate: "{from_city} → {to_city}",
    transitTemplate: "Transit: {from_city} → {to_city}",
  },
  {
    label: "Leg N: route",
    segmentTemplate: "Leg {segment_num}: {route}",
    splitTemplate: "{route}",
    transitTemplate: "Transit: {route}",
  },
  {
    label: "L1.2 codes",
    segmentTemplate: "Leg {segment_num}: {route}",
    splitTemplate: "L{segment_num}.{split_num} {route}",
    transitTemplate: "Transit: {route}",
  },
  {
    label: "Stops",
    segmentTemplate: "Leg {segment_num}: {route}",
    splitTemplate: "{stop} @ {cum_distance}",
    transitTemplate: "Transit: {route}",
  },
  {
    label: "With distance",
    segmentTemplate: "Leg {segment_num}: {route} ({distance})",
    splitTemplate: "{route} ({distance})",
    transitTemplate: "Transit: {route}",
  },
];

// ── Text clean-up ────────────────────────────────────────────────────────────

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
const TOWNSHIP = /\s+(charter\s+)?township$/i;

/** Text from a file or a person: NFC, no control characters, single spaces. */
export function cleanText(s: string): string {
  return s
    .normalize("NFC")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** How place labels are compared: case, spacing and Unicode form ignored. */
export function placeKey(label: string): string {
  return cleanText(label).toLowerCase();
}

/** "Doyle Township, MI" → { city: "Doyle Township", state: "MI" }. */
export function splitPlaceLabel(label: string): {
  city: string;
  state: string;
} {
  const clean = cleanText(label);
  const at = clean.lastIndexOf(",");
  if (at < 0) return { city: clean, state: "" };
  return { city: clean.slice(0, at).trim(), state: clean.slice(at + 1).trim() };
}

export function isTownship(city: string): boolean {
  return TOWNSHIP.test(city);
}

/** Overrides indexed by placeKey; a later key wins, as JSON.parse does. */
function overrideIndex(overrides: Record<string, string>): Map<string, string> {
  const idx = new Map<string, string>();
  for (const [k, v] of Object.entries(overrides)) {
    const value = cleanText(v);
    if (value) idx.set(placeKey(k), value);
  }
  return idx;
}

/** The town name a label shows as before any correction. */
export function defaultPlaceName(
  label: string,
  options: AutoNameOptions,
): string {
  const { city } = splitPlaceLabel(label);
  return options.dropTownship ? city.replace(TOWNSHIP, "") || city : city;
}

/** The town name a label shows as, corrections included. */
export function placeName(
  label: string,
  settings: AutoNameSettings,
  idx = overrideIndex(settings.placeOverrides),
): string {
  return idx.get(placeKey(label)) ?? defaultPlaceName(label, settings.options);
}

// ── Templates ────────────────────────────────────────────────────────────────

export function fillTemplate(
  template: string,
  tokens: Record<string, string>,
): string {
  const out = template
    .replace(/\{(\w+)\}/g, (m, k: string) =>
      Object.prototype.hasOwnProperty.call(tokens, k) ? tokens[k] : m,
    )
    .replace(/\s+/g, " ")
    .trim();
  return out.slice(0, MAX_NAME_LENGTH);
}

function formatDistance(value: number, unit: string): string {
  const v =
    Math.abs(value) < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${v} ${unit}`;
}

export function isTransitSegment(seg: SegmentForm): boolean {
  return !!seg.nullified;
}

// ── Building names ───────────────────────────────────────────────────────────

export type AutoNameSkipReason = "sole-split" | "missing-place";

export interface AutoNameItem {
  /** "s2" for segment 3, "2.0" for its first split. */
  id: string;
  kind: "segment" | "split";
  segIdx: number;
  splitIdx: number | null;
  isTransit: boolean;
  /** The name the plan has now ("" if none). */
  currentName: string;
  /** The name Auto-Name last gave it, if any. */
  storedAutoName: string | undefined;
  /** The name it would get now, or null when it can't or shouldn't be named. */
  proposed: string | null;
  skipReason: AutoNameSkipReason | null;
  /** Its distance in the plan's units, if known. */
  distance: number | null;
  /** Looked-up labels of the places it starts and ends at. */
  fromLabel: string | null;
  toLabel: string | null;
}

export interface AutoNameInput {
  form: CourseForm;
  /** [segment][split] → label of the place the split ends at. */
  cityLabels: (string | null | undefined)[][];
  /** Label of the place the course starts at. */
  startCity: string | null;
  settings: AutoNameSettings;
}

/** Each split's [start, end] in the plan's units, as the form lays them out. */
function splitBounds(form: CourseForm): [number, number][][] {
  let cumulative = 0;
  let marker = 0;
  return form.segments.map((seg) =>
    seg.splits.map((sp) => {
      const raw = parseFloat(sp.distance);
      const d = Number.isFinite(raw) ? raw : 0;
      let length: number;
      if (form.mode === "target_distance") {
        length = Math.max(0, d - marker);
        marker = d || marker;
      } else {
        length = d;
      }
      const start = cumulative;
      cumulative += length;
      return [start, cumulative];
    }),
  );
}

/** Whether a name was typed over the one Auto-Name gave it. */
export function isUserNamed(
  item: Pick<AutoNameItem, "currentName" | "storedAutoName">,
): boolean {
  return item.currentName !== "" && item.currentName !== item.storedAutoName;
}

/** Ticked in the dialog to start with: a change, and not a name someone typed. */
export function isSelectedByDefault(item: AutoNameItem): boolean {
  return (
    item.proposed !== null &&
    item.proposed !== item.currentName &&
    !isUserNamed(item)
  );
}

export function buildAutoNameItems({
  form,
  cityLabels,
  startCity,
  settings,
}: AutoNameInput): AutoNameItem[] {
  const { options } = settings;
  const idx = overrideIndex(settings.placeOverrides);
  const unit = form.unitSystem === "imperial" ? "mi" : "km";
  const bounds = splitBounds(form);
  const label = (si: number, sj: number): string | null =>
    cityLabels[si]?.[sj] ?? null;
  const endLabelBefore = (si: number): string | null =>
    si === 0
      ? startCity
      : label(si - 1, form.segments[si - 1].splits.length - 1);

  const place = (l: string) => placeName(l, settings, idx);
  const route = (a: string, b: string): string => {
    const A = place(a);
    const B = place(b);
    if (options.mergeSamePlace && A.toLowerCase() === B.toLowerCase())
      return `Around ${A}`;
    const sa = splitPlaceLabel(a).state;
    const sb = splitPlaceLabel(b).state;
    if (options.statesOnCrossing && sa && sb && sa !== sb)
      return `${A}, ${sa}${ROUTE_SEPARATOR}${B}, ${sb}`;
    return `${A}${ROUTE_SEPARATOR}${B}`;
  };

  const items: AutoNameItem[] = [];
  let legNum = 0;
  let transitNum = 0;

  form.segments.forEach((seg, si) => {
    const transit = isTransitSegment(seg);
    let segNum: string;
    let transitLabel = "";
    if (options.separateTransit && transit) {
      transitNum++;
      segNum = String(transitNum);
      transitLabel = `T${transitNum}`;
    } else {
      segNum = String(options.separateTransit ? ++legNum : si + 1);
      if (transit) transitLabel = `T${++transitNum}`;
    }

    const tokensFor = (
      from: string,
      to: string,
      splitNum: string,
      distance: number | null,
      cum: number | null,
      stop: string,
    ): Record<string, string> => ({
      route: route(from, to),
      from_city: place(from),
      to_city: place(to),
      from_state: splitPlaceLabel(from).state,
      to_state: splitPlaceLabel(to).state,
      stop: stop || place(to),
      segment_num: segNum,
      split_num: splitNum,
      transit_num: transitLabel,
      distance: distance === null ? "" : formatDistance(distance, unit),
      cum_distance: cum === null ? "" : formatDistance(cum, unit),
    });

    const segFrom = endLabelBefore(si);
    const segTo = label(si, seg.splits.length - 1);
    const segBounds = bounds[si];
    const segStart = segBounds[0]?.[0] ?? null;
    const segEnd = segBounds[segBounds.length - 1]?.[1] ?? null;
    const segDistance =
      segStart !== null && segEnd !== null ? segEnd - segStart : null;
    const segTemplate =
      transit && options.separateTransit
        ? settings.transitTemplate
        : settings.segmentTemplate;

    items.push({
      id: `s${si}`,
      kind: "segment",
      segIdx: si,
      splitIdx: null,
      isTransit: transit,
      currentName: seg.name?.trim() ?? "",
      storedAutoName: seg.autoName,
      proposed:
        segFrom && segTo
          ? fillTemplate(
              segTemplate,
              tokensFor(segFrom, segTo, "", segDistance, segEnd, ""),
            ) || null
          : null,
      skipReason: segFrom && segTo ? null : "missing-place",
      distance: segDistance,
      fromLabel: segFrom,
      toLabel: segTo,
    });

    seg.splits.forEach((sp: SplitForm, sj) => {
      const from = sj === 0 ? segFrom : label(si, sj - 1);
      const to = label(si, sj);
      const [start, end] = bounds[si][sj];
      const sole = options.skipSoleSplit && seg.splits.length === 1;
      const stop =
        sp.rest_stop?.enabled && typeof sp.rest_stop.name === "string"
          ? cleanText(sp.rest_stop.name)
          : "";
      let proposed: string | null = null;
      let skipReason: AutoNameSkipReason | null = null;
      if (sole) skipReason = "sole-split";
      else if (!from || !to) skipReason = "missing-place";
      else
        proposed =
          fillTemplate(
            settings.splitTemplate,
            tokensFor(from, to, String(sj + 1), end - start, end, stop),
          ) || null;
      items.push({
        id: `${si}.${sj}`,
        kind: "split",
        segIdx: si,
        splitIdx: sj,
        isTransit: transit,
        currentName: sp.name?.trim() ?? "",
        storedAutoName: sp.autoName,
        proposed,
        skipReason,
        distance: end - start,
        fromLabel: from,
        toLabel: to,
      });
    });
  });
  return items;
}

/**
 * Auto-names that no longer match what their template gives: the place at
 * one end changed, or numbering moved. Names someone typed are left out, and
 * so is anything whose places aren't all looked up yet.
 */
export function findOutdatedAutoNames(
  input: Omit<AutoNameInput, "settings">,
): AutoNameItem[] {
  const settings = input.form.autoName;
  if (!settings) return [];
  return buildAutoNameItems({ ...input, settings }).filter(
    (it) =>
      it.storedAutoName !== undefined &&
      it.currentName === it.storedAutoName &&
      it.proposed !== null &&
      it.proposed !== it.storedAutoName,
  );
}

/** One string per set of outdated names, so a dismissed prompt stays away. */
export function outdatedSignature(items: AutoNameItem[]): string {
  return items.map((it) => `${it.id}=${it.proposed}`).join("|");
}

// ── Applying ─────────────────────────────────────────────────────────────────

/**
 * Drop corrections that change nothing, and, when every place on the course
 * has been looked up, corrections for places the course no longer passes.
 * With any lookup missing nothing is dropped for being unused, as a missing
 * or changed lookup would otherwise lose a correction the rider made.
 */
export function pruneOverrides(
  overrides: Record<string, string>,
  options: AutoNameOptions,
  labelsInUse: (string | null | undefined)[],
): Record<string, string> {
  const allKnown = labelsInUse.length > 0 && labelsInUse.every((l) => !!l);
  const inUse = new Set(
    labelsInUse.filter((l): l is string => !!l).map(placeKey),
  );
  const out: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const [rawKey, rawValue] of Object.entries(overrides)) {
    const key = cleanText(rawKey).slice(0, MAX_PLACE_LENGTH);
    const value = cleanText(rawValue).slice(0, MAX_PLACE_LENGTH);
    if (!key || !value) continue;
    if (value === defaultPlaceName(key, options)) continue;
    if (allKnown && !inUse.has(placeKey(key))) continue;
    const prevKey = seen.get(placeKey(key));
    if (prevKey !== undefined) delete out[prevKey];
    seen.set(placeKey(key), key);
    out[key] = value;
  }
  const keys = Object.keys(out);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_PLACE_OVERRIDES)))
    delete out[k];
  return out;
}

/** The plan with the chosen items renamed and the settings stored. */
export function applyAutoNames(
  form: CourseForm,
  items: AutoNameItem[],
  selectedIds: ReadonlySet<string>,
  settings: AutoNameSettings,
  labelsInUse: (string | null | undefined)[],
): CourseForm {
  const byId = new Map(items.map((it) => [it.id, it]));
  const pick = (id: string): string | null => {
    const it = byId.get(id);
    return it && selectedIds.has(id) && it.proposed !== null
      ? it.proposed
      : null;
  };
  return {
    ...form,
    autoName: {
      ...settings,
      placeOverrides: pruneOverrides(
        settings.placeOverrides,
        settings.options,
        labelsInUse,
      ),
    },
    segments: form.segments.map((seg, si) => {
      const segName = pick(`s${si}`);
      return {
        ...seg,
        ...(segName !== null ? { name: segName, autoName: segName } : {}),
        splits: seg.splits.map((sp, sj) => {
          const name = pick(`${si}.${sj}`);
          return name !== null ? { ...sp, name, autoName: name } : sp;
        }),
      };
    }),
  };
}

/** Keep the current names of these items: they stop counting as auto-named. */
export function keepCurrentNames(
  form: CourseForm,
  items: AutoNameItem[],
): CourseForm {
  const ids = new Set(items.map((it) => it.id));
  return {
    ...form,
    segments: form.segments.map((seg, si) => {
      const { autoName: _segAuto, ...segRest } = seg;
      void _segAuto;
      return {
        ...(ids.has(`s${si}`) ? segRest : seg),
        splits: seg.splits.map((sp, sj) => {
          if (!ids.has(`${si}.${sj}`)) return sp;
          const { autoName: _auto, ...rest } = sp;
          void _auto;
          return rest;
        }),
      };
    }),
  };
}

// ── Reading saved plans ──────────────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cleanTemplate(v: unknown, fallback: string): string {
  if (typeof v !== "string") return fallback;
  const t = v.replace(CONTROL_CHARS, " ");
  return t.length > MAX_TEMPLATE_LENGTH ? fallback : t;
}

/**
 * Settings read from a saved plan or a file, made safe: unknown shapes fall
 * back to defaults and bad corrections are dropped. Returns undefined when
 * there are no usable settings. Never throws.
 */
export function sanitizeAutoNameSettings(
  raw: unknown,
): AutoNameSettings | undefined {
  if (!isRecord(raw)) return undefined;
  const d = DEFAULT_AUTO_NAME_SETTINGS;
  const rawOpts = isRecord(raw.options) ? raw.options : {};
  const options = { ...DEFAULT_AUTO_NAME_OPTIONS };
  for (const k of Object.keys(options) as (keyof AutoNameOptions)[]) {
    if (typeof rawOpts[k] === "boolean") options[k] = rawOpts[k] as boolean;
  }
  const rawOverrides = isRecord(raw.placeOverrides) ? raw.placeOverrides : {};
  const strings: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawOverrides)) {
    if (typeof v === "string" && k.length <= MAX_PLACE_LENGTH * 2)
      strings[k] = v;
  }
  return {
    segmentTemplate: cleanTemplate(raw.segmentTemplate, d.segmentTemplate),
    splitTemplate: cleanTemplate(raw.splitTemplate, d.splitTemplate),
    transitTemplate: cleanTemplate(raw.transitTemplate, d.transitTemplate),
    options,
    // No labels passed: nothing is dropped for being unused here.
    placeOverrides: pruneOverrides(strings, options, [null]),
  };
}

function cleanStoredName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t.length <= MAX_NAME_LENGTH ? t : undefined;
}

/**
 * The plan with its Auto-Name fields made safe: values of the wrong type or
 * size are fixed or removed. Never throws.
 */
export function sanitizeLoadedAutoName<T extends CourseForm>(form: T): T {
  if (!isRecord(form)) return form;
  const segments = Array.isArray(form.segments) ? form.segments : null;
  const next = { ...form } as T;
  if ("autoName" in form) {
    const settings = sanitizeAutoNameSettings(form.autoName);
    if (settings) next.autoName = settings;
    else delete next.autoName;
  }
  if (segments) {
    next.segments = segments.map((seg) => {
      if (!isRecord(seg)) return seg;
      const s = { ...seg } as SegmentForm;
      if ("autoName" in seg) {
        const v = cleanStoredName(seg.autoName);
        if (v === undefined) delete s.autoName;
        else s.autoName = v;
      }
      if (Array.isArray(seg.splits)) {
        s.splits = seg.splits.map((sp) => {
          if (!isRecord(sp) || !("autoName" in sp)) return sp;
          const v = cleanStoredName(sp.autoName);
          const copy = { ...sp } as SplitForm;
          if (v === undefined) delete copy.autoName;
          else copy.autoName = v;
          return copy;
        });
      }
      return s;
    });
  }
  return next;
}

// ── Undo ─────────────────────────────────────────────────────────────────────

export interface AutoNameSnapshot {
  settings: AutoNameSettings | undefined;
  segments: {
    name?: string;
    autoName?: string;
    splits: { name?: string; autoName?: string }[];
  }[];
}

/** The names and Auto-Name fields of a plan, to put back on Undo. */
export function snapshotNames(form: CourseForm): AutoNameSnapshot {
  return {
    settings: form.autoName,
    segments: form.segments.map((seg) => ({
      name: seg.name,
      autoName: seg.autoName,
      splits: seg.splits.map((sp) => ({
        name: sp.name,
        autoName: sp.autoName,
      })),
    })),
  };
}

/** Whether a snapshot still fits the plan's segments and splits. */
export function snapshotFits(
  form: CourseForm,
  snap: AutoNameSnapshot,
): boolean {
  return (
    snap.segments.length === form.segments.length &&
    snap.segments.every(
      (s, i) => s.splits.length === form.segments[i].splits.length,
    )
  );
}

/**
 * The plan with only its names and Auto-Name fields put back, so other edits
 * made since are kept. Unchanged if segments or splits were added or removed.
 */
export function restoreNames(
  form: CourseForm,
  snap: AutoNameSnapshot,
): CourseForm {
  if (!snapshotFits(form, snap)) return form;
  const put = <T extends { name?: string; autoName?: string }>(
    obj: T,
    from: { name?: string; autoName?: string },
  ): T => {
    const out = { ...obj, name: from.name };
    if (from.autoName === undefined) delete out.autoName;
    else out.autoName = from.autoName;
    return out;
  };
  const next: CourseForm = {
    ...form,
    segments: form.segments.map((seg, si) => ({
      ...put(seg, snap.segments[si]),
      splits: seg.splits.map((sp, sj) => put(sp, snap.segments[si].splits[sj])),
    })),
  };
  if (snap.settings === undefined) delete next.autoName;
  else next.autoName = snap.settings;
  return next;
}
