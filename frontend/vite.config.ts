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

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

/**
 * Publishes the in-app Guide as guide.md and llms.txt next to index.html, so
 * people and AI assistants can read it without running the app. Both are
 * generated from src/guide/guideContent.ts, the same source as the modal.
 */
function guideFiles(): Plugin {
  const files = () => ({
    [GUIDE_MD_FILE]: buildGuideMarkdown({ version }),
    [LLMS_TXT_FILE]: buildLlmsTxt(),
  });
  return {
    name: "guide-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split("?")[0].split("/").pop() ?? "";
        const body = (files() as Record<string, string>)[name];
        if (body === undefined) return next();
        res.setHeader("Content-Type", "text/markdown; charset=utf-8");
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
