import { getApiPath } from '../config/paths';
import {
    getDefaultHeaders,
    getPostHeadersWithCsrf,
    handleAuthResponse,
} from './authUtils';

export type AnyHabitDayStatus =
    | 'success'
    | 'minimum'
    | 'fail'
    | 'exception'
    | 'open'
    | 'no_data'
    | 'unrated'
    | 'invalid'
    | 'off_schedule';

export type AnyHabitMarkStatus = 'exception' | 'fail' | 'clear';

export interface AnyHabitStatus {
    connected: boolean;
    base_url?: string;
    browser_url?: string | null;
    status?: 'ok' | 'error';
    remote_version?: string | null;
    last_sync_at?: string | null;
    last_error?: string | null;
    last_error_at?: string | null;
    webhook?: {
        mode: 'webhook' | 'polling';
        registered: boolean;
        reason: string | null;
        last_event_at: string | null;
    };
    pending_writes?: number;
    failed_writes?: number;
    habits_count?: number;
    defaults: {
        base_url: string | null;
        browser_url: string | null;
        webhook_available: boolean;
    };
}

export interface AnyHabitDay {
    date: string;
    status: AnyHabitDayStatus;
    amount: number | null;
    marked: boolean;
    reason: string;
}

export interface AnyHabitPendingWrite {
    uid: string;
    kind: 'log' | 'undo_log' | 'update_log' | 'mark';
    status: 'pending' | 'failed' | 'done' | 'cancelled';
    attempts: number;
    last_error: string | null;
    amount: number | null;
    mark_status: string | null;
}

export interface AnyHabit {
    habit_id: number;
    name: string;
    kind: 'build' | 'quit' | 'boolean' | 'sleep';
    unit: string;
    color: string | null;
    stage: string | null;
    stage_label: string | null;
    paused: boolean;
    due_today: boolean;
    date: string | null;
    status: AnyHabitDayStatus;
    reason: string;
    requirement: string | null;
    minimum: string | null;
    progress: {
        recorded: number;
        pending: number;
        total: number;
        target: number | null;
        unit: string;
        ratio: number | null;
        entries: number;
    };
    can_log: boolean;
    can_undo: boolean;
    can_mark: boolean;
    window: {
        window_days: number;
        met_days: number;
        missed_days: number;
        no_data_days: number;
    };
    success_rate_30: number | null;
    last_days: AnyHabitDay[];
    pending_writes: AnyHabitPendingWrite[];
    synced_at: string;
    stale: boolean;
}

export interface AnyHabitTodayResponse {
    connected: boolean;
    synced_at?: string | null;
    sync_status?: 'ok' | 'error';
    habits: AnyHabit[];
}

async function failure(response: Response, fallback: string): Promise<never> {
    let message = fallback;
    try {
        const data = await response.json();
        message = data.error || data.message || fallback;
    } catch {
        // keep the fallback
    }
    throw new Error(message);
}

async function read<T>(path: string, fallback: string): Promise<T> {
    const response = await fetch(getApiPath(path), {
        credentials: 'include',
        headers: getDefaultHeaders(),
    });
    await handleAuthResponse(response, fallback);
    if (!response.ok) return failure(response, fallback);
    return response.json();
}

async function send<T>(
    method: string,
    path: string,
    body: unknown,
    fallback: string
): Promise<T> {
    const response = await fetch(getApiPath(path), {
        method,
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    await handleAuthResponse(response, fallback);
    if (!response.ok) return failure(response, fallback);
    return response.json();
}

export const fetchAnyHabitStatus = () =>
    read<AnyHabitStatus>('anyhabit/status', 'Could not load AnyHabit status');

export const connectAnyHabit = (data: {
    base_url: string;
    token: string;
    browser_url?: string;
}) =>
    send<AnyHabitStatus>(
        'POST',
        'anyhabit/connection',
        data,
        'Could not connect to AnyHabit'
    );

export const disconnectAnyHabit = (force = false) =>
    send<{ connected: boolean }>(
        'DELETE',
        `anyhabit/connection${force ? '?force=true' : ''}`,
        undefined,
        'Could not disconnect AnyHabit'
    );

export const syncAnyHabit = () =>
    send<{ status: AnyHabitStatus }>(
        'POST',
        'anyhabit/sync',
        {},
        'Could not sync with AnyHabit'
    );

export const fetchAnyHabits = (dueOnly = false) =>
    read<AnyHabitTodayResponse>(
        `anyhabit/habits${dueOnly ? '?due=true' : ''}`,
        'Could not load habits from AnyHabit'
    );

export interface AnyHabitWriteResult {
    write: AnyHabitPendingWrite;
    write_status: string;
    habit: AnyHabit;
}

export const logAnyHabitProgress = (
    habitId: number,
    data: { amount?: number; note?: string }
) =>
    send<AnyHabitWriteResult>(
        'POST',
        `anyhabit/habits/${habitId}/log`,
        data,
        'Could not record the progress'
    );

export const undoAnyHabitProgress = (habitId: number) =>
    send<AnyHabitWriteResult>(
        'POST',
        `anyhabit/habits/${habitId}/undo`,
        {},
        'Could not undo the record'
    );

export const markAnyHabitDay = (
    habitId: number,
    data: { status: AnyHabitMarkStatus; reason?: string; date?: string }
) =>
    send<AnyHabitWriteResult>(
        'POST',
        `anyhabit/habits/${habitId}/mark`,
        data,
        'Could not mark the day'
    );

export const retryAnyHabitWrite = (uid: string) =>
    send<AnyHabitPendingWrite>(
        'POST',
        `anyhabit/writes/${encodeURIComponent(uid)}/retry`,
        {},
        'Could not retry the write'
    );

export const discardAnyHabitWrite = (uid: string) =>
    send<AnyHabitPendingWrite>(
        'POST',
        `anyhabit/writes/${encodeURIComponent(uid)}/discard`,
        {},
        'Could not discard the write'
    );
