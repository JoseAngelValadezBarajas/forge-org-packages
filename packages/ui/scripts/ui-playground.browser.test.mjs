import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { catalog } from '../../../playground/ui/catalog.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

test('UI host applies dynamic themes to V2 while keeping V1 readable', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(`${server.resolvedUrls.local[0]}#/FeedbackStateV2`);
    const v1 = page.getByRole('region', { name: 'V1 examples' });
    const v2 = page.getByRole('region', { name: 'V2 examples' });
    await v2.waitFor();
    const panel = v2.locator('[data-state="empty"]');
    const background = await panel.evaluate((element) => getComputedStyle(element).backgroundColor);
    const v1Button = v1.getByRole('button', { name: 'Create project' });
    const v1Color = await v1Button.evaluate((element) => getComputedStyle(element).backgroundColor);

    await page.getByLabel('Theme preset').selectOption('autofund');
    await page.waitForFunction(
      (previous) => getComputedStyle(document.querySelector('.version--v2 [data-state="empty"]')).backgroundColor !== previous,
      background,
    );
    assert.equal(await v1Button.evaluate((element) => getComputedStyle(element).backgroundColor), v1Color);
    const label = v1.locator('.example .eyebrow').first();
    assert.equal(await label.evaluate((element) => getComputedStyle(element).color), 'rgb(158, 165, 173)');
    const spinner = v2.locator('[data-feedback-spinner]');
    const accent = await spinner.evaluate((element) => getComputedStyle(element).borderTopColor);
    await page.getByLabel('Primary seed').fill('#168866');
    await page.waitForFunction(
      (previous) => getComputedStyle(document.querySelector('.version--v2 [data-feedback-spinner]')).borderTopColor !== previous,
      accent,
    );
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('UI host lists every component on its own page, with V2 first and search', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(server.resolvedUrls.local[0]);
    const nav = page.getByRole('navigation', { name: 'Components' });
    await page.getByRole('heading', { level: 1, name: 'ButtonV2' }).waitFor();
    assert.equal(await nav.locator('h2').first().textContent(), 'V2 components');

    for (const { name, version } of catalog) {
      await nav.getByRole('link', { name, exact: true }).click();
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), `#/${name}`);
      assert.equal(await nav.locator('[aria-current="page"]').textContent(), name);
      assert.equal(await page.getByLabel('Theme preset').count(), version === 'V1' ? 0 : 1, name);
      assert.ok((await page.locator('.component-code code').textContent()).includes(name), name);
    }

    await page.getByLabel('Find a component').fill('buttonv');
    assert.deepEqual(await nav.getByRole('link').allTextContents(), ['ButtonV2']);
    await page.getByLabel('Find a component').fill('nothing');
    await nav.getByText('No components found').waitFor();

    await page.goto(`${server.resolvedUrls.local[0]}#/Tabs`);
    await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Tabs' }).waitFor();

    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

const rgb = (hex) => `rgb(${[1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(', ')})`;
const luminance = (color) => {
  const [red, green, blue] = color.match(/[\d.]+/g).slice(0, 3).map((channel) => {
    const value = Number(channel) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
const contrast = (first, second) => {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
};

test('V2 form controls render every state in the component host and follow the theme controls', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    const sibling = (id, property) => page.getByTestId(id).locator('xpath=following-sibling::span[1]').evaluate((element, key) => getComputedStyle(element)[key], property);

    await open('TextInputV2', 'text-md');
    for (const [size, height] of [['sm', '32px'], ['md', '40px'], ['lg', '48px']]) {
      assert.equal(await style(`text-${size}`, 'height'), height);
    }
    assert.equal(await style('text-default', 'backgroundColor'), rgb(await role('surface-container')));
    assert.equal(await style('text-invalid', 'outlineColor'), rgb(await role('error')));
    assert.equal(await style('text-disabled', 'backgroundColor'), rgb(await role('disabled')));
    await page.getByTestId('text-default').fill('hello');
    assert.equal(await page.getByTestId('text-default').inputValue(), 'hello');
    await page.getByRole('textbox', { name: 'Email address' }).first().waitFor();
    assert.equal(await page.getByTestId('matrix-neutral-dark').locator('input').count(), 3);

    const before = await role('surface-container');
    await page.getByLabel('Theme preset').selectOption('formiai');
    await page.getByLabel('Theme mode').selectOption('light');
    await page.waitForFunction(
      (color) => getComputedStyle(document.querySelector('.theme-preview')).getPropertyValue('--cf-v2-surface-container').trim() !== color,
      before,
    );
    assert.equal(await style('text-default', 'backgroundColor'), rgb(await role('surface-container')));

    await open('SelectV2', 'select-md');
    for (const [size, height] of [['sm', '32px'], ['md', '40px'], ['lg', '48px']]) {
      assert.equal(await style(`select-${size}`, 'height'), height);
    }
    await page.getByTestId('select-default').selectOption('Option C');
    assert.equal(await page.getByTestId('select-default').inputValue(), 'Option C');
    assert.equal(await page.getByTestId('matrix-forge-light').locator('select').count(), 3);

    await open('CheckboxV2', 'checkbox-unchecked');
    assert.equal(await sibling('checkbox-checked', 'backgroundColor'), rgb(await role('action-primary')));
    assert.equal(await page.getByTestId('checkbox-mixed').evaluate((element) => element.indeterminate), true);
    assert.equal(await page.getByTestId('checkbox-all').evaluate((element) => element.indeterminate), true);
    await page.getByTestId('checkbox-engineering').click();
    assert.equal(await page.getByTestId('checkbox-all').isChecked(), true);
    assert.equal(await page.getByTestId('checkbox-all').evaluate((element) => element.indeterminate), false);
    await page.getByTestId('checkbox-all').click();
    assert.equal(await page.getByTestId('checkbox-design').isChecked(), false);
    await page.getByText('Unchecked', { exact: true }).click();
    assert.equal(await page.getByTestId('checkbox-unchecked').isChecked(), true);

    await open('SwitchV2', 'switch-off');
    assert.equal(await sibling('switch-on', 'backgroundColor'), rgb(await role('action-primary')));
    assert.equal(await page.getByTestId('switch-off').getAttribute('role'), 'switch');
    await page.getByTestId('switch-off').click();
    assert.equal(await page.getByTestId('switch-off').isChecked(), true);
    await page.getByTestId('switch-disabled').click({ force: true });
    assert.equal(await page.getByTestId('switch-disabled').isChecked(), true);
    assert.equal(await page.getByRole('switch', { name: 'Notifications' }).evaluate((element) => element.getAttribute('aria-describedby')), 'switch-hint');

    await page.setViewportSize({ width: 375, height: 800 });
    for (const [name, testId] of [['TextInputV2', 'text-md'], ['SelectV2', 'select-md'], ['CheckboxV2', 'checkbox-unchecked'], ['SwitchV2', 'switch-off']]) {
      await open(name, testId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, name);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('V2 display components render every state in the component host', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);

    await open('CardV2', 'card-default');
    assert.equal(await style('card-default', 'backgroundColor'), rgb(await role('surface-container')));
    assert.equal(await style('card-outlined', 'backgroundColor'), rgb(await role('surface')));
    assert.notEqual(await style('card-elevated', 'boxShadow'), 'none');
    await page.getByTestId('card-button').click();
    assert.equal(await page.getByTestId('card-button').getAttribute('data-count'), '1');
    assert.equal(await page.getByTestId('card-disabled').isDisabled(), true);
    assert.equal(await page.getByTestId('card-link').evaluate((element) => element.tagName), 'A');
    assert.equal(await page.getByTestId('matrix-formiai-dark').locator('[data-variant="outlined"]').count(), 1);

    await open('BadgeV2', 'badge-primary-solid');
    assert.equal(await style('badge-primary-solid', 'backgroundColor'), rgb(await role('action-primary')));
    assert.equal(await style('badge-success-solid', 'color'), rgb(await role('on-success')));
    assert.equal(await style('badge-info-outline', 'borderTopColor'), rgb(await role('info')));
    assert.equal(await style('badge-sm', 'height'), '24px');
    assert.equal(await style('badge-md', 'height'), '30px');
    assert.equal(await page.getByTestId('badge-long').evaluate((element) => element.firstElementChild.scrollWidth > element.firstElementChild.clientWidth), true);

    await open('TabsV2', 'tabs-underline-md');
    const tabs = page.getByTestId('tabs-underline-md');
    await tabs.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.getByRole('tab', { name: 'Activity' }).getAttribute('aria-selected'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.getByRole('tab', { name: 'Settings' }).getAttribute('aria-selected'), 'true');
    await page.getByTestId('tabs-controlled').getByRole('tab', { name: 'Overview' }).click();
    assert.equal(await page.getByTestId('tabs-value').textContent(), 'Selected: overview');
    const manual = page.getByTestId('tabs-manual');
    await manual.getByRole('tab', { name: 'Overview' }).focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await manual.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Enter');
    assert.equal(await manual.getByRole('tab', { name: 'Activity' }).getAttribute('aria-selected'), 'true');

    await open('AlertV2', 'alert-info-soft');
    assert.equal(await style('alert-info-solid', 'backgroundColor'), rgb(await role('info')));
    assert.equal(await style('alert-success-solid', 'color'), rgb(await role('on-success')));
    assert.equal(await style('alert-error-outline', 'borderTopColor'), rgb(await role('error')));
    await page.getByTestId('alert-dismissible').getByRole('button', { name: 'Close' }).click();
    await page.getByTestId('alert-restore').click();
    await page.getByTestId('alert-dismissible').waitFor();

    await page.setViewportSize({ width: 375, height: 800 });
    for (const [name, testId] of [['CardV2', 'card-default'], ['BadgeV2', 'badge-primary-solid'], ['TabsV2', 'tabs-underline-md'], ['AlertV2', 'alert-info-soft']]) {
      await open(name, testId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, name);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('V2 overlays open, follow the theme and stay in the viewport in the component host', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    const active = (id) => page.getByTestId(id).evaluate((element) => document.activeElement === element);

    await open('DialogV2', 'dialog-sm-open');
    for (const [size, width] of [['sm', '350px'], ['md', '445px'], ['lg', '560px']]) {
      await page.getByTestId(`dialog-${size}-open`).click();
      await page.getByTestId(`dialog-${size}`).waitFor();
      assert.equal(await style(`dialog-${size}`, 'width'), width);
      assert.equal(await style(`dialog-${size}`, 'backgroundColor'), rgb(await role('surface-container')));
      await page.keyboard.press('Escape');
      await page.getByTestId(`dialog-${size}`).waitFor({ state: 'hidden' });
      assert.equal(await active(`dialog-${size}-open`), true);
    }
    await page.getByTestId('dialog-destructive-open').click();
    assert.equal(await page.getByTestId('dialog-destructive').getByRole('button', { name: 'Delete' }).getAttribute('data-variant'), 'danger');
    await page.keyboard.press('Escape');
    await page.getByTestId('dialog-locked-open').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('dialog-locked').isVisible(), true);
    await page.getByTestId('dialog-locked').getByRole('button', { name: 'Cancel' }).click();
    await page.getByTestId('dialog-locked').waitFor({ state: 'hidden' });

    await open('TooltipV2', 'tooltip-top-trigger');
    for (const placement of ['top', 'bottom', 'left', 'right']) {
      await page.getByTestId(`tooltip-${placement}-trigger`).hover();
      await page.getByTestId(`tooltip-${placement}`).waitFor();
      assert.equal(await page.getByTestId(`tooltip-${placement}`).getAttribute('data-placement'), placement);
      await page.mouse.move(0, 0);
      await page.getByTestId(`tooltip-${placement}`).waitFor({ state: 'hidden' });
    }
    await page.getByTestId('tooltip-clip-trigger').hover();
    await page.getByTestId('tooltip-clip').waitFor();
    assert.equal(await page.getByTestId('tooltip-clip').evaluate((element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }), true);
    await page.mouse.move(0, 0);

    await open('PopoverV2', 'popover-compact-trigger');
    await page.getByTestId('popover-compact-trigger').click();
    await page.getByTestId('popover-compact').waitFor();
    assert.equal(await style('popover-compact', 'width'), '250px');
    assert.equal(await page.getByTestId('popover-compact').getByRole('checkbox', { name: 'Show descriptions' }).isChecked(), true);
    await page.keyboard.press('Escape');
    await page.getByTestId('popover-compact').waitFor({ state: 'hidden' });
    assert.equal(await active('popover-compact-trigger'), true);
    await page.getByTestId('popover-anchored-open').click();
    await page.getByTestId('popover-anchored').waitFor();
    await page.mouse.click(2, 2);
    await page.getByTestId('popover-anchored').waitFor({ state: 'hidden' });

    await open('DropdownMenuV2', 'menu-compact-trigger');
    await page.getByTestId('menu-compact-trigger').click();
    await page.getByTestId('menu-compact').getByRole('menuitem', { name: 'Duplicate' }).click();
    assert.equal(await page.getByTestId('menu-result').textContent(), 'Last action: Duplicate');
    await page.getByTestId('menu-dialog-trigger').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.getByTestId('menu-dialog-confirm').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('menu-dialog-confirm').waitFor({ state: 'hidden' });
    assert.equal(await active('menu-dialog-trigger'), true);

    await page.setViewportSize({ width: 375, height: 800 });
    for (const [name, testId] of [['DialogV2', 'dialog-sm-open'], ['TooltipV2', 'tooltip-top-trigger'], ['PopoverV2', 'popover-compact-trigger'], ['DropdownMenuV2', 'menu-compact-trigger']]) {
      await open(name, testId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, name);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('V2 status components render every state in the component host', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);

    await open('ProgressV2', 'progress-linear');
    assert.equal(await page.getByTestId('progress-linear').getAttribute('aria-valuenow'), '68');
    assert.equal(await page.getByTestId('progress-linear-indeterminate').getAttribute('aria-valuenow'), null);
    assert.equal(await style('progress-circular', 'width'), '70px');
    assert.equal(await page.getByTestId('progress-success').getAttribute('data-status'), 'success');
    assert.equal(await page.getByTestId('progress-segments').getByRole('progressbar').count(), 5);

    await open('SkeletonV2', 'skeleton-text-sm');
    assert.equal(await style('skeleton-text-sm', 'backgroundColor'), rgb(await role('surface-container-hover')));
    assert.equal(await style('skeleton-rectangle-md', 'width'), '220px');
    assert.equal(await style('skeleton-circle-md', 'height'), '48px');
    assert.equal(await style('skeleton-pulse', 'animationName'), 'none');

    await open('SnackbarV2', 'snackbar-success-compact');
    assert.equal(await style('snackbar-success-compact', 'backgroundColor'), rgb(await role('surface-container')));
    assert.equal(await style('snackbar-success-detailed', 'width'), '384px');
    const stack = page.getByTestId('snackbar-stack');
    await page.getByTestId('snackbar-add-error').click();
    const alert = stack.getByRole('alert');
    await alert.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'snackbar-add-error');
    await page.getByTestId('snackbar-placement').click();
    assert.equal(await stack.getAttribute('data-placement'), 'bottom-end');
    await alert.getByRole('button', { name: 'Dismiss' }).click();
    await alert.waitFor({ state: 'hidden' });

    await open('AvatarV2', 'avatar-lg-initials');
    assert.equal(await style('avatar-lg-initials', 'width'), '56px');
    await page.waitForFunction(() => document.querySelector('[data-testid="avatar-lg-image"]').dataset.content === 'image');
    await page.waitForFunction(() => !document.querySelector('[data-testid="avatar-lg-broken"] img'));
    assert.equal(await page.getByTestId('avatar-lg-broken').getAttribute('data-content'), 'initials');
    assert.equal(await page.getByRole('img', { name: 'Ada, Available' }).count(), 1);
    assert.equal(await page.getByTestId('avatar-group-lg').getByRole('img', { name: '3 more' }).count(), 1);

    await page.setViewportSize({ width: 375, height: 800 });
    for (const [name, testId] of [['ProgressV2', 'progress-linear'], ['SkeletonV2', 'skeleton-text-sm'], ['SnackbarV2', 'snackbar-success-compact'], ['AvatarV2', 'avatar-lg-initials']]) {
      await open(name, testId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, name);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('ButtonV2 follows the Theme Engine across geometry, states and presets', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByTestId('primary-md').waitFor();

    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    const settled = (id, expected) => page.waitForFunction(
      ([testId, color]) => getComputedStyle(document.querySelector(`[data-testid="${testId}"]`)).backgroundColor === color,
      [id, expected],
    );

    for (const [size, height, fontSize] of [['sm', '32px', '12px'], ['md', '40px', '14px'], ['lg', '48px', '16px']]) {
      assert.equal(await style(`primary-${size}`, 'height'), height);
      assert.equal(await style(`primary-${size}`, 'fontSize'), fontSize);
      assert.equal(await style(`primary-${size}`, 'borderTopLeftRadius'), '10px');
    }
    assert.equal(await style('primary-md', 'fontWeight'), '500');
    assert.equal(await style('icon-only', 'width'), await style('icon-only', 'height'));

    assert.equal(await style('primary-md', 'backgroundColor'), rgb(await role('action-primary')));
    assert.equal(await style('primary-md', 'color'), rgb(await role('on-action-primary')));
    assert.equal(await style('secondary-md', 'borderTopColor'), rgb(await role('outline')));
    assert.equal(await style('ghost-md', 'backgroundColor'), 'rgba(0, 0, 0, 0)');
    assert.equal(await style('danger-md', 'color'), rgb(await role('on-error')));

    for (const [variant, hover, pressed] of [
      ['primary', 'action-primary-hover', 'action-primary-pressed'],
      ['secondary', 'surface-container-hover', 'surface-container-pressed'],
      ['ghost', 'surface-container-hover', 'surface-container-pressed'],
      ['danger', 'error-hover', 'error-pressed'],
    ]) {
      const id = `${variant}-md`;
      await page.getByTestId(id).hover();
      await settled(id, rgb(await role(hover)));
      await page.mouse.down();
      await settled(id, rgb(await role(pressed)));
      await page.mouse.up();
      await page.mouse.move(0, 0);
    }

    await page.keyboard.press('Tab');
    await page.getByTestId('primary-md').focus();
    assert.equal(await style('primary-md', 'outlineWidth'), '2px');
    assert.equal(await style('primary-md', 'outlineOffset'), '3px');
    assert.equal(await style('primary-md', 'outlineColor'), rgb(await role('focus-ring')));

    assert.equal(await style('danger-disabled', 'backgroundColor'), rgb(await role('disabled')));
    assert.equal(await style('danger-disabled', 'opacity'), '0.7');
    assert.equal(await page.getByTestId('primary-disabled').isDisabled(), true);

    const loading = page.getByTestId('primary-loading');
    assert.equal(await loading.getAttribute('aria-busy'), 'true');
    assert.equal(await loading.textContent(), 'Saving…');
    assert.equal(await loading.locator('[data-button-spinner]').count(), 1);

    const attempt = page.getByTestId('primary-try');
    await attempt.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="primary-try"]').getAttribute('aria-busy') === 'true');
    await attempt.click({ force: true });
    await attempt.press('Enter');
    assert.equal(await attempt.getAttribute('aria-busy'), 'true');
    assert.equal(await attempt.getAttribute('data-saves'), '1');

    await page.getByLabel('Theme mode').selectOption('light');
    await page.getByLabel('Theme preset').selectOption('formiai');
    await page.getByLabel('Theme mode').selectOption('high-contrast');
    await settled('primary-md', rgb(await role('action-primary')));

    for (const preset of ['forge', 'formiai', 'autofund', 'neutral']) {
      for (const mode of ['light', 'dark', 'high-contrast']) {
        const cell = page.getByTestId(`matrix-${preset}-${mode}`);
        const samples = await cell.evaluate((element) => ({
          surface: getComputedStyle(element).backgroundColor,
          buttons: [...element.querySelectorAll('button')].map((button) => ({
            variant: button.dataset.variant,
            background: getComputedStyle(button).backgroundColor,
            color: getComputedStyle(button).color,
          })),
        }));
        assert.equal(samples.buttons.length, 4);
        for (const { variant, background, color } of samples.buttons) {
          const fill = background === 'rgba(0, 0, 0, 0)' ? samples.surface : background;
          assert.ok(contrast(color, fill) >= 4.5, `${preset} ${mode} ${variant}`);
        }
      }
    }

    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('Adaptive UI: NavigationItemV2, ListItemV2 and the circular CheckboxV2 work in the component host', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    const evidence = process.env.ADAPTIVE_EVIDENCE;
    const shoot = async (name) => { if (evidence) await page.locator('.component-page').screenshot({ path: join(evidence, `${name}.png`) }); };

    // Sidebar: aria-current follows a click, Tab skips the disabled link, no tab semantics.
    await open('NavigationItemV2', 'sidebar-home');
    assert.equal(await page.getByRole('tab').count(), 0);
    assert.equal(await page.getByTestId('sidebar-home').getAttribute('aria-current'), 'page');
    await page.getByTestId('sidebar-tags').click();
    assert.equal(await page.getByTestId('sidebar-tags').getAttribute('aria-current'), 'page');
    assert.equal(await page.getByTestId('sidebar-home').getAttribute('aria-current'), null);
    await page.getByTestId('sidebar-collections').focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'sidebar-tags');
    await page.keyboard.press('Tab');
    assert.notEqual(await page.evaluate(() => document.activeElement?.dataset.testid), 'sidebar-disabled');
    assert.equal(await style('sidebar-home', 'minHeight'), '40px');
    assert.equal(await style('sidebar-disabled', 'opacity'), '0.65');
    assert.equal(await page.getByTestId('nav-router').getAttribute('data-router-to'), '/collections');
    await shoot('navigation-item-forge-dark');

    // Bottom navigation at phone width: keyboard activation, target size, no overflow.
    await page.setViewportSize({ width: 375, height: 800 });
    await open('NavigationItemV2', 'bottom-home');
    for (const id of ['bottom-home', 'bottom-calendar']) {
      const box = await page.getByTestId(id).boundingBox();
      assert.ok(box.width >= 44 && box.height >= 64, `${id} ${box.width}x${box.height}`);
    }
    await page.getByTestId('bottom-collections').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.getByTestId('bottom-collections').getAttribute('aria-current'), 'page');
    assert.equal(await noOverflow(), true, 'NavigationItemV2 at 375px');
    const phone = await page.getByTestId('phone-frame').boundingBox();
    assert.ok(phone.width <= 375);
    await shoot('navigation-item-375');

    // ListItemV2: independent selection and contextual actions.
    await page.setViewportSize({ width: 1280, height: 900 });
    await open('ListItemV2', 'list-selectable');
    assert.equal(await page.locator('[data-testid="list-selectable"] a button, [data-testid="list-selectable"] a input').count(), 0);
    assert.equal(await page.getByTestId('list-select-1').isChecked(), false);
    await page.getByTestId('list-select-1').click();
    assert.equal(await page.getByTestId('list-select-1').isChecked(), true);
    assert.equal(new URL(page.url()).hash, '#/ListItemV2', 'selecting must not navigate');
    assert.match(await page.getByTestId('list-selected-count').textContent(), /^2 selected/);
    await page.getByTestId('list-select-1').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.getByTestId('list-select-1').isChecked(), false);
    assert.equal(await style('list-static-compact', 'minHeight'), '44px');
    assert.equal(await style('list-static-comfortable', 'minHeight'), '60px');
    assert.equal(await page.getByTestId('list-static-compact').locator('a, button').count(), 0);
    assert.equal(await page.getByTestId('list-disabled').getByRole('button').isDisabled(), true);

    await page.getByTestId('list-actions-trigger-0').click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    assert.equal(await page.getByTestId('list-last-action').textContent(), 'Last action: Edit 1');
    assert.equal(new URL(page.url()).hash, '#/ListItemV2', 'a menu action must not navigate');
    await page.getByTestId('list-actions-trigger-1').focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    assert.equal(await page.getByTestId('list-last-action').textContent(), 'Last action: Delete 2');
    await shoot('list-item-forge-dark');

    // Long content on a narrow screen: wraps, no overflow, actions stay inside the row.
    await page.setViewportSize({ width: 375, height: 800 });
    await open('ListItemV2', 'narrow-frame');
    assert.equal(await noOverflow(), true, 'ListItemV2 at 375px');
    const frame = await page.getByTestId('narrow-frame').boundingBox();
    for (const trigger of await page.getByTestId('narrow-frame').locator('[data-testid^="narrow-actions-trigger"]').all()) {
      const box = await trigger.boundingBox();
      assert.ok(box.x >= frame.x && box.x + box.width <= frame.x + frame.width + 1, 'action stays inside the narrow frame');
    }
    await shoot('list-item-375');

    // Circular checkbox: presentation only.
    await page.setViewportSize({ width: 1280, height: 900 });
    await open('CheckboxV2', 'checkbox-circle');
    const radius = (id) => page.getByTestId(id).locator('xpath=following-sibling::span[1]').evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
    assert.equal(await radius('checkbox-circle'), '50%');
    assert.equal(await radius('checkbox-unchecked'), '5px');
    assert.equal(await radius('checkbox-square'), '5px');
    assert.equal(await page.getByTestId('checkbox-circle').getAttribute('type'), 'checkbox');
    assert.equal(await page.getByTestId('checkbox-circle-mixed').evaluate((element) => element.indeterminate), true);
    await page.getByTestId('checkbox-circle').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.getByTestId('checkbox-circle').isChecked(), true);
    assert.equal(await page.getByRole('checkbox', { name: 'Circle', exact: true }).count(), 1);
    await shoot('checkbox-circle-forge-dark');

    // High contrast / forced colors keep the active item and the focus ring visible.
    await page.emulateMedia({ forcedColors: 'active' });
    await open('NavigationItemV2', 'sidebar-home');
    assert.notEqual(await style('sidebar-home', 'outlineStyle'), 'none', 'active item needs an outline in forced colors');
    await page.emulateMedia({ forcedColors: 'none' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('Adaptive UI: five-destination bottom navigation fits phone widths and text scaling, and disabled links cannot navigate', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 375, height: 800 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const evidence = process.env.ADAPTIVE_EVIDENCE;
    const url = `${server.resolvedUrls.local[0]}#/NavigationItemV2`;
    // Android and Windows text scaling multiply font sizes; emulate it by scaling every computed size.
    const scaleText = (factor) => page.getByTestId('five-frame').evaluate((frame, scale) => {
      for (const element of [frame, ...frame.querySelectorAll('*')]) {
        element.style.fontSize = `${parseFloat(getComputedStyle(element).fontSize) * scale}px`;
      }
    }, factor);
    const unscale = () => page.getByTestId('five-frame').evaluate((frame) => {
      for (const element of [frame, ...frame.querySelectorAll('*')]) element.style.fontSize = '';
    });

    for (const width of [320, 360, 375, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(url);
      await page.reload();
      await page.getByTestId('five-today').waitFor();
      // Pin the frame to the full viewport width, like a real bottom bar, instead of the host's padded column.
      await page.getByTestId('five-frame').evaluate((frame) => {
        frame.style.cssText = 'position:fixed;left:0;bottom:0;width:100vw;z-index:10';
      });
      for (const scale of [1, 1.5, 2]) {
        await scaleText(scale);
        const where = `${width}px at ${scale}x text`;
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `page overflow, ${where}`);
        const frame = await page.getByTestId('five-frame').boundingBox();
        assert.ok(Math.abs(frame.width - width) < 1, `frame is ${frame.width}px wide, expected ${width}`);
        assert.equal(await page.getByTestId('five-frame').evaluate((element) => element.scrollWidth <= element.clientWidth), true, `frame overflow, ${where}`);
        for (const prefix of ['five', 'long5']) {
          const bar = await page.getByTestId(`${prefix}-bar`).boundingBox();
          assert.ok(bar.x >= frame.x - 0.5 && bar.x + bar.width <= frame.x + frame.width + 0.5, `${prefix} bar inside its frame, ${where}`);
          for (const id of ['today', 'inbox', 'upcoming', 'projects', 'more']) {
            const item = page.getByTestId(`${prefix}-${id}`);
            const box = await item.boundingBox();
            assert.ok(box.x >= bar.x - 0.5 && box.x + box.width <= bar.x + bar.width + 0.5, `${prefix}-${id} inside the bar, ${where}`);
            assert.ok(box.width >= 44 && box.height >= 44, `${prefix}-${id} touch target ${box.width}x${box.height}, ${where}`);
            const clipped = await item.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
            assert.equal(clipped, false, `${prefix}-${id} label overflows, ${where}`);
          }
        }
      }
      await unscale();
    }
    await page.getByTestId('five-frame').evaluate((frame) => { frame.style.cssText = ''; });
    assert.equal(await page.getByTestId('five-today').getAttribute('aria-current'), 'page');
    await page.getByTestId('five-projects').click();
    assert.equal(await page.getByTestId('five-projects').getAttribute('aria-current'), 'page');
    assert.equal(await page.getByTestId('five-today').getAttribute('aria-current'), null);
    if (evidence) {
      await page.setViewportSize({ width: 320, height: 800 });
      await scaleText(1.5);
      await page.getByTestId('five-frame').screenshot({ path: join(evidence, 'bottom-navigation-320-text-1.5x.png') });
      await unscale();
    }

    // A disabled router-style link is inert: not an anchor, no destination, not focusable.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url);
    await page.reload();
    const blocked = page.getByTestId('nav-router-disabled');
    await blocked.waitFor();
    assert.equal(await blocked.evaluate((element) => element.tagName), 'SPAN');
    assert.equal(await blocked.getAttribute('role'), 'link');
    assert.equal(await blocked.getAttribute('aria-disabled'), 'true');
    for (const attribute of ['href', 'data-router-to', 'tabindex']) assert.equal(await blocked.getAttribute(attribute), null, attribute);
    const hash = await page.evaluate(() => location.hash);
    await blocked.click({ force: true });
    await blocked.click({ button: 'middle', force: true });
    await blocked.click({ button: 'right', force: true });
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => location.hash), hash, 'disabled link must not navigate');
    assert.equal(await page.context().pages().length, 1, 'no new tab');
    await blocked.focus().catch(() => {});
    assert.equal(await blocked.evaluate((element) => document.activeElement === element), false, 'inert link takes no focus');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});

test('Form foundations: FormFieldV2 and TextareaV2 work in the component host', async () => {
  const server = await createServer({
    configFile: false,
    root: join(root, 'playground/ui'),
    server: { host: '127.0.0.1', port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const open = async (name, testId) => {
      await page.goto(`${server.resolvedUrls.local[0]}#/${name}`);
      await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
      await page.getByTestId(testId).waitFor();
    };
    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    const role = (name) => page.locator('.theme-preview').evaluate((element, token) => getComputedStyle(element).getPropertyValue(token).trim(), `--cf-v2-${name}`);
    const evidence = process.env.ADAPTIVE_EVIDENCE;
    const shoot = async (name) => { if (evidence) await page.locator('.component-page').screenshot({ path: join(evidence, `${name}.png`) }); };

    await open('TextareaV2', 'textarea-md');
    assert.equal(await page.getByTestId('textarea-md').evaluate((element) => element.tagName), 'TEXTAREA');
    for (const [size, minHeight, fontSize] of [['sm', '32px', '12px'], ['md', '40px', '14px'], ['lg', '48px', '16px']]) {
      assert.equal(await style(`textarea-${size}`, 'minHeight'), minHeight);
      assert.equal(await style(`textarea-${size}`, 'fontSize'), fontSize);
      assert.equal(await style(`textarea-${size}`, 'borderTopLeftRadius'), '10px');
      assert.equal(await style(`textarea-${size}`, 'paddingLeft'), '12px');
    }
    assert.equal(await style('textarea-vertical', 'resize'), 'vertical');
    assert.equal(await style('textarea-none', 'resize'), 'none');
    assert.equal(await style('textarea-default', 'backgroundColor'), rgb(await role('surface-container')));
    assert.equal(await style('textarea-disabled', 'backgroundColor'), rgb(await role('disabled')));
    assert.equal(await style('textarea-invalid', 'outlineColor'), rgb(await role('error')));
    await page.getByTestId('textarea-readonly').focus();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'textarea-readonly', 'read only stays focusable');
    await page.getByTestId('textarea-disabled').click({ force: true });
    assert.notEqual(await page.evaluate(() => document.activeElement?.dataset.testid), 'textarea-disabled');
    await page.getByTestId('textarea-default').focus();
    assert.equal(await style('textarea-default', 'outlineColor'), rgb(await role('focus-ring')));
    assert.equal(await style('textarea-default', 'outlineWidth'), '2px');
    await page.getByTestId('textarea-controlled').fill('a\nb\nc');
    assert.equal(await page.getByTestId('textarea-count').textContent(), '5 characters, 3 lines');
    await page.getByTestId('textarea-controlled').press('Enter');
    assert.match(await page.getByTestId('textarea-count').textContent(), /4 lines/);
    await shoot('textarea-forge-dark');

    await open('FormFieldV2', 'signup-form');
    const name = page.getByLabel('Project name');
    assert.equal(await page.getByTestId('input-name').getAttribute('id'), await page.getByText('Project name').first().getAttribute('for'));
    assert.equal(await name.getAttribute('aria-required'), 'true');
    assert.equal(await name.getAttribute('aria-invalid'), null);
    assert.equal(await page.getByTestId('form-result').textContent(), '');
    await page.getByTestId('submit').click();
    assert.equal(await name.getAttribute('aria-invalid'), 'true');
    const error = page.getByTestId('field-name').getByText('Enter a project name.');
    await error.waitFor();
    const describedBy = (await name.getAttribute('aria-describedby')).split(' ');
    assert.equal(describedBy.length, 2);
    assert.equal(await page.evaluate((ids) => ids.map((id) => document.getElementById(id)?.textContent).join('|'), describedBy), 'Shown in your workspace.|Enter a project name.');
    assert.equal(await style('field-name', 'rowGap'), '6px');
    assert.equal(await error.evaluate((element) => getComputedStyle(element).color), rgb(await role('on-surface')), 'error text keeps full contrast');
    assert.equal(await page.getByTestId('field-name').locator('svg').count(), 1, 'error has a non-color cue');
    await name.fill('Atlas');
    await page.getByTestId('submit').click();
    assert.equal(await name.getAttribute('aria-invalid'), null);
    assert.equal(await page.getByTestId('form-result').textContent(), 'Valid: nothing was sent.');
    await page.getByTestId('textarea-notes').fill('x'.repeat(41));
    await page.getByTestId('submit').click();
    assert.equal(await page.getByTestId('textarea-notes').getAttribute('aria-invalid'), 'true');
    assert.equal(await page.getByLabel('Environment').evaluate((element) => element.tagName), 'SELECT');
    // Keyboard: label click focuses the control.
    await page.getByText('Notes', { exact: true }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'textarea-notes');
    await shoot('form-field-forge-dark');

    // Long text wraps on a phone without horizontal overflow.
    await page.setViewportSize({ width: 320, height: 800 });
    for (const [pageName, testId] of [['FormFieldV2', 'field-long'], ['TextareaV2', 'textarea-md']]) {
      await open(pageName, testId);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${pageName} at 320px`);
    }
    await open('FormFieldV2', 'field-long');
    assert.equal(await page.getByTestId('field-long').evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true, 'long field content wraps');
    await shoot('form-field-320');

    // Forced colors keep a visible border and focus outline on the textarea.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ forcedColors: 'active' });
    await open('TextareaV2', 'textarea-default');
    await page.getByTestId('textarea-default').focus();
    assert.notEqual(await style('textarea-default', 'outlineStyle'), 'none');
    assert.notEqual(await style('textarea-default', 'borderTopStyle'), 'none');
    await page.emulateMedia({ forcedColors: 'none' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await server.close();
  }
});
