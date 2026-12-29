import { defineConfig, devices } from '@playwright/test';

const chromium = { launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {} };
export default defineConfig({
  testDir: 'tools',
  testMatch: /(sweep|smoke|native-app|home|journeys|decks|trades|colecao|colecao-langs|precos|perfil|comunidades|coach|comecar|login|counter|counter-wake|eventos|security|overview|sharedeck|deckbuilder|precos-valor|handlab|coach-inks|coach-opening|coach-threat|no-double-tap-zoom|pagescan-bench|pagescan|pagescan-a3|scan-session|nativescan|scan-review-scroll|meta-scout-ui|lote-beta|song-sampler|counter-songs|loja|admin-ai|coach-ai)\.spec\.mjs/,
  timeout: 30000,
  use: {
    baseURL: process.env.INKWELL_URL || 'http://localhost:8080/index.html',
    headless: true,
  },
  // chromium: every spec (local runs can point at an already installed Chromium; CI uses the one `playwright install`
  // fetches). iphone: the visitor journeys (issue #145) in WebKit with an iPhone's screen, touch and user agent —
  // only when asked (PW_WEBKIT=1), since it needs `npx playwright install webkit`.
  projects: [
    { name: 'chromium', use: { ...chromium } },
    ...(process.env.PW_WEBKIT ? [{ name: 'iphone', testMatch: /(journeys|overview|sharedeck|deckbuilder|precos-valor|handlab|coach-inks|coach-opening|coach-threat|no-double-tap-zoom|coach-opening|pagescan|counter-wake|scan-review-scroll|meta-scout-ui|lote-beta|song-sampler|counter-songs)\.spec\.mjs/, use: { ...devices['iPhone 13'] } }] : []),
  ],
  reporter: 'list',
});
