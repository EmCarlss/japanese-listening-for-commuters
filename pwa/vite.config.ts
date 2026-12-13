import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Emits sw.js with the exact list of built files to precache and a version derived from their names, so each build
// installs a new service worker and every hashed asset is available offline.
function serviceWorker(): Plugin {
  // The bundled reference data (kanji, word frequency) is named by version, so it can be precached like the shell and
  // is available offline from the first visit.
  const dataFiles = readdirSync(new URL("./public/data/", import.meta.url)).filter(file => file.endsWith(".json")).sort().map(file => `/data/${file}`);
  const publicFiles = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png", "/icons/icon.svg", ...dataFiles];
  return {
    name: "jlc-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter(file => !file.endsWith(".map") && file !== "sw.js").map(file => `/${file}`);
      const precache = [...new Set([...publicFiles, ...built])];
      const version = createHash("sha256").update(precache.join("\n")).digest("hex").slice(0, 12);
      const template = readFileSync(new URL("./src/sw-template.js", import.meta.url), "utf8");
      const source = template
        .replace('const VERSION = "__VERSION__";', `const VERSION = ${JSON.stringify(version)};`)
        .replace("const PRECACHE = __PRECACHE__;", `const PRECACHE = ${JSON.stringify(precache)};`);
      if (source.includes("__VERSION__") || source.includes("__PRECACHE__")) throw new Error("sw.js placeholders were not replaced");
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  define: { __APP_BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
  preview: { port: 4173 },
  build: { outDir: "dist", target: "es2022", sourcemap: false, assetsInlineLimit: 0 },
});
