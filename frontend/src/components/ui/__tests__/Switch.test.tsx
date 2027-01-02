/**
 * The on/off switch used beside a setting's name and description.
 *
 * A switch in a row whose description wrapped was squeezed narrower than its
 * neighbours, so it keeps its size whatever the text beside it does, and it
 * is named by the label it sits beside.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Switch from '../Switch';
import { PRESET_THEMES, pageEnd } from '@/themes';
import { AA_LARGE, contrastRatioChannels } from '@/utils/color';
import { colourNamed } from '@/test/classColours';

function Labelled({ checked, onChange, disabled }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <div>
      <p id="night-mode">Night mode</p>
      <Switch checked={checked} onChange={onChange} labelledBy="night-mode" disabled={disabled} />
    </div>
  );
}

describe('Switch', () => {
  it('is a switch named by its label, showing its state', () => {
    render(<Labelled checked onChange={() => undefined} />);

    expect(screen.getByRole('switch', { name: 'Night mode' })).toHaveAttribute('aria-checked', 'true');
  });

  it('does not shrink beside a long description', () => {
    render(<Labelled checked={false} onChange={() => undefined} />);

    expect(screen.getByRole('switch', { name: 'Night mode' })).toHaveClass('shrink-0');
  });

  it('asks for the other state when pressed', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Labelled checked={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(<Labelled checked onChange={onChange} />);
    fireEvent.click(screen.getByRole('switch'));
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('submits no form it sits in', () => {
    render(<form><Switch checked={false} onChange={() => undefined} labelledBy="none" /></form>);

    expect(screen.getByRole('switch')).toHaveAttribute('type', 'button');
  });

  it('does nothing while disabled', () => {
    const onChange = vi.fn();
    render(<Labelled checked={false} onChange={onChange} disabled />);
    fireEvent.click(screen.getByRole('switch'));

    expect(onChange).not.toHaveBeenCalled();
  });

  // Off, its track was a third of the grey: 1.6:1 with the page, and a white
  // knob on it no more. The knob's place is what says on from off.
  it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('shows its knob on its track, and its track when off, in %s', (_name, theme) => {
    const fill = (element: Element | null) => {
      const name = [...(element?.classList ?? [])].find((part) => part.startsWith('bg-'));
      return colourNamed(name?.slice('bg-'.length) ?? '', theme);
    };
    const { rerender } = render(<Labelled checked onChange={() => undefined} />);
    const track = screen.getByRole('switch');
    expect(contrastRatioChannels(fill(track.firstElementChild), fill(track))).toBeGreaterThanOrEqual(AA_LARGE);

    rerender(<Labelled checked={false} onChange={() => undefined} />);
    expect(contrastRatioChannels(fill(track.firstElementChild), fill(track))).toBeGreaterThanOrEqual(AA_LARGE);
    for (const ground of [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)]) {
      expect(contrastRatioChannels(fill(track), ground)).toBeGreaterThanOrEqual(AA_LARGE);
    }
  });
});
