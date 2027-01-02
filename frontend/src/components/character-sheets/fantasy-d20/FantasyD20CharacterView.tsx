// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * FantasyD20CharacterView Component
 *
 * Displays Fantasy d20 character sheet in read-only mode.
 * Implements the 5-tier proficiency system, bulk inventory, and Fantasy d20 mechanics.
 */

import React, { useEffect, useId, useState } from 'react';
import { namesApart } from '@/utils/namesApart';
import {
  Heart,
  Shield,
  Eye,
  Sparkles,
  Package,
  BookOpen,
  User,
  Coins,
  Target,
  Zap,
  Skull,
  Edit,
  Dices,
} from 'lucide-react';
import ProficiencyIndicator, {
  ProficiencyRank,
} from './components/ProficiencyIndicator';
import FeatsList from './components/FeatsList';
import StrikesList from './components/StrikesList';
import BulkTracker from './components/BulkTracker';
import { fantasyD20LoreName } from '../../../utils/characterRolls';
import { readFeatureEntriesForEditing } from '../../../utils/featureEntries';
import { isNamelessText } from '../refusals';
import { nameOr } from '../unnamed';
import { fantasyD20InitiativeBonus } from '../../../utils/rules/initiative';
import {
  fantasyD20ArmorClass,
  fantasyD20ClassDC,
  fantasyD20PerceptionTotal,
  fantasyD20SaveTotal,
  fantasyD20SkillTotal,
  fantasyD20SpellAttack,
  fantasyD20SpellDC,
} from '../../../utils/rules/fantasyD20';
import type { Character } from '../../../types';
import type {
  FantasyD20CharacterData,
  FantasyD20Skill,
  FantasyD20SpellSlots,
} from '../../../types/game-systems';
import { isHexColor } from '@/utils/styleAllowlists';
import { COLOR_PRESETS } from './colorPresets';
import { readFantasyD20SpellSlots } from './spellcastingEntries';
import { headerInk, headerGradient } from '@/utils/themeColor';
import { ROLL_FOCUS_RING, rollControl, rollTarget, useSheetRolls } from '../useSheetRolls';
import type { RollMode } from '@/utils/rollModes';

interface FantasyD20CharacterViewProps {
  character: Character;
  onEdit?: () => void;
  /** The Edit button, which has the keyboard once the editor closes. */
  editRef?: React.Ref<HTMLButtonElement>;
  /** Called when the user clicks a rollable stat. Omit outside campaign context. */
  onRoll?: (expression: string, purpose: string) => void;
  /** The sheet's Roll mode, for every d20 test a click rolls. Normal without one. */
  rollMode?: RollMode;
}

/**
 * Format modifier with sign
 */
const formatModifier = (mod: number): string => {
  return mod >= 0 ? `+${mod}` : `${mod}`;
};

/**
 * Format spell rank
 */
const formatSpellRank = (rank: number): string => {
  if (rank === 0) return 'Cantrip';
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const v = rank % 100;
  return rank + (suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0]);
};

export const FantasyD20CharacterView: React.FC<FantasyD20CharacterViewProps> = ({
  character,
  onEdit,
  editRef,
  onRoll,
  rollMode,
}) => {
  const data = character.data as FantasyD20CharacterData;
  const [selectedColor, setSelectedColor] = useState(COLOR_PRESETS[0]);
  const [isCustomColor, setIsCustomColor] = useState(false);
  const [customColorHex, setCustomColorHex] = useState('');
  const { roll: handleRoll, rollTest, rootProps: rollRoot, menu: rollMenu } = useSheetRolls(onRoll, character.gameSystem, rollMode);
  // The senses written under Perception, which its roll is described by.
  const sensesId = useId();

  // Load saved color preference from character data
  useEffect(() => {
    if (data.themeColor) {
      const savedColor = COLOR_PRESETS.find(c => c.name === data.themeColor);
      if (savedColor) {
        setSelectedColor(savedColor);
        setIsCustomColor(false);
      } else if (isHexColor(data.themeColor)) {
        setCustomColorHex(data.themeColor);
        setIsCustomColor(true);
      }
    }
  }, [data.themeColor]);

  // Render character header with name, class, level, and basic info
  const renderHeader = () => {
    const headerStyle = isCustomColor
      ? { background: headerGradient(customColorHex) }
      : {};

    // Light text on a dark header and dark on a light one, chosen as the
    // editor chooses it, for a preset as for a custom colour.
    const ink = headerInk(isCustomColor ? customColorHex : selectedColor.hex);

    const headerClasses = isCustomColor
      ? `${ink.text} ${ink.ring} p-3 sm:p-6 rounded-t-lg relative`
      : `bg-linear-to-r/srgb ${selectedColor.from} ${selectedColor.to} ${ink.text} ${ink.ring} p-3 sm:p-6 rounded-t-lg relative`;

    return (
      <div data-sheet-header className={headerClasses} style={headerStyle}>
        {/* Edit Button */}
        {onEdit && (
          <button
            ref={editRef}
            onClick={onEdit}
            className={`ml-auto mb-3 w-fit sm:absolute sm:top-4 sm:right-4 sm:mb-0 px-4 py-2 ${ink.button} rounded-lg transition-colors flex items-center space-x-2 font-medium`}
            title="Edit character"
          >
            <Edit className="w-4 h-4" />
            <span>Edit</span>
          </button>
        )}

      {/* Below sm, Edit is in the flow above this row and the experience and
          hero points go under the name; from sm up the row clears the corner
          Edit sits in. */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-0 sm:pr-24">
        <div className="flex items-start space-x-4 min-w-0">
          {/* Token Image */}
          {character.tokenImageUrl && (
            <img
              src={character.tokenImageUrl}
              alt={data.characterName}
              className={`w-24 h-24 rounded-full border-4 ${ink.border} object-cover`}
            />
          )}

          {/* Character Info */}
          <div className="min-w-0">
            <h2 className="text-3xl font-bold mb-2">{data.characterName}</h2>
            <div className="flex items-center flex-wrap gap-2">
              <span className={`px-3 py-1 ${ink.chip} rounded-full text-sm font-medium`}>
                Level {data.level} {data.class}
              </span>
              <span className={`px-3 py-1 ${ink.chipFaint} rounded-full text-sm`}>
                {data.ancestry} ({data.heritage})
              </span>
              <span className={`px-3 py-1 ${ink.chipFaint} rounded-full text-sm`}>
                {data.background}
              </span>
              {/* Deity and alignment: on the sheet and in the schema, but shown
                  nowhere in the app until now. */}
              {data.deity && (
                <span className={`px-3 py-1 ${ink.chipFaint} rounded-full text-sm`}>
                  {data.deity}
                </span>
              )}
              {data.alignment && (
                <span className={`px-3 py-1 ${ink.chipFaint} rounded-full text-sm`}>
                  {data.alignment}
                </span>
              )}
            </div>
            {data.playerName && (
              <div className="mt-2 text-sm">
                Player: {data.playerName}
              </div>
            )}
          </div>
        </div>

        <div className="sm:text-right">
          <div className="text-xs mb-1">Experience Points</div>
          <div className="text-2xl font-bold">{data.experiencePoints || 0}</div>
          {data.heroPoints !== undefined && (
            <div className="mt-2">
              <div className="text-xs mb-1">Hero Points</div>
              <div className="text-xl font-bold">
                {data.heroPoints} / 3
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    );
  };

  // Render ability scores in a grid
  const renderAttributes = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-4 flex items-center">
        <User className="w-5 h-5 mr-2" />
        Ability Scores
      </h3>
      <div className="grid grid-cols-3 md:grid-cols-6 gap-4">
        {(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const).map((ability) => {
          const abilityData = data.attributes?.[ability] || { score: 10, modifier: 0 };
          const expr = abilityData.modifier >= 0 ? `1d20+${abilityData.modifier}` : `1d20${abilityData.modifier}`;
          const purpose = `${ability.charAt(0).toUpperCase() + ability.slice(1)} Check`;
          return (
            <div
              key={ability}
              className={`flex flex-col items-center rounded-lg p-1 transition-colors group ${onRoll ? `cursor-pointer hover:bg-ink/10 select-none [-webkit-touch-callout:none] ${ROLL_FOCUS_RING}` : ''}`}
              onClick={onRoll ? () => rollTest(expr, purpose) : undefined}
              {...(onRoll ? { ...rollTarget(expr, purpose, character.gameSystem), ...rollControl(`Roll ${purpose}, ${formatModifier(abilityData.modifier)}`) } : undefined)}
            >
              <div className="text-xs font-semibold text-ink-secondary uppercase tracking-wide mb-1">
                {ability.slice(0, 3)}
              </div>
              <div className="relative w-16 h-16 rounded-full bg-accent flex items-center justify-center shadow-lg border-2 border-accent-hover">
                <span className="text-2xl font-bold text-accent-text">
                  {formatModifier(abilityData.modifier)}
                </span>
                {onRoll && (
                  <div className="absolute -bottom-1 -right-1 opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity pointer-events-none">
                    <div className="w-4 h-4 rounded-full bg-accent flex items-center justify-center shadow-sm">
                      <Dices className="w-2.5 h-2.5 text-accent-text" />
                    </div>
                  </div>
                )}
              </div>
              <div className="text-sm font-semibold text-ink-secondary mt-2">
                {abilityData.score}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  // Render saving throws with proficiency ranks
  const renderSavingThrows = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-3 flex items-center">
        <Shield className="w-5 h-5 mr-2" />
        Saving Throws
      </h3>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(['fortitude', 'reflex', 'will'] as const).map((save) => {
          const saveData = data.savingThrows?.[save] || {
            proficiencyRank: 'untrained',
            bonus: 0,
            itemBonus: 0,
          };
          // Worked out from its parts, as the editor saves it.
          const saveBonus = fantasyD20SaveTotal(data, save);
          const expr = saveBonus >= 0 ? `1d20+${saveBonus}` : `1d20${saveBonus}`;
          const purpose = `${save.charAt(0).toUpperCase() + save.slice(1)} Save`;
          return (
            <div
              key={save}
              className={`bg-paper border border-ink/10 rounded-lg p-3 flex items-center justify-between group ${onRoll ? `cursor-pointer hover:bg-accent/10 hover:border-accent/30 select-none [-webkit-touch-callout:none] ${ROLL_FOCUS_RING}` : ''}`}
              onClick={onRoll ? () => rollTest(expr, purpose) : undefined}
              {...(onRoll ? { ...rollTarget(expr, purpose, character.gameSystem), ...rollControl(`Roll ${purpose}, ${formatModifier(saveBonus)}`) } : undefined)}
            >
              <div className="flex items-center space-x-2">
                <ProficiencyIndicator rank={saveData.proficiencyRank as ProficiencyRank} />
                <span className="font-semibold text-ink capitalize">{save}</span>
                {onRoll && <Dices className="w-3.5 h-3.5 text-accent-ink opacity-0 group-hover:opacity-60 [@media(hover:none)]:opacity-60 transition-opacity" />}
              </div>
              <span className="text-2xl font-bold text-accent-ink">
                {formatModifier(saveBonus)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  // Render perception with proficiency
  const renderPerception = () => {
    const perception = data.perception || {
      proficiencyRank: 'untrained',
      bonus: 0,
      senses: [],
    };

    return (
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3 flex items-center">
          <Eye className="w-5 h-5 mr-2" />
          Perception
        </h3>
        {(() => {
          const perceptionBonus = fantasyD20PerceptionTotal(data);
          const expr = perceptionBonus >= 0 ? `1d20+${perceptionBonus}` : `1d20${perceptionBonus}`;
          const hasSenses = !!perception.senses && perception.senses.length > 0;
          return (
            <div
              className={`bg-paper border border-ink/10 rounded-lg p-4 flex items-center justify-between group ${onRoll ? `cursor-pointer hover:bg-accent/10 hover:border-accent/30 select-none [-webkit-touch-callout:none] ${ROLL_FOCUS_RING}` : ''}`}
              onClick={onRoll ? () => rollTest(expr, 'Perception') : undefined}
              {...(onRoll ? { ...rollTarget(expr, 'Perception', character.gameSystem), ...rollControl(`Roll Perception, ${formatModifier(perceptionBonus)}`) } : undefined)}
              aria-describedby={onRoll && hasSenses ? sensesId : undefined}
            >
              <div className="flex items-center space-x-3">
                <ProficiencyIndicator rank={perception.proficiencyRank as ProficiencyRank} size="lg" />
                <div>
                  <div className="flex items-center gap-1 text-xs text-ink-secondary uppercase tracking-wide">
                    Perception
                    {onRoll && <Dices className="w-3 h-3 text-accent-ink opacity-0 group-hover:opacity-60 [@media(hover:none)]:opacity-60 transition-opacity" />}
                  </div>
                  {hasSenses && (
                    <div id={sensesId} className="text-xs text-ink-muted mt-1">
                      {perception.senses.join(', ')}
                    </div>
                  )}
                </div>
              </div>
              <span className="text-3xl font-bold text-accent-ink">
                {formatModifier(perceptionBonus)}
              </span>
            </div>
          );
        })()}
      </div>
    );
  };

  // Render AC, Class DC, Initiative, Speed
  const renderCombatStats = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* Armor Class */}
      <div className="bg-info/10 border-2 border-info/30 rounded-lg p-4">
        <h3 className="text-sm font-bold text-info-ink mb-2 flex items-center">
          <Shield className="w-4 h-4 mr-2" />
          Armor Class
        </h3>
        <div className="flex items-center justify-between">
          <ProficiencyIndicator
            rank={data.armorClass?.proficiencyRank as ProficiencyRank || 'untrained'}
          />
          <span className="text-4xl font-bold text-info-ink">
            {/* Derived, like initiative below: the stored total was printed
                as-is, and the built-in Fighter's was one too high. */}
            {fantasyD20ArmorClass(data)}
          </span>
        </div>
        {data.armorClass?.capDex !== null && data.armorClass?.capDex !== undefined && (
          <div className="text-xs text-info-ink mt-2">
            DEX Cap: {formatModifier(data.armorClass.capDex)}
          </div>
        )}
      </div>

      {/* Class DC */}
      <div className="bg-spirit/10 border-2 border-spirit/30 rounded-lg p-4">
        <h3 className="text-sm font-bold text-spirit-ink mb-2 flex items-center">
          <Target className="w-4 h-4 mr-2" />
          Class DC
        </h3>
        <div className="flex items-center justify-between">
          <ProficiencyIndicator
            rank={data.classDC?.proficiencyRank as ProficiencyRank || 'untrained'}
          />
          <span className="text-4xl font-bold text-spirit-ink">
            {fantasyD20ClassDC(data)}
          </span>
        </div>
        {data.classDC?.keyAttribute && (
          <div className="text-xs text-spirit-ink mt-2 capitalize">
            Key: {data.classDC.keyAttribute}
          </div>
        )}
      </div>

      {/* Initiative */}
      <div className="bg-warning/10 border-2 border-warning/30 rounded-lg p-4">
        <h3 className="text-sm font-bold text-warning-ink mb-2 flex items-center">
          <Zap className="w-4 h-4 mr-2" />
          Initiative
        </h3>
        <div className="flex items-center justify-between">
          <span className="text-xs text-warning-ink capitalize">
            {data.initiative?.usedStat || 'perception'}
          </span>
          <span className="text-4xl font-bold text-warning-ink">
            {/* Derived rather than read from the stored `initiative.bonus`,
                which nothing kept in step: a character with Perception +6 read
                +0 here. The editor recalculates it on open, so only sheets
                nobody had re-saved were wrong — which is most of them. This is
                also the number the server rolls, so the two cannot disagree. */}
            {formatModifier(fantasyD20InitiativeBonus(data))}
          </span>
        </div>
      </div>

      {/* Speed */}
      <div className="bg-success/10 border-2 border-success/30 rounded-lg p-4">
        <h3 className="text-sm font-bold text-success-ink mb-2">Speed</h3>
        <div className="text-3xl font-bold text-success-ink">
          {data.speed?.land ?? 30} ft.
        </div>
        {data.speed?.other && data.speed.other.length > 0 && (
          <div className="text-xs text-success-ink mt-2">
            {data.speed.other.join(', ')}
          </div>
        )}
      </div>
    </div>
  );

  // Render HP and conditions
  const renderHitPoints = () => (
    <div className="bg-danger/10 border-2 border-danger/30 rounded-lg p-4">
      <h3 className="text-lg font-bold text-danger-ink mb-3 flex items-center">
        <Heart className="w-5 h-5 mr-2" />
        Hit Points
      </h3>
      <div className="grid grid-cols-3 gap-4 mb-3">
        <div>
          <div className="text-xs font-semibold text-danger-ink mb-1">Maximum</div>
          <div className="text-3xl font-bold text-danger-ink">{data.hp?.maximum || 0}</div>
        </div>
        <div>
          <div className="text-xs font-semibold text-danger-ink mb-1">Current</div>
          <div className="text-3xl font-bold text-danger-ink">{data.hp?.current || 0}</div>
        </div>
        <div>
          <div className="text-xs font-semibold text-danger-ink mb-1">Temporary</div>
          <div className="text-3xl font-bold text-info-ink">{data.hp?.temporary || 0}</div>
        </div>
      </div>

      {/* Resistances, Immunities, Weaknesses */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
        {data.hp?.resistances && data.hp.resistances.length > 0 && (
          <div>
            <span className="font-semibold text-success-ink">Resistances:</span>{' '}
            {data.hp.resistances.join(', ')}
          </div>
        )}
        {data.hp?.immunities && data.hp.immunities.length > 0 && (
          <div>
            <span className="font-semibold text-info-ink">Immunities:</span>{' '}
            {data.hp.immunities.join(', ')}
          </div>
        )}
        {data.hp?.weaknesses && data.hp.weaknesses.length > 0 && (
          <div>
            <span className="font-semibold text-danger-ink">Weaknesses:</span>{' '}
            {data.hp.weaknesses.join(', ')}
          </div>
        )}
      </div>

      {/* Death and Dying */}
      {((data.deathAndDying?.dying ?? 0) > 0 ||
        (data.deathAndDying?.wounded ?? 0) > 0 ||
        (data.deathAndDying?.doomed ?? 0) > 0) && (
        <div className="mt-3 pt-3 border-t border-danger/30">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-1 text-sm">
            <div className="flex items-center space-x-1">
              <Skull className="w-4 h-4 text-danger-ink" />
              <span className="font-semibold text-danger-ink">Dying:</span>
              <span className="text-danger-ink">{data.deathAndDying?.dying || 0}</span>
            </div>
            <div>
              <span className="font-semibold text-warning-ink">Wounded:</span>
              <span className="text-warning-ink"> {data.deathAndDying?.wounded || 0}</span>
            </div>
            <div>
              <span className="font-semibold text-spirit-ink">Doomed:</span>
              <span className="text-spirit-ink"> {data.deathAndDying?.doomed || 0}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Render skills with proficiency ranks
  const renderSkills = () => {
    const skills = data.skills || {};
    const loreSkills = data.loreSkills || [];
    const loreNames = namesApart(loreSkills.map((lore) => fantasyD20LoreName(lore.name)));

    return (
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Skills</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {(Object.entries(skills) as [string, FantasyD20Skill][]).map(([skillName, skillData]) => {
            const displayName = skillName
              .replace(/([A-Z])/g, ' $1')
              .replace(/^./, (str) => str.toUpperCase())
              .trim();
            const skillBonus = fantasyD20SkillTotal(data, skillData);
            const expr = skillBonus >= 0 ? `1d20+${skillBonus}` : `1d20${skillBonus}`;
            const purpose = `${displayName} Check`;

            return (
              <div
                key={skillName}
                className={`bg-paper border border-ink/10 rounded-sm p-2 flex items-center justify-between group ${onRoll ? `cursor-pointer hover:bg-accent/10 hover:border-accent/30 select-none [-webkit-touch-callout:none] ${ROLL_FOCUS_RING}` : ''}`}
                onClick={onRoll ? () => rollTest(expr, purpose) : undefined}
                {...(onRoll ? { ...rollTarget(expr, purpose, character.gameSystem), ...rollControl(`Roll ${purpose}, ${formatModifier(skillBonus)}`) } : undefined)}
              >
                <div className="flex items-center space-x-2">
                  <ProficiencyIndicator rank={skillData.proficiencyRank as ProficiencyRank} size="sm" />
                  <span className="text-sm font-medium text-ink">{displayName}</span>
                  <span className="text-xs text-ink-muted">
                    ({skillData.attribute?.slice(0, 3).toUpperCase()})
                  </span>
                  {onRoll && <Dices className="w-3 h-3 text-accent-ink opacity-0 group-hover:opacity-60 [@media(hover:none)]:opacity-60 transition-opacity" />}
                </div>
                <span className="text-lg font-bold text-accent-ink">
                  {formatModifier(skillBonus)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Lore Skills */}
        {loreSkills.length > 0 && (
          <div className="mt-4">
            <h4 className="text-md font-semibold text-ink-secondary mb-2">Lore Skills</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {loreSkills.map((lore, index) => {
                const loreBonus = fantasyD20SkillTotal(data, lore);
                const expr = loreBonus >= 0 ? `1d20+${loreBonus}` : `1d20${loreBonus}`;
                const purpose = `${fantasyD20LoreName(lore.name)} Check`;
                return (
                  <div
                    key={index}
                    className={`bg-warning/10 border border-warning/30 rounded-sm p-2 flex items-center justify-between group ${onRoll ? `cursor-pointer hover:bg-accent/10 hover:border-accent/30 select-none [-webkit-touch-callout:none] ${ROLL_FOCUS_RING}` : ''}`}
                    onClick={onRoll ? () => rollTest(expr, purpose) : undefined}
                    {...(onRoll ? { ...rollTarget(expr, purpose, character.gameSystem), ...rollControl(`Roll ${loreNames[index]} Check, ${formatModifier(loreBonus)}`) } : undefined)}
                  >
                    <div className="flex items-center space-x-2">
                      <ProficiencyIndicator rank={lore.proficiencyRank as ProficiencyRank} size="sm" />
                      <span className="text-sm font-medium text-ink">{lore.name}</span>
                      {onRoll && <Dices className="w-3 h-3 text-accent-ink opacity-0 group-hover:opacity-60 [@media(hover:none)]:opacity-60 transition-opacity" />}
                    </div>
                    <span className="text-lg font-bold text-accent-ink">
                      {formatModifier(loreBonus)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Render strikes/attacks
  const renderStrikes = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-3">Strikes & Attacks</h3>
      <StrikesList
        strikes={data.strikes || []}
        onRollStrike={onRoll ? rollTest : undefined}
        onRollDamage={onRoll ? handleRoll : undefined}
      />
    </div>
  );

  // Render inventory and bulk
  const renderInventory = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-4 flex items-center">
        <Package className="w-5 h-5 mr-2" />
        Inventory & Equipment
      </h3>

      {/* Currency */}
      <div className="bg-paper border border-ink/10 rounded-lg p-3 mb-4">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center space-x-2">
            <Coins className="w-5 h-5 text-ink-secondary" />
            <span className="font-semibold text-ink">Currency</span>
          </div>
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 text-sm">
            <span><strong>{data.currency?.pp || 0}</strong> pp</span>
            <span><strong>{data.currency?.gp || 0}</strong> gp</span>
            <span><strong>{data.currency?.sp || 0}</strong> sp</span>
            <span><strong>{data.currency?.cp || 0}</strong> cp</span>
          </div>
        </div>
      </div>

      <BulkTracker inventory={data.inventory || []} currency={data.currency} strengthModifier={data.attributes?.strength?.modifier ?? 0} />

      {/* Treasure — recorded on the sheet but never shown here before. */}
      {data.treasure && (
        <div className="bg-paper border border-ink/10 rounded-lg p-3 mt-4">
          <h4 className="text-sm font-semibold text-ink-secondary mb-1">Treasure</h4>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.treasure}</p>
        </div>
      )}
    </div>
  );

  /**
   * Weapon and armour proficiencies, and any conditions currently on the
   * character. Both are edited on the sheet and neither was shown here, so a
   * player reading their own character could not see what they were trained in.
   */
  const renderProficienciesAndConditions = () => {
    const weapons = Object.entries(data.proficiencies?.weapons ?? {});
    const armor = Object.entries(data.proficiencies?.armor ?? {});
    const conditions = data.conditions ?? [];
    if (!weapons.length && !armor.length && !conditions.length) return null;

    return (
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-4 flex items-center">
          <Shield className="w-5 h-5 mr-2" />
          Proficiencies &amp; Conditions
        </h3>

        {conditions.length > 0 && (
          <div className="mb-4">
            <h4 className="text-sm font-semibold text-ink-secondary mb-2">Conditions</h4>
            <div className="flex flex-wrap gap-2">
              {conditions.map((condition, index) => (
                <span
                  key={index}
                  className="px-3 py-1 bg-danger/15 border border-danger/30 text-danger-ink rounded-full text-sm font-medium"
                >
                  {condition}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {weapons.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-2">Weapons</h4>
              <div className="space-y-1">
                {weapons.map(([kind, rank]) => (
                  <div key={kind} className="flex items-center justify-between text-sm">
                    <span className="capitalize text-ink-secondary">{kind}</span>
                    <ProficiencyIndicator rank={rank as ProficiencyRank} />
                  </div>
                ))}
              </div>
            </div>
          )}
          {armor.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-2">Armor</h4>
              <div className="space-y-1">
                {armor.map(([kind, rank]) => (
                  <div key={kind} className="flex items-center justify-between text-sm">
                    <span className="capitalize text-ink-secondary">{kind}</span>
                    <ProficiencyIndicator rank={rank as ProficiencyRank} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // Render feats organized by category
  const renderFeats = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-4 flex items-center">
        <BookOpen className="w-5 h-5 mr-2" />
        Feats
      </h3>
      <FeatsList feats={data.feats || {}} />
    </div>
  );

  // Render class features
  const renderClassFeatures = () => {
    // Read through the shared reader so a sheet holding plain names displays
    // the same as one whose features carry their rules text.
    const features = readFeatureEntriesForEditing(data.classFeatures).filter((feature) => feature.name.trim() || isNamelessText(feature));
    if (features.length === 0) return null;

    return (
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Class Features</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {features.map((feature, index) => (
            <div
              key={index}
              className="bg-info/10 border border-info/30 rounded-lg p-2 text-sm text-info-ink"
            >
              <span className="font-medium">{nameOr(feature.name, 'feature')}</span>
              {feature.description && (
                <p className="mt-1 text-xs text-ink-secondary whitespace-pre-wrap">
                  {feature.description}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Render spellcasting (if present)
  const renderSpellcasting = () => {
    if (!data.spellcasting) return null;

    const spellcasting = data.spellcasting;

    return (
      <div className="bg-spirit/10 border-2 border-spirit/30 rounded-lg p-4">
        <h3 className="text-lg font-bold text-spirit-ink mb-4 flex items-center">
          <Sparkles className="w-5 h-5 mr-2" />
          Spellcasting
        </h3>

        {/* Spellcasting Info */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div className="bg-paper border border-spirit/30 rounded-lg p-3">
            <div className="text-xs font-semibold text-spirit-ink mb-1">Tradition</div>
            <div className="font-bold text-spirit-ink capitalize">{spellcasting.tradition}</div>
          </div>
          <div className="bg-paper border border-spirit/30 rounded-lg p-3">
            <div className="text-xs font-semibold text-spirit-ink mb-1">Type</div>
            <div className="font-bold text-spirit-ink capitalize">{spellcasting.type}</div>
          </div>
          <div className="bg-paper border border-spirit/30 rounded-lg p-3">
            <div className="text-xs font-semibold text-spirit-ink mb-1">Key Attribute</div>
            <div className="font-bold text-spirit-ink capitalize">{spellcasting.keyAttribute}</div>
          </div>
        </div>

        {/* Spell Attack & DC */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
          <div className="bg-paper border border-spirit/30 rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <ProficiencyIndicator
                rank={spellcasting.spellAttackBonus?.proficiencyRank as ProficiencyRank || 'untrained'}
                size="sm"
              />
              <span className="text-sm font-semibold text-spirit-ink">Spell Attack</span>
            </div>
            <span className="text-2xl font-bold text-spirit-ink">
              {formatModifier(fantasyD20SpellAttack(data))}
            </span>
          </div>
          <div className="bg-paper border border-spirit/30 rounded-lg p-3 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              {/* The spellcasting rank, which the DC shares with the attack. */}
              <ProficiencyIndicator
                rank={spellcasting.spellAttackBonus?.proficiencyRank as ProficiencyRank || 'untrained'}
                size="sm"
              />
              <span className="text-sm font-semibold text-spirit-ink">Spell DC</span>
            </div>
            <span className="text-2xl font-bold text-spirit-ink">
              {fantasyD20SpellDC(data)}
            </span>
          </div>
        </div>

        {/* Cantrips */}
        {spellcasting.cantrips && spellcasting.cantrips.length > 0 && (
          <div className="mb-4">
            <h4 className="font-semibold text-spirit-ink mb-2">
              Cantrips ({formatSpellRank(spellcasting.cantrips[0]?.rank || 0)})
            </h4>
            <div className="flex flex-wrap gap-2">
              {spellcasting.cantrips.map((cantrip, index) => (
                <span
                  key={index}
                  className="px-3 py-1 bg-spirit/15 text-spirit-ink rounded-full text-sm font-medium"
                >
                  {cantrip.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Spell Slots */}
        <div className="mb-4">
          <h4 className="font-semibold text-spirit-ink mb-2">Spell Slots</h4>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((rank) => {
              // Read as the editor reads them: an older sheet's count under
              // `used`, and never more used than the total.
              const slot = readFantasyD20SpellSlots(spellcasting.slots)[rank.toString() as keyof FantasyD20SpellSlots];
              if (slot.total === 0) return null;

              // Never below none, whatever a sheet from elsewhere stores.
              const remaining = Math.max(0, slot.total - slot.expended);

              return (
                <div key={rank} className="bg-paper border border-spirit/30 rounded-lg p-2">
                  <div className="text-xs font-semibold text-spirit-ink text-center mb-1">
                    {formatSpellRank(rank)}
                  </div>
                  <div className="text-center">
                    <span className={`text-lg font-bold ${remaining > 0 ? 'text-spirit-ink' : 'text-ink-muted'}`}>
                      {remaining}
                    </span>
                    <span className="text-xs text-ink-muted"> / {slot.total}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Spells by Rank */}
        {spellcasting.spells && spellcasting.spells.length > 0 && (
          <div className="mb-4">
            <h4 className="font-semibold text-spirit-ink mb-2">Spells</h4>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((rank) => {
              const rankSpells = (spellcasting.spells ?? []).filter((s) => s.rank === rank);
              if (rankSpells.length === 0) return null;

              return (
                <div key={rank} className="mb-3">
                  <div className="text-sm font-semibold text-spirit-ink mb-1">
                    {formatSpellRank(rank)}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {rankSpells.map((spell, index) => (
                      <div
                        key={index}
                        className={`px-2 py-1 rounded text-sm ${
                          spell.prepared
                            ? 'bg-spirit/15 text-spirit-ink font-medium'
                            : 'bg-ink/10 text-ink-secondary'
                        }`}
                      >
                        {spell.name}
                        {spell.heightened && <span className="ml-1 text-xs">(H)</span>}
                        {spell.ritual && <span className="ml-1 text-xs">(R)</span>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Focus Spells */}
        {spellcasting.focusSpells &&
          spellcasting.focusSpells.spells &&
          spellcasting.focusSpells.spells.length > 0 && (
          <div className="mb-4">
            <div className="flex items-center justify-between mb-2">
              <h4 className="font-semibold text-spirit-ink">Focus Spells</h4>
              <span className="text-sm font-medium text-spirit-ink">
                {/* No more left than the pool holds, as the editor keeps it. */}
                {Math.min(spellcasting.focusSpells.focusPoints?.current ?? 0, spellcasting.focusSpells.focusPoints?.total ?? 0)} /{' '}
                {spellcasting.focusSpells.focusPoints?.total ?? 0} Focus Points
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {spellcasting.focusSpells.spells.map((spell, index) => (
                <span
                  key={index}
                  className="px-3 py-1 bg-info/10 text-info-ink rounded-full text-sm font-medium"
                >
                  {spell.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Rituals. A stored ritual may be a bare name or a name with the rank
            it is cast at — the schema accepts both, so read both. */}
        {spellcasting.rituals && spellcasting.rituals.length > 0 && (
          <div>
            <h4 className="font-semibold text-spirit-ink mb-2">Rituals</h4>
            <div className="space-y-2">
              {spellcasting.rituals.map((ritual, index) => (
                <div key={index} className="bg-paper border border-spirit/30 rounded-sm p-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-spirit-ink">
                      {typeof ritual === 'string' ? ritual : ritual.name}
                    </span>
                    {typeof ritual !== 'string' && (
                      <span className="text-xs text-spirit-ink">Rank {ritual.rank}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Innate Spells */}
        {spellcasting.innateSpells && spellcasting.innateSpells.length > 0 && (
          <div>
            <h4 className="font-semibold text-spirit-ink mb-2">Innate Spells</h4>
            <div className="space-y-2">
              {spellcasting.innateSpells.map((spell, index) => (
                <div key={index} className="bg-paper border border-spirit/30 rounded-sm p-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-spirit-ink">{spell.name}</span>
                    <span className="text-xs text-spirit-ink">{spell.frequency}</span>
                  </div>
                  {spell.notes && (
                    <div className="text-xs text-ink-secondary mt-1 whitespace-pre-wrap">{spell.notes}</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  // Render character background/bio
  const renderBio = () => (
    <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
      <h3 className="text-lg font-bold text-ink mb-4">Character Background</h3>

      {/* Personality */}
      {data.personality && (
        <div className="space-y-3 mb-4">
          {data.personality.traits && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-1">Personality Traits</h4>
              <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.personality.traits}</p>
            </div>
          )}
          {data.personality.ideals && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-1">Ideals</h4>
              <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.personality.ideals}</p>
            </div>
          )}
          {data.personality.bonds && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-1">Bonds</h4>
              <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.personality.bonds}</p>
            </div>
          )}
          {data.personality.flaws && (
            <div>
              <h4 className="text-sm font-semibold text-ink-secondary mb-1">Flaws</h4>
              <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.personality.flaws}</p>
            </div>
          )}
        </div>
      )}

      {/* Backstory */}
      {data.backstory && (
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-ink-secondary mb-1">Backstory</h4>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.backstory}</p>
        </div>
      )}

      {/* Appearance */}
      {data.appearance && (
        <div className="bg-paper border border-ink/10 rounded-lg p-3 mb-4">
          <h4 className="text-sm font-semibold text-ink-secondary mb-2">Appearance</h4>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs text-ink-secondary">
            {data.appearance.age && <div><strong>Age:</strong> {data.appearance.age}</div>}
            {data.appearance.height && <div><strong>Height:</strong> {data.appearance.height}</div>}
            {data.appearance.weight && <div><strong>Weight:</strong> {data.appearance.weight}</div>}
            {data.appearance.eyes && <div><strong>Eyes:</strong> {data.appearance.eyes}</div>}
            {data.appearance.skin && <div><strong>Skin:</strong> {data.appearance.skin}</div>}
            {data.appearance.hair && <div><strong>Hair:</strong> {data.appearance.hair}</div>}
          </div>
        </div>
      )}

      {/* Languages */}
      {data.languages && data.languages.length > 0 && (
        <div className="mb-4">
          <h4 className="text-sm font-semibold text-ink-secondary mb-1">Languages</h4>
          <div className="flex flex-wrap gap-1">
            {data.languages.map((lang: string, index: number) => (
              <span
                key={index}
                className="px-2 py-1 bg-accent/15 text-accent-ink text-xs rounded-full"
              >
                {lang}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Allies & Organizations */}
      {(data.alliesAndOrganizations?.name || data.alliesAndOrganizations?.description) && (
        <div className="bg-paper border border-ink/10 rounded-lg p-3 mb-4">
          <h4 className="text-sm font-semibold text-ink-secondary mb-1">
            {data.alliesAndOrganizations.name || 'Allies & Organizations'}
          </h4>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.alliesAndOrganizations.description}</p>
        </div>
      )}

      {/* Notes */}
      {data.notes && (
        <div className="bg-warning/10 border border-warning/30 rounded-lg p-3">
          <h4 className="text-sm font-semibold text-warning-ink mb-1">Notes</h4>
          <p className="text-sm text-ink-secondary whitespace-pre-wrap">{data.notes}</p>
        </div>
      )}
    </div>
  );

  return (
    <div className="bg-paper border-2 border-ink/10 rounded-lg overflow-hidden shadow-lg" {...rollRoot}>
      {renderHeader()}

      <div data-sheet-body className="p-3 sm:p-6 space-y-6">
        {renderAttributes()}
        {renderSavingThrows()}
        {renderPerception()}
        {renderCombatStats()}
        {renderHitPoints()}
        {renderSkills()}
        {renderStrikes()}
        {renderClassFeatures()}
        {renderFeats()}
        {renderSpellcasting()}
        {renderInventory()}
        {renderProficienciesAndConditions()}
        {renderBio()}
      </div>

      {/* Fortune / Misfortune, on a right-click or a press and hold of any d20 test */}
      {rollMenu}
    </div>
  );
};

export default FantasyD20CharacterView;
