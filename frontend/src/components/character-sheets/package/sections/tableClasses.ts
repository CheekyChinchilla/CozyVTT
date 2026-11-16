/**
 * The classes of an installed game system's table, in the sheet and in its
 * editor. The sheet's root lets text break anywhere, which would let a
 * table squeeze a column to one letter and break "Caulk" as "Caul k";
 * `wrap-break-word` breaks a table's headers, row labels and cells between
 * words. A table wider than the sheet scrolls in its own box.
 */
export const PACKAGE_TABLE = 'w-full border-collapse text-sm wrap-break-word';

/**
 * The box a header's or row label's text is held in. A label may be 200
 * characters of one word, which would widen its column as far; at most
 * 12rem wide, the box is never narrower than its longest word up to that
 * width, and a longer word breaks inside it.
 */
export const PACKAGE_TABLE_LABEL = 'block max-w-48';
