import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "/workplace-mapping-tool/",
  plugins: [react()],
  test: {
    environment: "jsdom",
  },
});
