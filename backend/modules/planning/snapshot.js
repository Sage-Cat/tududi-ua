'use strict';

const { Op } = require('sequelize');
const { Task, Project, Area, Goal, Tag } = require('../../models');
const { computePriority } = require('../priority/core/scoring');
const { getSettings } = require('../priority/settings');
const {
    getSafeTimezone,
    processDueDateForResponse,
} = require('../../utils/timezone-utils');

// One read of a user's own tasks with everything the planning, review and
// statistics endpoints need, plus the fresh priority of each.

const STATUS_NAMES = {
    0: 'not_started',
    1: 'in_progress',
    2: 'done',
    3: 'archived',
    4: 'waiting',
    5: 'cancelled',
    6: 'planned',
};
const CLOSED = new Set([
    Task.STATUS.DONE,
    Task.STATUS.ARCHIVED,
    Task.STATUS.CANCELLED,
]);
const isOpen = (task) => !CLOSED.has(task.status);

const TASK_ATTRIBUTES = [
    'id',
    'uid',
    'name',
    'note',
    'status',
    'priority',
    'due_date',
    'due_has_time',
    'defer_until',
    'estimated_minutes',
    'created_at',
    'updated_at',
    'completed_at',
    'project_id',
    'area_id',
    'goal_id',
    'parent_task_id',
    'recurring_parent_id',
    'recurrence_type',
    'habit_mode',
    'importance',
    'urgency',
    'meaningfulness',
    'urgency_mode',
    'priority_override',
    'is_critical',
    'hard_deadline',
    'priority_locked',
    'priority_source',
    'urgency_effective',
    'priority_score',
];

// Loads the user's tasks. Habits and recurring templates are left out by
// default: they are routines, not commitments to finish.
async function loadTasks(user, { where = {}, includeHabits = false } = {}) {
    const base = { user_id: user.id, ...where };
    if (!includeHabits) base.habit_mode = { [Op.not]: true };
    const tasks = await Task.findAll({
        where: base,
        attributes: TASK_ATTRIBUTES,
        include: [
            {
                model: Project,
                attributes: [
                    'id',
                    'uid',
                    'name',
                    'status',
                    'area_id',
                    'goal_id',
                ],
                required: false,
            },
            { model: Area, attributes: ['id', 'uid', 'name'], required: false },
            {
                model: Goal,
                as: 'Goal',
                attributes: ['id', 'uid', 'title'],
                required: false,
            },
            {
                model: Tag,
                attributes: ['name'],
                through: { attributes: [] },
                required: false,
            },
        ],
    });
    return tasks.map((t) => t.toJSON());
}

async function loadContext(user) {
    const [areas, projects, goals] = await Promise.all([
        Area.findAll({
            where: { user_id: user.id },
            attributes: ['id', 'uid', 'name', 'description'],
            order: [['name', 'ASC']],
            raw: true,
        }),
        Project.findAll({
            where: { user_id: user.id },
            attributes: [
                'id',
                'uid',
                'name',
                'status',
                'area_id',
                'goal_id',
                'due_date_at',
                'updated_at',
            ],
            order: [['name', 'ASC']],
            raw: true,
        }),
        Goal.findAll({
            where: { user_id: user.id },
            attributes: [
                'id',
                'uid',
                'title',
                'why',
                'horizon',
                'target_date',
                'status',
                'area_id',
            ],
            order: [['title', 'ASC']],
            raw: true,
        }),
    ]);
    return { areas, projects, goals };
}

// The area a task counts toward: its own, else its project's.
function effectiveAreaId(task, projectsById) {
    if (task.area_id) return task.area_id;
    const project =
        task.Project || (task.project_id && projectsById?.get(task.project_id));
    return project?.area_id || null;
}

function effectiveGoalId(task, projectsById) {
    if (task.goal_id) return task.goal_id;
    const project =
        task.Project || (task.project_id && projectsById?.get(task.project_id));
    return project?.goal_id || null;
}

async function buildSnapshot(user, options = {}) {
    const now = options.now || new Date();
    const timezone = getSafeTimezone(user.timezone);
    const [settings, tasks, context] = await Promise.all([
        getSettings(user),
        loadTasks(user, options),
        loadContext(user),
    ]);
    const projectsById = new Map(context.projects.map((p) => [p.id, p]));
    const areasById = new Map(context.areas.map((a) => [a.id, a]));
    for (const task of tasks) {
        task.prio = computePriority(task, settings, now);
        task.effective_area_id = effectiveAreaId(task, projectsById);
        task.effective_goal_id = effectiveGoalId(task, projectsById);
    }
    return {
        user,
        now,
        timezone,
        settings,
        tasks,
        ...context,
        projectsById,
        areasById,
    };
}

// The small shape AI clients and lists get: enough to decide, no clutter.
function presentTask(task, snapshot, { explain = false } = {}) {
    const area = snapshot.areasById.get(task.effective_area_id);
    const p = task.prio;
    const out = {
        uid: task.uid,
        name: task.name,
        status: STATUS_NAMES[task.status] || task.status,
        due_date: processDueDateForResponse(task.due_date, snapshot.timezone),
        hard_deadline: !!task.hard_deadline,
        estimated_minutes: task.estimated_minutes ?? null,
        project: task.Project
            ? { uid: task.Project.uid, name: task.Project.name }
            : null,
        area: area ? { uid: area.uid, name: area.name } : null,
        goal: task.Goal ? { uid: task.Goal.uid, title: task.Goal.title } : null,
        tags: (task.Tags || []).map((t) => t.name),
        importance: p.importance,
        urgency: p.urgency_effective,
        meaningfulness: p.meaningfulness,
        score: p.score,
        band: p.band,
        quadrant: p.quadrant,
        priority_source: task.priority_source || null,
        priority_locked: !!task.priority_locked,
        is_critical: !!task.is_critical,
        is_subtask: !!task.parent_task_id,
    };
    if (explain) out.explanation = p.explanation;
    return out;
}

// Highest score first; unrated tasks after rated ones, by legacy priority;
// ties go to the earlier due date.
function compareByPriority(a, b) {
    const sa = a.prio.score;
    const sb = b.prio.score;
    if (sa !== sb) {
        if (sa === null) return 1;
        if (sb === null) return -1;
        return sb - sa;
    }
    if ((b.priority || 0) !== (a.priority || 0))
        return (b.priority || 0) - (a.priority || 0);
    const da = a.due_date ? new Date(a.due_date).getTime() : Infinity;
    const db = b.due_date ? new Date(b.due_date).getTime() : Infinity;
    return da - db;
}

module.exports = {
    STATUS_NAMES,
    CLOSED,
    isOpen,
    loadTasks,
    loadContext,
    buildSnapshot,
    presentTask,
    compareByPriority,
    effectiveAreaId,
};
