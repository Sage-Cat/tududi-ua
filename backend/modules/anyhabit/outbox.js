'use strict';

const { Op } = require('sequelize');
const {
    AnyHabitConnection,
    AnyHabitHabit,
    AnyHabitOutbox,
} = require('../../models');
const {
    ValidationError,
    NotFoundError,
    ConflictError,
} = require('../../shared/errors');
const { logError } = require('../../services/logService');
const { AnyHabitError } = require('./client');
const connectionService = require('./connection');
const mirror = require('./mirror');

// Every write to AnyHabit goes through this queue: it is stored first, sent
// at once, and sent again with the same Idempotency-Key until AnyHabit
// confirms. A write is never dropped; it ends done, cancelled (undone before
// it was sent), or failed (AnyHabit refused it) and then waits for the user.

const BACKOFF_SECONDS = [10, 60, 300, 1800, 7200, 21600];
const LOCK_TIMEOUT_MS = 2 * 60 * 1000;
// A new row is left for the inline attempt; the scheduler sees it only if
// that attempt never happened (process died).
const FIRST_ATTEMPT_GRACE_MS = 30 * 1000;
const RETENTION_DAYS = 7;
const MAX_AMOUNT = 1e6;
const MARK_STATUSES = ['exception', 'fail', 'clear'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const SOURCES = new Set(['ui', 'api', 'mcp']);

function backoffFor(attempts) {
    const seconds =
        BACKOFF_SECONDS[Math.min(attempts, BACKOFF_SECONDS.length) - 1] ??
        BACKOFF_SECONDS[0];
    return seconds * 1000;
}

// --- validation and enqueue ----------------------------------------------

async function loadHabit(userId, habitId) {
    const habit = await AnyHabitHabit.findOne({
        where: {
            user_id: userId,
            habit_id: connectionService.parseHabitId(habitId),
        },
    });
    if (!habit) throw new NotFoundError('Habit not found');
    if (habit.archived_at) {
        throw new ConflictError('This habit is archived in AnyHabit');
    }
    return habit;
}

function requireLoggable(habit) {
    if (habit.kind === 'quit') {
        throw new ValidationError(
            'Progress cannot be logged on a quit habit here: a record there means a relapse. Mark the day instead, or record the relapse in AnyHabit.'
        );
    }
    if (habit.kind === 'sleep' || !habit.tracker_id) {
        throw new ValidationError(
            'This habit has no tracker to log progress on. Mark the day instead.'
        );
    }
}

function cleanNote(note) {
    if (note === undefined || note === null) return '';
    const text = String(note).trim();
    if (text.length > 500) {
        throw new ValidationError('The note is too long (500 characters)');
    }
    return text;
}

function cleanAmount(value, { defaultValue } = {}) {
    const amount =
        value === undefined || value === null || value === ''
            ? defaultValue
            : Number(value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
        throw new ValidationError('Amount must be a positive number');
    }
    return amount;
}

function cleanSource(source) {
    return SOURCES.has(source) ? source : 'api';
}

async function create(connection, habit, fields) {
    return AnyHabitOutbox.create({
        user_id: connection.user_id,
        connection_id: connection.id,
        habit_id: habit.habit_id,
        tracker_id: habit.tracker_id,
        next_attempt_at: new Date(Date.now() + FIRST_ATTEMPT_GRACE_MS),
        ...fields,
    });
}

// Sends the new row (and anything of the same habit that precedes it) now.
async function sendNow(connection, row) {
    try {
        await processConnection(connection, {
            habitId: row.habit_id,
            forceUid: row.uid,
        });
    } catch (error) {
        logError('AnyHabit outbox attempt failed', error);
    }
    return AnyHabitOutbox.findByPk(row.id);
}

async function logProgress(userId, habitId, input = {}, source = 'ui') {
    const connection = await connectionService.requireConnection(userId);
    const habit = await loadHabit(userId, habitId);
    requireLoggable(habit);
    const amount = cleanAmount(input.amount, { defaultValue: 1 });
    const note = cleanNote(input.note);
    let timestamp = new Date();
    if (input.timestamp) {
        timestamp = new Date(input.timestamp);
        if (Number.isNaN(timestamp.getTime()) || timestamp > new Date()) {
            throw new ValidationError('Invalid time of the record');
        }
    }
    const row = await create(connection, habit, {
        kind: 'log',
        source: cleanSource(source),
        payload: {
            amount,
            note,
            // Fixed now, so a retry after midnight lands on the same day
            timestamp: timestamp.toISOString(),
            date: habit.today_date,
        },
    });
    return sendNow(connection, row);
}

// A log made here that has not been undone yet, newest first.
async function undoableLogs(userId, habitId) {
    const rows = await AnyHabitOutbox.findAll({
        where: {
            user_id: userId,
            habit_id: Number(habitId),
            status: { [Op.in]: ['pending', 'done'] },
            kind: { [Op.in]: ['log', 'undo_log'] },
        },
        order: [['id', 'DESC']],
        limit: 100,
    });
    const undone = new Set(
        rows.filter((r) => r.kind === 'undo_log').map((r) => r.target_uid)
    );
    return rows.filter((r) => r.kind === 'log' && !undone.has(r.uid));
}

async function undoLog(userId, habitId, input = {}, source = 'ui') {
    const connection = await connectionService.requireConnection(userId);
    const habit = await loadHabit(userId, habitId);
    requireLoggable(habit);

    let targetUid = null;
    let logId = null;
    if (input.log_uid) {
        const target = await AnyHabitOutbox.findOne({
            where: {
                uid: String(input.log_uid),
                user_id: userId,
                habit_id: habit.habit_id,
                kind: 'log',
            },
        });
        if (!target) throw new NotFoundError('Log not found');
        const open = await undoableLogs(userId, habit.habit_id);
        if (!open.some((r) => r.uid === target.uid)) {
            throw new ConflictError('That record is already undone');
        }
        targetUid = target.uid;
    } else if (input.log_id !== undefined && input.log_id !== null) {
        logId = Number(input.log_id);
        if (!Number.isInteger(logId) || logId <= 0) {
            throw new ValidationError('Invalid log id');
        }
    } else {
        const day = input.date ? String(input.date) : habit.today_date;
        if (input.date && !DATE_PATTERN.test(day)) {
            throw new ValidationError('Date must be YYYY-MM-DD');
        }
        const open = await undoableLogs(userId, habit.habit_id);
        const latest = open.find((r) => (r.payload.date || null) === day);
        if (!latest) {
            throw new NotFoundError(
                `Nothing made here for ${day || 'today'} to undo. Pass log_id for a record made in AnyHabit.`
            );
        }
        targetUid = latest.uid;
    }

    // A record that never left tududi is simply withdrawn
    if (targetUid) {
        const target = await AnyHabitOutbox.findOne({
            where: { uid: targetUid },
        });
        if (target.status === 'pending' && (await cancelIfUnsent(target))) {
            return create(connection, habit, {
                kind: 'undo_log',
                source: cleanSource(source),
                target_uid: targetUid,
                payload: {},
                status: 'cancelled',
                completed_at: new Date(),
            });
        }
    }
    const row = await create(connection, habit, {
        kind: 'undo_log',
        source: cleanSource(source),
        target_uid: targetUid,
        payload: logId ? { log_id: logId } : {},
    });
    return sendNow(connection, row);
}

async function updateLog(userId, habitId, input = {}, source = 'ui') {
    const connection = await connectionService.requireConnection(userId);
    const habit = await loadHabit(userId, habitId);
    requireLoggable(habit);
    const amount = cleanAmount(input.amount);
    let targetUid = null;
    let logId = null;
    if (input.log_uid) {
        const open = await undoableLogs(userId, habit.habit_id);
        const target = open.find((r) => r.uid === String(input.log_uid));
        if (!target) throw new NotFoundError('Log not found');
        targetUid = target.uid;
    } else {
        logId = Number(input.log_id);
        if (!Number.isInteger(logId) || logId <= 0) {
            throw new ValidationError('Pass log_uid or log_id');
        }
    }
    const row = await create(connection, habit, {
        kind: 'update_log',
        source: cleanSource(source),
        target_uid: targetUid,
        payload: { amount, ...(logId ? { log_id: logId } : {}) },
    });
    return sendNow(connection, row);
}

async function markDay(userId, habitId, input = {}, source = 'ui') {
    const connection = await connectionService.requireConnection(userId);
    const habit = await loadHabit(userId, habitId);
    const status = String(input.status || '');
    if (!MARK_STATUSES.includes(status)) {
        throw new ValidationError(
            `Status must be one of: ${MARK_STATUSES.join(', ')}`
        );
    }
    const date = String(input.date || habit.today_date || '');
    if (!DATE_PATTERN.test(date)) {
        throw new ValidationError('Date must be YYYY-MM-DD');
    }
    const reason = String(input.reason || '').trim();
    if (status !== 'clear' && !reason) {
        throw new ValidationError('A reason is required');
    }
    if (reason.length > 500) {
        throw new ValidationError('The reason is too long (500 characters)');
    }
    const row = await create(connection, habit, {
        kind: 'mark',
        source: cleanSource(source),
        payload: { date, status, reason },
    });
    return sendNow(connection, row);
}

// --- sending ----------------------------------------------------------------

async function claim(row) {
    const staleBefore = new Date(Date.now() - LOCK_TIMEOUT_MS);
    const [count] = await AnyHabitOutbox.update(
        { locked_at: new Date() },
        {
            where: {
                id: row.id,
                status: 'pending',
                [Op.or]: [
                    { locked_at: null },
                    { locked_at: { [Op.lt]: staleBefore } },
                ],
            },
        }
    );
    return count === 1;
}

async function release(row, values) {
    await row.update({ ...values, locked_at: null });
}

// Cancels a write that was never sent. False when it is in flight, done, or
// was tried (an answer may have been lost on the way back, so it may exist).
async function cancelIfUnsent(target) {
    const staleBefore = new Date(Date.now() - LOCK_TIMEOUT_MS);
    const [count] = await AnyHabitOutbox.update(
        { status: 'cancelled', completed_at: new Date(), last_error: null },
        {
            where: {
                id: target.id,
                status: 'pending',
                attempts: 0,
                [Op.or]: [
                    { locked_at: null },
                    { locked_at: { [Op.lt]: staleBefore } },
                ],
            },
        }
    );
    return count === 1;
}

// The id of the remote record an undo or an edit refers to.
// Returns { logId } when known, { wait: true } when the original is still
// being sent, { skip: 'reason' } when there is nothing left to do.
async function resolveLogTarget(row) {
    if (row.payload.log_id) return { logId: row.payload.log_id };
    const target = await AnyHabitOutbox.findOne({
        where: { uid: row.target_uid },
    });
    if (!target) {
        return {
            fail: 'The original write is no longer kept, so the record cannot be found. Remove it in AnyHabit.',
        };
    }
    if (target.status === 'done' && target.remote_log_id) {
        return { logId: target.remote_log_id };
    }
    if (target.status === 'done') {
        // Sent, but AnyHabit never told us the id: it may still be there
        return {
            fail: 'AnyHabit did not return the id of that record, so it cannot be changed from here. Remove it in AnyHabit.',
        };
    }
    if (target.status === 'pending') {
        if (row.kind === 'undo_log' && (await cancelIfUnsent(target))) {
            return { skip: 'cancelled before it was sent' };
        }
        return { wait: true };
    }
    return { skip: `original is ${target.status}` };
}

async function execute(row, client) {
    const headers = { 'Idempotency-Key': row.uid };
    switch (row.kind) {
        case 'log': {
            const { amount, note, timestamp } = row.payload;
            const { data } = await client.post(
                `/trackers/${row.tracker_id}/logs/`,
                { amount, note, timestamp },
                { headers }
            );
            return { remote_log_id: data?.id ?? null };
        }
        case 'undo_log': {
            const target = await resolveLogTarget(row);
            if (target.wait || target.skip || target.fail) return target;
            try {
                await client.delete(
                    `/trackers/${row.tracker_id}/logs/${target.logId}`,
                    { headers }
                );
            } catch (error) {
                // Already gone is what an undo wants
                if (!(error instanceof AnyHabitError) || error.status !== 404) {
                    throw error;
                }
            }
            return { remote_log_id: target.logId };
        }
        case 'update_log': {
            const target = await resolveLogTarget(row);
            if (target.wait || target.skip || target.fail) return target;
            await client.patch(
                `/trackers/${row.tracker_id}/logs/${target.logId}`,
                { amount: row.payload.amount },
                { headers }
            );
            return { remote_log_id: target.logId };
        }
        case 'mark': {
            const { date, status, reason } = row.payload;
            await client.post(
                `/cultivation/habits/${row.habit_id}/marks`,
                { date, status, reason },
                { headers }
            );
            return {};
        }
        default:
            throw new AnyHabitError(`Unknown write kind ${row.kind}`, {
                retryable: false,
            });
    }
}

async function afterSuccess(connection, client, row) {
    try {
        await mirror.refreshHabit(connection, client, row.habit_id);
        await connectionService.recordSuccess(connection);
    } catch {
        // The write is confirmed; the next sync brings the mirror up to date.
    }
}

// Sends one claimed row. Returns 'done', 'cancelled', 'wait', 'retry' or 'failed'.
async function attempt(connection, client, row) {
    const attempts = row.attempts + 1;
    try {
        const outcome = await execute(row, client);
        if (outcome.wait) {
            await release(row, {
                next_attempt_at: new Date(Date.now() + 5000),
            });
            return 'wait';
        }
        if (outcome.fail) {
            await release(row, {
                status: 'failed',
                attempts,
                last_error: outcome.fail,
                completed_at: new Date(),
            });
            return 'failed';
        }
        if (outcome.skip) {
            await release(row, {
                status: 'cancelled',
                completed_at: new Date(),
                last_error: null,
            });
            return 'cancelled';
        }
        await release(row, {
            status: 'done',
            attempts,
            completed_at: new Date(),
            last_error: null,
            ...(row.kind === 'log' && outcome.remote_log_id
                ? { remote_log_id: outcome.remote_log_id }
                : {}),
        });
        await afterSuccess(connection, client, row);
        return 'done';
    } catch (error) {
        const message = String(error.message || error).slice(0, 500);
        const retryable = !(error instanceof AnyHabitError) || error.retryable;
        if (error instanceof AnyHabitError && error.kind === 'auth') {
            await connectionService.recordFailure(connection, error);
            await release(row, {
                attempts,
                last_error: message,
                next_attempt_at: new Date(Date.now() + backoffFor(attempts)),
            });
            return 'retry';
        }
        if (!retryable) {
            await release(row, {
                status: 'failed',
                attempts,
                last_error: message,
                completed_at: new Date(),
            });
            return 'failed';
        }
        await release(row, {
            attempts,
            last_error: message,
            next_attempt_at: new Date(Date.now() + backoffFor(attempts)),
        });
        return 'retry';
    }
}

// Sends what is due for one connection, habit by habit in creation order. A
// habit whose earlier write is waiting blocks its later ones, so an undo
// never overtakes the record it undoes.
async function processConnection(
    connection,
    { habitId = null, forceUid = null } = {}
) {
    const staleBefore = new Date(Date.now() - LOCK_TIMEOUT_MS);
    const where = { connection_id: connection.id, status: 'pending' };
    if (habitId) where.habit_id = habitId;
    const rows = await AnyHabitOutbox.findAll({
        where,
        order: [['id', 'ASC']],
    });
    if (rows.length === 0) return { sent: 0 };

    const client = connectionService.clientFor(connection);
    const blocked = new Set();
    let sent = 0;
    const now = new Date();
    for (const row of rows) {
        if (blocked.has(row.habit_id)) continue;
        const inFlight = row.locked_at && row.locked_at > staleBefore;
        const due = row.uid === forceUid || row.next_attempt_at <= now;
        if (inFlight || !due || !(await claim(row))) {
            blocked.add(row.habit_id);
            continue;
        }
        const fresh = await AnyHabitOutbox.findByPk(row.id);
        const outcome = await attempt(connection, client, fresh);
        if (outcome === 'done' || outcome === 'cancelled') sent += 1;
        if (outcome === 'retry' || outcome === 'wait') {
            blocked.add(row.habit_id);
        }
    }
    return { sent };
}

async function processAllDue() {
    const connections = await AnyHabitConnection.findAll();
    let sent = 0;
    for (const connection of connections) {
        try {
            sent += (await processConnection(connection)).sent;
        } catch (error) {
            logError('AnyHabit outbox run failed', error);
        }
    }
    return sent;
}

async function prune() {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 3600 * 1000);
    return AnyHabitOutbox.destroy({
        where: {
            status: { [Op.in]: ['done', 'cancelled'] },
            completed_at: { [Op.lt]: cutoff },
        },
    });
}

// --- the user's view of the queue -----------------------------------------

async function listOpen(userId) {
    return AnyHabitOutbox.findAll({
        where: {
            user_id: userId,
            status: { [Op.in]: ['pending', 'failed'] },
        },
        order: [['id', 'ASC']],
    });
}

async function findOwn(userId, uid) {
    const row = await AnyHabitOutbox.findOne({
        where: { uid: String(uid), user_id: userId },
    });
    if (!row) throw new NotFoundError('Pending write not found');
    return row;
}

// Puts a failed or waiting write back in line and tries it now.
async function retryNow(userId, uid) {
    const row = await findOwn(userId, uid);
    if (row.status !== 'pending' && row.status !== 'failed') {
        throw new ConflictError('That write is already finished');
    }
    await row.update({
        status: 'pending',
        locked_at: null,
        completed_at: null,
        next_attempt_at: new Date(),
    });
    const connection = await connectionService.requireConnection(userId);
    return sendNow(connection, row);
}

// The user gives up on a write that AnyHabit refused or that cannot be sent.
async function discard(userId, uid) {
    const row = await findOwn(userId, uid);
    if (row.status === 'done' || row.status === 'cancelled') {
        throw new ConflictError('That write is already finished');
    }
    await row.update({
        status: 'cancelled',
        completed_at: new Date(),
        locked_at: null,
    });
    return row;
}

module.exports = {
    logProgress,
    undoLog,
    updateLog,
    markDay,
    undoableLogs,
    processConnection,
    processAllDue,
    prune,
    listOpen,
    retryNow,
    discard,
    backoffFor,
    MARK_STATUSES,
};
