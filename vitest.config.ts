import { defineConfig } from "vitest/config";
import { sharedExtensionsPlugin } from "./vite-plugins/shared-extensions";

export default defineConfig({
  plugins: [sharedExtensionsPlugin()],
  test: {
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules", "dist"],
  },
});
