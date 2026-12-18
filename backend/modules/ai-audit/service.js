'use strict';

const { Op } = require('sequelize');
const { AiAuditLog, OAuthClient } = require('../../models');
const { logError } = require('../../services/logService');

const MAX_STRING = 500;
const MAX_ITEMS = 50;
const SECRET_KEY = /pass(word)?|secret|token|api[_-]?key|authorization/i;

// A copy of the client's arguments that is safe and small enough to keep:
// secrets masked, long strings cut, long lists shortened.
function sanitize(value, depth = 0) {
    if (value === null || value === undefined) return value ?? null;
    if (typeof value === 'string') {
        return value.length > MAX_STRING
            ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)`
            : value;
    }
    if (typeof value !== 'object') return value;
    if (depth > 4) return '[nested]';
    if (Array.isArray(value)) {
        const items = value
            .slice(0, MAX_ITEMS)
            .map((v) => sanitize(v, depth + 1));
        if (value.length > MAX_ITEMS)
            items.push(`… ${value.length - MAX_ITEMS} more`);
        return items;
    }
    const out = {};
    for (const [key, v] of Object.entries(value)) {
        out[key] = SECRET_KEY.test(key) ? '[hidden]' : sanitize(v, depth + 1);
    }
    return out;
}

const clientNames = new Map();

async function resolveClientName(actor) {
    if (actor.client_name || actor.credential_type !== 'oauth') {
        return actor.client_name || null;
    }
    const clientId = actor.oauth_client_id;
    if (!clientId) return null;
    if (!clientNames.has(clientId)) {
        const client = await OAuthClient.findOne({
            where: { client_id: clientId },
        });
        clientNames.set(clientId, client?.metadata?.client_name || clientId);
    }
    return clientNames.get(clientId);
}

// Never throws: losing an audit row must not undo the change it describes,
// so a failure is logged loudly instead.
async function record(userId, actor, entry) {
    try {
        return await AiAuditLog.create({
            user_id: userId,
            channel: actor.channel || 'api',
            credential_type: actor.credential_type || null,
            credential_id: actor.credential_id || null,
            client_name: await resolveClientName(actor),
            operation: String(entry.operation).slice(0, 255),
            outcome: entry.outcome,
            target_type: entry.target_type || null,
            target_uid: entry.target_uid
                ? String(entry.target_uid).slice(0, 255)
                : null,
            request:
                entry.request === undefined ? null : sanitize(entry.request),
            message: entry.message
                ? String(entry.message).slice(0, 2000)
                : null,
        });
    } catch (error) {
        logError('AI audit log write failed:', error);
        return null;
    }
}

async function list(
    userId,
    { limit = 50, offset = 0, since, outcome, client } = {}
) {
    const where = { user_id: userId };
    if (since) {
        const from = new Date(since);
        if (Number.isNaN(from.getTime())) {
            const error = new Error('since must be an ISO 8601 date-time');
            error.statusCode = 400;
            throw error;
        }
        where.created_at = { [Op.gte]: from };
    }
    if (outcome) where.outcome = outcome;
    if (client) where.client_name = client;
    const rows = await AiAuditLog.findAll({
        where,
        order: [
            ['created_at', 'DESC'],
            ['id', 'DESC'],
        ],
        limit: Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500),
        offset: Math.max(parseInt(offset, 10) || 0, 0),
    });
    return rows.map((r) => r.toJSON());
}

module.exports = { sanitize, record, list };
