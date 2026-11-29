// Attach to the real Tauri WebView2 instance launched by the CI smoke job.
// No native APIs or performance data are mocked.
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
    await page.getByRole('heading', { name: 'Оптимизация.' }).waitFor({ timeout: 120000 });
    if (!await page.evaluate(() => Boolean(window.__TAURI_INTERNALS__))) throw new Error('Tauri IPC is not present');
    const items = await page.locator('.desktop-sidebar nav button').count();
    if (items !== 3) throw new Error(`Expected 3 navigation buttons, found ${items}`);
    await page.getByRole('heading', { name: 'Мониторинг.' }).waitFor();
    await page.locator('.desktop-wallpaper').waitFor();
    if (await page.getByRole('checkbox').count() !== 4) throw new Error('Expected four optimization choices');
    await page.getByRole('checkbox', { name: 'Профиль Rust' }).uncheck();
    await page.getByRole('button', { name: 'ТВИКНУТЬ ПК' }).click();
    await page.getByRole('status').getByText('Выберите хотя бы один пункт.').waitFor();
    await page.getByRole('checkbox', { name: 'Профиль Rust' }).check();
    const safety = await page.evaluate(async () => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const blocked = [];
      for (const cmd of ['desktop_apply_config', 'desktop_optimize', 'execute_tweak_plan', 'desktop_flush_dns']) {
        try { await invoke(cmd, {}); blocked.push(false); } catch { blocked.push(true); }
      }
      const plan = await invoke('desktop_run_plan', { options: { windows: true, gpu: false, networkCleanup: false, profile: 'potato' } });
      return { blocked, plan };
    });
    if (!safety.blocked.every(Boolean) || safety.plan.entries.some(entry => entry.success || entry.backupId)) throw new Error('Safety gate failed');
    if (!safety.plan.entries.find(entry => entry.stage === 'Rust')?.skipped.length) throw new Error('Unverified profile keys were not reported');
    await page.getByText('ICMP / 1.1.1.1').waitFor();
    if (await page.getByText('WebGL недоступен', { exact: false }).count()) throw new Error('WebGL scene failed to initialize');
    await page.screenshot({ path: 'desktop-native-smoke.png' });
    console.log('Native WebView loaded the SHIFT shell, Tauri IPC and three navigation items.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
