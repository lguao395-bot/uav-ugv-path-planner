import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { offlinePlugin } from "./build/offline-plugin.ts";

export default defineConfig({
  // 相对路径：同一份产物可放在域名根目录，也可放在 GitHub Pages 的子路径下。
  base: "./",
  plugins: [react(), offlinePlugin()],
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
