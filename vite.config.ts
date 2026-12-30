import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 43123,
    strictPort: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 43123,
  },
  test: {
    environment: "node",
    include: [
      "src/core/__tests__/**/*.test.ts",
      "src/ai/__tests__/**/*.test.ts",
      "src/sim/__tests__/**/*.test.ts",
    ],
  },
});
