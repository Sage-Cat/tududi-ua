'use strict';

const calendarService = require('../../calendar/service');

// Calendar tools: what is on the calendar, when the user is free, what
// overlaps, and putting a task on a free slot. Calendars are read-only
// ICS links; schedule_task changes only the user's own day plan, never a
// calendar.

const json = (data) => ({
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

const DATE = {
    type: 'string',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
};

function registerCalendarTools(server, context, tools) {
    tools.push({
        name: 'get_calendar_status',
        description:
            'Which calendars are connected, whether each is read-only, when each was last fetched and last changed, any error, and whether the Calendar feature is on. Check this before trusting get_availability or find_conflicts.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () =>
            json(await calendarService.getStatus(context.user)),
    });

    tools.push({
        name: 'list_calendar_events',
        description:
            'Events from the connected calendars between two dates (inclusive, at most 62 days), in the user timezone. A multi-day event appears once per day. `calendar_stale` lists calendars shown from an older copy.',
        inputSchema: {
            type: 'object',
            properties: {
                start: { ...DATE, description: 'First day, YYYY-MM-DD' },
                end: { ...DATE, description: 'Last day, YYYY-MM-DD' },
            },
            required: ['start', 'end'],
        },
        handler: async ({ start, end }) =>
            json(await calendarService.getEvents(context.user, start, end)),
    });

    tools.push({
        name: 'get_availability',
        description:
            "Free time slots on a day inside the user's day hours, after calendar events, tasks placed in the day plan and tasks with their own start time. For today, slots before now are left out.",
        inputSchema: {
            type: 'object',
            properties: {
                date: {
                    ...DATE,
                    description: 'Day, YYYY-MM-DD (default today)',
                },
                min_minutes: {
                    type: 'integer',
                    minimum: 5,
                    maximum: 720,
                    description: 'Only slots at least this long',
                },
                from: {
                    type: 'string',
                    description: 'Ignore time before HH:MM',
                },
            },
        },
        handler: async ({ date, min_minutes: minMinutes, from }) =>
            json(
                await calendarService.getAvailability(context.user, date, {
                    minMinutes,
                    from,
                })
            ),
    });

    tools.push({
        name: 'find_conflicts',
        description:
            'Overlaps between dates (inclusive, at most 62 days): event with event, event with a planned or timed task, task with task. All-day and free (transparent) events never conflict.',
        inputSchema: {
            type: 'object',
            properties: {
                start: { ...DATE, description: 'First day, YYYY-MM-DD' },
                end: { ...DATE, description: 'Last day, YYYY-MM-DD' },
            },
            required: ['start', 'end'],
        },
        handler: async ({ start, end }) =>
            json(await calendarService.getConflicts(context.user, start, end)),
    });

    tools.push({
        name: 'schedule_task',
        description:
            "Put a task at a time on a day's plan. Refused with the conflicts when the slot overlaps a calendar event or another planned task; force=true allows overlap with calendar events only. Changes the daily plan, not any calendar. Use get_availability first.",
        inputSchema: {
            type: 'object',
            properties: {
                task_uid: { type: 'string' },
                date: { ...DATE, description: 'Plan day (default today)' },
                start_time: { type: 'string', description: 'HH:MM' },
                start_minute: {
                    type: 'integer',
                    description:
                        'Minutes after midnight (alternative to start_time)',
                },
                duration_minutes: {
                    type: 'integer',
                    minimum: 5,
                    maximum: 720,
                    description:
                        'Default: the existing slot, then the estimate, then 30',
                },
                force: { type: 'boolean' },
            },
            required: ['task_uid'],
        },
        handler: async (params) => {
            try {
                return json(
                    await calendarService.scheduleTask(context.user, params)
                );
            } catch (error) {
                if (error.conflicts) {
                    return {
                        isError: true,
                        content: [
                            {
                                type: 'text',
                                text: JSON.stringify(
                                    {
                                        error: error.message,
                                        conflicts: error.conflicts,
                                    },
                                    null,
                                    2
                                ),
                            },
                        ],
                    };
                }
                throw error;
            }
        },
    });
}

module.exports = { registerCalendarTools };
