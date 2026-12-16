import { describe, expect, it } from "vitest";
import { tileZoomProps } from "./mapTileLayers";

describe("tileZoomProps", () => {
  it("keeps Carto on its zoom-18 tiles and enlarges them past it", () => {
    expect(tileZoomProps("cartoDark")).toEqual({
      maxZoom: 19,
      maxNativeZoom: 18,
    });
    expect(tileZoomProps("cartoPositron")).toEqual({
      maxZoom: 19,
      maxNativeZoom: 18,
    });
  });

  it("leaves layers with tiles at every zoom alone", () => {
    expect(tileZoomProps("osm")).toEqual({ maxZoom: 19 });
  });
});
