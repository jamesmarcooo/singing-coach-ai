import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// No COOP/COEP headers on purpose (spec §5.4): the YouTube iframe must keep working.
export default defineConfig({
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts", "tests/accuracy/**/*.test.ts"],
        },
      },
      {
        // Heap-growth checks for the audio hot path (spec §10.5). They need `gc()`, and run in
        // their own forked process so other test files can't disturb the heap readings.
        extends: true,
        test: {
          name: "heap",
          include: ["tests/heap/**/*.test.ts"],
          pool: "forks",
          execArgv: ["--expose-gc"],
          fileParallelism: false,
        },
      },
    ],
  },
});
