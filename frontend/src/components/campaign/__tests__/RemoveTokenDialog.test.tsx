/**
 * Remove token says what goes with the token, its hit points named as the
 * campaign's game system names them.
 */

import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import RemoveTokenDialog from '../RemoveTokenDialog';

const MESSAGE = (word: string) =>
  `Remove "Harbour Crab" from this map? The token is deleted along with its ${word}, conditions and notes, and this cannot be undone.`;

it("names the token's hit points by the word it is given", () => {
  render(<RemoveTokenDialog token={{ name: 'Harbour Crab' }} hitPoints="Stamina" onConfirm={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByText(MESSAGE('Stamina'))).toBeInTheDocument();
});

it('says hit points when given no word', () => {
  render(<RemoveTokenDialog token={{ name: 'Harbour Crab' }} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  expect(screen.getByText(MESSAGE('hit points'))).toBeInTheDocument();
});
