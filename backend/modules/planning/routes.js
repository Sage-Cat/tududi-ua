'use strict';

const express = require('express');
const router = express.Router();
const planning = require('./service');
const { lifeStatistics } = require('./stats');
const { runBatch } = require('./batch');
const { USER_ACTOR } = require('../ai-audit/actor');
const { logError } = require('../../services/logService');

const handle = (fallback, fn) => async (req, res) => {
    try {
        res.json(await fn(req));
    } catch (error) {
        if (error.statusCode) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        logError(fallback, error);
        res.status(500).json({ error: fallback });
    }
};

const int = (value) => {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : undefined;
};
const num = (value) => {
    const n = Number(value);
    return value !== undefined && Number.isFinite(n) ? n : undefined;
};

/**
 * @swagger
 * tags:
 *   - name: Planning
 *     description: Read-only planning, review and statistics data for people and AI assistants
 * /api/planning/context:
 *   get: { summary: 'Areas, projects, goals, priority settings, counts and AI rules', tags: [Planning] }
 * /api/planning/daily-brief:
 *   get: { summary: 'The most important actionable tasks now, with reasons (limit, default 3)', tags: [Planning] }
 * /api/planning/daily-review:
 *   get: { summary: 'Done and unfinished work of a day (date=YYYY-MM-DD) with suggestions', tags: [Planning] }
 * /api/planning/weekly-review:
 *   get: { summary: 'The last days (days, default 7): value completed, neglected areas, goals', tags: [Planning] }
 * /api/planning/backlog-review:
 *   get: { summary: 'Possible duplicates, stale, long overdue and poorly defined tasks', tags: [Planning] }
 * /api/planning/strategic-review:
 *   get: { summary: 'Whether recent work served long-term goals (days, default 30)', tags: [Planning] }
 * /api/planning/attention:
 *   get: { summary: 'Overdue, blocked, waiting, neglected, close hard deadlines, critical', tags: [Planning] }
 * /api/planning/duplicates:
 *   get: { summary: 'Tasks resembling name=..., or similar pairs among open tasks', tags: [Planning] }
 * /api/reports/life:
 *   get: { summary: 'Statistics per day, week, month or year (period, count)', tags: [Planning] }
 * /api/tasks/batch:
 *   post: { summary: 'Up to 50 create, update or complete operations', tags: [Planning] }
 */
router.get(
    '/planning/context',
    handle('Failed to build the planning context', (req) =>
        planning.planningContext(req.currentUser)
    )
);

router.get(
    '/planning/daily-brief',
    handle('Failed to build the daily brief', (req) =>
        planning.dailyBrief(req.currentUser, {
            limit: int(req.query.limit) ?? 3,
        })
    )
);

router.get(
    '/planning/daily-review',
    handle('Failed to build the daily review', (req) =>
        planning.dailyReview(req.currentUser, { date: req.query.date })
    )
);

router.get(
    '/planning/weekly-review',
    handle('Failed to build the weekly review', (req) =>
        planning.weeklyReview(req.currentUser, {
            days: int(req.query.days) ?? 7,
        })
    )
);

router.get(
    '/planning/backlog-review',
    handle('Failed to build the backlog review', (req) =>
        planning.backlogReview(req.currentUser, {
            threshold: num(req.query.threshold) ?? 0.6,
        })
    )
);

router.get(
    '/planning/strategic-review',
    handle('Failed to build the strategic review', (req) =>
        planning.strategicReview(req.currentUser, {
            days: int(req.query.days) ?? 30,
        })
    )
);

router.get(
    '/planning/attention',
    handle('Failed to list tasks needing attention', (req) =>
        planning.attention(req.currentUser, {
            neglectDays: int(req.query.neglect_days),
        })
    )
);

router.get(
    '/planning/duplicates',
    handle('Failed to look for duplicates', (req) =>
        planning.findDuplicates(req.currentUser, {
            name: req.query.name,
            threshold: num(req.query.threshold),
            limit: int(req.query.limit),
        })
    )
);

router.get(
    '/reports/life',
    handle('Failed to build statistics', (req) =>
        lifeStatistics(req.currentUser, {
            period: req.query.period || 'week',
            count: req.query.count,
            neglectDays: int(req.query.neglect_days),
        })
    )
);

router.post(
    '/tasks/batch',
    handle('Failed to run the batch', (req) =>
        runBatch(
            {
                userId: req.currentUser.id,
                user: req.currentUser,
                actor: req.actor || USER_ACTOR,
            },
            req.body?.operations,
            { stopOnError: req.body?.stop_on_error === true }
        )
    )
);

module.exports = router;
