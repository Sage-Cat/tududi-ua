'use strict';

const crypto = require('crypto');
const express = require('express');
const { Op } = require('sequelize');
const {
    AnyHabitConnection,
    AnyHabitHabit,
    AnyHabitWebhookEvent,
} = require('../../models');
const secretCipher = require('../../shared/crypto/secretCipher');
const { logError } = require('../../services/logService');
const connectionService = require('./connection');
const { anyhabitWebhookLimiter } = require('../../middleware/rateLimiter');
const mirror = require('./mirror');

const EVENT_RETENTION_DAYS = 14;
const WEBHOOK_NAME = 'Tududi';

// --- registration at AnyHabit --------------------------------------------

async function listRemote(client) {
    try {
        const { data } = await client.get('/developer/webhooks');
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

// Creates the webhook that tells tududi about changes. Returns what the
// status should say: whether it is registered, or why polling is used.
async function registerWebhook(connection, client) {
    const url = connectionService.callbackUrlFor(connection);
    if (!url) {
        await connection.update({
            webhook_id: null,
            webhook_url: null,
            webhook_secret_encrypted: null,
        });
        return { registered: false, reason: 'callback_not_configured' };
    }

    // A webhook left behind by an earlier connection would deliver twice.
    for (const hook of await listRemote(client)) {
        if (hook.url === url) {
            await client
                .delete(`/developer/webhooks/${hook.id}`)
                .catch(() => {});
        }
    }
    try {
        const { data } = await client.post('/developer/webhooks', {
            name: WEBHOOK_NAME,
            url,
            events: '*',
            is_active: true,
        });
        if (!data?.id || !data?.secret) {
            await connection.update({
                webhook_id: null,
                webhook_url: null,
                webhook_secret_encrypted: null,
            });
            return { registered: false, reason: 'registration_failed' };
        }
        await connection.update({
            webhook_id: data.id,
            webhook_url: url,
            webhook_secret_encrypted: secretCipher.encrypt(data.secret),
        });
        return { registered: true };
    } catch {
        await connection.update({
            webhook_id: null,
            webhook_url: null,
            webhook_secret_encrypted: null,
        });
        return { registered: false, reason: 'registration_failed' };
    }
}

// Run with every full sync: re-creates a webhook that was deleted or whose
// callback address changed.
async function ensureWebhook(connection, client) {
    const url = connectionService.callbackUrlFor(connection);
    if (!url) {
        if (connection.webhook_id) {
            await removeWebhook(connection, client);
        }
        return { registered: false, reason: 'callback_not_configured' };
    }
    if (connection.webhook_id && connection.webhook_url === url) {
        const hooks = await listRemote(client);
        const hook = hooks.find((h) => h.id === connection.webhook_id);
        if (hook && hook.is_active !== false) return { registered: true };
    }
    return registerWebhook(connection, client);
}

async function removeWebhook(connection, client) {
    if (connection.webhook_id) {
        await client
            .delete(`/developer/webhooks/${connection.webhook_id}`)
            .catch(() => {});
    }
    await connection.update({
        webhook_id: null,
        webhook_url: null,
        webhook_secret_encrypted: null,
    });
}

// --- receiving -------------------------------------------------------------

function signatureMatches(secret, rawBody, header) {
    if (!secret || typeof header !== 'string') return false;
    const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
    if (!match) return false;
    const expected = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest();
    return crypto.timingSafeEqual(expected, Buffer.from(match[1], 'hex'));
}

function eventIdOf(req, body, rawBody) {
    const fromHeader = req.get('x-anyhabit-event-id');
    const id =
        (typeof fromHeader === 'string' && fromHeader.trim()) ||
        (typeof body?.event_id === 'string' && body.event_id) ||
        // Older AnyHabit sends no id; the body carries a timestamp, so the
        // same delivery hashes the same and a different event does not.
        `sha256:${crypto.createHash('sha256').update(rawBody).digest('hex')}`;
    return id.slice(0, 128);
}

// Works out which habit an event is about from either payload shape.
function targetOf(data = {}) {
    const habitId = data.habit_id ?? data.habit?.id ?? null;
    const trackerId =
        data.tracker_id ?? data.tracker?.id ?? data.log?.tracker_id ?? null;
    return { habitId: habitId ? Number(habitId) : null, trackerId };
}

async function applyEvent(connection, event, data) {
    const client = connectionService.clientFor(connection);
    const { habitId, trackerId } = targetOf(data);

    if (event === 'habit.deleted' && habitId) {
        await mirror.removeHabit(connection, habitId);
        return 'removed';
    }
    let id = habitId;
    if (!id && trackerId) {
        const known = await AnyHabitHabit.findOne({
            where: { connection_id: connection.id, tracker_id: trackerId },
        });
        id = known ? known.habit_id : null;
    }
    if (id) {
        const refreshed = await mirror.refreshHabit(connection, client, id);
        if (refreshed || event === 'habit.archived') return 'habit';
    }
    // Nothing identifies a known habit (or it is new): read them all.
    await mirror.refreshAll(connection, client);
    return 'all';
}

async function receive(req, res) {
    const connection = await AnyHabitConnection.findOne({
        where: { uid: String(req.params.connectionUid || '') },
    });
    // The same answer as for a bad signature: do not reveal which ids exist
    if (!connection) {
        return res.status(401).json({ error: 'Invalid signature' });
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const secret = connectionService.webhookSecretOf(connection);
    if (!signatureMatches(secret, rawBody, req.get('x-anyhabit-signature'))) {
        return res.status(401).json({ error: 'Invalid signature' });
    }

    let body;
    try {
        body = JSON.parse(rawBody.toString('utf8'));
    } catch {
        return res.status(400).json({ error: 'Invalid body' });
    }
    const event = String(req.get('x-anyhabit-event') || body.event || '').slice(
        0,
        64
    );
    const eventId = eventIdOf(req, body, rawBody);

    const [row, created] = await AnyHabitWebhookEvent.findOrCreate({
        where: { connection_id: connection.id, event_id: eventId },
        defaults: { event, received_at: new Date() },
    });
    if (!created) {
        return res.status(200).json({ ok: true, duplicate: true });
    }

    try {
        await connection.update({ last_webhook_at: new Date() });
        const applied = await applyEvent(connection, event, body.data || {});
        return res.status(200).json({ ok: true, refreshed: applied });
    } catch (error) {
        // Forget the event so AnyHabit's retry is processed, and say so.
        await row.destroy().catch(() => {});
        logError('AnyHabit webhook could not be applied', error);
        return res.status(500).json({ error: 'Could not apply the event' });
    }
}

// Mounted in app.js before the JSON parser: the signature covers the raw bytes.
function webhookHandler() {
    const raw = express.raw({ type: '*/*', limit: '1mb' });
    return [
        anyhabitWebhookLimiter,
        (req, res, next) => {
            raw(req, res, (err) => {
                if (err) return next(err);
                receive(req, res).catch(next);
            });
        },
    ];
}

async function pruneEvents() {
    const cutoff = new Date(
        Date.now() - EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000
    );
    return AnyHabitWebhookEvent.destroy({
        where: { received_at: { [Op.lt]: cutoff } },
    });
}

module.exports = {
    registerWebhook,
    ensureWebhook,
    removeWebhook,
    webhookHandler,
    pruneEvents,
    signatureMatches,
    targetOf,
};
