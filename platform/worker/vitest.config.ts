import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@seed-fallback": path.resolve(__dirname, "src/storage/seed_fallback.ts"),
    },
  },
});
