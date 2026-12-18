'use strict';

const { Op } = require('sequelize');
const { Task, User } = require('../../models');
const {
    computePriority,
    isDimension,
    legacyPriorityFor,
    URGENCY_MODES,
} = require('./core/scoring');
const { getSettings } = require('./settings');
const { isAi } = require('../ai-audit/actor');
const { logError } = require('../../services/logService');

// Fields a client may send. The derived ones (urgency_effective,
// priority_score) and the provenance (priority_source, priority_updated_at)
// are only ever written here.
const DIMENSION_FIELDS = ['importance', 'urgency', 'meaningfulness'];
const RATING_FIELDS = [...DIMENSION_FIELDS, 'urgency_mode'];
const OVERRIDE_FIELDS = ['priority_override', 'is_critical'];
const PRIORITY_INPUT_FIELDS = [
    ...RATING_FIELDS,
    ...OVERRIDE_FIELDS,
    'hard_deadline',
    'priority_locked',
];

const OPEN_STATUSES_EXCLUDED = [
    Task.STATUS.DONE,
    Task.STATUS.ARCHIVED,
    Task.STATUS.CANCELLED,
];

class PriorityInputError extends Error {
    constructor(message) {
        super(message);
        this.name = 'PriorityInputError';
        this.statusCode = 400;
    }
}

class PriorityPolicyError extends Error {
    constructor(message) {
        super(message);
        this.name = 'PriorityPolicyError';
        this.statusCode = 403;
    }
}

function parseInteger(value, field, min, max) {
    if (value === null || value === '') return null;
    const n =
        typeof value === 'string' && /^\s*-?\d+\s*$/.test(value)
            ? Number(value)
            : value;
    if (!Number.isInteger(n) || n < min || n > max) {
        throw new PriorityInputError(
            `${field} must be an integer from ${min} to ${max}, or null`
        );
    }
    return n;
}

function parseBoolean(value, field) {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    throw new PriorityInputError(`${field} must be true or false`);
}

// Picks and validates the priority fields present in a request body.
function parsePriorityInput(body = {}) {
    const attrs = {};
    for (const field of DIMENSION_FIELDS) {
        if (body[field] !== undefined)
            attrs[field] = parseInteger(body[field], field, 0, 5);
    }
    if (body.urgency_mode !== undefined) {
        if (!URGENCY_MODES.includes(body.urgency_mode)) {
            throw new PriorityInputError(
                'urgency_mode must be "auto" or "manual"'
            );
        }
        attrs.urgency_mode = body.urgency_mode;
    }
    if (body.priority_override !== undefined) {
        attrs.priority_override = parseInteger(
            body.priority_override,
            'priority_override',
            0,
            100
        );
    }
    for (const field of ['is_critical', 'hard_deadline', 'priority_locked']) {
        if (body[field] !== undefined)
            attrs[field] = parseBoolean(body[field], field);
    }
    return attrs;
}

const sameInstant = (a, b) => {
    const ta = a ? new Date(a).getTime() : null;
    const tb = b ? new Date(b).getTime() : null;
    return ta === tb;
};

// Applies the priority part of a create or update and enforces what AI
// clients may not do:
//   - change anything while the user has locked the priority;
//   - lock or unlock it;
//   - replace values the user set by hand, or set explicit overrides
//     (critical, score override), unless the user confirmed that exact change
//     (user_confirmed=true, recorded in the AI audit log);
//   - move or loosen a hard deadline.
// Returns the attributes to merge into the task; throws PriorityPolicyError
// (403) or PriorityInputError (400).
function resolvePriorityChange({
    actor,
    task = null,
    body = {},
    nextAttrs = {},
    userConfirmed = false,
    now = new Date(),
}) {
    const input = parsePriorityInput(body);
    const current = task || {};
    const changed = (field) =>
        field in input &&
        input[field] !== (current[field] ?? defaultFor(field));
    const legacyPriorityChanged =
        nextAttrs.priority !== undefined &&
        task &&
        nextAttrs.priority !== task.priority;

    const ratingChanged = RATING_FIELDS.filter(changed);
    const overrideChanged = OVERRIDE_FIELDS.filter(changed);

    if (isAi(actor)) {
        if (
            task?.priority_locked &&
            (ratingChanged.length ||
                overrideChanged.length ||
                legacyPriorityChanged ||
                changed('hard_deadline'))
        ) {
            throw new PriorityPolicyError(
                "The user locked this task's priority; AI cannot change it. Propose the change to the user instead."
            );
        }
        if (changed('priority_locked')) {
            throw new PriorityPolicyError(
                "Only the user can lock or unlock a task's priority."
            );
        }
        if (
            input.hard_deadline === true &&
            changed('hard_deadline') &&
            !userConfirmed
        ) {
            throw new PriorityPolicyError(
                "A hard deadline is the user's commitment; set it only when the user says so, with user_confirmed=true."
            );
        }
        if (
            task?.priority_source === 'user' &&
            ratingChanged.length &&
            !userConfirmed
        ) {
            throw new PriorityPolicyError(
                `The user set ${ratingChanged.join(', ')} by hand. Ask the user and repeat with user_confirmed=true only after they agree.`
            );
        }
        if (overrideChanged.length && !userConfirmed) {
            throw new PriorityPolicyError(
                `${overrideChanged.join(' and ')} are explicit user overrides; set them only when the user asks, with user_confirmed=true.`
            );
        }
        if (task?.hard_deadline) {
            if (input.hard_deadline === false) {
                throw new PriorityPolicyError(
                    'Only the user can remove a hard deadline.'
                );
            }
            if (
                nextAttrs.due_date !== undefined &&
                !sameInstant(nextAttrs.due_date, task.due_date)
            ) {
                throw new PriorityPolicyError(
                    'This task has a hard deadline; AI cannot change its due date. Ask the user.'
                );
            }
        }
    }

    const attrs = {};
    for (const field of PRIORITY_INPUT_FIELDS) {
        if (field in input && (!task || changed(field)))
            attrs[field] = input[field];
    }
    if (ratingChanged.length || overrideChanged.length) {
        // A value the user agreed to stays the user's: later AI changes
        // need their confirmation again.
        attrs.priority_source = isAi(actor) && !userConfirmed ? 'ai' : 'user';
        attrs.priority_updated_at = now;
    }
    return attrs;
}

const RECURRENCE_FIELDS = [
    'recurrence_type',
    'recurrence_interval',
    'recurrence_end_date',
    'recurrence_weekday',
    'recurrence_weekdays',
    'recurrence_month_day',
    'recurrence_week_of_month',
    'completion_based',
];

// A new schedule moves the coming due dates, and a changed recurring template
// deletes and regenerates its future instances. AI may not change the
// schedule of a task with a hard deadline (its own or its recurring
// parent's), nor trigger a regeneration that deletes generated instances.
async function assertMayChangeRecurrence(actor, task, body = {}, parentTask) {
    if (!isAi(actor) || !task) return;
    const differs = (target) => (field) =>
        body[field] !== undefined && body[field] !== target[field];
    const scheduleChanged =
        RECURRENCE_FIELDS.some(differs(task)) ||
        (body.update_parent_recurrence === true &&
            !!parentTask &&
            RECURRENCE_FIELDS.some(differs(parentTask)));
    if (scheduleChanged && (task.hard_deadline || parentTask?.hard_deadline)) {
        throw new PriorityPolicyError(
            'This task has a hard deadline; AI cannot change its schedule. Ask the user.'
        );
    }
    const { regeneratesInstances } = require('../tasks/operations/recurring');
    if (!regeneratesInstances(task, RECURRENCE_FIELDS, body)) return;
    const future = await Task.count({
        where: {
            recurring_parent_id: task.id,
            [Op.or]: [
                { due_date: null },
                { due_date: { [Op.gt]: new Date() } },
            ],
        },
    });
    if (future > 0) {
        throw new PriorityPolicyError(
            `This change would delete and regenerate ${future} future occurrence(s) of the recurring task; ask the user to make it.`
        );
    }
}

// Skipping an occurrence moves the due date to the next one.
function assertMaySkipOccurrence(actor, task) {
    if (isAi(actor) && task?.hard_deadline) {
        throw new PriorityPolicyError(
            'This task has a hard deadline; AI cannot skip its occurrence. Ask the user.'
        );
    }
}

function defaultFor(field) {
    if (field === 'urgency_mode') return 'auto';
    if (['is_critical', 'hard_deadline', 'priority_locked'].includes(field))
        return false;
    return null;
}

const DERIVED_ATTRIBUTES = [
    'id',
    'user_id',
    'status',
    'priority',
    'due_date',
    'estimated_minutes',
    'importance',
    'urgency',
    'meaningfulness',
    'urgency_mode',
    'priority_override',
    'is_critical',
    'hard_deadline',
    'urgency_effective',
    'priority_score',
];

// Stores the derived urgency, score and the old low/medium/high priority
// that matches the score, without touching updated_at, events or webhooks:
// they follow from the other fields and the clock.
async function writeDerived(tasks, settings, now = new Date()) {
    let updated = 0;
    for (const task of tasks) {
        const result = computePriority(task, settings, now);
        const legacy = legacyPriorityFor(result.score, settings);
        if (
            result.urgency_effective !== task.urgency_effective ||
            result.score !== task.priority_score ||
            (legacy !== null && legacy !== task.priority)
        ) {
            const derived = {
                urgency_effective: result.urgency_effective,
                priority_score: result.score,
            };
            if (legacy !== null) derived.priority = legacy;
            await Task.update(derived, {
                where: { id: task.id },
                silent: true,
                hooks: false,
            });
            updated++;
        }
    }
    return updated;
}

async function refreshTasks(taskIds, userOrId) {
    const ids = (Array.isArray(taskIds) ? taskIds : [taskIds]).filter(Boolean);
    if (!ids.length) return 0;
    try {
        const settings = await getSettings(userOrId);
        const tasks = await Task.findAll({
            where: { id: { [Op.in]: ids } },
            attributes: DERIVED_ATTRIBUTES,
            raw: true,
        });
        return await writeDerived(tasks, settings);
    } catch (error) {
        // The hourly refresh repairs anything missed here.
        logError('Priority refresh failed:', error);
        return 0;
    }
}

async function recalculateUser(userId, now = new Date()) {
    const settings = await getSettings(userId);
    const tasks = await Task.findAll({
        where: {
            user_id: userId,
            [Op.or]: [
                { status: { [Op.notIn]: OPEN_STATUSES_EXCLUDED } },
                { priority_score: null, importance: { [Op.ne]: null } },
                { priority_score: null, meaningfulness: { [Op.ne]: null } },
            ],
        },
        attributes: DERIVED_ATTRIBUTES,
        raw: true,
    });
    const updated = await writeDerived(tasks, settings, now);
    return { checked: tasks.length, updated };
}

async function recalculateAll(now = new Date()) {
    const users = await User.findAll({ attributes: ['id'], raw: true });
    let checked = 0;
    let updated = 0;
    for (const { id } of users) {
        const r = await recalculateUser(id, now);
        checked += r.checked;
        updated += r.updated;
    }
    return { users: users.length, checked, updated };
}

async function explainTask(task, userOrId, now = new Date()) {
    const settings = await getSettings(userOrId);
    const json = task.toJSON ? task.toJSON() : task;
    return {
        task_uid: json.uid,
        name: json.name,
        ...computePriority(json, settings, now),
        hard_deadline: !!json.hard_deadline,
        is_critical: !!json.is_critical,
        priority_override: json.priority_override ?? null,
        priority_locked: !!json.priority_locked,
        priority_source: json.priority_source || null,
        priority_updated_at: json.priority_updated_at || null,
        legacy_priority: json.priority ?? null,
    };
}

// Priority fields a JSON backup may carry, checked before they are stored.
function importedPriorityFields(task = {}) {
    const out = {};
    for (const field of DIMENSION_FIELDS) {
        out[field] = isDimension(task[field]) ? task[field] : null;
    }
    out.urgency_mode = URGENCY_MODES.includes(task.urgency_mode)
        ? task.urgency_mode
        : 'auto';
    out.priority_override =
        Number.isInteger(task.priority_override) &&
        task.priority_override >= 0 &&
        task.priority_override <= 100
            ? task.priority_override
            : null;
    out.is_critical = task.is_critical === true;
    out.hard_deadline = task.hard_deadline === true;
    out.priority_locked = task.priority_locked === true;
    out.priority_source = ['user', 'ai'].includes(task.priority_source)
        ? task.priority_source
        : null;
    out.priority_updated_at = task.priority_updated_at || null;
    return out;
}

module.exports = {
    DIMENSION_FIELDS,
    RATING_FIELDS,
    OVERRIDE_FIELDS,
    PRIORITY_INPUT_FIELDS,
    PriorityInputError,
    PriorityPolicyError,
    assertMaySkipOccurrence,
    assertMayChangeRecurrence,
    parsePriorityInput,
    resolvePriorityChange,
    refreshTasks,
    recalculateUser,
    recalculateAll,
    explainTask,
    importedPriorityFields,
};
