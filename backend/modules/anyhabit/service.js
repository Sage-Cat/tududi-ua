'use strict';

const { URL } = require('url');
const {
    AnyHabitConnection,
    AnyHabitHabit,
    AnyHabitOutbox,
} = require('../../models');
const secretCipher = require('../../shared/crypto/secretCipher');
const { ValidationError, ConflictError } = require('../../shared/errors');
const { Op } = require('sequelize');
const {
    AnyHabitClient,
    AnyHabitError,
    assertAllowedBaseUrl,
} = require('./client');
const connectionService = require('./connection');
const mirror = require('./mirror');
const webhooks = require('./webhooks');
const outbox = require('./outbox');

const MAX_TOKEN_LENGTH = 500;

function cleanBrowserUrl(value) {
    const text = String(value || '').trim();
    if (!text) return null;
    try {
        const parsed = new URL(text);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
        if (parsed.username || parsed.password) throw new Error();
        parsed.search = '';
        parsed.hash = '';
        return parsed.toString().replace(/\/+$/, '').slice(0, 500);
    } catch {
        throw new ValidationError('The browser address must be http(s)://...');
    }
}

function defaults() {
    return {
        base_url: process.env.ANYHABIT_BASE_URL || null,
        browser_url: process.env.ANYHABIT_BROWSER_URL || null,
        webhook_available: !!connectionService.callbackBaseUrl(),
    };
}

async function status(userId) {
    const connection = await connectionService.findConnection(userId);
    if (!connection) return { connected: false, defaults: defaults() };
    const [pending, failed, habits] = await Promise.all([
        AnyHabitOutbox.count({
            where: { user_id: userId, status: 'pending' },
        }),
        AnyHabitOutbox.count({ where: { user_id: userId, status: 'failed' } }),
        AnyHabitHabit.count({
            where: { user_id: userId, archived_at: null },
        }),
    ]);
    let webhookReason = null;
    if (!connection.webhook_id) {
        webhookReason = connectionService.callbackBaseUrl()
            ? 'registration_failed'
            : 'callback_not_configured';
    }
    return {
        connected: true,
        base_url: connection.base_url,
        browser_url: connection.browser_url || defaults().browser_url,
        status: connection.status,
        remote_version: connection.remote_version,
        last_sync_at: connection.last_sync_at,
        last_error: connection.last_error,
        last_error_at: connection.last_error_at,
        webhook: {
            mode: connection.webhook_id ? 'webhook' : 'polling',
            registered: !!connection.webhook_id,
            reason: webhookReason,
            last_event_at: connection.last_webhook_at,
        },
        pending_writes: pending,
        failed_writes: failed,
        habits_count: habits,
        defaults: defaults(),
    };
}

function explain(error) {
    if (error instanceof AnyHabitError) {
        return new ValidationError(error.message);
    }
    return error;
}

async function connect(userId, input = {}) {
    const token = String(input.token || '').trim();
    if (!token || token.length > MAX_TOKEN_LENGTH) {
        throw new ValidationError('An AnyHabit access token is required');
    }
    const baseUrl = await assertAllowedBaseUrl(
        input.base_url || process.env.ANYHABIT_BASE_URL
    );
    const browserUrl = cleanBrowserUrl(input.browser_url);

    const client = new AnyHabitClient({ baseUrl, token });
    let version = null;
    try {
        const health = await new AnyHabitClient({ baseUrl }).get('/health');
        version = health.data?.version || null;
        // An authenticated read proves the token, not just the address
        await client.get('/cultivation/habits');
    } catch (error) {
        throw explain(error);
    }

    let connection = await connectionService.findConnection(userId);
    if (connection && connection.base_url !== baseUrl) {
        const open = await AnyHabitOutbox.count({
            where: { connection_id: connection.id, status: 'pending' },
        });
        if (open > 0) {
            throw new ConflictError(
                'Writes to the previous AnyHabit are still waiting. Let them finish or discard them first.'
            );
        }
        await disconnect(userId, { force: true });
        connection = null;
    }

    const values = {
        base_url: baseUrl,
        browser_url: browserUrl,
        token_encrypted: secretCipher.encrypt(token),
        remote_version: version,
        status: 'ok',
        last_error: null,
        last_error_at: null,
    };
    if (connection) {
        await connection.update(values);
    } else {
        connection = await AnyHabitConnection.create({
            ...values,
            user_id: userId,
        });
    }

    await webhooks.registerWebhook(connection, client);
    try {
        await mirror.syncConnection(connection, { reason: 'connect' });
    } catch {
        // the connection exists; the status carries the error
    }
    await outbox.processConnection(connection).catch(() => {});
    return status(userId);
}

async function disconnect(userId, { force = false } = {}) {
    const connection = await connectionService.findConnection(userId);
    if (!connection) return { connected: false };
    const open = await AnyHabitOutbox.count({
        where: {
            connection_id: connection.id,
            status: { [Op.in]: ['pending'] },
        },
    });
    if (open > 0 && !force) {
        throw new ConflictError(
            `${open} write(s) to AnyHabit are still waiting. Wait for them or discard them first.`
        );
    }
    try {
        await webhooks.removeWebhook(
            connection,
            connectionService.clientFor(connection)
        );
    } catch {
        // best effort: the remote webhook may already be gone
    }
    await AnyHabitOutbox.destroy({ where: { connection_id: connection.id } });
    await AnyHabitHabit.destroy({ where: { connection_id: connection.id } });
    await connection.destroy();
    return { connected: false };
}

// Sends what is waiting, then reads everything from AnyHabit.
async function syncNow(userId) {
    const connection = await connectionService.requireConnection(userId);
    await outbox.processConnection(connection).catch(() => {});
    const result = await mirror.syncConnection(connection, {
        reason: 'manual',
    });
    return { ...result, status: await status(userId) };
}

// The scheduled run: every connection, one at a time.
async function syncAll() {
    const { logError } = require('../../services/logService');
    const connections = await AnyHabitConnection.findAll();
    for (const connection of connections) {
        try {
            await outbox.processConnection(connection).catch(() => {});
            await mirror.syncConnection(connection, { reason: 'poll' });
        } catch (error) {
            logError('AnyHabit sync failed', error);
        }
    }
    await webhooks.pruneEvents().catch(() => {});
    await outbox.prune().catch(() => {});
    return connections.length;
}

module.exports = { status, connect, disconnect, syncNow, syncAll, defaults };
