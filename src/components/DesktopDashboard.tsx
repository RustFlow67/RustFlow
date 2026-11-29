"use client";
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { desktopInvoke as invoke, desktopListen as listen, desktopWindowControl, isNativeDesktop } from '@/services/desktopIpc';
import { Activity, BarChart3, Gauge, Minus, Network, Settings, Square, X, Zap } from 'lucide-react';
import { useLanguage } from './LanguageProvider';
import DesktopWallpaper from './DesktopWallpaper';
import DashboardSection, { type ProcessRow } from './desktop/DashboardSection';
import GraphicsSection from './desktop/GraphicsSection';
import NetworkSection from './desktop/NetworkSection';
import type { Backup, Hardware, Install, PingReport, PlanEntry, Snapshot } from './desktop/types';
import type { TelemetrySample } from '@/lib/desktop-dashboard';

type Section = 'dashboard' | 'optimize' | 'graphics' | 'network' | 'overlay' | 'settings';
type PlanProgress = { stage: string; percent: number };

const EMPTY_TELEMETRY: TelemetrySample = {
  cpuLoad: null, cpuMHz: null, ramUsedGB: null, ramTotalGB: null,
  diskUsedPercent: null, diskTotalGB: null, diskFreeGB: null,
  diskReadBps: null, diskWriteBps: null, gpuLoadPercent: null,
};

export default function DesktopDashboard() {
  const {language, setLanguage} = useLanguage();
  const t = (ru: string, en: string) => language === 'en' ? en : ru;
  const [native, setNative] = useState<boolean | null>(null);
  const [electronHost, setElectronHost] = useState(false);
  const [visible, setVisible] = useState(false);
  const [rustRunning, setRustRunning] = useState<boolean | null>(null);
  // Safe, explicit defaults. User changes any combination before pressing One Click.
  const [power, setPower] = useState(true);
  const [gameMode, setGameMode] = useState(true);
  const [telemetry, setTelemetry] = useState(false);
  const [tempCleanup, setTempCleanup] = useState(false);
  const [includeProfile, setIncludeProfile] = useState(false);
  const [profile, setProfile] = useState<'potato'|'combat'>('potato');
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [step, setStep] = useState('');
  const [results, setResults] = useState<PlanEntry[]|null>(null);
  const [section, setSection] = useState<Section>('dashboard');
  const [hardware, setHardware] = useState<Hardware|null>(null);
  const [install, setInstall] = useState<Install|null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot|null>(null);
  const [ping, setPing] = useState<PingReport|null>(null);
  const [telemetrySample, setTelemetrySample] = useState<TelemetrySample>(EMPTY_TELEMETRY);
  const [processes, setProcesses] = useState<ProcessRow[]>([]);
  const [wallpaperError, setWallpaperError] = useState('');
  const [gameError, setGameError] = useState('');
  const [hardwareError, setHardwareError] = useState('');
  const [installError, setInstallError] = useState('');
  const [networkError, setNetworkError] = useState('');
  const [pingError, setPingError] = useState('');
  const [telemetryError, setTelemetryError] = useState('');
  const [notice, setNotice] = useState('');
  const [backups, setBackups] = useState<Backup[]>([]);

  useEffect(() => {
    const host = isNativeDesktop(); let alive = true; let sequence = 0;
    const sync = () => {
      const current = ++sequence;
      if (!host || document.hidden || !document.hasFocus()) { setVisible(false); return; }
      if (window.rustflowSystem?.host === 'electron') { setVisible(true); return; }
      void import('@tauri-apps/api/window').then(({getCurrentWindow}) => getCurrentWindow().isMinimized()).then(minimized => {
        if (alive && sequence === current) setVisible(!document.hidden && document.hasFocus() && !minimized);
      }).catch(e => { if (alive && sequence === current) { setVisible(false); setNotice(String(e)); } });
    };
    queueMicrotask(() => { if (alive) { setNative(host); setElectronHost(window.rustflowSystem?.host === 'electron'); sync(); } });
    document.addEventListener('visibilitychange', sync); window.addEventListener('focus', sync);
    window.addEventListener('blur', sync); window.addEventListener('resize', sync);
    return () => { alive = false; document.removeEventListener('visibilitychange', sync); window.removeEventListener('focus', sync); window.removeEventListener('blur', sync); window.removeEventListener('resize', sync); };
  }, []);

  useEffect(() => {
    if (!native) return; let alive = true; let changed = false; let unsubscribe: (()=>void)|undefined;
    void listen<{running:boolean|null;error:string|null}>('desktop-rust-status', event => {
      if (alive) { changed = true; setRustRunning(event.payload.running); setGameError(event.payload.error || ''); }
    }).then(stop => {
      if (!alive) { stop(); return; } unsubscribe = stop; return invoke<boolean>('desktop_game_running');
    }).then(value => { if (alive && !changed && typeof value === 'boolean') setRustRunning(value); })
      .catch(e => { if (alive) { setRustRunning(null); setGameError(String(e)); } });
    return () => { alive = false; unsubscribe?.(); };
  }, [native]);

  const refresh = useCallback(async () => {
    if (!native) return;
    const [h, i, b] = await Promise.allSettled([
      invoke<Hardware>('desktop_hardware'), invoke<Install>('desktop_find_rust'), invoke<Backup[]>('desktop_list_backups'),
    ]);
    if (h.status === 'fulfilled') { setHardware(h.value); setHardwareError(''); } else { setHardware(null); setHardwareError(String(h.reason)); }
    if (i.status === 'fulfilled') { setInstall(i.value); setInstallError(''); } else { setInstall(null); setInstallError(String(i.reason)); }
    if (b.status === 'fulfilled') setBackups(b.value); else setNotice(String(b.reason));
  }, [native]);
  useEffect(() => { queueMicrotask(() => void refresh()); }, [refresh]);

  useEffect(() => {
    if (!native || !visible) return; let alive = true;
    const sample = () => void invoke<TelemetrySample>('read_telemetry').then(value => {
      if (alive) { setTelemetrySample(value); setTelemetryError(''); }
    }).catch(e => { if (alive) setTelemetryError(String(e)); });
    const monitor = () => void invoke<{processes:ProcessRow[];receivedPerSec:number|null;transmittedPerSec:number|null}>('desktop_monitor').then(value => {
      if (alive) { setProcesses(value.processes || []); setSnapshot({receivedPerSec:value.receivedPerSec,transmittedPerSec:value.transmittedPerSec}); setNetworkError(''); }
    }).catch(e => { if (alive) { setProcesses([]); setSnapshot(null); setNetworkError(String(e)); } });
    const latency = () => void invoke<PingReport>('desktop_ping').then(value => {
      if (alive) { setPing(value); setPingError(value.error || ''); }
    }).catch(e => { if (alive) { setPing(null); setPingError(String(e)); } });
    sample(); monitor(); latency();
    const a = setInterval(sample, 1200), b = setInterval(monitor, 2000), c = setInterval(latency, 10000);
    return () => { alive = false; clearInterval(a); clearInterval(b); clearInterval(c); };
  }, [native, visible]);

  const runPlan = async () => {
    if (!power && !gameMode && !telemetry && !tempCleanup && !includeProfile) {
      setNotice(t('Выберите хотя бы один пункт в гибких настройках.', 'Choose at least one item in flexible settings.')); return;
    }
    setWorking(true); setResults(null); setNotice(''); setProgress(1); setStep('backup');
    let unlisten: (()=>void)|undefined;
    try {
      unlisten = await listen<PlanProgress>('desktop-plan-progress', event => {
        setStep(event.payload.stage); setProgress(Math.max(1, Math.min(100, event.payload.percent)));
      });
      const result = await invoke<{entries:PlanEntry[]}>('desktop_run_plan', {
        options: { power, gameMode, telemetry, tempCleanup, profile: includeProfile ? profile : null },
      });
      setResults(result.entries); setProgress(100); setStep('done'); await refresh();
    } catch (error) { setNotice(String(error)); setStep('error'); }
    finally { unlisten?.(); setWorking(false); }
  };
  const undoPlan = async () => {
    const ids = (results || []).flatMap(item => item.success && item.backupId ? [item.backupId] : []).reverse();
    // Multiple successful system steps can share one transaction snapshot.
    for (let index = ids.length - 1; index > 0; index--) if (ids[index] === ids[index - 1]) ids.splice(index, 1);
    if (!ids.length) return;
    if (!window.confirm(t('Откатить успешные изменения? Закройте Rust, если менялась конфигурация игры.', 'Undo successful changes? Close Rust if the game configuration was changed.'))) return;
    const errors: string[] = [];
    for (const id of ids) { try { await invoke('desktop_restore_backup', {id}); } catch (error) { errors.push(`${id}: ${String(error)}`); } }
    setNotice(errors.length ? `${t('Откат завершён с ошибками','Rollback completed with errors')}: ${errors.join('; ')}` : t('Изменения из этой операции восстановлены.','Changes from this operation were restored.'));
    await refresh();
  };
  const stepLabels: Record<string,[string,string]> = {
    backup:['Подготовка снимков','Preparing backups'], 'restore-point':['Создание точки восстановления','Creating restore point'],
    power:['Схема питания','Power plan'], 'game-mode':['Игровой режим','Game Mode'], telemetry:['Телеметрия','Telemetry'],
    profile:['Профиль Rust','Rust profile'], cleanup:['Очистка файлов','File cleanup'], verify:['Проверка и отчёт','Verification and report'],
    done:['Все шаги завершены','All steps complete'], error:['Операция прервана','Operation interrupted'],
  };
  const windowAction = (name:'minimize'|'toggleMaximize'|'close') => void desktopWindowControl(name).catch(e => setNotice(String(e)));
  const restore = async (id:string) => {
    if (!window.confirm(t('Восстановить эту копию? Текущие настройки будут заменены.', 'Restore this backup? Current settings will be replaced.'))) return;
    try { const report = await invoke<{message:string}>('desktop_restore_backup', {id}); setNotice(report.message); await refresh(); }
    catch(e) { setNotice(String(e)); }
  };
  if (native === null) return null;
  if (!native) return <main className="desktop-native-required"><h1>{'//SHIFT.'}</h1><p>{t('Запустите SHIFT как приложение Windows: интерфейс требует Tauri.', 'Launch SHIFT as a Windows application: this interface requires Tauri.')}</p></main>;
  const titles: Record<Section,[string,string]> = {
    dashboard:['Обзор системы','System overview'], optimize:['Оптимизация','Optimization'], graphics:['Графика и драйверы','Graphics & drivers'],
    network:['Оптимизация сети','Network optimization'], overlay:['Оверлей','Overlay'], settings:['Настройки','Settings'],
  };
  const title = titles[section][language === 'en' ? 1 : 0];
  const nav = (id:Section, icon:ReactNode, ru:string, en:string) => <button key={id} aria-current={section===id?'page':undefined} onClick={()=>setSection(id)}>{icon}<span>{t(ru,en)}</span></button>;
  const hasFailed = results?.some(row=>!row.success) ?? false;
  return <div className="desktop-shell" data-electron-host={electronHost ? 'true' : undefined}>
    <DesktopWallpaper active={visible && rustRunning===false} onError={setWallpaperError}/>
    <header className="desktop-topbar"><div className="desktop-mark"><i>{'//'}</i>SHIFT<span>.</span></div><div className="desktop-drag" data-tauri-drag-region/><div className="desktop-window-actions"><button aria-label={t('Свернуть окно','Minimize window')} onClick={()=>windowAction('minimize')}><Minus size={16}/></button><button aria-label={t('Развернуть окно','Maximize window')} onClick={()=>windowAction('toggleMaximize')}><Square size={13}/></button><button className="desktop-close" aria-label={t('Закрыть окно','Close window')} onClick={()=>windowAction('close')}><X size={17}/></button></div></header>
    <aside className="desktop-sidebar"><p className="desktop-nav-label">WORKSPACE / 01</p><nav>
      {nav('dashboard',<BarChart3 size={17}/>, 'Обзор','Overview')}
      {nav('optimize',<Zap size={17}/>, 'Оптимизация','Optimization')}
      {nav('graphics',<Gauge size={17}/>, 'Графика и драйверы','Graphics & drivers')}
      {nav('network',<Network size={17}/>, 'Оптимизация сети','Network optimization')}
      {nav('overlay',<Activity size={17}/>, 'Оверлей','Overlay')}
      <div className="desktop-sidebar-bottom">{nav('settings',<Settings size={17}/>, 'Настройки','Settings')}</div>
    </nav></aside>
    <main className="desktop-workspace"><div className="desktop-page-head"><div><p className="desktop-kicker">{String(Object.keys(titles).indexOf(section)+1).padStart(2,'0')} / {title.toUpperCase()}</p><h1>{title}<span>.</span></h1></div></div>
      {(notice || wallpaperError || gameError) && <div role="status" className="desktop-notice">{notice || wallpaperError || gameError}</div>}
      {section === 'dashboard' && <DashboardSection telemetry={telemetrySample} telemetryError={telemetryError} hardware={hardware} processes={processes} onGoOptimize={()=>setSection('optimize')}/>}
      {section === 'optimize' && <>
        <section className="desktop-panel optimize-card">
          <p className="desktop-kicker">SHIFT / ONE CLICK</p><h2>{t('Твикнуть ПК','Tune PC')}<span>.</span></h2>
          <p className="desktop-muted">{t('Запустите выбранные изменения одним нажатием. Каждый шаг отчитывается отдельно: система не будет скрывать отказ или пропуск.', 'Apply selected changes with one click. Every action is reported separately; errors and skipped actions are never hidden.')}</p>
          <div className="optimize-summary"><span>{t('Выбрано действий','Actions selected')}</span><strong>{Number(power)+Number(gameMode)+Number(telemetry)+Number(tempCleanup)+Number(includeProfile)}</strong><span>{t('Шаги показывают фактический результат, а не обещание.', 'The report shows actual results, not a promise.')}</span></div>
          {working || step === 'done' || step === 'error' ? <div className="optimize-progress">
            <strong>{Math.floor(progress)}<small>%</small></strong><div role="progressbar" aria-valuenow={Math.floor(progress)} aria-valuemin={0} aria-valuemax={100}><i style={{width:`${progress}%`}}/></div>
            <p>{stepLabels[step]?.[language==='en'?1:0] || step}</p>
            {!working && results && <><p>{hasFailed ? t('Есть шаги с ошибками или без изменений. Подробности ниже.', 'Some actions failed or made no changes. See the report below.') : t('Выполнение завершено. См. подробный отчёт.', 'Execution complete. See the detailed report below.')}</p>
              {results.some(r=>r.success && r.backupId) && <button className="desktop-outline" onClick={()=>void undoPlan()}>{t('Откатить обратимые изменения','Undo reversible changes')}</button>}
              <button className="desktop-primary" onClick={()=>{setStep('');setResults(null);setProgress(0);}}>{t('Новая операция','New operation')}</button></>}
          </div> : <button className="desktop-primary optimize-button" disabled={!power&&!gameMode&&!telemetry&&!tempCleanup&&!includeProfile} onClick={()=>void runPlan()}><Zap size={16}/>{t('ТВИКНУТЬ ПК','TUNE PC')}</button>}
          {results && <div className="plan-log" aria-label={t('Отчёт','Report')}>{results.map((item,index)=><div key={`${item.stage}-${index}`}><b>{item.stage} / {item.success?t('ВЫПОЛНЕНО','DONE'):t('ОШИБКА','ERROR')}</b><p>{item.message}</p>{item.skipped.length>0&&<p>{t('Пропущенные ключи','Skipped keys')}: {item.skipped.join(', ')}</p>}</div>)}</div>}
        </section>
        <section className="desktop-panel flexible-settings"><div className="desktop-section-heading"><div><p className="desktop-kicker">CUSTOM / PROFILE</p><h2>{t('Гибкие настройки','Flexible settings')}<span>.</span></h2><p className="desktop-muted">{t('Выберите, какие пункты включить в следующую операцию. Системные действия создают снимок; очистка временных файлов необратима.', 'Choose what to include in the next run. System changes create backups; temporary-file cleanup is irreversible.')}</p></div></div>
          <div className="settings-columns">
            <div className="settings-column"><h3>{t('Система','System')}</h3>
              <Toggle title={t('Схема электропитания','Power plan')} description={t('Переключить на высокую производительность; исходная схема сохраняется.', 'Switch to high performance; the original plan is backed up.')} checked={power} onChange={setPower}/>
              <Toggle title={t('Игровой режим Windows','Windows Game Mode')} description={t('Включить Game Mode в профиле текущего пользователя.', 'Enable Game Mode for the current user.')} checked={gameMode} onChange={setGameMode}/>
              <Toggle title={t('Отключить телеметрию','Disable telemetry')} description={t('Изменить AllowTelemetry в HKLM Policies. Требуется UAC; перезагрузка может понадобиться.', 'Change AllowTelemetry under HKLM Policies. UAC is required; reboot may be needed.')} checked={telemetry} onChange={setTelemetry}/>
              <Toggle title={t('Очистить временные файлы','Clean temporary files')} description={t('Только разрешённые кэши, возраст ≥7 дней. Необратимо; Rust должен быть закрыт.', 'Allowlisted caches only, age ≥7 days. Irreversible; Rust must be closed.')} checked={tempCleanup} onChange={setTempCleanup}/>
            </div>
            <div className="settings-column"><h3>{t('Игра','Game')}</h3>
              <Toggle title={t('Профиль Rust','Rust profile')} description={t('Применить только ключи, уже присутствующие в установленном client.cfg.', 'Apply only keys already present in the installed client.cfg.')} checked={includeProfile} onChange={setIncludeProfile}/>
              {includeProfile && <label className="driver-field">{t('Пресет графики','Graphics preset')}<select value={profile} onChange={e=>setProfile(e.target.value as 'potato'|'combat')}><option value="potato">POTATO</option><option value="combat">COMBAT</option></select></label>}
              <div className="desktop-safety-note">{t('Защита: SHIFT не завершает процессы и не изменяет память игры. При ошибке каждого твика в отчёте указана причина; очистка выполняется только в ограниченном списке папок.', 'Safety: SHIFT never terminates processes or edits game memory. Errors are reported per tweak; cleanup is restricted to an allowlist of folders.')}</div>
            </div>
          </div>
        </section>
      </>}
      {section === 'graphics' && <GraphicsSection native={native}/>}
      {section === 'network' && <NetworkSection snapshot={snapshot} ping={ping}/>}
      {section === 'overlay' && <section className="desktop-panel desktop-section"><p className="desktop-kicker">05 / OVERLAY</p><h2>{t('Оверлей','Overlay')}.</h2><p className="desktop-muted">{t('Отдельное окно оверлея и безопасный источник FPS пока не реализованы. Телеметрия на этом экране не выдумывается.', 'The floating overlay and safe FPS source are not implemented yet. Values are never fabricated.')}</p></section>}
      {section === 'settings' && <><section className="desktop-panel desktop-section desktop-settings"><p className="desktop-kicker">06 / {t('НАСТРОЙКИ','SETTINGS')}</p><div><strong>{t('Язык интерфейса','Interface language')}</strong><div className="desktop-actions"><button className={language==='ru'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('ru')}>RU</button><button className={language==='en'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('en')}>EN</button></div></div><p className="desktop-muted">{t('Мониторинг приостанавливается, когда приложение неактивно. Фон останавливается при сворачивании и во время Rust.', 'Monitoring pauses while the app is inactive. The background pauses when minimized or while Rust is running.')}</p></section>
        <section className="desktop-panel desktop-section"><div className="desktop-section-heading"><div><p className="desktop-kicker">BACKUPS / LOCAL</p><h2>{t('Резервные копии','Backups')}.</h2></div><button className="desktop-outline" onClick={()=>void refresh()}>{t('Обновить','Refresh')}</button></div>
          {backups.length ? backups.map(b=><div className="desktop-backup" key={b.backupId}><div><strong>{b.backupId}</strong><small>{new Date(b.createdAtUnix*1000).toLocaleString(language)} · {b.cfgCount} CFG</small><small>{b.folderPath}</small></div><button className="desktop-outline" onClick={()=>void restore(b.backupId)}>{t('Восстановить','Restore')}</button></div>) : <p className="desktop-muted">{t('Сохранённых копий нет.','No backups found.')}</p>}
        </section></>}
      <footer className="desktop-bottomline"><span>SHIFT / WINDOWS 10–11</span><span>INDEPENDENT PROJECT · 2026</span></footer>
    </main>
    <aside className="desktop-inspector"><p className="desktop-kicker">SYSTEM / LIVE</p><h2>{t('Мониторинг','Monitoring')}.</h2>
      <div className="monitor-row"><span>CPU</span><strong>{hardware?.cpu||hardwareError||t('Загрузка…','Loading…')}</strong><small>{telemetrySample.cpuLoad==null?'—':`${telemetrySample.cpuLoad.toFixed(0)}%`}</small></div>
      <div className="monitor-row"><span>GPU</span><strong>{hardware?.gpu||hardwareError||t('Загрузка…','Loading…')}</strong><small>{telemetrySample.gpuLoadPercent==null?'—':`${telemetrySample.gpuLoadPercent.toFixed(0)}%`}</small></div>
      <div className="monitor-row"><span>RAM</span><strong>{hardware?`${hardware.ramGb} GB`:hardwareError||t('Загрузка…','Loading…')}</strong><small>{telemetrySample.ramUsedGB==null?'—':`${telemetrySample.ramUsedGB.toFixed(1)} GB ${t('занято','used')}`}</small></div>
      <div className="monitor-row"><span>DISK</span><strong>{telemetrySample.diskUsedPercent==null?'—':`${telemetrySample.diskUsedPercent.toFixed(0)}% ${t('занято','used')}`}</strong><small>{telemetrySample.diskFreeGB==null?'—':`${telemetrySample.diskFreeGB.toFixed(1)} GB ${t('свободно','free')}`}</small></div>
      <div className="monitor-row"><span>RUST / PATH</span><strong>{install?.rustDir||installError||t('Поиск…','Searching…')}</strong></div>
      <div className="monitor-row"><span>RUST / BUILDID</span><strong>{install?.buildId||'—'}</strong>{!install?.buildId&&<small>{t('Steam manifest недоступен','Steam manifest unavailable')}</small>}</div>
      <div className="monitor-row"><span>ICMP / 1.1.1.1</span><strong>{ping?.rttMs==null?'—':`${ping.rttMs} ms`}</strong><small>{pingError||t('Не пинг игрового сервера','Not game-server ping')}</small>{ping&&<small>JITTER {ping.jitterMs==null?'—':`${ping.jitterMs.toFixed(1)} ms`} · P95 {ping.p95Ms==null?'—':`${ping.p95Ms} ms`} · LOSS {ping.lossPercent.toFixed(0)}%</small>}</div>
      <div className="monitor-row"><span>RUST / STATUS</span><strong>{rustRunning===null?'—':rustRunning?t('ЗАПУЩЕН','RUNNING'):t('ЗАКРЫТ','CLOSED')}</strong>{rustRunning===null&&<small>{gameError||t('Состояние неизвестно','Status unavailable')}</small>}</div>
      <div className="monitor-row"><span>{t('СЕТЬ / ПРИЁМ · ОТДАЧА','NETWORK / DOWN · UP')}</span><strong>↓ {snapshot?.receivedPerSec==null?'—':`${(snapshot.receivedPerSec/1048576).toFixed(2)} MB/s`}<br/>↑ {snapshot?.transmittedPerSec==null?'—':`${(snapshot.transmittedPerSec/1048576).toFixed(2)} MB/s`}</strong>{networkError&&<small>{networkError}</small>}</div>
      <div className="monitor-protection"><span>{t('ЗАЩИТА','PROTECTION')}</span><p>{t('Мы не вмешиваемся в память игры.','We do not access game memory.')}</p></div><div className="inspector-footer">SHIFT / DESKTOP<br/><span>WINDOWS 10 / 11</span></div>
    </aside>
  </div>;
}

function Toggle({title,description,checked,onChange}:{title:string;description:string;checked:boolean;onChange:(value:boolean)=>void}) {
  return <label className="tweak-toggle"><span className="tweak-copy"><strong>{title}</strong><small>{description}</small></span><input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}/><i aria-hidden="true"/></label>;
}
