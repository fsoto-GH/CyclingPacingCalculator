import type { ComponentType } from "react";
import type { RealtimeTabProps } from "./RealtimeTab";

type Tab = ComponentType<RealtimeTabProps>;
let loaded: Tab | null = null;

/** The tab's component, or null until its code is here. */
export const loadedRealtimeTab = (): Tab | null => loaded;

/** Fetches the tab's code. Called early, as a rider may lose signal before
 *  first opening the tab. A failed load can be tried again. */
export async function loadRealtimeTab(): Promise<Tab> {
  loaded ??= (await import("./RealtimeTab")).default;
  return loaded;
}
