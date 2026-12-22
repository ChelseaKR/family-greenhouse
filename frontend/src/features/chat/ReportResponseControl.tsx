import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { FlagIcon } from '@heroicons/react/24/outline';
import { useTranslation } from 'react-i18next';
import { chatService, type ChatReportReason } from '@/services/chatService';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { capText } from '@/config/nativeFormSheet';
import { hasNativeFormSheet } from '@/lib/platform';

const REPORT_REASONS: ChatReportReason[] = ['incorrect', 'unsafe', 'offensive', 'other'];
const DETAILS_MAX_LENGTH = 1000;

interface ReportValues {
  reason: ChatReportReason;
  details: string;
}

/**
 * Reports one chat response. On the website the form opens in place; in the
 * apps it is a native form sheet with the same reasons and details. Only the
 * sheet's Send button reports anything. A report the server refuses opens the
 * sheet again with what was entered and why, and the reason stays on the page
 * if that sheet is closed. If the sheet cannot be shown, the web form opens.
 */
export function ReportResponseControl({
  conversationId,
  responseText,
}: {
  conversationId: string;
  responseText: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ChatReportReason>('incorrect');
  const [details, setDetails] = useState('');
  const native = hasNativeFormSheet();
  const send = (values: ReportValues) =>
    chatService.reportResponse({
      conversationId,
      responseText: responseText.slice(0, 8000),
      reason: values.reason,
      details: values.details.trim() || undefined,
    });
  const report = useMutation({
    // In the app, offline refuses at once: a paused report would look sent.
    ...(native ? failFastSave(send) : { mutationFn: send }),
  });

  const sheet = useRef({ asking: false, gone: false, token: null as string | null });
  useEffect(() => {
    const current = sheet.current;
    current.gone = false;
    return () => {
      current.gone = true;
      if (!current.token) return;
      const closing = current.token;
      void import('@/services/nativeFormSheet').then(({ dismissFormSheet }) =>
        dismissFormSheet(closing)
      );
    };
  }, []);

  const askNatively = async () => {
    const current = sheet.current;
    if (current.asking) return;
    current.asking = true;
    try {
      const { presentFormSheet } = await import('@/services/nativeFormSheet');
      let values: ReportValues = { reason, details };
      let message: string | undefined;
      while (!current.gone) {
        const answer = await presentFormSheet(
          {
            title: t('chat.report.open'),
            ...(message ? { message } : {}),
            cancel: t('chat.report.cancel'),
            submit: t('chat.report.sheetSubmit'),
            fields: [
              {
                kind: 'choice',
                id: 'reason',
                label: t('chat.report.reason'),
                options: REPORT_REASONS.map((id) => ({
                  id,
                  title: t(`chat.report.reasons.${id}`),
                })),
                value: values.reason,
              },
              {
                kind: 'text',
                id: 'details',
                label: t('chat.report.details'),
                value: values.details,
                multiline: true,
                maxLength: DETAILS_MAX_LENGTH,
              },
            ],
          },
          (token) => {
            current.token = token;
          }
        );
        current.token = null;
        if (current.gone) return;
        if (answer.failed) {
          setOpen(true);
          return;
        }
        const chosen = REPORT_REASONS.find((id) => id === answer.values?.reason);
        if (!chosen) return;
        const typed = answer.values?.details;
        values = {
          reason: chosen,
          details: typeof typed === 'string' ? capText(typed, DETAILS_MAX_LENGTH) : '',
        };
        setReason(values.reason);
        setDetails(values.details);
        try {
          await report.mutateAsync(values);
          return;
        } catch (err) {
          message = saveErrorMessage(err);
        }
      }
    } catch {
      setOpen(true);
    } finally {
      current.asking = false;
    }
  };

  if (report.isSuccess) {
    return (
      <p className="mt-1.5 text-xs text-primary-700" role="status">
        {t('chat.report.success')}
      </p>
    );
  }

  if (!open) {
    // Only the native sheet sends while the web form is closed.
    if (native && report.isPending) {
      return (
        <p className="mt-1.5 text-xs text-primary-700" role="status">
          {t('chat.report.sending')}
        </p>
      );
    }
    return (
      <>
        <button
          type="button"
          className="mt-1.5 inline-flex min-h-touch items-center gap-1.5 rounded-md px-1 text-xs text-gray-600 underline-offset-2 hover:text-primary-800 hover:underline"
          onClick={() => (native ? void askNatively() : setOpen(true))}
        >
          <FlagIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t('chat.report.open')}
        </button>
        {native && report.isError && (
          <p className="text-xs text-red-700" role="alert">
            {saveErrorMessage(report.error)}
          </p>
        )}
      </>
    );
  }

  return (
    <form
      className="mt-2 space-y-2 rounded-lg border border-primary-100 bg-white p-3 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        report.mutate({ reason, details });
      }}
    >
      <label className="block text-xs font-medium text-gray-800">
        {t('chat.report.reason')}
        <select
          className="input mt-1 py-2 text-sm"
          value={reason}
          onChange={(event) => setReason(event.target.value as ChatReportReason)}
        >
          {REPORT_REASONS.map((option) => (
            <option key={option} value={option}>
              {t(`chat.report.reasons.${option}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-medium text-gray-800">
        {t('chat.report.details')}
        <textarea
          className="input mt-1 min-h-20 resize-y text-sm"
          maxLength={DETAILS_MAX_LENGTH}
          value={details}
          onChange={(event) => setDetails(event.target.value)}
        />
      </label>
      {report.isError && (
        <p className="text-xs text-red-700" role="alert">
          {saveErrorMessage(report.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          className="min-h-touch rounded-md bg-primary-700 px-3 py-1.5 text-xs font-medium text-white disabled:bg-primary-200"
          disabled={report.isPending}
        >
          {report.isPending ? t('chat.report.sending') : t('chat.report.submit')}
        </button>
        <button
          type="button"
          className="min-h-touch rounded-md px-3 py-1.5 text-xs text-gray-700"
          onClick={() => setOpen(false)}
          disabled={report.isPending}
        >
          {t('chat.report.cancel')}
        </button>
      </div>
    </form>
  );
}
