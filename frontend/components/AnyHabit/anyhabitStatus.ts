import { AnyHabit, AnyHabitDayStatus } from '../../utils/anyhabitService';

interface StatusStyle {
    key: string;
    fallback: string;
    badge: string;
    dot: string;
}

// Status names follow what AnyHabit calls the day; "open" is a day still in
// progress, "no data" a day nobody has recorded (never a failure).
export const STATUS_STYLES: Record<AnyHabitDayStatus, StatusStyle> = {
    success: {
        key: 'anyhabit.status.success',
        fallback: 'Done',
        badge: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
        dot: 'bg-green-500',
    },
    minimum: {
        key: 'anyhabit.status.minimum',
        fallback: 'Minimum',
        badge: 'bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-200',
        dot: 'bg-lime-500',
    },
    fail: {
        key: 'anyhabit.status.fail',
        fallback: 'Slip',
        badge: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
        dot: 'bg-red-500',
    },
    exception: {
        key: 'anyhabit.status.exception',
        fallback: 'Skipped',
        badge: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
        dot: 'bg-sky-400',
    },
    open: {
        key: 'anyhabit.status.open',
        fallback: 'Open',
        badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
        dot: 'bg-amber-400',
    },
    no_data: {
        key: 'anyhabit.status.noData',
        fallback: 'No data',
        badge: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
        dot: 'bg-gray-300 dark:bg-gray-600',
    },
    unrated: {
        key: 'anyhabit.status.unrated',
        fallback: 'No criterion',
        badge: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
        dot: 'bg-gray-300 dark:bg-gray-600',
    },
    invalid: {
        key: 'anyhabit.status.invalid',
        fallback: 'Check the record',
        badge: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
        dot: 'bg-orange-400',
    },
    off_schedule: {
        key: 'anyhabit.status.offSchedule',
        fallback: 'Day off',
        badge: 'bg-gray-50 text-gray-500 dark:bg-gray-800 dark:text-gray-400',
        dot: 'bg-gray-200 dark:bg-gray-700',
    },
};

export const statusStyle = (status: AnyHabitDayStatus): StatusStyle =>
    STATUS_STYLES[status] || STATUS_STYLES.no_data;

export const hasUnsentWrites = (habit: AnyHabit): boolean =>
    habit.pending_writes.some((w) => w.status === 'pending');

export const hasRefusedWrites = (habit: AnyHabit): boolean =>
    habit.pending_writes.some((w) => w.status === 'failed');
