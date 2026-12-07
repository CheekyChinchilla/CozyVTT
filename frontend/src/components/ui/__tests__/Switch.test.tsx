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
});
