import { useRef, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';

export interface ConfirmActionRequest {
  title: string;
  /** What happens if they say yes, in words that are true for this item. */
  message: string;
  confirmLabel: string;
  /** Defaults to "Cancel". Name it when the action itself is a cancellation. */
  cancelLabel?: string;
  /**
   * The request to send. The dialog shows its pending state until this
   * settles, then closes either way: a failure is shown by the page (the
   * mutation's own error state), which the open dialog would cover.
   */
  action: () => Promise<unknown>;
}

/**
 * Asks before a one-tap destructive action: `ask(request)` opens the shared
 * ConfirmDialog (the platform's own alert in the apps), and the action runs
 * once, only on its confirm button. Render `dialog` once in the caller.
 */
export function useConfirmAction(): {
  ask: (request: ConfirmActionRequest) => void;
  dialog: ReactNode;
} {
  // The last request is kept after closing, so its words do not blank out
  // while the web dialog fades.
  const [request, setRequest] = useState<ConfirmActionRequest | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // The request still waiting for an answer; null once it was confirmed or
  // closed, so a second tap cannot send it twice.
  const unanswered = useRef<ConfirmActionRequest | null>(null);
  const latest = useRef<ConfirmActionRequest | null>(null);

  const ask = (next: ConfirmActionRequest) => {
    unanswered.current = next;
    latest.current = next;
    setRequest(next);
    setIsLoading(false);
    setIsOpen(true);
  };

  const close = () => {
    unanswered.current = null;
    setIsOpen(false);
  };

  const confirm = async () => {
    const current = unanswered.current;
    if (!current) return;
    unanswered.current = null;
    setIsLoading(true);
    try {
      await current.action();
    } catch {
      // Shown by the caller, from its mutation's error.
    }
    // Another question may have been asked while this one was being sent.
    if (latest.current !== current) return;
    setIsLoading(false);
    setIsOpen(false);
  };

  const dialog = (
    <ConfirmDialog
      isOpen={isOpen}
      onClose={close}
      onConfirm={() => void confirm()}
      title={request?.title ?? ''}
      message={request?.message ?? ''}
      confirmLabel={request?.confirmLabel}
      cancelLabel={request?.cancelLabel}
      isLoading={isLoading}
    />
  );

  return { ask, dialog };
}
