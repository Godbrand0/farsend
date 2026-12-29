import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // Pre-bundling moves the bindings away from the .wasm file they load.
  optimizeDeps: { exclude: ["@anomaorg/arm-bindings"] },
  test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"] },
});
