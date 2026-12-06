/**
 * The bar a sheet draws for a value that is spent and regained, such as
 * Sanity or a package's resource: filled as far as the value goes towards
 * what it is measured against, and never past either end.
 */
import { it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { ResourceBar } from '../ResourceBar';

const fill = (container: HTMLElement) => container.querySelector<HTMLElement>('.rounded-full > div');

it('fills as far as the value goes towards what it is measured against', () => {
  const { container, rerender } = render(<ResourceBar value={3} of={10} fillClassName="bg-brand/50" borderClassName="border-ink/20" />);
  expect(fill(container)?.style.width).toBe('30%');
  expect(fill(container)?.className).toContain('bg-brand/50');
  expect(container.querySelector('.rounded-full')?.className).toContain('border-ink/20');

  rerender(<ResourceBar value={2} of={3} fillClassName="bg-brand/50" borderClassName="border-ink/20" />);
  expect(fill(container)?.style.width).toBe('67%');
});

it('stops at either end, and is empty with nothing to measure against', () => {
  const { container, rerender } = render(<ResourceBar value={15} of={10} fillClassName="bg-brand/50" borderClassName="border-ink/20" />);
  expect(fill(container)?.style.width).toBe('100%');
  rerender(<ResourceBar value={-4} of={10} fillClassName="bg-brand/50" borderClassName="border-ink/20" />);
  expect(fill(container)?.style.width).toBe('0%');
  rerender(<ResourceBar value={5} of={0} fillClassName="bg-brand/50" borderClassName="border-ink/20" />);
  expect(fill(container)?.style.width).toBe('0%');
});
