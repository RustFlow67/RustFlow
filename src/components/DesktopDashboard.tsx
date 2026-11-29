"use client";
import { useCallback, useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Activity, Minus, Settings, Square, X, Zap } from 'lucide-react';
import { useLanguage } from './LanguageProvider';
import DesktopWallpaper from './DesktopWallpaper';

type Section='optimize'|'overlay'|'settings';
type Hardware={cpu:string;gpu:string;ramGb:number;name:string};
type Install={rustDir:string;buildId:string|null};
type PingReport={rttMs:number|null;jitterMs:number|null;lossPercent:number;medianMs:number|null;p95Ms:number|null;samples:(number|null)[];error:string|null};
type Snapshot={receivedPerSec:number|null;transmittedPerSec:number|null};
type Backup={backupId:string;createdAtUnix:number;cfgCount:number;folderPath:string};
type PlanEntry={stage:string;success:boolean;message:string;backupId:string|null;skipped:string[]};
const rate=(value:number|null|undefined)=>value==null?'—':`${(value/1048576).toFixed(2)} MB/s`;

export default function DesktopDashboard(){
  const {language,setLanguage}=useLanguage();const t=(ru:string,en:string)=>language==='en'?en:ru;
  const [native,setNative]=useState<boolean|null>(null);const [visible,setVisible]=useState(false);const [rustRunning,setRustRunning]=useState<boolean|null>(null);
  const [includeProfile,setIncludeProfile]=useState(true);const [profile,setProfile]=useState<'potato'|'combat'>('potato');const [windows,setWindows]=useState(false);const [gpu,setGpu]=useState(false);const [networkCleanup,setNetworkCleanup]=useState(false);
  const [working,setWorking]=useState(false);const [progress,setProgress]=useState(0);const [step,setStep]=useState('');const [results,setResults]=useState<PlanEntry[]|null>(null);
  const [section,setSection]=useState<Section>('optimize');const [hardware,setHardware]=useState<Hardware|null>(null);const [install,setInstall]=useState<Install|null>(null);const [snapshot,setSnapshot]=useState<Snapshot|null>(null);const [ping,setPing]=useState<PingReport|null>(null);
  const [wallpaperError,setWallpaperError]=useState('');const [gameError,setGameError]=useState('');
  const [hardwareError,setHardwareError]=useState('');const [installError,setInstallError]=useState('');const [networkError,setNetworkError]=useState('');const [pingError,setPingError]=useState('');const [notice,setNotice]=useState('');const [backups,setBackups]=useState<Backup[]>([]);
  useEffect(()=>{
    const host=isTauri();let alive=true;let sequence=0;
    const sync=()=>{
      const current=++sequence;
      if(!host||document.hidden||!document.hasFocus()){setVisible(false);return;}
      void getCurrentWindow().isMinimized().then(minimized=>{if(alive&&sequence===current)setVisible(!document.hidden&&document.hasFocus()&&!minimized);}).catch(e=>{if(alive&&sequence===current){setVisible(false);setNotice(String(e));}});
    };
    queueMicrotask(()=>{if(alive){setNative(host);sync();}});
    document.addEventListener('visibilitychange',sync);window.addEventListener('focus',sync);window.addEventListener('blur',sync);window.addEventListener('resize',sync);
    return()=>{alive=false;document.removeEventListener('visibilitychange',sync);window.removeEventListener('focus',sync);window.removeEventListener('blur',sync);window.removeEventListener('resize',sync);};
  },[]);
  useEffect(()=>{
    if(!native)return;let alive=true;let changed=false;let unsubscribe:(()=>void)|undefined;
    void listen<{running:boolean|null;error:string|null}>('desktop-rust-status',event=>{if(alive){changed=true;setRustRunning(event.payload.running);setGameError(event.payload.error||'');}}).then(stop=>{if(!alive){stop();return;}unsubscribe=stop;return invoke<boolean>('desktop_game_running');}).then(value=>{if(alive&&!changed&&typeof value==='boolean')setRustRunning(value);}).catch(e=>{if(alive){setRustRunning(null);setNotice(String(e));}});
    return()=>{alive=false;unsubscribe?.();};
  },[native]);
  const refresh=useCallback(async()=>{
    if(!native)return;
    const [h,i,b]=await Promise.allSettled([invoke<Hardware>('desktop_hardware'),invoke<Install>('desktop_find_rust'),invoke<Backup[]>('desktop_list_backups')]);
    if(h.status==='fulfilled'){setHardware(h.value);setHardwareError('');}else{setHardware(null);setHardwareError(String(h.reason));}
    if(i.status==='fulfilled'){setInstall(i.value);setInstallError('');}else{setInstall(null);setInstallError(String(i.reason));}
    if(b.status==='fulfilled')setBackups(b.value);else setNotice(String(b.reason));
  },[native]);
  useEffect(()=>{queueMicrotask(()=>void refresh());},[refresh]);
  useEffect(()=>{
    if(!native||!visible)return;let alive=true;
    const sample=()=>void invoke<Snapshot>('desktop_monitor').then(v=>{if(alive){setSnapshot(v);setNetworkError('');}}).catch(e=>{if(alive){setSnapshot(null);setNetworkError(String(e));}});
    const latency=()=>void invoke<PingReport>('desktop_ping').then(v=>{if(alive){setPing(v);setPingError(v.error||'');}}).catch(e=>{if(alive){setPing(null);setPingError(String(e));}});
    sample();latency();const a=setInterval(sample,2000),b=setInterval(latency,10000);
    return()=>{alive=false;clearInterval(a);clearInterval(b);};
  },[native,visible]);
  const runPlan=async()=>{
    if(!includeProfile&&!windows&&!gpu&&!networkCleanup){setNotice(t('Выберите хотя бы один пункт.','Select at least one item.'));return;}
    if(!window.confirm(t('Проверить выбранные действия? Сейчас изменения не выполняются; причины будут показаны в отчёте.','Check the selected actions? No changes are currently made; the reasons will appear in the report.')))return;
    setWorking(true);setResults(null);setNotice('');setProgress(1);setStep('backup');let unlisten:(()=>void)|undefined;
    try{
      unlisten=await listen<{stage:string;percent:number}>('desktop-plan-progress',event=>{if(event.payload.stage!=='done'){setStep(event.payload.stage);setProgress(event.payload.percent);}});
      const result=await invoke<{entries:PlanEntry[]}>('desktop_run_plan',{options:{windows,gpu,networkCleanup,profile:includeProfile?profile:null}});
      setResults(result.entries);setProgress(100);setStep('done');await refresh();
    }catch(error){setNotice(String(error));setStep('error');}finally{unlisten?.();setWorking(false);}
  };
  const undoPlan=async()=>{
    const ids=(results||[]).flatMap(item=>item.backupId?[item.backupId]:[]).reverse();if(!ids.length)return;
    if(!window.confirm(t('Откатить все успешные изменения из этой операции? Закройте Rust.','Undo all successful changes from this operation? Close Rust.')))return;
    const errors:string[]=[];for(const id of ids){try{await invoke('desktop_restore_backup',{id});}catch(error){errors.push(`${id}: ${String(error)}`);}}
    setNotice(errors.length?`${t('Откат завершён с ошибками','Rollback completed with errors')}: ${errors.join('; ')}`:t('Изменения из этой операции восстановлены.','Changes from this operation were restored.'));await refresh();
  };
  const stepLabels:Record<string,[string,string]>={backup:['Подготовка','Preparing'],windows:['Проверка доступности Windows','Checking Windows availability'],gpu:['Проверка профиля видеодрайвера','Checking GPU profile'],profile:['Проверка профиля client.cfg','Checking client.cfg profile'],cleanup:['Проверка сети и очистки','Checking network and cleanup'],verify:['Формирование отчёта','Preparing report'],done:['Все выбранные шаги обработаны','All selected steps processed'],error:['Операция прервана','Operation interrupted']};
  const windowAction=(name:'minimize'|'toggleMaximize'|'close')=>void getCurrentWindow()[name]().catch(e=>setNotice(String(e)));
  const restore=async(id:string)=>{
    if(!window.confirm(t('Восстановить эту копию? Текущие настройки будут заменены. Закройте Rust.','Restore this backup? Current settings will be replaced. Close Rust.')))return;
    try{const report=await invoke<{message:string}>('desktop_restore_backup',{id});setNotice(report.message);await refresh();}catch(e){setNotice(String(e));}
  };
  if(native===null)return null;
  if(!native)return <main className="desktop-native-required"><h1>{"//SHIFT."}</h1><p>{t('Запустите SHIFT как приложение Windows: интерфейс требует Tauri.','Launch SHIFT as a Windows application: this interface requires Tauri.')}</p></main>;
  const title=section==='optimize'?t('Оптимизация','Optimization'):section==='overlay'?t('Оверлей','Overlay'):t('Настройки','Settings');
  return <div className="desktop-shell">
    <DesktopWallpaper active={visible&&rustRunning===false} onError={setWallpaperError}/>
    <header className="desktop-topbar"><div className="desktop-mark"><i>{"//"}</i>SHIFT<span>.</span></div><div className="desktop-drag" data-tauri-drag-region/><div className="desktop-window-actions"><button aria-label={t('Свернуть окно','Minimize window')} onClick={()=>windowAction('minimize')}><Minus size={16}/></button><button aria-label={t('Развернуть окно','Maximize window')} onClick={()=>windowAction('toggleMaximize')}><Square size={13}/></button><button className="desktop-close" aria-label={t('Закрыть окно','Close window')} onClick={()=>windowAction('close')}><X size={17}/></button></div></header>
    <aside className="desktop-sidebar"><p className="desktop-nav-label">WORKSPACE / 01</p><nav><button aria-current={section==='optimize'?'page':undefined} onClick={()=>setSection('optimize')}><Zap size={17}/><span>{t('Оптимизация','Optimization')}</span></button><button aria-current={section==='overlay'?'page':undefined} onClick={()=>setSection('overlay')}><Activity size={17}/><span>{t('Оверлей','Overlay')}</span></button><div className="desktop-sidebar-bottom"><button className="sidebar-settings" aria-current={section==='settings'?'page':undefined} onClick={()=>setSection('settings')}><Settings size={17}/><span>{t('Настройки','Settings')}</span></button></div></nav></aside>
    <main className="desktop-workspace"><div className="desktop-page-head"><div><p className="desktop-kicker">{section==='optimize'?'01':section==='overlay'?'02':'03'} / {title.toUpperCase()}</p><h1>{title}<span>.</span></h1></div></div>
      {(notice||wallpaperError||gameError)&&<div role="status" className="desktop-notice">{notice||wallpaperError||gameError}</div>}
      {section==='optimize'&&<section className="desktop-panel optimize-card"><p className="desktop-kicker">SHIFT / ONE CLICK</p><h2>{t('Настройте систему под игру','Tune your system for play')}<span>.</span></h2><p className="desktop-muted">{t('Выберите действия. Изменения пока заблокированы: ключи профилей не проверены для buildid, helper для Windows не реализован.','Changes are blocked: profile keys are not verified for this buildid and the Windows helper is not implemented.')}</p><div className="optimize-choices"><label title={t('Непроверенные ключи не записываются.','Unverified keys are not written.')}><input type="checkbox" checked={includeProfile} onChange={e=>setIncludeProfile(e.target.checked)}/>{t('Профиль Rust','Rust profile')}</label><select value={profile} aria-label={t('Профиль Rust','Rust profile')} onChange={e=>setProfile(e.target.value as 'potato'|'combat')}><option value="potato">POTATO</option><option value="combat">COMBAT</option></select><label title={t('План высокой производительности и параметры Game Mode. Таймер и службы не меняются.','High-performance plan and Game Mode settings. Timer and services are not changed.')}><input type="checkbox" checked={windows} onChange={e=>setWindows(e.target.checked)}/>Windows</label><label title={t('Профиль драйвера пока не меняется: надёжный поддерживаемый способ не подтверждён.','Driver profile is not changed: a reliable supported method is not verified.')}><input type="checkbox" checked={gpu} onChange={e=>setGpu(e.target.checked)}/>{t('Видеокарта','GPU')}</label><label title={t('Очистка DNS, памяти и файлов не выполняется: содержимое нельзя полностью восстановить.','DNS, memory and files are not cleaned: their contents cannot be fully restored.')}><input type="checkbox" checked={networkCleanup} onChange={e=>setNetworkCleanup(e.target.checked)}/>{t('Сеть и очистка','Network & cleanup')}</label></div>{working||step==='done'?<div className="optimize-progress"><strong>{Math.floor(progress)}<small>%</small></strong><div role="progressbar" aria-valuenow={Math.floor(progress)} aria-valuemin={0} aria-valuemax={100}><i style={{width:`${progress}%`}}/></div><p>{stepLabels[step]?.[language==='en'?1:0]}</p>{!working&&results&&<><p>{results.every(r=>r.success&&r.skipped.length===0)?t('Выбранные действия выполнены.','Selected actions completed.'):t('Есть пропущенные или невыполненные действия.','Some actions or keys were skipped or failed.')}</p>{results.some(r=>r.backupId)&&<button className="desktop-outline" onClick={()=>void undoPlan()}>{t('Откатить всё назад','Undo all changes')}</button>}<button className="desktop-primary" onClick={()=>{setStep('');setResults(null);}}>{t('Новая операция','New operation')}</button></>}</div>:<button className="desktop-primary optimize-button" title={(!includeProfile&&!windows&&!gpu&&!networkCleanup)?t('Выберите хотя бы один пункт','Select at least one item'):''} onClick={()=>void runPlan()}>{t('ТВИКНУТЬ ПК','TUNE PC')}</button>}{results&&<div className="plan-log" aria-label={t('Отчёт','Report')}>{results.map((item,index)=><div key={`${item.stage}-${index}`}><b>{item.stage} / {item.success?t('ВЫПОЛНЕНО','DONE'):t('НЕ ВЫПОЛНЕНО','NOT DONE')}</b><p>{item.message}</p>{item.skipped.length>0&&<p>{t('Пропущенные ключи','Skipped keys')}: {item.skipped.join(', ')}</p>}</div>)}</div>}<p className="desktop-muted">{t('Мы не вмешиваемся в память игры. Драйвер, TCP/IP, таймер, службы и необратимая очистка сейчас не меняются.','We do not access game memory. Driver, TCP/IP, timer, services and irreversible cleanup are not changed.')}</p></section>}
      {section==='overlay'&&<section className="desktop-panel desktop-section"><p className="desktop-kicker">02 / OVERLAY</p><h2>{t('Оверлей','Overlay')}.</h2><p className="desktop-muted">{t('Отдельное окно и безопасный источник FPS ещё не реализованы. Данные не подменяются.','The separate window and a non-intrusive FPS source are not implemented yet. No values are fabricated.')}</p></section>}
      {section==='settings'&&<><section className="desktop-panel desktop-section desktop-settings"><p className="desktop-kicker">03 / {t('НАСТРОЙКИ','SETTINGS')}</p><div><strong>{t('Язык интерфейса','Interface language')}</strong><div className="desktop-actions"><button className={language==='ru'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('ru')}>RU</button><button className={language==='en'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('en')}>EN</button></div></div><p className="desktop-muted">{t('Фон приостанавливается при потере фокуса, сворачивании окна и запуске Rust.','The background pauses when unfocused, minimized or while Rust is running.')}</p></section><section className="desktop-panel desktop-section"><div className="desktop-section-heading"><div><p className="desktop-kicker">BACKUPS / LOCAL</p><h2>{t('Резервные копии','Backups')}.</h2></div><button className="desktop-outline" onClick={()=>void refresh()}>{t('Обновить','Refresh')}</button></div>{backups.length?backups.map(b=><div className="desktop-backup" key={b.backupId}><div><strong>{b.backupId}</strong><small>{new Date(b.createdAtUnix*1000).toLocaleString(language)} · {b.cfgCount} CFG</small><small>{b.folderPath}</small></div><button className="desktop-outline" onClick={()=>void restore(b.backupId)}>{t('Восстановить','Restore')}</button></div>):<p className="desktop-muted">{t('Сохранённых копий нет.','No backups found.')}</p>}</section></>}
      <footer className="desktop-bottomline"><span>SHIFT / WINDOWS</span><span>INDEPENDENT PROJECT · 2026</span></footer>
    </main>
    <aside className="desktop-inspector"><p className="desktop-kicker">SYSTEM / LIVE</p><h2>{t('Мониторинг','Monitoring')}.</h2><div className="monitor-row"><span>CPU</span><strong>{hardware?.cpu||hardwareError||t('Загрузка…','Loading…')}</strong></div><div className="monitor-row"><span>GPU</span><strong>{hardware?.gpu||hardwareError||t('Загрузка…','Loading…')}</strong></div><div className="monitor-row"><span>RAM</span><strong>{hardware?`${hardware.ramGb} GB`:hardwareError||t('Загрузка…','Loading…')}</strong></div><div className="monitor-row"><span>RUST / PATH</span><strong>{install?.rustDir||installError||t('Поиск…','Searching…')}</strong></div><div className="monitor-row"><span>RUST / BUILDID</span><strong>{install?.buildId||'—'}</strong>{!install?.buildId&&<small>{t('Steam manifest недоступен','Steam manifest unavailable')}</small>}</div><div className="monitor-row"><span>ICMP / 1.1.1.1</span><strong>{ping?.rttMs==null?'—':`${ping.rttMs} ms`}</strong><small>{pingError||t('Не пинг игрового сервера','Not game-server ping')}</small>{ping&&<small>JITTER {ping.jitterMs==null?'—':`${ping.jitterMs.toFixed(1)} ms`} · P95 {ping.p95Ms==null?'—':`${ping.p95Ms} ms`} · LOSS {ping.lossPercent.toFixed(0)}% ({ping.samples.length})</small>}</div><div className="monitor-row"><span>RUST / STATUS</span><strong>{rustRunning===null?'—':rustRunning?t('ЗАПУЩЕН','RUNNING'):t('ЗАКРЫТ','CLOSED')}</strong>{rustRunning===null&&<small>{gameError||t('Состояние неизвестно','Status unavailable')}</small>}</div><div className="monitor-row"><span>{t('СЕТЬ / ПРИЁМ · ОТДАЧА','NETWORK / DOWN · UP')}</span><strong>↓ {rate(snapshot?.receivedPerSec)}<br/>↑ {rate(snapshot?.transmittedPerSec)}</strong>{networkError&&<small>{networkError}</small>}</div><div className="monitor-protection"><span>{t('ЗАЩИТА','PROTECTION')}</span><p>{t('Мы не вмешиваемся в память игры.','We do not access game memory.')}</p></div><div className="inspector-footer">SHIFT / DESKTOP<br/><span>WINDOWS 10 / 11</span></div></aside>
  </div>;
}
