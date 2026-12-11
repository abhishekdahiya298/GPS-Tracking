import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Edge-case suite (tests/edge-cases): trucking edge cases against a running local server and its
 * database (time travel by SQL). Not part of `pnpm test`. How to run: tests/edge-cases/helpers.ts.
 */
const core = fileURLToPath(new URL("../../packages/core/src/", import.meta.url));
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@rio-gps\/core\/(.+)$/, replacement: `${core}$1.ts` },
      { find: /^@rio-gps\/core$/, replacement: `${core}index.ts` },
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) }
    ]
  },
  test: {
    environment: "node",
    include: ["tests/edge-cases/**/*.test.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 180_000,
    hookTimeout: 120_000
  }
});
