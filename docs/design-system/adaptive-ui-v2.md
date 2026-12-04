# Adaptive UI V2 (1.3.0)

`NavigationItemV2`, `ListItemV2` and the `shape` prop of `CheckboxV2`. Design intent:
CoreFoundry Adaptive UI (Figma `0PqOZvgaNysCVq6CVKilAN`, nodes 119:2 and 119:33). The
code is the contract; Figma values are inputs, reconciled below.

## NavigationItemV2

```tsx
<NavigationItemV2 href="/inbox" label="Inbox" icon={<Inbox />} trailing="3" active />
<NavigationItemV2 orientation="vertical" href="/home" label="Home" icon={<Home />} />
<NavigationItemV2 as={RouterLink} componentProps={{ to: '/inbox' }} label="Inbox" active />
```

- Element: `a` with `href`, otherwise `button`. `as` accepts any element or component that
  forwards its ref and `className`, `aria-*` and `data-*`. `componentProps` carries
  router-only props such as `to`.
- `active` sets `aria-current` (`current`, default `"page"`). A disabled item is never
  current.
- Disabled: a button is natively disabled. A **link is never rendered while disabled**:
  `as`, `href` and `componentProps` are ignored and an inert `span` with `role="link"` and
  `aria-disabled="true"` is shown instead. It has no destination and is not focusable, so a
  normal click, the keyboard, a middle click and the context menu ("open in new tab") cannot
  navigate, whatever the router component does with its own props. Only `className`, `style`,
  `id`, `title`, `aria-*` and `data-*` survive on the inert element; handlers are dropped.
  Router components therefore need no disabled support of their own.
- `trailing` renders in the horizontal layout only.
- No router, destinations or Workspace structure. No tab roles: tabs are for views in
  one context, not page navigation.

## ListItemV2

```tsx
<ListItemV2 as="li" density="comfortable" title="Atlas" secondary="Updated today"
  href="/atlas"
  start={<CheckboxV2 shape="circle" aria-label="Select Atlas" />}
  end={<DropdownMenuV2 trigger={...} items={...} />} />
```

- Static without `href`, `onPress` or `control`; otherwise the main area is one link or
  button (`control` takes a router link). A trailing chevron shows unless `chevron={false}`.
- `start` and `end` are siblings of the main control, so they can hold independent
  controls without nesting interactive elements. `disabled` affects only the main control.
- `as="li"` renders the root as a list item. Extra props go to the root; `controlProps`
  goes to the main control. `onPress` is the public handler for the main control (it also runs
  before a link navigates, so `event.preventDefault()` cancels the navigation). Do not put
  `onClick` in `controlProps`.
- Disabled follows the NavigationItemV2 contract: a disabled link or `control` is replaced by
  an inert `span role="link" aria-disabled="true"`; `href`, `control` and `controlProps`
  (except `className`, `aria-*` and `data-*`) are ignored. A disabled button stays native.
- Rows use `min-height`, so long titles wrap instead of clipping.

## Bottom navigation is a composition

No bar component exists or is needed. A grid of equal cells with one vertical
`NavigationItemV2` each covers Forge's five destinations (Today, Inbox, Upcoming, Projects,
More):

```tsx
<nav aria-label="Primary" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))' }}>
  <NavigationItemV2 orientation="vertical" href="/today" label="Today" icon={<Home />} active />
  …
</nav>
```

The vertical item's minimum width is `min(72px, 100%)`: 72 px when there is room, otherwise
the width of its grid cell, so five items fit from 320 px (cells of about 60 px, above the
44 px touch target). Labels wrap (`overflow-wrap: anywhere`) and cells grow in height.
Component Host test: 320, 360, 375 and 390 px at 1×, 1.5× and 2× text, with long labels:
no horizontal overflow, every item inside the bar, touch targets at least 44 px. A flex row
with `flex: 1` does not get this shrink behavior; use the grid.

**Known limit:** at 320 px with 1.5× text or more, five cells are about 60 px wide and words such
as "Today" or "Projects" are broken mid-word (`hyphens: auto` only helps longer words). Nothing
overflows and every target stays at least 44 px, but it is cramped. System text scaling is
never disabled or limited: the system setting always wins. Keep labels short, or choose how many
destinations a very narrow screen shows, in the application. Evidence:
`docs/evidence/adaptive-ui/bottom-navigation-320-text-1.5x.png`.

## CheckboxV2 `shape`

`shape?: 'square' | 'circle'` (default `square`). Only the box and the focus target
radius change (`border-radius: 50%`). The input is still a native checkbox: same name,
keyboard, controlled/uncontrolled, `indeterminate`, `disabled`, `aria-invalid` and forced
colors behavior. No new token: `50%` is a shape, not a dimension.

## Tokens

New geometry groups `navigationItem` and `listItem` (`--cf-v2-navigation-item-*`,
`--cf-v2-list-item-*`). Colors reuse existing roles: `primaryContainer` /
`onPrimaryContainer` (active), `surfaceContainerHover` / `surfaceContainerPressed`,
`onSurface`, `onSurfaceVariant`, `focusRing`. No product colors, no new roles.

## Figma reconciliation

| Figma | Code | Decision |
| --- | --- | --- |
| Sidebar item 216 × 40, radius 8, padding 12, gap 8 | `height` 40 as `min-height`, full width of its container | Width belongs to the layout, not the component. Height is a minimum so long labels wrap. |
| Bottom item 72 × 64, label 10 | `min-width: min(72px, 100%)`, `min-height` 64 | Minimums, so labels can grow and five items fit at 320 px. |
| Sidebar height 40 | 44 on `(pointer: coarse)` | 40 is below a comfortable touch target. |
| List rows 44 / 60 tall, padding 12, gap 12 | `min-height` 44 / 60, `padding-block` 8 | Allows wrapping. |
| Disabled: text `disabled` role **and** 0.65 opacity | `onSurfaceVariant` text and 0.65 opacity | Avoids double dimming with the `disabled` role; matches CheckboxV2 labels. |
| Active hover | Same as active | There is no hover variant of `primaryContainer`; adding one needs a Theme Engine change. |
| Chevron `›` glyph | `ChevronRight` icon, mirrored in RTL | Uses forge-icons. |
| Inter font | Inherited `font-family` | Consumers own the typeface. |

Pixel parity with Figma is **not** claimed. Values match numerically; no pixel-level
overlay was reviewed.

## Verification

- Unit tests (jsdom) for each component and the `shape` prop.
- Component Host pages: `NavigationItemV2` (sidebar, bottom bar at 375 px, long labels,
  router composition), `ListItemV2` (selection, contextual actions, 320 px) and `CheckboxV2`
  shapes. Browser test: `packages/ui/scripts/ui-playground.browser.test.mjs`.
- `npm run check:v2-consumer`: packs the three tarballs, installs them in an isolated
  consumer, type-checks (including negative cases), builds, and checks geometry, roles,
  contrast, focus rings, keyboard order and axe in 13 scopes (four presets × light, dark,
  high contrast, plus the default).
- Evidence: `docs/evidence/adaptive-ui/` (Chromium screenshots) and
  `docs/evidence/v2-consumer/certification.json`.

## Not verified

- Chromium, Firefox and WebKit (Playwright) pass the consumer certification. In Playwright's
  WebKit, links are never in the Tab order, so `NavigationItemV2` link Tab order and the
  keyboard focus ring are certified in Chromium and Firefox only (recorded as `skipped` in
  the report).
- Text scaling is emulated by multiplying computed font sizes; it is not a device font-scale
  setting.
- **Windows WebView2 and Android WebView were not run.** Touch behavior, the on-screen
  keyboard, safe areas and system font scaling still need a device pass. Forced-colors rules
  for the new components are checked in the Component Host only.
