'use strict';

const { Task } = require('../../../models');
const permissionsService = require('../../../services/permissionsService');
const priorityService = require('../../priority/service');
const settingsService = require('../../priority/settings');
const { rankTasks } = require('../../priority/routes');
const planning = require('../../planning/service');
const { lifeStatistics } = require('../../planning/stats');
const { runBatch, MAX_OPERATIONS } = require('../../planning/batch');
const auditService = require('../../ai-audit/service');
const { isAi } = require('../../ai-audit/actor');
const agenda = require('../../agenda/service');
const weeklyLife = require('../../agenda/weekly');

const NEVER_INVENT =
    'Never invent completions, commitments or events; calendar events are read-only (Proton is the source of truth); AnyHabit is the source of truth for habits.';

// Habit and event numbers next to the brief, when they can be read. The
// brief itself stays about tasks.
async function lifeSummary(user) {
    try {
        const life = await agenda.lifeCounts(user);
        return {
            ...life,
            see: 'get_daily_agenda for the habits, events, free slots and conflicts of the day',
        };
    } catch {
        return { see: 'get_daily_agenda', unavailable: true };
    }
}

// Tools for the three-dimensional priority, planning and reviews,
// statistics, batch changes and the AI audit log.

const json = (data) => ({
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});

const actorOf = (context) => context.actor || { kind: 'ai', channel: 'mcp' };

async function findWritableTask(identifier, context) {
    const where = /^\d+$/.test(String(identifier))
        ? { id: Number(identifier) }
        : { uid: String(identifier) };
    const task = await Task.findOne({ where });
    if (!task) throw new Error(`Task not found: ${identifier}`);
    const access = await permissionsService.getAccess(
        context.userId,
        'task',
        task.uid
    );
    const canWrite =
        task.user_id === context.userId ||
        access === permissionsService.ACCESS.RW ||
        access === permissionsService.ACCESS.ADMIN;
    if (!canWrite) throw new Error('Access denied');
    return task;
}

async function findReadableTask(identifier, context) {
    const where = /^\d+$/.test(String(identifier))
        ? { id: Number(identifier) }
        : { uid: String(identifier) };
    const task = await Task.findOne({ where });
    if (!task) throw new Error(`Task not found: ${identifier}`);
    const access = await permissionsService.getAccess(
        context.userId,
        'task',
        task.uid
    );
    if (
        task.user_id !== context.userId &&
        access === permissionsService.ACCESS.NONE
    ) {
        throw new Error(`Task not found: ${identifier}`);
    }
    return task;
}

const dimension = (description) => ({
    type: ['integer', 'null'],
    minimum: 0,
    maximum: 5,
    description,
});

function registerLifeTools(server, context, tools) {
    tools.push({
        name: 'get_planning_context',
        description:
            "Start here. Areas with their projects, goals, priority settings, counts, today's date and timezone, and the rules AI clients must follow.",
        inputSchema: { type: 'object', properties: {} },
        handler: async () => json(await planning.planningContext(context.user)),
    });

    tools.push({
        name: 'get_priority_settings',
        description:
            'Weights (default importance 8, urgency 5, meaningfulness 7; score normalised to 0-100), score bands, Eisenhower thresholds and the urgency rules.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () =>
            json({
                settings: await settingsService.getSettings(context.userId),
                defaults: settingsService.DEFAULT_SETTINGS,
            }),
    });

    tools.push({
        name: 'update_priority_settings',
        description:
            'Change priority weights, thresholds or urgency rules. Only when the user explicitly asks; pass user_confirmed=true. Partial objects are merged.',
        inputSchema: {
            type: 'object',
            properties: {
                weights: {
                    type: 'object',
                    properties: {
                        importance: { type: 'number' },
                        urgency: { type: 'number' },
                        meaningfulness: { type: 'number' },
                    },
                },
                thresholds: {
                    type: 'object',
                    description:
                        'Score bands: critical >= high >= medium (0-100)',
                    properties: {
                        critical: { type: 'number' },
                        high: { type: 'number' },
                        medium: { type: 'number' },
                    },
                },
                eisenhower: {
                    type: 'object',
                    properties: {
                        important_min: { type: 'integer' },
                        urgent_min: { type: 'integer' },
                    },
                },
                high_dimension_min: { type: 'integer' },
                urgency: {
                    type: 'object',
                    properties: {
                        horizons_days: {
                            type: 'array',
                            items: { type: 'number' },
                            description:
                                '5 increasing day counts: slack at or under each gives urgency 5,4,3,2,1',
                        },
                        focus_minutes_per_day: { type: 'number' },
                        hard_deadline_boost: { type: 'integer' },
                    },
                },
                user_confirmed: { type: 'boolean' },
            },
            required: ['user_confirmed'],
        },
        handler: async (params) => {
            const { user_confirmed: confirmed, ...patch } = params;
            if (isAi(actorOf(context)) && confirmed !== true) {
                const error = new Error(
                    "Priority settings change only on the user's explicit request (user_confirmed=true)."
                );
                error.name = 'PriorityPolicyError';
                throw error;
            }
            const settings = await settingsService.updateSettings(
                context.userId,
                patch
            );
            const recalculated = await priorityService.recalculateUser(
                context.userId
            );
            return json({ settings, recalculated });
        },
    });

    tools.push({
        name: 'explain_task_priority',
        description:
            "A task's importance, urgency (manual, deadline-derived, effective), meaningfulness, score, band, Eisenhower quadrant, overrides, lock and the reasons.",
        inputSchema: {
            type: 'object',
            properties: {
                id: {
                    type: ['number', 'string'],
                    description: 'Task ID or UID',
                },
            },
            required: ['id'],
        },
        handler: async (params) => {
            const task = await findReadableTask(params.id, context);
            return json(
                await priorityService.explainTask(task, context.userId)
            );
        },
    });

    tools.push({
        name: 'set_task_priority',
        description:
            "Set a task's importance, urgency and meaningfulness (0-5) and related flags. Refused when the user locked the priority; values the user set by hand, critical and score overrides need user_confirmed=true after the user agreed.",
        inputSchema: {
            type: 'object',
            properties: {
                id: {
                    type: ['number', 'string'],
                    description: 'Task ID or UID',
                },
                importance: dimension(
                    'Consequences of completing or neglecting the task'
                ),
                urgency: dimension('Time sensitivity set by hand'),
                meaningfulness: dimension(
                    'Contribution to long-term goals and values'
                ),
                urgency_mode: { type: 'string', enum: ['auto', 'manual'] },
                hard_deadline: {
                    type: 'boolean',
                    description:
                        'Only when the user says the date is a hard commitment',
                },
                is_critical: { type: 'boolean' },
                priority_override: {
                    type: ['integer', 'null'],
                    minimum: 0,
                    maximum: 100,
                },
                user_confirmed: { type: 'boolean' },
            },
            required: ['id'],
        },
        handler: async (params) => {
            const task = await findWritableTask(params.id, context);
            const { id: _id, user_confirmed: confirmed, ...body } = params;
            const attrs = priorityService.resolvePriorityChange({
                actor: actorOf(context),
                task,
                body,
                userConfirmed: confirmed === true,
            });
            if (Object.keys(attrs).length) await task.update(attrs);
            await priorityService.refreshTasks(task.id, context.userId);
            await task.reload();
            return json({
                message: Object.keys(attrs).length
                    ? 'Priority updated'
                    : 'Nothing changed',
                priority: await priorityService.explainTask(
                    task,
                    context.userId
                ),
            });
        },
    });

    tools.push({
        name: 'list_prioritized_tasks',
        description:
            'Tasks ranked by score or by one dimension, with filters (band, quadrant, minimum/maximum importance, urgency, meaningfulness or score, area, project, rated).',
        inputSchema: {
            type: 'object',
            properties: {
                sort: {
                    type: 'string',
                    enum: [
                        'score',
                        'importance',
                        'urgency',
                        'meaningfulness',
                        'due_date',
                    ],
                },
                order: { type: 'string', enum: ['desc', 'asc'] },
                status: { type: 'string', enum: ['open', 'done', 'all'] },
                band: {
                    type: 'string',
                    description: 'Comma list: critical,high,medium,low,unrated',
                },
                quadrant: {
                    type: 'string',
                    description:
                        'Comma list: do_now,schedule,delegate,eliminate',
                },
                importance_min: { type: 'integer' },
                urgency_min: { type: 'integer' },
                meaningfulness_min: { type: 'integer' },
                importance_max: { type: 'integer' },
                urgency_max: { type: 'integer' },
                meaningfulness_max: { type: 'integer' },
                min_score: { type: 'integer' },
                max_score: { type: 'integer' },
                area_uid: { type: 'string' },
                project_uid: { type: 'string' },
                rated: { type: 'boolean' },
                include_subtasks: { type: 'boolean' },
                explain: { type: 'boolean' },
                limit: {
                    type: 'integer',
                    description: 'Default 50, at most 500',
                },
            },
        },
        handler: async (params) => json(await rankTasks(context.user, params)),
    });

    tools.push({
        name: 'find_duplicate_tasks',
        description:
            'Before creating a task, pass its name to find open tasks that may already cover it. Without a name, lists similar pairs among open tasks.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string' },
                threshold: {
                    type: 'number',
                    description:
                        'Similarity 0-1 (default 0.55 for a name, 0.6 for pairs)',
                },
                limit: { type: 'integer' },
            },
        },
        handler: async (params) =>
            json(await planning.findDuplicates(context.user, params)),
    });

    tools.push({
        name: 'get_daily_brief',
        description: `The most important actionable tasks now (default 3), excluding blocked, deferred and waiting ones, each with the reasons for its rank. \`life\` adds separate counts of today's habits and calendar events (not tasks); call get_daily_agenda for the day in full. ${NEVER_INVENT}`,
        inputSchema: {
            type: 'object',
            properties: { limit: { type: 'integer', minimum: 1, maximum: 10 } },
        },
        handler: async (params) =>
            json({
                ...(await planning.dailyBrief(context.user, {
                    limit: params.limit ?? 3,
                })),
                life: await lifeSummary(context.user),
            }),
    });

    tools.push({
        name: 'get_daily_review',
        description:
            'What was completed on a day, what is left (due, in progress or planned) and neutral suggestions for each unfinished task.',
        inputSchema: {
            type: 'object',
            properties: {
                date: {
                    type: 'string',
                    description: 'YYYY-MM-DD, default today',
                },
            },
        },
        handler: async (params) =>
            json(
                await planning.dailyReview(context.user, { date: params.date })
            ),
    });

    tools.push({
        name: 'get_weekly_review',
        description: `The last days (default 7): completed work and its value, created vs completed, per-area balance, neglected areas and projects, upcoming deadlines, goal progress. \`life\` reports separately, never mixed into task numbers: AnyHabit habits (met, failed, exception, no-data days per habit, from AnyHabit data only), native habits, and calendar busy hours. ${NEVER_INVENT}`,
        inputSchema: {
            type: 'object',
            properties: { days: { type: 'integer', minimum: 1, maximum: 90 } },
        },
        handler: async (params) => {
            const days = params.days ?? 7;
            const life = await weeklyLife
                .weeklyLifeReview(context.user, { days })
                .catch(() => ({ unavailable: true }));
            return json({
                ...(await planning.weeklyReview(context.user, { days })),
                life,
            });
        },
    });

    tools.push({
        name: 'get_backlog_review',
        description:
            'Possible duplicates, stale and long-overdue tasks, and poorly defined ones. Only candidates: propose, never delete.',
        inputSchema: {
            type: 'object',
            properties: { threshold: { type: 'number' } },
        },
        handler: async (params) =>
            json(
                await planning.backlogReview(context.user, {
                    threshold: params.threshold ?? 0.6,
                })
            ),
    });

    tools.push({
        name: 'get_strategic_review',
        description:
            'Whether recent work (default 30 days) served long-term goals: share of strategic completions, goals without progress, meaningful tasks without a goal.',
        inputSchema: {
            type: 'object',
            properties: { days: { type: 'integer', minimum: 7, maximum: 366 } },
        },
        handler: async (params) =>
            json(
                await planning.strategicReview(context.user, {
                    days: params.days ?? 30,
                })
            ),
    });

    tools.push({
        name: 'get_attention_list',
        description:
            'Overdue, blocked and waiting tasks, neglected areas and projects, hard deadlines in the next 14 days and critical tasks.',
        inputSchema: {
            type: 'object',
            properties: {
                neglect_days: { type: 'integer', description: 'Default 21' },
            },
        },
        handler: async (params) =>
            json(
                await planning.attention(context.user, {
                    neglectDays: params.neglect_days,
                })
            ),
    });

    tools.push({
        name: 'get_life_statistics',
        description:
            'Statistics per day, week, month or year: created vs completed, backlog growth, overdue, area distribution, priority distribution, completion of high-importance and high-meaningfulness tasks, neglected areas, goal progress.',
        inputSchema: {
            type: 'object',
            properties: {
                period: {
                    type: 'string',
                    enum: ['day', 'week', 'month', 'year'],
                },
                count: {
                    type: 'integer',
                    description: 'Number of periods (default 14/12/12/3)',
                },
            },
        },
        handler: async (params) =>
            json(
                await lifeStatistics(context.user, {
                    period: params.period || 'week',
                    count: params.count,
                })
            ),
    });

    tools.push({
        name: 'batch_tasks',
        description: `Up to ${MAX_OPERATIONS} task operations in order: {op:"create", ...create_task fields}, {op:"update", id, ...update_task fields} or {op:"complete", id}. Same rules as the single tools; each result reports ok or the error.`,
        inputSchema: {
            type: 'object',
            properties: {
                operations: {
                    type: 'array',
                    maxItems: MAX_OPERATIONS,
                    items: {
                        type: 'object',
                        properties: {
                            op: {
                                type: 'string',
                                enum: ['create', 'update', 'complete'],
                            },
                            id: { type: ['number', 'string'] },
                        },
                        required: ['op'],
                    },
                },
                stop_on_error: { type: 'boolean' },
            },
            required: ['operations'],
        },
        handler: async (params) =>
            json(
                await runBatch(context, params.operations, {
                    stopOnError: params.stop_on_error === true,
                })
            ),
    });

    tools.push({
        name: 'list_ai_audit_log',
        description: 'Changes AI clients made or tried to make, newest first.',
        inputSchema: {
            type: 'object',
            properties: {
                limit: { type: 'integer' },
                since: { type: 'string', description: 'ISO 8601' },
                outcome: { type: 'string', enum: ['ok', 'denied', 'error'] },
            },
        },
        handler: async (params) =>
            json({ entries: await auditService.list(context.userId, params) }),
    });
}

module.exports = { registerLifeTools };
