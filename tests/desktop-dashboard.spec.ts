import { test, expect } from '@playwright/test';

// The web transport is used only to verify rejection, never to simulate native data.
test('desktop routes reject use outside Tauri', async ({page})=>{
  for(const path of ['/','/benchmark/','/presets/','/tweaker/']){
    await page.goto(path);
    await expect(page.getByText('Запустите SHIFT как приложение Windows: интерфейс требует Tauri.')).toBeVisible();
    await expect(page.getByRole('button',{name:'Оптимизация'})).toHaveCount(0);
    await expect(page.locator('.desktop-wallpaper')).toHaveCount(0);
  }
});
