import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ArrowUturnLeftIcon,
    CheckIcon,
    ClockIcon,
    ExclamationTriangleIcon,
    FireIcon,
} from '@heroicons/react/24/outline';
import {
    AnyHabit,
    AnyHabitMarkStatus,
    AnyHabitPendingWrite,
} from '../../utils/anyhabitService';
import { hasUnsentWrites, statusStyle } from './anyhabitStatus';

export interface AnyHabitCardProps {
    habit: AnyHabit;
    busy?: boolean;
    // Compact rows for the Today and day-plan pages
    compact?: boolean;
    // The day the card shows, when it is not the habit's current day
    date?: string;
    onLog: (habit: AnyHabit, amount?: number) => void;
    onUndo: (habit: AnyHabit) => void;
    onMark: (
        habit: AnyHabit,
        status: AnyHabitMarkStatus,
        reason: string
    ) => void;
    onRetryWrite?: (write: AnyHabitPendingWrite) => void;
    onDiscardWrite?: (write: AnyHabitPendingWrite) => void;
}

const formatNumber = (value: number): string =>
    Number.isInteger(value)
        ? String(value)
        : String(Math.round(value * 100) / 100);

const AnyHabitCard: React.FC<AnyHabitCardProps> = ({
    habit,
    busy = false,
    compact = false,
    date,
    onLog,
    onUndo,
    onMark,
    onRetryWrite,
    onDiscardWrite,
}) => {
    const { t } = useTranslation();
    const [amount, setAmount] = useState('1');
    const [marking, setMarking] = useState<AnyHabitMarkStatus | null>(null);
    const [reason, setReason] = useState('');

    const otherDay = !!date && !!habit.date && date !== habit.date;
    const dayEntry = otherDay
        ? habit.last_days.find((d) => d.date === date)
        : undefined;
    const status = otherDay ? dayEntry?.status || 'no_data' : habit.status;
    const style = statusStyle(status);
    const quantity = habit.kind === 'build' && !!habit.unit;
    const { progress } = habit;
    const unsent = hasUnsentWrites(habit);
    const refused = habit.pending_writes.filter((w) => w.status === 'failed');
    const marked =
        status === 'exception' || status === 'fail' ? true : !!dayEntry?.marked;
    const met = status === 'success' || status === 'minimum';
    const canAct = !otherDay;

    const parsed = Number(amount.replace(',', '.'));
    const amountValid = Number.isFinite(parsed) && parsed > 0;

    const submitLog = () => {
        if (quantity) {
            if (!amountValid) return;
            onLog(habit, parsed);
        } else {
            onLog(habit);
        }
    };

    const submitMark = () => {
        if (!marking) return;
        if (marking !== 'clear' && !reason.trim()) return;
        onMark(habit, marking, reason.trim());
        setMarking(null);
        setReason('');
    };

    const markLabel = (m: AnyHabitMarkStatus) =>
        m === 'exception'
            ? t('anyhabit.skip', 'Skip day')
            : m === 'fail'
              ? t('anyhabit.markSlip', 'Mark a slip')
              : t('anyhabit.clearMark', 'Remove mark');

    return (
        <div
            data-testid={`anyhabit-card-${habit.habit_id}`}
            className={`rounded-xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${
                met ? 'ring-1 ring-green-300 dark:ring-green-700' : ''
            }`}
        >
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="break-words text-sm font-semibold text-gray-800 dark:text-gray-100">
                        {habit.name}
                    </h3>
                    {!compact && habit.requirement && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                            {habit.requirement}
                            {habit.minimum
                                ? ` · ${t('anyhabit.minimum', 'minimum')} ${habit.minimum}`
                                : ''}
                        </p>
                    )}
                </div>
                <span
                    data-testid="anyhabit-status"
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${style.badge}`}
                >
                    {t(style.key, style.fallback)}
                </span>
            </div>

            {quantity && !otherDay && (
                <div className="mt-3" data-testid="anyhabit-progress">
                    <div className="flex items-baseline justify-between text-xs text-gray-600 dark:text-gray-300">
                        <span>
                            {formatNumber(progress.total)}
                            {progress.target
                                ? ` / ${formatNumber(progress.target)}`
                                : ''}{' '}
                            {habit.unit}
                        </span>
                        {progress.entries > 0 && (
                            <span className="text-gray-400">
                                {t('anyhabit.entries', '{{count}} records', {
                                    count: progress.entries,
                                })}
                            </span>
                        )}
                    </div>
                    {progress.target ? (
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-700">
                            <div
                                className="h-full rounded-full bg-green-500"
                                style={{
                                    width: `${Math.min(
                                        100,
                                        (progress.total / progress.target) * 100
                                    )}%`,
                                }}
                            />
                        </div>
                    ) : null}
                </div>
            )}

            {habit.reason && (status === 'exception' || status === 'fail') && (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    {habit.reason}
                </p>
            )}

            {unsent && (
                <p
                    data-testid="anyhabit-pending"
                    className="mt-2 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-300"
                >
                    <ClockIcon className="h-3.5 w-3.5" />
                    {t('anyhabit.pendingSync', 'Waiting to sync with AnyHabit')}
                </p>
            )}
            {refused.map((write) => (
                <div
                    key={write.uid}
                    data-testid="anyhabit-refused"
                    className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-800 dark:bg-red-900/30 dark:text-red-200"
                >
                    <p className="flex items-center gap-1">
                        <ExclamationTriangleIcon className="h-3.5 w-3.5" />
                        {t(
                            'anyhabit.refused',
                            'AnyHabit did not accept a change'
                        )}
                        {write.last_error ? `: ${write.last_error}` : ''}
                    </p>
                    <div className="mt-1 flex gap-3">
                        {onRetryWrite && (
                            <button
                                type="button"
                                className="underline"
                                onClick={() => onRetryWrite(write)}
                            >
                                {t('anyhabit.retry', 'Try again')}
                            </button>
                        )}
                        {onDiscardWrite && (
                            <button
                                type="button"
                                className="underline"
                                onClick={() => onDiscardWrite(write)}
                            >
                                {t('anyhabit.discard', 'Discard')}
                            </button>
                        )}
                    </div>
                </div>
            ))}

            {canAct && habit.kind !== 'quit' && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    {habit.can_log && quantity && (
                        <input
                            type="text"
                            inputMode="decimal"
                            aria-label={t(
                                'anyhabit.amountLabel',
                                'Amount ({{unit}})',
                                { unit: habit.unit }
                            )}
                            value={amount}
                            onChange={(e) => setAmount(e.target.value)}
                            className="w-20 rounded-md border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                        />
                    )}
                    {habit.can_log && (
                        <button
                            type="button"
                            disabled={busy || (quantity && !amountValid)}
                            onClick={submitLog}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                            <CheckIcon className="h-4 w-4" />
                            {quantity
                                ? t('anyhabit.add', 'Add')
                                : t('anyhabit.done', 'Done')}
                        </button>
                    )}
                    {habit.can_undo && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onUndo(habit)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700"
                        >
                            <ArrowUturnLeftIcon className="h-3.5 w-3.5" />
                            {t('anyhabit.undo', 'Undo last')}
                        </button>
                    )}
                </div>
            )}

            {canAct && habit.can_mark && (
                <div className="mt-2">
                    {marking ? (
                        <div className="flex flex-wrap items-center gap-2">
                            {marking !== 'clear' && (
                                <input
                                    type="text"
                                    autoFocus
                                    aria-label={t('anyhabit.reason', 'Reason')}
                                    placeholder={t('anyhabit.reason', 'Reason')}
                                    value={reason}
                                    maxLength={500}
                                    onChange={(e) => setReason(e.target.value)}
                                    className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
                                />
                            )}
                            <button
                                type="button"
                                disabled={
                                    busy ||
                                    (marking !== 'clear' && !reason.trim())
                                }
                                onClick={submitMark}
                                className="rounded-md bg-gray-800 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50 dark:bg-gray-100 dark:text-gray-900"
                            >
                                {markLabel(marking)}
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setMarking(null);
                                    setReason('');
                                }}
                                className="text-xs text-gray-500 underline"
                            >
                                {t('common.cancel', 'Cancel')}
                            </button>
                        </div>
                    ) : (
                        <div className="flex gap-3 text-xs text-gray-500 dark:text-gray-400">
                            {!marked && (
                                <button
                                    type="button"
                                    className="underline"
                                    onClick={() => setMarking('exception')}
                                >
                                    {markLabel('exception')}
                                </button>
                            )}
                            {!marked && habit.kind !== 'quit' && (
                                <button
                                    type="button"
                                    className="underline"
                                    onClick={() => setMarking('fail')}
                                >
                                    {markLabel('fail')}
                                </button>
                            )}
                            {marked && (
                                <button
                                    type="button"
                                    className="underline"
                                    onClick={() => setMarking('clear')}
                                >
                                    {markLabel('clear')}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {!compact && (
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-gray-100 pt-2 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
                    <span
                        className="inline-flex items-center gap-1"
                        data-testid="anyhabit-window"
                    >
                        <FireIcon className="h-3.5 w-3.5" />
                        {t(
                            'anyhabit.metDays',
                            '{{met}} of the last {{total}} days met',
                            {
                                met: habit.window.met_days,
                                total: habit.window.window_days,
                            }
                        )}
                        {habit.success_rate_30 !== null && (
                            <span className="ml-2">
                                {t('anyhabit.rate30', '30 days')}:{' '}
                                {Math.round(habit.success_rate_30 * 100)}%
                            </span>
                        )}
                    </span>
                    <span className="flex gap-0.5" aria-hidden="true">
                        {habit.last_days.map((d) => (
                            <span
                                key={d.date}
                                title={`${d.date}: ${t(
                                    statusStyle(d.status).key,
                                    statusStyle(d.status).fallback
                                )}`}
                                className={`h-2.5 w-2.5 rounded-sm ${statusStyle(d.status).dot}`}
                            />
                        ))}
                    </span>
                </div>
            )}
            {habit.stale && (
                <p className="mt-1 text-[11px] text-gray-400">
                    {t(
                        'anyhabit.stale',
                        'Not refreshed for a while; the figures may be out of date'
                    )}
                </p>
            )}
        </div>
    );
};

export default AnyHabitCard;
