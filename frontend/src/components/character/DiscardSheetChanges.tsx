/** The question before a sheet's unsaved changes are dropped, in the editor window and on a sheet's own page. */

import ConfirmDialog from '@/components/common/ConfirmDialog';

interface DiscardSheetChangesProps {
  isOpen: boolean;
  onDiscard: () => void;
  onKeep: () => void;
}

export default function DiscardSheetChanges({ isOpen, onDiscard, onKeep }: DiscardSheetChangesProps) {
  return (
    <ConfirmDialog
      isOpen={isOpen}
      title="Discard Changes?"
      message="Are you sure you want to cancel? Any unsaved changes will be lost."
      confirmLabel="Discard"
      cancelLabel="Keep Editing"
      variant="warning"
      onConfirm={onDiscard}
      onCancel={onKeep}
    />
  );
}
