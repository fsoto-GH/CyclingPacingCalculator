// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayHoursEntry, RestStopForm } from "../types";
import type { PlaceDetailsResult } from "../api";

const settings = {
  user: { id: "u" } as unknown,
  enableServerFunctions: true,
  enableGooglePlaces: true,
};
vi.mock("../AppSettingsContext", () => ({ useAppSettings: () => settings }));
const fetchPlaceDetails = vi.fn<[string], Promise<PlaceDetailsResult>>();
vi.mock("../api", () => ({
  fetchPlaceDetails: (id: string) => fetchPlaceDetails(id),
}));

import CheckPlaceChanges from "./CheckPlaceChanges";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  settings.user = { id: "u" };
  fetchPlaceDetails.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const daily: DayHoursEntry = { mode: "hours", opens: "06:00", closes: "22:00" };
const stop: RestStopForm = {
  enabled: true,
  name: "Shell",
  address: "1 Main St",
  alt: "",
  lat: 45.87,
  lon: -84.73,
  googlePlaceId: "old_id_123",
  sameHoursEveryDay: true,
  allDays: daily,
  perDay: [daily, daily, daily, daily, daily, daily, daily],
};
const found = (over: Partial<PlaceDetailsResult>): PlaceDetailsResult => ({
  status: "found",
  place_id: "old_id_123",
  name: "Shell",
  address: "1 Main St",
  lat: 45.87,
  lon: -84.73,
  hours: null,
  raw_hours: null,
  business_status: "OPERATIONAL",
  ...over,
});

async function clickCheck() {
  await act(async () => {
    (host.querySelector(".rs-check-changes") as HTMLButtonElement).click();
  });
}

describe("CheckPlaceChanges", () => {
  it("hides without a Google place or when signed out", () => {
    act(() =>
      root.render(
        <CheckPlaceChanges
          stop={{ ...stop, googlePlaceId: null }}
          unitSystem="metric"
          onApply={() => {}}
        />,
      ),
    );
    expect(host.querySelector("button")).toBeNull();
    settings.user = null;
    act(() =>
      root.render(
        <CheckPlaceChanges
          stop={stop}
          unitSystem="metric"
          onApply={() => {}}
        />,
      ),
    );
    expect(host.querySelector("button")).toBeNull();
  });

  const clickButton = (label: string) =>
    act(() =>
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === label)!
        .click(),
    );
  const box = (label: string) =>
    Array.from(host.querySelectorAll<HTMLLabelElement>(".place-changes__row"))
      .find(
        (r) => r.querySelector(".place-changes__field")!.textContent === label,
      )!
      .querySelector("input")!;

  it("applies only the changes left checked", async () => {
    fetchPlaceDetails.mockResolvedValue(
      found({
        name: "Shell Express",
        address: "2 Main St",
        place_id: "new_id_456",
      }),
    );
    const onApply = vi.fn();
    act(() =>
      root.render(
        <CheckPlaceChanges stop={stop} unitSystem="metric" onApply={onApply} />,
      ),
    );
    await clickCheck();
    expect(fetchPlaceDetails).toHaveBeenCalledWith("old_id_123");
    const boxes = host.querySelectorAll<HTMLInputElement>(
      ".place-changes__list input",
    );
    expect(boxes.length).toBe(2);
    expect(Array.from(boxes).every((b) => b.checked)).toBe(true);
    act(() => boxes[1].click()); // leave the address as saved
    const applyBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Apply selected",
    )!;
    act(() => applyBtn.click());
    // Google returned no hours, so the saved ones aren't confirmed.
    expect(onApply).toHaveBeenCalledWith({
      googlePlaceId: "new_id_456",
      name: "Shell Express",
    });
  });

  const satLate: DayHoursEntry = {
    mode: "hours",
    opens: "08:00",
    closes: "18:00",
  };
  const newWeek = [daily, daily, daily, daily, daily, satLate, daily];

  it("leaves hours unconfirmed when their change is unticked", async () => {
    fetchPlaceDetails.mockResolvedValue(
      found({ name: "Shell Express", hours: newWeek }),
    );
    const onApply = vi.fn();
    act(() =>
      root.render(
        <CheckPlaceChanges stop={stop} unitSystem="metric" onApply={onApply} />,
      ),
    );
    await clickCheck();
    act(() => box("Hours").click());
    clickButton("Apply selected");
    expect(onApply).toHaveBeenCalledWith({ name: "Shell Express" });
  });

  it("confirms hours when their change is accepted", async () => {
    fetchPlaceDetails.mockResolvedValue(found({ hours: newWeek }));
    const onApply = vi.fn();
    act(() =>
      root.render(
        <CheckPlaceChanges stop={stop} unitSystem="metric" onApply={onApply} />,
      ),
    );
    await clickCheck();
    clickButton("Apply selected");
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        perDay: newWeek,
        hoursCheckedAt: expect.any(String),
      }),
    );
  });

  it("changes nothing when Google has no hours and nothing else changed", async () => {
    fetchPlaceDetails.mockResolvedValue(found({}));
    const onApply = vi.fn();
    act(() =>
      root.render(
        <CheckPlaceChanges stop={stop} unitSystem="metric" onApply={onApply} />,
      ),
    );
    await clickCheck();
    clickButton("Done");
    expect(onApply).not.toHaveBeenCalled();
  });

  it("says so when nothing changed, and warns when the place is gone", async () => {
    fetchPlaceDetails.mockResolvedValue(found({ hours: Array(7).fill(daily) }));
    const onApply = vi.fn();
    act(() =>
      root.render(
        <CheckPlaceChanges stop={stop} unitSystem="metric" onApply={onApply} />,
      ),
    );
    await clickCheck();
    expect(host.textContent).toContain("No changes since you saved this stop.");
    act(() =>
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "Done")!
        .click(),
    );
    // Nothing changed, but Google's hours match: they're now confirmed.
    expect(onApply).toHaveBeenCalledWith({
      hoursCheckedAt: expect.any(String),
    });
    expect(host.querySelector(".place-changes")).toBeNull();

    fetchPlaceDetails.mockResolvedValue({ ...found({}), status: "not_found" });
    await clickCheck();
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      "Google no longer lists this place",
    );
  });
});
