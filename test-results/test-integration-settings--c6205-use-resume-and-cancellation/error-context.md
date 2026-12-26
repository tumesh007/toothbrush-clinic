# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: test-integration.spec.ts >> settings, duration presets, persistence, pause, resume and cancellation
- Location: test-integration.spec.ts:4:5

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator:  getByRole('heading', { name: 'Toothbrush Clinic' })
Expected: visible
Received: hidden
Timeout:  5000ms

Call log:
  - Expect "toBeVisible" getByRole('heading', { name: 'Toothbrush Clinic' }) with timeout 5000ms
  - waiting for getByRole('heading', { name: 'Toothbrush Clinic' })
    14 × locator resolved to <h1>🦷 Toothbrush Clinic</h1>
       - unexpected value "hidden"

```

```yaml
- heading "🦷 Toothbrush Clinic" [level=1]
- paragraph: 3 min · 16 sections · chewing surfaces · 10s rinse break after each minute (2)
- button "Start Brushing"
- button "⚙ Settings"
```

# Test source

```ts
  1  | import { expect, test } from '@playwright/test';
  2  | import { tapControl } from './test-helpers';
  3  | 
  4  | test('settings, duration presets, persistence, pause, resume and cancellation', async ({ page }) => {
  5  |   page.on('dialog', dialog => dialog.accept());
  6  |   await page.setViewportSize({ width: 480, height: 800 });
  7  |   await page.goto('/');
  8  | 
> 9  |   await expect(page.getByRole('heading', { name: 'Toothbrush Clinic' })).toBeVisible();
     |                                                                          ^ Error: expect(locator).toBeVisible() failed
  10 |   await page.locator('#btn-settings').click();
  11 |   await page.locator('.ans[data-val="5"]').click();
  12 |   await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  13 | 
  14 |   const durationOptions = page.locator('input[name="duration"]');
  15 |   await expect(durationOptions).toHaveCount(5);
  16 |   for (const value of ['120', '180', '240', '300', '360']) {
  17 |     await expect(page.locator(`input[name="duration"][value="${value}"]`)).toBeAttached();
  18 |   }
  19 | 
  20 |   await expect(page.locator('#chk-chewing')).toBeChecked();
  21 |   await page.locator('input[name="duration"][value="120"]').check();
  22 |   await page.locator('input[name="zones"][value="8"]').check();
  23 |   await page.locator('input[name="camera-mode"][value="manual"]').check();
  24 |   await page.locator('#chk-reduced-motion').check();
  25 |   await page.locator('#btn-save').click();
  26 |   await expect(page.locator('#ui-layer')).toContainText('2 min · 12 sections · chewing surfaces');
  27 | 
  28 |   await page.reload();
  29 |   await expect(page.locator('#ui-layer')).toContainText('2 min · 12 sections · chewing surfaces');
  30 |   await page.locator('#btn-start').click();
  31 |   await expect(page.locator('#btn-pause')).toBeVisible();
  32 | 
  33 |   await page.locator('#btn-pause').click();
  34 |   await expect(page.getByRole('heading', { name: 'BRUSHING PAUSED' })).toBeVisible();
  35 |   await tapControl(page, page.locator('#btn-resume'));
  36 |   await expect(page.locator('#btn-pause')).toBeVisible();
  37 |   await tapControl(page, page.locator('#btn-pause'));
  38 |   await tapControl(page, page.locator('#btn-exit'));
  39 |   await expect(page.getByRole('heading', { name: 'Toothbrush Clinic' })).toBeVisible();
  40 | });
  41 | 
  42 | test('5 second get-ready option is selectable, persisted and delays the start', async ({ page }) => {
  43 |   page.on('dialog', dialog => dialog.accept());
  44 |   await page.setViewportSize({ width: 480, height: 800 });
  45 |   await page.goto('/');
  46 | 
  47 |   const openSettings = async () => {
  48 |     await page.locator('#btn-settings').click();
  49 |     await expect(page.getByRole('heading', { name: 'Parent Gate' })).toBeVisible();
  50 |     await page.locator('.ans[data-val="5"]').click();
  51 |     await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  52 |   };
  53 | 
  54 |   await openSettings();
  55 |   const fiveSecondOption = page.locator('input[name="get-ready-delay"][value="5"]');
  56 |   await expect(fiveSecondOption).toBeAttached();
  57 |   await fiveSecondOption.check();
  58 |   await page.locator('#btn-save').click();
  59 |   await expect(page.locator('#btn-start')).toBeVisible();
  60 | 
  61 |   // The choice must survive a reload.
  62 |   await page.reload();
  63 |   await openSettings();
  64 |   await expect(fiveSecondOption).toBeChecked();
  65 |   await page.locator('#btn-save').click();
  66 | 
  67 |   // Start should enter a 5 second GET READY countdown before brushing.
  68 |   await page.locator('#btn-start').click();
  69 |   await expect(page.locator('#current-zone')).toHaveText('GET READY');
  70 |   await expect(page.locator('#remaining-seconds')).toHaveText('5');
  71 |   await page.waitForTimeout(5200);
  72 |   await expect(page.locator('#current-zone')).toHaveAttribute('data-state', 'BRUSHING');
  73 |   await expect(page.locator('#current-zone')).not.toHaveText('GET READY');
  74 | });
  75 | 
```