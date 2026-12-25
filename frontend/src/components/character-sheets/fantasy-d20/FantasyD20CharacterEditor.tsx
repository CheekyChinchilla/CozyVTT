// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * FantasyD20CharacterEditor Component
 *
 * Fully editable Fantasy d20 character sheet with all tabs,
 * auto-calculation, validation, color customization, and token upload.
 */

import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import {
  Target,
  Swords,
  Sparkles,
  Package,
  BookOpen,
  User,
  Save,
  X,
  Upload,
  Palette,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ProficiencyRank } from './components/ProficiencyIndicator';
import type { Character, CharacterData } from '../../../types';
import type {
  FantasyD20CharacterData,
  FantasyD20Skills,
  FantasyD20Spellcasting,
  FantasyD20ClassDC,
  FantasyD20Feats,
  FantasyD20SpellSlots,
} from '../../../types/game-systems';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { useServerConfigQuery } from '@/hooks/queries';
import { tokenPictureProblem, uploadTokenPicture } from '@/utils/tokenPicture';
import Button from '@/components/ui/Button';
import NumberField from '../../ui/NumberField';
import ListField, { parseCommaList, formatCommaList } from '../../ui/ListField';
import ListLimitNote, { listIsFull } from '../ListLimitNote';
import PortraitNotes from '../PortraitNotes';
import PortraitPicker from '../PortraitPicker';
import { fantasyD20InitiativeBonus } from '@/utils/rules/initiative';
import {
  fantasyD20ArmorClass,
  fantasyD20ClassDC,
  fantasyD20AttributeName,
  fantasyD20ProficiencyBonus,
  fantasyD20SpellAttack,
  fantasyD20SpellDC,
  fantasyD20SkillTotal,
  fantasyD20CheckPenalty,
  fantasyD20SaveTotal,
  fantasyD20PerceptionTotal,
  fantasyD20TotalBulk,
  fantasyD20BulkLimits,
  formatFantasyD20Bulk,
  fantasyD20MaxHitPoints,
  FANTASY_D20_ATTRIBUTE_NAMES,
} from '@/utils/rules/fantasyD20';
import { readFeatureEntries, readFeatureEntriesForEditing } from '@/utils/featureEntries';
import { THEME_COLOR_PATTERN } from '@/utils/styleAllowlists';
import { toStoredHexColor, HEX_COLOUR_HINT, headerInk } from '@/utils/themeColor';
import {
  readFantasyD20SpellSlots,
  readFantasyD20Cantrips,
  newFantasyD20Cantrip,
  newFantasyD20Spell,
  newFantasyD20FocusSpell,
  newFantasyD20Spellcasting,
} from './spellcastingEntries';
import { withFullSkillAttributes, fullAttributeName, editorTradition, editorCastingType } from './attributeNames';
import {
  FANTASY_D20_ITEM_BONUS_MAX,
  FANTASY_D20_ITEM_BONUS_MIN,
  SHEET_ABILITY_SCORE_MAX,
  SHEET_ABILITY_SCORE_MIN,
  SHEET_LIST_MAX,
  SHEET_LONG_TEXT_MAX,
  SHEET_NAME_MAX,
  SHEET_ROW_TAGS_MAX,
  SHEET_SHORT_TEXT_MAX,
  SPELL_SLOTS_MAX,
} from '@/constants/sheetLimits';
import { COLOR_PRESETS } from './colorPresets';
import { SheetTabs, sheetTabPanel, type SheetTab } from '../SheetTabs';

/**
 * The sheet as this editor holds it.
 *
 * `FantasyD20CharacterData` plus `themeColor`, the header colour chosen in the
 * editor. It is not part of the game system, but every system's schema
 * declares it, so it is saved with the sheet. The server stores the schema's
 * parsed sheet, so anything this editor writes has to be declared there too.
 */
interface FantasyD20FormData extends Omit<FantasyD20CharacterData, 'spellcasting'> {
  /** Absent, not null, for a sheet with none: the schema refuses null. */
  spellcasting?: FantasyD20EditorSpellcasting;
}

/**
 * Spellcasting as this editor manipulates it: the shared type, with rituals
 * narrowed to one shape.
 */
interface FantasyD20EditorSpellcasting extends Omit<FantasyD20Spellcasting, 'rituals'> {
  /**
   * Objects only. A stored ritual may be a bare name — that is all the schema
   * allowed until recently — so the initializer below normalises one into
   * `{ name, rank: 1 }` and the rest of the editor works with a single shape.
   * The name survives, so the upgrade costs nothing.
   */
  rituals?: { name: string; rank: number }[];
}

interface FantasyD20CharacterEditorProps {
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Called once a save has gone through and nothing was typed while it was in
   * flight, so the editor holds nothing unsaved and its host can close it.
   * With something typed meanwhile, the editor stays open with it instead.
   */
  onDone?: () => void;
  character: Character;
  onSave: (data: CharacterData, showToast?: boolean, tokenImageUrl?: string) => Promise<void>;
  onCancel: () => void;
  /** Whether to offer a token picture to upload; see CharacterSheetProps. */
  allowTokenPicture?: boolean;
}

type TabId = 'stats' | 'combat' | 'spells' | 'inventory' | 'feats' | 'bio';

/** The tab a refused box is on, so Save can open it. */
function tabOfError(key: string): TabId | null {
  if (key.startsWith('loreSkills.')) return 'stats';
  if (key.startsWith('strikes.')) return 'combat';
  if (key.startsWith('spellcasting.')) return 'spells';
  if (key.startsWith('inventory.')) return 'inventory';
  if (key.startsWith('feats.')) return 'feats';
  return null;
}

/**
 * Errors the list above the sheet leaves out: a failed save and a refused
 * picture are not about a box, and the colour's is shown in the colour picker,
 * which Save opens.
 */
const NOT_IN_SUMMARY = new Set(['submit', 'tokenImage', 'themeColor']);

const TABS: SheetTab<TabId>[] = [
  { id: 'stats', label: 'Stats & Skills', icon: Target },
  { id: 'combat', label: 'Combat', icon: Swords },
  { id: 'spells', label: 'Spells', icon: Sparkles },
  { id: 'inventory', label: 'Inventory', icon: Package },
  { id: 'feats', label: 'Feats & Features', icon: BookOpen },
  { id: 'bio', label: 'Biography', icon: User },
];

const PROFICIENCY_RANKS: ProficiencyRank[] = ['untrained', 'trained', 'expert', 'master', 'legendary'];

const calculateModifier = (score: number): number => Math.floor((score - 10) / 2);
const formatModifier = (mod: number): string => mod >= 0 ? `+${mod}` : `${mod}`;

// The numbers worked out from the attributes, by the shared rules. Each
// returns the same sheet when nothing in it changes, so an effect that runs
// it settles. The effects below run them as the boxes they read change; an
// attribute's score box runs them all in the same update as the score
// (withScoreTotals), so a Save pressed straight from it sends every total
// worked out from the new score.

const ATTRIBUTE_KEYS = ['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const;

/** The modifier each attribute's score gives; a score not yet given counts as 10. */
function withModifiers(form: FantasyD20FormData): FantasyD20FormData {
  const attributes = { ...form.attributes };
  let changed = false;
  ATTRIBUTE_KEYS.forEach((ability) => {
    const modifier = calculateModifier(attributes[ability]?.score || 10);
    if (attributes[ability]?.modifier !== modifier) {
      attributes[ability] = { ...attributes[ability], modifier };
      changed = true;
    }
  });
  return changed ? { ...form, attributes } : form;
}

/** Each saving throw's total. */
function withSaveTotals(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.attributes || !form.savingThrows || !form.level) return form;
  const savingThrows = { ...form.savingThrows };
  let changed = false;
  (['fortitude', 'reflex', 'will'] as const).forEach((save) => {
    const bonus = fantasyD20SaveTotal(form, save);
    if (savingThrows[save]?.bonus !== bonus) {
      savingThrows[save] = { ...savingThrows[save], bonus };
      changed = true;
    }
  });
  return changed ? { ...form, savingThrows } : form;
}

/** Perception's total. */
function withPerceptionTotal(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.attributes || !form.perception || !form.level) return form;
  const bonus = fantasyD20PerceptionTotal(form);
  return form.perception.bonus === bonus ? form : { ...form, perception: { ...form.perception, bonus } };
}

/** Each skill's and each lore skill's total. */
function withSkillTotals(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.attributes || !form.level) return form;
  let next = form;
  if (form.skills) {
    const skills = { ...form.skills };
    let changed = false;
    (Object.keys(skills) as (keyof FantasyD20Skills)[]).forEach((skill) => {
      if (!skills[skill]) return;
      const bonus = fantasyD20SkillTotal(form, skills[skill]);
      if (skills[skill].bonus !== bonus) {
        skills[skill] = { ...skills[skill], bonus };
        changed = true;
      }
    });
    if (changed) next = { ...next, skills };
  }
  if (form.loreSkills?.some((lore) => lore.bonus !== fantasyD20SkillTotal(form, lore))) {
    next = { ...next, loreSkills: form.loreSkills.map((lore) => ({ ...lore, bonus: fantasyD20SkillTotal(form, lore) })) };
  }
  return next;
}

/**
 * Armor Class, by the rule the read-only sheet uses too, so the two cannot
 * disagree about a character's AC (the built-in Fighter once showed 18 where
 * its own stored components give 17).
 */
function withArmorClassTotal(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.attributes || !form.armorClass || !form.level) return form;
  const total = fantasyD20ArmorClass(form);
  return form.armorClass.total === total ? form : { ...form, armorClass: { ...form.armorClass, total } };
}

/** The initiative bonus, from whichever statistic `initiative.usedStat` names. */
function withInitiativeBonus(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.initiative) return form;
  const bonus = fantasyD20InitiativeBonus(form);
  return form.initiative.bonus === bonus ? form : { ...form, initiative: { ...form.initiative, bonus } };
}

/** The Class DC. */
function withClassDCTotal(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.attributes || !form.classDC || !form.level) return form;
  const total = fantasyD20ClassDC(form);
  return form.classDC.total === total ? form : { ...form, classDC: { ...form.classDC, total } };
}

/** Bulk carried and its limits, kept in step for exports; the sheets work them out with the same rules. */
function withBulk(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.inventory) return form;
  const current = fantasyD20TotalBulk(form.inventory, form.currency).bulk;
  const { encumbered, maximum } = fantasyD20BulkLimits(form.attributes?.strength?.modifier ?? 0);
  const stored = form.bulk;
  if (stored?.current === current && stored.encumbered === encumbered && stored.maximum === maximum) return form;
  return { ...form, bulk: { current, encumbered, maximum } };
}

/**
 * Maximum hit points by the shared rules. A sheet made from the old blank
 * template stores neither ancestry nor class hit points and keeps its
 * maximum until one is filled in.
 */
function withMaxHitPoints(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.level || !form.hp) return form;
  const { ancestryHp, classHpPerLevel } = form.hp;
  if (!ancestryHp && !classHpPerLevel) return form;
  const maximum = fantasyD20MaxHitPoints(ancestryHp ?? 0, classHpPerLevel ?? 0, form.level, form.attributes?.constitution?.modifier ?? 0);
  return form.hp.maximum === maximum ? form : { ...form, hp: { ...form.hp, maximum } };
}

/**
 * Spell attack and spell DC by the shared rules: one spellcasting rank,
 * recorded on the attack and copied to the DC so the stored sheet agrees
 * with itself, and each its own item bonus.
 */
function withSpellTotals(form: FantasyD20FormData): FantasyD20FormData {
  if (!form.spellcasting || !form.attributes || !form.level) return form;
  const bonus = fantasyD20SpellAttack(form);
  const dc = fantasyD20SpellDC(form);
  const rank = form.spellcasting.spellAttackBonus?.proficiencyRank ?? 'untrained';
  const stored = form.spellcasting;
  if (stored.spellAttackBonus?.bonus === bonus && stored.spellDC?.dc === dc && stored.spellDC?.proficiencyRank === rank) return form;
  return {
    ...form,
    spellcasting: {
      ...stored,
      spellAttackBonus: { ...stored.spellAttackBonus, bonus },
      spellDC: { ...stored.spellDC, dc, proficiencyRank: rank },
    } as FantasyD20EditorSpellcasting,
  };
}

/** Every number worked out from the attributes, each from the modifiers before it. */
function withScoreTotals(form: FantasyD20FormData): FantasyD20FormData {
  const steps = [withModifiers, withSaveTotals, withPerceptionTotal, withSkillTotals, withArmorClassTotal,
    withInitiativeBonus, withClassDCTotal, withBulk, withMaxHitPoints, withSpellTotals];
  return steps.reduce((sheet, step) => step(sheet), form);
}

/**
 * A category's feats with one text each. The built-in templates write a
 * feat's text to `notes`, which this editor has no box for, so it is folded
 * into the description, after any description already there.
 */
function withFeatTextInDescription<T extends { description?: string; notes?: string }>(feats: T[] | undefined): T[] {
  return (feats ?? []).map((feat) => {
    if (!feat.notes) return feat;
    const { notes, ...rest } = feat;
    return { ...rest, description: [feat.description, notes].filter((text) => text && text.trim()).join('\n\n') } as T;
  });
}

/** A skill's name as the sheet shows it: "sleightOfHand" as "Sleight Of Hand". */
const skillLabel = (key: string): string =>
  key.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase()).trim();

/**
 * The skills with each check penalty stored as the negative number it is. The
 * box used to subtract what was typed, so a sheet may hold a penalty of 2.
 */
function withCheckPenaltiesNegative(skills: FantasyD20Skills): FantasyD20Skills {
  return Object.fromEntries(
    Object.entries(skills).map(([key, skill]) => [key, skill ? { ...skill, armorPenalty: fantasyD20CheckPenalty(skill.armorPenalty) } : skill])
  ) as unknown as FantasyD20Skills;
}

/**
 * The focus spells with no more points left than the pool holds. The editor
 * held the points to 3 rather than to the pool, so a sheet may have stored more.
 */
function withPointsInPool(focus: FantasyD20Spellcasting['focusSpells'] | undefined): NonNullable<FantasyD20Spellcasting['focusSpells']> {
  const stored = focus ?? { focusPoints: { total: 0, current: 0 }, spells: [] };
  const total = stored.focusPoints?.total ?? 0;
  const current = Math.min(stored.focusPoints?.current ?? 0, total);
  return { ...stored, focusPoints: { total, current } };
}

/**
 * What opening this sheet changes to follow the rules, each as "what (stored
 * to now)": the editor works these out afresh, and the next save stores them.
 * Worked out once, from the sheet as stored.
 */
function changedOnOpen(sheet: FantasyD20FormData): string[] {
  const changes: string[] = [];
  for (const [key, skill] of Object.entries(sheet.skills ?? {})) {
    const penalty = (skill as { armorPenalty?: unknown } | undefined)?.armorPenalty;
    if (typeof penalty === 'number' && penalty > 0) {
      changes.push(`${skillLabel(key)} check penalty (${penalty} to ${fantasyD20CheckPenalty(penalty)})`);
    }
  }
  const spellcasting = sheet.spellcasting;
  if (spellcasting) {
    const rank = spellcasting.spellAttackBonus?.proficiencyRank ?? spellcasting.spellDC?.proficiencyRank ?? 'untrained';
    const dcRank = spellcasting.spellDC?.proficiencyRank;
    if (dcRank && dcRank !== rank) changes.push(`spell DC rank (${dcRank} to ${rank})`);
    const dc = spellcasting.spellDC?.dc;
    // The editor works each modifier out from its score before the DC, so
    // the note does too.
    const attributes = Object.fromEntries(
      Object.entries(sheet.attributes ?? {}).map(([name, entry]) => [name, { ...entry, modifier: calculateModifier(entry?.score || 10) }])
    );
    const nowDC = fantasyD20SpellDC({ ...sheet, attributes });
    if (typeof dc === 'number' && dc !== nowDC) changes.push(`spell DC (${dc} to ${nowDC})`);
    const storedSlots = (spellcasting.slots ?? {}) as unknown as Record<string, { expended?: unknown; used?: unknown } | undefined>;
    const readSlots = readFantasyD20SpellSlots(spellcasting.slots) as unknown as Record<string, { expended: number }>;
    for (const [rank, slot] of Object.entries(readSlots)) {
      const stored = storedSlots[rank]?.expended || storedSlots[rank]?.used;
      if (typeof stored === 'number' && stored > slot.expended) changes.push(`rank ${rank} spell slots used (${stored} to ${slot.expended})`);
    }
    const points = spellcasting.focusSpells?.focusPoints;
    const inPool = withPointsInPool(spellcasting.focusSpells).focusPoints.current;
    if (points && typeof points.current === 'number' && points.current !== inPool) {
      changes.push(`focus points left (${points.current} to ${inPool})`);
    }
  }
  return changes;
}

export const FantasyD20CharacterEditor: React.FC<FantasyD20CharacterEditorProps> = ({
  character,
  onSave,
  onCancel,
  onDirtyChange,
  onDone,
  allowTokenPicture = true,
}) => {
  const [activeTab, setActiveTab] = useState<TabId>('stats');
  const sheetTabsId = useId();
  const [isSaving, setIsSaving] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const colorPickerId = useId();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { data: serverConfig } = useServerConfigQuery();

  const data = character.data as FantasyD20FormData;
  // Said once, above the sheet, for as long as it is open.
  const [openingChanges] = useState(() => changedOnOpen(data ?? ({} as FantasyD20FormData)));

  const [formData, setFormData] = useState<FantasyD20FormData>(() => ({
    ...data,
    attributes: data.attributes || {
      strength: { score: 10, modifier: 0 },
      dexterity: { score: 10, modifier: 0 },
      constitution: { score: 10, modifier: 0 },
      intelligence: { score: 10, modifier: 0 },
      wisdom: { score: 10, modifier: 0 },
      charisma: { score: 10, modifier: 0 },
    },
    savingThrows: data.savingThrows || {
      fortitude: { proficiencyRank: 'untrained', itemBonus: 0, bonus: 0 },
      reflex: { proficiencyRank: 'untrained', itemBonus: 0, bonus: 0 },
      will: { proficiencyRank: 'untrained', itemBonus: 0, bonus: 0 },
    },
    perception: data.perception || { proficiencyRank: 'untrained', itemBonus: 0, bonus: 0, senses: [] },
    // Attributes and spellcasting are read in the editor's spelling, so a sheet
    // a template wrote with "str" or "Arcane" keeps its numbers.
    skills: data.skills ? withCheckPenaltiesNegative(withFullSkillAttributes(data.skills)) : {
      acrobatics: { attribute: 'dexterity', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      arcana: { attribute: 'intelligence', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      athletics: { attribute: 'strength', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      crafting: { attribute: 'intelligence', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      deception: { attribute: 'charisma', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      diplomacy: { attribute: 'charisma', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      intimidation: { attribute: 'charisma', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      medicine: { attribute: 'wisdom', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      nature: { attribute: 'wisdom', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      occultism: { attribute: 'intelligence', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      performance: { attribute: 'charisma', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      religion: { attribute: 'wisdom', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      society: { attribute: 'intelligence', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      stealth: { attribute: 'dexterity', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      survival: { attribute: 'wisdom', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
      thievery: { attribute: 'dexterity', proficiencyRank: 'untrained', armorPenalty: 0, itemBonus: 0, bonus: 0 },
    },
    loreSkills: (data.loreSkills || []).map((lore) => ({ ...lore, attribute: fullAttributeName(lore.attribute) })),
    armorClass: data.armorClass || { total: 10, proficiencyRank: 'untrained', capDex: null, itemBonus: 0, armorPenalty: 0 },
    // None until the player chooses the key attribute their class names: any
    // attribute filled in here would be stored for every class.
    classDC: data.classDC
      ? { ...data.classDC, keyAttribute: fullAttributeName(data.classDC.keyAttribute) }
      : undefined,
    initiative: data.initiative || { usedStat: 'perception', bonus: 0 },
    speed: data.speed || { land: 30, other: [] },
    hp: data.hp || { maximum: 0, ancestryHp: 6, classHpPerLevel: 6, current: 0, temporary: 0, resistances: [], immunities: [], weaknesses: [] },
    deathAndDying: data.deathAndDying || { dying: 0, wounded: 0, doomed: 0 },
    conditions: data.conditions || [],
    proficiencies: data.proficiencies || {
      weapons: { simple: 'untrained', martial: 'untrained', advanced: 'untrained', unarmed: 'untrained' },
      armor: { unarmored: 'untrained', light: 'untrained', medium: 'untrained', heavy: 'untrained' },
    },
    strikes: data.strikes || [],
    currency: data.currency || { cp: 0, sp: 0, gp: 0, pp: 0 },
    inventory: data.inventory || [],
    bulk: data.bulk || { current: 0, encumbered: 5, maximum: 10 },
    languages: data.languages || [],
    feats: {
      ancestryAndHeritage: withFeatTextInDescription(data.feats?.ancestryAndHeritage),
      class: withFeatTextInDescription(data.feats?.class),
      skill: withFeatTextInDescription(data.feats?.skill),
      general: withFeatTextInDescription(data.feats?.general),
      bonus: withFeatTextInDescription(data.feats?.bonus),
    },
    classFeatures: data.classFeatures || [],
    spellcasting: data.spellcasting ? {
      ...data.spellcasting,
      tradition: editorTradition(data.spellcasting.tradition),
      type: editorCastingType(data.spellcasting.type),
      keyAttribute: fullAttributeName(data.spellcasting.keyAttribute),
      // Whole, so the totals worked out below are saved with a rank and an
      // item bonus: a block stored without either is refused otherwise.
      // The rank both share, from the DC on a block that records no attack.
      spellAttackBonus: {
        proficiencyRank: data.spellcasting.spellDC?.proficiencyRank ?? 'untrained',
        itemBonus: 0,
        bonus: 0,
        ...data.spellcasting.spellAttackBonus,
      },
      spellDC: { proficiencyRank: 'untrained', itemBonus: 0, dc: 10, ...data.spellcasting.spellDC },
      cantrips: readFantasyD20Cantrips(data.spellcasting.cantrips),
      slots: readFantasyD20SpellSlots(data.spellcasting.slots),
      spells: data.spellcasting.spells || [],
      focusSpells: withPointsInPool(data.spellcasting.focusSpells),
      innateSpells: data.spellcasting.innateSpells || [],
      rituals: (data.spellcasting.rituals ?? []).map((ritual) =>
        typeof ritual === 'string' ? { name: ritual, rank: 1 } : ritual),
    } : undefined,
    appearance: data.appearance || {},
    personality: data.personality || {},
    backstory: data.backstory || '',
    alliesAndOrganizations: data.alliesAndOrganizations || { name: '', description: '' },
    notes: data.notes || '',
    treasure: data.treasure || '',
  }));

  /**
   * Class features as editable rows, whatever shape the sheet holds them in.
   *
   * Sheets saved before features gained descriptions hold plain names, and the
   * built-in Fighter kept its two class features, with their rules text, in a
   * field nothing read. Both are read here.
   */
  const classFeatureRows = useMemo(
    // For editing, so a row added and not yet named survives to be typed into —
    // the storage reader drops nameless entries, which made "Add Feature"
    // look like it did nothing. Blanks are dropped on save.
    () => readFeatureEntriesForEditing(formData.classFeatures),
    [formData.classFeatures]
  );

  // Report the first edit up to whoever is hosting this sheet, so leaving with
  // unsaved work can be caught. One effect on the whole form rather than a call
  // in each of the ~40 field handlers: it cannot be forgotten when a field is
  // added, and it catches changes made any way at all. The initial render is
  // skipped, and the flag is reset after a successful save.
  // Two conditions, both required, because either alone gets it wrong.
  //
  // The AC, bulk and max-HP effects below call `setFormData` unconditionally
  // while the sheet is mounting, so `formData` changes identity — and often
  // value — before anyone has touched anything. Reporting on identity alone
  // marked every sheet dirty on open, and comparing values alone still did,
  // because those effects genuinely write different numbers to a sheet whose
  // stored values had drifted.
  //
  // So: until the first real interaction the baseline simply follows the form,
  // absorbing that settling. From the first interaction onwards the baseline is
  // frozen and edits are measured against it — which also means typing a value
  // and putting it back reads as clean, as it should.
  const dirtyRef = useRef(false);
  const hasInteractedRef = useRef(false);
  const cleanSnapshotRef = useRef<string | null>(null);

  // Capture-phase, so it runs before the field's own handler updates state.
  // Pointer events are included because plenty of edits here are button
  // presses (add an item, adjust a track) rather than typing.
  const noteInteraction = () => { hasInteractedRef.current = true; };

  const [tokenImageFile, setTokenImageFile] = useState<File | null>(null);
  const [tokenImagePreview, setTokenImagePreview] = useState<string | null>(character.tokenImageUrl);
  const [selectedColor, setSelectedColor] = useState(COLOR_PRESETS[0]);
  const [customColorHex, setCustomColorHex] = useState('');
  const [isCustomColor, setIsCustomColor] = useState(false);
  // A saved preset name the list no longer has (an earlier name of one of its
  // colours). It is drawn as the first preset and saved back as it was, until
  // another colour is picked, so opening and saving a sheet leaves it alone.
  const [unlistedColor, setUnlistedColor] = useState<string | null>(null);

  // The header colour and a newly chosen token picture are kept outside the
  // form, and are unsaved changes too.
  const snapshotOf = (form: typeof formData, theme: string, picture: File | null) => JSON.stringify({
    formData: form,
    themeColor: theme,
    tokenImage: picture ? `${picture.name}:${picture.size}:${picture.lastModified}` : null,
  });
  const themeChoice = isCustomColor ? customColorHex : (unlistedColor ?? selectedColor.name);
  const sheetSnapshot = snapshotOf(formData, themeChoice, tokenImageFile);
  if (cleanSnapshotRef.current === null) {
    cleanSnapshotRef.current = sheetSnapshot;
  }
  // Always the current state, for reading inside async callbacks.
  const latestSnapshotRef = useRef(sheetSnapshot);
  latestSnapshotRef.current = sheetSnapshot;

  useEffect(() => {
    if (!hasInteractedRef.current) {
      cleanSnapshotRef.current = sheetSnapshot;
      return;
    }
    const dirty = sheetSnapshot !== cleanSnapshotRef.current;
    if (dirty !== dirtyRef.current) {
      dirtyRef.current = dirty;
      onDirtyChange?.(dirty);
    }
  }, [sheetSnapshot, onDirtyChange]);

  // The sheet's saved colour, read once as the editor opens. The character
  // handed in is refreshed while the editor is open, and following it put a
  // colour saved elsewhere over the one the user had picked.
  useEffect(() => {
    if (data.themeColor) {
      const savedColor = COLOR_PRESETS.find(c => c.name === data.themeColor);
      if (savedColor) {
        setSelectedColor(savedColor);
        setIsCustomColor(false);
      } else {
        // A three-digit colour is expanded, so it opens as itself rather than
        // as the default preset.
        const hex = toStoredHexColor(data.themeColor);
        if (hex) {
          setCustomColorHex(hex);
          setIsCustomColor(true);
        } else if (THEME_COLOR_PATTERN.test(data.themeColor)) {
          setUnlistedColor(data.themeColor);
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the saved colour once, as the editor opens
  }, []);

  const handleCustomColorChange = (hex: string) => {
    setCustomColorHex(hex);
    setIsCustomColor(true);
    setUnlistedColor(null);
    setErrors((prev) => ({ ...prev, themeColor: '' }));
  };

  const handlePresetColorSelect = (color: typeof COLOR_PRESETS[0]) => {
    setSelectedColor(color);
    setIsCustomColor(false);
    setUnlistedColor(null);
    setShowColorPicker(false);
  };

  // Auto-calculate ability modifiers
  useEffect(() => {
    setFormData(withModifiers);
  }, [
    formData.attributes?.strength?.score,
    formData.attributes?.dexterity?.score,
    formData.attributes?.constitution?.score,
    formData.attributes?.intelligence?.score,
    formData.attributes?.wisdom?.score,
    formData.attributes?.charisma?.score,
  ]);

  // Auto-calculate saving throws
  useEffect(() => {
    setFormData(withSaveTotals);
  }, [formData.level, formData.attributes?.constitution?.modifier, formData.attributes?.dexterity?.modifier, formData.attributes?.wisdom?.modifier, formData.savingThrows?.fortitude?.proficiencyRank, formData.savingThrows?.fortitude?.itemBonus, formData.savingThrows?.reflex?.proficiencyRank, formData.savingThrows?.reflex?.itemBonus, formData.savingThrows?.will?.proficiencyRank, formData.savingThrows?.will?.itemBonus]);

  // Auto-calculate perception
  useEffect(() => {
    setFormData(withPerceptionTotal);
  }, [formData.level, formData.attributes?.wisdom?.modifier, formData.perception?.proficiencyRank, formData.perception?.itemBonus]);

  // Auto-calculate skills
  useEffect(() => {
    setFormData(withSkillTotals);
  }, [
    formData.level,
    formData.attributes?.strength?.modifier,
    formData.attributes?.dexterity?.modifier,
    formData.attributes?.constitution?.modifier,
    formData.attributes?.intelligence?.modifier,
    formData.attributes?.wisdom?.modifier,
    formData.attributes?.charisma?.modifier,
    formData.skills?.acrobatics?.proficiencyRank,
    formData.skills?.acrobatics?.itemBonus,
    formData.skills?.acrobatics?.armorPenalty,
    formData.skills?.arcana?.proficiencyRank,
    formData.skills?.arcana?.itemBonus,
    formData.skills?.arcana?.armorPenalty,
    formData.skills?.athletics?.proficiencyRank,
    formData.skills?.athletics?.itemBonus,
    formData.skills?.athletics?.armorPenalty,
    formData.skills?.crafting?.proficiencyRank,
    formData.skills?.crafting?.itemBonus,
    formData.skills?.crafting?.armorPenalty,
    formData.skills?.deception?.proficiencyRank,
    formData.skills?.deception?.itemBonus,
    formData.skills?.deception?.armorPenalty,
    formData.skills?.diplomacy?.proficiencyRank,
    formData.skills?.diplomacy?.itemBonus,
    formData.skills?.diplomacy?.armorPenalty,
    formData.skills?.intimidation?.proficiencyRank,
    formData.skills?.intimidation?.itemBonus,
    formData.skills?.intimidation?.armorPenalty,
    formData.skills?.medicine?.proficiencyRank,
    formData.skills?.medicine?.itemBonus,
    formData.skills?.medicine?.armorPenalty,
    formData.skills?.nature?.proficiencyRank,
    formData.skills?.nature?.itemBonus,
    formData.skills?.nature?.armorPenalty,
    formData.skills?.occultism?.proficiencyRank,
    formData.skills?.occultism?.itemBonus,
    formData.skills?.occultism?.armorPenalty,
    formData.skills?.performance?.proficiencyRank,
    formData.skills?.performance?.itemBonus,
    formData.skills?.performance?.armorPenalty,
    formData.skills?.religion?.proficiencyRank,
    formData.skills?.religion?.itemBonus,
    formData.skills?.religion?.armorPenalty,
    formData.skills?.society?.proficiencyRank,
    formData.skills?.society?.itemBonus,
    formData.skills?.society?.armorPenalty,
    formData.skills?.stealth?.proficiencyRank,
    formData.skills?.stealth?.itemBonus,
    formData.skills?.stealth?.armorPenalty,
    formData.skills?.survival?.proficiencyRank,
    formData.skills?.survival?.itemBonus,
    formData.skills?.survival?.armorPenalty,
    formData.skills?.thievery?.proficiencyRank,
    formData.skills?.thievery?.itemBonus,
    formData.skills?.thievery?.armorPenalty,
  ]);

  // The lore skills' inputs as one value: there are any number of them, so
  // the effect below cannot list each one's fields.
  const loreSkillInputs = JSON.stringify(formData.loreSkills?.map((l) => ({ proficiencyRank: l.proficiencyRank, itemBonus: l.itemBonus, attribute: l.attribute })));

  // Auto-calculate lore skills
  useEffect(() => {
    setFormData(withSkillTotals);
  }, [
    formData.level,
    formData.attributes?.strength?.modifier,
    formData.attributes?.dexterity?.modifier,
    formData.attributes?.constitution?.modifier,
    formData.attributes?.intelligence?.modifier,
    formData.attributes?.wisdom?.modifier,
    formData.attributes?.charisma?.modifier,
    // The hasChanges check prevents infinite loops.
    formData.loreSkills?.length,
    loreSkillInputs,
  ]);

  // Auto-calculate AC
  useEffect(() => {
    setFormData(withArmorClassTotal);
  }, [formData.level, formData.attributes?.dexterity?.modifier, formData.armorClass?.proficiencyRank, formData.armorClass?.itemBonus, formData.armorClass?.capDex]);

  /**
   * Auto-calculate the initiative bonus.
   *
   * Initiative in Fantasy d20 is a Perception check, or another skill when the
   * GM calls for one — Stealth to sneak up on someone. The sheet already records
   * that choice in `initiative.usedStat` and shows the resulting bonus, but
   * nothing ever calculated it, so every character read +0 no matter how good
   * their Perception was. The bonus simply follows whichever stat is named.
   *
   * Guarded by an equality check, like the Class DC effect below, so opening a
   * sheet whose value already agrees does not queue a state change.
   *
   * It depends on the computed value itself, rather than a list of the stats
   * it might come from. The dropdown offers Perception and Stealth, but
   * `usedStat` is a free string in the schema, so an imported sheet can name
   * any skill; listing two by hand would leave those characters with a stale
   * bonus.
   */
  const initiativeBonus = fantasyD20InitiativeBonus(formData);
  useEffect(() => {
    setFormData(withInitiativeBonus);
  }, [
    formData.initiative?.usedStat,
    formData.initiative?.bonus,
    initiativeBonus,
  ]);

  // Auto-calculate Class DC
  useEffect(() => {
    setFormData(withClassDCTotal);
  }, [
    formData.level,
    formData.attributes?.strength?.modifier,
    formData.attributes?.dexterity?.modifier,
    formData.attributes?.constitution?.modifier,
    formData.attributes?.intelligence?.modifier,
    formData.attributes?.wisdom?.modifier,
    formData.attributes?.charisma?.modifier,
    formData.classDC?.keyAttribute,
    formData.classDC?.proficiencyRank,
  ]);

  // Bulk carried and the limits.
  useEffect(() => {
    setFormData(withBulk);
  }, [formData.inventory, formData.currency, formData.attributes?.strength?.modifier]);

  // Maximum HP from the shared rules.
  useEffect(() => {
    setFormData(withMaxHitPoints);
  }, [formData.level, formData.hp?.ancestryHp, formData.hp?.classHpPerLevel, formData.attributes?.constitution?.modifier]);

  // Spell attack and spell DC, from the shared rules.
  useEffect(() => {
    setFormData(withSpellTotals);
  }, [
    formData.level,
    formData.attributes?.strength?.modifier,
    formData.attributes?.dexterity?.modifier,
    formData.attributes?.constitution?.modifier,
    formData.attributes?.intelligence?.modifier,
    formData.attributes?.wisdom?.modifier,
    formData.attributes?.charisma?.modifier,
    formData.spellcasting?.keyAttribute,
    formData.spellcasting?.spellAttackBonus?.proficiencyRank,
    formData.spellcasting?.spellAttackBonus?.itemBonus,
    formData.spellcasting?.spellDC?.itemBonus,
    formData.spellcasting?.spellDC?.proficiencyRank,
  ]);

  const handleTokenImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const problem = tokenPictureProblem(file, serverConfig);
      if (problem) {
        setErrors((prev) => ({ ...prev, tokenImage: problem }));
        return;
      }
      setTokenImageFile(file);
      setErrors({ ...errors, tokenImage: '' });
      const reader = new FileReader();
      reader.onloadend = () => setTokenImagePreview(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  /**
   * An attribute's score, and every number worked out from it, in one update,
   * so a Save pressed straight from the box sends them all as they now are.
   */
  const setAttributeScore = (ability: (typeof ATTRIBUTE_KEYS)[number], score: number) => {
    setFormData((prev) => withScoreTotals({ ...prev, attributes: { ...prev.attributes, [ability]: { ...prev.attributes?.[ability], score } } }));
  };

  /**
   * Set a value at a dotted path, cloning each level on the way down.
   *
   * The walk is untyped on purpose: the path is a runtime string, so no type
   * can describe what it lands on. The `Record<string, unknown>` view says
   * exactly that, rather than `any`, which would also have silenced the
   * *call sites*.
   */
  const updateField = (path: string, value: unknown) => {
    setFormData((prev) => {
      const newData = { ...prev } as unknown as Record<string, unknown>;
      const keys = path.split('.');
      let current = newData;
      for (let i = 0; i < keys.length - 1; i++) {
        const branch = current[keys[i]];
        if (Array.isArray(branch)) {
          current[keys[i]] = [...branch];
        } else if (typeof branch === 'object' && branch !== null) {
          current[keys[i]] = { ...(branch as Record<string, unknown>) };
        } else {
          current[keys[i]] = {};
        }
        current = current[keys[i]] as Record<string, unknown>;
      }
      current[keys[keys.length - 1]] = value;
      return newData as unknown as FantasyD20FormData;
    });
  };

  const validateForm = (): Record<string, string> => {
    const newErrors: Record<string, string> = {};
    const blank = (value: string | undefined) => (value ?? '').trim() === '';
    if (!formData.characterName || formData.characterName.trim() === '') {
      newErrors.characterName = 'Character name is required';
    }
    if (!formData.level || formData.level < 1 || formData.level > 20) {
      newErrors.level = 'Level must be between 1 and 20';
    }
    if (blank(formData.ancestry)) newErrors.ancestry = 'Ancestry is required';
    if (blank(formData.heritage)) newErrors.heritage = 'Heritage is required';
    if (blank(formData.class)) newErrors.class = 'Class is required';

    // Each row starts named; one whose name was cleared is the player's to
    // name again or remove.
    const named = (rows: { name?: string }[] | undefined, path: string, what: string) => {
      (rows ?? []).forEach((row, i) => {
        if (blank(row.name)) newErrors[`${path}.${i}.name`] = `Name this ${what}, or remove it`;
      });
    };
    named(formData.loreSkills, 'loreSkills', 'lore');
    named(formData.strikes, 'strikes', 'strike');
    named(formData.inventory, 'inventory', 'item');
    named(formData.spellcasting?.cantrips, 'spellcasting.cantrips', 'cantrip');
    named(formData.spellcasting?.spells, 'spellcasting.spells', 'spell');
    named(formData.spellcasting?.focusSpells?.spells, 'spellcasting.focusSpells.spells', 'focus spell');
    named(formData.spellcasting?.innateSpells, 'spellcasting.innateSpells', 'innate spell');
    named(formData.spellcasting?.rituals, 'spellcasting.rituals', 'ritual');
    for (const [key, feats] of Object.entries(formData.feats ?? {})) {
      named(feats as { name?: string }[] | undefined, `feats.${key}`, 'feat');
    }
    // The server refuses a colour it cannot read, and the whole save with it.
    if (isCustomColor && customColorHex !== '' && !toStoredHexColor(customColorHex)) {
      newErrors.themeColor = HEX_COLOUR_HINT;
      setShowColorPicker(true);
    }
    setErrors(newErrors);
    return newErrors;
  };

  const handleSubmit = async () => {
    // A completed save means nothing is pending any more.
    // Unless the sheet was edited again while the save was in flight, which the
    // recheck preserves.
    const savedSnapshot = sheetSnapshot;
    const savedForm = formData;
    const savedTheme = themeChoice;
    const uploadedPicture = tokenImageFile;
    const markClean = () => {
      const stillDirty = latestSnapshotRef.current !== savedSnapshot;
      // A picture that went up with this save is on the character now, so the
      // next save must not upload it again. One chosen while saving stays.
      if (uploadedPicture) {
        setTokenImageFile((current) => (current === uploadedPicture ? null : current));
        cleanSnapshotRef.current = snapshotOf(savedForm, savedTheme, null);
      } else {
        cleanSnapshotRef.current = savedSnapshot;
      }
      dirtyRef.current = stillDirty;
      onDirtyChange?.(stillDirty);
      // Typed while the save was in flight: the editor keeps it, unsaved.
      if (!stillDirty) onDone?.();
    };
    const refused = Object.keys(validateForm());
    if (refused.length > 0) {
      // The first refused box that is on a tab, so the player sees it.
      const onTab = refused.map(tabOfError).find((tab): tab is TabId => tab !== null);
      if (onTab) setActiveTab(onTab);
      return;
    }
    setIsSaving(true);
    try {
      // Cast at the boundary: the sheet is saved exactly as the editor holds
      // it, which includes the fields `FantasyD20CharacterData` does not declare —
      // see FantasyD20FormData above for which those are and why they survive.
      const updatedData = {
        ...formData,
        // Drop class-feature rows left blank. The editor keeps them while you
        // type; storage should not.
        classFeatures: readFeatureEntries(formData.classFeatures),
        themeColor: isCustomColor ? (toStoredHexColor(customColorHex) ?? '') : (unlistedColor ?? selectedColor.name),
      } as CharacterData;

      // Upload token image if a new one was selected
      let newTokenImageUrl: string | undefined = undefined;
      if (tokenImageFile) {
        try {
          newTokenImageUrl = await uploadTokenPicture(tokenImageFile, formData.characterName || 'Character', character.campaignId);
        } catch (uploadError: unknown) {
          console.error('Error uploading token image:', errorSummary(uploadError));
          setErrors({ ...errors, tokenImage: apiErrorMessage(uploadError) || 'Failed to upload token image' });
          setIsSaving(false);
          return;
        }
      }

      // Pass the tokenImageUrl as a separate parameter if it was uploaded
      await onSave(updatedData, true, newTokenImageUrl);
      markClean();
    } catch (error) {
      console.error('Error saving character:', errorSummary(error));
      setErrors({ ...errors, submit: 'Failed to save character. Please try again.' });
    } finally {
      setIsSaving(false);
    }
  };

  /** What a strike's rank, attribute and item bonus give, shown beside its typed bonus. */
  const strikeFromRank = (strike: { attributeModifier?: string; proficiencyRank?: string; itemBonus?: number }): number => {
    const attribute = fantasyD20AttributeName(strike.attributeModifier);
    const modifier = attribute ? formData.attributes?.[attribute]?.modifier ?? 0 : 0;
    return modifier + fantasyD20ProficiencyBonus(formData.level, strike.proficiencyRank) + (strike.itemBonus ?? 0);
  };

  /**
   * The Class DC with the key attribute chosen: the whole entry, so a sheet
   * that had none stores it with a rank and a total.
   */
  const chooseClassKeyAttribute = (keyAttribute: string) => {
    setFormData((prev) => {
      const classDC: FantasyD20ClassDC = { proficiencyRank: 'untrained', total: 10, ...prev.classDC, keyAttribute };
      return { ...prev, classDC: { ...classDC, total: fantasyD20ClassDC({ ...prev, classDC }) } };
    });
  };

  const renderProficiencySelector = (path: string, currentRank: ProficiencyRank, label: string, disabled = false) => (
    <select
      aria-label={label}
      value={currentRank}
      disabled={disabled}
      onChange={(e) => updateField(path, e.target.value as ProficiencyRank)}
      className="px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {PROFICIENCY_RANKS.map((rank) => (
        <option key={rank} value={rank}>
          {rank.charAt(0).toUpperCase() + rank.slice(1)}
        </option>
      ))}
    </select>
  );

  const renderHeader = () => {
    const headerStyle = isCustomColor ? { background: `linear-gradient(to right, ${customColorHex}, ${customColorHex}dd)` } : {};
    // Text and buttons on the header follow its colour.
    const ink = headerInk(isCustomColor ? customColorHex : selectedColor.hex);
    const headerTextColor = ink.text;
    const headerHintColor = ink.soft;
    const headerClasses = isCustomColor ? `${headerTextColor} p-3 sm:p-6 rounded-t-lg relative` : `bg-linear-to-r/srgb ${selectedColor.from} ${selectedColor.to} ${headerTextColor} p-3 sm:p-6 rounded-t-lg relative`;

    return (
      <div data-sheet-header className={headerClasses} style={headerStyle}>
        {/* Save and Cancel Buttons */}
        <div className="flex justify-end items-center space-x-2 mb-4 mr-12 sm:absolute sm:top-4 sm:right-16 sm:mb-0 sm:mr-0">
          {/* Fixed colours: the header is the player's colour, not the theme's. */}
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-4 py-2 bg-white text-black hover:bg-white/90 rounded-lg transition-colors flex items-center space-x-2 font-medium shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Saving...' : 'Save'}</span>
          </button>
          <button
            type="button"
            onClick={onCancel}
            className={`px-4 py-2 ${ink.button} rounded-lg transition-colors flex items-center space-x-2 font-medium shadow-lg`}
          >
            <X className="w-4 h-4" />
            <span>Cancel</span>
          </button>
        </div>

        <button onClick={() => setShowColorPicker(!showColorPicker)} className={`absolute top-4 right-4 p-2 ${ink.button} rounded-lg transition-colors`} title="Change theme color" aria-expanded={showColorPicker} aria-controls={colorPickerId}>
          <Palette className="w-5 h-5" />
        </button>

        {showColorPicker && (
          <div id={colorPickerId} className="absolute top-16 right-4 bg-paper text-ink rounded-lg shadow-xl p-4 z-10 border-2 border-ink/10 max-w-md">
            <h4 className="font-semibold mb-3">Theme Color</h4>
            <div className="grid grid-cols-3 gap-2 mb-4">
              {COLOR_PRESETS.map((color) => (
                <button key={color.name} onClick={() => handlePresetColorSelect(color)} aria-pressed={!isCustomColor && selectedColor.name === color.name} className={`px-2 py-2 rounded-lg text-sm font-medium transition-all ${!isCustomColor && selectedColor.name === color.name ? 'ring-2 ring-brand bg-ink/10' : 'hover:bg-ink/5'}`}>
                  <div className={`w-full h-6 rounded-sm mb-1 bg-linear-to-r/srgb ${color.from} ${color.to}`} />
                  <div className="text-xs">{color.name}</div>
                </button>
              ))}
            </div>
            <div className="border-t border-ink/10 pt-4 space-y-3">
              <h5 className="text-sm font-semibold text-ink-secondary">Custom Color</h5>
              <div className="flex items-center space-x-2">
                <input type="color" value={customColorHex || '#1d4ed8'} onChange={(e) => handleCustomColorChange(e.target.value)} className="w-12 h-12 rounded-sm cursor-pointer border-2 border-ink/20" title="Pick a custom color" />
                <div className="flex-1">
                  <input type="text" value={customColorHex} onChange={(e) => { const hex = e.target.value; if (hex === '' || /^#[0-9A-Fa-f]{0,6}$/.test(hex)) handleCustomColorChange(hex); }} placeholder="#1d4ed8" aria-label="Custom colour hex code" aria-invalid={!!errors.themeColor} aria-describedby={errors.themeColor ? `${colorPickerId}-error` : undefined} className="w-full px-3 py-2 border border-ink/20 rounded-lg text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                  <div className="text-xs text-ink-muted mt-1">Enter hex code</div>
                  {errors.themeColor && <div id={`${colorPickerId}-error`} role="alert" className="text-xs text-danger-ink mt-1">{errors.themeColor}</div>}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* From sm up, pr-64 reserves the strip the absolutely-positioned
            Save/Cancel cluster and palette button occupy above. Without it the
            Level and Hero Points fields sit underneath them. On a phone the
            cluster is in the flow above this row instead, and the portrait,
            the name and the points are one column. */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-0 sm:pr-64">
          {/* min-w-0 so this column can shrink. Flex children default to
              min-width:auto, which lets the character-name input push out past
              the reserved padding on a narrow window and back under the
              buttons. */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start min-w-0">
            {/* As wide as the portrait, so its caption wraps under it. */}
            {allowTokenPicture && (
            <div className="shrink-0 relative group w-24 sm:w-40">
              <PortraitPicker inputId="token-upload" onChange={handleTokenImageChange} disabled={isSaving} labelClassName="cursor-pointer block relative">
                {tokenImagePreview ? (
                  <img src={tokenImagePreview} alt={formData.characterName || 'Character'} className="w-24 h-24 sm:w-40 sm:h-40 rounded-full border-4 border-white/20 object-cover" />
                ) : (
                  <div className="w-24 h-24 sm:w-40 sm:h-40 rounded-full border-4 border-white/20 bg-black/40 flex items-center justify-center">
                    <User className="w-12 h-12 sm:w-20 sm:h-20 text-white/40" />
                  </div>
                )}
                <div className="absolute inset-0 rounded-full bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <Upload className="w-8 h-8 sm:w-12 sm:h-12 text-white" />
                </div>
              </PortraitPicker>
              <PortraitNotes error={errors.tokenImage} personal={!character.campaignId} errorClassName={headerHintColor} noteClassName={headerHintColor} />
            </div>
            )}

            <div className="space-y-2 min-w-0">
              <input type="text" value={formData.characterName || ''} onChange={(e) => updateField('characterName', e.target.value)} maxLength={SHEET_NAME_MAX} aria-label="Character name" placeholder="Character Name" className={`w-full text-3xl font-bold bg-white/10 border-2 ${errors.characterName ? 'border-white' : 'border-white/20'} rounded-sm px-3 py-1 ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
              <div className="flex items-center flex-wrap gap-2 opacity-90">
                {/* Read-only: the player name is whoever owns the character,
                    filled from their display name at creation. */}
                <span className={`text-sm ${headerTextColor}`}>{formData.playerName || '—'}</span>
              </div>
              <div className="flex items-center flex-wrap gap-2 opacity-90">
                <div className="flex items-center space-x-2">
                  <label htmlFor="fantasy-d20-level" className="text-xs">Level</label>
                  <NumberField
id="fantasy-d20-level" min={1} max={20} value={formData.level} onChange={(v: number) => updateField('level', v)} className={`w-16 bg-white/10 ${errors.level ? 'border-2 border-white' : 'border border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} focus:outline-hidden focus:border-white/40`} fallback={1} />
                </div>
                <input type="text" value={formData.class || ''} onChange={(e) => updateField('class', e.target.value)} aria-label="Class" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Class" className={`bg-white/10 ${errors.class ? 'border-2 border-white' : 'border border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
                <input type="text" value={formData.ancestry || ''} onChange={(e) => updateField('ancestry', e.target.value)} aria-label="Ancestry" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Ancestry" className={`bg-white/10 ${errors.ancestry ? 'border-2 border-white' : 'border border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
                <input type="text" value={formData.heritage || ''} onChange={(e) => updateField('heritage', e.target.value)} aria-label="Heritage" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Heritage" className={`bg-white/10 ${errors.heritage ? 'border-2 border-white' : 'border border-white/20'} rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
                <input type="text" value={formData.background || ''} onChange={(e) => updateField('background', e.target.value)} aria-label="Background" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Background" className={`bg-white/10 border border-white/20 rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
                {/* Deity and alignment are part of the sheet the schema
                    describes, and matter for a cleric, champion or oracle, but
                    had no field anywhere in the app until now. */}
                <input type="text" value={formData.deity || ''} onChange={(e) => updateField('deity', e.target.value)} aria-label="Deity" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Deity" className={`bg-white/10 border border-white/20 rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
                <input type="text" value={formData.alignment || ''} onChange={(e) => updateField('alignment', e.target.value)} aria-label="Alignment" maxLength={SHEET_SHORT_TEXT_MAX} placeholder="Alignment" className={`bg-white/10 border border-white/20 rounded-sm px-2 py-0.5 text-sm ${headerTextColor} placeholder-current/50 focus:outline-hidden focus:border-white/40`} />
              </div>
            </div>
          </div>

          <div className="sm:text-right space-y-2">
            <label htmlFor="fantasy-d20-experience" className="block text-xs opacity-70">Experience Points</label>
            <NumberField
id="fantasy-d20-experience" min={0} value={formData.experiencePoints} onChange={(v: number) => updateField('experiencePoints', v)} className={`w-24 text-xl font-bold bg-white/10 border border-white/20 rounded-sm px-2 py-1 ${headerTextColor} text-right focus:outline-hidden focus:border-white/40`} fallback={0} />
            <label htmlFor="fantasy-d20-hero-points" className="block text-xs opacity-70">Hero Points</label>
            <NumberField
id="fantasy-d20-hero-points" min={0} max={3} value={formData.heroPoints} onChange={(v: number) => updateField('heroPoints', Math.min(v, 3))} className={`w-16 text-lg font-bold bg-white/10 border border-white/20 rounded-sm px-2 py-1 ${headerTextColor} text-right focus:outline-hidden focus:border-white/40`} fallback={0} />
          </div>
        </div>
      </div>
    );
  };

  const renderStatsTab = () => (
    <div className="space-y-6">
      {/* Attributes */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-4">Ability Scores</h3>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-4">
          {(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'] as const).map((ability) => {
            const abilityData = formData.attributes?.[ability] || { score: 10, modifier: 0 };
            return (
              <div key={ability} className="flex flex-col items-center">
                <div className="text-xs font-semibold text-ink-secondary uppercase tracking-wide mb-1">{ability.slice(0, 3)}</div>
                <div className="w-16 h-16 rounded-full bg-accent flex items-center justify-center shadow-lg border-2 border-accent-hover">
                  <span className="text-2xl font-bold text-accent-text">{formatModifier(abilityData.modifier)}</span>
                </div>
                <NumberField
aria-label={`${ability.charAt(0).toUpperCase()}${ability.slice(1)} score`} min={SHEET_ABILITY_SCORE_MIN} max={SHEET_ABILITY_SCORE_MAX} value={abilityData.score} onChange={(v: number) => setAttributeScore(ability, v)} className="w-16 px-2 py-1 text-center font-semibold border-2 border-ink/20 rounded-sm mt-2 focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={10} />
              </div>
            );
          })}
        </div>
      </div>

      {/* Saving Throws */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Saving Throws</h3>
        <div className="space-y-3">
          {(['fortitude', 'reflex', 'will'] as const).map((save) => {
            const saveData = formData.savingThrows?.[save] || { proficiencyRank: 'untrained', bonus: 0, itemBonus: 0 };
            return (
              // Below sm a grid of two columns: the name and the total on the
              // first line, the rank and the item bonus under them. The middle
              // box is `contents` there, so its three children are the grid's.
              // From sm up the row is the one line it was.
              <div key={save} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:flex sm:justify-between bg-paper border border-ink/10 rounded-lg p-3">
                <div className="contents sm:flex sm:items-center sm:space-x-3">
                  <span className="font-semibold text-ink capitalize w-24">{save}</span>
                  {renderProficiencySelector(`savingThrows.${save}.proficiencyRank`, saveData.proficiencyRank as ProficiencyRank, `Proficiency in ${save.charAt(0).toUpperCase()}${save.slice(1)} saves`)}
                  <div className="flex items-center space-x-2">
                    <label className="text-xs text-ink-secondary">Item:</label>
                    <NumberField
aria-label={`Item bonus to ${save.charAt(0).toUpperCase()}${save.slice(1)} saves`} min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={saveData.itemBonus} onChange={(v: number) => updateField(`savingThrows.${save}.itemBonus`, v)} className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
                  </div>
                </div>
                <span className="col-start-2 row-start-1 justify-self-end text-2xl font-bold text-accent-ink">{formatModifier(saveData.bonus)}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Perception */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Perception</h3>
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2 bg-paper border border-ink/10 rounded-lg p-3 mb-3">
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 min-w-0">
            {renderProficiencySelector('perception.proficiencyRank', formData.perception?.proficiencyRank as ProficiencyRank || 'untrained', 'Proficiency in Perception')}
            <div className="flex items-center space-x-2">
              <label className="text-xs text-ink-secondary">Item:</label>
              <NumberField
aria-label="Item bonus to Perception" min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={formData.perception?.itemBonus} onChange={(v: number) => updateField('perception.itemBonus', v)} className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
            </div>
          </div>
          <span className="text-2xl font-bold text-accent-ink">{formatModifier(formData.perception?.bonus || 0)}</span>
        </div>
        <div>
          <label className="text-sm font-semibold text-ink-secondary mb-2 block">Senses (comma-separated)</label>
          <ListField max={SHEET_LIST_MAX} aria-label="Senses" value={formData.perception?.senses || []} onChange={(items) => updateField('perception.senses', items)} parse={parseCommaList} format={formatCommaList} placeholder="low-light vision, darkvision 60 ft." className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand" />
        </div>
      </div>

      {/* Skills */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Skills</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(Object.keys(formData.skills ?? {}) as (keyof FantasyD20Skills)[]).map((skillName) => {
            const skillData = formData.skills![skillName];
            const displayName = skillLabel(skillName);
            return (
              <div key={skillName} className="bg-paper border border-ink/10 rounded-lg p-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-semibold text-ink">{displayName}</span>
                  <span className="text-lg font-bold text-accent-ink">{formatModifier(skillData.bonus)}</span>
                </div>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                  {renderProficiencySelector(`skills.${skillName}.proficiencyRank`, skillData.proficiencyRank as ProficiencyRank, `Proficiency in ${displayName}`)}
                  <NumberField
aria-label={`Item bonus to ${displayName}`} min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={skillData.itemBonus} onChange={(v: number) => updateField(`skills.${skillName}.itemBonus`, v)} placeholder="Item" className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-xs text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
                  {/* A penalty, so 0 or below, as armor prints it (-1 to -3). */}
                  <NumberField
                    aria-label={`Check penalty for ${displayName}`}
                    title="Check penalty"
                    min={FANTASY_D20_ITEM_BONUS_MIN}
                    max={0}
                    value={skillData.armorPenalty}
                    onChange={(v: number) => updateField(`skills.${skillName}.armorPenalty`, fantasyD20CheckPenalty(v))}
                    placeholder="Penalty"
                    className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-xs text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    fallback={0}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Lore Skills */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
          <h3 className="text-lg font-bold text-ink">Lore Skills</h3>
          <Button variant="primary" size="sm" onClick={() => { const newLore = [...(formData.loreSkills || []), { name: 'New Lore', attribute: 'intelligence', proficiencyRank: 'trained', itemBonus: 0, bonus: 0 }]; updateField('loreSkills', newLore); }} disabled={listIsFull(formData.loreSkills)} className="flex items-center space-x-1">
            <Plus className="w-4 h-4" />
            <span>Add Lore</span>
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.loreSkills)} />
        <div className="space-y-2">
          {(formData.loreSkills || []).map((lore, index) => (
            <div key={index} className="bg-paper border border-ink/10 rounded-lg p-2">
              <div className="flex items-center justify-between mb-2">
                <input type="text" aria-label={`Name of lore skill ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={lore.name} onChange={(e) => updateField(`loreSkills.${index}.name`, e.target.value)} placeholder="Lore Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <button onClick={() => { const newLoreSkills = formData.loreSkills!.filter((_, i) => i !== index); updateField('loreSkills', newLoreSkills); }} aria-label={`Remove ${lore.name || 'lore skill'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10 font-bold">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                {renderProficiencySelector(`loreSkills.${index}.proficiencyRank`, lore.proficiencyRank as ProficiencyRank, `Proficiency in lore skill ${index + 1}`)}
                <NumberField
aria-label={`Item bonus to lore skill ${index + 1}`} min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={lore.itemBonus} onChange={(v: number) => updateField(`loreSkills.${index}.itemBonus`, v)} placeholder="Item" className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-xs text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
                <span className="text-lg font-bold text-accent-ink">{formatModifier(lore.bonus)}</span>
              </div>
            </div>
          ))}
          {(!formData.loreSkills || formData.loreSkills.length === 0) && (
            <div className="text-sm text-ink-muted italic text-center py-4">No lore skills added yet</div>
          )}
        </div>
      </div>
    </div>
  );

  const renderCombatTab = () => (
    <div className="space-y-6">
      {/* AC, Class DC, Initiative, Speed */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Armor Class</h3>
          <div className="space-y-2">
            {renderProficiencySelector('armorClass.proficiencyRank', formData.armorClass?.proficiencyRank as ProficiencyRank || 'untrained', 'Proficiency in armor')}
            <div className="flex items-center space-x-2">
              <label className="text-sm text-ink-secondary sm:w-24">DEX Cap:</label>
              <input type="number" aria-label="DEX Cap" min="-1" value={formData.armorClass?.capDex === null ? '' : formData.armorClass?.capDex} onChange={(e) => updateField('armorClass.capDex', e.target.value === '' ? null : parseInt(e.target.value))} placeholder="null" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
            <div className="flex items-center space-x-2">
              <label className="text-sm text-ink-secondary sm:w-24">Item Bonus:</label>
              <NumberField
aria-label="Armor item bonus" min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={formData.armorClass?.itemBonus} onChange={(v: number) => updateField('armorClass.itemBonus', v)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
            </div>
            <div className="text-center pt-2 border-t border-ink/20">
              <div className="text-xs text-ink-secondary mb-1">Total AC</div>
              <div className="text-4xl font-bold text-info-ink">{formData.armorClass?.total || 10}</div>
            </div>
          </div>
        </div>

        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Class DC</h3>
          <div className="space-y-2">
            <div className="flex items-center space-x-2">
              <label className="text-sm text-ink-secondary sm:w-32">Key Attribute:</label>
              <select aria-label="Key Attribute" value={formData.classDC?.keyAttribute ?? ''} onChange={(e) => chooseClassKeyAttribute(e.target.value)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                {/* Offered only while nothing is chosen; a key attribute once chosen can be changed but not cleared. */}
                {!formData.classDC && <option value="" disabled>Choose one</option>}
                {FANTASY_D20_ATTRIBUTE_NAMES.map((attr) => (
                  <option key={attr} value={attr}>{attr.charAt(0).toUpperCase() + attr.slice(1)}</option>
                ))}
              </select>
            </div>
            {renderProficiencySelector('classDC.proficiencyRank', formData.classDC?.proficiencyRank as ProficiencyRank || 'untrained', 'Proficiency in Class DC', !formData.classDC)}
            <div className="text-center pt-2 border-t border-ink/20">
              <div className="text-xs text-ink-secondary mb-1">Total DC</div>
              {/* Worked out as the read-only sheet does, so the two agree. */}
              <div className="text-4xl font-bold text-spirit-ink">{fantasyD20ClassDC(formData)}</div>
            </div>
          </div>
        </div>

        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Initiative</h3>
          <div className="space-y-2">
            <div className="flex items-center space-x-2">
              <label className="text-sm text-ink-secondary sm:w-24">Uses:</label>
              <select aria-label="Initiative uses" value={formData.initiative?.usedStat || 'perception'} onChange={(e) => updateField('initiative.usedStat', e.target.value)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                <option value="perception">Perception</option>
                <option value="stealth">Stealth</option>
              </select>
            </div>
            <div className="text-center pt-2 border-t border-ink/20">
              <div className="text-xs text-ink-secondary mb-1">Initiative Bonus</div>
              <div className="text-4xl font-bold text-warning-ink">{formatModifier(formData.initiative?.bonus || 0)}</div>
            </div>
          </div>
        </div>

        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Speed</h3>
          <div className="space-y-2">
            <div className="flex items-center space-x-2">
              <label className="text-sm text-ink-secondary sm:w-24">Land (ft):</label>
              <NumberField
min={0} aria-label="Land speed (ft)" value={formData.speed?.land} onChange={(v: number) => updateField('speed.land', v)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={30} />
            </div>
            <div>
              <label className="text-sm text-ink-secondary mb-1 block">Other (comma-separated):</label>
              <ListField max={SHEET_LIST_MAX} aria-label="Other speeds" value={formData.speed?.other || []} onChange={(items) => updateField('speed.other', items)} parse={parseCommaList} format={formatCommaList} placeholder="fly 30 ft., swim 20 ft." className="w-full px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
          </div>
        </div>
      </div>

      {/* HP, Death/Dying */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Hit Points</h3>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-3">
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Ancestry HP</label>
            <NumberField
min={0} aria-label="Ancestry HP" value={formData.hp?.ancestryHp} onChange={(v: number) => updateField('hp.ancestryHp', v)} className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={6} />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Class HP/Level</label>
            <NumberField
min={0} aria-label="Class HP per level" value={formData.hp?.classHpPerLevel} onChange={(v: number) => updateField('hp.classHpPerLevel', v)} className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={6} />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Maximum</label>
            <div className="text-2xl font-bold text-danger-ink text-center py-1">{formData.hp?.maximum || 0}</div>
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Current</label>
            <NumberField
min={0} aria-label="Current HP" value={formData.hp?.current} onChange={(v: number) => updateField('hp.current', v)} className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center text-danger-ink font-bold focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Temporary</label>
            <NumberField
min={0} aria-label="Temporary HP" value={formData.hp?.temporary} onChange={(v: number) => updateField('hp.temporary', v)} className="w-full px-2 py-1 border border-ink/20 rounded-sm text-center text-info-ink font-bold focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Resistances (comma-sep)</label>
            <ListField max={SHEET_LIST_MAX} aria-label="Resistances" value={formData.hp?.resistances || []} onChange={(items) => updateField('hp.resistances', items)} parse={parseCommaList} format={formatCommaList} placeholder="fire 5" className="w-full px-2 py-1 border border-ink/20 rounded-sm text-xs focus:outline-hidden focus:ring-2 focus:ring-brand" />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Immunities (comma-sep)</label>
            <ListField max={SHEET_LIST_MAX} aria-label="Immunities" value={formData.hp?.immunities || []} onChange={(items) => updateField('hp.immunities', items)} parse={parseCommaList} format={formatCommaList} placeholder="poison" className="w-full px-2 py-1 border border-ink/20 rounded-sm text-xs focus:outline-hidden focus:ring-2 focus:ring-brand" />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Weaknesses (comma-sep)</label>
            <ListField max={SHEET_LIST_MAX} aria-label="Weaknesses" value={formData.hp?.weaknesses || []} onChange={(items) => updateField('hp.weaknesses', items)} parse={parseCommaList} format={formatCommaList} placeholder="cold 5" className="w-full px-2 py-1 border border-ink/20 rounded-sm text-xs focus:outline-hidden focus:ring-2 focus:ring-brand" />
          </div>
        </div>
      </div>

      {/* Death & Dying */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Death & Dying</h3>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <label className="text-sm font-semibold text-danger-ink mb-1 block">Dying (0-4)</label>
            <NumberField
min={0} max={4} aria-label="Dying" value={formData.deathAndDying?.dying} onChange={(v: number) => updateField('deathAndDying.dying', Math.min(v, 4))} className="w-full px-3 py-2 border border-ink/20 rounded-sm text-center text-xl font-bold text-danger-ink focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
          </div>
          <div>
            <label className="text-sm font-semibold text-warning-ink mb-1 block">Wounded (0+)</label>
            <NumberField
min={0} aria-label="Wounded" value={formData.deathAndDying?.wounded} onChange={(v: number) => updateField('deathAndDying.wounded', v)} className="w-full px-3 py-2 border border-ink/20 rounded-sm text-center text-xl font-bold text-warning-ink focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
          </div>
          <div>
            <label className="text-sm font-semibold text-spirit-ink mb-1 block">Doomed (0+)</label>
            <NumberField
min={0} aria-label="Doomed" value={formData.deathAndDying?.doomed} onChange={(v: number) => updateField('deathAndDying.doomed', v)} className="w-full px-3 py-2 border border-ink/20 rounded-sm text-center text-xl font-bold text-spirit-ink focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
          </div>
        </div>
      </div>

      {/* Conditions */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Conditions (comma-separated)</h3>
        <ListField max={SHEET_LIST_MAX} aria-label="Conditions" value={formData.conditions || []} onChange={(items) => updateField('conditions', items)} parse={parseCommaList} format={formatCommaList} placeholder="frightened, sickened, etc." className="w-full px-3 py-2 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
      </div>

      {/* Proficiencies */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Weapon Proficiencies</h3>
          <div className="space-y-2">
            {(['simple', 'martial', 'advanced', 'unarmed'] as const).map((weapon) => (
              <div key={weapon} className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink capitalize">{weapon}</span>
                {renderProficiencySelector(`proficiencies.weapons.${weapon}`, formData.proficiencies?.weapons?.[weapon] as ProficiencyRank || 'untrained', `Proficiency with ${weapon} weapons`)}
              </div>
            ))}
          </div>
        </div>

        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Armor Proficiencies</h3>
          <div className="space-y-2">
            {(['unarmored', 'light', 'medium', 'heavy'] as const).map((armor) => (
              <div key={armor} className="flex items-center justify-between">
                <span className="text-sm font-medium text-ink capitalize">{armor}</span>
                {renderProficiencySelector(`proficiencies.armor.${armor}`, formData.proficiencies?.armor?.[armor] as ProficiencyRank || 'untrained', `Proficiency in ${armor} armor`)}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Strikes */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
          <h3 className="text-lg font-bold text-ink">Strikes & Attacks</h3>
          <Button variant="primary" size="sm" onClick={() => { const newStrikes = [...(formData.strikes || []), { name: 'New Attack', type: 'melee', attackBonus: 0, damageRoll: '1d6', damageType: 'bludgeoning', attributeModifier: 'strength', proficiencyRank: 'trained', itemBonus: 0, traits: [], range: null, notes: '' }]; updateField('strikes', newStrikes); }} disabled={listIsFull(formData.strikes)} className="flex items-center space-x-1">
            <Plus className="w-4 h-4" />
            <span>Add Strike</span>
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.strikes)} />
        <div className="space-y-3">
          {(formData.strikes || []).map((strike, index) => (
            <div key={index} className="bg-paper border border-ink/10 rounded-lg p-3">
              <div className="flex items-center justify-between mb-2">
                <input type="text" aria-label={`Name of strike ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={strike.name} onChange={(e) => updateField(`strikes.${index}.name`, e.target.value)} placeholder="Attack Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <button onClick={() => { const newStrikes = formData.strikes!.filter((_, i) => i !== index); updateField('strikes', newStrikes); }} aria-label={`Remove ${strike.name || 'strike'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select aria-label={`Type of strike ${index + 1}`} value={strike.type} onChange={(e) => updateField(`strikes.${index}.type`, e.target.value)} className="px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                  <option value="melee">Melee</option>
                  <option value="ranged">Ranged</option>
                </select>
                {renderProficiencySelector(`strikes.${index}.proficiencyRank`, strike.proficiencyRank as ProficiencyRank, `Proficiency for strike ${index + 1}`)}
                <div>
                  <NumberField
                    aria-label={`Attack bonus of strike ${index + 1}`}
                     value={strike.attackBonus}
                    onChange={(v: number) => updateField(`strikes.${index}.attackBonus`, v)}
                    placeholder="Attack Bonus"
                    className="w-full px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand"
                    fallback={0}
                  />
                  {/* The bonus stays as typed; this says what the rank gives
                      with the strike's attribute and item bonus, to check it. */}
                  <p className="mt-0.5 text-xs text-ink-muted">Rank, attribute and item give {formatModifier(strikeFromRank(strike))}</p>
                </div>
                <input type="text" aria-label={`Damage roll of strike ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={strike.damageRoll} onChange={(e) => updateField(`strikes.${index}.damageRoll`, e.target.value)} placeholder="1d6" className="px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <input type="text" aria-label={`Damage type of strike ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={strike.damageType} onChange={(e) => updateField(`strikes.${index}.damageType`, e.target.value)} placeholder="Damage Type" className="px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <input type="number" min="0" aria-label={`Range of strike ${index + 1}`} value={strike.range ?? ''} onChange={(e) => updateField(`strikes.${index}.range`, e.target.value === '' ? null : parseInt(e.target.value))} placeholder="Range (ft)" className="px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" />
              </div>
              <ListField max={SHEET_ROW_TAGS_MAX} aria-label={`Traits of strike ${index + 1}`} value={strike.traits || []} onChange={(items) => updateField(`strikes.${index}.traits`, items)} parse={parseCommaList} format={formatCommaList} placeholder="Traits (comma-separated)" className="w-full px-2 py-1 mt-2 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
              <input type="text" aria-label={`Notes for strike ${index + 1}`} maxLength={SHEET_LONG_TEXT_MAX} value={strike.notes || ''} onChange={(e) => updateField(`strikes.${index}.notes`, e.target.value)} placeholder="Notes" className="w-full px-2 py-1 mt-2 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
          ))}
          {(!formData.strikes || formData.strikes.length === 0) && (
            <div className="text-sm text-ink-muted italic text-center py-4">No strikes added yet</div>
          )}
        </div>
      </div>
    </div>
  );

  const renderSpellsTab = () => {
    const focusPool = formData.spellcasting?.focusSpells?.focusPoints?.total ?? 0;
    if (!formData.spellcasting) {
      return (
        <div className="bg-warning/10 border-2 border-warning/30 rounded-lg p-6 text-center">
          <p className="text-warning-ink mb-4">No spellcasting configured</p>
          <Button variant="primary" onClick={() => updateField('spellcasting', newFantasyD20Spellcasting())}>
            Enable Spellcasting
          </Button>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {/* Spellcasting Config */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Spellcasting Configuration</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="text-sm font-semibold text-ink-secondary mb-1 block">Tradition</label>
              <select aria-label="Tradition" value={formData.spellcasting!.tradition} onChange={(e) => updateField('spellcasting.tradition', e.target.value)} className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                {['arcane', 'divine', 'primal', 'occult'].map((t) => (
                  <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-sm font-semibold text-ink-secondary mb-1 block">Type</label>
              <select aria-label="Type" value={formData.spellcasting!.type} onChange={(e) => updateField('spellcasting.type', e.target.value)} className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                <option value="prepared">Prepared</option>
                <option value="spontaneous">Spontaneous</option>
              </select>
            </div>
            <div>
              <label className="text-sm font-semibold text-ink-secondary mb-1 block">Key Attribute</label>
              <select aria-label="Spellcasting Key Attribute" value={formData.spellcasting!.keyAttribute} onChange={(e) => updateField('spellcasting.keyAttribute', e.target.value)} className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                {['intelligence', 'wisdom', 'charisma'].map((attr) => (
                  <option key={attr} value={attr}>{attr.charAt(0).toUpperCase() + attr.slice(1)}</option>
                ))}
              </select>
            </div>
            {/* One rank for spell attack rolls and spell DCs, as a class
                gives it in the rules. */}
            <div>
              <label htmlFor="fantasy-d20-spellcasting-rank" className="text-sm font-semibold text-ink-secondary mb-1 block">Spellcasting proficiency</label>
              <select
                id="fantasy-d20-spellcasting-rank"
                value={formData.spellcasting!.spellAttackBonus?.proficiencyRank || 'untrained'}
                onChange={(e) => updateField('spellcasting.spellAttackBonus.proficiencyRank', e.target.value as ProficiencyRank)}
                className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
              >
                {PROFICIENCY_RANKS.map((rank) => (
                  <option key={rank} value={rank}>{rank.charAt(0).toUpperCase() + rank.slice(1)}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Spell Attack & DC */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
            <h3 className="text-lg font-bold text-ink mb-3">Spell Attack</h3>
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <label className="text-sm text-ink-secondary">Item Bonus:</label>
                <NumberField
aria-label="Spell attack item bonus" min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={formData.spellcasting!.spellAttackBonus?.itemBonus} onChange={(v: number) => updateField('spellcasting.spellAttackBonus.itemBonus', v)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
              </div>
              <div className="text-center pt-2 border-t border-ink/20">
                <div className="text-xs text-ink-secondary mb-1">Total Attack</div>
                <div className="text-4xl font-bold text-spirit-ink">{formatModifier(formData.spellcasting!.spellAttackBonus?.bonus || 0)}</div>
              </div>
            </div>
          </div>

          <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
            <h3 className="text-lg font-bold text-ink mb-3">Spell DC</h3>
            <div className="space-y-2">
              <div className="flex items-center space-x-2">
                <label className="text-sm text-ink-secondary">Item Bonus:</label>
                <NumberField
aria-label="Spell DC item bonus" min={FANTASY_D20_ITEM_BONUS_MIN} max={FANTASY_D20_ITEM_BONUS_MAX} value={formData.spellcasting!.spellDC?.itemBonus} onChange={(v: number) => updateField('spellcasting.spellDC.itemBonus', v)} className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
              </div>
              <div className="text-center pt-2 border-t border-ink/20">
                <div className="text-xs text-ink-secondary mb-1">Total DC</div>
                <div className="text-4xl font-bold text-spirit-ink">{formData.spellcasting!.spellDC?.dc || 10}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Cantrips */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Cantrips</h3>
            <Button variant="primary" size="sm" onClick={() => { const newCantrips = [...(formData.spellcasting!.cantrips || []), newFantasyD20Cantrip()]; updateField('spellcasting.cantrips', newCantrips); }} disabled={listIsFull(formData.spellcasting!.cantrips)} className="flex items-center space-x-1">
              <Plus className="w-4 h-4" />
              <span>Add Cantrip</span>
            </Button>
          </div>
          <ListLimitNote full={listIsFull(formData.spellcasting!.cantrips)} />
          <div className="space-y-2">
            {(formData.spellcasting!.cantrips || []).map((cantrip, index) => (
              <div key={index} className="flex items-center justify-between bg-paper border border-ink/10 rounded-lg p-2">
                <input type="text" aria-label={`Name of cantrip ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={cantrip.name} onChange={(e) => updateField(`spellcasting.cantrips.${index}.name`, e.target.value)} placeholder="Cantrip Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <button onClick={() => { const newCantrips = formData.spellcasting!.cantrips!.filter((_, i) => i !== index); updateField('spellcasting.cantrips', newCantrips); }} aria-label={`Remove ${cantrip.name || 'cantrip'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {(!formData.spellcasting!.cantrips || formData.spellcasting!.cantrips.length === 0) && (
              <div className="text-sm text-ink-muted italic text-center py-4">No cantrips added yet</div>
            )}
          </div>
        </div>

        {/* Spell Slots */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <h3 className="text-lg font-bold text-ink mb-3">Spell Slots (Rank 1-10)</h3>
          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-10 gap-2">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((rank) => {
              const slots = formData.spellcasting!.slots?.[String(rank) as keyof FantasyD20SpellSlots] ?? { total: 0, expended: 0 };
              return (
                <div key={rank} className="bg-paper border border-ink/10 rounded-lg p-2">
                  <div className="text-xs font-semibold text-center text-ink-secondary mb-1">Rank {rank}</div>
                  <div className="flex flex-col space-y-1">
                    <NumberField
aria-label={`Rank ${rank} slots`} min={0} max={SPELL_SLOTS_MAX} value={slots.total} onChange={(v: number) => updateField(`spellcasting.slots.${rank}`, { total: v, expended: Math.min(slots.expended, Math.max(0, v)) })} placeholder="Total" className="w-full px-1 py-0.5 border border-ink/20 rounded-sm text-xs text-center focus:outline-hidden focus:ring-1 focus:ring-brand" fallback={0} />
                    <NumberField
aria-label={`Rank ${rank} slots used`} min={0} max={slots.total || 0} value={slots.expended} onChange={(v: number) => updateField(`spellcasting.slots.${rank}.expended`, Math.min(v, slots.total || 0))} placeholder="Used" className="w-full px-1 py-0.5 border border-spirit/30 rounded-sm text-xs text-center text-spirit-ink focus:outline-hidden focus:ring-1 focus:ring-brand" fallback={0} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Spells Known/Prepared */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Spells {formData.spellcasting!.type === 'prepared' ? 'Prepared' : 'Known'}</h3>
            <Button variant="primary" size="sm" onClick={() => { const newSpells = [...(formData.spellcasting!.spells || []), newFantasyD20Spell(formData.spellcasting!.type === 'prepared')]; updateField('spellcasting.spells', newSpells); }} disabled={listIsFull(formData.spellcasting!.spells)} className="flex items-center space-x-1">
              <Plus className="w-4 h-4" />
              <span>Add Spell</span>
            </Button>
          </div>
          <ListLimitNote full={listIsFull(formData.spellcasting!.spells)} />
          <div className="space-y-2">
            {(formData.spellcasting!.spells || []).map((spell, index) => (
              <div key={index} className="bg-paper border border-ink/10 rounded-lg p-2">
                <div className="flex items-center justify-between mb-2">
                  <input type="text" aria-label={`Name of spell ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={spell.name} onChange={(e) => updateField(`spellcasting.spells.${index}.name`, e.target.value)} placeholder="Spell Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                  <button onClick={() => { const newSpells = (formData.spellcasting?.spells ?? []).filter((_, i) => i !== index); updateField('spellcasting.spells', newSpells); }} aria-label={`Remove ${spell.name || 'spell'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center space-x-2">
                  <select aria-label={`Rank of spell ${index + 1}`} value={spell.rank} onChange={(e) => updateField(`spellcasting.spells.${index}.rank`, parseInt(e.target.value))} className="px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => (
                      <option key={r} value={r}>Rank {r}</option>
                    ))}
                  </select>
                  {formData.spellcasting!.type === 'prepared' && (
                    <label className="flex items-center text-sm">
                      <input type="checkbox" checked={spell.prepared || false} onChange={(e) => updateField(`spellcasting.spells.${index}.prepared`, e.target.checked)} className="mr-1" />
                      Prepared
                    </label>
                  )}
                </div>
              </div>
            ))}
            {(!formData.spellcasting!.spells || formData.spellcasting!.spells.length === 0) && (
              <div className="text-sm text-ink-muted italic text-center py-4">No spells added yet</div>
            )}
          </div>
        </div>

        {/* Focus Spells */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Focus Spells</h3>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
              {/* Points left, out of the pool. The pool is 1 with the first
                  focus spell and at most 3, in the rules;
                  feats that add a spell typically add a point, which the
                  player sets here. */}
              <div className="flex items-center space-x-2">
                <span className="text-sm font-semibold text-ink-secondary">Focus Points:</span>
                <NumberField
                  aria-label="Focus points left"
                  min={0}
                  max={focusPool}
                  value={formData.spellcasting!.focusSpells?.focusPoints?.current}
                  onChange={(v: number) => updateField('spellcasting.focusSpells.focusPoints.current', Math.min(v, focusPool))}
                  className="w-12 px-2 py-1 border border-ink/20 rounded-sm text-center font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                />
                <span className="text-sm text-ink-secondary">/</span>
                <NumberField
                  aria-label="Focus point total"
                  min={0}
                  max={3}
                  value={focusPool}
                  onChange={(v: number) => {
                    const total = Math.max(0, Math.min(v, 3));
                    updateField('spellcasting.focusSpells.focusPoints', {
                      total,
                      current: Math.min(formData.spellcasting!.focusSpells?.focusPoints?.current ?? 0, total),
                    });
                  }}
                  className="w-12 px-2 py-1 border border-ink/20 rounded-sm text-center font-bold focus:outline-hidden focus:ring-2 focus:ring-brand"
                  fallback={0}
                />
              </div>
              <Button variant="primary" size="sm" onClick={() => { const newFocusSpells = [...(formData.spellcasting!.focusSpells?.spells || []), newFantasyD20FocusSpell()]; updateField('spellcasting.focusSpells.spells', newFocusSpells); if (focusPool === 0) updateField('spellcasting.focusSpells.focusPoints.total', 1); }} disabled={listIsFull(formData.spellcasting!.focusSpells?.spells)} className="flex items-center space-x-1">
                <Plus className="w-4 h-4" />
                <span>Add Focus Spell</span>
              </Button>
            </div>
          </div>
          <ListLimitNote full={listIsFull(formData.spellcasting!.focusSpells?.spells)} />
          <div className="space-y-2">
            {(formData.spellcasting!.focusSpells?.spells || []).map((spell, index) => (
              <div key={index} className="flex items-center justify-between bg-paper border border-ink/10 rounded-lg p-2">
                <input type="text" aria-label={`Name of focus spell ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={spell.name} onChange={(e) => updateField(`spellcasting.focusSpells.spells.${index}.name`, e.target.value)} placeholder="Focus Spell Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <button onClick={() => { const newFocusSpells = (formData.spellcasting?.focusSpells?.spells ?? []).filter((_, i) => i !== index); updateField('spellcasting.focusSpells.spells', newFocusSpells); }} aria-label={`Remove ${spell.name || 'focus spell'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {(!formData.spellcasting!.focusSpells?.spells || formData.spellcasting!.focusSpells.spells.length === 0) && (
              <div className="text-sm text-ink-muted italic text-center py-4">No focus spells added yet</div>
            )}
          </div>
        </div>

        {/* Innate Spells */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Innate Spells</h3>
            <Button variant="primary" size="sm" onClick={() => { const newInnateSpells = [...(formData.spellcasting!.innateSpells || []), { name: 'New Innate Spell', tradition: formData.spellcasting!.tradition, frequency: 'at will' }]; updateField('spellcasting.innateSpells', newInnateSpells); }} disabled={listIsFull(formData.spellcasting!.innateSpells)} className="flex items-center space-x-1">
              <Plus className="w-4 h-4" />
              <span>Add Innate Spell</span>
            </Button>
          </div>
          <ListLimitNote full={listIsFull(formData.spellcasting!.innateSpells)} />
          <div className="space-y-2">
            {(formData.spellcasting!.innateSpells || []).map((spell, index) => (
              <div key={index} className="bg-paper border border-ink/10 rounded-lg p-2">
                <div className="flex items-center justify-between mb-2">
                  <input type="text" aria-label={`Name of innate spell ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={spell.name} onChange={(e) => updateField(`spellcasting.innateSpells.${index}.name`, e.target.value)} placeholder="Innate Spell Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                  <button onClick={() => { const newInnateSpells = (formData.spellcasting?.innateSpells ?? []).filter((_, i) => i !== index); updateField('spellcasting.innateSpells', newInnateSpells); }} aria-label={`Remove ${spell.name || 'innate spell'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <input type="text" aria-label={`Frequency of innate spell ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={spell.frequency} onChange={(e) => updateField(`spellcasting.innateSpells.${index}.frequency`, e.target.value)} placeholder="Frequency (e.g., at will, 1/day)" className="w-full px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <textarea maxLength={SHEET_LONG_TEXT_MAX} value={spell.notes || ''} onChange={(e) => updateField(`spellcasting.innateSpells.${index}.notes`, e.target.value)} placeholder="Notes (e.g., where it comes from)" aria-label={`Notes for innate spell ${index + 1}`} rows={2} className="w-full px-2 py-1 mt-2 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
              </div>
            ))}
            {(!formData.spellcasting!.innateSpells || formData.spellcasting!.innateSpells.length === 0) && (
              <div className="text-sm text-ink-muted italic text-center py-4">No innate spells added yet</div>
            )}
          </div>
        </div>

        {/* Rituals */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Rituals</h3>
            <Button variant="primary" size="sm" onClick={() => { const newRituals = [...(formData.spellcasting!.rituals || []), { name: 'New Ritual', rank: 1 }]; updateField('spellcasting.rituals', newRituals); }} disabled={listIsFull(formData.spellcasting!.rituals)} className="flex items-center space-x-1">
              <Plus className="w-4 h-4" />
              <span>Add Ritual</span>
            </Button>
          </div>
          <ListLimitNote full={listIsFull(formData.spellcasting!.rituals)} />
          <div className="space-y-2">
            {(formData.spellcasting!.rituals || []).map((ritual, index) => (
              <div key={index} className="flex items-center justify-between bg-paper border border-ink/10 rounded-lg p-2">
                <input type="text" aria-label={`Name of ritual ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={ritual.name} onChange={(e) => updateField(`spellcasting.rituals.${index}.name`, e.target.value)} placeholder="Ritual Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <select aria-label={`Rank of ritual ${index + 1}`} value={ritual.rank} onChange={(e) => updateField(`spellcasting.rituals.${index}.rank`, parseInt(e.target.value))} className="ml-2 px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => (
                    <option key={r} value={r}>Rank {r}</option>
                  ))}
                </select>
                <button onClick={() => { const newRituals = formData.spellcasting!.rituals!.filter((_, i) => i !== index); updateField('spellcasting.rituals', newRituals); }} aria-label={`Remove ${ritual.name || 'ritual'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
            {(!formData.spellcasting!.rituals || formData.spellcasting!.rituals.length === 0) && (
              <div className="text-sm text-ink-muted italic text-center py-4">No rituals added yet</div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderInventoryTab = () => (
    <div className="space-y-6">
      {/* Currency */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Currency</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {([{ key: 'pp', label: 'Platinum' }, { key: 'gp', label: 'Gold' }, { key: 'sp', label: 'Silver' }, { key: 'cp', label: 'Copper' }] as const).map((currency) => (
            <div key={currency.key}>
              <label className="text-sm font-semibold text-ink-secondary mb-1 block">{currency.label}</label>
              <NumberField
min={0} aria-label={currency.label} value={formData.currency?.[currency.key]} onChange={(v: number) => updateField(`currency.${currency.key}`, v)} className="w-full px-2 py-2 border border-ink/20 rounded-sm text-center font-bold focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
            </div>
          ))}
        </div>
      </div>

      {/* Bulk Summary */}
      <div className="bg-info/10 border-2 border-info/30 rounded-lg p-4">
        <h3 className="text-lg font-bold text-info-ink mb-2">Bulk Summary</h3>
        <div className="text-sm text-info-ink">
          <span className="font-semibold">{formatFantasyD20Bulk(fantasyD20TotalBulk(formData.inventory, formData.currency))}</span> / Encumbered above:{' '}
          {fantasyD20BulkLimits(formData.attributes?.strength?.modifier ?? 0).encumbered} / Max:{' '}
          {fantasyD20BulkLimits(formData.attributes?.strength?.modifier ?? 0).maximum}
        </div>
      </div>

      {/* Inventory Items */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
          <h3 className="text-lg font-bold text-ink">Inventory Items</h3>
          <Button variant="primary" size="sm" onClick={() => { const newInventory = [...(formData.inventory || []), { name: 'New Item', quantity: 1, bulk: 'L', equippable: false, equipped: false, requiresAttunement: false, attuned: false, invested: false, value: 0, notes: '' }]; updateField('inventory', newInventory); }} disabled={listIsFull(formData.inventory)} className="flex items-center space-x-1">
            <Plus className="w-4 h-4" />
            <span>Add Item</span>
          </Button>
        </div>
        <ListLimitNote full={listIsFull(formData.inventory)} />
        <div className="space-y-3">
          {(formData.inventory || []).map((item, index) => (
            <div key={index} className="bg-paper border border-ink/10 rounded-lg p-3">
              <div className="flex items-center justify-between mb-2">
                <input type="text" aria-label={`Name of item ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={item.name} onChange={(e) => updateField(`inventory.${index}.name`, e.target.value)} placeholder="Item Name" className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                <button onClick={() => { const newInventory = formData.inventory!.filter((_, i) => i !== index); updateField('inventory', newInventory); }} aria-label={`Remove ${item.name || 'item'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <NumberField
min={0} aria-label={`Quantity of item ${index + 1}`} value={item.quantity} onChange={(v: number) => updateField(`inventory.${index}.quantity`, v)} placeholder="Qty" className="px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={1} />
                <input type="text" aria-label={`Bulk of item ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={item.bulk} onChange={(e) => updateField(`inventory.${index}.bulk`, e.target.value)} placeholder="Bulk" className="px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" />
                {/* Prices run to silver and copper: 5 sp is 0.5 gp. */}
                <NumberField
min={0} step="0.01" integer={false} aria-label={`Value of item ${index + 1}`} value={item.value} onChange={(v: number) => updateField(`inventory.${index}.value`, v)} placeholder="Value" className="px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={0} />
                <div className="flex items-center space-x-1 text-xs">
                  <label className="flex items-center">
                    <input type="checkbox" checked={item.equipped || false} onChange={(e) => updateField(`inventory.${index}.equipped`, e.target.checked)} className="mr-1" />
                    Equip
                  </label>
                  <label className="flex items-center">
                    <input type="checkbox" checked={item.invested || false} onChange={(e) => updateField(`inventory.${index}.invested`, e.target.checked)} className="mr-1" />
                    Invest
                  </label>
                </div>
              </div>
              <input type="text" aria-label={`Notes for item ${index + 1}`} maxLength={SHEET_LONG_TEXT_MAX} value={item.notes || ''} onChange={(e) => updateField(`inventory.${index}.notes`, e.target.value)} placeholder="Notes" className="w-full px-2 py-1 mt-2 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
          ))}
          {(!formData.inventory || formData.inventory.length === 0) && (
            <div className="text-sm text-ink-muted italic text-center py-4">No items in inventory</div>
          )}
        </div>
      </div>
    </div>
  );

  const renderFeatsTab = () => {
    const featCategories: { key: keyof FantasyD20Feats; word: string; label: string }[] = [
      { key: 'ancestryAndHeritage', word: 'ancestry and heritage', label: 'Ancestry & Heritage Feats' },
      { key: 'class', word: 'class', label: 'Class Feats' },
      { key: 'skill', word: 'skill', label: 'Skill Feats' },
      { key: 'general', word: 'general', label: 'General Feats' },
      { key: 'bonus', word: 'bonus', label: 'Bonus Feats' },
    ];

    return (
      <div className="space-y-6">
        {/* Class Features */}
        <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
            <h3 className="text-lg font-bold text-ink">Class Features</h3>
            <Button variant="primary" size="sm" onClick={() => updateField('classFeatures', [...classFeatureRows, { name: '', description: '' }])} disabled={listIsFull(classFeatureRows)} className="flex items-center space-x-1">
              <Plus className="w-4 h-4" />
              <span>Add Feature</span>
            </Button>
          </div>
          <ListLimitNote full={listIsFull(classFeatureRows)} />
          <div className="space-y-2">
            {/* Read through the shared reader, so a sheet still holding plain
                names — every sheet saved before descriptions existed — opens
                the same as one that has them. */}
            {classFeatureRows.map((feature, index) => (
              <div key={index} className="bg-paper border border-ink/10 rounded-lg p-2 space-y-2">
                <div className="flex items-center justify-between">
                  <input
                    type="text"
                    value={feature.name}
                    onChange={(e) => updateField('classFeatures', classFeatureRows.map((f, i) => i === index ? { ...f, name: e.target.value } : f))}
                    maxLength={SHEET_SHORT_TEXT_MAX}
                     placeholder="Class Feature Name"
                    aria-label={`Class feature ${index + 1} name`}
                    className="min-w-0 flex-1 px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                  />
                  <button onClick={() => updateField('classFeatures', classFeatureRows.filter((_, i) => i !== index))} aria-label={`Remove ${feature.name || 'class feature'}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <textarea
                  value={feature.description}
                  onChange={(e) => updateField('classFeatures', classFeatureRows.map((f, i) => i === index ? { ...f, description: e.target.value } : f))}
                  maxLength={SHEET_LONG_TEXT_MAX}
                   placeholder="Description (optional)"
                  aria-label={`Class feature ${index + 1} description`}
                  rows={2}
                  className="w-full px-2 py-1 text-sm border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand"
                />
              </div>
            ))}
            {classFeatureRows.length === 0 && (
              <div className="text-sm text-ink-muted italic text-center py-4">No class features added yet</div>
            )}
          </div>
        </div>

        {/* Feats by Category */}
        {featCategories.map(({ key, word, label }) => (
          <div key={key} className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 mb-3">
              <h3 className="text-lg font-bold text-ink">{label}</h3>
              <Button variant="primary" size="sm" onClick={() => { const currentFeats = formData.feats?.[key] || []; const newFeats = [...currentFeats, { name: 'New Feat', level: formData.level || 1, description: '' }]; updateField(`feats.${key}`, newFeats); }} disabled={listIsFull(formData.feats?.[key])} className="flex items-center space-x-1">
                <Plus className="w-4 h-4" />
                <span>Add Feat</span>
              </Button>
            </div>
            <ListLimitNote full={listIsFull(formData.feats?.[key])} />
            <div className="space-y-3">
              {(formData.feats?.[key] || []).map((feat, index) => (
                <div key={index} className="bg-paper border border-ink/10 rounded-lg p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:flex-nowrap sm:gap-0">
                    <input type="text" aria-label={`Name of ${word} feat ${index + 1}`} maxLength={SHEET_SHORT_TEXT_MAX} value={feat.name} onChange={(e) => updateField(`feats.${key}.${index}.name`, e.target.value)} placeholder="Feat Name" className="min-w-0 flex-1 basis-full sm:basis-0 px-2 py-1 border border-ink/20 rounded-sm font-semibold focus:outline-hidden focus:ring-2 focus:ring-brand" />
                    <div className="flex items-center space-x-2 sm:ml-2">
                      <label className="text-xs text-ink-secondary">Level:</label>
                      <NumberField
aria-label={`Level of ${word} feat ${index + 1}`} min={1} max={20} value={feat.level} onChange={(v: number) => updateField(`feats.${key}.${index}.level`, v)} className="w-16 px-2 py-1 border border-ink/20 rounded-sm text-sm text-center focus:outline-hidden focus:ring-2 focus:ring-brand" fallback={1} />
                    </div>
                    <button onClick={() => { const newFeats = formData.feats![key].filter((_, i) => i !== index); updateField(`feats.${key}`, newFeats); }} aria-label={`Remove ${feat.name || `${word} feat`}`} className="touch-target inline-flex items-center justify-center ml-2 px-2 py-1 rounded-sm text-danger-ink hover:bg-danger/10">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <textarea aria-label={`Description of ${word} feat ${index + 1}`} maxLength={SHEET_LONG_TEXT_MAX} value={feat.description || ''} onChange={(e) => updateField(`feats.${key}.${index}.description`, e.target.value)} placeholder="Feat description or benefits..." rows={2} className="w-full px-2 py-1 border border-ink/20 rounded-sm text-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
                </div>
              ))}
              {(!formData.feats?.[key] || formData.feats![key].length === 0) && (
                <div className="text-sm text-ink-muted italic text-center py-4">No {label.toLowerCase()} added yet</div>
              )}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderBioTab = () => (
    <div className="space-y-6">
      {/* Appearance */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Appearance</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-ink-secondary mb-1 block">Age</label>
            <input type="text" aria-label="Age" maxLength={SHEET_SHORT_TEXT_MAX} value={formData.appearance?.age || ''} onChange={(e) => updateField('appearance.age', e.target.value)} className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
          </div>
          {(['height', 'weight', 'eyes', 'skin', 'hair'] as const).map((field) => (
            <div key={field}>
              <label className="text-xs font-semibold text-ink-secondary mb-1 block capitalize">{field}</label>
              <input type="text" aria-label={field.charAt(0).toUpperCase() + field.slice(1)} maxLength={SHEET_SHORT_TEXT_MAX} value={formData.appearance?.[field] || ''} onChange={(e) => updateField(`appearance.${field}`, e.target.value)} className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
          ))}
        </div>
      </div>

      {/* Personality */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Personality</h3>
        <div className="space-y-3">
          {(['traits', 'ideals', 'bonds', 'flaws'] as const).map((field) => (
            <div key={field}>
              <label className="text-sm font-semibold text-ink-secondary mb-1 block capitalize">{field}</label>
              <textarea aria-label={field.charAt(0).toUpperCase() + field.slice(1)} maxLength={SHEET_LONG_TEXT_MAX} value={formData.personality?.[field] || ''} onChange={(e) => updateField(`personality.${field}`, e.target.value)} rows={2} className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand" />
            </div>
          ))}
        </div>
      </div>

      {/* Languages */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Languages (comma-separated)</h3>
        <ListField max={SHEET_LIST_MAX} aria-label="Languages" value={formData.languages || []} onChange={(items) => updateField('languages', items)} parse={parseCommaList} format={formatCommaList} placeholder="Common, Elven, Draconic" className="w-full px-3 py-2 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
      </div>

      {/* Backstory */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Backstory</h3>
        <textarea aria-label="Backstory" maxLength={SHEET_LONG_TEXT_MAX} value={formData.backstory || ''} onChange={(e) => updateField('backstory', e.target.value)} rows={6} placeholder="Tell your character's story..." className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand" />
      </div>

      {/* Allies & Organizations */}
      <div className="bg-ink/5 border-2 border-ink/10 rounded-lg p-4">
        <h3 className="text-lg font-bold text-ink mb-3">Allies & Organizations</h3>
        <div className="space-y-2">
          <input type="text" aria-label="Organization" maxLength={SHEET_LONG_TEXT_MAX} value={formData.alliesAndOrganizations?.name || ''} onChange={(e) => updateField('alliesAndOrganizations.name', e.target.value)} placeholder="Organization Name" className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
          <textarea aria-label="Organization description" maxLength={SHEET_LONG_TEXT_MAX} value={formData.alliesAndOrganizations?.description || ''} onChange={(e) => updateField('alliesAndOrganizations.description', e.target.value)} rows={3} placeholder="Description" className="w-full px-2 py-1 border border-ink/20 rounded-sm focus:outline-hidden focus:ring-2 focus:ring-brand" />
        </div>
      </div>

      {/* Notes & Treasure */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
          <h3 className="text-md font-bold text-ink mb-2">Notes</h3>
          <textarea aria-label="Notes" maxLength={SHEET_LONG_TEXT_MAX} value={formData.notes || ''} onChange={(e) => updateField('notes', e.target.value)} rows={4} className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand" />
        </div>
        <div className="bg-ink/5 border border-ink/10 rounded-lg p-4">
          <h3 className="text-md font-bold text-ink mb-2">Treasure</h3>
          <textarea aria-label="Treasure" maxLength={SHEET_LONG_TEXT_MAX} value={formData.treasure || ''} onChange={(e) => updateField('treasure', e.target.value)} rows={4} className="w-full px-3 py-2 border border-ink/20 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-brand" />
        </div>
      </div>
    </div>
  );

  const refusals = [...new Set(Object.entries(errors).filter(([key, message]) => message && !NOT_IN_SUMMARY.has(key)).map(([, message]) => message))];

  return (
    <div
      className="bg-paper border-2 border-ink/10 rounded-lg overflow-hidden shadow-lg"
      onInputCapture={noteInteraction}
      onChangeCapture={noteInteraction}
      onPointerDownCapture={noteInteraction}
    >
      {renderHeader()}
      <SheetTabs id={sheetTabsId} tabs={TABS} active={activeTab} onSelect={setActiveTab} underline={isCustomColor ? customColorHex : selectedColor.hex} />
      {refusals.length > 0 && (
        <div role="alert" className="mx-3 sm:mx-6 mt-4 px-3 py-2 text-sm text-danger-ink bg-danger/10 border border-danger/30 rounded-lg">
          <p className="font-semibold">This sheet can&apos;t be saved yet:</p>
          <ul className="list-disc pl-5">
            {refusals.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      {openingChanges.length > 0 && (
        <p role="status" className="mx-3 sm:mx-6 mt-4 px-3 py-2 text-sm text-warning-ink bg-warning/10 border border-warning/30 rounded-lg">
          Some numbers on this sheet changed to follow the rules as it opened: {openingChanges.join(', ')}. Saving
          keeps the new values.
        </p>
      )}
      <div data-sheet-body {...sheetTabPanel(sheetTabsId, activeTab)} className="p-3 sm:p-6">
        {activeTab === 'stats' && renderStatsTab()}
        {activeTab === 'combat' && renderCombatTab()}
        {activeTab === 'spells' && renderSpellsTab()}
        {activeTab === 'inventory' && renderInventoryTab()}
        {activeTab === 'feats' && renderFeatsTab()}
        {activeTab === 'bio' && renderBioTab()}
      </div>
      {errors.submit && (
        <div className="px-3 sm:px-6 pb-4 text-sm text-danger-ink">{errors.submit}</div>
      )}
    </div>
  );
};

export default FantasyD20CharacterEditor;
