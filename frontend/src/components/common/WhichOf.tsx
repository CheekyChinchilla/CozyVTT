/**
 * The place a row has among those of its name, "(2 of 3)", for a button or a
 * box that is named by what is drawn in it. Only a screen reader is told it.
 * `called` is the row's name of `namesApart`.
 */
export default function WhichOf({ name, called }: { name: string; called: string }) {
  return called === name ? null : <span className="sr-only">{called.slice(name.trim().length)}</span>;
}
