import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    testTimeout: 60_000,
    exclude: ["**/node_modules/**", "**/dist/**"],
    globalTeardown: "./tests/teardown.ts",
  },
})
