'use strict';

const moment = require('moment-timezone');
const {
    buildSnapshot,
    presentTask,
    compareByPriority,
    isOpen,
} = require('../planning/snapshot');
const dailyPlanService = require('../daily-plan/service');
const calendarService = require('../calendar/service');
const calendarFeedsService = require('../calendar-feeds/service');
const connectionService = require('../anyhabit/connection');
const { Task } = require('../../models');
const {
    getSafeTimezone,
    getCurrentDateInTimezone,
    getDayBoundsInUTC,
} = require('../../utils/timezone-utils');
const { ValidationError } = require('../../shared/errors');
const habits = require('./habits');

const { countHabits } = habits;

// One read-only payload for Today and the day plan: tasks, habits and
// calendar events side by side, never merged. Every integration is read
// through its own service and may fail on its own; a failure becomes an
// entry in `sources`, not an error for the page.

const DEADLINE_DAYS = 7;
const toMs = (d) => (d ? new Date(d).getTime() : null);

function resolveDay(date, timezone) {
    if (date === undefined || date === null || date === '') {
        return getCurrentDateInTimezone(timezone);
    }
    if (
        typeof date !== 'string' ||
        !moment(date, 'YYYY-MM-DD', true).isValid()
    ) {
        throw new ValidationError('date must be a YYYY-MM-DD date');
    }
    return date;
}

// Runs one integration; its failure is reported, not thrown.
async function guarded(fn, fallback) {
    try {
        return { value: await fn(), error: null };
    } catch (error) {
        return {
            value: fallback,
            error: error?.message ? String(error.message) : 'unavailable',
        };
    }
}

const unavailable = (what) => `${what} could not be read; its data is left out`;

function planPart(planResponse, snapshotTasks) {
    const plan = planResponse?.plan || null;
    const byUid = new Map(snapshotTasks.map((t) => [t.uid, t]));
    return {
        date: planResponse?.date,
        started: !!plan?.started_at,
        day_hours: planResponse?.day_hours || null,
        items: (plan?.items || []).map((item) => ({
            task_uid: item.task_uid,
            name: item.task?.name || null,
            start_minute: item.start_minute,
            duration_minutes: item.duration_minutes,
            done:
                !!item.occurrence_done ||
                Task.STATUS.DONE === item.task?.status,
            // A habit placed in the plan is a habit, not a task
            is_habit: !!item.task?.habit_mode,
            score: byUid.get(item.task_uid)?.prio?.score ?? null,
        })),
    };
}

// Whole calendar days between two instants, by the dates in the user's zone
// (a 23 or 25 hour day around a clock change is still one day).
function calendarDays(from, to, timezone) {
    return moment
        .tz(to, timezone)
        .startOf('day')
        .diff(moment.tz(from, timezone).startOf('day'), 'days');
}

function tasksPart(snapshot, day, timezone, planUids, currentDay) {
    const bounds = getDayBoundsInUTC(day, timezone);
    const start = bounds.start.getTime();
    const end = bounds.end.getTime();
    const horizon = moment
        .tz(day, 'YYYY-MM-DD', timezone)
        .add(DEADLINE_DAYS, 'days')
        .endOf('day')
        .valueOf();
    const isToday = day === currentDay;
    const present = (t) => presentTask(t, snapshot);

    const open = snapshot.tasks.filter(isOpen);
    const deferred = (t) => t.defer_until && toMs(t.defer_until) > end;
    const due = (t) => toMs(t.due_date);

    const overdue = open
        .filter((t) => due(t) !== null && due(t) < start && !deferred(t))
        .sort(compareByPriority)
        .map((t) => ({
            ...present(t),
            days_overdue: Math.max(
                1,
                calendarDays(t.due_date, bounds.start, timezone)
            ),
        }));
    const overdueUids = new Set(overdue.map((t) => t.uid));

    const today = open
        .filter(
            (t) =>
                !overdueUids.has(t.uid) &&
                !deferred(t) &&
                (!t.parent_task_id || planUids.has(t.uid)) &&
                ((due(t) !== null && due(t) >= start && due(t) <= end) ||
                    planUids.has(t.uid) ||
                    // Work in progress is a fact about now, not about another day
                    (isToday &&
                        (t.status === Task.STATUS.IN_PROGRESS ||
                            t.status === Task.STATUS.PLANNED)))
        )
        .sort(compareByPriority)
        .map((t) => ({ ...present(t), planned: planUids.has(t.uid) }));

    const deadlines = open
        .filter((t) => due(t) !== null && due(t) >= start && due(t) <= horizon)
        .sort((a, b) => due(a) - due(b) || compareByPriority(a, b))
        .map((t) => ({
            ...present(t),
            days_left: Math.max(
                0,
                calendarDays(bounds.start, t.due_date, timezone)
            ),
        }));

    return { today, overdue, deadlines };
}

function eventPart(calendar, staleFeeds) {
    const staleByFeed = new Map(staleFeeds.map((f) => [f.feed_uid, f]));
    return calendar.events.map((e) => {
        const stale = staleByFeed.get(e.feed_uid);
        return {
            uid: e.uid,
            title: e.title,
            date: e.date,
            all_day: !!e.all_day,
            start_minute: e.start_minute ?? null,
            end_minute: e.end_minute ?? null,
            location: e.location || null,
            busy: e.busy !== false,
            read_only: true,
            calendar: {
                uid: e.feed_uid,
                name: e.feed_name,
                color: e.color || null,
            },
            stale: !!stale,
            stale_since: stale ? stale.last_fetched_at || null : null,
        };
    });
}

async function calendarPart(user, day) {
    const enabled = calendarService.isCalendarEnabled(user);
    const empty = {
        events: [],
        free_slots: [],
        free_slots_unavailable: null,
        conflicts: [],
        busy: [],
    };
    if (!enabled) {
        return {
            ...empty,
            source: {
                enabled: false,
                status: 'disabled',
                feeds: [],
                stale: [],
                errors: [],
                error: null,
            },
        };
    }

    const [events, availability, conflicts, feeds] = await Promise.all([
        guarded(() => calendarService.getEvents(user, day, day), null),
        guarded(() => calendarService.getAvailability(user, day), null),
        guarded(() => calendarService.getConflicts(user, day, day), null),
        guarded(() => calendarFeedsService.list(user.id), []),
    ]);

    const stale = events.value?.calendar_stale || [];
    const errors = events.value?.calendar_errors || [];
    const failure = events.error || availability.error || conflicts.error;
    const feedList = feeds.value.map((f) => ({
        uid: f.uid,
        name: f.name,
        status: f.status,
        last_fetched_at: f.last_fetched_at,
        last_changed_at: f.last_changed_at,
        last_error: f.last_error,
        show_on_calendar: f.show_on_calendar,
    }));
    let status = 'ok';
    if (failure || errors.length) status = 'error';
    else if (stale.length) status = 'stale';
    else if (feedList.length === 0) status = 'not_connected';

    // Free time and overlaps are only told when the calendar was read in
    // full; otherwise they would be guesses
    const usable = status === 'ok' || status === 'stale';
    const reason = usable
        ? null
        : status === 'not_connected'
          ? 'no_calendar'
          : 'calendar_unavailable';
    return {
        events: events.value ? eventPart(events.value, stale) : [],
        free_slots: usable ? availability.value?.free || [] : null,
        free_slots_unavailable: reason,
        busy: availability.value?.busy || [],
        conflicts: usable ? conflicts.value?.conflicts || [] : [],
        day_hours: availability.value?.day_hours || null,
        source: {
            enabled: true,
            status,
            feeds: feedList,
            stale,
            errors,
            error: failure ? unavailable('The calendar') : null,
        },
    };
}

async function anyhabitPart(user, day) {
    const result = await guarded(
        () => habits.anyhabitHabits(user.id, day),
        null
    );
    if (result.error || !result.value) {
        return {
            habits: [],
            source: {
                connected: null,
                status: 'unavailable',
                error: unavailable('AnyHabit'),
            },
        };
    }
    const { connected, habits: items, list } = result.value;
    if (!connected) {
        return {
            habits: [],
            source: { connected: false, status: 'not_connected', error: null },
        };
    }
    const stale = items.length > 0 && items.every((h) => h.stale);
    const anyStale = items.some((h) => h.stale);
    const connection = (
        await guarded(() => connectionService.findConnection(user.id), null)
    ).value;
    const failing = list.sync_status && list.sync_status !== 'ok';
    // The oldest copy among the habits shown is what "stale since" names
    const syncedAt = items
        .map((h) => h.synced_at)
        .filter(Boolean)
        .sort()[0];
    return {
        habits: items,
        source: {
            connected: true,
            status: failing ? 'error' : anyStale ? 'stale' : 'ok',
            last_sync_at: list.synced_at || null,
            stale_since:
                anyStale || failing ? syncedAt || list.synced_at : null,
            all_stale: stale,
            last_error: failing ? connection?.last_error || null : null,
            error: null,
        },
    };
}

async function getAgenda(user, { date } = {}) {
    const timezone = getSafeTimezone(user.timezone);
    const day = resolveDay(date, timezone);
    const today = getCurrentDateInTimezone(timezone);

    const [snapshot, planResult, calendar, anyhabit, native] =
        await Promise.all([
            buildSnapshot(user),
            guarded(() => dailyPlanService.getPlan(user, day), null),
            calendarPart(user, day),
            anyhabitPart(user, day),
            guarded(() => habits.nativeHabits(user.id, day, today), []),
        ]);

    const plan = planPart(planResult.value, snapshot.tasks);
    const planUids = new Set(
        plan.items.filter((i) => !i.is_habit).map((i) => i.task_uid)
    );
    const {
        today: dayTasks,
        overdue,
        deadlines,
    } = tasksPart(snapshot, day, timezone, planUids, today);

    const habitItems = [...anyhabit.habits, ...native.value];
    const timed = calendar.events.filter((e) => !e.all_day);
    const readable = ['ok', 'stale'].includes(calendar.source.status);
    const summary = {
        date: day,
        // Tasks only: no habit and no event is counted here
        tasks: {
            today: dayTasks.length,
            overdue: overdue.length,
            deadlines: deadlines.length,
            hard_deadlines: deadlines.filter((d) => d.hard_deadline).length,
            planned: plan.items.filter((i) => !i.is_habit).length,
            planned_done: plan.items.filter((i) => !i.is_habit && i.done)
                .length,
        },
        habits: countHabits(habitItems),
        // null: the calendar could not be read, which is not "no events"
        events: readable
            ? {
                  total: calendar.events.length,
                  timed: timed.length,
                  all_day: calendar.events.length - timed.length,
                  conflicts: calendar.conflicts.length,
                  free_minutes: calendar.free_slots.reduce(
                      (sum, s) => sum + s.minutes,
                      0
                  ),
              }
            : {
                  total: null,
                  timed: null,
                  all_day: null,
                  conflicts: null,
                  free_minutes: null,
              },
    };

    return {
        date: day,
        today,
        timezone,
        generated_at: new Date().toISOString(),
        read_only: true,
        summary,
        tasks: dayTasks,
        overdue,
        deadlines,
        plan,
        events: calendar.events,
        free_slots: calendar.free_slots,
        free_slots_unavailable: calendar.free_slots_unavailable,
        conflicts: calendar.conflicts,
        habits: habitItems,
        sources: {
            tududi: {
                status: planResult.error ? 'partial' : 'ok',
                error: planResult.error ? unavailable('The day plan') : null,
            },
            anyhabit: anyhabit.source,
            calendar: calendar.source,
            native_habits: {
                status: native.error ? 'unavailable' : 'ok',
                error: native.error ? unavailable('Habits') : null,
            },
        },
        notes: [
            'Calendar events are read-only; the calendar (Proton) is the source of truth for them.',
            'AnyHabit is the source of truth for its habits; no_data means nothing was recorded, not a failure.',
            'Task, habit and event numbers in summary are separate and never added together.',
        ],
    };
}

// Counts of habits and events only, for the daily brief: no task snapshot,
// no availability or conflicts.
async function lifeCounts(user, date) {
    const timezone = getSafeTimezone(user.timezone);
    const day = resolveDay(date, timezone);
    const today = getCurrentDateInTimezone(timezone);
    const [anyhabit, native, events] = await Promise.all([
        anyhabitPart(user, day),
        guarded(() => habits.nativeHabits(user.id, day, today), []),
        calendarService.isCalendarEnabled(user)
            ? guarded(() => calendarService.getEvents(user, day, day), null)
            : { value: null, error: null },
    ]);
    return {
        date: day,
        habits: countHabits([...anyhabit.habits, ...native.value]),
        events: events.value
            ? { total: events.value.events.length }
            : { total: null },
        sources: {
            anyhabit: anyhabit.source.status,
            calendar: !calendarService.isCalendarEnabled(user)
                ? 'disabled'
                : events.value
                  ? 'ok'
                  : 'unavailable',
        },
    };
}

module.exports = { getAgenda, resolveDay, lifeCounts };
