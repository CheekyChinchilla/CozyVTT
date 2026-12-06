/**
 * The Sanity tracker's markup, held to a committed copy in each of its
 * states, so that a change to how it is built (its bar is drawn by the
 * shared ResourceBar) shows nothing different and behaves the same.
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { SanityTracker } from '../components/SanityTracker';

const onChange = { current: vi.fn(), starting: vi.fn() };

describe('the Sanity tracker draws the same markup', () => {
  it.each([
    ['stable', { current: 48, starting: 55, maximum: 94, blasphemousLore: 6 }],
    ['shaken', { current: 40, starting: 60, maximum: 80 }],
    ['fragile', { current: 30, starting: 60, maximum: 80 }],
    ['breaking', { current: 1, starting: 55, maximum: 1 }],
    ['past the start', { current: 70, starting: 55, maximum: 94 }],
    ['with no starting value', { current: 20, starting: 0, maximum: 80 }],
    ['with nothing at all', { current: 0, starting: 0, maximum: 0 }],
  ])('when %s', async (name, props) => {
    const { container } = render(<SanityTracker {...props} />);
    await expect(container.innerHTML).toMatchFileSnapshot(`./sanityTrackerMarkup/${name.replace(/ /g, '-')}.html`);
  });

  it('in the editor', async () => {
    const { container } = render(<SanityTracker current={40} starting={60} maximum={57} blasphemousLore={43} editable onChange={onChange} />);
    await expect(container.innerHTML).toMatchFileSnapshot('./sanityTrackerMarkup/editable.html');
  });
});
