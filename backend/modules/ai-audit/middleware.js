'use strict';

const { actorFromRequest, isAi } = require('./actor');
const auditService = require('./service');

// What an AI client may change through the REST API. Everything else
// (profile, API keys, backups, admin, imports...) stays read-only for it, and
// it never deletes: it can cancel or archive instead.
const AI_WRITABLE_PREFIXES = [
    '/task',
    '/tasks',
    '/comment',
    '/project',
    '/projects',
    '/area',
    '/areas',
    '/goal',
    '/goals',
    '/inbox',
    '/note',
    '/notes',
    '/tag',
    '/tags',
    '/views',
    '/daily-plan',
    '/calendar/schedule',
    '/priority',
    '/planning',
    '/mcp',
    '/anyhabit',
];

// Sub-paths under the writable prefixes that would expose data publicly.
const AI_DENIED_PATTERNS = [
    /\/public-share(\/|$)/,
    // Pointing the connection elsewhere or giving up queued writes is the
    // user's call.
    // Express matches routes without regard to case, so this must too
    /^\/anyhabit\/(connection|writes)(\/|$)/i,
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const aiMayDelete = () =>
    (process.env.TUDUDI_AI_ALLOW_DELETE || '').toLowerCase() === 'true';

function isWritablePath(path) {
    return AI_WRITABLE_PREFIXES.some(
        (prefix) => path === prefix || path.startsWith(`${prefix}/`)
    );
}

// Reason an AI client may not send this request, or null.
function aiRestDenial(method, path) {
    if (READ_METHODS.has(method)) return null;
    if (method === 'DELETE' && !aiMayDelete()) {
        return 'AI clients cannot delete; cancel or archive instead, or ask the user.';
    }
    if (AI_DENIED_PATTERNS.some((pattern) => pattern.test(path))) {
        return 'AI clients cannot publish or change public links; ask the user.';
    }
    if (!isWritablePath(path)) {
        return 'AI clients can only change tasks, projects, areas, goals, notes, tags, the inbox, views and priority settings.';
    }
    return null;
}

const targetFromPath = (path) => {
    const match = path.match(/^\/([a-z-]+)\/([A-Za-z0-9_-]+)/);
    return match ? { target_type: match[1], target_uid: match[2] } : {};
};

// Mounted after requireAuth: sets req.actor, refuses what an AI client may
// not do over REST, and audits every AI write. MCP requests are audited per
// tool call instead (modules/mcp), so the endpoint itself is skipped here.
function aiActorMiddleware(req, res, next) {
    if (!req.currentUser) return next();
    // The API is mounted at /api and /api/v1, so a versioned request passes
    // here twice: check and audit it once, without the version segment.
    if (req.actor) return next();
    req.actor = actorFromRequest(req);
    if (!isAi(req.actor) || READ_METHODS.has(req.method)) return next();

    const path = req.path.replace(/^\/v\d+(?=\/)/, '');
    if (path === '/mcp' || path.startsWith('/mcp/')) return next();

    const operation = `${req.method} ${path}`;
    const denial = aiRestDenial(req.method, path);
    if (denial) {
        auditService.record(req.currentUser.id, req.actor, {
            operation,
            outcome: 'denied',
            request: req.body,
            message: denial,
            ...targetFromPath(path),
        });
        return res.status(403).json({ error: denial });
    }

    res.on('finish', () => {
        auditService.record(req.currentUser.id, req.actor, {
            operation,
            outcome:
                res.statusCode < 400
                    ? 'ok'
                    : res.statusCode === 403
                      ? 'denied'
                      : 'error',
            request: req.body,
            message: `HTTP ${res.statusCode}`,
            ...targetFromPath(path),
        });
    });
    return next();
}

module.exports = {
    AI_WRITABLE_PREFIXES,
    aiMayDelete,
    aiRestDenial,
    aiActorMiddleware,
};
