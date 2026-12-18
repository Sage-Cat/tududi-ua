'use strict';

const { Op } = require('sequelize');
const { AnyHabitHabit, AnyHabitOutbox } = require('../../models');
const { NotFoundError } = require('../../shared/errors');
const connectionService = require('./connection');
const mirror = require('./mirror');
const outbox = require('./outbox');
const { AnyHabitError } = require('./client');

// What the API and the AI tools say about habits. Only what AnyHabit
// recorded, plus writes tududi still has to deliver (clearly labelled).

const STALE_AFTER_MS = 15 * 60 * 1000;
const DEFAULT_DAYS = 30;
const MAX_DAYS = 366;

function pendingWrite(row) {
    return {
        uid: row.uid,
        kind: row.kind,
        status: row.status,
        attempts: row.attempts,
        last_error: row.last_error,
        next_attempt_at: row.next_attempt_at,
        created_at: row.created_at,
        amount: row.payload?.amount ?? null,
        date: row.payload?.date ?? null,
        mark_status: row.kind === 'mark' ? row.payload.status : null,
        reason: row.kind === 'mark' ? row.payload.reason : null,
    };
}

function dueToday(habit) {
    if (habit.archived_at || habit.paused) return false;
    if (habit.stage && !mirror.ACTIVE_STAGES.includes(habit.stage)) {
        return false;
    }
    if (habit.today?.status === 'off_schedule') return false;
    const weekdays = habit.schedule_weekdays;
    if (weekdays && habit.today_date) {
        const date = new Date(`${habit.today_date}T12:00:00Z`);
        const iso = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
        if (!weekdays.includes(iso)) return false;
    }
    return true;
}

function pendingDelta(habit, rows, logRows) {
    let delta = 0;
    const today = habit.today_date;
    for (const row of rows) {
        if (row.status !== 'pending') continue;
        if (row.kind === 'log' && row.payload.date === today) {
            delta += Number(row.payload.amount) || 0;
        } else if (row.kind === 'undo_log' && row.target_uid) {
            const target = logRows.get(row.target_uid);
            if (target && target.payload.date === today) {
                delta -= Number(target.payload.amount) || 0;
            }
        }
    }
    return delta;
}

function serializeHabit(habit, { rows = [], logRows = new Map() } = {}) {
    const today = habit.today || {};
    const recorded = today.amount ?? 0;
    const delta = pendingDelta(habit, rows, logRows);
    const pending = rows.filter(
        (r) => r.status === 'pending' || r.status === 'failed'
    );
    const target = habit.target_amount;
    const total = Math.max(0, recorded + delta);
    const loggable =
        habit.kind !== 'quit' && habit.kind !== 'sleep' && !!habit.tracker_id;
    const open = [...logRows.values()];
    return {
        habit_id: habit.habit_id,
        tracker_id: habit.tracker_id,
        name: habit.name,
        kind: habit.kind,
        unit: habit.unit,
        color: habit.color,
        stage: habit.stage,
        stage_label: habit.stage_label,
        paused: habit.paused,
        archived: !!habit.archived_at,
        due_today: dueToday(habit),
        weekdays: habit.schedule_weekdays,
        // The day these numbers describe, as AnyHabit counts it
        date: habit.today_date,
        status: today.status || 'no_data',
        awaiting_record: !!today.pending,
        marked: !!today.marked,
        reason: today.reason || '',
        detail: today.detail || '',
        requirement: habit.requirement,
        minimum: habit.minimum,
        progress: {
            recorded,
            pending: delta,
            total,
            target,
            unit: habit.unit,
            ratio: target ? Math.round((total / target) * 1000) / 1000 : null,
            entries: today.events ?? 0,
        },
        can_log: loggable,
        can_undo: open.length > 0,
        can_mark: true,
        // Days met in the cached window; AnyHabit reports no streak
        window: mirror.windowSummary(habit.days),
        success_rate_30: habit.stats?.success_rate_30 ?? null,
        last_days: habit.days || [],
        pending_writes: pending.map(pendingWrite),
        synced_at: habit.synced_at,
        stale:
            Date.now() - new Date(habit.synced_at).getTime() > STALE_AFTER_MS,
    };
}

async function rowsByHabit(userId) {
    const rows = await AnyHabitOutbox.findAll({
        where: {
            user_id: userId,
            [Op.or]: [
                { status: { [Op.in]: ['pending', 'failed'] } },
                // done logs are needed to know what can be undone
                { kind: 'log', status: 'done' },
            ],
        },
        order: [['id', 'ASC']],
    });
    const map = new Map();
    for (const row of rows) {
        if (!map.has(row.habit_id)) map.set(row.habit_id, []);
        map.get(row.habit_id).push(row);
    }
    return map;
}

async function viewOptions(userId, habitId, byHabit) {
    const rows = (byHabit.get(habitId) || []).filter(
        (r) => r.status === 'pending' || r.status === 'failed'
    );
    const open = await outbox.undoableLogs(userId, habitId);
    const logRows = new Map(open.map((r) => [r.uid, r]));
    return { rows, logRows };
}

async function listToday(userId, { includeNotDue = true } = {}) {
    const connection = await connectionService.findConnection(userId);
    if (!connection) return { connected: false, habits: [] };
    const habits = await AnyHabitHabit.findAll({
        where: { user_id: userId, archived_at: null },
        order: [['habit_id', 'ASC']],
    });
    const byHabit = await rowsByHabit(userId);
    const out = [];
    for (const habit of habits) {
        const view = serializeHabit(
            habit,
            await viewOptions(userId, habit.habit_id, byHabit)
        );
        if (includeNotDue || view.due_today) out.push(view);
    }
    return {
        connected: true,
        synced_at: connection.last_sync_at,
        sync_status: connection.status,
        habits: out,
    };
}

async function findHabit(userId, habitId) {
    const habit = await AnyHabitHabit.findOne({
        where: {
            user_id: userId,
            habit_id: connectionService.parseHabitId(habitId),
        },
    });
    if (!habit) throw new NotFoundError('Habit not found');
    return habit;
}

async function getHabit(userId, habitId, { live = true } = {}) {
    const habit = await findHabit(userId, habitId);
    const byHabit = await rowsByHabit(userId);
    const view = serializeHabit(
        habit,
        await viewOptions(userId, habit.habit_id, byHabit)
    );
    view.recent_logs = null;
    if (live && habit.tracker_id && habit.kind !== 'sleep') {
        try {
            const connection =
                await connectionService.requireConnection(userId);
            const client = connectionService.clientFor(connection);
            const { data } = await client.get(
                `/trackers/${habit.tracker_id}/logs/`,
                { params: { mine_only: true, limit: 20 } }
            );
            view.recent_logs = (Array.isArray(data) ? data : []).map((l) => ({
                log_id: l.id,
                amount: l.amount,
                note: l.note || '',
                timestamp: l.timestamp,
            }));
        } catch {
            view.recent_logs = null;
        }
    }
    return view;
}

function clampDays(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1) return DEFAULT_DAYS;
    return Math.min(Math.floor(n), MAX_DAYS);
}

// Days from AnyHabit, as it recorded them; the cache's last days when it
// cannot be reached (and says so).
async function getDays(userId, habitId, { start, end, days } = {}) {
    const habit = await findHabit(userId, habitId);
    const params = {};
    if (start) params.start = start;
    else {
        const base = habit.today_date
            ? new Date(`${habit.today_date}T12:00:00Z`)
            : new Date();
        base.setUTCDate(base.getUTCDate() - (clampDays(days) - 1));
        params.start = base.toISOString().slice(0, 10);
    }
    if (end) params.end = end;
    try {
        const connection = await connectionService.requireConnection(userId);
        const client = connectionService.clientFor(connection);
        const { data } = await client.get(
            `/cultivation/habits/${habit.habit_id}/days`,
            { params }
        );
        return {
            habit_id: habit.habit_id,
            source: 'anyhabit',
            days: (Array.isArray(data) ? data : []).map((d) => ({
                date: d.date,
                status: d.status,
                amount: d.amount ?? null,
                events: d.events ?? 0,
                marked: !!d.marked,
                reason: d.reason || '',
            })),
        };
    } catch (error) {
        if (!(error instanceof AnyHabitError)) throw error;
        return {
            habit_id: habit.habit_id,
            source: 'cache',
            synced_at: habit.synced_at,
            days: (habit.days || []).filter(
                (d) => d.date >= params.start && (!end || d.date <= end)
            ),
        };
    }
}

async function getStats(userId, habitId) {
    const habit = await findHabit(userId, habitId);
    const live = await getDays(userId, habitId, { days: 60 });
    const counts = {};
    for (const d of live.days) counts[d.status] = (counts[d.status] || 0) + 1;
    return {
        habit_id: habit.habit_id,
        name: habit.name,
        stage: habit.stage,
        stage_label: habit.stage_label,
        success_rate_30: habit.stats?.success_rate_30 ?? null,
        rank_level: habit.stats?.rank_level ?? null,
        integration: habit.stats?.integration ?? null,
        recovery: habit.stats?.recovery ?? null,
        // Counted here from the days AnyHabit recorded (no_data is neutral)
        window: mirror.windowSummary(live.days),
        days_counted: live.days.length,
        status_counts: counts,
        source: live.source,
        synced_at: habit.synced_at,
    };
}

module.exports = {
    listToday,
    getHabit,
    getDays,
    getStats,
    serializeHabit,
    pendingWrite,
    dueToday,
};
