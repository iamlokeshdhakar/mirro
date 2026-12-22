import { defineConfig } from "@playwright/test";

const executablePath = process.env["CHROMIUM_PATH"];

/** Runs against a Mirro that is already up: locally by default, or a deployment. */
export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 3,
  reporter: [["list"]],
  use: {
    baseURL: process.env["E2E_BASE_URL"] ?? "http://localhost:3000",
    viewport: { width: 1280, height: 800 },
    actionTimeout: 10_000,
    trace: "retain-on-failure",
    // For machines where Playwright's own browser can't be downloaded.
    ...(executablePath
      ? {
          launchOptions: {
            executablePath,
            args: ["--no-sandbox", "--no-zygote", "--in-process-gpu"],
          },
        }
      : {}),
  },
});
