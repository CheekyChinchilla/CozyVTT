/**
 * A row of links to the sections of an installed game system's sheet, for a
 * phone: the sheet is one long column there, so a sheet of six sections or
 * more starts with a button for each, which scrolls to it. A wider screen
 * has the sections in view, and a sheet of fewer is short enough to scroll.
 * Each section is held in an anchor the row finds by an id of its own, made
 * from the sheet's `useId` and the section's place, so two sheets open at
 * once keep apart. A button's text is the section's title, as the package
 * wrote it, drawn as text.
 */

import React, { type ReactNode } from 'react';

/** How many sections a sheet draws before it offers the row. */
export const SECTION_LINKS_FROM = 6;

/** What one link needs of a section. */
export interface SectionLink {
  readonly title: string;
}

/** The id of the anchor round the section at `index`, of the sheet whose `useId` is `prefix`. */
export const anchorId = (prefix: string, index: number): string => `${prefix}-section-${index}`;

/** The box a section sits in where the sheet offers links to it. */
export const Anchored: React.FC<{ id: string; children: ReactNode }> = ({ id, children }) => (
  <div id={id} tabIndex={-1} className="scroll-mt-4 focus:outline-hidden">{children}</div>
);

/** Scrolls to the box with `id` and moves keyboard focus into it; nothing where there is none. */
export function scrollToAnchor(id: string): void {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ block: 'start' });
  target.focus({ preventScroll: true });
}

interface SectionLinksProps {
  /** The sections drawn, in order. */
  sections: readonly SectionLink[];
  /** The sheet's `useId`. */
  prefix: string;
}

export const SectionLinks: React.FC<SectionLinksProps> = ({ sections, prefix }) => {
  return (
    <nav aria-label="Sections" className="sm:hidden flex flex-wrap gap-2">
      {sections.map((section, index) => (
        <button
          key={index}
          type="button"
          onClick={() => scrollToAnchor(anchorId(prefix, index))}
          className="touch-target max-w-full px-3 py-1 text-sm wrap-anywhere text-left rounded-lg bg-moss-green/10 text-brand-ink hover:bg-moss-green/15 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
        >
          {section.title}
        </button>
      ))}
    </nav>
  );
};
