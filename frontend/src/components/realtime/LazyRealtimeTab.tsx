import { Component, useEffect, useState, type ReactNode } from "react";
import { loadedRealtimeTab, loadRealtimeTab } from "./loadRealtimeTab";
import type { RealtimeTabProps } from "./RealtimeTab";

const Loading = () => (
  <div className="map-loading" role="status">
    Loading…
  </div>
);

/** Not React.lazy: that remembers a failed load, so it could never retry. */
function Loader(props: RealtimeTabProps) {
  const [Tab, setTab] = useState(loadedRealtimeTab);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    if (Tab) return;
    let live = true;
    loadRealtimeTab().then(
      (t) => live && setTab(() => t),
      (err) => live && setError(err ?? new Error("Loading failed")),
    );
    return () => {
      live = false;
    };
  }, [Tab]);
  if (error) throw error;
  return Tab ? <Tab {...props} /> : <Loading />;
}

/** Keeps a failure in the tab from taking the whole app down. */
class TabErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("[realtime] tab failed", error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="ride-tab">
        <div className="error-banner" role="alert">
          <p className="ride-error-text">
            Couldn&apos;t open the Realtime tab. Check your connection and try
            again. If that doesn&apos;t help, reload the page.
          </p>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => this.setState({ failed: false })}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
}

/** The Realtime tab, or "Loading…" while it or the signed-in user is awaited. */
export default function LazyRealtimeTab({
  userId,
  ...props
}: RealtimeTabProps) {
  return (
    <TabErrorBoundary>
      {userId ? <Loader userId={userId} {...props} /> : <Loading />}
    </TabErrorBoundary>
  );
}
