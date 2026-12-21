/**
 * Which of two copies of a record is the newer, by `updatedAt`. A page that
 * holds a character and hears of it again (its own save's answer, a live
 * update, a fetch) keeps the newest, so a copy that arrives late never puts
 * an older one back. A copy whose time cannot be read counts as the newer.
 */
export function isAtLeastAsNew(one: { readonly updatedAt: string }, than: { readonly updatedAt: string }): boolean {
  return !(Date.parse(one.updatedAt) < Date.parse(than.updatedAt));
}
