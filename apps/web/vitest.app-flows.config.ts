import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * App-flow suite (tests/app-flows): plays the phone app's calls against a running server
 * (APP_FLOWS_URL, default http://localhost:3110) with the app's own client and formatting code.
 * Needs a seeded local database (seed-demo-plans.mjs and e2e/matrix/seed-matrix-tz.mjs). See
 * tests/app-flows/README section in helpers.ts.
 */
const core = fileURLToPath(new URL("../../packages/core/src/", import.meta.url));
export default defineConfig({
  // The app's files are read as plain TS (apps/mobile/tsconfig extends expo, which may not be installed).
  esbuild: { tsconfigRaw: '{"compilerOptions":{"target":"es2022","useDefineForClassFields":true}}' },
  resolve: {
    alias: [
      { find: /^@rio-gps\/core\/(.+)$/, replacement: `${core}$1.ts` },
      { find: /^@rio-gps\/core$/, replacement: `${core}index.ts` },
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) }
    ]
  },
  test: {
    environment: "node",
    include: ["tests/app-flows/**/*.test.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 180_000,
    hookTimeout: 120_000
  }
});
