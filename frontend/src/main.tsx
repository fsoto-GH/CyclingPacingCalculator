import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Fonts and icons first: App.css overrides some of the icon rules.
import "./fonts.css";
import "leaflet/dist/leaflet.css";
import "./index.css";
import App from "./App.tsx";
import { startOffline, stopOffline } from "./pwa";
import { hasUnfinishedRide } from "./realtime/rideStore";

if (import.meta.env.PROD) {
  if (__OFFLINE_ENABLED__) void startOffline(hasUnfinishedRide);
  else void stopOffline();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
