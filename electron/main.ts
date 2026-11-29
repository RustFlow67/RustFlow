import { app, BrowserWindow, dialog, ipcMain, protocol, screen, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { runActionFile, locateRust, createCfgBackup, restoreBackup, applyCfg, readTelemetry, readHardware, readMonitor, ping, processRunning, getDrivers, listDriverInstallers, cleanCaches, setDns, resetDns, restoreDns, networkAdapters, setHags, setSaturation, restoreSaturation, sampleFps, setGameMode, setPowerPlan, desktopRunPlan, createRestorePoint, getHagsState, resetWinsock, stopPresentMon } from './system';

protocol.registerSchemesAsPrivileged([{ scheme: 'shift', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
const isDev = !app.isPackaged;
const windows = new Set<BrowserWindow>();
let overlayWindow: BrowserWindow | null = null;
let saturationEnabled = false;
let colorQueue: Promise<unknown> = Promise.resolve();
let wasRustRunning = false;
function queueColor<T>(operation: () => Promise<T>): Promise<T> {
  const pending = colorQueue.then(operation, operation);
  colorQueue = pending.then(() => undefined, () => undefined);
  return pending;
}
let rustPoll: NodeJS.Timeout | null = null;

function emit(name: string, payload: unknown) {
  for (const win of windows) if (!win.isDestroyed()) win.webContents.send(`rustflow:event:${name}`, payload);
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 980, minHeight: 660,
    show: false, backgroundColor: '#050505', title: 'SHIFT',
    frame: false, autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      webSecurity: true, spellcheck: false,
    },
  });
  windows.add(win);
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => windows.delete(win));
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && ['github.com', 'www.nvidia.com', 'www.amd.com', 'www.intel.com'].includes(parsed.hostname)) void shell.openExternal(url);
    } catch { /* reject malformed targets */ }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isDev && url.startsWith('http://localhost:3000')) return;
    if (url.startsWith('shift://app/')) return;
    if (!url.startsWith('file://')) event.preventDefault();
  });
  if (isDev && process.env.ELECTRON_START_URL) void win.loadURL(process.env.ELECTRON_START_URL);
  else void win.loadURL('shift://app/index.html');
  return win;
}

function overlayBounds() {
  const display = screen.getPrimaryDisplay();
  return display.bounds;
}

function createOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;
  overlayWindow = new BrowserWindow({
    ...overlayBounds(), show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, fullscreenable: false, webPreferences: {
      preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false,
      sandbox: true, webSecurity: true, backgroundThrottling: false,
    },
  });
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.on('closed', () => { overlayWindow = null; });
  void overlayWindow.loadFile(path.join(__dirname, 'overlay.html'));
  overlayWindow.once('ready-to-show', () => overlayWindow?.showInactive());
  return overlayWindow;
}

function closeOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
  overlayWindow = null;
}

function setupIpc() {
  ipcMain.handle('rustflow:invoke', async (event, command: string, args: Record<string, unknown> = {}) => {
    if (typeof command !== 'string' || command.length > 80 || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Некорректный вызов нативного моста.');
    const sender = BrowserWindow.fromWebContents(event.sender);
    if (!sender || !windows.has(sender)) throw new Error('IPC от неизвестного окна запрещён.');
    switch (command) {
      case 'desktop_hardware': case 'read_windows_info': return readHardware();
      case 'desktop_find_rust': return locateRust();
      case 'desktop_game_running': return processRunning();
      case 'desktop_monitor': return readMonitor();
      case 'read_telemetry': return readTelemetry();
      case 'desktop_ping': return ping();
      case 'desktop_video_drivers': return getDrivers();
      case 'desktop_network_adapters': return networkAdapters();
      case 'desktop_scan_caches': return cleanCaches(false);
      case 'desktop_clean_caches': {
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Очистить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'SHIFT — очистка', message: 'Удалить временные файлы старше 7 дней из разрешённых кэш-папок? Действие необратимо.' });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return cleanCaches(true);
      }
      case 'desktop_list_backups': {
        const root = path.join(app.getPath('userData'), 'backups');
        const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
        const rows = await Promise.all(entries.filter(e => e.isDirectory() && /^(?:backup_|system-|power-|dns-|hags-|telemetry-|winsock-)/.test(e.name)).map(async e => {
          const directory = path.join(root, e.name);
          const manifest = JSON.parse(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8').catch(() => '{}'));
          const metadata = await fs.stat(directory).catch(() => ({ mtimeMs: 0 } as { mtimeMs:number }));
          const isPower = e.name.startsWith('power-'); const isSystem = e.name.startsWith('system-');
          const isHags = e.name.startsWith('hags-'); const isTelemetry = e.name.startsWith('telemetry-'); const isWinsock = e.name.startsWith('winsock-');
          const label = isPower ? 'Power plan + .reg snapshot' : isSystem ? 'Game Mode .reg snapshot' : e.name.startsWith('dns-') ? 'DNS snapshot' : isHags ? 'HAGS .reg snapshot' : isTelemetry ? 'Telemetry .reg snapshot' : isWinsock ? 'Winsock .reg snapshot' : 'client.cfg snapshot';
          const createdAt = manifest.createdAt ?? metadata.mtimeMs;
          return { backupId: e.name, createdAtUnix: Math.floor(createdAt > 100000000000 ? createdAt / 1000 : createdAt), label: manifest.label ?? label, cfgCount: e.name.startsWith('backup_') ? 1 : 0, registryCount: isSystem ? 2 : isHags || isTelemetry || isWinsock ? 1 : 0, hasPowerPlan: isPower, restored: false, folderPath: directory, hasRegBackup: await fs.stat(path.join(directory, 'before.reg')).then(() => true).catch(() => false) };
        }));
        return rows.sort((a, b) => b.createdAtUnix - a.createdAtUnix);
      }
      case 'desktop_create_backup': return createCfgBackup();
      case 'backup_client_cfg': return createCfgBackup();
      case 'desktop_restore_backup': case 'rollback_changes': {
        const backupId = String(args.id ?? args.backupId ?? '');
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Восстановить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Восстановление SHIFT', message: `Восстановить сохранённые настройки из копии ${backupId}?` });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return restoreBackup(backupId);
      }
      case 'apply_client_cfg': {
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Сохранить client.cfg', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Изменение Rust client.cfg', message: 'Закройте Rust. SHIFT создаст снимок текущего client.cfg перед заменой. Продолжить?' });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return applyCfg(String(args.cfg ?? ''));
      }
      case 'apply_tweak_plan': {
        const plan = args.plan as { kind?: unknown; cfg?: unknown; includeCfg?: unknown; slugs?: unknown } | undefined;
        if (!plan || !['cfg', 'pack'].includes(String(plan.kind))) throw new Error('Формат плана не поддерживается.');
        if (Array.isArray(plan.slugs) && plan.slugs.length > 0) throw new Error('Системные твики Electron host не применяет автоматически. Выберите только проверенную текстовую конфигурацию Rust.');
        if (plan.kind === 'pack' && plan.includeCfg === false) throw new Error('План не содержит client.cfg; применение пустого плана запрещено.');
        const cfg = String(plan.cfg ?? '');
        if (!cfg.trim()) throw new Error('План не содержит client.cfg.');
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Применить cfg', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Изменение Rust client.cfg', message: 'Закройте Rust. SHIFT создаст снимок текущего client.cfg перед заменой. Системные твики не будут запущены.' });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return applyCfg(cfg);
      }
      case 'desktop_run_plan': {
        const options = args.options as { power?: boolean; gameMode?: boolean; telemetry?: boolean; tempCleanup?: boolean } | undefined;
        if (options?.power || options?.gameMode || options?.telemetry) {
          const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Создать точку и продолжить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'SHIFT — системные настройки', message: 'Будут изменены выбранные параметры Windows. Перед каждым изменением создаётся отдельная резервная копия (включая .reg для реестра); точка восстановления запрашивается дополнительно, но её отсутствие не отменяет безопасное действие.' });
          if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        }
        if (options?.tempCleanup) {
          const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Продолжить', 'Отмена'], defaultId: 1, cancelId: 1, message: 'One-Click пакет содержит необратимую очистку временных файлов. Продолжить?' });
          if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        }
        return desktopRunPlan(args.options as never, emit);
      }
      case 'desktop_set_hags': {
        if (typeof args.enabled !== 'boolean') throw new Error('Значение HAGS должно быть boolean.');
        const enabled = args.enabled;
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Создать .reg-копию и продолжить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Hardware-accelerated GPU scheduling', message: `Изменить HAGS: ${enabled ? 'включить' : 'отключить'}? До изменения будет сохранён .reg-снимок, затем Windows запросит UAC; может потребоваться перезагрузка.` });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return setHags(enabled);
      }
      case 'desktop_hags_state': return getHagsState();
      case 'desktop_flush_dns': {
        const { stdout } = await import('node:child_process').then(({ execFile }) => new Promise<{stdout:string}>((resolve, reject) => execFile('ipconfig.exe', ['/flushdns'], { windowsHide: true }, (error, stdout) => error ? reject(error) : resolve({ stdout }))));
        return stdout.trim() || 'DNS-кэш очищен.';
      }
      case 'desktop_set_dns': case 'desktop_reset_dns': {
        const operation = command === 'desktop_set_dns' ? 'смену DNS-серверов' : 'сброс DNS к настройкам Windows/DHCP';
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Создать копию и продолжить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Изменение сети', message: `Подтвердите ${operation}. SHIFT сохранит текущие DNS-серверы; Windows запросит UAC.` });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return command === 'desktop_set_dns'
          ? setDns(Number(args.index), Array.isArray(args.servers) ? args.servers.map(String) : [])
          : resetDns(Number(args.index));
      }
      case 'desktop_restore_dns': {
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Восстановить DNS', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Восстановление сети', message: 'Восстановить DNS-серверы из выбранной резервной копии?' });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return (await restoreDns(String(args.backupId ?? ''))).message;
      }
      case 'desktop_reset_winsock': {
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Создать .reg-копию и сбросить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Сброс Winsock', message: 'Создать .reg-снимки WinSock/WinSock2, точку восстановления, затем выполнить netsh winsock reset и ipconfig /flushdns с UAC? Перезагрузка потребуется; откат сторонних сетевых провайдеров не гарантируется.' });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return resetWinsock();
      }
      case 'desktop_apply_config': case 'config_apply': return applyCfg(String(args.cfg ?? ''));
      case 'find_driver_installers': return listDriverInstallers(args.family ? String(args.family) : undefined);
      case 'open_official_support': {
        const urls: Record<string, string> = { nvidia: 'https://www.nvidia.com/Download/index.aspx', amd: 'https://www.amd.com/en/support/download/drivers.html', radeon: 'https://www.amd.com/en/support/download/drivers.html', arc: 'https://www.intel.com/content/www/us/en/download-center/home.html', ddu: 'https://www.wagnardsoft.com/', 'amd-cleanup': 'https://www.amd.com/en/resources/support-articles/faqs/GPU-601.html' };
        const url = urls[String(args.kind ?? '')]; if (!url) throw new Error('Ссылка не входит в разрешённый список.'); await shell.openExternal(url); return { opened: true };
      }
      case 'desktop_launch_driver': {
        const selected = String(args.path ?? ''); const vendor = String(args.vendor ?? '').toLowerCase();
        const downloads = path.resolve(path.join(process.env.USERPROFILE ?? '', 'Downloads'));
        const file = path.resolve(selected);
        if (!file.startsWith(downloads + path.sep) || path.extname(file).toLowerCase() !== '.exe' || !['nvidia', 'amd'].includes(vendor)) throw new Error('Выберите EXE NVIDIA/AMD из папки Downloads.');
        const metadata = await fs.lstat(file).catch(() => null);
        if (!metadata?.isFile() || metadata.isSymbolicLink()) throw new Error('Установщик не найден или является ссылкой.');
        await createRestorePoint();
        const result = await (await import('node:child_process')).execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$s=Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch '${vendor === 'nvidia' ? 'NVIDIA' : 'Advanced Micro Devices|AMD'}') { exit 2 }; Start-Process -FilePath '${file.replace(/'/g, "''")}' -Verb RunAs;`], { windowsHide: true, encoding: 'utf8' });
        return result || 'Подписанный установщик передан Windows UAC.';
      }
      case 'desktop_set_saturation': {
        const result = await queueColor(() => setSaturation(Number(args.level)));
        saturationEnabled = true; return result;
      }
      case 'desktop_restore_saturation': {
        const result = await queueColor(() => restoreSaturation());
        saturationEnabled = false; return result;
      }
      case 'desktop_sample_fps': return sampleFps(Number(args.seconds ?? 3));
      case 'desktop_list_actions': return listActionFiles();
      case 'desktop_run_action': {
        const id = String(args.id ?? '');
        const answer = await dialog.showMessageBox(sender, { type: 'warning', buttons: ['Создать точку и выполнить', 'Отмена'], defaultId: 1, cancelId: 1, title: 'Системный твик', message: `Запустить ${id} с повышением прав? Файл может изменить реестр или систему. SHIFT запросит точку восстановления, но произвольный скрипт не гарантирует полный откат.` });
        if (answer.response !== 0) throw new Error('Операция отменена пользователем.');
        return runActionFile(id);
      }
      case 'desktop_overlay_set': return setOverlay(args.settings as CrosshairSettings);
      case 'desktop_overlay_close': closeOverlay(); return { closed: true };
      case 'window:minimize': sender.minimize(); return;
      case 'window:toggleMaximize': sender.isMaximized() ? sender.unmaximize() : sender.maximize(); return;
      case 'window:close': sender.close(); return;
      default: throw new Error(`Нативная команда не поддерживается в Electron host: ${command}`);
    }
  });

  ipcMain.on('rustflow:overlay-ready', (event) => {
    const sender = BrowserWindow.fromWebContents(event.sender);
    if (sender && sender === overlayWindow) sender.webContents.send('rustflow:overlay:update', overlaySettings);
  });
}

async function listActionFiles() {
  const root = app.isPackaged ? path.join(process.resourcesPath, 'assets', 'tweaks') : path.join(app.getAppPath(), 'assets', 'tweaks');
  const output: { id: string; group: 'Do-REG'|'Otkat'; extension: string; size: number }[] = [];
  for (const group of ['Do-REG', 'Otkat'] as const) {
    const dir = path.join(root, group);
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !/\.(?:reg|bat)$/i.test(entry.name)) continue;
      const file = path.join(dir, entry.name); const stat = await fs.lstat(file).catch(() => null);
      if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) continue;
      output.push({ id: `${group}/${entry.name}`, group, extension: path.extname(entry.name).toLowerCase(), size: stat.size });
    }
  }
  return output;
}

type CrosshairSettings = { enabled: boolean; shape: 'cross'|'dot'|'circle'|'crosshair'; color: string; thickness: number; gap: number; size: number; opacity: number };
let overlaySettings: CrosshairSettings = { enabled: false, shape: 'cross', color: '#ff3030', thickness: 2, gap: 5, size: 14, opacity: 0.9 };
function setOverlay(settings: CrosshairSettings) {
  if (!settings || typeof settings !== 'object') throw new Error('Некорректные параметры прицела.');
  if (!/^#[0-9a-f]{6}$/i.test(settings.color) || !['cross', 'dot', 'circle', 'crosshair'].includes(settings.shape)) throw new Error('Некорректная форма или цвет прицела.');
  overlaySettings = {
    enabled: Boolean(settings.enabled), shape: settings.shape, color: settings.color,
    thickness: Math.max(1, Math.min(8, Math.round(Number(settings.thickness) || 1))),
    gap: Math.max(0, Math.min(60, Math.round(Number(settings.gap) || 0))),
    size: Math.max(2, Math.min(60, Math.round(Number(settings.size) || 14))),
    opacity: Math.max(0.1, Math.min(1, Number(settings.opacity) || 0.9)),
  };
  if (overlaySettings.enabled) createOverlay();
  else closeOverlay();
  overlayWindow?.webContents.send('rustflow:overlay:update', overlaySettings);
  return { enabled: overlaySettings.enabled, warning: 'Сторонний оверлей может быть несовместим с EAC и правилами серверов. SHIFT не гарантирует совместимость; отключите его перед запуском игры, если есть сомнения.' };
}

function pollRustExit() {
  rustPoll = setInterval(async () => {
    const running = await processRunning();
    if (wasRustRunning && !running && saturationEnabled) {
      await queueColor(() => restoreSaturation()).catch(() => undefined); saturationEnabled = false;
      emit('desktop-saturation-reset', { reason: 'Rust exited' });
    }
    wasRustRunning = running;
  }, 1500);
  rustPoll.unref();
}

app.whenReady().then(async () => {
  const outRoot = path.resolve(app.getAppPath(), 'out');
  await protocol.handle('shift', async request => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'app') return new Response('Not found', { status: 404 });
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      let root = outRoot;
      let target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
      let stat = await fs.stat(target).catch(() => null);
      if (!stat && relative.startsWith('assets/previews/')) {
        root = app.isPackaged ? path.join(process.resourcesPath, 'assets', 'previews') : path.join(app.getAppPath(), 'assets', 'previews');
        target = path.resolve(root, relative.slice('assets/previews/'.length));
        if (target !== root && !target.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
        stat = await fs.stat(target).catch(() => null);
      }
      if (stat?.isDirectory()) target = path.join(target, 'index.html');
      const data = await fs.readFile(target);
      const ext = path.extname(target).toLowerCase();
      const mime: Record<string, string> = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.mp4':'video/mp4', '.webm':'video/webm' };
      const headers: Record<string,string> = { 'Content-Type': mime[ext] ?? 'application/octet-stream', 'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store' };
      if (ext === '.html') headers['Content-Security-Policy'] = "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
      return new Response(data, { status: 200, headers });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  setupIpc();
  createMainWindow();
  pollRustExit();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});

app.on('before-quit', async (event) => {
  if (saturationEnabled) {
    event.preventDefault();
    saturationEnabled = false;
    await queueColor(() => restoreSaturation()).catch(() => undefined);
    closeOverlay(); stopPresentMon();
    if (rustPoll) clearInterval(rustPoll);
    app.quit();
  } else {
    closeOverlay(); stopPresentMon();
    if (rustPoll) clearInterval(rustPoll);
  }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
