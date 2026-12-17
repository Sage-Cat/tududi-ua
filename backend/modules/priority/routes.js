'use strict';

const express = require('express');
const router = express.Router();
const { Task } = require('../../models');
const settingsService = require('./settings');
const priorityService = require('./service');
const { DEFAULT_SETTINGS } = require('./core/scoring');
const { isAi } = require('../ai-audit/actor');
const { numericIdParam } = require('../../middleware/numericIdParam');
const { requireTaskReadAccess } = require('../tasks/middleware/access');
const {
    buildSnapshot,
    presentTask,
    compareByPriority,
    isOpen,
} = require('../planning/snapshot');
const { logError } = require('../../services/logService');

const sendError = (res, error, fallback) => {
    if (error.statusCode) {
        return res
            .status(error.statusCode)
            .json({ error: error.message, details: error.details });
    }
    logError(fallback, error);
    return res.status(500).json({ error: fallback });
};

// AI clients change settings only on the user's explicit word.
function refuseUnconfirmedAi(req, res) {
    if (isAi(req.actor) && req.body?.user_confirmed !== true) {
        res.status(403).json({
            error: 'Priority settings change only when the user asks; repeat with user_confirmed=true after they agree.',
        });
        return true;
    }
    return false;
}

/**
 * @swagger
 * /api/priority/settings:
 *   get:
 *     summary: Weights, thresholds and urgency rules of the three-dimensional priority
 *     tags: [Priority]
 *   put:
 *     summary: Change some or all priority settings (merged over the current ones)
 *     tags: [Priority]
 */
router.get('/priority/settings', async (req, res) => {
    try {
        res.json({
            settings: await settingsService.getSettings(req.currentUser),
            defaults: DEFAULT_SETTINGS,
        });
    } catch (error) {
        sendError(res, error, 'Failed to read priority settings');
    }
});

router.put('/priority/settings', async (req, res) => {
    if (refuseUnconfirmedAi(req, res)) return;
    try {
        const { user_confirmed: _confirmed, ...patch } = req.body || {};
        const settings = await settingsService.updateSettings(
            req.currentUser.id,
            patch
        );
        const recalculated = await priorityService.recalculateUser(
            req.currentUser.id
        );
        res.json({ settings, recalculated });
    } catch (error) {
        sendError(res, error, 'Failed to save priority settings');
    }
});

router.post('/priority/settings/reset', async (req, res) => {
    if (refuseUnconfirmedAi(req, res)) return;
    try {
        const settings = await settingsService.resetSettings(
            req.currentUser.id
        );
        const recalculated = await priorityService.recalculateUser(
            req.currentUser.id
        );
        res.json({ settings, recalculated });
    } catch (error) {
        sendError(res, error, 'Failed to reset priority settings');
    }
});

/**
 * @swagger
 * /api/priority/recalculate:
 *   post:
 *     summary: Recompute stored urgency and scores of the user's tasks now
 *     tags: [Priority]
 */
router.post('/priority/recalculate', async (req, res) => {
    try {
        res.json(await priorityService.recalculateUser(req.currentUser.id));
    } catch (error) {
        sendError(res, error, 'Failed to recalculate priorities');
    }
});

router.param('uid', numericIdParam('task', Task));

/**
 * @swagger
 * /api/task/{uid}/priority:
 *   get:
 *     summary: The task's priority with the reasons behind it
 *     tags: [Priority]
 */
router.get('/task/:uid/priority', requireTaskReadAccess, async (req, res) => {
    try {
        const task = await Task.findOne({ where: { uid: req.params.uid } });
        if (!task) return res.status(404).json({ error: 'Task not found.' });
        res.json(await priorityService.explainTask(task, req.currentUser));
    } catch (error) {
        sendError(res, error, 'Failed to explain the priority');
    }
});

const FILTERS = {
    importance_min: (t, v) => (t.prio.importance ?? -1) >= v,
    urgency_min: (t, v) => (t.prio.urgency_effective ?? -1) >= v,
    meaningfulness_min: (t, v) => (t.prio.meaningfulness ?? -1) >= v,
    importance_max: (t, v) => (t.prio.importance ?? Infinity) <= v,
    urgency_max: (t, v) => (t.prio.urgency_effective ?? 0) <= v,
    meaningfulness_max: (t, v) => (t.prio.meaningfulness ?? Infinity) <= v,
    min_score: (t, v) => (t.prio.score ?? -1) >= v,
    max_score: (t, v) => t.prio.score !== null && t.prio.score <= v,
};

const SORTS = {
    score: (t) => t.prio.score,
    importance: (t) => t.prio.importance,
    urgency: (t) => t.prio.urgency_effective,
    meaningfulness: (t) => t.prio.meaningfulness,
    due_date: (t) => (t.due_date ? new Date(t.due_date).getTime() : null),
};

// Ranks and filters tasks by any dimension. Used by the web app, the API and
// the list_prioritized_tasks MCP tool.
async function rankTasks(user, query = {}) {
    const snapshot = await buildSnapshot(user);
    let tasks = snapshot.tasks;
    const status = query.status || 'open';
    if (status === 'open') tasks = tasks.filter(isOpen);
    else if (status === 'done')
        tasks = tasks.filter((t) => t.status === Task.STATUS.DONE);
    if (query.include_subtasks !== true && query.include_subtasks !== 'true') {
        tasks = tasks.filter((t) => !t.parent_task_id);
    }
    if (query.area_uid) {
        const area = snapshot.areas.find((a) => a.uid === query.area_uid);
        tasks = tasks.filter((t) => area && t.effective_area_id === area.id);
    }
    if (query.project_uid) {
        tasks = tasks.filter((t) => t.Project?.uid === query.project_uid);
    }
    for (const key of ['band', 'quadrant']) {
        if (query[key]) {
            const wanted = String(query[key]).split(',');
            tasks = tasks.filter((t) => wanted.includes(t.prio[key]));
        }
    }
    if (query.rated === 'true' || query.rated === true)
        tasks = tasks.filter((t) => t.prio.rated);
    if (query.rated === 'false' || query.rated === false)
        tasks = tasks.filter((t) => !t.prio.rated);
    for (const [key, test] of Object.entries(FILTERS)) {
        if (query[key] !== undefined && query[key] !== '') {
            const value = Number(query[key]);
            if (Number.isFinite(value))
                tasks = tasks.filter((t) => test(t, value));
        }
    }

    const sort = SORTS[query.sort] ? query.sort : 'score';
    const direction = query.order === 'asc' ? 1 : -1;
    tasks = [...tasks].sort((a, b) => {
        if (sort === 'score' && direction === -1)
            return compareByPriority(a, b);
        const va = SORTS[sort](a);
        const vb = SORTS[sort](b);
        if (va === vb) return compareByPriority(a, b);
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        return direction * (va - vb);
    });

    const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 500);
    const explain = query.explain === true || query.explain === 'true';
    return {
        total: tasks.length,
        sort,
        order: direction === 1 ? 'asc' : 'desc',
        settings: snapshot.settings,
        tasks: tasks
            .slice(0, limit)
            .map((t) => presentTask(t, snapshot, { explain })),
    };
}

/**
 * @swagger
 * /api/priority/tasks:
 *   get:
 *     summary: Tasks ranked and filtered by priority dimensions
 *     tags: [Priority]
 *     parameters:
 *       - { in: query, name: sort, schema: { type: string, enum: [score, importance, urgency, meaningfulness, due_date] } }
 *       - { in: query, name: order, schema: { type: string, enum: [asc, desc] } }
 *       - { in: query, name: status, schema: { type: string, enum: [open, done, all] } }
 *       - { in: query, name: band, schema: { type: string, description: 'critical,high,medium,low,unrated' } }
 *       - { in: query, name: quadrant, schema: { type: string, description: 'do_now,schedule,delegate,eliminate' } }
 *       - { in: query, name: importance_min, schema: { type: integer } }
 *       - { in: query, name: urgency_min, schema: { type: integer } }
 *       - { in: query, name: meaningfulness_min, schema: { type: integer } }
 *       - { in: query, name: min_score, schema: { type: integer } }
 *       - { in: query, name: area_uid, schema: { type: string } }
 *       - { in: query, name: project_uid, schema: { type: string } }
 *       - { in: query, name: rated, schema: { type: boolean } }
 *       - { in: query, name: explain, schema: { type: boolean } }
 *       - { in: query, name: limit, schema: { type: integer, default: 50 } }
 */
router.get('/priority/tasks', async (req, res) => {
    try {
        res.json(await rankTasks(req.currentUser, req.query));
    } catch (error) {
        sendError(res, error, 'Failed to rank tasks');
    }
});

module.exports = router;
module.exports.rankTasks = rankTasks;
