/**
 * A question whose answers are buttons answers the keys a browser gives its
 * own radio buttons. The format of a new document and the level of an API key
 * were a stop of Tab for each answer, and the arrows did nothing.
 */

import { useState } from 'react';
import { it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { radioKeys, radioTabIndex } from '../radioKeys';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));

function Question() {
  const [chosen, setChosen] = useState('one');
  return (
    <>
      <div role="radiogroup" aria-label="Which" onKeyDown={radioKeys}>
        {['one', 'two', 'three'].map((answer) => (
          <button key={answer} type="button" role="radio" aria-checked={chosen === answer} tabIndex={radioTabIndex(chosen === answer)} disabled={answer === 'two'} onClick={() => setChosen(answer)}>{answer}</button>
        ))}
      </div>
      <button type="button">After</button>
    </>
  );
}

it('is one stop of Tab, and the arrows choose, round the ends and past an answer that cannot be chosen', async () => {
  render(<Question />);
  await userEvent.tab();
  expect(screen.getByRole('radio', { name: 'one' })).toHaveFocus();
  for (const [key, answer] of [['ArrowRight', 'three'], ['ArrowDown', 'one'], ['ArrowUp', 'three'], ['ArrowLeft', 'one'], ['ArrowLeft', 'three']]) {
    await userEvent.keyboard(`{${key}}`);
    expect(screen.getByRole('radio', { name: answer }), key).toHaveFocus();
    expect(screen.getByRole('radio', { name: answer }), key).toBeChecked();
  }
  await userEvent.tab();
  expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
});

it('is how every such question of the app is answered', () => {
  const count = (source: string, what: RegExp) => [...source.matchAll(what)].length;
  const asked = sources.filter(([, source]) => /role="radio"/.test(source));
  expect(asked.length).toBeGreaterThanOrEqual(2);
  for (const [file, source] of asked) {
    expect(count(source, /tabIndex=\{radioTabIndex\(/g), file).toBe(count(source, /role="radio"/g));
    expect(count(source, /role="radiogroup"[^>]*onKeyDown=\{radioKeys\}/g), file).toBe(count(source, /role="radio"/g));
  }
});
