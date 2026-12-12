import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

import manifest from "./manifest.json" with { type: "json" };

// Chrome loads the manifest from the build folder, so emit it next to the bundles.
const emitManifest = (): Plugin => ({
  name: "emit-manifest",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: "manifest.json",
      source: JSON.stringify(manifest, null, 2),
    });
  },
});

export default defineConfig({
  plugins: [emitManifest()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      input: {
        // The manifest points at these entry points by name, so keep their paths stable.
        background: "src/background/index.ts",
        content: "src/content/index.ts",
        options: "src/options/options.html",
        sidepanel: "src/sidepanel/sidepanel.html",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  test: {
    environment: "node",
    exclude: ["node_modules/**", "dist/**", ".worktrees/**"],
  },
});
