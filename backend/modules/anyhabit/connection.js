'use strict';

const { AnyHabitConnection } = require('../../models');
const secretCipher = require('../../shared/crypto/secretCipher');
const { AnyHabitClient } = require('./client');
const { NotFoundError, ValidationError } = require('../../shared/errors');

async function findConnection(userId) {
    return AnyHabitConnection.findOne({ where: { user_id: userId } });
}

async function requireConnection(userId) {
    const connection = await findConnection(userId);
    if (!connection) {
        throw new NotFoundError('AnyHabit is not connected');
    }
    return connection;
}

function clientFor(connection) {
    return new AnyHabitClient({
        baseUrl: connection.base_url,
        token: secretCipher.decrypt(connection.token_encrypted),
    });
}

function webhookSecretOf(connection) {
    return connection.webhook_secret_encrypted
        ? secretCipher.decrypt(connection.webhook_secret_encrypted)
        : null;
}

// Environment (read at call time so tests and deployments can change it).
function callbackBaseUrl() {
    const value = (process.env.ANYHABIT_CALLBACK_BASE_URL || '').trim();
    return value ? value.replace(/\/+$/, '') : null;
}

function callbackUrlFor(connection) {
    const base = callbackBaseUrl();
    return base
        ? `${base}/api/integrations/anyhabit/webhook/${connection.uid}`
        : null;
}

async function recordFailure(connection, error) {
    await connection.update({
        status: 'error',
        last_error: String(error.message || error).slice(0, 500),
        last_error_at: new Date(),
    });
}

async function recordSuccess(connection) {
    await connection.update({
        status: 'ok',
        last_error: null,
        last_sync_at: new Date(),
    });
}

// A habit id from a URL or a tool call; anything else is the caller's mistake.
function parseHabitId(value) {
    const text = String(value ?? '');
    const id = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
        throw new ValidationError('Invalid habit id');
    }
    return id;
}

module.exports = {
    parseHabitId,
    findConnection,
    requireConnection,
    clientFor,
    webhookSecretOf,
    callbackBaseUrl,
    callbackUrlFor,
    recordFailure,
    recordSuccess,
};
