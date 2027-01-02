import { describe, expect, it } from "vitest";
import { moveSplitEnd } from "./moveSplitEnd";

const split = (distance: string, stopDist?: string) => ({
  distance,
  intermediate_stop: stopDist
    ? { enabled: true, distance: stopDist }
    : { enabled: false, distance: "" },
});

describe("moveSplitEnd, distance mode", () => {
  const segs = [
    { splits: [split("50"), split("40", "25")] },
    { splits: [split("30")] },
  ];

  it("lengthens the split and shortens the next by the same amount", () => {
    // Split 1 runs km 50 → 90; move its end to km 92.5.
    const out = moveSplitEnd(segs, 0, 1, 92.5, 50, "distance", "metric")!;
    expect(out[0].splits[1].distance).toBe("42.5");
    expect(out[1].splits[0].distance).toBe("27.5");
    expect(out[0].splits[0]).toBe(segs[0].splits[0]);
  });

  it("moves the next split's intermediate stop back so it stays in place", () => {
    const out = moveSplitEnd(segs, 0, 0, 52, 0, "distance", "metric")!;
    expect(out[0].splits[0].distance).toBe("52");
    expect(out[0].splits[1].distance).toBe("38");
    expect(out[0].splits[1].intermediate_stop.distance).toBe("23.000");
  });

  it("works in miles and when the end moves earlier", () => {
    // 10 mi split from 0; move the end to 9.2 mi.
    const s = [{ splits: [split("10"), split("5")] }];
    const out = moveSplitEnd(
      s,
      0,
      0,
      9.2 * 1.60934,
      0,
      "distance",
      "imperial",
    )!;
    expect(out[0].splits[0].distance).toBe("9.2");
    expect(out[0].splits[1].distance).toBe("5.8");
  });

  it("refuses a move that leaves the next split with no length", () => {
    expect(moveSplitEnd(segs, 0, 1, 120, 50, "distance", "metric")).toBeNull();
    expect(moveSplitEnd(segs, 0, 1, 40, 50, "distance", "metric")).toBeNull();
  });

  it("refuses a move that reaches or passes the next split's stop", () => {
    // Split 0 runs km 0 → 50; split 1's stop is 1 km in, at km 51.
    const s = [{ splits: [split("50"), split("40", "1")] }];
    expect(moveSplitEnd(s, 0, 0, 52, 0, "distance", "metric")).toBeNull();
    expect(moveSplitEnd(s, 0, 0, 51, 0, "distance", "metric")).toBeNull();
    const out = moveSplitEnd(s, 0, 0, 50.5, 0, "distance", "metric")!;
    expect(out[0].splits[1].intermediate_stop.distance).toBe("0.500");
  });

  it("ignores a disabled stop on the next split", () => {
    const s = [
      {
        splits: [
          split("50"),
          {
            distance: "40",
            intermediate_stop: { enabled: false, distance: "1" },
          },
        ],
      },
    ];
    const out = moveSplitEnd(s, 0, 0, 52, 0, "distance", "metric")!;
    expect(out[0].splits[1].distance).toBe("38");
    expect(out[0].splits[1].intermediate_stop.distance).toBe("1");
  });

  it("changes only this split when it is the last", () => {
    const out = moveSplitEnd(segs, 1, 0, 125, 90, "distance", "metric")!;
    expect(out[1].splits[0].distance).toBe("35");
  });
});

describe("moveSplitEnd, target distance mode", () => {
  const segs = [
    { splits: [split("50"), split("90")] },
    { splits: [split("120")] },
  ];

  it("sets the end mark and leaves the next split alone", () => {
    const out = moveSplitEnd(
      segs,
      0,
      1,
      92.5,
      50,
      "target_distance",
      "metric",
    )!;
    expect(out[0].splits[1].distance).toBe("92.5");
    expect(out[1].splits[0]).toBe(segs[1].splits[0]);
  });

  it("refuses an end at or past the next split's stop", () => {
    // Split 1 (km 50 → 90) has its stop at the km 51 mark.
    const s = [{ splits: [split("50", "20"), split("90", "51")] }];
    expect(
      moveSplitEnd(s, 0, 0, 52, 0, "target_distance", "metric"),
    ).toBeNull();
    expect(
      moveSplitEnd(s, 0, 0, 51, 0, "target_distance", "metric"),
    ).toBeNull();
    expect(
      moveSplitEnd(s, 0, 0, 50.5, 0, "target_distance", "metric")![0].splits[0]
        .distance,
    ).toBe("50.5");
  });

  it("refuses an end at or past the next split's end", () => {
    expect(
      moveSplitEnd(segs, 0, 1, 120, 50, "target_distance", "metric"),
    ).toBeNull();
  });
});
