import type { ReactNode } from 'react';
import { SystemPlanProvider } from '@/components/catalog/SystemPlan';
import { HARDWARE_PRESETS } from '@/lib/models/preset';
import { TWEAKS_LITE } from '@/lib/tweaks';
import { LanguageProvider } from '@/components/LanguageProvider';
import DesktopNativeGate from '@/components/DesktopNativeGate';
import { ToastProvider } from '@/components/ui/Toast';
import './globals.css';
import './glass.css';
import './report.css';
import './standard.css';
import './workspace.css';
import './island.css';
import './shift.css';
import './cinema.css';
import './desktop.css';
import './electron.css';

const index={presets:HARDWARE_PRESETS.map(({title,slug,cpuId,gpuId,ramGb,resolution})=>({title,slug,cpuId,gpuId,ramGb,resolution})),steps:TWEAKS_LITE.map(({slug,riskLevel,evidence,excludeFromPack,windowsVersion})=>({slug,riskLevel,evidence,excludeFromPack,windowsVersion}))};
export default function DesktopLayout({children}:{children:ReactNode}) {
  return <html lang="ru" data-material="liquid" data-theme="dark"><body><LanguageProvider><ToastProvider><DesktopNativeGate><SystemPlanProvider index={index}>{children}</SystemPlanProvider></DesktopNativeGate></ToastProvider></LanguageProvider></body></html>;
}
