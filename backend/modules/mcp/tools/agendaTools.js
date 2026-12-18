'use strict';

const agenda = require('../../agenda/service');
const weeklyLife = require('../../agenda/weekly');

// Read-only view of a whole day: tasks, habits and calendar events side by
// side, each with its source and freshness.

const json = (data) => ({
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

const RULES =
    'Never invent completions, commitments or events; calendar events are read-only (Proton is the source of truth); AnyHabit is the source of truth for habits. A habit with status no_data has no record and is not a failure.';

function registerAgendaTools(server, context, tools) {
    tools.push({
        name: 'get_daily_agenda',
        description: `Start the day here. One read-only view of a day (default today in the user timezone): tasks by priority score with importance/urgency/meaningfulness, overdue tasks, deadlines for the next 7 days (hard ones marked), the day plan, calendar events with their calendar, free slots, conflicts, habits from AnyHabit and tududi with their status, and a summary with separate task, habit and event counts. \`sources\` says whether AnyHabit and each calendar are current or stale (with since when). Never add habit or event counts to task counts. ${RULES}`,
        inputSchema: {
            type: 'object',
            properties: {
                date: {
                    type: 'string',
                    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
                    description: 'Day, YYYY-MM-DD (default today)',
                },
            },
        },
        handler: async (params = {}) =>
            json(await agenda.getAgenda(context.user, { date: params.date })),
    });

    tools.push({
        name: 'get_weekly_life_review',
        description: `Habits and calendar time over the last days (default 7, at most 90), apart from task completion: per AnyHabit habit the met, failed, exception and no-data days (from AnyHabit data only; days it never reported are not_cached), native habits, and calendar busy hours. Use with get_weekly_review for the tasks. ${RULES}`,
        inputSchema: {
            type: 'object',
            properties: {
                days: { type: 'integer', minimum: 1, maximum: 90 },
            },
        },
        handler: async (params = {}) =>
            json(
                await weeklyLife.weeklyLifeReview(context.user, {
                    days: params.days,
                })
            ),
    });
}

module.exports = { registerAgendaTools };
