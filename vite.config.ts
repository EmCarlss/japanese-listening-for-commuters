import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  root: "ui",
  plugins: [viteSingleFile()],
  build: {
    target: "es2022",
    outDir: "../dist/ui",
    emptyOutDir: true,
    rollupOptions: {
      input: fileURLToPath(new URL("./ui/diagnostic-card.html", import.meta.url)),
    },
  },
});
