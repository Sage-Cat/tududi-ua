import { getApiPath } from '../config/paths';
import { getCsrfToken } from './csrfService';

// Three-dimensional priority (importance, urgency, meaningfulness) and the
// life statistics built on it; see backend/modules/priority and planning.

export interface PrioritySettings {
    weights: { importance: number; urgency: number; meaningfulness: number };
    thresholds: { critical: number; high: number; medium: number };
    eisenhower: { important_min: number; urgent_min: number };
    high_dimension_min: number;
    urgency: {
        horizons_days: number[];
        focus_minutes_per_day: number;
        hard_deadline_boost: number;
    };
}

export interface PriorityExplanation {
    importance: number | null;
    urgency: number | null;
    urgency_auto: number | null;
    urgency_effective: number | null;
    urgency_mode: 'auto' | 'manual';
    meaningfulness: number | null;
    score: number | null;
    computed_score: number | null;
    band: 'critical' | 'high' | 'medium' | 'low' | 'unrated';
    source: 'critical' | 'override' | 'computed' | 'unrated';
    quadrant: 'do_now' | 'schedule' | 'delegate' | 'eliminate';
    explanation: string[];
    priority_source: 'user' | 'ai' | null;
}

const readError = async (response: Response, fallback: string) => {
    const data = await response.json().catch(() => ({}));
    return data.error || fallback;
};

async function getJson<T>(path: string, fallback: string): Promise<T> {
    const response = await fetch(getApiPath(path), { credentials: 'include' });
    if (!response.ok) throw new Error(await readError(response, fallback));
    return response.json();
}

async function sendJson<T>(
    method: string,
    path: string,
    body: unknown,
    fallback: string
): Promise<T> {
    const response = await fetch(getApiPath(path), {
        method,
        credentials: 'include',
        headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': await getCsrfToken(),
        },
        body: JSON.stringify(body ?? {}),
    });
    if (!response.ok) throw new Error(await readError(response, fallback));
    return response.json();
}

export const getPrioritySettings = () =>
    getJson<{ settings: PrioritySettings; defaults: PrioritySettings }>(
        'priority/settings',
        'Failed to load priority settings'
    );

export const savePrioritySettings = (settings: Partial<PrioritySettings>) =>
    sendJson<{ settings: PrioritySettings }>(
        'PUT',
        'priority/settings',
        settings,
        'Failed to save priority settings'
    );

export const resetPrioritySettings = () =>
    sendJson<{ settings: PrioritySettings }>(
        'POST',
        'priority/settings/reset',
        {},
        'Failed to reset priority settings'
    );

export const explainTaskPriority = (uid: string) =>
    getJson<PriorityExplanation>(
        `task/${encodeURIComponent(uid)}/priority`,
        'Failed to explain the priority'
    );

export interface RankedTask {
    uid: string;
    name: string;
    importance: number | null;
    urgency: number | null;
    meaningfulness: number | null;
    score: number | null;
    band: PriorityExplanation['band'];
    quadrant: PriorityExplanation['quadrant'];
}

export const getRankedTasks = (query: Record<string, string> = {}) =>
    getJson<{ total: number; tasks: RankedTask[] }>(
        `priority/tasks?${new URLSearchParams(query).toString()}`,
        'Failed to load tasks'
    );

export interface ValueSummary {
    count: number;
    high_importance: number;
    high_meaningfulness: number;
    score_sum: number;
    estimated_minutes: number;
    unrated: number;
}

export interface LifeStatistics {
    period: 'day' | 'week' | 'month' | 'year';
    timeline: Array<{
        label: string;
        created: number;
        completed: number;
        closed_without_completion: number;
        backlog_change: number;
        backlog_at_end: number;
        overdue_at_end: number;
        routine_completions: number;
        completed_value: ValueSummary;
    }>;
    totals: {
        open: number;
        overdue: number;
        completed_in_range: ValueSummary;
        created_in_range: number;
    };
    areas: Record<
        string,
        {
            open: number;
            completed_in_range: number;
            overdue: number;
            high_meaningfulness_open: number;
        }
    >;
    priority_distribution: {
        bands: Record<string, number>;
        quadrants: Record<string, number>;
    };
    high_value_completion: {
        threshold: number;
        high_importance: {
            completed_in_range: number;
            open: number;
            completion_rate: number | null;
        };
        high_meaningfulness: {
            completed_in_range: number;
            open: number;
            completion_rate: number | null;
        };
    };
    neglected: {
        days: number;
        areas: Array<{ uid: string; name: string; open_tasks: number }>;
        projects: Array<{
            uid: string;
            name: string;
            area: string | null;
            open_tasks: number;
        }>;
    };
    goals: Array<{
        uid: string;
        title: string;
        status: string;
        tasks: number;
        tasks_done: number;
        percent_done: number | null;
        done_in_period?: number;
    }>;
}

export const getLifeStatistics = (period: string, count?: number) =>
    getJson<LifeStatistics>(
        `reports/life?period=${encodeURIComponent(period)}${count ? `&count=${count}` : ''}`,
        'Failed to load statistics'
    );
