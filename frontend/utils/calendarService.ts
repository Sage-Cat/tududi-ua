import {
    handleAuthResponse,
    getDefaultHeaders,
    getPostHeadersWithCsrf,
} from './authUtils';
import { getApiPath } from '../config/paths';

export interface CalendarConflictSide {
    kind: 'event' | 'plan_item' | 'task';
    ref: string;
    title: string;
    start_minute: number;
    end_minute: number;
    start: string;
    end: string;
    calendar?: string;
}

export interface CalendarConflict {
    date: string;
    kind: 'event_event' | 'event_task' | 'task_task';
    overlap_start_minute: number;
    overlap_end_minute: number;
    overlap_minutes: number;
    a: CalendarConflictSide;
    b: CalendarConflictSide;
}

export interface CalendarConflictsResponse {
    start: string;
    end: string;
    count: number;
    conflicts: CalendarConflict[];
    calendar_enabled: boolean;
}

export const fetchCalendarConflicts = async (
    start: string,
    end: string = start
): Promise<CalendarConflictsResponse> => {
    const query = `?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;
    const response = await fetch(getApiPath(`calendar/conflicts${query}`), {
        credentials: 'include',
        headers: getDefaultHeaders(),
    });
    await handleAuthResponse(response, 'Failed to load conflicts.');
    return response.json();
};

export interface TaskFeedSettings {
    enabled: boolean;
    token_hint: string | null;
    include_start_dates: boolean;
    include_details: boolean;
    created_at: string | null;
    last_used_at: string | null;
}

export interface TaskFeedCreated extends TaskFeedSettings {
    token: string;
    path: string;
    url: string;
}

export const fetchTaskFeed = async (): Promise<TaskFeedSettings> => {
    const response = await fetch(getApiPath('calendar/task-feed'), {
        credentials: 'include',
        headers: getDefaultHeaders(),
    });
    await handleAuthResponse(response, 'Failed to load the task feed.');
    return response.json();
};

// Creates the address, or replaces it; the token is only in this answer.
export const rotateTaskFeed = async (): Promise<TaskFeedCreated> => {
    const response = await fetch(getApiPath('calendar/task-feed'), {
        method: 'POST',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
    });
    await handleAuthResponse(response, 'Could not create the task feed.');
    return response.json();
};

export const updateTaskFeed = async (
    data: Partial<
        Pick<TaskFeedSettings, 'include_start_dates' | 'include_details'>
    >
): Promise<TaskFeedSettings> => {
    const response = await fetch(getApiPath('calendar/task-feed'), {
        method: 'PATCH',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
        body: JSON.stringify(data),
    });
    await handleAuthResponse(response, 'Could not update the task feed.');
    return response.json();
};

export const revokeTaskFeed = async (): Promise<void> => {
    const response = await fetch(getApiPath('calendar/task-feed'), {
        method: 'DELETE',
        credentials: 'include',
        headers: await getPostHeadersWithCsrf(),
    });
    await handleAuthResponse(response, 'Could not turn off the task feed.');
};
