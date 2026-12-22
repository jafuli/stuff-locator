import { defineConfig, devices } from "@playwright/test";

// `npm run screenshots`: retakes the README's screenshots and search clip from
// a real demo household on the local stack. Not part of the e2e gate
// (playwright.config.ts only looks in ./e2e).
export default defineConfig({
  testDir: "./scripts/screenshots",
  testMatch: "*.shots.ts",
  workers: 1,
  reporter: "list",
  timeout: 180_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:3000",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    colorScheme: "light",
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    // A production build, so no dev-only UI can end up in a shot. Never reuses
    // a server: one already on the port could be `next dev`.
    command: "npm run build && npm run start",
    url: "http://localhost:3000",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
