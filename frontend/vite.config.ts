import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { readFileSync } from "fs";
import {
  buildGuideMarkdown,
  buildLlmsTxt,
  GUIDE_MD_FILE,
  LLMS_TXT_FILE,
} from "./src/guide/guideExport";
import {
  buildGuidePages,
  buildSitemap,
  GUIDE_CSS_FILE,
  SITEMAP_FILE,
} from "./src/guide/guideHtml";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

const CONTENT_TYPES: Record<string, string> = {
  css: "text/css",
  html: "text/html",
  xml: "application/xml",
};

/**
 * Publishes the in-app Guide next to index.html, so people, search engines and
 * AI assistants can read it without running the app: web pages (guide.html and
 * guide/), guide.md and llms.txt. All are generated from
 * src/guide/guideContent.ts, the same source as the modal.
 */
function guideFiles(): Plugin {
  const files = (): Record<string, string> => ({
    [GUIDE_MD_FILE]: buildGuideMarkdown({ version }),
    [LLMS_TXT_FILE]: buildLlmsTxt(),
    ...buildGuidePages(),
    [GUIDE_CSS_FILE]: readFileSync("src/guide/guidePages.css", "utf8"),
    [SITEMAP_FILE]: buildSitemap(),
  });
  return {
    name: "guide-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = (req.url ?? "").split("?")[0].slice(1);
        const body = files()[name];
        if (body === undefined) return next();
        const type =
          CONTENT_TYPES[name.split(".").pop() ?? ""] ?? "text/markdown";
        res.setHeader("Content-Type", `${type}; charset=utf-8`);
        res.end(body);
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(files())) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}

/**
 * The off switch for the service worker. If a release breaks the site for
 * people who have it stored, set this to false and deploy. Don't delete sw.js:
 * browsers keep the worker they have until they are given another.
 */
const OFFLINE_ENABLED = true;

/** Replaces the stored worker with one that removes itself and its files. The
 *  origin is shared with other pages, so it touches only its own caches. */
const REMOVE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.endsWith(self.registration.scope))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.registration.unregister()),
  );
});
`;

/**
 * sw.js, which stores the app's own files so the site opens with no signal
 * (see src/pwa.ts). Everything else goes to the network as before: the API,
 * sign-in, map tiles, weather and the public guide pages.
 */
function offlineFiles() {
  if (!OFFLINE_ENABLED)
    return {
      name: "remove-service-worker",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: REMOVE_WORKER,
        });
      },
    } satisfies Plugin;
  return VitePWA({
    // Registered by src/pwa.ts. No manifest: not offered as a Home Screen app.
    injectRegister: false,
    manifest: false,
    registerType: "prompt",
    workbox: {
      // No .wasm: the fueling optimizer is 4 MB, and riders don't need it.
      globPatterns: [
        "index.html",
        "assets/*.{js,css,woff2,png,svg}",
        "favicon/*",
      ],
      inlineWorkboxRuntime: true,
      cleanupOutdatedCaches: true,
      // The app is one page; its tabs and plans are in the query string.
      navigateFallback: "index.html",
      navigateFallbackAllowlist: [/^[^?]*\/(index\.html)?(\?|$)/],
      navigateFallbackDenylist: [/\/(v1|guide)\//],
    },
  });
}

export default defineConfig({
  plugins: [react(), guideFiles(), offlineFiles()],
  test: { server: { deps: { inline: ["fuel-hydration-scheduler"] } } },
  envDir: "..",
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __OFFLINE_ENABLED__: JSON.stringify(OFFLINE_ENABLED),
  },
  // The planner uses Vite's ?raw and ?url imports, which esbuild cannot pre-bundle.
  optimizeDeps: {
    exclude: ["fuel-hydration-scheduler", "fuel-hydration-scheduler/document"],
  },
  server: {
    // For trying the dev server on a phone over Tailscale or VS Code's ports.
    allowedHosts: [".ts.net", ".devtunnels.ms"],
    proxy: {
      "/v1": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "../static",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes("node_modules/leaflet") ||
            id.includes("node_modules/react-leaflet")
          ) {
            return "vendor-leaflet";
          }
          if (id.includes("node_modules/tz-lookup")) {
            return "vendor-tz";
          }
          if (id.includes("node_modules/opening_hours")) {
            return "vendor-opening-hours";
          }
          if (
            id.includes("node_modules/react") ||
            id.includes("node_modules/react-dom")
          ) {
            return "vendor-react";
          }
        },
      },
    },
  },
});
