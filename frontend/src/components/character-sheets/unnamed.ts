/**
 * Entries of a sheet that hold something and have no name, as the read view
 * shows them. The editors show them too, and the shared readers, which are
 * for what is stored and rolled, leave them out.
 */
import { readFeatureEntriesForEditing, type FeatureEntry } from '@/utils/featureEntries';
import { readCustomSkills, type FifthEditionCustomSkill } from '@/utils/rules/fifthEdition';
import { isNamelessText } from './refusals';

/** The features in these fields that hold text and no name. */
export const namelessFeatures = (...fields: unknown[]): FeatureEntry[] => fields.flatMap(readFeatureEntriesForEditing).filter(isNamelessText);

/** What the read view calls an entry with no name: "Unnamed feature". */
export const nameOr = (name: string | undefined, what: string): string => (name?.trim() ? name : `Unnamed ${what}`);

/** A 5E character's own skills, one with no name included. */
export function ownSkillsShown(sheet: { customSkills?: unknown }): FifthEditionCustomSkill[] {
  const { customSkills } = sheet;
  if (!Array.isArray(customSkills)) return [];
  return readCustomSkills({ ...sheet, customSkills: customSkills.map((own: Partial<FifthEditionCustomSkill> | null) => ({ ...own, name: nameOr(own?.name, 'skill') })) });
}
