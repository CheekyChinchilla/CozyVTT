// What the Admin Panel's page and the rows of its tables share.

import type { FileSizeOptions } from '@/utils/format';

/** The ids of the controls the keyboard goes to as a panel under a row closes: the row draws them, and the page puts the focus there. */
export const userControl = (userId: string, control: 'mfa' | 'reset' | 'delete' | 'copy' | 'cancel-reset') => `admin-user-${userId}-${control}`;
export const assetScopeId = (assetId: string) => `admin-asset-${assetId}-scope`;

/** How the Admin Panel writes a size: "512.0 B", "1.5 KB", up to TB. */
export const ADMIN_SIZES: FileSizeOptions = { byteDecimals: 1, largest: 'TB' };

/** A day as the tables show it, or a dash for none. */
export function formatDate(dateStr: string | null): string {
  if (!dateStr) return '\u2014';
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/** The time of day a sign-in lock ends, as the user list shows it. */
export function formatLockTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}
