'use strict';

const moment = require('moment-timezone');
const { Op } = require('sequelize');
const { RecurringCompletion, Task } = require('../../models');
const { buildSnapshot, isOpen } = require('./snapshot');
const { neglected, goalProgress, summarizeValue } = require('./service');
const { BANDS } = require('../priority/core/scoring');

// Statistics over days, weeks, months or years. Counts of finished tasks sit
// next to what those tasks were worth (importance, meaningfulness, score) so
// that the number of ticks is never the only measure.

const PERIODS = {
    day: { unit: 'day', count: 14, format: 'YYYY-MM-DD' },
    week: { unit: 'isoWeek', add: 'week', count: 12, format: 'GGGG-[W]WW' },
    month: { unit: 'month', count: 12, format: 'YYYY-MM' },
    year: { unit: 'year', count: 3, format: 'YYYY' },
};

const toMs = (d) => (d ? new Date(d).getTime() : null);

// When a task left the backlog. Done tasks carry completed_at; archived and
// cancelled ones only their last update, which stands in for the moment.
function closedAt(task) {
    if (task.status === Task.STATUS.DONE)
        return toMs(task.completed_at) ?? toMs(task.updated_at);
    if (
        task.status === Task.STATUS.ARCHIVED ||
        task.status === Task.STATUS.CANCELLED
    ) {
        return toMs(task.updated_at);
    }
    return null;
}

function buckets(period, count, now, timezone) {
    const spec = PERIODS[period];
    const addUnit = spec.add || spec.unit;
    const out = [];
    const current = moment.tz(now, timezone).startOf(spec.unit);
    for (let i = count - 1; i >= 0; i--) {
        const start = current.clone().subtract(i, addUnit);
        const end = start.clone().add(1, addUnit);
        out.push({
            label: start.format(spec.format),
            start: start.valueOf(),
            end: end.valueOf(),
        });
    }
    return out;
}

function histogram(tasks, field) {
    const out = { unrated: 0, 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const t of tasks) {
        const v = t.prio[field];
        if (v === null || v === undefined) out.unrated++;
        else out[v]++;
    }
    return out;
}

async function lifeStatistics(
    user,
    { period = 'week', count, ...options } = {}
) {
    if (!PERIODS[period]) {
        const error = new Error('period must be day, week, month or year');
        error.statusCode = 400;
        throw error;
    }
    const n = Math.min(
        Math.max(parseInt(count, 10) || PERIODS[period].count, 1),
        120
    );
    const snapshot = await buildSnapshot(user, options);
    const { tasks, now, timezone, settings } = snapshot;
    const nowMs = toMs(now);
    const series = buckets(period, n, now, timezone);
    const rangeStart = series[0].start;
    const high = settings.high_dimension_min;

    const routine = await RecurringCompletion.findAll({
        where: {
            completed_at: { [Op.gte]: new Date(rangeStart) },
            skipped: false,
        },
        include: [
            {
                model: Task,
                as: 'Task',
                attributes: [],
                where: { user_id: user.id },
                required: true,
            },
        ],
        attributes: ['completed_at'],
        raw: true,
    });

    const timeline = series.map((b) => {
        const within = (ms) => ms !== null && ms >= b.start && ms < b.end;
        const end = Math.min(b.end, nowMs);
        const completed = tasks.filter(
            (t) => t.status === Task.STATUS.DONE && within(toMs(t.completed_at))
        );
        const closedOther = tasks.filter(
            (t) =>
                (t.status === Task.STATUS.ARCHIVED ||
                    t.status === Task.STATUS.CANCELLED) &&
                within(closedAt(t))
        );
        const created = tasks.filter((t) => within(toMs(t.created_at)));
        const openAtEnd = tasks.filter((t) => {
            const c = closedAt(t);
            return toMs(t.created_at) < end && (c === null || c >= end);
        });
        return {
            label: b.label,
            start: new Date(b.start).toISOString(),
            created: created.length,
            completed: completed.length,
            closed_without_completion: closedOther.length,
            backlog_change:
                created.length - completed.length - closedOther.length,
            backlog_at_end: openAtEnd.length,
            overdue_at_end: openAtEnd.filter(
                (t) => t.due_date && toMs(t.due_date) < end
            ).length,
            routine_completions: routine.filter((r) =>
                within(toMs(r.completed_at))
            ).length,
            completed_value: summarizeValue(completed, snapshot),
        };
    });

    const open = tasks.filter(isOpen);
    const inRange = (t) => toMs(t.completed_at) >= rangeStart;
    const completedInRange = tasks.filter(
        (t) => t.status === Task.STATUS.DONE && inRange(t)
    );
    const areaName = (id) => snapshot.areasById.get(id)?.name || 'No area';

    const byArea = {};
    for (const t of tasks) {
        const name = areaName(t.effective_area_id);
        byArea[name] = byArea[name] || {
            open: 0,
            completed_in_range: 0,
            overdue: 0,
            high_meaningfulness_open: 0,
        };
        if (isOpen(t)) {
            byArea[name].open++;
            if (t.due_date && toMs(t.due_date) < nowMs) byArea[name].overdue++;
            if ((t.meaningfulness ?? -1) >= high)
                byArea[name].high_meaningfulness_open++;
        } else if (t.status === Task.STATUS.DONE && inRange(t)) {
            byArea[name].completed_in_range++;
        }
    }

    const rate = (done, stillOpen) =>
        done + stillOpen ? Math.round((100 * done) / (done + stillOpen)) : null;
    const highI = (t) => (t.importance ?? -1) >= high;
    const highM = (t) => (t.meaningfulness ?? -1) >= high;

    return {
        period,
        buckets: n,
        generated_at: now.toISOString(),
        timeline,
        totals: {
            open: open.length,
            overdue: open.filter((t) => t.due_date && toMs(t.due_date) < nowMs)
                .length,
            completed_in_range: summarizeValue(completedInRange, snapshot),
            created_in_range: tasks.filter(
                (t) => toMs(t.created_at) >= rangeStart
            ).length,
        },
        areas: byArea,
        priority_distribution: {
            bands: Object.fromEntries(
                [...BANDS, 'unrated'].map((band) => [
                    band,
                    open.filter((t) => t.prio.band === band).length,
                ])
            ),
            quadrants: ['do_now', 'schedule', 'delegate', 'eliminate'].reduce(
                (acc, q) => ({
                    ...acc,
                    [q]: open.filter((t) => t.prio.quadrant === q).length,
                }),
                {}
            ),
            importance: histogram(open, 'importance'),
            urgency: histogram(open, 'urgency_effective'),
            meaningfulness: histogram(open, 'meaningfulness'),
        },
        high_value_completion: {
            threshold: high,
            high_importance: {
                completed_in_range: completedInRange.filter(highI).length,
                open: open.filter(highI).length,
                completion_rate: rate(
                    completedInRange.filter(highI).length,
                    open.filter(highI).length
                ),
            },
            high_meaningfulness: {
                completed_in_range: completedInRange.filter(highM).length,
                open: open.filter(highM).length,
                completion_rate: rate(
                    completedInRange.filter(highM).length,
                    open.filter(highM).length
                ),
            },
        },
        neglected: neglected(snapshot, options.neglectDays),
        goals: goalProgress(snapshot, rangeStart),
        notes: [
            'Archived and cancelled tasks count as closed at their last update.',
            'Habits are excluded; routine_completions counts completed occurrences of recurring tasks.',
        ],
    };
}

module.exports = { PERIODS, lifeStatistics, closedAt };
