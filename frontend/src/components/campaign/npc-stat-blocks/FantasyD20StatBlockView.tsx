// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/** A creature's stat block as a Fantasy d20 campaign shows it. */

import type { NpcStatBlock } from '@/types';
import { FANTASY_D20_ATTRIBUTE_LABELS, readAttributeModifiers } from './fantasyD20StatBlock';
import { StatBlockActionSections, StatBlockDetailLines } from './statBlockSections';
import { ABILITY_KEYS, formatModifier } from '@/utils/rules/fifthEdition';

// As a Fantasy d20 stat block prints it: the creature's level, its attribute
// modifiers (there is no score behind them) and Fort, Ref and Will. A 5E
// creature borrowed into the campaign keeps its challenge rating, called CR.
export default function FantasyD20StatBlockView({ statBlock, tokenName }: { statBlock: NpcStatBlock; tokenName: string }) {
  const modifiers = readAttributeModifiers(statBlock);

  return (
    <div className="space-y-2 text-xs">
      {/* Header */}
      <div className="border-b-2 border-danger/40 pb-1.5">
        <h3 className="text-sm font-bold text-danger-ink">{tokenName}</h3>
        <div className="flex gap-3 text-ink-secondary">
          {statBlock.creatureType && <span>{statBlock.creatureType}</span>}
          {statBlock.alignment && <span className="italic">{statBlock.alignment}</span>}
        </div>
      </div>

      {/* Key stats */}
      <div className="flex gap-4 flex-wrap text-ink">
        {typeof statBlock.level === 'number' ? (
          <div><span className="font-semibold text-danger-ink">Level</span> {statBlock.level}</div>
        ) : statBlock.challengeRating ? (
          <div><span className="font-semibold text-danger-ink">CR</span> {statBlock.challengeRating}</div>
        ) : null}
        <div><span className="font-semibold text-danger-ink">AC</span> {statBlock.ac}</div>
        {statBlock.hpMax != null && (
          <div>
            <span className="font-semibold text-danger-ink">HP</span> {statBlock.hpMax}
            {statBlock.hitDice && ` (${statBlock.hitDice})`}
          </div>
        )}
        <div><span className="font-semibold text-danger-ink">Speed</span> {statBlock.speed}</div>
      </div>

      {/* Attribute modifiers */}
      <div className="grid grid-cols-6 gap-1 text-center bg-danger/10 rounded-sm p-1.5">
        {ABILITY_KEYS.map((ab) => (
          <div key={ab}>
            <div className="text-[9px] font-bold text-danger-ink uppercase">{FANTASY_D20_ATTRIBUTE_LABELS[ab]}</div>
            <div className="text-ink">{formatModifier(modifiers[ab])}</div>
          </div>
        ))}
      </div>

      {/* Defenses & senses */}
      <StatBlockDetailLines statBlock={statBlock} accentColor="danger" fantasyD20 />

      {/* Abilities and actions */}
      <StatBlockActionSections statBlock={statBlock} accentColor="danger" />
    </div>
  );
}
