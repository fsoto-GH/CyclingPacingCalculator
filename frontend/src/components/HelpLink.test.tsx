// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { resolveGuideTarget } from "../guide/guideRoute";
import { FieldLabel, HelpLink } from "./HelpLink";

describe("help links", () => {
  it("point at real Guide sections everywhere they are used", () => {
    const dir = join(__dirname);
    const targets = readdirSync(dir)
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
      .flatMap((f) => {
        const text = readFileSync(join(dir, f), "utf8");
        return [...text.matchAll(/\b(?:help|section)(?:=|: )"([\w-]+)"/g)].map(
          (m) => `${f}: ${m[1]}`,
        );
      });
    expect(targets.length).toBeGreaterThan(15);
    const broken = targets.filter(
      (t) => resolveGuideTarget(t.split(": ")[1]) === null,
    );
    expect(broken).toEqual([]);
  });

  it("links to the section and names it, outside the field's label", () => {
    Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() =>
      root.render(
        <>
          <HelpLink section="sweat-log" />
          <FieldLabel htmlFor="x" help="term-speed">
            Speed
          </FieldLabel>
        </>,
      ),
    );
    const links = host.querySelectorAll("a.help-link");
    expect(links[0].getAttribute("href")).toBe("#guide/sweat-log");
    expect(links[0].getAttribute("aria-label")).toBe("Help: Sweat Log");
    expect(host.querySelector("label")!.textContent).toBe("Speed");
    expect(links[1].getAttribute("href")).toBe("#guide/term-speed");
    act(() => root.unmount());
  });
});
