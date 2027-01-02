import { describe, expect, it } from "vitest";
import { computeRideStatus, timeAdvice } from "../../calculator/realtimeRide";
import { stopEtaInfo, stopStatusAt } from "../../calculator/openingHours";
import type { DayHoursEntry } from "../../types";
import { withPlaceNames } from "../../realtime/ridePlan";
import type {
  Checkins,
  GapWarning,
  RideCheckpoint,
  RideSnapshot,
} from "../../realtime/types";
import {
  biggestChanges,
  clockFrom,
  dateText,
  deltaMinutes,
  firstUnmentioned,
  rideDayText,
  shownMinutesBetween,
  stopBadge,
  timeAdviceText,
  warningText,
} from "./rideFormat";
import { at, evaluation, ref, snapshot, statusOf, TZ } from "./testRide";

const named = (...names: string[]): RideSnapshot => ({
  ...snapshot,
  checkpoints: names.map((name, i) => ({ ...snapshot.checkpoints[i], name })),
});
const placeNames = (...names: string[]) =>
  withPlaceNames(named("Start", ...names))
    .checkpoints.slice(1)
    .map((c) => c.name);

describe("withPlaceNames", () => {
  it("shortens names that meet a neighbour's, in any of the usual forms", () => {
    expect(placeNames("Chicago to Milwaukee", "milwaukee → Green Bay")).toEqual(
      ["Milwaukee", "Green Bay"],
    );
    expect(
      placeNames("Transit: Gary - Chicago", "L1.2 Chicago - Milwaukee"),
    ).toEqual(["Chicago", "Milwaukee"]);
  });

  it("leaves other names whole", () => {
    const names = [
      "Push to Summit",
      "Farm to Market to Home",
      "Home to Winston-Salem",
    ];
    expect(placeNames(...names)).toEqual(names);
  });
});

it("clockFrom names the date once it is over 6 days away", () => {
  expect(clockFrom(at("07:00"), TZ, at("20:00"))).toBe("7:00 AM");
  expect(clockFrom(at("07:00"), TZ, at("20:00", 16))).toBe("Sun 7:00 AM");
  expect(clockFrom(at("07:00"), TZ, at("20:00", 24))).toBe(
    "Sun, Jun 14, 7:00 AM",
  );
  expect(clockFrom(at("07:00"), TZ, "2027-06-14T12:00:00Z")).toBe(
    "Sun, Jun 14, 2026, 7:00 AM",
  );
});

it("counts the ride's days by local date, from the start that was logged", () => {
  expect(dateText(at("07:00"), TZ, at("20:00"))).toBe("Sun, Jun 14");
  expect(dateText(at("07:00"), TZ, "2027-06-14T12:00:00Z")).toBe(
    "Sun, Jun 14, 2026",
  );
  const day = (iso: string, checkins: Checkins = {}) =>
    rideDayText(iso, TZ, snapshot, checkins);
  expect(day(at("23:59", 13))).toBeNull();
  expect(day(at("00:01"))).toBe("Day 1");
  expect(day(at("00:01", 15))).toBe("Day 2");
  const early = { 0: { arrivedAt: null, departedAt: at("23:30", 13) } };
  expect(day(at("00:01", 15), early)).toBe("Day 3");
});

describe("stopBadge", () => {
  const badge = (
    e: Parameters<typeof evaluation>[0],
    opts?: Parameters<typeof stopBadge>[1],
  ) => {
    const { tone, label, detail } = stopBadge(evaluation(e), opts);
    return [tone, label, detail];
  };
  const shut = {
    state: "closed" as const,
    eta: at("05:00", 15),
    spareSec: null,
    closedForSec: 6 * 3600,
    opensInSec: 3600,
    closesAt: at("23:00"),
    opensAt: at("06:00", 15),
  };

  it("open: around the clock, or until when", () => {
    expect(badge({ spareSec: null, closesAt: null })).toEqual([
      "open",
      "24/7",
      "",
    ]);
    expect(badge({})).toEqual(["open", "Open", "until 11:00 PM"]);
    expect(badge({ closesAt: at("02:00", 15) })).toEqual([
      "open",
      "Open",
      "until Mon 2:00 AM",
    ]);
  });

  it("near close, with the time to spare", () => {
    expect(badge({ state: "closing-soon", spareSec: 420 })).toEqual([
      "near-close",
      "Near close",
      "closes 11:00 PM, 7 min to spare",
    ]);
  });

  it("near open, before the opening and after it", () => {
    expect(
      badge({
        ...shut,
        state: "not-open-yet",
        nearOpen: true,
        opensInSec: 600,
      }),
    ).toEqual(["near-open", "Near open", "opens 6:00 AM, 10 min wait"]);
    const after = { nearOpen: true, eta: at("06:05"), opensAt: at("06:00") };
    expect(badge(after)).toEqual([
      "near-open",
      "Near open",
      "opens 6:00 AM, 5 min before you arrive",
    ]);
    // The rider is there already, and it is open.
    expect(badge(after, { here: true })[1]).toBe("Open");
  });

  it("not open yet beyond the margin is closed, with the wait", () => {
    expect(badge({ ...shut, state: "not-open-yet" })).toEqual([
      "closed",
      "Closed",
      "opens 6:00 AM, 1 h wait",
    ]);
  });

  it("closed: just before arriving, long before, or on the plan too", () => {
    const late = {
      ...shut,
      eta: at("23:09"),
      closedForSec: 540,
      opensInSec: 6.85 * 3600,
    };
    expect(badge(late)[2]).toBe("closes 11:00 PM, 9 min before you arrive");
    expect(badge(late, { here: true })[2]).toBe("opens Mon 6:00 AM");
    expect(badge(shut)[2]).toBe("opens 6:00 AM");
    expect(badge({ ...shut, plannedState: "closed" })[2]).toBe(
      "opens 6:00 AM, closed on plan too",
    );
  });

  it("says when a closed stop opens before the rider leaves", () => {
    expect(badge(shut, { departure: at("07:00", 15) })[2]).toBe(
      "opens 6:00 AM, before you leave",
    );
    expect(badge(shut, { departure: at("05:30", 15) })[2]).toBe(
      "opens 6:00 AM",
    );
  });

  it("gives the Race Sheet's badge for any Near open and Near close setting", () => {
    const clockOf = (min: number) =>
      `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    let nearOpen = 0;
    let nearClose = 0;
    for (const [open, close] of [
      [360, 1320],
      [1080, 120],
    ])
      for (const [etaMarginOpen, etaMarginClose] of [
        [0, 0],
        [15, 7],
        [45, 30],
        [90, 60],
      ]) {
        const allDays: DayHoursEntry = {
          mode: "hours",
          opens: clockOf(open),
          closes: clockOf(close),
        };
        const shop = { ...snapshot.checkpoints[2].stop!, allDays };
        for (let min = 0; min < 1440; min++) {
          const eta = at(clockOf(min));
          const e = stopStatusAt(shop, eta, TZ, {
            etaMarginOpen,
            etaMarginClose,
          });
          const { tone } = stopBadge({
            ...e,
            plannedState: "open",
            changedByDelay: false,
          });
          const sheet = stopEtaInfo(
            shop,
            eta,
            TZ,
            etaMarginOpen,
            etaMarginClose,
          );
          expect([min, tone]).toEqual([min, sheet?.status]);
          if (tone === "near-open") nearOpen++;
          if (tone === "near-close") nearClose++;
        }
      }
    // Minutes either side of opening, and before closing, for both shops.
    expect(nearOpen).toBe(2 * (1 + 31 + 91 + 181));
    expect(nearClose).toBe(2 * (0 + 7 + 30 + 60));
  });

  it("unknown", () => {
    expect(badge({ state: "unknown", eta: null })[1]).toBe("ETA unknown");
    expect(badge({ state: "unknown" })[1]).toBe("Hours unknown");
  });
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
    expect(w({})).toContain(
      "Green Bay opens 10:45 PM, 40 min after you arrive.",
    );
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
    expect(
      w({ nextOpen: ref(4, "C", { state: "closing-soon", spareSec: 420 }) }),
    ).toContain("Next open stop: Finish, 110 mi, about 8 h (7 min to spare).");
    const shut = {
      ...early,
      eta: at("05:50", 15),
      opensAt: at("06:00", 15),
      opensInSec: 600,
    };
    expect(w({ nextOpen: ref(4, "C", shut) })).toContain(
      "Next usable stop: Finish, 110 mi, about 8 h (opens 6:00 AM, 10 min wait).",
    );
  });

  it("says when the place to stock up opens, if it is shut on arrival", () => {
    // Manitowoc has a 20 minute stop planned.
    const shut = {
      ...early,
      eta: at("19:38"),
      opensAt: at("19:50"),
      opensInSec: 720,
    };
    const stockUpAt = ref(1, "Kwik Trip", shut);
    expect(w({ stockUpAt })).toContain(
      "Manitowoc opens 7:50 PM, before you leave.",
    );
    expect(w({ stockUpAt, atStockUpNow: true })).toContain(
      "Manitowoc opens 7:50 PM, in 12 min.",
    );
  });
});

describe("timeAdviceText", () => {
  type Extra = Partial<RideCheckpoint>;
  const later = (iso: string, min: number) =>
    new Date(Date.parse(iso) + min * 60_000).toISOString();
  /** Start 07:00, A at 10:00, then B, C, D… from 13:00, an hour apart. Each
   *  has the minutes of adjustment given. */
  const plan = (
    minutes: number[],
    extra: Record<string, Extra> = {},
  ): RideSnapshot => {
    const [start, , , , finish] = snapshot.checkpoints;
    const point = (
      name: string,
      arrival: string,
      min: number,
    ): RideCheckpoint => ({
      ...finish,
      name,
      plannedArrival: arrival,
      plannedDeparture: later(arrival, min + (extra[name]?.sleepSec ?? 0) / 60),
      adjustmentSec: min * 60,
      ...extra[name],
    });
    return {
      ...snapshot,
      checkpoints: [
        start,
        point("A", at("10:00"), 0),
        ...minutes.map((min, i) =>
          point(String.fromCharCode(66 + i), later(at("13:00"), i * 60), min),
        ),
        { ...finish, plannedArrival: at("23:00") },
      ],
    };
  };
  const margins = { etaMarginOpen: 15, etaMarginClose: 7 };
  const say = (
    s: RideSnapshot,
    checkins: Checkins,
    now: string,
    warning: GapWarning | null = null,
  ) => {
    const status = {
      ...computeRideStatus(s, checkins, Date.parse(now), margins),
      warning,
    };
    const advice = timeAdvice(s, status, Date.parse(now));
    return advice && timeAdviceText(advice, s, status);
  };
  /** Riding on from A, `min` behind. */
  const behind = (
    min: number,
    minutes: number[],
    extra?: Record<string, Extra>,
    warning?: GapWarning,
  ) => {
    const leftA = {
      1: { arrivedAt: null, departedAt: later(at("10:00"), min) },
    };
    return say(
      plan(minutes, extra),
      leftA,
      later(at("10:00"), min + 1),
      warning,
    );
  };
  const arrivedB = (time: string, departed: string | null = null) => ({
    2: { arrivedAt: at(time), departedAt: departed && at(departed) },
  });
  const shop = snapshot.checkpoints[2].stop!;

  it("names the stops that are each enough", () => {
    expect(behind(6, [10, 20])).toBe(
      "Cut 6 min at B or C to get back on plan.",
    );
    expect(behind(10, [6, 7, 20])).toBe("Cut 10 min at D to get back on plan.");
    expect(behind(7, [-10, 10])).toBe("Cut 7 min at C to get back on plan.");
    expect(behind(6, [10, 20, 30])).toBe(
      "Cut 6 min at B, C or a later stop to get back on plan.",
    );
    expect(behind(65, [90])).toBe("Cut 1 h 5 min at B to get back on plan.");
  });

  it("is absent when on time or ahead", () => {
    expect(behind(5, [10, 20])).toBeNull();
    expect(behind(-20, [10, 20])).toBeNull();
  });

  it("adds up as few stops as will do", () => {
    expect(behind(25, [10, 20])).toBe(
      "Cut 25 min in total at B and C to get back on plan.",
    );
    expect(behind(25, [15, 5, 20])).toBe(
      "Cut 25 min in total at B and D to get back on plan.",
    );
    expect(behind(38, [10, 10, 10, 10])).toBe(
      "Cut 38 min in total at B, C and 2 more to get back on plan.",
    );
  });

  it("says how near skipping them all gets", () => {
    expect(behind(20, [15])).toBe("Skipping B gets you to 5 min behind.");
    expect(behind(20, [5, 10])).toBe(
      "Skipping both stops gets you to 5 min behind.",
    );
    expect(behind(18, [5, 10])).toBe(
      "Skipping both stops gets you to 3 min behind.",
    );
    expect(behind(120, [5, 10, 15, 20])).toBe(
      "Skipping all 4 stops gets you to 1 h 10 min behind.",
    );
  });

  it("says cutting where the rider can't skip the stop", () => {
    const cut = "Cutting 15 min in total at B and C gets you to 5 min behind.";
    expect(behind(20, [5, 10], { B: { sleepSec: 28800 } })).toBe(cut);
    expect(behind(20, [15], { B: { sleepSec: 28800 } })).toBe(
      "Cutting 15 min at B gets you to 5 min behind.",
    );
    const stockUp = (where: "checkpoint" | "intermediate"): GapWarning => ({
      kind: "stock-up",
      stockUpAt: ref(3, "Shop", {}, where),
      atStockUpNow: false,
      assumesLeavingNow: false,
      closed: [ref(4, "Bar")],
      nextOpen: null,
      distance: 50,
      durationSec: 3600,
    });
    expect(behind(20, [5, 10], {}, stockUp("checkpoint"))).toBe(cut);
    expect(behind(20, [5, 10], {}, stockUp("intermediate"))).toMatch(
      /^Skipping both/,
    );
    // At B, with all of its 5 minutes left.
    expect(say(plan([5, 10]), arrivedB("13:20"), at("13:20"))).toBe(cut);
  });

  it("says cutting where 'both' could mean another stop ahead", () => {
    const cut = "Cutting 15 min in total at B and C gets you to 5 min behind.";
    expect(behind(20, [5, 10, 0])).toMatch(/^Skipping both/);
    expect(behind(20, [5, 10, 0], { D: { stop: shop } })).toBe(cut);
    expect(behind(20, [5, 10, 0], { D: { sleepSec: 28800 } })).toBe(cut);
    const kiosk = {
      ...shop,
      courseDistance: 1,
      plannedEta: at("12:00"),
      timezone: TZ,
    };
    expect(behind(20, [5, 10], { B: { intermediateStop: kiosk } })).toBe(cut);
    // One stop is named, so it is clear.
    expect(behind(20, [15, 0], { C: { stop: shop } })).toBe(
      "Skipping B gets you to 5 min behind.",
    );
  });

  it("follows the stop the rider is at", () => {
    const s = plan([10, 20]);
    const orC = "Cut 6 min at B or C to get back on plan.";
    const onlyC = "Cut 6 min at C to get back on plan.";
    expect(say(s, arrivedB("13:06"), at("13:09"))).toBe(orC);
    expect(say(s, arrivedB("13:06"), at("13:13"))).toBe(onlyC);
    expect(say(s, arrivedB("13:06", "13:16"), at("13:17"))).toBe(onlyC);
  });

  it("starts with 'If you leave now' after staying too long", () => {
    // A stop of 30 minutes at A, planned to 10:30.
    const s = plan([10, 20], {
      A: { adjustmentSec: 1800, plannedDeparture: at("10:30") },
    });
    const checkins = { 1: { arrivedAt: at("10:18"), departedAt: null } };
    expect(say(s, checkins, at("10:58"))).toBe(
      "If you leave now, cut 28 min in total at B and C to get back on plan.",
    );
    expect(say(s, checkins, at("11:10"))).toBe(
      "If you leave now, skipping both stops gets you to 10 min behind.",
    );
    // The same minutes as the headline, then as the stop's card.
    const advice = (now: string) => {
      const status = computeRideStatus(s, checkins, Date.parse(now), margins);
      return [
        timeAdvice(s, status, Date.parse(now))?.behindMin,
        status,
      ] as const;
    };
    const [before, status] = advice(at("10:48"));
    expect(before).toBe(deltaMinutes(s.checkpoints[1], status.checkpoints[1]));
    expect(advice(at("10:58"))[0]).toBe(
      shownMinutesBetween(at("10:30"), at("10:58")),
    );
  });

  it("goes by the stop where a checkpoint is only a number", () => {
    const named = (stop: Partial<typeof shop> | null) =>
      behind(6, [10], {
        B: { name: "Split 3", stop: stop && { ...shop, ...stop } },
      });
    expect(named({})).toBe("Cut 6 min at Kwik Trip to get back on plan.");
    expect(named({ name: " ", address: "1 Main St" })).toContain(
      "at 1 Main St to",
    );
    expect(named({ name: "" })).toContain("at Split 3 to");
    expect(named(null)).toContain("at Split 3 to");
  });
});

it("firstUnmentioned skips stops at or before the last logged checkpoint", () => {
  const changed = evaluation({ changedByDelay: true });
  const status = statusOf(
    { latestIdx: 2 },
    {},
    { 2: { stop: changed }, 3: { stop: changed } },
  );
  expect(firstUnmentioned(status)).toBe("3-checkpoint");
});

it("biggestChanges counts time at a stop apart from the leg after it", () => {
  const checkins: Checkins = {
    0: { arrivedAt: null, departedAt: at("07:00") },
    1: { arrivedAt: at("19:10"), departedAt: at("20:10") },
    2: { arrivedAt: at("23:00"), departedAt: null },
  };
  expect(
    biggestChanges(snapshot, statusOf({ latestIdx: 2 }, checkins).checkpoints),
  ).toEqual({
    gain: { minutes: -10, where: "Start to Manitowoc" },
    loss: { minutes: 40, where: "at Manitowoc" },
  });
});
