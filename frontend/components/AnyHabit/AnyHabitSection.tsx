import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ArrowPathIcon,
    ArrowTopRightOnSquareIcon,
} from '@heroicons/react/24/outline';
import AnyHabitCard from './AnyHabitCard';
import { useAnyHabitHabits } from './useAnyHabitHabits';
import { AnyHabitStatus, syncAnyHabit } from '../../utils/anyhabitService';

interface AnyHabitSectionProps {
    status: AnyHabitStatus;
}

// The Habits page when AnyHabit is connected: today's habits with their
// check-in controls, the ones not expected today folded away, archived ones
// not shown at all (AnyHabit keeps them).
const AnyHabitSection: React.FC<AnyHabitSectionProps> = ({ status }) => {
    const { t } = useTranslation();
    const state = useAnyHabitHabits();
    const [syncing, setSyncing] = useState(false);
    const [showOther, setShowOther] = useState(false);

    const due = state.habits.filter((h) => h.due_today);
    const other = state.habits.filter((h) => !h.due_today);
    const waiting = state.habits.reduce(
        (n, h) =>
            n + h.pending_writes.filter((w) => w.status === 'pending').length,
        0
    );

    const syncNow = async () => {
        setSyncing(true);
        try {
            await syncAnyHabit();
        } catch {
            // the error shows through the status of the next load
        } finally {
            await state.reload();
            setSyncing(false);
        }
    };

    const card = (habit: (typeof state.habits)[number]) => (
        <AnyHabitCard
            key={habit.habit_id}
            habit={habit}
            busy={state.busyId === habit.habit_id}
            onLog={state.log}
            onUndo={state.undo}
            onMark={state.mark}
            onRetryWrite={state.retryWrite}
            onDiscardWrite={state.discardWrite}
        />
    );

    return (
        <section className="mb-10" data-testid="anyhabit-section">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500">
                    {t('anyhabit.sectionTitle', 'Habits from AnyHabit')}
                </h3>
                <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                    {waiting > 0 && (
                        <span data-testid="anyhabit-waiting">
                            {t(
                                'anyhabit.waitingCount',
                                '{{count}} changes waiting to sync',
                                { count: waiting }
                            )}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={syncNow}
                        disabled={syncing}
                        className="inline-flex items-center gap-1 hover:text-gray-700 dark:hover:text-gray-200"
                    >
                        <ArrowPathIcon
                            className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`}
                        />
                        {t('anyhabit.syncNow', 'Sync now')}
                    </button>
                    {status.browser_url && (
                        <a
                            href={status.browser_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 hover:text-gray-700 dark:hover:text-gray-200"
                        >
                            {t('anyhabit.openAnyHabit', 'Open AnyHabit')}
                            <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
                        </a>
                    )}
                </div>
            </div>

            {state.error && (
                <p role="alert" className="mb-3 text-sm text-red-600">
                    {state.error}
                </p>
            )}
            {state.syncError && (
                <p className="mb-3 text-sm text-amber-700 dark:text-amber-300">
                    {t(
                        'anyhabit.syncProblem',
                        'AnyHabit could not be reached; showing the last data'
                    )}
                </p>
            )}

            {state.loading && state.habits.length === 0 ? (
                <p className="text-sm text-gray-500">
                    {t('common.loading', 'Loading...')}
                </p>
            ) : due.length === 0 && other.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t(
                        'anyhabit.noHabits',
                        'There are no active habits in AnyHabit yet. Create them in AnyHabit and they will appear here.'
                    )}
                </p>
            ) : (
                <>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                        {due.map(card)}
                    </div>
                    {other.length > 0 && (
                        <div className="mt-4">
                            <button
                                type="button"
                                onClick={() => setShowOther((v) => !v)}
                                className="text-xs text-gray-500 underline dark:text-gray-400"
                            >
                                {showOther
                                    ? t('anyhabit.hideOther', 'Hide the rest')
                                    : t(
                                          'anyhabit.showOther',
                                          'Not expected today ({{count}})',
                                          { count: other.length }
                                      )}
                            </button>
                            {showOther && (
                                <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                                    {other.map(card)}
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

export default AnyHabitSection;
