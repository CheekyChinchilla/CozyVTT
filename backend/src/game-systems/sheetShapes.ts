/**
 * How far a sheet with no game system recorded looks like a sheet of each
 * system, for the script that guesses one from a sheet stored before game
 * systems existed (scripts/migrate-characters.ts). Each system's registry
 * entry answers with its own.
 *
 * `'high'` is a signature no other system's sheet has; `'medium'` is a set
 * of keys a sheet of the system usually holds. Only the presence of keys is
 * read, never a value.
 */

import { oldHorrorD100Likeness } from '../legacy/horrorD100Sheet';

/** How much a sheet looks like one of a system, and what was seen. */
export interface SheetLikeness {
  confidence: 'high' | 'medium';
  reason: string;
}

/** A JSON object probed only for the presence of nested keys: the nesting is described, the leaves are not. */
interface ShapeProbe {
  [key: string]: ShapeProbe | undefined;
}

export function fifthEditionLikeness(sheet: object): SheetLikeness | null {
  const data = sheet as ShapeProbe;
  if (data.stats?.strength?.score !== undefined &&
      data.stats?.dexterity?.score !== undefined &&
      data.proficiencyBonus !== undefined) {
    return {
      confidence: 'high',
      reason: 'Has stats.strength.score, stats.dexterity, and proficiencyBonus (5E signature)',
    };
  }
  if (data.class && data.level && data.race && data.stats) {
    return { confidence: 'medium', reason: 'Has class, level, race, and stats (likely 5E)' };
  }
  return null;
}

export function fantasyD20Likeness(sheet: object): SheetLikeness | null {
  const data = sheet as ShapeProbe;
  if (data.attributes?.strength?.score !== undefined &&
      data.attributes?.dexterity?.score !== undefined &&
      (data.skills?.acrobatics?.proficiencyRank !== undefined ||
       data.perception?.proficiencyRank !== undefined)) {
    return {
      confidence: 'high',
      reason: 'Has attributes.strength.score and proficiencyRank fields (Fantasy d20 signature)',
    };
  }
  if (data.ancestry && data.heritage && data.attributes) {
    return { confidence: 'medium', reason: 'Has ancestry, heritage, and attributes (likely Fantasy d20)' };
  }
  return null;
}

/**
 * The sheet before 1.7.0 kept each characteristic as a value with its half
 * and fifth, which no other sheet does: that is the signature. The keys of
 * that sheet are read by the legacy folder alone. The rebuilt sheet's keys
 * are looked for before the older sheet's.
 */
export function horrorD100Likeness(sheet: object): SheetLikeness | null {
  const data = sheet as ShapeProbe;
  const old = oldHorrorD100Likeness(sheet);
  if (old === 'signature') {
    return {
      confidence: 'high',
      reason: 'Has STR stored as a value with its half and fifth (the Horror d100 sheet before 1.7.0)',
    };
  }
  if (data.profession && data.era && data.characteristics) {
    return { confidence: 'medium', reason: 'Has profession, era, and characteristics (likely Horror d100)' };
  }
  if (old === 'likely') {
    return {
      confidence: 'medium',
      reason: 'Has a profession, an era and characteristics as the sheet before 1.7.0 named them (likely Horror d100)',
    };
  }
  return null;
}
