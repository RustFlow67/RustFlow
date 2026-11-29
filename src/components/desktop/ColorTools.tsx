"use client";
import { useState } from 'react';
import { RotateCcw, SlidersHorizontal, Target } from 'lucide-react';
import { desktopInvoke } from '@/services/desktopIpc';
import { useLanguage } from '../LanguageProvider';
type CrosshairSettings = { enabled: boolean; shape: 'cross'|'dot'|'circle'|'crosshair'; color: string; thickness: number; gap: number; size: number; opacity: number };
type ColorResult = { backend: 'nvidia'|'amd'|'gamma-approx'; exact: boolean; message: string };
const DEFAULT_SIGHT: CrosshairSettings = { enabled: false, shape: 'cross', color: '#ff3030', thickness: 2, gap: 5, size: 14, opacity: 0.9 };

export default function ColorTools() {
  const { language } = useLanguage();
  const t = (ru: string, en: string) => language === 'en' ? en : ru;
  const [level, setLevel] = useState(50);
  const [colorResult, setColorResult] = useState<ColorResult | null>(null);
  const [sight, setSight] = useState(DEFAULT_SIGHT);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const saturation = async (next: number) => {
    setLevel(next); setBusy(true); setError('');
    try { setColorResult(await desktopInvoke<ColorResult>('desktop_set_saturation', { level: next })); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setError('');
    try { await desktopInvoke('desktop_restore_saturation'); setLevel(50); setColorResult(null); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const updateSight = async (patch: Partial<CrosshairSettings>) => {
    const next = { ...sight, ...patch }; setSight(next); setError('');
    try {
      const result = await desktopInvoke<{warning?:string}>('desktop_overlay_set', { settings: next });
      if (result.warning) setMessage(result.warning);
    } catch (e) { setError(String(e)); }
  };
  return <section className="desktop-panel desktop-section color-tools">
    <p className="desktop-kicker">DISPLAY / OVERLAY</p><h3>{t('Цвет и прицел', 'Color and crosshair')}</h3>
    <div className="color-control">
      <div className="color-heading"><strong><SlidersHorizontal size={14}/> {t('Насыщенность экрана', 'Display saturation')}</strong><span>{level}</span></div>
      <input type="range" min="0" max="100" value={level} disabled={busy} onChange={e => void saturation(Number(e.target.value))} aria-label={t('Насыщенность экрана', 'Display saturation')}/>
      <div className="desktop-actions"><button className="desktop-outline" disabled={busy} onClick={() => void reset()}><RotateCcw size={13}/>{t('Сбросить цвет', 'Restore colors')}</button></div>
      <p className="desktop-muted">{colorResult?.backend === 'gamma-approx'
        ? t('Активен приблизительный gamma-контраст, это не Digital Vibrance. Исходная гамма сохранена и сбросится после закрытия Rust или приложения.', 'Approximate gamma contrast is active, not true Digital Vibrance. The original ramp is saved and restores when Rust or SHIFT exits.')
        : t('Точное управление доступно только при установленном и проверенном vendor sidecar (NvAPI/ADL). Windows SetDeviceGammaRamp не является настоящим регулятором насыщенности.', 'Exact control requires a verified vendor sidecar (NvAPI/ADL). Windows SetDeviceGammaRamp is not a true saturation control.')}</p>
      {colorResult && <small className="desktop-muted">{colorResult.message}</small>}
    </div>
    <div className="color-control crosshair-control">
      <div className="color-heading"><strong><Target size={14}/> {t('Оверлей прицела', 'Crosshair overlay')}</strong><input type="checkbox" checked={sight.enabled} onChange={e => void updateSight({ enabled: e.target.checked })}/></div>
      <div className="crosshair-fields">
        <label>{t('Форма','Shape')}<select value={sight.shape} onChange={e => void updateSight({ shape: e.target.value as CrosshairSettings['shape'] })}><option value="cross">Cross</option><option value="crosshair">Crosshair</option><option value="dot">Dot</option><option value="circle">Circle</option></select></label>
        <label>{t('Цвет','Color')}<input type="color" value={sight.color} onChange={e => void updateSight({ color: e.target.value })}/></label>
        <label>{t('Толщина','Thickness')}<input type="range" min="1" max="8" value={sight.thickness} onChange={e => void updateSight({ thickness: Number(e.target.value) })}/></label>
        <label>{t('Зазор','Gap')}<input type="range" min="0" max="30" value={sight.gap} onChange={e => void updateSight({ gap: Number(e.target.value) })}/></label>
        <label>{t('Размер','Size')}<input type="range" min="4" max="40" value={sight.size} onChange={e => void updateSight({ size: Number(e.target.value) })}/></label>
      </div>
      <p className="desktop-muted warning-muted">{t('Внешний прицел может нарушать правила сервера или сработать как несовместимый оверлей EAC. Совместимость не гарантируется; отключайте перед игрой, если не уверены.', 'An external crosshair can violate server rules or be incompatible with EAC. Compatibility is not guaranteed; disable it before playing if unsure.')}</p>
    </div>
    {(message || error) && <div className={`desktop-notice ${error ? 'notice-error' : ''}`} role="status">{error || message}</div>}
  </section>;
}
