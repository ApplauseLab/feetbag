import { defineConfig, devices } from "@playwright/test";

// Post-deployment check of a hosted channel; it never starts a local web server.
if (!process.env.FEETBAG_SMOKE_MANIFEST_URL) {
  throw new Error("Set FEETBAG_SMOKE_MANIFEST_URL to the hosted channel manifest, e.g. https://feedback.example.com/channels/staging.json");
}

export default defineConfig({
  testDir: ".",
  testMatch: "*.smoke.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  // Lets the synthetic HTTPS page reach loopback fixture hosts when run locally.
  use: { trace: "retain-on-failure", permissions: ["local-network-access"] },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
