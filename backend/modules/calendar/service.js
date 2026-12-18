'use strict';

const moment = require('moment-timezone');
const { Op } = require('sequelize');
const {
    DailyPlan,
    DailyPlanItem,
    Task,
    CalendarTaskFeed,
} = require('../../models');
const dailyPlanService = require('../daily-plan/service');
const repository = require('../daily-plan/repository');
const permissionsService = require('../../services/permissionsService');
const { readableProviders, providers } = require('./providers');
const availability = require('./availability');
const {
    getSafeTimezone,
    getCurrentDateInTimezone,
} = require('../../utils/timezone-utils');
const {
    ValidationError,
    NotFoundError,
    ConflictError,
} = require('../../shared/errors');
const calendarFeedsService = require('../calendar-feeds/service');

const MAX_RANGE_DAYS = 62;
const CLOSED = [Task.STATUS.DONE, Task.STATUS.ARCHIVED, Task.STATUS.CANCELLED];

// A 409 that also says what the slot ran into.
class ScheduleConflictError extends ConflictError {
    constructor(message, conflicts) {
        super(message);
        this.conflicts = conflicts;
    }

    toJSON() {
        return { ...super.toJSON(), conflicts: this.conflicts };
    }
}

function readFeatures(user) {
    let features = user?.features;
    if (typeof features === 'string') {
        try {
            features = JSON.parse(features);
        } catch {
            features = null;
        }
    }
    return features || {};
}

const isCalendarEnabled = (user) =>
    readFeatures(user).calendar_enabled === true;

function validDay(value, name) {
    if (
        typeof value !== 'string' ||
        !moment(value, 'YYYY-MM-DD', true).isValid()
    ) {
        throw new ValidationError(`${name} must be a YYYY-MM-DD date`);
    }
    return value;
}

function dayList(start, end) {
    validDay(start, 'start');
    validDay(end, 'end');
    const days = moment(end).diff(moment(start), 'days');
    if (days < 0) throw new ValidationError('end must not be before start');
    if (days >= MAX_RANGE_DAYS) {
        throw new ValidationError(
            `Ask for at most ${MAX_RANGE_DAYS} days at a time`
        );
    }
    return Array.from({ length: days + 1 }, (_, i) =>
        moment(start).add(i, 'days').format('YYYY-MM-DD')
    );
}

// Events from every readable provider. The Calendar feature switch decides:
// with it off the day is treated as having no events, and the answer says so.
async function loadEvents(user, start, end, { refresh = false } = {}) {
    const result = { events: [], errors: [], stale: [] };
    if (!isCalendarEnabled(user)) return result;
    for (const provider of readableProviders()) {
        const part = await provider.fetchEvents(user, {
            start,
            end,
            refresh,
            shownOnly: true,
        });
        result.events.push(...part.events);
        result.errors.push(...part.errors);
        result.stale.push(...part.stale);
    }
    return result;
}

async function loadPlanItems(user, start, end) {
    const plans = await DailyPlan.findAll({
        where: {
            user_id: user.id,
            plan_date: { [Op.between]: [start, end] },
        },
        include: [{ model: DailyPlanItem, as: 'Items' }],
    });
    const taskIds = [
        ...new Set(plans.flatMap((p) => p.Items.map((i) => i.task_id))),
    ];
    if (taskIds.length === 0) return new Map();
    const visibleWhere = await permissionsService.ownershipOrPermissionWhere(
        'task',
        user.id
    );
    const tasks = await Task.findAll({
        where: {
            [Op.and]: [
                visibleWhere,
                { id: { [Op.in]: taskIds }, status: { [Op.notIn]: CLOSED } },
            ],
        },
        attributes: ['id', 'uid', 'name'],
    });
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const byDate = new Map();
    for (const plan of plans) {
        const items = plan.Items.filter((i) => byId.has(i.task_id)).map(
            (i) => ({
                task_uid: byId.get(i.task_id).uid,
                title: byId.get(i.task_id).name,
                start_minute: i.start_minute,
                duration_minutes: i.duration_minutes,
            })
        );
        byDate.set(plan.plan_date, items);
    }
    return byDate;
}

// Tasks with a start or due time of day, on the days in range, as time the
// user has blocked:
//   start and due time on one day -> from start to due
//   start time only               -> estimate (or 30 minutes) from the start
//   due time only                 -> a deadline, not work: blocks nothing
// Whole-day starts and dues carry no time of day and are skipped.
async function loadTimedTasks(user, days, timezone) {
    const first = moment.tz(days[0], timezone).startOf('day').toDate();
    const last = moment
        .tz(days[days.length - 1], timezone)
        .endOf('day')
        .toDate();
    const tasks = await Task.findAll({
        where: {
            user_id: user.id,
            status: { [Op.notIn]: CLOSED },
            start_has_time: true,
            start_date: { [Op.between]: [first, last] },
        },
        attributes: [
            'uid',
            'name',
            'start_date',
            'start_has_time',
            'due_date',
            'due_has_time',
            'estimated_minutes',
        ],
    });
    const byDate = new Map();
    for (const task of tasks) {
        const start = moment.tz(task.start_date, timezone);
        const date = start.format('YYYY-MM-DD');
        const startMinute = start.hours() * 60 + start.minutes();
        let endMinute = startMinute + (task.estimated_minutes || 30);
        if (task.due_has_time && task.due_date) {
            const due = moment.tz(task.due_date, timezone);
            if (
                due.format('YYYY-MM-DD') === date &&
                due.hours() * 60 + due.minutes() > startMinute
            ) {
                endMinute = due.hours() * 60 + due.minutes();
            }
        }
        endMinute = Math.min(endMinute, availability.MINUTES_PER_DAY);
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(
            availability.busyItem({
                kind: 'task',
                ref: task.uid,
                title: task.name,
                start_minute: startMinute,
                end_minute: endMinute,
            })
        );
    }
    return byDate;
}

// Everything that takes time on each day of a range, in one pass.
async function collectBusy(user, start, end, options = {}) {
    const timezone = getSafeTimezone(user.timezone);
    const days = dayList(start, end);
    const [calendar, plans, timed] = await Promise.all([
        loadEvents(user, start, end, options),
        loadPlanItems(user, start, end),
        loadTimedTasks(user, days, timezone),
    ]);

    const eventsByDate = new Map();
    for (const event of calendar.events) {
        if (!eventsByDate.has(event.date)) eventsByDate.set(event.date, []);
        eventsByDate.get(event.date).push(event);
    }

    const perDay = new Map();
    for (const date of days) {
        const planned = availability.planItems(plans.get(date) || []);
        const plannedRefs = new Set(planned.map((i) => i.ref));
        // A task already placed in the plan counts once, at its plan slot.
        const tasks = (timed.get(date) || []).filter(
            (i) => !plannedRefs.has(i.ref)
        );
        perDay.set(date, [
            ...availability.eventItems(eventsByDate.get(date) || []),
            ...planned,
            ...tasks,
        ]);
    }
    return { days, timezone, perDay, calendar };
}

function calendarNotes(user, calendar) {
    return {
        calendar_enabled: isCalendarEnabled(user),
        calendar_errors: calendar.errors,
        calendar_stale: calendar.stale,
    };
}

async function getAvailability(user, date, options = {}) {
    const timezone = getSafeTimezone(user.timezone);
    const day = date
        ? validDay(date, 'date')
        : getCurrentDateInTimezone(timezone);
    const [{ perDay, calendar }, dayHours] = await Promise.all([
        collectBusy(user, day, day, options),
        dailyPlanService.getDayHours(user),
    ]);
    const items = perDay.get(day);

    let from = 0;
    if (options.from !== undefined && options.from !== null) {
        const parsed = availability.parseTime(options.from);
        if (parsed === null) throw new ValidationError('from must be HH:MM');
        from = parsed;
    } else if (day === getCurrentDateInTimezone(timezone)) {
        const now = moment.tz(timezone);
        from = now.hours() * 60 + now.minutes();
    }
    const minMinutes =
        options.minMinutes === undefined || options.minMinutes === null
            ? undefined
            : Number(options.minMinutes);
    if (minMinutes !== undefined && !(minMinutes >= 5 && minMinutes <= 720)) {
        throw new ValidationError('min_minutes must be between 5 and 720');
    }

    return {
        date: day,
        timezone,
        day_hours: {
            ...dayHours,
            start_time: availability.formatTime(dayHours.start),
            end_time: availability.formatTime(dayHours.end),
        },
        from_minute: from,
        free: availability.freeSlots(items, dayHours, { from, minMinutes }),
        busy: items
            .map(availability.brief)
            .sort((a, b) => a.start_minute - b.start_minute),
        ...calendarNotes(user, calendar),
    };
}

async function getConflicts(user, start, end, options = {}) {
    const { days, perDay, calendar } = await collectBusy(
        user,
        start,
        end,
        options
    );
    const conflicts = days.flatMap((date) =>
        availability.findConflicts(date, perDay.get(date))
    );
    return {
        start,
        end,
        count: conflicts.length,
        conflicts,
        ...calendarNotes(user, calendar),
    };
}

async function getEvents(user, start, end, options = {}) {
    dayList(start, end);
    const calendar = await loadEvents(user, start, end, options);
    return {
        start,
        end,
        ...calendarNotes(user, calendar),
        events: calendar.events,
    };
}

function parseSlot(body) {
    const start =
        body.start_minute !== undefined && body.start_minute !== null
            ? body.start_minute
            : availability.parseTime(body.start_time);
    if (!Number.isInteger(start) || start < 0 || start >= 24 * 60) {
        throw new ValidationError(
            'Give start_minute (minutes after midnight) or start_time (HH:MM)'
        );
    }
    if (
        body.duration_minutes !== undefined &&
        body.duration_minutes !== null &&
        !Number.isInteger(body.duration_minutes)
    ) {
        throw new ValidationError('duration_minutes must be a whole number');
    }
    return start;
}

// Puts a task on a day plan at a time. The plan's own checks apply (task
// visible to the user, slot inside the day, no two plan slots overlapping);
// on top of that the slot is refused when it runs into a calendar event or a
// task with its own time, unless force is true. Two plan slots never
// overlap, force or not.
async function scheduleTask(user, body = {}) {
    if (!body || typeof body.task_uid !== 'string' || !body.task_uid) {
        throw new ValidationError('task_uid is required');
    }
    const timezone = getSafeTimezone(user.timezone);
    const planDate = dailyPlanService.resolvePlanDate(body.date, timezone);
    const start = parseSlot(body);
    const force = body.force === true;

    const visibleWhere = await permissionsService.ownershipOrPermissionWhere(
        'task',
        user.id
    );
    const [task] = await repository.findVisibleTasksByUids(visibleWhere, [
        body.task_uid,
    ]);
    if (!task) {
        throw new NotFoundError(`Task ${body.task_uid} not found`);
    }

    const { plan } = await dailyPlanService.getPlan(user, planDate);
    const current = (plan?.items || []).map((item) => ({
        task_uid: item.task_uid,
        start_minute: item.start_minute,
        duration_minutes: item.duration_minutes,
    }));
    const existing = current.find((item) => item.task_uid === body.task_uid);
    const duration =
        body.duration_minutes ??
        existing?.duration_minutes ??
        task.estimated_minutes ??
        availability.DEFAULT_TASK_MINUTES;

    const { perDay } = await collectBusy(user, planDate, planDate);
    const busy = perDay
        .get(planDate)
        .filter((item) => item.ref !== body.task_uid);
    const clashes = availability.clashesWith(busy, start, duration);
    const planClashes = clashes.filter((c) => c.kind === 'plan_item');
    const otherClashes = clashes.filter((c) => c.kind !== 'plan_item');
    const describe = (list) =>
        list.map((item) => ({
            ...availability.brief(item),
            date: planDate,
        }));

    if (planClashes.length > 0) {
        throw new ScheduleConflictError(
            'That time is taken by another task in the day plan',
            describe(clashes)
        );
    }
    if (otherClashes.length > 0 && !force) {
        throw new ScheduleConflictError(
            'That time overlaps something on the calendar; send force: true to schedule it anyway',
            describe(otherClashes)
        );
    }

    const items = existing
        ? current.map((item) =>
              item.task_uid === body.task_uid
                  ? {
                        task_uid: item.task_uid,
                        start_minute: start,
                        duration_minutes: duration,
                    }
                  : item
          )
        : [
              ...current,
              {
                  task_uid: body.task_uid,
                  start_minute: start,
                  duration_minutes: duration,
              },
          ];
    const result = await dailyPlanService.replaceItems(user, planDate, items);
    return {
        date: planDate,
        task_uid: body.task_uid,
        start_minute: start,
        duration_minutes: duration,
        start: availability.formatTime(start),
        end: availability.formatTime(start + duration),
        forced: otherClashes.length > 0,
        conflicts: describe(otherClashes),
        plan: result.plan,
    };
}

async function getStatus(user) {
    const timezone = getSafeTimezone(user.timezone);
    const feeds = await calendarFeedsService.list(user.id);
    const taskFeed = await CalendarTaskFeed.findOne({
        where: { user_id: user.id },
        attributes: ['token_hint', 'include_start_dates', 'last_used_at'],
    });
    return {
        calendar_enabled: isCalendarEnabled(user),
        timezone,
        day_hours: await dailyPlanService.getDayHours(user),
        providers: providers.map((p) => p.describe()),
        calendars: feeds,
        task_feed: {
            enabled: Boolean(taskFeed),
            last_used_at: taskFeed?.last_used_at || null,
        },
    };
}

module.exports = {
    ScheduleConflictError,
    isCalendarEnabled,
    getAvailability,
    getConflicts,
    getEvents,
    scheduleTask,
    getStatus,
    collectBusy,
};
