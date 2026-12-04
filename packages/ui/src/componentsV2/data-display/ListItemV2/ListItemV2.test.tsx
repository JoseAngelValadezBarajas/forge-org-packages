import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckboxV2 } from '../../forms/CheckboxV2';
import { ListItemV2 } from './ListItemV2';

afterEach(cleanup);

describe('ListItemV2', () => {
  it('renders a static row with no interactive element', () => {
    const ref = createRef<HTMLElement>();
    render(<ListItemV2 ref={ref} title="Record" secondary="Detail" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Detail')).toBeInTheDocument();
    expect(ref.current).toHaveAttribute('data-density', 'compact');
    expect(ref.current).not.toHaveAttribute('data-navigable');
  });

  it('applies the density and can render as a list item', () => {
    render(
      <ul>
        <ListItemV2 as="li" title="Record" density="comfortable" />
      </ul>,
    );
    expect(screen.getByRole('listitem')).toHaveAttribute('data-density', 'comfortable');
  });

  it('renders a link when it has an href', () => {
    render(<ListItemV2 title="Record" secondary="Detail" href="/r/1" />);
    const link = screen.getByRole('link', { name: /Record/ });
    expect(link).toHaveAttribute('href', '/r/1');
    expect(link).toHaveAccessibleName(/Record\s*Detail/);
  });

  it('renders a button for onPress and calls it', () => {
    const onPress = vi.fn();
    render(<ListItemV2 title="Record" onPress={onPress} />);
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('keeps start and end controls independent from the main control', () => {
    const onPress = vi.fn();
    const onMore = vi.fn();
    const onSelect = vi.fn();
    render(
      <ListItemV2
        title="Record"
        onPress={onPress}
        start={<CheckboxV2 aria-label="Select record" onChange={onSelect} />}
        end={
          <button type="button" aria-label="More" onClick={onMore}>
            ⋯
          </button>
        }
      />,
    );
    const main = screen.getByRole('button', { name: 'Record' });
    for (const control of [screen.getByRole('checkbox'), screen.getByRole('button', { name: 'More' })]) {
      expect(main.contains(control)).toBe(false);
    }
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onMore).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('never nests interactive elements inside the main control', () => {
    render(<ListItemV2 title="Record" secondary="Detail" onPress={() => {}} />);
    expect(screen.getByRole('button').querySelectorAll('a, button, input, select, textarea, [tabindex]')).toHaveLength(0);
  });

  it('disables only its own main control', () => {
    const onPress = vi.fn();
    render(<ListItemV2 title="Record" onPress={onPress} disabled end={<button type="button">Act</button>} />);
    expect(screen.getByRole('button', { name: 'Record' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Act' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('makes a disabled link unfollowable', () => {
    render(<ListItemV2 title="Record" href="/r/1" disabled />);
    const link = screen.getByText('Record').closest('a') as HTMLAnchorElement;
    expect(link).not.toHaveAttribute('href');
    expect(link).toHaveAttribute('aria-disabled', 'true');
    expect(link).toHaveAttribute('tabindex', '-1');
  });

  it('hides the chevron on request and passes control props through', () => {
    const { container } = render(
      <ListItemV2 title="Record" href="/r" chevron={false} controlProps={{ target: '_blank', rel: 'noreferrer' }} />,
    );
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByRole('link')).toHaveAttribute('target', '_blank');
  });
});
