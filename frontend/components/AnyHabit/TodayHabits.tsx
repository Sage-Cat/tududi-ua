import React from 'react';
import { useTranslation } from 'react-i18next';
import AnyHabitCard from './AnyHabitCard';
import { useAnyHabitHabits } from './useAnyHabitHabits';
import { AnyHabit } from '../../utils/anyhabitService';

export interface TodayHabitsProps {
    // The day to show, YYYY-MM-DD. Defaults to AnyHabit's current day; for
    // another day the check-in controls are off and only marks apply.
    date?: string;
    // Only habits expected that day (default true)
    dueOnly?: boolean;
    compact?: boolean;
    // Rendered instead of nothing when AnyHabit is not connected
    emptyWhenDisconnected?: React.ReactNode;
    className?: string;
}

const isDueOn = (habit: AnyHabit, date?: string): boolean => {
    if (!date || date === habit.date) return habit.due_today;
    return (
        !habit.paused &&
        habit.last_days.some(
            (d) => d.date === date && d.status !== 'off_schedule'
        )
    );
};

// The habits of one day with their check-in controls. Meant to be mounted
// by the Today and day-plan pages: it loads, refreshes and writes through
// the AnyHabit endpoints itself and renders nothing until AnyHabit is
// connected.
const TodayHabits: React.FC<TodayHabitsProps> = ({
    date,
    dueOnly = true,
    compact = true,
    emptyWhenDisconnected = null,
    className = '',
}) => {
    const { t } = useTranslation();
    const state = useAnyHabitHabits();

    if (state.connected === null) return null;
    if (!state.connected) return <>{emptyWhenDisconnected}</>;

    const shown = state.habits.filter((h) => !dueOnly || isDueOn(h, date));

    return (
        <section
            data-testid="today-habits"
            className={className}
            aria-label={t('anyhabit.todayTitle', 'Habits')}
        >
            {state.error && (
                <p role="alert" className="mb-2 text-xs text-red-600">
                    {state.error}
                </p>
            )}
            {state.syncError && (
                <p className="mb-2 text-xs text-amber-700 dark:text-amber-300">
                    {t(
                        'anyhabit.syncProblem',
                        'AnyHabit could not be reached; showing the last data'
                    )}
                </p>
            )}
            {shown.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t('anyhabit.nothingDue', 'No habits for this day')}
                </p>
            ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {shown.map((habit) => (
                        <AnyHabitCard
                            key={habit.habit_id}
                            habit={habit}
                            date={date}
                            compact={compact}
                            busy={state.busyId === habit.habit_id}
                            onLog={state.log}
                            onUndo={state.undo}
                            onMark={state.mark}
                            onRetryWrite={state.retryWrite}
                            onDiscardWrite={state.discardWrite}
                        />
                    ))}
                </div>
            )}
        </section>
    );
};

export default TodayHabits;
