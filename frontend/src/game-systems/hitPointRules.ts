/**
 * The hit point rules of the game system a character or campaign names, as
 * the page holds them: a system CozyVTT ships answers by utils/rules/
 * systemRules.ts, and an installed package by the resource its table names
 * (packageHitPoints in utils/rules/packageSheet.ts, which the server's entry
 * reads it by too) once the page holds its definition. Until then, and for
 * any other value, there are none, as for no system.
 *
 * The campaign page holds its own campaign's definition
 * (hooks/useCampaignSystem.ts), so the table answers for its package.
 */

import type { SystemId } from '@/types';
import type { HitPointRules } from '@/utils/characterHp';
import { NO_SYSTEM_RULES, systemRules } from '@/utils/rules/systemRules';
import { packageHitPoints } from '@/utils/rules/packageSheet';
import { systemEntry } from './registry';

export function hitPointRules(system: SystemId | null | undefined): HitPointRules {
  const entry = systemEntry(system);
  if (entry.kind !== 'package') return systemRules(entry.id);
  return entry.definition !== null && entry.sheet !== null ? packageHitPoints(entry.definition, entry.sheet) : NO_SYSTEM_RULES;
}
