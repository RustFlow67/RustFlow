"use client";
import { useCallback, useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Activity, Box, Check, ChevronRight, CircuitBoard, DatabaseBackup, Gamepad2, Menu, Minus, Monitor, Settings, SlidersHorizontal, Sparkles, Square, Trash2, X } from 'lucide-react';
import { useLanguage } from './LanguageProvider';
import DesktopWallpaper from './DesktopWallpaper';

type Section='overview'|'profiles'|'tuning'|'cleanup'|'backups'|'settings';
type Entry={key:string;value:string};
type Profile='balanced'|'fps'|'quality'|'raid';
type Hardware={cpu:string;gpu:string;ramGb:number;name:string};
type Install={rustDir:string;clientCfgExists:boolean;isRustRunning:boolean};
type Backup={backupId:string;createdAtUnix:number;cfgCount:number;restored:boolean};
type Cleanup={bytes:number;files:number};
const profiles:Profile[]=['balanced','fps','quality','raid'];
const defaults:Entry[]=[{key:'graphics.quality',value:'3'},{key:'graphics.shadowquality',value:'1'},{key:'graphics.drawdistance',value:'1500'}];
const navigation: {id:Section;icon:typeof Activity;ru:string;en:string}[]=[
  {id:'overview',icon:Activity,ru:'Обзор и система',en:'System overview'},
  {id:'profiles',icon:Box,ru:'Профили оптимизации',en:'Optimization profiles'},
  {id:'tuning',icon:SlidersHorizontal,ru:'Тонкая настройка',en:'Fine tuning'},
  {id:'cleanup',icon:Trash2,ru:'Очистка и кэш',en:'Cleanup & cache'},
  {id:'backups',icon:DatabaseBackup,ru:'Резервные копии',en:'Backups'},
];
const profileText:Record<Profile,{ru:string;en:string;detailRu:string;detailEn:string}>={
  balanced:{ru:'Баланс',en:'Balanced',detailRu:'Умеренные настройки для начала.',detailEn:'A measured starting point.'},
  fps:{ru:'Максимум FPS / CPU',en:'Maximum FPS / CPU',detailRu:'Меньше графической нагрузки.',detailEn:'Lower graphics load.'},
  quality:{ru:'Чёткая картинка / GPU',en:'Clear image / GPU',detailRu:'Больше детализации и дистанции.',detailEn:'More detail and distance.'},
  raid:{ru:'Рейд / Стабильность',en:'Raid / Stability',detailRu:'Сдержанные настройки для плотных сцен.',detailEn:'Conservative settings for busy scenes.'},
};

export default function DesktopDashboard() {
  const {language,setLanguage}=useLanguage();const en=language==='en';
  const t=(ru:string,english:string)=>en?english:ru;
  const [section,setSection]=useState<Section>('overview');const [collapsed,setCollapsed]=useState(false);
  const [wallpaper,setWallpaper]=useState(true);const [focused,setFocused]=useState(false);const [gameRunning,setGameRunning]=useState<boolean|null>(null);
  const [native,setNative]=useState(false);const [hardware,setHardware]=useState<Hardware|null>(null);const [install,setInstall]=useState<Install|null>(null);
  const [profile,setProfile]=useState<Profile>('balanced');const [entries,setEntries]=useState<Entry[]>(defaults);const [backups,setBackups]=useState<Backup[]>([]);const [cleanup,setCleanup]=useState<Cleanup|null>(null);
  const [busy,setBusy]=useState(false);const [notice,setNotice]=useState('');
  useEffect(()=>{
    const host=isTauri();let alive=true;
    const sync=()=>{if(!alive)return;const visible=!document.hidden && document.hasFocus();setFocused(visible);if(host && !visible)setGameRunning(null);};
    queueMicrotask(()=>{if(!alive)return;setNative(host);try {setWallpaper(localStorage.getItem('shift-desktop-wallpaper')!=='off');} catch {} sync();if(!host)setGameRunning(false);});
    window.addEventListener('focus',sync);window.addEventListener('blur',sync);document.addEventListener('visibilitychange',sync);
    return()=>{alive=false;window.removeEventListener('focus',sync);window.removeEventListener('blur',sync);document.removeEventListener('visibilitychange',sync);};
  },[]);
  useEffect(()=>{
    if(!native||!focused)return;
    let alive=true;
    const check=()=>void invoke<boolean>('desktop_game_running').then(v=>{if(alive)setGameRunning(v);}).catch(()=>{if(alive)setGameRunning(null);});
    check();const timer=window.setInterval(check,10000);
    return()=>{alive=false;window.clearInterval(timer);};
  },[native,focused]);
  const getData=useCallback(async()=>{
    if(!native)return;
    const [h,i,b]=await Promise.allSettled([invoke<Hardware>('desktop_hardware'),invoke<Install>('desktop_find_rust'),invoke<Backup[]>('desktop_list_backups')]);
    if(h.status==='fulfilled')setHardware(h.value);
    if(i.status==='fulfilled')setInstall(i.value);
    if(b.status==='fulfilled')setBackups(b.value);
    if(h.status==='rejected'||i.status==='rejected')setNotice(en?'Some system data is unavailable; check the Rust installation.':'Часть данных недоступна; проверьте установку Rust.');
  },[native,en]);
  useEffect(()=>{queueMicrotask(()=>void getData());},[getData]);
  useEffect(()=>{
    if(!native)return;
    let alive=true;
    void invoke<Entry[]>('desktop_profile',{id:profile}).then(v=>{if(alive)setEntries(v);}).catch(e=>{if(alive)setNotice(String(e));});
    return()=>{alive=false;};
  },[native,profile]);
  const action=async<T,>(command:string,args?:Record<string,unknown>):Promise<T|null>=>{
    if(!native){setNotice(t('Доступно только в Windows-приложении.','Available only in the Windows app.'));return null;}
    setBusy(true);setNotice('');
    try{return await invoke<T>(command,args);}catch(e){setNotice(String(e));return null;}finally{setBusy(false);}
  };
  const refreshBackups=async()=>{try{setBackups(await invoke<Backup[]>('desktop_list_backups'));}catch(e){setNotice(String(e));}};
  const apply=async()=>{
    if(!window.confirm(t('Применить показанные команды? Перед записью будет создана резервная копия. Закройте Rust.','Apply these commands? A backup will be created before writing. Close Rust.')))return;
    const result=await action<{message:string}>('desktop_apply_config',{entries});if(result){setNotice(result.message);await refreshBackups();}
  };
  const createBackup=async()=>{const result=await action<string>('desktop_create_backup');if(result){setNotice(`${t('Создана копия','Backup created')}: ${result}`);await refreshBackups();}};
  const restore=async(id:string)=>{if(!window.confirm(t('Восстановить снимок? Текущий конфиг будет заменён. Закройте Rust.','Restore this snapshot? The current config will be replaced. Close Rust.')))return;const result=await action<{message:string}>('desktop_restore_backup',{id});if(result){setNotice(result.message);await refreshBackups();}};
  const scan=async()=>{const result=await action<Cleanup>('desktop_scan_cleanup');if(result)setCleanup(result);};
  const clean=async()=>{if(!window.confirm(t('Удалить старый Player-prev.log? Восстановить его будет нельзя.','Delete the old Player-prev.log? This cannot be undone.')))return;const result=await action<Cleanup>('desktop_clean_logs');if(result){setCleanup({bytes:0,files:0});setNotice(`${t('Удалено','Removed')}: ${(result.bytes/1048576).toFixed(2)} MB`);}};
  const setBackground=(value:boolean)=>{setWallpaper(value);try{localStorage.setItem('shift-desktop-wallpaper',value?'on':'off');}catch{}};
  const title=section==='settings'?t('Настройки','Settings'):navigation.find(item=>item.id===section)?.[en?'en':'ru'];
  const windowAction=(name:'minimize'|'toggleMaximize'|'close')=>{if(native)void getCurrentWindow()[name]().catch(e=>setNotice(String(e)));};
  const active=wallpaper&&focused&&gameRunning===false;
  const update=(key:string,value:string)=>setEntries(previous=>previous.map(item=>item.key===key?{...item,value}:item));
  return <div className={`desktop-shell${collapsed?' sidebar-collapsed':''}`}>
    <DesktopWallpaper active={active}/>
    <header className="desktop-topbar" data-tauri-drag-region><div className="desktop-mark" data-tauri-drag-region>{'// SHIFT'}<span>.</span></div><span className="desktop-topmeta" data-tauri-drag-region>WINDOWS / 0.1.0</span><div className="desktop-window-actions"><button aria-label={t('Свернуть','Minimize')} onClick={()=>windowAction('minimize')}><Minus size={16}/></button><button aria-label={t('Развернуть','Maximize')} onClick={()=>windowAction('toggleMaximize')}><Square size={14}/></button><button className="desktop-close" aria-label={t('Закрыть','Close')} onClick={()=>windowAction('close')}><X size={17}/></button></div></header>
    <aside className="desktop-sidebar"><button className="desktop-menu-toggle" aria-label={collapsed?t('Раскрыть меню','Expand menu'):t('Свернуть меню','Collapse menu')} onClick={()=>setCollapsed(!collapsed)}><Menu size={19}/></button>
      <nav aria-label={t('Разделы','Sections')}>{navigation.map(({id,icon:Icon,ru,en:eng},i)=><button key={id} title={en?eng:ru} aria-label={en?eng:ru} aria-current={section===id?'page':undefined} onClick={()=>{setSection(id);setNotice('');}}><Icon size={18}/><span>{en?eng:ru}</span><small>{String(i+1).padStart(2,'0')}</small></button>)}</nav>
      <div className="desktop-sidebar-bottom"><button className="sidebar-settings" title={t('Настройки','Settings')} aria-label={t('Настройки','Settings')} aria-current={section==='settings'?'page':undefined} onClick={()=>setSection('settings')}><Settings size={18}/><span>{t('Настройки','Settings')}</span></button><button className="sidebar-wallpaper" title={t('Переключить 3D-фон','Toggle 3D background')} aria-label={t('3D-фон','3D background')} aria-pressed={wallpaper} onClick={()=>setBackground(!wallpaper)}><Sparkles size={17}/><span>3D {wallpaper?t('ВКЛ','ON'):t('ВЫКЛ','OFF')}</span><i className={wallpaper?'on':''}/></button></div>
    </aside>
    <main className="desktop-workspace"><div className="desktop-page-head"><div><p className="desktop-kicker">SHIFT / {section.toUpperCase()}</p><h1>{title}<span>.</span></h1></div><div className="desktop-head-status"><span className="status-dot"/> {native?'WINDOWS / NATIVE':'PREVIEW / WEB'}</div></div>
      {notice && <div role="status" className="desktop-notice">{notice}</div>}
      {section==='overview' && <><div className="desktop-intro"><p className="desktop-kicker">01 / {t('ОБЗОР','OVERVIEW')}</p><h2>{t('Ваша система.','Your system.')}<br/><em>{t('Ваш выбор.','Your choice.')}</em></h2><p>{t('Наблюдайте за системой и управляйте настройками Rust без обещаний магического ускорения.','Review your system and adjust Rust settings without promises of magic performance gains.')}</p></div><div className="desktop-stats">{[['CPU',hardware?.cpu],['GPU',hardware?.gpu],['RAM',hardware?`${hardware.ramGb} GB`:null],['OS',hardware?.name]].map(([label,value])=><article className="desktop-panel stat" key={label}><span>{label}</span><strong>{value||t('Нет данных','Unavailable')}</strong></article>)}</div><div className="desktop-two"><article className="desktop-panel desktop-section"><div className="desktop-panel-title"><Gamepad2 size={18}/><span>STEAM / RUST</span></div><h3>{install?t('Игра найдена','Game found'):t('Установка не найдена','Installation not found')}</h3><p className="desktop-muted desktop-path">{install?.rustDir||t('Поиск выполняется в библиотеках Steam на Windows.','Searches Steam libraries on Windows.')}</p><button className="desktop-outline" onClick={()=>void getData()} disabled={!native||busy}>{t('Проверить снова','Check again')}</button></article><article className="desktop-panel desktop-section"><div className="desktop-panel-title"><CircuitBoard size={18}/><span>EASY ANTI-CHEAT</span></div><h3>{t('Статус не проверен','Status not verified')}</h3><p className="desktop-muted">{t('SHIFT не внедряется в процесс игры. Решение EAC нельзя гарантировать.','SHIFT does not inject into the game process. EAC decisions cannot be guaranteed.')}</p><span className="desktop-small">{install?.isRustRunning?t('RUST ЗАПУЩЕН','RUST RUNNING'):t('БЕЗ ГАРАНТИИ БЛОКИРОВОК','NO BAN GUARANTEE')}</span></article></div></>}
      {section==='profiles' && <><p className="desktop-lead">{t('Выберите отправную точку. Перед применением проверьте команды: их доступность зависит от версии Rust.','Choose a starting point. Verify commands before applying: availability depends on the Rust version.')}</p><div className="desktop-profile-grid">{profiles.map((id,i)=><button className={`desktop-panel desktop-profile${profile===id?' selected':''}`} key={id} onClick={()=>setProfile(id)}><span className="desktop-small">0{i+1} / PROFILE</span><h3>{profileText[id][en?'en':'ru']}</h3><p>{profileText[id][en?'detailEn':'detailRu']}</p><ChevronRight size={19}/></button>)}</div><div className="desktop-panel desktop-section"><div className="desktop-section-heading"><div><p className="desktop-kicker">PREVIEW / CLIENT.CFG</p><h3>{t('Предпросмотр команд','Command preview')}</h3></div><button className="desktop-primary" disabled={!native||busy} onClick={()=>void apply()}>{t('Применить профиль','Apply profile')} ↗</button></div><pre className="desktop-code">{entries.map(item=>`${item.key} "${item.value}"`).join('\n')}</pre><p className="desktop-muted">{t('Закройте Rust. Изменения сохраняются с обязательным бэкапом.','Close Rust. Changes always create a backup.')}</p></div></>}
      {section==='tuning' && <><p className="desktop-lead">{t('Настройки записываются в client.cfg после подтверждения и создания резервной копии.','Settings are written to client.cfg after confirmation and backup.')}</p><div className="desktop-panel desktop-section"><div className="desktop-section-heading"><div><p className="desktop-kicker">CLIENT.CFG / GRAPHICS</p><h3>{t('Параметры графики','Graphics parameters')}</h3></div><button className="desktop-primary" disabled={!native||busy} onClick={()=>void apply()}>{t('Применить','Apply')} ↗</button></div>{entries.map(item=>{const max=item.key==='graphics.drawdistance'?2500:item.key==='graphics.quality'?6:2;const min=item.key==='graphics.drawdistance'?100:0;return <label className="desktop-range" key={item.key}><span><b>{item.key}</b><small>{t('Диапазон','Range')}: {min}–{max}</small></span><input type="range" min={min} max={max} step={item.key==='graphics.drawdistance'?100:1} value={item.value} onChange={e=>update(item.key,e.target.value)}/><output>{item.value}</output></label>})}<div className="desktop-disabled-row">gc.buffer · texture streaming · network input <span>{t('Не поддерживается в этой сборке','Not supported in this build')}</span></div><button className="desktop-outline" disabled={!native||busy} onClick={()=>void action<{entries:Entry[];path:string}>('desktop_read_config').then(result=>{if(result){const lookup=new Map(result.entries.map(entry=>[entry.key.toLowerCase(),entry.value]));setEntries(old=>old.map(item=>({...item,value:lookup.get(item.key)||item.value})));setNotice(`${t('Прочитан','Read')}: ${result.path}`);}})}>{t('Прочитать текущий client.cfg','Read current client.cfg')}</button></div></>}
      {section==='cleanup' && <><p className="desktop-lead">{t('Очистка не запускается автоматически. Доступен только предыдущий журнал Rust старше семи дней.','Cleanup never runs automatically. Only the previous Rust log older than seven days is supported.')}</p><div className="desktop-panel desktop-section"><div className="desktop-panel-title"><Trash2 size={18}/><span>CLEANUP / PREVIEW</span></div><h3>{t('Старые журналы','Old logs')}</h3><p className="desktop-muted">Player-prev.log · {cleanup?`${cleanup.files} ${t('файлов','files')} / ${(cleanup.bytes/1048576).toFixed(2)} MB`:t('Не проверено','Not scanned')}</p><div className="desktop-actions"><button className="desktop-outline" disabled={!native||busy} onClick={()=>void scan()}>{t('Оценить размер','Scan')}</button><button className="desktop-primary" disabled={!native||busy||!cleanup?.files} onClick={()=>void clean()}>{t('Удалить журнал','Delete log')}</button></div><p className="desktop-muted">{t('Очистка кэша шейдеров пока недоступна: расположение и безопасность требуют проверки.','Shader cache cleanup is unavailable until locations and safety are verified.')}</p></div></>}
      {section==='backups' && <><div className="desktop-section-heading"><p className="desktop-lead">{t('Снимки конфигурации создаются до изменения. Восстановление заменяет текущий файл.','Snapshots are created before changes. Restoring replaces the current file.')}</p><button className="desktop-primary" disabled={!native||busy} onClick={()=>void createBackup()}>{t('Создать копию','Create backup')} ↗</button></div><div className="desktop-panel desktop-section"><p className="desktop-kicker">BACKUPS / LOCAL</p>{backups.length===0?<p className="desktop-muted">{t('Резервных копий пока нет или список недоступен.','No backups found or list unavailable.')}</p>:backups.map(item=><div className="desktop-backup" key={item.backupId}><div><strong>{item.backupId}</strong><small>{new Date(item.createdAtUnix*1000).toLocaleString(language)} · {item.cfgCount} CFG</small></div><button className="desktop-outline" disabled={!native||busy||item.cfgCount===0} onClick={()=>void restore(item.backupId)}>{t('Восстановить','Restore')}</button></div>)}</div></>}
      {section==='settings' && <div className="desktop-panel desktop-section desktop-settings"><p className="desktop-kicker">PREFERENCES / LOCAL</p><div><span><strong>{t('Язык интерфейса','Interface language')}</strong><small>RU / EN</small></span><div className="desktop-actions"><button className={language==='ru'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('ru')}>RU</button><button className={language==='en'?'desktop-primary':'desktop-outline'} onClick={()=>setLanguage('en')}>EN</button></div></div><div><span><strong>{t('Живой 3D-фон','Live 3D background')}</strong><small>{t('Пауза при потере фокуса и обнаружении Rust','Paused on blur and when Rust is detected')}</small></span><button className="desktop-outline" role="switch" aria-label={t('Живой 3D-фон','Live 3D background')} aria-checked={wallpaper} onClick={()=>setBackground(!wallpaper)}>{wallpaper?t('Вкл','On'):t('Выкл','Off')}</button></div><div><span><strong>{t('Резервная копия перед записью','Backup before writing')}</strong><small>{t('Обязательна для безопасности','Required for safety')}</small></span><button className="desktop-outline" role="switch" aria-label={t('Резервная копия перед записью','Backup before writing')} aria-checked="true" disabled><Check size={15}/> {t('Всегда','Always')}</button></div><div><span><strong>{t('Состояние анимации','Animation state')}</strong><small>{active?t('Активна','Active'):t('Приостановлена','Paused')}</small></span><Monitor size={18}/></div></div>}
      <footer className="desktop-bottomline"><span>SHIFT / WINDOWS</span><span>{t('НЕЗАВИСИМЫЙ ПРОЕКТ','INDEPENDENT PROJECT')} · 2026</span></footer>
    </main>
  </div>;
}
