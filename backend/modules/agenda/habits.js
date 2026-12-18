'use strict';

const { Op } = require('sequelize');
const { Task } = require('../../models');
const engine = require('../habits/habitEngine');
const habitService = require('../habits/habitService');
const anyhabitView = require('../anyhabit/view');

// Habits for one day, from the two places they live. Nothing here is a task:
// habits carry their own source and status, and a day without a record in
// AnyHabit is `no_data`, never a failure.

const ARCHIVED = [3, 5];

// outcome groups what the UI and assistants may say; `status` keeps what the
// source reported.
function anyhabitOutcome(status) {
    switch (status) {
        case 'success':
        case 'minimum':
            return 'done';
        case 'fail':
            return 'failed';
        case 'exception':
            return 'skipped';
        case 'open':
            return 'open';
        case 'off_schedule':
            return 'off';
        default:
            // no_data, unrated, invalid, anything unknown
            return 'no_data';
    }
}

function weekdayOf(day) {
    const d = new Date(`${day}T12:00:00Z`).getUTCDay();
    return d === 0 ? 7 : d;
}

function anyhabitDueOn(habit, day) {
    if (habit.date === day) return habit.due_today;
    if (habit.archived || habit.paused) return false;
    if (habit.weekdays && !habit.weekdays.includes(weekdayOf(day))) {
        return false;
    }
    return true;
}

function anyhabitItem(habit, day) {
    const sameDay = habit.date === day;
    const record = sameDay
        ? null
        : (habit.last_days || []).find((d) => d.date === day) || null;
    const status = sameDay ? habit.status : record?.status || 'no_data';
    const item = {
        source: 'anyhabit',
        id: habit.habit_id,
        name: habit.name,
        kind: habit.kind,
        unit: habit.unit,
        color: habit.color,
        date: day,
        status,
        outcome: anyhabitOutcome(status),
        reason: sameDay ? habit.reason : record?.reason || '',
        progress: sameDay
            ? {
                  recorded: habit.progress.recorded,
                  target: habit.progress.target,
                  unit: habit.unit,
              }
            : record
              ? { recorded: record.amount, target: null, unit: habit.unit }
              : null,
        // Writes still waiting to reach AnyHabit never change the status
        pending_writes: (habit.pending_writes || []).filter(
            (w) => w.status === 'pending'
        ).length,
        failed_writes: (habit.pending_writes || []).filter(
            (w) => w.status === 'failed'
        ).length,
        synced_at: habit.synced_at,
        stale: habit.stale,
    };
    return item;
}

async function anyhabitHabits(userId, day) {
    const list = await anyhabitView.listToday(userId, { includeNotDue: true });
    if (!list.connected) {
        return { connected: false, habits: [], list };
    }
    const habits = list.habits
        .filter((h) => anyhabitDueOn(h, day))
        .map((h) => anyhabitItem(h, day));
    return { connected: true, habits, list };
}

// A native habit on one day, or null when it asks for nothing that day.
// Quit habits are not listed: a record there is a slip.
function nativeDay(task, entries, day, today, ctx) {
    const cfg = engine.normalizeConfig(task, ctx);
    if (cfg.polarity === 'quit') return null;
    if (day < cfg.anchorKey) {
        const earlier = entries.some(
            (e) => engine.toDayKey(e.completed_at, cfg.timezone) === day
        );
        if (!earlier) return null;
    }
    const onDay = entries.filter(
        (e) => engine.toDayKey(e.completed_at, cfg.timezone) === day
    );
    const skipped = onDay.some((e) => e.skipped);
    const checkIns = onDay.filter((e) => !e.skipped);
    const amount = checkIns.reduce((sum, e) => {
        if (!cfg.measurable) return sum + 1;
        const v = Number(e.value);
        return sum + (Number.isFinite(v) && v > 0 ? v : 0);
    }, 0);

    let status;
    if (skipped) status = 'skipped';
    else if (checkIns.length > 0) {
        status = cfg.period !== 'daily' || amount >= cfg.goal ? 'done' : 'open';
    } else if (engine.isDueOn(task, entries, day, ctx)) {
        status = day < today ? 'failed' : 'open';
    } else {
        return null;
    }
    return {
        source: 'native',
        id: task.uid,
        name: task.name,
        kind: 'build',
        unit: task.habit_unit || '',
        color: task.habit_color || null,
        date: day,
        status,
        outcome: status,
        reason: '',
        progress: {
            recorded: amount,
            target: cfg.period === 'daily' ? cfg.goal : null,
            unit: task.habit_unit || '',
        },
        pending_writes: 0,
        failed_writes: 0,
        synced_at: null,
        stale: false,
    };
}

async function loadNative(userId) {
    return Task.findAll({
        where: {
            user_id: userId,
            habit_mode: true,
            status: { [Op.notIn]: ARCHIVED },
        },
        order: [['created_at', 'ASC']],
    });
}

async function nativeHabits(userId, day, today) {
    const tasks = await loadNative(userId);
    if (tasks.length === 0) return [];
    const ctx = await habitService.getUserContext(userId);
    const rows = await habitService.findEntries(tasks.map((t) => t.id));
    const byTask = new Map(tasks.map((t) => [t.id, []]));
    for (const row of rows) byTask.get(row.task_id)?.push(row);
    return tasks
        .map((task) => nativeDay(task, byTask.get(task.id), day, today, ctx))
        .filter(Boolean);
}

// Counts by outcome. Separate from every task or event number.
function countHabits(habits) {
    const count = { total: habits.length };
    for (const key of ['done', 'failed', 'skipped', 'open', 'no_data', 'off']) {
        count[key] = habits.filter((h) => h.outcome === key).length;
    }
    count.anyhabit = habits.filter((h) => h.source === 'anyhabit').length;
    count.native = habits.filter((h) => h.source === 'native').length;
    return count;
}

module.exports = {
    anyhabitOutcome,
    anyhabitHabits,
    nativeHabits,
    nativeDay,
    loadNative,
    countHabits,
};
