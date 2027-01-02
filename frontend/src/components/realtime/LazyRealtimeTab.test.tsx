// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const code = vi.hoisted(() => ({
  loadedRealtimeTab: vi.fn(() => null),
  loadRealtimeTab: vi.fn(),
}));
vi.mock("./loadRealtimeTab", () => code);
import LazyRealtimeTab from "./LazyRealtimeTab";

it("survives a failed load, and Try again loads it again", async () => {
  Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
    value: true,
    configurable: true,
  });
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  code.loadRealtimeTab.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  code.loadRealtimeTab.mockResolvedValueOnce(() => <p>The tab</p>);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <LazyRealtimeTab
        userId="u1"
        etaMarginOpen={15}
        etaMarginClose={15}
        gpxTrack={null}
        plan={null}
        startBlocked={null}
        hasUnsavedChanges={false}
        onStart={() => {}}
        onOpenPlan={async () => {}}
      />,
    ),
  );
  expect(host.querySelector("[role=alert]")!.textContent).toContain(
    "Couldn't open the Realtime tab",
  );
  await act(async () => host.querySelector("button")!.click());
  expect(host.textContent).toBe("The tab");
  expect(code.loadRealtimeTab).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
  quiet.mockRestore();
});
