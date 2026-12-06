/**
 * rules/conditionNames.ts
 * The name a condition is known by, however it was typed or stored.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/conditionNames.ts
 *   backend/src/utils/rules/conditionNames.ts
 * ---------------------------------------------------------------------------
 * The package reader refuses two conditions of a package that are one
 * condition by this name, and the page matches a condition to its badge
 * and to its listed spelling by it, so the two compare names one way.
 * keepInStep.test.ts compares the two copies. It imports nothing.
 */

/**
 * The name a condition or an effect is known by: trimmed, in lower case,
 * with a curly or a modifier-letter apostrophe (’ ‘ ʼ, as iOS and iPadOS
 * type one) made straight, so "Hunter’s Mark" and "hunter's mark" are one.
 */
export function conditionKey(name: string): string {
  return name.trim().toLowerCase().replace(/[‘’ʼ]/g, "'");
}
