import { contextBridge, ipcRenderer } from 'electron';

export type SystemResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'error'; message: string; code?: string }
  | { status: 'unavailable' }
  | { status: 'cancelled' }
  | { status: 'failed' };

export type CrosshairSettings = { enabled: boolean; shape: 'cross'|'dot'|'circle'|'crosshair'; color: string; thickness: number; gap: number; size: number; opacity: number };
export type ElectronSystemApi = {
  host: 'electron';
  invokeNative<T = unknown>(command: string, args?: Record<string, unknown>): Promise<T>;
  onNativeEvent<T = unknown>(name: string, callback: (payload: T) => void): () => void;
  windowControl(action: 'minimize'|'toggleMaximize'|'close'): Promise<void>;
  readSensors(): Promise<SystemResult<unknown>>;
  sampleFps(seconds?: number): Promise<SystemResult<unknown>>;
  listActionFiles(): Promise<SystemResult<unknown[]>>;
  runAction(id: string): Promise<SystemResult<unknown>>;
  setSaturation(level: number): Promise<SystemResult<unknown>>;
  resetSaturation(): Promise<SystemResult<void>>;
  setCrosshair(settings: CrosshairSettings): Promise<SystemResult<unknown>>;
  // SystemBridge-compatible methods used by existing Shift screens.
  findRustDirectory(): Promise<SystemResult<string>>;
  backupClientCfg(): Promise<SystemResult<{ backupId: string }>>;
  readHardware(): Promise<SystemResult<unknown>>;
  readOperatingSystem(): Promise<SystemResult<unknown>>;
  applyTweaks(plan: unknown): Promise<SystemResult<unknown>>;
  rollbackChanges(backupId?: string): Promise<SystemResult<unknown>>;
  installCleanDriver(device: { family: string; model: string; installerPath?: string }): Promise<SystemResult<unknown>>;
  openOfficialSupport(kind: string): Promise<SystemResult<unknown>>;
  executeTweakPlan(plan: { cfg: string; slugs: readonly string[]; includeCfg?: boolean; tuning?: { windowsVersion?: string } }): Promise<SystemResult<unknown>>;
  locateSteamRust(customDir?: string): Promise<SystemResult<unknown>>;
  listBackups(): Promise<SystemResult<unknown[]>>;
  findDriverInstallers(family?: string): Promise<SystemResult<unknown[]>>;
};

async function result<T>(operation: () => Promise<T>): Promise<SystemResult<T>> {
  try { return { status: 'ok', value: await operation() }; }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancelled|canceled|отмен/i.test(message)) return { status: 'cancelled' };
    return { status: 'error', message };
  }
}

const api: ElectronSystemApi = {
  host: 'electron',
  invokeNative: <T>(command: string, args: Record<string, unknown> = {}) => ipcRenderer.invoke('rustflow:invoke', command, args) as Promise<T>,
  onNativeEvent: <T>(name: string, callback: (payload: T) => void) => {
    if (!/^[a-z0-9-]{1,80}$/i.test(name)) throw new Error('Invalid event name.');
    const channel = `rustflow:event:${name}`;
    const listener = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  windowControl: action => ipcRenderer.invoke('rustflow:invoke', `window:${action}`),
  readSensors: () => result(() => api.invokeNative('read_telemetry')),
  sampleFps: seconds => result(() => api.invokeNative('desktop_sample_fps', { seconds })),
  listActionFiles: () => result(() => api.invokeNative('desktop_list_actions')),
  runAction: id => result(() => api.invokeNative('desktop_run_action', { id })),
  setSaturation: level => result(() => api.invokeNative('desktop_set_saturation', { level })),
  resetSaturation: async () => result(() => api.invokeNative('desktop_restore_saturation')) as Promise<SystemResult<void>>,
  setCrosshair: settings => result(() => api.invokeNative('desktop_overlay_set', { settings })),
  findRustDirectory: async () => result(async () => (await api.invokeNative<{ rustDir: string }>('desktop_find_rust')).rustDir),
  backupClientCfg: async () => result(async () => {
    const created = await api.invokeNative<{ backupId: string }>('backup_client_cfg');
    return { backupId: created.backupId };
  }),
  readHardware: () => result(() => api.invokeNative('desktop_hardware')),
  readOperatingSystem: () => result(() => api.invokeNative('read_windows_info')),
  applyTweaks: plan => result(() => api.invokeNative('apply_tweak_plan', { plan })),
  rollbackChanges: backupId => result(() => api.invokeNative('desktop_restore_backup', { id: backupId ?? '' })),
  installCleanDriver: device => result(() => device.installerPath
    ? api.invokeNative('desktop_launch_driver', { path: device.installerPath, vendor: device.family.toLowerCase().includes('amd') || device.family.toLowerCase().includes('radeon') ? 'amd' : 'nvidia' })
    : api.invokeNative('open_official_support', { kind: device.family.toLowerCase().includes('amd') || device.family.toLowerCase().includes('radeon') ? 'amd' : 'nvidia' })),
  openOfficialSupport: kind => result(() => api.invokeNative('open_official_support', { kind })),
  executeTweakPlan: plan => result(() => api.invokeNative('apply_tweak_plan', { plan: { kind: 'pack', cfg: plan.cfg, slugs: [...plan.slugs], includeCfg: plan.includeCfg } })),
  locateSteamRust: async () => result(() => api.invokeNative('desktop_find_rust')),
  listBackups: () => result(() => api.invokeNative('desktop_list_backups')),
  findDriverInstallers: family => result(() => api.invokeNative('find_driver_installers', { family })),
};

contextBridge.exposeInMainWorld('rustflowSystem', api);

// Dedicated, static overlay document: only the exact crosshair payload is forwarded.
ipcRenderer.send('rustflow:overlay-ready');
ipcRenderer.on('rustflow:overlay:update', (_event, settings: CrosshairSettings) => {
  window.dispatchEvent(new CustomEvent('rustflow:overlay-update', { detail: settings }));
});
