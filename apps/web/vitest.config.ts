import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Component and client tests with a faked fetch; the Playwright suite (e2e/) runs on its own.
export default defineConfig({
  plugins: [react()],
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"], setupFiles: ["./test/setup.ts"], globals: true },
});
