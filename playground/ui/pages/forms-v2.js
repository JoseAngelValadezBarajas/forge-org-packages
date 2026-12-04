import React, { useState } from 'react';
import { ButtonV2, FormFieldV2, SelectV2, TextareaV2, TextInputV2 } from '@corefoundry-labs/forge-ui';
import { PresetMatrix, Section } from './button-v2.js';

const h = React.createElement;
const sizes = [['sm', 'SM · 32px'], ['md', 'MD · 40px'], ['lg', 'LG · 48px']];

export function TextareaV2Host() {
  const [value, setValue] = useState('First line\nSecond line');
  return h('section', { className: 'button-host', 'aria-label': 'TextareaV2' },
    h(Section, { title: 'Sizes', note: 'Font size and minimum height follow TextInputV2 (32 / 40 / 48 px). Three rows by default; the height grows with rows and the user can drag it vertically.' },
      h('div', { className: 'control-grid' },
        ...sizes.map(([size, label]) => h(TextareaV2, { key: size, size, 'aria-label': `Notes ${label}`, placeholder: label, 'data-testid': `textarea-${size}` })))),
    h(Section, { title: 'States', note: 'Native textarea attributes. Read only stays focusable; disabled does not take focus.' },
      h('div', { className: 'control-grid' },
        h(TextareaV2, { 'aria-label': 'Default', placeholder: 'Default', 'data-testid': 'textarea-default' }),
        h(TextareaV2, { 'aria-label': 'Invalid', 'aria-invalid': true, defaultValue: 'Invalid', 'data-testid': 'textarea-invalid' }),
        h(TextareaV2, { 'aria-label': 'Read only', readOnly: true, defaultValue: 'Read only', 'data-testid': 'textarea-readonly' }),
        h(TextareaV2, { 'aria-label': 'Disabled', disabled: true, defaultValue: 'Disabled', 'data-testid': 'textarea-disabled' }),
        h(TextareaV2, { 'aria-label': 'Required', required: true, placeholder: 'Required', 'data-testid': 'textarea-required' }))),
    h(Section, { title: 'Resize', note: 'Vertical by default. resize="none" locks it. There is no horizontal resize and no auto-resize: rows plus the drag handle cover the need.' },
      h('div', { className: 'control-grid' },
        h(TextareaV2, { 'aria-label': 'Vertical resize', 'data-testid': 'textarea-vertical', defaultValue: 'Drag the corner' }),
        h(TextareaV2, { 'aria-label': 'No resize', resize: 'none', rows: 4, 'data-testid': 'textarea-none', defaultValue: 'Locked, four rows' }))),
    h(Section, { title: 'Controlled', note: 'The value is React state; line breaks are kept.' },
      h('div', { className: 'control-cell' },
        h(TextareaV2, { 'aria-label': 'Controlled notes', value, onChange: (event) => setValue(event.target.value), 'data-testid': 'textarea-controlled' }),
        h('small', { className: 'control-hint', 'data-testid': 'textarea-count' }, `${value.length} characters, ${value.split('\n').length} lines`))),
    h(PresetMatrix, { className: 'control-matrix-row', cell: (scope) => [
      h(TextareaV2, { key: 'd', 'aria-label': `Default ${scope}`, placeholder: 'Default', rows: 2 }),
      h(TextareaV2, { key: 'i', 'aria-label': `Invalid ${scope}`, 'aria-invalid': true, defaultValue: 'Invalid', rows: 2 }),
      h(TextareaV2, { key: 'x', 'aria-label': `Disabled ${scope}`, disabled: true, defaultValue: 'Disabled', rows: 2 }),
    ] }),
  );
}

function SignupForm() {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // The rules live in the host, not in FormFieldV2: the field only displays what it is given.
  const nameError = submitted && name.trim() === '' ? 'Enter a project name.' : undefined;
  const notesError = submitted && notes.length > 40 ? 'Keep the notes under 40 characters.' : undefined;
  return h('form', { className: 'adaptive-form', noValidate: true, 'data-testid': 'signup-form', onSubmit: (event) => { event.preventDefault(); setSubmitted(true); } },
    h(FormFieldV2, { label: 'Project name', required: true, hint: 'Shown in your workspace.', error: nameError, 'data-testid': 'field-name' },
      (control) => h(TextInputV2, { ...control, value: name, onChange: (event) => setName(event.target.value), 'data-testid': 'input-name' })),
    h(FormFieldV2, { label: 'Environment', 'data-testid': 'field-env' },
      (control) => h(SelectV2, { ...control, 'data-testid': 'select-env' }, h('option', null, 'Development'), h('option', null, 'Production'))),
    h(FormFieldV2, { label: 'Notes', hint: `${notes.length}/40`, error: notesError, 'data-testid': 'field-notes' },
      h(TextareaV2, { value: notes, onChange: (event) => setNotes(event.target.value), 'data-testid': 'textarea-notes' })),
    h(ButtonV2, { type: 'submit', 'data-testid': 'submit' }, 'Create project'),
    h('p', { className: 'button-note', 'aria-live': 'polite', 'data-testid': 'form-result' }, submitted && !nameError && !notesError ? 'Valid: nothing was sent.' : ''),
  );
}

export function FormFieldV2Host() {
  return h('section', { className: 'button-host', 'aria-label': 'FormFieldV2' },
    h(Section, { title: 'Interactive form', note: 'Submit with an empty name to see the error. The label is a real label for the control, the hint and error are in aria-describedby, and the error is announced politely. The host owns the rules.' }, h(SignupForm)),
    h(Section, { title: 'Parts', note: 'Label, required indicator (decorative, aria-required carries it), hint, error with a non-color icon, and long text that wraps.' },
      h('div', { className: 'adaptive-form' },
        h(FormFieldV2, { label: 'Plain', 'data-testid': 'field-plain' }, (control) => h(TextInputV2, { ...control })),
        h(FormFieldV2, { label: 'Required with hint', required: true, hint: 'Visible below the control.', 'data-testid': 'field-required' }, (control) => h(TextInputV2, { ...control })),
        h(FormFieldV2, { label: 'With error', error: 'This is what went wrong.', 'data-testid': 'field-error' }, (control) => h(TextInputV2, { ...control, defaultValue: 'bad value' })),
        h(FormFieldV2, { label: 'A deliberately long label that has to wrap instead of clipping or pushing the control out of its column', required: true, hint: 'A long hint that is just as wordy as the label above and also has to wrap cleanly on a narrow screen.', error: 'A long error message that explains in detail what is wrong and how to fix it without overflowing.', 'data-testid': 'field-long' },
          (control) => h(TextareaV2, { ...control })))),
    h(PresetMatrix, { className: 'adaptive-matrix-cell', cell: (scope) => [
      h(FormFieldV2, { key: 'f', label: `Field ${scope}`, required: true, hint: 'Hint', error: 'Error' }, (control) => h(TextInputV2, { ...control })),
    ] }),
  );
}
