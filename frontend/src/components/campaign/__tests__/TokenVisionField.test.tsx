import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TokenRotationField from '../TokenRotationField';
import TokenVisionField from '../TokenVisionField';

describe('TokenVisionField', () => {
  it('shows the value and the units', () => {
    render(<TokenVisionField value={12} onChange={() => {}} scale={{ perCell: 5, unit: 'ft' }} />);
    expect((screen.getByLabelText('Darkvision in grid squares') as HTMLInputElement).value).toBe('12');
    expect(screen.getByText(/0 = none, 12 = 60 ft/)).toBeTruthy();
  });

  it('works the hint out from the map\'s own scale and unit', () => {
    // 12 squares is 60 ft only at the usual 5 ft a square; a map at 10 ft
    // a square says so
    render(<TokenVisionField value={12} onChange={() => {}} scale={{ perCell: 10, unit: 'ft' }} />);
    expect(screen.getByText(/12 = 120 ft/)).toBeTruthy();
  });

  it.each([[1.5, 'm', '18 m'], [2, 'm', '24 m'], [0.55, 'km', '6.6 km']] as const)('at %d %s a square says 12 is %s', (perCell, unit, words) => {
    render(<TokenVisionField value={12} onChange={() => {}} scale={{ perCell, unit }} />);
    expect(screen.getByText(`How far this token makes things out with no light. 0 = none, 12 = ${words} on this map. Lit things are seen at any distance.`)).toBeInTheDocument();
  });

  it('reports a whole number of squares, clamped to the token bounds', () => {
    const onChange = vi.fn();
    render(<TokenVisionField value={0} onChange={onChange} scale={{ perCell: 5, unit: 'ft' }} />);
    const input = screen.getByLabelText('Darkvision in grid squares');
    fireEvent.change(input, { target: { value: '6' } });
    fireEvent.change(input, { target: { value: '-3' } });
    fireEvent.change(input, { target: { value: '999' } });
    fireEvent.change(input, { target: { value: '7.6' } });
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([6, 0, 200, 8]);
  });

  it('commits once, on blur or Enter, with the final value', () => {
    const onCommit = vi.fn();
    render(<TokenVisionField value={0} onCommit={onCommit} scale={{ perCell: 5, unit: 'ft' }} />);
    const input = screen.getByLabelText('Darkvision in grid squares');
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '12' } });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([12]);
    fireEvent.change(input, { target: { value: '999' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([12, 200]);
  });

  it('does not commit a value that did not change, and reads a cleared field as none', () => {
    const onCommit = vi.fn();
    render(<TokenVisionField value={5} onCommit={onCommit} scale={{ perCell: 5, unit: 'ft' }} />);
    const input = screen.getByLabelText('Darkvision in grid squares') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([0]);
    expect(input.value).toBe('0');
  });

  it.each([
    ['Darkvision in grid squares', (value: number, onCommit: (n: number) => void) => <TokenVisionField value={value} onCommit={onCommit} scale={{ perCell: 5, unit: 'ft' }} />],
    ['Facing in degrees clockwise', (value: number, onCommit: (n: number) => void) => <TokenRotationField value={value} onCommit={onCommit} />],
  ])('%s keeps what is being typed when the token is changed on another screen, and follows it otherwise', (name, field) => {
    const onCommit = vi.fn();
    const { rerender } = render(field(45, onCommit));
    const input = screen.getByLabelText(name);
    rerender(field(90, onCommit));
    expect(input).toHaveValue(90);
    fireEvent.change(input, { target: { value: '1' } });
    rerender(field(60, onCommit));
    expect(input).toHaveValue(1);
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.blur(input);
    expect(onCommit.mock.calls).toEqual([[12]]);
    rerender(field(12, onCommit));
    rerender(field(30, onCommit));
    expect(input).toHaveValue(30);
  });

  it.each([
    ['Darkvision in grid squares', '12', 12, (value: number, onCommit: (n: number) => void) => <TokenVisionField value={value} onCommit={onCommit} scale={{ perCell: 5, unit: 'ft' }} />],
    ['Facing in degrees clockwise', '12', 12, (value: number, onCommit: (n: number) => void) => <TokenRotationField value={value} onCommit={onCommit} />],
    ['Facing in degrees clockwise', '450', 90, (value: number, onCommit: (n: number) => void) => <TokenRotationField value={value} onCommit={onCommit} />],
  ])('%s follows its token once %s was saved on another screen, or was put back to it here', (name, typed, saved, field) => {
    const onCommit = vi.fn();
    const { rerender } = render(field(45, onCommit));
    const input = screen.getByLabelText(name);
    fireEvent.change(input, { target: { value: typed } });
    rerender(field(saved, onCommit));
    rerender(field(30, onCommit));
    expect(input).toHaveValue(30);
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.change(input, { target: { value: '30' } });
    rerender(field(60, onCommit));
    expect(input).toHaveValue(60);
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('leaves what is typed in a form that saves later as it is typed', () => {
    const Form = () => {
      const [squares, setSquares] = useState(12);
      return <TokenVisionField value={squares} onChange={setSquares} scale={{ perCell: 5, unit: 'ft' }} />;
    };
    render(<Form />);
    const input = screen.getByLabelText('Darkvision in grid squares');
    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue(null);
    fireEvent.change(input, { target: { value: '7.6' } });
    expect(input).toHaveValue(7.6);
    fireEvent.blur(input);
    expect(input).toHaveValue(8);
  });

  it('goes to its box when its label is clicked, as the facing beside it in Edit Token does', async () => {
    render(<TokenVisionField value={5} onCommit={() => {}} scale={{ perCell: 5, unit: 'ft' }} />);
    await userEvent.click(screen.getByText('Darkvision'));
    expect(screen.getByLabelText('Darkvision in grid squares')).toHaveFocus();
    render(<TokenRotationField value={90} onCommit={() => {}} />);
    await userEvent.click(screen.getByText('Facing'));
    expect(screen.getByLabelText('Facing in degrees clockwise')).toHaveFocus();
  });
});
