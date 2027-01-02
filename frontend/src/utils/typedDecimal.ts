// ============================================
// A decimal number as a person types it, with a point or a comma for its
// decimal mark. A browser's own number box takes only the mark of its
// language, and in English read "2,5" as 25 or as 2.
// ============================================

/** Digits in groups of three, "1,000" or "1.000.000", with a decimal after them behind the other mark. */
const GROUPED = /^([1-9]\d{0,2}(?:([.,])\d{3})(?:\2\d{3})*)(?:(?!\2)[.,](\d*))?$/;
/** Digits with at most one mark among them, before them or after them. */
const PLAIN = /^(\d*)(?:([.,])(\d*))?$/;

/**
 * The number `text` says, or null for one that cannot be read. "2." and "2,"
 * are 2, on the way to a decimal.
 *
 * A single comma with three digits after it is not read: "1,000" is a
 * thousand to one person and one to another. "0,125" can only be a decimal,
 * and a single point always is, as in every distance the pages write.
 */
export function typedDecimal(text: string): number | null {
  const typed = text.trim();
  const sign = typed.startsWith('-') ? -1 : 1;
  const digits = sign === -1 ? typed.slice(1) : typed;

  const grouped = GROUPED.exec(digits);
  if (grouped) {
    const [, whole, , decimals] = grouped;
    const groups = whole.split(/[.,]/);
    if (decimals !== undefined || groups.length > 2) return sign * Number(`${groups.join('')}.${decimals || '0'}`);
    if (whole.includes(',')) return null;
  }

  const plain = PLAIN.exec(digits);
  if (!plain) return null;
  const [, whole, , decimals] = plain;
  if (!whole && !decimals) return null;
  return sign * Number(`${whole || '0'}.${decimals || '0'}`);
}
