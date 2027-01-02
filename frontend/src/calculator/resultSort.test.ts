import { describe, expect, it } from "vitest";
import { sortResults } from "./resultSort";
import type { ResultEta, ResultEtaStatus } from "./resultEta";

const eta = (status: ResultEtaStatus | null): ResultEta => ({
  iso: "",
  time: "",
  status,
  statusWord: null,
  hoursLabel: null,
  nearDetail: null,
});

const list = [
  { id: "closed-near", distanceM: 100, s: "closed" as const },
  { id: "unknown", distanceM: 50, s: null },
  { id: "open-far", distanceM: 900, s: "open" as const },
  { id: "near-close", distanceM: 300, s: "near-close" as const },
  { id: "open-near", distanceM: 200, s: "open" as const },
  { id: "near-open", distanceM: 400, s: "near-open" as const },
];
const etaOf = (a: (typeof list)[number]) => eta(a.s);
const ids = (xs: typeof list) => xs.map((a) => a.id);

describe("sortResults", () => {
  it("keeps the search's order by default", () => {
    expect(sortResults(list, "default", etaOf)).toBe(list);
  });

  it("sorts by distance", () => {
    expect(ids(sortResults(list, "distance", etaOf))).toEqual([
      "unknown",
      "closed-near",
      "open-near",
      "near-close",
      "near-open",
      "open-far",
    ]);
  });

  it("sorts open, near open, near close, closed, unknown; then distance", () => {
    expect(ids(sortResults(list, "eta", etaOf))).toEqual([
      "open-near",
      "open-far",
      "near-open",
      "near-close",
      "closed-near",
      "unknown",
    ]);
  });

  it("treats a result with no ETA as unknown", () => {
    expect(ids(sortResults(list.slice(0, 3), "eta", () => null))).toEqual([
      "unknown",
      "closed-near",
      "open-far",
    ]);
  });
});
