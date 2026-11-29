"use client";
import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useState, type ReactNode } from 'react';
import { useLanguage } from './LanguageProvider';

/** Desktop routes are usable only inside the native application. */
export default function DesktopNativeGate({children}:{children:ReactNode}){
  const [native,setNative]=useState<boolean|null>(null);const {language}=useLanguage();
  useEffect(()=>{queueMicrotask(()=>setNative(isTauri()));},[]);
  if(native===null)return null;
  if(!native)return <main className="desktop-native-required"><h1>{'//SHIFT.'}</h1><p>{language==='en'?'Launch SHIFT as a Windows application: this interface requires Tauri.':'Запустите SHIFT как приложение Windows: интерфейс требует Tauri.'}</p></main>;
  return <>{children}</>;
}
