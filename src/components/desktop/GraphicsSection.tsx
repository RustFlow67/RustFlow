"use client";
import { useEffect, useState } from 'react';
import { desktopInvoke as invoke } from '@/services/desktopIpc';
import { Cpu, RotateCcw, Trash2 } from 'lucide-react';
import DesktopDrivers from '../DesktopDrivers';
import LocalPreviewGallery from './LocalPreviewGallery';
import ColorTools from './ColorTools';
import { useLanguage } from '../LanguageProvider';

type Cleanup = { files: number; bytes: number; skipped: number };

export default function GraphicsSection({native}: {native: boolean}) {
  const {language} = useLanguage();
  const t = (ru: string, en: string) => language === 'en' ? en : ru;
  const [hags, setHags] = useState<boolean | null>(null);
  const [cache, setCache] = useState<Cleanup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const refresh = async () => {
    const results = await Promise.allSettled([invoke<boolean | null>('desktop_hags_state'), invoke<Cleanup>('desktop_scan_caches')]);
    if (results[0].status === 'fulfilled') setHags(results[0].value);
    else setError(String(results[0].reason));
    if (results[1].status === 'fulfilled') setCache(results[1].value);
    else setError(String(results[1].reason));
  };
  useEffect(() => {
    if (!native) return;
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [native]);
  const setHagsValue = async (enabled: boolean) => {
    if (!window.confirm(t(`Изменение HAGS на «${enabled ? 'Вкл.' : 'Выкл.'}» потребует UAC и перезагрузки Windows. Продолжить?`, `Changing HAGS to ${enabled ? 'On' : 'Off'} requires UAC and a Windows reboot. Continue?`))) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await invoke<{message: string; requiresReboot: boolean}>('desktop_set_hags', {enabled});
      setHags(enabled); setMessage(`${result.message} ${t('Перезагрузите Windows, чтобы применить.', 'Reboot Windows to apply.')}`);
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const clean = async () => {
    if (!window.confirm(t('Удалить только shader/temp файлы старше 7 дней из разрешённых папок? Очистка недоступна во время работы Rust и не может быть отменена.', 'Delete only shader/temp files older than 7 days from allowlisted folders? Cleanup is disabled while Rust is running and cannot be undone.'))) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await invoke<Cleanup>('desktop_clean_caches'); setCache(result);
      setMessage(t(`Удалено файлов: ${result.files}; освобождено ${(result.bytes / 1048576).toFixed(1)} MB; пропущено: ${result.skipped}.`, `Deleted ${result.files} files; freed ${(result.bytes / 1048576).toFixed(1)} MB; skipped ${result.skipped}.`));
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  return <div className="section-enter">
    <section className="desktop-panel desktop-section graphics-hero">
      <p className="desktop-kicker">GRAPHICS / GPU</p><h2>{t('Графика и драйверы', 'Graphics and drivers')}<span>.</span></h2>
      <p className="desktop-muted">{t('Сначала проверьте модель GPU и версию драйвера. SHIFT не применяет скрытые параметры производительности; изменение системных настроек требует вашего подтверждения.', 'Check the GPU model and driver version first. SHIFT does not apply hidden performance settings; system changes require your confirmation.')}</p>
      <div className="hags-row"><div><strong><Cpu size={15}/> {t('Аппаратное планирование GPU (HAGS)', 'Hardware-accelerated GPU scheduling (HAGS)')}</strong><p>{t('Управляется через снимок реестра, требует UAC и перезагрузку.', 'Changed through a registry snapshot; requires UAC and reboot.')}</p></div>
        <div className="hags-state">{hags === null ? t('Не задано / неизвестно', 'Unset / unknown') : hags ? t('Включено', 'Enabled') : t('Выключено', 'Disabled')}<button className="desktop-outline" disabled={!native || busy || hags === true} onClick={() => void setHagsValue(true)}>{t('Включить', 'Enable')}</button><button className="desktop-outline" disabled={!native || busy || hags === false} onClick={() => void setHagsValue(false)}>{t('Выключить', 'Disable')}</button></div>
      </div>
    </section>
    <section className="desktop-panel desktop-section">
      <p className="desktop-kicker">SHADER / CACHE</p><h3>{t('Кэш шейдеров и временные файлы', 'Shader cache and temporary files')}</h3>
      <p className="desktop-muted">{t('Сканируются только разрешённые Windows-каталоги D3DSCache, NVIDIA/DXCache, AMD/DxCache и Temp; файлы старше 7 дней. Очистка необратима, во время работы Rust блокируется.', 'Only allowlisted Windows folders are scanned: D3DSCache, NVIDIA/DXCache, AMD/DxCache and Temp; files older than 7 days. Cleanup is irreversible and blocked while Rust is running.')}</p>
      <div className="desktop-actions"><button className="desktop-outline" disabled={busy} onClick={() => void refresh()}><RotateCcw size={14}/>{t('Сканировать', 'Scan')}</button><button className="desktop-primary" disabled={busy || !cache?.files} onClick={() => void clean()}><Trash2 size={14}/>{busy ? t('Обработка…', 'Working…') : t('Очистить кэши…', 'Clean caches…')}</button></div>
      {cache && <p className="desktop-muted">{cache.files} {t('файлов', 'files')} · {(cache.bytes / 1048576).toFixed(1)} MB · {t('пропущено', 'skipped')}: {cache.skipped}</p>}
      {(error || message) && <div role="status" className={`desktop-notice ${error ? 'notice-error' : ''}`}>{error || message}</div>}
    </section>
    <DesktopDrivers native={native}/>
    <ColorTools />
    <LocalPreviewGallery />
  </div>;
}
