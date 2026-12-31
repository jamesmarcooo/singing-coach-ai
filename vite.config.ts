import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// No COOP/COEP headers on purpose (spec §5.4): the YouTube iframe must keep working.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/accuracy/**/*.test.ts"],
    environment: "node",
  },
});
