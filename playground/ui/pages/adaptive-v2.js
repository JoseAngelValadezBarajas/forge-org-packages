import React, { useState } from 'react';
import { AvatarV2, BadgeV2, ButtonV2, CheckboxV2, DropdownMenuV2, ListItemV2, NavigationItemV2 } from '@corefoundry-labs/forge-ui';
import { Calendar, Edit, Folder, Home, MoreVertical, Settings, Tag, Trash } from '@corefoundry-labs/forge-icons';
import { PresetMatrix, Section } from './button-v2.js';

const h = React.createElement;
// The host is not a router: row links only demonstrate onPress, so they never leave the page.
const preventNavigation = (event) => event.preventDefault();
const destinations = [
  ['home', 'Home', Home],
  ['collections', 'Collections', Folder],
  ['calendar', 'Calendar', Calendar],
  ['tags', 'Tags', Tag],
];

function useCurrent(initial) {
  const [current, setCurrent] = useState(initial);
  // The host is not a router: it prevents navigation and keeps the choice in state.
  const pick = (id) => (event) => { event.preventDefault(); setCurrent(id); };
  return [current, pick];
}

function Sidebar() {
  const [current, pick] = useCurrent('home');
  return h('nav', { 'aria-label': 'Sidebar demo', className: 'adaptive-sidebar', 'data-testid': 'sidebar-demo' },
    ...destinations.map(([id, label, Icon]) => h(NavigationItemV2, {
      key: id, href: `#/NavigationItemV2/${id}`, label, icon: h(Icon), active: current === id, onClick: pick(id),
      trailing: id === 'collections' ? h(BadgeV2, { size: 'sm', tone: 'neutral', variant: 'subtle' }, '12') : undefined,
      'data-testid': `sidebar-${id}`,
    })),
    h(NavigationItemV2, { href: '#/NavigationItemV2/settings', label: 'Settings (unavailable)', icon: h(Settings), disabled: true, 'data-testid': 'sidebar-disabled' }),
  );
}

function BottomBar() {
  const [current, pick] = useCurrent('home');
  return h('nav', { 'aria-label': 'Bottom navigation demo', className: 'adaptive-bottom', 'data-testid': 'bottom-demo' },
    ...destinations.map(([id, label, Icon]) => h(NavigationItemV2, {
      key: id, orientation: 'vertical', href: `#/NavigationItemV2/${id}`, label, icon: h(Icon), active: current === id, onClick: pick(id),
      'data-testid': `bottom-${id}`,
    })),
  );
}

const forgeDestinations = [
  ['today', 'Today', Home],
  ['inbox', 'Inbox', Folder],
  ['upcoming', 'Upcoming', Calendar],
  ['projects', 'Projects', Tag],
  ['more', 'More', Settings],
];
const longDestinations = [
  ['today', 'Today and overdue', Home],
  ['inbox', 'Inbox and captured', Folder],
  ['upcoming', 'Upcoming this week', Calendar],
  ['projects', 'Projects and areas', Tag],
  ['more', 'More options', Settings],
];

// Bottom navigation is a composition, not a component: a grid of equal cells, one NavigationItemV2 each.
function FiveDestinations({ items, prefix, label }) {
  const [current, pick] = useCurrent('today');
  return h('nav', { 'aria-label': label, className: 'adaptive-bottom', style: { '--adaptive-count': items.length }, 'data-testid': `${prefix}-bar` },
    ...items.map(([id, text, Icon]) => h(NavigationItemV2, {
      key: id, orientation: 'vertical', href: `#/NavigationItemV2/${id}`, label: text, icon: h(Icon), active: current === id, onClick: pick(id),
      'data-testid': `${prefix}-${id}`,
    })));
}

export function NavigationItemV2Host() {
  return h('section', { className: 'button-host', 'aria-label': 'NavigationItemV2' },
    h(Section, { title: 'Sidebar', note: 'Horizontal layout, 40 px (44 px on touch). aria-current="page" marks the active link; this is navigation, not tabs. The host prevents real navigation.' }, h(Sidebar)),
    h(Section, { title: 'Bottom navigation', note: 'Vertical layout, at least 64 px tall and up to 72 px wide; in a narrow grid cell it shrinks to the cell (never below the 44 px touch target in the five-destination bar). The frame below is 375 px wide, like a phone, and must not scroll sideways.' },
      h('div', { className: 'adaptive-phone', 'data-testid': 'phone-frame' }, h(BottomBar))),
    h(Section, { title: 'Five destinations', note: 'A Forge-style bar: Today, Inbox, Upcoming, Projects and More. A grid of equal cells (repeat(5, minmax(0, 1fr))) is enough; no bar component is needed. It fits from 320 px up and wraps long labels.' },
      h('div', { className: 'adaptive-bottom-frame', 'data-testid': 'five-frame' },
        h(FiveDestinations, { items: forgeDestinations, prefix: 'five', label: 'Five destination demo' }),
        h(FiveDestinations, { items: longDestinations, prefix: 'long5', label: 'Long label five destination demo' }))),
    h(Section, { title: 'Disabled destination', note: 'A disabled link is not rendered as a link: it is an inert span with role="link" and aria-disabled, so no click, key, auxiliary click or context menu can navigate.' },
      h('nav', { 'aria-label': 'Disabled demo', className: 'adaptive-sidebar' },
        h(NavigationItemV2, { as: RouterLinkStandIn, componentProps: { to: '/blocked' }, label: 'Blocked router link', icon: h(Settings), disabled: true, 'data-testid': 'nav-router-disabled' }))),
    h(Section, { title: 'Long labels', note: 'Labels wrap instead of clipping or overflowing.' },
      h('nav', { 'aria-label': 'Long label demo', className: 'adaptive-sidebar' },
        h(NavigationItemV2, { href: '#/NavigationItemV2/long', label: 'An extraordinarily long destination label that has to wrap onto more lines', icon: h(Tag), 'data-testid': 'nav-long' }))),
    h(Section, { title: 'Router composition', note: 'Pass a router link as "as" and its own props through componentProps. Here a custom component stands in for a router link.' },
      h('nav', { 'aria-label': 'Router demo', className: 'adaptive-sidebar' },
        h(NavigationItemV2, { as: RouterLinkStandIn, componentProps: { to: '/collections' }, label: 'Router link', icon: h(Folder), active: true, 'data-testid': 'nav-router' }))),
    h(PresetMatrix, { className: 'adaptive-matrix-cell', cell: (scope) => [
      h('nav', { key: 'n', 'aria-label': `Sidebar ${scope}`, className: 'adaptive-sidebar' },
        h(NavigationItemV2, { href: '#', label: 'Default', icon: h(Tag) }),
        h(NavigationItemV2, { href: '#', label: 'Active', icon: h(Tag), active: true }),
        h(NavigationItemV2, { href: '#', label: 'Disabled', icon: h(Tag), disabled: true })),
    ] }),
  );
}

const RouterLinkStandIn = React.forwardRef(function RouterLinkStandIn({ to, ...props }, ref) {
  return h('a', { ref, href: `#${to}`, 'data-router-to': to, ...props });
});

const records = [
  ['Atlas migration plan', 'Updated today · 4 sections', 'Ada Lovelace', 'success', 'Ready'],
  ['Orbit retrospective notes with an unusually long title that must wrap cleanly instead of clipping or pushing the actions out of view', 'Drafted by the platform team and awaiting review from three different people', 'Grace Hopper', 'warning', 'Review'],
  ['Quarterly budget', 'Locked', 'Alan Turing', 'neutral', 'Locked'],
];

function SelectableList() {
  const [selected, setSelected] = useState(new Set(['0']));
  const toggle = (id) => (event) => setSelected((previous) => {
    const next = new Set(previous);
    if (event.target.checked) next.add(id); else next.delete(id);
    return next;
  });
  return h('div', null,
    h('ul', { className: 'adaptive-list', 'aria-label': 'Selectable records', 'data-testid': 'list-selectable' },
      ...records.map(([title, secondary, , tone, status], index) => h(ListItemV2, {
        key: index, as: 'li', density: 'comfortable', title, secondary,
        href: `#/ListItemV2/${index}`, onPress: preventNavigation,
        start: h(CheckboxV2, { shape: 'circle', 'aria-label': `Select ${index + 1}`, checked: selected.has(String(index)), onChange: toggle(String(index)), 'data-testid': `list-select-${index}` }),
        end: h(BadgeV2, { tone, variant: 'subtle', size: 'sm' }, status),
        'data-testid': `list-selectable-${index}`,
      }))),
    h('p', { className: 'button-note', 'data-testid': 'list-selected-count', 'aria-live': 'polite' }, `${selected.size} selected. Selection never navigates.`),
  );
}

function ActionList({ prefix = 'list' }) {
  const [last, setLast] = useState('None');
  return h('div', null,
    h('ul', { className: 'adaptive-list', 'aria-label': 'Records with actions', 'data-testid': `${prefix}-actions` },
      ...records.map(([title, secondary, person], index) => h(ListItemV2, {
        key: index, as: 'li', title, secondary, density: 'comfortable',
        href: `#/ListItemV2/${index}`, onPress: preventNavigation,
        start: h(AvatarV2, { alt: person, initials: person.split(' ').map((part) => part[0]).join(''), size: 'sm' }),
        end: h(DropdownMenuV2, {
          trigger: h(ButtonV2, { variant: 'ghost', size: 'sm', 'aria-label': `Actions for ${title.slice(0, 24)}`, iconStart: h(MoreVertical), 'data-testid': `${prefix}-actions-trigger-${index}` }),
          items: [
            { id: 'edit', label: 'Edit', icon: h(Edit), onSelect: () => setLast(`Edit ${index + 1}`) },
            { type: 'separator', id: 's' },
            { id: 'delete', label: 'Delete', icon: h(Trash), destructive: true, onSelect: () => setLast(`Delete ${index + 1}`) },
          ],
        }),
        'data-testid': `${prefix}-actions-${index}`,
      }))),
    h('p', { className: 'button-note', 'data-testid': `${prefix}-last-action`, 'aria-live': 'polite' }, `Last action: ${last}`),
  );
}

export function ListItemV2Host() {
  return h('section', { className: 'button-host', 'aria-label': 'ListItemV2' },
    h(Section, { title: 'Densities and kinds', note: 'Compact is at least 44 px and comfortable at least 60 px. Static rows hold no control; navigable rows are one link or button.' },
      h('ul', { className: 'adaptive-list' },
        h(ListItemV2, { as: 'li', title: 'Static, compact', 'data-testid': 'list-static-compact' }),
        h(ListItemV2, { as: 'li', density: 'comfortable', title: 'Static, comfortable', secondary: 'Supporting information', 'data-testid': 'list-static-comfortable' }),
        h(ListItemV2, { as: 'li', title: 'Navigable, compact', href: '#/ListItemV2/a', onPress: preventNavigation, 'data-testid': 'list-nav-compact' }),
        h(ListItemV2, { as: 'li', density: 'comfortable', title: 'Navigable, comfortable', secondary: 'Supporting information', href: '#/ListItemV2/b', onPress: preventNavigation, 'data-testid': 'list-nav-comfortable' }),
        h(ListItemV2, { as: 'li', density: 'comfortable', title: 'Disabled', secondary: 'The main control is disabled', onPress: () => {}, disabled: true, 'data-testid': 'list-disabled' }),
      )),
    h(Section, { title: 'Independent selection', note: 'The circular CheckboxV2 sits outside the row link. Toggling it never navigates, and the row link never toggles it.' }, h(SelectableList)),
    h(Section, { title: 'Contextual actions', note: 'The menu trigger is a sibling of the row link, so no interactive element is nested.' }, h(ActionList)),
    h(Section, { title: 'Narrow screen', note: 'The same rows at 320 px: long content wraps and nothing scrolls sideways.' },
      h('div', { className: 'adaptive-phone adaptive-phone-narrow', 'data-testid': 'narrow-frame' }, h(ActionList, { prefix: 'narrow' }))),
    h(PresetMatrix, { className: 'adaptive-matrix-cell', cell: (scope) => [
      h('ul', { key: 'l', 'aria-label': `Rows ${scope}`, className: 'adaptive-list' },
        h(ListItemV2, { as: 'li', density: 'comfortable', title: 'Navigable', secondary: 'Supporting', href: '#', start: h(CheckboxV2, { shape: 'circle', 'aria-label': `Select ${scope}`, defaultChecked: true }) }),
        h(ListItemV2, { as: 'li', title: 'Disabled', disabled: true, onPress: () => {} })),
    ] }),
  );
}

export function CircleCheckboxSection() {
  return h(Section, { title: 'Shape', note: 'shape="circle" changes presentation only. It is still a native checkbox with the same keys, mixed state and names. Square stays the default.' },
    h('div', { className: 'control-grid' },
      h(CheckboxV2, { 'data-testid': 'checkbox-square' }, 'Square'),
      h(CheckboxV2, { shape: 'circle', 'data-testid': 'checkbox-circle' }, 'Circle'),
      h(CheckboxV2, { shape: 'circle', defaultChecked: true, 'data-testid': 'checkbox-circle-checked' }, 'Circle checked'),
      h(CheckboxV2, { shape: 'circle', indeterminate: true, 'data-testid': 'checkbox-circle-mixed' }, 'Circle indeterminate'),
      h(CheckboxV2, { shape: 'circle', 'aria-invalid': true, 'data-testid': 'checkbox-circle-invalid' }, 'Circle invalid'),
      h(CheckboxV2, { shape: 'circle', disabled: true, defaultChecked: true, 'data-testid': 'checkbox-circle-disabled' }, 'Circle disabled'),
    ),
  );
}
