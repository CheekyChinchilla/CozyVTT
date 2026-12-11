// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/** A creature's stat block as a Horror d100 campaign shows it. */

import type { NpcStatBlock } from '@/types';
import { GameSystem } from '@/types';
import { StatBlockActionSections, StatBlockDetailLines } from './statBlockSections';
import { ABILITY_KEYS } from '@/utils/rules/fifthEdition';
import { scoreLabel } from './creatureModel';

export default function HorrorD100StatBlockView({ statBlock, tokenName }: { statBlock: NpcStatBlock; tokenName: string }) {
  return (
    <div className="space-y-2 text-xs">
      {/* Header */}
      <div className="border-b-2 border-success/40 pb-1.5">
        <h3 className="text-sm font-bold text-success-ink">{tokenName}</h3>
        {statBlock.creatureType && (
          <div className="text-ink-secondary italic">{statBlock.creatureType}</div>
        )}
      </div>

      {/* Characteristics, kept in the stat block's six score slots (scoreLabel) */}
      <div className="grid grid-cols-6 gap-1 text-center bg-success/10 rounded-sm p-1.5">
        {ABILITY_KEYS.map((ab) => (
          <div key={ab}>
            <div className="text-[9px] font-bold text-success-ink uppercase">{scoreLabel(GameSystem.HORROR_D100, ab)}</div>
            <div className="text-ink">{statBlock.abilities[ab]}</div>
          </div>
        ))}
      </div>

      {/* Combat stats */}
      <div className="flex gap-4 flex-wrap text-ink">
        <div><span className="font-semibold text-success-ink">Armor</span> {statBlock.ac}</div>
        {statBlock.hpMax != null && (
          <div><span className="font-semibold text-success-ink">HP</span> {statBlock.hpMax}</div>
        )}
        <div><span className="font-semibold text-success-ink">Move</span> {statBlock.speed}</div>
      </div>

      <StatBlockDetailLines statBlock={statBlock} accentColor="success" skillsAs="percent" />
      <StatBlockActionSections statBlock={statBlock} accentColor="success" />
    </div>
  );
}
