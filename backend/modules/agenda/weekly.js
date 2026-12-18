'use strict';

const moment = require('moment-timezone');
const calendarService = require('../calendar/service');
const habitService = require('../habits/habitService');
const engine = require('../habits/habitEngine');
const anyhabitView = require('../anyhabit/view');
const {
    getSafeTimezone,
    getCurrentDateInTimezone,
} = require('../../utils/timezone-utils');
const { resolveDay } = require('./service');
const habits = require('./habits');

// The life side of the weekly review: habits and calendar time over the last
// days. Task completion stays in planning.weeklyReview and is not mixed in.
// Each part is read on its own; a failure is reported under `errors`.

const DEFAULT_DAYS = 7;
const MAX_DAYS = 90;
const CALENDAR_CHUNK = 60;

function clampDays(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1) return DEFAULT_DAYS;
    return Math.min(Math.floor(n), MAX_DAYS);
}

function windowDays(days, timezone, endDate) {
    const end = endDate
        ? moment.tz(endDate, 'YYYY-MM-DD', timezone)
        : moment.tz(timezone).startOf('day');
    return Array.from({ length: days }, (_, i) =>
        end
            .clone()
            .subtract(days - 1 - i, 'days')
            .format('YYYY-MM-DD')
    );
}

// Per habit, counted from the days AnyHabit recorded (our cached copy of
// them). A day AnyHabit has not reported is `not_cached`, which is neither
// no_data nor failure.
async function anyhabitReview(userId, dates) {
    const list = await anyhabitView.listToday(userId, { includeNotDue: true });
    if (!list.connected) return { connected: false, habits: [] };
    const items = list.habits.map((habit) => {
        const byDate = new Map((habit.last_days || []).map((d) => [d.date, d]));
        const counts = {
            met_days: 0,
            failed_days: 0,
            exception_days: 0,
            no_data_days: 0,
            other_days: 0,
            not_cached_days: 0,
        };
        for (const date of dates) {
            const record = byDate.get(date);
            if (!record) {
                counts.not_cached_days += 1;
                continue;
            }
            const outcome = habits.anyhabitOutcome(record.status);
            if (outcome === 'done') counts.met_days += 1;
            else if (outcome === 'failed') counts.failed_days += 1;
            else if (outcome === 'skipped') counts.exception_days += 1;
            else if (outcome === 'no_data') counts.no_data_days += 1;
            else counts.other_days += 1;
        }
        return {
            habit_id: habit.habit_id,
            name: habit.name,
            ...counts,
            window_days: dates.length,
            stale: habit.stale,
            synced_at: habit.synced_at,
        };
    });
    return {
        connected: true,
        source: 'cache',
        synced_at: list.synced_at,
        sync_status: list.sync_status,
        habits: items,
        note: 'Counted from the last days AnyHabit reported (its history window is about 14 days). not_cached_days were never reported; no_data_days had no record. Neither is a failure. For longer history use get_anyhabit_habit_stats.',
    };
}

async function nativeReview(userId, dates, today) {
    const tasks = await habits.loadNative(userId);
    if (tasks.length === 0) return [];
    const ctx = await habitService.getUserContext(userId);
    const rows = await habitService.findEntries(tasks.map((t) => t.id));
    return tasks
        .map((task) => {
            const entries = rows.filter((r) => r.task_id === task.id);
            const cfg = engine.normalizeConfig(task, ctx);
            if (cfg.polarity === 'quit') return null;
            const counts = { done_days: 0, skipped_days: 0, missed_days: 0 };
            for (const date of dates) {
                const day = habits.nativeDay(task, entries, date, today, ctx);
                if (!day) continue;
                if (day.status === 'done') counts.done_days += 1;
                else if (day.status === 'skipped') counts.skipped_days += 1;
                else if (day.status === 'failed') counts.missed_days += 1;
            }
            return { uid: task.uid, name: task.name, ...counts };
        })
        .filter(Boolean);
}

// Busy minutes of a day: timed, busy events with overlaps merged.
function busyMinutes(events) {
    const spans = events
        .filter(
            (e) =>
                !e.all_day &&
                e.busy !== false &&
                e.start_minute !== null &&
                e.start_minute !== undefined &&
                (e.end_minute ?? e.start_minute) > e.start_minute
        )
        .map((e) => [e.start_minute, e.end_minute])
        .sort((a, b) => a[0] - b[0]);
    let total = 0;
    let cursor = -1;
    let from = -1;
    for (const [start, end] of spans) {
        if (start > cursor) {
            if (cursor >= 0) total += cursor - from;
            from = start;
            cursor = end;
        } else if (end > cursor) {
            cursor = end;
        }
    }
    if (cursor >= 0) total += cursor - from;
    return total;
}

async function calendarReview(user, dates) {
    if (!calendarService.isCalendarEnabled(user)) {
        return { enabled: false };
    }
    const events = [];
    const stale = [];
    const errors = [];
    // The calendar answers at most 62 days at a time
    for (let i = 0; i < dates.length; i += CALENDAR_CHUNK) {
        const chunk = dates.slice(i, i + CALENDAR_CHUNK);
        const part = await calendarService.getEvents(
            user,
            chunk[0],
            chunk[chunk.length - 1]
        );
        events.push(...part.events);
        stale.push(...part.calendar_stale);
        errors.push(...part.calendar_errors);
    }
    const byDay = dates.map((date) => {
        const day = events.filter((e) => e.date === date);
        return {
            date,
            events: day.length,
            busy_minutes: busyMinutes(day),
        };
    });
    const busy = byDay.reduce((sum, d) => sum + d.busy_minutes, 0);
    const feeds = new Map(stale.map((f) => [f.feed_uid, f]));
    return {
        enabled: true,
        events: events.length,
        all_day_events: events.filter((e) => e.all_day).length,
        busy_minutes: busy,
        busy_hours: Math.round((busy / 60) * 10) / 10,
        by_day: byDay,
        stale: [...feeds.values()],
        errors,
        note: 'Timed busy events only, overlaps merged once. Calendars are read-only.',
    };
}

async function weeklyLifeReview(user, { days, date } = {}) {
    const timezone = getSafeTimezone(user.timezone);
    const count = clampDays(days);
    const dates = windowDays(
        count,
        timezone,
        date === undefined ? undefined : resolveDay(date, timezone)
    );
    const today = getCurrentDateInTimezone(timezone);
    const errors = [];
    const run = async (name, fn, fallback) => {
        try {
            return await fn();
        } catch {
            errors.push({ part: name, message: `${name} could not be read` });
            return fallback;
        }
    };

    const [anyhabit, native, calendar] = await Promise.all([
        run('anyhabit', () => anyhabitReview(user.id, dates), null),
        run('native_habits', () => nativeReview(user.id, dates, today), []),
        run('calendar', () => calendarReview(user, dates), null),
    ]);

    return {
        period: {
            days: count,
            from: dates[0],
            to: dates[dates.length - 1],
            timezone,
        },
        habits: { anyhabit, native },
        calendar,
        errors,
        notes: [
            'Habits, calendar time and task completion are reported separately; do not add them together or call missing habit data a failure.',
            'Task completion is in the weekly review (completed). Never invent completions, commitments or events.',
        ],
    };
}

module.exports = { weeklyLifeReview, busyMinutes, clampDays };
