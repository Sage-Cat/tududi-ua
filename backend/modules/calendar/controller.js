'use strict';

const calendarService = require('./service');
const taskFeed = require('./taskFeed');
const { logError } = require('../../services/logService');
const { UnauthorizedError } = require('../../shared/errors');

function requireUser(req) {
    if (!req.currentUser) {
        throw new UnauthorizedError('Authentication required');
    }
    return req.currentUser;
}

// TUDUDI_ICS_PUBLIC_BASE_URL (an http(s) origin, no path) is the address
// calendar apps outside the server's own network use, e.g. a Funnel URL.
// Anything else is ignored and the address of the current request is used.
function feedOrigin(req) {
    const configured = process.env.TUDUDI_ICS_PUBLIC_BASE_URL;
    if (configured) {
        try {
            const url = new URL(configured.trim());
            if (
                ['http:', 'https:'].includes(url.protocol) &&
                url.pathname === '/' &&
                !url.search &&
                !url.hash &&
                !url.username
            ) {
                return url.origin;
            }
        } catch {
            // fall through
        }
        logError(
            'TUDUDI_ICS_PUBLIC_BASE_URL is not an http(s) origin; ignored'
        );
    }
    return `${req.protocol}://${req.get('host')}`;
}

const handler = (fn) => async (req, res, next) => {
    try {
        const user = requireUser(req);
        const result = await fn(user, req, res);
        if (result !== undefined) res.json(result);
    } catch (err) {
        next(err);
    }
};

const refreshOption = (req) => ({ refresh: req.query.refresh === '1' });

module.exports = {
    status: handler((user) => calendarService.getStatus(user)),

    events: handler((user, req) =>
        calendarService.getEvents(
            user,
            req.query.start,
            req.query.end,
            refreshOption(req)
        )
    ),

    availability: handler((user, req) =>
        calendarService.getAvailability(user, req.query.date, {
            ...refreshOption(req),
            from: req.query.from,
            minMinutes: req.query.min_minutes,
        })
    ),

    conflicts: handler((user, req) =>
        calendarService.getConflicts(
            user,
            req.query.start,
            req.query.end,
            refreshOption(req)
        )
    ),

    schedule: handler(async (user, req, res) => {
        res.status(201);
        return calendarService.scheduleTask(user, req.body);
    }),

    taskFeed: handler((user) => taskFeed.getSettings(user.id)),

    rotateTaskFeed: handler(async (user, req, res) => {
        const result = await taskFeed.rotate(user.id);
        res.status(201);
        return {
            ...result,
            url: `${feedOrigin(req)}${result.path}`,
        };
    }),

    updateTaskFeed: handler((user, req) =>
        taskFeed.updateSettings(user.id, req.body)
    ),

    revokeTaskFeed: handler(async (user, req, res) => {
        await taskFeed.revoke(user.id);
        res.status(204).end();
    }),
};
