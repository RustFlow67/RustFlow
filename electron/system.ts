import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { app } from 'electron';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { isIP } from 'node:net';
import si from 'systeminformation';
import { randomUUID } from 'node:crypto';

const execFileAsync = promisify(execFile);
const RUST_APP_ID = '252490';
const BACKUP_ID = /^backup_[0-9]{8}T[0-9]{6}Z_[a-f0-9-]{36}$/i;
const MAX_CFG_BYTES = 2 * 1024 * 1024;
export type ProgressEvent = { stage: string; percent: number };
export type Emit = (name: string, payload: unknown) => void;

function isWindows() { return process.platform === 'win32'; }
function backupRoot() { return path.join(app.getPath('userData'), 'backups'); }
function sidecarsRoot() { return app.isPackaged ? path.join(process.resourcesPath, 'sidecar', 'publish') : path.join(app.getAppPath(), 'electron', 'sidecar', 'publish'); }
function safeChild(root: string, child: string) {
  const full = path.resolve(root, child);
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('Недопустимый путь.');
  return full;
}
async function run(command: string, args: string[], timeout = 15_000) {
  const { stdout } = await execFileAsync(command, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}
async function powershell(script: string, timeout = 20_000) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeout);
}
function parseRegString(stdout: string) {
  const match = stdout.match(/SteamPath\s+REG_SZ\s+(.+)/i) || stdout.match(/SteamExe\s+REG_SZ\s+(.+)/i);
  return match?.[1]?.trim().replace(/^"|"$/g, '') || null;
}

export type RustLocation = { steamDir: string; rustDir: string; cfgDir: string; clientCfgPath: string; keysCfgPath: string; clientCfgExists: boolean; keysCfgExists: boolean; buildId: string | null; isRustRunning: boolean };

export async function locateRust(): Promise<RustLocation> {
  if (!isWindows()) throw new Error('Поиск Rust доступен только в Windows.');
  const registryKeys = [
    'HKCU\\Software\\Valve\\Steam',
    'HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam',
    'HKLM\\SOFTWARE\\Valve\\Steam',
  ];
  let steamDir: string | null = null;
  for (const key of registryKeys) {
    try { steamDir = parseRegString(await run('reg.exe', ['query', key, '/v', 'SteamPath'])); if (steamDir) break; }
    catch { /* try the next standard Steam registry location */ }
  }
  if (!steamDir) throw new Error('Steam не найден в реестре текущего пользователя.');
  steamDir = path.resolve(steamDir);
  const libraries = new Set([steamDir]);
  const vdf = path.join(steamDir, 'steamapps', 'libraryfolders.vdf');
  try {
    const text = await fs.readFile(vdf, 'utf8');
    for (const match of text.matchAll(/"path"\s+"((?:\\\\.|[^"])*)"/gi)) {
      const value = match[1].replace(/\\\\/g, '\\');
      if (path.isAbsolute(value)) libraries.add(path.resolve(value));
    }
  } catch { /* old Steam installations may not have libraryfolders.vdf */ }
  let rustDir: string | null = null;
  let buildId: string | null = null;
  for (const library of libraries) {
    const manifest = path.join(library, 'steamapps', `appmanifest_${RUST_APP_ID}.acf`);
    try {
      const data = await fs.readFile(manifest, 'utf8');
      const installdir = data.match(/"installdir"\s+"([^"]+)"/i)?.[1] ?? 'Rust';
      buildId = data.match(/"buildid"\s+"(\d+)"/i)?.[1] ?? null;
      const candidate = path.resolve(library, 'steamapps', 'common', installdir);
      if (candidate.startsWith(path.resolve(library) + path.sep) && await fs.stat(candidate).then(s => s.isDirectory()).catch(() => false)) { rustDir = candidate; break; }
    } catch { /* not installed in this library */ }
  }
  if (!rustDir) throw new Error('Rust (Steam App 252490) не найден в библиотеках Steam.');
  const cfgDir = path.join(rustDir, 'cfg');
  const clientCfgPath = path.join(cfgDir, 'client.cfg');
  const keysCfgPath = path.join(cfgDir, 'keys.cfg');
  const isRustRunning = await processRunning('RustClient.exe');
  return {
    steamDir, rustDir, cfgDir, clientCfgPath, keysCfgPath,
    clientCfgExists: await fs.stat(clientCfgPath).then(s => s.isFile()).catch(() => false),
    keysCfgExists: await fs.stat(keysCfgPath).then(s => s.isFile()).catch(() => false),
    buildId, isRustRunning,
  };
}

export async function processRunning(name = 'RustClient.exe') {
  if (!isWindows()) return false;
  try { const output = await run('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], 5_000); return output.toLowerCase().includes(name.toLowerCase()); }
  catch { return false; }
}

export async function createCfgBackup(location?: RustLocation) {
  const found = location ?? await locateRust();
  const stat = await fs.lstat(found.clientCfgPath).catch(() => null);
  if (!stat?.isFile() || stat.isSymbolicLink()) throw new Error('client.cfg не найден или является ссылкой.');
  const id = `backup_${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}_${randomUUID()}`;
  const dir = safeChild(backupRoot(), id);
  await fs.mkdir(path.join(dir, 'cfg'), { recursive: true });
  const destination = path.join(dir, 'cfg', 'client.cfg');
  await fs.copyFile(found.clientCfgPath, destination, constants.COPYFILE_EXCL);
  const manifest = { backupId: id, createdAt: Date.now(), label: 'client.cfg snapshot', rustDir: found.rustDir, originalPath: found.clientCfgPath, file: 'cfg/client.cfg' };
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
  return { backupId: id, folderPath: dir };
}

export async function restoreCfgBackup(backupId: string) {
  if (!BACKUP_ID.test(backupId)) throw new Error('Некорректный ID резервной копии.');
  const location = await locateRust();
  if (location.isRustRunning) throw new Error('Закройте Rust перед восстановлением client.cfg.');
  const dir = safeChild(backupRoot(), backupId);
  const source = safeChild(dir, 'cfg/client.cfg');
  const metadata = await fs.lstat(source);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > MAX_CFG_BYTES) throw new Error('Файл резервной копии недопустим.');
  await fs.mkdir(location.cfgDir, { recursive: true });
  const temp = `${location.clientCfgPath}.shift-restore-${randomUUID()}`;
  await fs.copyFile(source, temp, constants.COPYFILE_EXCL);
  await fs.rename(temp, location.clientCfgPath);
  return { backupId, restoredCfgFiles: 1, restoredRegistryValues: 0, restoredPowerPlan: false, message: 'client.cfg восстановлен из снимка.' };
}

type DwordSnapshot = { key: string; name: string; value: number | null };

async function backupDwordValues(id: string, specs: { key: string; name: string }[]) {
  const dir = safeChild(backupRoot(), id); await fs.mkdir(dir, { recursive: true });
  const values: DwordSnapshot[] = [];
  for (const spec of specs) {
    const output = await run('reg.exe', ['query', spec.key, '/v', spec.name]).catch(() => '');
    const match = output.match(new RegExp('^\\s*' + spec.name + '\\s+(\\S+)\\s+(.*)$', 'im'));
    if (!match) { values.push({ ...spec, value: null }); continue; }
    if (match[1].toUpperCase() !== 'REG_DWORD') throw new Error(`Refusing to overwrite ${spec.name}: existing registry type is ${match[1]}, not REG_DWORD.`);
    const hex = match[2].trim().match(/^0x([0-9a-f]+)$/i)?.[1];
    if (!hex) throw new Error(`Could not safely read registry value ${spec.name}.`);
    values.push({ ...spec, value: Number.parseInt(hex, 16) });
  }
  const sections = new Map<string, string[]>();
  for (const item of values) {
    const entries = sections.get(item.key) ?? [];
    entries.push(`"${item.name}"=${item.value == null ? '-' : `dword:${item.value.toString(16).padStart(8, '0')}`}`);
    sections.set(item.key, entries);
  }
  const reg = ['Windows Registry Editor Version 5.00', ...[...sections].flatMap(([key, entries]) => ['', `[${key}]`, ...entries]), ''].join('\r\n');
  const regPath = path.join(dir, 'before.reg');
  await fs.writeFile(regPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(reg, 'utf16le')]), { flag: 'wx' });
  await fs.writeFile(path.join(dir, 'registry.json'), JSON.stringify({ values }, null, 2), { flag: 'wx' });
  return values;
}

async function backupPowerRegistry(id: string) {
  const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power\\User\\PowerSchemes';
  const dir = safeChild(backupRoot(), id); await fs.mkdir(dir, { recursive: true });
  const regPath = path.join(dir, 'before.reg');
  await run('reg.exe', ['export', key, regPath, '/y']);
  const stat = await fs.lstat(regPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 32 || stat.size > 32 * 1024 * 1024) throw new Error('Power scheme registry backup could not be validated.');
  return regPath;
}

async function backupRegistryKeys(id: string, keys: string[]) {
  const dir = safeChild(backupRoot(), id); await fs.mkdir(dir, { recursive: true });
  const sections: string[] = [];
  for (let index = 0; index < keys.length; index++) {
    const temp = path.join(dir, `export-${index}.reg`);
    await run('reg.exe', ['export', keys[index], temp, '/y']);
    const stat = await fs.lstat(temp);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 32 || stat.size > 32 * 1024 * 1024) throw new Error(`Could not validate registry export for ${keys[index]}.`);
    const text = (await fs.readFile(temp, 'utf16le')).replace(/^\uFEFF/, '');
    const body = text.split(/\r?\n/).slice(1).join('\r\n').trim();
    if (!body) throw new Error(`Registry export for ${keys[index]} is empty.`);
    sections.push(body);
    await fs.unlink(temp);
  }
  const combined = ['Windows Registry Editor Version 5.00', '', ...sections.flatMap(section => [section, '']), ''].join('\r\n');
  const regPath = path.join(dir, 'before.reg');
  await fs.writeFile(regPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(combined, 'utf16le')]), { flag: 'wx' });
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ backupId: id, registryKeys: keys, createdAt: Date.now() }, null, 2), { flag: 'wx' });
  return regPath;
}

async function restoreDwordBackup(backupId: string) {
  const specs = backupId.startsWith('hags-')
    ? [{ key: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', name: 'HwSchMode' }]
    : backupId.startsWith('telemetry-')
      ? [{ key: 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', name: 'AllowTelemetry' }]
      : backupId.startsWith('system-')
        ? ['AutoGameModeEnabled', 'AllowAutoGameMode'].map(name => ({ key: 'HKCU\\Software\\Microsoft\\GameBar', name }))
        : [];
  if (!specs.length) throw new Error('Unknown registry snapshot type.');
  const source = JSON.parse(await fs.readFile(path.join(safeChild(backupRoot(), backupId), 'registry.json'), 'utf8')) as { values?: DwordSnapshot[] };
  if (!Array.isArray(source.values) || source.values.length !== specs.length) throw new Error('Registry snapshot is incomplete or malformed.');
  for (const spec of specs) {
    const value = source.values.find(item => item.key === spec.key && item.name === spec.name);
    if (!value || (value.value !== null && (!Number.isInteger(value.value) || value.value < 0 || value.value > 0xffffffff))) throw new Error('Registry snapshot contains an invalid key, value or DWORD.');
  }
  const elevated = specs.some(spec => spec.key.startsWith('HKLM\\'));
  const commands = source.values.map(item => {
    if (item.value == null) return `Remove-ItemProperty -Path 'Registry::${item.key}' -Name '${item.name}' -ErrorAction SilentlyContinue`;
    return `Set-ItemProperty -Path 'Registry::${item.key}' -Name '${item.name}' -Type DWord -Value ${item.value}`;
  });
  if (elevated) await elevatedPowerShell(commands.join('; '));
  else for (const item of source.values) {
    if (item.value == null) await run('reg.exe', ['delete', item.key, '/v', item.name, '/f']).catch(() => undefined);
    else await run('reg.exe', ['add', item.key, '/v', item.name, '/t', 'REG_DWORD', '/d', String(item.value), '/f']);
  }
  return specs.length;
}

export async function restoreBackup(backupId: string) {
  if (BACKUP_ID.test(backupId)) return restoreCfgBackup(backupId);
  if (!/^(?:system|power|dns|hags|telemetry|winsock)-[0-9]+-[a-f0-9-]{36}$/i.test(backupId)) throw new Error('Некорректный ID резервной копии.');
  const dir = safeChild(backupRoot(), backupId);
  if (backupId.startsWith('dns-')) return { backupId, restoredCfgFiles: 0, restoredRegistryValues: 0, restoredPowerPlan: false, message: (await restoreDns(backupId)).message };
  if (backupId.startsWith('winsock-')) throw new Error('Winsock .reg-снимки сохранены для ручного просмотра/восстановления. SHIFT не импортирует произвольный .reg с повышением прав, поскольку файл в пользовательской папке может быть подменён.');
  if (backupId.startsWith('power-')) {
    const file = path.join(dir, 'power.json'); const data = JSON.parse(await fs.readFile(file, 'utf8')) as { original: string };
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(data.original)) throw new Error('GUID схемы питания повреждён.');
    await run('powercfg.exe', ['/setactive', data.original]);
    return { backupId, restoredCfgFiles: 0, restoredRegistryValues: 0, restoredPowerPlan: true, message: 'Исходная схема электропитания снова активирована; исходный .reg-экспорт оставлен для ручного восстановления.' };
  }
  const regFile = path.join(dir, 'before.reg');
  if (await fs.stat(regFile).then(stat => stat.isFile()).catch(() => false)) {
    const restoredRegistryValues = await restoreDwordBackup(backupId);
    return { backupId, restoredCfgFiles: 0, restoredRegistryValues, restoredPowerPlan: false, message: `Исходные DWORD восстановлены по проверенному allowlist; .reg-файл оставлен как ручная копия.${(backupId.startsWith('hags-') || backupId.startsWith('telemetry-')) ? ' Может потребоваться перезагрузка.' : ''}` };
  }
  // Backward compatibility for snapshots created by an earlier development build.
  const legacy = JSON.parse(await fs.readFile(path.join(dir, 'registry.json'), 'utf8')) as { previous?: number | null; values?: { name: string; value: number | null }[] };
  if (backupId.startsWith('hags-') && Object.hasOwn(legacy, 'previous')) {
    if (legacy.previous == null) await elevatedPowerShell("Remove-ItemProperty -Path 'Registry::HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' -Name HwSchMode -ErrorAction SilentlyContinue");
    else if (!Number.isInteger(legacy.previous) || legacy.previous < 0 || legacy.previous > 0xffffffff) throw new Error('Резервная копия HAGS повреждена.');
    else await elevatedPowerShell(`Set-ItemProperty -Path 'Registry::HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' -Name HwSchMode -Type DWord -Value ${legacy.previous}`);
    return { backupId, restoredCfgFiles: 0, restoredRegistryValues: 1, restoredPowerPlan: false, message: 'Исходное значение HAGS восстановлено; может потребоваться перезагрузка.' };
  }
  if (!Array.isArray(legacy.values)) throw new Error('Формат резервной копии не поддерживается.');
  for (const item of legacy.values) {
    if (!['AutoGameModeEnabled', 'AllowAutoGameMode'].includes(item.name) || (item.value != null && (!Number.isInteger(item.value) || item.value < 0 || item.value > 0xffffffff))) throw new Error('Резервная копия Game Mode повреждена.');
    if (item.value == null) await run('reg.exe', ['delete', 'HKCU\\Software\\Microsoft\\GameBar', '/v', item.name, '/f']).catch(() => undefined);
    else await run('reg.exe', ['add', 'HKCU\\Software\\Microsoft\\GameBar', '/v', item.name, '/t', 'REG_DWORD', '/d', String(item.value), '/f']);
  }
  return { backupId, restoredCfgFiles: 0, restoredRegistryValues: legacy.values.length, restoredPowerPlan: false, message: 'Исходные параметры Игрового режима восстановлены.' };
}

export async function applyCfg(cfg: string) {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  if (typeof cfg !== 'string' || Buffer.byteLength(cfg, 'utf8') > MAX_CFG_BYTES || cfg.includes('\0')) throw new Error('Недопустимый или слишком большой client.cfg.');
  const location = await locateRust();
  if (location.isRustRunning) throw new Error('Закройте Rust перед изменением конфигурации.');
  const backup = await createCfgBackup(location);
  await fs.mkdir(location.cfgDir, { recursive: true });
  const temp = `${location.clientCfgPath}.shift-${randomUUID()}.tmp`;
  await fs.writeFile(temp, cfg, { encoding: 'utf8', flag: 'wx' });
  await fs.rename(temp, location.clientCfgPath);
  return { commandId: 'client-cfg', title: 'client.cfg', applied: true, changedCount: 1, message: 'client.cfg записан; резервная копия создана.', backupId: backup.backupId, requiresReboot: false };
}

async function sidecarRequest<T>(command: string, fields: Record<string, unknown> = {}): Promise<T> {
  const exe = path.join(sidecarsRoot(), 'shift-hardware-host.exe');
  if (!await fs.stat(exe).then(stat => stat.isFile()).catch(() => false)) throw new Error('Hardware sidecar is not included in this build.');
  return new Promise<T>((resolve, reject) => {
    const child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let settled = false;
    const timer = setTimeout(() => { child.kill(); finish(new Error('Hardware sidecar timed out.')); }, 25_000);
    const finish = (error?: Error, value?: T) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value as T);
    };
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; if (stdout.length > 4 * 1024 * 1024) { child.kill(); finish(new Error('Sidecar response exceeded limit.')); } });
    child.stderr.on('data', chunk => { stderr += chunk; if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024); });
    child.once('error', error => finish(error));
    child.once('close', code => {
      if (code !== 0) return finish(new Error(`Hardware sidecar exited ${code}: ${stderr.slice(0, 500)}`));
      try {
        const envelope = JSON.parse(stdout.trim()) as { ok: boolean; result?: T; error?: string };
        if (!envelope.ok) return finish(new Error(envelope.error || 'Hardware sidecar reported a failure.'));
        finish(undefined, envelope.result);
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    });
    child.stdin.once('error', error => finish(error));
    child.stdin.end(JSON.stringify({ command, ...fields }));
  });
}

type LhmReport = { temperatures: { label: string; value: number; hardware: string; type: string }[]; loads: { label: string; value: number; hardware: string; type: string }[]; clocks: { label: string; value: number; hardware: string; type: string }[]; cpuUsagePercent: number | null; gpuUsagePercent: number | null; cpuTemperatureC: number | null; gpuTemperatureC: number | null; memoryTotalBytes: number; memoryUsedBytes: number; memoryAvailableBytes: number };
let lhmCache: { at: number; value: LhmReport | null } | null = null;
let lhmInflight: Promise<LhmReport | null> | null = null;
async function readLhm() {
  if (lhmCache && Date.now() - lhmCache.at < 900) return lhmCache.value;
  if (lhmInflight) return lhmInflight;
  lhmInflight = sidecarRequest<LhmReport>('sensors.read').catch(() => null).then(value => { lhmCache = { at: Date.now(), value }; lhmInflight = null; return value; });
  return lhmInflight;
}

export async function readTelemetry() {
  const [load, mem, disk, graphics, lhm] = await Promise.all([
    si.currentLoad().catch(() => null), si.mem().catch(() => null), si.fsSize().catch(() => []),
    si.graphics().catch(() => null), readLhm(),
  ]);
  const systemDrive = process.env.SystemDrive?.toUpperCase() ?? 'C:';
  const selectedDisk = disk.find(d => d.mount.toUpperCase().startsWith(systemDrive)) ?? disk.sort((a, b) => b.size - a.size)[0];
  const cpuTemp = lhm?.temperatures.find(s => /cpu package|cpu.*core|cpu tctl|cpu temperature/i.test(s.label));
  const gpuTemp = lhm?.temperatures.find(s => /gpu.*(core|temperature)|temperature.*gpu/i.test(`${s.hardware} ${s.label}`));
  const gpuLoad = lhm?.loads.filter(s => /gpu/i.test(s.hardware) && /load/i.test(s.label)).sort((a, b) => b.value - a.value)[0];
  const controller = graphics?.controllers?.[0];
  return {
    cpuLoad: lhm?.cpuUsagePercent ?? (load ? Number(load.currentLoad.toFixed(1)) : null),
    cpuMHz: lhm?.clocks.find(s => /cpu/i.test(s.hardware))?.value ?? null,
    ramUsedGB: lhm && lhm.memoryTotalBytes > 0 ? lhm.memoryUsedBytes / 1_073_741_824 : mem ? mem.used / 1_073_741_824 : null,
    ramTotalGB: lhm && lhm.memoryTotalBytes > 0 ? lhm.memoryTotalBytes / 1_073_741_824 : mem ? mem.total / 1_073_741_824 : null,
    diskUsedPercent: selectedDisk && selectedDisk.size > 0 ? selectedDisk.use : null,
    diskTotalGB: selectedDisk ? selectedDisk.size / 1_073_741_824 : null,
    diskFreeGB: selectedDisk ? selectedDisk.available / 1_073_741_824 : null,
    diskReadBps: null,
    diskWriteBps: null,
    gpuLoadPercent: lhm?.gpuUsagePercent ?? gpuLoad?.value ?? null,
    cpuTemperatureC: lhm?.cpuTemperatureC ?? cpuTemp?.value ?? null,
    gpuTemperatureC: lhm?.gpuTemperatureC ?? gpuTemp?.value ?? null,
    gpuName: controller?.model ?? null,
    sensors: lhm,
  };
}

export async function readHardware() {
  const [cpu, mem, graphics, layout] = await Promise.all([si.cpu(), si.mem(), si.graphics(), si.diskLayout().catch(() => [])]);
  return { cpu: `${cpu.manufacturer} ${cpu.brand}`.trim(), gpu: graphics.controllers?.map(c => c.model).filter(Boolean).join(', ') || 'Не определена', ramGb: Math.round(mem.total / 1_073_741_824), name: os.hostname(), storage: layout[0]?.type ?? null };
}

export async function readMonitor() {
  const [processes, net] = await Promise.all([si.processes().catch(() => null), si.networkStats().catch(() => [])]);
  const rows = (processes?.list ?? []).filter(p => p.name).sort((a, b) => b.cpu - a.cpu).slice(0, 20).map(p => ({ pid: p.pid, name: p.name, cpu: p.cpu, memory: p.memRss ?? 0, ioPerSec: null }));
  return { processes: rows, receivedPerSec: net.reduce((sum, i) => sum + (i.rx_sec || 0), 0), transmittedPerSec: net.reduce((sum, i) => sum + (i.tx_sec || 0), 0) };
}

export async function ping() {
  if (!isWindows()) throw new Error('ICMP доступен только в Windows.');
  const result = await run('ping.exe', ['-n', '1', '-w', '1200', '1.1.1.1'], 5_000).catch(() => '');
  const ms = Number(result.match(/time[=<]\s*(\d+)\s*ms/i)?.[1]);
  const rtt = Number.isFinite(ms) && ms > 0 ? ms : null;
  return { rttMs: rtt, jitterMs: null, lossPercent: rtt == null ? 100 : 0, medianMs: rtt, p95Ms: rtt, samples: [rtt], error: rtt == null ? 'Нет ICMP-ответа от 1.1.1.1; ICMP может фильтроваться.' : null };
}

export async function getDrivers() {
  if (!isWindows()) return [];
  const json = await powershell("Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress");
  const value = JSON.parse(json || '[]');
  return (Array.isArray(value) ? value : [value]).map((v: { Name?: string; DriverVersion?: string }) => ({
    name: v.Name ?? 'Unknown', version: v.DriverVersion ?? null,
    vendor: /nvidia|geforce/i.test(v.Name ?? '') ? 'nvidia' : /amd|radeon/i.test(v.Name ?? '') ? 'amd' : /intel/i.test(v.Name ?? '') ? 'intel' : 'unknown',
  }));
}

export async function listDriverInstallers(family?: string) {
  if (family && !['nvidia', 'amd', 'intel'].includes(family.toLowerCase())) throw new Error('Неизвестный производитель драйвера.');
  const matcher = family ? new RegExp(family, 'i') : null;
  const downloads = path.join(os.homedir(), 'Downloads');
  const files = await fs.readdir(downloads, { withFileTypes: true }).catch(() => []);
  return files.filter(f => f.isFile() && /\.exe$/i.test(f.name) && (!matcher || matcher.test(f.name))).slice(0, 100).map(f => ({ fileName: f.name, fullPath: path.join(downloads, f.name), kind: /amd|radeon/i.test(f.name) ? 'amd' : /nvidia|geforce/i.test(f.name) ? 'nvidia' : 'unknown' }));
}

async function elevatedPowerShell(script: string, timeout = 120_000) {
  const guarded = `$ErrorActionPreference='Stop'; try { ${script} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  const encoded = Buffer.from(guarded, 'utf16le').toString('base64');
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$p=Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'); exit $p.ExitCode`], timeout);
}

export async function createRestorePoint() {
  const script = "Checkpoint-Computer -Description 'SHIFT before system tweak' -RestorePointType 'MODIFY_SETTINGS'; if (-not (Get-ComputerRestorePoint | Where-Object { $_.Description -eq 'SHIFT before system tweak' } | Select-Object -First 1)) { exit 1 }";
  await elevatedPowerShell(script);
}

export async function runActionFile(id: string) {
  if (!/^(?:Do-REG|Otkat)\/[A-Za-z0-9_. -]+\.(?:reg|bat)$/i.test(id)) throw new Error('Действие не входит в разрешённый список.');
  const root = app.isPackaged ? path.join(process.resourcesPath, 'assets', 'tweaks') : path.join(app.getAppPath(), 'assets', 'tweaks');
  const file = safeChild(root, id);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw new Error('Файл твика недопустим.');
  const extension = path.extname(file).toLowerCase();
  const content = await fs.readFile(file, 'utf8');
  if (content.includes('\0')) throw new Error('Файл твика содержит недопустимые данные.');
  // Native dialog confirmation is handled by the renderer via the exposed runAction API.
  await createRestorePoint();
  const escaped = file.replace(/'/g, "''");
  const script = extension === '.reg'
    ? `$p=Start-Process reg.exe -ArgumentList @('import','${escaped}') -Verb RunAs -Wait -PassThru; exit $p.ExitCode`
    : `$p=Start-Process cmd.exe -ArgumentList @('/d','/c','""${escaped}""') -Verb RunAs -Wait -PassThru; exit $p.ExitCode`;
  await elevatedPowerShell(script);
  return { success: true, message: 'Файл запущен с повышением прав после создания точки восстановления. Полный откат системных ключей выполняется через Windows System Restore либо соответствующий файл Otkat.' };
}

export async function cleanCaches(deleteFiles: boolean) {
  const home = os.homedir();
  const roots = [
    path.join(home, 'AppData', 'Local', 'D3DSCache'), path.join(home, 'AppData', 'Local', 'NVIDIA', 'DXCache'),
    path.join(home, 'AppData', 'Local', 'AMD', 'DxCache'), path.join(home, 'AppData', 'Local', 'Temp'),
  ];
  if (deleteFiles && await processRunning()) throw new Error('Закройте Rust перед очисткой.');
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const found: { file: string; bytes: number }[] = []; let skipped = 0;
  const visit = async (dir: string, depth: number) => {
    if (depth > 4 || found.length >= 10_000) { skipped++; return; }
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { skipped++; return; }
    for (const entry of entries) {
      if (found.length >= 10_000) { skipped++; break; }
      const file = path.join(dir, entry.name);
      try {
        const meta = await fs.lstat(file);
        if (meta.isSymbolicLink() || (!meta.isDirectory() && !meta.isFile())) { skipped++; continue; }
        if (meta.isDirectory()) await visit(file, depth + 1);
        else if (meta.mtimeMs < cutoff) found.push({ file, bytes: meta.size });
      } catch { skipped++; }
    }
  };
  for (const root of roots) await visit(root, 0);
  let files = 0, bytes = 0;
  if (deleteFiles) for (const item of found) { try { await fs.unlink(item.file); files++; bytes += item.bytes; } catch { skipped++; } }
  return { files: deleteFiles ? files : found.length, bytes: deleteFiles ? bytes : found.reduce((n, f) => n + f.bytes, 0), skipped };
}

export async function getHagsState(): Promise<boolean | null> {
  if (!isWindows()) return null;
  const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
  const value = await run('reg.exe', ['query', key, '/v', 'HwSchMode']).catch(() => '');
  const hex = value.match(/HwSchMode\s+REG_DWORD\s+0x([0-9a-f]+)/i)?.[1];
  if (hex == null) return null;
  const state = Number.parseInt(hex, 16);
  return state === 2 ? true : state === 1 ? false : null;
}

export async function setHags(enabled: boolean) {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  const key = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
  const id = `hags-${Date.now()}-${randomUUID()}`;
  const values = await backupDwordValues(id, [{ key, name: 'HwSchMode' }]);
  try {
    await elevatedPowerShell(`Set-ItemProperty -Path 'Registry::${key}' -Name HwSchMode -Type DWord -Value ${enabled ? 2 : 1}`);
  } catch (error) {
    await restoreDwordBackup(id).catch(() => undefined);
    throw error;
  }
  return { message: `HAGS ${enabled ? 'включён' : 'отключён'}; .reg-копия сохранена, требуется перезагрузка.`, requiresReboot: true, backupId: id };
}

export async function setTelemetryDisabled() {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  const key = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection';
  const id = `telemetry-${Date.now()}-${randomUUID()}`;
  await backupDwordValues(id, [{ key, name: 'AllowTelemetry' }]);
  const psPath = `Registry::${key}`;
  try {
    await elevatedPowerShell(`New-Item -Path '${psPath}' -Force | Out-Null; New-ItemProperty -Path '${psPath}' -Name AllowTelemetry -PropertyType DWord -Value 0 -Force | Out-Null`);
  } catch (error) {
    await restoreDwordBackup(id).catch(() => undefined);
    throw error;
  }
  return { message: 'AllowTelemetry=0 записан в локальную политику; эффект зависит от редакции Windows и доменных политик. .reg-копия сохранена.', backupId: id, requiresReboot: true };
}

export async function setSaturation(level: number) {
  if (!Number.isInteger(level) || level < 0 || level > 100) throw new Error('Насыщенность должна быть от 0 до 100.');
  const statePath = path.join(app.getPath('userData'), 'color-state.json');
  return sidecarRequest<{ backend: 'nvidia' | 'amd' | 'gamma-approx'; exact: boolean; message: string; level: number }>('color.set', { level, statePath });
}

export async function restoreSaturation() {
  const exe = path.join(sidecarsRoot(), 'shift-hardware-host.exe');
  const statePath = path.join(app.getPath('userData'), 'color-state.json');
  if (!await fs.stat(exe).then(stat => stat.isFile()).catch(() => false) || !await fs.stat(statePath).then(stat => stat.isFile()).catch(() => false)) return { restored: false };
  return sidecarRequest<{ restored: boolean; message: string }>('color.restore', { statePath });
}

let presentMon: ReturnType<typeof spawn> | null = null;
export async function sampleFps(seconds = 3) {
  const exe = app.isPackaged ? path.join(process.resourcesPath, 'bin', 'PresentMon.exe') : path.join(app.getAppPath(), 'assets', 'bin', 'PresentMon.exe');
  if (!await fs.stat(exe).then(s => s.isFile()).catch(() => false)) return { available: false, fps: null, onePercentLow: null, message: 'PresentMon.exe не включён. Добавьте официальный подписанный бинарник в assets/bin перед сборкой.' };
  const output = path.join(app.getPath('temp'), `shift-presentmon-${randomUUID()}.csv`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(exe, ['--process_name', 'RustClient.exe', '--output_file', output, '--timed', String(seconds), '--no_top'], { windowsHide: true, stdio: 'ignore' });
    presentMon = child;
    const timer = setTimeout(() => { child.kill(); reject(new Error('PresentMon превысил время ожидания.')); }, (seconds + 10) * 1000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); presentMon = null; code === 0 ? resolve() : reject(new Error(`PresentMon завершился с кодом ${code}.`)); });
  });
  const csv = await fs.readFile(output, 'utf8').catch(() => '');
  await fs.unlink(output).catch(() => undefined);
  const lines = csv.trim().split(/\r?\n/);
  if (lines.length < 2) return { available: true, fps: null, onePercentLow: null, message: 'PresentMon не получил кадры RustClient.exe; проверьте игру и доступ ETW.' };
  const headers = lines[0].split(',').map(s => s.trim().replace(/^"|"$/g, ''));
  const column = headers.findIndex(h => /MsBetweenPresents|FrameTime/i.test(h));
  if (column < 0) return { available: true, fps: null, onePercentLow: null, message: 'CSV этой версии PresentMon не содержит колонку времени кадра.' };
  const frameMs = lines.slice(1).map(line => Number(line.split(',')[column]?.replaceAll('"', ''))).filter(v => Number.isFinite(v) && v > 0 && v < 1000);
  if (!frameMs.length) return { available: true, fps: null, onePercentLow: null, message: 'Нет валидных frametime-сэмплов.' };
  const avg = frameMs.reduce((a, b) => a + b, 0) / frameMs.length;
  const slow = [...frameMs].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(frameMs.length * 0.01)));
  return { available: true, fps: 1000 / avg, onePercentLow: 1000 / (slow.reduce((a, b) => a + b, 0) / slow.length), frames: frameMs.length, message: 'Измерено PresentMon ETW для процесса RustClient.exe.' };
}

export async function networkAdapters() {
  if (!isWindows()) return [];
  const script = "Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object { $a=$_; $dns=Get-DnsClientServerAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4; [pscustomobject]@{ name=$a.Name; index=$a.ifIndex; dnsServers=@($dns.ServerAddresses); dhcp=([bool]((Get-NetIPInterface -InterfaceIndex $a.ifIndex -AddressFamily IPv4).Dhcp -eq 'Enabled')); ipAddresses=@((Get-NetIPAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).IPAddress) } } | ConvertTo-Json -Compress";
  const text = await powershell(script).catch(() => '[]');
  const value = JSON.parse(text || '[]');
  return (Array.isArray(value) ? value : [value]).map((x: { name:string; index:number; dnsServers?:string[]; dhcp?:boolean; ipAddresses?:string[] }, index:number) => ({ index, name:x.name, interfaceIndex:x.index, dhcp:Boolean(x.dhcp), dnsServers:Array.isArray(x.dnsServers) ? x.dnsServers : [], ipAddresses:Array.isArray(x.ipAddresses) ? x.ipAddresses : [] }));
}

async function saveDnsBackup(interfaceAlias: string, previousServers: string[]) {
  const id = `dns-${Date.now()}-${randomUUID()}`; const dir = safeChild(backupRoot(), id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'dns.json'), JSON.stringify({ interfaceAlias, previousServers }), { flag: 'wx' });
  return id;
}

export async function setDns(index: number, servers: string[]) {
  if (!Number.isInteger(index) || servers.length < 1 || servers.length > 4 || servers.some(s => isIP(s) === 0)) throw new Error('Некорректный адаптер или список DNS.');
  const adapter = (await networkAdapters())[index]; if (!adapter) throw new Error('Сетевой адаптер не найден.');
  const alias = adapter.name.replace(/'/g, "''");
  const id = await saveDnsBackup(adapter.name, adapter.dnsServers);
  await elevatedPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses @(${servers.map(s => `'${s}'`).join(',')}); Clear-DnsClientCache`);
  return { message: `DNS изменён для ${adapter.name}.`, backupId: id };
}

export async function resetDns(index: number) {
  if (!Number.isInteger(index)) throw new Error('Некорректный индекс адаптера.');
  const adapter = (await networkAdapters())[index]; if (!adapter) throw new Error('Сетевой адаптер не найден.');
  const id = await saveDnsBackup(adapter.name, adapter.dnsServers);
  await elevatedPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${adapter.name.replace(/'/g, "''")}' -ResetServerAddresses; Clear-DnsClientCache`);
  return { message: `DNS сброшен на значения Windows/DHCP для ${adapter.name}.`, backupId: id };
}

export async function restoreDns(backupId: string) {
  if (!/^dns-[0-9]+-[a-f0-9-]{36}$/i.test(backupId)) throw new Error('Некорректный ID резервной копии DNS.');
  const file = path.join(safeChild(backupRoot(), backupId), 'dns.json');
  const data = JSON.parse(await fs.readFile(file, 'utf8')) as { interfaceAlias: string; previousServers: string[] };
  if (typeof data.interfaceAlias !== 'string' || data.interfaceAlias.length > 256 || !Array.isArray(data.previousServers) || data.previousServers.some(x => typeof x !== 'string' || isIP(x) === 0)) throw new Error('Резервная копия DNS повреждена.');
  const alias = data.interfaceAlias.replace(/'/g, "''");
  if (data.previousServers.length) await elevatedPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ServerAddresses @(${data.previousServers.map(x => `'${x}'`).join(',')})`);
  else await elevatedPowerShell(`Set-DnsClientServerAddress -InterfaceAlias '${alias}' -ResetServerAddresses`);
  return { message: `Исходные DNS-серверы для ${data.interfaceAlias} восстановлены.` };
}

export async function setGameMode(enabled: boolean) {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  const key = 'HKCU\\Software\\Microsoft\\GameBar';
  const names = ['AutoGameModeEnabled', 'AllowAutoGameMode'];
  const id = `system-${Date.now()}-${randomUUID()}`;
  await backupDwordValues(id, names.map(name => ({ key, name })));
  try {
    for (const name of names) await run('reg.exe', ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', enabled ? '1' : '0', '/f']);
  } catch (error) {
    await restoreDwordBackup(id).catch(() => undefined);
    throw error;
  }
  return { message: `Game Mode ${enabled ? 'включён' : 'отключён'} для текущего пользователя; .reg-копия сохранена.`, backupId: id };
}

export async function setPowerPlan() {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  const out = await run('powercfg.exe', ['/getactivescheme']);
  const original = out.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0];
  if (!original) throw new Error('Не удалось прочитать текущую схему электропитания.');
  const id = `power-${Date.now()}-${randomUUID()}`; const dir = safeChild(backupRoot(), id); await fs.mkdir(dir, { recursive: true });
  await backupPowerRegistry(id);
  await fs.writeFile(path.join(dir, 'power.json'), JSON.stringify({ original }), { flag: 'wx' });
  try { await run('powercfg.exe', ['/setactive', '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c']); }
  catch (error) { throw new Error(`Не удалось переключить план питания. Резервная копия: ${id}. ${String(error)}`); }
  return { message: 'Схема питания переключена на Высокую производительность; сохранены before.reg и исходный GUID.', backupId: id };
}

export async function resetWinsock() {
  if (!isWindows()) throw new Error('Доступно только в Windows.');
  const id = `winsock-${Date.now()}-${randomUUID()}`;
  const keys = [
    'HKLM\\SYSTEM\\CurrentControlSet\\Services\\WinSock2',
    'HKLM\\SYSTEM\\CurrentControlSet\\Services\\WinSock',
  ];
  await backupRegistryKeys(id, keys);
  const restorePointCreated = await createRestorePoint().then(() => true).catch(() => false);
  await elevatedPowerShell("& netsh.exe winsock reset; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; & ipconfig.exe /flushdns; exit $LASTEXITCODE", 120_000);
  return { message: `Winsock сброшен, DNS-кэш очищен. before.reg создан; перезагрузите Windows. ${restorePointCreated ? 'Точка восстановления создана.' : 'Точка восстановления недоступна; использована .reg-копия.'} .reg-копия не гарантирует восстановления сторонних сетевых провайдеров.`, backupId: id, requiresReboot: true };
}

export async function desktopRunPlan(options: { power?: boolean; gameMode?: boolean; telemetry?: boolean; tempCleanup?: boolean; profile?: string | null }, emit: Emit) {
  const selected = [options.power, options.gameMode, options.telemetry, options.tempCleanup, Boolean(options.profile)].filter(Boolean).length;
  if (!selected) throw new Error('Выберите хотя бы одно действие.');
  const entries: { stage: string; success: boolean; message: string; backupId: string | null; skipped: string[] }[] = [];
  let step = 0;
  const tick = (stage: string) => emit('desktop-plan-progress', { stage, percent: Math.min(92, Math.round(++step / (selected + 1) * 90)) });
  const apply = async (stage: string, fn: () => Promise<{ message: string; backupId?: string }>) => {
    tick(stage);
    try { const result = await fn(); entries.push({ stage, success: true, message: result.message, backupId: result.backupId ?? null, skipped: [] }); }
    catch (e) { entries.push({ stage, success: false, message: e instanceof Error ? e.message : String(e), backupId: null, skipped: [] }); }
  };
  if (options.power || options.gameMode || options.telemetry) {
    tick('restore-point');
    try { await createRestorePoint(); entries.push({ stage: 'Защита', success: true, message: 'Точка восстановления Windows создана; перед каждым выбранным изменением также сохраняется отдельный .reg/.pow снимок.', backupId: null, skipped: [] }); }
    catch (e) { entries.push({ stage: 'Защита', success: false, message: `Точка восстановления недоступна (${e instanceof Error ? e.message : String(e)}). Безопасные действия продолжатся только после успешной записи индивидуальной резервной копии перед применением.`, backupId: null, skipped: [] }); }
  }
  if (options.power) await apply('power', () => setPowerPlan());
  if (options.gameMode) await apply('game-mode', () => setGameMode(true));
  if (options.telemetry) await apply('telemetry', () => setTelemetryDisabled());
  if (options.profile) entries.push({ stage: 'Профиль Rust', success: false, message: 'Профиль не применён автоматически: требуется сформировать его из текущей установленной версии Rust и проверить ключи. Используйте экран Твикер и сначала создайте копию client.cfg.', backupId: null, skipped: [] });
  if (options.tempCleanup) await apply('cleanup', async () => { const result = await cleanCaches(true); return { message: `Удалено файлов: ${result.files}; освобождено ${result.bytes} байт; пропущено ${result.skipped}. Удаление необратимо.` }; });
  emit('desktop-plan-progress', { stage: 'done', percent: 100 });
  return { entries };
}

export function stopPresentMon() { presentMon?.kill(); presentMon = null; }
