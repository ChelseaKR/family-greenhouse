import { Fragment, useEffect, useMemo } from 'react';
import { NumberStepper } from '@/components/NumberStepper';
import { Dialog, Transition } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Task } from '@/services/plantService';
import { taskService } from '@/services/taskService';
import { failFastSave, saveErrorMessage } from '@/services/failFastSave';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { useTranslation } from 'react-i18next';
import { SEASONS } from '@/features/tasks/seasonalCadence';
import { cadencesFromForm, formFromCadences } from '@/features/tasks/cadenceForm';

/**
 * A season's box is EMPTY when that season has no cadence — not 0, and not the
 * base frequency pre-filled. Empty is a distinct state the server understands
 * (`season_unset`, falling back to the base interval), and pre-filling would
 * silently turn "I have not decided about spring" into "spring is exactly the
 * same as the base", which is a different thing the household never said.
 */
const days = (message: string) =>
  z.coerce.number({ error: message }).int(message).min(1, message).max(365, message);

const seasonBox = (message: string) =>
  z
    .union([z.literal(''), days(message)], { error: message })
    .optional()
    .transform((v) => (v === '' || v === undefined ? undefined : (v as number)));

// Built with `t` so every message is in the reader's language.
const buildTaskSchema = (t: ReturnType<typeof useTranslation>['t']) => {
  const range = t('validation.frequencyRange');
  return z.object({
    type: z.enum(['water', 'fertilize', 'prune', 'repot', 'custom']),
    customType: z.string().max(50).optional(),
    frequency: days(range),
    notes: z.string().max(500, t('validation.notesTooLong')).optional(),
    spring: seasonBox(range),
    summer: seasonBox(range),
    autumn: seasonBox(range),
    winter: seasonBox(range),
  });
};

type TaskSchema = ReturnType<typeof buildTaskSchema>;
type TaskFormInput = z.input<TaskSchema>;
type TaskFormData = z.output<TaskSchema>;

interface EditTaskModalProps {
  task: Task;
  isOpen: boolean;
  onClose: () => void;
}

export function EditTaskModal({ task, isOpen, onClose }: EditTaskModalProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const householdId = useActiveHouseholdId();
  const taskSchema = useMemo(() => buildTaskSchema(t), [t]);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<TaskFormInput, unknown, TaskFormData>({
    resolver: zodResolver(taskSchema),
    defaultValues: {
      type: task.type,
      customType: task.customType ?? '',
      frequency: task.frequency,
      notes: task.notes ?? '',
      ...formFromCadences(task.seasonalCadences),
    },
  });

  useEffect(() => {
    if (isOpen) {
      reset({
        type: task.type,
        customType: task.customType ?? '',
        frequency: task.frequency,
        notes: task.notes ?? '',
        ...formFromCadences(task.seasonalCadences),
      });
    }
  }, [isOpen, task, reset]);

  const mutation = useMutation({
    // Offline, refuse at once instead of pausing (services/failFastSave.ts).
    ...failFastSave((data: TaskFormData) =>
      taskService.updateTask(task.id, {
        type: data.type,
        // Explicit null clears; an omitted key would leave the old text in place.
        customType: data.type === 'custom' ? data.customType || null : null,
        frequency: data.frequency,
        seasonalCadences: cadencesFromForm(data),
        notes: data.notes || null,
      })
    ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['plants', householdId] });
      queryClient.invalidateQueries({ queryKey: ['tasks', householdId] });
      onClose();
    },
  });

  const watchType = watch('type');

  const onSubmit = (data: TaskFormData) => {
    mutation.mutate(data);
  };

  const handleClose = () => {
    reset();
    mutation.reset();
    onClose();
  };

  return (
    <Transition.Root show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={handleClose}>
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
                <div className="absolute right-0 top-0 pr-4 pt-4">
                  <button
                    type="button"
                    className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md bg-paper text-gray-600 hover:text-gray-800 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary-500"
                    onClick={handleClose}
                  >
                    <span className="sr-only">{t('common.close')}</span>
                    <XMarkIcon className="h-6 w-6" aria-hidden="true" />
                  </button>
                </div>

                <Dialog.Title
                  as="h3"
                  className="mb-4 pr-12 font-serif text-2xl tracking-tight text-ink"
                >
                  {t('tasks.modal.editTitle')}
                </Dialog.Title>

                {mutation.isError && (
                  <Alert variant="error" className="mb-4">
                    {saveErrorMessage(mutation.error)}
                  </Alert>
                )}

                <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
                  <div>
                    <label htmlFor="task-type" className="label">
                      {t('tasks.modal.type')}
                    </label>
                    <select id="task-type" className="input" {...register('type')}>
                      <option value="water">{t('tasks.types.water')}</option>
                      <option value="fertilize">{t('tasks.types.fertilize')}</option>
                      <option value="prune">{t('tasks.types.prune')}</option>
                      <option value="repot">{t('tasks.types.repot')}</option>
                      <option value="custom">{t('tasks.types.custom')}</option>
                    </select>
                  </div>

                  {watchType === 'custom' && (
                    <Input
                      label={t('tasks.modal.customName')}
                      maxLength={50}
                      error={errors.customType?.message}
                      {...register('customType')}
                    />
                  )}

                  <NumberStepper
                    value={Number(watch('frequency'))}
                    min={1}
                    max={365}
                    onStep={(next) =>
                      setValue('frequency', next, { shouldDirty: true, shouldValidate: true })
                    }
                    decreaseLabel={t('tasks.frequencyStepper.less')}
                    increaseLabel={t('tasks.frequencyStepper.more')}
                  >
                    <Input
                      label={t('tasks.modal.frequencyDays')}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={365}
                      error={errors.frequency?.message}
                      {...register('frequency')}
                    />
                  </NumberStepper>

                  <fieldset className="rounded-md border border-primary-100 p-3">
                    <legend className="px-1 text-sm font-medium text-ink">
                      {t('tasks.seasonal.legend')}
                    </legend>
                    <p className="mb-3 text-xs text-gray-600">{t('tasks.seasonal.help')}</p>
                    <div className="grid grid-cols-2 gap-3">
                      {SEASONS.map((season) => (
                        <Input
                          key={season}
                          label={t('tasks.seasonal.field', {
                            season: t(`tasks.seasonal.season.${season}`),
                          })}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={365}
                          placeholder={t('tasks.seasonal.placeholder')}
                          error={errors[season]?.message}
                          {...register(season)}
                        />
                      ))}
                    </div>
                  </fieldset>

                  <div>
                    <label htmlFor="notes" className="label">
                      {t('plants.notesLabel')}
                    </label>
                    <textarea
                      id="notes"
                      rows={3}
                      className="input"
                      aria-invalid={errors.notes ? 'true' : undefined}
                      aria-describedby={errors.notes ? 'notes-error' : undefined}
                      {...register('notes')}
                    />
                    {errors.notes?.message && (
                      <p id="notes-error" className="error-message" role="alert">
                        {errors.notes.message}
                      </p>
                    )}
                  </div>

                  <div className="flex justify-end gap-3 pt-4">
                    <Button type="button" variant="secondary" onClick={handleClose}>
                      {t('common.cancel')}
                    </Button>
                    <Button type="submit" isLoading={mutation.isPending}>
                      {t('householdChannel.save')}
                    </Button>
                  </div>
                </form>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition.Root>
  );
}
