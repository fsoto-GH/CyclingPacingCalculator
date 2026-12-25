import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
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
        const type = CONTENT_TYPES[name.split(".").pop() ?? ""] ?? "text/markdown";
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

export default defineConfig({
  plugins: [react(), guideFiles()],
  test: { server: { deps: { inline: ["fuel-hydration-scheduler"] } } },
  envDir: "..",
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  // The planner uses Vite's ?raw and ?url imports, which esbuild cannot pre-bundle.
  optimizeDeps: {
    exclude: ["fuel-hydration-scheduler", "fuel-hydration-scheduler/document"],
  },
  server: {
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
