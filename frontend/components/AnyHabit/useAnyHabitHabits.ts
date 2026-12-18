import { useCallback, useEffect, useRef, useState } from 'react';
import {
    AnyHabit,
    AnyHabitMarkStatus,
    AnyHabitPendingWrite,
    discardAnyHabitWrite,
    fetchAnyHabits,
    logAnyHabitProgress,
    markAnyHabitDay,
    retryAnyHabitWrite,
    undoAnyHabitProgress,
} from '../../utils/anyhabitService';

const REFRESH_MS = 60 * 1000;

export interface UseAnyHabitHabits {
    connected: boolean | null;
    habits: AnyHabit[];
    loading: boolean;
    error: string | null;
    syncError: boolean;
    busyId: number | null;
    reload: () => Promise<void>;
    log: (habit: AnyHabit, amount?: number) => Promise<void>;
    undo: (habit: AnyHabit) => Promise<void>;
    mark: (
        habit: AnyHabit,
        status: AnyHabitMarkStatus,
        reason: string
    ) => Promise<void>;
    retryWrite: (write: AnyHabitPendingWrite) => Promise<void>;
    discardWrite: (write: AnyHabitPendingWrite) => Promise<void>;
}

// Loads the AnyHabit habits and keeps them fresh; writes go to the server's
// queue, so a failed one comes back as "waiting", never as lost.
export function useAnyHabitHabits(): UseAnyHabitHabits {
    const [connected, setConnected] = useState<boolean | null>(null);
    const [habits, setHabits] = useState<AnyHabit[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [syncError, setSyncError] = useState(false);
    const [busyId, setBusyId] = useState<number | null>(null);
    const alive = useRef(true);

    const reload = useCallback(async () => {
        try {
            const data = await fetchAnyHabits();
            if (!alive.current) return;
            setConnected(data.connected);
            setHabits(data.habits);
            setSyncError(data.sync_status === 'error');
        } catch (e) {
            if (!alive.current) return;
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (alive.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        alive.current = true;
        reload();
        const timer = setInterval(() => {
            if (document.visibilityState !== 'hidden') reload();
        }, REFRESH_MS);
        return () => {
            alive.current = false;
            clearInterval(timer);
        };
    }, [reload]);

    const run = useCallback(
        async (habitId: number, action: () => Promise<unknown>) => {
            setBusyId(habitId);
            setError(null);
            try {
                await action();
            } catch (e) {
                if (alive.current) {
                    setError(e instanceof Error ? e.message : String(e));
                }
            } finally {
                await reload();
                if (alive.current) setBusyId(null);
            }
        },
        [reload]
    );

    return {
        connected,
        habits,
        loading,
        error,
        syncError,
        busyId,
        reload,
        log: (habit, amount) =>
            run(habit.habit_id, () =>
                logAnyHabitProgress(habit.habit_id, { amount })
            ),
        undo: (habit) =>
            run(habit.habit_id, () => undoAnyHabitProgress(habit.habit_id)),
        mark: (habit, status, reason) =>
            run(habit.habit_id, () =>
                markAnyHabitDay(habit.habit_id, { status, reason })
            ),
        retryWrite: (write) => run(-1, () => retryAnyHabitWrite(write.uid)),
        discardWrite: (write) => run(-1, () => discardAnyHabitWrite(write.uid)),
    };
}
