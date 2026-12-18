'use strict';

const express = require('express');
const router = express.Router();
const agenda = require('./service');
const weekly = require('./weekly');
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

/**
 * @swagger
 * /api/agenda:
 *   get:
 *     summary: Tasks, habits, calendar events, free slots, deadlines and conflicts of one day
 *     description: Read-only. Tasks, habits and events stay separate, with their own counts. An unreachable AnyHabit or calendar shows up under sources, not as an error.
 *     tags: [Planning]
 *     parameters:
 *       - { in: query, name: date, schema: { type: string, format: date }, description: 'YYYY-MM-DD, default today in the user timezone' }
 * /api/agenda/weekly-review:
 *   get:
 *     summary: Habits (from AnyHabit data and native check-ins) and calendar busy hours over the last days, apart from task completion
 *     tags: [Planning]
 *     parameters:
 *       - { in: query, name: days, schema: { type: integer, minimum: 1, maximum: 90 } }
 *       - { in: query, name: date, schema: { type: string, format: date }, description: 'Last day of the window, default today' }
 */
router.get(
    '/agenda',
    handle('Failed to build the agenda', (req) =>
        agenda.getAgenda(req.currentUser, { date: req.query.date })
    )
);

router.get(
    '/agenda/weekly-review',
    handle('Failed to build the weekly life review', (req) =>
        weekly.weeklyLifeReview(req.currentUser, {
            days: req.query.days,
            date: req.query.date,
        })
    )
);

module.exports = router;
