'use strict';

const { Op } = require('sequelize');
const { AnyHabitHabit } = require('../../models');
const { UniqueConstraintError } = require('sequelize');
const { AnyHabitError } = require('./client');
const connectionService = require('./connection');
const { withJobLock } = require('../../services/jobLock');

// The cache of AnyHabit habits. AnyHabit is the source of truth: every
// refresh replaces what was stored, and a habit that disappeared remotely
// disappears here.

const ACTIVE_STAGES = ['formation', 'stabilization', 'integrated'];
const HISTORY_DAYS = 14;

const num = (value) =>
    value === null || value === undefined || Number.isNaN(Number(value))
        ? null
        : Number(value);

// Reads both shapes AnyHabit returns: the compact list item and the full
// analysis of a single habit.
function normalize(item, { archived = false } = {}) {
    const today = item.today || {};
    const day = today.day || null;
    const passport = item.passport || {};
    const level = item.level ?? passport.level ?? {};
    const weekdays = item.weekdays ?? passport.weekdays ?? null;
    const tracker = item.tracker || null;
    const days = Array.isArray(item.days) ? item.days.slice(-HISTORY_DAYS) : [];
    const rate30 = item.success_rate_30 ?? item.rates?.['30']?.success_rate;

    return {
        habit_id: item.id,
        tracker_id: tracker ? tracker.id : null,
        name: item.name || tracker?.name || '',
        kind: item.kind,
        unit: tracker?.unit || '',
        color: tracker?.color || null,
        target_amount: item.kind === 'build' ? num(level.min_amount) : null,
        requirement: today.requirement || null,
        minimum: today.minimum || null,
        schedule_weekdays:
            Array.isArray(weekdays) && weekdays.length ? weekdays : null,
        stage: item.stage || null,
        stage_label: item.stage_label || null,
        paused: !!item.paused,
        archived: item.archived === true || archived,
        today_date: today.date || null,
        today: {
            date: today.date || null,
            status: day?.status || 'no_data',
            amount: num(day?.amount),
            events: num(day?.events) ?? 0,
            marked: !!day?.marked,
            reason: day?.reason || '',
            detail: day?.detail || '',
            degraded: !!today.degraded,
            pending: !!today.pending,
            pending_for: today.pending_for || null,
        },
        days: days.map((d) => ({
            date: d.date,
            status: d.status,
            amount: num(d.amount),
            marked: !!d.marked,
            reason: d.reason || '',
        })),
        stats: {
            success_rate_30: num(rate30),
            rank_level: num(item.rank_level),
            integration: item.integration ?? null,
            readiness: item.readiness ?? null,
            recovery: item.recovery ?? null,
            priority: item.priority ?? passport.priority ?? null,
        },
    };
}

async function saveHabit(connection, normalized, { previous } = {}) {
    const now = new Date();
    const archived = normalized.archived;
    const values = { ...normalized };
    delete values.archived;
    const find = () =>
        AnyHabitHabit.findOne({
            where: {
                user_id: connection.user_id,
                habit_id: normalized.habit_id,
            },
        });
    const update = (row) =>
        row.update({
            ...values,
            connection_id: connection.id,
            archived_at: archived ? row.archived_at || now : null,
            synced_at: now,
        });

    const row = previous || (await find());
    if (row) return update(row);
    try {
        return await AnyHabitHabit.create({
            ...values,
            user_id: connection.user_id,
            connection_id: connection.id,
            archived_at: archived ? now : null,
            synced_at: now,
        });
    } catch (error) {
        // A webhook and the scheduled read can both add the same new habit
        if (!(error instanceof UniqueConstraintError)) throw error;
        const winner = await find();
        if (!winner) throw error;
        return update(winner);
    }
}

// Replaces the whole cache with what AnyHabit has now.
async function refreshAll(connection, client) {
    const active = (await client.get('/cultivation/habits')).data;
    const all = (
        await client.get('/cultivation/habits', {
            params: { include_archived: true },
        })
    ).data;
    if (!Array.isArray(active) || !Array.isArray(all)) {
        throw new AnyHabitError('AnyHabit answered with an unexpected shape', {
            kind: 'http',
            retryable: true,
        });
    }
    const activeIds = new Set(active.map((h) => h.id));
    const existing = await AnyHabitHabit.findAll({
        where: { connection_id: connection.id },
    });
    const byHabitId = new Map(existing.map((r) => [r.habit_id, r]));

    for (const item of all) {
        await saveHabit(
            connection,
            normalize(item, { archived: !activeIds.has(item.id) }),
            { previous: byHabitId.get(item.id) }
        );
    }
    const keep = all.map((h) => h.id);
    await AnyHabitHabit.destroy({
        where: {
            connection_id: connection.id,
            habit_id: { [Op.notIn]: keep.length ? keep : [-1] },
        },
    });
    return all.length;
}

// Re-reads one habit (after a write, or when a webhook names it).
async function refreshHabit(connection, client, habitId) {
    let item;
    try {
        item = (
            await client.get(`/cultivation/habits/${habitId}`, {
                params: { history_days: HISTORY_DAYS },
            })
        ).data;
    } catch (error) {
        if (error instanceof AnyHabitError && error.status === 404) {
            await AnyHabitHabit.destroy({
                where: { connection_id: connection.id, habit_id: habitId },
            });
            return null;
        }
        throw error;
    }
    return saveHabit(connection, normalize(item));
}

async function removeHabit(connection, habitId) {
    await AnyHabitHabit.destroy({
        where: { connection_id: connection.id, habit_id: habitId },
    });
}

// AnyHabit's API gives no streak for a habit, so none is invented here:
// this counts the days of a window by what AnyHabit recorded. A day with no
// data, a day still open, a day off or one without a criterion is neutral;
// it neither counts as met nor as missed.
function windowSummary(days) {
    const list = days || [];
    const count = (...statuses) =>
        list.filter((d) => statuses.includes(d.status)).length;
    return {
        window_days: list.length,
        met_days: count('success', 'minimum'),
        missed_days: count('fail'),
        no_data_days: count('no_data'),
    };
}

// Full pass for one connection under a per-connection lock, so a click on
// "sync now" cannot overlap the scheduled run.
async function syncConnection(connection, { reason = 'poll' } = {}) {
    const result = await withJobLock(
        `anyhabit-sync:${connection.id}`,
        async () => {
            const client = connectionService.clientFor(connection);
            try {
                const { ensureWebhook } = require('./webhooks');
                const habits = await refreshAll(connection, client);
                await connectionService.recordSuccess(connection);
                await ensureWebhook(connection, client).catch(() => {});
                return { habits };
            } catch (error) {
                await connectionService.recordFailure(connection, error);
                throw error;
            }
        }
    );
    if (!result.ran) return { skipped: true, reason };
    return result.result;
}

module.exports = {
    ACTIVE_STAGES,
    normalize,
    refreshAll,
    refreshHabit,
    removeHabit,
    windowSummary,
    syncConnection,
};
