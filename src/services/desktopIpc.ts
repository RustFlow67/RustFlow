"use client";
import { invoke as tauriInvoke, isTauri } from '@tauri-apps/api/core';
import { listen as tauriListen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { SystemBridge } from './systemBridge';

type HostBridge = SystemBridge & {
  invokeNative?: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
  onNativeEvent?: <T>(name: string, callback: (payload: T) => void) => () => void;
  windowControl?: (action: 'minimize'|'toggleMaximize'|'close') => Promise<void>;
};
function hostBridge(): HostBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.rustflowSystem as HostBridge | undefined;
}

/** Use the restricted Electron preload bridge or the existing Tauri invoke API. */
export function desktopInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const bridge = hostBridge();
  if (bridge?.host === 'electron' && bridge.invokeNative) return bridge.invokeNative<T>(command, args);
  return tauriInvoke<T>(command, args);
}

/** Subscribe to host events without exposing Node or Tauri internals to Electron pages. */
export async function desktopListen<T>(name: string, callback: (event: { payload: T }) => void): Promise<() => void> {
  const bridge = hostBridge();
  if (bridge?.host === 'electron' && bridge.onNativeEvent) return bridge.onNativeEvent<T>(name, payload => callback({ payload }));
  const stop = await tauriListen<T>(name, event => callback(event));
  return stop;
}

export function isNativeDesktop(): boolean {
  const bridge = hostBridge();
  return isTauri() || bridge?.host === 'electron';
}

export async function desktopWindowControl(action: 'minimize'|'toggleMaximize'|'close') {
  const bridge = hostBridge();
  if (bridge?.host === 'electron' && bridge.windowControl) return bridge.windowControl(action);
  const win = getCurrentWindow();
  return win[action]();
}
