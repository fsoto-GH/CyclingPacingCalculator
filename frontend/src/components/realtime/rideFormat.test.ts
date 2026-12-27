import { describe, expect, it } from "vitest";
import { withPlaceNames } from "../../realtime/ridePlan";
import type { Checkins, GapWarning, RideSnapshot } from "../../realtime/types";
import {
  biggestChanges,
  clockFrom,
  firstUnmentioned,
  stopText,
  warningText,
} from "./rideFormat";
import { at, evaluation, ref, snapshot, statusOf, TZ } from "./testRide";

const named = (...names: string[]): RideSnapshot => ({
  ...snapshot,
  checkpoints: names.map((name, i) => ({ ...snapshot.checkpoints[i], name })),
});
const placeNames = (...names: string[]) =>
  withPlaceNames(named("Start", ...names)).checkpoints.slice(1).map((c) => c.name);

describe("withPlaceNames", () => {
  it("shortens names that meet a neighbour's, in any of the usual forms", () => {
    expect(placeNames("Chicago to Milwaukee", "milwaukee → Green Bay")).toEqual([
      "Milwaukee",
      "Green Bay",
    ]);
    expect(placeNames("Transit: Gary - Chicago", "L1.2 Chicago - Milwaukee")).toEqual([
      "Chicago",
      "Milwaukee",
    ]);
  });

  it("leaves other names whole", () => {
    const names = ["Push to Summit", "Farm to Market to Home", "Home to Winston-Salem"];
    expect(placeNames(...names)).toEqual(names);
  });
});

it("clockFrom names the date once it is over 6 days away", () => {
  expect(clockFrom(at("07:00"), TZ, at("20:00"))).toBe("7:00 AM");
  expect(clockFrom(at("07:00"), TZ, at("20:00", 16))).toBe("Sun 7:00 AM");
  expect(clockFrom(at("07:00"), TZ, at("20:00", 24))).toBe("Sun, Jun 14, 7:00 AM");
  expect(clockFrom(at("07:00"), TZ, "2027-06-14T12:00:00Z")).toBe("Sun, Jun 14, 2026, 7:00 AM");
});

it("a stop that opens before the rider leaves isn't called closed", () => {
  const e = evaluation({
    state: "closed",
    eta: at("05:00", 15),
    closedForSec: 6 * 3600,
    opensInSec: 3600,
    opensAt: at("06:00", 15),
  });
  expect(stopText(e, { departure: at("07:00", 15) })).toBe("Opens 6:00 AM, before you leave");
  expect(stopText(e, { departure: at("05:30", 15) })).toBe("Closed when you arrive, opens 6:00 AM");
});

describe("warningText", () => {
  const early = {
    state: "not-open-yet" as const,
    eta: at("22:05"),
    opensInSec: 40 * 60,
    opensAt: at("22:45"),
  };
  const w = (over: Partial<GapWarning>): string =>
    warningText(
      {
        kind: "stock-up",
        stockUpAt: ref(1, "Kwik Trip"),
        atStockUpNow: false,
        assumesLeavingNow: false,
        closed: [ref(2, "Kwik Trip", early)],
        nextOpen: ref(4, "Casey's"),
        distance: 110,
        durationSec: 8 * 3600,
        ...over,
      },
      snapshot,
      0,
    ).body;

  it("says when a closed stop opens", () => {
    expect(w({})).toContain("Green Bay opens 10:45 PM, 40 min after you arrive.");
    expect(w({ closed: [ref(2, "A", early), ref(3, "B", early)] })).toContain(
      "Green Bay and Marinette won't be open yet.",
    );
  });

  it("starts with 'If you leave now' when the times assume it", () => {
    expect(w({ assumesLeavingNow: true, atStockUpNow: true })).toMatch(
      /^If you leave now, Green Bay opens/,
    );
  });

  it("notes a next stop that is closing soon or opens later", () => {
    expect(w({ nextOpen: ref(4, "C", { state: "closing-soon", spareSec: 420 }) })).toContain(
      "Next open stop: Finish, 110 mi, about 8 h (7 min to spare).",
    );
    const shut = { ...early, eta: at("05:50", 15), opensAt: at("06:00", 15), opensInSec: 600 };
    expect(w({ nextOpen: ref(4, "C", shut) })).toContain(
      "Next usable stop: Finish, 110 mi, about 8 h (opens 6:00 AM, 10 min wait).",
    );
  });

  it("says when the place to stock up opens, if it is shut on arrival", () => {
    // Manitowoc has a 20 minute stop planned.
    const shut = { ...early, eta: at("19:38"), opensAt: at("19:50"), opensInSec: 720 };
    const stockUpAt = ref(1, "Kwik Trip", shut);
    expect(w({ stockUpAt })).toContain("Manitowoc opens 7:50 PM, before you leave.");
    expect(w({ stockUpAt, atStockUpNow: true })).toContain("Manitowoc opens 7:50 PM, in 12 min.");
  });
});

it("firstUnmentioned skips stops at or before the last logged checkpoint", () => {
  const changed = evaluation({ changedByDelay: true });
  const status = statusOf({ latestIdx: 2 }, {}, { 2: { stop: changed }, 3: { stop: changed } });
  expect(firstUnmentioned(status)).toBe("3-checkpoint");
});

it("biggestChanges counts time at a stop apart from the leg after it", () => {
  const checkins: Checkins = {
    0: { arrivedAt: null, departedAt: at("07:00") },
    1: { arrivedAt: at("19:10"), departedAt: at("20:10") },
    2: { arrivedAt: at("23:00"), departedAt: null },
  };
  expect(biggestChanges(snapshot, statusOf({ latestIdx: 2 }, checkins).checkpoints)).toEqual({
    gain: { minutes: -10, where: "Start to Manitowoc" },
    loss: { minutes: 40, where: "at Manitowoc" },
  });
});
