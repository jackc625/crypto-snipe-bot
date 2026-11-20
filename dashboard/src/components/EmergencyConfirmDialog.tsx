import { ConfirmDialog } from './ConfirmDialog';

interface EmergencyConfirmDialogProps {
  open: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}

export function EmergencyConfirmDialog({ open, onConfirm, onDismiss }: EmergencyConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title="Emergency Sell All Positions"
      body="This pauses buying, then sells ALL open positions across ALL chains, one after another, each within a time budget; its progress shows on this page. Selling is irreversible. Type CONFIRM below to proceed."
      confirmLabel="Sell All Positions"
      dismissLabel="Abort"
      variant="destructive"
      onConfirm={onConfirm}
      onDismiss={onDismiss}
      requireConfirmText="CONFIRM"
    />
  );
}
