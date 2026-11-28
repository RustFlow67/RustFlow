import { test, expect } from '@playwright/test';

test('first visit has three sculptures and consent; subsequent reload skips setup', async ({page}) => {
  test.setTimeout(120000); const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/');const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible({timeout:30000});
  await expect(dialog).toContainText('Шаг 1 / 3'); const canvas=page.locator('[data-scene="core"] canvas');
  await expect(canvas).toHaveAttribute('data-setup-form','orbit-sphere',{timeout:30000});
  await dialog.getByRole('button',{name:'Продолжить'}).click();await expect(canvas).toHaveAttribute('data-setup-form','titanium-torus-knot');
  await dialog.getByRole('button',{name:'English'}).click();await expect(dialog.getByRole('heading',{name:'Choose a language'})).toBeVisible();
  await dialog.getByRole('button',{name:'Continue'}).click();await expect(canvas).toHaveAttribute('data-setup-form','crystal-shield');
  await expect(dialog.getByRole('button',{name:'Enter SHIFT'})).toBeDisabled();
  await dialog.getByRole('checkbox').check();await expect.poll(async()=>Number(await canvas.getAttribute('data-facet-gap'))).toBeLessThan(1.03);
  await dialog.getByRole('button',{name:'Enter SHIFT'}).click();await expect(dialog).toBeHidden({timeout:30000});
  expect(await page.evaluate(()=>localStorage.getItem('shift_web_device_onboarded'))).toBe('true');
  await expect(page.locator('.title-echo')).toHaveCount(4); await expect(page.getByRole('navigation',{name:'Sections'}).getByRole('link')).toHaveCount(3);
  await page.reload(); await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible(); await expect(dialog).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  expect(errors).toEqual([]);
});

test('three translated scenes, navigation, final footer and removed routes',async({page,request})=>{
  test.setTimeout(120000); await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true')); await page.goto('/');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  const items=page.getByRole('navigation',{name:'Разделы'}).getByRole('link'); await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText('О нас'); await expect(items.nth(1)).toContainText('О нашем проекте'); await expect(items.nth(2)).toContainText('О приложении');
  await expect(page.locator('.home-pagination')).toContainText('01 / 03');
  await items.nth(1).click(); await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','1'); await expect(page.locator('.home-pagination')).toContainText('02 / 03');
  await items.nth(2).click(); await expect(page.getByText(/Отдельное десктопное направление/)).toBeVisible();
  await expect(page.locator('#scene-4')).toHaveCount(0); await expect(page.getByText('Вопросы.',{exact:true})).toHaveCount(0);
  const controls=page.getByRole('navigation',{name:'Управление сценами'}); await expect(controls).toContainText('03 / 03'); await expect(controls.getByRole('button',{name:'Следующая сцена'})).toBeDisabled();
  const footer=page.locator('#scene-3 footer'); await footer.scrollIntoViewIfNeeded();
  await expect(footer.getByText('SHIFT.',{exact:true})).toBeVisible(); await expect(footer).toContainText('Facepunch и Easy Anti-Cheat');
  await footer.getByRole('button',{name:'EN',exact:true}).click();
  const english=page.getByRole('navigation',{name:'Sections'}); await expect(english.getByRole('link')).toHaveCount(3); await expect(english.getByRole('link').nth(1)).toContainText('About Our Project');
  await expect(footer).toContainText('Independent of Facepunch and Easy Anti-Cheat.');
  await english.getByRole('link').nth(0).click(); await expect(page.getByText(/independent team of system engineers/)).toBeVisible();
  for(const path of ['/benchmark','/presets','/tweaker','/faq','/tools']) expect((await request.get(path)).status()).toBe(404);
});

test('keyboard and wheel navigate; reduced motion retains immediate setup state',async({page})=>{
  test.setTimeout(90000);await page.emulateMedia({reducedMotion:'reduce'});await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true'));await page.goto('/');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000}); await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','0');await page.keyboard.press('ArrowDown');await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','1');
  await page.keyboard.press('ArrowDown');await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','2');
});

test('wheel and touch gestures change scenes without document scrolling', async ({page},info)=>{
  test.setTimeout(90000); await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true')); await page.goto('/');
  const deck=page.locator('.home-deck'); await expect(deck).toHaveAttribute('data-slide','0');
  await expect(page.locator('html')).toHaveAttribute('data-home-gestures-ready','true');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.locator('.home-hero').evaluate(el => { el.scrollTop = el.scrollHeight; });
  if(info.project.name==='touch') {
    await page.evaluate(()=>{
      const target=document.querySelector('.home-hero')!;
      const finger=(y:number)=>new Touch({identifier:7,target,clientX:10,clientY:y});
      target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[finger(500)],changedTouches:[finger(500)]}));
      target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[finger(350)]}));
    });
  } else { await page.mouse.move(1000,120); await page.mouse.wheel(0,180); }
  await expect(deck).toHaveAttribute('data-slide','1');
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
});

test('scene content and footer span the available width and menu labels do not wrap', async ({page},info) => {
  await page.addInitScript(() => localStorage.setItem('shift_web_device_onboarded','true'));
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  const nav=page.getByRole('navigation',{name:'Разделы'});
  await expect(nav.getByRole('link')).toHaveCount(3);
  for (const language of ['RU', 'EN']) {
    await page.getByRole('button',{name:language,exact:true}).first().click();
    for (const label of await page.locator('.chapter-nav a b').all()) {
      expect(await label.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap');
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    }
    await page.locator('.chapter-nav a').first().click();
    const hero=await page.locator('.showcase-hero-copy').boundingBox();
    expect(hero).not.toBeNull();
    expect(page.viewportSize()!.width-(hero!.x+hero!.width)).toBeLessThanOrEqual(info.project.name==='touch'?21:65);
    for (let i=1;i<3;i++) {
      await page.locator('.chapter-nav a').nth(i).click();
      const content=page.locator(`#scene-${i+1} .showcase-content`);
      const bounds=await content.boundingBox(); expect(bounds).not.toBeNull();
      const right=page.viewportSize()!.width-(bounds!.x+bounds!.width);
      expect(right).toBeLessThanOrEqual(info.project.name==='touch'?21:65);
      if(i===2) {
        for(const selector of ['.showcase-footer']) {
          const box=await page.locator(selector).first().boundingBox();
          expect(box).not.toBeNull();expect(Math.abs(box!.width-bounds!.width)).toBeLessThan(2);
        }
      }
    }
  }
});

test('showcase works when storage is blocked and preserves the consent requirement', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  await page.goto('/');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible({timeout:30000});
  await dialog.getByRole('button',{name:'Продолжить'}).click();
  await dialog.getByRole('button',{name:'Продолжить'}).click();
  const enter=dialog.getByRole('button',{name:'Войти в SHIFT'});
  await expect(enter).toBeDisabled();
  await dialog.getByRole('checkbox').check();
  await enter.click();
  await expect(dialog).toHaveCount(0);
  const nav=page.getByRole('navigation',{name:'Разделы'});
  await expect(nav.getByRole('link')).toHaveCount(3);
  await nav.getByRole('link').nth(2).click();
  await expect(page.getByText(/Отдельное десктопное направление/)).toBeVisible();
});

test('removed pages return 404 and menu links navigate back to the chosen scene', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true'));
  const response=await page.goto('/tweaker');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading',{name:'Страница не найдена.'})).toBeVisible();
  await page.getByRole('navigation',{name:'Разделы'}).getByRole('link').nth(2).click();
  await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','2');
  await expect(page.getByText(/Отдельное десктопное направление/)).toBeVisible();
});

test('SHIFT glass reveal appears on the welcome step without changing the onboarding flow', async ({page}) => {
  await page.goto('/');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible({timeout:30000});
  const reveal=page.getByTestId('setup-glass-reveal');
  await expect(reveal).toBeVisible();
  await expect(reveal).toHaveAttribute('aria-label','SHIFT');
  await expect(reveal.locator('canvas')).toHaveCount(1);
  await reveal.locator('canvas').evaluate(canvas => canvas.dispatchEvent(new Event('webglcontextlost', {cancelable:true})));
  await expect(reveal.locator('span')).toBeVisible();
  await expect(page.locator('[data-scene="core"] canvas')).toHaveAttribute('data-setup-form','orbit-sphere',{timeout:30000});
  await dialog.getByRole('button',{name:'Продолжить'}).click();
  await expect(reveal).toHaveCount(0);
  await expect(page.locator('[data-scene="core"] canvas')).toHaveAttribute('data-setup-form','titanium-torus-knot');
});

test('SHIFT glass reveal falls back to the logo without WebGL2', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(() => {
    const getContext=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === 'webgl2') return null;
      return Reflect.apply(getContext, this, [type, ...args]);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto('/');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible({timeout:30000});
  const reveal=page.getByTestId('setup-glass-reveal');
  await expect(reveal.locator('canvas')).toHaveCount(0);
  await expect(reveal.locator('span')).toBeVisible();
  await expect(reveal.locator('span')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await dialog.getByRole('button',{name:'Продолжить'}).click();
  await expect(dialog.getByRole('heading',{name:'Выберите язык'})).toBeVisible();
});

test('a replay link reopens onboarding for this device and keeps it until completed', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('replay-test-seeded')) {
      localStorage.setItem('shift_web_device_onboarded','true');
      localStorage.setItem('shift_locale','en');
      sessionStorage.setItem('replay-test-seeded','true');
    }
  });
  await page.goto('/?onboarding=1');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toBeVisible({timeout:30000});
  await expect(dialog).toContainText('Step 1 / 3');
  await expect.poll(()=>page.evaluate(()=>location.search)).toBe('');
  expect(await page.evaluate(()=>localStorage.getItem('shift_locale'))).toBe('en');
  await page.reload();
  await expect(dialog).toBeVisible({timeout:30000});
  await dialog.getByRole('button',{name:'Continue'}).click();
  await dialog.getByRole('button',{name:'Continue'}).click();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button',{name:'Enter SHIFT'}).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  await expect(dialog).toHaveCount(0);
});

test('last scene footer and controls remain accessible and no fourth scene can be reached', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true'));
  await page.goto('/'); await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  await page.locator('.chapter-nav a').nth(2).click();
  const footer=page.locator('#scene-3 .showcase-footer'); await footer.scrollIntoViewIfNeeded(); await expect(footer).toBeVisible();
  const controls=page.getByRole('navigation',{name:'Управление сценами'});
  await expect(controls).toContainText('03 / 03'); await expect(controls.getByRole('button',{name:'Следующая сцена'})).toBeDisabled();
  await page.keyboard.press('ArrowRight'); await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','2');
  await controls.getByRole('button',{name:'Предыдущая сцена'}).click();
  await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','1');
  await page.goto('/#scene-4'); await expect(page.locator('.home-deck')).toHaveAttribute('data-slide','0');
});


test('all scenes stay dark with unavailable download controls in either language', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true'));
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  for (const language of ['RU','EN']) {
    await page.locator('.cinema-header').getByRole('button',{name:language,exact:true}).click();
    for (let i=0;i<3;i++) {
      await page.locator('.chapter-nav a').nth(i).click();
      await expect(page.locator('.home-deck')).toHaveAttribute('data-slide',String(i));
      await expect(page.locator('[data-scene="cinematic"] canvas')).toHaveAttribute('data-theme','dark');
      await expect(page.locator('.cinema-brand')).toHaveCSS('color','rgb(245, 245, 247)');
      await expect(page.locator('.cinema-header .download-cta-button')).toBeDisabled();
      if(i===2) {
        await expect(page.locator('#scene-3 .download-cta-button')).toBeDisabled();
        await expect(page.locator('#scene-3 .download-cta-meta')).toContainText(language==='RU' ? 'Версия и размер уточняются' : 'Version and size pending');
      }
      if (i>0) {
        await expect(page.locator(`#scene-${i+1} h2`)).toHaveCSS('color','rgb(245, 245, 247)');
        await expect(page.locator(`#scene-${i+1} .showcase-lead`)).toHaveCSS('color','rgb(198, 198, 202)');
      }
    }
  }
});


test('expanded editorial content stays accessible across scenes and languages', async ({page}, info) => {
  await page.addInitScript(()=>localStorage.setItem('shift_web_device_onboarded','true'));
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'SHIFT.'})).toBeVisible({timeout:30000});
  const hero=page.locator('#scene-1');
  await expect(hero.locator('.principle-card')).toHaveCount(4);
  await hero.locator('.principle-card').last().scrollIntoViewIfNeeded();
  await expect(hero.getByText('Безопасность',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
  await page.locator('.chapter-nav a').nth(1).click();
  const project=page.locator('#scene-2');
  await expect(project.locator('.optimization-list article')).toHaveCount(4);
  const item=project.locator('.optimization-list article').last();
  await item.scrollIntoViewIfNeeded();
  await expect(item).toContainText('Профили под железо');
  if (info.project.name==='touch') {
    const scene=await project.boundingBox(), controls=await page.locator('.home-pagination').boundingBox();
    expect(scene!.y + scene!.height).toBeLessThan(controls!.y);
  }
  if (info.project.name==='desktop') {
    const border=await item.evaluate(el=>getComputedStyle(el).borderLeftColor);
    await item.hover();
    await expect.poll(()=>item.evaluate(el=>getComputedStyle(el).borderLeftColor)).not.toBe(border);
  }
  await page.locator('.cinema-header').getByRole('button',{name:'EN',exact:true}).click();
  await expect(project.getByText('What SHIFT focuses on')).toBeVisible();
  await expect(project.locator('.optimization-list article').last()).toContainText('Hardware profiles');
  await page.locator('.chapter-nav a').first().click();
  await expect(hero.locator('.principle-card').first()).toContainText('Engineering first');
});
