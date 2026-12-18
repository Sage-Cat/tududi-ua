import { getApiPath } from '../config/paths';
import { getDefaultHeaders, handleAuthResponse } from './authUtils';

export type HabitOutcome =
    'done' | 'failed' | 'skipped' | 'open' | 'no_data' | 'off';

export interface AgendaTask {
    uid: string;
    name: string;
    status: string;
    due_date: string | null;
    hard_deadline: boolean;
    importance: number | null;
    urgency: number | null;
    meaningfulness: number | null;
    // null for a task that has not been rated yet
    score: number | null;
    band: string | null;
    is_critical: boolean;
    planned?: boolean;
    days_overdue?: number;
    days_left?: number;
}

export interface AgendaHabit {
    source: 'anyhabit' | 'native';
    id: number | string;
    name: string;
    kind: string;
    unit: string;
    date: string;
    // What the source reported
    status: string;
    // The group the page shows: done, failed, skipped, open or no data
    outcome: HabitOutcome;
    reason: string;
    progress: {
        recorded: number | null;
        target: number | null;
        unit: string;
    } | null;
    pending_writes: number;
    synced_at: string | null;
    stale: boolean;
}

export interface AgendaEvent {
    uid: string;
    title: string;
    date: string;
    all_day: boolean;
    start_minute: number | null;
    end_minute: number | null;
    read_only: true;
    calendar: { uid: string; name: string; color: string | null };
    stale: boolean;
    stale_since: string | null;
}

export interface AgendaFreeSlot {
    start: string;
    end: string;
    minutes: number;
}

export interface AgendaConflict {
    kind: 'event_event' | 'event_task' | 'task_task';
    overlap_minutes: number;
    a: { title: string; start: string; end: string; calendar?: string };
    b: { title: string; start: string; end: string; calendar?: string };
}

export interface AgendaSources {
    anyhabit: {
        connected: boolean | null;
        status: string;
        stale_since?: string | null;
        last_error?: string | null;
    };
    calendar: {
        enabled: boolean;
        status: string;
        stale: { feed_name: string; last_fetched_at: string | null }[];
    };
}

export interface Agenda {
    date: string;
    summary: {
        tasks: {
            today: number;
            overdue: number;
            deadlines: number;
            hard_deadlines: number;
        };
        habits: {
            total: number;
            done: number;
            failed: number;
            skipped: number;
            open: number;
            no_data: number;
        };
        // null when the calendar could not be read: not the same as none
        events: {
            total: number | null;
            timed: number | null;
            conflicts: number | null;
            free_minutes: number | null;
        };
    };
    tasks: AgendaTask[];
    overdue: AgendaTask[];
    deadlines: AgendaTask[];
    events: AgendaEvent[];
    // null when the calendar was not read in full (see free_slots_unavailable)
    free_slots: AgendaFreeSlot[] | null;
    free_slots_unavailable?: string | null;
    conflicts: AgendaConflict[];
    habits: AgendaHabit[];
    sources: AgendaSources;
}

export const fetchAgenda = async (date?: string): Promise<Agenda> => {
    const query = date ? `?date=${encodeURIComponent(date)}` : '';
    const response = await fetch(getApiPath(`agenda${query}`), {
        credentials: 'include',
        headers: getDefaultHeaders(),
        cache: 'no-store',
    });
    await handleAuthResponse(response, 'Failed to load the day overview.');
    return response.json();
};
