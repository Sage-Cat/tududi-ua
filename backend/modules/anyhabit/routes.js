'use strict';

const express = require('express');
const router = express.Router();
const service = require('./service');
const view = require('./view');
const outbox = require('./outbox');
const { logError } = require('../../services/logService');

const handle =
    (fallback, fn, successStatus = 200) =>
    async (req, res) => {
        try {
            if (!req.currentUser) {
                return res
                    .status(401)
                    .json({ error: 'Authentication required' });
            }
            res.status(successStatus).json(await fn(req));
        } catch (error) {
            if (error.statusCode) {
                return res
                    .status(error.statusCode)
                    .json({ error: error.message });
            }
            logError(fallback, error);
            res.status(500).json({ error: fallback });
        }
    };

const userId = (req) => req.currentUser.id;
const sourceOf = (req) => (req.actor?.kind === 'ai' ? 'api' : 'ui');

async function writeResult(userId, row) {
    const habit = await view.getHabit(userId, row.habit_id, { live: false });
    return {
        write: view.pendingWrite(row),
        write_status: row.status,
        habit,
    };
}

router.get(
    '/anyhabit/status',
    handle('Could not read the AnyHabit status', (req) =>
        service.status(userId(req))
    )
);

router.post(
    '/anyhabit/connection',
    handle(
        'Could not connect to AnyHabit',
        (req) => service.connect(userId(req), req.body || {}),
        201
    )
);

router.delete(
    '/anyhabit/connection',
    handle('Could not disconnect AnyHabit', (req) =>
        service.disconnect(userId(req), { force: req.query.force === 'true' })
    )
);

router.post(
    '/anyhabit/sync',
    handle('Could not sync with AnyHabit', (req) =>
        service.syncNow(userId(req))
    )
);

router.get(
    '/anyhabit/habits',
    handle('Could not list habits', (req) =>
        view.listToday(userId(req), { includeNotDue: req.query.due !== 'true' })
    )
);

router.get(
    '/anyhabit/habits/:habitId',
    handle('Could not read the habit', (req) =>
        view.getHabit(userId(req), req.params.habitId)
    )
);

router.get(
    '/anyhabit/habits/:habitId/stats',
    handle('Could not read the habit statistics', (req) =>
        view.getStats(userId(req), req.params.habitId)
    )
);

router.get(
    '/anyhabit/habits/:habitId/days',
    handle('Could not read the habit days', (req) =>
        view.getDays(userId(req), req.params.habitId, {
            start: req.query.start,
            end: req.query.end,
            days: req.query.days,
        })
    )
);

router.post(
    '/anyhabit/habits/:habitId/log',
    handle(
        'Could not record the progress',
        async (req) =>
            writeResult(
                userId(req),
                await outbox.logProgress(
                    userId(req),
                    req.params.habitId,
                    req.body || {},
                    sourceOf(req)
                )
            ),
        201
    )
);

router.patch(
    '/anyhabit/habits/:habitId/log',
    handle('Could not change the record', async (req) =>
        writeResult(
            userId(req),
            await outbox.updateLog(
                userId(req),
                req.params.habitId,
                req.body || {},
                sourceOf(req)
            )
        )
    )
);

router.post(
    '/anyhabit/habits/:habitId/undo',
    handle('Could not undo the record', async (req) =>
        writeResult(
            userId(req),
            await outbox.undoLog(
                userId(req),
                req.params.habitId,
                req.body || {},
                sourceOf(req)
            )
        )
    )
);

router.post(
    '/anyhabit/habits/:habitId/mark',
    handle(
        'Could not mark the day',
        async (req) =>
            writeResult(
                userId(req),
                await outbox.markDay(
                    userId(req),
                    req.params.habitId,
                    req.body || {},
                    sourceOf(req)
                )
            ),
        201
    )
);

router.get(
    '/anyhabit/writes',
    handle('Could not list the waiting writes', async (req) => ({
        writes: (await outbox.listOpen(userId(req))).map(view.pendingWrite),
    }))
);

router.post(
    '/anyhabit/writes/:uid/retry',
    handle('Could not retry the write', async (req) =>
        view.pendingWrite(await outbox.retryNow(userId(req), req.params.uid))
    )
);

router.post(
    '/anyhabit/writes/:uid/discard',
    handle('Could not discard the write', async (req) =>
        view.pendingWrite(await outbox.discard(userId(req), req.params.uid))
    )
);

module.exports = router;
