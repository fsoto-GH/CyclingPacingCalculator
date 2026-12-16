// @vitest-environment happy-dom
import { act, cloneElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { HourlyWeatherPoint } from "../types";
import type { SplitWeather } from "../calculator/weather";
import { courseSunEvents } from "../calculator/sun";
import TemperatureChart from "./TemperatureChart";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom has no layout, so ResponsiveContainer would measure 0×0 and draw
// nothing. Give each chart a fixed size instead.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(
        children as ReactElement<{ width: number; height: number }>,
        {
          width: 800,
          height: 120,
        },
      ),
  };
});

const weather: SplitWeather = {
  temperature: 12,
  apparentTemperature: 11,
  precipitationProbability: 0,
  precipitationProbabilityAvailable: true,
  precipitation: 0,
  rain: 0,
  weatherCode: 0,
  windSpeed: 10,
  windDirection: 180,
  windGusts: 15,
  humidity: 60,
  cloudCover: 20,
  isDay: true,
  forecastHour: "",
};

// Sat 10/3 8 AM CDT to Sun 10/4 2 PM CDT, staying near Dubuque.
const start = Date.parse("2026-10-03T13:00:00Z");
const hourly: HourlyWeatherPoint[] = Array.from({ length: 31 }, (_, i) => ({
  timeIso: new Date(start + i * 3_600_000).toISOString(),
  lat: 42.5,
  lon: -90.66,
  weather,
  segIdx: 0,
  splitIdx: 0,
}));
const sun = courseSunEvents(
  hourly.map((p) => ({ ms: Date.parse(p.timeIso), lat: p.lat, lon: p.lon })),
);

function render(node: React.ReactNode) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  act(() => createRoot(el).render(node));
  return el;
}

describe("TemperatureChart sun lines", () => {
  it("draws a labelled line for each sunrise and sunset", () => {
    expect(sun.map((e) => e.type)).toEqual(["sunset", "sunrise"]);
    const el = render(
      <TemperatureChart
        hourlyWeather={hourly}
        courseTz="America/Chicago"
        unitSystem="imperial"
        sunriseSunset={sun}
      />,
    );
    const labels = [...el.querySelectorAll("svg text")].map(
      (t) => t.textContent,
    );
    expect(labels).toContain("Sunset");
    expect(labels).toContain("Sunrise");
  });

  it("draws no sun lines without events", () => {
    const el = render(
      <TemperatureChart
        hourlyWeather={hourly}
        courseTz="America/Chicago"
        unitSystem="imperial"
      />,
    );
    const labels = [...el.querySelectorAll("svg text")].map(
      (t) => t.textContent,
    );
    expect(labels).not.toContain("Sunset");
    expect(labels).not.toContain("Sunrise");
  });
});
