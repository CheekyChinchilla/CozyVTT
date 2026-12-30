/**
 * The names of a list's rows for their buttons and boxes, with those that are
 * the same told apart by their place among them: "Goblin (2 of 3)". Two rows
 * of one name had buttons of one name, which a screen reader, or a list of the
 * page's buttons, could not tell from each other. The name on screen stays as
 * it is.
 */
export function namesApart(names: readonly string[]): string[] {
  const same = (name: string) => name.trim().toLowerCase();
  const total = new Map<string, number>();
  for (const name of names) total.set(same(name), (total.get(same(name)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = total.get(same(name)) ?? 1;
    if (count === 1) return name;
    const place = (seen.get(same(name)) ?? 0) + 1;
    seen.set(same(name), place);
    return `${name.trim()} (${place} of ${count})`;
  });
}

/** The same over several lists drawn together, whose rows have buttons of the same words. */
export function namesApartAcross(lists: readonly (readonly string[])[]): string[][] {
  const names = namesApart(lists.flat());
  let from = 0;
  return lists.map((list) => names.slice(from, (from += list.length)));
}
