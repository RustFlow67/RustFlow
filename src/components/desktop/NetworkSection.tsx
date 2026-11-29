"use client";
import { useEffect, useState } from 'react';
import { desktopInvoke as invoke } from '@/services/desktopIpc';
import { Activity, Globe, RotateCcw, Trash2 } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import type { Snapshot } from './types';

// DNS fields intentionally validate on the backend too; UI validation is only affordance.
type Adapter = { index: number; name: string; dhcp: boolean; dnsServers: string[]; ipAddresses: string[] };
type Ping = { rttMs: number | null; jitterMs: number | null; lossPercent: number; medianMs: number | null; p95Ms: number | null; samples: (number | null)[]; error: string | null };
type Cleanup = { files: number; bytes: number; skipped: number };

export default function NetworkSection({snapshot, ping}: {snapshot: Snapshot | null; ping: Ping | null}) {
  const { language } = useLanguage();
  const t = (ru: string, en: string) => language === 'en' ? en : ru;
  const [adapters, setAdapters] = useState<Adapter[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [servers, setServers] = useState('1.1.1.1, 1.0.0.1');
  const [cache, setCache] = useState<Cleanup | null>(null);
  const [dnsBackupId, setDnsBackupId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [measuredPing, setMeasuredPing] = useState<Ping | null>(null);
  const [cacheBusy, setCacheBusy] = useState(false);

  const load = async () => {
    try {
      const rows = await invoke<Adapter[]>('desktop_network_adapters');
      setAdapters(rows);
      setSelected((current) => current != null && rows.some((row) => row.index === current) ? current : rows[0]?.index ?? null);
      setError('');
    } catch (e) { setError(String(e)); }
  };
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      try { const saved = window.localStorage.getItem('shift:last-dns-backup'); if (saved) setDnsBackupId(saved); } catch { /* storage can be disabled */ }
      void load();
      void invoke<Cleanup>('desktop_scan_caches').then(value => { if (alive) setCache(value); }).catch(() => { if (alive) setCache(null); });
    }, 0);
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  const run = async (action: () => Promise<string>) => {
    setBusy(true); setMessage(''); setError('');
    try { setMessage(await action()); await load(); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  const setDns = () => {
    if (selected == null) { setError(t('Сначала выберите сетевой адаптер.', 'Select a network adapter first.')); return; }
    const list = servers.split(',').map((s) => s.trim()).filter(Boolean);
    if (!list.length || list.some((s) => !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(s) && !/^[0-9a-f:]+$/i.test(s))) {
      setError(t('Введите DNS-серверы как IP-адреса через запятую.', 'Enter DNS server IP addresses separated by commas.')); return;
    }
    if (!window.confirm(t('Windows запросит повышение прав (UAC), чтобы изменить DNS выбранного адаптера. Продолжить?', 'Windows will request elevation (UAC) to change DNS on this adapter. Continue?'))) return;
    setBusy(true); setMessage(''); setError('');
    void invoke<{message:string;backupId:string}>('desktop_set_dns', { index: selected, servers: list })
      .then(result => { setDnsBackupId(result.backupId); try { window.localStorage.setItem('shift:last-dns-backup', result.backupId); } catch { /* best effort */ } setMessage(result.message); return load(); })
      .catch(e => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const resetDns = () => {
    if (selected == null) return;
    if (!window.confirm(t('Вернуть DNS-адреса на автоматические настройки DHCP? Windows запросит UAC.', 'Reset DNS servers to automatic DHCP settings? Windows will request UAC.'))) return;
    void run(() => invoke<string>('desktop_reset_dns', { index: selected }));
  };
  const restoreDns = () => {
    if (!dnsBackupId) return;
    if (!window.confirm(t('Восстановить DNS-серверы, сохранённые перед последней сменой? Windows запросит UAC.', 'Restore DNS servers saved before the last change? Windows will request UAC.'))) return;
    void run(() => invoke<string>('desktop_restore_dns', { backupId: dnsBackupId }));
  };
  const resetWinsock = () => {
    if (!window.confirm(t('Сброс Winsock потребует UAC и перезагрузки Windows. Выполнить?', 'Winsock reset requires UAC and a Windows reboot. Continue?'))) return;
    void run(() => invoke<string>('desktop_reset_winsock'));
  };
  const testPing = async () => {
    setTesting(true); setError('');
    try { setMeasuredPing(await invoke<Ping>('desktop_ping')); }
    catch (e) { setError(String(e)); }
    finally { setTesting(false); }
  };
  const scanCache = async () => {
    setCacheBusy(true);
    try { setCache(await invoke<Cleanup>('desktop_scan_caches')); setError(''); }
    catch (e) { setError(String(e)); }
    finally { setCacheBusy(false); }
  };
  const cleanCache = async () => {
    if (!window.confirm(t('Удалить найденные временные файлы старше 7 дней из разрешённых кэш-папок? Игра должна быть закрыта. Удаление нельзя отменить.', 'Delete the listed temporary files older than 7 days from allowlisted cache folders? The game must be closed. This cannot be undone.'))) return;
    setCacheBusy(true); setError(''); setMessage('');
    try {
      const result = await invoke<Cleanup>('desktop_clean_caches'); setCache(result);
      setMessage(t(`Удалено файлов: ${result.files}; байт освобождено: ${result.bytes}; пропущено: ${result.skipped}.`, `Deleted ${result.files} files; ${result.bytes} bytes freed; ${result.skipped} skipped.`));
    } catch (e) { setError(String(e)); }
    finally { setCacheBusy(false); }
  };
  const selectedAdapter = adapters.find((item) => item.index === selected);
  const pingValue = measuredPing ?? ping;
  return <div className="section-enter">
    <section className="desktop-panel desktop-section network-hero">
      <p className="desktop-kicker">NETWORK / LIVE</p>
      <h2>{t('Оптимизация сети', 'Network optimization')}<span>.</span></h2>
      <p className="desktop-muted">{t('Измерения — диагностические, не обещание снижения пинга. RTT снимается до 1.1.1.1, а не до игрового сервера.', 'Measurements are diagnostic, not a promise of lower ping. RTT is measured to 1.1.1.1, not to the game server.')}</p>
      <div className="network-metrics">
        <div><span>{t('ПРИЁМ', 'DOWNLOAD')}</span><strong>↓ {snapshot?.receivedPerSec == null ? '—' : `${(snapshot.receivedPerSec / 1048576).toFixed(2)} MB/s`}</strong></div>
        <div><span>{t('ОТДАЧА', 'UPLOAD')}</span><strong>↑ {snapshot?.transmittedPerSec == null ? '—' : `${(snapshot.transmittedPerSec / 1048576).toFixed(2)} MB/s`}</strong></div>
        <div><span>RTT / 1.1.1.1</span><strong>{pingValue?.rttMs == null ? '—' : `${pingValue.rttMs} ms`}</strong></div>
        <div><span>JITTER / LOSS</span><strong>{pingValue?.jitterMs == null ? '—' : `${pingValue.jitterMs.toFixed(1)} ms`} / {pingValue?.lossPercent == null ? '—' : `${pingValue.lossPercent.toFixed(0)}%`}</strong></div>
      </div>
      <button className="desktop-outline" disabled={testing} onClick={() => void testPing()}><Activity size={14}/>{testing ? t('Измерение…', 'Measuring…') : t('Измерить сейчас', 'Measure now')}</button>
      {pingValue?.error && <p className="desktop-muted">{pingValue.error}</p>}
    </section>
    <section className="desktop-panel desktop-section">
      <p className="desktop-kicker">DNS / ADAPTER</p><h3>{t('DNS и сетевой адаптер', 'DNS and network adapter')}</h3>
      <label className="driver-field">{t('Активный адаптер', 'Active adapter')}
        <select value={selected ?? ''} onChange={(e) => setSelected(e.target.value ? Number(e.target.value) : null)}>
          {adapters.length === 0 && <option value="">{t('Адаптеры не найдены', 'No adapters found')}</option>}
          {adapters.map((item) => <option value={item.index} key={item.index}>{item.name} · #{item.index}</option>)}
        </select>
      </label>
      {selectedAdapter && <p className="desktop-muted">{t('Текущий DNS', 'Current DNS')}: {selectedAdapter.dnsServers.join(', ') || t('автоматически / не указан', 'automatic / not set')} · {selectedAdapter.dhcp ? 'DHCP' : t('статическая настройка', 'static')}</p>}
      <label className="driver-field">{t('DNS-серверы (через запятую)', 'DNS servers (comma separated)')}<input value={servers} onChange={(e) => setServers(e.target.value)} placeholder="1.1.1.1, 1.0.0.1" /></label>
      <div className="desktop-actions">
        <button className="desktop-primary" disabled={busy || selected == null} onClick={setDns}><Globe size={14}/>{t('Установить DNS', 'Set DNS')}</button>
        <button className="desktop-outline" disabled={busy || selected == null} onClick={resetDns}><RotateCcw size={14}/>{t('Вернуть DHCP', 'Reset to DHCP')}</button>
        {dnsBackupId && <button className="desktop-outline" disabled={busy} onClick={restoreDns}><RotateCcw size={14}/>{t('Восстановить прошлый DNS', 'Restore previous DNS')}</button>}
        <button className="desktop-outline" disabled={busy} onClick={() => void run(() => invoke<string>('desktop_flush_dns'))}><Trash2 size={14}/>{t('Очистить DNS-кэш', 'Flush DNS cache')}</button>
      </div>
      <p className="desktop-muted">{t('Смена DNS может повлиять на приватность и фильтрацию. Предыдущие адреса записываются в резервную сессию; восстановите их вручную или выберите DHCP. Очистка кэша DNS необратима.', 'Changing DNS can affect privacy and filtering. Previous addresses are stored in a backup session; restore manually or select DHCP. DNS cache flush is irreversible.')}</p>
    </section>
    <section className="desktop-panel desktop-section">
      <p className="desktop-kicker">SOCKET / CACHE</p><h3>{t('Сетевой стек и временные кэши', 'Network stack and temporary caches')}</h3>
      <p className="desktop-muted">{t('Winsock reset может исправить повреждённый сетевой каталог, но требует перезагрузки; он не гарантирует снижения задержки.', 'Winsock reset may repair a damaged network catalog but requires a reboot; it does not guarantee lower latency.')}</p>
      <div className="desktop-actions"><button className="desktop-outline" disabled={busy} onClick={resetWinsock}>{t('Сбросить Winsock…', 'Reset Winsock…')}</button><button className="desktop-outline" disabled={cacheBusy} onClick={() => void scanCache()}>{t('Сканировать кэши', 'Scan caches')}</button><button className="desktop-primary" disabled={cacheBusy || !cache?.files} onClick={() => void cleanCache()}>{cacheBusy ? t('Обработка…', 'Working…') : t('Очистить кэши…', 'Clean caches…')}</button></div>
      {cache && <p className="desktop-muted">{t('Найдено', 'Found')}: {cache.files} {t('файлов', 'files')} · {(cache.bytes / 1048576).toFixed(1)} MB · {t('пропущено', 'skipped')}: {cache.skipped}</p>}
    </section>
    {(message || error) && <div className={`desktop-notice ${error ? 'notice-error' : ''}`} role="status">{error || message}</div>}
  </div>;
}
