import { Fragment, useEffect, useRef, useState } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ArrowUpOnSquareIcon,
  ShareIcon,
  ClipboardDocumentIcon,
  CheckIcon,
} from '@heroicons/react/24/outline';
import { isNativeApp } from '@/lib/platform';
import { shareLinkNatively } from '@/services/nativeShare';
import { plantService } from '@/services/plantService';
import { Button } from '@/components/Button';
import { Alert } from '@/components/Alert';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { getErrorMessage } from '@/services/api';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { toast } from '@/store/toastStore';

interface ShareCuttingDialogProps {
  plantId: string;
  isOpen: boolean;
  onClose: () => void;
}

/**
 * "Share cutting" dialog: mints a 14-day share link for the plant card and
 * presents it for copying. The link is minted once per dialog lifetime (the
 * mutation result is reused on re-open) — codes are cheap but rate-limited,
 * and one stable link is less confusing to paste around a group chat.
 *
 * In the apps there is no dialog: the link is minted and the system share
 * sheet opens with it. What the link shows is said in a toast afterwards,
 * which can open the sheet again; so does choosing "Share cutting" again.
 * The dialog appears there only if the sheet itself cannot open.
 */
export function ShareCuttingDialog({ plantId, isOpen, onClose }: ShareCuttingDialogProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  // In the native shells the link goes out through the share sheet.
  const native = isNativeApp();
  const [copyError, setCopyError] = useState(false);

  const [sheetFailed, setSheetFailed] = useState(false);

  const mint = () => plantService.sharePlant(plantId);
  const shareMutation = useMutation({
    // The app shows nothing but a spinner while this runs, so offline it must
    // refuse at once instead of pausing (services/failFastSave.ts).
    ...(native ? failFastSave(mint) : { mutationFn: mint }),
  });
  const { mutate: mintShare, data: share } = shareMutation;

  useEffect(() => {
    if (!native && isOpen && !share && !shareMutation.isPending) {
      mintShare();
    }
    if (!isOpen) {
      setCopied(false);
      setCopyError(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const latest = useRef({ onClose, share, mutateAsync: shareMutation.mutateAsync, t });
  latest.current = { onClose, share, mutateAsync: shareMutation.mutateAsync, t };
  useEffect(() => {
    if (!isOpen || !native) return;
    let gone = false;
    const run = async () => {
      let url = latest.current.share?.url;
      if (!url) {
        try {
          url = (await latest.current.mutateAsync()).url;
        } catch (err) {
          if (gone) return;
          toast.error(saveErrorMessage(err));
          latest.current.onClose();
          return;
        }
      }
      if (gone) return;
      const link = { url, dialogTitle: latest.current.t('common.shareLink') };
      const shown = await shareLinkNatively(link);
      if (gone) return;
      if (!shown) {
        setSheetFailed(true);
        return;
      }
      const { onClose: close, t: tr } = latest.current;
      close();
      toast.info(tr('plants.share.afterSheet'), {
        action: { label: link.dialogTitle, onAction: () => void shareLinkNatively(link) },
      });
    };
    void run();
    return () => {
      gone = true;
      setSheetFailed(false);
    };
  }, [isOpen, native]);

  const handleCopy = async () => {
    if (!share) return;
    if (await shareLinkNatively({ url: share.url, dialogTitle: t('common.shareLink') })) return;
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(share.url);
      setCopied(true);
    } catch {
      // Clipboard API can be unavailable (permissions, insecure context);
      // leave the URL selectable and tell the user to copy manually.
      setCopyError(true);
    }
  };

  if (native && !sheetFailed) {
    return isOpen && shareMutation.isPending ? (
      <div
        role="status"
        className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center"
      >
        <span className="sr-only">{t('common.loading')}</span>
        <div className="rounded-lg border border-primary-100/70 bg-paper p-4 shadow-xl">
          <LoadingSpinner />
        </div>
      </div>
    ) : null;
  }

  return (
    <Transition.Root show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={onClose}>
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-300"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-primary-950/70 transition-opacity" />
        </Transition.Child>

        <div className="fixed inset-0 z-10 overflow-y-auto safe-area-y">
          <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
            <Transition.Child
              as={Fragment}
              enter="ease-out duration-300"
              enterFrom="opacity-0 translate-y-4 sm:translate-y-0 sm:scale-95"
              enterTo="opacity-100 translate-y-0 sm:scale-100"
              leave="ease-in duration-200"
              leaveFrom="opacity-100 translate-y-0 sm:scale-100"
              leaveTo="opacity-0 translate-y-4 sm:translate-y-0 sm:scale-95"
            >
              <Dialog.Panel className="relative w-full transform overflow-hidden rounded-lg bg-paper border border-primary-100/70 px-4 pb-4 pt-5 text-left shadow-xl transition-all sm:my-8 sm:max-w-lg sm:p-6">
                <div className="sm:flex sm:items-start">
                  <div className="mx-auto flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-100 sm:mx-0 sm:h-10 sm:w-10">
                    <ShareIcon className="h-6 w-6 text-primary-700" aria-hidden="true" />
                  </div>
                  <div className="mt-3 w-full text-center sm:ml-4 sm:mt-0 sm:text-left">
                    <Dialog.Title
                      as="h3"
                      className="font-serif text-xl leading-tight tracking-tight text-ink"
                    >
                      {t('plants.share.title')}
                    </Dialog.Title>
                    <p className="mt-2 text-sm leading-relaxed text-gray-600">
                      {t('plants.share.description')}
                    </p>

                    <div className="mt-4">
                      {shareMutation.isPending && (
                        <div className="flex justify-center py-4">
                          <LoadingSpinner />
                        </div>
                      )}
                      {shareMutation.isError && (
                        <Alert variant="error">{getErrorMessage(shareMutation.error)}</Alert>
                      )}
                      {share && (
                        <div className="space-y-2">
                          <div className="flex flex-col gap-2 sm:flex-row">
                            <input
                              type="text"
                              readOnly
                              value={share.url}
                              aria-label={t('plants.share.title')}
                              className="input min-w-0 flex-1 text-sm"
                              onFocus={(e) => e.currentTarget.select()}
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={handleCopy}
                              leftIcon={
                                native ? (
                                  <ArrowUpOnSquareIcon className="h-4 w-4" aria-hidden="true" />
                                ) : copied ? (
                                  <CheckIcon className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" />
                                )
                              }
                            >
                              {native
                                ? t('common.shareLink')
                                : copied
                                  ? t('plants.share.copied')
                                  : t('plants.share.copy')}
                            </Button>
                          </div>
                          {copyError && (
                            <p className="text-xs text-red-600">{t('plants.share.copyFailed')}</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="mt-5 sm:mt-4 sm:flex sm:flex-row-reverse">
                  <Button variant="secondary" onClick={onClose}>
                    {t('common.close')}
                  </Button>
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition.Root>
  );
}
