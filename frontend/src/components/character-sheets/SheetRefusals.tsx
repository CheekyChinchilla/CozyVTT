/**
 * What keeps a sheet from being saved, above its tabs. Each line names the
 * tab its box is on and is a button that goes to the box.
 */
import { useEffect, useState } from 'react';
import type { SheetTab } from './SheetTabs';
import ErrorLine from '@/components/common/ErrorLine';
import type { Refusals } from './refusals';

interface SheetRefusalsProps<Id extends string> {
  /** What Save said that is about a box, by the box. */
  refusals: Refusals;
  tabs: SheetTab<Id>[];
  /** The tab a box is on, or null for one that every tab shows. */
  tabOf: (key: string) => Id | null;
  onOpenTab: (tab: Id) => void;
}

/** The box a message is about, or the first one marked where it is about several. */
const boxOf = (key: string): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('[data-asked]')].find((box) => box.dataset.asked === key)
  ?? document.querySelector<HTMLElement>('[data-sheet-body] [aria-invalid="true"]');

export default function SheetRefusals<Id extends string>({ refusals, tabs, tabOf, onOpenTab }: SheetRefusalsProps<Id>) {
  // Kept as state, so it is looked for once its tab has been drawn.
  const [goTo, setGoTo] = useState<{ key: string } | null>(null);
  useEffect(() => {
    if (goTo) boxOf(goTo.key)?.focus();
  }, [goTo]);

  // Each message once: six ability scores out of range say the same thing.
  const lines = Object.entries(refusals).filter(([, message], at, all) => message && all.findIndex(([, other]) => other === message) === at);
  if (lines.length === 0) return null;
  return (
    <ErrorLine className="mx-3 sm:mx-6 mt-4 px-3 py-2 text-sm text-danger-ink bg-danger/10 border border-danger/30 rounded-lg">
      <p className="font-semibold">This sheet can&apos;t be saved yet:</p>
      <ul className="list-disc pl-5">
        {lines.map(([key, message]) => {
          const tab = tabOf(key);
          const label = tabs.find(({ id }) => id === tab)?.label;
          return (
            <li key={message}>
              <button
                type="button"
                onClick={() => {
                  if (tab) onOpenTab(tab);
                  setGoTo({ key });
                }}
                className="touch-target text-left underline underline-offset-2"
              >
                {message}{label && ` (${label})`}
              </button>
            </li>
          );
        })}
      </ul>
    </ErrorLine>
  );
}
