import { test, expect } from '@playwright/test';

test('three-column dashboard, navigation and always-on background', async ({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Твикнуть ПК.'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Мониторинг'})).toBeVisible();
  await expect(page.locator('.desktop-wallpaper')).toHaveAttribute('data-active','true');
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.locator('.desktop-wallpaper')).toHaveAttribute('data-active','false');
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.locator('.desktop-wallpaper')).toHaveAttribute('data-active','true');
  await expect(page.getByRole('button',{name:'3D-фон'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Настройка драйверов'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Твикер и Режим игры'})).toBeVisible();
  await page.getByRole('button',{name:'Свернуть меню'}).click();
  await expect(page.locator('.desktop-shell')).toHaveClass(/sidebar-collapsed/);
  await page.getByRole('button',{name:'Профили Rust'}).click();
  await expect(page.getByRole('button',{name:/POTATO/})).toBeVisible();
  await expect(page.getByRole('button',{name:/COMBAT/})).toBeVisible();
  await expect(page.getByRole('button',{name:/Применить профиль/})).toBeDisabled();
  await page.getByRole('button',{name:'Настройки',exact:true}).click();
  await page.getByRole('button',{name:'EN',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Settings.'})).toBeVisible();
});

test('native bridge displays real samples, filters processes, applies only after confirmation', async ({page})=>{
  await page.addInitScript(()=>{
    Reflect.set(window,'isTauri',true);
    Reflect.set(window,'__TAURI_INTERNALS__',{invoke:async (command:string,args:Record<string,unknown>)=>{
      const calls=JSON.parse(sessionStorage.getItem('native-calls') || '[]');calls.push({command,args});sessionStorage.setItem('native-calls',JSON.stringify(calls));
      if(command==='desktop_monitor')return {processes:[{pid:42,name:'RustClient.exe',cpu:12.3,memory:1048576,ioPerSec:1048576},{pid:55,name:'Other.exe',cpu:2,memory:2097152,ioPerSec:0}],receivedPerSec:2097152,transmittedPerSec:1048576};
      if(command==='desktop_ping')return 25;
      if(command==='desktop_hardware')return {cpu:'Test CPU',gpu:'Test GPU',ramGb:16,name:'Windows 11'};
      if(command==='desktop_find_rust')return {rustDir:'C:\\Games\\Rust'};
      if(command==='desktop_list_backups')return [];
      if(command==='desktop_profile')return [{key:'graphics.quality',value:'0'},{key:'graphics.drawdistance',value:args.id==='potato'?'1000':'1500'}];
      if(command==='desktop_apply_config')return {message:'Saved with backup'};
      throw new Error('Unexpected command '+command);
    }});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Обзор и процессы'}).click();
  await expect(page.getByText('Test CPU')).toBeVisible();
  await expect(page.getByText('RustClient.exe')).toBeVisible();
  await expect(page.getByText('25 ms')).toBeVisible();
  await page.getByRole('textbox',{name:'Поиск процессов и параметров'}).fill('RustClient');
  await expect(page.getByText('Other.exe')).toHaveCount(0);
  await expect(page.getByText('RustClient.exe')).toBeVisible();
  await page.getByRole('button',{name:'Профили Rust'}).click();
  await page.getByRole('button',{name:/COMBAT/}).click();
  await expect(page.locator('.desktop-code')).toContainText('graphics.drawdistance "1500"');
  expect(await page.evaluate(()=>sessionStorage.getItem('native-calls'))).not.toContain('desktop_apply_config');
  page.once('dialog',dialog=>void dialog.accept());
  await page.getByRole('button',{name:/Применить профиль/}).click();
  await expect(page.getByRole('status')).toContainText('Saved with backup');
  const calls=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('native-calls') || '[]'));
  expect(calls.find((call:{command:string})=>call.command==='desktop_apply_config').args.entries).toHaveLength(2);
});


test('optimization runs only after confirmation and reports failure without success', async ({page})=>{
  await page.addInitScript(()=>{
    Reflect.set(window,'isTauri',true);
    let handler:((event:unknown)=>void)|undefined;
    Reflect.set(window,'__TAURI_EVENT_PLUGIN_INTERNALS__',{unregisterListener:()=>{}});
    Reflect.set(window,'__TAURI_INTERNALS__',{transformCallback:(fn:(event:unknown)=>void)=>{handler=fn;return 1;},invoke:async(command:string,args:Record<string,unknown>)=>{
      const calls=JSON.parse(sessionStorage.getItem('native-calls')||'[]');calls.push({command,args});sessionStorage.setItem('native-calls',JSON.stringify(calls));
      if(command==='plugin:event|listen')return 1;if(command==='plugin:event|unlisten')return null;
      if(command==='desktop_hardware')return {cpu:'CPU',gpu:'GPU',ramGb:16,name:'Windows 11'};
      if(command==='desktop_find_rust')return {rustDir:'C:\\Rust'};if(command==='desktop_list_backups')return [];
      if(command==='desktop_profile')return [{key:'graphics.quality',value:'0'}];
      if(command==='desktop_monitor')return {processes:[],receivedPerSec:0,transmittedPerSec:0};if(command==='desktop_ping')return 25;
      if(command==='desktop_optimize'){handler?.({payload:{stage:'power',percent:16}});throw new Error('restore point failed');}
      throw new Error('Unexpected command '+command);
    }});
  });
  await page.goto('/');
  page.once('dialog',dialog=>void dialog.dismiss());
  await page.getByRole('button',{name:'ТВИКНУТЬ ПК ↗'}).click();
  expect(await page.evaluate(()=>sessionStorage.getItem('native-calls'))).not.toContain('desktop_optimize');
  page.once('dialog',dialog=>void dialog.accept());
  await page.getByRole('button',{name:'ТВИКНУТЬ ПК ↗'}).click();
  await expect(page.getByRole('status')).toContainText('restore point failed');
  await expect(page.getByText('Операция прервана')).toBeVisible();
  await expect(page.getByRole('button',{name:'Откатить изменения'})).toHaveCount(0);
});
