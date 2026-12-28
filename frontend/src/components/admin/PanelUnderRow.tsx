/**
 * A panel under a row of an Admin table, for what a button of that row opens.
 * On a phone the table is wider than the screen and scrolls sideways: the
 * panel is as wide as what shows of the table and stays there as it scrolls,
 * so nothing in it is off to the side. It measures the box that scrolls, which
 * has to be a `@container`.
 */
import type { ReactNode } from 'react';

interface PanelUnderRowProps {
  /** How many columns the table has. */
  columns: number;
  /** The row's color. */
  className: string;
  children: ReactNode;
}

export default function PanelUnderRow({ columns, className, children }: PanelUnderRowProps) {
  return (
    <tr className={`border-b border-warm-gray/10 ${className}`}>
      <td colSpan={columns} className="px-6 py-4">
        <div className="sticky left-6 w-[calc(100cqw-3rem)] max-w-md wrap-anywhere">{children}</div>
      </td>
    </tr>
  );
}
