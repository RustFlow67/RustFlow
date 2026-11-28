"use client";
import { useLanguage } from './LanguageProvider';
import SwipeButton from './ui/SwipeButton';

// An unpublished build must never look like a working download.
function installerUrl() {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SHIFT_WINDOWS_DOWNLOAD_URL || '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export default function DownloadAppButton({ compact = false }: { compact?: boolean }) {
  const { language } = useLanguage();
  const en = language === 'en';
  const url = installerUrl();
  const label = en ? 'Download SHIFT for Windows (x64)' : 'Скачать SHIFT для Windows (x64)';
  const status = en ? 'Windows installer is not published yet' : 'Установщик Windows пока не опубликован';
  const version = process.env.NEXT_PUBLIC_SHIFT_WINDOWS_VERSION?.trim();
  const size = process.env.NEXT_PUBLIC_SHIFT_WINDOWS_SIZE?.trim();
  return <div className={`download-cta${compact ? ' download-cta-compact' : ''}`}>
    <SwipeButton type="button" className="download-cta-button" disabled={!url} title={!url ? status : undefined} aria-label={compact && !url ? `${label} — ${status}` : label} onClick={() => { if (url) window.location.assign(url); }} trailing={<span aria-hidden="true">↗</span>}>
      {compact ? (en ? 'Download' : 'Скачать') : label}
    </SwipeButton>
    {!compact && <div className="download-cta-info">
      <p className="download-cta-meta">{url ? `${version || (en ? 'Version pending' : 'Версия уточняется')} · ${size || (en ? 'Size pending' : 'Размер уточняется')}` : `${status} · ${en ? 'Version and size pending' : 'Версия и размер уточняются'}`}</p>
      <p>{en ? 'Planned to be free, without registration or unnecessary services. Windows release verification is pending.' : 'Планируется бесплатно, без регистрации и лишних служб. Сборку ещё предстоит проверить на Windows.'}</p>
    </div>}
  </div>;
}
