module.exports = {
  extends: [require.resolve("@rio-gps/config/eslint.base.cjs"), "next/core-web-vitals"],
  ignorePatterns: ["next-env.d.ts"],
  overrides: [
    {
      // Playwright tests: fixtures use `use(...)` and pages return loose JSON.
      files: ["e2e/**/*.ts"],
      rules: { "react-hooks/rules-of-hooks": "off", "@typescript-eslint/no-explicit-any": "off" }
    }
  ]
};
