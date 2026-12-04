# Form foundations V2 (1.3.0)

`FormFieldV2` and `TextareaV2`. No form library, no validation: the application owns the rules
and passes the result in.

## TextareaV2

```tsx
<TextareaV2 aria-label="Notes" size="md" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
```

- A native `textarea`: controlled or uncontrolled, `disabled`, `readOnly` (stays focusable),
  `required`, `aria-invalid`, `name`, `maxLength`, every native attribute. `ref` goes to the textarea.
- `size`: `sm | md | lg`, the same font size, radius and padding as `TextInputV2`. The field heights
  (32 / 40 / 48 px) are **minimum** heights; `rows` (default 3) sets the natural height.
- `resize`: `"vertical"` (default) or `"none"`. No horizontal resize: it breaks layouts.
  `cols` is not accepted.
- Roles: `surfaceContainer` fill (`surfaceContainerHover` on hover), `outline` border, `onSurface`
  text, `onSurfaceVariant` placeholder, `error` outline when invalid, `focusRing` for
  `:focus-visible`, `disabled` fill. Forced colors: `ButtonText` border, `Highlight` focus,
  `GrayText` disabled.
- **Auto-resize is not implemented.** No product need was demonstrated: `rows` plus the drag
  handle cover multiline notes, and `field-sizing: content` is not available in Firefox or
  Safari. Add it when a screen needs it, as an additive prop.

## FormFieldV2

```tsx
<FormFieldV2 label="Project name" required hint="Shown in your workspace." error={nameError}>
  {(control) => <TextInputV2 {...control} value={name} onChange={...} />}
</FormFieldV2>

<FormFieldV2 label="Notes"><TextareaV2 /></FormFieldV2>
```

One field, one native control. `children` is either a function that receives the control props, or
a single element that is cloned with them.

| Control prop | When |
| --- | --- |
| `id` | Always. `controlId`, then the child's own `id`, then a generated stable id. The `label` uses it as `htmlFor`. |
| `aria-describedby` | The child's own value, then the hint id, then the error id (only those present). |
| `aria-invalid` | `true` while `error` is set. Otherwise the child's own value is left alone. |
| `aria-required` | `true` when `required`. **Not** the native `required`: nothing triggers browser validation. |

- Label: a real `label`. The required `*` is decorative (`aria-hidden`); `aria-required` carries the meaning.
- Hint: below the control, referenced by `aria-describedby`.
- Error: a persistent `aria-live="polite"` region, so an error that appears later is announced; it is
  empty and hidden when there is no error. The message uses the full-contrast text role with a warning icon in
  the `error` role, so the state is not color alone (the `error` role is only validated for 3:1 on `surface`,
  which is enough for the icon and not for text).
- Works with `TextInputV2`, `TextareaV2`, `SelectV2` and any native control that accepts `id` and `aria-*`.
  Groups (radios, checkbox lists) need a `fieldset`; use none of this for them.
- Not provided: validation, touched or dirty state, submission. `error` presence only displays.

## Tokens

`textarea` (`paddingBlock`, `lineHeight`) and `formField` (gap, label and message type, required gap,
message icon size) geometry. Everything else reuses the `field` group and existing roles.

## Verification

- Unit tests for both components. Component Host pages: sizes, states, resize, an interactive
  validated form, long text at 320 px, four presets in light, dark and high contrast, forced colors.
- `check:v2-consumer` in Chromium, Firefox and WebKit: tarball install, negative types (missing label,
  text child, numeric size, horizontal resize, `cols`), geometry, roles, contrast, focus and
  `aria-describedby` in 13 scopes.
- axe 4.10.3 reports every `textarea` as an incomplete `color-contrast` (`elmPartiallyObscured`), even a bare
  one. Those nodes are excluded from that single rule and their contrast is measured by the certification.
  All other axe rules still run on them.
- Windows WebView2 and Android WebView: not run.
