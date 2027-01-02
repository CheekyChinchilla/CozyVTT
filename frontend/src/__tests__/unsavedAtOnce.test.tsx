/**
 * An editor holds the page from the first character typed in it.
 *
 * The sheet told its window that it had changed from an ordinary effect, so
 * the window took its hold in a later task. Someone removed from the campaign
 * in between had the editor closed, and what they had typed with it.
 */
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import CharacterSheetEditorModal from '@/components/character/CharacterSheetEditorModal';
import { useReportUnsaved, useUnsavedForm } from '@/components/campaign/libraryFormUnsaved';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { fifthEditionCharacter } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import { horrorD100Character } from '@/components/character-sheets/horror-d100/__tests__/sheetFixture';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { hasUnsavedWork } from '@/services/unsavedWork';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { Character, CharacterData } from '@/types';

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => {
  const auth = { user: { id: 'owner', platformRole: 'USER' }, authenticated: true };
  return { useAuth: () => auth };
});
vi.mock('@/services/api', () => {
  const api = { updateCharacter: vi.fn() };
  return { api, default: api };
});

/** Types as a browser does, outside what a test library wraps round it, and lets the task it is in end. */
async function typeOneCharacter(box: HTMLInputElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, `${box.value}x`);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  // What React does within the task, and nothing of a later one.
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
});
afterEach(() => vi.unstubAllGlobals());

const editors: Record<string, () => Character> = {
  '5E': fifthEditionCharacter,
  'Fantasy d20': fantasyD20Character,
  'Horror d100': horrorD100Character,
  Flexible: () => ({ ...fantasyD20Character(), gameSystem: null, data: { sections: [{ id: 'story', title: 'Story', type: 'text', value: 'Every word of it' }] } as CharacterData }),
  'an installed package': () => ({ ...fantasyD20Character(), gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow', grit: 41, motto: 'Steady' } as CharacterData }),
};

describe('the first character typed', () => {
  it.each(Object.keys(editors))('is held at once on a sheet of %s', async (system) => {
    render(<QueryClientProvider client={new QueryClient()}><CharacterSheetEditorModal character={editors[system]()} onClose={() => undefined} /></QueryClientProvider>);
    expect(hasUnsavedWork()).toBe(false);
    await typeOneCharacter((await screen.findAllByRole<HTMLInputElement>('textbox')).find((box) => box.tagName === 'INPUT')!);
    expect(hasUnsavedWork()).toBe(true);
  });

  it('is known at once of the form of a library', async () => {
    let asked = false;
    function Form({ tell }: { tell: (unsaved: boolean) => void }) {
      const [name, setName] = useState('');
      useReportUnsaved([name], false, tell);
      return <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />;
    }
    function Panel() {
      const { onUnsavedChange, leave, question } = useUnsavedForm('creature');
      return <><Form tell={onUnsavedChange} /><button type="button" onClick={() => leave(() => { asked = true; })}>Close</button>{question}</>;
    }
    render(<Panel />);
    await typeOneCharacter(screen.getByLabelText('Name'));
    screen.getByRole('button', { name: 'Close' }).click();
    expect(asked).toBe(false);
  });
});
