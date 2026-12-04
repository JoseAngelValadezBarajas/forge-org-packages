import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium, firefox, webkit } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const evidenceDirectory = join(root, 'docs', 'evidence', 'v2-consumer');
const packages = ['@corefoundry-labs/forge-tokens', '@corefoundry-labs/forge-icons', '@corefoundry-labs/forge-ui'];
const presets = ['forge', 'formiai', 'autofund', 'neutral'];
const modes = ['light', 'dark', 'high-contrast'];
const variants = ['primary', 'secondary', 'ghost', 'danger'];
const sizes = { sm: '32px', md: '40px', lg: '48px' };
const axeVersion = '4.10.3';
const engines = { chromium, firefox, webkit };
const engineName = process.env.V2_BROWSER ?? 'chromium';
const browserType = engines[engineName];
assert.ok(browserType, `unknown browser ${engineName}`);
const fills = {
  primary: { rest: 'actionPrimary', hover: 'actionPrimaryHover', pressed: 'actionPrimaryPressed', on: 'onActionPrimary' },
  secondary: { rest: 'surfaceContainer', hover: 'surfaceContainerHover', pressed: 'surfaceContainerPressed', on: 'onSurface' },
  ghost: { rest: null, hover: 'surfaceContainerHover', pressed: 'surfaceContainerPressed', on: 'onSurface' },
  danger: { rest: 'error', hover: 'errorHover', pressed: 'errorPressed', on: 'onError' },
};

async function pressPointer(page) {
  if (engineName === 'firefox') await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.down();
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell: command === 'npm' && process.platform === 'win32' });
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${result.stdout}${result.stderr}`);
  return result.stdout;
}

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
const blend = (foreground, background, alpha) => {
  const channels = (color) => color.match(/[\d.]+/g).slice(0, 3).map(Number);
  const [front, back] = [channels(foreground), channels(background)];
  return `rgb(${front.map((channel, index) => channel * alpha + back[index] * (1 - alpha)).join(', ')})`;
};

function packArchives(directory) {
  const archives = {};
  const contents = {};
  for (const name of packages) {
    const [packed] = JSON.parse(run('npm', ['pack', `--workspace=${name}`, '--json', `--pack-destination=${directory}`], root));
    assert.equal(packed.name, name);
    archives[name] = join(directory, packed.filename);
    contents[name] = { version: packed.version, files: packed.files.map((file) => file.path) };
  }
  const versions = new Set(Object.values(contents).map((entry) => entry.version));
  assert.equal(versions.size, 1, 'the three packages must share one release version');
  for (const file of ['dist/theme-v2/tokens.css', 'dist/theme-v2/tokens.css.d.ts', 'dist/theme-v2/index.js']) {
    assert.ok(contents['@corefoundry-labs/forge-tokens'].files.includes(file), `tokens tarball is missing ${file}`);
  }
  const components = [['actions', 'ButtonV2'], ...['TextInputV2', 'SelectV2', 'CheckboxV2', 'SwitchV2', 'TextareaV2', 'FormFieldV2'].map((name) => ['forms', name]), ['surfaces', 'CardV2'], ['status', 'BadgeV2'], ['navigation', 'TabsV2'], ['navigation', 'NavigationItemV2'], ['data-display', 'ListItemV2'], ['feedback', 'AlertV2']];
  for (const [group, name] of components) {
    for (const extension of ['js', 'd.ts', 'module.css']) {
      const file = `dist/componentsV2/${group}/${name}/${name}.${extension}`;
      assert.ok(contents['@corefoundry-labs/forge-ui'].files.includes(file), `ui tarball is missing ${file}`);
    }
  }
  return { archives, version: [...versions][0] };
}

async function installConsumer(directory, archives, version) {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages;
  const pinned = (name) => lock[`node_modules/${name}`].version;
  const dependencies = Object.fromEntries(Object.entries(archives).map(([name, archive]) => [
    name,
    `file:${relative(directory, archive).replaceAll('\\', '/')}`,
  ]));
  await mkdir(join(directory, 'src'), { recursive: true });
  await writeFile(join(directory, 'package.json'), `${JSON.stringify({
    name: 'corefoundry-v2-external-consumer',
    private: true,
    type: 'module',
    dependencies: { ...dependencies, react: pinned('react'), 'react-dom': pinned('react-dom') },
    devDependencies: {
      '@types/react': pinned('@types/react'),
      '@types/react-dom': pinned('@types/react-dom'),
      '@vitejs/plugin-react': pinned('@vitejs/plugin-react'),
      'axe-core': axeVersion,
      typescript: pinned('typescript'),
      vite: pinned('vite'),
    },
  }, null, 2)}\n`);
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--install-links=true', '--registry=https://registry.npmjs.org'], directory);

  for (const name of packages) {
    const installed = join(directory, 'node_modules', ...name.split('/'));
    assert.equal(lstatSync(installed).isSymbolicLink(), false, `${name} is a link`);
    const real = realpathSync(installed);
    assert.ok(real.startsWith(realpathSync(directory)), `${name} resolves outside the consumer`);
    assert.ok(!real.startsWith(`${root}${sep}`), `${name} resolves into the monorepo`);
    assert.equal(JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version, version);
  }
}

async function writeConsumer(directory) {
  await writeFile(join(directory, 'vite.config.js'), "import react from '@vitejs/plugin-react';\nexport default { plugins: [react()] };\n");
  await writeFile(join(directory, 'index.html'), '<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>V2 consumer</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n');
  await writeFile(join(directory, 'tsconfig.json'), `${JSON.stringify({
    compilerOptions: {
      target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true,
      skipLibCheck: false, noEmit: true, types: [], allowArbitraryExtensions: true, ignoreDeprecations: '6.0',
    },
    include: ['src/main.tsx'],
  }, null, 2)}\n`);
  await writeFile(join(directory, 'tsconfig.negative.json'), `${JSON.stringify({
    extends: './tsconfig.json',
    include: ['src/negative.tsx'],
  }, null, 2)}\n`);
  await writeFile(join(directory, 'src', 'negative.tsx'), `import { AlertV2, AvatarGroupV2, AvatarV2, BadgeV2, ButtonV2, CardV2, CheckboxV2, DialogV2, DropdownMenuV2, FormFieldV2, ListItemV2, TextareaV2, NavigationItemV2, PopoverV2, ProgressV2, SelectV2, SkeletonV2, SnackbarV2, SwitchV2, TabsV2, TextInputV2, TooltipV2 } from '@corefoundry-labs/forge-ui';
export const missingName = <ButtonV2 iconStart={<svg />} />;
export const unnamedCheckbox = <CheckboxV2 />;
export const unnamedSwitch = <SwitchV2 />;
export const nativeInputSize = <TextInputV2 size={20} />;
export const multipleSelect = <SelectV2 multiple />;
export const clickableStaticCard = <CardV2 onClick={() => undefined}>Body</CardV2>;
export const buttonWithoutInteractive = <CardV2 as="button">Body</CardV2>;
export const emptyAlert = <AlertV2 />;
export const unnamedTabs = <TabsV2 items={[]} />;
export const unknownBadgeTone = <BadgeV2 tone="danger">Label</BadgeV2>;
export const disabledStaticCard = <CardV2 disabled>Body</CardV2>;
export const linkedStaticCard = <CardV2 href="#card">Body</CardV2>;
export const untitledDialog = <DialogV2 open onOpenChange={() => undefined} />;
export const inescapableDialog = <DialogV2 open onOpenChange={() => undefined} title="Stuck" closeOnEscape={false} />;
export const interactiveTooltip = <TooltipV2 content={<button />}><button /></TooltipV2>;
export const unnamedPopover = <PopoverV2 trigger={<button />} />;
export const unanchoredPopover = <PopoverV2 title="Floating" />;
export const unlabeledMenuItem = <DropdownMenuV2 trigger={<button />} items={[{ id: 'edit' }]} />;
export const menuWithoutTrigger = <DropdownMenuV2 items={[]} />;
export const unnamedProgress = <ProgressV2 value={5} />;
export const progressWithoutValue = <ProgressV2 label="Loading" />;
export const contradictoryProgress = <ProgressV2 label="Loading" indeterminate value={5} />;
export const untitledSnackbar = <SnackbarV2 />;
export const skeletonWithContent = <SkeletonV2>Loading</SkeletonV2>;
export const avatarWithoutAlt = <AvatarV2 initials="CF" />;
export const unlabeledStatus = <AvatarV2 alt="Ada" statusTone="success" />;
export const unnamedAvatarGroup = <AvatarGroupV2><AvatarV2 alt="Ada" /></AvatarGroupV2>;
export const unlabeledNavigationItem = <NavigationItemV2 href="#x" />;
export const unknownOrientation = <NavigationItemV2 href="#x" label="X" orientation="diagonal" />;
export const untitledListItem = <ListItemV2 />;
export const unknownDensity = <ListItemV2 title="X" density="spacious" />;
export const unknownCheckboxShape = <CheckboxV2 aria-label="X" shape="triangle" />;
export const unnamedCircleCheckbox = <CheckboxV2 shape="circle" />;
export const unlabeledFormField = <FormFieldV2><input /></FormFieldV2>;
export const textFormFieldChild = <FormFieldV2 label="X">text</FormFieldV2>;
export const numericTextareaSize = <TextareaV2 size={20} />;
export const horizontalTextareaResize = <TextareaV2 resize="both" />;
export const fixedTextareaColumns = <TextareaV2 cols={20} />;
`);
  await writeFile(join(directory, 'src', 'main.tsx'), `import { useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertV2, AvatarGroupV2, AvatarV2, BadgeV2, Button, ButtonV2, CardV2, CheckboxV2, DialogV2, DropdownMenuV2, FeedbackStateV2, FormFieldV2, ListItemV2, NavigationItemV2, TextareaV2, PopoverV2, ProgressV2, SelectV2, SkeletonV2, SnackbarStackV2, SnackbarV2, SwitchV2, TabsV2, TextInputV2, ThemeScope, TooltipV2, type AvatarV2Size, type ProgressV2Status, type SkeletonV2Shape, type SkeletonV2Size, type SnackbarStackV2Placement, type SnackbarV2Density, type SnackbarV2Tone, type DialogV2Props, type DialogV2Size, type DropdownMenuV2Density, type DropdownMenuV2Item, type DropdownMenuV2Props, type PopoverV2Props, type PopoverV2Width, type TooltipV2Placement, type TooltipV2Props, type AlertV2Props, type AlertV2Tone, type AlertV2Variant, type BadgeV2Props, type BadgeV2Tone, type BadgeV2Variant, type CardV2Props, type TabsV2Item, type TabsV2Props, type ButtonV2Props, type ButtonV2Size, type ButtonV2Variant, type CheckboxV2Props, type SelectV2Props, type SwitchV2Props, type TextInputV2Props } from '@corefoundry-labs/forge-ui';
import { Search } from '@corefoundry-labs/forge-icons';
import { createTheme, presets, type ThemeMode } from '@corefoundry-labs/forge-tokens/theme-v2';

const variants: ButtonV2Variant[] = ['primary', 'secondary', 'ghost', 'danger'];
const sizes: ButtonV2Size[] = ['sm', 'md', 'lg'];
const modes: ThemeMode[] = ['light', 'dark', 'high-contrast'];
const props: ButtonV2Props = { variant: 'primary', children: 'Typed' };

function Counter({ id, ...rest }: { id: string; variant: ButtonV2Variant; children: ReactNode; disabled?: boolean; loading?: boolean }) {
  const [count, setCount] = useState(0);
  return <ButtonV2 {...rest} data-testid={id} data-count={count} onClick={() => setCount(count + 1)} />;
}

const textProps: TextInputV2Props = { size: 'md', type: 'email', autoComplete: 'email' };
const selectProps: SelectV2Props = { size: 'md', name: 'plan' };
const checkboxProps: CheckboxV2Props = { children: 'Typed', indeterminate: false };
const switchProps: SwitchV2Props = { 'aria-label': 'Typed switch' };
const options = <><option value="">Choose an option</option><option value="a">Option A</option><option value="b">Option B</option></>;

function Controls({ id }: { id: string }) {
  const [text, setText] = useState('');
  const [plan, setPlan] = useState('');
  return <div style={{ display: 'grid', gap: 8, maxWidth: 320 }}>
    <label htmlFor={id + '-text'}>Email</label>
    <TextInputV2 {...textProps} id={id + '-text'} data-testid={id + '-text'} placeholder="Enter a value..." value={text} onChange={(event) => setText(event.target.value)} />
    <TextInputV2 aria-label="Invalid email" aria-invalid aria-describedby={id + '-error'} data-testid={id + '-text-invalid'} />
    <small id={id + '-error'} style={{ color: 'var(--cf-v2-error)' }}>Enter a valid email address.</small>
    <TextInputV2 aria-label="Disabled email" disabled data-testid={id + '-text-disabled'} />
    <TextInputV2 aria-label="Read-only email" readOnly defaultValue="Read-only value" data-testid={id + '-text-readonly'} />
    <SelectV2 {...selectProps} aria-label="Plan" data-testid={id + '-select'} value={plan} onChange={(event) => setPlan(event.target.value)}>{options}</SelectV2>
    <SelectV2 aria-label="Selected plan" defaultValue="b" data-testid={id + '-select-filled'}>{options}</SelectV2>
    <SelectV2 aria-label="Invalid plan" aria-invalid data-testid={id + '-select-invalid'}>{options}</SelectV2>
    <SelectV2 aria-label="Disabled plan" disabled data-testid={id + '-select-disabled'}>{options}</SelectV2>
    <CheckboxV2 data-testid={id + '-checkbox'}>Accept terms</CheckboxV2>
    <CheckboxV2 defaultChecked data-testid={id + '-checkbox-checked'}>Checked option</CheckboxV2>
    <CheckboxV2 indeterminate data-testid={id + '-checkbox-mixed'}>Mixed option</CheckboxV2>
    <CheckboxV2 aria-invalid data-testid={id + '-checkbox-invalid'}>Invalid option</CheckboxV2>
    <CheckboxV2 aria-invalid defaultChecked data-testid={id + '-checkbox-invalid-checked'}>Invalid checked option</CheckboxV2>
    <CheckboxV2 disabled defaultChecked data-testid={id + '-checkbox-disabled'}>Disabled option</CheckboxV2>
    <SwitchV2 data-testid={id + '-switch'}>Alerts</SwitchV2>
    <SwitchV2 defaultChecked data-testid={id + '-switch-on'}>Sync</SwitchV2>
    <SwitchV2 disabled defaultChecked data-testid={id + '-switch-disabled'}>Locked</SwitchV2>
  </div>;
}

const badgeTones: BadgeV2Tone[] = ['neutral', 'primary', 'success', 'warning', 'error', 'info'];
const badgeVariants: BadgeV2Variant[] = ['solid', 'subtle', 'outline'];
const alertTones: AlertV2Tone[] = ['info', 'success', 'warning', 'error', 'neutral'];
const alertVariants: AlertV2Variant[] = ['soft', 'solid', 'outline'];
const cardProps: CardV2Props = { variant: 'outlined', header: 'Typed card' };
const badgeProps: BadgeV2Props = { tone: 'info', children: 'Typed badge' };
const alertProps: AlertV2Props = { tone: 'info', role: 'note', title: 'Typed alert' };
const tabItems: TabsV2Item[] = [
  { id: 'one', label: 'One', content: 'Panel one' },
  { id: 'two', label: 'Two', content: 'Panel two', disabled: true },
  { id: 'three', label: 'Three', content: 'Panel three' },
  { id: 'four', label: 'Four', content: 'Panel four' },
];
const tabsProps: TabsV2Props = { 'aria-label': 'Typed tabs', items: tabItems, size: 'sm' };

function Display({ id }: { id: string }) {
  const [clicks, setClicks] = useState(0);
  const [open, setOpen] = useState(true);
  return <div style={{ display: 'grid', gap: 8, maxWidth: 660 }}>
    {(['default', 'outlined', 'elevated'] as const).map((variant) => <CardV2 key={variant} variant={variant} header="Title" footer="Footer" data-testid={id + '-card-' + variant}>Body</CardV2>)}
    <CardV2 variant="interactive" header="Open" footer="Footer" data-testid={id + '-card-button'} data-count={clicks} onClick={() => setClicks(clicks + 1)}>Body</CardV2>
    <CardV2 variant="interactive" header="Locked" disabled data-testid={id + '-card-disabled'} data-count={clicks} onClick={() => setClicks(clicks + 1)}>Body</CardV2>
    <CardV2 variant="interactive" as="a" href="#card" header="Link" data-testid={id + '-card-link'}>Body</CardV2>
    {badgeTones.flatMap((tone) => badgeVariants.map((variant) => <BadgeV2 key={tone + variant} tone={tone} variant={variant} data-testid={id + '-badge-' + tone + '-' + variant}>{tone}</BadgeV2>))}
    <TabsV2 aria-label={id + ' tabs'} items={tabItems} data-testid={id + '-tabs'} />
    <TabsV2 aria-label={id + ' pill tabs'} items={tabItems} variant="pill" size="sm" data-testid={id + '-tabs-pill'} />
    <TabsV2 aria-label={id + ' manual tabs'} items={tabItems} activation="manual" data-testid={id + '-tabs-manual'} />
    {alertTones.flatMap((tone) => alertVariants.map((variant) => <AlertV2 key={tone + variant} tone={tone} variant={variant} title="Notice" description="Useful information." data-testid={id + '-alert-' + tone + '-' + variant} />))}
    {open && <AlertV2 tone="warning" variant="solid" title="Dismissible" onDismiss={() => setOpen(false)} data-testid={id + '-alert-dismiss'} />}
  </div>;
}

const placements: TooltipV2Placement[] = ['top', 'bottom', 'left', 'right'];
const dialogSizes: DialogV2Size[] = ['sm', 'md', 'lg'];
const widths: PopoverV2Width[] = ['compact', 'regular'];
const densities: DropdownMenuV2Density[] = ['compact', 'comfortable'];

function ModalDemo({ id, label, ...props }: { id: string; label: string } & Partial<DialogV2Props>) {
  const [open, setOpen] = useState(false);
  const rest = props as DialogV2Props;
  return <>
    <ButtonV2 variant="secondary" size="sm" data-testid={id + '-open'} onClick={() => setOpen(true)}>{label}</ButtonV2>
    <DialogV2 {...rest} title={'Dialog ' + id} open={open} onOpenChange={setOpen} data-testid={id} />
  </>;
}

function Overlays({ id }: { id: string }) {
  const [selected, setSelected] = useState('none');
  const [confirm, setConfirm] = useState(false);
  const [anchored, setAnchored] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const items: DropdownMenuV2Item[] = [
    { id: 'edit', label: 'Edit', onSelect: () => setSelected('edit') },
    { id: 'duplicate', label: 'Duplicate', onSelect: () => setSelected('duplicate') },
    { type: 'separator', id: 'split' },
    { id: 'archive', label: 'Archive unavailable', disabled: true, onSelect: () => setSelected('archive') },
    { id: 'delete', label: 'Delete', destructive: true, onSelect: () => setSelected('delete') },
  ];
  const actions = <>
    <ButtonV2 variant="secondary" size="sm" data-testid={id + '-cancel'}>Cancel</ButtonV2>
    <ButtonV2 size="sm" data-testid={id + '-continue'}>Continue</ButtonV2>
  </>;
  return <div data-testid={id + '-overlays'} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
    <ModalDemo id={id + '-dialog'} label="Dialog" size="md" description="Review the details." footer={actions}>Body</ModalDemo>
    <ModalDemo id={id + '-dialog-plain'} label="Plain" />
    <ModalDemo id={id + '-dialog-locked'} label="Locked" closeOnEscape={false} footer={<ButtonV2 size="sm" data-testid={id + '-locked-ok'}>Ok</ButtonV2>} />
    <ModalDemo id={id + '-dialog-scroll'} label="Scroll" footer={<ButtonV2 size="sm">Done</ButtonV2>}><div style={{ height: 3000 }}>Long</div></ModalDemo>
    <ModalDemo id={id + '-dialog-nested'} label="Nested">
      <PopoverV2 trigger={<ButtonV2 size="sm" data-testid={id + '-nested-trigger'}>Nested popover</ButtonV2>} title="Inner" data-testid={id + '-nested'} />
    </ModalDemo>
    <div style={{ overflow: 'hidden', height: 34, display: 'flex', gap: 8, alignItems: 'center' }} data-testid={id + '-clip'}>
      {placements.map((placement) => <TooltipV2 key={placement} content={'Tip ' + placement} placement={placement} delay={0} data-testid={id + '-tip-' + placement}>
        <ButtonV2 variant="secondary" size="sm" data-testid={id + '-tip-' + placement + '-trigger'}>{placement}</ButtonV2>
      </TooltipV2>)}
      <PopoverV2 trigger={<ButtonV2 variant="secondary" size="sm" data-testid={id + '-popover-trigger'}>Popover</ButtonV2>} title={'Popover ' + id} description="Choose how it looks." data-testid={id + '-popover'}>
        <TextInputV2 aria-label={'Popover field ' + id} data-testid={id + '-popover-field'} />
      </PopoverV2>
      <DropdownMenuV2 trigger={<ButtonV2 variant="secondary" size="sm" data-testid={id + '-menu-trigger'}>Menu</ButtonV2>} items={items} data-testid={id + '-menu'} />
    </div>
    <span data-testid={id + '-menu-result'}>{selected}</span>
    <ButtonV2 ref={anchor} variant="secondary" size="sm" data-testid={id + '-anchored-open'} onClick={() => setAnchored(true)}>Anchored</ButtonV2>
    <PopoverV2 anchorRef={anchor} open={anchored} onOpenChange={setAnchored} aria-label={'Anchored ' + id} data-testid={id + '-anchored'} />
    <DialogV2 open={confirm} onOpenChange={setConfirm} title={'Flow ' + id} data-testid={id + '-flow-dialog'} />
    <DropdownMenuV2 trigger={<ButtonV2 variant="secondary" size="sm" data-testid={id + '-flow-trigger'}>Flow</ButtonV2>} items={[{ id: 'confirm', label: 'Confirm', onSelect: () => setConfirm(true) }]} data-testid={id + '-flow'} />
  </div>;
}

const portrait = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#808080"/></svg>');
const brokenImage = 'data:image/png;base64,AAAA';
const snackTones: SnackbarV2Tone[] = ['neutral', 'info', 'success', 'warning', 'error'];
const snackDensities: SnackbarV2Density[] = ['compact', 'detailed'];
const skeletonShapes: SkeletonV2Shape[] = ['text', 'rectangle', 'circle'];
const skeletonSizes: SkeletonV2Size[] = ['sm', 'md'];
const avatarSizes: AvatarV2Size[] = ['sm', 'md', 'lg'];
const progressStatuses: ProgressV2Status[] = ['normal', 'success', 'error'];

function Status({ id }: { id: string }) {
  const [items, setItems] = useState<{ key: number; tone: SnackbarV2Tone; duration?: number }[]>([]);
  const [placement, setPlacement] = useState<SnackbarStackV2Placement>('bottom-center');
  const add = (tone: SnackbarV2Tone, duration?: number) => setItems((list) => [...list, { key: Date.now() + list.length, tone, duration }]);
  return <div data-testid={id + '-status-overlays'} style={{ display: 'grid', gap: 8, maxWidth: 660 }}>
    {progressStatuses.map((status) => <ProgressV2 key={status} label={'Progress ' + status} value={68} status={status} data-testid={id + '-progress-' + status} />)}
    <ProgressV2 label="Ongoing work" indeterminate data-testid={id + '-progress-moving'} />
    <ProgressV2 shape="circular" label="Ring" value={68} data-testid={id + '-ring'} />
    <ProgressV2 shape="circular" label="Moving ring" indeterminate data-testid={id + '-ring-moving'} />
    {skeletonShapes.flatMap((shape) => skeletonSizes.map((size) => <SkeletonV2 key={shape + size} shape={shape} size={size} data-testid={id + '-skeleton-' + shape + '-' + size} />))}
    <SkeletonV2 animation="pulse" data-testid={id + '-skeleton-pulse'} />
    <SkeletonV2 animation="wave" data-testid={id + '-skeleton-wave'} />
    {snackTones.flatMap((tone) => snackDensities.map((density) => <SnackbarV2 key={tone + density} tone={tone} density={density} role="note" duration={null} title="Notification" description={density === 'detailed' ? 'Additional context.' : undefined} onDismiss={() => undefined} data-testid={id + '-snack-' + tone + '-' + density} />))}
    <div style={{ overflow: 'hidden', height: 40, display: 'flex', gap: 8 }}>
      <ButtonV2 size="sm" variant="secondary" data-testid={id + '-snack-timed'} onClick={() => add('success', 600)}>Timed</ButtonV2>
      <ButtonV2 size="sm" variant="secondary" data-testid={id + '-snack-error'} onClick={() => add('error')}>Error</ButtonV2>
      <ButtonV2 size="sm" variant="secondary" data-testid={id + '-snack-place'} onClick={() => setPlacement('bottom-end')}>End</ButtonV2>
      <SnackbarStackV2 aria-label={'Notifications ' + id} placement={placement} data-testid={id + '-stack'}>
        {items.map((item) => <SnackbarV2 key={item.key} tone={item.tone} duration={item.duration} title={'Snack ' + item.tone} onDismiss={() => setItems((list) => list.filter((entry) => entry.key !== item.key))} />)}
      </SnackbarStackV2>
    </div>
    {avatarSizes.map((size) => <div key={size} style={{ display: 'flex', gap: 8 }}>
      <AvatarV2 size={size} alt={'Initials ' + size} initials="CF" data-testid={id + '-avatar-' + size + '-initials'} />
      <AvatarV2 size={size} alt={'Image ' + size} src={portrait} initials="CF" data-testid={id + '-avatar-' + size + '-image'} />
      <AvatarV2 size={size} alt={'Fallback ' + size} data-testid={id + '-avatar-' + size + '-fallback'} />
      <AvatarV2 size={size} alt={'Broken ' + size} src={brokenImage} initials="CF" data-testid={id + '-avatar-' + size + '-broken'} />
      <AvatarV2 size={size} alt={'Broken glyph ' + size} src={brokenImage} data-testid={id + '-avatar-' + size + '-glyph'} />
    </div>)}
    <AvatarV2 size="lg" alt="Ada" initials="AL" statusTone="success" statusLabel="Available" data-testid={id + '-avatar-status'} />
    <AvatarV2 size="lg" shape="rounded" alt="Rounded" initials="CF" data-testid={id + '-avatar-rounded'} />
    <AvatarV2 alt="" initials="CF" data-testid={id + '-avatar-decorative'} />
    <AvatarGroupV2 aria-label={id + ' team'} size="lg" max={3} data-testid={id + '-avatar-group'}>
      <AvatarV2 alt="One" initials="A" />
      <AvatarV2 alt="Two" initials="B" />
      <AvatarV2 alt="Three" initials="C" />
      <AvatarV2 alt="Four" initials="D" />
      <AvatarV2 alt="Five" initials="E" />
    </AvatarGroupV2>
  </div>;
}

function Regressions() {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [late, setLate] = useState(false);
  const lateAnchor = useRef<HTMLButtonElement>(null);
  const reopen = async () => {
    setOpen(false);
    await Promise.resolve();
    setOpen(true);
  };
  return <>
    <ButtonV2 size="sm" data-testid="reopen-open" onClick={() => setOpen(true)}>Reopen</ButtonV2>
    <DialogV2 open={open} onOpenChange={setOpen} title="Reopened" data-testid="reopen-dialog" footer={<ButtonV2 size="sm" data-testid="reopen-action" onClick={() => void reopen()}>Again</ButtonV2>} />
    <PopoverV2 trigger={<ButtonV2 size="sm" data-testid="source-trigger">Source</ButtonV2>} title="Source" data-testid="source-popover">
      <ButtonV2 size="sm" data-testid="source-action" onClick={() => setConfirm(true)}>Confirm</ButtonV2>
    </PopoverV2>
    <DialogV2 open={confirm} onOpenChange={setConfirm} title="Sibling dialog" data-testid="source-dialog" />
    <ButtonV2 size="sm" data-testid="late-open" onClick={() => setLate(true)}>Late</ButtonV2>
    {late && <>
      <PopoverV2 anchorRef={lateAnchor} open onOpenChange={setLate} aria-label="Late popover" initialFocus="none" data-testid="late-popover" />
      <ButtonV2 ref={lateAnchor} size="sm" data-testid="late-anchor">Late anchor</ButtonV2>
    </>}
  </>;
}

function Adaptive({ id }: { id: string }) {
  const [selected, setSelected] = useState(false);
  return <div data-testid={id + '-adaptive'} style={{ width: 320, maxWidth: '100%' }}>
    <nav aria-label={id + ' sidebar'} style={{ width: 216 }}>
      <NavigationItemV2 href="#one" label="Collection" icon={<Search />} trailing="12" data-testid={id + '-nav-default'} />
      <NavigationItemV2 href="#two" label="Current" icon={<Search />} active data-testid={id + '-nav-active'} />
      <NavigationItemV2 href="#three" label="Unavailable" icon={<Search />} disabled data-testid={id + '-nav-disabled'} />
      <NavigationItemV2 href="#four" label="An extraordinarily long destination label that has to wrap" icon={<Search />} data-testid={id + '-nav-long'} />
    </nav>
    <nav aria-label={id + ' bottom'} style={{ display: 'flex' }}>
      <NavigationItemV2 orientation="vertical" href="#one" label="Home" icon={<Search />} data-testid={id + '-nav-bottom'} />
      <NavigationItemV2 orientation="vertical" href="#two" label="Active" icon={<Search />} active data-testid={id + '-nav-bottom-active'} />
    </nav>
    <ul style={{ margin: 0, padding: 0 }}>
      <ListItemV2 as="li" title="Static record" data-testid={id + '-list-compact'} />
      <ListItemV2 as="li" density="comfortable" title="Static record" secondary="Supporting information" data-testid={id + '-list-comfortable'} />
      <ListItemV2 as="li" density="comfortable" title="Navigable record" secondary="Supporting information" href="#record" data-testid={id + '-list-link'} />
      <ListItemV2 as="li" title="Disabled record" disabled onPress={() => undefined} data-testid={id + '-list-disabled'} />
      <ListItemV2
        as="li"
        density="comfortable"
        title="Record with independent controls and an extraordinarily long title that has to wrap"
        secondary="Supporting information that is also long enough to need several lines on a narrow screen"
        onPress={() => undefined}
        start={<CheckboxV2 shape="circle" aria-label={id + ' select record'} checked={selected} onChange={(event) => setSelected(event.target.checked)} data-testid={id + '-list-check'} />}
        end={<DropdownMenuV2 trigger={<ButtonV2 size="sm" variant="ghost" aria-label={id + ' record actions'} iconStart={<Search />} data-testid={id + '-list-actions'} />} items={[{ id: 'edit', label: 'Edit' }]} />}
        data-testid={id + '-list-composed'}
      />
    </ul>
    <CheckboxV2 shape="circle" defaultChecked data-testid={id + '-circle'}>Circle checked</CheckboxV2>
    <CheckboxV2 shape="circle" indeterminate data-testid={id + '-circle-mixed'}>Circle mixed</CheckboxV2>
    <CheckboxV2 shape="circle" disabled data-testid={id + '-circle-disabled'}>Circle disabled</CheckboxV2>
    <CheckboxV2 data-testid={id + '-square'}>Square default</CheckboxV2>
  </div>;
}

function Foundations({ id }: { id: string }) {
  const [notes, setNotes] = useState('');
  return <div data-testid={id + '-foundations'} style={{ width: 320, maxWidth: '100%' }}>
    <FormFieldV2 label="Project name" required hint="Shown in your workspace." error="Enter a name." data-testid={id + '-ff'}>
      {(control) => <TextInputV2 {...control} data-testid={id + '-ff-input'} />}
    </FormFieldV2>
    <FormFieldV2 label="Plain" data-testid={id + '-ff-plain'}>
      <TextareaV2 data-testid={id + '-ff-plain-area'} />
    </FormFieldV2>
    <FormFieldV2 label="Environment" hint="Where it runs" data-testid={id + '-ff-select'}>
      {(control) => <SelectV2 {...control} data-testid={id + '-ff-select-control'}>{options}</SelectV2>}
    </FormFieldV2>
    {sizes.map((size) => <TextareaV2 key={size} size={size} aria-label={'Area ' + size} data-testid={id + '-area-' + size} />)}
    <TextareaV2 aria-label="Controlled" value={notes} onChange={(event) => setNotes(event.target.value)} data-testid={id + '-area-controlled'} />
    <TextareaV2 aria-label="Invalid area" aria-invalid defaultValue="Invalid" data-testid={id + '-area-invalid'} />
    <TextareaV2 aria-label="Read only area" readOnly defaultValue="Read only" data-testid={id + '-area-readonly'} />
    <TextareaV2 aria-label="Disabled area" disabled defaultValue="Disabled" data-testid={id + '-area-disabled'} />
    <TextareaV2 aria-label="Locked area" resize="none" data-testid={id + '-area-none'} />
  </div>;
}

function Scope({ id }: { id: string }) {
  return <>
    {variants.map((variant) => <Counter key={variant} id={id + '-' + variant} variant={variant}>{variant + ' action'}</Counter>)}
    {variants.map((variant) => <Counter key={variant} id={id + '-' + variant + '-disabled'} variant={variant} disabled>{variant + ' disabled'}</Counter>)}
    {variants.map((variant) => <Counter key={variant} id={id + '-' + variant + '-loading'} variant={variant} loading>{variant + ' loading'}</Counter>)}
    <FeedbackStateV2 data-testid={id + '-loading-state'} state="loading" title="Loading" headingLevel={2} />
    <FeedbackStateV2 data-testid={id + '-empty-state'} state="empty" title={id + ' empty'} description="Nothing here yet." headingLevel={2} />
    <FeedbackStateV2 data-testid={id + '-error-state'} state="error" title={id + ' error'} description="It failed." headingLevel={2} />
    <FeedbackStateV2 data-testid={id + '-readonly-state'} state="readOnly" title={id + ' read only'} description="View only." headingLevel={2} />
    <Controls id={id} />
    <Display id={id} />
    <Overlays id={id} />
    <Status id={id} />
    <Adaptive id={id} />
    <Foundations id={id} />
  </>;
}

const tooltipProps: TooltipV2Props = { content: 'Typed', children: <ButtonV2 size="sm" data-testid="typed-tooltip-trigger">Tooltip</ButtonV2>, delay: 0, 'data-testid': 'typed-tooltip' } as TooltipV2Props;
const popoverProps = { title: 'Typed' } satisfies Partial<PopoverV2Props>;
const menuProps = { items: [{ id: 'one', label: 'One' }] } satisfies Partial<DropdownMenuV2Props>;

function App() {
  return <main>
    <h1>External consumer</h1>
    <Button data-testid="v1-button">V1 action</Button>
    <ButtonV2 {...props} data-testid="typed" />
    {sizes.map((size) => <ButtonV2 key={size} size={size} data-testid={'size-' + size}>Size</ButtonV2>)}
    {sizes.map((size) => <ButtonV2 key={size} size={size} variant="ghost" aria-label={'Search ' + size} iconStart={<Search />} data-testid={'icon-' + size} />)}
    {sizes.map((size) => <TextInputV2 key={size} size={size} aria-label={'Text ' + size} data-testid={'text-' + size} />)}
    {sizes.map((size) => <SelectV2 key={size} size={size} aria-label={'Select ' + size} data-testid={'select-' + size}>{options}</SelectV2>)}
    <section aria-label="default" data-testid="default" style={{ background: 'var(--cf-v2-surface)', color: 'var(--cf-v2-on-surface)', padding: 16 }}>
      <CheckboxV2 {...checkboxProps} data-testid="typed-checkbox" />
      <SwitchV2 {...switchProps} data-testid="typed-switch" />
      <CardV2 {...cardProps} data-testid="typed-card" />
      <BadgeV2 {...badgeProps} data-testid="typed-badge" />
      <AlertV2 {...alertProps} data-testid="typed-alert" />
      <TabsV2 {...tabsProps} data-testid="typed-tabs" />
      <BadgeV2 size="sm" data-testid="badge-sm">Small</BadgeV2>
      <BadgeV2 size="md" data-testid="badge-md">Medium</BadgeV2>
      <span style={{ display: 'inline-flex', width: 80 }}><BadgeV2 data-testid="badge-long">A very long status label that truncates</BadgeV2></span>
      <div data-testid="typed-overlays">
      <div data-cf-theme-mode="dark" data-testid="explicit-mode" style={{ background: 'var(--cf-v2-surface)', height: 4 }} />
      <div data-theme="dark" data-testid="inherited-mode" style={{ background: 'var(--cf-v2-surface)', height: 4 }} />
      <Regressions />
      {dialogSizes.map((size) => <ModalDemo key={size} id={'size-dialog-' + size} label={'Dialog ' + size} size={size} />)}
      <TooltipV2 {...tooltipProps} />
      {widths.map((width) => <PopoverV2 key={width} {...popoverProps} width={width} trigger={<ButtonV2 size="sm" data-testid={'width-' + width + '-trigger'}>{width}</ButtonV2>} data-testid={'width-' + width} />)}
      {densities.map((density) => <DropdownMenuV2 key={density} {...menuProps} density={density} trigger={<ButtonV2 size="sm" data-testid={'density-' + density + '-trigger'}>{density}</ButtonV2>} data-testid={'density-' + density} />)}
      </div>
      <Scope id="default" />
    </section>
    {Object.entries(presets).flatMap(([key, preset]) => modes.map((mode) => (
      <ThemeScope key={key + mode} theme={createTheme({ ...preset, mode })} data-testid={key + '-' + mode} aria-label={key + ' ' + mode} role="region" style={{ background: 'var(--cf-v2-surface)', color: 'var(--cf-v2-on-surface)', padding: 16 }}>
        <Scope id={key + '-' + mode} />
      </ThemeScope>
    )))}
    <div style={{ height: 900 }} />
  </main>;
}

createRoot(document.getElementById('root')!).render(<App />);
`);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForServer(url) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  throw new Error(`preview did not start at ${url}`);
}

async function certifyScope(page, id, roles, report) {
  const button = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property) => locator.evaluate((element, key) => getComputedStyle(element)[key], property);
  const surface = await style(page.getByTestId(id), 'backgroundColor');
  assert.equal(surface, rgb(roles.surface), `${id} surface`);

  for (const variant of variants) {
    const target = button(variant);
    const role = fills[variant];
    const check = (fill, label) => {
      const ratio = contrast(rgb(roles[role.on]), fill);
      report.minimumText = Math.min(report.minimumText, ratio);
      assert.ok(ratio >= 4.5, `${id} ${variant} ${label} text ${ratio.toFixed(2)}`);
      report.checks += 1;
    };
    assert.equal(await style(target, 'color'), rgb(roles[role.on]), `${id} ${variant} foreground`);
    const rest = await style(target, 'backgroundColor');
    if (role.rest) assert.equal(rest, rgb(roles[role.rest]), `${id} ${variant} rest`);
    else assert.equal(rest, 'rgba(0, 0, 0, 0)', `${id} ghost rest`);
    check(role.rest ? rest : surface, 'rest');

    await target.hover();
    assert.equal(await style(target, 'backgroundColor'), rgb(roles[role.hover]), `${id} ${variant} hover`);
    check(rgb(roles[role.hover]), 'hover');
    await pressPointer(page);
    assert.equal(await style(target, 'backgroundColor'), rgb(roles[role.pressed]), `${id} ${variant} pressed`);
    check(rgb(roles[role.pressed]), 'pressed');
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await target.evaluate((element) => { element.dataset.baseline = element.dataset.count; });

    if (variant === 'primary' || variant === 'danger') {
      for (const fill of [role.rest, role.hover, role.pressed]) {
        const ratio = contrast(rgb(roles[fill]), surface);
        report.minimumBoundary = Math.min(report.minimumBoundary, ratio);
        assert.ok(ratio >= 3, `${id} ${fill} boundary ${ratio.toFixed(2)}`);
      }
    }
    if (variant === 'secondary') {
      assert.equal(await style(target, 'borderTopColor'), rgb(roles.outline), `${id} outline`);
      for (const fill of [role.rest, role.hover, role.pressed]) {
        const ratio = contrast(rgb(roles.outline), rgb(roles[fill]));
        report.minimumBoundary = Math.min(report.minimumBoundary, ratio);
        assert.ok(ratio >= 3, `${id} outline on ${fill} ${ratio.toFixed(2)}`);
      }
    }

    const before = Number(await target.getAttribute('data-count'));
    await target.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    assert.equal(Number(await target.getAttribute('data-count')), before + 2, `${id} ${variant} keyboard activation`);

    const disabled = button(`${variant}-disabled`);
    assert.equal(await disabled.isDisabled(), true);
    assert.equal(await style(disabled, 'backgroundColor'), rgb(roles.disabled), `${id} ${variant} disabled`);
    await disabled.click({ force: true });
    assert.equal(await disabled.getAttribute('data-count'), '0', `${id} ${variant} disabled click`);

    const loading = button(`${variant}-loading`);
    assert.equal(await loading.getAttribute('aria-busy'), 'true');
    assert.equal(await loading.getAttribute('aria-disabled'), 'true');
    assert.equal(await loading.textContent(), 'Saving…');
    assert.equal(await loading.locator('[data-button-spinner]').count(), 1);
    await loading.click({ force: true });
    await loading.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    assert.equal(await loading.getAttribute('data-count'), '0', `${id} ${variant} loading activation`);
    assert.equal(await loading.evaluate((element) => document.activeElement === element), true, `${id} ${variant} loading focus`);
    report.states += 6;
  }

  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Tab');
  await button('primary').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const focused = button('primary');
  assert.equal(await focused.evaluate((element) => document.activeElement === element), true, `${id} tab order`);
  assert.equal(await style(focused, 'outlineStyle'), 'solid');
  assert.equal(await style(focused, 'outlineWidth'), '2px');
  assert.equal(await style(focused, 'outlineOffset'), '3px');
  assert.equal(await style(focused, 'outlineColor'), rgb(roles.focusRing));
  const ring = contrast(rgb(roles.focusRing), surface);
  report.minimumFocus = Math.min(report.minimumFocus, ring);
  assert.ok(ring >= 3, `${id} focus ring ${ring.toFixed(2)}`);

  const order = await page.getByTestId(id).evaluate((element) => [...element.querySelectorAll('button[data-size]:not([data-testid$="-overlays"] *):not([data-testid$="-adaptive"] *)')].filter((node) => node.tabIndex >= 0 && !node.disabled).length);
  assert.equal(order, 8, `${id} focusable buttons`);

  for (const [state, role] of [['loading-state', 'status'], ['empty-state', 'region'], ['error-state', 'alert'], ['readonly-state', 'region']]) {
    const panel = page.getByTestId(`${id}-${state}`);
    assert.equal(await panel.getAttribute('role'), role, `${id} ${state} role`);
    assert.ok(await panel.getAttribute('aria-labelledby'), `${id} ${state} name`);
    const color = await style(panel.getByRole('heading'), 'color');
    assert.equal(color, rgb(roles.onSurface), `${id} ${state} heading`);
    report.feedback += 1;
  }
  assert.equal(await style(page.getByTestId(`${id}-empty-state`), 'backgroundColor'), rgb(roles.surface), `${id} feedback surface`);
}

async function certifyControls(page, id, roles, geometry, report) {
  const control = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property, pseudo) => locator.evaluate((element, [key, target]) => getComputedStyle(element, target)[key], [property, pseudo]);
  const sibling = (locator) => locator.locator('xpath=following-sibling::span[1]');
  const surface = rgb(roles.surface);
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };
  const leave = async () => {
    await page.mouse.up();
    await page.mouse.move(0, 0);
  };
  const focusRing = async (locator, label) => {
    assert.equal(await style(locator, 'outlineStyle'), 'solid', `${id} ${label} focus style`);
    assert.equal(await style(locator, 'outlineWidth'), '2px', `${id} ${label} focus width`);
    assert.equal(await style(locator, 'outlineOffset'), '-2px', `${id} ${label} focus offset`);
    assert.equal(await style(locator, 'outlineColor'), rgb(roles.focusRing), `${id} ${label} focus color`);
  };
  const tabInto = async (locator) => {
    await locator.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await locator.evaluate((element) => document.activeElement === element), true, `${id} tab order`);
  };

  for (const [name, placeholderOpacity] of [['text', Number(geometry.field.placeholderOpacity)], ['select', Number(geometry.select.placeholderOpacity)]]) {
    const target = control(name);
    assert.equal(await style(target, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} ${name} rest`);
    assert.equal(await style(target, 'borderTopColor'), rgb(roles.outline), `${id} ${name} border`);
    ratio('minimumBoundary', 3, rgb(roles.outline), surface, `${name} border on surface`);
    for (const fill of ['surfaceContainer', 'surfaceContainerHover']) {
      ratio('minimumBoundary', 3, rgb(roles.outline), rgb(roles[fill]), `${name} border on ${fill}`);
      ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles[fill]), `${name} value on ${fill}`);
      ratio('minimumText', 4.5, blend(rgb(roles.onSurfaceVariant), rgb(roles[fill]), placeholderOpacity), rgb(roles[fill]), `${name} placeholder on ${fill}`);
    }
    await target.hover();
    assert.equal(await style(target, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} ${name} hover`);
    await leave();

    const invalid = control(`${name}-invalid`);
    assert.equal(await invalid.getAttribute('aria-invalid'), 'true');
    assert.equal(await style(invalid, 'outlineColor'), rgb(roles.error), `${id} ${name} invalid`);
    assert.equal(await style(invalid, 'outlineWidth'), '2px', `${id} ${name} invalid width`);
    ratio('minimumBoundary', 3, rgb(roles.error), rgb(roles.surfaceContainer), `${name} invalid outline`);

    const disabled = control(`${name}-disabled`);
    assert.equal(await disabled.isDisabled(), true);
    assert.equal(await style(disabled, 'backgroundColor'), rgb(roles.disabled), `${id} ${name} disabled`);
    assert.equal(await style(disabled, 'opacity'), name === 'text' ? geometry.field.disabledOpacity : geometry.select.disabledOpacity, `${id} ${name} disabled opacity`);
    report.controls += 4;
  }

  const text = control('text');
  assert.equal(await style(text, 'color'), rgb(roles.onSurface), `${id} text color`);
  assert.equal(await style(text, 'color', '::placeholder'), rgb(roles.onSurfaceVariant), `${id} placeholder color`);
  assert.equal(await style(text, 'opacity', '::placeholder'), geometry.field.placeholderOpacity, `${id} placeholder opacity`);
  await tabInto(text);
  await focusRing(text, 'text');
  await page.keyboard.type('a@b');
  assert.equal(await text.inputValue(), 'a@b', `${id} text typing`);
  await text.fill('');
  assert.equal(await control('text-invalid').evaluate((element) => document.getElementById(element.getAttribute('aria-describedby'))?.textContent), 'Enter a valid email address.', `${id} text error link`);
  ratio('minimumText', 4.5, rgb(roles.error), surface, 'error message');

  const readonly = control('text-readonly');
  assert.equal(await style(readonly, 'opacity'), geometry.field.readonlyOpacity, `${id} read-only opacity`);
  const opacity = Number(geometry.field.readonlyOpacity);
  const readonlyFill = blend(rgb(roles.surfaceContainer), surface, opacity);
  ratio('minimumText', 4.5, blend(rgb(roles.onSurface), readonlyFill, opacity), readonlyFill, 'read-only value');
  await readonly.hover();
  assert.equal(await style(readonly, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} read-only hover`);
  await leave();
  await readonly.focus();
  await page.keyboard.type('x');
  assert.equal(await readonly.inputValue(), 'Read-only value', `${id} read-only typing`);

  const select = control('select');
  assert.notEqual(await style(select, 'color'), rgb(roles.onSurface), `${id} select placeholder must differ from a value`);
  assert.equal(await style(control('select-filled'), 'color'), rgb(roles.onSurface), `${id} select value`);
  assert.equal(await select.locator('option').first().evaluate((element) => getComputedStyle(element).color), rgb(roles.onSurface), `${id} option color`);
  const chevron = select.locator('xpath=following-sibling::*[1]');
  assert.equal(await style(chevron, 'width'), '16px');
  assert.equal(await style(chevron, 'pointerEvents'), 'none');
  await tabInto(select);
  await focusRing(select, 'select');
  await page.keyboard.press('ArrowDown');
  assert.equal(await select.inputValue(), 'a', `${id} select keyboard`);
  await select.selectOption('');

  const checkbox = control('checkbox');
  const box = sibling(checkbox);
  assert.equal(await style(box, 'width'), '20px');
  assert.equal(await style(box, 'borderTopLeftRadius'), '5px');
  assert.deepEqual(await checkbox.evaluate((element) => { const { width, height } = element.getBoundingClientRect(); return [width, height]; }), [44, 44], `${id} checkbox target`);
  assert.equal(await style(box, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} checkbox rest`);
  assert.equal(await style(box, 'borderTopColor'), rgb(roles.outline), `${id} checkbox border`);
  await checkbox.hover();
  assert.equal(await style(box, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} checkbox hover`);
  await pressPointer(page);
  assert.equal(await style(box, 'backgroundColor'), rgb(roles.surfaceContainerPressed), `${id} checkbox pressed`);
  await leave();
  assert.equal(await checkbox.isChecked(), true, `${id} checkbox pointer toggle`);
  await checkbox.locator('xpath=ancestor::label').getByText('Accept terms').click();
  assert.equal(await checkbox.isChecked(), false, `${id} checkbox label toggle`);
  await leave();
  await tabInto(checkbox);
  await focusRing(checkbox, 'checkbox');
  assert.equal(await style(checkbox, 'borderTopLeftRadius'), '10px');
  await page.keyboard.press('Space');
  assert.equal(await checkbox.isChecked(), true, `${id} checkbox Space`);
  await page.keyboard.press('Space');
  assert.equal(await checkbox.isChecked(), false, `${id} checkbox Space off`);

  const checked = control('checkbox-checked');
  const checkedBox = sibling(checked);
  assert.equal(await style(checkedBox, 'backgroundColor'), rgb(roles.actionPrimary), `${id} checkbox checked`);
  assert.equal(await style(checkedBox.locator('svg').first(), 'display'), 'block', `${id} check mark`);
  assert.equal(await style(checkedBox.locator('svg').first(), 'color'), rgb(roles.onActionPrimary), `${id} check mark color`);
  await checked.hover();
  assert.equal(await style(checkedBox, 'backgroundColor'), rgb(roles.actionPrimaryHover), `${id} checkbox checked hover`);
  await pressPointer(page);
  assert.equal(await style(checkedBox, 'backgroundColor'), rgb(roles.actionPrimaryPressed), `${id} checkbox checked pressed`);
  await leave();
  await checked.check();
  await leave();
  for (const fill of ['actionPrimary', 'actionPrimaryHover', 'actionPrimaryPressed']) {
    ratio('minimumBoundary', 3, rgb(roles.onActionPrimary), rgb(roles[fill]), `mark on ${fill}`);
    ratio('minimumBoundary', 3, rgb(roles[fill]), surface, `${fill} control boundary`);
  }

  const mixed = control('checkbox-mixed');
  assert.equal(await mixed.evaluate((element) => element.indeterminate), true, `${id} mixed property`);
  assert.equal(await style(sibling(mixed).locator('svg').last(), 'display'), 'block', `${id} mixed mark`);
  assert.equal(await style(sibling(mixed).locator('svg').first(), 'display'), 'none', `${id} mixed hides the check`);
  await mixed.focus();
  await page.keyboard.press('Space');
  assert.equal(await mixed.evaluate((element) => element.indeterminate), true, `${id} mixed survives activation`);
  await page.keyboard.press('Space');

  assert.equal(await style(sibling(control('checkbox-invalid')), 'borderTopColor'), rgb(roles.error), `${id} checkbox invalid`);
  const invalidChecked = sibling(control('checkbox-invalid-checked'));
  assert.equal(await style(invalidChecked, 'backgroundColor'), rgb(roles.error), `${id} checkbox invalid checked`);
  assert.equal(await style(invalidChecked.locator('svg').first(), 'color'), rgb(roles.onError), `${id} checkbox invalid mark`);
  ratio('minimumBoundary', 3, rgb(roles.onError), rgb(roles.error), 'invalid mark');

  const disabled = control('checkbox-disabled');
  assert.equal(await style(sibling(disabled), 'opacity'), geometry.checkbox.disabledOpacity, `${id} checkbox disabled`);
  await disabled.click({ force: true });
  assert.equal(await disabled.isChecked(), true, `${id} checkbox disabled click`);
  report.controls += 6;

  const toggle = control('switch');
  const track = sibling(toggle);
  const thumb = track.locator('span');
  assert.equal(await toggle.getAttribute('role'), 'switch');
  assert.ok(await page.getByRole('switch', { name: 'Alerts' }).count() > 0, `${id} switch name`);
  assert.deepEqual(await toggle.evaluate((element) => { const { width, height } = element.getBoundingClientRect(); return [width, height]; }), [44, 44], `${id} switch target`);
  assert.equal(await style(track, 'width'), '44px');
  assert.equal(await style(track, 'height'), '26px');
  assert.equal(await style(thumb, 'width'), '18px');
  assert.equal(await style(track, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} switch off`);
  assert.equal(await style(track, 'outlineColor'), rgb(roles.outline), `${id} switch outline`);
  assert.equal(await style(thumb, 'backgroundColor'), rgb(roles.onSurface), `${id} switch thumb off`);
  assert.equal(await style(thumb, 'left'), '5px', `${id} switch thumb off position`);
  ratio('minimumBoundary', 3, rgb(roles.onSurface), rgb(roles.surfaceContainer), 'switch thumb off');
  ratio('minimumBoundary', 3, rgb(roles.outline), surface, 'switch outline');
  await toggle.hover();
  assert.equal(await style(track, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} switch hover`);
  await leave();
  await tabInto(toggle);
  await focusRing(toggle, 'switch');
  assert.equal(await style(toggle, 'borderTopLeftRadius'), '12px');
  await page.keyboard.press('Space');
  assert.equal(await toggle.isChecked(), true, `${id} switch Space`);
  assert.equal(await style(track, 'backgroundColor'), rgb(roles.actionPrimary), `${id} switch on`);
  assert.equal(await style(thumb, 'backgroundColor'), rgb(roles.onActionPrimary), `${id} switch thumb on`);
  assert.equal(await style(thumb, 'left'), '22px', `${id} switch thumb on position`);
  ratio('minimumBoundary', 3, rgb(roles.onActionPrimary), rgb(roles.actionPrimary), 'switch thumb on');
  await page.keyboard.press('Space');
  assert.equal(await toggle.isChecked(), false, `${id} switch Space off`);
  await toggle.locator('xpath=ancestor::label').getByText('Alerts').click();
  assert.equal(await toggle.isChecked(), true, `${id} switch label`);
  await toggle.locator('xpath=ancestor::label').getByText('Alerts').click();
  await leave();

  const on = control('switch-on');
  await on.hover();
  assert.equal(await style(sibling(on), 'backgroundColor'), rgb(roles.actionPrimaryHover), `${id} switch on hover`);
  await leave();
  const locked = control('switch-disabled');
  assert.equal(await style(sibling(locked), 'opacity'), geometry.switch.disabledOpacity, `${id} switch disabled`);
  await locked.click({ force: true });
  assert.equal(await locked.isChecked(), true, `${id} switch disabled click`);
  report.controls += 5;
}

async function certifyDisplay(page, id, roles, geometry, report) {
  const part = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property) => locator.evaluate((element, key) => getComputedStyle(element)[key], property);
  const surface = rgb(roles.surface);
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };
  const leave = async () => {
    await page.mouse.up();
    await page.mouse.move(0, 0);
  };
  const focusRing = async (locator, label, color = rgb(roles.focusRing)) => {
    assert.equal(await style(locator, 'outlineStyle'), 'solid', `${id} ${label} focus style`);
    assert.equal(await style(locator, 'outlineWidth'), '2px', `${id} ${label} focus width`);
    assert.equal(await style(locator, 'outlineOffset'), '-2px', `${id} ${label} focus offset`);
    assert.equal(await style(locator, 'outlineColor'), color, `${id} ${label} focus color`);
  };
  const isActive = (locator) => locator.evaluate((element) => document.activeElement === element);
  const tabInto = async (locator) => {
    await locator.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await isActive(locator), true, `${id} tab order`);
  };

  for (const [variant, fill] of [['default', 'surfaceContainer'], ['outlined', 'surface'], ['elevated', 'surfaceContainer']]) {
    const card = part(`card-${variant}`);
    assert.equal(await style(card, 'backgroundColor'), rgb(roles[fill]), `${id} card ${variant}`);
    assert.equal(await style(card, 'borderTopLeftRadius'), '14px');
    assert.equal(await style(card, 'paddingTop'), '20px');
    assert.equal(await style(card, 'rowGap'), '12px');
    assert.equal(await card.getAttribute('role'), null, `${id} static card role`);
    assert.equal(await card.evaluate((element) => element.tabIndex), -1, `${id} static card must not be focusable`);
    await card.hover();
    assert.equal(await style(card, 'backgroundColor'), rgb(roles[fill]), `${id} static card hover`);
    await leave();
    const opacity = Number(geometry.card.bodyOpacity);
    ratio('minimumText', 4.5, blend(rgb(roles.onSurface), rgb(roles[fill]), opacity), rgb(roles[fill]), `card body on ${fill}`);
    ratio('minimumText', 4.5, rgb(roles.actionPrimary), rgb(roles[fill]), `card footer on ${fill}`);
    report.display += 1;
  }
  assert.equal(await style(part('card-outlined'), 'borderTopColor'), rgb(roles.outline), `${id} card border`);
  assert.notEqual(await style(part('card-elevated'), 'boxShadow'), 'none', `${id} card shadow`);
  assert.equal(await style(part('card-default'), 'boxShadow'), 'none', `${id} default card shadow`);
  assert.equal(await style(part('card-default').locator('> div').last(), 'color'), rgb(roles.actionPrimary), `${id} card footer`);

  const action = part('card-button');
  assert.equal(await action.evaluate((element) => element.tagName), 'BUTTON');
  assert.equal(await action.getAttribute('type'), 'button');
  assert.equal(await page.getByTestId(id).getByRole('button', { name: 'Open Body Footer' }).count(), 1, `${id} interactive card name`);
  assert.equal(await style(action, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} interactive rest`);
  assert.equal(await style(action, 'borderTopColor'), rgb(roles.outline));
  await action.hover();
  assert.equal(await style(action, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} interactive hover`);
  await leave();
  ratio('minimumText', 4.5, rgb(roles.actionPrimary), rgb(roles.surfaceContainerHover), 'card footer on hover');
  await tabInto(action);
  await focusRing(action, 'card');
  const before = Number(await action.getAttribute('data-count'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  assert.equal(Number(await action.getAttribute('data-count')), before + 2, `${id} card keyboard`);
  const locked = part('card-disabled');
  assert.equal(await locked.isDisabled(), true);
  assert.equal(await style(locked, 'backgroundColor'), rgb(roles.disabled), `${id} card disabled`);
  assert.equal(await style(locked, 'opacity'), geometry.card.disabledOpacity);
  const count = await locked.getAttribute('data-count');
  await locked.click({ force: true });
  assert.equal(await locked.getAttribute('data-count'), count, `${id} card disabled click`);
  const link = part('card-link');
  assert.equal(await link.evaluate((element) => element.tagName), 'A');
  assert.equal(await link.getAttribute('href'), '#card');
  assert.equal(await style(link, 'textDecorationLine'), 'none');
  await link.focus();
  report.display += 3;

  for (const [tone, fill, on, accent, border] of [
    ['neutral', 'surfaceContainer', 'onSurface', 'onSurface', 'outline'],
    ['primary', 'actionPrimary', 'onActionPrimary', 'actionPrimary', 'actionPrimary'],
    ['success', 'success', 'onSuccess', 'success', 'success'],
    ['warning', 'warning', 'onWarning', 'warning', 'warning'],
    ['error', 'error', 'onError', 'error', 'error'],
    ['info', 'info', 'onInfo', 'info', 'info'],
  ]) {
    const solid = part(`badge-${tone}-solid`);
    assert.equal(await style(solid, 'backgroundColor'), rgb(roles[fill]), `${id} ${tone} solid fill`);
    assert.equal(await style(solid, 'color'), rgb(roles[on]), `${id} ${tone} solid text`);
    ratio('minimumText', 4.5, rgb(roles[on]), rgb(roles[fill]), `${tone} solid badge`);
    for (const variant of ['subtle', 'outline']) {
      const badge = part(`badge-${tone}-${variant}`);
      assert.equal(await style(badge, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} ${tone} ${variant} fill`);
      assert.equal(await style(badge, 'color'), rgb(roles[accent]), `${id} ${tone} ${variant} text`);
    }
    ratio('minimumText', 4.5, rgb(roles[accent]), rgb(roles.surfaceContainer), `${tone} subtle badge`);
    const outlined = part(`badge-${tone}-outline`);
    assert.equal(await style(outlined, 'borderTopColor'), rgb(roles[border]), `${id} ${tone} outline border`);
    assert.equal(await style(outlined, 'borderTopWidth'), '1px');
    ratio('minimumBoundary', 3, rgb(roles[border]), rgb(roles.surfaceContainer), `${tone} badge outline`);
    assert.equal(await solid.evaluate((element) => element.tabIndex), -1, `${id} badge must not be focusable`);
    report.display += 3;
  }

  const tabs = part('tabs');
  const tab = (root, name) => root.getByRole('tab', { name, exact: true });
  const panel = (root) => root.getByRole('tabpanel');
  assert.equal(await tabs.getByRole('tablist', { name: `${id} tabs` }).count(), 1, `${id} tablist name`);
  const one = tab(tabs, 'One');
  const three = tab(tabs, 'Three');
  const four = tab(tabs, 'Four');
  assert.equal(await one.getAttribute('aria-selected'), 'true');
  assert.equal(await style(one, 'color'), rgb(roles.actionPrimary), `${id} selected tab`);
  assert.equal(await style(one.locator('span').last(), 'backgroundColor'), rgb(roles.actionPrimary), `${id} indicator`);
  assert.equal(await style(one.locator('span').last(), 'height'), '3px');
  assert.equal(await style(one, 'height'), '44px');
  assert.equal(await style(three, 'color'), rgb(roles.onSurface), `${id} unselected tab`);
  ratio('minimumText', 4.5, rgb(roles.actionPrimary), surface, 'selected tab');
  assert.equal(await style(tabs, 'backgroundColor'), surface, `${id} tabs surface`);
  assert.equal(await style(panel(tabs), 'backgroundColor'), rgb(roles.surfaceContainer), `${id} panel`);
  assert.equal(await one.getAttribute('aria-controls'), await panel(tabs).getAttribute('id'), `${id} aria-controls`);
  assert.equal(await panel(tabs).getAttribute('aria-labelledby'), await one.getAttribute('id'), `${id} aria-labelledby`);
  await three.hover();
  assert.equal(await style(three, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} tab hover`);
  await leave();
  ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles.surfaceContainerHover), 'tab hover');
  assert.equal(await style(tab(tabs, 'Two'), 'opacity'), geometry.tabs.disabledOpacity, `${id} disabled tab`);
  assert.equal(await tab(tabs, 'Two').isDisabled(), true);

  await tabInto(one);
  await focusRing(one, 'tab');
  await page.keyboard.press('ArrowRight');
  assert.equal(await isActive(three), true, `${id} ArrowRight skips disabled`);
  assert.equal(await three.getAttribute('aria-selected'), 'true', `${id} automatic activation`);
  assert.match(await panel(tabs).textContent(), /Panel three/, `${id} panel follows`);
  assert.deepEqual(await tabs.getByRole('tab', { includeHidden: true }).evaluateAll((nodes) => nodes.map((node) => node.tabIndex)), [-1, -1, 0, -1], `${id} roving tabindex`);
  await page.keyboard.press('End');
  assert.equal(await isActive(four), true, `${id} End`);
  await page.keyboard.press('ArrowRight');
  assert.equal(await isActive(one), true, `${id} wrap`);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await isActive(four), true, `${id} wrap back`);
  await page.keyboard.press('Home');
  assert.equal(await isActive(one), true, `${id} Home`);
  await page.keyboard.press('Tab');
  assert.equal(await isActive(panel(tabs)), true, `${id} Tab reaches the panel`);
  await focusRing(panel(tabs), 'panel');

  const pill = part('tabs-pill');
  const pillOne = tab(pill, 'One');
  assert.equal(await style(pillOne, 'backgroundColor'), rgb(roles.surfaceContainer), `${id} pill selected`);
  assert.equal(await style(pillOne, 'color'), rgb(roles.actionPrimary), `${id} pill text`);
  assert.equal(await style(pillOne, 'borderTopLeftRadius'), '10px');
  assert.equal(await style(pillOne, 'height'), '36px');
  assert.equal(await pillOne.locator('span').count(), 1, `${id} pill has no indicator`);
  ratio('minimumText', 4.5, rgb(roles.actionPrimary), rgb(roles.surfaceContainer), 'pill tab');

  const manual = part('tabs-manual');
  const manualOne = tab(manual, 'One');
  const manualThree = tab(manual, 'Three');
  await manualOne.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await isActive(manualThree), true, `${id} manual focus`);
  assert.equal(await manualOne.getAttribute('aria-selected'), 'true', `${id} manual keeps selection`);
  await page.keyboard.press('Enter');
  assert.equal(await manualThree.getAttribute('aria-selected'), 'true', `${id} manual Enter`);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  assert.equal(await manualOne.getAttribute('aria-selected'), 'true', `${id} manual Space`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  assert.equal(await manualOne.getAttribute('tabindex'), '0', `${id} tab stop returns to the selected tab`);
  report.display += 4;

  const descriptionOpacity = Number(geometry.alert.descriptionOpacity);
  for (const [tone, fill, on, border] of [
    ['info', 'info', 'onInfo', 'info'],
    ['success', 'success', 'onSuccess', 'success'],
    ['warning', 'warning', 'onWarning', 'warning'],
    ['error', 'error', 'onError', 'error'],
    ['neutral', 'surfaceContainer', 'onSurface', 'outline'],
  ]) {
    for (const [variant, background, text] of [['soft', 'surfaceContainer', 'onSurface'], ['solid', fill, on], ['outline', 'surface', 'onSurface']]) {
      const alert = part(`alert-${tone}-${variant}`);
      const icon = alert.locator('> span').first();
      const [iconFill, iconText] = variant === 'solid' ? [on, fill] : [fill, on];
      assert.equal(await alert.getAttribute('role'), tone === 'error' ? 'alert' : 'status', `${id} ${tone} role`);
      assert.equal(await style(alert, 'backgroundColor'), rgb(roles[background]), `${id} ${tone} ${variant} fill`);
      assert.equal(await style(alert, 'color'), rgb(roles[text]), `${id} ${tone} ${variant} text`);
      assert.equal(await style(icon, 'backgroundColor'), rgb(roles[iconFill]), `${id} ${tone} ${variant} icon`);
      assert.equal(await style(icon, 'color'), rgb(roles[iconText]), `${id} ${tone} ${variant} glyph`);
      assert.equal(await icon.getAttribute('aria-hidden'), 'true');
      ratio('minimumText', 4.5, rgb(roles[text]), rgb(roles[background]), `${tone} ${variant} title`);
      ratio('minimumText', 4.5, blend(rgb(roles[text]), rgb(roles[background]), descriptionOpacity), rgb(roles[background]), `${tone} ${variant} description`);
      ratio('minimumBoundary', 3, rgb(roles[iconText]), rgb(roles[iconFill]), `${tone} ${variant} glyph`);
      report.display += 1;
    }
    const outlined = part(`alert-${tone}-outline`);
    assert.equal(await style(outlined, 'borderTopColor'), rgb(roles[border]), `${id} ${tone} border`);
    ratio('minimumBoundary', 3, rgb(roles[border]), surface, `${tone} alert border`);
  }
  const alert = part('alert-info-soft');
  assert.equal(await style(alert, 'borderTopLeftRadius'), '12px');
  assert.equal(await style(alert, 'paddingTop'), '16px');
  assert.equal(await style(alert.locator('> span').first(), 'width'), '26px');

  const dismissible = part('alert-dismiss');
  const close = dismissible.getByRole('button', { name: 'Close', exact: true });
  assert.equal(await style(close, 'width'), '32px', `${id} dismiss target`);
  assert.equal(await style(close, 'color'), rgb(roles.onWarning), `${id} dismiss color`);
  await tabInto(close);
  await focusRing(close, 'dismiss', rgb(roles.onWarning));
  ratio('minimumFocus', 3, rgb(roles.onWarning), rgb(roles.warning), 'dismiss focus on solid');
  await page.keyboard.press('Enter');
  assert.equal(await dismissible.count(), 0, `${id} dismiss removes the alert`);
  report.display += 1;
}

async function certifyOverlays(page, id, roles, geometry, report) {
  const part = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property, pseudo) => locator.evaluate((element, [key, target]) => getComputedStyle(element, target)[key], [property, pseudo]);
  const box = (locator) => locator.evaluate((element) => {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  });
  const isActive = (locator) => locator.evaluate((element) => document.activeElement === element);
  const onTop = (locator) => locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return element === hit || element.contains(hit);
  });
  const topLayer = (locator) => locator.evaluate((element) => element.matches(':modal, :popover-open'));
  const rootOverflow = () => page.evaluate(() => document.documentElement.style.overflow);
  const fill = rgb(roles.surfaceContainer);
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };
  const leave = async () => {
    await page.mouse.up();
    await page.mouse.move(0, 0);
  };
  const press = async (locator, key = 'Enter') => {
    await locator.focus();
    await page.keyboard.press(key);
  };
  const surface = async (locator, label, radius) => {
    assert.equal(await style(locator, 'backgroundColor'), fill, `${id} ${label} fill`);
    assert.equal(await style(locator, 'color'), rgb(roles.onSurface), `${id} ${label} text`);
    assert.equal(await style(locator, 'borderTopColor'), rgb(roles.outline), `${id} ${label} border`);
    assert.equal(await style(locator, 'borderTopWidth'), '1px', `${id} ${label} border width`);
    assert.equal(await style(locator, 'borderTopLeftRadius'), radius, `${id} ${label} radius`);
    assert.equal(await topLayer(locator), true, `${id} ${label} top layer`);
  };
  const ring = async (locator, label) => {
    assert.equal(await style(locator, 'outlineStyle'), 'solid', `${id} ${label} focus style`);
    assert.equal(await style(locator, 'outlineWidth'), '2px', `${id} ${label} focus width`);
    assert.equal(await style(locator, 'outlineColor'), rgb(roles.focusRing), `${id} ${label} focus color`);
  };

  ratio('minimumText', 4.5, rgb(roles.onSurface), fill, 'overlay text');
  ratio('minimumBoundary', 3, rgb(roles.outline), fill, 'overlay border');
  ratio('minimumFocus', 3, rgb(roles.focusRing), fill, 'overlay focus');

  const opener = part('dialog-open');
  const dialog = part('dialog');
  assert.equal(await dialog.isVisible(), false, `${id} dialog starts closed`);
  await press(opener);
  await dialog.waitFor();
  await surface(dialog, 'dialog', '12px');
  assert.equal(await page.getByTestId(id).getByRole('dialog', { name: `Dialog ${id}-dialog` }).count(), 1, `${id} dialog name`);
  assert.equal(await dialog.getAttribute('aria-modal'), 'true');
  assert.equal(await style(dialog, 'width'), '445px', `${id} dialog width`);
  assert.equal(await style(dialog, 'paddingTop'), '19px');
  assert.equal(await style(dialog, 'paddingLeft'), '20px');
  assert.equal(await style(dialog, 'paddingBottom'), '15px');
  assert.equal(await style(dialog, 'rowGap'), '12px');
  const backdrop = await style(dialog, 'backgroundColor', '::backdrop');
  assert.ok(Math.abs(Number(backdrop.match(/[\d.]+(?=\)$)/)?.[0]) - Number(geometry.dialog.backdropOpacity)) < 0.01, `${id} backdrop ${backdrop}`);
  const heading = dialog.getByRole('heading', { level: 2 });
  assert.equal(await style(heading, 'fontSize'), '18px', `${id} dialog title`);
  assert.equal(await style(heading, 'fontWeight'), '700');
  const opacity = Number(geometry.dialog.descriptionOpacity);
  ratio('minimumText', 4.5, blend(rgb(roles.onSurface), fill, opacity), fill, 'dialog description');
  assert.equal(await rootOverflow(), 'hidden', `${id} scroll lock`);
  const cancel = part('cancel');
  const proceed = part('continue');
  assert.equal(await isActive(cancel), true, `${id} dialog initial focus`);
  assert.equal(await style(dialog.locator('> div').last(), 'columnGap'), '9px', `${id} dialog footer gap`);
  await page.keyboard.press('Tab');
  assert.equal(await isActive(proceed), true, `${id} dialog tab`);
  await page.keyboard.press('Tab');
  assert.equal(await isActive(cancel), true, `${id} dialog tab wraps`);
  await page.keyboard.press('Shift+Tab');
  assert.equal(await isActive(proceed), true, `${id} dialog shift tab wraps`);
  assert.equal(await opener.evaluate((element) => element.closest('[inert]') !== null || !element.checkVisibility() || document.elementFromPoint(element.getBoundingClientRect().left + 1, element.getBoundingClientRect().top + 1) !== element), true, `${id} page behind the modal is unreachable`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await isActive(opener), true, `${id} dialog restores focus`);
  assert.equal(await rootOverflow(), '', `${id} scroll unlock`);
  report.overlays += 4;

  const plain = part('dialog-plain');
  await press(part('dialog-plain-open'));
  await plain.waitFor();
  assert.equal(await isActive(plain), true, `${id} dialog without controls takes focus`);
  await ring(plain, 'dialog');
  await page.keyboard.press('Tab');
  assert.equal(await isActive(plain), true, `${id} dialog without controls keeps focus`);
  await page.keyboard.press('Escape');
  await plain.waitFor({ state: 'hidden' });

  const locked = part('dialog-locked');
  await press(part('dialog-locked-open'));
  await locked.waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(await locked.isVisible(), true, `${id} locked dialog ignores Escape`);
  assert.equal(await topLayer(locked), true, `${id} locked dialog stays modal`);
  await locked.evaluate((element) => element.close());
  await locked.waitFor({ state: 'hidden' });

  const scroller = part('dialog-scroll');
  await press(part('dialog-scroll-open'));
  await scroller.waitFor();
  const scrollBox = await box(scroller);
  const viewport = page.viewportSize();
  assert.ok(scrollBox.bottom <= viewport.height - 16 && scrollBox.top >= 16, `${id} long dialog stays inside the viewport`);
  const body = scroller.locator('> div').first();
  assert.equal(await body.evaluate((element) => element.scrollHeight > element.clientHeight), true, `${id} dialog body scrolls`);
  assert.equal(await body.getAttribute('tabindex'), '0', `${id} scrollable body is keyboard reachable`);
  const done = scroller.getByRole('button', { name: 'Done' });
  assert.equal(await onTop(done), true, `${id} footer stays operable`);
  await page.keyboard.press('Escape');
  await scroller.waitFor({ state: 'hidden' });

  const nested = part('dialog-nested');
  const inner = part('nested');
  await press(part('dialog-nested-open'));
  await nested.waitFor();
  await press(part('nested-trigger'));
  await inner.waitFor();
  assert.equal(await onTop(inner), true, `${id} popover above its dialog`);
  await page.keyboard.press('Escape');
  await inner.waitFor({ state: 'hidden' });
  assert.equal(await nested.isVisible(), true, `${id} Escape closes only the top layer`);
  assert.equal(await isActive(part('nested-trigger')), true, `${id} nested focus`);
  await page.keyboard.press('Escape');
  await nested.waitFor({ state: 'hidden' });
  report.overlays += 4;

  for (const placement of ['top', 'bottom', 'left', 'right']) {
    const trigger = part(`tip-${placement}-trigger`);
    const tip = part(`tip-${placement}`);
    assert.equal(await trigger.getAttribute('aria-describedby'), await tip.getAttribute('id'), `${id} tooltip description`);
    await trigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - window.innerHeight / 2));
    await trigger.hover();
    await tip.waitFor();
    await surface(tip, `tooltip ${placement}`, '8px');
    assert.equal(await tip.getAttribute('role'), 'tooltip');
    assert.equal(await tip.getAttribute('data-placement'), placement, `${id} tooltip side`);
    assert.equal(await style(tip, 'fontSize'), '12px');
    assert.equal(await style(tip, 'fontWeight'), '500');
    assert.equal(await style(tip, 'paddingLeft'), '12px');
    assert.equal(await style(tip, 'paddingTop'), '11px');
    assert.equal(await tip.locator('a, button, input, select, textarea').count(), 0, `${id} tooltip stays non-interactive`);
    assert.equal(await onTop(tip), true, `${id} tooltip ${placement} escapes overflow hidden`);
    const anchorBox = await box(trigger);
    const tipBox = await box(tip);
    const gaps = { top: anchorBox.top - tipBox.bottom, bottom: tipBox.top - anchorBox.bottom, left: anchorBox.left - tipBox.right, right: tipBox.left - anchorBox.right };
    assert.ok(Math.abs(gaps[placement] - 14) < 1, `${id} tooltip ${placement} offset ${gaps[placement]}`);
    const arrow = tip.locator('svg');
    assert.equal(await style(arrow, 'fill'), fill, `${id} tooltip arrow fill`);
    assert.equal(await style(arrow, 'stroke'), rgb(roles.outline), `${id} tooltip arrow stroke`);
    const arrowBox = await box(arrow);
    const center = (value) => (['top', 'bottom'].includes(placement) ? (value.left + value.right) / 2 : (value.top + value.bottom) / 2);
    assert.ok(Math.abs(center(arrowBox) - center(anchorBox)) < 2, `${id} tooltip ${placement} arrow points at the anchor`);
    const edge = { top: arrowBox.top - tipBox.bottom, bottom: tipBox.top - arrowBox.bottom, left: arrowBox.left - tipBox.right, right: tipBox.left - arrowBox.right };
    assert.ok(Math.abs(edge[placement]) <= 2, `${id} tooltip ${placement} arrow touches the surface ${edge[placement]}`);
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'hidden' });
    await leave();
    report.overlays += 1;
  }

  if (id === 'default') {
    const early = part('tip-left');
    await early.evaluate((element) => {
      const observer = new MutationObserver(() => {
        if (element.dataset.state !== 'open') return;
        observer.disconnect();
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      observer.observe(element, { attributes: true, attributeFilter: ['data-state'] });
    });
    await part('tip-left-trigger').hover();
    await page.waitForTimeout(300);
    assert.equal(await early.getAttribute('data-state'), 'closed', 'Escape works from the moment an overlay opens');
    await leave();
    report.overlays += 1;
  }

  const tipTrigger = part('tip-top-trigger');
  const tip = part('tip-top');
  await press(part('tip-bottom-trigger'), 'Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await isActive(tipTrigger), true, `${id} tooltip tab target`);
  await tip.waitFor();
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  assert.equal(await isActive(tipTrigger), true, `${id} tooltip Escape keeps focus`);
  await page.keyboard.press('Tab');
  await part('tip-bottom').waitFor();
  await page.keyboard.press('Tab');
  await part('tip-bottom').waitFor({ state: 'hidden' });
  await part('tip-bottom-trigger').focus();
  await page.keyboard.press('Shift+Tab');
  await tip.waitFor();
  await tipTrigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - window.innerHeight / 2));
  await page.waitForFunction((target) => document.querySelector(`[data-testid="${target}"]`).dataset.placement === 'top', `${id}-tip-top`);
  await tipTrigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 4));
  await page.waitForFunction((target) => document.querySelector(`[data-testid="${target}"]`).dataset.placement === 'bottom', `${id}-tip-top`);
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  report.overlays += 2;

  const popTrigger = part('popover-trigger');
  const popover = part('popover');
  const field = part('popover-field');
  await popTrigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 120));
  assert.equal(await popTrigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await popTrigger.getAttribute('aria-haspopup'), 'dialog');
  await press(popTrigger);
  await popover.waitFor();
  await surface(popover, 'popover', '12px');
  assert.equal(await popTrigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await popover.getAttribute('aria-modal'), null, `${id} popover is nonmodal`);
  assert.equal(await page.getByTestId(id).getByRole('dialog', { name: `Popover ${id}` }).count(), 1, `${id} popover name`);
  assert.equal(await style(popover, 'width'), '250px');
  assert.equal(await style(popover, 'paddingTop'), '15px');
  assert.equal(await style(popover, 'paddingLeft'), '16px');
  assert.equal(await style(popover, 'rowGap'), '12px');
  assert.equal(await style(popover.locator('> div').first(), 'fontSize'), '15px');
  assert.equal(await style(popover.locator('> div').nth(1), 'opacity'), geometry.popover.separatorOpacity);
  ratio('minimumText', 4.5, blend(rgb(roles.onSurface), fill, Number(geometry.popover.descriptionOpacity)), fill, 'popover description');
  assert.equal(await isActive(field), true, `${id} popover moves focus to its control`);
  assert.equal(await onTop(popover), true, `${id} popover escapes overflow hidden`);
  const triggerBox = await box(popTrigger);
  const popBox = await box(popover);
  assert.ok(Math.abs(popBox.top - triggerBox.bottom - 10) < 1, `${id} popover offset`);
  assert.ok(Math.abs(popBox.left - triggerBox.left) < 1, `${id} popover start alignment`);
  assert.equal(await rootOverflow(), '', `${id} popover keeps page scroll`);
  await page.keyboard.press('Escape');
  await popover.waitFor({ state: 'hidden' });
  assert.equal(await isActive(popTrigger), true, `${id} popover restores focus`);
  await press(popTrigger);
  await popover.waitFor();
  await press(popTrigger, 'Enter');
  await popover.waitFor({ state: 'hidden' });
  await press(popTrigger);
  await popover.waitFor();
  await page.mouse.click(2, 2);
  await popover.waitFor({ state: 'hidden' });
  await press(popTrigger);
  await popover.waitFor();
  await page.keyboard.press('Tab');
  await popover.waitFor({ state: 'hidden' });
  await popTrigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().bottom - window.innerHeight + 4));
  await press(popTrigger);
  await popover.waitFor();
  assert.equal(await popover.getAttribute('data-placement'), 'top', `${id} popover flips at the viewport edge`);
  await page.keyboard.press('Escape');
  await popover.waitFor({ state: 'hidden' });
  const anchored = part('anchored');
  await press(part('anchored-open'));
  await anchored.waitFor();
  assert.ok(Math.abs((await box(anchored)).left - (await box(part('anchored-open'))).left) < 1 || (await anchored.getAttribute('data-placement')) !== 'bottom', `${id} anchorRef positions the popover`);
  await page.keyboard.press('Escape');
  await anchored.waitFor({ state: 'hidden' });
  report.overlays += 5;

  const menuTrigger = part('menu-trigger');
  const menu = part('menu');
  const item = (name) => menu.getByRole('menuitem', { name, exact: true });
  const result = part('menu-result');
  await menuTrigger.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().top - 120));
  assert.equal(await menuTrigger.getAttribute('aria-haspopup'), 'menu');
  await press(menuTrigger, 'ArrowDown');
  await menu.waitFor();
  await surface(menu, 'menu', '12px');
  assert.equal(await page.getByTestId(id).getByRole('menu', { name: 'Menu' }).count(), 1, `${id} menu name`);
  assert.equal(await menuTrigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await style(menu, 'width'), '232px');
  assert.equal(await style(menu, 'paddingTop'), '8px');
  assert.equal(await style(menu, 'paddingLeft'), '7px');
  assert.equal(await style(menu, 'rowGap'), '4px');
  assert.equal(await onTop(menu), true, `${id} menu escapes overflow hidden`);
  const edit = item('Edit');
  const destroy = item('Delete');
  assert.equal(await isActive(edit), true, `${id} menu first item`);
  assert.equal(await style(edit, 'height'), '38px');
  assert.equal(await style(edit, 'borderTopLeftRadius'), '7px');
  assert.equal(await style(edit, 'fontSize'), '12px');
  assert.equal(await style(edit, 'fontWeight'), '500');
  assert.equal(await style(edit, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} highlighted item`);
  await ring(edit, 'menu item');
  ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles.surfaceContainerHover), 'highlighted item');
  ratio('minimumFocus', 3, rgb(roles.focusRing), rgb(roles.surfaceContainerHover), 'menu item focus');
  const separator = menu.getByRole('separator');
  assert.equal(await separator.evaluate((element) => element.tabIndex), -1, `${id} separator is not focusable`);
  assert.equal(await style(separator, 'opacity'), geometry.menu.separatorOpacity);
  assert.equal(await style(destroy, 'color'), rgb(roles.error), `${id} destructive item`);
  ratio('minimumText', 4.5, rgb(roles.error), fill, 'destructive item');
  ratio('minimumText', 4.5, rgb(roles.error), rgb(roles.surfaceContainerHover), 'destructive item highlighted');
  const archive = item('Archive unavailable');
  assert.equal(await archive.isDisabled(), true);
  assert.equal(await style(archive, 'opacity'), geometry.menu.disabledOpacity, `${id} disabled item`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await isActive(destroy), true, `${id} menu skips disabled`);
  await page.keyboard.press('ArrowDown');
  assert.equal(await isActive(edit), true, `${id} menu wraps`);
  await page.keyboard.press('End');
  assert.equal(await isActive(destroy), true, `${id} menu End`);
  await page.keyboard.press('Home');
  assert.equal(await isActive(edit), true, `${id} menu Home`);
  await page.keyboard.type('du');
  assert.equal(await isActive(item('Duplicate')), true, `${id} menu typeahead`);
  await page.waitForTimeout(550);
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await result.textContent(), 'duplicate', `${id} menu Enter`);
  assert.equal(await isActive(menuTrigger), true, `${id} menu restores focus`);
  await page.keyboard.press('ArrowUp');
  await menu.waitFor();
  assert.equal(await isActive(destroy), true, `${id} menu opens at the last item`);
  await page.keyboard.press('Space');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await result.textContent(), 'delete', `${id} menu Space`);
  await page.keyboard.press('Enter');
  await menu.waitFor();
  assert.equal(await isActive(edit), true, `${id} keyboard click opens at the first item`);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  assert.equal(await isActive(menuTrigger), true, `${id} menu Escape`);
  await menuTrigger.click();
  await menu.waitFor();
  assert.equal(await isActive(menu), true, `${id} pointer open focuses the menu`);
  await edit.hover();
  assert.equal(await style(edit, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} hover highlights`);
  assert.equal(await style(edit, 'outlineStyle'), 'none', `${id} hover is not keyboard focus`);
  await archive.click({ force: true });
  assert.equal(await menu.isVisible(), true, `${id} disabled item keeps the menu open`);
  assert.equal(await result.textContent(), 'delete', `${id} disabled item does not activate`);
  await page.mouse.click(2, 2);
  await menu.waitFor({ state: 'hidden' });
  await press(menuTrigger, 'ArrowDown');
  await menu.waitFor();
  await page.keyboard.press('Tab');
  await menu.waitFor({ state: 'hidden' });
  report.overlays += 6;

  const flowTrigger = part('flow-trigger');
  const flow = part('flow');
  const confirm = part('flow-dialog');
  await press(flowTrigger, 'ArrowDown');
  await flow.waitFor();
  await page.keyboard.press('Enter');
  await confirm.waitFor();
  assert.equal(await flow.isVisible(), false, `${id} menu closes before the dialog`);
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'hidden' });
  assert.equal(await isActive(flowTrigger), true, `${id} focus returns through dialog and menu`);
  report.overlays += 1;
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function certifyStatus(page, id, roles, geometry, report) {
  const part = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property, pseudo) => locator.evaluate((element, [key, target]) => getComputedStyle(element, target)[key], [property, pseudo]);
  const isActive = (locator) => locator.evaluate((element) => document.activeElement === element);
  const box = (locator) => locator.evaluate((element) => {
    const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
    return { left, top, right, bottom, width, height };
  });
  const surface = rgb(roles.surface);
  const container = rgb(roles.surfaceContainer);
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };

  for (const [status, role] of [['normal', 'actionPrimary'], ['success', 'success'], ['error', 'error']]) {
    const bar = part(`progress-${status}`);
    const track = bar.locator('> div').last();
    const fill = track.locator('> div');
    assert.equal(await bar.getAttribute('role'), 'progressbar');
    assert.equal(await page.getByTestId(id).getByRole('progressbar', { name: `Progress ${status}` }).count(), 1, `${id} progress name`);
    assert.equal(await bar.getAttribute('aria-valuenow'), '68');
    assert.equal(await bar.getAttribute('aria-valuemin'), '0');
    assert.equal(await bar.getAttribute('aria-valuemax'), '100');
    assert.equal(await style(fill, 'backgroundColor'), rgb(roles[role]), `${id} progress ${status} fill`);
    assert.equal(await style(track, 'backgroundColor'), container, `${id} progress track`);
    assert.equal(await style(track, 'height'), '8px');
    assert.equal(await style(track, 'borderTopLeftRadius'), '4px');
    const [trackBox, fillBox] = [await box(track), await box(fill)];
    assert.ok(Math.abs(fillBox.width / trackBox.width - 0.68) < 0.01, `${id} progress ${status} width`);
    ratio('minimumBoundary', 3, rgb(roles[role]), container, `progress ${status} fill`);
    report.status += 1;
  }
  const normal = part('progress-normal');
  assert.equal(await style(normal.locator('span').first(), 'fontSize'), '12px');
  assert.equal(await style(normal.locator('span').first(), 'color'), rgb(roles.onSurface), `${id} progress label`);
  assert.equal(await style(normal.locator('span').last(), 'fontSize'), '11px');
  ratio('minimumText', 4.5, blend(rgb(roles.onSurface), surface, Number(geometry.progress.valueOpacity)), surface, 'progress value');
  assert.equal(await style(part('ring').locator('span'), 'color'), rgb(roles.onSurface), `${id} ring value`);
  ratio('minimumText', 4.5, rgb(roles.onSurface), surface, 'ring value, which axe cannot measure over the SVG');
  const moving = part('progress-moving');
  assert.equal(await moving.getAttribute('aria-valuenow'), null, `${id} indeterminate has no value`);
  assert.equal(await moving.getAttribute('aria-valuemax'), null);
  assert.equal(await moving.locator('[class*="moving"]').evaluate((element) => getComputedStyle(element).animationName), 'none', `${id} reduced motion stops the bar`);
  const ring = part('ring');
  assert.equal(await style(ring, 'width'), '70px');
  assert.equal(await style(ring, 'height'), '70px');
  assert.equal(await style(ring.locator('circle').first(), 'stroke'), container, `${id} ring track`);
  assert.equal(await style(ring.locator('circle').last(), 'stroke'), rgb(roles.actionPrimary), `${id} ring arc`);
  assert.equal(await style(ring.locator('circle').last(), 'strokeWidth'), '7px');
  assert.equal(await ring.locator('circle').last().getAttribute('stroke-dasharray'), '68 100');
  assert.equal(await style(ring.locator('span'), 'fontSize'), '16px');
  assert.equal(await style(ring.locator('span'), 'fontWeight'), '700');
  assert.equal(await ring.locator('span').textContent(), '68%');
  assert.equal(await part('ring-moving').getAttribute('aria-valuenow'), null);
  assert.equal(await part('ring-moving').locator('[class*="spin"]').evaluate((element) => getComputedStyle(element).animationName), 'none', `${id} reduced motion stops the ring`);
  report.status += 2;

  for (const [shape, size, width, height, radius] of [
    ['text', 'sm', '140px', '10px', '5px'],
    ['text', 'md', '200px', '12px', '6px'],
    ['rectangle', 'sm', '145px', '64px', '9px'],
    ['rectangle', 'md', '220px', '94px', '9px'],
    ['circle', 'sm', '32px', '32px', '50%'],
    ['circle', 'md', '48px', '48px', '50%'],
  ]) {
    const skeleton = part(`skeleton-${shape}-${size}`);
    assert.equal(await style(skeleton, 'width'), width, `${id} skeleton ${shape} ${size} width`);
    assert.equal(await style(skeleton, 'height'), height, `${id} skeleton ${shape} ${size} height`);
    assert.equal(await style(skeleton, 'borderTopLeftRadius'), radius, `${id} skeleton ${shape} ${size} radius`);
    assert.equal(await style(skeleton, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} skeleton fill`);
    assert.equal(await skeleton.getAttribute('aria-hidden'), 'true');
    assert.equal(await skeleton.evaluate((element) => element.tabIndex), -1);
    report.status += 1;
  }
  assert.equal(await style(part('skeleton-pulse'), 'animationName'), 'none', `${id} reduced motion stops pulse`);
  assert.equal(await style(part('skeleton-wave'), 'animationName', '::after'), 'none', `${id} reduced motion stops wave`);

  for (const [tone, role] of [['neutral', 'onSurface'], ['info', 'info'], ['success', 'success'], ['warning', 'warning'], ['error', 'error']]) {
    for (const [density, width, height] of [['compact', '334px', '62px'], ['detailed', '384px', '88px']]) {
      const snack = part(`snack-${tone}-${density}`);
      assert.equal(await style(snack, 'backgroundColor'), container, `${id} snackbar fill`);
      assert.equal(await style(snack, 'color'), rgb(roles.onSurface));
      assert.equal(await style(snack, 'borderTopColor'), rgb(roles.outline));
      assert.equal(await style(snack, 'borderTopLeftRadius'), '12px');
      assert.equal(await style(snack, 'width'), width, `${id} snackbar ${density} width`);
      assert.equal(await style(snack, 'minHeight'), height, `${id} snackbar ${density} height`);
      assert.equal(await style(snack, 'paddingLeft'), '14px');
      assert.equal(await style(snack, 'paddingRight'), '12px');
      const indicator = snack.locator('> span').first();
      assert.equal(await style(indicator, 'backgroundColor'), rgb(roles[role]), `${id} snackbar ${tone} indicator`);
      assert.equal(await style(indicator, 'width'), '16px');
      assert.equal(await indicator.getAttribute('aria-hidden'), 'true');
      report.status += 1;
    }
    ratio('minimumBoundary', 3, rgb(roles[role]), container, `snackbar ${tone} indicator`);
  }
  const specimen = part('snack-info-detailed');
  assert.equal(await style(specimen.getByText('Notification'), 'fontSize'), '13px');
  assert.equal(await style(specimen.getByText('Notification'), 'fontWeight'), '700');
  assert.equal(await style(specimen.getByText('Additional context.'), 'fontSize'), '11px');
  ratio('minimumText', 4.5, blend(rgb(roles.onSurface), container, Number(geometry.snackbar.descriptionOpacity)), container, 'snackbar description');
  assert.equal(await style(specimen.getByRole('button', { name: 'Dismiss' }), 'width'), '32px', `${id} dismiss target`);

  const stack = part('stack');
  const timed = part('snack-timed');
  const failed = part('snack-error');
  assert.equal(await stack.evaluate((element) => element.matches(':popover-open')), true, `${id} stack top layer`);
  assert.equal(await stack.getAttribute('role'), 'region');
  assert.equal(await stack.getAttribute('aria-live'), 'polite', `${id} stack is a live region before any message`);

  await timed.focus();
  await page.keyboard.press('Enter');
  const toast = stack.locator('[data-tone="success"]');
  await toast.waitFor();
  assert.equal(await isActive(timed), true, `${id} snackbar must not steal focus`);
  assert.equal(await toast.getAttribute('role'), null, `${id} routine snackbar adds no second live region`);
  assert.equal(await style(toast, 'backgroundColor'), container, `${id} stack inherits its theme scope`);
  await toast.hover();
  await page.waitForTimeout(800);
  assert.equal(await toast.isVisible(), true, `${id} hover pauses the timer`);
  assert.equal(await toast.getAttribute('data-paused'), 'true');
  await page.mouse.move(0, 0);
  await toast.waitFor({ state: 'hidden', timeout: 2000 });

  await page.keyboard.press('Enter');
  await toast.waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const close = toast.getByRole('button', { name: 'Dismiss' });
  assert.equal(await isActive(close), true, `${id} dismiss is reachable with Tab`);
  await page.waitForTimeout(800);
  assert.equal(await toast.isVisible(), true, `${id} focus pauses the timer`);
  const focusStyle = await close.evaluate((element) => { const css = getComputedStyle(element); return [css.outlineStyle, css.outlineWidth, css.outlineColor]; });
  assert.deepEqual(focusStyle, ['solid', '2px', rgb(roles.focusRing)], `${id} dismiss focus`);
  await page.keyboard.press('Enter');
  await toast.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.activeElement !== document.body), true, `${id} closing keeps focus in the page`);

  await failed.focus();
  await page.keyboard.press('Enter');
  const alert = stack.getByRole('alert');
  await alert.waitFor();
  await timed.focus();
  await page.keyboard.press('Enter');
  await toast.waitFor();
  await page.waitForTimeout(800);
  if (id === 'default') await page.waitForTimeout(5300);
  assert.equal(await alert.isVisible(), true, `${id} errors stay until dismissed`);
  assert.equal(await toast.isVisible(), false, `${id} the timed one left on its own`);
  const [alertBox, viewport] = [await box(alert), await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: window.innerHeight }))];
  assert.ok(Math.abs(viewport.height - 16 - alertBox.bottom) < 1, `${id} stack bottom gutter`);
  assert.ok(Math.abs((alertBox.left + alertBox.right) / 2 - viewport.width / 2) < 1, `${id} stack centered`);
  assert.equal(await alert.evaluate((element) => { const { left, top, width, height } = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(left + width / 2, top + height / 2)); }), true, `${id} stack escapes overflow hidden`);
  await part('snack-place').focus();
  await page.keyboard.press('Enter');
  assert.ok(Math.abs(viewport.width - 16 - (await box(alert)).right) < 1, `${id} stack end gutter`);
  await alert.getByRole('button', { name: 'Dismiss' }).click();
  await alert.waitFor({ state: 'hidden' });
  report.status += 5;

  for (const [size, width, font] of [['sm', '32px', '11px'], ['md', '40px', '13px'], ['lg', '56px', '17px']]) {
    const initials = part(`avatar-${size}-initials`);
    assert.equal(await style(initials, 'width'), width, `${id} avatar ${size}`);
    assert.equal(await style(initials, 'height'), width);
    assert.equal(await style(initials, 'fontSize'), font);
    assert.equal(await style(initials, 'fontWeight'), '700');
    const inner = initials.locator('> span').first();
    assert.equal(await style(inner, 'backgroundColor'), rgb(roles.primaryContainer), `${id} avatar fill`);
    assert.equal(await style(inner, 'color'), rgb(roles.onPrimaryContainer), `${id} avatar text`);
    assert.equal(await style(inner, 'borderTopLeftRadius'), '50%');
    const image = part(`avatar-${size}-image`);
    await page.waitForFunction((target) => document.querySelector(`[data-testid="${target}"]`).dataset.content === 'image', `${id}-avatar-${size}-image`);
    assert.equal(await style(image.locator('img'), 'objectFit'), 'cover', `${id} avatar crop`);
    assert.equal(await style(image.locator('img'), 'opacity'), '1');
    assert.equal(await image.locator('img').getAttribute('alt'), '', `${id} inner image stays decorative`);
    assert.equal(await part(`avatar-${size}-fallback`).getAttribute('data-content'), 'fallback');
    assert.equal(await part(`avatar-${size}-fallback`).locator('svg').count(), 1);
    const broken = part(`avatar-${size}-broken`);
    await page.waitForFunction((target) => !document.querySelector(`[data-testid="${target}"] img`), `${id}-avatar-${size}-broken`);
    assert.equal(await broken.getAttribute('data-content'), 'initials', `${id} failed image shows initials`);
    await page.waitForFunction((target) => !document.querySelector(`[data-testid="${target}"] img`), `${id}-avatar-${size}-glyph`);
    assert.equal(await part(`avatar-${size}-glyph`).getAttribute('data-content'), 'fallback', `${id} failed image without initials shows the glyph`);
    report.status += 1;
  }
  ratio('minimumText', 4.5, rgb(roles.onPrimaryContainer), rgb(roles.primaryContainer), 'avatar initials');
  assert.equal(await page.getByTestId(id).getByRole('img', { name: 'Ada, Available' }).count(), 1, `${id} status is part of the name`);
  const dot = part('avatar-status').locator('[data-status]');
  assert.equal(await style(dot, 'backgroundColor'), rgb(roles.success), `${id} status dot`);
  assert.equal(await style(dot, 'width'), '11px');
  assert.equal(await style(dot, 'borderTopColor'), surface, `${id} status dot ring`);
  ratio('minimumBoundary', 3, rgb(roles.success), surface, 'status dot');
  assert.equal(await style(part('avatar-rounded').locator('> span').first(), 'borderTopLeftRadius'), '12px', `${id} rounded avatar`);
  assert.equal(await part('avatar-decorative').getAttribute('aria-hidden'), 'true', `${id} decorative avatar`);
  const group = part('avatar-group');
  assert.equal(await page.getByTestId(id).getByRole('group', { name: `${id} team` }).count(), 1, `${id} group name`);
  const members = group.locator('> *');
  assert.equal(await members.count(), 4, `${id} group collapses to max plus a count`);
  const [first, second] = [await box(members.nth(0)), await box(members.nth(1))];
  assert.ok(Math.abs(first.right - second.left - 14) < 1, `${id} group overlap`);
  assert.equal(await style(members.nth(1), 'outlineColor'), surface, `${id} group ring`);
  const count = group.getByRole('img', { name: '2 more' });
  assert.equal(await count.textContent(), '+2');
  assert.equal(await style(count, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} count fill`);
  assert.equal(await style(count, 'fontSize'), '14px');
  ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles.surfaceContainerHover), 'avatar count');
  report.status += 3;
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function certifyAdaptive(page, id, roles, geometry, report) {
  const part = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property) => locator.evaluate((element, key) => getComputedStyle(element)[key], property);
  const nav = geometry.navigationItem;
  const list = geometry.listItem;
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };
  const noOverflow = (locator, label) => locator.evaluate((element) => element.scrollWidth <= element.clientWidth + 1).then((ok) => assert.equal(ok, true, `${id} ${label} overflows`));
  const surface = rgb(roles.surface);

  // NavigationItemV2: sidebar layout, states and roles.
  const def = part('nav-default');
  assert.equal(await style(def, 'minHeight'), nav.heightHorizontal, `${id} nav height`);
  assert.equal(await style(def, 'borderTopLeftRadius'), nav.radius, `${id} nav radius`);
  assert.equal(await style(def, 'paddingLeft'), nav.paddingInline, `${id} nav padding`);
  assert.equal(await style(def, 'columnGap'), nav.gap, `${id} nav gap`);
  assert.equal(await style(def, 'fontSize'), nav.labelFontSize, `${id} nav label size`);
  assert.equal(await style(def, 'color'), rgb(roles.onSurface), `${id} nav color`);
  assert.equal(await def.locator('svg').evaluate((element) => getComputedStyle(element.parentElement).width), nav.iconSize, `${id} nav icon`);
  assert.equal(await def.getAttribute('aria-current'), null, `${id} nav default current`);
  ratio('minimumText', 4.5, rgb(roles.onSurface), surface, 'nav default text');
  await def.hover();
  assert.equal(await style(def, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} nav hover`);
  ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles.surfaceContainerHover), 'nav hover text');
  await page.mouse.down();
  assert.equal(await style(def, 'backgroundColor'), rgb(roles.surfaceContainerPressed), `${id} nav pressed`);
  await page.mouse.up();
  await page.mouse.move(0, 0);

  const active = part('nav-active');
  assert.equal(await active.getAttribute('aria-current'), 'page', `${id} nav active current`);
  assert.equal(await style(active, 'backgroundColor'), rgb(roles.primaryContainer), `${id} nav active fill`);
  assert.equal(await style(active, 'color'), rgb(roles.onPrimaryContainer), `${id} nav active text`);
  ratio('minimumText', 4.5, rgb(roles.onPrimaryContainer), rgb(roles.primaryContainer), 'nav active text');

  const disabled = part('nav-disabled');
  assert.equal(await disabled.getAttribute('aria-disabled'), 'true', `${id} nav disabled`);
  assert.equal(await disabled.getAttribute('href'), null, `${id} nav disabled link`);
  assert.equal(await style(disabled, 'opacity'), nav.disabledOpacity, `${id} nav disabled opacity`);
  assert.equal(await style(disabled, 'cursor'), 'not-allowed', `${id} nav disabled cursor`);

  // Playwright's WebKit never puts links in the Tab order (Safari default, Alt does not change it), so link
  // keyboard order and the focus ring reached by keyboard are certified in Chromium and Firefox only.
  if (engineName === 'webkit') report.skipped = [...new Set([...(report.skipped ?? []), 'NavigationItemV2 link Tab order and keyboard focus ring (WebKit does not tab to links)'])];
  else {
    await def.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    assert.equal(await def.evaluate((element) => document.activeElement === element), true, `${id} nav tab order`);
    assert.equal(await style(def, 'outlineStyle'), 'solid', `${id} nav focus style`);
    assert.equal(await style(def, 'outlineWidth'), nav.focusWidth, `${id} nav focus width`);
    assert.equal(await style(def, 'outlineColor'), rgb(roles.focusRing), `${id} nav focus color`);
    await page.keyboard.press('Tab');
    assert.equal(await active.evaluate((element) => document.activeElement === element), true, `${id} nav focus order`);
    await page.keyboard.press('Tab');
    assert.equal(await part('nav-long').evaluate((element) => document.activeElement === element), true, `${id} disabled link is skipped by Tab`);
  }
  ratio('minimumFocus', 3, rgb(roles.focusRing), surface, 'nav focus ring');
  await noOverflow(part('nav-long'), 'long nav label');

  // NavigationItemV2: bottom layout.
  const bottom = part('nav-bottom');
  assert.equal(await style(bottom, 'flexDirection'), 'column', `${id} bottom direction`);
  assert.equal(await style(bottom, 'minHeight'), nav.minHeightVertical, `${id} bottom height`);
  assert.equal(await style(bottom, 'minWidth'), `min(${nav.minWidthVertical}, 100%)`, `${id} bottom width`);
  assert.equal(await style(bottom, 'fontSize'), nav.labelFontSizeVertical, `${id} bottom label`);
  assert.equal(await part('nav-bottom-active').getAttribute('aria-current'), 'page', `${id} bottom current`);
  const target = await bottom.boundingBox();
  assert.ok(target.height >= 44 && target.width >= 44, `${id} bottom touch target`);
  report.checks += 1;

  // ListItemV2: density, composition and independence.
  assert.equal(await style(part('list-compact'), 'minHeight'), list.minHeightCompact, `${id} list compact`);
  assert.equal(await style(part('list-comfortable'), 'minHeight'), list.minHeightComfortable, `${id} list comfortable`);
  assert.equal(await style(part('list-compact'), 'paddingLeft'), list.paddingInline, `${id} list padding`);
  assert.equal(await style(part('list-compact'), 'borderTopLeftRadius'), list.radius, `${id} list radius`);
  assert.equal(await part('list-compact').locator('a, button, input').count(), 0, `${id} static row has no controls`);
  const link = part('list-link');
  await link.hover();
  assert.equal(await style(link, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} list hover`);
  await page.mouse.move(0, 0);
  const secondary = part('list-comfortable').getByText('Supporting information', { exact: true });
  assert.equal(await style(secondary, 'fontSize'), list.secondaryFontSize, `${id} list secondary size`);
  ratio('minimumText', 4.5, rgb(roles.onSurfaceVariant), surface, 'list secondary text');
  assert.equal(await part('list-disabled').getByRole('button').isDisabled(), true, `${id} list disabled`);

  const composed = part('list-composed');
  assert.equal(await composed.locator('button button, button input, a button, a input').count(), 0, `${id} nested interactive controls`);
  const circle = part('list-check');
  await circle.check();
  assert.equal(await circle.isChecked(), true, `${id} independent selection`);
  assert.equal(await composed.getAttribute('data-navigable'), '', `${id} composed row stays navigable`);
  await noOverflow(composed, 'composed row');
  assert.equal(await composed.evaluate((element) => element.getBoundingClientRect().width <= element.parentElement.getBoundingClientRect().width + 1), true, `${id} composed row width`);
  await part('list-actions').click();
  assert.equal(await page.getByRole('menuitem', { name: 'Edit' }).count(), 1, `${id} contextual actions`);
  await page.keyboard.press('Escape');

  // CheckboxV2 circle.
  for (const name of ['circle', 'circle-mixed', 'circle-disabled']) {
    assert.equal(await style(part(name).locator('xpath=following-sibling::span[1]'), 'borderTopLeftRadius'), '50%', `${id} ${name} radius`);
  }
  assert.equal(await part('square').locator('xpath=following-sibling::span[1]').evaluate((element) => getComputedStyle(element).borderTopLeftRadius), geometry.checkbox.radius, `${id} square default`);
  assert.equal(await part('circle').getAttribute('type'), 'checkbox', `${id} circle semantics`);
  assert.equal(await part('circle-mixed').evaluate((element) => element.indeterminate), true, `${id} circle mixed`);
  ratio('minimumBoundary', 3, rgb(roles.onActionPrimary), rgb(roles.actionPrimary), 'circle mark');
  report.adaptive = (report.adaptive ?? 0) + 1;
}

async function certifyFoundations(page, id, roles, geometry, report) {
  const part = (name) => page.getByTestId(`${id}-${name}`);
  const style = (locator, property) => locator.evaluate((element, key) => getComputedStyle(element)[key], property);
  const field = geometry.field;
  const surfaceContainer = rgb(roles.surfaceContainer);
  const ratio = (key, minimum, foreground, background, label) => {
    const value = contrast(foreground, background);
    report[key] = Math.min(report[key], value);
    assert.ok(value >= minimum, `${id} ${label} ${value.toFixed(2)}`);
    report.checks += 1;
  };

  // FormFieldV2: association, description, state.
  const input = part('ff-input');
  const label = part('ff').locator('label');
  assert.equal(await label.getAttribute('for'), await input.getAttribute('id'), `${id} label association`);
  assert.equal(await input.getAttribute('aria-required'), 'true', `${id} required`);
  assert.equal(await input.getAttribute('aria-invalid'), 'true', `${id} invalid`);
  const describedBy = (await input.getAttribute('aria-describedby')).split(' ');
  assert.equal(describedBy.length, 2, `${id} describedby`);
  assert.equal(await page.evaluate((ids) => ids.map((value) => document.getElementById(value)?.textContent).join('|'), describedBy), 'Shown in your workspace.|Enter a name.', `${id} description text`);
  assert.equal(await style(part('ff'), 'rowGap'), geometry.formField.gap, `${id} field gap`);
  assert.equal(await style(label, 'fontSize'), geometry.formField.labelFontSize, `${id} label size`);
  assert.equal(await style(label, 'fontWeight'), geometry.formField.labelFontWeight, `${id} label weight`);
  assert.equal(await style(label, 'color'), rgb(roles.onSurface), `${id} label color`);
  ratio('minimumText', 4.5, rgb(roles.onSurface), rgb(roles.surface), 'label text');
  const hint = page.getByTestId(`${id}-ff`).getByText('Shown in your workspace.');
  assert.equal(await style(hint, 'color'), rgb(roles.onSurfaceVariant), `${id} hint color`);
  assert.equal(await style(hint, 'fontSize'), geometry.formField.messageFontSize, `${id} hint size`);
  ratio('minimumText', 4.5, rgb(roles.onSurfaceVariant), rgb(roles.surface), 'hint text');
  const message = page.getByTestId(`${id}-ff`).getByText('Enter a name.');
  assert.equal(await style(message, 'color'), rgb(roles.onSurface), `${id} error text keeps full contrast`);
  assert.equal(await style(page.getByTestId(`${id}-ff`).locator('svg'), 'color'), rgb(roles.error), `${id} error icon`);
  ratio('minimumBoundary', 3, rgb(roles.error), rgb(roles.surface), 'error icon');
  assert.equal(await style(input, 'outlineColor'), rgb(roles.error), `${id} invalid outline`);
  assert.equal(await part('ff-plain').locator('[aria-live]').evaluate((element) => element.childElementCount + getComputedStyle(element).display), '0none', `${id} empty live region is hidden`);
  assert.equal(await part('ff-plain-area').getAttribute('aria-invalid'), null, `${id} valid by default`);
  assert.equal(await part('ff-select-control').getAttribute('aria-describedby') !== null, true, `${id} select described`);
  await label.click();
  assert.equal(await input.evaluate((element) => document.activeElement === element), true, `${id} label focuses its control`);

  // TextareaV2: geometry, roles, states.
  for (const [size, minHeight, fontSize] of [['sm', field.heightSm, field.fontSizeSm], ['md', field.heightMd, field.fontSizeMd], ['lg', field.heightLg, field.fontSizeLg]]) {
    const area = part(`area-${size}`);
    assert.equal(await area.evaluate((element) => element.tagName), 'TEXTAREA', `${id} native textarea`);
    assert.equal(await style(area, 'minHeight'), minHeight, `${id} area ${size} height`);
    assert.equal(await style(area, 'fontSize'), fontSize, `${id} area ${size} font`);
    assert.equal(await style(area, 'borderTopLeftRadius'), field.radius, `${id} area ${size} radius`);
    assert.equal(await style(area, 'paddingLeft'), field.padding, `${id} area ${size} padding`);
    assert.equal(await style(area, 'paddingTop'), geometry.textarea.paddingBlock, `${id} area ${size} block padding`);
    assert.equal(await style(area, 'backgroundColor'), surfaceContainer, `${id} area ${size} fill`);
    assert.equal(await style(area, 'color'), rgb(roles.onSurface), `${id} area ${size} text`);
  }
  ratio('minimumText', 4.5, rgb(roles.onSurface), surfaceContainer, 'textarea text');
  ratio('minimumBoundary', 3, rgb(roles.outline), surfaceContainer, 'textarea border');
  const base = part('area-md');
  assert.equal(await style(base, 'resize'), 'vertical', `${id} resize`);
  assert.equal(await style(part('area-none'), 'resize'), 'none', `${id} locked resize`);
  assert.equal(await style(part('area-disabled'), 'backgroundColor'), rgb(roles.disabled), `${id} disabled fill`);
  assert.equal(await style(part('area-disabled'), 'cursor'), 'not-allowed', `${id} disabled cursor`);
  assert.equal(await style(part('area-invalid'), 'outlineColor'), rgb(roles.error), `${id} area invalid`);
  assert.equal(await style(part('area-readonly'), 'opacity'), field.readonlyOpacity, `${id} read only`);
  await base.hover();
  assert.equal(await style(base, 'backgroundColor'), rgb(roles.surfaceContainerHover), `${id} area hover`);
  await page.mouse.move(0, 0);
  await base.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.equal(await base.evaluate((element) => document.activeElement === element), true, `${id} area tab order`);
  assert.equal(await style(base, 'outlineColor'), rgb(roles.focusRing), `${id} area focus`);
  assert.equal(await style(base, 'outlineWidth'), field.stateBorderWidth, `${id} area focus width`);
  ratio('minimumFocus', 3, rgb(roles.focusRing), surfaceContainer, 'textarea focus ring');
  await part('area-controlled').fill('one\ntwo');
  assert.equal(await part('area-controlled').inputValue(), 'one\ntwo', `${id} multiline controlled`);
  const readonly = part('area-readonly');
  await readonly.focus();
  assert.equal(await readonly.evaluate((element) => document.activeElement === element), true, `${id} read only is focusable`);
  assert.equal(await part('area-disabled').isDisabled(), true, `${id} disabled`);
  assert.equal(await part('ff').evaluate((element) => element.scrollWidth <= element.clientWidth + 1), true, `${id} field overflow`);
  report.foundations = (report.foundations ?? 0) + 1;
}

async function certifyRegressions(page, report) {
  const active = (id) => page.getByTestId(id).evaluate((element) => document.activeElement === element);

  await page.getByTestId('reopen-open').click();
  await page.getByTestId('reopen-dialog').waitFor();
  await page.getByTestId('reopen-action').click();
  await page.waitForTimeout(200);
  assert.equal(await page.getByTestId('reopen-dialog').isVisible(), true, 'a dialog reopened right after closing stays open');
  await page.keyboard.press('Escape');
  await page.getByTestId('reopen-dialog').waitFor({ state: 'hidden' });

  await page.getByTestId('source-trigger').click();
  await page.getByTestId('source-action').click();
  await page.getByTestId('source-dialog').waitFor();
  await page.getByTestId('source-popover').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.getByTestId('source-dialog').waitFor({ state: 'hidden' });
  assert.equal(await active('source-trigger'), true, 'focus falls back to the popover trigger when its control is hidden');

  await page.getByTestId('late-open').click();
  await page.getByTestId('late-popover').waitFor();
  const [panel, anchor] = await Promise.all(['late-popover', 'late-anchor'].map((id) => page.getByTestId(id).evaluate((element) => {
    const { left, top, bottom } = element.getBoundingClientRect();
    return { left, top, bottom };
  })));
  assert.ok(Math.abs(panel.left - anchor.left) < 1 && (panel.top >= anchor.bottom || panel.bottom <= anchor.top), 'a popover positions itself when its anchor is declared after it');
  await page.keyboard.press('Escape');
  await page.getByTestId('late-popover').waitFor({ state: 'detached' });
  report.overlays += 3;
}

async function certifyForcedColors(browser, url, report) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, forcedColors: 'active', reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByTestId('default-primary').waitFor();
  const paint = (locator, property = 'backgroundColor') => locator.evaluate((element, key) => {
    const css = getComputedStyle(element);
    return { value: css[key], adjust: css.forcedColorAdjust };
  }, property);
  const shown = async (locator, label, against, property) => {
    const { value, adjust } = await paint(locator, property);
    assert.equal(adjust, 'none', `${label} must opt out of forced colors`);
    assert.notEqual(value, against, `${label} must stay visible in forced colors`);
    report.forcedColors += 1;
  };
  const canvas = (await paint(page.locator('body'))).value;
  const tabs = page.getByTestId('default-tabs');
  await shown(tabs.getByRole('tab', { name: 'One', exact: true }).locator('span').last(), 'selected tab indicator', canvas);
  await shown(page.getByTestId('default-tabs-pill').getByRole('tab', { selected: true }), 'selected pill tab', canvas);
  const bar = page.getByTestId('default-progress-normal').locator('> div').last();
  const track = await paint(bar);
  assert.equal(await bar.evaluate((element) => getComputedStyle(element).borderTopStyle), 'solid', 'the progress track needs an edge in forced colors');
  await shown(bar.locator('> div'), 'progress fill', track.value);
  const ring = page.getByTestId('default-ring').locator('circle');
  assert.notEqual(await ring.last().evaluate((element) => getComputedStyle(element).stroke), await ring.first().evaluate((element) => getComputedStyle(element).stroke), 'the ring arc must differ from its track');
  await shown(page.getByTestId('default-skeleton-text-md'), 'skeleton', canvas);
  await shown(page.getByTestId('default-snack-info-compact').locator('> span').first(), 'snackbar indicator', canvas);
  await shown(page.getByTestId('default-avatar-status').locator('[data-status]'), 'avatar status', canvas);
  await page.getByTestId('default-menu-trigger').focus();
  await page.keyboard.press('ArrowDown');
  const item = page.getByTestId('default-menu').getByRole('menuitem', { name: 'Edit', exact: true });
  await item.waitFor();
  await shown(item, 'highlighted menu item', canvas);
  await page.keyboard.press('Escape');
  for (const id of ['default-badge-primary-solid', 'default-alert-info-solid', 'default-card-default']) {
    assert.equal(await page.getByTestId(id).evaluate((element) => getComputedStyle(element).borderTopStyle), 'solid', `${id} needs an edge in forced colors`);
    report.forcedColors += 1;
  }
  await context.close();
}

async function certifyBrowser(url, directory, evidence) {
  const engine = await import(pathToFileURL(join(directory, 'node_modules/@corefoundry-labs/forge-tokens/dist/theme-v2/index.js')).href);
  const axeSource = readFileSync(join(directory, 'node_modules/axe-core/axe.min.js'), 'utf8');
  const browser = await browserType.launch({ headless: true });
  const report = { scopes: 0, states: 0, feedback: 0, controls: 0, display: 0, overlays: 0, status: 0, forcedColors: 0, checks: 0, minimumText: Infinity, minimumBoundary: Infinity, minimumFocus: Infinity, axeViolations: 0, axeRulesPassed: 0 };
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type()) && !message.text().includes('scroll-linked positioning effect')) errors.push(message.text());
    });
    await page.goto(url);
    await page.getByTestId('default-primary').waitFor();

    const style = (id, property) => page.getByTestId(id).evaluate((element, key) => getComputedStyle(element)[key], property);
    for (const [size, height] of Object.entries(sizes)) {
      assert.equal(await style(`size-${size}`, 'height'), height);
      assert.equal(await style(`size-${size}`, 'borderTopLeftRadius'), '10px');
      assert.equal(await style(`icon-${size}`, 'height'), height);
      assert.equal(await style(`icon-${size}`, 'width'), height);
      assert.equal(await page.getByRole('button', { name: `Search ${size}` }).count(), 1);
      assert.equal(await page.getByTestId(`icon-${size}`).locator('svg').evaluate((element) => getComputedStyle(element).width), '16px');
    }
    assert.equal(await page.getByTestId('typed').getAttribute('type'), 'button');
    assert.equal(await style('badge-sm', 'height'), '24px');
    assert.equal(await style('badge-sm', 'fontSize'), '11px');
    assert.equal(await style('badge-md', 'height'), '30px');
    assert.equal(await style('badge-md', 'fontSize'), '12px');
    assert.equal(await style('badge-md', 'borderTopLeftRadius'), '999px');
    assert.equal(await page.getByTestId('badge-long').evaluate((element) => { const label = element.firstElementChild; return label.scrollWidth > label.clientWidth && element.getBoundingClientRect().width <= 80; }), true, 'a long badge must truncate inside its container');
    for (const [size, height] of Object.entries(sizes)) {
      for (const name of ['text', 'select']) {
        assert.equal(await style(`${name}-${size}`, 'height'), height, `${name} ${size} height`);
        assert.equal(await style(`${name}-${size}`, 'borderTopLeftRadius'), '10px', `${name} ${size} radius`);
        assert.equal(await style(`${name}-${size}`, 'paddingLeft'), '12px', `${name} ${size} padding`);
      }
    }

    for (const [size, width] of [['sm', '350px'], ['md', '445px'], ['lg', '560px']]) {
      await page.getByTestId(`size-dialog-${size}-open`).click();
      await page.getByTestId(`size-dialog-${size}`).waitFor();
      assert.equal(await style(`size-dialog-${size}`, 'width'), width, `dialog ${size} width`);
      await page.keyboard.press('Escape');
      await page.getByTestId(`size-dialog-${size}`).waitFor({ state: 'hidden' });
    }
    for (const [id, width] of [['width-compact', '250px'], ['width-regular', '312px'], ['density-compact', '232px'], ['density-comfortable', '264px']]) {
      await page.getByTestId(`${id}-trigger`).click();
      await page.getByTestId(id).waitFor();
      assert.equal(await style(id, 'width'), width, `${id} width`);
      await page.keyboard.press('Escape');
      await page.getByTestId(id).waitFor({ state: 'hidden' });
    }
    await page.getByTestId('typed-tooltip-trigger').hover();
    await page.getByTestId('typed-tooltip').waitFor();
    assert.equal(await page.getByTestId('typed-tooltip').evaluate((element) => parseFloat(getComputedStyle(element).width) <= 215), true, 'tooltip max width');
    await page.mouse.move(0, 0);
    await page.getByTestId('typed-tooltip').waitFor({ state: 'hidden' });

    const body = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    assert.equal(await style('size-md', 'fontFamily'), body, 'ButtonV2 must inherit the consumer font family');
    for (const id of ['text-md', 'select-md', 'typed-card', 'typed-badge', 'typed-alert', 'typed-tabs', 'default-progress-normal', 'default-snack-info-compact', 'default-avatar-md-initials']) assert.equal(await style(id, 'fontFamily'), body, `${id} must inherit the consumer font family`);

    assert.equal(await page.locator('html').evaluate((element) => getComputedStyle(element).colorScheme), 'light', 'V2 stylesheet must not override the V1 color scheme');
    assert.equal(await style('v1-button', 'backgroundColor'), rgb(await page.locator('html').evaluate((element) => getComputedStyle(element).getPropertyValue('--forge-accent').trim())), 'V1 Button color changed');

    await certifyScope(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, report);
    await certifyControls(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    await certifyDisplay(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    await certifyOverlays(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    await certifyStatus(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    await certifyAdaptive(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    await certifyFoundations(page, 'default', engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles, engine.geometry, report);
    const darkSurface = rgb(engine.createTheme({ ...engine.presets.forge, mode: 'dark' }).roles.surface);
    assert.equal(await style('default', 'backgroundColor'), rgb(engine.createTheme({ ...engine.presets.forge, mode: 'light' }).roles.surface), 'V2 follows data-theme on a V1 page');
    assert.equal(await style('explicit-mode', 'backgroundColor'), darkSurface, 'data-cf-theme-mode wins over data-theme');
    assert.equal(await style('inherited-mode', 'backgroundColor'), darkSurface, 'a nested data-theme applies to V2');
    await certifyRegressions(page, report);
    if (engineName === 'chromium') await certifyForcedColors(browser, url, report);
    report.scopes += 1;
    for (const preset of presets) {
      for (const mode of modes) {
        const { roles } = engine.createTheme({ ...engine.presets[preset], mode });
        await certifyScope(page, `${preset}-${mode}`, roles, report);
        await certifyControls(page, `${preset}-${mode}`, roles, engine.geometry, report);
        await certifyDisplay(page, `${preset}-${mode}`, roles, engine.geometry, report);
        await certifyOverlays(page, `${preset}-${mode}`, roles, engine.geometry, report);
        await certifyStatus(page, `${preset}-${mode}`, roles, engine.geometry, report);
        await certifyAdaptive(page, `${preset}-${mode}`, roles, engine.geometry, report);
        await certifyFoundations(page, `${preset}-${mode}`, roles, engine.geometry, report);
        report.scopes += 1;
      }
    }
    assert.equal(await style('default-primary-loading', 'cursor'), 'progress');
    assert.equal(await page.getByTestId('default-primary-loading').locator('[data-button-spinner]').evaluate((element) => getComputedStyle(element).animationName), 'none', 'reduced motion must stop the spinner');

    await page.addScriptTag({ content: axeSource });
    const openAxe = async (testId) => page.getByTestId(testId).evaluate(async (element) => {
      const result = await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return { violations: result.violations.map((rule) => rule.id), incomplete: result.incomplete.map((rule) => `${rule.id}: ${rule.nodes.map((node) => node.html.slice(0, 80)).join(' | ')}`) };
    });
    for (const scope of ['forge-light', 'forge-dark', 'neutral-high-contrast']) {
      for (const [open, panel] of [['dialog-open', 'dialog'], ['popover-trigger', 'popover'], ['menu-trigger', 'menu']]) {
        await page.getByTestId(`${scope}-${open}`).focus();
        await page.keyboard.press('Enter');
        await page.getByTestId(`${scope}-${panel}`).waitFor();
        const result = await openAxe(`${scope}-${panel}`);
        assert.deepEqual(result.violations, [], `axe found violations in the open ${scope} ${panel}`);
        assert.deepEqual(result.incomplete, [], `axe could not resolve the open ${scope} ${panel}`);
        await page.keyboard.press('Escape');
        await page.getByTestId(`${scope}-${panel}`).waitFor({ state: 'hidden' });
        report.openAxeRuns = (report.openAxeRuns ?? 0) + 1;
      }
      await page.getByTestId(`${scope}-snack-error`).focus();
      await page.keyboard.press('Enter');
      const stack = page.getByTestId(`${scope}-stack`);
      await stack.getByRole('alert').waitFor();
      const result = await openAxe(`${scope}-stack`);
      assert.deepEqual(result.violations, [], `axe found violations in the ${scope} stack`);
      assert.deepEqual(result.incomplete, [], `axe could not resolve the ${scope} stack`);
      await stack.getByRole('button', { name: 'Dismiss' }).click();
      await stack.getByRole('alert').waitFor({ state: 'hidden' });
      report.openAxeRuns += 1;
    }
    const axe = await page.evaluate(async () => {
      const result = await window.axe.run({ exclude: [['[data-shape="circular"] > span']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
      return {
        passes: result.passes.map((rule) => rule.id),
        // axe 4.10.3 cannot resolve color-contrast for any <textarea> in Chromium (even a bare one: the user agent
        // shadow tree is reported as obscuring it). Those nodes are measured by certifyFoundations instead.
        incomplete: result.incomplete.map((rule) => (rule.id === 'color-contrast'
          ? { ...rule, nodes: rule.nodes.filter((node) => !(node.html.startsWith('<textarea') && node.any[0]?.data?.messageKey === 'elmPartiallyObscured')) }
          : rule)).filter((rule) => rule.nodes.length > 0).map((rule) => ({
          id: rule.id,
          nodes: rule.nodes.length,
          reasons: Object.entries(Object.groupBy(rule.nodes, (node) => node.any[0]?.data?.messageKey ?? 'unknown')).map(([reason, nodes]) => `${reason}: ${nodes.length} (${nodes[0].target.join(' ')} "${nodes[0].html.slice(0, 80)}")`),
        })),
        violations: result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => `${node.target.join(' ')} ${node.failureSummary ?? ''}`.slice(0, 220)) })),
      };
    });
    report.axeViolations = axe.violations.length;
    report.axeRulesPassed = axe.passes.length;
    report.axeIncomplete = axe.incomplete;
    report.axeExcluded = ['ProgressV2 ring value: text over an SVG, contrast measured by this certification', 'TextareaV2 color-contrast: axe 4.10.3 reports every textarea as obscured by its user agent shadow tree; contrast measured by this certification'];
    assert.deepEqual(axe.violations, [], 'axe found WCAG violations');
    assert.deepEqual(axe.incomplete, [], 'axe could not resolve every rule');
    assert.ok(axe.passes.includes('color-contrast'), 'axe must evaluate color contrast');

    await page.setViewportSize({ width: 375, height: 800 });
    const inside = (id) => page.getByTestId(id).evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return left >= 16 && right <= document.documentElement.clientWidth - 16 && top >= 16 && bottom <= window.innerHeight - 16;
    });
    await page.getByTestId('size-dialog-lg-open').click();
    await page.getByTestId('size-dialog-lg').waitFor();
    assert.equal(await inside('size-dialog-lg'), true, 'a large dialog keeps its gutters at 375px');
    await page.keyboard.press('Escape');
    await page.getByTestId('size-dialog-lg').waitFor({ state: 'hidden' });
    await page.getByTestId('default-snack-error').focus();
    await page.keyboard.press('Enter');
    const narrow = page.getByTestId('default-stack').getByRole('alert');
    await narrow.waitFor();
    assert.equal(await narrow.evaluate((element) => { const { left, right } = element.getBoundingClientRect(); return left >= 16 && right <= document.documentElement.clientWidth - 16; }), true, 'a snackbar keeps its gutters at 375px');
    await narrow.getByRole('button', { name: 'Dismiss' }).click();
    await narrow.waitFor({ state: 'hidden' });
    for (const id of ['width-regular', 'density-comfortable']) {
      await page.getByTestId(`${id}-trigger`).click();
      await page.getByTestId(id).waitFor();
      assert.equal(await inside(id), true, `${id} stays in the viewport at 375px`);
      await page.keyboard.press('Escape');
      await page.getByTestId(id).waitFor({ state: 'hidden' });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'horizontal overflow at 375px');
    assert.deepEqual(errors, [], 'browser console reported problems');

    if (evidence && engineName === 'chromium') {
      await mkdir(evidenceDirectory, { recursive: true });
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.getByTestId('forge-light').screenshot({ path: join(evidenceDirectory, 'forge-light.png') });
      await page.getByTestId('forge-high-contrast').screenshot({ path: join(evidenceDirectory, 'forge-high-contrast.png') });
    }

    const motion = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const animated = await motion.newPage();
    await animated.goto(url);
    await animated.getByTestId('default-primary-loading').waitFor();
    assert.notEqual(await animated.getByTestId('default-primary-loading').locator('[data-button-spinner]').evaluate((element) => getComputedStyle(element).animationName), 'none', 'spinner must animate by default');
    const motionName = (id, selector, pseudo) => animated.getByTestId(id).evaluate((element, [target, part]) => getComputedStyle(target ? element.querySelector(target) : element, part).animationName, [selector, pseudo]);
    assert.notEqual(await motionName('default-progress-moving', '[class*="moving"]'), 'none', 'indeterminate bar must animate by default');
    assert.notEqual(await motionName('default-ring-moving', '[class*="spin"]'), 'none', 'indeterminate ring must animate by default');
    assert.notEqual(await motionName('default-skeleton-pulse'), 'none', 'pulse must animate when requested');
    assert.notEqual(await motionName('default-skeleton-wave', undefined, '::after'), 'none', 'wave must animate when requested');
    assert.equal(await motionName('default-skeleton-text-sm'), 'none', 'skeleton motion is opt-in');
  } finally {
    await browser.close();
  }
  return report;
}

export async function runV2ConsumerCertification({ evidence = false } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'corefoundry-v2-consumer-'));
  assert.ok(!realpathSync(work).startsWith(`${root}${sep}`), 'the consumer must live outside the monorepo');
  const consumer = join(work, 'consumer');
  await mkdir(consumer, { recursive: true });
  let preview;
  try {
    const { archives, version } = packArchives(work);
    await installConsumer(consumer, archives, version);
    await writeConsumer(consumer);

    const tsc = join('node_modules', 'typescript', 'bin', 'tsc');
    run(process.execPath, [tsc, '--project', 'tsconfig.json'], consumer);
    const negative = spawnSync(process.execPath, [tsc, '--project', 'tsconfig.negative.json'], { cwd: consumer, encoding: 'utf8' });
    assert.notEqual(negative.status, 0, 'the negative consumer must not compile');
    for (const line of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28]) {
      assert.ok(`${negative.stdout}${negative.stderr}`.includes(`negative.tsx(${line},`), `negative.tsx line ${line} must be rejected`);
    }

    const vite = join('node_modules', 'vite', 'bin', 'vite.js');
    run(process.execPath, [vite, 'build'], consumer);
    const port = await freePort();
    preview = spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: consumer, stdio: 'ignore' });
    const url = `http://127.0.0.1:${port}/`;
    await waitForServer(url);
    const report = await certifyBrowser(url, consumer, evidence);
    const result = {
      version,
      installedFrom: 'npm pack tarballs, no workspace links',
      production: `vite build + vite preview in ${engineName}`,
      typeChecks: ['strict consumer compiled', 'icon-only ButtonV2 without aria-label rejected', 'unnamed CheckboxV2 and SwitchV2 rejected', 'numeric TextInputV2 size rejected', 'SelectV2 multiple rejected', 'static CardV2 with onClick, disabled, href or as button rejected', 'empty AlertV2 rejected', 'unnamed TabsV2 rejected', 'unknown BadgeV2 tone rejected', 'untitled DialogV2 rejected', 'DialogV2 without Escape or footer rejected', 'interactive TooltipV2 content rejected', 'unnamed or unanchored PopoverV2 rejected', 'unlabeled DropdownMenuV2 item and missing trigger rejected', 'unnamed, valueless or contradictory ProgressV2 rejected', 'untitled SnackbarV2 rejected', 'SkeletonV2 with content rejected', 'AvatarV2 without alt or status label rejected', 'unnamed AvatarGroupV2 rejected', 'NavigationItemV2 without label or with an unknown orientation rejected', 'ListItemV2 without title or with an unknown density rejected', 'CheckboxV2 with an unknown shape or an unnamed circle rejected', 'FormFieldV2 without a label or with a text child rejected', 'TextareaV2 with a numeric size, horizontal resize or cols rejected'],
      ...report,
      minimumText: Number(report.minimumText.toFixed(2)),
      minimumBoundary: Number(report.minimumBoundary.toFixed(2)),
      minimumFocus: Number(report.minimumFocus.toFixed(2)),
      result: 'passed',
    };
    if (evidence && engineName === 'chromium') await writeFile(join(evidenceDirectory, 'certification.json'), `${JSON.stringify(result, null, 2)}\n`);
    return result;
  } finally {
    preview?.kill();
    await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runV2ConsumerCertification({ evidence: process.argv.includes('--evidence') });
    console.log(`V2 consumer certification passed: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
