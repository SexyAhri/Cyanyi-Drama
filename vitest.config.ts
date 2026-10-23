import path from "node:path";

import { defineConfig, configDefaults } from "vitest/config";

export default defineConfig({
  test: { maxWorkers: 2, exclude: [...configDefaults.exclude, "**/.backups/**", "**/docs/benchmarks/**"] },
  resolve: {
    alias: {
      "@": path.resolve(process.cwd()),
    },
  },
});
