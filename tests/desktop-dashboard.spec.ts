import { test, expect } from '@playwright/test';

test('desktop dashboard navigates, collapses and pauses its background', async ({page})=>{
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Обзор и система.'})).toBeVisible();
  await expect(page.getByText('Статус не проверен')).toBeVisible();
  const canvas=page.locator('.desktop-wallpaper');
  await expect(canvas).toHaveAttribute('data-active','true');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  // A real focus change updates document.hasFocus; use the explicit wallpaper switch here.
  await page.getByRole('button',{name:'3D-фон',exact:true}).click();
  await expect(canvas).toHaveAttribute('data-active','false');
  await page.reload(); await expect(canvas).toHaveAttribute('data-active','false');
  await page.getByRole('button',{name:'Свернуть меню'}).click();
  await expect(page.locator('.desktop-shell')).toHaveClass(/sidebar-collapsed/);
  await page.getByRole('button',{name:'Профили оптимизации'}).click();
  await expect(page.getByRole('heading',{name:'Предпросмотр команд'})).toBeVisible();
  await page.getByRole('button',{name:'Настройки',exact:true}).click();
  await page.getByRole('button',{name:'EN',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Settings.'})).toBeVisible();
  await expect(page.getByRole('switch',{name:/Backup before writing/})).toBeDisabled();
});

test('native bridge previews and applies only after confirmation', async ({page})=>{
  await page.addInitScript(()=>{
    Reflect.set(window,'isTauri',true);
    Reflect.set(window,'__TAURI_INTERNALS__',{invoke:async (command:string,args:Record<string,unknown>)=>{
      const calls=JSON.parse(sessionStorage.getItem('native-calls') || '[]');calls.push({command,args});sessionStorage.setItem('native-calls',JSON.stringify(calls));
      if(command==='desktop_game_running')return Reflect.get(window,'testGameRunning')===true;
      if(command==='desktop_hardware')return {cpu:'Test CPU',gpu:'Test GPU',ramGb:16,name:'Windows 11'};
      if(command==='desktop_find_rust')return {rustDir:'C:\\Games\\Rust',clientCfgExists:true,isRustRunning:false};
      if(command==='desktop_list_backups')return [];
      if(command==='desktop_profile')return [{key:'graphics.quality',value:'1'},{key:'graphics.shadowquality',value:'0'},{key:'graphics.drawdistance',value:'1000'}];
      if(command==='desktop_apply_config')return {message:'Saved with backup'};
      throw new Error('Unexpected command '+command);
    }});
  });
  await page.goto('/');
  await expect(page.getByText('Test CPU')).toBeVisible();
  const canvas=page.locator('.desktop-wallpaper');
  await expect(canvas).toHaveAttribute('data-active','true');
  await page.evaluate(()=>{Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});window.dispatchEvent(new Event('blur'));});
  await expect(canvas).toHaveAttribute('data-active','false');
  await page.evaluate(()=>{Reflect.set(window,'testGameRunning',true);Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});window.dispatchEvent(new Event('focus'));});
  await expect(canvas).toHaveAttribute('data-active','false');
  await page.evaluate(()=>{Reflect.set(window,'testGameRunning',false);window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'));});

  await page.getByRole('button',{name:'Профили оптимизации'}).click();
  await page.getByRole('button',{name:/Максимум FPS/}).click();
  await expect(page.locator('.desktop-code')).toContainText('graphics.drawdistance "1000"');
  expect(await page.evaluate(()=>sessionStorage.getItem('native-calls'))).not.toContain('desktop_apply_config');
  page.once('dialog',dialog=>void dialog.accept());
  await page.getByRole('button',{name:/Применить профиль/}).click();
  await expect(page.getByRole('status')).toContainText('Saved with backup');
  const calls=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('native-calls') || '[]'));
  expect(calls.find((call:{command:string})=>call.command==='desktop_apply_config').args.entries).toHaveLength(3);
});
