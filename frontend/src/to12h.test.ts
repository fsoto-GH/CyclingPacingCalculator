import { describe, expect, it } from "vitest";
import { formatTime24To12h } from "./timeMath";
import { to12h } from "./serialization";

// "24:00" is a closing time at the end of the day, i.e. midnight.
describe("24h → 12h time formatting", () => {
  const cases: Array<[string, string, string]> = [
    ["0:00", "12:00 AM", "12:00 AM"],
    ["00:30", "12:30 AM", "12:30 AM"],
    ["9:05", "9:05 AM", "09:05 AM"],
    ["12:00", "12:00 PM", "12:00 PM"],
    ["13:45", "1:45 PM", "01:45 PM"],
    ["23:59", "11:59 PM", "11:59 PM"],
    ["24:00", "12:00 AM", "12:00 AM"],
  ];

  it.each(cases)("%s", (input, display, serialized) => {
    expect(formatTime24To12h(input)).toBe(display);
    expect(to12h(input)).toBe(serialized);
  });
});
