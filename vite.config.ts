import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The page may only run its own code and talk to these three services.
const POLICY = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://pay.v2.prod.heliax.app https://galileo.v2.prod.heliax.app https://1click.chaindefuser.com",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export default defineConfig({
  plugins: [
    react(),
    {
      name: "security-policy",
      apply: "build",
      transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" }],
    },
  ],
  // Pre-bundling moves the bindings away from the .wasm file they load.
  optimizeDeps: { exclude: ["@anomaorg/arm-bindings"] },
  test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"] },
});
