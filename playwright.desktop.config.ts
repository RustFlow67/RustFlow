import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'./tests', testMatch:'**/desktop-dashboard.spec.ts', workers:1, timeout:60000,
  use:{baseURL:'http://127.0.0.1:3001', browserName:'chromium', viewport:{width:1280,height:820}, launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}},
  webServer:{command:'node scripts/serve-desktop-preview.mjs',url:'http://127.0.0.1:3001',reuseExistingServer:!process.env.CI,timeout:30000},
});
