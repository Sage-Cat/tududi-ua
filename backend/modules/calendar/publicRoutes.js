'use strict';

const express = require('express');
const taskFeed = require('./taskFeed');
const limiter = require('./feedLimiter');
const { logError } = require('../../services/logService');

const router = express.Router();

const plain = (res, status, text) =>
    res
        .status(status)
        .set('Cache-Control', 'no-store')
        .type('text/plain')
        .send(text);

// GET /ics/tasks/<token>.ics - no sign-in: calendar apps cannot log in.
// Works only where the server is reachable; the app never publishes it.
// An anonymous caller sees only plain text: 404, 429, or 503 when the
// server itself fails, so subscribers retry instead of dropping the feed.
router.get('/tasks/:file', async (req, res) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
        const match = /^(.+)\.ics$/.exec(req.params.file);
        const token =
            match && taskFeed.TOKEN_PATTERN.test(match[1]) ? match[1] : null;
        const row = token ? await taskFeed.findByToken(token) : null;

        if (!row) {
            return limiter.allowUnknown()
                ? plain(res, 404, 'Not found')
                : plain(res, 429, 'Too many requests');
        }
        if (!limiter.allowToken(taskFeed.hashToken(token))) {
            return plain(res, 429, 'Too many requests');
        }

        const { body, etag } = await taskFeed.renderFor(row.user_id);
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        res.setHeader(
            'Content-Disposition',
            'inline; filename="tududi-tasks.ics"'
        );
        res.setHeader('Cache-Control', 'private, max-age=900');
        res.setHeader('ETag', etag);
        await taskFeed.touch(row);
        if (req.headers['if-none-match'] === etag) {
            return res.status(304).end();
        }
        return res.send(body);
    } catch (err) {
        logError('Task feed request failed', err);
        res.setHeader('Retry-After', '300');
        return plain(res, 503, 'Service unavailable');
    }
});

module.exports = router;
