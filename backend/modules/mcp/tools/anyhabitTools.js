'use strict';

const view = require('../../anyhabit/view');
const outbox = require('../../anyhabit/outbox');

// Tools for habits kept in AnyHabit. They report only what AnyHabit has
// recorded; a write that is not yet confirmed is said to be unconfirmed.
// The habit argument is named `id` so the audit log has a target.
// get_anyhabit_* carry the prefix because get_habit and get_habit_stats
// already belong to the habits kept in tududi itself.

const json = (data) => ({
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

const idProperty = {
    type: 'integer',
    description: 'AnyHabit habit id, as listed by list_habits_today',
};

function describeWrite(row, habit) {
    const confirmed = row.status === 'done';
    return {
        confirmed_by_anyhabit: confirmed,
        write_status: row.status,
        write_uid: row.uid,
        note: confirmed
            ? 'AnyHabit has recorded this.'
            : row.status === 'cancelled'
              ? 'Cancelled before it was sent; AnyHabit received nothing.'
              : row.status === 'failed'
                ? `AnyHabit refused it: ${row.last_error}`
                : 'Not confirmed yet: it is queued and will be retried. Do not report it as recorded.',
        habit,
    };
}

async function written(context, row) {
    const habit = await view.getHabit(context.userId, row.habit_id, {
        live: false,
    });
    return json(describeWrite(row, habit));
}

function registerAnyHabitTools(server, context, tools) {
    tools.push({
        name: 'list_habits_today',
        description:
            "List the user's AnyHabit habits for today with the status AnyHabit recorded (success, minimum, fail, exception, open, no_data), progress against the target, and writes not yet confirmed. 'date' is the day as AnyHabit counts it. A habit with no record is no_data, not failed.",
        inputSchema: {
            type: 'object',
            properties: {
                due_only: {
                    type: 'boolean',
                    description:
                        'Only habits expected today (not paused, not a day off)',
                },
            },
        },
        handler: async (params = {}) =>
            json(
                await view.listToday(context.userId, {
                    includeNotDue: !params.due_only,
                })
            ),
    });

    tools.push({
        name: 'get_anyhabit_habit',
        description:
            'Get one AnyHabit habit: today state, schedule, target, the last 14 days and how many of them were met, and the latest records made by this user (with log ids)',
        inputSchema: {
            type: 'object',
            properties: { id: idProperty },
            required: ['id'],
        },
        handler: async (params) =>
            json(await view.getHabit(context.userId, params.id)),
    });

    tools.push({
        name: 'get_anyhabit_habit_stats',
        description:
            'Get statistics for an AnyHabit habit: 30-day success rate and stage from AnyHabit, and the met, missed and no-data day counts over the last 60 recorded days (AnyHabit gives no streak; a day without data is neither). Says when the figures come from the cache instead of AnyHabit.',
        inputSchema: {
            type: 'object',
            properties: { id: idProperty },
            required: ['id'],
        },
        handler: async (params) =>
            json(await view.getStats(context.userId, params.id)),
    });

    tools.push({
        name: 'log_habit_progress',
        description:
            'Record progress the user reported on an AnyHabit habit. The amount is required and must be what the user said; never guess it. Not for quit habits: a record there is a relapse. Result says whether AnyHabit confirmed it.',
        inputSchema: {
            type: 'object',
            properties: {
                id: idProperty,
                amount: {
                    type: 'number',
                    description:
                        'Amount in the habit unit, as stated by the user (use 1 only if they said "once" or "done")',
                },
                note: { type: 'string', description: 'Optional note' },
            },
            required: ['id', 'amount'],
        },
        handler: async (params) => {
            if (params.amount === undefined || params.amount === null) {
                throw new Error('amount is required');
            }
            return written(
                context,
                await outbox.logProgress(
                    context.userId,
                    params.id,
                    { amount: params.amount, note: params.note },
                    'mcp'
                )
            );
        },
    });

    tools.push({
        name: 'undo_habit_progress',
        description:
            "Undo a record of progress on an AnyHabit habit. Say which one: 'log_id' (from get_anyhabit_habit) for any record, or 'date' (YYYY-MM-DD, as AnyHabit counts it) for the latest record made from tududi on that day. Does not delete the habit.",
        inputSchema: {
            type: 'object',
            properties: {
                id: idProperty,
                log_id: {
                    type: 'integer',
                    description: 'AnyHabit log id to undo',
                },
                date: {
                    type: 'string',
                    description:
                        'Day YYYY-MM-DD: undo the latest record made from tududi that day',
                },
            },
            required: ['id'],
        },
        handler: async (params) => {
            const hasLog =
                params.log_id !== undefined && params.log_id !== null;
            if (!hasLog && !params.date) {
                throw new Error(
                    'Say what to undo: pass log_id, or date of the record'
                );
            }
            return written(
                context,
                await outbox.undoLog(
                    context.userId,
                    params.id,
                    hasLog ? { log_id: params.log_id } : { date: params.date },
                    'mcp'
                )
            );
        },
    });

    tools.push({
        name: 'mark_habit_day',
        description:
            "Mark a day on an AnyHabit habit as a day off ('exception'), a failure ('fail'), or remove a mark ('clear'). A reason is required except for 'clear'. Only on the user's say-so.",
        inputSchema: {
            type: 'object',
            properties: {
                id: idProperty,
                status: {
                    type: 'string',
                    enum: outbox.MARK_STATUSES,
                },
                reason: { type: 'string', description: 'Why (required)' },
                date: {
                    type: 'string',
                    description:
                        "Day YYYY-MM-DD as AnyHabit counts it; defaults to the habit's current day",
                },
            },
            required: ['id', 'status'],
        },
        handler: async (params) =>
            written(
                context,
                await outbox.markDay(
                    context.userId,
                    params.id,
                    {
                        status: params.status,
                        reason: params.reason,
                        date: params.date,
                    },
                    'mcp'
                )
            ),
    });

    tools.push({
        name: 'get_habit_sync_status',
        description:
            'Get the state of the AnyHabit link: connected, last successful read, last error, whether changes arrive by webhook or only by polling, and how many writes are waiting or refused',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => {
            const service = require('../../anyhabit/service');
            const status = await service.status(context.userId);
            if (status.connected) {
                delete status.defaults;
                delete status.base_url;
                delete status.browser_url;
            }
            return json(status);
        },
    });
}

module.exports = { registerAnyHabitTools };
