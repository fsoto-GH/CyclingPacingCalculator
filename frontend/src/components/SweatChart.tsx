import { useEffect, useRef, useState } from "react";
import {
  cToF,
  sweatRateAt,
  sweatRateLph,
  sweatTestWeight,
  type SweatModel,
  type SweatTest,
} from "../sweatLog";

interface SweatChartProps {
  tests: SweatTest[];
  model: SweatModel | null;
  /** Where new plans read the line, if it is in use. */
  planTempC: number | null;
  imperial: boolean;
  today: string;
  halfLifeDays: number | null;
}

const H = 240;
const PAD = { left: 44, right: 16, top: 16, bottom: 36 };

/** Nice tick values covering [min, max]. */
function ticks(min: number, max: number, count: number): number[] {
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step)
    out.push(Math.round(v * 1000) / 1000);
  return out;
}

/**
 * Sweat rate against temperature: one dot per test (faded by age, hollow
 * when left out), the fitted line over the tested range with its typical
 * spread, the line held flat beyond it, and where new plans read it.
 */
export default function SweatChart({
  tests,
  model,
  planTempC,
  imperial,
  today,
  halfLifeDays,
}: SweatChartProps) {
  const [hover, setHover] = useState<string | null>(null);
  // Draw at the figure's real width so text stays readable on a phone.
  const figureRef = useRef<HTMLElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = figureRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setW(Math.max(280, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const points = tests
    .map((test) => ({ test, rate: sweatRateLph(test) }))
    .filter((p): p is { test: SweatTest; rate: number } => p.rate != null);
  if (!points.length) return null;

  const showTemp = (c: number) => (imperial ? cToF(c) : c);
  const tempUnit = imperial ? "°F" : "°C";
  const temps = points
    .map((p) => p.test.tempC)
    .concat(planTempC != null ? [planTempC] : []);
  const xMin = Math.floor(Math.min(...temps) - 3);
  const xMax = Math.ceil(Math.max(...temps) + 3);
  const rates = points.map((p) => p.rate);
  const yMax = Math.max(
    0.5,
    Math.max(...rates) * 1.2,
    model ? model.rateAtRefLph + (model.spreadLph ?? 0) * 1.5 : 0,
  );

  const x = (c: number) =>
    PAD.left + ((c - xMin) / (xMax - xMin)) * (W - PAD.left - PAD.right);
  const y = (lph: number) =>
    H - PAD.bottom - (lph / yMax) * (H - PAD.top - PAD.bottom);
  const xTicks = ticks(showTemp(xMin), showTemp(xMax), W < 420 ? 4 : 6);
  const yTicks = ticks(0, yMax, 4);
  const fromShown = (v: number) => (imperial ? ((v - 32) * 5) / 9 : v);

  let line = null;
  if (model) {
    const lo = model.fitted ? model.minTempC : xMin;
    const hi = model.fitted ? model.maxTempC : xMax;
    const at = (c: number) => sweatRateAt(model, c).rateLph;
    const spread = model.spreadLph ?? 0;
    line = (
      <g aria-hidden="true">
        {spread > 0 && (
          <polygon
            className="sweat-chart-band"
            points={[
              `${x(lo)},${y(at(lo) + spread)}`,
              `${x(hi)},${y(at(hi) + spread)}`,
              `${x(hi)},${y(Math.max(0, at(hi) - spread))}`,
              `${x(lo)},${y(Math.max(0, at(lo) - spread))}`,
            ].join(" ")}
          />
        )}
        {model.fitted && (
          <>
            <line
              className="sweat-chart-hold"
              x1={x(xMin)}
              y1={y(at(xMin))}
              x2={x(lo)}
              y2={y(at(lo))}
            />
            <line
              className="sweat-chart-hold"
              x1={x(hi)}
              y1={y(at(hi))}
              x2={x(xMax)}
              y2={y(at(xMax))}
            />
          </>
        )}
        <line
          className="sweat-chart-line"
          x1={x(lo)}
          y1={y(at(lo))}
          x2={x(hi)}
          y2={y(at(hi))}
        />
      </g>
    );
  }

  const plan =
    model && planTempC != null ? sweatRateAt(model, planTempC).rateLph : null;
  const hovered = points.find((p) => p.test.id === hover);

  return (
    <figure className="sweat-chart" ref={figureRef}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Sweat rate against temperature for ${points.length} test${points.length === 1 ? "" : "s"}. The table below lists each test.`}
      >
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line
              className="sweat-chart-grid"
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
            />
            <text
              className="sweat-chart-tick"
              x={PAD.left - 6}
              y={y(v) + 4}
              textAnchor="end"
            >
              {v.toFixed(v < 10 && v % 1 ? 1 : 0)}
            </text>
          </g>
        ))}
        {xTicks.map((v) => (
          <text
            key={`x${v}`}
            className="sweat-chart-tick"
            x={x(fromShown(v))}
            y={H - PAD.bottom + 16}
            textAnchor="middle"
          >
            {v}
          </text>
        ))}
        <text
          className="sweat-chart-axis"
          x={(PAD.left + W - PAD.right) / 2}
          y={H - 4}
          textAnchor="middle"
        >
          Temperature ({tempUnit})
        </text>
        <text
          className="sweat-chart-axis"
          x={12}
          y={PAD.top + (H - PAD.top - PAD.bottom) / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${PAD.top + (H - PAD.top - PAD.bottom) / 2})`}
        >
          Sweat rate (L/h)
        </text>
        {line}
        {plan != null && planTempC != null && (
          <g aria-hidden="true">
            <line
              className="sweat-chart-plan"
              x1={x(planTempC)}
              x2={x(planTempC)}
              y1={PAD.top}
              y2={H - PAD.bottom}
            />
            <circle
              className="sweat-chart-plan-dot"
              cx={x(planTempC)}
              cy={y(plan)}
              r={4}
            />
          </g>
        )}
        {points.map(({ test, rate }) => {
          const weight = test.excluded
            ? 1
            : sweatTestWeight(test, { today, halfLifeDays });
          return (
            <g key={test.id}>
              <circle
                className={`sweat-chart-dot${test.excluded ? " sweat-chart-dot--out" : ""}`}
                cx={x(test.tempC)}
                cy={y(rate)}
                r={5}
                style={{
                  fillOpacity: test.excluded ? 0 : Math.max(0.35, weight),
                }}
              />
              <circle
                className="sweat-chart-hit"
                cx={x(test.tempC)}
                cy={y(rate)}
                r={12}
                onPointerEnter={() => setHover(test.id)}
                onPointerLeave={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {hovered && (
        <div
          className="sweat-chart-tip"
          style={{
            left: `${(x(hovered.test.tempC) / W) * 100}%`,
            top: `${(y(hovered.rate) / H) * 100}%`,
          }}
        >
          <strong>{hovered.test.date}</strong>
          <span>
            {hovered.rate.toFixed(2)} L/h at{" "}
            {Math.round(showTemp(hovered.test.tempC))} {tempUnit}
          </span>
          {hovered.test.excluded && <span>Left out of the line</span>}
        </div>
      )}
      <figcaption className="sweat-chart-key">
        <span>
          <i className="sweat-key-dot" /> test (fainter = older)
        </span>
        <span>
          <i className="sweat-key-dot sweat-key-dot--out" /> left out
        </span>
        {model && (
          <span>
            <i className="sweat-key-line" /> your line
            {model.spreadLph ? ", shaded by typical spread" : ""}
          </span>
        )}
        {model?.fitted && (
          <span>
            <i className="sweat-key-hold" /> held flat past your tests
          </span>
        )}
        {plan != null && (
          <span>
            <i className="sweat-key-plan" /> new plans
          </span>
        )}
      </figcaption>
    </figure>
  );
}
