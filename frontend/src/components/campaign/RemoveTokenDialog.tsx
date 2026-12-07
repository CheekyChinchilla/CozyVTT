// ============================================
// RemoveTokenDialog
//
// Removing a token from the map deletes it: its hit points, conditions and
// notes go with it, and there is no undo. Every place that offers the action
// asks through this one dialog so the wording cannot drift.
// ============================================

import ConfirmDialog from '@/components/common/ConfirmDialog';
import { HIT_POINT_WORDS } from '@/game-systems/hitPointWords';

interface RemoveTokenDialogProps {
  /** The token about to be removed, or null while the dialog is closed. */
  token: { name: string } | null;
  /** What the token's hit points are called in a sentence (tokenHitPointWords); left out, "hit points". */
  hitPoints?: string;
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function RemoveTokenDialog({ token, hitPoints = HIT_POINT_WORDS.text, isLoading = false, onConfirm, onCancel }: RemoveTokenDialogProps) {
  return (
    <ConfirmDialog
      isOpen={token !== null}
      title="Remove token"
      message={`Remove "${token?.name ?? ''}" from this map? The token is deleted along with its ${hitPoints}, conditions and notes, and this cannot be undone.`}
      confirmLabel="Remove"
      variant="danger"
      isLoading={isLoading}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
