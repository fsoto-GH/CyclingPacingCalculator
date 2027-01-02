// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RestStopForm } from "../types";

vi.mock("./CheckPlaceChanges", () => ({ default: () => null }));

import RestStopFormComponent from "./RestStopForm";
import { cloneRestStop } from "../defaults";
import { googlePlaceUrl } from "../calculator/stopResultFormat";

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
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const picked: RestStopForm = {
  ...cloneRestStop(),
  enabled: true,
  name: "Shell",
  address: "1 Main St",
  lat: 43,
  lon: -87,
  googlePlaceId: "old_id",
  alt: googlePlaceUrl("old_id"),
  hoursCheckedAt: "2026-12-01T00:00:00.000Z",
};

/** Types an address, leaves the field, and returns the last change sent up. */
function editAddress(
  stop: RestStopForm,
  next: string,
): RestStopForm | undefined {
  const onChange = vi.fn<[RestStopForm], void>();
  act(() =>
    root.render(
      <RestStopFormComponent prefix="p" value={stop} onChange={onChange} />,
    ),
  );
  const input = host.querySelector<HTMLInputElement>("#p-address")!;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => {
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  return onChange.mock.lastCall?.[0];
}

describe("editing a stop's address", () => {
  it.each(["", "99 Other Rd"])(
    "drops the location and Google place for %j",
    (next) => {
      const after = editAddress(picked, next)!;
      expect(after).toMatchObject({
        address: next,
        name: "Shell",
        alt: "",
        hoursCheckedAt: picked.hoursCheckedAt,
      });
      expect(after.lat).toBeUndefined();
      expect(after.lon).toBeUndefined();
      expect(after.googlePlaceId).toBeUndefined();
    },
  );

  it("takes coordinates as the location and drops the Google place", () => {
    const after = editAddress(picked, "43.012345, -87.901234")!;
    expect(after).toMatchObject({ lat: 43.012345, lon: -87.901234, alt: "" });
    expect(after.googlePlaceId).toBeUndefined();
  });

  it("keeps an Alt URL the rider entered", () => {
    const after = editAddress(
      { ...picked, alt: "https://example.com" },
      "99 Other Rd",
    )!;
    expect(after.alt).toBe("https://example.com");
    expect(after.googlePlaceId).toBeUndefined();
  });

  it("changes nothing when only spaces around the address differ", () => {
    expect(editAddress(picked, "1 Main St ")).toBeUndefined();
    expect(host.querySelector<HTMLInputElement>("#p-address")!.value).toBe(
      "1 Main St",
    );
  });
});
