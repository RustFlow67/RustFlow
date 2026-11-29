// Attach to the real Tauri WebView2 instance launched by the CI smoke job.
// Uses native IPC only for read-only monitoring calls; never starts an optimization
// operation that could change the CI runner's Windows settings or delete files.
const { chromium } = require('playwright');
const { setTimeout: delay } = require('node:timers/promises');
(async () => {
  let browser;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); break; }
    catch { await delay(1000); }
  }
  if (!browser) throw new Error('WebView2 DevTools endpoint not available');
  try {
    let page;
    for (let attempt = 0; attempt < 60; attempt++) {
      page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('http://localhost:3000'));
      if (page) break;
      await delay(1000);
    }
    if (!page) throw new Error('Tauri dev page not detected in WebView2');
    await page.getByRole('heading', { name: 'Обзор системы.' }).waitFor({ timeout: 120000 });
    if (!await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__))) throw new Error('Tauri IPC is not present');

    const nav = page.locator('.desktop-sidebar nav button');
    const navByName = (name) => page.getByRole('button', { name, exact: true });
    if (await nav.count() !== 6) throw new Error(`Expected six navigation items, found ${await nav.count()}`);
    await page.getByRole('heading', { name: 'Мониторинг.' }).waitFor();
    await page.locator('.desktop-wallpaper').waitFor();
    for (const label of ['CPU', 'RAM', 'GPU', 'Загрузка', 'Занятость']) {
      if (!await page.getByText(label, { exact: true }).count()) throw new Error(`Dashboard is missing ${label}`);
    }

    // Confirm that the native telemetry command responds, without asserting that
    // optional GPU/disk metrics are available on every Windows host.
    const telemetry = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('read_telemetry'));
    for (const key of ['cpuLoad', 'ramUsedGB', 'diskUsedPercent', 'gpuLoadPercent']) {
      if (!(key in telemetry)) throw new Error(`Telemetry response is missing ${key}`);
    }

    await navByName('Оптимизация').click();
    await page.getByRole('heading', { name: 'Оптимизация.' }).waitFor();
    const toggles = page.locator('.tweak-toggle input[type=checkbox]');
    if (await toggles.count() !== 5) throw new Error(`Expected five optimization toggles, found ${await toggles.count()}`);
    if (!await page.getByRole('button', { name: 'ТВИКНУТЬ ПК' }).isVisible()) throw new Error('One-Click action is missing');

    await navByName('Графика и драйверы').click();
    await page.locator('.desktop-page-head h1').filter({ hasText: 'Графика и драйверы' }).waitFor();
    await page.getByText('HAGS', { exact: false }).first().waitFor();

    await navByName('Оптимизация сети').click();
    await page.locator('.desktop-page-head h1').filter({ hasText: 'Оптимизация сети' }).waitFor();
    await page.getByText('DNS и сетевой адаптер').waitFor();

    await navByName('Обзор').click();
    await page.locator('.desktop-page-head h1').filter({ hasText: 'Обзор системы' }).waitFor();
    if (await page.getByText('WebGL недоступен', { exact: false }).count()) throw new Error('WebGL scene failed to initialize');
    await page.screenshot({ path: 'desktop-native-smoke.png' });
    console.log('Native WebView loaded dashboard telemetry, optimization settings, graphics and network tabs.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
