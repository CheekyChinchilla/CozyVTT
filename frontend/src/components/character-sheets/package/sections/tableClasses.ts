/**
 * The classes of an installed game system's table, in the sheet and in its
 * editor. The sheet's root lets text break anywhere, which would let a
 * table squeeze a column to one letter and break "Caulk" as "Caul k";
 * `wrap-break-word` breaks a table's headers, row labels and cells between
 * words, and a word longer than its column widens the table, which scrolls
 * in its own box.
 */
export const PACKAGE_TABLE = 'w-full border-collapse text-sm wrap-break-word';
