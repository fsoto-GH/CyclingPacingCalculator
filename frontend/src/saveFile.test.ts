// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { saveFile } from "./saveFile";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps the file until a slow phone has read it", () => {
  vi.useFakeTimers();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:file");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockReturnValue();

  saveFile(new Blob(["x"]), "route.gpx");
  const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
  expect(link.download).toBe("route.gpx");
  expect(link.href).toBe("blob:file");
  vi.advanceTimersByTime(30_000);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(30_000);
  expect(revoke).toHaveBeenCalledWith("blob:file");
});
